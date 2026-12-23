// An edit that no fine form writes so that every order of decisions reads alike, written as a
// replacement of the unit that holds it (format §3.12): the edit is made on the newest view, as
// Track Changes off makes it, and `widen` writes that. `trackedEdits` tries it when its own
// writing is refused, in the places whose lane has been built (`widen-scope.ts`).

import { EditError } from './errors.ts';
import { becomesHeading, itemMarkerLine, marksAround, stretchAround } from './fine-crossing.ts';
import { TAKES_IN } from './takes-in.ts';
import { SYNTAX_ONLY } from './inline.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { PENDING_PIPE } from './table-rules.ts';
import { tierOfCode } from './refusals.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { widensEditHere, widensHere } from './widen-scope.ts';
import { Untrackable, ordersReadNear, widen, withTheirsAround } from './widen.ts';

/**
 * `edits`, each in offsets of `text`, as one replacement of the smallest unit that holds them.
 *
 * @throws `first` when it is no refusal that a replacement sets right, an edit is in a place that
 *   is not widened yet, or no unit holds the change.
 */
export function widenedEdits(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  first: unknown,
): TrackedEdits {
  if (!(first instanceof EditError) || tierOfCode(first.code) !== 'widen') throw first;
  // An edit on a line that is only syntax is the editor's to answer (a key takes another form), but
  // for Backspace at an item's start under a code fence, where the fine write's marker would stand
  // on the closing fence's line: the item is replaced instead, as at the file's first block (#2202).
  // With a mark in what the replacement would take in, it would fold that mark into its old text,
  // which no write does: the editor asks to make the edit without tracking, which keeps every mark.
  if (first.message === SYNTAX_ONLY) {
    const lines = edits.map((edit) => itemMarkerLine(text, edit, true));
    if (lines.some((line) => line === null || stretchAround(text, line) === null)) throw first;
    // Only the item whose text then reads as a heading, #2202's shape: any other keeps the ask, and
    // where another person's change is in the item, the question whether to accept it (#1601).
    if (edits.some((edit) => !becomesHeading(text, edit.to))) throw first;
    // In a quote, an item whose text is an ATX heading keeps the ask: a letter typed at the start
    // of the new heading goes after its `#` marks with Track Changes on, and in front of them with
    // it off, so the two would read otherwise (#2202's differential).
    if (
      lines.some(
        (line, n) =>
          line !== null &&
          /^[ \t]*>/.test(text.slice(line, line + 8)) &&
          /^#{1,6}(?:[ \t]|$)/.test(text.slice(edits[n]!.to, edits[n]!.to + 8)),
      )
    )
      throw first;
    if (lines.some((line) => line !== null && marksAround(text, line))) {
      throw new EditError(TAKES_IN, 'no-legal-placement');
    }
  }
  // A key that would rewrite a pipe of a row next to a pending change is written as a replacement
  // of the table, which holds the row (format §3.7, §3.12).
  const done = widenedAtOnce(text, edits, ctx, first.message === PENDING_PIPE);
  if (!done) throw first;
  return done;
}

/**
 * `edits` as one replacement of the unit that holds them, with no fine write tried first: for a key
 * whose fine form the format accepts though a reader of the file reads it otherwise than the newest
 * view. Undefined where the place is not widened or no unit holds the change.
 */
