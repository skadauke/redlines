// The three views of a file (format §8). Each is the source with a list of changes applied: markers
// hidden, deleted text brought back, or markers turned into CriticMarkup. None is ever stored.
//
// The views know `ins`, `del`, `sub`, `split`, `cmt`, `hl` and `fmt`: the original view undoes a
// format change's operations, and the review view names them. The markers of table marks are
// hidden and their content is kept, so the newest and the original view show them the same. The
// original view leaves out the break a `split` stands for (format §3.4).

import { closerRange, openerRange, splitEnd } from './blocks.ts';
import { applyChanges, eolOf, plainPayload } from './changes.ts';
import { EditError } from './errors.ts';
import { decidesFormat, isAlignOps, opsOf, parseFormatOps } from './format-ops.ts';
import { alignChange, alignHide, alignLabel } from './table-align.ts';
import { formatReader } from './format-reader.ts';
import type { FormatReader } from './format-reader.ts';
import {
  ledgerForSite,
  newestOfPayload,
  originalText,
  payloadAt,
  prefixBefore,
} from './payload-marks.ts';
import { formatDecision, underscoreRewrites } from './format-undo.ts';
import { parse } from './parse.ts';
import { insertedCols, insertedRows, readRowCells, tablesOfText } from './table.ts';
import { colMarkIds, columnChanges, decideCols, deletedColCells, gridOf } from './table-cols.ts';
import type { ColItem } from './table-cols.ts';
import { decideRows, rowMarkIds } from './table-ops.ts';
import {
  afterWriting,
  arrangeRows,
  deletedRowText,
  joinPoints,
  removeDeletionLines,
} from './table-rows.ts';
import type { RowItem } from './table-rows.ts';
import type {
  DocView,
  Handle,
  MarkRange,
  Parsed,
  PositionMap,
  Range,
  Segment,
  TextChange,
  Time,
} from './types.ts';

/** Text changes that don't overlap: outer ones win over the ones inside them. */
function resolve<T extends TextChange>(changes: T[]): T[] {
  const sorted = changes.toSorted((a, b) => a.from - b.from || b.to - a.to);
  const kept: T[] = [];
  let end = 0;
  for (const change of sorted) {
    if (change.from < end) continue;
    kept.push(change);
    end = change.to;
  }
  return kept;
}

/** The change that replaces the whole of a segment, markers and content. */
function wholeSegment(segment: Segment, insert: string): TextChange {
  return { from: segment.open.from, to: (segment.close ?? openerRange(segment)).to, insert };
}

/** A line's text without its line break, and nothing but white space and `>` on it: blank in a
 * container whose blank lines are `blank` (`>` in a quote, nothing at the top level or in a list). */
function blankIn(line: string, blank: string): boolean {
  return /^[ \t>]*$/.test(line) && line.replace(/[ \t]/g, '') === blank;
}

/**
 * What rejecting a segment of an insertion takes away (format §3.3): its markers and everything
 * between them, and, where the segment holds whole blocks, the block break that came with them.
 * Such a segment is written as a block's insertion is: the opener alone on its line before the
 * first block, after the container prefix, with its carrier, and the closer at the end of the last
 * block's last line, with a blank line of the container, or the end of the body, after it. The
 * break the insertion brought is the blank lines above the opener, back to the end of the line
 * above, when that is a line of the body after them that no carrier reaches into; else, at the start
 * of the body, the blank lines after the closer, up to the next block's text in the same container.
 * Without it both breaks would stay, two blank lines where the file had one (#1826). Rejecting the
 * insertion and the original view take the same text away.
 */
