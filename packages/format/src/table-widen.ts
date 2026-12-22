// A table operation that its rules refuse, written as a replacement of the table (format §3.12,
// lane R2): the operation is made on the table as the newest view reads it, which is what the same
// operation with Track Changes off writes there, and the edit that makes is written by `widen`.
// Other people's pending changes in the table stay in the old text of the replacement.
//
// `tableEdit` tries it when a table operation can't be written finely, and `trackedFormat` when a
// format change in a table's cell can't (`widenedCellFormat`).

import { applyChanges } from './changes.ts';
import { changesBetween } from './edit-support.ts';
import { EditError } from './errors.ts';
import { TAKES_IN } from './format-blocks.ts';
import { untrackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { parse } from './parse.ts';
import { readLine, tablesOfText } from './table.ts';
import { untrackedTableEdit } from './table-ops.ts';
import type { TableEdit, TableOp } from './table-ops.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, Range, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { scopeOf, widensHere } from './widen-scope.ts';
import { Untrackable, widen } from './widen.ts';

/**
 * The operation as a replacement of the table.
 *
 * @throws Untrackable when no unit holds it; EditError when the operation has no meaning on the
 *   table (an index outside it, the last row or column).
 */
export function widenedTableEdit(
  text: string,
  op: TableOp,
  ctx: EditContext,
  /** Where another person's mark ends at the table's edge, the table with the block beside it is
   * tried when the table alone holds nothing (a table pasted mid-paragraph, #1804). */
  beside = false,
): TableEdit {
  const view = newestView(text);
  const plain = untrackedTableEdit(view.text, { ...op, table: view.map.fromSource(op.table) });
  const made = changesBetween(view.text, applyChanges(view.text, plain.changes));
  const edits = op.kind === 'deleteTable' ? withTheLineAbove(view.text, made) : made;
  const done = beside ? widenBeside(text, edits, ctx) : widen(text, edits, ctx);
  const after = newestView(done.text);
  return { ...plain, changes: done.changes, caret: after.map.toSource(plain.caret, 1) };
}

/**
 * `widen`, and where no unit of the table holds the edit because another person's mark ends at its
 * edge (a split of a table pasted in the middle of a paragraph, its break right after the table,
 * #1804), the unit with the block beside it, which holds the mark whole. A unit that a mark still
 * touches at its edge is no write: its decisions with the mark would not read alike (#107).
 */
function widenBeside(text: string, edits: readonly TextChange[], ctx: EditContext) {
  // The try with the block beside draws the ids that the first one did.
  const drawn: Uint8Array[] = [];
  const { random } = ctx;
  const first: EditContext = random
    ? {
        ...ctx,
        random: (n) => {
          const bytes = random(n);
          drawn.push(Uint8Array.from(bytes));
          return bytes;
        },
      }
    : ctx;
  try {
    return widen(text, edits, first);
  } catch (refused) {
    if (!(refused instanceof Untrackable)) throw refused;
    let next = 0;
    const again: EditContext = random
      ? {
          ...ctx,
          random: (n) => {
            const bytes = drawn[next++];
            return bytes?.length === n ? bytes : random(n);
          },
        }
      : ctx;
    let done: ReturnType<typeof widen>;
    try {
      done = widen(text, edits, again, true);
    } catch (second) {
      if (second instanceof Untrackable || second instanceof EditError) throw refused;
      throw second;
    }
    if (done.touchingOthers.length > 0) throw refused;
    return done;
  }
}

/**
 * The deletion of a table that stands right under a line of text (a paragraph, a heading) as the
 * deletion of the break in front of it and the table, but not of the break after it: the edit then
 * lies in the block above and the table together, which is the unit that holds it (`widen` takes
 * the paragraph, or the heading, with the table), where the table's own unit would hold nothing.
 */
function withTheLineAbove(view: string, edits: readonly TextChange[]): TextChange[] {
  return edits.map((edit) => {
    const text = view.slice(edit.from, edit.to);
    if (edit.insert !== '' || !text.endsWith('\n') || view[edit.from - 1] !== '\n') return edit;
    const above =
      view
        .slice(0, edit.from - 1)
        .split('\n')
        .at(-1) ?? '';
    if (above.trim() === '') return edit;
    return { ...edit, from: edit.from - 1, to: edit.to - 1 };
  });
}

/** Whether `range` is in the text of one cell of a table, in a row with a leading pipe or without
 * one: the table is replaced whole, so the row's start has no marker to hold. */
function inCell(text: string, parsed: ReturnType<typeof parse>, range: Range): boolean {
  const table = tablesOfText(text, parsed).find(
    (one) => one.from <= range.from && range.to <= one.to,
  );
  const row = table?.rows.find((one) => one.from <= range.from && range.to <= one.to);
  if (!row) return false;
  const line = readLine(text, row.from, row.to);
  return line.cells.some((cell) => cell.contentFrom <= range.from && range.to <= cell.contentTo);
}

/** The codes of the refusals that a replacement of the table sets right. */
const WIDENABLE_CELL: readonly string[] = ['no-legal-placement', 'would-hide-marks', 'inside-code'];

/** Whether a change replaces text that holds a pending change or a comment of anyone's. */
function foldsAny(parsed: ReturnType<typeof parse>, changes: readonly TextChange[]): boolean {
  const end = parsed.ledgerRange?.from ?? Infinity;
  return parsed.marks.some((mark) =>
    mark.segments.some((s) =>
      changes.some(
        (change) =>
          change.from < end && s.open.from < change.to && (s.close?.to ?? s.open.to) > change.from,
      ),
    ),
  );
}

/** Whether a pending change or a comment stands in the lines around `range` with no blank line
 * between them: in the list the range is in, and so in any unit that holds it. */
function marksNear(text: string, parsed: ReturnType<typeof parse>, range: Range): boolean {
  let from = 0;
  let to = parsed.ledgerRange?.from ?? text.length;
  for (const gap of text.matchAll(/\r?\n[ \t>]*\r?\n/g)) {
    if (gap.index + gap[0].length <= range.from) from = gap.index + gap[0].length;
    else if (gap.index >= range.to) {
      to = Math.min(to, gap.index);
      break;
    }
  }
  return parsed.marks.some((mark) =>
    mark.segments.some((s) => s.open.from < to && (s.close?.to ?? s.open.to) > from),
  );
}

/** Whether a change replaces text that holds a pending change or a comment of the person's own:
 * rejecting the change alone would lose it. */
function foldsOwn(
  parsed: ReturnType<typeof parse>,
  changes: readonly TextChange[],
  ctx: EditContext,
): boolean {
  const end = parsed.ledgerRange?.from ?? Infinity;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by === ctx.author.handle &&
      mark.segments.some((s) =>
        changes.some(
          (change) =>
            change.from < end &&
            s.open.from < change.to &&
            (s.close?.to ?? s.open.to) > change.from,
        ),
      ),
  );
}

