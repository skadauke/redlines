// An edit that is widened over a moved block's copy (format §3.12, §3.14, #1517): the replacement
// takes in the whole move, the kept copy at the old place with the copy, the move's splits and the
// text after their breaks. The move stands in the old text with its link, and is decided there as in
// the file: every order of the decisions reads alike, rejecting the replacement gives the move back
// pending, and accepting it never leaves the block at both places. Before, the old text took the copy
// alone, the link was dropped, and deciding a split in that old text kept a break that the same
// decision in the file took away.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { accept, reject, rejectAll, rejectMarks } from './decide.ts';
import { trackedFormat } from './formatting.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import { tableEdit, type TableOp } from './table-ops.ts';
import { ada, bo, bodyOf, context, exactly, expectEveryOrderAlike, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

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

/** The source range of the newest view's last `find`, from `at` on for `length` characters. */
function rangeOf(text: string, find: string, at = 0, length = find.length) {
  const view = newestView(text);
  const from = view.text.lastIndexOf(find) + at;
  return { from: view.map.toSource(from, 1), to: view.map.toSource(from + length, -1) };
}

type Step = (text: string) => string;

/** Bo replaces `length` characters of the copy's `find` from `at` on with `insert`. */
const typed =
  (find: string, at: number, length: number, insert: string): Step =>
  (text) =>
    applyChanges(
      text,
      trackedEdit(
        text,
        { ...rangeOf(text, find, at, length), insert },
        { ...context(bo), random: source(11) },
      ),
    );

/** Bo makes the copy's `find` bold. */
const bolded =
  (find: string): Step =>
  (text) =>
    applyChanges(
      text,
      trackedFormat(
        text,
        rangeOf(text, find),
        { kind: 'inline', format: 'bold', on: true },
        { ...context(bo), random: source(12) },
      ).changes,
    );

/** Bo's operation on the moved table, the last in the file. */
const tableOp =
  (op: (table: number) => TableOp): Step =>
  (text) => {
    const table = readTables(text, parse(text)).at(-1)!.from;
    return applyChanges(
      text,
      tableEdit(text, op(table), { ...context(bo), random: source(14) }).changes,
    );
  };

/** Ada moves the block `target` down past the next one (or past `past` blocks), then Bo's step. */
function scenario(blocks: string[], target: string, step: Step, past = 1) {
  const before = file(`${blocks.join('\n\n')}\n`, {});
  const view = newestView(before);
  const at = view.map.toSource(view.text.indexOf(target), 1);
  const run = blockRunAt(before, { from: at, to: at })!;
  const gap = run.gaps.find((g) => g.index === run.last + 1 + past)!;
  const moved = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  return { before, moved, after: step(moved) };
}

const P = ['## Notes', 'Two old words.', 'Next paragraph.', 'Last.'];
const T = [
  '## Roadmap',
  '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |',
  'A paragraph.',
  'Last.',
];

const cases: [string, string[], string, Step][] = [
  ['Bo deletes the whole copy', P, 'Two old', typed('Two old words.', 0, 14, '')],
  ['Bo bolds a word of the copy', P, 'Two old', bolded('old')],
  ['Bo bolds a word in a cell of a moved table', T, '| A |', bolded('Ada')],
  [
    'Bo deletes a row of a moved table',
    T,
    '| A |',
    tableOp((table) => ({ kind: 'deleteRows', table, rows: [2] })),
  ],
  [
    'Bo deletes a column of a moved table',
    T,
    '| A |',
    tableOp((table) => ({ kind: 'deleteCols', table, cols: [1] })),
  ],
  ['Bo deletes across the copy’s end', P, 'Two old', typed('words.\n\nLast', 0, 12, '')],
];

describe('an edit widened over a moved block’s copy takes the whole move (#1517)', () => {
  for (const [label, blocks, target, step] of cases) {
    it(`${label}: the move in the old text, linked, and every order alike`, () => {
      const { before, moved, after } = scenario(blocks, target, step);
      const read = parse(after);
      expect(read.warnings).toEqual([]);
      // Bo's replacement is the one change at the top; Ada's move is in its old text, both halves,
      // each naming the other.
      expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(['sub bo']);
      const held = payloadMarksOf(read).map((found) => found.mark);
      const del = held.find((mark) => mark.kind === 'del' && mark.entry.move !== undefined);
      const ins = held.find((mark) => mark.kind === 'ins' && mark.entry.move !== undefined);
      expect(del?.entry.move, 'the kept copy names the copy').toBe(ins?.id);
      expect(ins?.entry.move, 'the copy names the kept copy').toBe(del?.id);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      // Rejecting Bo's replacement gives the move back, pending; rejecting it then gives the body.
      const sub = read.marks[0]!;
      const back = applyChanges(after, reject(after, sub.id));
      expect(bodyOf(back)).toBe(bodyOf(moved));
      const card = parse(back)
        .marks.filter((mark) => mark.entry.group === ins!.entry.group)
        .map((mark) => mark.id);
      // The same as rejecting the move with no edit in the copy (the file then has no ledger, and ends
      // in the break that stood before it).
      const plain = applyChanges(moved, rejectMarks(moved, card));
      expect(bodyOf(applyChanges(back, rejectMarks(back, card)))).toBe(bodyOf(plain));
      expect(bodyOf(plain).trimEnd()).toBe(bodyOf(before).trimEnd());
      // Accepting it takes the move with the old text: the block is at one place only.
      const accepted = applyChanges(after, accept(after, sub.id));
      expect(parse(accepted).marks).toEqual([]);
      expect(newestView(accepted).text).toBe(newestView(after).text);
      // The move rejected in the old text, then the replacement: the file before the move.
      const first = applyChanges(after, reject(after, del!.id));
      expect(bodyOf(applyChanges(first, rejectAll(first))).trimEnd()).toBe(
        bodyOf(before).trimEnd(),
      );
    }, 60_000);
  }

  // Where no unit holds the whole move (it passes more blocks than a replacement may hold), the unit
  // that holds the edit is written, and the move's link is dropped, as before: the edit is tracked,
  // and every order reads alike.
  it('a move past more blocks than a replacement holds: the copy alone, unlinked', () => {
    const many = ['## Notes', 'Two old words.', ...'abcdefghi'.split('').map((c) => `${c}.`), 'Z.'];
    const { after } = scenario(many, 'Two old', typed('Two old words.', 0, 14, ''), 9);
    const read = parse(after);
    expect(read.warnings).toEqual([]);
    expect(read.marks.some((mark) => mark.kind === 'sub' && mark.entry.by === 'bo')).toBe(true);
    const all = [...read.marks, ...payloadMarksOf(read).map((found) => found.mark)];
    expect(all.filter((mark) => mark.entry.move !== undefined)).toEqual([]);
    expectEveryOrderAlike('many', after, exactly);
  }, 60_000);
});
