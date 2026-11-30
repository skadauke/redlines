import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import { tableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { fineEdit, trackedEdit } from './track.ts';
import { newestView } from './views.ts';
import type { TextChange } from './types.ts';

// Text typed at an inserted row's or column's marker goes past the marker and the one space after
// it, where the cell's text starts (format §3.7): accepting the row or column takes the marker and
// that space, and with Ada's mark between them the orders of deciding the two wrote other spaces
// (#1787).

const PIPED = '| A | B |\n| --- | --- |\n| 9 | `c` |\n| 8 | d |';
const BARE = 'A | B\n--- | ---\n9 | `c`\n8 | d';

/** The file after `op` by Bo on the table of `body`. */
function bos(body: string, op: (table: number) => TableOp): string {
  const text = file(body);
  const table = readTables(text, parse(text))[0]?.from ?? 0;
  return applyChanges(text, tableEdit(text, op(table), context(bo, ['bbbb', 'cccc'])).changes);
}

const OPS: [string, (table: number) => TableOp][] = [
  ['an empty inserted row', (table) => ({ kind: 'insertRows', table, after: 0, count: 1 })],
  [
    'an inserted row with text',
    (table) => ({ kind: 'insertRows', table, after: 0, count: 1, texts: [['Pe', 'q']] }),
  ],
  ['a moved row', (table) => ({ kind: 'moveRows', table, rows: [2], to: 1 })],
  ['an inserted column', (table) => ({ kind: 'insertCols', table, after: 1, count: 1 })],
  ['an inserted first column', (table) => ({ kind: 'insertCols', table, after: 0, count: 1 })],
];

/** The edits, at the marker that starts at `open` and ends at `end`. */
function editsAt(open: number, end: number): [string, TextChange][] {
  return [
    ['typing right after the marker', { from: end, to: end, insert: 'x' }],
    ['typing in front of the marker', { from: open, to: open, insert: 'x' }],
    ['replacing the space after the marker', { from: end, to: end + 1, insert: 'x' }],
    ['replacing two characters after the marker', { from: end, to: end + 2, insert: 'x' }],
    ['deleting the space after the marker', { from: end, to: end + 1, insert: '' }],
    ['deleting two characters after the marker', { from: end, to: end + 2, insert: '' }],
    ['typing a line break as <br>', { from: end, to: end, insert: '<br>' }],
    ['typing a pipe as \\|', { from: end, to: end, insert: '\\|' }],
    ['typing spaces around a letter', { from: end, to: end, insert: ' x ' }],
  ];
}

describe("typing at another person's row or column marker (#1787)", () => {
  for (const [layout, body] of [
    ['with outer pipes', PIPED],
    ['without outer pipes', BARE],
  ] as const) {
    for (const [what, op] of OPS) {
      const before = bos(body, op);
      const marker = /<!--ins bbbb (?:row|col)-->/.exec(before);
      if (!marker) throw new Error('no marker');
      const end = marker.index + marker[0].length;
      for (const [name, edit] of editsAt(marker.index, end)) {
        for (const [writer, write] of [
          ['trackedEdit', trackedEdit],
          ['fineEdit', fineEdit],
        ] as const) {
          it(`${name}, in ${what} ${layout} (${writer}), reads alike in every order`, () => {
            const after = applyChanges(before, write(before, edit, context(ada, ['k3x9'])));
            expectSound(`${what} ${layout}: ${name}`, after);
            // Ada's text is in the cell, past the marker and its space.
            expect(after.slice(end, end + 1)).toBe(' ');
            // The newest view has what she typed, as the edit made on it would.
            const want = applyChanges(before, [edit]);
            expect(cells(newestView(after).text)).toEqual(cells(newestView(want).text));
          });
        }
      }
    }
  }

  it('writes the cases of the issue past the space', () => {
    const before = bos(PIPED, (table) => ({ kind: 'insertRows', table, after: 0, count: 1 }));
    expect(bodyOf(before)).toBe(
      '| A | B |\n| --- | --- |\n| <!--ins bbbb row-->  |  |\n| 9 | `c` |\n| 8 | d |',
    );
    const end = before.indexOf('row-->') + 'row-->'.length;
    const typed = applyChanges(
      before,
      trackedEdit(before, { from: end, to: end, insert: 'x' }, context(ada, ['k3x9'])),
    );
    expect(bodyOf(typed)).toContain('| <!--ins bbbb row--> <!--ins k3x9-->x<!--/k3x9--> |  |');
    const replaced = applyChanges(
      before,
      trackedEdit(before, { from: end, to: end + 1, insert: 'x' }, context(ada, ['k3x9'])),
    );
    expect(bodyOf(replaced)).toContain('| <!--ins bbbb row--> <!--ins k3x9-->x<!--/k3x9--> |  |');
    // The space alone, deleted, writes nothing: no view shows it.
    expect(
      trackedEdit(before, { from: end, to: end + 1, insert: '' }, context(ada, ['k3x9'])),
    ).toEqual([]);
  });

  it("writes typing at the author's own row marker past its space too, plain", () => {
    const text = file(PIPED);
    const table = readTables(text, parse(text))[0]?.from ?? 0;
    const before = applyChanges(
      text,
      tableEdit(text, { kind: 'insertRows', table, after: 0, count: 1 }, context(ada, ['bbbb']))
        .changes,
    );
    const end = before.indexOf('row-->') + 'row-->'.length;
    for (const edit of [
      { from: end, to: end, insert: 'x' },
      { from: end, to: end + 1, insert: 'x' },
    ]) {
      const after = applyChanges(before, trackedEdit(before, edit, context(ada, ['k3x9'])));
      // Text typed in your own row is part of its insertion, and writes no mark.
      expect(bodyOf(after)).toContain('| <!--ins bbbb row--> x |  |');
      expectSound('own row', after);
    }
  });
});

/** The text of each cell of the table in `text`: what a reader of the table reads. */
function cells(text: string): string[][] {
  const table = readTables(text, parse(text))[0];
  return (table?.rows ?? []).map((row) =>
    row.cells.map((cell) => text.slice(cell.textFrom, cell.textTo)),
  );
}
