// Row and column operations in a moved table's copy (format §3.7, §3.14, #1517). The copy is Ada's
// insertion, and her closer and the move's split end the table's last line. Those markers are the
// table's end, not its last row's: a row Bo inserts below the last one goes in front of them, in the
// copy, and goes back with the table when the move is rejected. A row or column that Bo moves would
// be kept as a deletion below the table, outside the copy, so the operation is written as a
// replacement that takes in the whole move (§3.12). Before, the deletion stood outside the copy and
// rejecting the move was refused, and moving the last row took Ada's closer and split with it, and
// wrote another line of the file as the row's old text.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { accept, acceptMarks, reject, rejectAll, rejectMarks } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { readTables } from './table.ts';
import { originalRowText, tableEdit, untrackedTableEdit, type TableOp } from './table-ops.ts';
import { ada, bo, bodyOf, context, exactly, expectEveryOrderAlike, file } from './test-helpers.ts';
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

const TABLE = '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |';
/** The table moved down past a paragraph, and up past one. */
const DOWN = ['## Roadmap', TABLE, 'A paragraph.', 'Last.'];
const UP = ['## Roadmap', 'A paragraph.', TABLE, 'Last.'];

/** Ada moves the table one block down (`DOWN`) or up (`UP`); the body as LF or CRLF. */
function moved(blocks: readonly string[], crlf = false) {
  const lf = file(`${blocks.join('\n\n')}\n`, {});
  const before = crlf ? lf.replace(/\n/g, '\r\n') : lf;
  const view = newestView(before);
  const at = view.map.toSource(view.text.indexOf('| A |'), 1);
  const run = blockRunAt(before, { from: at, to: at })!;
  const index = blocks === DOWN ? run.last + 2 : run.first - 1;
  const gap = run.gaps.find((g) => g.index === index)!;
  const change = trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!;
  const text = applyChanges(before, change.changes);
  const card = parse(text)
    .marks.filter((mark) => mark.entry.group !== undefined)
    .map((mark) => mark.id);
  return { before, text, card };
}

/** The moved table: the copy, the only table in the file's text. */
const tableIn = (text: string) => readTables(text, parse(text)).at(-1)!;

/** Bo's operation on the moved table, tracked. */
function bos(text: string, op: (table: number) => TableOp): string {
  const changes = tableEdit(text, op(tableIn(text).from), { ...context(bo), random: source(14) });
  return applyChanges(text, changes.changes);
}

