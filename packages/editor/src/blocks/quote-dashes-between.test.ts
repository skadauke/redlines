// @vitest-environment happy-dom
// Backspace at the start of a quote with dashes between it and the next quote (#2060), with the
// cases of quote-dashes-cases.ts.
import { newestView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { MARKS, reading } from './quote-dashes-cases.ts';
import { invariantProblems, runScript } from './script.ts';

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
