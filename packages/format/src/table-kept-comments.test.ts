// A comment or a highlight wholly in a row or a column that is deleted with Track Changes on stays
// in the deletion's payload until the deletion is decided (format §3.7, rule 4; #1475).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment, deleteThread } from './comments.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { tableEdit, untrackedTableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { readTables } from './table.ts';
import {
  ada,
  bo,
  bodyOf,
  context,
  exactly,
  expectEveryOrderAlike,
  expectInOrder,
  file,
  thread,
} from './test-helpers.ts';
import { newestView, originalView, reviewView } from './views.ts';

const ROW = String.raw`<!--del k3xv row=2 \| <!-\-cmt c9qf-\->Pears<!-\-/c9qf-\-> \| 5 \|-->`;
const COL = String.raw`<!--del k3xv col=2  <!-\-cmt c9qf-\->Count<!-\-/c9qf-\-> \n -\-\-\-\- \n 3     \n 7     -->`;

const rowFile = (line = ROW, marks: Record<string, string> = { k3xv: 'ada' }) =>
  file(
    ['| Fruit | Count |', '| ----- | ----- |', '| Apples | 3 |', '| Plums | 7 |', '', line].join(
      '\n',
    ),
    marks,
    thread('c9qf', 'bo'),
  );
const colFile = (line = COL) =>
  file(
    ['| Fruit |', '| ----- |', '| Apples |', '| Plums |', '', line].join('\n'),
    { k3xv: 'ada' },
    thread('c9qf', 'bo'),
  );

describe('reading a comment in the payload of a deleted row or column', () => {
  it('finds the thread of a deleted row: no orphan, the mark with its range in the payload', () => {
    const parsed = parse(rowFile());
    expect(parsed.warnings).toEqual([]);
    const [found] = payloadMarksOf(parsed);
    expect(found?.mark.id).toBe('c9qf');
    expect(found?.mark.kind).toBe('cmt');
    expect(found?.chain[0]?.owner).toBe('k3xv');
    expect(found?.chain[0]?.table).toBe('row');
    const site = found!.chain[0]!;
    const segment = found!.mark.segments[0]!;
    expect(site.text.slice(segment.content.from, segment.content.to)).toBe('Pears');
  });

  it('reads the views of it: the row with its words in the original, no row in the newest', () => {
    const text = rowFile();
    expect(originalView(text).text).toBe(
      '| Fruit | Count |\n| ----- | ----- |\n| Apples | 3 |\n| Pears | 5 |\n| Plums | 7 |\n',
    );
    expect(newestView(text).text).toBe(
      '| Fruit | Count |\n| ----- | ----- |\n| Apples | 3 |\n| Plums | 7 |\n',
    );
  });

  it('finds the thread of a deleted column, in its cell', () => {
    const parsed = parse(colFile());
    expect(parsed.warnings).toEqual([]);
    const [found] = payloadMarksOf(parsed);
    expect(found?.mark.id).toBe('c9qf');
    expect(found?.chain[0]?.table).toBe('col');
    expect(originalView(colFile()).text).toBe(
      '| Fruit | Count |\n| ----- | ----- |\n| Apples | 3     |\n| Plums | 7     |\n',
    );
  });

  it('reads a highlight the same way', () => {
    const text = file(
      [
        '| Fruit | Count |',
        '| ----- | ----- |',
        '| Apples | 3 |',
        '',
        ROW.replaceAll('cmt c9qf', 'hl h4kz').replaceAll('c9qf', 'h4kz'),
      ].join('\n'),
      { k3xv: 'ada', h4kz: 'bo' },
    );
    const parsed = parse(text);
    expect(parsed.warnings).toEqual([]);
    expect(payloadMarksOf(parsed).map((found) => [found.mark.id, found.mark.kind])).toEqual([
      ['h4kz', 'hl'],
    ]);
  });

  it('reads as text a mark whose markers are in two cells of a deleted column, and says so', () => {
    const line = String.raw`<!--del k3xv col=2  <!-\-cmt c9qf-\->Count \n -\-\-\-\- \n 3<!-\-/c9qf-\->     \n 7     -->`;
    const parsed = parse(colFile(line));
    expect(payloadMarksOf(parsed)).toEqual([]);
    expect(parsed.warnings.map((warning) => warning.code).toSorted()).toEqual([
      'orphan-thread',
      'payload-mark',
    ]);
  });

  it('reads as text a change in a deleted row: it keeps comments and highlights only', () => {
    const line = String.raw`<!--del k3xv row=2 \| <!-\-ins n7pd-\->Pears<!-\-/n7pd-\-> \| 5 \|-->`;
    const parsed = parse(rowFile(line, { k3xv: 'ada', n7pd: 'bo' }));
    expect(payloadMarksOf(parsed)).toEqual([]);
    expect(parsed.warnings.map((warning) => warning.code)).toContain('payload-mark');
  });
});

