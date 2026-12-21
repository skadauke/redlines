// @vitest-environment happy-dom
// The differential the review of #1951 asked for: Backspace at the start of a file's first item
// above `--`, `---`, `===` and a rule (under the item, indented, or under the next item), with
// Track Changes on and off, with and without another person's split or insertion, and with the
// author's own split, and (#1952) a heading item's own underline, a sublist and front matter. Each row either keeps the file as it was, in words (a refusal, or the
// question that stands for one), or takes the item out of its list so that every invariant of the
// suite holds, the newest view holds no item of `one`, and micromark reads as many headings and
// rules as it did: never a change the person didn't make, and never a heading the key made.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { invariantProblems, runScript } from './script.ts';

const BELOW = [
  '--',
  '---',
  '===',
  '=',
  '***',
  ' ---',
  '  ===',
  '- two⏎---',
  '- two⏎===',
  '* two⏎--',
  // A heading item's own underline, and a sublist above a lazy line (#1952).
  '  ---',
  '  --',
  '  - a⏎--',
  // A lazy line under the item's text, then dashes or `=` (#1952's review: a task item's).
  'lazy⏎--',
  'lazy⏎---',
  'lazy⏎===',
  '    - a',
];
// Right under front matter too (#1952), and a task item (#1952's review).
const PREFIXES = ['- ', '1. ', '- [ ] ', '> - ', '---⏎title: T⏎---⏎- ', '---⏎title: T⏎---⏎- [ ] '];
/** Where the mark goes, and whose it is. */
const MARKS: { name: string; mark: (below: string) => string | null; others?: string }[] = [
  { name: 'no mark', mark: () => '' },
  { name: 'Bo’s split on the item’s line', mark: () => 'one<split>', others: 'bo' },
  {
    name: 'Bo’s split on the next item’s line',
    mark: (below) => (below.includes('two') ? 'two<split>' : null),
    others: 'bo',
  },
  { name: 'Bo’s insertion in the item’s text', mark: () => 'one<ins> x</ins>', others: 'bo' },
  { name: 'Bo’s insertion at the start of the text', mark: () => '<ins>one</ins>', others: 'bo' },
  { name: 'the author’s own split', mark: () => 'one<split>' },
];

const tags = (markdown: string) => micromark(markdown).match(/<(h\d|hr)/g) ?? [];

describe('Backspace at a file’s first item above dashes, `=` and rules: kept, or right', () => {
  for (const prefix of PREFIXES) {
    for (const below of BELOW) {
      for (const { name, mark, others } of MARKS) {
        const placed = mark(below);
        if (placed === null) continue;
        const quote = prefix.startsWith('>') ? '> ' : '';
        let doc = `${prefix}‸one⏎${below
          .split('⏎')
          .map((line) => quote + line)
          .join('⏎')}`;
        if (placed.startsWith('one') || placed.startsWith('<ins>one')) {
          doc = doc.replace('one', placed);
        } else if (placed) {
          doc = doc.replace('two', placed);
        }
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
            // A paragraph whose line starts with a marker (Bo's insertion at the start of the
            // text, Track Changes off) reads as an HTML line in micromark, as it does at the base
            // and before the key: the format's reading of such a line, which Track Changes on
            // refuses to write. Every other invariant holds there.
            const markerStarts = /^(?:> )?<!--(?:ins|sub|del|split) /m.test(result.file);
            const problems = Object.entries(invariantProblems(result)).filter(
              ([invariant, found]) =>
                found.length > 0 && !(invariant === 'render' && markerStarts && !tc),
            );
            expect(problems, 'every invariant').toEqual([]);
            const before = newestView(result.start).text;
            const after = newestView(result.file).text;
            expect(after, 'the item is out of its list').not.toMatch(
              /^(?:> )?(?:[-*]|1\.) (?:\[ \] )?one/m,
            );
            expect(tags(after), 'as many headings and rules').toEqual(tags(before));
          });
        }
      }
    }
  }
});
