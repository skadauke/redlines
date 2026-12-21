// A comment in a row or a column that is deleted with Track Changes on stays in the deletion until it
// is decided (format §3.7, rule 4; #1475): its note is in the rail, at the table, not detached, and
// beside the ghost of the row, or the row of the column's cell, not on the hidden deletion line.
import { describe, expect, it } from 'vitest';
import { notesIn } from './rail.ts';
import { file, PEOPLE, thread } from './test-helpers.ts';
import { parse } from '@redlines/format';

const ledger = [...PEOPLE, 'marks:', '  k3xv: {by: ada, at: 2026-10-31T09:45Z}', 'comments:'];
const ROW = file(
  [
    '| Fruit | Count |',
    '| ----- | ----- |',
    '| Apples | 3 |',
    '| Plums | 7 |',
    '',
    '<!--del k3xv row=2 \\| <!-\\-cmt c9qf-\\->Pears<!-\\-/c9qf-\\-> \\| 5 \\|-->',
  ].join('\n'),
  [...ledger, ...thread('c9qf', 'bo', 'Are pears in season?')],
);
const COL = file(
  [
    '| Fruit |',
    '| ----- |',
    '| Apples |',
    '| Plums |',
    '',
    '<!--del k3xv col=2  Count \\n -\\-\\-\\-\\- \\n <!-\\-cmt c9qf-\\->3<!-\\-/c9qf-\\-> \\n 7 -->',
  ].join('\n'),
  [...ledger, ...thread('c9qf', 'bo', 'Only three?')],
);

describe('the note of a thread that a deleted row or column keeps', () => {
  it('is at the row the deleted one comes back in front of, and is not detached', () => {
    const parsed = parse(ROW);
    expect(parsed.warnings).toEqual([]);
    const [note] = notesIn(parsed, []);
    expect(note?.id).toBe('c9qf');
    expect(note?.place).toBeUndefined();
    expect(note?.pos).toBe(ROW.indexOf('| Plums'));
  });

  it("is at the row of the comment's cell, for a column", () => {
    const parsed = parse(COL);
    expect(parsed.warnings).toEqual([]);
    const [note] = notesIn(parsed, []);
    expect(note?.place).toBeUndefined();
    expect(note?.pos).toBe(COL.indexOf('| Apples'));
  });
});
