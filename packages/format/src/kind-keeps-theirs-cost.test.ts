// The cost of a change of kind over another person's change (#2252): the reading is made once for
// the command, on the blocks it changes and one block on each side, with the ledger (`excerptOf`),
// so that a long file costs what a short one does, in LF and CRLF and in a tight list. #2168's
// branch read the whole body where it found no blank line written as two line feeds: 1.9–19 s in
// CRLF, up to 4.5 s in a tight list.

import { describe, expect, it, vi } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat, withoutKindPast } from './formatting.ts';
import { file } from './test-helpers.ts';
import type { EditContext } from './types.ts';

const read = vi.hoisted(() => ({ longest: 0 }));
vi.mock('./widen.ts', async (original) => {
  const real = await original<typeof import('./widen.ts')>();
  return {
    ...real,
    ordersReadNear: (...args: Parameters<typeof real.ordersReadNear>) => {
      read.longest = Math.max(read.longest, args[0].length);
      return real.ordersReadNear(...args);
    },
  };
});

const ctx: EditContext = {
  author: { handle: 'ada', name: 'Ada Lovelace' },
  time: '2026-12-22T10:00Z',
};

/** About `size` characters of paragraphs (or of a tight list's items) with Cy's insertions, the
 * paragraph with Bo's in the middle, in LF or CRLF. */
function documentOf(size: number, eol: string, tight = false): string {
  const people: Record<string, string> = { k3x9: 'bo' };
  const LETTERS = 'bcdfghjkmnpqrstvwxz';
  const blocks: string[] = [];
  for (let n = 0; blocks.join('\n\n').length < size / 2; n++) {
    const id = `${LETTERS[n % 19]}${LETTERS[Math.floor(n / 19) % 19]}${LETTERS[Math.floor(n / 361) % 19]}2`;
    people[id] = 'cy';
    blocks.push(`${tight ? '- ' : ''}p${n} some <!--ins ${id}-->more <!--/${id}-->text.`);
  }
  const sep = tight ? '\n' : '\n\n';
  const half = Math.floor(blocks.length / 2);
  const body = [
    blocks.slice(0, half).join(sep),
    'a1 one <!--ins k3x9-->Z<!--/k3x9-->two.',
    blocks.slice(half).join(sep),
  ].join('\n\n');
  return file(body, people).replaceAll('\n', eol);
}

const heading = (text: string) => {
  const at = text.indexOf('a1') + 1;
  return applyChanges(
    text,
    trackedFormat(text, { from: at, to: at }, { kind: 'block', to: 'h2' }, ctx).changes,
  );
};

describe('the reading of a change of kind is bounded (#2252)', () => {
  for (const [name, eol, tight] of [
    ['LF', '\n', false],
    ['CRLF', '\r\n', false],
    ['a tight list, LF', '\n', true],
    ['a tight list, CRLF', '\r\n', true],
  ] as const) {
    it(`reads at most 8 KB in 200 KB: ${name}`, () => {
      read.longest = 0;
      const after = heading(documentOf(200_000, eol, tight));
      expect(after).toMatch(/<!--fmt [a-z0-9]{4} was=p-->\r?\n\r?\n## a1 one <!--ins k3x9-->/);
      // The excerpt and the ledger: the ledger of 200 KB of Cy's marks is long, the body short.
      expect(read.longest).toBeLessThan(8_192 + documentOf(200_000, eol, tight).length / 3);
    });
  }
});

// A timing test, run with REDLINES_COST set as the others are: a busy machine can't time it.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a change of kind over Bo’s change',
  () => {
    const time = (run: () => unknown) => {
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        run();
        runs.push(performance.now() - t);
      }
      return runs.toSorted((a, b) => a - b)[2]!;
    };
    for (const [name, eol, tight] of [
      ['LF', '\n', false],
      ['CRLF', '\r\n', false],
      ['a tight list', '\n', true],
    ] as const) {
      it(`costs at most 1.5× the write before #2252 at 0.5 MB, and as much at 1 MB as at 100 KB: ${name}`, () => {
        const half = documentOf(500_000, eol, tight);
        const before = time(() => withoutKindPast(() => heading(half)));
        const now = time(() => heading(half));
        expect(now).toBeLessThan(before * 1.5 + 20);
        const small = time(() => heading(documentOf(100_000, eol, tight)));
        const large = time(() => heading(documentOf(1_000_000, eol, tight)));
        // The write itself grows with the file (its parse); the reading doesn't.
        expect(large - small).toBeLessThan(Math.max(before, 50) * 3);
      }, 120_000);
    }
  },
);