export function rejectedInsertion(
  text: string,
  parsed: Parsed,
  mark: MarkRange,
  segment: Segment,
): Range {
  const { open, carrier } = segment;
  const whole = { from: open.from, to: (segment.close ?? openerRange(segment)).to };
  if (!carrier || !segment.close) return whole;
  // The pieces of the insertion that follow this one right after its closer are one text with it
  // (another person's insertion accepted between them leaves them so): the last one's closer ends
  // the blocks.
  let close = segment.close;
  for (const next of mark.segments)
    if (next.open.from === close.to && next.close) close = next.close;
  const lineOf = (at: number) => {
    const from = at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;
    const next = text.indexOf('\n', at);
    const to = next === -1 ? text.length : next;
    return { from, to, text: text.slice(from, to).replace(/\r$/, '') };
  };
  // The opener stands after the container prefix of its line, and nothing else.
  const own = lineOf(open.from);
  const prefix = text.slice(own.from, open.from);
  if (!/^[ \t>]*$/.test(prefix)) return whole;
  const blank = prefix.replace(/[ \t]/g, '');
  const end = parsed.ledgerRange?.from ?? text.length;
  // The author's own split right after the closer is the break below that came with the blocks
  // (text typed with its line break at the start of a block, and a moved block's copy, are written
  // so): it goes with them, and the break above stays. Not one in front of a fence, which can't be
  // rejected (format §3.3).
  const split = parsed.marks.find(
    (other) =>
      other.kind === 'split' &&
      other.entry.by === mark.entry.by &&
      other.segments[0]?.open.from === close.to,
  )?.segments[0];
  if (split) {
    const deletions = parsed.marks.flatMap((other) => (other.kind === 'del' ? other.segments : []));
    const to = splitEnd(text, split.open, deletions, end);
    const fence = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:`{3,}|~{3,})/;
    if (to === split.open.to || fence.test(text.slice(lineOf(to).from, lineOf(to).to))) {
      return whole;
    }
    return { from: whole.from, to };
  }
  // The last closer ends its line, but for other closers, and the line after it is blank in the same
  // container, or the body ends.
  const closing = lineOf(close.to);
  const after = text.slice(close.to, closing.to).replace(/\r$/, '');
  if (!/^(?:<!--\/[a-z0-9]+-->)*[ \t]*$/.test(after)) return whole;
  if (closing.to >= end || text.slice(closing.to, end).trim() === '') {
    // Nothing follows: only the break above can go.
  } else {
    const next = lineOf(closing.to + 1);
    if (!blankIn(next.text, blank)) return whole;
  }
  // The break above: the blank lines back to the end of the line above.
  let at = own.from;
  let blanks = 0;
  while (at > 0) {
    const line = lineOf(at - 1);
    if (!blankIn(line.text, blank)) break;
    blanks++;
    at = line.from;
  }
  if (at > 0) {
    if (blanks === 0) return whole;
    const above = lineOf(at - 1);
    const from = above.from + above.text.length;
    const reached = parsed.marks.some((other) =>
      other.segments.some((s) => s.carrier && s.carrier.to > from && s.carrier.from < open.from),
    );
    if (above.text.trim() === '' || reached) return whole;
    return { from, to: close.to };
  }
  // At the start of the body: the break below, up to the next block's text in the same container.
  if (closing.to >= end) return whole;
  let below = closing.to + 1;
  while (below < end) {
    const line = lineOf(below);
    if (!blankIn(line.text, blank)) {
      if (!line.text.startsWith(prefix) || /^[ \t>]/.test(line.text.slice(prefix.length))) {
        return whole;
      }
      return { from: whole.from, to: line.from + prefix.length };
    }
    below = line.to + 1;
  }
  return whole;
}

/** The ledger and its blank line, as a change; and those of the other parts of a joined file. */
function ledgerChanges(parsed: Parsed): TextChange[] {
  const ranges = [...parsed.earlierLedgers, ...(parsed.ledgerRange ? [parsed.ledgerRange] : [])];
  return ranges.map((range) => ({ from: range.from, to: range.to, insert: '' }));
}

/** Changes that hide every marker of a segment and keep what lies between them. */
function hideMarkers(text: string, segment: Segment): TextChange[] {
  const changes = [{ ...openerRange(segment), insert: '' }];
  if (segment.close) changes.push({ ...closerRange(text, segment.close), insert: '' });
  return changes;
}

/** `hideMarkers` for the segments of `mark`: an alignment change of a table takes the blank line
 * before its closer with it (format §3.7), as deciding it does. */
function hiddenBy(text: string, mark: MarkRange): (segment: Segment) => TextChange[] {
  return (segment) =>
    mark.kind === 'fmt' && isAlignOps(opsOf(mark, segment))
      ? alignHide(text, segment)
      : hideMarkers(text, segment);
}

/**
 * Maps between a view and its source. Changes that touch each other act as one stretch, so a
 * position beside several hidden markers sits before all of them or after all of them.
 */
function positionMap(changes: readonly TextChange[]): PositionMap {
  interface Stretch {
    /** The stretch in the source. */
    from: number;
    to: number;
    /** What it became in the view. */
    viewFrom: number;
    viewTo: number;
  }
  const stretches: Stretch[] = [];
  let delta = 0;
  for (const change of changes) {
    const viewFrom = change.from + delta;
    delta += change.insert.length - (change.to - change.from);
    const viewTo = change.to + delta;
    const last = stretches.at(-1);
    if (last && last.to === change.from) {
      last.to = change.to;
      last.viewTo = viewTo;
    } else stretches.push({ from: change.from, to: change.to, viewFrom, viewTo });
  }
  // The first stretch whose end, in the view or in the source, is at or after `pos`: the
  // stretches are in order and apart, so the ends only grow.
  const firstEnding = (pos: number, end: (stretch: Stretch) => number) => {
    let low = 0;
    let high = stretches.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const stretch = stretches[middle];
      if (stretch && end(stretch) < pos) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    toSource(pos, assoc = 1) {
      const i = firstEnding(pos, (stretch) => stretch.viewTo);
      const stretch = stretches[i];
      if (stretch && stretch.viewFrom <= pos) return assoc < 0 ? stretch.from : stretch.to;
      const before = stretches[i - 1];
      return pos - (before ? before.viewTo - before.to : 0);
    },
    fromSource(pos) {
      const i = firstEnding(pos, (stretch) => stretch.to);
      const stretch = stretches[i];
      if (stretch && stretch.from <= pos) {
        return pos === stretch.to ? stretch.viewTo : stretch.viewFrom;
      }
      const before = stretches[i - 1];
      return pos + (before ? before.viewTo - before.to : 0);
    },
  };
}

function viewOf(text: string, changes: TextChange[]): DocView {
  const resolved = resolve(changes);
  return { text: applyChanges(text, resolved), map: positionMap(resolved) };
}

/**
 * `changes` that decide `marks` of `text`, with `_` emphasis that they leave against a letter or a
 * digit written with `*`, as deciding format changes writes it (format §2.6). The view then reads
 * as the decision does, and has the same length.
 */
function withRewrites(
  text: string,
  parsed: Parsed,
  marks: readonly MarkRange[],
  changes: TextChange[],
  reader?: FormatReader,
): TextChange[] {
  const formats = marks.filter((mark) => mark.kind === 'fmt' && decidesFormat(mark));
  if (formats.length === 0 || !text.includes('_')) return changes;
  const segments = formats.flatMap((mark) => mark.segments);
  return [
    ...changes,
    ...underscoreRewrites(reader ?? formatReader(text, parsed), segments, resolve(changes)),
  ];
}

/** The newest and the original view of a text, each worked out once for an edit: the checks of
 * one edit read the same views of the text before it and after it. */
export interface Views {
  newest(text: string): DocView;
  original(text: string): DocView;
}

/** The views of the last few texts, for every edit: the text an edit leaves is the text the next one
 * starts from, so one keystroke's views of the text before it were worked out by the last. A file
 * with an inserted row reads its tables for each view, and that is not done twice for the same text. */
const recentNewest: Map<string, DocView> = new Map();
const recentOriginal: Map<string, DocView> = new Map();
const RECENT = 4;

/** Views that are each worked out once, the first time they are asked for. */
export function viewsOnce(): Views {
  const once = (make: (text: string) => DocView, recent: Map<string, DocView>) => {
    return (text: string) => {
      let view = recent.get(text);
      if (view) {
        recent.delete(text);
      } else view = make(text);
      recent.set(text, view);
      for (const old of recent.keys()) {
        if (recent.size <= RECENT) break;
        recent.delete(old);
      }
      return view;
    };
  };
  return {
    newest: once(newestViewOf, recentNewest),
    original: once(originalViewOf, recentOriginal),
  };
}

/** The views of long texts, by text: a block move or a decision asks for the views of one file's
 * text some ten times (#1062). Shorter texts are read faster than they are looked up. */
const LONG = 20_000;
const LONGEST = 2_000_000;
function remembered(make: (text: string) => DocView, recent: Map<string, DocView>) {
  return (text: string): DocView => {
    if (text.length < LONG || text.length > LONGEST) return make(text);
    let view = recent.get(text);
    if (view) recent.delete(text);
    else view = make(text);
    recent.set(text, view);
    if (recent.size > RECENT) recent.delete(recent.keys().next().value!);
    return view;
  };
}
const longNewest = new Map<string, DocView>();
const longOriginal = new Map<string, DocView>();

/** Every change accepted: no markers, no deleted text and no ledger. */
export const newestView = remembered((text) => newestViewOf(text), longNewest);

function newestViewOf(text: string): DocView {
  const parsed = parse(text);
  const rows = insertedRows(text, parsed);
  const cols = insertedCols(text, parsed);
  const lines = new Set<string>();
  const dropped: TextChange[] = [];
  if (
    parsed.marks.some((mark) => mark.kind === 'del' && /^(?:row|col)=/.test(mark.payload ?? ''))
  ) {
    // A deleted row's or column's line goes, and the blank line before the lines when it is the last.
    for (const table of tablesOfText(text, parsed)) {
      const gone = new Set<number>();
      table.deletions.forEach((deletion, i) => {
        gone.add(i);
        lines.add(deletion.mark.id);
      });
      dropped.push(...removeDeletionLines(text, table, gone));
    }
  }
  const changes: TextChange[] = parsed.marks.flatMap((mark) => {
    if (lines.has(mark.id)) return [];
    // An inserted row's marker goes with the space after it, as accepting it does.
    const row = rows.find((candidate) => candidate.mark === mark);
    if (row) return [{ ...row.marker, insert: '' }];
    // An inserted column's marker goes with the space after it, as accepting it does.
    const col = cols.find((candidate) => candidate.mark === mark);
    return col ? [{ ...col.marker, insert: '' }] : mark.segments.flatMap(hiddenBy(text, mark));
  });
  changes.push(...dropped);
  return viewOf(
    text,
    withRewrites(text, parsed, parsed.marks, [...changes, ...ledgerChanges(parsed)]),
  );
}

/** A change that makes the original view: `opener` is the marker, with its carrier, whose old
 * text it brings back, for a deletion or a substitution. */
interface OriginalChange extends TextChange {
  opener?: Range;
}

/** The changes that make the original view of `text` (see `originalView`), sorted, outer ones
 * only. `parsed` is `parse(text)`, when the caller has it. */
export function originalChanges(
  text: string,
  parsed: Parsed = parse(text),
  /** False to keep the format changes and the ledger, which a second step undoes. */
  formats = true,
  /** False to keep the block break that a rejected insertion of whole blocks takes with it
   * (`rejectedInsertion`): the original view as it was read before #1826. */
  breaks = true,
): OriginalChange[] {
  const changes: OriginalChange[] = [];
  const deletions = parsed.marks.flatMap((mark) => (mark.kind === 'del' ? mark.segments : []));
  const eol = eolOf(text, parsed.ledgerRange);
  // Restored text has the file's line breaks, as rejecting writes it, and the marks that the old
  // text of a replacement holds are rejected too (format §3.12).
  const restored = (mark: MarkRange, segment: Segment) => originalText(text, parsed, mark, segment);
  // The rows of a table: inserted rows go, deleted rows and the old place of a moved row come back.
  const handled = new Set<string>();
  const isRow = (mark: MarkRange) =>
    (mark.kind === 'ins' && mark.payload === 'row') ||
    (mark.kind === 'del' && /^row=/.test(mark.payload ?? ''));
  if (parsed.marks.some(isRow)) {
    for (const table of tablesOfText(text, parsed)) {
      const ids = rowMarkIds(table);
      if (ids.size === 0) continue;
      const done = decideRows(text, parsed, table, ids, 'reject', eol, true);
      changes.push(...done.changes);
      for (const id of ids) handled.add(id);
    }
  }
  const isCol = (mark: MarkRange) =>
    (mark.kind === 'ins' && mark.payload === 'col') ||
    (mark.kind === 'del' && /^col=/.test(mark.payload ?? ''));
  if (parsed.marks.some(isCol)) {
    for (const table of tablesOfText(text, parsed)) {
      const ids = colMarkIds(table);
      if (ids.size === 0) continue;
      // The mark of an alignment change is kept at the end of the header's last cell for the second step of
      // the original view, which undoes it there; a view that hides it here hides it where it stands.
      const done = decideCols(text, parsed, table, ids, 'reject', true, !formats);
      changes.push(...done.changes);
      for (const id of ids) handled.add(id);
    }
  }
  for (const mark of parsed.marks) {
    if (!formats && mark.kind === 'fmt') continue;
    if (handled.has(mark.id)) continue;
    for (const segment of mark.segments) {
      if (mark.kind === 'ins' && segment.close) {
        // Everything inside an insertion goes with it, other people's marks included, and the
        // block break that came with whole blocks.
        const reach = breaks
          ? rejectedInsertion(text, parsed, mark, segment)
          : wholeSegment(segment, '');
        changes.push({ ...reach, insert: '' });
      } else if (mark.kind === 'sub') {
        changes.push({
          ...wholeSegment(segment, restored(mark, segment)),
          opener: openerRange(segment),
        });
      } else if (mark.kind === 'del') {
        const opener = openerRange(segment);
        changes.push({ ...opener, insert: restored(mark, segment), opener });
      } else if (mark.kind === 'split') {
        // The break after it, and the prefix of the block that follows, were inserted with it. So
        // was the deletion of the break that someone recorded after it.
        const to = splitEnd(text, segment.open, deletions, parsed.ledgerRange?.from);
        changes.push({ from: segment.open.from, to, insert: '' });
      } else changes.push(...hiddenBy(text, mark)(segment));
    }
  }
  // Text a row's rearranging writes where the ledger starts is not hidden by it.
  return resolve(joinPoints(formats ? [...changes, ...ledgerChanges(parsed)] : changes));
}

/** Every change rejected: inserted text gone, deleted and replaced text back, and no ledger. A
 * format change's markers are hidden, and its operations are not undone: what typing with Track
 * Changes off checks itself against, as it types the same into both. */
export function originalViewOfText(text: string, breaks = true): DocView {
  const changes = originalChanges(text, parse(text), true, breaks);
  return { text: applyChanges(text, changes), map: positionMap(changes) };
}

/**
 * Every change rejected: inserted text gone, deleted and replaced text back, format changes undone,
 * and no ledger. The format changes are undone after the rest, as rejecting all does, since a
 * deletion that comes back can hold the syntax a format change undoes (format §2.6). One that can't
 * be undone, as when its syntax is no longer there, keeps its text as it is.
 */
export const originalView = remembered((text) => originalViewOf(text), longOriginal);

/**
 * The original view with the block break that a rejected insertion of whole blocks takes with it
 * kept, as it was read before #1826: what Track Changes checks a write against where text typed in
 * the blank lines between two blocks is written as a block's insertion. The view without those
 * blank lines is the one the file then has, which no reader tells from the other.
 */
export function originalViewKeepingBreaks(text: string): DocView {
  return originalViewOf(text, false);
}

function originalViewOf(text: string, breaks = true): DocView {
  const parsed = parse(text);
  if (!parsed.marks.some((mark) => mark.kind === 'fmt')) return originalViewOfText(text, breaks);
  const first = originalChanges(text, parsed, false, breaks);
  const maps = [positionMap(first)];
  let current = applyChanges(text, first);
  // A format change inside another is undone first, as rejecting them one by one does: the outer
  // one's syntax stands around the inner one's. Those that hold no other go together.
  for (let round = 0; ; round++) {
    const read = parse(current);
    const formats = read.marks.filter((mark) => mark.kind === 'fmt');
    const last = formats.length === 0 || round > formats.length;
    const reader = formatReader(current, read);
    const inner = formats.filter(
      (mark) => !formats.some((other) => other !== mark && holds(mark, other)),
    );
    const undone = resolve([
      ...(last ? formats : inner).flatMap((mark) =>
        mark.segments.flatMap((segment) =>
          last ? hiddenBy(current, mark)(segment) : undoneFormat(reader, mark, segment),
        ),
      ),
      ...(last ? ledgerChanges(read) : []),
    ]);
    const changes = last ? undone : resolve(withRewrites(current, read, inner, undone, reader));
    maps.push(positionMap(changes));
    current = applyChanges(current, changes);
    if (last) break;
  }
  return {
    text: current,
    map: {
      toSource: (pos, assoc = 1) => maps.reduceRight((at, map) => map.toSource(at, assoc), pos),
      fromSource: (pos) => maps.reduce((at, map) => map.fromSource(at), pos),
    },
  };
}

/** Whether a segment of `outer` holds a segment of `inner`, markers and all. */
function holds(outer: MarkRange, inner: MarkRange): boolean {
  return outer.segments.some((o) =>
    inner.segments.some((i) => {
      const end = (o.close ?? openerRange(o)).to;
      return o.open.from <= i.open.from && (i.close ?? openerRange(i)).to <= end;
    }),
  );
}

/** The changes that undo one segment of a format change, or that hide its markers when it can't
 * be undone. */
function undoneFormat(reader: FormatReader, mark: MarkRange, segment: Segment): TextChange[] {
  if (!decidesFormat(mark)) return hideMarkers(reader.text, segment);
  try {
    return formatDecision(reader, mark, segment, 'reject');
  } catch (error) {
    if (error instanceof EditError) return hiddenBy(reader.text, mark)(segment);
    throw error;
  }
}

/** How a mark is written in CriticMarkup: what replaces its opener and its closer. */
function notation(
  mark: MarkRange,
  segment: Segment,
  entries: readonly { by: Handle; text: string }[],
  parsed: Parsed,
): { open: string; close: string } {
  const tag = `[${mark.id} ${mark.entry.by}]`;
  const comment = entries.map((e) => `{>>[${mark.id} ${e.by}] ${e.text}<<}`).join('');
  const lastSegment = mark.segments.at(-1) === segment;
  switch (mark.kind) {
    case 'ins':
      return segment.close ? { open: '{++', close: `++}${tag}` } : { open: '', close: '' };
    case 'sub':
      return { open: `{~~${plainPayload(segment.payload ?? '')}~>`, close: `~~}${tag}` };
    case 'del':
      return { open: `{--${plainPayload(segment.payload ?? '')}--}${tag}`, close: '' };
    case 'hl':
      return { open: '{==', close: `==}${tag}` };
    case 'fmt': {
      // A format change is named by the operations that rejecting it undoes. A block's syntax
      // stays as it reads, so the name follows the block, and a box's mark stands for itself.
      const named = `{>>${noteOf(mark, parsed)}<<}`;
      if (!segment.close) return { open: named, close: '' };
      const ops = parseFormatOps(segment.payload ?? mark.payload ?? '');
      if (ops.some((op) => op.name === 'was' || op.name === 'align')) {
        return { open: '', close: named };
      }
      return { open: '{==', close: `==}${named}` };
    }
    case 'cmt':
      return segment.close
        ? { open: '{==', close: `==}${lastSegment ? comment : ''}` }
        : { open: lastSegment ? comment : '', close: '' };
    default:
      return { open: '', close: '' };
  }
}

/** A format change's name in the review view: its id, its author and its operations. */
function noteOf(mark: MarkRange, parsed: Parsed): string {
  const ops = mark.segments[0]?.payload ?? mark.payload ?? '';
  if (/^align=/.test(ops)) {
    return `[${mark.id} ${mark.entry.by}] Formatted: ${alignLabel(alignChange(parsed, mark))}`;
  }
  return `[${mark.id} ${mark.entry.by}] Formatted: ${ops}`;
}

/** The comment of a thread and then its replies, in order, as the review view shows them. Empty
 * when `id` is no thread. */
export function threadEntries(
  parsed: Parsed,
  id: string,
): { by: Handle; at: Time; text: string }[] {
  const thread = parsed.ledger.comments.find((candidate) => candidate.id === id);
  if (thread === undefined) return [];
  return [
    { by: thread.by, at: thread.at, text: thread.text },
    ...thread.replies.map(({ by, at, text }) => ({ by, at, text })),
  ];
}

/** What the review view says of a thread: its comment and replies, and for a resolved thread a
 * last comment by whoever resolved it, `Resolved: <time>` (format §8). */
function reviewEntries(parsed: Parsed, id: string): { by: Handle; text: string }[] {
  const entries: { by: Handle; text: string }[] = threadEntries(parsed, id);
  const resolved = parsed.ledger.comments.find((thread) => thread.id === id)?.resolved;
  if (resolved) entries.push({ by: resolved.by, text: `Resolved: ${resolved.at}` });
  return entries;
}

/**
 * The newest text with every pending change in CriticMarkup, each followed by its id and author
 * in brackets, and a comment's text after the text it covers, then each reply to it, written as
 * a comment of its own with the thread's id and the author of the reply. This is what agents read.
 */
export function reviewView(text: string): string {
  const parsed = parse(text);
  const changes: TextChange[] = [];
  // A format change that accept and reject don't decide is no change to name, and nor is one
  // that has no text left, only its syntax (`****`, `[](url)`).
  const named = (mark: MarkRange, segment: Segment) =>
    mark.kind === 'fmt' && decidesFormat(mark) && !syntaxOnly(text, mark, segment);
  // The highlights of format changes: a segment of text that one changes, not a block.
  const highlights = parsed.marks.flatMap((mark) =>
    mark.segments
      .filter((segment) => named(mark, segment) && segment.close && !changesBlock(mark, segment))
      .map((segment) => ({ mark, segment })),
  );
  const within = (inner: Segment, outer: Segment) =>
    inner !== outer &&
    outer.open.from <= inner.open.from &&
    (inner.close ?? openerRange(inner)).to <= (outer.close ?? outer.open).to;
  // A format change inside another's highlight is named in that one's note, after its text, as
  // CriticMarkup has no highlight inside another: each segment by the outermost highlight it is in.
  const heldBy = (mark: MarkRange, segment: Segment) => {
    const outer = highlights.filter((h) => h.mark !== mark && within(segment, h.segment));
    return outer.find(
      (h) => !outer.some((other) => other !== h && within(h.segment, other.segment)),
    );
  };
  const held = new Map<Segment, MarkRange[]>();
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      if (!named(mark, segment)) continue;
      const outer = heldBy(mark, segment);
      if (!outer) continue;
      const marks = held.get(outer.segment) ?? [];
      if (!marks.includes(mark) && mark !== outer.mark) marks.push(mark);
      held.set(outer.segment, marks);
    }
  }
  // The ledger goes first among the changes: a note at the end of the body goes in front of it.
  changes.push(...ledgerChanges(parsed));
  const rows = insertedRows(text, parsed);
  const cols = insertedCols(text, parsed);
  for (const mark of parsed.marks) {
    const row = rows.find((candidate) => candidate.mark === mark);
    if (row) {
      changes.push({ ...row.marker, insert: '' });
      continue;
    }
    const col = cols.find((candidate) => candidate.mark === mark);
    if (col) {
      changes.push({ ...col.marker, insert: '' });
      continue;
    }
    for (const segment of mark.segments) {
      let { open, close } = notation(mark, segment, reviewEntries(parsed, mark.id), parsed);
      if (mark.kind === 'fmt' && (!named(mark, segment) || heldBy(mark, segment))) {
        open = close = '';
      }
      // The old text of a replacement holds other people's marks: it shows as their changes would
      // leave it, and a note names them, so that they can be decided by id (format §8).
      const site = mark.kind === 'sub' ? payloadAt(parsed, mark, segment) : undefined;
      if (site) {
        const marks = site.marks.filter((held) => held.kind !== 'hl');
        open = `{~~${newestOfPayload(
          site.text,
          ledgerForSite(parsed, site),
          prefixBefore(text, segment.open.from),
        )}~>`;
        const names = marks.map((held) => `[${held.id} ${held.entry.by}]`);
        const last = names.pop();
        const note = names.length > 0 ? `${names.join(', ')} and ${last}` : last;
        if (note !== undefined && mark.segments.at(-1) === segment) {
          close += `{>>[${mark.id} ${mark.entry.by}] Its old text holds ${note}<<}`;
        }
      }
      const inside = held.get(segment);
      if (inside)
        close = close.replace(/<<}$/, `; ${inside.map((m) => noteOf(m, parsed)).join('; ')}<<}`);
      changes.push({ ...openerRange(segment), insert: open });
      if (segment.close) changes.push({ ...closerRange(text, segment.close), insert: close });
    }
  }
  // An inserted row's cells are inserted text, and a note follows the row (format §8).
  for (const row of rows) {
    const line = row.table.rows[row.index];
    const tag = `[${row.mark.id} ${row.mark.entry.by}]`;
    for (const cell of line?.cells.slice(0, row.table.aligns.length) ?? []) {
      // CriticMarkup has no change inside another: the text between the changes in the cell is
      // inserted text, in pieces, and the changes stand between them.
      for (const piece of pieces(parsed, row.mark, cell.textFrom, cell.textTo)) {
        writeAt(changes, piece.from, '{++');
        writeAt(changes, piece.to, '++}');
      }
    }
    const twin = row.table.deletions.find((d) => d.mark.id === row.mark.entry.move);
    const was = twin ? (twin.position > row.index ? twin.position - 1 : twin.position) : 0;
    const label = twin ? `Moved row from row ${was}` : 'Inserted row';
    writeAt(changes, row.table.rows[row.index]?.to ?? row.row.to, `{>>${tag} ${label}<<}`);
  }
  // An inserted column's cells are inserted text, and its note follows the text of its header cell.
  for (const col of cols) {
    const tag = `[${col.mark.id} ${col.mark.entry.by}]`;
    col.table.rows.forEach((line, index) => {
      const cell = line.cells[col.col];
      if (!cell) return;
      for (const piece of pieces(parsed, col.mark, cell.textFrom, cell.textTo)) {
        writeAt(changes, piece.from, '{++');
        writeAt(changes, piece.to, '++}');
      }
      if (index !== 0) return;
      const twin = col.table.deletions.find((d) => d.mark.id === col.mark.entry.move);
      const was = twin ? (twin.position - 1 > col.col ? twin.position - 1 : twin.position) : 0;
      const label = twin ? `Moved column from column ${was}` : 'Inserted column';
      writeAt(changes, cell.textTo, `{>>${tag} ${label}<<}`);
    });
  }
  changes.push(...deletedRowsView(text, parsed, changes, eolOf(text, parsed.ledgerRange)));
  changes.push(...deletedColsView(text, parsed, changes));
  return applyChanges(text, resolve(changes));
}

/**
 * The deleted columns of every table as the review view writes them: back at their places, with their
 * cells as deleted text and a note after the text of the header's, and the deletion lines gone
 * (format §8). A column that is the old place of a move says where it went.
 */
function deletedColsView(text: string, parsed: Parsed, changes: TextChange[]): TextChange[] {
  if (!parsed.marks.some((mark) => mark.kind === 'del' && /^col=/.test(mark.payload ?? ''))) {
    return [];
  }
  const extra: TextChange[] = [];
  for (const table of tablesOfText(text, parsed)) {
    const lines = table.deletions
      .map((deletion, line) => ({ deletion, line }))
      .filter(({ deletion }) => deletion.axis === 'col');
    if (lines.length === 0) continue;
    const grid = gridOf(text, table);
    let cur: ColItem[] = Array.from({ length: table.aligns.length }, (_, src) => ({ src }));
    let positions = table.deletions.map((d) => (d.axis === 'col' ? d.position - 1 : d.position));
    for (const { deletion, line } of lines.toReversed()) {
      const cells = deletedColCells(deletion.mark.payload);
      const link = deletion.mark.entry.move;
      const copy = link === undefined ? undefined : table.colMarks.find((c) => c.mark.id === link);
      const what = copy === undefined ? 'Deleted column' : `Moved column to column ${copy.col + 1}`;
      const tag = `[${deletion.mark.id} ${deletion.mark.entry.by}]`;
      const index = Math.min(Math.max(positions[line] ?? 0, 0), cur.length);
      const item: ColItem = {
        text: (k) => {
          const content = cells[k] ?? '';
          if (k === 1) return content;
          const shown = content.trim();
          const note = k === 0 ? `{>>${tag} ${what}<<}` : '';
          return ` ${shown === '' ? '' : `{--${shown}--}`}${note} `;
        },
      };
      cur = [...cur.slice(0, index), item, ...cur.slice(index)];
      positions = positions.map((p, k) => (k === line ? p : afterWriting(p, index, k, line)));
    }
    const all = new Set(lines.map(({ line }) => line));
    for (const change of [
      ...columnChanges(text, grid, cur),
      ...removeDeletionLines(text, table, all),
    ]) {
      if (change.from === change.to) writeAt(changes, change.from, change.insert);
      else extra.push(change);
    }
  }
  return extra;
}

/** The stretches of `from`..`to` that no mark other than `row` has a marker in, outermost marks
 * with all they hold left out, the empty ones too. */
function pieces(parsed: Parsed, row: MarkRange, from: number, to: number): Range[] {
  const spans: Range[] = [];
  for (const mark of parsed.marks) {
    if (mark === row) continue;
    for (const segment of mark.segments) {
      const end = (segment.close ?? segment.open).to;
      if (segment.open.from < to && end > from) spans.push({ from: segment.open.from, to: end });
    }
  }
  spans.sort((a, b) => a.from - b.from || b.to - a.to);
  const out: Range[] = [];
  let at = from;
  for (const span of spans) {
    if (span.from > at) out.push({ from: at, to: span.from });
    at = Math.max(at, span.to);
  }
  if (to > at) out.push({ from: at, to });
  return out.filter((piece) => piece.to > piece.from);
}

/** Writes `insert` at `at` among `changes`: in front of the change that starts there, which would
 * otherwise cover it, or as a change of its own. */
function writeAt(changes: TextChange[], at: number, insert: string): void {
  const starts = changes.find((change) => change.from === at && change.to > at);
  if (starts) starts.insert = insert + starts.insert;
  else changes.push({ from: at, to: at, insert });
}

/** Whether a segment of a format change changes a block's type, indent or box, not its text. */
function changesBlock(mark: MarkRange, segment: Segment): boolean {
  return parseFormatOps(segment.payload ?? mark.payload ?? '').some((op) => op.name === 'was');
}

/** Whether a segment of a format change holds syntax alone: delimiters, a code change's backticks
 * and a link's brackets and URL, with no text between them, and no change that could bring some
 * back. */
export function syntaxOnly(text: string, mark: MarkRange, segment: Segment): boolean {
  if (!segment.close) return false;
  const content = text.slice(segment.open.to, segment.close.from);
  if (content.includes('<!--')) return false;
  const code = parseFormatOps(segment.payload ?? mark.payload ?? '').some(
    (op) => op.name === 'code',
  );
  const syntax = code ? /[\s*_~`[\]]/g : /[\s*_~[\]]/g;
  return content.replace(/\]\([^)]*\)/g, '').replace(syntax, '') === '';
}