export function widenedAtOnce(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  cells = false,
  optional = false,
  /** For a grid table (format §9.7): the unit alone, never the block beside it, and never another
   * person's pending change in its old text; another person's mark at its edge is let be where
   * every order of deciding it and the replacement reads alike (#2278). */
  theirsApart = false,
): TrackedEdits | undefined {
  if (edits.length === 0) return undefined;
  if (edits.some((edit) => !(cells ? widensHere : widensEditHere)(text, edit.from, edit.to)))
    return undefined;
  try {
    const view = newestView(text);
    const made = edits.map((edit) => ({
      ...edit,
      from: view.map.fromSource(edit.from),
      to: view.map.fromSource(edit.to),
    }));
    const done = theirsApart
      ? withTheirsAround(() => widen(text, made, ctx, false))
      : widen(text, made, ctx, !cells);
    if (theirsApart) return apart(done, ctx.author.handle);
    // Another person's pending marks in the old text stay in it, as in a table's cells: every order
    // of decisions reads alike (format §3.12, #808). A mark of theirs that ends at the unit's edge
    // does not read alike in every order (#107), and keeps the refusal.
    if (!cells && done.touchingOthers.length > 0) return undefined;
    // Where the fine write stands if this is not taken (`optional`), an edit that joins blocks, with a
    // format change of theirs on either side, is not held in the old text: rejecting leaves the
    // marker behind. So is one with a mark of theirs in pieces, as the old text holds it: a mark
    // that the author's own insertion split is one piece again there, since that insertion folds
    // into the replacement (a moved copy that the author typed in, then deleted across its start,
    // #1818).
    if (
      optional &&
      done.held.length > 0 &&
      edits.some((edit) => /\n[ \t>]*\n/.test(text.slice(edit.from, edit.to)))
    ) {
      if (parse(text).marks.some((mark) => mark.kind === 'fmt')) return undefined;
      const held = payloadMarksOf(parse(done.text)).map((found) => found.mark);
      if (held.some((mark) => done.held.includes(mark.id) && mark.segments.length > 1)) {
        return undefined;
      }
    }
    return { changes: done.changes, markIds: [done.id], extendedIds: [] };
  } catch (error) {
    if (error instanceof Untrackable || error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * A replacement that leaves other people's pending changes out of its old text, and decided apart
 * from it: undefined where its old text holds one of them (accepting it would decide theirs), or
 * where one ends at its edge and some order of deciding them and it reads otherwise (#107).
 */
function apart(done: ReturnType<typeof widen>, author: string): TrackedEdits | undefined {
  const read = parse(done.text);
  const held = payloadMarksOf(read).map((found) => found.mark);
  // A comment or highlight in the old text is let be only where it stands in the new text too
  // (#808): one that is only in the old text would go when the replacement is accepted.
  const outside = new Set(read.marks.map((mark) => mark.id));
  if (
    held.some(
      (mark) =>
        done.held.includes(mark.id) &&
        mark.entry.by !== author &&
        ((mark.kind !== 'cmt' && mark.kind !== 'hl') || !outside.has(mark.id)),
    )
  ) {
    return undefined;
  }
  if (done.touchingOthers.length > 0) {
    const ids = new Set([done.id, ...done.touchingOthers]);
    const ends = read.marks
      .filter((mark) => ids.has(mark.id))
      .flatMap((mark) =>
        mark.segments.map((s) => ({ from: s.open.from, to: (s.close ?? s.open).to })),
      );
    const first = ends.reduce((at, end) => Math.min(at, end.from), Infinity);
    const last = ends.reduce((at, end) => Math.max(at, end.to), -Infinity);
    if (!Number.isFinite(first) || ordersReadNear(done.text, first, last) !== 'alike') {
      return undefined;
    }
  }
  return { changes: done.changes, markIds: [done.id], extendedIds: [] };
}

/**
 * A context that remembers the ids it draws, and a way to get one that draws them again first: the
 * replacement that follows a refused fine write takes the ids that write took, as each way of
 * writing an edit does.
 */
export function recordIds(ctx: EditContext): { ctx: EditContext; replay: () => EditContext } {
  const random = ctx.random;
  if (!random) return { ctx, replay: () => ctx };
  const drawn: Uint8Array[] = [];
  return {
    ctx: {
      ...ctx,
      random: (n) => {
        const bytes = random(n);
        drawn.push(Uint8Array.from(bytes));
        return bytes;
      },
    },
    replay: () => {
      let next = 0;
      return {
        ...ctx,
        random: (n) => {
          const bytes = drawn[next++];
          return bytes?.length === n ? bytes : random(n);
        },
      };
    },
  };
}
