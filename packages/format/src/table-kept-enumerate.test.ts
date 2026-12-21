// Every small shape of a comment in a row or a column deleted with Track Changes on, beside one other
// change of the table by the comment's author, made before or after the deletion (format §3.7,
// rule 4; #1475): each reads alike in every order of decisions, and no decision is refused.
// `REDLINES_ENUM_OUT=<file>` writes each shape's result there, to compare with another build.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { tableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { readTables } from './table.ts';
import type { TableRead } from './table.ts';
import {
  ada,
  bo,
  bodyOf,
  context,
  expectEveryOrderAlike,
  expectNoDecisionRefused,
  file,
} from './test-helpers.ts';
import type { Person } from './types.ts';

/** An operation without its table, which is found in each text. */
type Bare<T> = T extends unknown ? Omit<T, 'table'> : never;
type Shape = Bare<TableOp>;

/** Ada's ids, and Bo's. */
const ADA = ['k3x9', 'x7vb', 'g8hm', 'j9kp', 's5wt', 'v2bn'];
const IDS = ['k3x9', 'w8nn', 'q6rs', 'c2dd', 'n3cd', 'm5tn', 'p4qz', 'r7tp', 'z2pq', 'h6fd'];

/** A table of `rows` body rows and `cols` columns, in one of the four ways of writing its pipes. */
function tableOf(rows: number, cols: number, layout: string): string {
  const line = (cells: string[]) => {
    const inner = cells.join(' | ');
    if (layout === 'piped') return `| ${inner} |`;
    if (layout === 'lead') return `| ${inner}`;
    if (layout === 'trail') return `${inner} |`;
    return inner;
  };
  const letters = 'abcdefgh';
  const out = [line(Array.from({ length: cols }, (_, c) => `H${letters[c]}`))];
  out.push(line(Array.from({ length: cols }, () => '--')));
  for (let r = 1; r <= rows; r++)
    out.push(line(Array.from({ length: cols }, (_, c) => `${letters[c]}${r}`)));
  return out.join('\n');
}

