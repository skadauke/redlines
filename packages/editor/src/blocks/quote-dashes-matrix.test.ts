// @vitest-environment happy-dom
// Backspace at the start of a quote's text above `--`, `===`, `=`, a rule or an empty item (#1979):
// out of the quote, such a line would underline the text as a heading. The matrix of #1951's, for a
// quote at the top level, in a quote and in a list item: with Track Changes on and off, with and
// without another person's split or insertion, and with the author's own split, under nothing and
// under a paragraph. Each row either keeps the file as it was (in words, or asking to make the edit
// untracked) or takes the quote mark away so that every invariant of the suite holds and micromark
// reads the same text, lists, rules and headings as before, out of the quote.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

const BELOW = [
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
];
const ABOVE = ['', 'Above.⏎⏎'];
/** Where the quote is: its first line's prefix, the prefix of the lines below it, and how its text
 * starts once out of it. */
const PLACES: { name: string; first: string; rest: string; out: RegExp }[] = [
  { name: 'at the top level', first: '> ', rest: '', out: /^two/m },
  { name: 'in a quote', first: '> > ', rest: '> ', out: /^> two/m },
  { name: 'in a list item', first: '- > ', rest: '  ', out: /^- two/m },
];
const MARKS: { name: string; mark: string; others?: string }[] = [
  { name: 'no mark', mark: 'two' },
  { name: 'Bo’s split on its line', mark: 'two<split>', others: 'bo' },
  { name: 'Bo’s insertion in its text', mark: 'two<ins> x</ins>', others: 'bo' },
  { name: 'the author’s own split', mark: 'two<split>' },
];

/** What micromark reads, without the quotes and the paragraphs' tags (a list's tightness): the
 * text, the headings, the rules and the lists. */
const reading = (markdown: string) =>
  micromark(markdown)
    .replace(/<\/?(?:blockquote|p)>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();

describe('Backspace at the start of a quote above dashes, `=` and rules: kept, or right', () => {
  for (const { name: where, first, rest, out } of PLACES) {
    for (const above of ABOVE) {
      for (const below of BELOW) {
        const under = below
          .split('⏎')
          .map((line) => rest + line)
          .join('⏎');
        for (const { name, mark, others } of MARKS) {
          const doc = `${above}${first}‸${mark}⏎${under}`;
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
              expect(problems, 'every invariant').toEqual([]);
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
});

describe('Backspace at the start of a quote with dashes between it and the next (#2060)', () => {
  // `> one⏎-⏎> two`: micromark reads a quote, an empty item and a quote; lezer, one quote. The key
  // takes the first one's `>` away and keeps the dashes and the quote after them as they were.
  const BETWEEN = ['-', ' -', '-  ', '=', '--', '---', '----', '--- ', '  ---', '   ---'];
  // A paragraph above: the replacement's closer must not stand on the dashes (review of #2067).
  const WHERE: { name: string; above: string; first: string; rest: string; out: RegExp }[] = [
    { name: 'at the top level', above: '', first: '> ', rest: '', out: /^one/m },
    { name: 'in a quote', above: '', first: '> > ', rest: '> ', out: /^> one/m },
    { name: 'under a paragraph', above: 'Above.⏎⏎', first: '> ', rest: '', out: /^one/m },
    {
      name: 'under a paragraph in a quote',
      above: '> Above.⏎>⏎',
      first: '> > ',
      rest: '> ',
      out: /^> one/m,
    },
  ];
  for (const { name: where, above, first, rest, out } of WHERE) {
    for (const between of BETWEEN) {
      for (const end of ['', '⏎', '⏎⏎Tail']) {
        for (const { name, mark, others } of MARKS) {
          const doc = `${above}${first}‸one${mark.slice('two'.length)}⏎${rest}${between}⏎${first}two${end}`;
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
              expect(problems, 'every invariant').toEqual([]);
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
});

describe('Backspace at the start of a quote above dashes: the file (#1979)', () => {
  // Byte for byte, Track Changes off: the lazy line escaped, the rule parted by a blank line.
  it.each([
    ['> ‸two⏎--', 'two⏎\\--'],
    ['> ‸two⏎---', 'two⏎⏎---'],
    ['> ‸two⏎===', 'two⏎\\==='],
    ['Above.⏎⏎> ‸two⏎--', 'Above.⏎⏎two⏎\\--'],
    ['> ‸two⏎--⏎> three', 'two⏎\\--⏎three'],
    // One dash is an empty item: a blank line keeps it one, as for a rule (the review of #2033).
    ['> ‸two⏎-', 'two⏎⏎-'],
    ['> > ‸two⏎> ---', '> two⏎>⏎> ---'],
    ['- > ‸two⏎  --', '- two⏎  \\--'],
    ['- > ‸two⏎  ---', '- two⏎⏎  ---'],
    // Dashes between two quotes (#2060): the quote after them stays one.
    ['> ‸one⏎-⏎> two', 'one⏎⏎-⏎> two'],
    ['> ‸one⏎-⏎> two⏎', 'one⏎⏎-⏎> two'],
    ['> ‸one⏎---⏎> two', 'one⏎⏎---⏎> two'],
    ['> ‸one⏎=⏎> two', 'one⏎\\=⏎two'],
    ['> > ‸one⏎> -⏎> > two', '> one⏎>⏎> -⏎> > two'],
  ])('%s', (doc, wanted) => {
    const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: false, expect: {} });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
  });
});
