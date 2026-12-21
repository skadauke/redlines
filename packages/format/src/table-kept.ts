// The comments and highlights that a deleted row or column of a table keeps in its payload (format
// §3.7, rule 4; #1475): one wholly in a row, or in one cell of a column, that is deleted with Track
// Changes on stays with the deletion until the deletion is decided. The parser reads them
// (`readPayloads` in `parse.ts`); this file is what the table's code asks of them.

import { encodePayload } from './payload.ts';
import { scanPayload } from './scan.ts';
import { readRowCells, readTables } from './table.ts';
import { beforeBackslash } from './table-backslash.ts';
import type { TableDeletionRead } from './table.ts';
import type { MarkRange, Parsed, PayloadMarks, TextChange } from './types.ts';

/** The comments and highlights that the payload of a deleted row or column keeps, with the payload
 * they are in; undefined where it keeps none. */
export function keptInDeletion(parsed: Parsed, deletion: MarkRange): PayloadMarks | undefined {
  if (parsed.payloads.length === 0) return undefined;
  return parsed.payloads.find((site) => site.owner === deletion.id && site.table !== undefined);
}

/**
 * The payload of a deleted row or column without the markers of the comments and highlights it
 * keeps: the cells as the original view reads them, and as the review view shows them. With `kind`,
 * without those of that kind only.
 */
export function payloadWithoutKept(
  parsed: Parsed,
  deletion: MarkRange,
  kind?: MarkRange['kind'],
): string {
  const payload = deletion.payload ?? '';
  const site = keptInDeletion(parsed, deletion);
  if (!site) return payload;
  const markers = site.marks
    .filter((mark) => kind === undefined || mark.kind === kind)
    .flatMap((mark) => mark.segments.flatMap((segment) => [segment.open, segment.close ?? []]))
    .flat()
    .toSorted((a, b) => b.from - a.from);
  let text = site.text;
  for (const marker of markers) text = text.slice(0, marker.from) + text.slice(marker.to);
  return text;
}

/**
 * Whether every marker of `mark` is read in `payload`, the payload of a deleted row or column as it
 * would be written: a backtick or a `<!--` in the cells around the mark can pair there as it did not
 * in the table, and take a marker into code or a comment, where it is text. Such a mark is not
 * kept.
 */
export function readInPayload(payload: string, mark: MarkRange): boolean {
  const wanted = mark.segments.reduce((count, segment) => count + (segment.close ? 2 : 1), 0);
  return scanPayload(payload).markers.filter((marker) => marker.id === mark.id).length === wanted;
}

/**
 * The comments that a deleted row or column keeps, each with where its text ends in the payload
 * without the kept markers (`payloadWithoutKept`): the review view names a thread after the cell
 * it is in.
 */
export function keptComments(parsed: Parsed, deletion: MarkRange): { id: string; at: number }[] {
  const site = keptInDeletion(parsed, deletion);
  if (!site) return [];
  const markers = site.marks.flatMap((mark) =>
    mark.segments.flatMap((segment) => [segment.open, ...(segment.close ? [segment.close] : [])]),
  );
  const without = (at: number) =>
    at - markers.reduce((sum, marker) => sum + (marker.to <= at ? marker.to - marker.from : 0), 0);
  return site.marks.flatMap((mark) => {
    const last = mark.segments.at(-1);
    const end = last?.close ?? last?.open;
    return mark.kind === 'cmt' && end ? [{ id: mark.id, at: without(end.from) }] : [];
  });
}

/** `text` with the markers of `marks` each written as one character that the text has not, and
 * what gives a piece of that text its markers back. */
interface Masked {
  text: string;
  restore: (piece: string) => string;
}

/**
 * The file with the markers of the comments and highlights `marks` hidden as single characters of
 * the private use area: the old text of a row or column is read from the original view, which holds
 * no marker, and these stand in it where the markers stood, so that the payload keeps them. Null
 * where the text leaves no such character free.
 */
export function maskMarkers(text: string, marks: readonly MarkRange[]): Masked | null {
  const ranges = marks
    .flatMap((mark) => mark.segments.flatMap((segment) => [segment.open, segment.close ?? []]))
    .flat()
    .toSorted((a, b) => b.from - a.from);
  const stand = new Map<string, string>();
  let code = 0xe000;
  let masked = text;
  for (const range of ranges) {
    while (code <= 0xf8ff && text.includes(String.fromCharCode(code))) code++;
    if (code > 0xf8ff) return null;
    const character = String.fromCharCode(code++);
    stand.set(character, text.slice(range.from, range.to));
    masked = masked.slice(0, range.from) + character + masked.slice(range.to);
  }
  return {
    text: masked,
    restore: (piece) =>
      piece.replace(/[\ue000-\uf8ff]/g, (character) => stand.get(character) ?? character),
  };
}

