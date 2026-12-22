// The narrowed reading of a write (`readsOtherMicromark` over the paragraphs a key changes) reads
// the link reference definitions of the labels those paragraphs use after them, so that their
// references resolve as in the whole file (the review of #2162). Only those: with every definition
// of the file after them, a key beside another person's mark in a 1 MB file with 5,000 definitions
// read 429 ms where it read 3 (the review of #2165). The places of the file's labels are read once
// for each text. A timing test: it runs with REDLINES_COST set; the bound is a ratio to the same
// key in the same file without definitions, which follows the machine.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { bo, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { readsOtherMicromark } from './widen.ts';

const timed = it.skipIf(!process.env['REDLINES_COST']);

/** About 1 MB: paragraphs that use labels, Bo's insertion in one, and `count` definitions. */
function documentOf(count: number): string {
  const paragraphs = Array.from(
    { length: 8500 },
    (_, i) => `Paragraph ${i} has *some* words and a [link][r${i % 50}] and more text to fill it.`,
  );
  const definitions = Array.from({ length: count }, (_, i) => `[r${i}]: https://example.org/${i}`);
  const text = file(paragraphs.join('\n\n') + (count > 0 ? `\n\n${definitions.join('\n')}` : ''));
  const at = text.indexOf('Paragraph 6000 has') + 25;
  const edit = { from: at, to: at, insert: ' bo ' };
  return applyChanges(text, trackedEdit(text, edit, context(bo, ['bqzz', 'bqzy'])));
}

/** The fastest of five reads of a `*` typed beside `*some*`, each in a file of its own. */
function fastestRead(doc: string): number {
  let fastest = Infinity;
  for (let run = 0; run < 6; run++) {
    // (a file of its own each time: the labels read for one are not known for the next)
    const text = `Run ${run}. ${doc}`;
    const at = text.indexOf('*some*', text.indexOf('Paragraph 6000 has'));
    const start = performance.now();
    readsOtherMicromark(text, [{ from: at, to: at, insert: '*' }]);
    if (run > 0) fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

describe('the narrowed reading in a file with many definitions', () => {
  timed(
    'reads only the definitions its paragraphs use: at most twice the read with none, plus 2 ms',
    () => {
      const none = fastestRead(documentOf(0));
      for (const count of [1, 100, 5000]) {
        const ours = fastestRead(documentOf(count));
        console.log(
          `cost: the narrowed reading, ${count} definitions: ${ours.toFixed(2)} ms, ${none.toFixed(2)} ms with none`,
        );
        expect(ours, `${count} definitions`).toBeLessThan(2 * none + 2);
      }
    },
    300_000,
  );
});
