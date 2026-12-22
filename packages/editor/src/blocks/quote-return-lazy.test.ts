// @vitest-environment happy-dom
// Return at the end of a quote's line whose next line is lazy, without the quote's `>` (#2092): the
// text after the Return stays in the quote, Track Changes on and off giving the same file.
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

describe("Return in a quote's line above a lazy line keeps the lazy text in the quote (#2092)", () => {
  for (const doc of ['> two‸⏎after', '> two‸⏎after⏎⏎End.', '> one⏎> two‸⏎after']) {
    it(doc, () => {
      const file = expectAlike(doc, ['Enter', X]);
      const html = micromark(file);
      // One quote, which holds the text after the Return, the letter with it.
      expect(html.match(/<blockquote>/g)).toHaveLength(1);
      const quote = /<blockquote>([\s\S]*)<\/blockquote>/.exec(html)?.[1] ?? '';
      expect(quote).toContain('two');
      expect(quote).toContain('after');
      expect(quote).toMatch(/<p>x/);
    });
  }
});
