// The cases of the matrices of Backspace at the start of a quote above dashes (#1979, #2060), shared
// by the test files that run them in parts: one worker holds about 3000 rows.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

export const BELOW = [
  '--',
  '---',
  '----',
  '--- ',
  '  ---',
  '===',
  '=',
  '-',
  ' --',
  '***',
  '--⏎> three',
  '> more⏎--',
  // Lazy text before the dashes: more of the paragraph, whose dashes are past it (review of #2085).
  'more⏎--',
  'more⏎---',
  'more⏎=',
  'more⏎-',
  'more⏎again⏎--',
];
// What follows: nothing, or a paragraph after a blank line.
export const AFTER = ['', '⏎⏎Tail'];
/** Where the quote is: its first line's prefix, the prefix of the lines below it, and how its text
 * starts once out of it. */
export const PLACES: { name: string; first: string; rest: string; out: RegExp }[] = [
  { name: 'at the top level', first: '> ', rest: '', out: /^two/m },
  { name: 'in a quote', first: '> > ', rest: '> ', out: /^> two/m },
  { name: 'in a list item', first: '- > ', rest: '  ', out: /^- two/m },
];
export const MARKS: { name: string; mark: string; others?: string }[] = [
  { name: 'no mark', mark: 'two' },
  { name: 'Bo’s split on its line', mark: 'two<split>', others: 'bo' },
  { name: 'Bo’s insertion in its text', mark: 'two<ins> x</ins>', others: 'bo' },
  { name: 'the author’s own split', mark: 'two<split>' },
];

/** What micromark reads, without the quotes and the paragraphs' tags (a list's tightness): the
 * text, the headings, the rules and the lists. */
export const reading = (markdown: string) =>
  micromark(markdown)
    .replace(/<\/?(?:blockquote|p)>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();

/** The matrix of #1979 under each of `aboves`: every row keeps the file, or takes the quote mark away
 * so that every invariant holds and micromark reads as before, out of the quote. */
export function backspaceAboveDashes(aboves: readonly string[], title: string): void {
  describe(`Backspace at the start of a quote above dashes, \`=\` and rules: kept, or right, ${title}`, () => {
    for (const { name: where, first, rest, out } of PLACES) {
      for (const above of aboves) {
        for (const below of BELOW) {
          const under = below
            .split('⏎')
            .map((line) => rest + line)
            .join('⏎');
          for (const { name, mark, others } of MARKS) {
            for (const tail of AFTER) {
              const doc = `${above}${first}‸${mark}⏎${under}${tail}`;
              for (const tc of [true, false]) {
                it(`${doc}, ${where}, ${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
                  const result = runScript({
                    name: doc,
                    doc,
                    keys: ['Backspace'],
                    tc,
                    expect: {},
                    ...(others ? { others } : {}),
                  });
                  if (result.file === result.start) return;
                  expect(result.refusals, 'a refusal changes nothing').toEqual([]);
                  const problems = Object.entries(invariantProblems(result)).filter(
                    ([, found]) => found.length > 0,
                  );
                  // Known: a top-level quote under a table, Bo's insertion and a lazy ` --`: the
                  // format's finer form reads otherwise by a space in one order of decisions (#2108).
                  const known =
                    above.startsWith('|') &&
                    rest === '' &&
                    tc &&
                    others &&
                    mark.includes('<ins>') &&
                    below === ' --';
                  expect(problems, 'every invariant').toEqual(
                    known ? [['decisions', expect.any(Array)]] : [],
                  );
                  const before = newestView(result.start).text;
                  const after = newestView(result.file).text;
                  expect(after, 'the text is out of its quote').toMatch(out);
                  expect(reading(after), 'reads as it did, out of its quote').toBe(reading(before));
                });
              }
            }
          }
        }
      }
    }
  });
}
