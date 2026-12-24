// Editing with Track Changes off (format §3.10). An edit that is not tracked is an edit of the text
// itself, as a direct edit is in Word: the newest and the original text both change as it says, and
// nothing it types becomes part of a pending change.
//
// - Typed text goes outside an insertion or a substitution at whose edge it is typed: before its
//   opener, after its closer. Typed in the middle of one's new text, it splits the mark: the part
//   after it is a mark of its own, with a new id and a copy of the ledger entry. A comment or a
//   highlight takes text typed at the end of its range, not at its start (format §4).
// - Deleted text is gone for good, with what was pending about it: a mark that has no text left
//   goes, with its ledger entry, and a pending deletion in the deleted text goes with its old text.
//   A substitution keeps what is left of it, and a comment keeps a point where its text was.
//
// What has no legal form is refused. The result is checked against the plain edit of both views,
// and an edit that would come out otherwise is refused too, so the file is never damaged.

import { isPandoc, withDialect } from './dialect.ts';
import type { MarkdownDialect } from './dialect.ts';
import { wholeCharacters } from './characters.ts';
import {
  CONTAINER_PREFIX,
  breakEnd,
  lineEnd,
  lineStart,
  openerRange,
  siblingAfter,
} from './blocks.ts';
import { applyChanges } from './changes.ts';
import { besideOpenerRun, withoutFenceStarts } from './div-ends.ts';
import { markedDefinitionLines, onDefinitionLines } from './definitions.ts';
import { openerPastNewItem } from './opener-nested.ts';
import { itemStartSpaces, startsItemAtCarrier } from './item-spaces.ts';
import { accept, changesIn, reject } from './decide.ts';
import { encodePayload } from './payload.ts';
import { readLine } from './table.ts';
import { breakComesToDepend, pairWords } from './break-reach.ts';
import {
  KIND_WORDS,
  assertNoMarkup,
  commitEdit,
  eolOf,
  escapedMarkerAt,
  escapedMarkers,
  inEol,
  markerRanges,
  nameOf,
  snapOut,
  workingLedger,
} from './edit-support.ts';
import type { MarkerRange } from './edit-support.ts';

export { nameOf } from './edit-support.ts';
import { EditError } from './errors.ts';
import { GRID_BREAK, changesNothing, gridEdits, gridsStand } from './grid-table.ts';
import { idsIn, newId } from './ids.ts';
import { ANY_HTML, markersInIndentedCode, readsAlike } from './indented-code.ts';
import { DELIMITER_ROW, inspectPlace } from './inline.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import { assertPointsRead } from './align-point.ts';
import { assertPointHolds } from './table-align.ts';
import { editMoveCopy } from './table-move-edit.ts';
import {
  cellEdits,
  checkTableEdits,
  inMovedCol,
  movedCopyAt,
  outerPipeWrites,
  throughPipes,
} from './table-rules.ts';
import type { MarkEntry, MarkRange, Parsed, Person, Range, Segment, TextChange } from './types.ts';
import { newestView, originalChanges, originalViewOfText } from './views.ts';
import { atDelimiter, micromarkText, readsOtherAsIs, readsOtherMicromark } from './widen.ts';
import { editsItemOpenerList } from './placement.ts';
import { unitsOf } from './widen-units.ts';
import { wrappedLineStart } from './wrapped-line.ts';
import { maxOf, minOf } from './many.ts';

/**
 * What an untracked edit needs besides the text: the random bytes of the ids of the marks that it
 * splits (format §2.3), and who is editing, which a refusal names ("your insertion") but no change
 * records. An `EditContext` will do.
 */
export interface UntrackedContext {
  random?: (n: number) => Uint8Array;
  author?: Person;
  /** The dialect of the file (§9.1), from its name; GitHub's when absent. */
  dialect?: MarkdownDialect;
}

/** The message of an edit that would come out other than the plain edit of the text, which the
 * last check refuses. */
export const UNTRACKED_SELF_CHECK =
  "This edit can't be made with Track Changes off without changing other text, or the changes and comments the file keeps. Turn on Track Changes, or accept or reject any changes next to it first.";

const HIDES =
  'This edit would turn the changes after it into code or an HTML comment, where they would no longer be read. Accept or reject them first, or edit the source in Plain.';

/** The error of an edit at a delimiter that another person's pending change leaves reading otherwise
 * than the newest view (#265): the editor asks to accept those changes, then makes the edit (design
 * §3.4); a caller that can't ask has nothing to offer but the words. */
export const ACCEPT_FIRST =
  "This edit can't be made with Track Changes off without accepting the pending changes next to it, which would make the file read otherwise than it does now. Accept or reject them first, or turn on Track Changes.";

/** The way around a refusal next to a mark: decide it, or for a comment, which has nothing to
 * decide, work on the source. */
const wayAround = (mark: MarkRange | undefined) =>
  mark?.kind === 'cmt'
    ? 'Turn on Track Changes, or edit the source in Plain.'
    : 'Accept or reject it first, or turn on Track Changes.';

/** A stretch of the file: text, or a marker (an opener with its carrier), or the ledger. */
interface Item extends Range {
  marker?: MarkerRange;
  /** The edit takes it away. */
  removed: boolean;
  /** The marker the edit writes in its place; the carrier of an opener stays. */
  rewrite?: string;
}

/** A segment of a mark, with the items of its markers. */
interface Seg {
  mark: MarkRange;
  segment: Segment;
  open: Item;
  close?: Item;
}

/** The file as items, in order, with text cut at `cuts`. */
function itemsOf(text: string, markers: readonly MarkerRange[], cuts: readonly number[]): Item[] {
  const items: Item[] = [];
  let at = 0;
  const addText = (end: number) => {
    const points = cuts.filter((cut) => cut > at && cut < end).toSorted((a, b) => a - b);
    for (const point of [...points, end]) {
      if (point > at) items.push({ from: at, to: point, removed: false });
      at = Math.max(at, point);
    }
  };
  for (const marker of markers) {
    if (marker.from < at) {
      throw new EditError(
        "The changes here overlap in a way that Redlines can't edit around. Accept or reject them first.",
        'no-legal-placement',
      );
    }
    addText(marker.from);
    items.push({ from: marker.from, to: marker.to, marker, removed: false });
    at = marker.to;
  }
  addText(text.length);
  return items;
}

/** Pending text that typed text never joins: an insertion or a substitution with a closer. */
const isContainerKind = (mark: MarkRange) => mark.kind === 'ins' || mark.kind === 'sub';

/** A marker that draws nothing, so that the caret looks the same on either side of it: a closer, or
 * an opener with no old text and no carrier. Deleted text, the old text of a substitution, a split
 * and the marks of a table draw something or stand for something there. */
function isBlank(marker: MarkerRange, oldTextGone = false): boolean {
  const { mark, segment } = marker;
  if (marker.role === 'ledger' || !mark || !segment) return false;
  if (marker.role === 'close') return true;
  if (segment.carrier) return false;
  switch (mark.kind) {
    case 'cmt':
    case 'hl':
    case 'fmt':
      return true;
    case 'ins':
      return segment.close !== undefined;
    case 'sub':
      return oldTextGone || !segment.payload;
    default:
      return false;
  }
}

/**
 * Which side of a hidden marker of a comment's or a highlight's range text typed beside it goes on
 * (format §4), or undefined for any other marker. Text goes in front of the marker, so that a range
 * takes text typed at its end and not at its start. A line break is not text of a range, and no
 * marker may start a line (format §3.2): text that starts with a line break goes after a closer, so
 * that the closer ends its line; text that ends with one, as Enter's does, after the bullet of the
 * next item if Enter writes one, goes after a closer and after an opener too, which would otherwise
 * start the new line, and after a point comment for the same reason. The opener of a range of
 * whole blocks stands on a line of its own, which a line break leaves as it is. An opener that ends
 * its line, a range that starts with the line break, has no text after it to start the new line:
 * Enter goes in front of it, the new item outside the range, and the opener follows the new item's
 * bullet (#1570). `rest` is the text right after the marker.
 */
