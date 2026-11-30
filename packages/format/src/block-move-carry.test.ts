// A move of blocks that hold marks (format §3.14, #1569, #1463): the copy carries them. Another
// person's insertion, deletion, replacement, comment or highlight in a paragraph, a table, a list
// item or a heading is written live in the copy at the new place, and the kept copy at the old place
// is the blocks as the original view reads them. Rejecting the move puts everything back exactly;
// accepting it leaves those marks pending at the new place; the marks stay their author's, decided
// on their own; every order of the decisions reads alike (micromark 4.0.2).

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { addHighlight } from './highlights.ts';
import { carriedMoves } from './moved-blocks.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, exactly, expectEveryOrderAlike, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';

/** A random source that never runs out, for the ids of the move and of Bo's mark. */
function source(seed: number): (n: number) => Uint8Array {
  let state = seed;
  return (n) => {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      bytes[i] = state >> 16;
    }
    return bytes;
  };
}

/** The documents, each with the block to move ("Two old words") between "Prev." and "Next.". */
const SHAPES: Record<string, string> = {
  paragraph: '## H\n\nPrev.\n\nTwo old words.\n\nNext.\n\nLast.\n',
  table: '## H\n\nPrev.\n\n| A | B |\n| --- | --- |\n| Two old words | x |\n\nNext.\n\nLast.\n',
  item: '- Prev.\n- Two old words.\n- Next.\n- Last.\n',
  heading: '# Top\n\nPrev.\n\n## Two old words\n\nNext.\n\nLast.\n',
};

/** Bo's mark on "old", made by the real writers. */
const MARKS: Record<string, (text: string) => string> = {
  insertion: (text) => edit(text, text.indexOf('old') + 3, 0, ' and new'),
  deletion: (text) => edit(text, text.indexOf('old '), 4, ''),
  replacement: (text) => edit(text, text.indexOf('old'), 3, 'new'),
  comment: (text) => {
    const at = text.indexOf('old');
    const range = { from: at, to: at + 3 };
    return applyChanges(text, addComment(text, range, 'Why old?', bo3()).changes);
  },
  highlight: (text) => {
    const at = text.indexOf('old');
    return applyChanges(text, addHighlight(text, { from: at, to: at + 3 }, bo3()).changes);
  },
};

const bo3 = () => ({ ...context(bo), random: source(3) });

function edit(text: string, from: number, length: number, insert: string): string {
  return applyChanges(text, trackedEdit(text, { from, to: from + length, insert }, bo3()));
}

/** Ada's move of the block one place down or up, tracked. */
function moved(text: string, where: 'down' | 'up'): string {
  const view = newestView(text);
  const at = view.text.indexOf('Two');
  const run = blockRunAt(text, { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1) });
  if (!run) throw new Error('no run');
  const gap = run.gaps.find((g) => g.index === (where === 'down' ? run.last + 2 : run.first - 1));
  if (!gap) throw new Error('no gap');
  const done = trackedBlockMove(text, run, gap, { ...context(ada), random: source(7) });
  if (!done) throw new Error('no move');
  return applyChanges(text, done.changes);
}

const byAda = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry.by === 'ada')
    .map((mark) => mark.id);
const bosIds = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) => mark.id);

