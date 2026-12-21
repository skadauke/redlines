// @vitest-environment happy-dom
// Backspace at the start of a quote's text above `--`, `===`, `=` or a rule (#1979): out of the
// quote, such a line would underline the text as a heading. The matrix of #1951's, for a quote: with
// Track Changes on and off, with and without another person's split or insertion, and with the
// author's own split, under nothing and under a paragraph. Each row either keeps the file as it
// was, in words, or takes the quote mark away so that every invariant of the suite holds and
// micromark reads as many headings and rules as it did: never a heading the key made.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

const BELOW = ['--', '---', '===', '=', '-', ' --', '***', '--⏎> three', '> more⏎--'];
const ABOVE = ['', 'Above.⏎⏎'];
const MARKS: { name: string; mark: string; others?: string }[] = [
  { name: 'no mark', mark: 'two' },
  { name: 'Bo’s split on its line', mark: 'two<split>', others: 'bo' },
  { name: 'Bo’s insertion in its text', mark: 'two<ins> x</ins>', others: 'bo' },
  { name: 'the author’s own split', mark: 'two<split>' },
];

const tags = (markdown: string) => micromark(markdown).match(/<(h\d|hr)/g) ?? [];

describe('Backspace at the start of a quote above dashes, `=` and rules: kept, or right', () => {
  for (const above of ABOVE) {
    for (const below of BELOW) {
      for (const { name, mark, others } of MARKS) {
        const doc = `${above}> ‸${mark}⏎${below}`;
        for (const tc of [true, false]) {
          it(`${doc}, ${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
            const result = runScript({
              name: doc,
              doc,
              keys: ['Backspace'],
              tc,
              expect: {},
              ...(others ? { others } : {}),
            });
            if (result.refusals.length > 0) {
              expect(result.file, 'refused: the file is as it was').toBe(result.start);
              return;
            }
            const problems = Object.entries(invariantProblems(result)).filter(
              ([, found]) => found.length > 0,
            );
            expect(problems, 'every invariant').toEqual([]);
            const before = newestView(result.start).text;
            const after = newestView(result.file).text;
            expect(after, 'the text is out of its quote').toMatch(/^two/m);
            expect(tags(after), 'as many headings and rules').toEqual(tags(before));
          });
        }
      }
    }
  }
});

describe('Backspace at the start of a quote above dashes: the file (#1979)', () => {
  // Byte for byte, Track Changes off: the lazy line escaped, the rule parted by a blank line.
  it.each([
    ['> ‸two⏎--', 'two⏎\\--'],
    ['> ‸two⏎---', 'two⏎⏎---'],
    ['> ‸two⏎===', 'two⏎\\==='],
    ['Above.⏎⏎> ‸two⏎--', 'Above.⏎⏎two⏎\\--'],
    ['> ‸two⏎--⏎> three', 'two⏎\\--⏎three'],
  ])('%s', (doc, wanted) => {
    const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: false, expect: {} });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
  });
});
