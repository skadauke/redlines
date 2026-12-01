// A column deleted or moved in a table with a row shorter than its header (format §3.7, "A cell a row
// lacks", #1601's row `table-short-row`). The refusal said "Fill it in first"; the operation now
// writes the cells the short rows lack, plain, as `fillCells` does, and is made on the table so
// filled, at the grain of a column, with Track Changes on and off.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import { tableEdit, untrackedTableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import {
  ada,
  blockLeaves,
  bodyOf,
  context,
  exactly,
  expectEveryOrderAlike,
  file,
} from './test-helpers.ts';
import { newestView, originalView } from './views.ts';

type Op = { kind: 'deleteCols'; cols: number[] } | { kind: 'moveCols'; cols: number[]; to: number };

const OPS: Op[] = [
  { kind: 'deleteCols', cols: [0] },
  { kind: 'deleteCols', cols: [1] },
  { kind: 'deleteCols', cols: [2] },
  { kind: 'moveCols', cols: [2], to: 0 },
  { kind: 'moveCols', cols: [0], to: 3 },
  { kind: 'moveCols', cols: [1], to: 0 },
];

const TABLES = {
  'a row of one cell': '| a | b | c |\n| --- | --- | --- |\n| 1 |\n| 4 | 5 | 6 |\n',
  'a row with no closing pipe, and a lone pipe': '| a | b | c |\n| --- | --- | --- |\n| 1 | 2\n|\n',
  'a table with no outer pipes': 'a | b | c\n--- | --- | ---\n1\n4 | 5 | 6\n',
  'a CRLF table': '| a | b | c |\r\n|---|---|---|\r\n| 1 |\r\n| 4 | 5 | 6 |\r\n',
};

function run(text: string, op: Op, tracked: boolean): string {
  const table = readTables(text, parse(text))[0]?.from ?? 0;
  const full = { ...op, table } as TableOp;
  const done = tracked
    ? tableEdit(text, full, context(ada, ['k3x9', 'w8nn', 'p3qz']))
    : untrackedTableEdit(text, full);
  return applyChanges(text, done.changes);
}

/** The cells of each row of the table, as GFM reads them. */
const rowsOf = (text: string) => blockLeaves(text).find((leaf) => leaf.kind === 'table')?.rows;

describe('a column deleted or moved in a table with a short row (format §3.7)', () => {
  for (const [name, body] of Object.entries(TABLES)) {
    it(`fills the short rows first and makes the operation, in ${name}`, () => {
      const text = file(body);
      for (const op of OPS) {
        const label = `${name}: ${JSON.stringify(op)}`;
        for (const tracked of [true, false]) {
          const after = run(text, op, tracked);
          const view = newestView(after).text;
          // Every row has every cell, and the table is one table still.
          const rows = rowsOf(view);
          expect(rows?.length, label).toBe(3);
          const columns = op.kind === 'deleteCols' ? 2 : 3;
          for (const row of rows ?? []) expect(row.length, label).toBe(columns);
          if (!tracked) continue;
          // One mark of a column: no replacement of the table.
          expect(bodyOf(after), label).not.toContain('<!--sub');
          expect(bodyOf(after), label).toMatch(/<!--del k3x9 col=|<!--ins k3x9 col-->/);
          expectEveryOrderAlike(label, after, exactly);
          expectEveryOrderRead(label, after);
          // Rejected, the table reads as it did, with the cells written blank.
          const back = applyChanges(after, rejectAll(after));
          expect(rowsOf(newestView(back).text), label).toEqual(rowsOf(newestView(text).text));
          expect(rowsOf(originalView(after).text), label).toEqual(rowsOf(originalView(text).text));
        }
      }
    }, 60_000);
  }

  it('writes the cells the row lacks plain, after its last character, as fillCells does', () => {
    const text = file('| a | b | c |\n| --- | --- | --- |\n| 1 |\n| 4 | 5 | 6 |\n');
    expect(bodyOf(run(text, { kind: 'moveCols', cols: [2], to: 0 }, true))).toContain(
      '| <!--ins k3x9 col--> c | a | b |\n| --- | --- | --- |\n|  | 1 | |\n| 6 | 4 | 5 |',
    );
    expect(bodyOf(run(text, { kind: 'deleteCols', cols: [1] }, false))).toContain(
      '| a | c |\n| --- | --- |\n| 1 |  |\n| 4 | 6 |',
    );
  });
});
