// A format change in a moved block's copy (format §3.14, #1517): the copy is the insertion of a move,
// and a format change there is a mark of its own inside it, as in a moved row (§3.7), whoever makes
// it, the mover too. Rejecting the move takes the copy back to the old place with the format change
// in it, pending; accepting the move leaves it pending at the new place; accepting it writes the kept
// copy again. Before, it was written as a replacement of the whole move (#1741), and rejecting the
// move then did not take the block back until the replacement was rejected too.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { accept, acceptMarks, rejectAll, rejectMarks } from './decide.ts';
import { trackedFormat } from './formatting.ts';
import type { FormatOp } from './format-ops.ts';
import { carriedMoves } from './moved-blocks.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { THEIRS_FIRST } from './takes-in.ts';
import { ada, bo, bodyOf, context, exactly, expectEveryOrderAlike, file } from './test-helpers.ts';
import type { Person } from './types.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';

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

/** The source range of the newest view's last `find`. */
function rangeOf(text: string, find: string) {
  const view = newestView(text);
  const from = view.text.lastIndexOf(find);
  return { from: view.map.toSource(from, 1), to: view.map.toSource(from + find.length, -1) };
}

const BOLD: FormatOp = { kind: 'inline', format: 'bold', on: true };

/** `who` makes `find` bold in `text` (or applies `op`). */
function formatted(text: string, find: string, who: Person, op: FormatOp = BOLD): string {
  return applyChanges(
    text,
    trackedFormat(text, rangeOf(text, find), op, { ...context(who), random: source(12) }).changes,
  );
}

/** Ada moves the block that holds `target` down past the next one (`down`), or up past the one
 * before it (`up`). */
function moved(blocks: string[], target: string, where: 'down' | 'up', crlf = false) {
  let before = file(`${blocks.join('\n\n')}\n`, {});
  if (crlf) before = before.replace(/\n/g, '\r\n');
  const view = newestView(before);
  const at = view.map.toSource(view.text.indexOf(target), 1);
  const run = blockRunAt(before, { from: at, to: at })!;
  const index = where === 'down' ? run.last + 2 : run.first - 1;
  const gap = run.gaps.find((g) => g.index === index)!;
  const after = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  return { before, after };
}

const TABLE = '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |';

const cases: [string, string[], string, 'down' | 'up', string][] = [
  [
    'a paragraph moved down',
    ['## Notes', 'Two old words.', 'Next.', 'Last.'],
    'Two',
    'down',
    'old',
  ],
  ['a paragraph moved up', ['## Notes', 'Next.', 'Two old words.', 'Last.'], 'Two', 'up', 'old'],
  ['the last block, moved up', ['## Notes', 'Next.', 'Two old words.'], 'Two', 'up', 'old'],
  ['a heading moved down', ['Intro.', '## Two old words', 'Next.', 'Last.'], 'Two', 'down', 'old'],
  [
    'a list item moved down',
    ['Intro.', '- alpha one\n- beta old two\n- gamma three', 'Last.'],
    'beta',
    'down',
    'old',
  ],
  [
    'a list item moved up',
    ['Intro.', '- alpha one\n- gamma three\n- beta old two', 'Last.'],
    'beta',
    'up',
    'old',
  ],
  [
    'a cell of a table moved down',
    ['## Roadmap', TABLE, 'A paragraph.', 'Last.'],
    '| A',
    'down',
    'Ada',
  ],
  [
    'a cell of a table moved up',
    ['## Roadmap', 'A paragraph.', TABLE, 'Last.'],
    '| A',
    'up',
    'Ada',
  ],
];