function rangeSide(marker: MarkerRange, typed: string, rest = ''): 'before' | 'after' | undefined {
  const { mark, segment, role } = marker;
  if ((mark?.kind !== 'cmt' && mark?.kind !== 'hl') || !segment || typed === '') return undefined;
  const starts = /^(?:[ \t]*|\\)\r?\n/.test(typed);
  const lastLine = typed.slice(typed.lastIndexOf('\n') + 1);
  const ends =
    typed.includes('\n') && (CONTAINER_PREFIX.test(lastLine) || /^#{1,6}[ \t]+$/.test(lastLine));
  if (!segment.close) return ends && !segment.carrier ? 'after' : undefined;
  if (role === 'close') return starts || ends ? 'after' : 'before';
  if (segment.carrier) return starts || ends ? undefined : 'before';
  if (ends && siblingAfter(rest, lastLine)) return 'before';
  return ends ? 'after' : 'before';
}

/**
 * Where text typed at `position` of the parsed text goes among the hidden markers of comment and
 * highlight ranges there, whichever side of them `position` is on (format §4, `rangeSide`): in a
 * range at its end, in front of it at its start, and a line break past them. An untracked edit puts
 * typed text there itself; for a tracked edit, which side of hidden markers text lands on is the
 * caller's choice, and this is the choice the format asks for.
 */
export function rangeEdge(parsed: Parsed, position: number, typed: string): number {
  const markers = markerRanges(parsed);
  let at = position;
  // Each step crosses a marker, and none is crossed back.
  for (let step = 0; step <= markers.length; step++) {
    const rest = (m: MarkerRange) => parsed.text.slice(m.to, m.to + 400);
    const after = markers.find((m) => m.from === at && rangeSide(m, typed, rest(m)) === 'after');
    const before = after
      ? undefined
      : markers.find((m) => m.to === at && rangeSide(m, typed, rest(m)) === 'before');
    if (!after && !before) break;
    at = after ? after.to : before!.from;
  }
  return at;
}

/** A marker that a pending change needs where it is: it keeps an insertion that holds it from
 * being empty. Comments, highlights and format changes are about text, and hold none of their own. */
function isChange(item: Item): boolean {
  const kind = item.marker?.mark?.kind;
  return kind === 'ins' || kind === 'sub' || kind === 'del' || kind === 'split';
}

/** The changes, sorted, as `applyChanges` takes them. */
const sorted = (changes: TextChange[]) =>
  changes.toSorted((a, b) => a.from - b.from || a.to - b.to);

/** Sorted changes with those that touch made one. */
function joined(changes: readonly TextChange[]): TextChange[] {
  const result: TextChange[] = [];
  for (const change of changes) {
    const last = result.at(-1);
    if (last && last.to === change.from) {
      result[result.length - 1] = {
        from: last.from,
        to: change.to,
        insert: last.insert + change.insert,
      };
    } else result.push({ ...change });
  }
  return result;
}

/** The text with blank lines and line endings as Markdown reads them: a carrier may take in the blank
 * lines next to it (format §3.3), and blank lines at either end of the text are no block. */
const loose = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n(?:[ \t]*\n)+[ \t]*/g, '\n\n')
    .trim();

/**
 * What the original text keeps of `text` after `[from, to)` is deleted with Track Changes off: the
 * text that both views have, outside the range, and the old text of the deletions and substitutions
 * whose opener is outside it.
 */
function originalKept(text: string, parsed: Parsed, from: number, to: number): string {
  let result = '';
  let at = 0;
  const keep = (a: number, b: number) => {
    if (from === to || b <= from || a >= to) result += text.slice(a, b);
    else result += text.slice(a, Math.max(a, from)) + text.slice(Math.min(b, to), b);
  };
  for (const change of originalChanges(text, parsed)) {
    keep(at, change.from);
    const { opener } = change;
    const deleted = opener !== undefined && from < to && from <= opener.from && opener.to <= to;
    if (!deleted) result += change.insert;
    at = change.to;
  }
  keep(at, text.length);
  return result;
}

/** How many marks of a parse have nothing between their markers, and how many splits have no
 * break: what no edit should leave, as a carrier can take in the text of a mark (format §3.3). */
function emptyCount(parsed: Parsed): number {
  const limit = parsed.ledgerRange?.from;
  let count = 0;
  for (const { kind, segments } of parsed.marks) {
    for (const segment of segments) {
      const start = segment.carrier?.to ?? segment.content.from;
      if (segment.close && kind !== 'cmt' && start === segment.content.to) count++;
      if (kind === 'split' && breakEnd(parsed.text, segment.open.to, limit) === segment.open.to) {
        count++;
      }
    }
  }
  return count;
}

/** How many warnings of each code a parse has. */
function warningCounts(parsed: Parsed): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { code } of parsed.warnings) counts.set(code, (counts.get(code) ?? 0) + 1);
  return counts;
}

/**
 * Throws when the edit leaves a marker read otherwise than it was (`text` and `parsed` are the file before
 * the edit, `body` and `read` after it): an alignment change at the end of its cell, which the text typed in
 * front of it can make Markdown read otherwise (`assertPointsRead`), or any marker right after an
 * unescaped backslash that the edit wrote or left, which escapes it (format §3.1), as with Track Changes on.
 * These are checked outside the edit's own checks, whose refusals are put in other words.
 */
function markersStayRead(
  text: string,
  parsed: Parsed,
  body: string,
  read: Parsed,
  changes: readonly TextChange[],
  author: Person | undefined,
): void {
  assertPointsRead(text, parsed, body, read, changes);
  if (escapedMarkers(body, read) <= escapedMarkers(text, parsed)) return;
  const at = escapedMarkerAt(body, read) ?? -1;
  const mark = markerRanges(read).find((m) => m.from === at && m.mark)?.mark;
  const name = mark ? nameOf(read, mark, author) : 'a change';
  throw new EditError(
    `A backslash can't stand right in front of the marker of ${name} while Track Changes is off: other Markdown readers would show the marker as text. Decide ${name} first, or turn on Track Changes.`,
    'no-legal-placement',
  );
}

/**
 * Throws when the changes do not make the edit (format §3.10): the newest text is the plain edit of
 * the newest text; the original text loses what the edit deleted of the text both views had and the
 * old text whose marker it deleted, and has the typed text where it was typed; and the file has no
 * warning more than it had.
 */
function selfCheck(
  text: string,
  parsed: Parsed,
  edit: { from: number; to: number; typed: string },
  changes: readonly TextChange[],
): void {
  const fail = () => {
    throw new EditError(UNTRACKED_SELF_CHECK, 'no-legal-placement');
  };
  const after = applyChanges(text, changes);
  const before = newestView(text);
  const start = before.map.fromSource(edit.from);
  const end = before.map.fromSource(edit.to);
  const expected = applyChanges(before.text, [{ from: start, to: end, insert: edit.typed }]);
  const newest = newestView(after);
  if (loose(newest.text) !== loose(expected)) fail();
  const original = originalViewOfText(after);
  let rest = original.text;
  if (edit.typed !== '') {
    // The typed text is plain: both views have it, where it was typed.
    const at = newest.map.toSource(start, 1);
    if (!after.startsWith(edit.typed, at)) fail();
    const k = original.map.fromSource(at);
    if (rest.slice(k, k + edit.typed.length) !== edit.typed) fail();
    rest = rest.slice(0, k) + rest.slice(k + edit.typed.length);
  }
  if (loose(rest) !== loose(originalKept(text, parsed, edit.from, edit.to))) fail();
  const read = parse(after);
  const had = warningCounts(parsed);
  for (const [code, count] of warningCounts(read)) {
    if (count > (had.get(code) ?? 0)) fail();
  }
  if (emptyCount(read) > emptyCount(parsed)) fail();
}

/**
 * The plain edit, as the one change, when it is away from every mark: no marker, carrier or
 * ledger stands on the lines it touches, no new text of an insertion or a substitution and no
 * break of a split reaches them, and the file reads the same marks the same way after it, with no
 * warning more (a backtick typed elsewhere can turn markers into code). Such an edit changes both
 * views as it says, and nothing else. Undefined for any other edit, which `untrackedEdit` works
 * out; this only saves that work, which most edits don't need.
 */
