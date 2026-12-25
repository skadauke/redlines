// Format changes (format §2.6): formatting that changes while the words stay the same. With Track
// Changes on, a change is a `fmt` mark around the text, whose payload says what rejecting it undoes.
// With it off, the same syntax goes through `untrackedEdit`, and no mark is written. Block format
// changes (a block's type, an indent, a box) are planned in format-blocks.ts and written here.
//
// - Adding a format writes its syntax (`**`, `*`, `~~`, backticks, `[`…`](…)`) right against the
//   first and last characters of the text, and the markers right against the syntax. Text that has
//   the format already is left out, and a piece that would cross the edge of another format, a link
//   or a table cell is cut there. A format around all of another goes outside its syntax.
// - Removing a format takes all of its run, and the markers stand where its syntax stood.
// - A mark holds an insertion, a substitution or another format change only with text of its own on
//   both sides of it. Otherwise the range is cut at its edge, because rejecting the insertion would
//   leave `****`, or `** text**`, and markers would cross.
// - Another person's pending change in the paragraph refuses the change, unless all of the text is
//   in the author's own insertion, where the syntax is written as typed text, with no mark. A format
//   change of the author's own that is turned back goes away.
// - Each block has its marks, with one id for the pieces at one depth, and all of them share a group.
//
// Whatever a change comes to is tried before it is written, on its block by itself (the whole list,
// table or block quote, or the paragraph), and refused if it does not come out: it reads as the same
// plain text in every order of decisions of every mark there, which is where a delimiter that opens
// nothing shows up, and rejecting it gives back the bytes. The marks of an inline change's block
// that are apart from it, words changed in a paragraph of their own (format-apart.ts), are left
// pending while the others are tried: no decision of theirs can make it read otherwise. Nothing is
// repaired when a decision is made later. A line that defines a link is not formatted.

import { withDialect } from './dialect.ts';
import { definitionAt } from './definitions.ts';
import {
  breakEnd,
  breakStart,
  closerRange,
  frontMatterEnd,
  lineEnd,
  lineStart,
  nextLineStart,
  lineStartKind,
  openerRange,
  prefixLength,
  scaffold,
} from './blocks.ts';
import { blankAfter, blankBefore } from './blank-lines.ts';
import { excerptOf, type Excerpt } from './excerpt.ts';
import { leadKept } from './lead-kept.ts';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, acceptMarks, reject, rejectMarks } from './decide.ts';
import { readHtml } from './micromark-read.ts';
import {
  addPerson,
  assertNoMarkup,
  changesBetween,
  commitEdit,
  eolOf,
  inEol,
  snapOut,
  spliceRepairs,
  workingLedger,
} from './edit-support.ts';
import { EditError } from './errors.ts';
import { holdsMisreadItem, marksApart, segmentName } from './format-apart.ts';
import type { Apart } from './format-apart.ts';
import {
  assertCalloutType,
  BLOCK_UNTRACKED_WHAT,
  BOX_IN_HEADING,
  TAKES_IN,
  isBlockOp,
  narrowerMovePlanned,
  narrowerOrAsBefore,
  planBlock,
} from './format-blocks.ts';
import { isAlignPoint } from './align-point.ts';
import { maxOf, minOf } from './many.ts';
import { cellAt, cellName, cellOfEdits, scopeOf } from './table-cells.ts';
import { recordIds, theirsKeptOut, widenedAtOnce } from './edits-widen.ts';
import { besideGrid } from './grid-beside.ts';
import { GRID_TRACK, closedUnder, gridEdits, gridParts, gridsStand } from './grid-table.ts';
import type { GridEdits } from './grid-table.ts';
import { quoteLevel, quoteLevelEdits } from './quote-level.ts';
import { unitsOf } from './widen-units.ts';
import type { Unit } from './widen-units.ts';
import { foldsOwn, refusedFor, widenedCellFormat } from './table-widen.ts';
import { THEIRS_FIRST } from './takes-in.ts';
import {
  heardAsTables,
  ordersDifferNear,
  ordersReadNear,
  ordersReadOtherwiseNear,
  readsOtherMicromark,
  forgetWidenings,
  readsOtherExactly,
  forgetWideningsBetween,
  Untrackable,
  widen,
  widenedSoFar,
} from './widen.ts';
import {
  DELIMITER,
  INLINE_FORMATS,
  closingOf,
  encodeValue,
  opsOf,
  removedOp,
} from './format-ops.ts';
import type { BlockType, FormatOp, InlineFormat, ParsedFormatOp } from './format-ops.ts';
import {
  LINES_ABOVE,
  SYNTAX,
  TEXT,
  charAfter,
  charBefore,
  endOf,
  formatReader,
  inFile,
  indexAt,
  isOlderPunctuation,
  isPunctuation,
  isRawParagraph,
  isSpace,
  paragraphsIn,
  plainBody,
  plainParagraphs,
  readLayout,
  squashSpaces,
  startOf,
} from './format-reader.ts';
import type { FormatReader, Layout, Span } from './format-reader.ts';
import { LOST_SYNTAX, inOrder, overlaps, refused, segmentChanges, urlIn } from './format-undo.ts';
import { idsIn, newId } from './ids.ts';
import { encodePayload } from './payload.ts';
import {
  DELIMITER_ROW,
  definedLabels,
  inspectPlace,
  isWord,
  paragraphRange,
  visible,
} from './inline.ts';
import type { Place } from './inline.ts';
import { normalizeLedger } from './ledger-order.ts';
import { markerRanges } from './markers.ts';
import { serializeLedger, setLedger } from './ledger-write.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import { fineEdits as trackedEdits, type TrackedEdits } from './track.ts';
import type {
  EditContext,
  Ledger,
  MarkEntry,
  MarkRange,
  Parsed,
  DocView,
  Person,
  Range,
  Segment,
  TextChange,
} from './types.ts';
import { nameOf, untrackedEdit } from './untracked.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { newestView, originalView, originalViewOfText } from './views.ts';
import type { UntrackedContext } from './untracked.ts';

export type { FormatOp } from './format-ops.ts';

const FLANK = 'A marker here would change how the text next to it is emphasized.';

const READS_OTHERWISE =
  "This formatting can't be written here: Markdown would read the text next to it differently.";

const JOINS =
  'Rejecting the line break after your new paragraph would join the text below to it, which this change would read otherwise. Accept your new paragraph and its line break first.';
const JOINS_MARKED =
  'A pending change stands in the lines just below your new paragraph, which its line break parts it from. Accept or reject it, your new paragraph and its line break first.';

/** Code on a picture or a link writes its Markdown source in code, which shows in place of the
 * picture or the link (#2083). */
export const CODE_PICTURE = "Code would show the picture's Markdown instead of the picture.";
export const CODE_LINK = "Code would show the link's Markdown instead of the link.";
const IN_CODE_SPAN = "Text inside code can't be formatted. Select the whole code span instead.";

const IN_VERBATIM = "Text inside code, an HTML block or an HTML comment can't be formatted.";

const IN_PARAGRAPH = 'Accept or reject the changes in this paragraph first.';

/** Why a quote put around blocks isn't tracked: no unit holds the blocks (more than eight, or a
 * pending change of another person's at their edge). The editor asks to make it without tracking. */
const QUOTE_NOT_TRACKED =
  "These blocks can't be put in a quote as a tracked change here. Accept or reject the pending changes next to them first, or quote fewer blocks.";
/** The same, for a quote taken off blocks. */
const UNQUOTE_NOT_TRACKED =
  "These blocks can't be taken out of their quote as a tracked change here. Accept or reject the pending changes next to them first, or take fewer blocks out.";

const HOLDER_UNTRACKED =
  "Text in a pending insertion can't be formatted with Track Changes off. Accept or reject it first, or turn on Track Changes.";

const BARE_ROW = 'A row of a table needs a leading | to hold a format change.';

const BOX_START =
  'A pending change starts the text of this task item, after its box. Decide it first, or format text after its first word.';

const STRADDLES =
  'This formatting starts and ends on different sides of a pending change. Accept or reject that change first.';

const REFERENCE = "This link's address is defined elsewhere in the file. Change it there.";

const DEFINES = 'This line defines a link.';
/** How far above a paragraph a pending change is looked for, for one that brings back what makes
 * its line a definition (the `[label]` that a deletion takes, with a blank line after it). */
const ABOVE_A_DEFINITION = 200;

const STRAY_TAG = 'A <sub> or <sup> tag has no partner here. Fix the tags in Plain first.';

/** A stretch of the visible text. */
type Piece = Range;

/** Where the opening syntax that holds `index` starts, when all of what it opens is before `to`. */
function opensBefore(layout: Layout, index: number, to: number): number | undefined {
  for (const { open, close } of layout.spans) {
    if (open.from <= index && index < open.to && close.to <= to) return open.from;
  }
  for (const link of layout.links) if (link.from === index && link.to <= to) return link.from;
  return undefined;
}

/** Where the closing syntax that holds `index` ends, when all of what it closes is after `from`. */
function closesAfter(layout: Layout, index: number, from: number): number | undefined {
  for (const { open, close } of layout.spans) {
    if (close.from <= index && index < close.to && open.from >= from) return close.to;
  }
  for (const link of layout.links) {
    if (link.text.to <= index && index < link.to && link.from >= from) return link.to;
  }
  return undefined;
}

/**
 * A piece without what stands at its ends that is not its text: white space, the prefix of a line,
 * and syntax whose other end is not in the piece. A format goes right against the text.
 */
function trimmed(layout: Layout, piece: Piece): Piece | undefined {
  const { v, roles } = layout;
  let { from, to } = piece;
  while (from < to) {
    if (roles[from] === TEXT && !isSpace(v[from])) break;
    const start = roles[from] === SYNTAX ? opensBefore(layout, from, to) : undefined;
    if (start !== undefined) {
      from = start;
      break;
    }
    from++;
  }
  while (to > from) {
    if (roles[to - 1] === TEXT && !isSpace(v[to - 1])) break;
    const end = roles[to - 1] === SYNTAX ? closesAfter(layout, to - 1, from) : undefined;
    if (end !== undefined) {
      to = end;
      break;
    }
    to--;
  }
  return from < to ? { from, to } : undefined;
}

/** A piece that stops inside what takes no marker reaches over all of it: an entity, an image, a
 * code span (format §3.5). */
function overAtoms(layout: Layout, piece: Piece): Piece {
  let { from, to } = piece;
  const atoms: Range[] = layout.hits.filter((hit) => hit.refuse === undefined && !hit.text);
  for (const span of layout.spans) {
    if (span.format === 'code') atoms.push({ from: span.open.from, to: span.close.to });
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const atom of atoms) {
      if (atom.from < from && from < atom.to) {
        from = atom.from;
        changed = true;
      }
      if (atom.from < to && to < atom.to) {
        to = atom.to;
        changed = true;
      }
    }
  }
  return { from, to };
}

/** What a piece must nest with: all of it inside `inner`, or all of `outer` inside the piece. When
 * `always` is set, the second will not do either, and the piece is cut around it. When `edge` is set
 * (a mark, whose decision can take its text or syntax away), the second will do only with text of
 * the piece on either side of it: the syntax of the piece stays against text that no decision of it
 * takes, and its markers can't cross the markers of the mark. */
interface Nester {
  outer: Range;
  inner: Range;
  always?: boolean;
  edge?: boolean;
}

function crosses(piece: Piece, { outer, inner, always, edge }: Nester): boolean {
  if (piece.to <= outer.from || piece.from >= outer.to) return false;
  if (inner.from <= piece.from && piece.to <= inner.to) return false;
  if (always) return true;
  if (!(piece.from <= outer.from && outer.to <= piece.to)) return true;
  return edge === true && (piece.from === outer.from || piece.to === outer.to);
}

/** The piece, cut at what it crosses. */
function nested(layout: Layout, start: Piece, nesters: readonly Nester[]): Piece[] {
  const done: Piece[] = [];
  const todo = [start];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const piece = trimmed(layout, next);
    if (!piece) continue;
    const { from, to } = piece;
    const crossed = nesters.find((nester) => crosses(piece, nester));
    if (!crossed) done.push(piece);
    else if (from < crossed.inner.from) {
      todo.push({ from: crossed.inner.from, to }, { from, to: crossed.outer.from });
    } else todo.push({ from: crossed.outer.to, to }, { from, to: crossed.inner.to });
  }
  return done.toSorted((a, b) => a.from - b.from);
}

/** `piece` without the ranges. */
function without(piece: Piece, ranges: readonly Range[]): Piece[] {
  let pieces = [piece];
  for (const range of ranges) {
    pieces = pieces.flatMap((p) => {
      if (!overlaps(p, range)) return [p];
      const left = { from: p.from, to: Math.min(p.to, range.from) };
      const right = { from: Math.max(p.from, range.to), to: p.to };
      return [left, right].filter((part) => part.from < part.to);
    });
  }
  return pieces;
}

/** A pending insertion or substitution, in the visible text of a paragraph. */
interface Holder extends Range {
  mark: MarkRange;
  own: boolean;
}

/** A segment of a format change, in the visible text of a paragraph. */
interface FormatSegment extends Range {
  mark: MarkRange;
  segment: Segment;
  ops: ParsedFormatOp[];
  own: boolean;
}

/** One thing a format change does, in offsets of the file. */
type Step =
  /** Syntax around text that had none. */
  | {
      kind: 'wrap';
      at: number;
      a: number;
      b: number;
      /** Where the opener goes: `a`, or at the end of the line before. */
      opener: number;
      left: string;
      right: string;
      op: string;
      /** The insertion of the author's own that holds it, where no mark is written. */
      own?: string;
    }
  /** Syntax taken away. */
  | {
      kind: 'unwrap';
      at: number;
      opens: Range;
      closes: Range;
      opener: number;
      op: string;
      /** How many other removals of this change are around it. */
      depth: number;
      own?: string;
    }
  /** A link's address changed. */
  | {
      kind: 'relink';
      at: number;
      outer: Range;
      opener: number;
      url: Range;
      insert: string;
      op: string;
    }
  /** A format change of the author's own changed in place. */
  | { kind: 'edit'; at: number; changes: TextChange[]; id: string; kept: boolean }
  /** A block format change: its changes, with the markers given, or with none the syntax alone. */
  | {
      kind: 'block';
      at: number;
      write: (open: string, close: string) => TextChange[];
      /** With Track Changes off: changes written as they are, of a block that ends at `end`. */
      direct?: { changes: TextChange[]; end: number; onBoxLine?: TextChange[] };
    };

/** What the planning of one change works with. */
interface Planning extends FormatReader {
  parsed: Parsed;
  /** Whose own marks are changed in place. Nobody's, with Track Changes off. */
  me: string | undefined;
  /** Whose pending changes don't keep a paragraph from being formatted: the author's. */
  owner: string | undefined;
  author: Person | undefined;
  tracked: boolean;
  /** The original view, every pending change rejected, once something has asked for it. */
  original?: DocView;
  /** The newest view, once something has asked for it. */
  newest?: DocView;
  /** The spans of all marks, once asked for. */
  spans?: Range[];
}

function holdersIn(planning: Planning, layout: Layout): Holder[] {
  const holders: Holder[] = [];
  for (const mark of planning.parsed.marks) {
    if (mark.kind !== 'ins' && mark.kind !== 'sub') continue;
    for (const segment of mark.segments) {
      if (!segment.close) continue;
      const start = segment.carrier?.to ?? segment.content.from;
      if (segment.content.to <= layout.range.from || start >= layout.range.to) continue;
      holders.push({
        mark,
        // A move's copy that holds the block whole (`copyHolding`) is no insertion of the mover's own
        // (format §3.14): her format change there is a mark of its own, which rejecting the move
        // takes back with the copy (#1517). Elsewhere it is her insertion, as before.
        own:
          mark.entry.by === planning.me &&
          (!isCopy(mark) || copyHolding(planning, layout.range) !== mark.entry.group),
        from: indexAt(layout, start),
        to: indexAt(layout, segment.content.to),
      });
    }
  }
  return holders;
}

function formatSegmentsIn(planning: Planning, layout: Layout): FormatSegment[] {
  const segments: FormatSegment[] = [];
  for (const mark of planning.parsed.marks) {
    if (mark.kind !== 'fmt') continue;
    for (const segment of mark.segments) {
      if (!segment.close) continue;
      const start = segment.carrier?.to ?? segment.content.from;
      if (segment.content.to <= layout.range.from || start >= layout.range.to) continue;
      segments.push({
        mark,
        segment,
        ops: opsOf(mark, segment),
        own: mark.entry.by === planning.me,
        from: indexAt(layout, start),
        to: indexAt(layout, segment.content.to),
      });
    }
  }
  return segments;
}

/** What a new piece of `format` has to nest with in the paragraph. */
function nestersFor(planning: Planning, layout: Layout, format?: InlineFormat): Nester[] {
  const nesters: Nester[] = [];
  for (const { format: other, open, close } of layout.spans) {
    if (other === format) continue;
    nesters.push({
      outer: { from: open.from, to: close.to },
      inner: { from: open.to, to: close.from },
    });
  }
  for (const link of layout.links) {
    nesters.push({ outer: { from: link.from, to: link.to }, inner: link.text });
  }
  for (const wall of layout.walls) {
    nesters.push({
      outer: { from: wall, to: wall + 1 },
      inner: { from: wall + 1, to: wall + 1 },
      always: true,
    });
  }
  const point = (at: number): Nester => ({
    outer: { from: at, to: at },
    inner: { from: at, to: at },
    always: true,
  });
  // With Track Changes off, the syntax goes outside insertions and substitutions, as typed text does
  // (format §3.10).
  if (planning.tracked) {
    for (const holder of holdersIn(planning, layout)) {
      nesters.push({ outer: holder, inner: holder, edge: true });
    }
  }
  for (const segment of formatSegmentsIn(planning, layout)) {
    nesters.push({ outer: segment, inner: segment, edge: true });
  }
  // Bringing back a deleted block break would part the syntax on either side of it.
  for (const mark of planning.parsed.marks) {
    if (mark.kind !== 'del') continue;
    for (const { open, payload } of mark.segments) {
      if (open.from < layout.range.from || open.from > layout.range.to) continue;
      if (payload?.includes('\n')) nesters.push(point(indexAt(layout, open.to)));
    }
  }
  // Code hides what is in it, the markers as well.
  if (format === 'code') for (const joint of layout.joints) nesters.push(point(joint));
  return nesters;
}

/** A piece that is all of the text of a format or a link goes around its syntax. It stays in what
 * holds it. */
function aroundSyntax(layout: Layout, start: Piece, nesters: readonly Nester[]): Piece {
  let piece = start;
  const walls = nesters.filter((nester) => nester.always || nester.edge);
  const inside = (p: Piece, { inner }: Nester) => inner.from <= p.from && p.to <= inner.to;
  const fits = (wider: Piece) =>
    !walls.some((wall) => crosses(wider, wall) || (inside(piece, wall) && !inside(wider, wall)));
  for (let changed = true; changed;) {
    changed = false;
    for (const { outer, inner, always, edge } of nesters) {
      if (always || edge) continue;
      const text = trimmed(layout, inner);
      if (text?.from !== piece.from || text.to !== piece.to || !fits(outer)) continue;
      piece = outer;
      changed = true;
      break;
    }
  }
  return piece;
}

/** Where the opener of a piece goes, after looking at the places of both markers. Only the markers
 * of a mark that the piece gets are looked at. */
/** A mark whose decisions change the text, and so the lines it stands on. */
const isTextChange = (mark: MarkRange) =>
  mark.kind === 'ins' || mark.kind === 'del' || mark.kind === 'sub' || mark.kind === 'split';

function markerPlaces(planning: Planning, layout: Layout, from: number, to: number): number {
  const { text, hidden } = planning;
  if (layout.bareRow) throw refused(BARE_ROW);
  const check = (place: Place) => {
    // What a marker does to the delimiters next to it comes out in the last check of the change.
    if (place.kind === 'refuse') throw refused(place.reason);
    if (place.kind === 'construct') throw refused(FLANK);
  };
  const a = startOf(layout, from);
  check(inspectPlace(text, hidden, a));
  // A task item's box is text: an opener alone after it is in its paragraph, and another opener
  // alone on a line under it would end that paragraph, and the box with it.
  const carried = hidden.find((m) => m.role === 'open' && m.segment?.carrier?.to === a);
  if (carried && /\[[ xX]\][ \t]*$/.test(text.slice(lineStart(text, carried.from), carried.from))) {
    throw refused(BOX_START);
  }
  let opener = a;
  const kind = lineStartKind(text, a, hidden);
  // An opener alone on its line, with a blank line after it, is for a block that starts there in
  // every decision: where rejecting the pending changes makes the line go on from the one above,
  // it would end that paragraph.
  if (kind === 'block' && planning.parsed.marks.some(isTextChange)) {
    planning.original ??= originalViewOfText(text);
    const { text: original, map } = planning.original;
    if (lineStartKind(original, map.fromSource(a), []) === 'continuation') {
      throw refused(NEAR_PENDING);
    }
  }
  if (kind === 'continuation') {
    // The marker can't start the line: it goes at the end of the one before, with the line break
    // in the mark (format §3.2).
    opener = breakStart(text, a);
    if (hidden.some((m) => m.role === 'open' && m.mark?.kind === 'split' && m.to === opener)) {
      throw refused('Text can not start the line after a line break that someone inserted yet.');
    }
    // A line of nothing but syntax takes no marker, and a bullet with no text is such a line.
    check(inspectPlace(text, hidden, opener));
    if (/^[ \t>]*[-*+][ \t]*$/.test(text.slice(lineStart(text, opener), opener))) {
      throw refused(FLANK);
    }
  }
  check(inspectPlace(text, hidden, endOf(layout, to), { joined: true }));
  const { v, roles } = layout;
  // A marker never cuts a run of delimiters in two (format §3.1). Syntax that a format reads stays
  // as it is read, and the last check of the change looks at that.
  for (const at of [from, to]) {
    const c = v[at];
    const inRun =
      (c === '*' || c === '_' || c === '~') && v[at - 1] === c && !layout.joints.has(at);
    if (inRun && (roles[at] === TEXT || roles[at - 1] === TEXT)) throw refused(FLANK);
  }
  // Never next to a `_` that has a letter or a digit on its other side (format §3.1, rule 5).
  const none = new Set<number>();
  const outerBefore = v[from - 1] === '_' && roles[from - 1] !== SYNTAX;
  const outerAfter = v[to] === '_' && roles[to] !== SYNTAX;
  if (
    (outerBefore && isWord(charBefore(v, from - 1, none))) ||
    (outerAfter && isWord(charAfter(v, to + 1, none)))
  ) {
    throw refused(FLANK);
  }
  return opener;
}

/** The innermost insertion or substitution that all of a piece is in. */
function holderOf(holders: readonly Holder[], piece: Piece): Holder | undefined {
  return holders
    .filter((holder) => holder.from <= piece.from && piece.to <= holder.to)
    .toSorted((a, b) => a.to - a.from - (b.to - b.from))[0];
}

/**
 * Whether the brackets of a piece that are text could be read otherwise once it has syntax around
 * it: one cut off from its pair can pair with what comes next, what looks like a link with an address
 * that can't be one is read as a link by some, and a new link can't hold a bracket at all.
 */
function bracketsInTheWay(layout: Layout, piece: Piece, inLink: boolean): boolean {
  let depth = 0;
  for (let i = piece.from; i < piece.to; i++) {
    const c = layout.v[i];
    if (c !== '[' && c !== ']') continue;
    if (layout.roles[i] !== TEXT || layout.hits.some((h) => h.from <= i && i < h.to && !h.text)) {
      continue;
    }
    if (inLink) return true;
    depth += c === '[' ? 1 : -1;
    if (depth < 0 || (c === ']' && (layout.v[i + 1] === '(' || layout.v[i + 1] === '['))) {
      return true;
    }
  }
  return depth !== 0;
}

/** The step that writes syntax around a piece. */
function wrapStep(
  planning: Planning,
  layout: Layout,
  holders: readonly Holder[],
  piece: Piece,
  left: string,
  right: string,
  op: string,
): Step {
  if (bracketsInTheWay(layout, piece, left === '[')) throw refused(READS_OTHERWISE);
  const a = startOf(layout, piece.from);
  const b = endOf(layout, piece.to);
  const holder = planning.tracked ? holderOf(holders, piece) : undefined;
  // With Track Changes off, syntax typed in the middle of an insertion would split it. Its second
  // part has no decisions of the first, so nothing can be shown of what either would leave.
  if (!planning.tracked) {
    const inMiddle = (index: number) => holders.some((h) => h.from < index && index < h.to);
    if (inMiddle(piece.from) || inMiddle(piece.to)) throw refused(HOLDER_UNTRACKED);
  }
  if (!planning.tracked || holder?.own) {
    const step: Step = { kind: 'wrap', at: a, a, b, opener: a, left, right, op };
    if (holder) step.own = holder.mark.id;
    return step;
  }
  const opener = markerPlaces(planning, layout, piece.from, piece.to);
  return { kind: 'wrap', at: a, a, b, opener, left, right, op };
}

function inTheWay(planning: Planning, mark: MarkRange): EditError {
  const name = nameOf(planning.parsed, mark, planning.author);
  return refused(
    `Formatting can't be changed here until ${name} is decided. Accept or reject it first.`,
  );
}

/** An address as a link's destination is written. In a table, an unescaped `|` would end the cell. */
function writtenUrl(url: string, layout: Layout): string {
  const written = /[\s()<>]/.test(url) ? `<${url.replace(/[<>\\]/g, '\\$&')}>` : url;
  return layout.walls.length > 0 ? written.replaceAll('|', '\\|') : written;
}

function assertWritableUrl(url: string): void {
  assertNoMarkup(url);
  if (/<!--|-->|[\r\n]/.test(url)) {
    throw new EditError("This address can't be used in a link.", 'markup');
  }
}

/** The step that takes back one operation of a format change of the author's own. */
function cancelStep(planning: Planning, layout: Layout, seg: FormatSegment, index: number): Step {
  const rest = seg.ops.filter((_, i) => i !== index);
  const op = seg.ops[index];
  return {
    kind: 'edit',
    at: startOf(layout, seg.from),
    changes: segmentChanges(planning, seg.mark, seg.segment, op ? [op] : [], rest),
    id: seg.mark.id,
    kept: rest.length > 0,
  };
}

function refuseInCode(layout: Layout, clamp: Piece): void {
  for (const span of layout.spans) {
    if (span.format !== 'code') continue;
    if (span.open.to <= clamp.from && clamp.to <= span.close.from) {
      throw new EditError(IN_CODE_SPAN, 'inside-code');
    }
  }
}

function refuseInComment(layout: Layout, clamp: Piece): void {
  for (const hit of layout.hits) {
    if (hit.kind === 'comment' && hit.from < clamp.from && clamp.to < hit.to) {
      throw new EditError(IN_VERBATIM, 'inside-code');
    }
  }
}

