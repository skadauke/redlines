// A table operation that its rules refuse, written as a replacement of the table (format §3.12,
// lane R2): the operation is made on the table as the newest view reads it, which is what the same
// operation with Track Changes off writes there, and the edit that makes is written by `widen`.
// Other people's pending changes in the table stay in the old text of the replacement.
//
// `tableEdit` tries it when a table operation can't be written finely, and `trackedFormat` when a
// format change in a table's cell can't (`widenedCellFormat`).

import { blankAfter, blankBefore } from './blank-lines.ts';
import { applyChanges } from './changes.ts';
import { changesBetween } from './edit-support.ts';
import { EditError } from './errors.ts';
import { LIST_PENDING, QUOTE_PENDING, TAKES_IN } from './format-blocks.ts';
import { untrackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { parse } from './parse.ts';
import { readLine, tablesOfText } from './table.ts';
import { untrackedTableEdit } from './table-ops.ts';
import type { TableEdit, TableOp } from './table-ops.ts';
import { reject } from './decide.ts';
import { readHtml } from './micromark-read.ts';
import { trackedEdit } from './track.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, MarkRange, Range, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { scopeOf, widensHere } from './widen-scope.ts';
import { recordIds, theirsKeptOut } from './edits-widen.ts';
import {
  forgetWidenings,
  forgetWideningsBetween,
  ordersReadNear,
  Untrackable,
  widen,
  widenedSoFar,
} from './widen.ts';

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

/** Whether a change replaces text that holds a pending change or a comment of the person's own:
 * rejecting the change alone would lose it. */
export function foldsOwn(
  parsed: ReturnType<typeof parse>,
  changes: readonly TextChange[],
  ctx: EditContext,
): boolean {
  const end = parsed.ledgerRange?.from ?? Infinity;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by === ctx.author.handle &&
      !holdsAll(mark, changes, end) &&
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

/** Whether a line the ranges touch is a list item with no text that shows, only its marker (and
 * box): a selection from an item with text to one with none counts (the review of #2179). */
function emptyItems(text: string, ranges: readonly Range[]): boolean {
  return ranges.some((range) => {
    const from = text.lastIndexOf('\n', range.from - 1) + 1;
    const next = text.indexOf('\n', range.to);
    const lines = text.slice(from, next === -1 ? text.length : next).split('\n');
    // The markers of changes are no text.
    return lines.some((line) =>
      /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?\r?$/.test(
        line.replace(/<!--[\s\S]*?-->/g, ''),
      ),
    );
  });
}

/** Whether a mark's text holds every change whole: a replacement the list is already in, which a
 * change written inside it doesn't take in (the review of #2179). Between its markers, not on them:
 * a change is diffed, so a new `<!--sub` written over another person's `<!--cmt` starts after the
 * `<!--` the two share, inside the comment's opener, and the comment is then taken in, not held
 * (the second look at #2179). */
function holdsAll(mark: MarkRange, changes: readonly TextChange[], end: number): boolean {
  const first = mark.segments[0];
  const last = mark.segments.at(-1);
  if (!first || !last) return false;
  const start = first.open.to;
  const stop = last.close?.from ?? last.open.from;
  // The ledger's own lines are no text of the document.
  return changes.every(
    (change) => change.from >= end || (start <= change.from && change.to <= stop),
  );
}

/** Whether a change replaces text that holds a pending change or a comment of anyone's, but for
 * one it is written inside (`holdsAll`). */
function foldsAny(parsed: ReturnType<typeof parse>, changes: readonly TextChange[]): boolean {
  const end = parsed.ledgerRange?.from ?? Infinity;
  return parsed.marks.some(
    (mark) =>
      !holdsAll(mark, changes, end) &&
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

/** Whether the file `changes` make reads otherwise than its newest view in some order of deciding
 * the marks of the paragraphs from the one before the change to the one after it (and those the
 * marks there run into), where a deletion or a replacement already pending is among them (the
 * third look at #2179). */
function readsApart(text: string, changes: readonly TextChange[]): boolean {
  const end = parse(text).ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < end);
  const first = body[0];
  const last = body.at(-1);
  if (!first || !last) return false;
  const after = applyChanges(text, changes);
  let delta = 0;
  for (const change of body) delta += change.insert.length - (change.to - change.from);
  const stop = last.to + delta;
  // The paragraph before the change and the one after it, between blank lines in LF and CRLF
  // alike (`blankBefore`, `blankAfter`, as `ordersReadNear` parts them, #2553).
  const before = blankBefore(after, Math.max(0, first.from - 1))?.from ?? -1;
  const next = blankAfter(after, stop);
  const from = before > 0 ? before - 1 : 0;
  const to = next ? next.to : stop;
  const above = before <= 0 ? undefined : blankBefore(after, before - 1);
  // (past the line break in front of the blank line, `\r\n` or `\n`)
  const start = before <= 0 ? 0 : above ? above.from + (after[above.from] === '\r' ? 2 : 1) : 0;
  const ending = next ? (blankAfter(after, next.to)?.from ?? -1) : -1;
  const finish = ending < 0 ? after.length : ending;
  // Only a change with old text there, which a decision brings back or takes away (a deletion, a
  // replacement, a move's): the replacement's own decisions read as Track Changes off's write.
  const own = new Set(parse(text).marks.map((mark) => mark.id));
  const beside = parse(after).marks.some(
    (mark) =>
      own.has(mark.id) &&
      (mark.kind === 'del' || mark.kind === 'sub') &&
      mark.segments.some(
        (segment) => segment.open.from <= finish && (segment.close?.to ?? segment.open.to) >= start,
      ),
  );
  return beside && ordersReadNear(after, from, to) !== 'alike';
}

/** The split of `own`'s that is the line break before the range's line (and the blank lines above
 * it): its marker stands at the end of the line above (#2209). Undefined where there is none. */
function ownSplitBefore(
  text: string,
  own: readonly MarkRange[],
  range: Range,
): MarkRange | undefined {
  let lineFrom = text.lastIndexOf('\n', Math.max(0, range.from - 1));
  // Past the blank lines of a loose list, which the split stands for too.
  while (lineFrom > 0) {
    const above = text.lastIndexOf('\n', lineFrom - 1);
    if (text.slice(above + 1, lineFrom).trim() !== '') break;
    lineFrom = above;
  }
  if (lineFrom < 0) return undefined;
  const breakAt = text[lineFrom - 1] === '\r' ? lineFrom - 1 : lineFrom;
  return own.find(
    (mark) => mark.kind === 'split' && mark.segments.some((segment) => segment.open.to === breakAt),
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
  const heardAtFirst = widenedSoFar();
  // A block the person typed whole, as their own pending insertions, is typed again in its new
  // kind where no other write holds it: the shape typing would have left (#2170 review). What a
  // widening not written said is not told.
  const retypedOr = (stands: unknown): never | TrackedEdits => {
    forgetWidenings(heardAtFirst);
    const retyped = retypedOwn(text, parsed, ranges, op, ctx);
    if (retyped) return retyped;
    throw stands;
  };
  // A cell of a table is the table's lane (R2), a list is the list's (R3).
  const inLane = (range: Range) =>
    scopeOf(text, range.from, range.to) === 'cell'
      ? inCell(text, parsed, range)
      : widensHere(text, range.from, range.to);
  if (ranges.some((range) => !inLane(range))) return retypedOr(first);
  // What the replacement would take in, where it is refused for the person's own marks in it.
  let takenIn: readonly TextChange[] | undefined;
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
    const heardBefore = widenedSoFar();
    const recorded = recordIds(ctx);
    const done = widen(text, edits, recorded.ctx, outsideCells);
    // A block command never writes a replacement that a pending change or a comment of the
    // person's own is folded into: rejecting the command alone would lose it (the review of #2135).
    // Asked about instead: the editor offers to make it without tracking, which keeps every mark
    // (C3 of #1899's sweep).
    const asks = op.kind === 'block' && outsideCells && foldsOwn(parsed, done.changes, ctx);
    const touching = done.touchingOthers.length > 0 && outsideCells;
    // An item with no text changes type by its list's replacement (C3 of #1899's sweep): not where
    // the list holds a pending change or a comment, anyone's, which the replacement would take in.
    // Another person's: the refusal stands, and the editor asks to make it without tracking, which
    // keeps them. The person's own: asked about as any block command's (below).
    const empty = op.kind === 'block' && outsideCells && emptyItems(text, ranges);
    const emptyFolds = empty && foldsAny(parsed, done.changes);
    // Nor where a mark beside the replacement is decided otherwise than its newest view reads: a
    // pending deletion that runs into the list, or takes its first item's text, leaves the items
    // before the replacement in the list or not, as it is rejected or accepted, and the opener's
    // line parts them from it (the third look at #2179). Held back to the next rung: the editor
    // asks to make it without tracking, or the first refusal stands.
    const emptyApart = empty && !asks && !touching && !emptyFolds && readsApart(text, done.changes);
    // A block command's replacement that holds another person's marks in its old text (§3.12)
    // gives way to the write of the unit alone that leaves them out, where one reads right
    // (#2411); else it stands, and the card of the change says what it holds (#2325).
    if (op.kind === 'block' && outsideCells && !asks && !empty) {
      const heardFirst = widenedSoFar();
      const kept = theirsKeptOut(text, edits, recorded.replay(true), done);
      if (kept && !foldsOwn(parsed, kept.changes, ctx)) {
        forgetWideningsBetween(heardBefore, heardFirst);
        return kept;
      }
      forgetWidenings(heardFirst);
    }
    if (!asks && !touching && !emptyFolds && !emptyApart) {
      return { changes: done.changes, markIds: [done.id], extendedIds: [] };
    }
    // Not written: the editor is not told of it.
    forgetWidenings(heardBefore);
    // Outside a table's cells, another person's mark at the unit's edge keeps the refusal (#107).
    // Where the replacement would also fold the person's own mark in, TAKES_IN is said instead, on
    // purpose: the editor asks about it, and Make Edit is possible where the first refusal's isn't.
    if (!asks) throw first;
    takenIn = done.changes;
  } catch (error) {
    // No unit holds it, or the format has no meaning there: the first refusal stands.
    if (error instanceof Untrackable || error instanceof EditError) return retypedOr(first);
    throw error;
  }
  return retypedOr(refusedFor(text, parsed, ranges, op, ctx, takenIn ?? []));
}

/**
 * The refusal of a block command whose replacement would fold the person's own marks in (the
 * review of #2170). `TAKES_IN`, which the editor asks about: to make it without tracking, or, where
 * that is blocked too and every mark taken in is the person's own, to accept them and make it.
 * Where another person's mark would be taken in and nothing can be made without tracking either,
 * the words say what to do (`LIST_PENDING`): no question is asked about another's changes yet
 * (#2043).
 */
export function refusedFor(
  text: string,
  parsed: ReturnType<typeof parse>,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
  takenIn: readonly TextChange[],
): EditError {
  const end = parsed.ledgerRange?.from ?? Infinity;
  const others = parsed.marks.some(
    (mark) =>
      mark.entry.by !== ctx.author.handle &&
      mark.segments.some((s) =>
        takenIn.some(
          (change) =>
            change.from < end &&
            s.open.from < change.to &&
            (s.close?.to ?? s.open.to) > change.from,
        ),
      ),
  );
  if (!others) return new EditError(TAKES_IN, 'no-legal-placement');
  try {
    for (const range of ranges) untrackedFormat(text, range, op);
    return new EditError(TAKES_IN, 'no-legal-placement');
  } catch (error) {
    // Only a probe: where Track Changes off fails, for any reason, nothing can be asked. (A quote
    // taken off untracked can throw a TypeError on some documents, at the Epic too: #2186's PR.)
    if (!(error instanceof Error)) throw error;
    if (op.kind === 'quote') return new EditError(QUOTE_PENDING, 'no-legal-placement');
    return new EditError(LIST_PENDING, 'no-legal-placement');
  }
}

/**
 * A block command on a block that the person typed whole, as pending insertions and line breaks of
 * their own: those taken back, and the block typed again in its new kind, as typing it in one go
 * writes it (#2170 review). Accepted, it reads as the command's Track Changes off bytes; rejected,
 * it is the text as it was before the person typed the block; alike in every order of deciding
 * the marks near it, and every other person's mark stays live and theirs. Null where there is none.
 */
function retypedOwn(
  text: string,
  parsed: ReturnType<typeof parse>,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits | null {
  if (op.kind !== 'block' || ranges.length !== 1) return null;
  const [range] = ranges;
  if (!range) return null;
  // The block's lines, with the line break before them, which its item's or paragraph's start is.
  let breakAt = Math.max(0, text.lastIndexOf('\n', Math.max(0, range.from - 1)));
  // An item with no text: past the blank lines above it, whose break its Return may be (#2209).
  if (emptyItems(text, [range])) {
    while (breakAt > 0) {
      const above = text.lastIndexOf('\n', breakAt - 1);
      if (text.slice(above + 1, breakAt).trim() !== '') break;
      breakAt = Math.max(0, above);
    }
  }
  const lineStart = text[breakAt - 1] === '\r' ? breakAt - 1 : breakAt;
  const next = text.indexOf('\n', range.to);
  const lineEnd = next === -1 ? text.length : next + 1;
  const extent = (mark: MarkRange) => ({
    from: mark.segments[0]!.open.from,
    to: mark.segments.at(-1)!.close?.to ?? mark.segments.at(-1)!.open.to,
  });
  const mine = (mark: MarkRange) =>
    (mark.kind === 'ins' || mark.kind === 'split') && mark.entry.by === ctx.author.handle;
  // The person's insertions and line breaks on the block's lines, and those in them, to the last.
  const own = parsed.marks.filter(
    (mark) => mine(mark) && extent(mark).from < lineEnd && extent(mark).to >= lineStart,
  );
  // The block is new, not text typed into an older one (an empty item's): a line break that starts
  // or ends it is the person's own, pending.
  // Or an item with no text that the person's own Return just made: their split before it, and
  // nothing typed in it yet (#2209).
  // A split alone, of no group or move, whose decision is its own.
  // The item's own line holds its marker and nothing else, no marker of any change (another
  // person's deletion or comment there would make it another item in some view, #2312 review), and
  // the change is that split alone.
  const itemFrom = text.lastIndexOf('\n', Math.max(0, range.from - 1)) + 1;
  const bareItem = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*\r?\n?$/.test(
    text.slice(itemFrom, lineEnd),
  );
  const split = bareItem ? ownSplitBefore(text, own, range) : undefined;
  const returned =
    split !== undefined && !split.entry.group && !split.entry.move && emptyItems(text, [range]);
  if (returned) own.splice(0, own.length, split);
  if (
    !returned &&
    (!own.some((mark) => mark.kind === 'ins') || !own.some((mark) => mark.kind === 'split'))
  ) {
    return null;
  }
  if (!returned && !typedWhole(text, parsed, own, range)) return null;
  let from = Math.min(...own.map((mark) => extent(mark).from));
  let to = Math.max(...own.map((mark) => extent(mark).to));
  for (let grown = true; grown;) {
    grown = false;
    for (const mark of parsed.marks) {
      if (own.includes(mark) || !mine(mark)) continue;
      if (extent(mark).from < to && extent(mark).to > from) {
        own.push(mark);
        from = Math.min(from, extent(mark).from);
        to = Math.max(to, extent(mark).to);
        grown = true;
      }
    }
  }
  // Only the person's own marks stand in what they typed.
  const others = parsed.marks.filter((mark) => !own.includes(mark));
  if (others.some((mark) => extent(mark).from < to && extent(mark).to > from)) return null;
  const view = newestView(text);
  let want: string;
  try {
    want = applyChanges(
      view.text,
      untrackedFormat(
        view.text,
        { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) },
        op,
      ),
    );
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  let before = text;
  try {
    for (const mark of own) {
      if (parse(before).marks.some((m) => m.id === mark.id)) {
        before = applyChanges(before, reject(before, mark.id));
      }
    }
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  // The text typed again: what the Track Changes off bytes add to the text before the person
  // typed, wherever it can stand; and without the line breaks at its end, which the next block's
  // own syntax gives in a tight list.
  const old = newestView(before);
  let head = 0;
  while (head < old.text.length && old.text[head] === want[head]) head++;
  let tail = 0;
  while (
    tail < old.text.length - head &&
    tail < want.length - head &&
    old.text[old.text.length - 1 - tail] === want[want.length - 1 - tail]
  ) {
    tail++;
  }
  // As an insertion where the Track Changes off bytes only add to the text before the person
  // typed, wherever it can stand (the tight list's next item gives the line break at its end);
  // else as one change of what differs.
  const edits: { at: number; to: number; insert: string }[] = [];
  const added = want.length - old.text.length;
  let same = 0;
  while (
    same < old.text.length &&
    old.text[old.text.length - 1 - same] === want[want.length - 1 - same]
  ) {
    same++;
  }
  if (added > 0 && head + same >= old.text.length) {
    for (let at = old.text.length - same; at <= head; at++) {
      const typed = want.slice(at, at + added);
      edits.push({ at, to: at, insert: typed });
      const bare = typed.replace(/(?:\r?\n)+$/, '');
      if (bare.length > 0 && bare !== typed) edits.push({ at, to: at, insert: bare });
    }
  }
  edits.push({
    at: head,
    to: old.text.length - tail,
    insert: want.slice(head, want.length - tail),
  });
  const wanted = readHtml(want);
  for (const { at, to: end, insert } of edits) {
    const from = old.map.toSource(at, /^\r?\n/.test(insert) ? -1 : 1);
    const to = end === at ? from : old.map.toSource(end, -1);
    // A candidate not written is not told of.
    const heardBefore = widenedSoFar();
    const drop = () => forgetWidenings(heardBefore);
    let after: string;
    try {
      after = applyChanges(before, trackedEdit(before, { from, to, insert }, ctx));
    } catch (error) {
      if (error instanceof EditError || error instanceof Untrackable) {
        drop();
        continue;
      }
      throw error;
    }
    const made = parse(after);
    // Every other person's mark stays live, never taken into a replacement's old text.
    if (!others.every((mark) => made.marks.some((m) => m.id === mark.id))) {
      drop();
      continue;
    }
    if (readHtml(newestView(after).text) !== wanted) {
      drop();
      continue;
    }
    const fresh = made.marks.filter((mark) => !parsed.marks.some((m) => m.id === mark.id));
    if (fresh.length === 0) {
      drop();
      continue;
    }
    const first = Math.min(...fresh.map((mark) => extent(mark).from));
    const last = Math.max(...fresh.map((mark) => extent(mark).to));
    if (ordersReadNear(after, first, last) !== 'alike') {
      drop();
      continue;
    }
    return {
      changes: changesBetween(text, after),
      markIds: fresh.map((mark) => mark.id),
      extendedIds: [],
    };
  }
  return null;
}

/**
 * Whether the text of the block that `range` is in (its lines, past each line's quote, bullet,
 * number and box) all stands in the insertions of `own`, the marks' own syntax aside: a block the
 * person typed whole, not words typed into an older one, whose change of kind rejected alone would
 * lose them.
 */
function typedWhole(
  text: string,
  parsed: ReturnType<typeof parse>,
  own: readonly MarkRange[],
  range: Range,
): boolean {
  const inserted = own
    .filter((mark) => mark.kind === 'ins')
    .flatMap((mark) => mark.segments)
    .map((g) => ({ from: g.open.to, to: g.close?.from ?? g.open.to }));
  const syntax = parsed.marks.flatMap((mark) =>
    mark.segments.flatMap((g) => [g.open, ...(g.close ? [g.close] : [])]),
  );
  const start = text.lastIndexOf('\n', Math.max(0, range.from - 1)) + 1;
  const stop = text.indexOf('\n', range.to);
  const end = stop === -1 ? text.length : stop;
  let typed = 0;
  for (let at = start; at < end;) {
    const lineEnd = text.indexOf('\n', at) === -1 ? end : Math.min(end, text.indexOf('\n', at));
    const lead = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/.exec(
      text.slice(at, lineEnd),
    );
    for (let p = at + (lead?.[0].length ?? 0); p < lineEnd; p++) {
      const mark = syntax.find((g) => g.from <= p && p < g.to);
      if (mark) {
        p = mark.to - 1;
        continue;
      }
      if (/\s/.test(text[p]!)) continue;
      if (!inserted.some((g) => g.from <= p && p < g.to)) return false;
      typed++;
    }
    at = lineEnd + 1;
  }
  return typed > 0;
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