function awayFromMarks(
  text: string,
  parsed: Parsed,
  markers: readonly MarkerRange[],
  edit: TextChange,
): TextChange[] | undefined {
  const start = lineStart(text, edit.from);
  const end = lineEnd(text, edit.to);
  const touches = (range: Range) => range.from <= end && start <= range.to;
  // A cell of a moved column is not where the original has it (format §3.7).
  if (inMovedCol(text, edit, parsed)) return undefined;
  // The ledger, which starts at the end of the body's last line, only when the edit reaches into it.
  const ledger = parsed.ledgerRange;
  if (ledger && edit.from < ledger.to && ledger.from < edit.to) return undefined;
  if (markers.some((marker) => marker.role !== 'ledger' && touches(marker))) return undefined;
  // A div's fence line in a pandoc file, as it was or as typed: an edit can make it text or a fence,
  // and an opener alone on the line under it then goes on a paragraph or leaves one (format §9.4,
  // #2268). The whole check reads it.
  if (onFenceLine(text, edit)) return undefined;
  // An opener that starts an item's text with text after it on its line (an old form) opens an HTML
  // block: the placement puts it right (#1974), so an edit in its list goes the whole way.
  if (editsItemOpenerList(text, parsed, edit)) return undefined;
  const limit = parsed.ledgerRange?.from;
  for (const { kind, segments } of parsed.marks) {
    for (const segment of segments) {
      const { open, close, carrier, content } = segment;
      if (kind === 'split' && touches({ from: open.to, to: breakEnd(text, open.to, limit) })) {
        return undefined;
      }
      const isNew = (kind === 'ins' || kind === 'sub') && close;
      if (isNew && touches({ from: carrier?.to ?? content.from, to: content.to })) return undefined;
    }
  }
  const after = applyChanges(text, [edit]);
  const read = parse(after, parsed);
  const shape = (p: Parsed) =>
    p.marks
      .map((m) => {
        const segments = m.segments.map((s) => `${!!s.carrier} ${s.payload ?? ''}`).join('|');
        return `${m.id} ${m.kind} ${segments}`;
      })
      .join('\n');
  if (read.marks.length !== parsed.marks.length || shape(read) !== shape(parsed)) return undefined;
  const had = warningCounts(parsed);
  for (const [code, count] of warningCounts(read))
    if (count > (had.get(code) ?? 0)) return undefined;
  // Nor may it make indented code of the lines of markers (format §2.1), as a blank line typed
  // above a line that goes on a paragraph does. An edit of one line that reads as it did, whatever
  // the lines around it, can't: away from every mark and from the text of a format change, the
  // line is the same line in the file and in each view.
  const typed = edit.insert;
  const oneLine = !/[\r\n]/.test(typed) && !/[\r\n]/.test(text.slice(edit.from, edit.to));
  const formats = parsed.marks.some(
    (mark) =>
      mark.kind === 'fmt' &&
      mark.segments.some(
        (segment) => segment.open.from <= end + 1 && start <= (segment.close ?? segment.open).to,
      ),
  );
  const line = after.slice(start, end + typed.length - (edit.to - edit.from));
  if (!oneLine || formats || !readsAlike(text.slice(start, end), line, ANY_HTML)) {
    const now = markersInIndentedCode(after, read.ledgerRange?.from ?? after.length);
    if (now.size > 0) {
      const was = markersInIndentedCode(text, parsed.ledgerRange?.from ?? text.length);
      if ([...now].some(([id, count]) => count > (was.get(id) ?? 0))) return undefined;
    }
  }
  return [edit];
}

/** Whether an edit in a pandoc file is on a line that is or becomes a div's `:::` fence line. */
function onFenceLine(text: string, edit: TextChange): boolean {
  if (!isPandoc()) return false;
  const lines = text.slice(lineStart(text, edit.from), lineEnd(text, edit.to));
  return /^[ \t>]*:{3}/m.test(`${lines}\n${edit.insert}`);
}

/** An error of `commitEdit`, in the words of an edit with Track Changes off; `near` is the mark
 * next to the edit, `name` how to call it. */
function untrackedError(error: EditError, near: MarkRange | undefined, name: string): EditError {
  if (error.code === 'would-hide-marks') return new EditError(HIDES, error.code);
  if (error.code !== 'no-legal-placement') return error;
  return new EditError(
    `This edit can't be made with Track Changes off: it would leave a hidden mark of ${name} at the start of a line or alone on it, where Markdown would read it as text. ${wayAround(near)}`,
    error.code,
  );
}

/**
 * The changes that an edit with Track Changes off makes, in offsets of `text`: the changes of the
 * body, and of the ledger when a mark comes or goes (format §3.10). `edit` covers visible text, as
 * `trackedEdit`'s does, and which side of hidden markers its ends are on does not matter, but for a
 * deletion or the old text of a substitution, which the editor draws: text typed at the edge of an
 * insertion or a substitution goes outside it, and a comment or highlight takes text typed at its
 * end. Inserted text gets the file's line breaks.
 *
 * @throws RangeError when the edit lies outside the text.
 * @throws EditError when the typed text holds Redlines markup (`markup`); when the edit has no legal
 *   form (`no-legal-placement`), such as a line break in front of an insertion, whose opener would
 *   start the new line; when it would hide other changes in code (`would-hide-marks`); and when the
 *   ledger has to change and can't be read.
 */
export function untrackedEdit(
  text: string,
  edit: TextChange,
  ctx: UntrackedContext = {},
): TextChange[] {
  // In the run of an opener alone under a div's fence: judged as before #2286, which leaves the
  // other person's opener where it stands (format §9.4).
  return withDialect(ctx.dialect, () => {
    try {
      return besideOpenerRun(text, edit, false)
        ? withoutFenceStarts(() => edited(text, edit, ctx, false))
        : edited(text, edit, ctx, false);
    } catch (error) {
      // An edit the placement rules find no form for may still have one as it is typed, on the
      // other side of the hidden markers where it stands: that plain write is made, never asked
      // about (#2536).
      if (!(error instanceof EditError) || error.code !== 'no-legal-placement') throw error;
      const plain = plainPlacement(text, edit);
      if (plain) return plain;
      throw error;
    }
  });
}

/** The places in `text` that read as `at` does in the newest view: `at` and every place past the
 * hidden markers either side of it, which show nothing there. */
function samePlaces(text: string, parsed: Parsed, at: number): number[] {
  const markers = markerRanges(parsed).filter((m) => m.role !== 'ledger');
  const view = newestView(text);
  const here = view.map.fromSource(at);
  const found = new Set([at]);
  for (const place of found) {
    for (const m of markers) {
      if (m.to === place) found.add(m.from);
      if (m.from === place) found.add(m.to);
    }
  }
  return [...found]
    .filter((place) => view.map.fromSource(place) === here)
    .sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b);
}

/** Whether a place is in the new text of an insertion or a substitution: text typed there would be
 * part of that pending change, which with Track Changes off it never is (format §3.10). */
function inNewText(parsed: Parsed, at: number): boolean {
  return parsed.marks.some(
    (mark) =>
      isContainerKind(mark) &&
      mark.segments.some(
        (segment) =>
          segment.close !== undefined &&
          (segment.carrier?.to ?? segment.open.to) <= at &&
          at <= segment.close.from,
      ),
  );
}

/**
 * The plain write of an edit that the placement rules leave with no form (format §3.10): the edit
 * as it is, at one of the places that read as its ends do, past hidden markers, held to every check
 * of a write with Track Changes off. Typed text never lands in the new text of a pending change,
 * but for white space at the start of a line, which is the line's indentation, its container's and
 * no text of the change. The deleted text holds no marker. Undefined where no place passes.
 */
function plainPlacement(text: string, edit: TextChange): TextChange[] | undefined {
  const parsed = parse(text);
  const typed = inEol(edit.insert, eolOf(text));
  const indent = (at: number) =>
    /^[ \t]+$/.test(typed) && /^[ \t>]*$/.test(text.slice(lineStart(text, at), at));
  const markers = markerRanges(parsed).filter((m) => m.role !== 'ledger');
  const tos = edit.from === edit.to ? [] : samePlaces(text, parsed, edit.to);
  const readsOther = readsOtherAsIs(text);
  // Typed text with the same text either side of it reads the same anywhere along that run: a
  // space more in a run of spaces, a new empty item next to one (`- ⏎- `). Each of those places is
  // tried too, nearest first.
  const froms = samePlaces(text, parsed, edit.from);
  if (edit.from === edit.to && typed !== '') {
    const view = newestView(text);
    const n = typed.length;
    const at = view.map.fromSource(edit.from);
    const along: number[] = [];
    for (let p = at; p - n >= 0 && view.text.slice(p - n, p) === typed; p -= n) along.push(p - n);
    for (let p = at; view.text.slice(p, p + n) === typed; p += n) along.push(p + n);
    for (const p of along.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))) {
      for (const side of [-1, 1] as const) {
        for (const place of samePlaces(text, parsed, view.map.toSource(p, side))) {
          if (!froms.includes(place)) froms.push(place);
        }
      }
    }
  }
  // The write the refusal judged; and the comments the edit is in, which a place across a
  // comment's marker would take it into or out of.
  const refused = applyChanges(text, [{ from: edit.from, to: edit.to, insert: typed }]);
  const comments = (at: number) =>
    parsed.marks
      .filter((m) => m.kind === 'cmt')
      .filter((m) => m.segments.some((s) => s.content.from <= at && at <= s.content.to))
      .map((m) => m.id)
      .join(' ');
  const inComments = comments(edit.from) + '|' + comments(edit.to);
  for (const from of froms) {
    for (const to of edit.from === edit.to ? [from] : tos) {
      if (to < from) continue;
      if (markers.some((m) => m.from < to && from < m.to)) continue;
      if (comments(from) + '|' + comments(to) !== inComments) continue;
      const inside = typed !== '' && inNewText(parsed, from);
      if (inside && !indent(from)) continue;
      // Only indentation in new text, which the refusal holds to the rule for typed text, is tried
      // as it was refused.
      const changes = [{ from, to, insert: typed }];
      const after = applyChanges(text, changes);
      if (!inside && after === refused) continue;
      try {
        // Indentation in a change's new text is that text's: the original, which hasn't the line,
        // is as it was.
        // Held as the edit made where it is written: along a repeated run the same plain edit.
        if (inside) indentCheck(text, parsed, { from, to, typed }, after);
        else selfCheck(text, parsed, { from, to, typed }, changes);
        markersStayRead(text, parsed, after, parse(after), changes, undefined);
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      if (!readsOther && readsOtherAsIs(after)) continue;
      if (readsOtherInDecisions(text, changes) || decisionsReadOther(text, after)) continue;
      return changes;
    }
  }
  return undefined;
}

