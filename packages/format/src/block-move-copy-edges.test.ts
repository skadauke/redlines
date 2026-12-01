// Marks across the edge of a moved block's copy (format §3.14, #1517).
//
// A comment or a highlight there can't go back with the copy, and it stays where it is, keeping the
// end outside the copy, as text that a decision takes away leaves an annotation's marker. The rest of
// the copy is carried: rejecting the move takes the copy back with another person's changes in it,
// pending. Before, a comment across the copy's start, or one across its end, made the move an
// insertion and a deletion, and rejecting it took another person's change in the copy away with the
// copy (and with a comment across the end, two orders of the decisions read otherwise).
//
// A deletion across the copy's start joins the block before it to the copy, which no decision of the
// move can carry: it is a replacement of the unit that holds the whole move, as one across the copy's
// end is (`block-move-widened.test.ts`). Before, it was written at its grain, and rejecting the move
// took the half of it in the copy away with the copy and joined the block before it to the next.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { accept, acceptMarks, reject, rejectAll, rejectMarks } from './decide.ts';
import { addHighlight } from './highlights.ts';
import { carriedMoves } from './moved-blocks.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import {
  ada,
  blockLeaves,
  bo,
  bodyOf,
  context,
  exactly,
  expectEveryOrderAlike,
  file,
} from './test-helpers.ts';
import type { Person } from './types.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';

const cy: Person = { handle: 'cy', name: 'Cy Park', email: 'cy@example.org' };

/** A random source that never runs out, for the ids. */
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

/** The source offset of the newest view's last `find`, plus `plus` characters. */
function at(text: string, find: string, plus = 0): number {
  const view = newestView(text);
  return view.map.toSource(view.text.lastIndexOf(find) + plus, plus === 0 ? 1 : -1);
}

/** Ada moves the paragraph `Two old words.` down past the next one (`down`), or up past the one
 * before it (`up`). */
function moved(where: 'down' | 'up', crlf: boolean) {
  const blocks =
    where === 'down'
      ? ['## Notes', 'Two old words.', 'Next paragraph.', 'Last line.']
      : ['## Notes', 'Next paragraph.', 'Two old words.', 'Last line.'];
  let before = file(`${blocks.join('\n\n')}\n`, {});
  if (crlf) before = before.replace(/\n/g, '\r\n');
  const view = newestView(before);
  const start = view.map.toSource(view.text.indexOf('Two'), 1);
  const run = blockRunAt(before, { from: start, to: start })!;
  const index = where === 'down' ? run.last + 2 : run.first - 1;
  const gap = run.gaps.find((g) => g.index === index)!;
  const after = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  return { before, after };
}

/** Bo types `new ` before `old` in the copy. */
function boTypes(text: string): string {
  const where = at(text, 'old');
  return applyChanges(
    text,
    trackedEdit(
      text,
      { from: where, to: where, insert: 'new ' },
      { ...context(bo), random: source(5) },
    ),
  );
}

/** Cy's comment or highlight across the copy's start (from the block before it into `Two`) or its
 * end (from `words.` into the block after it). */
function noted(text: string, kind: 'cmt' | 'hl', edge: 'start' | 'end', where: 'down' | 'up') {
  const outside = where === 'down' ? ['paragraph.', 'Last'] : ['Notes', 'Next'];
  const range =
    edge === 'start'
      ? { from: at(text, outside[0]!), to: at(text, 'Two', 3) }
      : { from: at(text, 'words.'), to: at(text, outside[1]!, 3) };
  const ctx = { ...context(cy), random: source(9) };
  const done =
    kind === 'cmt' ? addComment(text, range, 'A note.', ctx) : addHighlight(text, range, ctx);
  return applyChanges(text, done.changes);
}