/**
 * A format change in the cells of a table that `trackedFormat` refused (`first`: another person's
 * change is in the cell, a row they inserted holds it, no place for the mark), written as a
 * replacement of the table: the format made on the table as the newest view reads it, as Track
 * Changes off would make it, and the edit that makes written by `widen`. Their pending changes stay
 * in the old text of the replacement.
 *
 * @throws `first` when a range is not in a cell, or no unit holds the change.
 */
export function widenedCellFormat(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
  first: unknown,
): TrackedEdits {
  if (!(first instanceof EditError) || !WIDENABLE_CELL.includes(first.code ?? 'markup')) {
    throw first;
  }
  const parsed = parse(text);
  // A cell of a table is the table's lane (R2), a list is the list's (R3).
  const inLane = (range: Range) =>
    scopeOf(text, range.from, range.to) === 'cell'
      ? inCell(text, parsed, range)
      : widensHere(text, range.from, range.to);
  if (ranges.some((range) => !inLane(range))) throw first;
  try {
    const view = newestView(text);
    // Two ranges in one nested mark's text can both reach its delimiters, so the same edit comes
    // back from each: it is written once, and edits that still overlap have no one write.
    const seen = new Set<string>();
    const edits = ranges
      .flatMap((range) =>
        untrackedFormat(
          view.text,
          { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) },
          op,
        ),
      )
      .filter((edit) => {
        const key = `${edit.from}:${edit.to}:${edit.insert}`;
        return !seen.has(key) && seen.add(key);
      })
      .toSorted((a, b) => a.from - b.from || a.to - b.to);
    let reach = 0;
    for (const edit of edits) {
      if (edit.from < reach) throw first;
      reach = Math.max(reach, edit.to);
    }
    if (edits.length === 0) throw first;
    // Outside a table's cells, the block beside, which holds another person's mark at the unit's
    // edge whole, is tried before the unit alone (#107, #265).
    const outsideCells = ranges.some((r) => scopeOf(text, r.from, r.to) !== 'cell');
    const done = widen(text, edits, ctx, outsideCells);
    // A block command never writes a replacement that a pending change or a comment of the
    // person's own is folded into: rejecting the command alone would lose it (the review of #2135).
    // Nor, in a list, one that takes in another person's, or is decided with one at its edge:
    // accepting it would decide theirs for them (C3 of #1899's sweep). Asked about instead: the
    // editor offers to make it without tracking, which keeps every mark.
    const block = op.kind === 'block' && outsideCells;
    const touching = done.touchingOthers.length > 0 && outsideCells;
    const inList = ranges.some((r) => scopeOf(text, r.from, r.to) === 'list');
    const asks =
      block &&
      (foldsOwn(parsed, done.changes, ctx) ||
        (inList && (touching || foldsAny(parsed, done.changes))));
    // Outside a table's cells, another person's mark at the unit's edge keeps the refusal (#107).
    if (!asks && touching) throw first;
    if (!asks) return { changes: done.changes, markIds: [done.id], extendedIds: [] };
  } catch (error) {
    // A block command on an item of a list that no unit holds without a pending change or a
    // comment beside it: asked about, as above.
    const listed =
      error instanceof Untrackable &&
      op.kind === 'block' &&
      ranges.some((r) => scopeOf(text, r.from, r.to) === 'list' && marksNear(text, parsed, r));
    // No unit holds it, or the format has no meaning there: the first refusal stands.
    if (!listed && (error instanceof Untrackable || error instanceof EditError)) throw first;
    if (!listed) throw error;
  }
  throw new EditError(TAKES_IN, 'no-legal-placement');
}