/**
 * `selfCheck` for indentation written in the new text of a pending change: the newest text reads as
 * the plain edit of it (Markdown may write the same list otherwise, `- - a` for `- ⏎  - a`), the
 * original text is as it was, and the file has no warning more.
 */
function indentCheck(
  text: string,
  parsed: Parsed,
  edit: { from: number; to: number; typed: string },
  after: string,
): void {
  const fail = () => {
    throw new EditError(UNTRACKED_SELF_CHECK, 'no-legal-placement');
  };
  const before = newestView(text);
  const start = before.map.fromSource(edit.from);
  const end = before.map.fromSource(edit.to);
  const expected = applyChanges(before.text, [{ from: start, to: end, insert: edit.typed }]);
  if (micromarkText(newestView(after).text) !== micromarkText(expected)) fail();
  if (loose(originalViewOfText(after).text) !== loose(originalViewOfText(text).text)) fail();
  const read = parse(after);
  const had = warningCounts(parsed);
  for (const [code, count] of warningCounts(read)) {
    if (count > (had.get(code) ?? 0)) fail();
  }
  if (emptyCount(read) > emptyCount(parsed)) fail();
}

/** Whether a decision of a pending change in `after` leaves a file that a reader of it reads
 * otherwise than its newest view, where the same decision in `text` doesn't. */
export function decisionsReadOther(text: string, after: string): boolean {
  const decide = (file: string, id: string, how: typeof accept): string | undefined => {
    try {
      return applyChanges(file, how(file, id));
    } catch (error) {
      if (error instanceof EditError) return undefined;
      throw error;
    }
  };
  for (const { id, kind } of parse(after).marks) {
    if (kind === 'cmt') continue;
    for (const how of [accept, reject]) {
      const now = decide(after, id, how);
      if (now !== undefined && !readsOtherAsIs(now)) continue;
      const was = decide(text, id, how);
      if (was !== undefined && !readsOtherAsIs(was)) return true;
    }
  }
  return false;
}

/** `untrackedEdit` for the half of a pending move that the edit is in, which the original does not
 * have there: not checked against the original, whose other half the caller writes (`table-move-edit.ts`). */
export function untrackedEditHalf(
  text: string,
  edit: TextChange,
  ctx: UntrackedContext = {},
): TextChange[] {
  return edited(text, edit, ctx, true);
}

/** Format syntax, which a cell's new text may have more of than its old text. */
const SYNTAX = /[*_~]/;

/**
 * Where each offset of the new cell's text is in the old cell's: the two read alike but for format
 * syntax, which either may have more of. The runs of syntax that both have are walked together, so that
 * the same side of one is the same side in both; a run that only one has is skipped. Null where the
 * texts differ in anything else.
 */
function cellMap(now: string, old: string): number[] | null {
  const map: number[] = [];
  let i = 0;
  let j = 0;
  while (i < now.length || j < old.length) {
    const a = now[i];
    const b = old[j];
    if (a !== undefined && b !== undefined && SYNTAX.test(a) === SYNTAX.test(b)) {
      if (!SYNTAX.test(a) && a !== b) return null;
      map[i++] = j++;
    } else if (a !== undefined && SYNTAX.test(a)) map[i++] = j;
    else if (b !== undefined && SYNTAX.test(b)) j++;
    else return null;
  }
  map[now.length] = j;
  return map;
}

/**
 * The changes of an edit with Track Changes off in a cell of the new rows of a table replacement (a `sub`
 * whose old text is the table's old rows, as a pending alignment change writes it): the edit, and the same
 * edit in the cell of the old rows that it stands for, in the payload. It belongs to both views. The cells
 * of the two correspond one to one, and only the delimiter row differs; the cell's text is placed by the
 * text, and by the runs of format syntax around it, and not by offsets.
 *
 * Null where the edit is not in such a replacement. `'alert'` where it is and no old cell corresponds,
 * the one case that keeps the alert: the delimiter row, a cell with a marker in it, a cell that the
 * replacement added or rewrote beyond format syntax, rows that are not as many in both copies, text
 * typed that would cut a cell or needs care (a pipe, a backtick, a backslash, `<`, a line break), a
 * cell's padding when it has text, and a deletion that takes only part of the syntax of a pair.
 */
