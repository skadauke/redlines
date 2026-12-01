// Another person's row, column or alignment in a table that someone pasted after a paragraph (#1775):
// the paste is an insertion with a split in front of the table, and rejecting the split alone joins
// the table to the paragraph. A change of the table's rows or columns that would be stranded there is
// written as a replacement of the table, so that every order of decisions reads alike and none is
// stuck (format §3.7, §3.12).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import { tableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { ada, bo, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const TABLE = '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |';

/** Ada's table, pasted with Track Changes on at the end of `A paragraph.` in `body`. */
function pasted(body: string): string {
  const text = file(body);
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const at = text.indexOf('A paragraph.') + 'A paragraph.'.length;
  const insert = `${eol}${eol}${TABLE.replaceAll('\n', eol)}`;
  return applyChanges(
    text,
    trackedEdit(text, { from: at, to: at, insert }, context(ada, ['tnvq', 'nfkp', 'zzaa'])),
  );
}

const OPS: Record<string, unknown>[] = [
  { kind: 'insertRows', after: 0, count: 1 },
  { kind: 'insertRows', after: 1, count: 1 },
  { kind: 'insertRows', after: 2, count: 1 },
  { kind: 'insertCols', after: 0, count: 1 },
  { kind: 'insertCols', after: 1, count: 1 },
  { kind: 'align', cols: [0], align: 'center' },
  { kind: 'deleteRows', rows: [1] },
  { kind: 'moveRows', rows: [1], to: 3 },
  { kind: 'moveCols', cols: [1], to: 0 },
];

describe('another person’s row or column in a pasted table (#1775)', () => {
  for (const [name, body] of [
    ['the last block', 'A paragraph.\n'],
    ['a paragraph after it', 'A paragraph.\n\nAfter.\n'],
    ['a CRLF file', 'A paragraph.\r\n\r\nAfter.\r\n'],
  ] as const) {
    it(`reads alike in every order, and is never stuck, in ${name}`, () => {
      const text = pasted(body);
      expect(bodyOf(text)).toContain('A paragraph.<!--ins tnvq--><!--split nfkp-->');
      const table = readTables(text, parse(text))[0]!.from;
      for (const op of OPS) {
        const label = `${name}: ${JSON.stringify(op)}`;
        const done = tableEdit(text, { ...op, table } as TableOp, context(bo, ['bbcc', 'bbdd']));
        const after = applyChanges(text, done.changes);
        const { outcomes, stuck } = everyOrder(after, exactly);
        expect(stuck, label).toEqual([]);
        for (const [decided, results] of outcomes) {
          expect([...results], `${label}: ${decided}`).toHaveLength(1);
        }
        expectEveryOrderRead(label, after);
      }
    }, 60_000);
  }

  it('writes the row at the grain of a row where rejecting the split strands nothing', () => {
    // A table that no split stands in front of: Bo's row is a row's mark, as ever.
    const text = file(`A paragraph.\n\n${TABLE}\n`);
    const done = tableEdit(
      text,
      { kind: 'insertRows', table: text.indexOf('| A'), after: 0, count: 1 },
      context(bo, ['bbcc']),
    );
    expect(bodyOf(applyChanges(text, done.changes))).toContain('<!--ins bbcc row-->');
  });
});
