// Accepting and rejecting changes (format §2.2, §2.6, §3.6, §4). A decision is a list of text
// changes: the markers go, rejecting a deletion or a substitution puts the old text back, and
// rejecting a format change undoes its operations. The ledger loses the entry of every mark that is
// gone. This decides insertions, deletions, substitutions, splits, highlights and inline format
// changes; block format changes, table marks and moves are kept as they are.

import {
  CONTAINER_PREFIX,
  breakEnd,
  closerRange,
  deletedBreakOf,
  lineEnd,
  lineStart,
  openerRange,
  splitEnd,
} from './blocks.ts';
import { applyChanges } from './changes.ts';
import {
  commitEdit,
  eolOf,
  hiddenError,
  markerRanges,
  paragraphBreaks,
  PLACEMENT,
  restoredPayload,
  spliceRepairs,
  workingLedger,
} from './edit-support.ts';
import { changesBetween } from './edit-support.ts';
import { inspectPlace, stepLeft, stepRight } from './inline.ts';
import type { Eol } from './edit-support.ts';
import { isPandoc, withDialect } from './dialect.ts';
import type { MarkdownDialect } from './dialect.ts';
import { EditError } from './errors.ts';
import { formatReader } from './format-reader.ts';
import type { FormatReader } from './format-reader.ts';
import {
  decidesFormat,
  formatDecision,
  rejectionError,
  rejectionWorks,
  underscoreRewrites,
} from './format-undo.ts';
import { STACKED, stackedUndo } from './format-blocks.ts';
import { opsOf } from './format-ops.ts';
import { parse } from './parse.ts';
import { scanPayload } from './scan.ts';
import { encodePayload } from './payload.ts';
import {
  findInPayload,
  intact,
  ledgerForSite,
  newestOfPayload,
  payloadFile,
  payloadIdsOf,
  payloadOfFile,
  prefixBefore,
  prefixesOf,
  rewrittenPayload,
} from './payload-marks.ts';
import type { PayloadFound } from './payload-marks.ts';
import { tablesOfText } from './table.ts';
import { colMarkIds, decideCols } from './table-cols.ts';
import { isAlignMark, isAlignPoint } from './table-align.ts';
import { wholeTableDeleted } from './table-bare.ts';
import { decideRows, originalRowText, rowMarkIds } from './table-ops.ts';
import { acceptEdge, carriedMoves, rejectCarried, resyncCarried } from './moved-blocks.ts';
import type { CarriedMove } from './moved-blocks.ts';
import type { MarkRange, Parsed, PayloadMarks, Range, Segment, TextChange } from './types.ts';
import { newestView, originalView, syntaxOnly } from './views.ts';
import { maxOf, minOf, pushAll } from './many.ts';

type Action = 'accept' | 'reject';

const NOT_SUPPORTED = "Redlines can't decide this kind of change yet. Edit it in Plain.";

const FENCE_LEFT_OPEN =
  'This decision would leave a code block open to the end of the file. Decide the changes next to it first.';

const UNFINISHED =
  "This change can't be decided because of the comments on it. Resolve or delete the comments, then try again.";

/** A deletion whose payload starts with `row=` or `col=` belongs to a table (format §3.7). */
const TABLE_DELETION = /^(?:row|col)=/;

function isTableMark(mark: MarkRange): boolean {
  return (
    (mark.kind === 'ins' && (mark.payload === 'row' || mark.payload === 'col')) ||
    (mark.kind === 'del' && TABLE_DELETION.test(mark.payload ?? ''))
  );
}

/** An inserted row or a deleted row (format §3.7), which accept and reject decide, the two halves of
 * a move together. */
const isRowMark = (mark: MarkRange) =>
  (mark.kind === 'ins' && mark.payload === 'row') ||
  (mark.kind === 'del' && /^row=/.test(mark.payload ?? ''));

/** An inserted column or a deleted column (format §3.7), the two halves of a move together. */
const isColMark = (mark: MarkRange) =>
  (mark.kind === 'ins' && mark.payload === 'col') ||
  (mark.kind === 'del' && /^col=/.test(mark.payload ?? ''));

/**
 * Whether a person can be offered to reject the mark: false for a format change whose text no
 * longer has the formatting it undoes, or has no text left in its syntax (`****`, `[](url)`), with
 * no change in it that could bring some back, and for a split whose break comes before a fence,
 * which rejecting would join to the text in front of it, so that the fence no longer opens its
 * code block and its closing fence opens one that never ends (format §3.3). It can only be
 * accepted, or go with the insertion that holds it. Other refusals say what to decide first.
 */
export function canReject(parsed: Parsed, mark: MarkRange): boolean {
  return rejectReason(parsed, mark) === undefined;
}

/** What Reject's hint says where a change can only be accepted (design §4.1). */
const ONLY_ACCEPT = 'This change can only be accepted: ';

/**
 * Why a person can't be offered to reject the mark, in a sentence that says what to do: "This change
 * can only be accepted: its block no longer has that syntax." (a hint for the grayed Reject), or
 * undefined where it can be. `canReject` is whether this says nothing.
 */
export function rejectReason(parsed: Parsed, mark: MarkRange): string | undefined {
  if (mark.kind === 'split') {
    return beforeFence(parsed.text, mark)
      ? `${ONLY_ACCEPT}rejecting it would join the line after it to the text in front, which opens a code fence.`
      : undefined;
  }
  if (mark.kind !== 'fmt') return undefined;
  const { text } = parsed;
  if (mark.segments.some((s) => s.close && text.slice(s.open.to, s.close.from).includes('<!--'))) {
    return undefined;
  }
  // Nothing is left for the change to have formatted: `****`, two backticks, `[](url)`.
  const ranges = mark.segments.filter((segment) => segment.close);
  if (ranges.length > 0 && ranges.every((segment) => syntaxOnly(text, mark, segment))) {
    return `${ONLY_ACCEPT}its text no longer has that formatting.`;
  }
  const error = rejectionError(formatReader(text, parsed), mark);
  if (error === null) return undefined;
  return `${ONLY_ACCEPT}${whyLost(error.message)}`;
}