function inOldRows(text: string, parsed: Parsed, edit: TextChange): TextChange[] | 'alert' | null {
  for (const mark of parsed.marks) {
    if (mark.kind !== 'sub') continue;
    for (const segment of mark.segments) {
      const { open, close, payload } = segment;
      if (!close || payload === undefined) continue;
      if (edit.from < open.to || edit.to > close.from) continue;
      const lines = payload.split('\n');
      const rows: { from: number; to: number }[] = [];
      for (let at = open.to; at < close.from;) {
        const end = Math.min(lineEnd(text, at), close.from);
        if (text.slice(at, end).trim() !== '') rows.push({ from: at, to: end });
        // The next line starts after its `\n`; `lineEnd` stops before a `\r`, so `end + 1` would stay put.
        const newline = text.indexOf('\n', end);
        at = newline === -1 ? close.from : newline + 1;
      }
      // A table in both copies: a header, a delimiter row, and more.
      const isTable = (line: string | undefined) =>
        line !== undefined && DELIMITER_ROW.test(line) && line.includes('|');
      const under = rows[1];
      if (!isTable(under && text.slice(under.from, under.to)) || !isTable(lines[1])) continue;
      const k = rows.findIndex((row) => row.from <= edit.from && edit.to <= row.to);
      // An edit across rows (a deletion of the rows, or of the whole table) is no edit in a cell: it
      // is written as it was before this function, and not made an alert.
      if (k === -1) continue;
      if (rows.length !== lines.length || /[`<\\|\r\n]/.test(edit.insert)) return 'alert';
      const row = rows[k];
      const old = lines[k];
      if (!row || old === undefined || k === 1) return 'alert';
      if (text.slice(row.from, row.to).includes('<!--')) return 'alert';
      const mine = readLine(text, row.from, row.to).cells;
      const kept = readLine(old, 0, old.length).cells;
      const i = mine.findIndex((c) => c.contentFrom <= edit.from && edit.to <= c.contentTo);
      const cell = mine[i];
      const was = kept[i];
      if (!cell || !was || mine.length !== kept.length) return 'alert';
      const raw = text.slice(cell.contentFrom, cell.contentTo);
      const rawOld = old.slice(was.contentFrom, was.contentTo);
      const now = raw.trim();
      const before = rawOld.trim();
      // Cells that are padded differently read alike: they are placed from where their text starts.
      const start = cell.contentFrom + (raw.length - raw.trimStart().length);
      const oldStart = was.contentFrom + (rawOld.length - rawOld.trimStart().length);
      const blank = now === '';
      if (!blank && (edit.from < start || edit.to > start + now.length)) return 'alert';
      const map = cellMap(now, before);
      if (!map) return 'alert';
      const rel = (at: number) => Math.min(Math.max(at - start, 0), now.length);
      const a = oldStart + (map[rel(edit.from)] ?? 0);
      const b = oldStart + (map[rel(edit.to)] ?? 0);
      // A deletion takes the same syntax out of both copies, or none is made.
      const syntax = (side: string) => side.replace(/[^*_~]/g, '');
      if (syntax(text.slice(edit.from, edit.to)) !== syntax(old.slice(a, b))) return 'alert';
      const rewritten = [
        ...lines.slice(0, k),
        old.slice(0, a) + edit.insert + old.slice(b),
        ...lines.slice(k + 1),
      ].join('\n');
      const sub = `<!--sub ${mark.id} ${encodePayload(rewritten)}-->`;
      const changes = [edit, { from: open.from, to: open.to, insert: sub }].sort(
        (x, y) => x.from - y.from || x.to - y.to,
      );
      try {
        const done = applyChanges(text, changes);
        accept(done, mark.id);
        reject(done, mark.id);
      } catch (error) {
        if (error instanceof EditError) return 'alert';
        throw error;
      }
      return changes;
    }
  }
  return null;
}

/** The smallest unit that holds the edit, as the editor's accept plan finds it. */
function unitRange(text: string, edit: TextChange): Range {
  let units = unitsOf(text, parse(text)).filter(
    (unit) => unit.lineFrom <= edit.to && edit.from <= unit.to,
  );
  while (units.length === 1) {
    const inside = units[0]!.children.filter(
      (unit) => unit.lineFrom <= edit.to && edit.from <= unit.to,
    );
    if (inside.length === 0) break;
    units = inside;
  }
  const first = units[0];
  const last = units.at(-1);
  return first && last ? { from: first.lineFrom, to: last.to } : { from: edit.from, to: edit.to };
}

/** A pending deletion or replacement whose old text holds a delimiter run (`<!--del k3x9 **-->`). */
const DELIMITER_PAYLOAD = /<!--(?:del|sub) \w+ [^>]*[*_~]/;
/** Such a deletion right after the edit, or right before it, with other markers between at most. */
const AHEAD = new RegExp(`^(?:<!--(?!(?:del|sub) )(?:(?!-->)[^])*-->)*${DELIMITER_PAYLOAD.source}`);
const BEHIND = /<!--(?:del|sub) \w+ [^>]*[*_~][^>]*-->(?:<!--(?:(?!-->)[^])*-->)*$/;

/**
 * Whether the file that `changes` make reads otherwise than its newest view after deciding a change
 * of another person's whose old text holds a delimiter run, where the file as it is reads alike
 * (`*ab` and a deleted `**`: rejecting the deletion leaves `*ab**`, #265). The edit is no delimiter
 * of its own here, so `atDelimiter` doesn't see it; the decisions are tried only where the edit stands
 * against such a deletion.
 */
function readsOtherInDecisions(text: string, changes: readonly TextChange[]): boolean {
  // Only an edit right against the deletion: with other markers between at most.
  const beside = changes.some(
    (change) =>
      AHEAD.test(text.slice(change.to, change.to + 600)) ||
      BEHIND.test(text.slice(Math.max(0, change.from - 600), change.from)),
  );
  if (!beside) return false;
  const after = applyChanges(text, changes);
  const ids = parse(after).marks.filter(
    (mark) => mark.kind === 'del' || mark.kind === 'sub' || mark.kind === 'ins',
  );
  const known = new Set(parse(text).marks.map((mark) => mark.id));
  const decide = (file: string, id: string, how: typeof accept): string | undefined => {
    try {
      return applyChanges(file, how(file, id));
    } catch (error) {
      if (error instanceof EditError) return undefined;
      throw error;
    }
  };
  for (const { id } of ids.slice(0, 8)) {
    if (!known.has(id)) continue;
    for (const how of [accept, reject]) {
      const now = decide(after, id, how);
      if (now === undefined || !readsOtherAsIs(now)) continue;
      const was = decide(text, id, how);
      if (was === undefined || !readsOtherAsIs(was)) return true;
    }
  }
  return false;
}

function edited(
  text: string,
  edit: TextChange,
  ctx: UntrackedContext,
  half: boolean,
): TextChange[] {
  return withDialect(ctx.dialect, () => {
    // In a grid table of a pandoc file the edit is fitted to the grid, and beside one it keeps the
    // blank line between them (format §9.7). The table's lines hold no markers, so the fitted
    // changes are the edit of both views; a table that is the new text of a pending change can't
    // take them, since the text typed would be that change's.
    const grid = gridEdits(text, [edit]);
    let inTable: TextChange[] = [];
    if (grid && (grid.inside || changesNothing(text, grid.edits))) {
      const read = parse(text);
      // What is changed in the table: the edit, or the part of it that the table's lines take.
      const span = {
        from: minOf((grid.fitted.length > 0 ? grid.fitted : [edit]).map((each) => each.from)),
        to: maxOf((grid.fitted.length > 0 ? grid.fitted : [edit]).map((each) => each.to)),
      };
      const holder = read.marks.find(
        (mark) =>
          (mark.kind === 'ins' || mark.kind === 'sub') &&
          mark.segments.some(
            (segment) =>
              segment.close && segment.open.to <= span.from && span.to <= segment.close.from,
          ),
      );
      if (holder && grid.inside) {
        throw new EditError(
          `Text in this grid table can't be edited with Track Changes off: the table is in ${nameOf(read, holder, ctx.author)}, which the edit would have to split inside the table. ${wayAround(holder)}`,
          'no-legal-placement',
        );
      }
      // An edit that also takes text beside the table: that part is written as any text is.
      const beside = grid.outside[0];
      if (!beside) return grid.edits;
      inTable = grid.fitted;
      edit = beside;
    } else if (grid) edit = grid.edits[0] ?? edit;
    // A new item between a range's opener and items nested deeper: the opener goes to them, as
    // Track Changes on writes it (#1570).
    const changes = [...openerPastNewItem(text, editedIn(text, edit, ctx, half)), ...inTable].sort(
      (a, b) => a.from - b.from || a.to - b.to,
    );
    // Beside a grid table, a mark that the edit moved onto the table's lines would end it.
    if (grid && !gridsStand(text, applyChanges(text, changes), grid.tables)) {
      throw new EditError(GRID_BREAK, 'not-supported');
    }
    // A delimiter (`*`, `_`, `~`) taken out or put in a paragraph that holds marks can leave a run that
    // a reader of the file reads otherwise than the newest view, where the same edit in the plain text
    // would not (a marker between a `*` and its neighbor, #265). The format has no fine write then,
    // and the unit's rewrite takes the other person's changes in (design §3.4), which the person is
    // asked about: the error is the editor's cue. Read only where an edit touches a delimiter. So is
    // an edit on a link reference definition's lines in another person's change, which their marks
    // around the untracked text would leave no definition (#1997). And so is an edit of a div's
    // fence line in a pandoc file that makes it text, with another person's opener alone under it
    // (format §9.4, #2268).
    if (
      !half &&
      changes.length > 0 &&
      ((atDelimiter(text, changes) && readsOtherMicromark(text, changes)) ||
        readsOtherInDecisions(text, changes) ||
        (onFenceLine(text, edit) && readsOtherMicromark(text, changes)) ||
        (onDefinitionLines(text, [edit]) &&
          markedDefinitionLines(applyChanges(text, changes)) > markedDefinitionLines(text))) &&
      // Only where the editor has something to accept (`acceptPlan`): a paragraph with only comments
      // and highlights has no change to decide, and the edit is written as it was.
      changesIn(parse(text), unitRange(text, edit)).length > 0
    ) {
      throw new EditError(ACCEPT_FIRST, 'no-legal-placement');
    }
    // Where it is a comment's or a highlight's marker that stands between the delimiter and its
    // neighbor (nothing to accept: those are no changes), the marker is moved across the run, so
    // that the delimiter stands against its neighbor in the file as in the view; the range of the
    // comment or highlight then takes the run in or leaves it out (#1140).
    if (
      !half &&
      changes.length > 0 &&
      atDelimiter(text, changes) &&
      readsOtherMicromark(text, changes)
    ) {
      return shiftedMarkers(text, changes) ?? changes;
    }
    return changes;
  });
}

/**
 * `changes` with a comment's or a highlight's marker moved across the delimiter run that it parts
 * from its neighbor, where that makes micromark read the file as its newest view; null where no
 * move does. One marker is tried at a time, the nearest first.
 */
function shiftedMarkers(text: string, changes: readonly TextChange[]): TextChange[] | null {
  const file = applyChanges(text, changes);
  const parsed = parse(file);
  const spans: Range[] = [];
  for (const mark of parsed.marks) {
    if (mark.kind !== 'hl' && mark.kind !== 'cmt') continue;
    for (const segment of mark.segments) {
      spans.push({ from: segment.open.from, to: segment.open.to });
      if (segment.close) spans.push({ from: segment.close.from, to: segment.close.to });
    }
  }
  const run = /[*_~]+/;
  const typed = changes.map((change) => change.insert).join('');
  const typedIn = (delimiters: string) => [...delimiters].some((char) => typed.includes(char));
  // Where the edit's text stands in the file it makes, and whether one of its ends is at `at`.
  const edges: number[] = [];
  let shift = 0;
  for (const change of changes.toSorted((a, b) => a.from - b.from)) {
    edges.push(change.from + shift, change.from + shift + change.insert.length);
    shift += change.insert.length - (change.to - change.from);
  }
  const against = (at: number) => edges.includes(at);
  // Only a marker on the line of the edit is moved: a delimiter typed in the next list item or in a
  // table's separator row pairs with nothing here, and the marker keeps its range.
  const editLine = lineStart(file, minOf(changes.map((change) => change.from)));
  for (const span of spans) {
    if (lineStart(file, span.from) !== editLine) continue;
    const marker = file.slice(span.from, span.to);
    const before = run.exec(
      file.slice(Math.max(0, span.from - 8), span.from).match(/[*_~]+$/)?.[0] ?? '',
    )?.[0];
    const after = file.slice(span.to).match(/^[*_~]+/)?.[0];
    const candidates: string[] = [];
    // A run whose delimiter the edit typed, or one that the edit stands right against on its outer
    // side: a letter typed there takes the room that let the run open or close beside the marker
    // (#1757).
    if (before && (typedIn(before) || against(span.from - before.length))) {
      candidates.push(
        file.slice(0, span.from - before.length) + marker + before + file.slice(span.to),
      );
    }
    if (after && (typedIn(after) || against(span.to + after.length))) {
      candidates.push(
        file.slice(0, span.from) + after + marker + file.slice(span.to + after.length),
      );
    }
    for (const candidate of candidates) {
      let start = 0;
      while (start < text.length && start < candidate.length && text[start] === candidate[start])
        start++;
      let end = 0;
      while (
        end < text.length - start &&
        end < candidate.length - start &&
        text[text.length - 1 - end] === candidate[candidate.length - 1 - end]
      ) {
        end++;
      }
      const moved = [
        {
          from: start,
          to: text.length - end,
          insert: candidate.slice(start, candidate.length - end),
        },
      ];
      if (!readsOtherMicromark(text, moved)) return moved;
    }
  }
  return null;
}