/**
 * Throws unless the tags of `format` in a piece are whole pairs, so that the pair a change writes
 * around it pairs with each other: a closing tag with no opening tag in the piece would close the
 * new opener, and an opening tag with no closer would be closed by the new closer (#310).
 */
function assertPaired(layout: Layout, piece: Piece, format: InlineFormat): void {
  if (format !== 'sub' && format !== 'sup') return;
  const open = DELIMITER[format];
  const close = closingOf(format, open);
  let depth = 0;
  for (const hit of layout.hits.toSorted((a, b) => a.from - b.from)) {
    if (hit.kind !== 'tag' || hit.from < piece.from || hit.to > piece.to) continue;
    const tag = layout.v.slice(hit.from, hit.to);
    if (tag === open) depth++;
    else if (tag === close && --depth < 0) throw refused(STRAY_TAG);
  }
  if (depth !== 0) throw refused(STRAY_TAG);
}

/** Formats that are off in `clamp` turned on: what has it already is left out. */
function planOn(planning: Planning, layout: Layout, clamp: Piece, format: InlineFormat): Step[] {
  if (format !== 'code') refuseInCode(layout, clamp);
  refuseInComment(layout, clamp);
  const start = trimmed(layout, clamp);
  if (!start) return [];
  const steps: Step[] = [];
  const skip: Range[] = [];
  for (const { format: other, open, close } of layout.spans) {
    if (other === format) skip.push({ from: open.from, to: close.to });
  }
  // Code over a link's syntax goes in the link's text instead: the link stays, and its text reads
  // as code (`[`a`](u)`), as code on the text alone writes it (#2083 review). A picture (linked or
  // not), whose alt text isn't shown, and an autolink, which has no text apart from its address,
  // are skipped whole: the text beside them takes the code (#2322's review). Where nothing else is
  // selected, Code is refused with the picture's or the link's words.
  const linkTexts: Range[] = [];
  let shown: string | undefined;
  if (format === 'code') {
    const pictures = layout.hits.filter(
      (hit) =>
        hit.kind === 'image' ||
        (hit.kind === 'reference' &&
          layout.v.slice(Math.max(0, hit.from - 1), hit.from + 1).includes('!')),
    );
    const holdsPicture = ({ text }: (typeof layout.hits)[number]) =>
      !!text && pictures.some((p) => text.from <= p.from && p.to <= text.to);
    for (const hit of layout.hits) {
      if (hit.to <= start.from || start.to <= hit.from) continue;
      const picture = pictures.includes(hit) || holdsPicture(hit);
      if (picture || hit.kind === 'autolink') {
        const inner = hit.text ?? hit.alt;
        if (!picture && inner && inner.from <= start.from && start.to <= inner.to) continue;
        // A picture by reference starts at its `!`, one before the hit.
        const bang = hit.kind === 'reference' && pictures.includes(hit) ? 1 : 0;
        skip.push({ from: hit.from - bang, to: hit.to });
        if (picture) shown = CODE_PICTURE;
        else shown ??= CODE_LINK;
        continue;
      }
      if ((hit.kind !== 'link' && hit.kind !== 'reference') || !hit.text) continue;
      if (hit.text.from <= start.from && start.to <= hit.text.to) continue;
      skip.push({ from: hit.from, to: hit.text.from }, { from: hit.text.to, to: hit.to });
      linkTexts.push(hit.text);
    }
  }
  for (const seg of formatSegmentsIn(planning, layout)) {
    if (!overlaps(seg, start)) continue;
    const index = seg.ops.findIndex((op) => op.name === format && op.sign === '-');
    if (index === -1) continue;
    if (!seg.own) throw inTheWay(planning, seg.mark);
    steps.push(cancelStep(planning, layout, seg, index));
    skip.push(seg);
  }
  const nesters = nestersFor(planning, layout, format);
  const holders = holdersIn(planning, layout);
  let wrapped = 0;
  for (const free of without(overAtoms(layout, start), skip)) {
    for (const cut of nested(layout, free, nesters)) {
      let piece = aroundSyntax(layout, cut, nesters);
      // Inside the link's text it stays: around the link it would show the link's Markdown.
      const text = linkTexts.find((r) => r.from <= cut.from && cut.to <= r.to);
      if (text) piece = { from: Math.max(piece.from, text.from), to: Math.min(piece.to, text.to) };
      assertPaired(layout, piece, format);
      const [left, right] = syntaxFor(format, layout.v.slice(piece.from, piece.to));
      steps.push(wrapStep(planning, layout, holders, piece, left, right, `+${format}`));
      wrapped++;
    }
  }
  if (shown && wrapped === 0) throw refused(shown);
  return steps;
}

/** The syntax around text of a format. Code takes more backticks than the text has in a row, and a
 * space inside them next to a backtick. A tag has its closing tag behind the text. */
function syntaxFor(format: InlineFormat, text: string): [string, string] {
  if (format === 'sub' || format === 'sup') {
    return [DELIMITER[format], closingOf(format, DELIMITER[format])];
  }
  if (format !== 'code') return [DELIMITER[format], DELIMITER[format]];
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const run = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return [run + pad, pad + run];
}

/** Spans that stand directly one inside the other, written as one removal. */
interface Stack {
  spans: Span[];
  depth: number;
}

/** The spans in stacks, from outside in, with how many other stacks are around each. */
function stacksOf(layout: Layout, spans: readonly Span[]): Stack[] {
  const stacks: Stack[] = [];
  for (const span of spans.toSorted(
    (a, b) => a.open.from - b.open.from || b.close.to - a.close.to,
  )) {
    const on = stacks.find((stack) => {
      const inner = stack.spans.at(-1);
      return (
        inner &&
        inner.open.to === span.open.from &&
        inner.close.from === span.close.to &&
        !layout.joints.has(span.open.from) &&
        !layout.joints.has(span.close.to)
      );
    });
    if (on) on.spans.push(span);
    else stacks.push({ spans: [span], depth: 0 });
  }
  for (const stack of stacks) {
    const [outer] = stack.spans;
    if (!outer) continue;
    stack.depth = stacks.filter((other) => {
      const around = other.spans[0];
      return (
        around &&
        other !== stack &&
        around.open.from <= outer.open.from &&
        outer.close.to <= around.close.to
      );
    }).length;
  }
  return stacks;
}