describe('a comment or a highlight across a moved copy’s edge (#1517)', () => {
  for (const kind of ['cmt', 'hl'] as const) {
    for (const edge of ['start', 'end'] as const) {
      for (const where of ['down', 'up'] as const) {
        for (const crlf of [false, true]) {
          it(`Cy's ${kind} across the copy's ${edge}, moved ${where}${crlf ? ', CRLF' : ''}: Bo's typing goes back with the copy`, () => {
            const { before, after: move } = moved(where, crlf);
            const after = noted(boTypes(move), kind, edge, where);
            const read = parse(after);
            expect(read.warnings).toEqual([]);
            const note = read.marks.find((mark) => mark.kind === kind)!;
            const typed = read.marks.find((mark) => mark.entry.by === 'bo')!;
            // The move carries Bo's insertion, and Cy's note is none of the copy's.
            const [carried] = carriedMoves(after, read);
            expect(carried?.inner.map((mark) => mark.id)).toEqual([typed.id]);
            expect(originalView(after).text).toBe(originalView(before).text);
            expectEveryOrderRead(kind, after);
            expectEveryOrderAlike(kind, after, exactly);
            // Rejecting the move from its card: the paragraph at its old place with Bo's typing in
            // it, pending, and Cy's note on the text outside the copy.
            const card = read.marks.filter((mark) => mark.entry.group !== undefined);
            const back = applyChanges(
              after,
              rejectMarks(
                after,
                card.map((mark) => mark.id),
              ),
            );
            const left = parse(back);
            expect(left.warnings).toEqual([]);
            expect(left.marks.map((mark) => mark.id).toSorted()).toEqual(
              [note.id, typed.id].toSorted(),
            );
            expect(newestView(back).text).toBe(newestView(boTypes(before)).text);
            expect(originalView(back).text).toBe(originalView(before).text);
            // Accepting it leaves both where they are, pending.
            const kept = applyChanges(
              after,
              acceptMarks(
                after,
                card.map((mark) => mark.id),
              ),
            );
            expect(
              parse(kept)
                .marks.map((mark) => mark.id)
                .toSorted(),
            ).toEqual([note.id, typed.id].toSorted());
            expect(newestView(kept).text).toBe(newestView(after).text);
            // Rejecting everything gives the file before the move.
            const none = applyChanges(after, rejectAll(after));
            expect(newestView(none).text).toBe(newestView(before).text);
            expect(parse(none).warnings).toEqual([]);
          }, 60_000);
        }
      }
    }
  }
});

describe('a comment or a highlight from a moved table’s last cell out past it (#1517)', () => {
  // The note's end is written after the move's closer and split: `| Q3 |<!--cmt…--> Bo
  // |<!--/ins--><!--split…--><!--/cmt-->`. The move's halves are decided together, as they were
  // while the note counted as the copy's: decided apart, the note's markers would wrap the split
  // with nothing between, and no decision could take it.
  for (const kind of ['cmt', 'hl'] as const) {
    for (const boDeletes of [false, true]) {
      for (const crlf of [false, true]) {
        it(`Cy's ${kind}${boDeletes ? ', Bo deleting a word in the copy' : ''}${crlf ? ', CRLF' : ''}`, () => {
          let before = file(
            '## Roadmap\n\n| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |\n\nA paragraph.\n\nLast.\n',
            {},
          );
          if (crlf) before = before.replace(/\n/g, '\r\n');
          const start = at(before, '| A |');
          const run = blockRunAt(before, { from: start, to: start })!;
          const gap = run.gaps.find((g) => g.index === run.last + 2)!;
          let text = applyChanges(
            before,
            trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
          );
          if (boDeletes) {
            text = applyChanges(
              text,
              trackedEdit(
                text,
                { from: at(text, 'Ada'), to: at(text, 'Ada', 3), insert: '' },
                { ...context(bo), random: source(5) },
              ),
            );
          }
          // From ` Bo` to the start of the paragraph after the copy, which the writer ends at the
          // table's end.
          const view = newestView(text);
          const range = {
            from: view.map.toSource(view.text.lastIndexOf(' Bo'), 1),
            to: view.map.toSource(view.text.lastIndexOf('Last.'), -1),
          };
          const ctx = { ...context(cy), random: source(9) };
          const done =
            kind === 'cmt'
              ? addComment(text, range, 'A note.', ctx)
              : addHighlight(text, range, ctx);
          const after = applyChanges(text, done.changes);
          expect(after).toMatch(/<!--split [a-z0-9]+--><!--\/[a-z0-9]+-->/);
          expect(parse(after).warnings).toEqual([]);
          expectEveryOrderRead(kind, after);
          expectEveryOrderAlike(kind, after, exactly);
          // Rejecting everything gives the blocks before the move (the note's marker stays on a line
          // of its own where the copy was, as it did before #1517's change).
          const none = applyChanges(after, rejectAll(after));
          expect(blockLeaves(none)).toEqual(blockLeaves(before));
        }, 60_000);
      }
    }
  }
});

