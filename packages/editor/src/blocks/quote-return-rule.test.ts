// @vitest-environment happy-dom
// Return at the end of a quote right above a rule or an item, Track Changes on (#2069): the
// paragraph under the quote that Track Changes off writes, as a tracked insertion, not the letter
// typed into the quote's line.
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

describe('Return at the end of a quote above a rule or an item (#2069)', () => {
  for (const [doc, wanted] of [
    ['> two‸⏎---', '> two⏎⏎x⏎⏎---'],
    ['- > two‸⏎- b', '- > two⏎⏎  x⏎⏎- b'],
  ] as const) {
    for (const keys of [
      ['Enter', X],
      ['Enter', 'Enter', X],
      ['Mod-Enter', X],
    ] as const) {
      it(`${doc}, ${keys.map(String).join(' ')}`, () => {
        const file = expectAlike(doc, [...keys]);
        // ↩ and ⌘↩ open a paragraph in the quote; ↩ twice leaves it, a paragraph under it.
        if (keys.length !== 3) return;
        expect(file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
      });
    }
  }
});