/**
 * The payload of a deleted row or column that waits, with the point comments `markers` written in
 * it: where the comment that an accepted deletion kept stands when the row or column next to it, in
 * the order the review shows them, is itself a deleted one (rule 4). At the start of the text of
 * its first cell (a row after the accepted one), or of its cell of the same row (a column, `cell`
 * its line in the payload); with `end`, at the end of the text of its last cell, or of that cell
 * (the row or column before the accepted one, which was the last), in front of a backslash that
 * ends the text, as in a cell that stands. Rejecting that deletion then writes the point back with
 * it, where accepting the first one after it would have put the point; accepting it passes the
 * point on. So the point stands in the same place in every order of the two.
 *
 * Undefined where the payload can't take it: the start of a row with no pipe at its start, whose
 * first cell would start its line with the marker when it comes back (a renderer reads raw HTML
 * there). Its end takes one.
 */
export function payloadWithPoints(
  deletion: TableDeletionRead,
  markers: string,
  where: { cell?: number; end?: boolean; columns?: number } = {},
): string | undefined {
  const payload = deletion.mark.payload ?? '';
  const head = /^(?:row|col)=\d+ ?/.exec(payload)?.[0].length ?? 0;
  const written = (at: number) => payload.slice(0, at) + markers + payload.slice(at);
  if (deletion.axis === 'row') {
    const row = payload.slice(head);
    const read = readRowCells(row, 0, row.length);
    const cells = read.cells.slice(0, where.columns ?? read.cells.length);
    const cell = where.end ? cells.at(-1) : cells[0];
    if (!cell || (!where.end && !read.leadingPipe)) return undefined;
    return written(head + (where.end ? beforeBackslash(row, cell.textTo) : cell.textFrom));
  }
  let from = head;
  const cells = payload.slice(head).split('\n');
  for (let k = 0; k < (where.cell ?? 0); k++) from += (cells[k]?.length ?? 0) + 1;
  const text = cells[where.cell ?? 0];
  if (text === undefined) return undefined;
  // (The text of a cell: without its padding, and after one space in a cell of spaces only.)
  const blank = text.trim() === '';
  const start = blank ? Math.min(1, text.length) : text.length - text.trimStart().length;
  const stop = blank ? start : beforeBackslash(text, text.trimEnd().length);
  return written(from + (where.end ? stop : start));
}

/** The change that writes the line of a deleted row or column again with the payload `payload`. */
export function deletionRewritten(
  deletion: TableDeletionRead,
  payload: string,
): TextChange | undefined {
  const open = deletion.mark.segments[0]?.open;
  if (!open) return undefined;
  return { ...open, insert: `<!--del ${deletion.mark.id} ${encodePayload(payload)}-->` };
}

/**
 * The deleted row or column that stands right after `line` in the order the review shows them
 * (`step` 1), or right before it (-1), and waits: the nearest line of the same axis at the same
 * position that is not decided with it. Deleted rows and columns at one position stand in the order
 * of their lines, in front of the row or column that stands there. The kept copy of a move is none:
 * its payload is not what rejecting the move writes.
 */
export function waitingBeside(
  deletions: readonly TableDeletionRead[],
  line: number,
  decided: ReadonlySet<number>,
  step: 1 | -1 = 1,
): { deletion: TableDeletionRead; line: number } | undefined {
  const from = deletions[line];
  if (!from) return undefined;
  for (let next = line + step; next >= 0 && next < deletions.length; next += step) {
    const deletion = deletions[next];
    if (!deletion || deletion.axis !== from.axis || deletion.position !== from.position) continue;
    if (decided.has(next)) continue;
    return deletion.mark.entry.move === undefined ? { deletion, line: next } : undefined;
  }
  return undefined;
}

/**
 * Where a thread that a deleted row or column keeps is in the table (rule 4): the start of the row
 * that the deleted row comes back in front of, which its ghost is drawn above, or the end of the
 * table for a row that comes back last; for a column, the start of the row that holds the comment's
 * cell. Undefined for a thread that no deleted row or column keeps.
 */
export function keptThreadPlace(parsed: Parsed, id: string): number | undefined {
  if (!parsed.payloads.some((site) => site.table !== undefined)) return undefined;
  const site = parsed.payloads.find(
    (each) => each.table !== undefined && each.marks.some((mark) => mark.id === id),
  );
  const open = site?.marks.find((mark) => mark.id === id)?.segments[0]?.open;
  if (!site || !open) return undefined;
  for (const table of readTables(parsed.text, parsed)) {
    const deletion = table.deletions.find((each) => each.mark.id === site.owner);
    if (!deletion) continue;
    if (deletion.axis === 'row') return table.rows[deletion.position]?.from ?? table.to;
    // The cells of the payload are one to a line: the header, the delimiter row, the rows.
    const cell = site.text.slice(0, open.from).split('\n').length;
    return table.rows[cell <= 1 ? 0 : cell - 2]?.from ?? table.from;
  }
  return undefined;
}