describe('rows inserted below a moved table’s last row go back with it (#1517)', () => {
  for (const [label, blocks, crlf] of [
    ['moved down', DOWN, false],
    ['moved up', UP, false],
    ['moved down, CRLF', DOWN, true],
  ] as const) {
    for (const count of [1, 2]) {
      it(`${label}, ${count} row${count > 1 ? 's' : ''}`, () => {
        const { before, text, card } = moved(blocks, crlf);
        const after = bos(text, (table) => ({ kind: 'insertRows', table, after: 2, count }));
        const eol = crlf ? '\r\n' : '\n';
        // Bo's rows are in the copy: Ada's closer and the split end the table's last line.
        const lines = bodyOf(after).split(eol);
        const last = lines.findIndex((line) => line.includes('<!--split'));
        expect(lines[last]).toMatch(/^\| <!--ins \w+ row--> +\| +\|<!--\/\w+--><!--split \w+-->$/);
        expect(lines.filter((line) => line.includes('row-->'))).toHaveLength(count);
        expectEveryOrderRead(label, after);
        expectEveryOrderAlike(label, after, exactly);
        // Rejecting the move takes the table back with Bo's rows in it, pending.
        const rejected = applyChanges(after, rejectMarks(after, card));
        const read = parse(rejected);
        expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(
          Array(count).fill('ins bo'),
        );
        expect(bodyOf(applyChanges(rejected, rejectAll(rejected))).trimEnd()).toBe(
          bodyOf(before).trimEnd(),
        );
        // Accepting it leaves them pending at the new place.
        const accepted = applyChanges(after, acceptMarks(after, card));
        expect(parse(accepted).marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(
          Array(count).fill('ins bo'),
        );
      }, 60_000);
    }
  }
});

describe('a row or column moved in a moved table takes in the whole move (#1517)', () => {
  const ops: [string, (table: number) => TableOp][] = [
    ['the last row moved up', (table) => ({ kind: 'moveRows', table, rows: [2], to: 1 })],
    ['the first row moved to the end', (table) => ({ kind: 'moveRows', table, rows: [1], to: 3 })],
    ['a column moved', (table) => ({ kind: 'moveCols', table, cols: [1], to: 0 })],
  ];
  for (const [label, op] of ops) {
    for (const [where, blocks] of [
      ['moved down', DOWN],
      ['moved up', UP],
    ] as const) {
      it(`${label}, ${where}`, () => {
        const { before, text, card } = moved(blocks);
        const after = bos(text, op);
        const read = parse(after);
        expect(read.warnings).toEqual([]);
        // Bo's replacement is the one change at the top; Ada's move is in its old text, linked.
        expect(read.marks.map((mark) => `${mark.kind} ${mark.entry.by}`)).toEqual(['sub bo']);
        const held = payloadMarksOf(read).map((found) => found.mark);
        const del = held.find((mark) => mark.kind === 'del' && mark.entry.move !== undefined);
        const ins = held.find((mark) => mark.kind === 'ins' && mark.entry.move !== undefined);
        expect(del?.entry.move).toBe(ins?.id);
        expectEveryOrderRead(label, after);
        expectEveryOrderAlike(label, after, exactly);
        // Rejecting it gives the move back; rejecting that gives the body.
        const sub = read.marks[0]!;
        const back = applyChanges(after, reject(after, sub.id));
        expect(bodyOf(back)).toBe(bodyOf(text));
        expect(bodyOf(applyChanges(back, rejectMarks(back, card)))).toBe(
          bodyOf(applyChanges(text, rejectMarks(text, card))),
        );
        // Accepting it leaves the table at one place, as Bo arranged it.
        const accepted = applyChanges(after, accept(after, sub.id));
        expect(parse(accepted).marks).toEqual([]);
        expect(newestView(accepted).text).toBe(newestView(after).text);
        expect(bodyOf(applyChanges(after, rejectAll(after))).trimEnd()).toBe(
          bodyOf(before).trimEnd(),
        );
      }, 60_000);
    }
  }
});

describe('with Track Changes off, the moved table’s end stays its end (#1517)', () => {
  const ops: [string, (table: number) => TableOp, string][] = [
    [
      'the last row moved up',
      (table) => ({ kind: 'moveRows', table, rows: [2], to: 1 }),
      '| Q3 | Bo |\n| Q1 | Ada |',
    ],
    [
      'the first row moved to the end',
      (table) => ({ kind: 'moveRows', table, rows: [1], to: 3 }),
      '| Q3 | Bo |\n| Q1 | Ada |',
    ],
    [
      'a row inserted at the end',
      (table) => ({ kind: 'insertRows', table, after: 2, count: 1 }),
      '| Q1 | Ada |\n| Q3 | Bo |\n|  |  |',
    ],
  ];
  for (const [label, op, rows] of ops) {
    it(label, () => {
      const { before, text, card } = moved(DOWN);
      const after = applyChanges(text, untrackedTableEdit(text, op(tableIn(text).from)).changes);
      // Every row is in the copy, and the copy's closer and split end the table.
      expect(bodyOf(after)).toContain(`| --- | --- |\n${rows}<!--/`);
      expect(bodyOf(after)).toMatch(/<!--split \w+-->\n\nLast\.\n/);
      expectEveryOrderRead(label, after);
      // Rejecting the move takes the whole table back.
      expect(bodyOf(applyChanges(after, rejectMarks(after, card))).trimEnd()).toBe(
        bodyOf(before).trimEnd(),
      );
    });
  }
});

describe('the old text of a row of a moved table', () => {
  it('is the row, without the markers that end the table', () => {
    const { text } = moved(DOWN);
    const table = tableIn(text);
    // Before, the row was looked for in the original view, which has no copy: "| Last.".
    expect(originalRowText(text, parse(text), table.rows[2]!)).toBe('| Q3 | Bo |');
    expect(originalRowText(text, parse(text), table.rows[1]!)).toBe('| Q1 | Ada |');
  });

  it('is the row with the changes in it rejected, where it holds one', () => {
    const { text } = moved(DOWN);
    const table = tableIn(text);
    const cell = table.rows[2]!.cells[1]!;
    // Bo types in the last row's cell, in the copy.
    const typed = applyChanges(text, [
      { from: cell.textTo, to: cell.textTo, insert: '<!--ins k3x9-->x<!--/k3x9-->' },
    ]).replace('marks:\n', 'marks:\n  k3x9: {by: bo, at: 2026-10-31T09:00Z}\n');
    const row = tableIn(typed).rows[2]!;
    expect(originalRowText(typed, parse(typed), row)).toBe('| Q3 | Bo |');
  });
});
