// A widened replacement parted around another person's pending marks (#2531): where the unit a
// key widens to (format §3.12) holds a mark of theirs whole, the unit's text on each side of the
// mark is replaced on its own, and the mark stays where it is, live and theirs, outside every old
// text. Accepting the author's replacements decides nothing of theirs.

import { applyChanges } from './changes.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, Parsed, Range, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { Untrackable } from './widen.ts';

/**
 * Whether `changes` put a pending mark of another person into an old text, which accepting the
 * author's replacement would decide: a change of theirs, or a comment or highlight of theirs that
 * the new text doesn't hold too (#808). Not where the old text holds a move of blocks.
 */
export function holdsTheirs(text: string, changes: readonly TextChange[], author: string): boolean {
  const theirs = parse(text).marks.filter((mark) => mark.entry.by !== author);
  if (theirs.length === 0 || changes.length === 0) return false;
  const read = parse(applyChanges(text, changes));
  const found = payloadMarksOf(read);
  // A whole move of blocks in the old text keeps #1517: the replacement takes both halves, and the
  // marks of anyone in its copy go with it, pending when it is rejected (format §3.14).
  if (found.some(({ mark }) => mark.entry.move !== undefined)) return false;
  const held = new Set(found.map(({ mark }) => mark.id));
  const standing = new Set(read.marks.map((mark) => mark.id));
  return theirs.some(
    (mark) =>
      held.has(mark.id) && ((mark.kind !== 'cmt' && mark.kind !== 'hl') || !standing.has(mark.id)),
  );
}

/**
 * The body's stretch that `changes` replace in `text`: from the first change's start to the last
 * one's end, before the ledger.
 */
export function replacedStretch(text: string, changes: readonly TextChange[]): Range | undefined {
  const end = parse(text).ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return undefined;
  return {
    from: Math.min(...body.map((change) => change.from)),
    to: Math.max(...body.map((change) => change.to)),
  };
}

/**
 * `edits` (offsets of `text`) written as replacements of the stretches of `unit` between the marks
 * of other people in it: each stretch that holds an edit is replaced on its own, from the text
 * after the mark before it to the text before the mark after it, the edits written into it; the
 * stretches with none, and their marks, are left as they are. Written with no widening of its own
 * (`fine`). Kept only where every mark of the file stands as it did and none of theirs is in an old
 * text, the newest view is the edits' (`wanted`), rejecting the new marks gives the file back, each
 * mark can be accepted and rejected on its own, and `holds` (the file read in every order of
 * decisions near the change) holds; else undefined.
 */
export function partedAround(
  text: string,
  unit: Range,
  edits: readonly TextChange[],
  wanted: string,
  ctx: EditContext,
  fine: (text: string, edits: readonly TextChange[], ctx: EditContext) => TrackedEdits,
  holds: (text: string, changes: readonly TextChange[]) => boolean,
): TrackedEdits | undefined {
  const parsed = parse(text);
  const spans = theirSpans(parsed, unit, ctx.author.handle);
  if (spans === undefined || spans.length === 0) return undefined;
  const placed = edits.toSorted((a, b) => a.from - b.from);
  for (const edit of placed) {
    if (spans.some((span) => span.from < edit.to && edit.from < span.to)) return undefined;
    if (spans.some((span) => span.from < edit.from && edit.from < span.to)) return undefined;
  }
  const cuts: Range[] = [];
  let at = unit.from;
  for (const span of spans) {
    if (span.from > at) cuts.push({ from: at, to: span.from });
    at = Math.max(at, span.to);
  }
  if (at < unit.to) cuts.push({ from: at, to: unit.to });
  const parts: TextChange[] = [];
  let counted = 0;
  for (const cut of cuts) {
    const inside = placed.filter((edit) => edit.from >= cut.from && edit.to <= cut.to);
    if (inside.length === 0) continue;
    counted += inside.length;
    // The line breaks and blank lines that part the stretch from the marks stay as they were.
    const piece = text.slice(cut.from, cut.to);
    const lead = /^\s*/.exec(piece)?.[0].length ?? 0;
    const trail = /\s*$/.exec(piece)?.[0].length ?? 0;
    const from = Math.min(cut.from + Math.min(lead, piece.length), ...inside.map((e) => e.from));
    const to = Math.max(cut.to - trail, from, ...inside.map((e) => e.to));
    const shifted = inside.map((edit) => ({ ...edit, from: edit.from - from, to: edit.to - from }));
    const insert = applyChanges(text.slice(from, to), shifted);
    if (insert === text.slice(from, to)) continue;
    parts.push({ from, to, insert });
  }
  if (counted !== placed.length || parts.length === 0) return undefined;
  let written: TrackedEdits;
  try {
    written = fine(text, parts, ctx);
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) return undefined;
    throw error;
  }
  return sound(text, parsed, wanted, written, ctx.author.handle, holds) ? written : undefined;
}

/** The marks of other people that reach into `unit`: a segment that runs out of it parts it where
 * it starts or ends. */
function theirSpans(parsed: Parsed, unit: Range, author: string): Range[] | undefined {
  const spans: Range[] = [];
  for (const mark of parsed.marks) {
    if (mark.entry.by === author) continue;
    for (const segment of mark.segments) {
      const span = { from: segment.open.from, to: (segment.close ?? segment.open).to };
      if (span.to <= unit.from || span.from >= unit.to) continue;
      spans.push(span);
    }
  }
  return spans.toSorted((a, b) => a.from - b.from);
}

function sound(
  text: string,
  parsed: Parsed,
  wanted: string,
  written: TrackedEdits,
  author: string,
  holds: (text: string, changes: readonly TextChange[]) => boolean,
): boolean {
  if (holdsTheirs(text, written.changes, author)) return false;
  const after = applyChanges(text, written.changes);
  const read = parse(after);
  if (read.warnings.length > parsed.warnings.length) return false;
  if (newestView(after).text !== wanted) return false;
  const known = new Set(parsed.marks.map((mark) => mark.id));
  const added = read.marks.filter((mark) => !known.has(mark.id)).map((mark) => mark.id);
  if (added.length === 0) return false;
  try {
    const rejected = applyChanges(after, rejectMarks(after, added));
    const body = (file: string) => file.slice(0, parse(file).ledgerRange?.from ?? file.length);
    if (body(rejected) !== body(text)) return false;
    // Each mark, theirs and the new ones, decided on its own.
    for (const mark of read.marks) {
      if (mark.kind === 'cmt') continue;
      applyChanges(after, acceptMarks(after, [mark.id]));
      applyChanges(after, rejectMarks(after, [mark.id]));
    }
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
  return holds(text, written.changes);
}