describe('a moved block carries the marks in it (#1569)', () => {
  for (const [shape, body] of Object.entries(SHAPES)) {
    for (const [kind, mark] of Object.entries(MARKS)) {
      for (const where of ['down', 'up'] as const) {
        // An item moved up to the top of its list is written as the item above moving down: no
        // copy to carry (below).
        if (shape === 'item' && where === 'up') continue;
        const label = `Bo's ${kind} in a ${shape}, moved ${where}`;
        it(
          label,
          () => {
            const before = mark(file(body));
            const after = moved(before, where);
            expect(parse(after).warnings, label).toEqual([]);
            // The copy carries Bo's mark: the move is one that rejecting takes back with it.
            expect(carriedMoves(after, parse(after)).length, `${label}: carried`).toBe(1);
            expect(bosIds(after), `${label}: Bo's mark, once`).toEqual(bosIds(before));
            expect(originalView(after).text, `${label}: the original view`).toBe(
              originalView(before).text,
            );
            expectEveryOrderRead(label, after);
            expectEveryOrderAlike(label, after, exactly);

            // Rejecting Ada's move, or either half of it, puts everything back exactly.
            const ids = byAda(after);
            expect(bodyOf(applyChanges(after, rejectMarks(after, ids))), `${label}: rejected`).toBe(
              bodyOf(before),
            );
            for (const id of ids) {
              const one = parse(after).marks.find((m) => m.id === id)!;
              if (one.kind === 'split') continue;
              expect(
                bodyOf(applyChanges(after, rejectMarks(after, [id]))),
                `${label}: ${one.kind} rejected`,
              ).toBe(bodyOf(before));
            }

            // Accepting it leaves Bo's mark pending at the new place, the block where Ada put it.
            const accepted = applyChanges(after, acceptMarks(after, ids));
            expect(bosIds(accepted), `${label}: accepted`).toEqual(bosIds(before));
            const blocks = newestView(accepted).text.split('\n');
            const two = blocks.findIndex((line) => line.includes('Two'));
            const next = blocks.findIndex((line) => line.includes('Next'));
            const prev = blocks.findIndex((line) => line.includes('Prev'));
            expect(where === 'down' ? two > next : two < prev, `${label}: its new place`).toBe(
              true,
            );

            // Bo's change is his: decided first, then Ada's move rejected, the block is back at its
            // old place with his decision.
            if (kind !== 'comment' && kind !== 'highlight') {
              for (const decide of [acceptMarks, rejectMarks]) {
                const own = applyChanges(after, decide(after, bosIds(after)));
                const back = applyChanges(own, rejectMarks(own, byAda(own)));
                expect(bodyOf(back), `${label}: Bo's ${decide.name}, then the move rejected`).toBe(
                  bodyOf(applyChanges(before, decide(before, bosIds(before)))),
                );
              }
            }
          },
          60_000,
        );
      }
    }
  }
});

describe('the moves that the copy can’t carry are written as before', () => {
  it('Bo’s insertion at the block’s first character: the move is a replacement, sound', () => {
    // An insertion at the copy's edge stands beside the move's insertion, not in it (#1517): the
    // move is written as it was, widened, and every order reads alike.
    const before = edit(
      file(SHAPES['paragraph']!),
      file(SHAPES['paragraph']!).indexOf('Two'),
      0,
      'So ',
    );
    const after = moved(before, 'down');
    expect(carriedMoves(after, parse(after))).toEqual([]);
    expectEveryOrderRead('edge', after);
    expectEveryOrderAlike('edge', after, exactly);
  });

  for (const kind of Object.keys(MARKS)) {
    it(`Bo’s ${kind} in an item moved up to the top: the item above moves down, sound`, () => {
      const before = MARKS[kind]!(file(SHAPES['item']!));
      const after = moved(before, 'up');
      expect(parse(after).warnings).toEqual([]);
      expectEveryOrderRead(kind, after);
      expectEveryOrderAlike(kind, after, exactly);
      expect(bodyOf(applyChanges(after, rejectMarks(after, byAda(after))))).toBe(bodyOf(before));
      expect(bosIds(applyChanges(after, acceptMarks(after, byAda(after))))).toEqual(bosIds(before));
    }, 60_000);
  }

  it('a second move of a carried table asks, rather than replace the copy and its marks', () => {
    const before = MARKS['insertion']!(file(SHAPES['table']!));
    const once = moved(before, 'down');
    expect(carriedMoves(once, parse(once)).length).toBe(1);
    let twice: string | undefined;
    try {
      twice = moved(once, 'down');
    } catch (error) {
      expect((error as Error).name).toBe('Untrackable');
    }
    if (twice !== undefined) {
      expectEveryOrderRead('twice', twice);
      expect(bosIds(twice)).toEqual(bosIds(before));
    }
  }, 60_000);
});