const ROWS =
  '| Fruit  | Count |\n| ------ | ----- |\n| Apples | 3     |\n| Pears  | 5     |\n| Plums  | 7     |';
const COLS =
  '| Fruit  | Count | Price |\n| ------ | ----- | ----- |\n| Apples | 3     | 1.20  |\n| Pears  | 5     | 0.90  |';
const trim = (text: string) => bodyOf(text).replace(/[\r\n]+$/, '');
const noted = (table: string, word: string) =>
  file(table.replace(word, `<!--cmt c9qf-->${word}<!--/c9qf-->`), {}, thread('c9qf', 'bo'));
const lit = (table: string, word: string) =>
  file(table.replace(word, `<!--hl h4kz-->${word}<!--/h4kz-->`), { h4kz: 'bo' });

type Shape = { kind: 'deleteRows'; rows: number[] } | { kind: 'deleteCols'; cols: number[] };
function edit(text: string, shape: Shape, ids = ['k3x9'], who: typeof ada | null = ada): string {
  const table = readTables(text, parse(text))[0]?.from ?? 0;
  const op = { ...shape, table } as TableOp;
  const done = who ? tableEdit(text, op, context(who, ids)) : untrackedTableEdit(text, op);
  return applyChanges(text, done.changes);
}
const decided = (text: string, ...steps: [typeof accept, string][]) =>
  steps.reduce((now, [decide, id]) => applyChanges(now, decide(now, id)), text);
const threads = (text: string) => parse(text).ledger.comments.map((t) => t.id);