/** The text with Bo's comment on `from`..`to`, or null where no comment can be made there. */
function noteOn(text: string, from: number, to: number): string | null {
  try {
    return applyChanges(
      text,
      addComment(text, { from, to }, 'A note.', context(bo, ['c9qf'])).changes,
    );
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

const tableIn = (text: string): TableRead | undefined => readTables(text, parse(text))[0];

function made(text: string, op: Shape, by: Person, ids: string[]): string {
  const table = tableIn(text)?.from ?? 0;
  return applyChanges(text, tableEdit(text, { ...op, table }, context(by, ids)).changes);
}

/** The row or column of the table that holds the comment's opener, now. */
function holder(text: string, axis: 'row' | 'col'): number {
  const table = tableIn(text);
  const at = text.indexOf('<!--cmt c9qf-->');
  if (!table || at < 0) return -1;
  const row = table.rows.findIndex((r) => r.from <= at && at <= r.to);
  if (axis === 'row') return row;
  return table.rows[row]?.cells.findIndex((c) => c.from <= at && at <= c.to) ?? -1;
}

type Other = { label: string; op: Shape };

/** Bo's other changes of the table, for rows: each deletion, move and insertion there is. */
function rowOthers(count: number, held: number): Other[] {
  const out: Other[] = [];
  for (let j = 1; j <= count; j++) {
    if (j !== held) out.push({ label: `del${j}`, op: { kind: 'deleteRows', rows: [j] } });
  }
  for (let j = 1; j <= count; j++) {
    for (let to = 1; to <= count + 1; to++) {
      if (to !== j && to !== j + 1) {
        out.push({ label: `move${j}to${to}`, op: { kind: 'moveRows', rows: [j], to } });
      }
    }
  }
  for (let after = 0; after <= count; after++) {
    out.push({ label: `ins${after}`, op: { kind: 'insertRows', after, count: 1 } });
  }
  return out;
}

/** The same for columns. */
function colOthers(count: number, held: number): Other[] {
  const out: Other[] = [];
  for (let j = 0; j < count; j++) {
    if (j !== held) out.push({ label: `del${j}`, op: { kind: 'deleteCols', cols: [j] } });
  }
  for (let j = 0; j < count; j++) {
    for (let to = 0; to <= count; to++) {
      if (to !== j && to !== j + 1) {
        out.push({ label: `move${j}to${to}`, op: { kind: 'moveCols', cols: [j], to } });
      }
    }
  }
  for (let after = 0; after <= count; after++) {
    out.push({ label: `ins${after}`, op: { kind: 'insertCols', after, count: 1 } });
  }
  return out;
}

/** What one shape gives: refused when it can't be made, else sound or wrong. */
function judge(label: string, make: () => string): string {
  let text: string;
  try {
    text = make();
  } catch (error) {
    if (error instanceof EditError) return 'refused';
    throw error;
  }
  try {
    expectEveryOrderAlike(label, text, bodyOf);
    expectNoDecisionRefused(label, text);
    return 'sound';
  } catch (error) {
    return `wrong: ${(error as Error).message.split('\n')[0]}`;
  }
}

/**
 * The shapes that read otherwise in two orders before the rule too: an insertion made first, and a
 * comment that isn't kept (#2044). Each one here fails the test when it reads alike, and so leaves
 * the list.
 */
const KNOWN = new Set([
  'cols/bare/3/0/ins2/other-first',
  'cols/bare/3/0/ins3/other-first',
  'cols/bare/3/2/ins2/other-first',
  'cols/bare/4/0/ins2/other-first',
  'cols/bare/4/0/ins3/other-first',
  'cols/bare/4/2/ins2/other-first',
  'cols/lead/3/2/ins2/other-first',
  'cols/lead/4/2/ins2/other-first',
  'rows/bare/3/1/cell3/ins1/other-first',
  'rows/bare/3/2/cell3/ins2/other-first',
  'rows/bare/3/2/row/ins1/other-first',
  'rows/bare/3/3/cell3/ins3/other-first',
  'rows/bare/3/3/row/ins2/other-first',
  'rows/bare/4/1/cell3/ins1/other-first',
  'rows/bare/4/2/cell3/ins2/other-first',
  'rows/bare/4/2/row/ins1/other-first',
  'rows/bare/4/3/cell3/ins3/other-first',
  'rows/bare/4/3/row/ins2/other-first',
  'rows/bare/4/4/cell3/ins4/other-first',
  'rows/bare/4/4/row/ins3/other-first',
  'rows/lead/3/3/cell3/ins2/other-first',
  'rows/lead/3/3/cell3/ins3/other-first',
  'rows/lead/3/3/row/ins2/other-first',
  'rows/lead/3/3/row/ins3/other-first',
  'rows/lead/4/4/cell3/ins3/other-first',
  'rows/lead/4/4/cell3/ins4/other-first',
  'rows/lead/4/4/row/ins3/other-first',
  'rows/lead/4/4/row/ins4/other-first',
  'rows/trail/3/2/row/ins1/other-first',
  'rows/trail/3/3/row/ins2/other-first',
  'rows/trail/4/2/row/ins1/other-first',
  'rows/trail/4/3/row/ins2/other-first',
  'rows/trail/4/4/row/ins3/other-first',
]);

describe('a kept comment beside one other change of the table, every shape (#1475)', () => {
  it('reads alike in every order, for rows and for columns', () => {
    const results: Record<string, string> = {};
    for (const layout of ['piped', 'lead', 'trail', 'bare']) {
      for (const rows of [3, 4]) {
        const plain = file(tableOf(rows, 3, layout));
        // Rows: a comment on a cell of the second or third column, or on the whole row.
        for (let held = 1; held <= rows; held++) {
          const row = tableIn(plain)?.rows[held];
          if (!row) continue;
          for (const [range, from, to] of [
            ['cell2', row.cells[1]?.textFrom, row.cells[1]?.textTo],
            ['cell3', row.cells[2]?.textFrom, row.cells[2]?.textTo],
            ['row', row.cells[0]?.textFrom, row.cells[2]?.textTo],
          ] as const) {
            if (from === undefined || to === undefined) continue;
            const noted = noteOn(plain, from, to);
            if (noted === null) continue;
            const del = (text: string) =>
              made(text, { kind: 'deleteRows', rows: [holder(text, 'row')] }, ada, ADA);
            for (const other of rowOthers(rows, held)) {
              const key = `rows/${layout}/${rows}/${held}/${range}/${other.label}`;
              results[`${key}/delete-first`] = judge(key, () =>
                made(del(noted), other.op, bo, IDS.slice(1)),
              );
              results[`${key}/other-first`] = judge(key, () =>
                del(made(noted, other.op, bo, IDS.slice(1))),
              );
            }
          }
        }
        // Columns: a comment on a cell of each column, in the second row.
        for (let held = 0; held < 3; held++) {
          const cell = tableIn(plain)?.rows[2]?.cells[held];
          if (!cell) continue;
          const noted = noteOn(plain, cell.textFrom, cell.textTo);
          if (noted === null) continue;
          const del = (text: string) =>
            made(text, { kind: 'deleteCols', cols: [holder(text, 'col')] }, ada, ADA);
          for (const other of colOthers(3, held)) {
            const key = `cols/${layout}/${rows}/${held}/${other.label}`;
            results[`${key}/delete-first`] = judge(key, () =>
              made(del(noted), other.op, bo, IDS.slice(1)),
            );
            results[`${key}/other-first`] = judge(key, () =>
              del(made(noted, other.op, bo, IDS.slice(1))),
            );
          }
        }
      }
    }
    const out = process.env['REDLINES_ENUM_OUT'];
    if (out) writeFileSync(out, JSON.stringify(results, null, 1));
    const wrong = Object.keys(results).filter((key) => results[key]?.startsWith('wrong'));
    expect(wrong.filter((key) => !KNOWN.has(key)).map((key) => `${key}: ${results[key]}`)).toEqual(
      [],
    );
    expect([...KNOWN].filter((key) => !wrong.includes(key))).toEqual([]);
    // The shapes that can't be made, as at the base (#1970): a new refusal fails here as a new wrong
    // shape does above, and one that goes is a change of this number on purpose.
    const refused = Object.values(results).filter((result) => result === 'refused').length;
    expect(refused).toBe(866);
  }, 1_800_000);
});