/**
 * The deleted rows of every table as the review view writes them: back at their places, with their
 * cells as deleted text and a note after them, and the deletion lines gone (format §8). A row that is
 * the old place of a move says where it went. The header's place is the row under it. The notes
 * already in `changes` stay in front of what is written after the same row.
 */
function deletedRowsView(
  text: string,
  parsed: Parsed,
  changes: TextChange[],
  eol: string,
): TextChange[] {
  if (!parsed.marks.some((mark) => mark.kind === 'del' && /^row=/.test(mark.payload ?? '')))
    return [];
  const extra: TextChange[] = [];
  for (const table of tablesOfText(text, parsed)) {
    const lines = table.deletions
      .map((deletion, line) => ({ deletion, line }))
      .filter(({ deletion }) => deletion.axis === 'row');
    if (lines.length === 0) continue;
    const cur: RowItem[] = table.rows.map((_, src) => ({ src }));
    let positions = table.deletions.map((d) => d.position);
    for (const { deletion, line } of lines.toReversed()) {
      const row = deletedRowText(deletion.mark.payload);
      let shown = row;
      const read = readRowCells(row, 0, row.length).cells.slice(0, table.aligns.length);
      for (const cell of read.toReversed()) {
        if (cell.textFrom >= cell.textTo) continue;
        shown = `${shown.slice(0, cell.textFrom)}{--${shown.slice(cell.textFrom, cell.textTo)}--}${shown.slice(cell.textTo)}`;
      }
      const link = deletion.mark.entry.move;
      const copy = link === undefined ? -1 : table.rows.findIndex((r) => r.insertion?.id === link);
      const what = copy === -1 ? 'Deleted row' : `Moved row to row ${copy}`;
      const tag = `[${deletion.mark.id} ${deletion.mark.entry.by}]`;
      const index = Math.min(Math.max(positions[line] ?? 0, 1), cur.length);
      cur.splice(index, 0, { text: `${shown}{>>${tag} ${what}<<}` });
      positions = positions.map((p, k) => (k === line ? p : afterWriting(p, index, k, line)));
    }
    const all = new Set(lines.map(({ line }) => line));
    const written = [
      ...arrangeRows(text, table, cur, eol),
      ...removeDeletionLines(text, table, all),
    ];
    for (const change of written) {
      if (change.from === change.to) writeAt(changes, change.from, change.insert);
      else extra.push(change);
    }
  }
  return extra;
}