/** A key as pandoc reads it, `@fig-x` or `@smith2020` (the same as inline.ts's). */
const KEYS = /(?<![\w@])@\w[\w:.#$%&+?~/-]*(?<![:.#$%&+?~/-])/g;

/** The keys that a file with its markers reads other than its newest view does: a marker is a raw
 * comment to pandoc, and ends a key. */
function misreadKeys(text: string): string[] {
  const view = newestView(text).text;
  const marked = text
    .slice(0, parse(text).ledgerRange?.from ?? text.length)
    .replace(/<!--[\s\S]*?-->/g, '\uE000');
  const plain = new Map<string, number>();
  for (const [key] of view.matchAll(KEYS)) plain.set(key, (plain.get(key) ?? 0) + 1);
  const wrong: string[] = [];
  for (const [key] of marked.matchAll(KEYS)) {
    const left = plain.get(key) ?? 0;
    if (left > 0) plain.set(key, left - 1);
    else wrong.push(key);
  }
  return [...wrong, ...[...plain].filter(([, n]) => n > 0).map(([key]) => key)];
}

/**
 * An edit that ends a key at a marker (`@fig-x` typed in front of an insertion that starts with
 * `42`, or after letters that are another change's) leaves a file that pandoc reads other than the
 * newest view (format §3.1, rule 9, #1074): with Track Changes off the text can't go there.
 */
function assertNoSplitKey(text: string, changes: readonly TextChange[], typed: string): void {
  if (!isPandoc() || typed === '' || !(typed.includes('@') || text.includes('@'))) return;
  const mid = applyChanges(text, changes);
  const before = misreadKeys(text);
  const now = misreadKeys(mid);
  for (const key of before) now.splice(now.indexOf(key), now.includes(key) ? 1 : 0);
  if (now.length > 0) {
    throw new EditError(
      "Text can't be typed here with Track Changes off: it would end a reference or a citation inside its key, where pandoc reads it as two. Accept or reject the change next to it first, turn on Track Changes, or type it away from the change.",
      'no-legal-placement',
    );
  }
}

/** Whether `marker` opens a deletion of a whole block: no closer, a carrier that takes in the blank
 * line after the opener (format §3.3). */
function wholeBlockDeletion(text: string, marker: MarkerRange): number | undefined {
  const { mark, segment } = marker;
  if (mark?.kind !== 'del' || !segment?.carrier || segment.close) return undefined;
  if (!/\n[ \t>]*\r?\n/.test(text.slice(segment.carrier.from, segment.carrier.to)))
    return undefined;
  // The next block's text: a paragraph's, an item's after its marker (and a task's box), a heading's
  // after its `#`s, a quote's after its `>`s, where it starts with a letter or a digit. In front of
  // anything else (a fence, a table, a rule, HTML, indented code, a callout's `[!NOTE]`, a footnote
  // or a link definition, `$$`, a div's `:::`, or text that starts with other syntax) the text
  // typed could change that block, and the old write stands (#2565).
  const at = segment.carrier.to;
  const next = text.slice(at, text.indexOf('\n', at) >>> 0);
  const prefix =
    /^(?:>[ \t]?)*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+)?(?=[^\s>])/.exec(
      next,
    );
  const rest = next.slice(prefix?.[0].length ?? 0);
  if (BLOCK_SYNTAX.test(rest) || !/^[\p{L}\p{N}]/u.test(rest) || next.includes('|'))
    return undefined;
  return at + (prefix?.[0].length ?? 0);
}

/** The start of a line that is a block's syntax, not a paragraph's text. */
const BLOCK_SYNTAX =
  /^(?:[ \t]|[-+*](?:[ \t]|\r?$)|\d{1,9}[.)](?:[ \t]|\r?$)|#{1,6}(?:[ \t]|\r?$)|`{3}|~{3}|\||>|<|=|_{3}|\*{3}|-{3}|\r?$)/;

