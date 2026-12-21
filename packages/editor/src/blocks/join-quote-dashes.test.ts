// @vitest-environment happy-dom
// Delete at the end of a paragraph right above a quote (#2056): the quote's text joins the
// paragraph, and its lazy `--` or `=` lines, or dashes right under it, would underline the joined
// text as a heading. They are kept as they read, by the rule Backspace at a quote's start keeps
// them by (#1979): with Track Changes on and off, with and without another person's split or
// insertion in the quote's text, at the top level and in a quote. Each row either keeps the file as
// it was or makes the join so that every invariant holds and micromark reads the same text, lists,
// rules and headings as before, out of the quote.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

const BELOW = ['--', '---', '----', '  ---', '===', '=', '-', '***', 'more⏎--', '> more⏎--', ''];
const PLACES: { name: string; above: string; first: string; rest: string; out: RegExp }[] = [
  { name: 'at the top level', above: 'Above.‸⏎⏎', first: '> ', rest: '', out: /^Above\.two/m },
  {
    name: 'in a quote',
    above: '> Above.‸⏎>⏎',
    first: '> > ',
    rest: '> ',
    out: /^> Above\.two/m,
  },
  { name: 'in an item', above: '- Above.‸⏎', first: '  > ', rest: '  ', out: /^- Above\.two/m },
];
// What follows: nothing, a final newline, a paragraph after a blank line, a line of the place's own.
const ENDS = ['', '⏎', '⏎⏎End.', '⏎{rest}after'];
const MARKS: { name: string; mark: string; others?: string }[] = [
  { name: 'no mark', mark: 'two' },
  { name: 'Bo’s insertion in its text', mark: 'two<ins> x</ins>', others: 'bo' },
  { name: 'Bo’s split on its line', mark: 'two<split>', others: 'bo' },
];

/** What micromark reads, without the quotes and the paragraphs' tags: the text, the headings, the
 * rules and the lists. */
const reading = (markdown: string) =>
  micromark(markdown)
    .replace(/<\/?(?:blockquote|p)>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .replace(/Above\. ?two/, 'Above.two')
    .trim();

describe('Delete at the end of a paragraph above a quote with dashes: kept, or right (#2056)', () => {
  for (const { name: where, above, first, rest, out } of PLACES) {
    for (const below of BELOW) {
      const under = below
        ? `⏎${below
            .split('⏎')
            .map((line) => rest + line)
            .join('⏎')}`
        : '';
      for (const { name, mark, others } of MARKS) {
        for (const end of ENDS) {
          const doc = `${above}${first}${mark}${under}${end.replace('{rest}', rest || '> ')}`;
          for (const tc of [true, false]) {
            it(`${doc}, ${where}, ${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
              const result = runScript({
                name: doc,
                doc,
                keys: ['Delete'],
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
              expect(after, 'the text is joined').toMatch(out);
              expect(reading(after), 'reads as it did, joined').toBe(reading(before));
            });
          }
        }
      }
    }
  }
});

describe('Delete at the end of a paragraph above a quote with dashes: the file (#2056)', () => {
  it.each([
    ['Above.‸⏎⏎> two⏎--', 'Above.two⏎\\--'],
    ['Above.‸⏎⏎> two⏎---', 'Above.two⏎⏎---'],
    ['Above.‸⏎⏎> two⏎-', 'Above.two⏎⏎-'],
    ['Above.‸⏎⏎> two⏎===', 'Above.two⏎\\==='],
    ['Above.‸⏎⏎> two⏎more⏎--', 'Above.two⏎more⏎\\--'],
    ['> a⏎>⏎> Above.‸⏎>⏎> > two⏎> ---', '> a⏎>⏎> Above.two⏎>⏎> ---'],
  ])('%s', (doc, wanted) => {
    const result = runScript({ name: doc, doc, keys: ['Delete'], tc: false, expect: {} });
    expect(result.refusals).toEqual([]);
    expect(result.file.replace(/\n+$/, '')).toBe(wanted.replaceAll('⏎', '\n'));
    expect(reading(newestView(result.file).text)).toBe(reading(newestView(result.start).text));
  });
});

describe('Delete above a quote whose rule ends the file in a quote or an item, tracked (#2056)', () => {
  // The format would write the replacement's closer on the rule, which would make it text: the key
  // asks whether to make the edit without tracking, and makes nothing until it is answered.
  it.each(['> Above.‸⏎>⏎> > two⏎> ---', '- Above.‸⏎  > two⏎  ---'])('%s', (doc) => {
    const result = runScript({ name: doc, doc, keys: ['Delete'], tc: true, expect: {} });
    expect(result.file).toBe(result.start);
    expect(result.refusals).toEqual([
      "This join can't be tracked: the line of dashes or equals signs under the text would read differently.",
    ]);
  });
});