/** A paste over the cells of a table: `range` goes from the cell at row `top`, column `left` of
 * the table that starts at `table` (the rows and columns of the newest view, the header's row 0),
 * and the rows and columns it needs are added. */
export interface PasteOnTable {
  table: number;
  range: readonly (readonly string[])[];
  top: number;
  left: number;
}

/**
 * A paste that adds rows or columns, written as a replacement of the table (format §3.12, lane
 * F5): the paste is made on the table as the newest view reads it, which is what the same paste with
 * Track Changes off writes there, and the edit that makes is written by `widen`. Other people's
 * pending changes in the table stay in the old text of the replacement.
 *
 * @throws Untrackable when no unit holds it; EditError when the paste has no meaning on the table.
 */
export function widenedPaste(
  text: string,
  paste: PasteOnTable,
  ctx: EditContext,
): { changes: TextChange[] } {
  const view = newestView(text);
  const start = view.map.fromSource(paste.table);
  const read = (at: string) => {
    const table = tablesOfText(at, parse(at)).find((one) => one.from === start);
    if (!table) throw new EditError('There is no such table.');
    return table;
  };
  let current = view.text;
  const first = read(current);
  const columns = first.aligns.length;
  const rows = first.rows.length;
  const width = Math.max(1, ...paste.range.map((row) => row.length));
  const extraCols = Math.max(0, paste.left + width - columns);
  const extraRows = Math.max(0, paste.top + paste.range.length - rows);
  const apply = (op: TableOp) => {
    current = applyChanges(current, untrackedTableEdit(current, op).changes);
  };
  if (extraCols > 0) {
    apply({ kind: 'insertCols', table: start, after: columns, count: extraCols });
  }
  const total = columns + extraCols;
  if (extraRows > 0) {
    const texts = Array.from({ length: extraRows }, (_, k) => {
      const values = paste.range[rows - paste.top + k] ?? [];
      return Array.from({ length: total }, (_, col) => values[col - paste.left] ?? '');
    });
    apply({ kind: 'insertRows', table: start, after: rows - 1, count: extraRows, texts });
  }
  // The cells that were there get their values.
  const cells = read(current);
  const edits: TextChange[] = [];
  for (let i = 0; i < paste.range.length && paste.top + i < rows; i++) {
    const row = cells.rows[paste.top + i];
    for (let j = 0; j < (paste.range[i]?.length ?? 0); j++) {
      const cell = row?.cells[paste.left + j];
      const value = paste.range[i]?.[j] ?? '';
      if (!cell || current.slice(cell.textFrom, cell.textTo) === value) continue;
      const empty = cell.textFrom === cell.textTo;
      const before = empty && current[cell.textFrom - 1] !== ' ' ? ' ' : '';
      const after = empty && current[cell.textFrom] !== ' ' ? ' ' : '';
      edits.push({ from: cell.textFrom, to: cell.textTo, insert: `${before}${value}${after}` });
    }
  }
  current = applyChanges(current, edits);
  const made = changesBetween(view.text, current);
  // A paste that changes no cell writes nothing, and says nothing (#1601).
  if (made.length === 0) return { changes: [] };
  const done = widen(text, made, ctx);
  return { changes: done.changes };
}
