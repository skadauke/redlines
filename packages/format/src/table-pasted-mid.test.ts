// Another person's row or column in a table that someone pasted in the middle of a paragraph
// (#1804): the paste is an insertion with a split in front of the table and another after it. No
// unit of the table alone holds a replacement there, so an operation that the split in front would
// strand, or that would take the paragraph after the table into a row's deletion, is written as the
// replacement of the paragraph and the table together (format §3.7, §3.12).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import { tableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { ada, bo, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { originalView } from './views.ts';

const TABLE = '| A | B |\n| --- | --- |\n| r0c0 | r0c1 |\n| r1c0 | r1c1 |';

/** Ada's table, pasted with Track Changes on in the middle of `A para graph.` in `body`. */
function pasted(body: string): string {
  const text = file(body);
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const at = text.indexOf('A para') + 'A para'.length;
  const insert = `${eol}${eol}${TABLE.replaceAll('\n', eol)}${eol}${eol}`;
  return applyChanges(
    text,
    trackedEdit(text, { from: at, to: at, insert }, context(ada, ['tnvq', 'nfkp', 'zzbb'])),
  );
}

const OPS: Record<string, unknown>[] = [
  { kind: 'insertRows', after: 0, count: 1 },
  { kind: 'insertRows', after: 1, count: 1 },
  { kind: 'insertRows', after: 2, count: 1 },
  { kind: 'insertCols', after: 0, count: 1 },
  { kind: 'insertCols', after: 1, count: 1 },
  { kind: 'insertCols', after: 2, count: 1 },
  { kind: 'align', cols: [0], align: 'center' },
  { kind: 'moveRows', rows: [2], to: 0 },
  { kind: 'moveRows', rows: [1], to: 0 },
  { kind: 'moveRows', rows: [2], to: 1 },
  { kind: 'moveCols', cols: [1], to: 0 },
  { kind: 'deleteCols', cols: [1] },
];

describe('another person’s row or column in a table pasted mid-paragraph (#1804)', () => {
  for (const [name, body] of [
    ['the last block', 'A para graph.\n'],
    ['a paragraph after it', 'A para graph.\n\nAfter.\n'],
    ['a CRLF file', 'A para graph.\r\n\r\nAfter.\r\n'],
  ] as const) {
    it(`reads alike in every order, and is never stuck, in ${name}`, () => {
      const text = pasted(body);
      expect(bodyOf(text)).toMatch(/A para<!--ins tnvq--><!--split nfkp-->/);
      expect(bodyOf(text)).toMatch(/<!--\/tnvq--><!--split zzbb-->/);
      const table = readTables(text, parse(text))[0]!.from;
      for (const op of OPS) {
        const label = `${name}: ${JSON.stringify(op)}`;
        let done: ReturnType<typeof tableEdit>;
        try {
          done = tableEdit(
            text,
            { ...op, table } as TableOp,
            context(bo, ['bbcc', 'bbdd', 'bbff', 'bbgg', 'bbhh']),
          );
        } catch (error) {
          // What the rules refuse for Ada's pending change is refused as before; the issue's rows
          // and columns are written.
          if (!(error instanceof EditError) || /^insert/.test(String(op['kind']))) throw error;
          continue;
        }
        const after = applyChanges(text, done.changes);
        const { outcomes, stuck } = everyOrder(after, exactly);
        expect(stuck, label).toEqual([]);
        for (const [decided, results] of outcomes) {
          expect([...results], `${label}: ${decided}`).toHaveLength(1);
        }
        expectEveryOrderRead(label, after);
        // A tracked operation leaves the original text as it was.
        expect(originalView(after).text, label).toBe(originalView(text).text);
      }
    }, 60_000);
  }

  it('writes a row inserted under the header as the replacement of the paragraph and the table', () => {
    const text = pasted('A para graph.\n');
    const table = readTables(text, parse(text))[0]!.from;
    const done = tableEdit(
      text,
      { kind: 'insertRows', table, after: 0, count: 1 },
      context(bo, ['bbcc', 'bbdd']),
    );
    const after = bodyOf(applyChanges(text, done.changes));
    // The paragraph, the table and the paragraph after it are one replacement, with Ada's paste in
    // its old text.
    expect(after).toMatch(/^<!--sub bb\w\w A para<!-\\-ins tnvq-\\->/);
    expect(after).toContain('\n\nA para\n\n| A | B |\n| --- | --- |\n|  |  |\n| r0c0 | r0c1 |');
    expect(after).toMatch(/\n\n graph\.<!--\/bb\w\w-->\n$/);
  });
});