describe('a format change in a moved block’s copy is a mark of its own there (#1517)', () => {
  for (const [label, blocks, target, where, word] of cases) {
    for (const who of [bo, ada]) {
      for (const crlf of [false, true]) {
        it(`${who.handle} bolds a word of ${label}${crlf ? ', CRLF' : ''}`, () => {
          const { before, after: move } = moved(blocks, target, where, crlf);
          const after = formatted(move, word, who);
          const read = parse(after);
          expect(read.warnings).toEqual([]);
          // The format change is a mark of its author's, inside the copy, and the move is carried.
          const fmt = read.marks.find((mark) => mark.kind === 'fmt');
          expect(fmt?.entry.by).toBe(who.handle);
          expect(read.marks.some((mark) => mark.kind === 'sub')).toBe(false);
          const [carried] = carriedMoves(after, read);
          expect(carried?.inner.map((mark) => mark.id)).toEqual([fmt!.id]);
          expect(originalView(after).text).toBe(originalView(before).text);
          expectEveryOrderRead(label, after);
          expectEveryOrderAlike(label, after, exactly);
          // Rejecting the move from its card takes the copy back with the format change pending:
          // the file the same change makes before the move, byte for byte.
          const card = read.marks.filter((mark) => mark.entry.group !== undefined);
          const back = applyChanges(
            after,
            rejectMarks(
              after,
              card.map((mark) => mark.id),
            ),
          );
          expect(bodyOf(back)).toBe(bodyOf(formatted(before, word, who)));
          // Accepting the move leaves it pending at the new place.
          const kept = applyChanges(
            after,
            acceptMarks(
              after,
              card.map((mark) => mark.id),
            ),
          );
          expect(parse(kept).marks.map((mark) => mark.id)).toEqual([fmt!.id]);
          expect(newestView(kept).text).toBe(newestView(after).text);
          // Accepting it writes the kept copy again: rejecting the move then gives the format.
          const taken = applyChanges(after, accept(after, fmt!.id));
          const card2 = parse(taken).marks.filter((mark) => mark.entry.group !== undefined);
          const done = applyChanges(
            taken,
            rejectMarks(
              taken,
              card2.map((mark) => mark.id),
            ),
          );
          expect(newestView(done).text).toBe(newestView(formatted(before, word, who)).text);
          expect(parse(done).marks).toEqual([]);
          // Rejecting everything gives the file before the move (with no ledger, it ends in the break
          // that stood before the ledger).
          expect(bodyOf(applyChanges(after, rejectAll(after))).trimEnd()).toBe(
            bodyOf(before).trimEnd(),
          );
        }, 60_000);
      }
    }
  }

  // Another person's change in the paragraph is decided first, as anywhere (format §2.6): the format
  // change is still written as a replacement of the whole move (#1741), and every order reads alike.
  // The replacement of the whole move would hold Cy's insertion in its old text, where accepting it
  // would accept hers: never written for an inline format (#2488). Made without tracking, the Bold
  // would take her inserted text in too: theirs is to be decided first.
  it('with a third person’s insertion in the copy, asks to decide hers first (#2488)', () => {
    const cy: Person = { handle: 'cy', name: 'Cy Park', email: 'cy@example.org' };
    const { after: move } = moved(['## Notes', 'Two old words.', 'Next.', 'Last.'], 'Two', 'down');
    const at = rangeOf(move, 'old').from;
    const typed = applyChanges(
      move,
      trackedEdit(
        move,
        { from: at, to: at, insert: 'very ' },
        { ...context(cy), random: source(3) },
      ),
    );
    expect(() => formatted(typed, 'old', bo)).toThrow(THEIRS_FIRST);
  }, 60_000);

  // A range that runs in from the item before a moved item's copy, whose opener stands at the end of
  // that item: written in two pieces, one in the copy and one outside it, accepting both and rejecting
  // the move read `**ee****beta**` (the review of #1794). The mover's own is written as before: the
  // replacement. Another person's is not: the replacement would hold the mover's move in its old
  // text (#2488), and the editor asks to decide it first.
  for (const who of [bo, ada]) {
    for (const crlf of [false, true]) {
      it(`${who.handle} bolds from the item before a moved item into its copy${crlf ? ', CRLF' : ''}`, () => {
        const { after: move } = moved(
          ['Intro.', '- alpha one\n- beta old two\n- gamma three', 'Last.'],
          'beta',
          'down',
          crlf,
        );
        const view = newestView(move);
        const from = view.text.lastIndexOf('three') + 3;
        const to = view.text.lastIndexOf('beta') + 4;
        const range = { from: view.map.toSource(from, 1), to: view.map.toSource(to, -1) };
        const write = () =>
          trackedFormat(move, range, BOLD, { ...context(who), random: source(12) }).changes;
        if (who === bo) {
          expect(write).toThrow(THEIRS_FIRST);
          return;
        }
        const after = applyChanges(move, write());
        expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
        expectEveryOrderRead('into the copy', after);
        expectEveryOrderAlike('into the copy', after, exactly);
      }, 60_000);
    }
  }

  // The mover's format change in her moved table, which another person has moved again: the copy's
  // own form is refused (their move's marks are in the way), and it is written as before, which the
  // base wrote soundly (the review of #1794).
  it('Ada bolds a span of her moved table that Bo moved again', () => {
    const { after: move } = moved(['## Roadmap', TABLE, 'A paragraph.', 'Last.'], '| A', 'down');
    const view = newestView(move);
    const at = view.map.toSource(view.text.lastIndexOf('| A'), 1);
    const run = blockRunAt(move, { from: at, to: at })!;
    const gap = run.gaps.find((g) => g.index === run.first - 1)!;
    const both = applyChanges(
      move,
      trackedBlockMove(move, run, gap, { ...context(bo), random: source(9) })!.changes,
    );
    const words = newestView(both);
    const i = words.text.lastIndexOf('Ada');
    const range = { from: words.map.toSource(i - 4, 1), to: words.map.toSource(i + 3, -1) };
    const after = applyChanges(
      both,
      trackedFormat(both, range, BOLD, { ...context(ada), random: source(12) }).changes,
    );
    expect(newestView(after).text).toContain('**');
    expectEveryOrderAlike('again', after, exactly);
  }, 60_000);
});