describe('a deletion across a moved copy’s start replaces the whole move (#1517)', () => {
  /** Bo deletes from the block before the copy (`from`, in the newest view) to inside its `Two`, or
   * only the break before it (⌫ at the copy's start); first, or after typing `new ` in the copy
   * (#1818). His typing splits Ada's insertion in two, and folds into his replacement, whose old text
   * holds the move whole: before, the split kept the replacement from being written, and the
   * deletion written at its grain read otherwise in some orders. */
  const deletions: [string, 'down' | 'up', string | null][] = [
    ['into the copy, moved down', 'down', 'paragraph.'],
    ['into the copy, moved up', 'up', 'Notes'],
    ['the break before the copy, moved down', 'down', null],
  ];
  for (const [label, where, from] of deletions) {
    for (const typed of [false, true]) {
      for (const crlf of [false, true]) {
        it(`${label}${typed ? ', after Bo typed in the copy' : ''}${crlf ? ', CRLF' : ''}`, () => {
          const { before, after: move } = moved(where, crlf);
          const start = typed ? boTypes(move) : move;
          const view = newestView(start);
          const two = view.text.lastIndexOf('Two');
          const range =
            from === null
              ? {
                  from: view.map.toSource(view.text.lastIndexOf('paragraph.', two) + 10, 1),
                  to: view.map.toSource(two, -1),
                }
              : {
                  from: view.map.toSource(view.text.lastIndexOf(from, two), 1),
                  to: view.map.toSource(two + 3, -1),
                };
          const after = applyChanges(
            start,
            trackedEdit(start, { ...range, insert: '' }, { ...context(bo), random: source(11) }),
          );
          const read = parse(after);
          expect(read.warnings).toEqual([]);
          // Bo's replacement is the one change at the top; Ada's move is in its old text, both
          // halves, each naming the other.
          expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(['sub bo']);
          const held = payloadMarksOf(read).map((found) => found.mark);
          const del = held.find((mark) => mark.kind === 'del' && mark.entry.move !== undefined);
          const ins = held.find((mark) => mark.kind === 'ins' && mark.entry.move !== undefined);
          expect(del?.entry.move).toBe(ins?.id);
          expect(ins?.entry.move).toBe(del?.id);
          expectEveryOrderRead(label, after);
          expectEveryOrderAlike(label, after, exactly);
          // Rejecting it gives the move back, pending (without Bo's typing, his own, which folded
          // into the replacement); accepting it leaves the block at one place.
          const sub = read.marks[0]!;
          expect(bodyOf(applyChanges(after, reject(after, sub.id)))).toBe(bodyOf(move));
          const accepted = applyChanges(after, accept(after, sub.id));
          expect(parse(accepted).marks).toEqual([]);
          expect(newestView(accepted).text).toBe(newestView(after).text);
          // The move rejected in the old text, then everything: the file before the move.
          const first = applyChanges(after, reject(after, del!.id));
          expect(newestView(applyChanges(first, rejectAll(first))).text).toBe(
            newestView(before).text,
          );
        }, 60_000);
      }
    }
  }
});

describe('a join into a moved list item’s copy replaces the whole move (#1818)', () => {
  // A moved item's copy starts after a break: the move's opener and split stand at the end of the
  // item above. Taking that break out (⌫ at the copy's start) joins the item above to the copy, as a
  // deletion across a paragraph's copy's start does. Before, it was written at its grain, and with
  // Bo's typing in the copy, rejecting the move read otherwise in some orders.
  for (const typed of [false, true]) {
    for (const crlf of [false, true]) {
      it(`${typed ? 'after Bo typed in the copy' : 'alone'}${crlf ? ', CRLF' : ''}`, () => {
        let before = file(
          'Intro.\n\n- alpha one\n- beta old two\n- gamma three\n\nLast line.\n',
          {},
        );
        if (crlf) before = before.replace(/\n/g, '\r\n');
        const start = at(before, 'beta');
        const run = blockRunAt(before, { from: start, to: start })!;
        const gap = run.gaps.find((g) => g.index === run.last + 2)!;
        const move = applyChanges(
          before,
          trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
        );
        const text = typed ? boTypes(move) : move;
        const view = newestView(text);
        const range = {
          from: view.map.toSource(view.text.lastIndexOf('three') + 5, 1),
          to: view.map.toSource(view.text.lastIndexOf('beta'), -1),
        };
        expect(text.slice(range.from, range.to)).toMatch(/^\r?\n- $/);
        const after = applyChanges(
          text,
          trackedEdit(text, { ...range, insert: '' }, { ...context(bo), random: source(11) }),
        );
        const read = parse(after);
        expect(read.warnings).toEqual([]);
        expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(['sub bo']);
        expect(newestView(after).text).toContain(`gamma threebeta ${typed ? 'new ' : ''}old two`);
        expectEveryOrderRead('join', after);
        expectEveryOrderAlike('join', after, exactly);
        // Rejecting it gives the move back, pending, without Bo's own typing, which folded into it.
        const sub = read.marks[0]!;
        expect(bodyOf(applyChanges(after, reject(after, sub.id)))).toBe(bodyOf(move));
      }, 60_000);
    }
  }
});