/** Formats in `clamp` turned off: all of the run of each that it touches. */
function planOff(
  planning: Planning,
  layout: Layout,
  clamp: Piece,
  formats: readonly InlineFormat[],
  clearing: boolean,
): Step[] {
  if (!formats.includes('code')) refuseInCode(layout, clamp);
  refuseInComment(layout, clamp);
  const start = trimmed(layout, clamp);
  if (!start) return [];
  const steps: Step[] = [];
  const segments = formatSegmentsIn(planning, layout);
  const free: Span[] = [];
  for (const span of layout.spans) {
    if (!formats.includes(span.format)) continue;
    if (!overlaps({ from: span.open.to, to: span.close.from }, start)) continue;
    // Clearing leaves code that holds Markdown: without the backticks, the words would change.
    if (clearing && span.format === 'code') {
      if (/[\\*_~`<[&]/.test(layout.v.slice(span.open.to, span.close.from))) continue;
    }
    const pending = segments.find(
      (seg) =>
        seg.from <= span.open.from &&
        span.close.to <= seg.to &&
        seg.ops.some((op) => op.name === span.format && op.sign === '+'),
    );
    if (!pending) {
      free.push(span);
      continue;
    }
    if (!pending.own) throw inTheWay(planning, pending.mark);
    const index = pending.ops.findIndex((op) => op.name === span.format && op.sign === '+');
    steps.push(cancelStep(planning, layout, pending, index));
  }
  const holders = planning.tracked ? holdersIn(planning, layout) : [];
  for (const { spans, depth } of stacksOf(layout, free)) {
    const outer = spans[0];
    const inner = spans.at(-1);
    if (!outer || !inner) continue;
    const side = (index: number) =>
      holders.filter((holder) => holder.from <= index && index <= holder.to);
    const before = side(outer.open.to);
    const after = side(outer.close.from);
    if (before.length !== after.length || before.some((holder, i) => holder !== after[i])) {
      throw refused(STRADDLES);
    }
    const all: Piece = { from: outer.open.from, to: outer.close.to };
    const holder = holderOf(holders, all);
    const opens = inFile(layout, { from: outer.open.from, to: inner.open.to });
    const closes = inFile(layout, { from: inner.close.from, to: outer.close.to });
    const op = spans
      .map((s) => removedOp(s.format, layout.v.slice(s.open.from, s.open.to)))
      .join(' ');
    if (!planning.tracked || holder?.own) {
      const step: Step = {
        kind: 'unwrap',
        at: opens.from,
        opens,
        closes,
        opener: opens.from,
        op,
        depth,
      };
      if (holder) step.own = holder.mark.id;
      steps.push(step);
    } else {
      const opener = markerPlaces(planning, layout, all.from, all.to);
      steps.push({ kind: 'unwrap', at: opens.from, opens, closes, opener, op, depth });
    }
  }
  return steps;
}

/** A link of a format change of the author's own, changed in place. */
function ownLinkStep(
  planning: Planning,
  layout: Layout,
  seg: FormatSegment,
  index: number,
  url: string | null,
): Step | undefined {
  const op = seg.ops[index];
  if (!op) return undefined;
  const at = startOf(layout, seg.from);
  const id = seg.mark.id;
  const rest = seg.ops.filter((_, i) => i !== index);
  const replaced = (source: string, changes: TextChange[]): Step => {
    const payload = [...rest.map((other) => other.source), source].join(' ');
    const written = `<!--fmt ${id} ${payload}-->`;
    return {
      kind: 'edit',
      at,
      changes: [{ ...seg.segment.open, insert: written }, ...changes],
      id,
      kept: true,
    };
  };
  const link = layout.links.find((l) => l.inline && l.from >= seg.from && l.to <= seg.to);
  // A link that was there before, whose address was changed or removed.
  if (op.sign === '-') {
    if (url === null) return undefined;
    if (url === op.value) return cancelStep(planning, layout, seg, index);
    // The address it had, and what stood after it stays after the new one.
    const old = op.value ?? '';
    const lead = urlIn(old, {
      from: 0,
      to: old.length,
      text: { from: 0, to: 0 },
      dest: { from: 0, to: old.length },
      inline: true,
    });
    const after = old.slice(lead.to);
    const start = seg.segment.carrier?.to ?? seg.segment.content.from;
    return replaced(`link=${encodeValue(old.slice(lead.from, lead.to))}`, [
      { from: start, to: start, insert: '[' },
      {
        from: seg.segment.content.to,
        to: seg.segment.content.to,
        insert: `](${writtenUrl(url, layout)}${after})`,
      },
    ]);
  }
  if (!link) throw refused(LOST_SYNTAX);
  const place = urlIn(layout.v, link);
  if (url === null) {
    if (op.sign === '+') return cancelStep(planning, layout, seg, index);
    // The title it has is the one it had.
    const old = op.value ?? '';
    const after = layout.v.slice(place.to, link.dest.to);
    return replaced(`-link=${encodeValue(old + after)}`, [
      { from: startOf(layout, link.from), to: endOf(layout, link.text.from), insert: '' },
      { from: startOf(layout, link.text.to), to: endOf(layout, link.to), insert: '' },
    ]);
  }
  const insert = writtenUrl(url, layout);
  if (op.sign === '' && (url === op.value || insert === op.value)) {
    return cancelStep(planning, layout, seg, index);
  }
  if (insert === layout.v.slice(place.from, place.to)) return undefined;
  return { kind: 'edit', at, changes: [{ ...inFile(layout, place), insert }], id, kept: true };
}

function planLink(planning: Planning, layout: Layout, clamp: Piece, url: string | null): Step[] {
  refuseInCode(layout, clamp);
  refuseInComment(layout, clamp);
  const start = trimmed(layout, clamp);
  if (!start) return [];
  // A link can't hold a reference, which is a link, and the address of one is not in its text.
  for (const hit of layout.hits) {
    const isReference = hit.kind === 'reference' || hit.kind === 'footnote';
    if (isReference && overlaps(hit, start)) throw refused(REFERENCE);
  }
  const steps: Step[] = [];
  const skip: Range[] = [];
  for (const seg of formatSegmentsIn(planning, layout)) {
    if (!overlaps(seg, start)) continue;
    const index = seg.ops.findIndex((op) => op.name === 'link');
    if (index === -1) continue;
    if (!seg.own) throw inTheWay(planning, seg.mark);
    const step = ownLinkStep(planning, layout, seg, index, url);
    if (step) steps.push(step);
    skip.push(seg);
  }
  for (const link of layout.links) {
    if (skip.some((range) => overlaps(range, link))) continue;
    if (!overlaps(link.text, start)) continue;
    if (!link.inline) throw refused(REFERENCE);
    skip.push(link);
    const place = urlIn(layout.v, link);
    const old = layout.v.slice(place.from, place.to);
    const all = { from: link.from, to: link.to };
    const outer = inFile(layout, all);
    const around = holderOf(holdersIn(planning, layout), all);
    if (!planning.tracked && url !== null && around) throw refused(HOLDER_UNTRACKED);
    const holder = planning.tracked ? around : undefined;
    const direct = !planning.tracked || holder?.own === true;
    const opener = direct ? outer.from : markerPlaces(planning, layout, all.from, all.to);
    if (url === null) {
      const dest = layout.v.slice(link.dest.from, link.dest.to);
      const step: Step = {
        kind: 'unwrap',
        at: outer.from,
        opens: inFile(layout, { from: link.from, to: link.text.from }),
        closes: inFile(layout, { from: link.text.to, to: link.to }),
        opener,
        op: `-link=${encodeValue(dest)}`,
        depth: 0,
      };
      if (holder?.own) step.own = holder.mark.id;
      steps.push(step);
    } else {
      const insert = writtenUrl(url, layout);
      if (insert === old) continue;
      const address = inFile(layout, place);
      if (holder?.own) {
        const changes = [{ ...address, insert }];
        steps.push({ kind: 'edit', at: outer.from, changes, id: holder.mark.id, kept: true });
      } else {
        steps.push({
          kind: 'relink',
          at: outer.from,
          outer,
          opener,
          url: address,
          insert,
          op: `link=${encodeValue(old)}`,
        });
      }
    }
  }
  if (url !== null) {
    // A link can't hold a link, and an autolink is one.
    for (const hit of layout.hits) if (hit.kind === 'autolink') skip.push(hit);
    const nesters = nestersFor(planning, layout);
    const holders = holdersIn(planning, layout);
    const right = `](${writtenUrl(url, layout)})`;
    for (const free of without(overAtoms(layout, start), skip)) {
      for (const cut of nested(layout, free, nesters)) {
        const piece = aroundSyntax(layout, cut, nesters);
        steps.push(wrapStep(planning, layout, holders, piece, '[', right, '+link'));
      }
    }
  }
  return steps;
}

function planParagraph(planning: Planning, layout: Layout, clamp: Piece, op: FormatOp): Step[] {
  switch (op.kind) {
    case 'inline':
      return op.on
        ? planOn(planning, layout, clamp, op.format)
        : planOff(planning, layout, clamp, [op.format], false);
    case 'clear':
      return planOff(planning, layout, clamp, INLINE_FORMATS, true);
    case 'link':
      return planLink(planning, layout, clamp, op.url);
    default:
      throw new EditError('This format change is not supported yet.', 'not-supported');
  }
}

/** What a change does in one paragraph, and the region it is tried on: the block the paragraph is
 * in, with the ones its marks join it to. `typing` is set when all of it is in an insertion of the
 * author's own, where its syntax is written as typed text is. */
interface Block {
  steps: Step[];
  region: Range;
  typing: boolean;
  /** For a quote with Track Changes off: its changes, where no marker stands in the lines they
   * touch, so that no decision reads them and they are written as they are. */
  plain?: TextChange[];
}

/** What a change does, block by block. */
interface Plan {
  planning: Planning;
  blocks: Block[];
}

/** The kinds of mark whose decisions change the text. Comments and highlights change none. */
const CHANGE_KINDS: ReadonlySet<string> = new Set(['ins', 'del', 'sub', 'fmt', 'split']);

/** Where the lines of openers in front of `position`'s line start: markers alone on their lines, in
 * front of the first line of a block (format §3.3). */
function withOpenerLines(reader: FormatReader, position: number): number {
  const { text, hidden } = reader;
  let start = lineStart(text, position);
  for (let lines = 0; lines < LINES_ABOVE && start > 0; lines++) {
    const above = lineStart(text, start - 1);
    const shown = visible(text, hidden, above, lineEnd(text, above)).text;
    if (!/^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]*)?\r?$/.test(shown)) break;
    start = above;
  }
  while (start < position && text.slice(start, lineEnd(text, start)).trim() === '') {
    start = text.indexOf('\n', start) + 1;
  }
  return Math.min(start, position);
}

/** The parts of the file that the segments of its marks take up. */
function spansOf(reader: FormatReader, parsed: Parsed): Range[] {
  return parsed.marks.flatMap((mark) =>
    mark.segments.map((segment) => segmentSpan(mark, segment, reader)),
  );
}

/** `range`, grown by `grow` and by the marks that reach into it until neither adds to it. */
function closed(range: Range, spans: readonly Range[], grow: (range: Range) => Range): Range {
  let { from, to } = range;
  for (;;) {
    let a = from;
    let b = to;
    for (const span of spans) {
      if (span.from > b || span.to < a) continue;
      a = Math.min(a, span.from);
      b = Math.max(b, span.to);
    }
    const grown = grow({ from: a, to: b });
    a = Math.min(a, grown.from);
    b = Math.max(b, grown.to);
    if (a === from && b === to) return { from, to };
    from = a;
    to = b;
  }
}

/**
 * A paragraph with the lines of the openers in front of it, and every paragraph that a mark in it
 * reaches into: rejecting an insertion with a break in it, or a split, joins two paragraphs. This is
 * where another person's pending change is in the way of a change (format §2.6).
 */
function paragraphRegion(reader: FormatReader, spans: readonly Range[], paragraph: Range): Range {
  const { text, hidden } = reader;
  const around = (position: number) => {
    const shown = visible(text, hidden, lineStart(text, position), lineEnd(text, position)).text;
    return /^[ \t>]*\r?$/.test(shown)
      ? { from: position, to: position }
      : paragraphRange(text, hidden, position);
  };
  const start = { ...paragraph, from: withOpenerLines(reader, paragraph.from) };
  return closed(start, spans, ({ from, to }) => ({
    from: withOpenerLines(reader, Math.min(from, around(from).from)),
    to: Math.max(to, around(to).to),
  }));
}

/** The first line of a list item, after the markers of block quotes. */
const ITEM_LINE = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\r?$)/;

/**
 * The whole block around `range`: the list it is in, from its first item to its last, the table,
 * the block quote, or the paragraph by itself, with the code blocks and comments it reaches into.
 * Without the rest of its block a line can read otherwise: indented by four spaces, out of its
 * list, it is code, and a row without the rows above it is no row of a table. A list goes on over
 * blank lines while the line after them is indented or another item. `limit` is where the body ends.
 */
function blockAround(
  reader: FormatReader,
  range: Range,
  limit: number,
  spans: readonly Range[] = [],
  byList = false,
): Range {
  const { text, verbatim } = reader;
  const line = (start: number) => text.slice(start, lineEnd(text, start));
  const blank = (start: number) => line(start).trim() === '';
  const next = (start: number) => {
    const newline = text.indexOf('\n', start);
    return newline === -1 || newline + 1 >= limit ? undefined : newline + 1;
  };
  const goesOn = (start: number) => /^[ \t]/.test(line(start)) || ITEM_LINE.test(line(start));
  // The first and last lines of the run of lines that are not blank around a position.
  const top = (position: number) => {
    let start = lineStart(text, position);
    while (start > 0 && !blank(lineStart(text, start - 1))) start = lineStart(text, start - 1);
    return start;
  };
  const bottom = (position: number) => {
    let start = lineStart(text, position);
    for (let after = next(start); after !== undefined && !blank(after); after = next(after)) {
      start = after;
    }
    return start;
  };
  const inList = (from: number, last: number) => {
    for (let at: number | undefined = from; at !== undefined && at <= last; at = next(at)) {
      if (ITEM_LINE.test(line(at))) return true;
    }
    return false;
  };
  // The list CommonMark reads (format §2.6): a list ends where the next item's marker is of another
  // type, a bullet character or `.` and `)`, unless a pending change stands where it could make the
  // two one list. Only items at the line's start are compared: a nested list is its item's.
  const kindOf = (start: number) => {
    const found = /^(?:([-*+])|\d{1,9}([.)]))(?:[ \t]|\r?$)/.exec(line(start));
    return found ? (found[1] ?? found[2]) : undefined;
  };
  /** The last item at the line's start in the lines from `a` to `b`, and its kind. */
  const lastItem = (a: number, b: number) => {
    for (let start = lineStart(text, b); start >= a; start = lineStart(text, start - 1)) {
      const kind = kindOf(start);
      if (kind !== undefined) return { start, kind };
      if (start === 0) break;
    }
    return undefined;
  };
  /** Whether the item at `below` starts a list of its own after the lines `a` to `b`. */
  const endsList = (a: number, b: number, below: number) => {
    if (!byList) return false;
    const kind = kindOf(below);
    const above = kind === undefined ? undefined : lastItem(a, b);
    if (!above || above.kind === kind) return false;
    // A pending change at either marker, or between the two, could make them one list.
    const markerEnd = above.start + line(above.start).search(/[ \t]|$/);
    const gap = lineEnd(text, b);
    const belowEnd = below + line(below).search(/[ \t]|$/) + 1;
    return !spans.some(
      (span) =>
        (span.from <= markerEnd + 1 && span.to >= above.start) ||
        (span.to >= gap && span.from <= belowEnd),
    );
  };
  let from = top(range.from);
  let last = bottom(range.to);
  let list = inList(from, last);
  for (;;) {
    const start = from;
    const end = last;
    // A run that goes on from the one above, in a list, joins it.
    while (goesOn(from)) {
      let above = from;
      while (above > 0 && blank(lineStart(text, above - 1))) above = lineStart(text, above - 1);
      if (above === 0) break;
      const run = top(above - 1);
      const listed = inList(run, lineStart(text, above - 1));
      if (!listed && !/^[ \t]/.test(line(run))) break;
      if (endsList(run, lineStart(text, above - 1), from)) break;
      list ||= listed;
      from = run;
    }
    // And the runs below that go on from a list.
    while (list) {
      let below = next(last);
      while (below !== undefined && blank(below)) below = next(below);
      if (below === undefined || !goesOn(below)) break;
      if (endsList(from, last, below)) break;
      last = bottom(below);
    }
    for (const v of verbatim) {
      if (v.from >= limit || v.from > lineEnd(text, last) || v.to < from) continue;
      from = Math.min(from, top(v.from));
      last = Math.max(last, bottom(Math.max(v.from, Math.min(v.to, limit) - 1)));
    }
    if (from === start && last === end) break;
    list ||= inList(from, last);
  }
  return { from, to: lineEnd(text, last) };
}

/** The region of a change in `paragraph`: the whole block around it, and every block that a mark in
 * it reaches into. What a change does there can be read in this stretch alone. */
function blockRegion(
  reader: FormatReader,
  spans: readonly Range[],
  paragraph: Range,
  limit: number,
  byList = false,
): Range {
  return closed(paragraph, spans, (range) => blockAround(reader, range, limit, spans, byList));
}

/** The lines of the paragraph that are link reference or footnote definitions: they stand at its
 * start, one after another, and CommonMark reads the rest as a paragraph. Undefined when none is. */
function definitionLines(reader: FormatReader, paragraph: Range): Range | undefined {
  const { text, hidden } = reader;
  const starts: number[] = [];
  let joined = '';
  for (let at = paragraph.from; at <= paragraph.to;) {
    const shown = visible(text, hidden, at, lineEnd(text, at)).text;
    const prefix =
      starts.length === 0
        ? prefixLength(shown)
        : (/^(?:[ \t]*>)*[ \t]*/.exec(shown)?.[0].length ?? 0);
    starts.push(at);
    joined += `${shown.slice(prefix)}\n`;
    const newline = text.indexOf('\n', at);
    if (newline === -1) break;
    at = newline + 1;
  }
  let consumed = 0;
  for (let next = definitionAt(joined, 0); next !== undefined; next = definitionAt(joined, next)) {
    consumed = next;
  }
  if (consumed === 0) return undefined;
  const lines = joined.slice(0, consumed).split('\n').length - 1;
  const last = starts[lines - 1] ?? paragraph.from;
  return { from: paragraph.from, to: lineEnd(text, last) };
}

/** Whether `[from, to]` of `text` is on a line of a definition in the original view, every pending
 * change rejected. */
function definedBefore(text: string, from: number, to: number): boolean {
  const original = originalViewOfText(text);
  const a = original.map.fromSource(from);
  const b = original.map.fromSource(to);
  const reader = formatReader(original.text, parse(original.text));
  return paragraphsIn(reader, a, b).some((paragraph) => {
    const lines = definitionLines(reader, paragraph);
    return lines !== undefined && a <= lines.to && lines.from <= b;
  });
}

/** Whether another person's pending change, whose decisions could leave the syntax reading
 * otherwise, is in `range` (format §2.6). */
function othersIn(planning: Planning, range: Range): boolean {
  return othersMark(planning, range) !== undefined;
}

/**
 * The first pending change of another person that is in `range`, if any. A point alignment change of a
 * table (format §3.7, #281) is none: it stands at the end of its header's last cell and its decisions only
 * take the mark away and write the delimiter row, so they can't change how the cell's syntax reads. The
 * walk that tries every order of the decisions still holds it, and judges what is written beside it.
 */
function othersMark(
  planning: Planning,
  range: Range,
  /** The group of a move of blocks whose copy holds `range`, whose marks are not in the way. */
  carrier?: string,
): MarkRange | undefined {
  return planning.parsed.marks.find(
    (mark) =>
      CHANGE_KINDS.has(mark.kind) &&
      mark.entry.by !== planning.owner &&
      !isAlignPoint(mark) &&
      (carrier === undefined || mark.entry.group !== carrier) &&
      mark.segments.some((segment) => {
        const span = segmentSpan(mark, segment, planning);
        return span.from <= range.to && range.from <= span.to;
      }),
  );
}

/**
 * Whether a move's copy is read as it was before #1517: the mover's insertion, in which her format
 * change is typed text, and another person's change in the way of anyone else's. The try after the
 * copy's own form is refused (a range that runs in from outside the copy, or the mover's format in
 * her copy beside another person's move): what the copy's own form can't write is written as before,
 * so that it refuses nothing that was written before it (the review of #1794).
 */
let copiesAsBefore = false;

/** `write` with moves' copies read as before #1517 (`copiesAsBefore`). */
function asBefore<T>(write: () => T): T {
  const outer = copiesAsBefore;
  copiesAsBefore = true;
  try {
    return write();
  } finally {
    copiesAsBefore = outer;
  }
}

/**
 * After the fine form of a format change is refused (`error`): where the file has a move of blocks,
 * the change as it was written before #1517 (`copiesAsBefore`), its fine form and then its widened
 * one, so that the copy's own form refuses or widens nothing that was written before it; elsewhere
 * the widened form alone.
 */
function afterRefusal(
  error: unknown,
  text: string,
  fine: () => TrackedEdits,
  widened: (cause: unknown) => TrackedEdits,
): TrackedEdits {
  if (!(error instanceof EditError) || !/\bmove: /.test(text)) return widened(error);
  return asBefore(() => {
    try {
      return fine();
    } catch (again) {
      return widened(again);
    }
  });
}

/** Whether a mark is the copy of a move of blocks (format §3.14): an insertion linked to a deletion
 * by `move`, in a group, and no table's row or column. */
function isCopy(mark: MarkRange): boolean {
  return (
    mark.kind === 'ins' &&
    mark.payload === undefined &&
    mark.entry.move !== undefined &&
    mark.entry.group !== undefined
  );
}

/**
 * The group of a move of blocks (format §3.14) whose copy holds all of `range`: the copy is the
 * insertion of a move, and a format change in it is a mark of its own there, as in a moved row
 * (§3.7), which rejecting the move takes back with the copy (#1517). Its marks, the copy's insertion
 * and the move's splits, are not in the way of the change.
 */
function copyHolding(planning: Planning, range: Range): string | undefined {
  if (copiesAsBefore || !planning.tracked) return undefined;
  for (const mark of planning.parsed.marks) {
    const group = mark.entry.group;
    if (!isCopy(mark) || group === undefined) continue;
    const first = mark.segments[0];
    const last = mark.segments.at(-1);
    if (!first || !last?.close) continue;
    const end = closerRange(planning.text, last.close).to;
    // A split of the move in the block's own text (a line break of a paragraph that the move wrote
    // as one): the block is no text that the copy holds whole, and a format change there is written
    // as before. (The split at the end of the line above a moved item's copy is no part of it.)
    const inside = planning.parsed.marks.some(
      (other) =>
        other.kind === 'split' &&
        other.entry.group === group &&
        other.segments.some((s) => s.open.from >= range.from && s.open.to < end),
    );
    if (inside) continue;
    // The block's text in the copy: what is on its line after the copy's last closer is markers
    // only (the move's split).
    const after = planning.text.slice(end, Math.max(end, range.to));
    if (
      first.open.from <= range.from &&
      range.from < end &&
      // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
      // span from the first `<!--` to the last `-->`, text between them too, which the code here was
      // written and tested against (a reader's markers would change what it writes).
      /^(?:<!--[\s\S]*-->)?$/.test(after)
    )
      return group;
  }
  return undefined;
}

function planFormat(
  text: string,
  range: Range,
  op: FormatOp,
  tracked: boolean,
  author: Person | undefined,
  shared?: Planning,
): Plan {
  if (range.from < 0 || range.to < range.from || range.to > text.length) {
    throw new RangeError(
      `The range ${range.from}-${range.to} is out of order or outside the text (${text.length} characters)`,
    );
  }
  if (op.kind === 'link' && op.url !== null) assertWritableUrl(op.url);
  if (op.kind === 'callout') assertCalloutType(op.type);
  const parsed = shared?.parsed ?? parse(text);
  const planning: Planning = shared ?? {
    ...formatReader(text, parsed),
    parsed,
    me: tracked ? author?.handle : undefined,
    owner: author?.handle,
    author,
    tracked,
  };
  const limit = parsed.ledgerRange?.from ?? text.length;
  const to = Math.min(limit, snapOut(planning.hidden, range.to, false));
  let from = Math.min(to, snapOut(planning.hidden, range.from, true));
  const blocks: Block[] = [];
  // A block format change applies to the block the cursor is in.
  const forBlocks = isBlockOp(op);
  if (from > to || (from === to && !forBlocks)) return { planning, blocks };
  const front = frontMatterEnd(text);
  if (front >= 0 && from <= front) {
    if (to <= front) throw new EditError("Front matter can't be formatted.", 'front-matter');
    from = front + 1;
  }
  let inVerbatim = false;
  let elsewhere = false;
  const spans = (planning.spans ??= spansOf(planning, parsed));
  let block: Range | undefined;
  /** The end of the last block that a block change took, with the lines under it. */
  let taken = -1;
  for (const paragraph of paragraphsIn(planning, from, to)) {
    // A cursor is in the block it touches; a range takes the blocks it holds text of, as an inline
    // change does, and not the block it ends at the start of.
    const outside =
      forBlocks && from === to
        ? paragraph.to < from ||
          (paragraph.from > to &&
            // Only hidden markers and container syntax between the caret and the paragraph (#420).
            !/^[ \t>\r\n]*$/.test(visible(planning.text, planning.hidden, to, paragraph.from).text))
        : paragraph.to <= from || paragraph.from >= to;
    if (outside) continue;
    if (isRawParagraph(planning, paragraph)) {
      inVerbatim = true;
      continue;
    }
    elsewhere = true;
    // A definition is not text: formatting would leave the links it defines with none (format §2.6).
    const defined = definitionLines(planning, paragraph);
    if (defined && from <= defined.to && defined.from <= to) throw refused(DEFINES);
    // Nor once the pending changes are rejected, which can make a line a definition again: the
    // changes in it, and a deletion above it that brings back the `[label]` it starts with (#335).
    if (
      parsed.marks.some((mark) =>
        mark.segments.some(
          (g) =>
            g.open.from <= paragraph.to &&
            paragraph.from - ABOVE_A_DEFINITION <= (g.close ?? g.open).to,
        ),
      )
    ) {
      if (definedBefore(text, Math.max(from, paragraph.from), Math.min(to, paragraph.to))) {
        throw refused(DEFINES);
      }
    }
    if (forBlocks) {
      if (paragraph.from <= taken) continue;
      // Another person's change in a block that the change leaves as it is, as a box that is
      // checked already, is not in the way.
      const near = paragraphRegion(planning, spans, paragraph);
      // With Track Changes off, as for text (below), the walk of the untracked write tries them.
      const others = tracked && othersIn(planning, near);
      let plan;
      try {
        if (parsed.marks.some(isTextChange)) {
          planning.original ??= originalViewOfText(text);
          planning.newest ??= newestView(text);
        }
        plan = planBlock(planning, paragraph, op, tracked, { from, to });
      } catch (error) {
        throw others ? refused(IN_PARAGRAPH) : error;
      }
      if (!plan) continue;
      if (others || (tracked && othersIn(planning, plan.extent))) throw refused(IN_PARAGRAPH);
      taken = plan.extent.to;
      const lines = {
        from: Math.min(near.from, plan.extent.from),
        to: Math.max(near.to, plan.extent.to),
      };
      const step: Step =
        plan.kind === 'mark'
          ? {
              kind: 'block',
              at: plan.at,
              write: plan.write,
              ...(plan.direct ? { direct: plan.direct } : {}),
            }
          : { kind: 'edit', at: plan.at, changes: plan.changes, id: plan.id, kept: plan.kept };
      if (!block || lines.from < block.from || lines.to > block.to) {
        block = blockRegion(planning, spans, lines, limit, true);
      }
      blocks.push({ steps: [step], region: block, typing: false });
      continue;
    }
    const layout = readLayout(planning, paragraph);
    const clamp = {
      from: indexAt(layout, Math.max(from, paragraph.from)),
      to: indexAt(layout, Math.min(to, paragraph.to)),
    };
    if (clamp.from >= clamp.to) continue;
    // Text all of which is in an insertion of the author's own takes the syntax as typed text.
    const piece = trimmed(layout, clamp);
    const holder = piece && tracked ? holderOf(holdersIn(planning, layout), piece) : undefined;
    const typing = holder?.own === true;
    // Another person's pending change in the paragraph, whose decisions could leave the syntax
    // reading otherwise, is decided first (format §2.6).
    // In a table's cell, it is the cell's text: GFM cuts a row into cells before it reads any
    // inline syntax, so no mark in another cell can change how this one reads (format §3.7, "Cells
    // apart").
    const cell = cellAt(text, parsed, Math.max(from, paragraph.from), Math.min(to, paragraph.to));
    const near = cell?.content ?? paragraphRegion(planning, spans, paragraph);
    // With Track Changes off, outside a table's cells, the syntax is written beside them: the walk
    // of the untracked write tries every order of their decisions (format §2.6, "Track Changes
    // off"), and refuses what reads otherwise in one.
    if (!typing && (tracked || cell)) {
      // A cell in another person's inserted row is theirs as long as the row is pending.
      const row = cell?.table.rows[cell.row]?.insertion;
      // Only where the copy holds the whole range: one that runs in from outside it is decided by
      // the move's decisions in some order (the review of #1794).
      const carrier =
        copyHolding(planning, { from, to }) === undefined
          ? undefined
          : copyHolding(planning, cell?.content ?? paragraph);
      const mark =
        othersMark(planning, near, carrier) ??
        (row && row.entry.by !== planning.owner ? row : undefined);
      if (mark && !theirsLetBe) {
        throw refused(
          cell
            ? `${nameOf(parsed, mark, planning.author)} is in ${cellName(cell)}. Accept or reject it first, then format the cell.`
            : IN_PARAGRAPH,
        );
      }
    }
    // The paragraphs of a block share its region, which is found once.
    if (!block || near.from < block.from || near.to > block.to) {
      block = blockRegion(planning, spans, near, limit);
    }
    const region = block;
    const steps = planParagraph(planning, layout, clamp, op);
    if (steps.length > 0)
      blocks.push({ steps: steps.toSorted((a, b) => a.at - b.at), region, typing });
  }
  if (inVerbatim && !elsewhere) throw new EditError(IN_VERBATIM, 'inside-code');
  return { planning, blocks };
}

/** The body of a file without the line breaks that end it. */
function bodyWithoutEnd(text: string, parsed: Parsed = parse(text)): string {
  const range = parsed.ledgerRange;
  return (range ? text.slice(0, range.from) : text).replace(/[\r\n]+$/, '');
}

/** The message of a change that came out other than it should. */
const SELF_CHECK =
  "This format change can't be written here without altering other text. Make it on less text, or decide the changes next to it first.";

const NEAR_PENDING =
  "This formatting can't be written next to these pending changes: deciding them could leave stray syntax. Accept or reject them first.";

/**
 * What a tracked format change can't be, where one of these refusals stops it and no unit holds it
 * either, in the words of the question that offers to make it without tracking (#1601): the editor
 * asks "Formatting beside pending changes can't be tracked. Make the edit without tracking?" where
 * `untrackedFormat` makes it. The words are the audit's; the refusals keep theirs.
 */
// Made at its first use, not as the module loads: format-blocks.ts, imported first, reaches this
// module through its imports before its own constants are set (entry-points.node.test.ts).
let untrackedWhatMap: ReadonlyMap<string, string> | undefined;
const untrackedWhatOf = (): ReadonlyMap<string, string> =>
  (untrackedWhatMap ??= new Map([
    [IN_PARAGRAPH, "Formatting beside pending changes can't be tracked."],
    [READS_OTHERWISE, "This formatting can't be tracked here."],
    [JOINS, "This formatting can't be tracked next to your new paragraph."],
    [JOINS_MARKED, "This formatting can't be tracked here."],
    [BOX_START, "This formatting can't be tracked next to a pending change."],
    [STRADDLES, "This formatting runs across a pending change and can't be tracked."],
    [SELF_CHECK, "This formatting can't be tracked exactly."],
    [NEAR_PENDING, "This formatting can't be tracked next to these pending changes."],
    [QUOTE_NOT_TRACKED, "This quote can't be tracked here."],
    [UNQUOTE_NOT_TRACKED, "Taking these blocks out of their quote can't be tracked here."],
    [TAKES_IN, "This change can't be tracked apart from the pending changes next to it."],
    ...BLOCK_UNTRACKED_WHAT,
  ]));

/** What a tracked format change that was refused with `message` can't be, in the question's
 * words, where the question is asked (`untrackedWhatOf`); undefined where the refusal stays. */
export function untrackedWhat(message: string): string | undefined {
  return untrackedWhatOf().get(message);
}

/** Why a block change counts marks that a bulleted list would leave apart. */
const REREAD = ' The lines below would be read again.';

/** How many decisions may be tried in one region, which bounds the work of a change: every order of
 * a new mark and four other marks takes about 850. A decision on a region longer than `TRIAL_SIZE`
 * counts as more than one. */
const TRIALS = 1500;
/** A block change has a larger one: the walk of the new mark and five other marks takes about 3000
 * decisions, and a list item can be indented with five other changes pending in its list (rule 5). */
const BLOCK_TRIALS = 6000;
const TRIAL_SIZE = 1000;

/**
 * Whether two files read as the same words, on both readings of punctuation: a delimiter that opens
 * nothing would be read as text. The files are regions, so all of each is read. 'bytes' when their
 * bodies are the same, 'words' when they only read the same. With `pending`, from its readings, which
 * check the paragraphs of the marks apart as they go (see `pendingOf`).
 */
function sameReading(a: string, b: string, pending?: Pending): 'bytes' | 'words' | undefined {
  const parsedA = pending ? pending.parsedOf(a) : parse(a);
  const parsedB = pending ? pending.parsedOf(b) : parse(b, parsedA);
  if (bodyWithoutEnd(a, parsedA) === bodyWithoutEnd(b, parsedB)) return 'bytes';
  // All of it: a line that did not change can read otherwise for one that did, as the next item
  // of a list does when the first starts with a marker on its own line.
  const alike = pending
    ? pending.piecesOf(a).every(({ whole }, i) => whole === pending.piecesOf(b)[i]?.whole)
    : [isPunctuation, isOlderPunctuation].every(
        (punctuation) =>
          plainBody(a, punctuation, 0, Infinity, parsedA) ===
          plainBody(b, punctuation, 0, Infinity, parsedB),
      );
  return alike ? 'words' : undefined;
}

const readsTheSame = (a: string, b: string, pending?: Pending): boolean =>
  sameReading(a, b, pending) !== undefined;

/** How two states compare: they read the same, they don't, or they do but nothing shows that they
 * still do once the marks left pending are decided. */
type Reading = 'same' | 'otherwise' | 'unsure';

/** A file's reading on one reading of punctuation, in pieces: the plain text of each paragraph of
 * the marks left pending, with its place among them, and of each run of other paragraphs between
 * them; and all of it, as `plainBody` has it. */
interface Pieces {
  pieces: string[];
  whole: string;
}

/** The marks apart from a change that its walks leave pending (format-apart.ts), and what the walks
 * and the check before them read of each file, once: its parse, and its pieces on both readings of
 * punctuation. The walks come back to the same files many times. */
interface Pending {
  ids: readonly string[];
  bracketed: boolean;
  parsedOf: (text: string) => Parsed;
  piecesOf: (text: string) => readonly Pieces[];
}

/** `parse`, which reads each file once, and the ledger of the next from the last one read. */
function parsingOnce(): (text: string) => Parsed {
  const parses = new Map<string, Parsed>();
  let last: Parsed | undefined;
  return (text: string) => {
    let parsed = parses.get(text);
    if (!parsed) {
      parsed = parse(text, last);
      parses.set(text, parsed);
      last = parsed;
    }
    return parsed;
  };
}

/**
 * The readings of a walk that leaves `apart` pending. Reading a state, it also makes sure that each
 * paragraph of the marks apart is the paragraph it was in the file without the change: the same
 * segments of those marks (a highlight's may be missing, as it changes no text and the walk without
 * annotations has none), the same visible text, and no marker of a mark that is tried in it. A
 * decision that moved a boundary, or a repair that wrote into it, would make it otherwise; then
 * nothing shows that deciding the marks apart changes only their paragraph, and the walk tries
 * every mark instead (`TryEveryMark`). No such state is known since a split stands for its break
 * (format-apart.ts): the check is there so that the walk doesn't rest on the argument alone.
 */
function pendingOf(apart: Apart): Pending {
  const ids = [...apart.ids];
  const parsedOf = parsingOnce();
  const owners = new Map<string, number>();
  for (const [index, paragraph] of apart.paragraphs.entries()) {
    for (const segment of paragraph.segments) owners.set(segment, index);
  }
  const changingSegments = apart.paragraphs.reduce((sum, { changing }) => sum + changing, 0);
  const read = new Map<string, Pieces[]>();
  const piecesOf = (text: string) => {
    const known = read.get(text);
    if (known) return known;
    const parsed = parsedOf(text);
    const hidden = markerRanges(parsed);
    // A state with a line that the editor reads as a list item and CommonMark as more of the
    // paragraph above (#139) is walked with every mark, as a region with one is.
    if (holdsMisreadItem(text, hidden, parsed.ledgerRange?.from ?? text.length)) {
      throw new TryEveryMark(true);
    }
    const paragraphs = plainParagraphs(
      text,
      [isPunctuation, isOlderPunctuation],
      0,
      Infinity,
      parsed,
    );
    const starts = parsed.marks
      .filter((mark) => apart.ids.has(mark.id))
      .flatMap((mark) =>
        mark.segments.map((segment) => ({
          owner: owners.get(segmentName(mark, segment)),
          at: segment.open.from,
          changes: mark.kind !== 'hl',
        })),
      );
    const tried = hidden.filter(
      ({ mark }) => mark !== undefined && mark.kind !== 'cmt' && !apart.ids.has(mark.id),
    );
    // Which paragraph of marks apart each paragraph is, if it is one, checked: it holds segments of
    // that one only, all of those that change the text, the same visible text, and no marker of a
    // mark that is tried.
    const owned = paragraphs.map(({ range }) => {
      const here = starts.filter(({ at }) => range.from <= at && at <= range.to);
      if (here.length === 0) return undefined;
      const [{ owner } = { owner: undefined }] = here;
      const was = owner === undefined ? undefined : apart.paragraphs[owner];
      if (!was || here.some((start) => start.owner !== owner)) throw new TryEveryMark();
      if (here.filter(({ changes }) => changes).length !== was.changing) throw new TryEveryMark();
      if (tried.some((marker) => marker.from <= range.to && range.from < marker.to)) {
        throw new TryEveryMark();
      }
      if (visible(text, hidden, range.from, range.to).text !== was.shown) throw new TryEveryMark();
      return owner;
    });
    // And no segment of those that change the text is missing, or anywhere else.
    const placed = owned.reduce<number>(
      (sum, owner) => sum + (owner === undefined ? 0 : (apart.paragraphs[owner]?.changing ?? 0)),
      0,
    );
    const changing = starts.filter(({ changes }) => changes).length;
    if (placed !== changingSegments || changing !== changingSegments) throw new TryEveryMark();
    const found = [0, 1].map((punctuation) => {
      const pieces: string[] = [];
      let run: string[] = [];
      for (const [i, { plain }] of paragraphs.entries()) {
        const owner = owned[i];
        const words = plain[punctuation] ?? '';
        if (owner === undefined) {
          run.push(words);
          continue;
        }
        pieces.push(squashSpaces(run.join(' ')), `${owner}\u0000${squashSpaces(words)}`);
        run = [];
      }
      pieces.push(squashSpaces(run.join(' ')));
      const whole = squashSpaces(paragraphs.map(({ plain }) => plain[punctuation] ?? '').join(' '));
      return { pieces, whole };
    });
    read.set(text, found);
    return found;
  };
  return { ids, bracketed: apart.bracketed, parsedOf, piecesOf };
}

/**
 * `readsTheSame`, for states in which the marks apart from the change are pending: 'same' only
 * when the two also read the same piece by piece, the paragraphs of those marks one by one and the
 * runs of the other paragraphs between them, and have the same definitions where a paragraph of
 * those marks has a bracket. Then they read the same with those marks decided in any way, as their
 * decisions change their own paragraph alike in both (format-apart.ts). 'unsure' when they read the
 * same all together only.
 *
 * The last two are there in case, as no way to them is known. A paragraph of marks apart has the
 * same visible text in both files, as `pendingOf` makes sure, and reads otherwise in one only if it
 * is read as raw text there, which shows its markers: the whole differs too, unless another
 * paragraph made up for it word for word. And a format change writes no definition, while
 * `regionFile` copies the file's definitions into both files alike.
 */
function readsApart(a: string, b: string, pending: Pending): Reading {
  const same = sameReading(a, b, pending);
  if (same === undefined) return 'otherwise';
  if (same === 'bytes') return 'same';
  const x = pending.piecesOf(a);
  const y = pending.piecesOf(b);
  const alike = x.every((one, i) => {
    const other = y[i]?.pieces ?? [];
    return one.pieces.length === other.length && one.pieces.every((piece, j) => piece === other[j]);
  });
  if (!alike) return 'unsure';
  if (pending.bracketed) {
    const labels = definedLabels(a);
    const others = definedLabels(b);
    if (labels.size !== others.size || [...labels].some((label) => !others.has(label))) {
      return 'unsure';
    }
  }
  return 'same';
}

/** Thrown by a walk that leaves marks apart pending where it can't show that deciding them makes
 * no difference: every mark is tried instead. */
class TryEveryMark extends Error {
  /** Whether a state had lines read otherwise (`holdsMisreadItem`): the refusal says so. */
  misread: boolean;
  constructor(misread = false) {
    super();
    this.misread = misread;
  }
}

/** Warnings that a decision must not add: marks that don't fit together, and a marker that starts a
 * line. */
const LEFT_WRONG = new Set([
  'unclosed-mark',
  'unopened-close',
  'kind-mismatch',
  'duplicate-id',
  'line-start-marker',
]);

/**
 * What the states of a change are compared with: the file without the change, which each state must
 * read as, and the bytes that rejecting the new marks gives back, when the change also wrote syntax
 * with no mark (in the author's own insertion), or turned back a mark of the author's.
 */
interface Baseline {
  reading: string;
  bytes?: string;
}

/**
 * Tries every order of accepting and rejecting the marks of a region, from `after`, against the same
 * decisions from the baseline. `fresh` are the marks the change wrote, which the baseline does not
 * have. Every state on the way reads as the state it stands for, and once none of `fresh` is left and
 * none of it was accepted, it has the bytes of that state. A decision that works there works here.
 * Every order, and not only one for each combination: a decision can be refused in one order (a
 * backtick that comes back would hide markers) and not in another. No repair is looked for: a change
 * that does not come out is refused, and so is one that makes a decision work that was refused, as
 * nothing shows what that comes to.
 *
 * The marks of `others` that are apart from the change (`pending`) are left pending, unless the walk
 * finds that it can't show them to make no difference, and then they are tried too.
 *
 * @throws EditError when that does not hold, or when there are too many states to try.
 */
function proveDecisions(
  baseline: Baseline,
  after: string,
  fresh: readonly string[],
  others: readonly string[],
  region: RegionSize,
  pending: Pending | undefined,
): void {
  try {
    walkDecisions(baseline, after, fresh, others, region, pending);
  } catch (error) {
    // What reads otherwise with every change accepted is no matter of deciding: the new text is
    // read so, as it would be with Track Changes off.
    if (error instanceof EditError && error.message === NEAR_PENDING) {
      const newest = (text: string) => {
        try {
          return applyChanges(text, acceptAll(text));
        } catch (failed) {
          if (failed instanceof EditError) return undefined;
          throw failed;
        }
      };
      const now = newest(after);
      const then = newest(baseline.reading);
      if (now !== undefined && then !== undefined && !readsTheSame(now, then)) {
        throw refused(READS_OTHERWISE);
      }
    }
    throw error;
  }
}

/** The blocks micromark reads a text as, in order, without what is inside them. */
const blocksOf = (text: string): string =>
  (
    readHtml(text).match(/<\/?(?:p|h[1-6]|hr|pre|ul|ol|li|blockquote|table|tr|th|td)\b/g) ?? []
  ).join('');

/**
 * Whether deciding a pending change, each one alone or all of them, leaves blocks after an inline
 * format of text with Track Changes off that the same decision leaves no trace of before it (#2080):
 * syntax written around the whole text of another person's insertion stays when it is rejected, and
 * `****` reads as a rule, `~~~~` as the start of code. The words in a block may change, as the format
 * changes them; the blocks may not. A decision that can't be made in either is the walk's to judge.
 */
function leavesBlocks(before: string, after: string, ids: readonly string[]): boolean {
  const decided = (text: string, set: readonly string[], action: 'accept' | 'reject') => {
    try {
      return applyChanges(text, (action === 'accept' ? acceptMarks : rejectMarks)(text, [...set]));
    } catch (error) {
      if (error instanceof EditError) return undefined;
      throw error;
    }
  };
  const sets = ids.length > 1 ? [...ids.map((id) => [id]), ids] : [ids];
  for (const set of sets) {
    for (const action of ['reject', 'accept'] as const) {
      const was = decided(before, set, action);
      const now = decided(after, set, action);
      if (was !== undefined && now !== undefined && blocksOf(now) !== blocksOf(was)) return true;
    }
  }
  return false;
}

/** What a region is, for the words of a refusal, and how long it is, which is what a decision on
 * it costs. */
interface RegionSize {
  name: string;
  length: number;
  /** How many decisions may be tried (`TRIALS`, or `BLOCK_TRIALS` for a block change). */
  budget?: number;
  /** A block change whose region has lines that its marks apart can't be left out of, as the
   * numbers below it or an empty item would be read again (format §2.6): the refusal says so. */
  reread?: boolean;
}

/** The walk of `proveDecisions`: with the marks apart left pending, and if that does not show
 * enough, with every mark. */
function walkDecisions(
  baseline: Baseline,
  after: string,
  fresh: readonly string[],
  others: readonly string[],
  region: RegionSize,
  pending: Pending | undefined,
): void {
  const left = new Set(pending?.ids);
  if (pending && others.some((id) => left.has(id))) {
    const tried = others.filter((id) => !left.has(id));
    try {
      walkOrders(baseline, after, fresh, tried, region, pending);
      return;
    } catch (error) {
      if (!(error instanceof TryEveryMark)) throw error;
      // The walk found a state in which the lines below the change are read otherwise: say so if
      // that is why every mark is tried (a numbered item under a nested one, whose item above
      // reads two ways, as a pending change at its start leaves a space).
      if (error.misread && region.budget !== undefined) region = { ...region, reread: true };
    }
  }
  walkOrders(baseline, after, fresh, others, region, undefined);
}

/** Every order of the decisions of `fresh` and `others`, with the marks `pending` left as they are. */
function walkOrders(
  baseline: Baseline,
  after: string,
  fresh: readonly string[],
  others: readonly string[],
  region: RegionSize,
  pending: Pending | undefined,
): void {
  const budget = region.budget ?? TRIALS;
  let trials = budget;
  // A decision in a long region costs as much as several in a paragraph. The definitions copied
  // in from the rest of the file are not the region's.
  const cost = Math.max(1, region.length / TRIAL_SIZE);
  // Only new marks: the change itself takes too many blocks of one list at once.
  const tooMany = () =>
    refused(
      others.length === 0
        ? `This changes too many items of one list at once to check them. Change up to ${region.budget === undefined ? 'five' : 'six'} items at a time.`
        : `There are ${others.length} pending changes in this ${region.name}, too many to check this change against. Accept or reject some of them first.${region.reread ? REREAD : ''}`,
    );
  // Every order of n marks is 2·n·3^(n-1) decisions, when all of them work: past the budget, the
  // walk is not begun.
  const marks = fresh.length + others.length;
  if (marks > 0 && 2 * marks * 3 ** (marks - 1) * cost > budget) throw tooMany();
  const known = new Map<string, string | undefined>();
  const attempt = (text: string, id: string, action: 'accept' | 'reject') => {
    const key = `${id}${action}${text}`;
    if (known.has(key)) return known.get(key);
    trials -= cost;
    if (trials < 0) throw tooMany();
    let result: string | undefined;
    try {
      result = applyChanges(text, action === 'accept' ? accept(text, id) : reject(text, id));
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    known.set(key, result);
    return result;
  };
  // Each file is read once: the walk comes back to the same files many times.
  const parsedOf = pending?.parsedOf ?? parsingOnce();
  const kinds = new Map<string, Map<string, string>>();
  const marksIn = (text: string) => {
    let found = kinds.get(text);
    if (!found) {
      found = new Map(parsedOf(text).marks.map((mark) => [mark.id, mark.kind]));
      kinds.set(text, found);
    }
    return found;
  };
  const wrongIn = (text: string) =>
    parsedOf(text).warnings.filter(({ code }) => LEFT_WRONG.has(code)).length;
  const reads = (a: string, r: string): Reading => {
    if (pending) return readsApart(a, r, pending);
    return readsTheSame(a, r) ? 'same' : 'otherwise';
  };
  /** A file with the marks left pending accepted: where their markers hide nothing. */
  const freedTexts = new Map<string, string | undefined>();
  const freed = (text: string) => {
    if (freedTexts.has(text)) return freedTexts.get(text);
    const inText = marksIn(text);
    const ids = (pending?.ids ?? []).filter((id) => inText.has(id));
    let result: string | undefined;
    try {
      result = applyChanges(text, acceptMarks(text, ids));
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    freedTexts.set(text, result);
    return result;
  };
  const seen = new Set<string>();
  /** `a` is the state, `r` what it reads as, and `b` its bytes once `fresh` is rejected. */
  const visit = (a: string, r: string, b: string, accepted: boolean) => {
    const key = `${accepted ? 'a' : 'p'}${a}\u0000${r}`;
    if (seen.has(key)) return;
    seen.add(key);
    const inA = marksIn(a);
    const undecided = fresh.filter((id) => inA.has(id));
    const reading = reads(a, r);
    if (reading === 'otherwise' || wrongIn(a) > wrongIn(b)) throw refused(NEAR_PENDING);
    if (reading === 'unsure') throw new TryEveryMark();
    if (fresh.length > 0 && undecided.length === 0 && !accepted) {
      if (bodyWithoutEnd(a, parsedOf(a)) !== bodyWithoutEnd(b, parsedOf(b))) {
        throw refused(NEAR_PENDING);
      }
    }
    for (const id of undecided) {
      for (const action of ['reject', 'accept'] as const) {
        const next = attempt(a, id, action);
        if (next === undefined) throw refused(NEAR_PENDING);
        visit(next, r, b, accepted || action === 'accept');
      }
    }
    const inR = marksIn(r);
    for (const id of others) {
      if (!inA.has(id) || !inR.has(id)) continue;
      // A highlight is dismissed, whichever word is used.
      for (const action of inA.get(id) === 'hl'
        ? (['accept'] as const)
        : (['reject', 'accept'] as const)) {
        const nextR = attempt(r, id, action);
        if (nextR === undefined) {
          // Nothing shows what a decision that was refused comes to, so it stays refused.
          if (attempt(a, id, action) !== undefined) throw refused(NEAR_PENDING);
          // Refused while the markers of the marks left pending are there to hide, it may work once
          // they are decided, in a state this walk does not see.
          const opens = (text: string) => {
            const open = freed(text);
            return open === undefined || attempt(open, id, action) !== undefined;
          };
          if (pending && (opens(r) || opens(a))) throw new TryEveryMark();
          continue;
        }
        const nextB = b === r ? nextR : attempt(b, id, action);
        const nextA = attempt(a, id, action);
        if (nextA === undefined || nextB === undefined) throw refused(NEAR_PENDING);
        visit(nextA, nextR, nextB, accepted);
      }
    }
  };
  visit(after, baseline.reading, baseline.bytes ?? baseline.reading, false);
}

/** What a segment of a mark takes up in the file: a split, the break it stands for as well. */
function segmentSpan(mark: MarkRange, segment: Segment, reader: FormatReader): Range {
  const { from } = segment.open;
  if (mark.kind === 'split') {
    const limit = reader.hidden.find((marker) => marker.role === 'ledger')?.from;
    return { from, to: breakEnd(reader.text, segment.open.to, limit) };
  }
  return { from, to: (segment.close ?? openerRange(segment)).to };
}

/** The file without the markers of its comments and highlights. */
function withoutAnnotations(text: string): string {
  const changes = parse(text).marks.flatMap((mark) => {
    if (mark.kind !== 'cmt' && mark.kind !== 'hl') return [];
    return mark.segments.flatMap((segment) => {
      const gone: TextChange[] = [{ ...openerRange(segment), insert: '' }];
      if (segment.close) gone.push({ ...closerRange(text, segment.close), insert: '' });
      return gone;
    });
  });
  return applyChanges(text, inOrder(changes));
}

/** What a region is called in a refusal, by its lines, and how long it is. */
function sizeOf(text: string, region: Range): RegionSize {
  const lines = text.slice(region.from, region.to).split('\n');
  const name = lines.some((line) => ITEM_LINE.test(line))
    ? 'list'
    : lines.some((line) => line.includes('|') && DELIMITER_ROW.test(line))
      ? 'table'
      : /^[ \t]{0,3}>/.test(lines.find((line) => line.trim() !== '') ?? '')
        ? 'quote'
        : 'paragraph';
  return { name, length: region.to - region.from };
}

/**
 * A file of nothing but `region` of `text` with `edits` made to it (in offsets of `text`, all in the
 * region), the reference definitions of the file, and the ledger entries of the marks in it: what a
 * decision does in the region can be tried on it, at a cost that does not grow with the file.
 */
function regionFile(
  text: string,
  ledger: Ledger,
  region: Range,
  edits: readonly TextChange[],
): string {
  return regionLines(text, ledger, region, [region], edits);
}

/**
 * `regionFile`, of the lines `parts` of the region (each with the edits that are in it), one under
 * the other: the header row, delimiter row and one row of a table whose other rows no change of a
 * cell can reach (`scopeOf`).
 */
function regionLines(
  text: string,
  ledger: Ledger,
  region: Range,
  parts: readonly Range[],
  edits: readonly TextChange[],
): string {
  const eol = eolOf(text);
  if (edits.some((edit) => !parts.some((part) => edit.from >= part.from && edit.to <= part.to))) {
    throw refused(SELF_CHECK);
  }
  const body = parts
    .map((part) => {
      const inPart = edits
        .filter((edit) => edit.from >= part.from && edit.to <= part.to)
        .map((edit) => ({ ...edit, from: edit.from - part.from, to: edit.to - part.from }));
      return applyChanges(text.slice(part.from, part.to), inOrder(inPart));
    })
    .join(eol);
  const ids = new Set(scan(body).markers.map((marker) => marker.id));
  const local: Ledger = {
    version: 1,
    people: ledger.people,
    marks: Object.fromEntries(Object.entries(ledger.marks).filter(([id]) => ids.has(id))),
    comments: ledger.comments.filter((thread) => ids.has(thread.id)),
  };
  // A reference is a link by what is defined elsewhere in the file, which no change here alters.
  const definitions = body.includes('[')
    ? [...text.matchAll(/^[ \t]{0,3}\[[^\]\n]+\]:.*$/gm)]
        .filter((match) => match.index < region.from || match.index > region.to)
        .map((match) => match[0].replace(/<!--[\s\S]*?-->/g, ''))
    : [];
  const written = inEol(serializeLedger(normalizeLedger(body, local)), eol);
  return [body, ...definitions, written].join(eol + eol) + eol;
}

/** What a change does in one region, for the check of it. */
interface RegionChange {
  region: Range;
  /** Syntax written with no mark, and the author's own marks changed in place. */
  direct: TextChange[];
}

/** The changes of the body, without those of the ledger: what is past the body, and the ledger
 * that a file which had none gets. */
function bodyChanges(parsed: Parsed, changes: readonly TextChange[]): TextChange[] {
  const ledger = parsed.ledgerRange?.from ?? Infinity;
  // What is written or taken away at the very end of the body, as the closer of a mark there, is
  // the body's.
  return changes.filter(
    (change) => change.to <= ledger && !change.insert.includes('<!-- redlines'),
  );
}

/** The blocks whose regions meet, as one region that covers them all. */
function regionsOf(blocks: readonly RegionChange[]): RegionChange[] {
  const regions: RegionChange[] = [];
  for (const block of blocks.toSorted((a, b) => a.region.from - b.region.from)) {
    const known = regions.at(-1);
    if (known && block.region.from <= known.region.to) {
      known.region = { from: known.region.from, to: Math.max(known.region.to, block.region.to) };
      known.direct.push(...block.direct);
    } else regions.push({ region: block.region, direct: [...block.direct] });
  }
  return regions;
}

/**
 * Whether the change reads as the file without it, before any decision (the check before the walks),
 * and the readings the walks of the region go on with: those of the marks apart, when there are
 * some and they hold here; otherwise none, and the walks try every mark.
 */
function readsAsBefore(
  local: string,
  after: string,
  pending: Pending | undefined,
): { alike: boolean; pending: Pending | undefined; misread: boolean } {
  if (pending) {
    try {
      return { alike: readsTheSame(local, after, pending), pending, misread: false };
    } catch (error) {
      if (!(error instanceof TryEveryMark)) throw error;
      return { alike: readsTheSame(local, after), pending: undefined, misread: error.misread };
    }
  }
  return { alike: readsTheSame(local, after), pending: undefined, misread: false };
}

/** Whether `local` has a numbered item with a number other than 1 four columns in or more, or a
 * line that the reading of list items can't place (an empty item under a line of text): the lines
 * below a block change there are read again, and their marks are tried (format §2.6). A numbered
 * item less than four columns in reads from the lines above it, and its marks are left pending. */
function readAgain(local: string): boolean {
  if (/^(?: {0,3}>[ \t]?)*(?: {4,}|[ ]*\t)[ \t]*(?:[02-9]|\d{2,})\d*[.)](?:[ \t]|$)/m.test(local)) {
    return true;
  }
  const parsed = parse(local);
  return holdsMisreadItem(local, markerRanges(parsed), parsed.ledgerRange?.from ?? local.length);
}

/** The marks of `local`, the file of `region` before a change whose edits there are `touching` (in
 * offsets of the file), that are apart from the change (format-apart.ts), to leave pending; none
 * when there are none. */
function pendingIn(
  local: string,
  region: Range,
  touching: readonly TextChange[],
): Pending | undefined {
  const parsed = parse(local);
  const footprint = touching.map((edit) => ({
    from: edit.from - region.from,
    to: edit.to - region.from,
  }));
  const apart = marksApart(formatReader(local, parsed), parsed, footprint);
  return apart.ids.size > 0 ? pendingOf(apart) : undefined;
}

/**
 * Looks at what a change makes of each region, before it is written, on the region by itself. Text in
 * the author's own insertion only has to read as before, as typed text does. Elsewhere, every order
 * of deciding every mark in the region, the new ones and the others (another person's in the
 * paragraph itself would have refused the change), reads as the same decisions without the change,
 * with comments and without; and rejecting the new marks gives back the bytes (format §2.6). Marks
 * apart from the change are left pending, unless `checking` asks for every mark. `changes` are those
 * of the file, in offsets of `text`, and `ledger` the ledger that goes with them.
 */
function selfCheck(
  text: string,
  parsed: Parsed,
  changes: readonly TextChange[],
  ledger: Ledger,
  blocks: readonly RegionChange[],
  created: readonly string[],
  checking: Checking,
): void {
  const before = parsed.ledger;
  const body = bodyChanges(parsed, changes);
  for (const { region, direct: allDirect } of regionsOf(blocks)) {
    const inside = (change: TextChange) => change.from >= region.from && change.to <= region.to;
    const everything = body.filter(
      (change) => change.from <= region.to && region.from <= change.to,
    );
    if (!everything.every(inside)) throw refused(SELF_CHECK);
    // Changes in several cells of a table, none of whose marks is in two of them, are checked one
    // cell at a time (format §3.7, "Cells apart").
    for (const { touching, direct } of cellGroups(text, parsed, everything, allDirect) ?? [
      { touching: everything, direct: allDirect },
    ]) {
      // A change in one cell of a table is checked against that cell's marks, on the lines of its
      // row where the table's rows and columns have no change of their own.
      const spot = cellOfEdits(text, parsed, touching);
      const { elsewhere, lines } = scopeOf(text, parsed, spot);
      const fileOf = (of: Ledger, edits: readonly TextChange[]) =>
        lines ? regionLines(text, of, region, lines, edits) : regionFile(text, of, region, edits);
      const local = fileOf(before, []);
      const after = fileOf(ledger, touching);
      const marks = parse(after).marks;
      const carriers = carriersOf(after, marks, created);
      const others = marks
        .filter(
          (mark) =>
            mark.kind !== 'cmt' &&
            !created.includes(mark.id) &&
            !elsewhere.has(mark.id) &&
            !carriers.has(mark.entry.group ?? ''),
        )
        .map((mark) => mark.id);
      const apart =
        !checking.everyMark && others.length > 0 ? pendingIn(local, region, touching) : undefined;
      const { alike, pending, misread } = readsAsBefore(local, after, apart);
      if (!alike) throw refused(READS_OTHERWISE);
      const bytes = direct.length > 0 ? fileOf(before, direct) : local;
      const fresh = marks.filter((mark) => created.includes(mark.id)).map((mark) => mark.id);
      const size = {
        ...sizeOf(text, region),
        ...(lines ? { length: lines.reduce((sum, line) => sum + line.to - line.from, 0) } : {}),
        ...(checking.blockChange
          ? { budget: BLOCK_TRIALS, reread: misread || readAgain(local) }
          : {}),
      };
      proveDecisions({ reading: local, bytes }, after, fresh, others, size, pending);
      if (marks.some((mark) => mark.kind === 'cmt' || mark.kind === 'hl')) {
        const bare = { reading: withoutAnnotations(local), bytes: withoutAnnotations(bytes) };
        proveDecisions(bare, withoutAnnotations(after), fresh, others, size, pending);
      }
    }
  }
}

/**
 * The groups of the moves of blocks whose copy holds a new mark (format §3.14, #1517). The move's
 * decisions are not tried with the change: either half decides the whole move, which takes the copy
 * back to the old place with the change in it or leaves it at the new, so no decision of it can make
 * the change's syntax read otherwise; and the move is decided so only where the copy can go back as
 * it is (`moved-blocks.ts`). Here, without the rest of the file, a half of it would be decided alone.
 */
function carriersOf(
  text: string,
  marks: readonly MarkRange[],
  created: readonly string[],
): Set<string> {
  const carriers = new Set<string>();
  if (copiesAsBefore) return carriers;
  const fresh = marks.filter((mark) => created.includes(mark.id));
  for (const mark of marks) {
    const group = mark.entry.group;
    const first = mark.segments[0];
    const last = mark.segments.at(-1);
    if (!isCopy(mark) || group === undefined || !first || !last?.close) continue;
    const from = first.open.from;
    const to = closerRange(text, last.close).to;
    // Every new mark in the copy: a change that runs in from outside it (from the item before a
    // moved item, say) is tried with the move's decisions, which refuse it (the review of #1794).
    const holds =
      fresh.length > 0 &&
      fresh.every((made) =>
        made.segments.every(
          (segment) => segment.open.from >= from && (segment.close ?? segment.open).to <= to,
        ),
      );
    if (holds) carriers.add(group);
  }
  return carriers;
}

/**
 * The changes of a region split by the cell they are in, when each is wholly in a cell of one table
 * and no mark they write has pieces in two cells: the cells of a rectangle that was formatted at
 * once. Undefined where they are in one cell or not all in cells.
 */
function cellGroups(
  text: string,
  parsed: Parsed,
  touching: readonly TextChange[],
  direct: readonly TextChange[],
): { touching: TextChange[]; direct: TextChange[] }[] | undefined {
  if (touching.length < 2) return undefined;
  const groups = new Map<string, { touching: TextChange[]; direct: TextChange[] }>();
  const place = (change: TextChange, kind: 'touching' | 'direct') => {
    const spot = cellAt(text, parsed, change.from, change.to);
    if (!spot) return false;
    const key = `${spot.table.from}:${spot.row}:${spot.col}`;
    let group = groups.get(key);
    if (!group) {
      group = { touching: [], direct: [] };
      groups.set(key, group);
    }
    group[kind].push(change);
    return true;
  };
  if (!touching.every((change) => place(change, 'touching'))) return undefined;
  if (!direct.every((change) => place(change, 'direct'))) return undefined;
  if (groups.size < 2) return undefined;
  // A mark with pieces in two cells is decided as one, and can't be tried a cell at a time.
  const owner = new Map<string, string>();
  for (const [key, group] of groups) {
    for (const change of group.touching) {
      for (const [, id] of change.insert.matchAll(/<!--(?:fmt |\/)([a-z0-9]{4})/g)) {
        if (id !== undefined && owner.get(id) !== undefined && owner.get(id) !== key) {
          return undefined;
        }
        if (id !== undefined) owner.set(id, key);
      }
    }
  }
  return [...groups.values()];
}

/**
 * The change as tracked `fmt` marks by `ctx.author`: one mark per block, sharing a `group` when there
 * are several, which is `ctx.group` or a new id. Text in the author's own insertion gets the syntax
 * with no mark, and a pending format change of the author's that this one turns back goes away.
 * `range` covers visible text, as `trackedEdit`'s does. Nothing changes where the text is as asked.
 *
 * @throws RangeError when the range lies outside the text.
 * @throws EditError in the words the editor shows: in code (`inside-code`), in front matter
 *   (`front-matter`), where another person's pending format change or the placement of the markers
 *   is in the way (`no-legal-placement`), for an address that would be read as markup (`markup`).
 */
export function trackedFormat(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits {
  return withDialect(ctx.dialect, () =>
    op.kind === 'quote'
      ? quoteTracked(text, range, op.on, ctx, op.deeper)
      : // Beside a grid table, never another person's change in the old text (#2289).
        besideGrid(
          text,
          ctx,
          formatOrWidened(text, range, op, ctx),
          () => formatOnView(text, range, op),
          () => untrackedFormat(text, range, op, { dialect: ctx.dialect }),
        ),
  );
}

/** A format change as a tracked change: in a grid table its own form, else its fine form, or where
 * that has no place, the replacement of the unit that holds it. */
/**
 * The format change as Track Changes off makes it on the newest view, in the file's offsets: what a
 * replacement of its unit writes (#2289). A block of the view that the file's markers keep apart (a
 * paragraph right under another person's closer) is changed as the view reads it.
 */
function formatOnView(text: string, range: Range, op: FormatOp): TextChange[] {
  const view = newestView(text);
  return untrackedFormat(
    view.text,
    { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) },
    op,
  ).map((edit) => ({
    from: view.map.toSource(edit.from),
    to: view.map.toSource(edit.to, -1),
    insert: edit.insert,
  }));
}

function formatOrWidened(text: string, range: Range, op: FormatOp, ctx: EditContext): TrackedEdits {
  if (!isBlockOp(op)) return formatOrWidenedOnce(text, range, op, ctx);
  // A move of the lines under a narrower marker that neither the fine form nor a replacement can
  // write is left out, as before #2477 (`narrowerOrAsBefore`), with the ids the first try drew.
  const recorded = recordIds(ctx);
  return narrowerOrAsBefore(
    () => formatOrWidenedOnce(text, range, op, recorded.ctx),
    () => formatOrWidenedOnce(text, range, op, recorded.replay()),
  );
}

function formatOrWidenedOnce(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits {
  const recorded = recordIds(ctx);
  const grid = gridFormat(text, range, op, ctx);
  if (grid) return grid;
  try {
    return formatTracked(text, [range], op, recorded.ctx, LEAVING_MARKS_APART);
  } catch (error) {
    // Beside another person's pending change: the fine form on the author's own words, theirs
    // left outside, where it reads right in every order (#2488).
    const beside = besideTheirs(text, range, op, recorded.replay, error, ctx);
    if (beside) return beside;
    // Where the fine form has no place, it is a replacement of the unit that holds it; what the
    // copy's own form of a move can't write is written as before it (`afterRefusal`).
    const done = afterRefusal(
      error,
      text,
      () => formatTracked(text, [range], op, recorded.replay(), LEAVING_MARKS_APART),
      (cause) =>
        cause instanceof EditError && cause.message === BOX_IN_HEADING
          ? boxOverHeading(text, range, op, recorded.replay, cause)
          : keepingOthers(text, range, op, recorded.replay, cause, ctx),
    );
    // A replacement that moves the lines under a narrower marker is kept only where accepting it
    // gives what Track Changes off writes: one that leaves a line of its own after a fence, once
    // accepted, would add a blank line at each toggle, and the write from before #2477 is made
    // (`narrowerOrAsBefore`).
    if (narrowerMovePlanned() && !acceptsAsUntracked(text, range, op, done, ctx)) throw error;
    return done;
  }
}

/** Whether `op` is a format of text, not of blocks: #2488's writes are for these alone. */
function inlineFormat(op: FormatOp): boolean {
  return op.kind === 'inline' || op.kind === 'link' || op.kind === 'clear';
}

/** Whether the fine form writes beside another person's pending change in the paragraph (or the
 * cell), for `besideTheirs`'s write, which then checks it. */
let theirsLetBe = false;

/** Whether `error` is the fine form's refusal of a paragraph or a cell that holds another
 * person's pending change. */
function refusedBesideTheirs(error: unknown): boolean {
  return (
    error instanceof EditError &&
    (error.message === IN_PARAGRAPH ||
      error.message.endsWith(' Accept or reject it first, then format the cell.'))
  );
}

/**
 * An inline format on words beside another person's pending change in the same paragraph or cell,
 * as its fine form: the author's mark on their own words, theirs left outside it (#2488). Only
 * where the write's changes touch none of their marks, every mark stands after it, micromark
 * reads its file as its newest view, and every order of deciding the marks of its paragraphs reads
 * alike and gives one text. Undefined elsewhere, and the refusal stands for the writes after it.
 */
function besideTheirs(
  text: string,
  range: Range,
  op: FormatOp,
  replay: () => EditContext,
  cause: unknown,
  ctx: EditContext,
): TrackedEdits | undefined {
  if (!inlineFormat(op) || !refusedBesideTheirs(cause)) return undefined;
  const heard = widenedSoFar();
  const was = theirsLetBe;
  theirsLetBe = true;
  let done: TrackedEdits;
  try {
    done = formatTracked(text, [range], op, replay(), LEAVING_MARKS_APART);
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) {
      forgetWidenings(heard);
      return undefined;
    }
    throw error;
  } finally {
    theirsLetBe = was;
  }
  if (holdsBesideTheirs(text, done.changes, ctx.author.handle)) return done;
  forgetWidenings(heard);
  return undefined;
}

/** `besideTheirs` on several ranges at once (the cells of a rectangle, #2527): their formats as
 * one write, other people's marks left outside, where that reads right; undefined elsewhere. */
function besideTheirsIn(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  replay: () => EditContext,
  ctx: EditContext,
): TrackedEdits | undefined {
  if (!inlineFormat(op)) return undefined;
  // Ranges apart, as the cells of a rectangle are: two in one paragraph or one cell each plan the
  // paragraph's runs, and a run that both reach (Bold off in a part of it turns it off in all of it)
  // would be written twice (#1093). The ranges as one selection are the person's to make.
  if (!rangesApart(text, ranges)) return undefined;
  const heard = widenedSoFar();
  const was = theirsLetBe;
  theirsLetBe = true;
  let done: TrackedEdits;
  try {
    done = formatTracked(text, ranges, op, replay(), LEAVING_MARKS_APART);
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) {
      forgetWidenings(heard);
      return undefined;
    }
    throw error;
  } finally {
    theirsLetBe = was;
  }
  if (holdsBesideTheirs(text, done.changes, ctx.author.handle)) return done;
  forgetWidenings(heard);
  return undefined;
}

/** Whether no two of `ranges` are in one paragraph or one cell: each in a cell of its own, or a
 * blank line between it and the next. */
function rangesApart(text: string, ranges: readonly Range[]): boolean {
  const parsed = parse(text);
  const sorted = ranges.toSorted((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1]!, sorted[i]!];
    const [one, two] = [cellAt(text, parsed, a.from, a.to), cellAt(text, parsed, b.from, b.to)];
    if (
      one &&
      two &&
      one.table.from === two.table.from &&
      (one.row !== two.row || one.col !== two.col)
    )
      continue;
    if (!one && !two && /\n[ \t>]*\r?\n/.test(text.slice(a.to, b.from))) continue;
    return false;
  }
  return true;
}

/** Whether `changes`, a fine format write, leave every other person's mark of `text` outside and
 * standing, and read right in every order (`besideTheirs`). */
function holdsBesideTheirs(
  text: string,
  changes: readonly TextChange[],
  me: string,
  /** Whether the author's own marks may be taken in, as a replacement of them does. */
  ownTakenIn = false,
): boolean {
  if (changes.length === 0) return false;
  const before = parse(text);
  // Nothing of theirs is taken out or replaced: in their marks, only markers and syntax are put in,
  // the author's format marks on the words, and no old text that holds theirs (a payload).
  const theirs = before.marks.filter((mark) => mark.entry.by !== me);
  for (const change of changes) {
    const inTheirs = theirs.some((mark) =>
      mark.segments.some(
        ({ open, close }) => open.from < change.to && (close?.to ?? open.to) > change.from,
      ),
    );
    if (!inTheirs) continue;
    if (change.to > change.from || /<!--(?:sub|del|ins) /.test(change.insert)) return false;
  }
  const end = before.ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return false;
  const after = applyChanges(text, changes);
  const read = parse(after);
  if (read.warnings.length > before.warnings.length) return false;
  const standing = new Set(read.marks.map((mark) => mark.id));
  if (!before.marks.every((mark) => standing.has(mark.id) || (ownTakenIn && mark.entry.by === me)))
    return false;
  // Read with LF line breaks, as the orders below: in a CRLF file it reads the whole body.
  if (readsOtherMicromark(...changesWithLf(text, changes))) return false;
  const from = minOf(body.map((change) => change.from));
  let shift = 0;
  for (const change of body) shift += change.insert.length - (change.to - change.from);
  const to = maxOf(body.map((change) => change.to)) + shift;
  // The orders are read with LF line breaks: both walks find the paragraphs around the edit by
  // their blank lines, `\n\n`, and in a CRLF file would read the whole body in every state.
  const lf = withLf(after, from, to);
  if (ordersReadNear(lf.text, lf.from, lf.to) !== 'alike') return false;
  // The marks of the stretch decided in every order give one text: read on the stretch alone, with
  // the ledger after it, so that the cost is the paragraph's, not the file's.
  const lfRead = lf.text === after ? read : parse(lf.text);
  const cut = stretchOf(lf.text, lfRead.ledgerRange?.from ?? lf.text.length, lf.from, lf.to);
  const last = cut.from + cut.length;
  // A mark that runs out of the stretch is decided with all of it: the whole file is read.
  const across = lfRead.marks.some((mark) => {
    const ends = mark.segments.map((g) => [g.open.from, (g.close ?? g.open).to] as const);
    const inside = ends.some(([a, b]) => a < last && b > cut.from);
    const outside = ends.some(([a, b]) => a < cut.from || b > last);
    return inside && outside;
  });
  if (across) return !ordersDifferNear(lf.text, lf.from, lf.to);
  return !ordersDifferNear(cut.text, lf.from - cut.from, lf.to - cut.from);
}

/** `text` with LF line breaks, and `changes` made to it. */
function changesWithLf(text: string, changes: readonly TextChange[]): [string, TextChange[]] {
  if (!text.includes('\r\n')) return [text, [...changes]];
  const at = (end: number) => end - (text.slice(0, end).split('\r\n').length - 1);
  return [
    text.replaceAll('\r\n', '\n'),
    changes.map((change) => ({
      from: at(change.from),
      to: at(change.to),
      insert: change.insert.replaceAll('\r\n', '\n'),
    })),
  ];
}

/** `text` with LF line breaks, and `from` and `to` in it. */
function withLf(
  text: string,
  from: number,
  to: number,
): { text: string; from: number; to: number } {
  if (!text.includes('\r\n')) return { text, from, to };
  const crs = (end: number) => text.slice(0, end).split('\r\n').length - 1;
  return { text: text.replaceAll('\r\n', '\n'), from: from - crs(from), to: to - crs(to) };
}

/** The lines of `text` from the blank line before `from` to the one after `to` (or the body's
 * ends), with the ledger that starts at `ledger` after them. */
function stretchOf(
  text: string,
  ledger: number,
  from: number,
  to: number,
): { text: string; from: number; length: number } {
  const blank = (start: number, end: number) => /^[ \t\r]*$/.test(text.slice(start, end));
  let start = text.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  while (start > 0) {
    const before = text.lastIndexOf('\n', start - 2) + 1;
    if (blank(before, start - 1)) break;
    start = before;
  }
  let end = text.indexOf('\n', to);
  while (end >= 0 && end < ledger) {
    const next = text.indexOf('\n', end + 1);
    if (blank(end + 1, next < 0 ? text.length : next)) break;
    end = next;
  }
  if (end < 0 || end > ledger) end = ledger;
  return {
    text: text.slice(start, end) + '\n\n' + text.slice(ledger),
    from: start,
    length: end - start,
  };
}

/** `theirsKeptOut` for an inline format whose replacement `done` took in another person's
 * change: the same format, made on the newest view, written with theirs left out. */
function keptOutOfFormat(
  text: string,
  range: Range,
  op: FormatOp,
  replay: (again?: boolean) => EditContext,
  done: TrackedEdits,
): TrackedEdits | undefined {
  // The edits as Track Changes off makes them on the newest view, in its offsets, as `widen` takes.
  let edits: TextChange[];
  try {
    const view = newestView(text);
    edits = untrackedFormat(
      view.text,
      { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) },
      op,
    );
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  if (edits.length === 0) return undefined;
  const read = parse(text);
  const end = read.ledgerRange?.from ?? text.length;
  const body = done.changes.filter((change) => change.from < end);
  const from = minOf(body.map((change) => change.from));
  const to = maxOf(body.map((change) => change.to));
  const held = read.marks
    .filter((mark) =>
      mark.segments.some(({ open, close }) => open.from < to && (close?.to ?? open.to) > from),
    )
    .map((mark) => mark.id);
  return theirsKeptOut(text, edits, replay(true), { held });
}

/** Whether accepting `done`'s own marks gives the file Track Changes off writes for `op`. */
function acceptsAsUntracked(
  text: string,
  range: Range,
  op: FormatOp,
  done: TrackedEdits,
  ctx: EditContext,
): boolean {
  let untracked: string;
  try {
    untracked = applyChanges(text, untrackedFormat(text, range, op));
  } catch {
    // Where Track Changes off has no write here, the replacement is kept only where it holds no
    // other person's pending change: else accepting it would accept theirs (#2480's review).
    return !takesInOthers(text, done.changes, ctx.author.handle);
  }
  let accepted = applyChanges(text, done.changes);
  for (const id of done.markIds) accepted = applyChanges(accepted, accept(accepted, id));
  return accepted === untracked;
}

/** Whether `op` is Code on a selection whose lines hold a link, a picture or an autolink, where
 * the Epic refused Code before #2322 wrote it: there a replacement never takes in another person's
 * change. Elsewhere the replacement stays as it was (an older family, #2190). */
function codeBesideSource(text: string, range: Range, op: FormatOp): boolean {
  if (op.kind !== 'inline' || op.format !== 'code' || !op.on) return false;
  const from = text.lastIndexOf('\n', range.from - 1) + 1;
  const end = text.indexOf('\n', range.to);
  const lines = text.slice(from, end < 0 ? text.length : end).replace(/<!--[^]*?-->/g, '');
  return /\]\(|\]\[|<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>|<[^\s<>@]+@[^\s<>]+>/.test(lines);
}

/**
 * `done`, a replacement of the unit that holds a format change, unless its old text would take in
 * another person's pending change or comment: accepting the replacement would accept it for them,
 * and its new text would hold it as plain text (#2322's review). There the editor asks to make the
 * change without tracking, which keeps their change as it is (`TAKES_IN`).
 */
function keepingOthers(
  text: string,
  range: Range,
  op: FormatOp,
  replay: (again?: boolean) => EditContext,
  cause: unknown,
  ctx: EditContext,
): TrackedEdits {
  const heard = widenedSoFar();
  const done = widenedCellFormat(text, [range], op, replay(), cause);
  // Where the replacement takes in another person's change, the write of the unit that leaves
  // theirs out, if one reads right (#2488, as the block commands' #2411).
  if (
    inlineFormat(op) &&
    done.markIds.length > 0 &&
    takesInOthers(text, done.changes, ctx.author.handle)
  ) {
    const heardFirst = widenedSoFar();
    const kept = keptOutOfFormat(text, range, op, replay, done);
    if (kept && !foldsOwn(parse(text), kept.changes, ctx)) {
      forgetWideningsBetween(heard, heardFirst);
      return kept;
    }
    forgetWidenings(heardFirst);
  }
  // Where nothing narrower reads right, an inline format (and Code beside a link or a picture,
  // #2322) is not written as a replacement that holds their change in its old text: the editor
  // asks to make it without tracking, which keeps their change pending (#2488).
  if (!inlineFormat(op) && !codeBesideSource(text, range, op)) return done;
  if (!holdsTheirs(text, done, ctx)) return done;
  // Not written: the replacement's notice is not told.
  forgetWidenings(heard);
  // Code over part of another person's highlight or comment: their anchor takes the whole code span
  // in, as an anchor placed over code does (format §5, #1601), where that rule places it.
  const anchored = codeOverTheirAnchor(text, range, op, replay, ctx);
  if (anchored) return anchored;
  // The replacement of the least text that holds the change and the author's own marks it reaches
  // into, none of theirs, where it reads right in every order (the review of #2493, round 2).
  if (inlineFormat(op)) {
    const narrow = ownReplaced(text, range, op, replay, ctx, done.markIds);
    if (narrow) return narrow;
  }
  throw theirsInTheWay(text, [range], op, ctx, done);
}

/** Why Code is refused across another person's highlight or comment where §5 places no anchor
 * on the code span: a backtick or an emphasis delimiter right outside it (#2493). */
export function codeAcrossAnchor(name: string, comment: boolean): string {
  const what = comment ? 'comment' : 'highlight';
  return `Code can't be made across ${name}'s ${what} here. Remove the ${what} or pick the text beside it.`;
}

/** The notice of Code that took another person's anchor out to the code span's edges (#2493). */
export function anchorGrownNotice(name: string, comment: boolean): string {
  return comment
    ? `${name}'s comment is now on all of the code.`
    : `${name}'s highlight now covers all of the code.`;
}

/** The notices of the writes of Code that took another person's anchor out to its edges, each with
 * the text it wrote: told by the editor only for the write it makes (`drainAnchorNotices`). */
const anchorNotices: { after: string; said: string }[] = [];

/**
 * The notices of the anchors that Code took out to its edges (#2493), of the writes since the last
 * call that gave `after`, the document as it now is; the others, writes tried and not made, are
 * forgotten.
 */
export function drainAnchorNotices(after?: string): string[] {
  const said = anchorNotices.filter((n) => n.after === after).map((n) => n.said);
  anchorNotices.length = 0;
  return [...new Set(said)];
}

/**
 * Code on `range` where the only other people's marks it reaches into are highlights and comments
 * (#2493's review, round 2): a marker can't stand in a code span, so their opener or closer inside
 * the range goes to the range's edge, and a point anchor in front of it, as §5 places an anchor
 * whose end falls in a code span; then the format is written beside their anchor. Only where §5
 * widens such an end: no backtick and no `*`, `_` or `~` right outside the span, else refused in
 * words that name their highlight or comment. Undefined where it doesn't apply or doesn't read
 * right in every order.
 */
function codeOverTheirAnchor(
  text: string,
  range: Range,
  op: FormatOp,
  replay: () => EditContext,
  ctx: EditContext,
): TrackedEdits | undefined {
  if (op.kind !== 'inline' || op.format !== 'code' || !op.on || range.from >= range.to) {
    return undefined;
  }
  const read = parse(text);
  const me = ctx.author.handle;
  const touches = (from: number, to: number) => from < range.to && to > range.from;
  const reached = read.marks.filter((mark) =>
    mark.segments.some(({ open, close }) => touches(open.from, (close ?? open).to)),
  );
  const theirs = reached.filter((mark) => mark.entry.by !== me);
  if (theirs.length === 0 || theirs.some((m) => m.kind !== 'hl' && m.kind !== 'cmt')) {
    return undefined;
  }
  const owner = theirs[0]!;
  const name =
    read.ledger.people.find((person) => person.handle === owner.entry.by)?.name ?? owner.entry.by;
  const comment = owner.kind === 'cmt';
  const out = anchorsOutOfCode(text, range, theirs);
  if (out === undefined) return undefined;
  if (out === 'unclean') throw new EditError(codeAcrossAnchor(name, comment), 'no-legal-placement');
  const { moved, from, to } = out;
  const heard = widenedSoFar();
  const done = codeInside(moved, from, to, op, replay, me);
  if (!done) {
    // No write keeps their anchor and reads right in every order, as where the file already has a
    // marker that starts a line of text: refused in words that name it, as no pending change
    // stands in the way.
    forgetWidenings(heard);
    throw new EditError(codeAcrossAnchor(name, comment), 'no-legal-placement');
  }
  const result = applyChanges(moved, done.changes);
  // Their marks stand, with their entries as they were: nothing is written in their name.
  const now = parse(result);
  for (const mark of theirs) {
    if (!now.marks.some((m) => m.id === mark.id)) return undefined;
    if (JSON.stringify(now.ledger.marks[mark.id]) !== JSON.stringify(read.ledger.marks[mark.id])) {
      return undefined;
    }
  }
  anchorNotices.push({ after: result, said: anchorGrownNotice(name, comment) });
  return { changes: changesBetween(text, result), markIds: done.markIds, extendedIds: [] };
}

/** Code on `from`..`to` of `moved` written by the tracked writer, its format mark inside the
 * anchors at the range's edges, where it holds beside them (`holdsBesideTheirs`). */
function codeInside(
  moved: string,
  from: number,
  to: number,
  op: FormatOp,
  replay: () => EditContext,
  me: string,
): TrackedEdits | undefined {
  const was = theirsLetBe;
  theirsLetBe = true;
  try {
    const done = formatTracked(moved, [{ from, to }], op, replay(), LEAVING_MARKS_APART);
    return holdsBesideTheirs(moved, done.changes, me) ? done : undefined;
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) return undefined;
    throw error;
  } finally {
    theirsLetBe = was;
  }
}