describe('deleting a row that holds a comment, tracked (format §3.7, rule 4)', () => {
  const start = noted(ROWS, 'Pears');
  const deleted = edit(start, { kind: 'deleteRows', rows: [2] });

  it('keeps the comment in the deletion, with its markers, and writes no point', () => {
    expect(trim(deleted)).toBe(
      String.raw`| Fruit  | Count |
| ------ | ----- |
| Apples | 3     |
| Plums  | 7     |

<!--del k3x9 row=2 \| <!-\-cmt c9qf-\->Pears<!-\-/c9qf-\->  \| 5     \|-->`,
    );
    expectInOrder('deleted', ['c9qf'], deleted);
    expect(originalView(deleted).text).toBe(originalView(start).text);
    expect(newestView(deleted).text).toBe(`${ROWS.replace('| Pears  | 5     |\n', '')}\n`);
  });

  it('rejecting the deletion gives the file back byte for byte, the comment on its text', () => {
    expect(decided(deleted, [reject, 'k3x9'])).toBe(start);
    expect(applyChanges(deleted, rejectAll(deleted))).toBe(start);
  });

  it('accepting it makes the comment a point at the start of the row below', () => {
    const after = decided(deleted, [accept, 'k3x9']);
    expect(trim(after)).toBe(
      ROWS.replace('| Pears  | 5     |\n', '').replace('Plums', '<!--cmt c9qf-->Plums'),
    );
    expectInOrder('accepted', ['c9qf'], after);
    expect(applyChanges(deleted, acceptAll(deleted))).toBe(after);
  });

  it('accepting the deletion of the last row puts the point at the end of the row above', () => {
    const last = edit(noted(ROWS, 'Plums'), { kind: 'deleteRows', rows: [3] });
    expect(trim(last)).toContain(
      String.raw`<!--del k3x9 row=3 \| <!-\-cmt c9qf-\->Plums<!-\-/c9qf-\->`,
    );
    const after = decided(last, [accept, 'k3x9']);
    expect(trim(after)).toBe(
      ROWS.replace('\n| Plums  | 7     |', '').replace('| 5     |', '| 5<!--cmt c9qf-->     |'),
    );
    expectInOrder('accepted', ['c9qf'], after);
  });

  it('shows the thread to an agent, after the cell it is in', () => {
    expect(reviewView(deleted)).toContain(
      '| {--Pears--}{>>[c9qf bo] A note.<<}  | {--5--}     |{>>[k3x9 ada] Deleted row<<}',
    );
  });

  it('deleting the thread while the deletion waits takes its markers out of the payload', () => {
    const gone = applyChanges(deleted, deleteThread(deleted, 'c9qf'));
    expect(trim(gone)).toContain(String.raw`<!--del k3x9 row=2 \| Pears  \| 5     \|-->`);
    expectInOrder('thread deleted', [], gone);
    expect(trim(decided(gone, [reject, 'k3x9']))).toBe(ROWS);
  });

  it('reads alike in every order with the row below deleted too, the point in one place', () => {
    const two = edit(deleted, { kind: 'deleteRows', rows: [2] }, ['w8nn']);
    // Accepting the first passes the comment on to the deleted row that waits after it.
    const passed = decided(two, [accept, 'k3x9']);
    expect(trim(passed)).toContain(
      String.raw`<!--del w8nn row=2 \| <!-\-cmt c9qf-\->Plums  \| 7     \|-->`,
    );
    expectInOrder('passed on', ['c9qf'], passed);
    const onPlums = ROWS.replace('| Pears  | 5     |\n', '').replace(
      'Plums',
      '<!--cmt c9qf-->Plums',
    );
    expect(trim(decided(two, [accept, 'k3x9'], [reject, 'w8nn']))).toBe(onPlums);
    expect(trim(decided(two, [reject, 'w8nn'], [accept, 'k3x9']))).toBe(onPlums);
    const onApples = ROWS.split('\n')
      .slice(0, 3)
      .join('\n')
      .replace('| 3     |', '| 3<!--cmt c9qf-->     |');
    expect(trim(decided(two, [accept, 'k3x9'], [accept, 'w8nn']))).toBe(onApples);
    expect(trim(decided(two, [accept, 'w8nn'], [accept, 'k3x9']))).toBe(onApples);
    expect(trim(applyChanges(two, acceptAll(two)))).toBe(onApples);
    expect(decided(two, [reject, 'k3x9'], [reject, 'w8nn'])).toBe(start);
    expect(decided(two, [reject, 'w8nn'], [reject, 'k3x9'])).toBe(start);
    expectEveryOrderAlike('two rows', two, bodyOf);
  }, 60_000);

  it('reads alike in every order with the row above deleted too, when both were the last', () => {
    // Plums holds the comment and Pears is deleted too: no row stands below either.
    const first = edit(noted(ROWS, 'Plums'), { kind: 'deleteRows', rows: [2] }, ['w8nn']);
    const two = edit(first, { kind: 'deleteRows', rows: [2] });
    expect(trim(two)).toContain(
      String.raw`<!--del w8nn row=2 \| Pears  \| 5     \|-->
<!--del k3x9 row=2 \| <!-\-cmt c9qf-\->Plums<!-\-/c9qf-\->  \| 7     \|-->`,
    );
    // Accepting it passes the comment on to the deleted row that waits before it, at its end.
    const passed = decided(two, [accept, 'k3x9']);
    expect(trim(passed)).toContain(
      String.raw`<!--del w8nn row=2 \| Pears  \| 5<!-\-cmt c9qf-\->     \|-->`,
    );
    expectInOrder('passed back', ['c9qf'], passed);
    const onPears = decided(two, [accept, 'k3x9'], [reject, 'w8nn']);
    expect(trim(onPears)).toContain('| Pears  | 5<!--cmt c9qf-->     |');
    expect(decided(two, [reject, 'w8nn'], [accept, 'k3x9'])).toBe(onPears);
    const onApples = decided(two, [accept, 'k3x9'], [accept, 'w8nn']);
    expect(trim(onApples)).toContain('| Apples | 3<!--cmt c9qf-->     |');
    expect(decided(two, [accept, 'w8nn'], [accept, 'k3x9'])).toBe(onApples);
    expect(applyChanges(two, acceptAll(two))).toBe(onApples);
    expectEveryOrderAlike('two last rows', two, bodyOf);
  }, 60_000);

  it('two comments passed on stand in the order of their rows, in every order', () => {
    const both = file(
      ROWS.replace('Pears', '<!--cmt c9qf-->Pears<!--/c9qf-->').replace(
        'Plums',
        '<!--cmt d7wr-->Plums<!--/d7wr-->',
      ),
      {},
      [...thread('c9qf', 'bo'), ...thread('d7wr', 'bo')],
    );
    const two = edit(
      edit(both, { kind: 'deleteRows', rows: [2] }),
      { kind: 'deleteRows', rows: [2] },
      ['w8nn'],
    );
    const all = applyChanges(two, acceptAll(two));
    expect(trim(all)).toContain('| Apples | 3<!--cmt c9qf--><!--cmt d7wr-->     |');
    expect(decided(two, [accept, 'k3x9'], [accept, 'w8nn'])).toBe(all);
    expect(decided(two, [accept, 'w8nn'], [accept, 'k3x9'])).toBe(all);
    expectEveryOrderAlike('two comments', two, bodyOf);
  }, 60_000);

  it('keeps a highlight the same way, and accepting the deletion takes it with the row', () => {
    const before = lit(ROWS, 'Pears');
    const made = edit(before, { kind: 'deleteRows', rows: [2] });
    expect(trim(made)).toContain(
      String.raw`<!--del k3x9 row=2 \| <!-\-hl h4kz-\->Pears<!-\-/h4kz-\->  \| 5     \|-->`,
    );
    expect(parse(made).warnings).toEqual([]);
    expect(decided(made, [reject, 'k3x9'])).toBe(before);
    const after = decided(made, [accept, 'k3x9']);
    expect(trim(after)).toBe(ROWS.replace('| Pears  | 5     |\n', ''));
    expect(parse(after).ledger.marks).toEqual({});
    // Dismissing the highlight while the deletion waits takes its markers out of the payload.
    const dismissed = decided(made, [accept, 'h4kz']);
    expect(trim(dismissed)).toContain(String.raw`<!--del k3x9 row=2 \| Pears  \| 5     \|-->`);
    expect(Object.keys(parse(dismissed).ledger.marks)).toEqual(['k3x9']);
  });

  it('with Track Changes off the row goes, and the comment is a point at once', () => {
    const plain = edit(start, { kind: 'deleteRows', rows: [2] }, [], null);
    expect(trim(plain)).toBe(
      ROWS.replace('| Pears  | 5     |\n', '').replace('Plums', '<!--cmt c9qf-->Plums'),
    );
  });

  it('a comment with a part outside the row is a point at once, as before', () => {
    const across = file(
      ROWS.replace('Pears', '<!--cmt c9qf-->Pears').replace('Plums', 'Plums<!--/c9qf-->'),
      {},
      thread('c9qf', 'bo'),
    );
    const made = edit(across, { kind: 'deleteRows', rows: [2] });
    expect(trim(made)).toContain(String.raw`<!--del k3x9 row=2 \| Pears  \| 5     \|-->`);
    expect(trim(made)).toContain('<!--cmt c9qf-->Plums<!--/c9qf-->');
  });

  it("a comment whose closer stands after the row's last pipe is a point at once", () => {
    const outside = file(
      ROWS.replace('| 5     |', '| <!--cmt c9qf-->5     |<!--/c9qf-->'),
      {},
      thread('c9qf', 'bo'),
    );
    const made = edit(outside, { kind: 'deleteRows', rows: [2] });
    expect(trim(made)).not.toContain('cmt c9qf-\\->');
    expect(threads(made)).toEqual(['c9qf']);
    expect(parse(made).warnings).toEqual([]);
    expectEveryOrderAlike('closer outside', made, exactly);
  });

  it('a comment that starts at the end of the row above (no pipe at the start) is a point at once', () => {
    const text = file('a | b\n-- | --\n1 | 2\nx | y');
    const at = text.indexOf('x | y');
    const commented = applyChanges(
      text,
      addComment(text, { from: at, to: at + 1 }, 'A note.', context(bo, ['r4st'])).changes,
    );
    expect(trim(commented)).toContain('1 | 2<!--cmt r4st-->\nx<!--/r4st--> | y');
    const made = edit(commented, { kind: 'deleteRows', rows: [2] });
    expect(trim(made)).toContain(String.raw`<!--del k3x9 row=2 x \| y-->`);
    expect(threads(made)).toEqual(['r4st']);
    expect(parse(made).warnings).toEqual([]);
  });

  it('a mark that code in the row would take in the payload is not kept', () => {
    const coded = file(
      ROWS.replace('| Pears  | 5     |', '| `a | <!--cmt c9qf-->b<!--/c9qf-->` |'),
      {},
      thread('c9qf', 'bo'),
    );
    if (!parse(coded).marks.some((mark) => mark.id === 'c9qf')) return;
    const made = edit(coded, { kind: 'deleteRows', rows: [2] });
    expect(parse(made).warnings).toEqual([]);
    expect(threads(made)).toEqual(['c9qf']);
  });
});

