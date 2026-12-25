// An edit that no fine form writes so that every order of decisions reads alike, written as a
// replacement of the unit that holds it (format §3.12): the edit is made on the newest view, as
// Track Changes off makes it, and `widen` writes that. `trackedEdits` tries it when its own
// writing is refused, in the places whose lane has been built (`widen-scope.ts`).

import { blankBefore } from './blank-lines.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { maxOf, minOf } from './many.ts';
import { becomesHeading, itemMarkerLine, marksAround, stretchAround } from './fine-crossing.ts';
import { TAKES_IN, THEIRS_TAKEN_IN } from './takes-in.ts';
import { SYNTAX_ONLY } from './inline.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { PENDING_PIPE } from './table-rules.ts';
import { tierOfCode } from './refusals.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { widensEditHere, widensHere } from './widen-scope.ts';
import {
  Untrackable,
  ordersDifferNear,
  ordersReadNear,
  readsOtherMicromark,
  forgetWidenings,
  widen,
  widenedSoFar,
  withTheirsAround,
} from './widen.ts';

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
  // A widening tried here and not taken is not told as the edit's (#2460): the notice says
  // "Tracked as a replacement…" only of a write that is one.
  const heard = widenedSoFar();
  const notTaken = () => {
    forgetWidenings(heard);
    return undefined;
  };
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
    if (theirsApart) return apart(done, ctx.author.handle) ?? notTaken();
    // Another person's pending marks in the old text stay in it, as in a table's cells: every order
    // of decisions reads alike (format §3.12, #808). A mark of theirs that ends at the unit's edge
    // does not read alike in every order (#107), and keeps the refusal.
    if (!cells && done.touchingOthers.length > 0) return notTaken();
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
      if (parse(text).marks.some((mark) => mark.kind === 'fmt')) return notTaken();
      const held = payloadMarksOf(parse(done.text)).map((found) => found.mark);
      if (held.some((mark) => done.held.includes(mark.id) && mark.segments.length > 1)) {
        return notTaken();
      }
    }
    return { changes: done.changes, markIds: [done.id], extendedIds: [] };
  } catch (error) {
    // Another person's change in the way of a write on a lazy line is theirs to accept (#2445).
    if (error instanceof EditError && error.message === THEIRS_TAKEN_IN) throw error;
    if (error instanceof Untrackable || error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * A replacement that leaves other people's pending changes out of its old text, and decided apart
 * from it: undefined where its old text holds one of them (accepting it would decide theirs), or
 * where one ends at its edge and some order of deciding them and it reads otherwise (#107).
 */
export function apart(done: ReturnType<typeof widen>, author: string): TrackedEdits | undefined {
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
 * Where `written`, a replacement a block command widened to, holds another person's marks in its
 * old text (format §3.12, #808), the write that leaves them out (#2411), if there is one:
 * `widenedApart`. Undefined where it holds none of theirs, or no such write reads right. `ctx`
 * draws the ids `written` drew, so that the marks are the same.
 */
export function theirsKeptOut(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  written: { held: readonly string[] },
  blocks?: { from: number; to: number },
): TrackedEdits | undefined {
  if (!theirsOutOn) return undefined;
  const theirs = new Set(
    parse(text)
      .marks.filter((mark) => mark.entry.by !== ctx.author.handle)
      .map((mark) => mark.id),
  );
  if (!written.held.some((id) => theirs.has(id))) return undefined;
  return widenedApart(text, edits, ctx, blocks);
}

/** Whether block commands try the write that leaves other people's marks out (#2411); off only in
 * a test that compares with the writes before it. */
let theirsOutOn = true;

/** `run` as block commands wrote before #2411: for the differential that holds it. */
export function withoutTheirsKeptOut<T>(run: () => T): T {
  const was = theirsOutOn;
  theirsOutOn = false;
  try {
    return run();
  } finally {
    theirsOutOn = was;
  }
}

/**
 * The write of a block command that leaves other people's pending marks out of its replacement's
 * old text (#2411): the unit alone, never the block beside it, as a grid table's (`theirsApart`),
 * with the ladder from the blocks (`blocks`, for a change of quote level) and then from the text.
 * Kept only where it folds no mark (every mark of the file stands outside a payload after it as
 * before), micromark reads its file as the newest view, and every order of deciding the marks
 * around it reads alike; undefined elsewhere, and the write that holds their marks stands.
 */
function widenedApart(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  blocks: { from: number; to: number } | undefined,
): TrackedEdits | undefined {
  for (const from of blocks ? [blocks, undefined] : [undefined]) {
    const kept = apartFrom(text, edits, ctx, from);
    if (kept) return kept;
  }
  return undefined;
}

function apartFrom(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  blocks: { from: number; to: number } | undefined,
): TrackedEdits | undefined {
  try {
    const done = withTheirsAround(() => widen(text, edits, ctx, false, blocks));
    const kept = apart(done, ctx.author.handle);
    if (!kept) return undefined;
    if (!keepsTheirsOut(text, kept.changes)) return undefined;
    return kept;
  } catch (error) {
    if (error instanceof Untrackable || error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * Whether `changes`, a write tried in place of one that holds another person's marks in a
 * replacement's old text, leaves every mark of `text` standing outside a payload, is read by
 * micromark as its newest view, and reads alike in every order of deciding the marks around it,
 * as one text (#107, #2411, #2448).
 */
export function keepsTheirsOut(text: string, changes: readonly TextChange[]): boolean {
  return theirsOutRead(text, changes) === 'alike';
}

/**
 * `keepsTheirsOut`, told apart: 'alike' where it holds; 'unread' where every condition holds but
 * the stretch has more marks than are read in every order; 'otherwise' elsewhere.
 */
export function theirsOutRead(
  text: string,
  changes: readonly TextChange[],
): 'alike' | 'otherwise' | 'unread' {
  const file = applyChanges(text, changes);
  const standing = new Set(parse(file).marks.map((mark) => mark.id));
  if (!parse(text).marks.every((mark) => standing.has(mark.id))) return 'otherwise';
  if (readsOtherMicromark(text, changes)) return 'otherwise';
  // From the block before the change, where a mark of theirs at its edge stands, to its end.
  const end = parse(text).ledgerRange?.from ?? Infinity;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return 'alike';
  const at = minOf(body.map((change) => change.from));
  // The changes are in the order of the text, so the last one ends where the stretch does.
  let shift = 0;
  for (const change of body) shift += change.insert.length - (change.to - change.from);
  const to = maxOf(body.map((change) => change.to)) + shift;
  const from = blankBefore(file, Math.max(0, at - 2))?.from ?? 0;
  const read = ordersReadNear(file, from, to);
  if (read !== 'alike') return read;
  return ordersDifferNear(file, from, to) ? 'otherwise' : 'alike';
}

/**
 * A context that remembers the ids it draws, and a way to get one that draws them again first: the
 * replacement that follows a refused fine write takes the ids that write took, as each way of
 * writing an edit does.
 */
export function recordIds(ctx: EditContext): {
  ctx: EditContext;
  /** With `again`, the ids drawn are drawn over again once they run out, and no new one: for a
   * write tried in place of the one that drew them, which may try more rungs, each a write of its
   * own (#2411). */
  replay: (again?: boolean) => EditContext;
} {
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
    replay: (again = false) => {
      let next = 0;
      return {
        ...ctx,
        random: (n) => {
          if (again && next >= drawn.length && drawn.length > 0) next = 0;
          const bytes = drawn[next++];
          return bytes?.length === n ? bytes : random(n);
        },
      };
    },
  };
}