/**
 * Code on `range` of `moved` with Track Changes off, where anchors stand right outside it: written
 * as on the text without them, the backticks inside the anchors. Throws the refusal where the text
 * gives none, or holds a backtick or a marker, or the file would read otherwise.
 */
function codeBetweenAnchors(
  moved: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext,
): string {
  try {
    return applyChanges(moved, formatUntracked(moved, range, op, ctx, LEAVING_MARKS_APART));
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    const words = moved.slice(range.from, range.to);
    if (/[`\n]|<!--/.test(words) || words.trim() !== words) throw error;
    const written = `${moved.slice(0, range.from)}\`${words}\`${moved.slice(range.to)}`;
    const before = parse(moved);
    const after = parse(written);
    if (
      after.warnings.length > before.warnings.length ||
      after.marks.length !== before.marks.length
    )
      throw error;
    if (readsOtherMicromark(...changesWithLf(moved, changesBetween(moved, written)))) throw error;
    return written;
  }
}

/**
 * `text` with the markers of `marks` (highlights and comments) that stand inside `range` taken out
 * to its edges, as §5 places an anchor whose end falls in a code span: an opener or a point in
 * front of the range, a closer after it; and the range in the text that gives. Undefined where no
 * marker is inside; `'unclean'` where §5 widens no end there: a backtick or `*`, `_` or `~` right
 * outside the range.
 */
function anchorsOutOfCode(
  text: string,
  range: Range,
  marks: readonly MarkRange[],
): { moved: string; from: number; to: number } | 'unclean' | undefined {
  const moves: { from: number; to: number; start: boolean }[] = [];
  const inside = (at: number, end: number) => at > range.from && end < range.to;
  for (const mark of marks) {
    for (const { open, close } of mark.segments) {
      if (inside(open.from, open.to)) moves.push({ ...open, start: true });
      if (close && inside(close.from, close.to)) moves.push({ ...close, start: false });
    }
  }
  // A highlight or comment exactly on the range, its markers right outside: nothing to move.
  const edges = marks.some((mark) =>
    mark.segments.some(
      ({ open, close }) =>
        open.to === range.from || (close !== undefined && close.from === range.to),
    ),
  );
  if (moves.length === 0 && !edges) return undefined;
  const view = newestView(text);
  const before = view.text[view.map.fromSource(range.from) - 1] ?? '';
  const after = view.text[view.map.fromSource(range.to)] ?? '';
  if (/[`*_~]/.test(before + after)) return 'unclean';
  moves.sort((a, b) => a.from - b.from);
  const marker = (move: { from: number; to: number }) => text.slice(move.from, move.to);
  const openers = moves
    .filter((m) => m.start)
    .map(marker)
    .join('');
  // An opener at the start of a block's text has a line of its own, and a blank line after it, as
  // an anchor that starts a block is placed (§3.3).
  const line = lineStart(text, range.from);
  const prefix = text.slice(line, range.from);
  const eol = text.slice(lineEnd(text, line), lineEnd(text, line) + 2) === '\r\n' ? '\r\n' : '\n';
  const ownLine =
    openers !== '' && prefixLength(text.slice(line, lineEnd(text, line))) === prefix.length;
  let moved =
    text.slice(0, range.from) +
    (ownLine ? `${openers}${eol}${prefix.trimEnd()}${eol}${prefix}` : openers);
  const from = moved.length;
  let cursor = range.from;
  for (const move of moves) {
    moved += text.slice(cursor, move.from);
    cursor = move.to;
  }
  moved += text.slice(cursor, range.to);
  const to = moved.length;
  moved +=
    moves
      .filter((m) => !m.start)
      .map(marker)
      .join('') + text.slice(range.to);
  return { moved, from, to };
}

/**
 * `op` on `range` as the tracked replacement of the least text that holds what it changes, with the
 * whole of each of the author's own marks it reaches into and none of another person's: a
 * substitution whose old text is those bytes, her own markers in it, and whose new text is the
 * stretch as Track Changes off formats it. Kept only where it leaves every other person's mark as it
 * stands, reads right in every order (`holdsBesideTheirs`), and rejecting it gives the file back.
 */
function ownReplaced(
  text: string,
  range: Range,
  op: FormatOp,
  again: (again?: boolean) => EditContext,
  ctx: EditContext,
  drawn: readonly string[],
): TrackedEdits | undefined {
  const view = newestView(text);
  const at = { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) };
  let edits: TextChange[];
  try {
    edits = untrackedFormat(view.text, at, op);
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  if (edits.length === 0) return undefined;
  const read = parse(text);
  const end = read.ledgerRange?.from ?? text.length;
  let from = view.map.toSource(Math.min(at.from, minOf(edits.map((edit) => edit.from))), -1);
  let to = view.map.toSource(Math.max(at.to, maxOf(edits.map((edit) => edit.to))), 1);
  // Each mark it reaches into, whole: the author's own only.
  for (let grown = true; grown;) {
    grown = false;
    for (const mark of read.marks) {
      const segments = mark.segments.map(({ open, close }) => [open.from, (close ?? open).to]);
      if (!segments.some(([a, b]) => a! < to && b! > from)) continue;
      if (mark.entry.by !== ctx.author.handle) return undefined;
      if (segments.every(([a, b]) => a! >= from && b! <= to)) continue;
      const a = Math.min(from, minOf(segments.map(([s]) => s!)));
      const b = Math.max(to, maxOf(segments.map(([, e]) => e!)));
      if (a < from || b > to) [from, to, grown] = [a, b, true];
    }
  }
  if (to > end || text.slice(from, to).includes('\n')) return undefined;
  const vFrom = view.map.fromSource(from);
  const vTo = view.map.fromSource(to);
  const after = applyChanges(view.text, edits);
  const shift = after.length - view.text.length;
  // A substitution of the stretch: its old text the bytes as they stand, the author's own markers
  // in them, so that rejecting it gives back her pending marks with their entries; its new text the
  // stretch as Track Changes off formats it.
  const replay = again(true);
  // The id of the write it takes the place of, drawn already: a new one only where it drew none.
  const taken = idsIn(text);
  const id = drawn.find((drew) => !taken.has(drew)) ?? newId(taken, replay.random);
  const ledger = workingLedger(read.ledger);
  addPerson(ledger, replay.author);
  const entry: MarkEntry = { by: replay.author.handle, at: replay.time };
  if (replay.group !== undefined) entry.group = replay.group;
  if (replay.note !== undefined) entry.note = replay.note;
  ledger.marks[id] = entry;
  const eol = eolOf(text, read.ledgerRange);
  const insert = `<!--sub ${id} ${encodePayload(text.slice(from, to), eol)}-->${after.slice(vFrom, vTo + shift)}<!--/${id}-->`;
  let changes: TextChange[];
  try {
    changes = commitEdit(text, [{ from, to, insert }], ledger, { parsed: read, created: [id] });
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  if (!holdsBesideTheirs(text, changes, ctx.author.handle, true)) return undefined;
  const made = applyChanges(text, changes);
  if (newestView(made).text !== after) return undefined;
  // Rejecting it gives back the body as it was, and every entry of the ledger.
  const rejected = applyChanges(made, rejectMarks(made, [id]));
  const back = parse(rejected);
  if (
    rejected.slice(0, back.ledgerRange?.from) !== text.slice(0, read.ledgerRange?.from) ||
    read.marks.some(
      (mark) =>
        JSON.stringify(back.ledger.marks[mark.id]) !== JSON.stringify(read.ledger.marks[mark.id]),
    )
  ) {
    return undefined;
  }
  return { changes, markIds: [id], extendedIds: [] };
}

/** Whether `done` is a replacement that holds another person's change in its old text. */
function holdsTheirs(text: string, done: TrackedEdits, ctx: EditContext): boolean {
  if (done.markIds.length === 0 || !takesInOthers(text, done.changes, ctx.author.handle)) {
    return false;
  }
  const parsed = parse(applyChanges(text, done.changes));
  return parsed.marks.some((mark) => mark.kind === 'sub' && done.markIds.includes(mark.id));
}

/** The refusal of an inline format on `ranges` that only a replacement holding another person's
 * change could track (#2488): the editor asks to make it without tracking, which keeps theirs
 * pending (`TAKES_IN`); where made so it can't keep theirs either (Bold off on their own pending
 * bold, text of their insertion), theirs is to be decided first (`THEIRS_FIRST`). */
function theirsInTheWay(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
  done: TrackedEdits,
): EditError {
  const keeps =
    !inlineFormat(op) || ranges.every((range) => untrackedKeepsTheirs(text, range, op, ctx));
  // The other people's marks the replacement would hold, so that the question can name whose.
  const read = parse(text);
  const end = read.ledgerRange?.from ?? text.length;
  const body = done.changes.filter((change) => change.from < end);
  const held = read.marks
    .filter(
      (mark) =>
        mark.entry.by !== ctx.author.handle &&
        mark.segments.some(({ open, close }) =>
          body.some((change) => open.from < change.to && (close ?? open).to > change.from),
        ),
    )
    .map((mark) => mark.id);
  if (keeps) return new EditError(TAKES_IN, 'no-legal-placement', held);
  return new EditError(THEIRS_FIRST, 'no-legal-placement');
}

/** Whether `op` made without tracking on `range` writes something and keeps every other person's
 * mark of `text` as it stands: its markers, and no warning more. */
function untrackedKeepsTheirs(text: string, range: Range, op: FormatOp, ctx: EditContext): boolean {
  let changes: TextChange[];
  try {
    changes = untrackedFormat(text, range, op, { dialect: ctx.dialect });
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
  if (changes.length === 0) return false;
  const before = parse(text);
  const after = parse(applyChanges(text, changes));
  if (after.warnings.length > before.warnings.length) return false;
  const markers = (read: typeof before) =>
    read.marks
      .filter((mark) => mark.entry.by !== ctx.author.handle)
      .flatMap((mark) =>
        mark.segments.flatMap(({ open, close }) => [
          read.text.slice(open.from, open.to),
          close ? read.text.slice(close.from, close.to) : '',
        ]),
      )
      .join('|');
  return markers(before) === markers(after);
}

/**
 * A task's box in front of an item's text that a line under it makes a heading, tracked (#2027):
 * the replacement of the list that holds it, or where the new item joins the list beside it (a
 * numbered item made a bulleted task above bullets), of the lines the lists stand on together. Not
 * where the replacement would take in another person's pending change or comment: its old text
 * would hold it, and its new text have it as plain text, which accepting the replacement accepts
 * for them, or gives back after they rejected it. There, and where no replacement reads alike,
 * `cause` stands, and the editor asks to make the change without tracking.
 */
function boxOverHeading(
  text: string,
  range: Range,
  op: FormatOp,
  replay: () => EditContext,
  cause: EditError,
): TrackedEdits {
  let done: TrackedEdits;
  try {
    done = widenedCellFormat(text, [range], op, replay(), cause);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    done = acrossLists(text, range, op, replay(), cause);
  }
  if (takesInOthers(text, done.changes, replay().author.handle))
    throw new EditError(BOX_IN_HEADING);
  return done;
}

/** The replacement of the lines without a blank one between them that hold `range`: lists next to
 * each other, which a change of one item's marker joins. */
function acrossLists(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
  cause: EditError,
): TrackedEdits {
  const view = newestView(text);
  const at = { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) };
  const blank = /\r?\n[ \t]*\r?\n/g;
  let from = 0;
  let to = view.text.length;
  for (const gap of view.text.matchAll(blank)) {
    const end = gap.index + gap[0].length;
    if (end <= at.from) from = end;
    else if (gap.index >= at.to) {
      to = gap.index;
      break;
    }
  }
  to = from + view.text.slice(from, to).replace(/\s+$/, '').length;
  const edits = untrackedFormat(view.text, at, op);
  try {
    const done = widen(text, edits, ctx, true, { from, to });
    if (done.touchingOthers.length > 0) throw cause;
    return { changes: done.changes, markIds: [done.id], extendedIds: [] };
  } catch (error) {
    if (error instanceof Untrackable || error instanceof EditError) throw cause;
    throw error;
  }
}

/** Whether `changes` replace text that holds a pending change or a comment that isn't `me`'s. */
function takesInOthers(text: string, changes: readonly TextChange[], me: string): boolean {
  const parsed = parse(text);
  const end = parsed.ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return false;
  const from = Math.min(...body.map((change) => change.from));
  const to = Math.max(...body.map((change) => change.to));
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(({ open, close }) => open.from < to && (close?.to ?? open.to) > from),
  );
}

/** `trackedFormat` as marks at the grain of the change only: what reads alike in every order, or
 * the refusal. For the tests of the fine forms. */
export function fineFormat(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits {
  return withDialect(ctx.dialect, () =>
    op.kind === 'quote'
      ? quoteTracked(text, range, op.on, ctx, op.deeper)
      : formatTracked(text, [range], op, ctx, LEAVING_MARKS_APART),
  );
}

/**
 * `trackedFormat` of several ranges of one text at once, as one change: the ranges are in order and
 * apart (the cells of a rectangle), and each is planned on the text as it is. Every block they
 * make has its own mark, and all of them share one group. A range that lies in a cell of a table is
 * checked against the marks of that cell, and not against all those of the table (format §3.7,
 * "Cells apart"), so that many cells cost many small checks, and the text is read once. For the
 * formats of text, not for a change of blocks.
 *
 * @throws RangeError when a range lies outside the text.
 * @throws EditError as `trackedFormat` does, for the first range that can't take it.
 */
export function trackedFormatRanges(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits {
  return withDialect(ctx.dialect, () => {
    if (op.kind === 'quote') {
      const [range, ...more] = ranges;
      if (!range || more.length > 0) throw new TypeError('A quote is asked of one range.');
      return quoteTracked(text, range, op.on, ctx, op.deeper);
    }
    const recorded = recordIds(ctx);
    try {
      return formatTracked(text, ranges, op, recorded.ctx, LEAVING_MARKS_APART);
    } catch (error) {
      return afterRefusal(
        error,
        text,
        () => formatTracked(text, ranges, op, recorded.replay(), LEAVING_MARKS_APART),
        (cause) => {
          const heard = widenedSoFar();
          const done = widenedCellFormat(text, ranges, op, recorded.replay(), cause);
          // Whole cells, as one cell (#2488): never a replacement that holds their change.
          if (!inlineFormat(op) || !holdsTheirs(text, done, ctx)) return done;
          forgetWidenings(heard);
          // Each cell's own format, their change left outside it, where that reads right (#2527).
          const beside = besideTheirsIn(text, ranges, op, recorded.replay, ctx);
          if (beside) return beside;
          throw theirsInTheWay(text, ranges, op, ctx, done);
        },
      );
    }
  });
}

/** A range that lies in the text, or the error every writer throws for one that doesn't. */
function assertInText(text: string, range: Range): void {
  if (range.from < 0 || range.to < range.from || range.to > text.length) {
    throw new RangeError(
      `The range ${range.from}-${range.to} is out of order or outside the text (${text.length} characters)`,
    );
  }
}

/** A paragraph's lines as the fine form of a quote takes them: no heading, rule, table or
 * underline, which a quote keeps and a change of type would not. */
const PLAIN_LINES = /^(?! {0,3}(?:#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$|=+[ \t]*$))[^|\n]*$/;

/**
 * A quote put around the blocks of `range`, or taken off them, as a tracked change (format §2.6,
 * "Quote levels"). Where every block it touches is a plain paragraph at the top level (`on`), or a
 * quote at the top level that holds one plain paragraph (`off`), it is a change of kind on each
 * block, `was=p` or `was=quote`, as Paragraph › Quote wrote it before it was a command of its own:
 * the text isn't touched, so a comment or another person's change on it stays where it is. Each
 * paragraph is then a quote of its own. Anything else (a heading, a list, a quote in a quote or in an
 * item, a quote of several blocks) is the replacement of the unit that holds the blocks (§3.12),
 * which every order of decisions reads alike: the edit is made on the newest view, as Track Changes
 * off makes it. No kind mark can say it: a kind mark changes one block, and a heading's or a list's
 * kind is what stays.
 *
 * @throws EditError where no unit holds the blocks: the editor asks to make it without tracking.
 */
function quoteTracked(
  text: string,
  range: Range,
  on: boolean,
  ctx: EditContext,
  deeper = false,
): TrackedEdits {
  assertInText(text, range);
  // In a long file, written and checked on the blocks around the range alone, with a ledger of
  // their own marks: every check reads the file many times over, and the quote's write never
  // reaches past its blocks (#2423's round 3: a key in a 0.5 MB file took 2.5 s, Shift-Tab 14 s).
  const parsed = parse(text);
  const part = excerpts
    ? excerptOf(text, parsed, [{ ...range, insert: '' }], { blocks: 3 })
    : undefined;
  if (!part) return quoteTrackedIn(text, range, on, ctx, deeper);
  const own = parse(part.text);
  const small = smallOf(part, own);
  const done = quoteTrackedIn(
    small,
    { from: part.toExcerpt(range.from), to: part.toExcerpt(range.to) },
    on,
    ctx,
    deeper,
  );
  if (done.changes.length === 0) return done;
  // The ids it drew are new in the whole file too; else the file is written whole.
  const ids = new Set(Object.keys(parsed.ledger.marks));
  if (done.markIds.some((id) => ids.has(id) && !own.ledger.marks[id])) {
    return quoteTrackedIn(text, range, on, ctx, deeper);
  }
  // The blocks' change: the excerpt's blocks before and after the write, to the line breaks in
  // front of the ledger, which the file's own ledger write sets (the writer can give the end of
  // the body and the new ledger as one change).
  const after = applyChanges(small, done.changes);
  const body = blocksChange(part, small, after);
  // The file's ledger, with the entries the write gave its new and changed marks (and people).
  const written = parse(after).ledger;
  const marks = { ...parsed.ledger.marks };
  for (const id of [...done.markIds, ...done.extendedIds]) {
    const entry = written.marks[id];
    if (entry) marks[id] = entry;
  }
  const known = new Set(parsed.ledger.people.map((person) => person.handle));
  const people = [
    ...parsed.ledger.people,
    ...written.people.filter((person) => !known.has(person.handle)),
  ];
  const bodyAfter = applyChanges(text, body);
  let delta = 0;
  for (const change of body) delta += change.insert.length - (change.to - change.from);
  const ledgerChanges = setLedger(
    bodyAfter,
    normalizeLedger(bodyAfter, { ...parsed.ledger, people, marks }),
  ).map((change) => ({ ...change, from: change.from - delta, to: change.to - delta }));
  return { ...done, changes: [...body, ...ledgerChanges] };
}

/**
 * The change of an excerpt's blocks that a write on its short file (`small`, giving `after`) makes,
 * in the whole file's offsets: the blocks before and after, each to the line breaks in front of its
 * ledger, their common start and end left out. None where they are the same.
 */
function blocksChange(part: Excerpt, small: string, after: string): TextChange[] {
  const end = (t: string) => blocksEndOf(t, parse(t).ledgerRange?.from ?? t.length);
  const a = small.slice(0, end(small));
  const b = after.slice(0, end(after));
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let hi = 0;
  while (
    hi < a.length - lo &&
    hi < b.length - lo &&
    a[a.length - 1 - hi] === b[b.length - 1 - hi]
  ) {
    hi++;
  }
  if (lo === a.length - hi && lo === b.length - hi) return [];
  return [
    {
      from: part.toFile(lo),
      to: part.toFile(a.length - hi),
      insert: b.slice(lo, b.length - hi),
    },
  ];
}

/**
 * An excerpt with a ledger of its own marks only. Where it keeps none, its blocks and one line
 * break, with no ledger, as a short file of them is: a ledger with no entries is taken out, and the
 * line breaks it leaves would be the end of the body that a write takes in.
 */
function smallOf(part: Excerpt, own: Parsed): string {
  const ledger = normalizeLedger(part.text, own.ledger);
  const eol = part.text.includes('\r\n') ? '\r\n' : '\n';
  if (Object.keys(ledger.marks).length === 0 && ledger.comments.length === 0) {
    return part.text.slice(0, blocksEndOf(part.text, part.ledgerAt)) + eol;
  }
  return applyChanges(part.text, setLedger(part.text, ledger));
}

/** Where an excerpt's blocks end: before the line breaks in front of its ledger at `ledgerAt`. */
function blocksEndOf(text: string, ledgerAt: number): number {
  let end = ledgerAt;
  while (end > 0 && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
  return end;
}

/** Whether a quote level in a long file is written on the blocks around the range alone. */
let excerpts = true;

/** `run` with every quote level written on the whole file, until what it returns settles: for the
 * tests that hold the two alike (#2423's round 3). */
export function withoutQuoteExcerpts<T>(run: () => T): T {
  const was = excerpts;
  excerpts = false;
  let result: T;
  try {
    result = run();
  } catch (error) {
    excerpts = was;
    throw error;
  }
  if (result instanceof Promise) {
    return result.finally(() => {
      excerpts = was;
    }) as T;
  }
  excerpts = was;
  return result;
}

/** `quoteTracked` on the file as it is given. */
function quoteTrackedIn(
  text: string,
  range: Range,
  on: boolean,
  ctx: EditContext,
  deeper: boolean,
): TrackedEdits {
  const none: TrackedEdits = { changes: [], markIds: [], extendedIds: [] };
  const view = newestView(text);
  const at = { from: view.map.fromSource(range.from), to: view.map.fromSource(range.to) };
  const read = parse(view.text);
  const level = quoteLevel(view.text, read, at, on, deeper);
  if (!level) return none;
  const edits = level.changes;
  const parsed = parse(text);
  const recorded = recordIds(ctx);
  // A deeper quote is in a quote, where no change of kind can say it.
  const apart = deeper ? null : kindsApart(view.text, read, at, on);
  if (apart !== null) {
    try {
      const kinds = formatOrWidened(
        text,
        range,
        { kind: 'block', to: on ? 'quote' : 'p' },
        recorded.ctx,
      );
      // The same lines, but for a blank line the mark writes (under a thematic break, rule 2).
      const lines = (of: string) => of.replace(/\n{2,}/g, '\n');
      const written = applyChanges(text, kinds.changes);
      // Never where it takes another person's mark into a payload (a quote taken off writes its
      // blocks apart from their marks below, #2423).
      const folds = !on && foldsOthers(parsed, written, ctx);
      // Nor where its unit reaches past the quote's lines, into the block before it (a `>` with no
      // space after it, whose light mark can't give the space back, #2423).
      const from = view.map.toSource(level.lines.from, -1);
      const past =
        !on &&
        kinds.changes.some((change) => change.from < from && !onlyMarkers(text, change, from));
      if (
        kinds.changes.length > 0 &&
        !folds &&
        !past &&
        lines(newestView(written).text) === lines(apart)
      ) {
        return kinds;
      }
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  try {
    const heardBefore = widenedSoFar();
    const inner = deeper
      ? innerWrite(text, edits, level.inner, recorded.replay(), parsed, ctx)
      : null;
    if (inner) return inner;
    // A deeper level, or a quote taken off, never folds a pending mark into the quote's
    // replacement (#2423): written apart from the marks first, then the unit that leaves other
    // people's out, then asked about.
    const keepsMarks = deeper || !on;
    if (keepsMarks) {
      const around = aroundMarks(text, view, edits, recorded.replay);
      if (around) return around;
    }
    // The ids it draws are drawn again by a write that leaves other people's marks out (below).
    const drawing = recordIds(recorded.replay());
    const done = widen(text, edits, drawing.ctx, true, level.lines);
    // Another person's mark that ends at the unit's edge is decided with the block next to it, and
    // the replacement would not read alike in every order with it (#107).
    if (done.touchingOthers.length > 0) throw new Untrackable('no-unit', '');
    // Nor one that folds the person's own pending change or comment into its old text: rejecting
    // Quote alone would lose it (#2186). Refused as a block command's is, and asked about.
    if (foldsOwn(parsed, done.changes, ctx)) {
      forgetWidenings(heardBefore);
      throw refusedFor(
        text,
        parsed,
        [range],
        { kind: 'quote', on, ...(deeper ? { deeper } : {}) },
        ctx,
        done.changes,
      );
    }
    // Where its old text holds another person's pending change, the write of the unit alone that
    // leaves theirs out is written, if one reads right (#2411); else this one stands, and the card
    // of the change says what it holds (#2325). The unit told of is the one written.
    const heardFirst = widenedSoFar();
    const kept = theirsKeptOut(text, edits, drawing.replay(true), done, level.lines);
    // A deeper quote's write reads as its newest view line for line, as the oracle reads it, where
    // the file did before: the replacement of an item's text, its opener on the marker's line, can
    // stand where micromark reads no item, and a line break there shows (#2388).
    const unsound = (changes: readonly TextChange[]) => deeper && readsOtherAfter(text, changes);
    if (kept && !foldsOwn(parsed, kept.changes, ctx) && !unsound(kept.changes)) {
      forgetWideningsBetween(heardBefore, heardFirst);
      return kept;
    }
    forgetWidenings(heardFirst);
    if (unsound(done.changes)) throw new Untrackable('no-unit', '');
    // Asked about, where another person's mark would go into the old text: the editor names whose.
    if (keepsMarks && othersHeld(parsed, done.held, ctx)) {
      forgetWidenings(heardBefore);
      throw new Untrackable('no-unit', '');
    }
    // Inside another person's new text, the lines the unit begins with that stay as they were stay
    // theirs, in front of the replacement (#2002).
    return (
      leadKept(text, done, ctx.author.handle) ?? {
        changes: done.changes,
        markIds: [done.id],
        extendedIds: [],
      }
    );
  } catch (error) {
    if (error instanceof Untrackable) throw refused(on ? QUOTE_NOT_TRACKED : UNQUOTE_NOT_TRACKED);
    throw error;
  }
}

/**
 * A change of quote level written apart from every pending mark in its blocks (#2423): the lines
 * between the marks replaced at the grain of the edit, so that each replacement ends before a mark
 * and opens again after it where the blocks go on, and every mark stays outside a payload, live and
 * its author's. `edits` are the changes of the newest view. Kept only where every mark of the file
 * stands as it did, micromark reads the file as its newest view, every order of deciding the marks
 * near it reads alike, accepting the new marks gives the newest view the level asks for, and
 * rejecting them gives the file back; else null.
 */
export function aroundMarks(
  text: string,
  view: ReturnType<typeof newestView>,
  edits: readonly TextChange[],
  ctx: () => EditContext,
): TrackedEdits | null {
  return (
    aroundMarksAt(text, view, edits, ctx(), false) ?? aroundMarksAt(text, view, edits, ctx(), true)
  );
}

/**
 * The most lines of the blocks a change of quote level is in, for the write parted around their
 * marks (`aroundMarks`): every order of deciding the parts' marks is read over the blocks, 27
 * readings for three marks. Tab in a one-paragraph quote of 39 lines took 105 ms (110 in CRLF) in a
 * slot run at load 30, a third of 300 ms (#2423's round 3: 177 s for a quote of 2,000 lines, before
 * its splits were taken out at once). Longer blocks are written as they were before the parted
 * write, and never with another person's mark folded in; they are #2533's.
 */
export const PARTED_MOST_LINES = 40;

/** `aroundMarks`, its parts as the edits reach, or (`whole`) each run on to its line's end. */
function aroundMarksAt(
  text: string,
  view: ReturnType<typeof newestView>,
  edits: readonly TextChange[],
  ctx: EditContext,
  whole: boolean,
): TrackedEdits | null {
  const parsed = parse(text);
  const end = parsed.ledgerRange?.from ?? text.length;
  const spans = parsed.marks
    .flatMap((mark) =>
      mark.segments.map((s) => ({ from: s.open.from, to: (s.close ?? s.open).to })),
    )
    .filter((span) => span.to <= end)
    .toSorted((a, b) => a.from - b.from);
  if (spans.length === 0) return null;
  // The edits in the file: none of them may fall in a mark.
  const placed: TextChange[] = [];
  for (const edit of edits) {
    const from = view.map.toSource(edit.from, -1);
    const to = edit.to === edit.from ? from : view.map.toSource(edit.to, 1);
    if (spans.some((span) => span.from < to && from < span.to)) return null;
    if (spans.some((span) => span.from < from && from < span.to)) return null;
    placed.push({ from, to, insert: edit.insert });
  }
  placed.sort((a, b) => a.from - b.from);
  const first = placed[0];
  const last = placed.at(-1);
  if (!first || !last) return null;
  // Blocks of more lines than PARTED_MOST_LINES are written as before #2423 (asked, or the unit's
  // write that keeps their marks out): checking every order of the parts' marks reads the whole
  // stretch a few dozen times, a few ms a line.
  const blockFrom = blankBefore(text, Math.max(0, first.from - 2))?.from ?? 0;
  const blockTo = blankAfter(text, last.to)?.from ?? end;
  let lines = 0;
  for (
    let at = text.indexOf('\n', blockFrom);
    at >= 0 && at < blockTo;
    at = text.indexOf('\n', at + 1)
  ) {
    if (++lines > PARTED_MOST_LINES) return null;
  }
  // Only a mark in the edits' blocks parts them. With none there, the blocks are written as before
  // the parted write, wherever else the file has marks: as in a file of those blocks alone, which
  // the write in a long file is made on (#2423's round 3, found by the differential of the row
  // grid with another person's marks fifty blocks away).
  if (!spans.some((span) => span.from < blockTo && span.to > blockFrom)) return null;
  // The stretch of the edits, parted at the marks in it: one replacement for each part with edits.
  const cuts: Range[] = [];
  let at = first.from;
  for (const span of spans) {
    if (span.to <= at || span.from >= last.to) continue;
    if (span.from > at) cuts.push({ from: at, to: span.from });
    at = Math.max(at, span.to);
  }
  if (at <= last.to) cuts.push({ from: at, to: last.to });
  // A part runs on to the end of its line, short of a mark: an edit at a line's start alone would
  // be a marker there (format §3.3), and the line's text takes the mark's place.
  for (const cut of whole ? cuts : []) {
    const stop = spans.find((span) => span.from >= cut.to)?.from ?? end;
    const eol = text.indexOf('\n', cut.to);
    const lineTo = eol < 0 ? end : text[eol - 1] === '\r' ? eol - 1 : eol;
    cut.to = Math.max(cut.to, Math.min(lineTo, stop));
  }
  const parts: TextChange[] = [];
  for (const cut of cuts) {
    const inside = placed.filter((edit) => edit.from >= cut.from && edit.to <= cut.to);
    if (inside.length === 0) continue;
    const shifted = inside.map((edit) => ({
      ...edit,
      from: edit.from - cut.from,
      to: edit.to - cut.from,
    }));
    parts.push({ ...cut, insert: applyChanges(text.slice(cut.from, cut.to), shifted) });
  }
  // An edit that a mark parts (one across a mark's edge) has no part to go in.
  const counted = parts.reduce(
    (n, part) => n + placed.filter((e) => e.from >= part.from && e.to <= part.to).length,
    0,
  );
  if (counted !== placed.length) return null;
  let done: TrackedEdits;
  try {
    done = trackedEdits(text, parts, ctx);
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) return null;
    throw error;
  }
  // No split inside a paragraph: the line break the writer marks there is no block break, and the
  // old text has it, so a split decided alone would join the two lines' words, which neither
  // version has (#2423's round 2). The replacement holds both lines; its split is left out.
  const written = withoutOwnSplits(text, done, parsed);
  if (!written) return null;
  done = written;
  const after = applyChanges(text, done.changes);
  const read = parse(after);
  // Every mark of the file stands as it did, outside every payload.
  const standing = new Set(read.marks.map((mark) => mark.id));
  if (!parsed.marks.every((mark) => standing.has(mark.id))) return null;
  const inPayload = new Set(payloadMarksOf(read).map((found) => found.mark.id));
  if (parsed.marks.some((mark) => inPayload.has(mark.id))) return null;
  const known = new Set(parsed.marks.map((mark) => mark.id));
  const ids = read.marks.filter((mark) => !known.has(mark.id)).map((mark) => mark.id);
  if (ids.length === 0) return null;
  if (readsOtherMicromark(text, done.changes)) return null;
  try {
    // A split is decided with the replacement it parts.
    const decided = read.marks.filter((mark) => !known.has(mark.id) && mark.kind !== 'split');
    const deciding = decided.map((mark) => mark.id);
    const accepted = applyChanges(after, acceptMarks(after, deciding));
    const wanted = applyChanges(view.text, edits);
    const got = newestView(accepted).text;
    // A replacement that ends after a fence closes on a line of its own (§3.3), which accepted is a
    // bare line of the quote at its end: the same quote, read alike.
    const endless = (quoted: string) => quoted.replace(/^(?:> ?)+[ \t]*\r?\n(?=\r?\n|$)/gm, '');
    if (got !== wanted && (endless(got) !== wanted || readHtml(got) !== readHtml(wanted))) {
      return null;
    }
    const rejected = applyChanges(after, rejectMarks(after, deciding));
    if (bodyText(rejected) !== bodyText(text)) return null;
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  // From the blank line before the stretch to the one after it, in the file after the change.
  let moved = last.to;
  for (const change of done.changes) {
    if (change.to <= last.to) moved += change.insert.length - (change.to - change.from);
  }
  const stop = read.ledgerRange?.from ?? after.length;
  // (Blank lines as the format reads them, CRLF's too; a quote's blank `>` line is none.)
  const next = blankAfter(after, moved)?.from;
  const from = blankBefore(after, Math.max(0, first.from - 2))?.from ?? 0;
  if (ordersReadNear(after, from, next === undefined ? stop : Math.min(next, stop)) !== 'alike') {
    return null;
  }
  return { changes: done.changes, markIds: ids, extendedIds: [] };
}

/**
 * `done` without the splits it writes, each taken out as accepting it does (the marker and its
 * entry go, the line break stays), so that the replacement around them holds the line break as its
 * old and new text both do. Null where accepting one fails.
 */
function withoutOwnSplits(text: string, done: TrackedEdits, parsed: Parsed): TrackedEdits | null {
  const known = new Set(parsed.marks.map((mark) => mark.id));
  let after = applyChanges(text, done.changes);
  const splits = parse(after)
    .marks.filter((mark) => mark.kind === 'split' && !known.has(mark.id))
    .map((mark) => mark.id);
  if (splits.length === 0) return done;
  // All at once: one reading of the file, not one for each split, which a long quote has one of on
  // every line (#2423's round 3: Tab in a quote of 2,000 lines took minutes).
  try {
    after = applyChanges(after, acceptMarks(after, splits));
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  return {
    changes: changesBetween(text, after),
    markIds: done.markIds.filter((id) => !splits.includes(id)),
    extendedIds: done.extendedIds,
  };
}

/** Whether `change`, before `from`, is only the lines a mark's opener stands on (§3.3). */
function onlyMarkers(text: string, change: TextChange, from: number): boolean {
  return change.to <= from && /^(?:\r?\n)*$/.test(text.slice(change.from, change.to));
}

/** Whether `written` holds another person's mark of `parsed` in a payload. */
function foldsOthers(parsed: Parsed, written: string, ctx: EditContext): boolean {
  const inPayload = new Set(payloadMarksOf(parse(written)).map((found) => found.mark.id));
  return parsed.marks.some((mark) => inPayload.has(mark.id) && mark.entry.by !== ctx.author.handle);
}

/** Whether `held`, the marks a replacement takes in, has another person's. */
function othersHeld(parsed: Parsed, held: readonly string[], ctx: EditContext): boolean {
  const ids = new Set(held);
  return parsed.marks.some((mark) => ids.has(mark.id) && mark.entry.by !== ctx.author.handle);
}

/** A file's text before its ledger. */
function bodyText(text: string): string {
  const range = parse(text).ledgerRange;
  return range ? text.slice(0, range.from).trimEnd() : text.trimEnd();
}

/** Whether `changes` leave a file that reads otherwise than its newest view, line for line, where
 * `text` read as its own. */
function readsOtherAfter(text: string, changes: readonly TextChange[]): boolean {
  return !readsOtherExactly(text) && readsOtherExactly(applyChanges(text, changes));
}

/**
 * A deeper quote written as the replacement of its own blocks, the quote around them left outside
 * (#2388): the opener stands on a line of the quote of its own above them (format §3.3), so that
 * another person's change in another block of the quote stays out of the old text. Kept only where
 * it holds nobody else's change, none touches it at its edge, and it folds none of the author's own;
 * else null, and the quote's write is made (§3.12).
 */
function innerWrite(
  text: string,
  edits: readonly TextChange[],
  inner: Range | undefined,
  by: EditContext,
  parsed: Parsed,
  ctx: EditContext,
): TrackedEdits | null {
  if (!inner) return null;
  try {
    const done = widen(text, edits, by, false, inner);
    if (done.held.length > 0 || done.touchingOthers.length > 0) return null;
    if (readsOtherAfter(text, done.changes)) return null;
    if (done.folded.length > 0 || foldsOwn(parsed, done.changes, ctx)) return null;
    return { changes: done.changes, markIds: [done.id], extendedIds: [] };
  } catch (error) {
    if (error instanceof Untrackable) return null;
    throw error;
  }
}

/**
 * The newest text that a change of kind on each block writes, where the blocks a quote is asked of
 * are plain paragraphs at the top level (`on`: each one quoted on its own), or quotes at the top
 * level that each hold one plain paragraph (`off`: each one's quote taken off). Null otherwise.
 */
function kindsApart(text: string, parsed: Parsed, range: Range, on: boolean): string | null {
  const touched = (unit: { lineFrom: number; to: number }) =>
    range.from === range.to
      ? unit.lineFrom <= range.from && range.from <= unit.to
      : unit.lineFrom < range.to && unit.to > range.from;
  const units = unitsOf(text, parsed).filter(touched);
  if (units.length === 0) return null;
  const plain = (block: { kind: string; from: number; to: number }, prefix: RegExp) =>
    block.kind === 'block' &&
    text
      .slice(block.from, block.to)
      .split('\n')
      .every((line) => PLAIN_LINES.test(line.replace(prefix, '')));
  const fits = (unit: Unit) => {
    if (on) return plain(unit, /^/);
    const [only, ...others] = unit.children;
    return (
      unit.kind === 'quote' &&
      only !== undefined &&
      others.length === 0 &&
      plain(only, /^ {0,3}> ?/) &&
      !/^\[!/.test(text.slice(only.from, only.to))
    );
  };
  if (!units.every(fits)) return null;
  // Each line of each block, its quote marker put on or taken off.
  const changes: TextChange[] = [];
  for (const unit of units) {
    for (let at = unit.lineFrom; at <= unit.to;) {
      if (on) {
        changes.push({ from: at, to: at, insert: '> ' });
      } else {
        const marker = / {0,3}> ?/y;
        marker.lastIndex = at;
        if (marker.exec(text)) changes.push({ from: at, to: marker.lastIndex, insert: '' });
      }
      const next = text.indexOf('\n', at);
      if (next < 0 || next >= unit.to) break;
      at = next + 1;
    }
  }
  return applyChanges(text, changes);
}

/** How a change is checked: with the marks apart from it left pending (format §2.6), or, with
 * `everyMark`, every mark of its block tried in every order, as before they were. */
interface Checking {
  everyMark: boolean;
  /** The change is a block change, which has a larger budget of decisions to try. */
  blockChange?: boolean;
}

const LEAVING_MARKS_APART: Checking = { everyMark: false };

/**
 * For tests only: `trackedFormat` and `untrackedFormat` with every mark of a region tried in every
 * order, none left pending as apart from the change, as format changes were checked before marks
 * apart were (format §2.6). The tests compare the two. Not part of the package (`index.ts`).
 */
export const tryingEveryMark = {
  trackedFormat: (text: string, range: Range, op: FormatOp, ctx: EditContext): TrackedEdits =>
    formatTracked(text, [range], op, ctx, { everyMark: true }),
  untrackedFormat: (
    text: string,
    range: Range,
    op: FormatOp,
    ctx: UntrackedContext = {},
  ): TextChange[] => formatUntracked(text, range, op, ctx, { everyMark: true }),
};

/** `trackedFormat`, checked as `checking` says. */
function formatTracked(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
  checking: Checking,
): TrackedEdits {
  if (!isBlockOp(op)) return formatTrackedOnce(text, ranges, op, ctx, checking);
  // Lines moved back under a narrower marker, where that write is refused, stay where they stood,
  // as before #2477: with the ids the first try drew.
  const recorded = recordIds(ctx);
  return narrowerOrAsBefore(
    () => formatTrackedOnce(text, ranges, op, recorded.ctx, checking),
    () => formatTrackedOnce(text, ranges, op, recorded.replay(), checking),
  );
}

function formatTrackedOnce(
  text: string,
  ranges: readonly Range[],
  op: FormatOp,
  ctx: EditContext,
  checking: Checking,
): TrackedEdits {
  const [first] = ranges;
  if (first === undefined) return { changes: [], markIds: [], extendedIds: [] };
  const own = isBlockOp(op) ? ownBlockEdit(text, first, op, ctx) : undefined;
  if (own) return own;
  let planning: Planning | undefined;
  const blocks: Block[] = [];
  // From the last, as formatting one range after the other would: the first refusal is the last
  // cell's.
  for (const range of ranges.toReversed()) {
    const plan = planFormat(text, range, op, true, ctx.author, planning);
    planning = plan.planning;
    blocks.push(...plan.blocks);
  }
  if (!planning || blocks.length === 0) return { changes: [], markIds: [], extendedIds: [] };
  const { parsed } = planning;
  const taken = idsIn(text);
  const draw = () => {
    const id = newId(taken, ctx.random);
    taken.add(id);
    return id;
  };
  const created: string[] = [];
  const changed: RegionChange[] = [];
  const segments = new Map<string, number>();
  const body: TextChange[] = [];
  const extended: string[] = [];
  let removes = false;
  // The marks of the same person that two ranges both lie in, which are taken off or put on once.
  const unwrapped = new Set<string>();
  for (const { steps, region } of blocks) {
    const ids = new Map<number, string>();
    const unmarked: TextChange[] = [];
    /** The id of a mark of this block at a depth; a new one for the first segment. */
    const idAt = (depth: number) => {
      const known = ids.get(depth);
      if (known !== undefined) {
        segments.set(known, (segments.get(known) ?? 0) + 1);
        return known;
      }
      const id = draw();
      ids.set(depth, id);
      created.push(id);
      segments.set(id, 1);
      return id;
    };
    for (const step of steps) {
      if (step.kind === 'edit') {
        unmarked.push(...step.changes);
        body.push(...step.changes);
        if (step.kept) extended.push(step.id);
        else removes = true;
      } else if (step.kind === 'wrap') {
        const { a, b, opener, left, right, op: written, own } = step;
        if (own !== undefined) {
          if (unwrapped.has(`+${a}:${b}`)) continue;
          unwrapped.add(`+${a}:${b}`);
          // An opener in front of the text that starts its line gets its line first (#2112).
          const lines = openerLines(planning, a);
          const last = lines.at(-1);
          const joined = last?.to === a;
          const changes = [
            ...(joined ? lines.slice(0, -1) : lines),
            joined ? { ...last, insert: last.insert + left } : { from: a, to: a, insert: left },
            { from: b, to: b, insert: right },
          ];
          unmarked.push(...changes);
          body.push(...changes);
          extended.push(own);
          continue;
        }
        const id = idAt(0);
        const open = `<!--fmt ${id} ${written}-->`;
        if (opener === a) body.push({ from: a, to: a, insert: open + left });
        else
          body.push({ from: opener, to: opener, insert: open }, { from: a, to: a, insert: left });
        body.push({ from: b, to: b, insert: `${right}<!--/${id}-->` });
      } else if (step.kind === 'unwrap') {
        const { opens, closes, opener, op: written, depth, own } = step;
        if (own !== undefined) {
          if (unwrapped.has(`-${opens.from}:${closes.from}`)) continue;
          unwrapped.add(`-${opens.from}:${closes.from}`);
          const changes = [
            { ...opens, insert: '' },
            { ...closes, insert: '' },
          ];
          unmarked.push(...changes);
          body.push(...changes);
          extended.push(own);
          continue;
        }
        const id = idAt(depth);
        const open = `<!--fmt ${id} ${written}-->`;
        if (opener === opens.from) body.push({ ...opens, insert: open });
        else body.push({ from: opener, to: opener, insert: open }, { ...opens, insert: '' });
        body.push({ ...closes, insert: `<!--/${id}-->` });
      } else if (step.kind === 'block') {
        const id = idAt(0);
        body.push(...step.write(`<!--fmt ${id} {op}-->`, `<!--/${id}-->`));
      } else {
        const { outer, opener, url, insert, op: written } = step;
        const id = idAt(0);
        const open = `<!--fmt ${id} ${written}-->`;
        body.push(
          { from: opener, to: opener, insert: open },
          { ...url, insert },
          { from: outer.to, to: outer.to, insert: `<!--/${id}-->` },
        );
      }
    }
    changed.push({ region, direct: unmarked });
  }
  const ledger = workingLedger(parsed.ledger);
  if (created.length > 0) addPerson(ledger, ctx.author);
  const group = ctx.group ?? (created.length > 1 ? draw() : undefined);
  for (const id of created) {
    const entry: MarkEntry = { by: ctx.author.handle, at: ctx.time };
    if (group !== undefined) entry.group = group;
    if (ctx.note !== undefined) entry.note = ctx.note;
    ledger.marks[id] = entry;
  }
  const changes = commitEdit(text, body, ledger, {
    parsed,
    created,
    ...(removes && created.length === 0 ? { removes: true } : {}),
    verify: (_after, read) => {
      for (const id of created) {
        const mark = read.marks.find((candidate) => candidate.id === id);
        if (mark?.segments.length !== segments.get(id)) {
          throw new EditError(IN_VERBATIM, 'inside-code');
        }
      }
    },
    inCode: IN_VERBATIM,
  });
  // A block change has a larger budget, and leaves the marks apart from it pending too (format
  // §2.6, "Marks apart for block changes"), unless every mark is asked for.
  const blockChecking = isBlockOp(op) ? { ...checking, blockChange: true } : checking;
  selfCheck(text, parsed, changes, ledger, changed, created, blockChecking);
  return { changes, markIds: created, extendedIds: [...new Set(extended)] };
}

/**
 * The line breaks that give the openers right in front of `at` their lines (format §3.3), where they
 * start the text of a paragraph at the top level or in a quote, with the text after them on their
 * line: an older form, which Markdown reads as an HTML block, so that syntax typed at `at` would show
 * as the characters typed (#2112). Each opener that can carry one is written again with the carrier
 * that a mark starting the block has, and the text and its syntax go on the line after. A list
 * item's opener is put right by the placement where its list then reads as its newest view (#1974),
 * and an opener on a wrapped line of a paragraph keeps its place, which a line of its own would part.
 */
function openerLines(reader: FormatReader & { parsed: Parsed }, at: number): TextChange[] {
  const { text, hidden, parsed } = reader;
  const spots = parsed.marks.flatMap((mark) =>
    mark.segments.flatMap((segment) => [
      { ...segment.open, carries: mark.kind !== 'split' && !segment.carrier },
      ...(segment.close ? [{ ...segment.close, carries: false }] : []),
    ]),
  );
  const run: (Range & { carries: boolean })[] = [];
  for (let end = at; ;) {
    const spot = spots.find((candidate) => candidate.to === end && candidate.from < end);
    if (!spot) break;
    run.unshift(spot);
    end = spot.from;
  }
  const first = run[0];
  if (!first || !run.some((spot) => spot.carries)) return [];
  const prefix = text.slice(lineStart(text, first.from), first.from);
  if (!/^(?: {0,3}>[ \t]?)*$/.test(prefix)) return [];
  if (lineStartKind(text, first.from, hidden) !== 'block') return [];
  // Each opener is written again with its carrier, as the placement writes one: a line break
  // after a marker that stays as it is would be read as a carrier nobody wrote.
  const form = scaffold(prefix, eolOf(text));
  return run
    .filter((spot) => spot.carries)
    .map(({ from, to }) => ({ from, to, insert: text.slice(from, to) + form }));
}

/** How many markers start a line of the body (format §3.2). */
function lineStartMarkers(parsed: Parsed): number {
  const end = parsed.ledgerRange?.from ?? Infinity;
  return parsed.warnings.filter(
    (warning) => warning.code === 'line-start-marker' && (warning.range?.from ?? 0) < end,
  ).length;
}

/** Whether `at` is inside the text of an insertion, or the new text of a substitution, as their
 * markers read: an opener of either in front of it whose closer comes at or after it (the nearest
 * of each kind, a cheap test before the parse). */
function inInsertion(text: string, at: number): boolean {
  return ['ins', 'sub'].some((kind) => {
    const opener = text.lastIndexOf(`<!--${kind} `, at);
    if (opener < 0) return false;
    const id = new RegExp(`^<!--${kind} ([a-z0-9]+)[ -]`).exec(
      text.slice(opener, opener + 40),
    )?.[1];
    if (id === undefined) return false;
    const end = text.indexOf('-->', opener);
    const closer = text.indexOf(`<!--/${id}-->`, opener);
    return end >= 0 && end + 3 <= at && closer >= at;
  });
}

/** `at` moved back over the markers that end right at it: where a caret that stands after the
 * hidden markers at the end of a line is, as the text sees it. */
function beforeMarkers(text: string, at: number): number {
  let position = at;
  while (text.startsWith('-->', position - 3)) {
    const open = text.lastIndexOf('<!--', position - 4);
    if (open < 0 || text.indexOf('-->', open + 4) !== position - 3) break;
    position = open;
  }
  return position;
}

/**
 * The block around the lines `lines`, with the block before it and the one after it, each with the
 * marks that reach into it: the lines that what a decision of a mark in the block is read against,
 * so that the decisions can be tried on them alone, at a cost that does not grow with the file.
 * `limit` is where the body ends.
 */
function regionAround(
  reader: FormatReader,
  spans: readonly Range[],
  lines: Range,
  limit: number,
): Range {
  const { text, hidden } = reader;
  const inked = (at: number) =>
    !/^[ \t>]*\r?$/.test(visible(text, hidden, lineStart(text, at), lineEnd(text, at)).text);
  const blockOf = (at: number) =>
    blockRegion(reader, spans, { from: lineStart(text, at), to: lineEnd(text, at) }, limit, true);
  let { from, to } = blockRegion(reader, spans, lines, limit, true);
  for (let at = from; at > 0;) {
    at = lineStart(text, at - 1);
    if (inked(at)) {
      from = Math.min(from, blockOf(at).from);
      break;
    }
  }
  for (let next = text.indexOf('\n', to); next !== -1 && next + 1 < limit;) {
    const at = next + 1;
    if (inked(at)) {
      to = Math.max(to, blockOf(at).to);
      break;
    }
    next = text.indexOf('\n', at);
  }
  return closed({ from, to }, spans, (range) => range);
}

/**
 * Whether the block that a view has at `at` is of the type `to` already, as its first line says: a
 * heading's `#`s, a quote's `>`, an item's bullet or number and box, and none of them for body text.
 * A line in a table, which has a delimiter row among the lines around it, is no body text.
 */
function hasType(view: string, at: number, to: BlockType): boolean {
  const lineAt = (start: number) => view.slice(start, view.indexOf('\n', start) + 1 || undefined);
  const first = view.lastIndexOf('\n', at - 1) + 1;
  const line = lineAt(first).replace(/\r?\n$/, '');
  // The lines around it that are not blank, for a delimiter row.
  let top = first;
  while (top > 0 && lineAt(view.lastIndexOf('\n', top - 2) + 1).trim() !== '') {
    top = view.lastIndexOf('\n', top - 2) + 1;
  }
  for (let start = top; start < view.length; start += lineAt(start).length) {
    const text = lineAt(start);
    if (text.trim() === '') break;
    if (text.includes('|') && DELIMITER_ROW.test(text.trim())) return false;
  }
  // A quote that holds an item, a heading or another quote is a block of its own kind, in a quote:
  // its lines say no type that this change could leave as it is.
  const inQuote = /^[ \t]{0,3}>/.test(line);
  const inner = line.replace(/^[ \t]{0,3}>[ \t]?/, '');
  if (inQuote && /^[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)]|#{1,6})(?:[ \t]|$))/.test(inner)) return false;
  const type: string = /^#{1,6}(?:[ \t]|$)/.test(line)
    ? `h${/^#+/.exec(line)?.[0].length ?? 0}`
    : inQuote
      ? 'quote'
      : /^[ \t]*[-*+][ \t]+\[[ xX]\](?:[ \t]|$)/.test(line)
        ? 'task'
        : /^[ \t]*[-*+][ \t]/.test(line)
          ? 'ul'
          : /^[ \t]*\d{1,9}[.)][ \t]/.test(line)
            ? 'ol'
            : 'p';
  return type === to;
}

/**
 * A line at the left edge that starts a block that interrupts a paragraph, as CommonMark reads one
 * in every state: a heading; a fence (a backtick fence whose info string holds a backtick is no
 * fence); a bullet, a `1.` or a quote that holds text, a letter or a bracket, and not another
 * marker, which would start a list or a quote of its own after a heading and be text in a paragraph.
 */
const INTERRUPTS =
  /^(?:#{1,6}(?:[ \t]|$)|`{3,}[^`]*$|~{3,}|[-*+][ \t]+[\p{L}[]|1[.)][ \t]+[\p{L}[]|>[ \t]?\p{L})/u;

/**
 * Why the first line of the text after a block, joined to the block's line (rejecting the split that
 * parts them takes the break and the prefix of the line away), would leave the lines that follow it
 * read otherwise than they are read after a paragraph's line: the words of a refusal, or undefined
 * where they read alike. Right after a heading, a quote or an item's line they read alike where
 * the joined line is the only line of its block, and the block after the blank line under it starts
 * at the left edge (an indented line there goes on an item); or where the next line starts a block
 * that interrupts a paragraph (`INTERRUPTS`; a quote after a quote would go on it). A heading
 * turned into another level has none of this to read. Marks in those lines are no part of it.
 * `at` is where the text after the block starts in the file, `limit` where the body ends, `last`
 * where the block's last line ends in the view `view`, `to` the type the block is changed to.
 */
function joinsAlike(
  text: string,
  at: number,
  limit: number,
  to: BlockType,
  last: number,
  view: string,
): string | undefined {
  const lineEndAt = (start: number) => {
    const end = text.indexOf('\n', start);
    return end === -1 || end > limit ? limit : end;
  };
  const after = (start: number) => {
    const end = lineEndAt(start);
    return end >= limit ? undefined : end + 1;
  };
  const line = view.slice(
    view.lastIndexOf('\n', last - 1) + 1,
    view.indexOf('\n', last) + 1 || undefined,
  );
  if (/^#{1,6}[ \t]/.test(line) && /^h[1-6]$/.test(to)) return undefined;
  const first = text.slice(at, lineEndAt(at));
  const nextStart = after(at);
  const next = nextStart === undefined ? undefined : text.slice(nextStart, lineEndAt(nextStart));
  if (first.includes('<!--') || next?.includes('<!--')) return JOINS_MARKED;
  if (next === undefined) return undefined;
  if (next.trim() !== '') {
    return INTERRUPTS.test(next) && !(to === 'quote' && next.startsWith('>')) ? undefined : JOINS;
  }
  // A blank line: the next line with text must start at the left edge.
  for (let start = after(nextStart ?? at); start !== undefined; start = after(start)) {
    const row = text.slice(start, lineEndAt(start));
    if (row.trim() === '') continue;
    if (row.includes('<!--')) return JOINS_MARKED;
    return /^[ \t]/.test(row) ? JOINS : undefined;
  }
  return undefined;
}

/**
 * A block change of a block that is all your own pending insertion, such as a paragraph you typed
 * or the item your split made and you typed in (format §2.6, "Your own pending changes don't
 * count"): the syntax is typed into that insertion, as Track Changes off would write it in the
 * newest view, and the change makes no mark of its own. Undefined where it isn't so: a line the
 * change reads or writes that holds text not in your own insertion, a typed edit that would make
 * a mark, or one after which the views don't read as the change asks.
 */
function ownBlockEdit(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits | undefined {
  // Cheaply first, as a block change is made at a key: the range starts in an insertion, or right
  // after the markers that end its text (a caret at the end of its line, past the hidden closer).
  const past = beforeMarkers(text, range.from);
  if (!inInsertion(text, range.from) && (past === range.from || !inInsertion(text, past))) {
    return undefined;
  }
  const parsed = parse(text);
  const me = ctx.author.handle;
  // Your own insertions, and the new text of your own substitutions, which is as typed (§2.6).
  const mine = parsed.marks.filter(
    (mark) => (mark.kind === 'ins' || mark.kind === 'sub') && mark.entry.by === me,
  );
  const owned = mine.flatMap((mark) => mark.segments.map((segment) => segment.content));
  if (owned.length === 0) return undefined;
  const newest = newestView(text);
  const { map } = newest;
  const view = newest.text;
  const shown: Range = { from: map.fromSource(range.from), to: map.fromSource(range.to) };
  /** The lines of the view that a range is on, without their line breaks (a CRLF's `\r` too). */
  const linesOf = ({ from, to }: Range): Range => {
    const end = (view.indexOf('\n', to) + 1 || view.length + 1) - 1;
    return {
      from: view.lastIndexOf('\n', from - 1) + 1,
      to: view[end - 1] === '\r' && end > to ? end - 1 : end,
    };
  };
  const isOwn = (at: number) => {
    const source = map.toSource(at, 1);
    return owned.some((content) => content.from <= source && source < content.to);
  };
  /** Whether every character of the lines of `ranges` is your own new text. */
  const allOwn = (ranges: readonly Range[]) =>
    ranges.map(linesOf).every((line) => {
      for (let at = line.from; at < line.to; at++) if (!isOwn(at)) return false;
      return true;
    });
  let plain: TextChange[];
  try {
    plain = untrackedFormat(view, shown, op, { author: ctx.author });
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    // The change is refused for the block's own sake, whatever its marks: where the block is all
    // your own new text, the words say what it is, as for any block, and not what a mark would say.
    if (allOwn([shown])) throw error;
    return undefined;
  }
  if (plain.length === 0) {
    // The block has the type asked already: nothing to change, as for any block, and no refusal
    // about its marks. Any other reason that nothing is written is the block's own, and is told as
    // the mark path tells it.
    const already =
      op.kind === 'callout' ||
      op.kind === 'callout-title' ||
      (op.kind === 'block' && hasType(view, shown.from, op.to));
    return already && allOwn([shown]) ? { changes: [], markIds: [], extendedIds: [] } : undefined;
  }
  // Every character of the lines the change is asked on and writes in is your own new text.
  const lines = [shown, ...plain].map(linesOf);
  if (!allOwn([shown, ...plain])) return undefined;
  // A heading is one line, and its lines are joined with a space (format §2.6). A line break that is
  // your own split's can't be: rejecting the split would join the lines with none, which the heading
  // doesn't read as, and the join would take the split's decision away. It is a block with a
  // pending line break in it, as for any block.
  if (op.kind === 'block' && /^h[1-6]$/.test(op.to)) {
    const splits = markerRanges(parsed).filter((marker) => marker.mark?.kind === 'split');
    const seams = plain.filter((change) => view.slice(change.from, change.to).includes('\n'));
    for (const seam of seams) {
      const from = map.toSource(seam.from, -1);
      const to = map.toSource(seam.to, 1);
      if (splits.some((marker) => from <= marker.from && marker.to <= to)) return undefined;
    }
  }
  // Between the block and the text around it stand only the markers of the insertion it is in, and
  // of marks inside that: another mark there could, once decided, bring the block into the text
  // next to it, where its new syntax would read as text.
  const first = Math.min(...lines.map((line) => line.from));
  const last = Math.max(...lines.map((line) => line.to));
  const holder = mine
    .flatMap((mark) => mark.segments)
    .map((segment) => ({ from: segment.open.from, to: segment.close?.to ?? segment.content.to }))
    .find((span) => span.from <= map.toSource(first, 1) && map.toSource(first, 1) < span.to);
  if (!holder) return undefined;
  let textBefore = first;
  while (textBefore > 0 && /\s/.test(view[textBefore - 1] ?? '')) textBefore--;
  let textAfter = last;
  while (textAfter < view.length && /\s/.test(view[textAfter] ?? '')) textAfter++;
  const [before, after] = [
    { from: map.toSource(textBefore, -1), to: map.toSource(first, 1) },
    { from: map.toSource(last, -1), to: map.toSource(textAfter, 1) },
  ];
  const limit = parsed.ledgerRange?.from ?? text.length;
  // Your own split that parts the block from the text after it can't bring the block into the text
  // before it, and rejecting it leaves the syntax at the start of its line, with the first line of
  // the text after it joined to the block's: it may stand there, where the lines that follow read
  // alike joined to a heading, a quote or an item (`joinsAlike`), and is decided in every order with
  // the insertion (`decidedAlike`).
  const neighbors = new Set<string>();
  let unjoined: string | undefined;
  const foreign = markerRanges(parsed).filter((marker) => {
    if (marker.role === 'ledger') return false;
    if (holder.from <= marker.from && marker.to <= holder.to) return false;
    if (marker.from < after.to && after.from < marker.to) {
      const split = marker.mark;
      if (
        split?.kind !== 'split' ||
        split.entry.by !== me ||
        op.kind !== 'block' ||
        (marker.segment?.open.from ?? -1) < after.from
      ) {
        return true;
      }
      const reason = joinsAlike(text, after.to, limit, op.to, last, view);
      if (reason !== undefined) {
        unjoined ??= reason;
        return false;
      }
      neighbors.add(split.id);
      return false;
    }
    return marker.from < before.to && before.from < marker.to;
  });
  if (foreign.length > 0) return undefined;
  // Only the line break after the block, which your own split parts it from the text after it by,
  // is in the way: it says what to do.
  if (unjoined !== undefined) throw refused(unjoined);
  const edits = plain.map((change) => ({
    from: map.toSource(change.from, 1),
    to: change.to === change.from ? map.toSource(change.from, 1) : map.toSource(change.to, -1),
    insert: change.insert,
  }));
  // The marks that stand at the block, in its lines and in the lines between it and the text around
  // it: what decides how the syntax at its start reads. A mark further off, as the splits between
  // the other paragraphs of a document typed in one go, decides nothing of it.
  const holding = new Set(
    mine
      .filter((mark) =>
        mark.segments.some(({ content }) =>
          edits.some((edit) => content.from <= edit.from && edit.to <= content.to),
        ),
      )
      .map((mark) => mark.id),
  );
  const near = new Map<string, MarkRange>();
  for (const marker of markerRanges(parsed)) {
    if (marker.role === 'ledger' || marker.mark === undefined) continue;
    if (marker.to <= before.from || marker.from >= after.to) continue;
    if (!holding.has(marker.mark.id)) near.set(marker.mark.id, marker.mark);
  }
  // A change of anyone's near the block that holds a line break (words with one deleted or
  // replaced, a split of someone else's) can make the block read as a table or a setext heading, or
  // end it, in a state that no reading of the lines here sees: it is decided first.
  const breaks = (mark: MarkRange) =>
    (mark.kind === 'split' && mark.entry.by !== me) ||
    ((mark.kind === 'del' || mark.kind === 'sub') && (mark.payload ?? '').includes('\n')) ||
    (mark.kind === 'sub' &&
      mark.segments.some(({ content }) => text.slice(content.from, content.to).includes('\n')));
  if ([...near.values()].some(breaks)) return undefined;
  // Your own splits and the comments and highlights near it are what the typing of syntax into your
  // insertion has always stood next to. Anything else near, and your split after it, is tried.
  // A split of yours between the lines of the block itself is not next to it but in it: parting the
  // lines, it decides, rejected, how the second one joins the first (what is taken off its start),
  // which a change of the lines' indentation changes (#870), so that it too is tried.
  const within =
    op.kind === 'indent' &&
    markerRanges(parsed).some(
      (marker) =>
        marker.mark?.kind === 'split' &&
        map.toSource(first, 1) <= marker.from &&
        marker.to <= map.toSource(last, -1),
    );
  const trial =
    neighbors.size > 0 ||
    within ||
    [...near.values()].some(
      (mark) =>
        !(mark.kind === 'split' && mark.entry.by === me) &&
        mark.kind !== 'cmt' &&
        mark.kind !== 'hl',
    );
  const ids = [...new Set([...holding, ...near.keys(), ...neighbors])];
  const reads = (after: string) =>
    newestView(after).text === applyChanges(view, plain) &&
    originalView(after).text === originalView(text).text &&
    lineStartMarkers(parse(after)) <= lineStartMarkers(parsed);
  /** Your own marks that the edits are in, which grow. */
  const extendedBy = (changes: readonly TextChange[]) =>
    mine
      .filter((mark) =>
        mark.segments.some(({ open, content }) =>
          changes.some((edit) => open.from <= edit.from && edit.to <= content.to),
        ),
      )
      .map((mark) => mark.id);
  // What deciding those marks comes to is tried on the block and the blocks next to it, as for any
  // block change: at a cost that does not grow with the file.
  let region: Range | undefined;
  const alike = (changes: readonly TextChange[]): boolean => {
    if (!trial) return true;
    if (ids.length > OWN_MARKS) return false;
    try {
      const reader = formatReader(text, parsed);
      const area = (region ??= regionAround(
        reader,
        spansOf(reader, parsed),
        {
          from: lineStart(text, map.toSource(first, 1)),
          to: lineEnd(text, map.toSource(last, -1)),
        },
        limit,
      ));
      const body = bodyChanges(parsed, changes);
      if (body.some((change) => change.from < area.from || change.to > area.to)) return false;
      return decidedAlike(
        regionFile(text, parsed.ledger, area, []),
        regionFile(text, parsed.ledger, area, body),
        ids,
        holding,
      );
    } catch (error) {
      if (error instanceof EditError) return false;
      throw error;
    }
  };
  // Syntax that goes right after openers that start a line with the text after them (the older
  // form, an HTML block to Markdown) gives them their lines first, as an inline format does (#2112):
  // it would show as typed characters, the block not read (#2150 review). Written where it is asked.
  const opened = withOpenerLinesFirst({ ...formatReader(text, parsed), parsed }, edits);
  if (opened) {
    const sorted = opened.toSorted((a, b) => a.from - b.from || a.to - b.to);
    if (!reads(applyChanges(text, sorted)) || !alike(sorted)) return undefined;
    return { changes: sorted, markIds: [], extendedIds: extendedBy(sorted) };
  }
  // Typed as typing is, where that makes no mark: the insertion grows, and every order of deciding
  // the marks it stands in reads the same.
  try {
    const typed = trackedEdits(text, edits, ctx);
    if (typed.markIds.length === 0) {
      if (reads(applyChanges(text, typed.changes)) && alike(typed.changes)) return typed;
    }
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
  // Otherwise written where it is asked, inside the insertion, as in the break of your own split
  // in it, which typing would move past the bullet, or in the first line of a paragraph of a
  // document typed in one go: kept only where every order of deciding the marks at the block reads
  // the same, and rejecting the insertion gives back what it did before.
  const sorted = edits.toSorted((a, b) => a.from - b.from || a.to - b.to);
  if (!reads(applyChanges(text, sorted)) || !alike(sorted)) return undefined;
  return { changes: sorted, markIds: [], extendedIds: extendedBy(sorted) };
}

/**
 * `edits` with the openers in front of the syntax they write given their lines (`openerLines`),
 * where an edit writes syntax right after openers that start a paragraph's line with its text after
 * them; undefined where none does.
 */
function withOpenerLinesFirst(
  reader: FormatReader & { parsed: Parsed },
  edits: readonly TextChange[],
): TextChange[] | undefined {
  let lined = false;
  const out: TextChange[] = [];
  for (const edit of edits) {
    const lines = edit.insert === '' ? [] : openerLines(reader, edit.from);
    const last = lines.at(-1);
    if (!last || last.to !== edit.from) {
      out.push(edit);
      continue;
    }
    lined = true;
    out.push(...lines.slice(0, -1), {
      from: last.from,
      to: edit.to,
      insert: last.insert + edit.insert,
    });
  }
  return lined ? out : undefined;
}

/** The most marks `decidedAlike` walks every order of. */
const OWN_MARKS = 4;

/** How many blocks the format's reader finds in the body of a file. */
function blockCount(text: string): number {
  const parsed = parse(text);
  return paragraphsIn(formatReader(text, parsed), 0, parsed.ledgerRange?.from ?? text.length)
    .length;
}

/** Whether two files read as the same words, on both readings of CommonMark (as the format's reader
 * has them), in as many blocks: syntax at the start of a line is no words, and the same syntax after
 * text is; and a line that starts a block of its own under a line of text, in one of them, is more of
 * the text above in the other. */
const readsAlike = (a: string, b: string): boolean =>
  plainBody(a, isPunctuation) === plainBody(b, isPunctuation) &&
  plainBody(a, isOlderPunctuation) === plainBody(b, isOlderPunctuation) &&
  blockCount(a) === blockCount(b);

/**
 * Whether the syntax written inside your own insertion (`after` is `before` with it) leaves the
 * marks at the block read alike: the file has no warning of marks and ledger, every order of
 * deciding `ids` (the insertions that hold the edit, `holders`, and the marks next to the block)
 * gives one text for each set of decisions, in each state the file reads as the same words in as
 * many blocks as without the syntax, a decision works after the edit exactly where it works before
 * it, and once an insertion the edit wrote in is rejected the file reads as the same decisions do
 * before the edit.
 */
function decidedAlike(
  before: string,
  after: string,
  ids: readonly string[],
  holders: ReadonlySet<string>,
): boolean {
  const read = parse(after);
  if (read.warnings.some((warning) => STRUCTURAL_WARNINGS.has(warning.code))) return false;
  const decide = (text: string, id: string, how: 'a' | 'r') => {
    try {
      return applyChanges(text, how === 'a' ? accept(text, id) : reject(text, id));
    } catch (error) {
      if (error instanceof EditError) return undefined;
      throw error;
    }
  };
  const outcomes = new Map<string, string>();
  const seen = new Set<string>();
  const walk = (a: string, b: string, path: string[]): boolean => {
    const key = `${a}\u0000${path.toSorted().join(' ')}`;
    if (seen.has(key)) return true;
    seen.add(key);
    // The syntax reads as syntax, or the change reads as the words it does not change: in no state
    // may it stand mid-line, as text, where a decision of a mark in front of it left it.
    if (!readsAlike(a, b)) return false;
    if (path.some((step) => holders.has(step.slice(1)) && step.startsWith('r'))) {
      if (newestView(a).text !== newestView(b).text) return false;
    }
    const left = ids.filter((id) => !path.some((step) => step.slice(1) === id));
    const present = new Set(parse(a).marks.map((mark) => mark.id));
    const open = left.filter((id) => present.has(id));
    if (open.length === 0) {
      const set = path.toSorted().join(' ');
      const reading = newestView(a).text;
      if ((outcomes.get(set) ?? reading) !== reading) return false;
      outcomes.set(set, reading);
      return true;
    }
    for (const id of open) {
      for (const how of ['a', 'r'] as const) {
        const nextA = decide(a, id, how);
        const nextB = decide(b, id, how);
        if ((nextA === undefined) !== (nextB === undefined)) return false;
        if (
          nextA !== undefined &&
          nextB !== undefined &&
          !walk(nextA, nextB, [...path, how + id])
        ) {
          return false;
        }
      }
    }
    return true;
  };
  return walk(after, before, []);
}

/** The warnings that mean the marks and the ledger of a file don't match. */
const STRUCTURAL_WARNINGS = new Set([
  'unclosed-mark',
  'unopened-close',
  'kind-mismatch',
  'duplicate-id',
  'missing-entry',
  'orphan-entry',
  'bad-ledger',
]);

/** Where a position of the text went, in front of what the changes put right at it. */
function positionAfter(changes: readonly TextChange[], position: number): number {
  let delta = 0;
  for (const change of changes) {
    if (change.to > position || (change.to === position && change.from === change.to)) break;
    delta += change.insert.length - (change.to - change.from);
  }
  return position + delta;
}

/** `position` after `changes`; one inside a change's span goes to its start (`assoc` -1) or its end. */
function positionThrough(changes: readonly TextChange[], position: number, assoc: -1 | 1): number {
  let delta = 0;
  for (const change of changes) {
    if (change.from >= position) break;
    if (change.to > position) {
      return change.from + delta + (assoc > 0 ? change.insert.length : 0);
    }
    delta += change.insert.length - (change.to - change.from);
  }
  return position + delta;
}

/**
 * The same change made directly: each piece of syntax goes through `untrackedEdit`'s rules, as typed
 * or deleted text, so that it stays outside pending insertions, and makes no mark. It refuses what
 * `trackedFormat` refuses, and what `untrackedEdit` refuses.
 *
 * @throws RangeError when the range lies outside the text.
 * @throws EditError as `trackedFormat` and `untrackedEdit` do.
 */
export function untrackedFormat(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext = {},
): TextChange[] {
  // A quote level in a long file: made on the blocks around the range alone, as `quoteTracked`
  // writes it (#2423's round 3), with the file's ledger kept but for the entries of marks it ends.
  if (op.kind === 'quote' && excerpts) {
    const parsed = parse(text);
    const part = excerptOf(text, parsed, [{ ...range, insert: '' }], { blocks: 3 });
    if (part) {
      const small = smallOf(part, parse(part.text));
      const made = untrackedFormat(
        small,
        { from: part.toExcerpt(range.from), to: part.toExcerpt(range.to) },
        op,
        ctx,
      );
      const after = applyChanges(small, made);
      const body = blocksChange(part, small, after);
      // The ledger is written again only where the edit changed the excerpt's (a mark it ends).
      const ledgerOf = (t: string) => {
        const range = parse(t).ledgerRange;
        return range ? t.slice(range.from) : '';
      };
      if (ledgerOf(small) === ledgerOf(after)) return body;
      const bodyAfter = applyChanges(text, body);
      let delta = 0;
      for (const change of body) delta += change.insert.length - (change.to - change.from);
      const ledgerChanges = setLedger(bodyAfter, normalizeLedger(bodyAfter, parsed.ledger)).map(
        (change) => ({ ...change, from: change.from - delta, to: change.to - delta }),
      );
      return [...body, ...ledgerChanges];
    }
  }
  const grid = withDialect(ctx.dialect, () =>
    gridFormatted(text, range, op, (part) =>
      formatUntracked(text, part, op, ctx, LEAVING_MARKS_APART),
    ),
  );
  if (grid) return grid.edits;
  try {
    return formatUntracked(text, range, op, ctx, LEAVING_MARKS_APART);
  } catch (error) {
    // Code over part of a highlight or a comment: the anchor takes the whole code span in, as it
    // does with Track Changes on (§5, #2493's review), where §5 places it so.
    if (!(error instanceof EditError) || op.kind !== 'inline' || op.format !== 'code' || !op.on) {
      throw error;
    }
    const read = parse(text);
    const anchors = read.marks.filter((mark) => mark.kind === 'hl' || mark.kind === 'cmt');
    const out = anchorsOutOfCode(text, range, anchors);
    if (out === undefined || out === 'unclean') throw error;
    const written = codeBetweenAnchors(out.moved, out, op, ctx);
    const owner = anchors.find((mark) =>
      mark.segments.some(
        ({ open, close }) => open.from < range.to && (close ?? open).to > range.from,
      ),
    );
    if (owner) {
      const name =
        read.ledger.people.find((person) => person.handle === owner.entry.by)?.name ??
        owner.entry.by;
      anchorNotices.push({ after: written, said: anchorGrownNotice(name, owner.kind === 'cmt') });
    }
    return changesBetween(text, written);
  }
}

/**
 * A format change of text in a grid table of a pandoc file (format §9.7), with Track Changes off:
 * made on each line of each cell it covers as on a paragraph of that line's text, and fitted to the
 * grid; the text beside the table that the range takes in is changed by `beside`. Undefined where
 * no end of the range is in a grid table, or the change is of blocks, which a table's line doesn't
 * hold.
 */
function gridFormatted(
  text: string,
  range: Range,
  op: FormatOp,
  beside: (part: Range) => TextChange[],
): GridEdits | undefined {
  if (isBlockOp(op)) return undefined;
  const parts = gridParts(text, range);
  if (!parts || parts.pieces.length === 0) return undefined;
  // The text beside the table that the range takes in is changed as text is.
  const changes: TextChange[] = parts.outside.flatMap(beside);
  for (const { from, to, line } of parts.pieces) {
    // The line's text from its first character, which as a paragraph is never code.
    let start = line.from;
    while (start < from && text[start] === ' ') start++;
    const own = text.slice(start, line.to);
    const made = withDialect('gfm', () =>
      untrackedFormat(own, { from: from - start, to: to - start }, op),
    );
    for (const change of made) {
      changes.push({ ...change, from: change.from + start, to: change.to + start });
    }
  }
  const grid = gridEdits(text, changes);
  return grid?.inside ? grid : undefined;
}

/**
 * A tracked format change of text in a grid table of a pandoc file (format §9.7): the change made
 * as with Track Changes off, fitted to the grid, written as a replacement of the table, which holds
 * no marker. Undefined where no part of the change is in a grid table.
 *
 * @throws EditError (`GRID_TRACK`) where the replacement can't be written, for the editor to ask.
 */
function gridFormat(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: EditContext,
): TrackedEdits | undefined {
  const grid = gridFormatted(text, range, op, (part) =>
    untrackedFormat(text, part, op, { dialect: ctx.dialect }),
  );
  if (!grid) return undefined;
  // Another person's pending change stays out of the replacement, as for a typed edit (#2278).
  const made = heardAsTables(() => widenedAtOnce(text, grid.edits, ctx, false, false, true));
  const done = made && closedUnder(made, text);
  if (done && gridsStand(text, applyChanges(text, done.changes), grid.tables)) return done;
  throw new EditError(GRID_TRACK, 'no-legal-placement');
}

/**
 * A quote put around the blocks of `range`, or taken off them, with Track Changes off (format §2.6,
 * "Quote levels"): the changes of the lines as one block's step, in the region that holds them, and
 * as `plain` where no marker stands in the lines they touch or right beside them.
 */
function quotePlan(
  text: string,
  range: Range,
  on: boolean,
  author: Person | undefined,
  deeper = false,
): { blocks: Block[] } {
  assertInText(text, range);
  const parsed = parse(text);
  const changes = quoteLevelEdits(text, parsed, range, on, deeper);
  const first = changes[0];
  const last = changes.at(-1);
  if (!first || !last) return { blocks: [] };
  const limit = parsed.ledgerRange?.from ?? text.length;
  const lines = {
    from: lineStart(text, Math.max(0, lineStart(text, first.from) - 1)),
    to: Math.min(limit, lineEnd(text, Math.min(text.length, nextLineStart(text, last.to)))),
  };
  const planning: Planning = {
    ...formatReader(text, parsed),
    parsed,
    me: undefined,
    owner: author?.handle,
    author,
    tracked: false,
  };
  const spans = (planning.spans ??= spansOf(planning, parsed));
  const region = blockRegion(planning, spans, lines, limit, true);
  const step: Step = { kind: 'block', at: first.from, write: () => changes };
  const block: Block = { steps: [step], region, typing: false };
  if (
    !text.slice(lines.from, lines.to).includes('<!--') ||
    commutes(text, parsed, range, on, changes, deeper)
  ) {
    block.plain = changes;
  }
  return { blocks: [block] };
}

/**
 * Whether the lines a quote is put around (or taken off) hold their marks whole, and every decision
 * of one of them reads, in the quoted file, as the quote made in the file with that decision: the
 * marks are then as decidable in the quote as out of it, as a marker alone on the line in front of
 * a block's text (`> <!--cmt c8d2-->⏎>⏎> One`) is. A mark that reaches out of the lines would join
 * a quoted line to one that isn't, and leaves the edit to the checks of a format.
 */
function commutes(
  text: string,
  parsed: Parsed,
  range: Range,
  on: boolean,
  changes: readonly TextChange[],
  deeper = false,
): boolean {
  const first = changes[0];
  const last = changes.at(-1);
  if (!first || !last) return false;
  const lines = { from: lineStart(text, first.from), to: lineEnd(text, last.to) };
  const touching = parsed.marks.filter((mark) =>
    mark.segments.some(
      (segment) =>
        segment.open.from <= lines.to && lines.from <= (segment.close ?? segment.open).to,
    ),
  );
  const inside = (mark: MarkRange) =>
    mark.segments.every(
      (segment) =>
        lines.from <= segment.open.from && (segment.close ?? segment.open).to <= lines.to,
    );
  if (!touching.every(inside)) return false;
  const quoted = applyChanges(text, changes);
  const warnings = parsed.warnings.length;
  if (parse(quoted).warnings.length > warnings) return false;
  for (const mark of touching) {
    if (mark.kind === 'cmt' || mark.kind === 'hl') continue;
    for (const decide of [accept, reject]) {
      try {
        const decided = applyChanges(text, decide(text, mark.id));
        const moved = decide(text, mark.id);
        // An end in the text the decision takes away goes to where that text stood (#2423): the
        // range still touches the blocks it touched.
        const at = {
          from: positionThrough(moved, range.from, -1),
          to: positionThrough(moved, range.to, 1),
        };
        const then = applyChanges(
          decided,
          quoteLevelEdits(decided, parse(decided), at, on, deeper),
        );
        const now = applyChanges(quoted, decide(quoted, mark.id));
        if (newestView(now).text !== newestView(then).text) return false;
        if (parse(now).warnings.length > warnings) return false;
      } catch (error) {
        if (error instanceof EditError) return false;
        throw error;
      }
    }
  }
  return true;
}

/** `untrackedFormat`, checked as `checking` says. */
function formatUntracked(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext,
  checking: Checking,
): TextChange[] {
  return withDialect(ctx.dialect, () => {
    if (op.kind !== 'block' && op.kind !== 'quote') {
      return formatUntrackedIn(text, range, op, ctx, checking);
    }
    // A block that is all the author's own new text takes the syntax as typed text of it, as with
    // Track Changes on (format §2.6), where the change is refused or would leave its syntax behind
    // when the insertion is rejected (#2101).
    const { author } = ctx;
    let parsed: Parsed | undefined;
    const emptied = (changes: readonly TextChange[]) =>
      text.includes('<!--ins ') ? emptiedBy(text, (parsed ??= parse(text)), changes) : [];
    const typedIn = (): TextChange[] | undefined => {
      if (!author) return undefined;
      const own = ownBlockEdit(text, range, op, { author, time: '' });
      return own && own.markIds.length === 0 && own.changes.length > 0 ? own.changes : undefined;
    };
    let changes: TextChange[];
    try {
      changes = formatUntrackedIn(text, range, op, ctx, checking);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      let own: TextChange[] | undefined;
      try {
        own = typedIn();
      } catch (ownError) {
        if (!(ownError instanceof EditError)) throw ownError;
      }
      if (own && emptied(own).length === 0) return own;
      throw error;
    }
    if (changes.length === 0) return changes;
    const left = emptied(changes);
    if (left.length === 0) return changes;
    if (left.every((mark) => mark.entry.by === author?.handle)) {
      const own = typedIn();
      if (own && emptied(own).length === 0) return own;
    }
    throw refused(NEAR_PENDING);
  });
}

/**
 * How many blocks of `text` are block syntax and nothing else: a line of a heading's `#`s, a bullet,
 * a number or a task's box with nothing after them, alone or in a quote, or a quote all of whose
 * lines are `>`. A marker after them is something: the carrier of a mark that stays (format §3.3).
 */
const syntaxOnlyBlocks = (text: string): number => {
  let count = 0;
  let quote: boolean | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]*(?:>[ \t]*)*(?:#{1,6}|[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/.test(line))
      count++;
    // A quote's run of lines: empty while every line of it is a bare `>`.
    if (/^[ \t]{0,3}>/.test(line)) {
      quote = (quote ?? true) && /^[ \t]*(?:>[ \t]*)+$/.test(line);
    } else {
      if (quote) count++;
      quote = undefined;
    }
  }
  return quote ? count + 1 : count;
};

/**
 * The pending insertions that a change of blocks with Track Changes off writes syntax in front of,
 * where rejecting one then leaves more lines of syntax with no text than rejecting it did before
 * the change (#2101): the syntax of a heading, a list item, a task or a quote set on a paragraph
 * whose whole text the insertion holds stays when it goes, as a block nobody wrote. A block that
 * rejecting leaves with no text already, an item or a heading whose marker is not the insertion's,
 * is the block whose type changed, and may be left of its new type. The lines are counted, not how a
 * Markdown reader reads them, which a line of syntax left alone can change (a bare `- ` under an
 * item is the underline of a heading there). Only the lines of the insertion and of the changes are
 * read, at a cost that does not grow with the file.
 */
function emptiedBy(text: string, parsed: Parsed, changes: readonly TextChange[]): MarkRange[] {
  const near = parsed.marks.filter(
    (mark) =>
      mark.kind === 'ins' &&
      mark.segments.some(({ open }) =>
        changes.some((change) => change.from <= open.from && open.from <= change.to),
      ),
  );
  if (near.length === 0) return [];
  return near.filter((mark) => {
    const ends = mark.segments.flatMap((segment) => [
      segment.open.from,
      segment.close ? closerRange(text, segment.close).to : segment.content.to,
    ]);
    const region = {
      from: lineStart(text, Math.min(...ends, ...changes.map((change) => change.from))),
      to: lineEnd(text, Math.max(...ends, ...changes.map((change) => change.to))),
    };
    const left = (edits: readonly TextChange[]): number | undefined => {
      try {
        const local = regionFile(text, parsed.ledger, region, edits);
        const body = bodyWithoutEnd(applyChanges(local, reject(local, mark.id)));
        return syntaxOnlyBlocks(body);
      } catch (error) {
        if (error instanceof EditError) return undefined;
        throw error;
      }
    };
    const was = left([]);
    const now = left(changes);
    return was !== undefined && now !== undefined && now > was;
  });
}

/**
 * A change of the type of blocks whose type change of your own is pending, every one of them, with
 * Track Changes off: the pending change is changed in place, as with Track Changes on (format
 * §2.6, "The author's own change of the type"), and no mark is made. It stays one change with the
 * first old type, and goes where the block gets that type back. Undefined where it isn't so, or
 * where that is refused: the change is then made, or refused, as any other.
 */
function ownTypeChanged(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext,
  checking: Checking,
): TextChange[] | undefined {
  const { author } = ctx;
  if (op.kind !== 'block' || !author || !/<!--fmt [a-z0-9]+ was=/.test(text)) return undefined;
  try {
    const steps = planFormat(text, range, op, true, author).blocks.flatMap((block) => block.steps);
    if (steps.length === 0 || steps.some((step) => step.kind !== 'edit')) return undefined;
    // No mark is made, so the time and the ids of one are never read.
    const tracked: EditContext = {
      author,
      time: '',
      ...(ctx.random ? { random: ctx.random } : {}),
    };
    const written = formatTracked(text, [range], op, tracked, checking);
    return written.markIds.length === 0 ? written.changes : undefined;
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

/** Whether a change of a block step puts spaces at the start of a line, and nothing else. */
function movesLine(text: string, change: TextChange): boolean {
  if (change.from !== 0 && text[change.from - 1] !== '\n') return false;
  // Spaces put in, or taken out under an item whose marker gets narrower (#2477).
  if (change.from === change.to) return /^ +$/.test(change.insert);
  return change.insert === '' && /^ +$/.test(text.slice(change.from, change.to));
}

function formatUntrackedIn(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext,
  checking: Checking,
): TextChange[] {
  if (!isBlockOp(op)) return formatUntrackedOnce(text, range, op, ctx, checking);
  return narrowerOrAsBefore(() => formatUntrackedOnce(text, range, op, ctx, checking));
}

function formatUntrackedOnce(
  text: string,
  range: Range,
  op: FormatOp,
  ctx: UntrackedContext,
  checking: Checking,
): TextChange[] {
  const folded = ownTypeChanged(text, range, op, ctx, checking);
  if (folded) return folded;
  const { blocks } =
    op.kind === 'quote'
      ? quotePlan(text, range, op.on, ctx.author, op.deeper)
      : planFormat(text, range, op, false, ctx.author);
  // Blocks that hold no marker have no decision to read: the lines are written as they are.
  const [quote] = op.kind === 'quote' ? blocks : [];
  if (quote?.plain) return quote.plain;
  const steps = blocks.flatMap((block) => block.steps);
  /** The changes, or undefined where a block that a mark starts would read otherwise. `onBoxLine`
   * writes the openers that start a task on the line of its box (`Step`). */
  const written = (onBoxLine: boolean): TextChange[] | undefined => {
    const edits: (TextChange & { was?: string })[] = [];
    /** The blocks whose text a mark starts, which the change writes around (format §3.3). */
    const led: Range[] = [];
    for (const step of steps) {
      if (step.kind === 'wrap') {
        edits.push(
          { from: step.a, to: step.a, insert: step.left },
          { from: step.b, to: step.b, insert: step.right },
        );
      } else if (step.kind === 'unwrap') {
        edits.push({ ...step.opens, insert: '' }, { ...step.closes, insert: '' });
      } else if (step.kind === 'relink') {
        edits.push({ ...step.url, insert: step.insert });
      } else if (step.kind === 'block') {
        // Spaces put at the start of a line, or taken from it, and nothing else, move the line (under
        // an item whose marker gets wider or narrower, or in any other block step: `movesLine`):
        // they are written there as they are, since typed at the start of a mark's carrier they
        // would go where the caret stands, after the opener (#1601).
        edits.push(
          ...step
            .write('', '')
            .map((change) =>
              movesLine(text, change)
                ? { ...change, was: text.slice(change.from, change.to) }
                : change,
            ),
        );
        // The first line of a block whose text a mark starts, and the mark's carrier, are written as
        // they are: typed, the syntax would be put where a caret is, and the carrier is no text.
        if (step.direct) {
          led.push({ from: step.at, to: step.direct.end });
          const direct = (onBoxLine && step.direct.onBoxLine) || step.direct.changes;
          edits.push(
            ...direct.map((change) => ({
              ...change,
              was: text.slice(change.from, change.to),
            })),
          );
        }
      }
    }
    // From the end, so that what comes first is where it was, unless a repair moved it.
    const typed = (fromStart: boolean): TextChange[] => {
      let todo: (TextChange & { was?: string })[] = inOrder(edits);
      if (fromStart) todo.reverse();
      let changes: TextChange[] = [];
      let current = text;
      for (let edit = todo.pop(); edit; edit = todo.pop()) {
        const { was, ...plain } = edit;
        if (was !== undefined && current.slice(edit.from, edit.to) !== was)
          throw refused(SELF_CHECK);
        const step = was !== undefined ? [plain] : untrackedEdit(current, plain, ctx);
        changes = spliceRepairs(text, changes, current, step);
        current = applyChanges(current, step);
        todo = todo.map((later) => ({
          ...later,
          from: positionAfter(step, later.from),
          to: positionAfter(step, later.to),
        }));
      }
      return changes;
    };
    // Typed from the end, the closer of a piece can pair with the opener of a piece after it,
    // and the code between them hides another person's marker until that piece's own opener is
    // typed (`Fmt` before `**a` in Bo's format change, #2322's review): typed from the start,
    // no backtick has one after it to pair with until its own.
    let changes: TextChange[];
    try {
      changes = typed(false);
    } catch (error) {
      if (!(error instanceof EditError) || error.code !== 'would-hide-marks') throw error;
      if (!steps.every((step) => step.kind === 'wrap')) throw error;
      changes = typed(true);
    }
    // A block that a mark starts reads as its newest view does, to a Markdown reader, in every order
    // of deciding the marks in it: the mark's opener stands between the syntax and the text. And in
    // the file as it is, which is read whole: the blocks around it decide how it reads (in a loose
    // list an item's lines are paragraphs, and a second opener's line under a task's box ends the
    // box's paragraph, so the box would be text of its own).
    if (led.length > 0) {
      if (readsOtherMicromark(text, changes, true)) return undefined;
      const after = applyChanges(text, changes);
      for (const { from, to } of led) {
        if (
          ordersReadOtherwiseNear(after, positionAfter(changes, from), positionAfter(changes, to))
        ) {
          return undefined;
        }
      }
    }
    return changes;
  };
  // A task under more openers than one is written with them on the box's line only where the
  // form of §3.3, each opener on a line of its own, reads otherwise: in a loose list.
  const boxed = steps.some((step) => step.kind === 'block' && step.direct?.onBoxLine);
  const changes = written(false) ?? (boxed ? written(true) : undefined);
  if (!changes) throw refused(READS_OTHERWISE);
  // What the syntax stands against can be decided later, as with Track Changes on: every order of
  // the decisions in the block reads as it would without it.
  const parsed = parse(text);
  const before = parsed.ledger;
  const body = bodyChanges(parsed, changes);
  for (const { region } of regionsOf(blocks.map(({ region }) => ({ region, direct: [] })))) {
    const touching = body.filter((change) => change.from <= region.to && region.from <= change.to);
    if (touching.some((change) => change.from < region.from || change.to > region.to)) {
      throw refused(SELF_CHECK);
    }
    const local = regionFile(text, before, region, []);
    const after = regionFile(text, before, region, touching);
    const marks = parse(after).marks;
    const spot = cellOfEdits(text, parsed, touching);
    const { elsewhere } = scopeOf(text, parsed, spot);
    const others = marks
      .filter((mark) => mark.kind !== 'cmt' && !elsewhere.has(mark.id))
      .map((mark) => mark.id);
    const inline = !checking.everyMark && others.length > 0;
    const apart = inline ? pendingIn(local, region, touching) : undefined;
    const { alike, pending } = readsAsBefore(local, after, apart);
    if (!alike) throw refused(READS_OTHERWISE);
    const size = {
      ...sizeOf(text, region),
      ...(isBlockOp(op) ? { budget: BLOCK_TRIALS } : {}),
    };
    if (others.length > 0) proveDecisions({ reading: local }, after, [], others, size, pending);
    if (marks.some((mark) => mark.kind === 'cmt' || mark.kind === 'hl')) {
      const bare = { reading: withoutAnnotations(local) };
      proveDecisions(bare, withoutAnnotations(after), [], others, size, pending);
    }
    if (!isBlockOp(op) && others.length > 0 && leavesBlocks(local, after, others)) {
      throw refused(NEAR_PENDING);
    }
  }
  return changes;
}