function editedIn(
  text: string,
  edit: TextChange,
  ctx: UntrackedContext,
  half: boolean,
): TextChange[] {
  if (edit.from < 0 || edit.to < edit.from || edit.to > text.length) {
    throw new RangeError(
      `The edit ${edit.from}-${edit.to} is out of order or outside the text (${text.length} characters)`,
    );
  }
  edit = wholeCharacters(text, edit);
  // Spaces typed at the start of an item's text are left out (format §3.2): no view shows them,
  // and each moves the column the item's text starts at, to code at the fifth (#1565).
  edit = itemStartSpaces(text, edit);
  const parsed = parse(text);
  // Text typed into a cell is written as a cell holds it: a pipe `\|`, a line break `<br>` (§3.7).
  let typed =
    cellEdits(text, [{ ...edit, insert: inEol(edit.insert, eolOf(text)) }], parsed)[0]?.insert ??
    '';
  if (typed !== '') assertNoMarkup(typed);
  checkTableEdits(text, [{ ...edit, insert: typed }], parsed);
  // A deletion that takes all the text of a bare row's first or last cell needs the row's outer pipe,
  // written plain, or the table loses a cell (format §3.7, rule 7).
  const pipes = half ? [] : outerPipeWrites(text, { ...edit, insert: typed }, parsed);
  if (pipes.length > 0) {
    const through = throughPipes(
      pipes,
      edit,
      (shifted) => {
        const written = applyChanges(
          text,
          pipes.map(({ at, insert }) => ({ from: at, to: at, insert })),
        );
        return edited(written, shifted, ctx, false);
      },
      text,
    );
    return through.changes;
  }
  // A cell of a pending move's copy: the edit is written in both halves of the move.
  const copy = half ? null : movedCopyAt(text, { ...edit, insert: typed }, parsed);
  if (copy) return editMoveCopy(text, parsed, edit, ctx, copy);
  const markers = markerRanges(parsed);
  let from: number;
  let to: number;
  if (edit.from === edit.to) {
    from = to = snapOut(markers, edit.from, false);
    // Text typed at the opener of a deletion that is all of a block, whose carrier takes the blank
    // line after it, goes behind the opener and its carrier, at the start of the next block's text
    // (format §3.3), past an item's marker or a heading's `#`s: in front of the opener it would end
    // the carrier's reach, joining the block to the next one, and rejecting the deletion would bring
    // its text back in that block (#2547).
    const opener = markers.find((m) => m.role === 'open' && m.from === from);
    const next = opener && !/[\r\n]/.test(typed) ? wholeBlockDeletion(text, opener) : undefined;
    if (next !== undefined) {
      from = to = next;
      // White space typed there is at the start of a block's text, where no view shows it: left
      // out, as §3.2 leaves it out at an item's text, whose column it would move (#2547).
      typed = typed.replace(/^[ \t]+/, '');
      if (typed === '') return [];
    }
  } else {
    from = snapOut(markers, edit.from, true);
    to = Math.max(from, snapOut(markers, edit.to, false));
  }
  if (from === to && typed === '') return [];
  // Spaces typed at the start of an item's text write nothing where a mark starts the text, as
  // they do where none does (format §3.2, `itemStartSpaces`, which reads one line and so not the
  // text under the opener's line, nor past a task's box): no view shows them. In the file they
  // would go in front of the opener, on the marker's line and apart from the text, where they
  // move the column of the item, or after a box are read as no text at all (#1948).
  if (from === to && /^[ \t]+$/.test(typed) && startsItemAtCarrier(text, markers, from)) return [];
  // All the text of a wrapped line goes with the line break in front of it, as it does with Track
  // Changes on (`wrappedLineStart`): the line left empty would part the paragraph (#427).
  if (typed === '' && !half) {
    from = wrappedLineStart(text, parsed, markers, from, to, { marker: false }) ?? from;
  }
  // A file without marks and ledger takes the edit as it is, unless the edit makes one.
  if (markers.length === 0) {
    const plain = [{ from, to, insert: typed }];
    const made = scan(applyChanges(text, plain));
    if (made.markers.length === 0 && made.ledgers.length === 0) return plain;
  }
  // Text typed in a cell of the new rows of a replacement whose old text is a table (an alignment change
  // pending, or the old rows of a rewritten table) belongs to both views: it is written in the cell of
  // the old rows as well (#955), as a plain edit in a move's copy is (`table-move-edit.ts`).
  const both = half ? null : inOldRows(text, parsed, { from, to, insert: typed });
  if (Array.isArray(both)) return both;
  const cutOff = both === 'alert';
  // So does an edit away from every mark, which is most of them.
  const away = awayFromMarks(text, parsed, markers, { from, to, insert: typed });
  if (away) {
    assertNoSplitKey(text, away, typed);
    return away;
  }
  // The ends of a range that draw nothing on either side are on the side of the text: the range
  // starts and ends with what it deletes.
  const shrinks = (m: MarkerRange) => m.role === 'ledger' || isBlank(m);
  for (let m = markers.find((r) => r.from === from); from < to && m && m.to <= to && shrinks(m);) {
    from = m.to;
    m = markers.find((r) => r.from === from && r.to > from);
  }
  for (let m = markers.find((r) => r.to === to); from < to && m && m.from >= from && shrinks(m);) {
    to = m.from;
    m = markers.find((r) => r.to === to && r.from < to);
  }
  const point = from === to;
  if (point && typed === '') return [];

  const items = itemsOf(text, markers, [from, to]);
  const index = new Map(items.map((item, i) => [item, i]));
  const segs: Seg[] = [];
  const opens = new Map<Segment, Item>();
  const closes = new Map<Segment, Item>();
  for (const item of items) {
    const { marker } = item;
    if (marker?.role === 'open' && marker.segment) opens.set(marker.segment, item);
    if (marker?.role === 'close' && marker.segment) closes.set(marker.segment, item);
  }
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      const open = opens.get(segment);
      const close = closes.get(segment);
      if (open) segs.push(close ? { mark, segment, open, close } : { mark, segment, open });
    }
  }
  /** The items between a segment's markers. */
  const inner = (seg: Seg) => items.slice((index.get(seg.open) ?? 0) + 1, index.get(seg.close!));
  const inRange = (range: Range) => !point && from <= range.from && range.to <= to;
  /** A substitution segment whose old text is deleted with its opener. */
  const oldTextDeleted = (seg: Seg) =>
    seg.mark.kind === 'sub' && !!seg.segment.payload && inRange(openerRange(seg.segment));

  // Deleting (format §3.10): the text in the range goes, and with it the marks that have nothing
  // left. A segment of a mark is empty when no text and no change of another person is left in it.
  /** Substitution segments that are left with their old text and nothing else. */
  const oldTextOnly = new Set<Seg>();
  if (!point) {
    for (const item of items) if (!item.marker && inRange(item)) item.removed = true;
    for (const seg of segs) {
      const { kind } = seg.mark;
      // A pending deletion, or a table's mark, whose marker is in the range.
      if ((kind === 'del' || (kind === 'ins' && !seg.close)) && inRange(seg.open)) {
        seg.open.removed = true;
      }
    }
    const limit = parsed.ledgerRange?.from;
    for (const seg of segs) {
      if (seg.mark.kind !== 'split') continue;
      // A split goes when its break does. One whose break was deleted with Track Changes on goes
      // with that deletion (format §3.4).
      const end = breakEnd(text, seg.open.to, limit);
      const next = items[(index.get(seg.open) ?? 0) + 1];
      const joined = next?.removed === true && next.marker?.mark?.kind === 'del';
      if (end > seg.open.to ? from <= seg.open.to && end <= to : inRange(seg.open) || joined) {
        seg.open.removed = true;
      }
    }
    const containers = segs.filter((seg) => isContainerKind(seg.mark) && seg.close);
    const empty = (seg: Seg) => {
      const items = inner(seg);
      return (
        items.some((item) => item.removed) &&
        items.every(
          (item) => item.removed || (item.marker ? !isChange(item) : item.to === item.from),
        )
      );
    };
    for (let changed = true; changed;) {
      changed = false;
      for (const seg of containers) {
        if (seg.open.removed || oldTextOnly.has(seg) || !empty(seg)) continue;
        changed = true;
        if (seg.segment.payload && !oldTextDeleted(seg)) oldTextOnly.add(seg);
        else seg.open.removed = seg.close!.removed = true;
      }
    }
    for (const mark of parsed.marks) {
      if (mark.kind !== 'sub') continue;
      const alive = segs.filter((seg) => seg.mark === mark && !seg.open.removed);
      // The old text that is deleted with the opener goes; the new text left stays new.
      for (const seg of alive) if (oldTextDeleted(seg)) seg.open.rewrite = `<!--sub ${mark.id}-->`;
      // Old text and nothing else is a deletion (format §3.9).
      const [only] = alive;
      if (alive.length === 1 && only && oldTextOnly.has(only)) {
        const { open } = only.segment;
        only.open.rewrite = `<!--del${text.slice(open.from + '<!--sub'.length, open.to)}`;
        only.close!.removed = true;
      }
    }
  }

  // Typing (format §3.10): where the text goes, among the markers that are left there.
  const kept = items.filter((item) => !item.removed);
  const at = new Map(kept.map((item, i) => [item, i]));
  const segOfOpen = new Map(segs.map((seg) => [seg.open, seg]));
  const segOfClose = new Map(segs.flatMap((seg) => (seg.close ? [[seg.close, seg] as const] : [])));
  const blank = (item: Item | undefined) =>
    !!item?.marker &&
    !item.rewrite?.startsWith('<!--del') &&
    isBlank(item.marker, item.rewrite !== undefined);
  const isContainer = (seg: Seg | undefined): seg is Seg & { close: Item } =>
    !!seg && isContainerKind(seg.mark) && !!seg.close && !seg.close.removed && !seg.open.removed;
  /** The insertion or substitution whose new text starts at gap `g`, past markers that draw nothing:
   * one that is open at `g`, not one that closes before it. */
  const startsAt = (g: number) => {
    for (let i = g - 1; i >= 0; i--) {
      const seg = segOfOpen.get(kept[i]!);
      if (isContainer(seg) && at.get(seg.close)! >= g) return seg;
      if (!blank(kept[i])) return undefined;
    }
    return undefined;
  };
  /** The insertion or substitution whose new text ends at gap `g`, past markers that draw nothing:
   * one that is open at `g`, not one that opens after it. */
  const endsAt = (g: number) => {
    for (let i = g; i < kept.length; i++) {
      const seg = segOfClose.get(kept[i]!);
      if (isContainer(seg) && at.get(seg.open)! < g) return seg;
      if (!blank(kept[i])) return undefined;
    }
    return undefined;
  };
  const isSplit = (item: Item | undefined) => item?.marker?.mark?.kind === 'split';
  /** The side of the item's marker that typed text goes on, at the edge of a range (`rangeSide`). */
  const side = (item: Item | undefined) =>
    item?.marker
      ? rangeSide(item.marker, typed, text.slice(item.marker.to, item.marker.to + 400))
      : undefined;
  // The text goes where the edit starts.
  let g = kept.findIndex((item) => item.from >= from);
  if (g === -1) g = kept.length;
  // Each step moves the gap over a marker; a few times the markers are plenty.
  for (let step = 0, was = -1; typed !== '' && g !== was && step <= 4 * kept.length; step++) {
    was = g;
    // Never between a split and its break.
    while (g > 0 && isSplit(kept[g - 1])) g--;
    // The edges of comments and highlights (format §4). Text that replaces text stays where the
    // text was, unless a marker would start a line.
    while (g < kept.length && side(kept[g]) === 'after') g++;
    if (point) while (g > 0 && side(kept[g - 1]) === 'before') g--;
    const start = startsAt(g);
    const end = start ? undefined : endsAt(g);
    if (start) g = at.get(start.open)!;
    else if (end) g = at.get(end.close)! + 1;
  }

  // Typed text in the middle of an insertion or a substitution splits it: the part after the text
  // is a new mark, of the same kind, with a copy of the ledger entry. The old text of a
  // substitution, and a thread about the change, stay with the first part.
  const ledger = workingLedger(parsed.ledger);
  const created: string[] = [];
  let closers = '';
  let openers = '';
  /** The mark that typed text splits, or the one next to the edit: a refusal names it. */
  let named: MarkRange | undefined;
  for (const i of [g, g - 1, g + 1, g - 2]) named ??= kept[i]?.marker?.mark;
  if (typed !== '') {
    const around = segs
      .filter((seg) => isContainer(seg) && at.get(seg.open)! < g && g <= at.get(seg.close)!)
      .toSorted((a, b) => at.get(a.open)! - at.get(b.open)!);
    named = around[0]?.mark ?? named;
    const taken = idsIn(text);
    for (const seg of around) {
      const { mark } = seg;
      const entry = Object.hasOwn(parsed.ledger.marks, mark.id)
        ? parsed.ledger.marks[mark.id]
        : undefined;
      if (!entry) {
        throw new EditError(
          `Text can't be typed in this ${KIND_WORDS[mark.kind]} with Track Changes off: who made it isn't recorded in the file, so it can't be split. Accept or reject it first, or turn on Track Changes.`,
          'no-legal-placement',
        );
      }
      const id = newId(taken, ctx.random);
      taken.add(id);
      const copy: MarkEntry = { ...entry };
      // The other half of a move, and the parts a substitution was simplified from, are the first's.
      delete copy.move;
      delete copy.parts;
      ledger.marks[id] = copy;
      created.push(mark.id, id);
      for (const later of segs) {
        if (later.mark !== mark) continue;
        for (const item of [later.open, later.close]) {
          if (!item || item.removed || at.get(item)! < g) continue;
          const { open } = later.segment;
          const written = item.rewrite ?? text.slice(open.from, open.to);
          item.rewrite =
            item === later.close ? `<!--/${id}-->` : written.replace(` ${mark.id}`, ` ${id}`);
        }
      }
      openers += `<!--${mark.kind} ${id}-->`;
    }
    closers = around
      .toReversed()
      .map((seg) => `<!--/${seg.mark.id}-->`)
      .join('');
  }
  // A closer can't start the block after the break of a split (format §3.2): the marks that would
  // end there end in front of the split instead, and the split and its break are in neither part.
  // No view changes.
  let closeAt = -1;
  let moved = '';
  if (typed !== '') {
    let c = g;
    while (c > 0 && isContainer(segOfClose.get(kept[c - 1]!))) c--;
    const brk = kept[c - 1];
    const split = kept[c - 2];
    if (
      (c < g || closers !== '') &&
      brk &&
      !brk.marker &&
      split &&
      isSplit(split) &&
      split.to === brk.from &&
      breakEnd(text, split.to, parsed.ledgerRange?.from) === brk.to
    ) {
      closeAt = split.from;
      for (const item of kept.slice(c, g)) {
        moved += item.rewrite ?? text.slice(item.from, item.to);
        item.removed = true;
      }
    }
  }

  // A comment, a highlight or a format change that the deletion left with nothing in it goes; a
  // comment keeps a point where its text was (format §4).
  if (!point) {
    for (const mark of parsed.marks) {
      if (mark.kind !== 'cmt' && mark.kind !== 'hl' && mark.kind !== 'fmt') continue;
      const gone = segs.filter((seg) => {
        if (seg.mark !== mark || !seg.close) return false;
        const a = at.get(seg.open)!;
        const b = at.get(seg.close)!;
        if (typed !== '' && a < g && g <= b) return false;
        const items = inner(seg);
        return (
          items.some((item) => item.removed) &&
          items.every(
            (item) => item.removed || (item.marker ? !isChange(item) : item.to === item.from),
          )
        );
      });
      const pointer =
        mark.kind === 'cmt' && gone.length === mark.segments.length ? gone[0] : undefined;
      for (const seg of gone) {
        if (seg !== pointer) seg.open.removed = true;
        seg.close!.removed = true;
      }
    }
  }

  const body: TextChange[] = [];
  for (const item of items) {
    const segment = item.marker?.segment;
    if (item.removed) body.push({ from: item.from, to: item.to, insert: '' });
    else if (item.rewrite !== undefined && segment) {
      const range = item.marker?.role === 'close' ? segment.close! : segment.open;
      body.push({ from: range.from, to: range.to, insert: item.rewrite });
    }
  }
  const place = g > 0 ? kept[g - 1]!.to : 0;
  const ahead = closeAt >= 0;
  const closing = { from: closeAt, to: closeAt, insert: moved + closers };
  const insertion = { from: place, to: place, insert: (ahead ? '' : closers) + typed + openers };
  if (typed !== '') body.push(insertion);
  if (ahead) body.push(closing);
  const separate = sorted(body);
  if (separate.length === 0) return [];
  /** Where the text of a change starts once the changes are made. */
  const startOf = (wanted: TextChange) => {
    let position = wanted.from;
    for (const change of separate) {
      if (change === wanted) break;
      position += change.insert.length - (change.to - change.from);
    }
    return position;
  };
  const changes = joined(separate);
  const name = named ? nameOf(parsed, named, ctx.author) : 'the change next to it';

  const cannotSplit = () =>
    new EditError(
      `Text can't be typed here with Track Changes off: it would split ${name} where Markdown can't hold its hidden marks, such as at the start of a line or inside a link. ${wayAround(named)}`,
      'no-legal-placement',
    );
  // In a table's replacement where no cell of the old rows corresponds (`inOldRows`).
  if (cutOff) throw cannotSplit();
  assertNoSplitKey(text, changes, typed);
  if (created.length > 0 || ahead) {
    // The markers around the typed text must stand where format §3.1 and §3.2 allow them.
    const mid = applyChanges(text, changes);
    const hidden = markerRanges(parse(mid));
    const typedAt = startOf(insertion) + (ahead ? 0 : closers.length);
    const close = inspectPlace(mid, hidden, ahead ? startOf(closing) : startOf(insertion));
    const open = inspectPlace(mid, hidden, typedAt + typed.length);
    if (close.kind !== 'ok' || (openers !== '' && open.kind !== 'ok' && open.kind !== 'block')) {
      throw cannotSplit();
    }
  }

  const gone = parsed.marks.some(
    (mark) =>
      mark.kind !== 'cmt' &&
      segs.some((seg) => seg.mark === mark) &&
      segs.every((seg) => seg.mark !== mark || seg.open.removed),
  );
  let result: TextChange[];
  let depends: ReturnType<typeof breakComesToDepend>;
  let read: Parsed | undefined;
  let written: string | undefined;
  const inCode = `Text can't be typed here with Track Changes off: it would put the hidden marks of ${name} inside code or an HTML comment, where they would not be read. ${wayAround(named)}`;
  try {
    result = commitEdit(text, changes, ledger, {
      parsed,
      removes: true,
      ...(created.length > 0 ? { created } : {}),
      keepLedger: created.length === 0 && !gone,
      verify: (after, parsedAfter) => {
        read = parsedAfter;
        written = after;
        if (created.some((id) => !parsedAfter.marks.some((mark) => mark.id === id))) {
          throw new EditError(inCode, 'inside-code');
        }
        depends = breakComesToDepend(text, parsed, after, parsedAfter, markers);
      },
      inCode,
    });
  } catch (error) {
    if (error instanceof EditError) throw untrackedError(error, named, name);
    throw error;
  }
  if (read && written !== undefined) {
    markersStayRead(text, parsed, written, read, changes, ctx.author);
    // An edit in the cell that a pending alignment change ends is held to every order of decisions (#466).
    assertPointHolds(text, parsed, result);
  }
  // No break of a split may come to depend on the decisions of the changes next to it (format
  // §3.4), as when the blank line between two splits' breaks is taken out.
  if (depends && read) {
    const words = pairWords(read, depends, ctx.author, ledger, created);
    throw new EditError(
      `This edit can't be made with Track Changes off: it would leave ${words.pair}, and deciding one would change the other. Accept or reject ${words.first} first.`,
      'no-legal-placement',
    );
  }
  if (!half) {
    try {
      selfCheck(text, parsed, { from, to, typed }, result);
    } catch (error) {
      if (error instanceof EditError && error.message === UNTRACKED_SELF_CHECK) {
        const split = splitBefore(text, parsed, from, typed);
        if (split) {
          throw new EditError(
            `This edit can't be made with Track Changes off: it would turn the start of the paragraph after ${nameOf(parsed, split, ctx.author)} into a ${blockWord(typed)}, and deciding that line break would then read it otherwise. Accept or reject the line break first, or turn on Track Changes.`,
            'no-legal-placement',
          );
        }
      }
      throw error;
    }
  }
  return result;
}

/** What typed text that opens a block starts, in words; empty when it opens none. */
function blockWord(typed: string): string {
  if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(typed)) return 'heading';
  if (/^ {0,3}>/.test(typed)) return 'quote';
  if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(typed)) return 'list item';
  return '';
}

/** The pending split whose break ends exactly where the line of `from` starts, when `typed` opens a
 * block there (#107): the typed marker then reads as the line's prefix to the split's break. */
function splitBefore(
  text: string,
  parsed: Parsed,
  from: number,
  typed: string,
): MarkRange | undefined {
  if (blockWord(typed) === '') return undefined;
  const limit = parsed.ledgerRange?.from;
  return parsed.marks.find(
    (mark) =>
      mark.kind === 'split' &&
      mark.segments.some((segment) => {
        const end = breakEnd(text, segment.open.to, limit);
        return end > segment.open.to && end <= from && /^[ \t]*$/.test(text.slice(end, from));
      }),
  );
}
