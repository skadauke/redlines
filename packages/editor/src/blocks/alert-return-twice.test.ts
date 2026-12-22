// @vitest-environment happy-dom
// Return twice at the end of an alert's text (#2070): the second Return leaves the alert, as it
// leaves a plain quote; with Track Changes on the newest view is the file Track Changes off writes,
// and rejecting gives the file back byte for byte.
import { newestView, parse, reject, applyChanges } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };

/** The file with every mark rejected. */
function rejected(text: string): string {
  let now = text;
  for (let n = 0; n < 20; n++) {
    const mark = parse(now).marks.find((found) => found.kind !== 'cmt');
    if (!mark) break;
    now = applyChanges(now, reject(now, mark.id));
  }
  return now;
}

function both(doc: string, keys: (string | Step)[]) {
  const off = runScript({ name: doc, doc, keys, tc: false, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, expect: {} });
  return { off, on };
}

function expectAlike(doc: string, keys: (string | Step)[]): string {
  const { off, on } = both(doc, keys);
  expect(off.refusals).toEqual([]);
  expect(on.refusals).toEqual([]);
  expect(newestView(on.file).text, 'newest view, Track Changes on').toBe(off.file);
  expect(rejected(on.file), 'every change rejected').toBe(on.start);
  const problems = Object.entries(invariantProblems(on)).filter(([, found]) => found.length > 0);
  expect(problems, 'every invariant').toEqual([]);
  return off.file;
}

describe("Return twice at the end of an alert's text leaves the alert (#2070)", () => {
  for (const doc of ['> [!NOTE]⏎> text‸', '> [!NOTE]⏎> text‸⏎⏎after', '> [!tip] A title⏎> text‸']) {
    for (const keys of [
      ['Enter', 'Enter', X],
      ['Mod-Enter', 'Mod-Enter', X],
    ] as const) {
      it(`${doc}, ${keys.map(String).join(' ')}`, () => {
        const file = expectAlike(doc, [...keys]);
        const html = micromark(file);
        expect(html).toMatch(/<\/blockquote>\n<p>x<\/p>/);
        expect(html.match(/<blockquote>/g)).toHaveLength(1);
      });
    }
  }
});