describe('deleting a column that holds a comment, tracked (format §3.7, rule 4)', () => {
  const start = noted(COLS, 'Count');
  const deleted = edit(start, { kind: 'deleteCols', cols: [1] });

  it('keeps the comment in its cell of the deletion, and writes no point', () => {
    expect(trim(deleted)).toBe(
      String.raw`| Fruit  | Price |
| ------ | ----- |
| Apples | 1.20  |
| Pears  | 0.90  |

<!--del k3x9 col=2  <!-\-cmt c9qf-\->Count<!-\-/c9qf-\-> \n -\-\-\-\- \n 3     \n 5     -->`,
    );
    expectInOrder('deleted', ['c9qf'], deleted);
    expect(originalView(deleted).text).toBe(originalView(start).text);
  });

  it('rejecting the deletion gives the file back byte for byte', () => {
    expect(decided(deleted, [reject, 'k3x9'])).toBe(start);
    expect(applyChanges(deleted, rejectAll(deleted))).toBe(start);
  });

  it('accepting it makes the comment a point in the cell after, in the same row', () => {
    const after = decided(deleted, [accept, 'k3x9']);
    expect(trim(after)).toContain('| Fruit  | <!--cmt c9qf-->Price |');
    expectInOrder('accepted', ['c9qf'], after);
    const inRow = edit(noted(COLS, '5 '), { kind: 'deleteCols', cols: [1] });
    expect(trim(decided(inRow, [accept, 'k3x9']))).toContain('| Pears  | <!--cmt c9qf-->0.90  |');
    const last = edit(noted(COLS, 'Price'), { kind: 'deleteCols', cols: [2] });
    expect(trim(decided(last, [accept, 'k3x9']))).toContain('| Count<!--cmt c9qf--> |');
  });

  it('shows the thread to an agent, after the cell it is in', () => {
    expect(reviewView(deleted)).toContain(
      '{--Count--}{>>[c9qf bo] A note.<<}{>>[k3x9 ada] Deleted column<<}',
    );
  });

  it('reads alike in every order with the column after it deleted too, the point in one place', () => {
    const two = edit(deleted, { kind: 'deleteCols', cols: [1] }, ['w8nn']);
    const passed = decided(two, [accept, 'k3x9']);
    expect(trim(passed)).toContain(String.raw`<!--del w8nn col=2  <!-\-cmt c9qf-\->Price \n`);
    expectInOrder('passed on', ['c9qf'], passed);
    const first = decided(two, [accept, 'k3x9'], [reject, 'w8nn']);
    expect(trim(first)).toContain('| Fruit  | <!--cmt c9qf-->Price |');
    expect(decided(two, [reject, 'w8nn'], [accept, 'k3x9'])).toBe(first);
    const both = decided(two, [accept, 'k3x9'], [accept, 'w8nn']);
    expect(trim(both)).toContain('| Fruit<!--cmt c9qf-->  |');
    expect(decided(two, [accept, 'w8nn'], [accept, 'k3x9'])).toBe(both);
    expect(decided(two, [reject, 'k3x9'], [reject, 'w8nn'])).toBe(start);
    expectEveryOrderAlike('two columns', two, bodyOf);
  }, 60_000);

  it('reads alike in every order with the column before it deleted too, when both were the last', () => {
    const first = edit(noted(COLS, 'Price'), { kind: 'deleteCols', cols: [1] }, ['w8nn']);
    const two = edit(first, { kind: 'deleteCols', cols: [1] });
    const passed = decided(two, [accept, 'k3x9']);
    expect(trim(passed)).toContain(String.raw`<!--del w8nn col=2  Count<!-\-cmt c9qf-\-> \n`);
    expectInOrder('passed back', ['c9qf'], passed);
    const onCount = decided(two, [accept, 'k3x9'], [reject, 'w8nn']);
    expect(trim(onCount)).toContain('| Fruit  | Count<!--cmt c9qf--> |');
    expect(decided(two, [reject, 'w8nn'], [accept, 'k3x9'])).toBe(onCount);
    const onFruit = decided(two, [accept, 'k3x9'], [accept, 'w8nn']);
    expect(trim(onFruit)).toContain('| Fruit<!--cmt c9qf-->  |');
    expect(decided(two, [accept, 'w8nn'], [accept, 'k3x9'])).toBe(onFruit);
    expectEveryOrderAlike('two last columns', two, bodyOf);
  }, 60_000);

  it('keeps a highlight the same way', () => {
    const before = lit(COLS, 'Count');
    const made = edit(before, { kind: 'deleteCols', cols: [1] });
    expect(trim(made)).toContain(String.raw`col=2  <!-\-hl h4kz-\->Count<!-\-/h4kz-\-> \n`);
    expect(parse(made).warnings).toEqual([]);
    expect(decided(made, [reject, 'k3x9'])).toBe(before);
    expect(parse(decided(made, [accept, 'k3x9'])).ledger.marks).toEqual({});
  });

  it('with Track Changes off the column goes, and the comment is a point at once', () => {
    const plain = edit(start, { kind: 'deleteCols', cols: [1] }, [], null);
    expect(trim(plain)).toContain('| Fruit  | <!--cmt c9qf-->Price |');
  });
});
