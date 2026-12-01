// A change of a table's rows, columns or alignment that a decision of a split in front of the table
// would strand (#1775). A table pasted after a paragraph with Track Changes on is an insertion with a
// split in front of it, which is a mark of its own: accepting the insertion and rejecting the split
// joins the table's header to the paragraph, so the lines are no table. Another person's row, column
// or alignment change in it, which is no text, could then not be decided. `tableEdit` writes such an
// operation as a replacement of the table instead (format §3.12), whose old text holds the table as
// it was, and which every order of decisions reads alike.

import { breakEnd, lineStart } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { readTables } from './table.ts';
import type { TableRead } from './table.ts';
import { isAlignMark } from './table-align.ts';
import type { MarkRange, Parsed, TextChange } from './types.ts';
import { originalView } from './views.ts';

/** A change of a table's structure: a row or a column inserted, deleted or moved, an alignment. */
const isStructure = (mark: MarkRange): boolean =>
  (mark.kind === 'ins' && (mark.payload === 'row' || mark.payload === 'col')) ||
  (mark.kind === 'del' && /^(?:row|col)=/.test(mark.payload ?? '')) ||
  isAlignMark(mark);

/** Where a table's lines end, the deleted rows and columns kept below it included. */
function tableEnd(table: TableRead): number {
  return table.deletions.reduce(
    (end, deletion) => Math.max(end, deletion.mark.segments[0]?.open.to ?? end),
    table.to,
  );
}

/** The ids of the structure marks of `parsed` that stand in no table of `text`. */
function outsideTables(text: string, parsed: Parsed): string[] {
  const tables = readTables(text, parsed);
  return parsed.marks
    .filter(isStructure)
    .filter(
      (mark) =>
        !mark.segments.every(({ open }) =>
          tables.some((table) => open.from >= table.from && open.from <= tableEnd(table)),
        ),
    )
    .map((mark) => mark.id);
}

/**
 * Whether the text after `changes` has a split in front of a table whose rejection would leave a
 * structure mark that stands in a table now in no table, where it can't be decided: the operation
 * would be stranded there.
 */
export function strandedBySplit(text: string, changes: readonly TextChange[]): boolean {
  if (changes.length === 0) return false;
  const after = applyChanges(text, changes);
  const parsed = parse(after);
  if (!parsed.marks.some((mark) => mark.kind === 'split') || !parsed.marks.some(isStructure)) {
    return false;
  }
  const tables = readTables(after, parsed);
  const starts = new Set(tables.map((table) => lineStart(after, table.from)));
  const before = new Set(outsideTables(after, parsed));
  for (const split of parsed.marks) {
    if (split.kind !== 'split') continue;
    const fronts = split.segments.some(({ open }) => {
      const end = breakEnd(after, open.to);
      return end > open.to && starts.has(lineStart(after, end));
    });
    if (!fronts) continue;
    let joined: string;
    try {
      joined = applyChanges(after, reject(after, split.id));
    } catch (error) {
      if (error instanceof EditError) continue;
      throw error;
    }
    // A mark that no table holds any more, and that can be neither accepted nor rejected there.
    const stranded = outsideTables(joined, parse(joined)).filter((id) => !before.has(id));
    if (stranded.some((id) => !decidable(joined, id))) return true;
  }
  return false;
}

/** Whether the mark `id` of `text` can be accepted or rejected. */
function decidable(text: string, id: string): boolean {
  for (const decide of [accept, reject]) {
    try {
      decide(text, id);
      return true;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  return false;
}

/**
 * Whether a split has its marker on a line of the table at `table` in `text` (a table pasted in the
 * middle of a paragraph, whose split after the table joins its last line to the paragraph below
 * when it is rejected, #1804) and `changes` make the original view read otherwise than it did. An
 * operation on the table, tracked, leaves the original text as it was; a row taken from the last
 * line takes the paragraph's text into its deletion where it is written at the grain of a row, and
 * the original view gets it twice.
 */
export function splitAfterMovesOriginal(
  text: string,
  table: number,
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0) return false;
  const parsed = parse(text);
  const read = readTables(text, parsed).find((one) => one.from === table);
  if (!read) return false;
  const start = lineStart(text, read.from);
  const end = tableEnd(read);
  const beside = parsed.marks.some(
    (mark) =>
      mark.kind === 'split' &&
      mark.segments.some(({ open }) => open.from >= start && open.from <= end),
  );
  if (!beside) return false;
  const original = (file: string) => withoutComments(originalView(file).text);
  return original(applyChanges(text, changes)) !== original(text);
}

/** `text` without the markers of its comments and highlights, whose points a row's move may move
 * (§3.7, rule 4) where the text itself stays. */
function withoutComments(text: string): string {
  const parsed = parse(text);
  const markers = parsed.marks
    .filter((mark) => mark.kind === 'cmt' || mark.kind === 'hl')
    .flatMap((mark) => mark.segments.flatMap(({ open, close }) => (close ? [open, close] : [open])))
    .map((range) => ({ from: range.from, to: range.to, insert: '' }));
  return applyChanges(text, markers);
}
