// @vitest-environment happy-dom
// The keys on #1518's shapes, with Track Changes on and off: Return before and right after a quote
// line's `>` (the editor's Return continues the quote, and makes an item), and Backspace or Delete
// of the `>` of a line of an item under a blank quote line. The deletion wrote the item's
// replacement with its closer after a line of code, which micromark reads as code; #1692 refused
// it, and it is written now as a replacement of the quote, with the closer alone after the code
// (#1518). The suite's invariants hold in every script.
import { expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const cases: [doc: string, keys: Step[]][] = [
  ['> - one⏎‸>     two', ['Enter']],
  ['> 1. one⏎>‸ two⏎>     three', ['Enter']],
  ['> - one⏎>⏎[>]   two⏎>     three', ['Backspace']],
  ['> - one⏎>⏎‸>   two⏎>     three', ['Delete']],
  ['> - one⏎>⏎>‸   two⏎>     three', ['Backspace']],
  // #1518's comment: a quote inside an item that ends in code, and Return at its end.
  ['- a⏎⏎  > q⏎  >     r‸', ['Enter']],
  // With a paragraph or another quote after the quote (the review of #1759).
  ['> - one⏎‸>     two⏎⏎after', ['Enter']],
  ['> 1. one⏎>‸ two⏎>     three⏎⏎> other', ['Enter']],
  ['> - one⏎>⏎[>]   two⏎>     three⏎⏎after', ['Backspace']],
  ['> - one⏎>⏎‸>   two⏎>     three⏎⏎after', ['Delete']],
];

for (const tc of [false, true]) {
  for (const [doc, keys] of cases) {
    it(`${doc}, ${JSON.stringify(keys)}, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({ name: doc, doc, keys, tc, expect: {} });
      const problems = Object.entries(invariantProblems(result)).filter(
        ([, found]) => found.length,
      );
      expect(problems, result.file).toEqual([]);
      // Written, as with Track Changes off (refused before, #1692).
      expect(result.refusals).toEqual([]);
    });
  }
}