/** What is lost, in the words of the hint, from what the format said when it could not restore. */
function whyLost(message: string): string {
  if (/alert's type change can't be rejected:/.test(message)) {
    return 'its alert no longer has a type on its first line.';
  }
  if (/alignment change can't be rejected:/.test(message)) {
    return 'the table no longer has the columns it had.';
  }
  if (/^This type change can't be rejected:/.test(message))
    return 'its block no longer has that syntax.';
  if (/^This format change can't be rejected: the text/.test(message)) {
    return 'its text no longer has that formatting.';
  }
  return "its old text can't be restored.";
}

/** Whether the break of a split is followed by a line that opens a fenced code block. */
function beforeFence(text: string, mark: MarkRange): boolean {
  return mark.segments.some(({ open }) => {
    const end = breakEnd(text, open.to);
    if (end === open.to) return false;
    // Quote markers and list markers may stand in front of the fence on its line.
    return /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:`{3,}|~{3,})/.test(
      text.slice(lineStart(text, end), lineEnd(text, end)),
    );
  });
}

/** Whether accept and reject decide the mark: not a table mark or a half of a move, nor a format
 * change with operations they can't undo. Comments are resolved instead. */
export function isDecidable(mark: MarkRange): boolean {
  if (isTableMark(mark)) return isRowMark(mark) || isColMark(mark);
  // A half of a move with no group is held for its other half; the halves of a move of blocks share a
  // group (§3.14), and are decided with it, as any group is.
  if (mark.entry.move !== undefined && mark.entry.group === undefined) return false;
  if (mark.kind === 'fmt') return decidesFormat(mark);
  return (
    mark.kind === 'ins' ||
    mark.kind === 'del' ||
    mark.kind === 'sub' ||
    mark.kind === 'split' ||
    mark.kind === 'hl'
  );
}

/** Whether accept all and reject all decide the mark: a tracked change, not an annotation. */
function isChange(mark: MarkRange): boolean {
  return mark.kind !== 'hl' && isDecidable(mark);
}

function markToDecide(parsed: Parsed, id: string): MarkRange {
  const mark = parsed.marks.find((candidate) => candidate.id === id);
  if (!mark) throw new EditError(`There is no change with the id ${id}.`, 'unknown-id');
  if (mark.kind === 'cmt') {
    throw new EditError(
      'A comment is resolved or deleted, not accepted or rejected.',
      'not-supported',
    );
  }
  if (!isDecidable(mark)) throw new EditError(NOT_SUPPORTED, 'not-supported');
  return mark;
}

/** The changes that decide one mark: all its segments. Marks inside a rejected insertion or
 * substitution go with it. Rejecting a split takes the break it stands for away. */
function decisionChanges(
  text: string,
  limit: number | undefined,
  deletions: readonly Segment[],
  mark: MarkRange,
  action: Action,
  eol: Eol,
  reader: FormatReader | undefined,
  parsed: Parsed,
  /** Where a comment in an accepted replacement's old text goes: on its text in the new text, where
   * that text is there unchanged (`ranges`), or a point at the new text's start. `kept` is set when
   * a range is kept. */
  comments: { ranges: boolean; kept: boolean },
): TextChange[] {
  const changes: TextChange[] = [];
  const remove = (range: Range) => changes.push({ from: range.from, to: range.to, insert: '' });
  for (const [index, segment] of mark.segments.entries()) {
    if (mark.kind === 'fmt' && reader) {
      pushAll(changes, formatDecision(reader, mark, segment, action, true));
      continue;
    }
    // The opener goes with its carrier, if it has one.
    const open = openerRange(segment);
    const { close, payload } = segment;
    const whole = { from: open.from, to: (close ?? open).to };
    const restored = restoredPayload(payload ?? '', eol);
    if (mark.kind === 'split') {
      // Rejecting it takes the break with it, or the deletion of the break that someone recorded.
      const to = action === 'accept' ? open.to : splitEnd(text, segment.open, deletions, limit);
      changes.push({ from: open.from, to, insert: '' });
    } else if (mark.kind === 'del') {
      if (action === 'accept') pushAll(changes, acceptedOpener(parsed, mark, index, segment));
      else changes.push({ from: open.from, to: open.to, insert: restored });
    } else if (action === 'reject' && mark.kind === 'ins') {
      changes.push({ ...whole, insert: '' });
    } else if (action === 'reject' && mark.kind === 'sub') {
      changes.push({ ...whole, insert: restored });
    } else if (action === 'accept' && mark.kind === 'sub') {
      // Accepting keeps the new text and drops the markers, the old text and the marks in it, but a
      // comment in it stays: on its text, where the new text has it unchanged, and else as a point
      // comment where the new text starts (format §3.12, #1313).
      pushAll(changes, acceptedOpener(parsed, mark, index, segment, comments));
      if (close) remove(closerRange(text, close));
    } else {
      // Accepting keeps the text and drops the markers; a highlight is dismissed either way.
      remove(open);
      if (close) remove(closerRange(text, close));
    }
  }
  return changes;
}

/**
 * What accepting a replacement does to its opener: it goes with its carrier, and the old text with
 * it. A comment in the old text stays, as a point comment where the new text starts (format §3.12,
 * the rule of a deleted block): the markers of the comments are written in place of the opener, one
 * after the other, and the carrier, if the opener has one, stays after them, so that they stand as
 * a block's opener does.
 */
function acceptedOpener(
  parsed: Parsed,
  mark: MarkRange,
  index: number,
  segment: Segment,
  comments?: { ranges: boolean; kept: boolean },
): TextChange[] {
  const ids: string[] = [];
  const kept: TextChange[] = [];
  const walk = (held: PayloadMarks, top: boolean) => {
    for (const inner of held.marks) {
      if (inner.kind !== 'cmt') continue;
      // A comment in the replacement's own old text whose text the new text has unchanged stays on
      // it (#1313); one deeper, in an old text in the old text, is a point.
      const range =
        top && comments?.ranges && mark.kind === 'sub'
          ? commentInNewText(parsed, segment, held, inner)
          : undefined;
      if (range) {
        kept.push(
          { from: range.from, to: range.from, insert: range.opener },
          { from: range.to, to: range.to, insert: range.closer },
        );
      } else ids.push(inner.id);
    }
    for (const deeper of held.payloads) walk(deeper, false);
  };
  for (const site of parsed.payloads) {
    if (site.owner === mark.id && site.segment === index) walk(site, true);
  }
  if (kept.length > 0 && comments) comments.kept = true;
  if (ids.length === 0) return [{ ...openerRange(segment), insert: '' }, ...kept];
  const insert = [...new Set(ids)].map((id) => `<!--cmt ${id}-->`).join('');
  // Where the new text starts with lines that hold only splits (a Return typed in front of its
  // text), the point comments stand before the first line of text instead, alone on a line of their
  // own, as an opener of a block's first character does (§3.3): in place of the opener they would
  // stand alone on a line that accepting the split empties, which reads otherwise (walk seed 563).
  const first = firstTextAfterSplits(parsed, segment);
  if (first !== undefined) {
    const prefix = prefixBefore(parsed.text, first);
    const eol = parsed.text[lineStart(parsed.text, first) - 2] === '\r' ? '\r\n' : '\n';
    return [
      { ...openerRange(segment), insert: '' },
      { from: first, to: first, insert: `${insert}${eol}${prefix}` },
      ...kept,
    ];
  }
  return [{ from: segment.open.from, to: segment.open.to, insert }, ...kept];
}

/**
 * Where the text of a replacement's new text starts, when its opener stands alone on its line and
 * the lines after it, up to that text, hold nothing but containers' prefixes and split markers, one
 * of them at least: the start of the first line's text after the prefix. Undefined otherwise.
 */
/** A line's text that starts no block of its own: not a heading, a list item, a fence, a tag or a
 * comment, a table row, a thematic break or a setext underline. */
const PLAIN_START =
  /^(?!#{1,6}(?:[ \t]|$)|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|`{3,}|~{3,}|<|\||(?:[-*_][ \t]*){3,}$|=+[ \t]*$)\S/;

function firstTextAfterSplits(parsed: Parsed, segment: Segment): number | undefined {
  const text = parsed.text;
  if (!segment.close) return undefined;
  // The opener alone on its line: nothing but a prefix before it, and nothing after it.
  if (!CONTAINER_PREFIX.test(text.slice(lineStart(text, segment.open.from), segment.open.from))) {
    return undefined;
  }
  if (text.slice(segment.open.to, lineEnd(text, segment.open.to)).trim() !== '') return undefined;
  const end = segment.content.to;
  // From the opener's own line: its carrier takes the line breaks and the prefix after it.
  let at = lineEnd(text, segment.open.to);
  let splits = 0;
  while (at < end) {
    const next = text.indexOf('\n', at) + 1;
    if (next === 0 || next >= end) return undefined;
    const line = text.slice(next, lineEnd(text, next));
    const prefix = /^[ \t>]*/.exec(line)?.[0] ?? '';
    const rest = line.slice(prefix.length).replace(/\r$/, '');
    if (rest === '') {
      at = lineEnd(text, next);
      continue;
    }
    const marker = /^<!--split [a-z0-9]+-->$/.exec(rest);
    if (marker) {
      splits++;
      at = lineEnd(text, next);
      continue;
    }
    if (splits === 0) return undefined;
    // Plain text only, at the opener's own column: block syntax after the split (a heading's `#`, a
    // list item's marker, a fence, a tag, a table's pipe, a rule) is what rejecting the split takes
    // away, and a comment's line in front of it would keep it; text indented past the opener's
    // column could be code (the review of #1815). Those keep the comment in place of the opener.
    const column = text.slice(lineStart(text, segment.open.from), segment.open.from);
    if (prefix.length !== column.length || !PLAIN_START.test(rest)) return undefined;
    return next + prefix.length;
  }
  return undefined;
}

/** Stand-ins for a comment's markers while its old text is read: characters no text holds. */
const OPENS = '\ue000';
const CLOSES = '\ue001';

/**
 * Where a comment in the old text of a replacement stands in its new text, when the new text has
 * the text it is on unchanged (#1313): the old text as the newest view reads it and the new text
 * are the same before the comment's end, or after its start, so that the edit is elsewhere, and
 * the lines its markers stand on are the same around them. Its markers are written as they stood,
 * an opener alone on its line before a block's text with the line break after it (§3.3). Undefined
 * where that isn't so: a point comment at the new text's start stands for it then (format §3.12).
 */
function commentInNewText(
  parsed: Parsed,
  segment: Segment,
  site: PayloadMarks,
  comment: MarkRange,
): (Range & { opener: string; closer: string }) | undefined {
  const own = comment.segments[0];
  if (comment.segments.length !== 1 || !own?.close || !segment.close) return undefined;
  const old = site.text;
  if (old.includes(OPENS) || old.includes(CLOSES)) return undefined;
  const open = openerRange(own);
  const close = closerRange(old, own.close);
  const marked =
    old.slice(0, open.from) + OPENS + old.slice(open.to, close.from) + CLOSES + old.slice(close.to);
  const text = parsed.text;
  const prefix = prefixBefore(text, segment.open.from);
  let read = newestOfPayload(marked, ledgerForSite(parsed, site), prefix);
  const from = segment.carrier?.to ?? segment.content.from;
  const fresh = text.slice(from, segment.content.to);
  const crlf = (part: string) => (fresh.includes('\r\n') ? part.replace(/\r?\n/g, '\r\n') : part);
  read = crlf(read);
  const start = read.indexOf(OPENS);
  const end = read.indexOf(CLOSES) - 1;
  if (start === -1 || end < start || read.indexOf(OPENS, start + 1) !== -1) return undefined;
  const plain = read.replace(OPENS, '').replace(CLOSES, '');
  let same = 0;
  while (same < plain.length && same < fresh.length && plain[same] === fresh[same]) same++;
  let tail = 0;
  const most = Math.min(plain.length, fresh.length) - same;
  while (tail < most && plain.at(-1 - tail) === fresh.at(-1 - tail)) tail++;
  const shift = end <= same ? 0 : start >= plain.length - tail ? fresh.length - plain.length : null;
  if (shift === null) return undefined;
  // Each marker stands as it did: at the start of a line's text or in it, and at its end or before
  // more of it, so that the form it was written in holds there (an opener alone on its line, §3.3).
  const startAt = start + shift;
  const endAt = end + shift;
  const starts = (text: string, at: number) =>
    CONTAINER_PREFIX.test(text.slice(lineStart(text, at), at));
  const ends = (text: string, at: number) => text.slice(at, lineEnd(text, at)).trim() === '';
  if (
    starts(plain, start) !== starts(fresh, startAt) ||
    ends(plain, start) !== ends(fresh, startAt) ||
    starts(plain, end) !== starts(fresh, endAt) ||
    ends(plain, end) !== ends(fresh, endAt)
  ) {
    return undefined;
  }
  // And each may stand there by the rules of a marker's place (format §3.1 to §3.3): the text next
  // to it may be other than it was. Where a marker would change how a delimiter next to it flanks,
  // it goes one character outward, as a new comment's does (`*two*<!--/c-->*` is `*two**<!--/c-->`),
  // if it may stand there, in the new text; else the comment is a point: a letter typed after the
  // `*` a closer stood before, `*b<!--/c-->*q`, leaves no place (#1995).
  const hidden = markerRanges(parsed);
  const last = segment.content.to;
  const placed = (at: number, outward: typeof stepLeft): number | undefined => {
    const fits = (p: number) => {
      const kind = inspectPlace(text, hidden, p).kind;
      return kind === 'ok' || kind === 'block';
    };
    if (fits(at)) return at;
    if (inspectPlace(text, hidden, at).kind !== 'flank') return undefined;
    const next = outward(text, hidden, at);
    return next >= from && next <= last && fits(next) ? next : undefined;
  };
  const opens = placed(from + startAt, stepLeft);
  const closes = placed(from + endAt, stepRight);
  if (opens === undefined || closes === undefined) return undefined;
  return {
    from: opens,
    to: closes,
    opener: crlf(old.slice(open.from, open.to)),
    closer: crlf(old.slice(close.from, close.to)),
  };
}

/** Changes that do not overlap: where one lies inside another, the outer one wins. Text written
 * right in front of a change is not inside it. */
function outermost(changes: readonly TextChange[]): TextChange[] {
  const kept: TextChange[] = [];
  let start = -1;
  let end = -1;
  for (const change of changes.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    const inFront = change.from === change.to && change.from === start;
    if (change.from < end && !inFront) continue;
    kept.push(change);
    if (inFront) continue;
    start = change.from;
    end = change.to;
  }
  return kept.toSorted((a, b) => a.from - b.from || a.to - b.to);
}

/** A comment or a highlight: an annotation that a decision about the text under it leaves. */
function isAnnotation(mark: MarkRange): boolean {
  return mark.kind === 'cmt' || mark.kind === 'hl';
}

/**
 * Splits the changes around the markers of comments and highlights, which stay where they are,
 * unless the highlight is the one being decided. Text that goes takes the markers of other kinds
 * with it, but the thread of a comment on it stays (format §4), and a comment or highlight that
 * started or ended in it keeps its other end.
 */
function keepAnnotations(
  changes: readonly TextChange[],
  parsed: Parsed,
  decided: ReadonlySet<string>,
): TextChange[] {
  const anchors = markerRanges(parsed).filter(
    (marker) => marker.mark && isAnnotation(marker.mark) && !decided.has(marker.mark.id),
  );
  const result: TextChange[] = [];
  for (const change of changes) {
    let cursor = change.from;
    let insert = change.insert;
    for (const anchor of anchors) {
      if (anchor.from < change.from || anchor.to > change.to) continue;
      // The text that comes back goes in front of the markers that stay.
      if (anchor.from > cursor || insert !== '') {
        result.push({ from: cursor, to: anchor.from, insert });
        insert = '';
      }
      cursor = anchor.to;
    }
    if (cursor < change.to || insert !== '') result.push({ from: cursor, to: change.to, insert });
  }
  return result;
}

/** Whether the changes remove all of `range`, which holds something, and put nothing in it. */
function isEmptied(changes: readonly TextChange[], range: Range): boolean {
  if (range.to <= range.from) return false;
  let position = range.from;
  for (const change of changes) {
    if (change.insert !== '' && change.from <= range.to && change.to >= range.from) return false;
    if (change.to <= position) continue;
    if (change.from > position) break;
    position = change.to;
  }
  return position >= range.to;
}

function isRemoved(changes: readonly TextChange[], range: Range): boolean {
  return changes.some((c) => c.insert === '' && c.from <= range.from && range.to <= c.to);
}

/**
 * Whether a range that covers no text, only markers or nothing, stood in text that the changes
 * remove on both sides of it: it was in the removed text, as a range is that the removal empties.
 */
function inRemovedText(
  text: string,
  changes: readonly TextChange[],
  segment: Segment,
  covered: Range,
): boolean {
  if (!segment.close) return false;
  if (text.slice(covered.from, covered.to).replace(/<!--[^]*?-->/g, '') !== '') return false;
  const opener = openerRange(segment);
  const removes = (change: TextChange) => change.insert === '' && change.from < change.to;
  return (
    changes.some((change) => removes(change) && change.to === opener.from) &&
    changes.some((change) => removes(change) && change.from === segment.close!.to)
  );
}

/** The markers of comments and highlights whose text a decision removed, which are removed too. */
function emptiedAnnotations(
  text: string,
  changes: readonly TextChange[],
  parsed: Parsed,
): TextChange[] {
  const extra: TextChange[] = [];
  const remove = (range: Range) => extra.push({ from: range.from, to: range.to, insert: '' });
  for (const mark of parsed.marks) {
    if (!isAnnotation(mark)) continue;
    const live: Segment[] = [];
    const emptied: Segment[] = [];
    for (const segment of mark.segments) {
      if (isRemoved(changes, openerRange(segment))) continue;
      const isPoint = !segment.close || isRemoved(changes, segment.close);
      // What the segment covers starts after the carrier of its opener, which is no text.
      const covered = { from: segment.carrier?.to ?? segment.content.from, to: segment.content.to };
      // A range over no text in removed text is emptied with it (walk seed 197): its closer would
      // otherwise stay behind the opener, where the removal can leave them a line each.
      const over = !isPoint && inRemovedText(text, changes, segment, covered);
      if (!isPoint && (isEmptied(changes, covered) || over)) emptied.push(segment);
      else live.push(segment);
    }
    // A thread stays: when no part of a comment covers anything, it becomes a point comment at
    // the first of them (format §4). A highlight has no point form and goes.
    const [point] = live.length === 0 && mark.kind === 'cmt' ? emptied : [];
    for (const segment of emptied) {
      if (segment === point && segment.close) remove(closerRange(text, segment.close));
      else {
        remove(openerRange(segment));
        if (segment.close) remove(closerRange(text, segment.close));
      }
    }
  }
  return extra;
}

/** The ids of every marker in the payloads of `marks`, however deep: those that are read, and those
 * that a payload too deep to read holds as text until the replacement is rejected. */
function deepIds(marks: readonly MarkRange[]): string[] {
  const ids: string[] = [];
  const walk = (payload: string, depth: number) => {
    if (depth > 8 || !payload.includes('<!--')) return;
    for (const marker of scanPayload(payload).markers) {
      if (marker.type !== 'open') continue;
      ids.push(marker.id);
      if (marker.payload !== undefined) walk(marker.payload, depth + 1);
    }
  };
  for (const mark of marks) {
    if (mark.kind !== 'sub' && mark.kind !== 'del') continue;
    for (const segment of mark.segments) walk(segment.payload ?? '', 0);
  }
  return ids;
}

/** The moves of blocks whose copy holds other marks (format §3.14), read once per text. */
function carriedOf(text: string, parsed: Parsed, reaching = false): CarriedMove[] {
  if (!parsed.marks.some((mark) => mark.entry.move !== undefined && mark.entry.group !== undefined))
    return [];
  return carriedMoves(text, parsed, reaching);
}

/**
 * The marks with the other marks of a move of blocks whose copy holds other marks, that one of them
 * is in (format §3.14): either half of such a move decides the whole move, its splits with it, as
 * either half of a moved row does (§3.7). So the copy and the kept copy are never decided apart while
 * a change in the copy can still write the kept copy again (#1463). That holds for a move whose copy
 * holds a mark that reaches out of it too, which is decided as an insertion and a deletion.
 */
function withCarriedGroups(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
): readonly MarkRange[] {
  const carried = carriedOf(text, parsed, true);
  if (carried.length === 0) return marks;
  const ids = new Set(marks.map((mark) => mark.id));
  const groups = new Set(
    carried.filter((move) => move.members.some((m) => ids.has(m.id))).map((move) => move.group),
  );
  if (groups.size === 0) return marks;
  const more = parsed.marks.filter(
    (mark) => !ids.has(mark.id) && groups.has(mark.entry.group ?? ''),
  );
  return more.length === 0 ? marks : [...marks, ...more];
}

/**
 * An insertion that stands between two pieces of a carried move's insertion (format §3.6), decided
 * either way: the move's closer in front of it and its opener after it go in the same decision, so
 * that the pieces are one again around what the decision leaves, and no marker of the move is left
 * at the start of a line where the insertion's opener stood (walk seed 265: an insertion at the start
 * of an item's text, its opener on the line before).
 */
function piecesJoined(text: string, parsed: Parsed, marks: readonly MarkRange[]): TextChange[] {
  const decided = new Set(marks.map((mark) => mark.id));
  const moves = carriedOf(text, parsed, true).filter(
    (move) => !move.members.some((mark) => decided.has(mark.id)),
  );
  const joins: TextChange[] = [];
  for (const move of moves) {
    const id = move.insertion.id;
    const closer = `<!--/${id}-->`;
    const opener = `<!--ins ${id}-->`;
    for (const mark of marks) {
      if (mark.kind !== 'ins' || mark.entry.group === move.group) continue;
      const first = mark.segments[0];
      const last = mark.segments.at(-1);
      if (!first || !last?.close) continue;
      const before = first.open.from - closer.length;
      const after = last.close.to;
      if (text.slice(before, first.open.from) !== closer) continue;
      if (text.slice(after, after + opener.length) !== opener) continue;
      joins.push(
        { from: before, to: first.open.from, insert: '' },
        { from: after, to: after + opener.length, insert: '' },
      );
    }
  }
  return joins;
}

/** Whether a mark is a half of a move of a row. */
const isRowMove = (mark: MarkRange) => isRowMark(mark) && mark.entry.move !== undefined;

/**
 * The changes that decide `marks`, with the ledger that goes with them. The columns are decided after
 * the other marks, and a move of a row after those, each on the text the ones before leave: a column is
 * taken out or written in every line of the table, and a row goes back or stays with whatever is
 * pending in it decided already, which a decision over the same lines could not do together.
 */
function decide(
  text: string,
  parsed: Parsed,
  given: readonly MarkRange[],
  action: Action,
): TextChange[] {
  const marks = withCarriedGroups(text, parsed, given);
  try {
    return widenForKeys(text, parsed, marks, action, decideOnce(text, parsed, marks, action));
  } catch (error) {
    // A split rejected under a replacement's closer that starts its line (#2005): the closer goes
    // to the end of the line the split joins.
    if (
      error instanceof EditError &&
      error.message === PLACEMENT.rawHtml &&
      action === 'reject' &&
      marks.length === 1
    ) {
      const carried = closerCarried(text, parsed, marks[0]!);
      if (carried) return carried;
    }
    // A replacement that gives its old text back with other people's marks in it, where those marks
    // can't stand at the top level as they are (a deletion line with typed text after it): the
    // decision is widened to the unit, and the marks in the old text are rejected with it (#936).
    const inside = action === 'reject' ? marks.flatMap((mark) => payloadIdsOf(parsed, mark)) : [];
    if (
      !(error instanceof EditError) ||
      error.code !== 'no-legal-placement' ||
      inside.length === 0
    ) {
      throw error;
    }
    try {
      let current = text;
      for (const held of inside) {
        const now = parse(current);
        if (!findInPayload(now, held)) continue;
        current = applyChanges(current, decideById(current, now, held, 'reject'));
      }
      const now = parse(current);
      const left = marks.flatMap((mark) => now.marks.filter((m) => m.id === mark.id));
      if (left.length !== marks.length) throw error;
      current = applyChanges(current, decideOnce(current, now, left, action));
      return changesBetween(text, current);
    } catch (again) {
      if (!(again instanceof EditError)) throw again;
      throw error;
    }
  }
}

/**
 * The reject of a split whose marker stands right after a replacement's closer at the start of its
 * line, where the replacement's new text ends in a blank line (an image given a size that parts its
 * paragraph, beside another person's split, format §3.5, #2005): taking the split's break out would
 * start the joined line with the closer, which a reader of the file takes, with the rest of the
 * line, for HTML. The closer goes to the end of that line instead, and the line's text into the
 * replacement's old text as well, which then holds what the original view reads after it: both views
 * are what rejecting the split alone gives. Undefined where the shape is not that one.
 */
function closerCarried(text: string, parsed: Parsed, split: MarkRange): TextChange[] | undefined {
  if (split.kind !== 'split' || split.segments.length !== 1) return undefined;
  const { open } = split.segments[0]!;
  const start = lineStart(text, open.from);
  const closer = /^([ \t>]*)<!--\/([a-z0-9]{4})-->$/.exec(text.slice(start, open.from));
  if (!closer) return undefined;
  const sub = parsed.marks.find((mark) => mark.id === closer[2] && mark.kind === 'sub');
  const segment = sub?.segments.length === 1 ? sub.segments[0]! : undefined;
  const close = segment?.close;
  if (!sub || !segment || close?.from !== start + closer[1]!.length) return undefined;
  if (!/\n[ \t>]*\r?\n[ \t>]*$/.test(text.slice(segment.content.from, close.from))) {
    return undefined;
  }
  const end = breakEnd(text, open.to, parsed.ledgerRange?.from);
  if (end === open.to) return undefined;
  const to = lineEnd(text, end);
  const rest = text.slice(end, to);
  if (rest.trim() === '' || rest.includes('<!--') || rest.includes('-->')) return undefined;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const opener = `<!--sub ${sub.id} ${encodePayload(`${sub.payload ?? ''}${rest}`, eol)}-->`;
  const ledger = workingLedger(parsed.ledger);
  delete ledger.marks[split.id];
  try {
    return commitEdit(
      text,
      [
        { from: segment.open.from, to: segment.open.to, insert: opener },
        { from: close.from, to, insert: `${rest}<!--/${sub.id}-->` },
      ],
      ledger,
      { parsed, removes: true, keeps: 'original' },
    );
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * The ids of the insertions and substitutions of a pandoc file whose text starts a key (`@fig-x`)
 * that a letter or a digit stands against in the view, with only markers between: pandoc reads a
 * key there in the file and none in the view (format §3.1, rule 9, #1088).
 */
function keysAgainstWord(text: string): Set<string> {
  const found = new Set<string>();
  const body = text.slice(0, parse(text).ledgerRange?.from ?? text.length);
  for (const run of body.matchAll(/[\p{L}\p{N}_]((?:<!--[^>]*-->)+)@\w/gu)) {
    for (const opener of run[1]!.matchAll(/<!--(?:ins|sub) (\w+)/g)) found.add(opener[1]!);
  }
  return found;
}

/**
 * A decision that brings a letter in front of the opener of a key (a deletion decided, a replacement's
 * old text given back) would leave the file reading a key that its view does not. The insertion that
 * starts the key is decided with it, as the unit that holds the two: no order of decisions leaves a
 * marker in front of a key with a letter against it (#1088).
 */
function widenForKeys(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  action: Action,
  changes: TextChange[],
): TextChange[] {
  if (!isPandoc() || changes.length === 0 || !text.includes('@')) return changes;
  const decided = new Set(marks.map((mark) => mark.id));
  const before = keysAgainstWord(text);
  for (let round = 0; round < 5; round++) {
    const bad = [...keysAgainstWord(applyChanges(text, changes))].filter(
      (id) => !before.has(id) && !decided.has(id),
    );
    if (bad.length === 0) return changes;
    for (const id of bad) decided.add(id);
    const more = [...decided].flatMap((id) => parsed.marks.filter((mark) => mark.id === id));
    changes = decideOnce(text, parsed, more, action);
  }
  return changes;
}

function decideOnce(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  action: Action,
): TextChange[] {
  // Rejecting every inserted column of a table whose original column is a pending deletion (#477).
  const bare =
    action === 'reject' && parsed.marks.some((mark) => mark.kind === 'del' && isColMark(mark))
      ? wholeTableDeleted(text, parsed, marks, (all) => decideTiers(text, parsed, all, 'reject'))
      : undefined;
  let changes = bare ?? decideTiers(text, parsed, marks, action);
  if (action !== 'accept' || changes.length === 0) return changes;
  changes = resyncCarriedMoves(text, parsed, marks, changes);
  if (!parsed.marks.some((mark) => isRowMove(mark) && mark.kind === 'ins')) return changes;
  return resyncMoves(text, changes);
}

/**
 * A decision that accepts a change in the copy of a carried move is a change of the copy, and the
 * copy goes back with it when the move is rejected (format §3.14, as a moved row's does, #475): the
 * kept copy is written again as the copy now reads with what is still pending in it rejected.
 */
function resyncCarriedMoves(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  changes: TextChange[],
): TextChange[] {
  const decided = new Set(marks.map((mark) => mark.id));
  // A move whose copy holds a mark that reaches out of it is decided as an insertion and a deletion,
  // but its kept copy is written again all the same: the mark may be decided first, and the move
  // carried after it, with the kept copy as the copy reads (#1463).
  const moves = carriedOf(text, parsed, true).filter(
    (move) => !move.members.some((mark) => decided.has(mark.id)),
  );
  if (moves.length === 0) return changes;
  const after = applyChanges(text, changes);
  const read = parse(after);
  const step = moves.flatMap((move) =>
    resyncCarried(after, read, move.insertion.id, move.deletion.id, move.head, move.tail),
  );
  if (step.length === 0) return changes;
  return spliceRepairs(
    text,
    changes,
    after,
    step.sort((a, b) => a.from - b.from),
  );
}

/**
 * A decision that accepts a change inside a row that a pending move wrote is a change of the row, and
 * the row goes back with it when the move is rejected (format §3.7, #475): the kept copy, which the
 * original view reads at the old place, is written again as the row now reads with its pending changes
 * rejected, so that the original view is what rejecting the move gives and every order of the decisions
 * reads alike.
 */
function resyncMoves(text: string, changes: TextChange[]): TextChange[] {
  const after = applyChanges(text, changes);
  const read = parse(after);
  const step: TextChange[] = [];
  for (const table of tablesOfText(after, read)) {
    table.rows.forEach((row, index) => {
      const copy = row.insertion;
      if (!copy || copy.entry.move === undefined || copy.payload !== 'row') return;
      const twin = table.deletions.find((d) => d.mark.id === copy.entry.move);
      const open = twin?.mark.segments[0]?.open;
      const payload = twin?.mark.payload;
      if (!twin || !open || payload === undefined) return;
      try {
        const moved = applyChanges(after, decide(after, read, [copy], 'accept'));
        const readMoved = parse(moved);
        const mine = tablesOfText(moved, readMoved).find((t) => t.from === table.from);
        const placed = mine?.rows[index];
        if (!placed) return;
        const prefix = /^(?:row|col)=\d+ ?/.exec(payload)?.[0] ?? '';
        const wanted = prefix + originalRowText(moved, readMoved, placed);
        if (wanted === payload) return;
        step.push({
          from: open.from,
          to: open.to,
          insert: `<!--del ${twin.mark.id} ${encodePayload(wanted)}-->`,
        });
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    });
  }
  if (step.length === 0) return changes;
  return spliceRepairs(
    text,
    changes,
    after,
    step.sort((a, b) => a.from - b.from),
  );
}

function decideTiers(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  action: Action,
): TextChange[] {
  // A carried move is decided after the other marks of the decision but for columns, moves of rows
  // and alignments, which come after it: the changes in its copy go back with the copy as they are
  // left (format §3.14).
  const carried = new Set(carriedOf(text, parsed).flatMap((move) => move.members.map((m) => m.id)));
  const isCarried = (mark: MarkRange) => carried.has(mark.id);
  const tiers = [
    marks.filter(
      (mark) => !isRowMove(mark) && !isColMark(mark) && !isAlignMark(mark) && !isCarried(mark),
    ),
    marks.filter(isCarried),
    marks.filter(isColMark),
    marks.filter(isRowMove),
    marks.filter(isAlignMark),
  ].filter((tier) => tier.length > 0);
  if (tiers.length <= 1) return decideNow(text, parsed, marks, action);
  let changes: TextChange[] = [];
  let current = text;
  let read = parsed;
  for (const tier of tiers) {
    const ids = new Set(tier.map((mark) => mark.id));
    const later = changes.length === 0 ? tier : read.marks.filter((mark) => ids.has(mark.id));
    const step = decideNow(current, read, later, action);
    changes = changes.length === 0 ? step : spliceRepairs(text, changes, current, step);
    current = applyChanges(current, step);
    read = parse(current);
  }
  return changes;
}

/** The text with every pending move of a row accepted, or undefined where one can't be. */
function movesAccepted(text: string, parsed: Parsed): string | undefined {
  const moves = parsed.marks.filter(isRowMove);
  if (moves.length === 0) return undefined;
  try {
    return applyChanges(text, decide(text, parsed, moves, 'accept'));
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * Throws when a decision lets the text of a row that a pending move writes be read otherwise once the
 * move is accepted. The view of the decision leaves a moved row out as the original view does, or in
 * its new place, and a mark inside the row can hold text that the decision cannot see (a substitution
 * in a format change holds the closing `**` of the format as its old text): the decision is checked
 * in the other order of the move too. (Format §3.7.)
 */
function assertMovesKept(
  text: string,
  parsed: Parsed,
  changes: readonly TextChange[],
  keeps: 'newest' | 'original' | 'both',
): void {
  const before = movesAccepted(text, parsed);
  if (before === undefined) return;
  const afterText = applyChanges(text, changes);
  const after = movesAccepted(afterText, parse(afterText));
  if (after === undefined) return;
  const view = keeps === 'newest' ? newestView : originalView;
  if (paragraphBreaks(view(after).text) !== paragraphBreaks(view(before).text)) {
    throw new EditError(
      `This decision would change the ${keeps} text of a row that is moved, because a marker that goes lets the text next to it be read otherwise. Decide the changes next to it first.`,
      'no-legal-placement',
    );
  }
}

function decideNow(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  action: Action,
  plainMoves?: true,
  /** Comments in an accepted replacement's old text as points, as before #1313: the try when one
   * kept on its text can't stand there. */
  points?: true,
): TextChange[] {
  if (marks.length === 0) return [];
  const comments = { ranges: points !== true, kept: false };
  const eol = eolOf(text, parsed.ledgerRange);
  const limit = parsed.ledgerRange?.from;
  const deletions = parsed.marks.flatMap((mark) => (mark.kind === 'del' ? mark.segments : []));
  const formats = marks.filter((mark) => mark.kind === 'fmt');
  const reader = formats.length > 0 ? formatReader(text, parsed) : undefined;
  const rowMarks = marks.filter(isRowMark);
  const colMarks = marks.filter(isColMark);
  const decidedIds = new Set(marks.map((mark) => mark.id));
  const travelling = new Set<string>();
  // A carried move that is rejected takes its copy back, with the marks in it (format §3.14).
  const ids = new Set(marks.map((mark) => mark.id));
  const carried =
    action === 'reject' && plainMoves !== true
      ? carriedOf(text, parsed).filter((move) => move.members.every((m) => ids.has(m.id)))
      : [];
  const carriedHalves = new Set(carried.flatMap((move) => [move.insertion.id, move.deletion.id]));
  // An insertion at the edge of a carried move's copy that is accepted, the move still pending, goes
  // on as the move's insertion: its text is the copy's (#1517).
  const edges =
    action === 'accept' && plainMoves !== true
      ? carriedOf(text, parsed).flatMap((move) =>
          move.members.some((m) => ids.has(m.id))
            ? []
            : move.edges.filter((edge) => ids.has(edge.id)).map((edge) => ({ move, edge })),
        )
      : [];
  const edgeIds = new Set(edges.map(({ edge }) => edge.id));
  const raw = marks
    .filter(
      (mark) =>
        !isRowMark(mark) &&
        !isColMark(mark) &&
        !carriedHalves.has(mark.id) &&
        !edgeIds.has(mark.id),
    )
    .flatMap((mark) =>
      decisionChanges(text, limit, deletions, mark, action, eol, reader, parsed, comments),
    );
  for (const { move, edge } of edges) pushAll(raw, acceptEdge(text, move, edge));
  for (const move of carried) {
    pushAll(raw, rejectCarried(text, move));
    for (const mark of move.inner) travelling.add(mark.id);
  }
  pushAll(raw, piecesJoined(text, parsed, marks));
  // Accepting the deletion of a pending split's whole break cancels the split (format §3.4, #1811):
  // it stands for nothing then, and its marker would take the next line break written after it for
  // its own.
  const joins = new Set(
    action === 'accept' ? marks.flatMap((mark) => (mark.kind === 'del' ? mark.segments : [])) : [],
  );
  if (joins.size > 0) {
    for (const split of parsed.marks) {
      if (split.kind !== 'split' || decidedIds.has(split.id)) continue;
      for (const { open } of split.segments) {
        const gone = deletedBreakOf(text, open, deletions);
        if (!gone || !joins.has(gone)) continue;
        raw.push({ from: open.from, to: open.to, insert: '' });
        decidedIds.add(split.id);
      }
    }
  }
  if (rowMarks.length > 0) {
    // The rows of a table are decided together, a move's two halves with each other.
    const wanted = new Set(rowMarks.map((mark) => mark.id));
    const found = new Set<string>();
    for (const table of tablesOfText(text, parsed)) {
      const here = rowMarkIds(table);
      const mine = new Set([...wanted].filter((id) => here.has(id)));
      if (mine.size === 0) continue;
      const done = decideRows(text, parsed, table, mine, action, eol);
      pushAll(raw, done.changes);
      for (const id of done.decided) {
        found.add(id);
        decidedIds.add(id);
      }
      for (const id of done.anchored) decidedIds.add(id);
      for (const id of done.travelling) travelling.add(id);
    }
    if (rowMarks.some((mark) => !found.has(mark.id))) {
      throw new EditError(NOT_SUPPORTED, 'not-supported');
    }
  }
  if (colMarks.length > 0) {
    // The columns of a table are decided together, a move's two halves with each other.
    const wanted = new Set(colMarks.map((mark) => mark.id));
    const found = new Set<string>();
    for (const table of tablesOfText(text, parsed)) {
      const here = colMarkIds(table);
      const mine = new Set([...wanted].filter((id) => here.has(id)));
      if (mine.size === 0) continue;
      const done = decideCols(text, parsed, table, mine, action);
      pushAll(raw, done.changes);
      for (const id of done.decided) {
        found.add(id);
        decidedIds.add(id);
      }
      for (const id of done.anchored) decidedIds.add(id);
      for (const id of done.travelling) travelling.add(id);
    }
    if (colMarks.some((mark) => !found.has(mark.id))) {
      throw new EditError(NOT_SUPPORTED, 'not-supported');
    }
  }
  let changes = keepAnnotations(outermost(raw), parsed, new Set([...decidedIds, ...travelling]));
  // Removing an annotation can empty another that held it, so go on until nothing is left to do.
  // Every round removes markers that were not removed before, so the markers are the most rounds.
  const markers = parsed.marks.reduce((sum, mark) => sum + 2 * mark.segments.length, 0);
  for (let round = 0; ; round++) {
    const extra = emptiedAnnotations(text, changes, parsed);
    if (extra.length === 0) break;
    if (round > markers) throw new EditError(UNFINISHED, 'no-legal-placement');
    changes = [...changes, ...extra].sort((a, b) => a.from - b.from || a.to - b.to);
  }
  if (reader) {
    const segments = formats.flatMap((mark) => mark.segments);
    changes = [...changes, ...underscoreRewrites(reader, segments, changes)];
    changes.sort((a, b) => a.from - b.from || a.to - b.to);
  }
  const ledger = workingLedger(parsed.ledger);
  for (const id of decidedIds) delete ledger.marks[id];
  // A highlight is no change: neither view is different once it is dismissed.
  const keeps = marks.every(isAnnotation) ? 'both' : action === 'accept' ? 'newest' : 'original';
  // The alignment changes that this decision leaves pending are read after it: a column that comes back carries the
  // mark of the change to the end of the cell that is the header's last, where a backtick or the half of a comment
  // in the column that returns and another in the table could pair across the cells and hide it. The mark is written
  // again by the decision, which `commitEdit` takes for a removal and does not look at, and its entry would be lost
  // with it, and nothing said.
  const pointed = parsed.marks.filter((mark) => isAlignPoint(mark) && !decidedIds.has(mark.id));
  try {
    const done = commitEdit(text, changes, ledger, {
      parsed,
      removes: true,
      keeps,
      ...(pointed.length > 0
        ? {
            verify: (_after: string, read: Parsed) => {
              if (pointed.some((mark) => !read.marks.some((other) => other.id === mark.id))) {
                throw hiddenError(true);
              }
            },
          }
        : {}),
    });
    if (keeps !== 'both' && !marks.some((mark) => isRowMove(mark) || isColMark(mark))) {
      assertMovesKept(text, parsed, done, keeps);
    }
    if (action === 'reject') assertStackedAlone(text, parsed, formats, done);
    return done;
  } catch (error) {
    // A comment kept on its text in the new text where it can't stand: as a point comment.
    if (error instanceof EditError && comments.kept) {
      return decideNow(text, parsed, marks, action, plainMoves, true);
    }
    // A copy that can't go back as it is (its marks would stand where they can't, or the original
    // view would read otherwise) is rejected as an insertion and a deletion are.
    if (error instanceof EditError && carried.length > 0) {
      return decideNow(text, parsed, marks, action, true);
    }
    // The ledger would be code: the decision would leave a fence open to the end of the file.
    if (error instanceof EditError && error.code === 'unclosed-end') {
      throw new EditError(FENCE_LEFT_OPEN, 'no-legal-placement');
    }
    throw error;
  }
}

/**
 * Throws where rejecting a block's type change, with another person's opener right after its own
 * (`stackedUndo`), leaves that opener, or any marker, at the start of a line that has other text
 * (format §3.2): the reject stands only where the file it writes has the opener alone on its line,
 * before the block, as a mark that starts a block is written (§3.3, #2563).
 */
function assertStackedAlone(
  text: string,
  parsed: Parsed,
  formats: readonly MarkRange[],
  done: readonly TextChange[],
): void {
  const heads = formats.flatMap((mark) =>
    mark.segments.filter((segment) => stackedUndo(text, segment, opsOf(mark, segment))),
  );
  if (heads.length === 0) return;
  const body = done.filter((change) => change.from < (parsed.ledgerRange?.from ?? text.length));
  if (!markersAlone(applyChanges(text, [...done]), body)) {
    throw new EditError(STACKED, 'no-legal-placement');
  }
}

/** Whether each line of `text` that the changes of the body wrote into, and whose text after its
 * container prefix starts with a marker, holds markers alone: no text after them (§3.3). */
function markersAlone(text: string, changes: readonly TextChange[]): boolean {
  let shift = 0;
  for (const change of changes.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    const from = change.from + shift;
    const to = from + change.insert.length;
    shift += change.insert.length - (change.to - change.from);
    for (let at = lineStart(text, from); at <= to && at < text.length;) {
      const end = text.indexOf('\n', at);
      const line = text.slice(at, end === -1 ? text.length : end);
      const rest = line.replace(/^(?:[ \t]*>)*[ \t]*/, '');
      if (rest.startsWith('<!--') && rest.replace(/<!--[\s\S]*?-->/g, '').trim() !== '') {
        return false;
      }
      if (end === -1) break;
      at = end + 1;
    }
  }
  return true;
}

/**
 * Decides a mark that the old text of a replacement holds (format §3.12): the old text is a file of
 * its own for the length of the decision, so that the mark is decided there by the code that decides
 * it in a file, and is refused when it would be refused there. The decided old text is written
 * again, encoded, in the opener of the replacement; the new text is not touched, and nor is the
 * newest view. Rejecting the replacement afterwards gives what deciding the mark in the file before
 * the edit would have left.
 */
function decideInPayload(
  text: string,
  parsed: Parsed,
  found: PayloadFound,
  action: Action,
): TextChange[] {
  const { mark, chain } = found;
  const leaf = chain.at(-1);
  const top = chain[0];
  if (!leaf || !top)
    throw new EditError(`There is no change with the id ${mark.id}.`, 'unknown-id');
  // The payload is a file of its own, with the prefix its first line has in the file (`> `, `- `),
  // and with the entries of the marks it holds.
  const prefix = prefixesOf(text, parsed, chain).at(-1) ?? '';
  const proxy = payloadFile(prefix + leaf.text, ledgerForSite(parsed, leaf));
  // An old text that ends inside a comment or a fence that it never closes takes the ledger into it.
  if (!intact(proxy, prefix + leaf.text)) {
    throw new EditError(
      'This change is inside a code block or comment that never closes. Close it first.',
      'no-legal-placement',
    );
  }
  const read = parse(proxy);
  const inside = markToDecide(read, mark.id);
  const changes = decide(proxy, read, [inside], action);
  const made = applyChanges(proxy, changes);
  let written = payloadOfFile(made, parse(made));
  if (!written.startsWith(prefix)) throw new EditError(UNFINISHED, 'no-legal-placement');
  written = written.slice(prefix.length);
  // The decided text goes back into the opener that holds it, one payload at a time, inward out.
  const change = rewrittenPayload(parsed, chain, written);
  if (!change) throw new EditError(UNFINISHED, 'no-legal-placement');
  const keeps = inside.kind === 'hl' ? 'both' : action === 'accept' ? 'newest' : 'original';
  return commitEdit(text, [change], workingLedger(parsed.ledger), {
    parsed,
    removes: true,
    keeps,
  });
}

/** The mark with this id in the body, or one the old text of a replacement holds: decided in the
 * body, or in that old text. */
function decideById(text: string, parsed: Parsed, id: string, action: Action): TextChange[] {
  if (!parsed.marks.some((mark) => mark.id === id)) {
    const found = findInPayload(parsed, id);
    if (found) {
      if (found.mark.kind === 'cmt') markToDecide({ ...parsed, marks: [found.mark] }, id);
      return decideInPayload(text, parsed, found, action);
    }
  }
  const mark = markToDecide(parsed, id);
  return decide(text, parsed, lineBreakPair(text, parsed, mark) ?? [mark], action);
}

/**
 * The pair that a deletion at a line's text start in front of another person's closer is written
 * as (#2472, format §3.4): one author's deletion whose old text starts with a line break, and a
 * split of the same group right after the closers that follow it. Decided alone, either half
 * leaves a line that reads as neither its old text nor its new, so deciding either decides both,
 * as a move's halves are. Undefined for any other mark, and for a pair whose halves have different
 * authors or whose group holds anything else.
 */
function lineBreakPair(text: string, parsed: Parsed, mark: MarkRange): MarkRange[] | undefined {
  const group = mark.entry.group;
  if (group === undefined) return undefined;
  const marks = parsed.marks.filter((other) => other.entry.group === group);
  const marksLine = splitAtMarksLinePair(text, marks);
  if (marksLine) return marks.includes(mark) ? marksLine : undefined;
  if (mark.kind !== 'del' && mark.kind !== 'split') return undefined;
  const del = marks.find((other) => other.kind === 'del');
  const split = marks.find((other) => other.kind === 'split');
  if (marks.length !== 2 || !del || !split || del.entry.by !== split.entry.by) return undefined;
  const [deleted] = del.segments;
  const [broken] = split.segments;
  if (del.segments.length !== 1 || split.segments.length !== 1 || !deleted || !broken) {
    return undefined;
  }
  if (!/^\r?\n/.test(del.payload ?? '')) return undefined;
  const between = text.slice(deleted.close?.to ?? deleted.open.to, broken.open.from);
  if (!/^(?:[ \t]|<!--\/[a-z0-9]{4}-->)*$/.test(between)) return undefined;
  return [del, split];
}

/**
 * The pair that a paragraph typed under an empty item in a quote is written as (#2526, format
 * §3.4): one author's insertion and a split of the same group whose opener stands right after the
 * insertion's, at the end of a line of quote marks only. Decided alone, the split would leave the
 * opener alone on its line, or at the start of the text's line, so deciding either decides both.
 * Undefined for any other group.
 */
function splitAtMarksLinePair(text: string, marks: readonly MarkRange[]): MarkRange[] | undefined {
  const ins = marks.find((other) => other.kind === 'ins');
  const split = marks.find((other) => other.kind === 'split');
  if (marks.length !== 2 || !ins || !split || ins.entry.by !== split.entry.by) return undefined;
  if (ins.segments.length !== 1 || split.segments.length !== 1) return undefined;
  const open = ins.segments[0]!.open;
  if (split.segments[0]!.open.from !== open.to) return undefined;
  const lineStart = text.lastIndexOf('\n', open.from - 1) + 1;
  if (!/^(?: {0,3}>[ \t]?)+$/.test(text.slice(lineStart, open.from))) return undefined;
  return [ins, split];
}

/**
 * Accepts a change: the markers go and the new text stays, so a deleted text is gone for good. An
 * insertion that holds other people's changes leaves them pending. A highlight is dismissed.
 *
 * Decides the one mark `id` names, or both halves of the pair a deletion at a line's text start in
 * front of another person's closer is written as (#2472). A decision by id that format §5.4 means
 * takes the mark's whole suggestion: pass `suggestionOf(parse(text), id)` to `acceptMarks`, as the
 * command line does.
 *
 * @throws EditError when there is no such change, when it is a comment, when its kind is not decided
 *   yet (`not supported in v0.1`), or when the ledger can't be read.
 */
export function accept(text: string, id: string, dialect?: MarkdownDialect): TextChange[] {
  return withDialect(dialect, () => decideById(text, parse(text), id, 'accept'));
}

/**
 * Rejects a change: an insertion goes with everything inside it, a deletion's text comes back as
 * plain text, a substitution gives the old text back and a format change undoes its operations. A
 * comment on text that goes becomes a point comment where the text was.
 *
 * Decides the one mark `id` names; for its whole suggestion, as `accept` says, use `rejectMarks`.
 *
 * @throws EditError as `accept` does, and when the text of a format change no longer has the
 *   formatting that rejecting takes away (`no-legal-placement`).
 */
export function reject(text: string, id: string, dialect?: MarkdownDialect): TextChange[] {
  return withDialect(dialect, () => decideById(text, parse(text), id, 'reject'));
}

/**
 * Decides several marks in one list of changes, all or none: the first one that can't be decided
 * is thrown for, and nothing is written.
 */
function marksToDecide(parsed: Parsed, ids: readonly string[]): MarkRange[] {
  return ids.map((id) => markToDecide(parsed, id));
}

/**
 * Accepts the marks `ids` as one decision, as for a suggestion that is several marks. The result
 * is the same as accepting each, but the text is changed once.
 *
 * @throws EditError as `accept` does for any one of them, and then nothing is decided.
 */
export function acceptMarks(
  text: string,
  ids: readonly string[],
  dialect?: MarkdownDialect,
): TextChange[] {
  return withDialect(dialect, () => {
    const parsed = parse(text);
    return decide(text, parsed, marksToDecide(parsed, ids), 'accept');
  });
}

/**
 * Rejects the marks `ids` as one decision. See `acceptMarks`. A format change among them that
 * can't be rejected is an error here, where `rejectAll` leaves it pending.
 *
 * @throws EditError as `reject` does for any one of them, and then nothing is decided.
 */
export function rejectMarks(
  text: string,
  ids: readonly string[],
  dialect?: MarkdownDialect,
): TextChange[] {
  return withDialect(dialect, () => rejectMarksIn(text, ids));
}

function rejectMarksIn(text: string, ids: readonly string[]): TextChange[] {
  const parsed = parse(text);
  const marks = marksToDecide(parsed, ids);
  for (const mark of marks) {
    if (!canReject(parsed, mark)) {
      throw new EditError('A format change here can only be accepted.', 'no-legal-placement');
    }
  }
  const changes = rejectTogether(text, parsed, marks);
  // A format change that `rejectTogether` could not undo stays pending, and that is not all.
  const left = new Set(parse(applyChanges(text, changes)).marks.map((mark) => mark.id));
  if (ids.some((id) => left.has(id))) {
    throw new EditError('A format change here can only be accepted.', 'no-legal-placement');
  }
  return changes;
}

function selected(parsed: Parsed, filter?: (mark: MarkRange) => boolean): MarkRange[] {
  // A row mark that is in no table (a text merge can leave one) is left pending.
  const inTable = new Set<string>();
  if (parsed.marks.some((mark) => isRowMark(mark) || isColMark(mark))) {
    for (const table of tablesOfText(parsed.text, parsed)) {
      for (const id of rowMarkIds(table)) inTable.add(id);
      for (const id of colMarkIds(table)) inTable.add(id);
    }
  }
  return parsed.marks.filter(
    (mark) =>
      isChange(mark) &&
      (!(isRowMark(mark) || isColMark(mark)) || inTable.has(mark.id)) &&
      (!filter || filter(mark)),
  );
}

/** Where a mark is: from its first opener to the end of its last segment. */
function extentOf(mark: MarkRange): Range {
  return {
    from: minOf(mark.segments.map((segment) => segment.open.from)),
    to: maxOf(mark.segments.map((segment) => (segment.close ?? segment.content).to)),
  };
}

/**
 * The changes `acceptAll` would decide that `range` touches, with the other marks of their
 * suggestions (marks of one `group` are decided together), or all of them without a range. A
 * range touches a change when it has some of its text (a caret or an edge alone does not). A
 * deleted row or column, which is kept below its table, and an inserted column, which stands in
 * the header, are touched by a range that touches the table, deletions included; an inserted
 * row, by one that touches the row.
 */
export function changesIn(parsed: Parsed, range?: Range): MarkRange[] {
  const all = selected(parsed);
  if (!range) return all;
  const extents = new Map<string, Range>();
  if (all.some((mark) => isRowMark(mark) || isColMark(mark))) {
    for (const table of tablesOfText(parsed.text, parsed)) {
      const whole = {
        from: table.from,
        to: Math.max(table.to, maxOf(table.deletions.map(({ mark }) => extentOf(mark).to))),
      };
      for (const id of rowMarkIds(table)) extents.set(id, whole);
      for (const id of colMarkIds(table)) extents.set(id, whole);
      for (const row of table.rows) if (row.insertion) extents.set(row.insertion.id, row);
    }
  }
  const touched = all.filter((mark) => {
    const { from, to } = extents.get(mark.id) ?? extentOf(mark);
    return range.from < to && from < range.to;
  });
  const groups = new Set(touched.flatMap((mark) => (mark.entry.group ? [mark.entry.group] : [])));
  const ids = new Set(touched.map((mark) => mark.id));
  return all.filter((mark) => ids.has(mark.id) || groups.has(mark.entry.group ?? ''));
}

/**
 * Rejects `marks` in one list of changes: format changes after the others, because rejecting a
 * deletion can bring back the syntax that a format change undoes. A format change that can't be
 * rejected, as when the changes inside it are not among `marks`, stays pending, and does not stop
 * the others.
 */
function rejectTogether(text: string, parsed: Parsed, marks: readonly MarkRange[]): TextChange[] {
  const isFormat = (mark: MarkRange) => mark.kind === 'fmt';
  const formats = new Set(marks.filter(isFormat).map((mark) => mark.id));
  if (formats.size === 0) return decide(text, parsed, marks, 'reject');
  const others = marks.filter((mark) => !isFormat(mark));
  let changes = decide(text, parsed, others, 'reject');
  let current = applyChanges(text, changes);
  let read = parse(current);
  const reader = formatReader(current, read);
  const left = read.marks.filter(
    (mark) => formats.has(mark.id) && rejectionWorks(reader, mark, true),
  );
  try {
    return spliceRepairs(text, changes, current, decide(current, read, left, 'reject'));
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
  // One of them has no form to leave behind. The others are decided one by one.
  for (const { id } of left) {
    try {
      const mark = read.marks.find((candidate) => candidate.id === id);
      const step = mark ? decide(current, read, [mark], 'reject') : [];
      changes = spliceRepairs(text, changes, current, step);
      current = applyChanges(current, step);
      read = parse(current);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  return changes;
}

/**
 * Accepts every tracked change that passes `filter` (all by default), as one list of changes.
 * Highlights, comments and what v0.1 does not decide stay. Nothing is written when there is
 * nothing to accept.
 *
 * @throws EditError when the ledger can't be read.
 */
export function acceptAll(
  text: string,
  filter?: (mark: MarkRange) => boolean,
  dialect?: MarkdownDialect,
): TextChange[] {
  return withDialect(dialect, () => {
    const parsed = parse(text);
    return decide(text, parsed, selected(parsed, filter), 'accept');
  });
}

/** Rejects every tracked change that passes `filter` (all by default). See `acceptAll`. A format
 * change that can't be undone stays pending. */
export function rejectAll(
  text: string,
  filter?: (mark: MarkRange) => boolean,
  dialect?: MarkdownDialect,
): TextChange[] {
  return withDialect(dialect, () => rejectAllIn(text, filter));
}

function rejectAllIn(text: string, filter?: (mark: MarkRange) => boolean): TextChange[] {
  const parsed = parse(text);
  const marks = selected(parsed, filter);
  let changes = rejectTogether(text, parsed, marks);
  if (parsed.payloads.length === 0) return changes;
  // The marks in the old text of a replacement that is rejected are pending again, and are
  // rejected with it: nothing is left pending but what the filter keeps (format §3.12).
  const wanted = new Set(marks.flatMap((mark) => payloadIdsOf(parsed, mark)));
  // Marks that were text in a payload too deep to read come back as marks, and go with it.
  for (const id of deepIds(marks)) wanted.add(id);
  let current = applyChanges(text, changes);
  for (let round = 0; wanted.size > 0 && round <= wanted.size; round++) {
    const read = parse(current);
    const again = selected(read, filter).filter((mark) => wanted.has(mark.id));
    if (again.length === 0) break;
    const step = rejectTogether(current, read, again);
    changes = spliceRepairs(text, changes, current, step);
    current = applyChanges(current, step);
  }
  return changes;
}
