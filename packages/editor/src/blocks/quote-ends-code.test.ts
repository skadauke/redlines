// @vitest-environment happy-dom
// The keys on #1518's shapes, with Track Changes on and off: Return before and right after a quote
// line's `>` (the editor's Return continues the quote, and makes an item), and Backspace or Delete
// of the `>` of a line of an item under a blank quote line. The deletion wrote the item's
// replacement with its closer after a line of code, which micromark reads as code; it is refused
// now, with an existing refusal's words, and the file is as it was. The suite's invariants hold in
// every script.
import { expect, it } from 'vitest';
import { invariantProblems, runScript, type Step } from './script.ts';

const cases: [doc: string, keys: Step[]][] = [
  ['> - one⏎‸>     two', ['Enter']],
  ['> 1. one⏎>‸ two⏎>     three', ['Enter']],
  ['> - one⏎>⏎[>]   two⏎>     three', ['Backspace']],
  ['> - one⏎>⏎‸>   two⏎>     three', ['Delete']],
  ['> - one⏎>⏎>‸   two⏎>     three', ['Backspace']],
];

for (const tc of [false, true]) {
  for (const [doc, keys] of cases) {
    it(`${doc}, ${JSON.stringify(keys)}, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({ name: doc, doc, keys, tc, expect: {} });
      const problems = Object.entries(invariantProblems(result)).filter(
        ([, found]) => found.length,
      );
      expect(problems, result.file).toEqual([]);
      if (result.refusals.length > 0) expect(result.file).toBe(result.start);
    });
  }
}
