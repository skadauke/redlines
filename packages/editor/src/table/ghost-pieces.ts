// The text of a ghost cell where its deletion keeps a comment or a highlight (format §3.7, rule 4,
// #1475): a comment wholly in a deleted row, or in one cell of a deleted column, stays in the
// deletion's payload until the deletion is decided. The ghost draws the cell's text without the
// markers, and the commented text in the tint of the comment's author, around the struck text, as
// deleted text in a comment's range is drawn (#1376).

import type { EditorState } from '@codemirror/state';
import { keptInDeletion } from '@redlines/format';
import type { MarkRange } from '@redlines/format';
import { colorClass, colorsOf } from '../tracked/colors.ts';
import { parsedField } from '../tracked/field.ts';

/** A stretch of a ghost cell's text, and the tint it has (the classes of a comment's range). */
export interface GhostPiece {
  text: string;
  tint?: string;
}

/** The comments and highlights a deletion keeps: for each id, the tint of its text, and none for a
 * point comment and for a resolved thread, which tint nothing. */
export type Kept = ReadonlyMap<string, string | null>;

const NONE: Kept = new Map();

/** What the deletion `mark` of a row or column keeps, with the tint of each. */
export function keptOf(state: EditorState, mark: MarkRange): Kept {
  const parsed = state.field(parsedField);
  const held = keptInDeletion(parsed, mark)?.marks ?? [];
  if (held.length === 0) return NONE;
  const colors = colorsOf(state);
  const kept = new Map<string, string | null>();
  for (const each of held) {
    const resolved =
      each.kind === 'cmt' &&
      parsed.ledger.comments.find((thread) => thread.id === each.id)?.resolved !== undefined;
    const ranged = each.segments.some((segment) => segment.close !== undefined);
    kept.set(
      each.id,
      ranged && !resolved ? `rl-cmt ${colorClass(colors.get(each.entry.by) ?? 0)}` : null,
    );
  }
  return kept;
}

const MARKER = /<!--(?:(?:cmt|hl) ([a-z0-9]{4})|\/([a-z0-9]{4}))-->/g;

/**
 * The pieces of a cell's text as its payload has it: without the markers of what the deletion
 * keeps, each piece with the tint of the mark it is in. `open` is the marks that are open where the
 * cell starts, and is left as they are where it ends: a comment over two cells of a deleted row.
 * Any other marker is text here, as it is in the file.
 */
export function ghostPieces(raw: string, kept: Kept, open: string[] = []): GhostPiece[] {
  if (kept.size === 0) return [{ text: raw }];
  const pieces: GhostPiece[] = [];
  const add = (text: string) => {
    if (text === '') return;
    const tint = open.map((id) => kept.get(id)).findLast((found) => found != null);
    const last = pieces.at(-1);
    if (last && last.tint === (tint ?? undefined)) last.text += text;
    else pieces.push(tint ? { text, tint } : { text });
  };
  let at = 0;
  for (const found of raw.matchAll(MARKER)) {
    const opened = found[1];
    const closed = found[2];
    const id = opened ?? closed ?? '';
    if (!kept.has(id)) continue;
    add(raw.slice(at, found.index));
    at = found.index + found[0].length;
    if (opened !== undefined) {
      if (kept.get(id) !== null) open.push(id);
    } else if (open.includes(id)) open.splice(open.lastIndexOf(id), 1);
  }
  add(raw.slice(at));
  return pieces;
}

/** The pieces with the white space at the two ends of their text taken away, as a cell's text is. */
export function trimmedPieces(pieces: readonly GhostPiece[]): GhostPiece[] {
  const out = pieces.map((piece) => ({ ...piece }));
  while (out[0] && out[0].text.trimStart() === '') out.shift();
  if (out[0]) out[0].text = out[0].text.trimStart();
  while (out.length > 0 && out.at(-1)?.text.trimEnd() === '') out.pop();
  const last = out.at(-1);
  if (last) last.text = last.text.trimEnd();
  return out;
}

/** The text of the pieces. */
export const piecesText = (pieces: readonly GhostPiece[]): string =>
  pieces.map((piece) => piece.text).join('');

/** Whether any of the pieces is tinted: a cell with none is drawn as it always was. */
export const tinted = (pieces: readonly GhostPiece[] | undefined): boolean =>
  pieces?.some((piece) => piece.tint !== undefined) ?? false;

/**
 * The struck text of a ghost cell: one `rl-del` span, or one for each piece where a comment tints
 * part of it, the tinted ones in a span of the tint's classes. An empty cell holds a zero-width
 * space, so that it has a line's height. A tinted piece's struck text keeps the color of who
 * deleted it, `author` (the class of their color), as the rest of the cell has it from the cell.
 */
export function struckPieces(
  text: string,
  pieces: readonly GhostPiece[] | undefined,
  author: string,
): Node[] {
  const span = (shown: string, own = false) => {
    const struck = document.createElement('span');
    struck.className = own ? `rl-del ${author}` : 'rl-del';
    struck.textContent = shown;
    return struck;
  };
  if (!pieces || !tinted(pieces)) return [span(text === '' ? '\u200b' : text)];
  return pieces.map((piece) => {
    const struck = span(piece.text, piece.tint !== undefined);
    if (!piece.tint) return struck;
    const tint = document.createElement('span');
    tint.className = piece.tint;
    tint.append(struck);
    return tint;
  });
}
