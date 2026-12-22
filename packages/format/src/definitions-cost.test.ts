// The narrowed reading of a write (`readsOtherMicromark` over the paragraphs a key changes) reads
// the link reference definitions of the labels those paragraphs use after them, so that their
// references resolve as in the whole file (the review of #2162). Only those: with every definition
// of the file after them, a key beside another person's mark in a 1 MB file with 5,000 definitions
// read 429 ms where it read 3 (the review of #2165). The places of the file's labels are read on
// the first key, and the keys after it in the same paragraph take them from it. A timing test: it runs with REDLINES_COST set; the bound is a ratio to the same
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

/**
 * The reads of keys typed one after another beside `*some*` in a file of its own: the first, and
 * the fastest of the five after it.
 */
function reads(doc: string, run: number): { first: number; next: number } {
  // (a file of its own: the labels read for one are not known for the next)
  let text = `Run ${run}. ${doc}`;
  const at = text.indexOf('*some*', text.indexOf('Paragraph 6000 has'));
  let first = Infinity;
  let next = Infinity;
  for (let key = 0; key < 6; key++) {
    const change = { from: at + key, to: at + key, insert: 'x' };
    const start = performance.now();
    readsOtherMicromark(text, [change]);
    const took = performance.now() - start;
    if (key === 0) first = took;
    else next = Math.min(next, took);
    text = applyChanges(text, [change]);
  }
  return { first, next };
}

/** The fastest of five files' reads (the first read of the run before them left out). */
function fastest(doc: string): { first: number; next: number } {
  const all = [0, 1, 2, 3, 4, 5].map((run) => reads(doc, run)).slice(1);
  return {
    first: Math.min(...all.map((read) => read.first)),
    next: Math.min(...all.map((read) => read.next)),
  };
}

describe('the narrowed reading in a file with many definitions', () => {
  timed(
    'reads only the definitions its paragraphs use: at most twice the read with none, plus 2 ms',
    () => {
      const none = fastest(documentOf(0));
      for (const count of [1, 100, 5000]) {
        const ours = fastest(documentOf(count));
        console.log(
          `cost: the narrowed reading, ${count} definitions: the first key ${ours.first.toFixed(2)} ms, ` +
            `the next ${ours.next.toFixed(2)} ms; ${none.first.toFixed(2)} and ${none.next.toFixed(2)} ms with none`,
        );
        expect(ours.first, `${count} definitions, the first key`).toBeLessThan(2 * none.first + 2);
        expect(ours.next, `${count} definitions, the next keys`).toBeLessThan(2 * none.next + 2);
      }
    },
    300_000,
  );
});
