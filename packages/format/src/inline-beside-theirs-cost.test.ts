// The cost of an inline format beside another person's pending change (#2488): the write and its
// checks read the paragraph, not the file. A timing test: it runs with REDLINES_COST set, as the
// others do, since a busy machine can't time it.
import { describe, expect, it } from 'vitest';
import { trackedFormat } from './formatting.ts';
import { ada, context, file } from './test-helpers.ts';

const bold = { kind: 'inline', format: 'bold', on: true } as const;

/** The median time of `run`, in ms. */
function median(run: () => void): number {
  const times: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[4]!;
}

describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of Bold beside their change (#2488)',
  () => {
    it('grows with the paragraph, not with the file', () => {
      const at = (paragraphs: number) => {
        const body = Array.from({ length: paragraphs }, (_, i) => `Words of paragraph ${i} here.`);
        body.push('Bo <!--ins b2b2-->his<!--/b2b2--> and y.');
        const text = file(body.join('\n\n') + '\n', { b2b2: 'bo' });
        const from = text.lastIndexOf('and');
        return median(() =>
          trackedFormat(text, { from, to: from + 3 }, bold, context(ada, ['k3x9', 'm4n5'])),
        );
      };
      at(10);
      const small = at(100);
      const large = at(10_000);
      expect(large).toBeLessThan(Math.max(5 * small, small + 40));
    });
  },
);
