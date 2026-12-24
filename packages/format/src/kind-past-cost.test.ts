// A change of kind over another person's change (#2043, format §3.12) is checked in the paragraphs it
// is in, never in the whole file: the orders of deciding are those of the marks near it, each state
// read once, and no more of them than `ordersReadNear` reads. The parses a command makes don't grow
// with the marks elsewhere in the file (the second look at #2168: 24 marks above took 69 s), and
// marks in paragraphs below or above don't stop the change of kind from being kept.
import { describe, expect, it, vi } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { file } from './test-helpers.ts';
import type { EditContext } from './types.ts';

const counted = vi.hoisted(() => ({ parses: 0 }));
vi.mock('./parse.ts', async (original) => {
  const real = await original<typeof import('./parse.ts')>();
  return {
    ...real,
    parse: (...args: Parameters<typeof real.parse>) => {
      counted.parses++;
      return real.parse(...args);
    },
  };
});

const ctx: EditContext = {
  author: { handle: 'ada', name: 'Ada Lovelace' },
  time: '2026-12-22T10:00Z',
};
const LETTERS = 'bcdfghjkmnpqrstvwxz';

/** The `n`th id of the marks around the block, none of them k3x9. */
const idOf = (n: number) =>
  `${LETTERS[n % 19]}${LETTERS[Math.floor(n / 19) % 19]}${LETTERS[Math.floor(n / 361) % 19]}2`;

/** `above` paragraphs that each hold a pending insertion of Cy's, then the paragraph with Bo's,
 * then `below` such paragraphs. */
function documentWith(above: number, below = 0): string {
  const people: Record<string, string> = { k3x9: 'bo' };
  const paragraph = (n: number) => {
    const id = idOf(n);
    people[id] = 'cy';
    return `p${n} some <!--ins ${id}-->more <!--/${id}-->text.`;
  };
  const before = Array.from({ length: above }, (_, n) => paragraph(n));
  const after = Array.from({ length: below }, (_, n) => paragraph(above + n));
  return file(
    [...before, 'a1 one <!--ins k3x9-->Z<!--/k3x9-->two.', ...after, 'End.'].join('\n\n'),
    people,
  );
}

function checkboxes(text: string) {
  const at = text.indexOf('a1') + 1;
  return applyChanges(
    text,
    trackedFormat(text, { from: at, to: at }, { kind: 'block', to: 'task' }, ctx).changes,
  );
}

const KIND = /- \[ \] <!--fmt [a-z0-9]{4} was=p-->\n {2}a1 one <!--ins k3x9-->Z<!--\/k3x9-->two\./;

describe('a change of kind over another person’s change, checked near it (#2043)', () => {
  it('makes as many parses with 200 marks above as with 24', () => {
    const parses = (above: number) => {
      const text = documentWith(above);
      counted.parses = 0;
      expect(checkboxes(text), `${above} above`).toMatch(KIND);
      return counted.parses;
    };
    const few = parses(24);
    const many = parses(200);
    expect(many).toBe(few);
    // A bound of its own, so that a walk of the orders that grew with the file fails here first.
    expect(few).toBeLessThan(500); // 338 when written
  });

  for (const [above, below] of [
    [0, 2],
    [0, 6],
    [6, 0],
    [6, 6],
  ] as const) {
    it(`is kept with ${above} paragraphs of marks above and ${below} below`, () => {
      const after = checkboxes(documentWith(above, below));
      expect(after).toMatch(KIND);
      expect(parse(after).marks.filter((mark) => mark.entry.by === 'cy')).toHaveLength(
        above + below,
      );
    });
  }
});
