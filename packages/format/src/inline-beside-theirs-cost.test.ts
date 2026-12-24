// The cost of an inline format beside another person's pending change (#2488): the write and its
// checks read the paragraph, not the file, with LF or CRLF line breaks. A timing test: it runs with
// REDLINES_COST set, as the others do, since a busy machine can't time it.
import { describe, expect, it } from 'vitest';
import { trackedFormat } from './formatting.ts';
import { ada, context, file } from './test-helpers.ts';

const bold = { kind: 'inline', format: 'bold', on: true } as const;

/** The median time of `run`, in ms. */
function median(run: () => void): number {
  const times: number[] = [];
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[3]!;
}

/** Bold on `and` in the middle of a file of `paragraphs` paragraphs, with Bo's insertion beside it
 * or not, and `elsewhere` more of his insertions spread through the file. */
function bolding(paragraphs: number, eol: string, beside: boolean, elsewhere = 0): number {
  const body = Array.from({ length: paragraphs }, (_, i) =>
    elsewhere > 0 && i % Math.ceil(paragraphs / elsewhere) === 0
      ? `Words <!--ins e${String(i % 1000).padStart(3, '0')}-->of<!--/e${String(i % 1000).padStart(3, '0')}--> paragraph ${i} here.`
      : `Words of paragraph ${i} here.`,
  );
  body.splice(
    paragraphs >> 1,
    0,
    beside ? 'Bo <!--ins b2b2-->his<!--/b2b2--> and y.' : 'Bo his and y.',
  );
  const ids: Record<string, string> = { b2b2: 'bo' };
  for (const line of body)
    for (const [, id] of line.matchAll(/<!--ins (e\d{3})-->/g)) ids[id!] = 'bo';
  const text = file(body.join('\n\n') + '\n', ids).replaceAll('\n', eol);
  const from = text.indexOf(' and y.') + 1;
  return median(() =>
    trackedFormat(text, { from, to: from + 3 }, bold, context(ada, ['k3x9', 'm4n5'])),
  );
}

describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of Bold beside their change (#2488)',
  () => {
    for (const [name, eol] of [
      ['LF', '\n'],
      ['CRLF', '\r\n'],
    ] as const) {
      it(`grows with the paragraph, not with the file (${name})`, () => {
        bolding(10, eol, true);
        const small = bolding(100, eol, true);
        // About 0.5 MB.
        const large = bolding(16_000, eol, true);
        expect(large).toBeLessThan(Math.max(5 * small, small + 40));
        expect(large).toBeLessThan(300);
        // With 200 of his insertions elsewhere in the file.
        expect(bolding(16_000, eol, true, 200)).toBeLessThan(300);
        // A plain Bold, with nothing of his beside it, costs what it did: under the bar of the
        // format's own cost tests for a keystroke-sized write in a 0.5 MB file.
        expect(bolding(16_000, eol, false)).toBeLessThan(150);
      });
    }
  },
);
