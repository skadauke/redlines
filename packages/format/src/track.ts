// Tracked edits (format §3.6): what typing, deleting and replacing text become while Track Changes
// is on. An edit covers visible text, so callers map positions through hidden markers first (a
// position that falls inside a marker is moved out of it).
//
// - Typing in plain text is a new insertion. At the end of, inside, or at the start of an
//   insertion or substitution of the author's own, it joins it. Inside another person's, it splits
//   it around a new insertion, so that no insertion holds another one.
// - Deleting plain text, or text in another person's insertion, is a deletion with the text as its
//   payload, merged with the author's deletion next to it. Marks inside the range stay, and the
//   deletion is split around them with one id. Text in the author's own insertion is removed, and
//   an insertion left with no text goes.
// - Replacing text in one piece is a substitution (inside the author's own insertion it just
//   changes the text). Over several marks it is a deletion and an insertion after it.
//
// Where the markers go (format §3.1 to §3.4):
//
// - A line break in typed text is a `split` marker followed by the break, written after the
//   insertion that holds the text before it, never as text of an insertion; a deletion that touches
//   a break takes all of it, with the prefix of the next block, so that it never leaves a bullet or
//   a `#` behind a marker; deleting all of a block takes one of its breaks.
// - A marker that would be inside a link destination, an image, an autolink, an entity or another
//   construct that takes none, or that would change how emphasis flanks, is not written there:
//   the edit is widened to a substitution of the whole construct, or of the word (`legalize`).
// - A marker that would start a wrapped line is moved to the end of the line before it, by taking
//   the line break into the change. One that starts a block gets its own line (`placement.ts`).
// - Front matter and the start of a list item, quote or heading take no change.
//
// What cannot be put anywhere is refused with the code `no-legal-placement`; a change that would put
// its markers inside code or an HTML comment, where nothing would read them, with `inside-code`.

import { keptOut } from './kept-out.ts';
import { isPandoc, withDialect } from './dialect.ts';
import { offFenceColumn, withoutFenceStarts } from './div-ends.ts';
import { isAlignPayload } from './format-ops.ts';
import {
  CONTAINER_PREFIX,
  HARD_BREAK,
  afterBullet,
  betweenIndentedCode,
  blockEdges,
  bodyStart,
  breakEnd,
  breakLength,
  breakStart,
  breaksBetween,
  continuationPrefix,
  frontMatterEnd,
  indentColumns,
  isBodyStart,
  lineEnd,
  lineKind,
  linePrefixAt,
  lineStartKind,
  lineStart,
  loosensList,
  nextLineStart,
  numberedFromTwo,
  onlyMarkers,
  openerRange,
  prefixLength,
  scaffold,
  siblingAfter,
  underlineOfBreak,
  viewBreaks,
  withoutMarkers,
  HTML_START_7,
  INCLUDE_LINE,
} from './blocks.ts';
import { readBlocks, sameBlocks } from './block-read.ts';
import {
  assertRowsStay,
  cellEdits,
  checkTableEdits,
  inOwnInsertedCol,
  inOwnInsertedRow,
  isTableRowAt,
  leadingPipeAt,
  outerPipeWrites,
  pastTableMarks,
  tableStartsAt,
} from './table-rules.ts';
import type { PipeWrite } from './table-rules.ts';
import { checkAlignGap } from './table-align.ts';
import { breakComesToDepend, pairWords } from './break-reach.ts';
import { wholeCharacters } from './characters.ts';
import { codeIndented, leadColumns } from './indented-code.ts';
import { markedDefinitionLines, onDefinitionLines } from './definitions.ts';
import { EditError } from './errors.ts';
import { GRID_TRACK, changesNothing, closedUnder, gridEdits, gridsStand } from './grid-table.ts';
import { GRID_THEIRS, besideGrid } from './grid-beside.ts';
import { untrackedEdit } from './untracked.ts';
import {
  addPerson,
  assertNoMarkup,
  commitEdit,
  eolOf,
  escapedMarkerAt,
  escapedMarkers,
  hiddenError,
  inEol,
  markerRanges,
  nameOf,
  plainPayload,
  restoredPayload,
  snapOut,
  trackedWords,
  visibleText,
  workingLedger,
} from './edit-support.ts';
import type { Eol, MarkerRange } from './edit-support.ts';
import { idsIn, newId } from './ids.ts';
import {
  lineStartsTouched,
  linesAboveStart,
  listGoesOnEveryWay,
  blankBetween,
} from './list-run.ts';
import { sameEmphasis, sameReading } from './format-reader.ts';
import {
  emphasisReadsAlike,
  hardBreakBesideDeletionReadsOtherwise,
  neighbours,
  unreadDelimiters,
} from './emphasis-orders.ts';
import { emptiesItemInDecisions, takingEmptiedItem } from './emptied-item.ts';
import { headingStartSpacesAll, itemStartSpacesAll, paragraphStartLead } from './item-spaces.ts';
import {
  codeSpanAt,
  inspectPlace,
  stepLeft,
  stepRight,
  textLike,
  underliningBullet,
  visible,
  DIV_IN_ITEM,
} from './inline.ts';
import { applyChanges } from './changes.ts';
import { TAKES_IN, THEIRS_FIRST, THEIRS_TAKEN_IN } from './takes-in.ts';
import { maxOf, minOf } from './many.ts';
import { accept, reject, rejectAll } from './decide.ts';
import { trackedFormat } from './formatting.ts';
import { excerptOf } from './excerpt.ts';
import { opensUnderBlock, parse } from './parse.ts';
import { encodePayload, encodePayloadText, payloadText } from './payload.ts';
import { scan } from './scan.ts';
import type { Verbatim } from './scan.ts';
import {
  assertStillBlock,
  closesAtEnd,
  codeBlockOf,
  edited,
  holdersOf,
  markInCode,
  MIXED_BREAKS,
  NOT_CODE,
  theirChange,
} from './code-edit.ts';
import { recordIds, widenedAtOnce, widenedEdits } from './edits-widen.ts';
export { withoutBeforeTheirs } from './widen.ts';
import { withoutBeforeTheirs } from './widen.ts';
import {
  afterBareDeletion,
  atBlockBoundary,
  atDelimiter,
  breakAfterIndent,
  breakAfterLineIndent,
  delimiterBesideBreak,
  forgetWidenings,
  heardAsTables,
  indentAfterQuote,
  ordersDifferNear,
  ordersReadNear,
  ordersReadOtherwiseNear,
  readsOtherExactly,
  readsOtherMicromark,
  itemsBelowMarkedList,
  itemsFromListAbove,
  itemsJoinListAbove,
  markerAfterItems,
  itemStartBeforeTheirs,
  readAlike,
  readsOtherAsIs,
  theirItemFront,
  theirsTakenInMessage,
  theirsTakenInSoFar,
  widenedSoFar,
} from './widen.ts';
import { openerPastNewItem } from './opener-nested.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { againInOwnSub } from './own-sub-again.ts';
import { readHtmlExactly, readHtmlPlain } from './micromark-read.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import { findLedger, readSpan } from './ledger-read.ts';
import { newestView, originalView, viewsOnce } from './views.ts';
import type { Views } from './views.ts';
import { readsOtherInDecisions } from './table-delimiter.ts';
import { scopeOf } from './widen-scope.ts';
import { atWrappedLine, wrappedLineStart } from './wrapped-line.ts';
import type {
  DocView,
  EditContext,
  Ledger,
  MarkEntry,
  MarkRange,
  Parsed,
  Person,
  Range,
  Segment,
  TextChange,
} from './types.ts';
import { crossesIntoBlockAbove } from './fine-crossing.ts';
import { blankAfter } from './blank-lines.ts';
import { writtenNear } from './read-near.ts';

/** Pending text that can hold other text: an insertion or a substitution, in one segment. */
interface Container {
  mark: MarkRange;
  open: Range;
  content: Range;
  close: Range;
  /** Made by the author of the edit. */
  own: boolean;
}

/** A `split` of the file with the break it stands for (format §3.4). */
interface SplitUnit {
  /** The id of the mark. */
  id: string;
  /** The marker. */
  marker: Range;
  /** Where its break ends, with the prefix of the next block. */
  end: number;
  /** Made by the author of the edit. */
  own: boolean;
  /** What the edit does to the break: `cancel` takes marker and break away, `join` deletes the
   * break and records that after the marker. */
  how?: 'cancel' | 'join';
}

/** A deletion of the author's own that a new deletion next to it can join. */
interface OwnDeletion {
  id: string;
  from: number;
  to: number;
  text: string;
}

/** What the edits of one call have decided so far. */
interface Plan {
  readonly text: string;
  readonly parsed: Parsed;
  readonly eol: Eol;
  /** Where the front matter ends, or -1. Nothing in or before it takes a change. */
  readonly frontEnd: number;
  /** Where the body starts, which is read as a file of its own: the line after the front matter,
   * or the start of the file (format §3.8). */
  readonly bodyStart: number;
  readonly ctx: EditContext;
  readonly markers: MarkerRange[];
  readonly containers: Container[];
  readonly ownDeletions: OwnDeletion[];
  /** The groups of the moves of blocks in the file (format §3.14): their marks are no text of the
   * author's own to join, whoever moved the blocks. */
  readonly moves: ReadonlySet<string>;
  readonly taken: Set<string>;
  readonly ledger: Ledger;
  readonly changes: TextChange[];
  /** The marks this call made. They must be there afterwards. */
  readonly created: string[];
  /** Made past the ledger, where the placement rules have nothing to say. */
  readonly exempt: string[];
  /** Marks of other people that this call closed and opened again, around what it wrote. */
  readonly split: string[];
  /** The splits this call made, and how long the break after each is. */
  readonly breaks: Map<string, number>;
  /** The splits of the file that this call takes the break of: its own are cancelled, marker and
   * break gone; another person's break is deleted, and that is recorded after the marker. */
  readonly units: SplitUnit[];
  /** The marks this call made whose text starts with a line break that was written as text: the
   * opener must not be read to have it as a carrier (format §3.3). */
  readonly raw: string[];
  /** Line breaks were written as they are, with no mark: the original text has more of them. */
  plain: boolean;
  /** Where a blank line is content (`Scan.verbatim`), once asked for. */
  verbatim?: readonly Verbatim[];
  /** The marks this call made or changed. */
  readonly touched: string[];
  /** The range each edit replaces once it is widened, a point for typing. */
  readonly spans: Range[];
  /** The emphasis next to a change that stands against another mark (format §3.1, rule 5): the
   * change is first written as typed (`mode` 0) and read in every order of decisions, then written
   * again by a character on one side or the other (`mode` 1 on), as far as `options` goes.
   * `touched` is set where the markers stand against a mark. */
  readonly emphasis: {
    mode: number;
    options: number;
    touched: boolean;
    near: Set<string>;
    /** The change grew into the text of another person's format change (#265). */
    intoFormat: boolean;
  };
}

/** A deletion of a table row or column (format §3.7), which text is not merged into. */
const TABLE_DELETION = /^(?:row|col)=/;

function createPlan(text: string, ctx: EditContext, mode = 0): Plan {
  const parsed = parse(text);
  const markers = markerRanges(parsed);
  const me = ctx.author.handle;
  const moves = moveGroups(parsed);
  // A move's copy is no insertion of the mover's own: what she types or deletes in it is a change of
  // its own, as in a moved row (format §3.7, §3.14), so that rejecting the move takes the copy back
  // with it pending, and the kept copy stays the copy as the original view reads it (#1463).
  const isOwn = (mark: MarkRange) =>
    mark.entry.by === me && (mark.entry.group === undefined || !moves.has(mark.entry.group));
  const containers: Container[] = [];
  for (const mark of parsed.marks) {
    if (mark.kind !== 'ins' && mark.kind !== 'sub') continue;
    for (const segment of mark.segments) {
      const { content, close } = segment;
      if (!close) continue;
      // The text of the mark starts after the carrier of its opener.
      const text: Range = { from: segment.carrier?.to ?? content.from, to: content.to };
      containers.push({
        mark,
        open: openerRange(segment),
        content: text,
        close,
        own: isOwn(mark),
      });
    }
  }
  const ownDeletions: OwnDeletion[] = [];
  for (const marker of markers) {
    const { mark, segment } = marker;
    if (marker.role !== 'open' || mark?.kind !== 'del' || mark.entry.by !== me) continue;
    if (mark.entry.move !== undefined || TABLE_DELETION.test(mark.payload ?? '')) continue;
    ownDeletions.push({
      id: mark.id,
      from: marker.from,
      to: marker.to,
      text: segment?.payload ?? '',
    });
  }
  return {
    text,
    parsed,
    eol: eolOf(text, parsed.ledgerRange),
    frontEnd: frontMatterEnd(text),
    bodyStart: bodyStart(text),
    ctx,
    markers,
    containers,
    ownDeletions,
    moves,
    taken: idsIn(text),
    ledger: workingLedger(parsed.ledger),
    changes: [],
    created: [],
    exempt: [],
    split: [],
    breaks: new Map(),
    units: [],
    raw: [],
    plain: false,
    touched: [],
    spans: [],
    emphasis: { mode, options: 0, touched: false, near: new Set(), intoFormat: false },
  };
}

/** The splits of the file that have a break after them. */
function splitUnits(plan: Plan): SplitUnit[] {
  const limit = plan.parsed.ledgerRange?.from;
  const units: SplitUnit[] = [];
  for (const marker of plan.markers) {
    if (marker.role !== 'open' || marker.mark?.kind !== 'split') continue;
    const end = breakEnd(plan.text, marker.to, limit);
    if (end === marker.to) continue;
    units.push({
      id: marker.mark.id,
      marker: { from: marker.from, to: marker.to },
      end,
      own: ownOf(plan, marker.mark),
    });
  }
  return units;
}

/** The groups of the moves of blocks in a file: an insertion and a deletion linked by `move`, not a
 * table's row or column (format §3.14). */
function moveGroups(parsed: Parsed): Set<string> {
  const groups = new Set<string>();
  for (const mark of parsed.marks) {
    if (mark.entry.move === undefined || mark.entry.group === undefined) continue;
    if (mark.kind === 'ins' && mark.payload === undefined) groups.add(mark.entry.group);
  }
  return groups;
}

/** Whether a mark is the author's own to join or take back: not a part of a move of blocks. */
function ownOf(plan: Plan, mark: MarkRange): boolean {
  const group = mark.entry.group;
  return (
    mark.entry.by === plan.ctx.author.handle && (group === undefined || !plan.moves.has(group))
  );
}

/** A new mark for the author: an id, and its entry in the ledger. */
function newMark(plan: Plan): string {
  const { ctx, ledger } = plan;
  const id = newId(plan.taken, ctx.random);
  plan.taken.add(id);
  addPerson(ledger, ctx.author);
  const entry: MarkEntry = { by: ctx.author.handle, at: ctx.time };
  if (ctx.group !== undefined) entry.group = ctx.group;
  if (ctx.note !== undefined) entry.note = ctx.note;
  ledger.marks[id] = entry;
  plan.created.push(id);
  plan.touched.push(id);
  return id;
}

/** Where a `split` marker is in the text that is typed, until it gets its id. A character after
 * it holds the length of the break that follows it, to check that the break is read as long. */
const SPLIT = '\uE000';
const LENGTH = 0xe100;

/** What an edit writes. A line break in typed text is a split (format §3.4): `inner` is what goes
 * in the insertion, and has a `SPLIT` in front of each break in it; `trail` is the breaks after the
 * last text, which go behind the insertion, so that its closer does not start a line. `fenced`:
 * `inner` ends with a fenced code block and a line break after it, and the closer goes alone on the
 * line after the closing fence (format §3.3). */
interface Typing {
  inner: string;
  trail: string;
  fenced?: boolean;
  /** `inner` starts with line breaks typed right after a backslash, written as they are. */
  plain?: boolean;
}

const isEmpty = (typing: Typing) => typing.inner === '' && typing.trail === '';

/** Text to write at a place: where, and what. `extended` is the insertion it became part of.
 * `later` is more text, to go in a second place. */
interface Typed {
  at: number;
  text: string;
  extended?: Container;
  later?: { at: number; text: string };
}

/**
 * The insertion or substitution of the author's that a text typed at `position` becomes part of: one
 * that holds the position, or ends or starts right there. Of several, the one that holds it, then
 * the one that ends there, then the one that starts there; the smallest of them.
 */
function ownContainerAt(plan: Plan, position: number): Container | undefined {
  let best: Container | undefined;
  let bestRank = Infinity;
  let bestSize = Infinity;
  for (const container of plan.containers) {
    if (position < container.open.from || position > container.close.to) continue;
    const { content } = container;
    // A move's copy is joined by nothing the mover types, at its edges either: text typed at its
    // very start or end stands beside it, and is the copy's all the same (format §3.14, #1517).
    if (!container.own) continue;
    const rank =
      position >= content.from && position <= content.to
        ? 0
        : position === container.close.to
          ? 1
          : 2;
    const size = container.close.to - container.open.from;
    if (rank < bestRank || (rank === bestRank && size < bestSize)) {
      best = container;
      bestRank = rank;
      bestSize = size;
    }
  }
  return best;
}

/**
 * `position` moved out of another person's insertion or substitution, when it is at the edge of
 * its text: typing there goes before or after the mark, and does not split it. Only marks inside
 * `within` count, when given.
 */
function leaveEdge(plan: Plan, position: number, within?: Range, own = false): number {
  for (const container of plan.containers) {
    if (container.own && !own) continue;
    if (within && (container.open.from < within.from || container.close.to > within.to)) continue;
    if (container.content.from === position) return container.open.from;
    if (container.content.to === position) return container.close.to;
  }
  return position;
}

/** The text with other people's marks closed in front of it and opened again after it, and the
 * breaks of `trail` behind the openers: each mark goes on from there, so that no opener starts the
 * line after the breaks (format §3.6). */
function splitAround(containers: readonly Container[], middle: string, trail = ''): string {
  // The innermost closes first and opens last. A segment that is split goes on with the same kind
  // and id and has no payload: its first segment keeps the old text of a substitution.
  const inner = containers.toSorted(
    (a, b) => a.close.to - a.open.from - (b.close.to - b.open.from),
  );
  const closers = inner.map((c) => `<!--/${c.mark.id}-->`).join('');
  const openers = inner
    .toReversed()
    .map((c) => `<!--${c.mark.kind} ${c.mark.id}-->`)
    .join('');
  return closers + middle + openers + trail;
}

/** The step limit of the loops that move a position out of marks: each step crosses a marker. */
function steps(plan: Plan): number {
  return plan.containers.length * 2 + 2;
}

/** Text typed in the author's own insertion or substitution is part of it. Another person's mark
 * inside it is not extended, so it is closed around the text. */
function extend(plan: Plan, own: Container, position: number, typing: Typing): Typed {
  let at = Math.min(Math.max(position, own.content.from), own.content.to);
  for (let step = 0; step < steps(plan); step++) {
    const next = leaveEdge(plan, at, own.content);
    if (next === at) break;
    at = next;
  }
  const around = plan.containers.filter(
    (c) =>
      !c.own &&
      c.open.from >= own.content.from &&
      c.close.to <= own.content.to &&
      c.content.from < at &&
      at < c.content.to,
  );
  plan.touched.push(own.mark.id);
  plan.split.push(...around.map((c) => c.mark.id));
  // Breaks after the text go behind the insertion when the text ends it: its closer would start
  // the line that follows.
  const behind = at === own.content.to && typing.trail !== '';
  const typed: Typed = {
    at,
    text: splitAround(around, typing.inner, behind ? '' : typing.trail),
    extended: own,
  };
  if (behind) typed.later = { at: own.close.to, text: typing.trail };
  return typed;
}

/** `position` moved to the right over the markers that stand there on the same line: what the
 * text shows is the same, and none of them is left at the start of the line that a break starts.
 * A split keeps its place, because its break follows it; so does an opener with a carrier. */
function pastMarkers(plan: Plan, position: number): number {
  let at = position;
  for (let step = 0; step < plan.markers.length; step++) {
    const marker = plan.markers.find(
      (m) =>
        m.from === at &&
        m.role !== 'ledger' &&
        m.mark?.kind !== 'split' &&
        !plan.text.slice(m.from, m.to).includes('\n'),
    );
    if (!marker) break;
    at = marker.to;
  }
  return at;
}

/** A new item's break: a line break, the containers' prefix and an item's marker (and box). */
const NEW_ITEM_BREAK = /\n[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;

/** A line's start that is an item's prefix alone, up to its text. */
const ITEM_PREFIX_ALONE = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;

/**
 * Where a new item's line break goes in front of a comment's or a highlight's opener that ends its
 * line, whose range starts with the line break (format §4, #1570): in front of it, so that the new
 * item stays outside the range and the opener follows the new item's bullet, where it starts no
 * line. Undefined for any other break, which goes past the markers.
 */
function beforeRangeOpener(plan: Plan, position: number, trail: string): number | undefined {
  if (!NEW_ITEM_BREAK.test(trail)) return undefined;
  let at = position;
  for (let step = 0; step < plan.markers.length; step++) {
    const marker = plan.markers.find((m) => m.from === at && m.role !== 'ledger');
    if (
      !marker ||
      marker.mark?.kind === 'split' ||
      plan.text.slice(marker.from, marker.to).includes('\n')
    ) {
      return undefined;
    }
    if (
      (marker.mark?.kind === 'cmt' || marker.mark?.kind === 'hl') &&
      marker.role === 'open' &&
      marker.segment?.close &&
      !marker.segment.carrier &&
      siblingAfter(
        plan.text.slice(marker.to, marker.to + 400),
        trail.slice(trail.lastIndexOf('\n') + 1),
      )
    ) {
      // (Only openers and their kind before it on the line: a closer there ends a mark the break
      // follows.)
      return position === at ||
        // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
        // span from the first `<!--` to the last `-->`, text between them too, which the code here was
        // written and tested against (a reader's markers would change what it writes).
        /^(?:<!--(?:cmt|hl) [a-z0-9]+-->)*<!--(?:cmt|hl) [a-z0-9]+(?: [^]*)?-->$/.test(
          plan.text.slice(position, at),
        )
        ? position
        : undefined;
    }
    at = marker.to;
  }
  return undefined;
}

/**
 * Where a new item's line break goes at the start of an item's text that begins with another
 * person's insertion, deletion or substitution (#2406): in front of its opener, which then follows
 * the new item's bullet, where it starts no line, and their change stays whole and theirs. Past the
 * opener, the split would stand inside their change, and rejecting the author's changes could no
 * longer give the file back. The caret on either side of the hidden opener is the same place to the
 * eye. Undefined anywhere else.
 */
function beforeTheirsAtItemStart(plan: Plan, position: number, trail: string): number | undefined {
  if (!itemStartBeforeTheirs()) return undefined;
  if (!NEW_ITEM_BREAK.test(trail)) return undefined;
  // Their opener at the text's start: on the item's line with its text (an insertion or a
  // substitution closing on that line, or a deletion, whose text is in it), or alone on the line
  // with a carrier, the text on the next line, as the format writes a change typed there.
  const segmentOf = (m: MarkerRange) =>
    m.role === 'open' &&
    (m.mark?.kind === 'ins' || m.mark?.kind === 'del' || m.mark?.kind === 'sub') &&
    m.mark.entry.by !== plan.ctx.author.handle
      ? m.mark.segments.find(
          (segment) =>
            segment.open.from === m.from &&
            // (A marker's range takes its carrier in: a line break only there.)
            (segment.carrier
              ? segment.carrier.to === m.to
              : !plan.text.slice(m.from, m.to).includes('\n') &&
                (m.mark?.kind === 'del' || segment.close !== undefined)),
        )
      : undefined;
  // Back over their openers that end at the caret (with the carrier, where they have one), then
  // forward over those that start there.
  let start = position;
  // In a task, whose box starts the item's text, a line joined again behind markers there with
  // white space between them and the text reads otherwise (#2586): where the break was moved past
  // that white space (`pastItemPrefixSpace`), it goes back over it too, and the white space and the
  // text after it go down with their change, as typed.
  const box = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+$/;
  const space = /[ \t]+$/.exec(plan.text.slice(lineStart(plan.text, position), position))?.[0];
  if (
    spaceMoved &&
    space &&
    box.test(withoutMarkers(plan.text.slice(lineStart(plan.text, position), position)))
  ) {
    // Back over the white space, and the closer of their empty change (`<!--ins cq29--><!--/cq29-->`)
    // that stands right behind its opener: to the opener's end, where the steps below start.
    let back = position - space.length;
    const empty = plan.markers.find(
      (m) =>
        m.to === back &&
        m.role === 'close' &&
        plan.markers.some(
          (o) => o.mark === m.mark && o.to === m.from && segmentOf(o) !== undefined,
        ),
    );
    if (empty) back = empty.from;
    if (plan.markers.some((m) => m.to === back && segmentOf(m) !== undefined)) start = back;
  }
  for (let step = 0; step < plan.markers.length; step++) {
    const marker = plan.markers.find((m) => m.to === start && segmentOf(m) !== undefined);
    if (!marker) break;
    start = marker.from;
  }
  const first = plan.markers.find((m) => m.from === start && segmentOf(m) !== undefined);
  if (!first) return undefined;
  const line = plan.text.slice(lineStart(plan.text, start), start);
  if (!ITEM_PREFIX_ALONE.test(line)) return undefined;
  // Only where text follows, which goes down with their change: on the next line after a carrier,
  // or on this line after the caret. Where their change is all of the item's text (a deletion
  // with nothing after it but white space or markers), the split goes after it, and their change
  // stays in its item (#2539).
  if (segmentOf(first)?.carrier) return start;
  const end = plan.text.indexOf('\n', position);
  const rest = plan.text.slice(position, end < 0 ? plan.text.length : end);
  return /\S/.test(rest.replace(/<!--[^]*?-->/g, '')) ? start : undefined;
}

/** The place for breaks that are typed with no text: after the markers that stand there, so that
 * none of them starts the new line, where a renderer would read the rest of it as raw HTML
 * (format §3.2). A marker after spaces would start it as well: it gets a line of its own when the
 * break has a blank line (a new block), and otherwise the break is refused. */
function breakPosition(plan: Plan, position: number, trail: string, insertion = false): number {
  const front = beforeTheirsAtItemStart(plan, position, trail);
  const at = front ?? beforeRangeOpener(plan, position, trail) ?? pastMarkers(plan, position);
  // At the start of a line that goes on a paragraph's text, the split would stand alone there, an
  // HTML block that ends the paragraph, or the list it is in, which the file reads and the newest
  // view doesn't (#598: Return at the start of a lazy line that a pending change put there).
  const lineAt = plan.text.lastIndexOf('\n', at - 1) + 1;
  if (insertion && lineAt > 0 && /^[ \t>]*$/.test(plan.text.slice(lineAt, at))) {
    const before = plan.text.slice(plan.text.lastIndexOf('\n', lineAt - 2) + 1, lineAt - 1);
    if (
      /[^ \t>]/.test(before) &&
      plan.markers.some((m) => m.role !== 'ledger' && m.to === lineAt - 1)
    ) {
      throw new EditError("A line break here can't be tracked.", 'no-legal-placement');
    }
  }
  const marker = plan.markers.find((m) => m.role !== 'ledger' && m.from > at);
  const block = /\n[ \t>]*\r?\n/.test(trail);
  if (!block && marker && /^[ \t]+$/.test(plan.text.slice(at, marker.from))) {
    throw new EditError("A line break here can't be tracked.", 'no-legal-placement');
  }
  return at;
}

/** What typing `typing` at `position` writes: part of the author's own insertion, or a new
 * insertion, which splits the insertions and substitutions of other people around it. Breaks
 * with no text are splits alone. */
function typeAt(plan: Plan, position: number, typing: Typing, insertion = false): Typed {
  if (typing.inner === '') {
    return { at: breakPosition(plan, position, typing.trail, insertion), text: typing.trail };
  }
  let at = position;
  for (let step = 0; step < steps(plan); step++) {
    const own = ownContainerAt(plan, at);
    if (own) return extend(plan, own, at, typing);
    const next = leaveEdge(plan, at);
    if (next === at) break;
    at = next;
  }
  const around = plan.containers.filter((c) => !c.own && c.content.from < at && at < c.content.to);
  plan.split.push(...around.map((c) => c.mark.id));
  const id = newMark(plan);
  return {
    at,
    text: splitAround(around, `<!--ins ${id}-->${typing.inner}<!--/${id}-->`, typing.trail),
  };
}

/** A stretch of visible text between markers, and the insertion or substitution it is in. `how`
 * is set for the break of a split that the call takes the break of. */
interface Piece {
  from: number;
  to: number;
  text: string;
  container: Container | undefined;
  how?: 'cancel' | 'join';
}

function innermost(plan: Plan, from: number, to: number): Container | undefined {
  let best: Container | undefined;
  for (const container of plan.containers) {
    const { content } = container;
    if (content.from > from || to > content.to) continue;
    if (!best || content.to - content.from < best.content.to - best.content.from) best = container;
  }
  return best;
}

/** The visible text of `[from, to)`: what lies between the markers. */
function piecesIn(plan: Plan, from: number, to: number): Piece[] {
  const pieces: Piece[] = [];
  let cursor = from;
  const add = (end: number) => {
    if (end <= cursor) return;
    const text = plan.text.slice(cursor, end);
    pieces.push({ from: cursor, to: end, text, container: innermost(plan, cursor, end) });
  };
  for (const marker of plan.markers) {
    if (marker.to <= from) continue;
    if (marker.from >= to) break;
    add(marker.from);
    cursor = Math.max(cursor, marker.to);
  }
  add(to);
  // The break of a split starts a piece, behind the marker; it is a piece of its own.
  return pieces.flatMap((piece) => {
    const unit = plan.units.find((u) => u.how !== undefined && u.marker.to === piece.from);
    if (!unit || piece.to < unit.end) return [piece];
    const split = (a: number, b: number, how?: 'cancel' | 'join'): Piece => ({
      ...piece,
      from: a,
      to: b,
      text: plan.text.slice(a, b),
      ...(how ? { how } : {}),
    });
    const wanted = split(piece.from, unit.end, unit.how);
    return piece.to > unit.end ? [wanted, split(unit.end, piece.to)] : [wanted];
  });
}

/** What a stretch of the range becomes. `isBreak` is the deleted break of another person's split,
 * which is a deletion of its own, right after the marker. */
type Item =
  | { from: number; to: number; kind: 'remove' | 'shell' }
  | { from: number; to: number; kind: 'delete'; text: string; isBreak?: true }
  | { from: number; to: number; kind: 'absorbed'; text: string; id: string };

type Deleted = Extract<Item, { kind: 'delete' | 'absorbed' }>;

function isDeleted(item: Item): item is Deleted {
  return item.kind === 'delete' || item.kind === 'absorbed';
}

/** The author's deletions that touch deleted text, and those that touch them in turn: a new
 * deletion next to one of the author's own is part of it (format §3.9). */
function absorbDeletions(plan: Plan, items: Item[]): void {
  const taken = new Set<OwnDeletion>();
  for (let grew = true; grew;) {
    grew = false;
    for (const old of plan.ownDeletions) {
      if (taken.has(old)) continue;
      // The deleted break of a split stands alone, after its marker.
      const touches = items.some(
        (i) =>
          isDeleted(i) &&
          !(i.kind === 'delete' && i.isBreak) &&
          (i.to === old.from || i.from === old.to),
      );
      if (!touches) continue;
      taken.add(old);
      items.push({ from: old.from, to: old.to, kind: 'absorbed', text: old.text, id: old.id });
      grew = true;
    }
  }
}

/**
 * The changes that delete the pieces. Text in the author's own insertion is removed, and the
 * insertion with it when nothing is left. Other text is written to a deletion: one deletion for
 * each run of text that nothing separates, which is the author's own deletion next to it when
 * there is one, and otherwise one new deletion for all the runs, in segments.
 */
function deletionChanges(
  plan: Plan,
  pieces: readonly Piece[],
  options: { extended?: Container | undefined; merge: boolean },
): TextChange[] {
  const items: Item[] = pieces.map((piece): Item => {
    if (piece.how === 'join') {
      return {
        from: piece.from,
        to: piece.to,
        kind: 'delete',
        text: payloadText(piece.text, plan.eol),
        isBreak: true,
      };
    }
    return piece.how === 'cancel' || piece.container?.own
      ? { from: piece.from, to: piece.to, kind: 'remove' }
      : { from: piece.from, to: piece.to, kind: 'delete', text: payloadText(piece.text, plan.eol) };
  });
  // A split of the author's own that is cancelled goes with its break.
  for (const piece of pieces) {
    const unit = plan.units.find((u) => u.how === 'cancel' && u.marker.to === piece.from);
    if (piece.how === 'cancel' && unit) {
      items.push({ from: unit.marker.from, to: unit.marker.to, kind: 'shell' });
    }
  }
  // An insertion of the author's own that nothing is left in goes, with its markers. One that has
  // nothing left but splits of the author's own goes too, and the splits stay: they are changes of
  // their own, and a closer behind a break would start a line.
  const gone = items
    .filter((item) => item.kind === 'remove' || item.kind === 'shell')
    .toSorted((a, b) => a.from - b.from);
  /** What of `[from, to)` the removals leave. */
  const left = (from: number, to: number): Range[] => {
    const rest: Range[] = [];
    let at = from;
    for (const item of gone) {
      if (item.to <= at) continue;
      if (item.from >= to) break;
      if (item.from > at) rest.push({ from: at, to: item.from });
      at = Math.max(at, item.to);
    }
    if (at < to) rest.push({ from: at, to });
    return rest;
  };
  const ownSplits = splitUnits(plan).filter((unit) => unit.own);
  for (const c of plan.containers) {
    if (!c.own || c.mark.kind !== 'ins' || c === options.extended) continue;
    if (c.content.to <= c.content.from) continue;
    // Something of it is taken out by this change.
    if (!gone.some((g) => g.from >= c.content.from && g.to <= c.content.to)) continue;
    const rest = left(c.content.from, c.content.to);
    const splitsOnly = rest.every((range) =>
      ownSplits.some((unit) => unit.marker.from === range.from && unit.end === range.to),
    );
    if (splitsOnly) {
      items.push(
        { from: c.open.from, to: c.open.to, kind: 'shell' },
        { from: c.close.from, to: c.close.to, kind: 'shell' },
      );
    }
  }
  // A substitution of the author's own whose new text is its old text again changes nothing, as
  // when the text typed after one Enter is deleted (format §3.6): it goes, and its old text stays
  // where it is, plain. Its markers go; the text left between them is that old text.
  for (const c of plan.containers) {
    if (!c.own || c.mark.kind !== 'sub' || c.mark.segments.length !== 1) continue;
    if (!gone.some((g) => g.from >= c.content.from && g.to <= c.content.to)) continue;
    const rest = left(c.content.from, c.content.to);
    const between = (range: Range) =>
      plan.markers.some((m) => m.from < range.to && m.to > range.from);
    if (rest.some(between)) continue;
    const kept = rest.map((range) => plan.text.slice(range.from, range.to)).join('');
    if (payloadText(kept, plan.eol) !== (c.mark.segments[0]?.payload ?? c.mark.payload)) continue;
    items.push(
      { from: c.open.from, to: c.open.to, kind: 'shell' },
      { from: c.close.from, to: c.close.to, kind: 'shell' },
    );
  }
  const moved = options.merge ? joinSplits(plan, items, ownSplits) : [];
  if (options.merge) absorbDeletions(plan, items);

  const runs: Item[][] = [];
  for (const item of items.toSorted((a, b) => a.from - b.from)) {
    const run = runs.at(-1);
    const apart = item.kind === 'delete' && item.isBreak;
    const last = run?.at(-1);
    const alone = last?.kind === 'delete' && last.isBreak;
    if (run && last?.to === item.from && !apart && !alone) run.push(item);
    else runs.push([item]);
  }
  const changes: TextChange[] = [];
  let sharedId: string | undefined;
  for (const run of runs) {
    const parts = run.filter(isDeleted);
    const first = run[0];
    const last = run.at(-1);
    if (!first || !last) continue;
    let insert = '';
    if (parts.length > 0) {
      const joined = parts.find((p) => p.kind === 'absorbed');
      const id = joined?.kind === 'absorbed' ? joined.id : (sharedId ??= newMark(plan));
      if (joined) plan.touched.push(id);
      const text = parts.map((p) => p.text).join('');
      insert = `<!--del ${id} ${encodePayloadText(text)}-->`;
    }
    changes.push({ from: first.from, to: last.to, insert });
  }
  return [...changes, ...moved];
}

/**
 * Two splits of the author's own that a deletion brings together, the second right behind the
 * break of the first, are joined as Enter makes them (format §3.4): the first's break takes the
 * second's in, as far as it reads, and the second's marker goes, or moves behind it with the rest
 * of its break, as behind a paragraph break. That is what deleting all the text typed on the blank
 * line of a paragraph break does. Alone on the line after the first's line break, the second split
 * would make that line blank once it was accepted, and rejecting the first would then take both
 * line breaks away. Where the first's break takes no more, nothing is joined. Returns the markers
 * that move, as changes that write them again.
 */
function joinSplits(plan: Plan, items: Item[], ownSplits: readonly SplitUnit[]): TextChange[] {
  // What leaves the file: text of the author's own, and markers. A deletion stays in it.
  const gone = items
    .filter((item) => item.kind === 'remove' || item.kind === 'shell')
    .toSorted((a, b) => a.from - b.from || a.to - b.to);
  const end = gone.at(-1)?.to;
  if (end === undefined) return [];
  const goes = (range: Range) => gone.some((g) => g.from <= range.from && range.to <= g.to);
  /** Whether all of `[from, to)` is taken away. */
  const cleared = (from: number, to: number) => {
    let at = from;
    for (const item of gone) {
      if (item.to <= at) continue;
      if (item.from > at) return false;
      at = item.to;
      if (at >= to) return true;
    }
    return at >= to;
  };
  const { text } = plan;
  const moved: TextChange[] = [];
  for (const first of ownSplits) {
    if (!gone.some((g) => g.from === first.end) || goes(first.marker)) continue;
    const second = ownSplits.find(
      (u) => u.marker.from > first.end && u.marker.from <= end && cleared(first.end, u.marker.from),
    );
    if (!second || goes(second.marker)) continue;
    const own = first.end - first.marker.to;
    const joined =
      text.slice(first.marker.to, first.end) + text.slice(second.marker.to, second.end);
    const rest = joined + text.slice(second.end, second.end + 200);
    const read = breakLength(linePrefixAt(text, first.marker.to), rest);
    if (read <= own) continue;
    items.push({ from: second.marker.from, to: second.marker.to, kind: 'shell' });
    plan.breaks.set(first.id, Math.min(read, joined.length));
    plan.touched.push(first.id);
    if (read < joined.length) {
      const at = second.marker.to + read - own;
      moved.push({ from: at, to: at, insert: text.slice(second.marker.from, second.marker.to) });
      plan.breaks.set(second.id, second.end - at);
      plan.touched.push(second.id);
    }
  }
  return moved;
}

/**
 * The line break that a closer takes in front of it where the new text is a whole tag alone on its
 * line, at the start of a block: that is CommonMark's seventh kind of HTML block, which a closer
 * after it on the line would make a paragraph, though the newest view reads it as a block (§3.3).
 */
function closerGap(plan: Plan, piece: Piece, typing: Typing): string {
  const include = isPandoc() && INCLUDE_LINE.test(typing.inner);
  if (typing.trail !== '' || !(HTML_START_7.test(typing.inner) || include)) return '';
  const { text } = plan;
  const start = lineStart(text, piece.from);
  if (
    text.slice(start, piece.from).trim() !== '' ||
    text.slice(piece.to, lineEnd(text, piece.to)).trim() !== ''
  )
    return '';
  if (start > 0 && text.slice(lineStart(text, start - 1), start).trim() !== '') return '';
  return plan.eol + text.slice(start, piece.from);
}

/** A replacement that is one run of text with no marker in it. */
function replaceOne(plan: Plan, piece: Piece, typing: Typing): TextChange {
  if (piece.container?.own) {
    plan.touched.push(piece.container.mark.id);
    return { from: piece.from, to: piece.to, insert: typing.inner + typing.trail };
  }
  const id = newMark(plan);
  const old = encodePayload(piece.text, plan.eol);
  return {
    from: piece.from,
    to: piece.to,
    insert: `<!--sub ${id} ${old}-->${typing.inner}${closerGap(plan, piece, typing)}<!--/${id}-->${typing.trail}`,
  };
}

/** Whether replacing `[from, to)` by `typing` is one substitution of a piece of text of the file. */
function soleReplace(plan: Plan, from: number, to: number, typing: Typing): boolean {
  const pieces = piecesIn(plan, from, to);
  const [only] = pieces;
  return (
    typing.inner !== '' &&
    pieces.length === 1 &&
    only !== undefined &&
    !only.how &&
    only.from === from &&
    only.to === to
  );
}

/**
 * The write of a replacement whose range starts the text of a line and holds another person's
 * insertion or substitution, in pieces (#2401): the first piece becomes a substitution with the new
 * text, and the others deletions. With the new text after the old, every piece would start the line
 * in some order of decisions, and each opener would take a line of its own (§3.3), which parts the
 * block where the pieces are decided apart. Undefined for any other range.
 */
function leadReplace(
  plan: Plan,
  pieces: readonly Piece[],
  from: number,
  to: number,
  typing: Typing,
): { sub: TextChange; rest: Piece[] } | undefined {
  const [first, ...rest] = pieces;
  if (!first || rest.length === 0 || typing.inner === '' || first.how || first.container?.own) {
    return undefined;
  }
  if (rest.some((piece) => piece.how === 'join')) return undefined;
  if (!othersTextWithin(plan, from, to)) return undefined;
  const { text, markers } = plan;
  // Next to an emphasis delimiter the write is the emphasis rules' to choose (format §3.1, rule 5).
  if (DELIMITERS.test(typing.inner) || DELIMITERS.test(text.slice(from, to))) return undefined;
  if (/[\r\n]/.test(text.slice(first.from, first.to))) return undefined;
  const line = visualLineStart(plan, first.from);
  if (!BLOCK_LEAD.test(visibleText(text, markers, line, first.from))) return undefined;
  if (markers.some((m) => m.from >= line && m.to <= first.from)) return undefined;
  return { sub: replaceOne(plan, first, typing), rest };
}

function replaceRange(plan: Plan, from: number, to: number, typing: Typing): void {
  const pieces = piecesIn(plan, from, to);
  const [only] = pieces;
  if (soleReplace(plan, from, to, typing) && only) {
    plan.changes.push(replaceOne(plan, only, typing));
    return;
  }
  // Where the range starts a line and holds another person's text, the new text takes the place of
  // the first piece, which leaves no line starting with the markers of the old text (#2401).
  const lead = leadReplace(plan, pieces, from, to, typing);
  if (lead) {
    plan.changes.push(lead.sub);
    for (const change of deletionChanges(plan, lead.rest, { merge: false }))
      plan.changes.push(change);
    return;
  }
  // The new text comes after the old, where the range ends.
  const typed = isEmpty(typing) ? undefined : typeAt(plan, to, typing);
  const changes = deletionChanges(plan, pieces, {
    extended: typed?.extended,
    merge: isEmpty(typing),
  });
  if (typed) {
    const host = changes.find((change) => change.to === typed.at);
    if (host) host.insert += typed.text;
    else changes.push({ from: typed.at, to: typed.at, insert: typed.text });
    if (typed.later) {
      changes.push({ from: typed.later.at, to: typed.later.at, insert: typed.later.text });
    }
  }
  plan.changes.push(...changes);
}

const FRONT_MATTER = "Changes in front matter can't be tracked.";

/** Why an edit that takes in a line break another person inserted, with other text, is refused while
 * that line break is pending. */
const THEIR_BREAK_TAKEN =
  'This edit takes in a line break that someone else inserted. Accept or reject that line break first.';

/** Why an edit that changes a line break another person inserted, with other text, is refused while
 * that line break is pending. */
const THEIR_BREAK_CHANGED =
  'This edit changes a line break that someone else inserted. Accept or reject that line break first.';

/**
 * The refusals of edits on a definition's lines where every unit that holds the edit holds another
 * person's pending change, which is never folded into the author's (#1997): their change is in the
 * edit's way (`theirsInTheWayOf`). The refusal is the one the edit had.
 */
const theirsInTheWay = new WeakSet<EditError>();

/** Whether `changes` take a pending mark of anyone but `ctx`'s author out of the file's marks: into
 * a replacement's old text, where it is no longer read (#2445). */
function foldsTheirs(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
  ctx: EditContext,
): boolean {
  // (A change the edit itself runs into is the edit's to hold, as a replacement of a selection
  // holds one in its old text; a comment has nothing to decide, and is never the edit's.)
  const touched = (mark: MarkRange) =>
    mark.kind !== 'cmt' &&
    edits.some((edit) =>
      mark.segments.some(
        (segment) =>
          edit.from <= (segment.close ?? segment.open).to && segment.open.from <= edit.to,
      ),
    );
  const theirs = parse(text).marks.filter(
    (mark) => mark.entry.by !== ctx.author.handle && !touched(mark),
  );
  if (theirs.length === 0) return false;
  const after = parse(applyChanges(text, changes));
  const kept = new Set(after.marks.map((mark) => mark.id));
  for (const { mark } of payloadMarksOf(after)) kept.delete(mark.id);
  return theirs.some((mark) => !kept.has(mark.id));
}

/**
 * Whether `error` refused an edit on a definition's lines because another person's pending change is
 * in every unit that holds it (#1997). The editor asks to make the edit untracked first; where that
 * can't be made either (it would split their change), it asks whether to accept their change.
 */
export function theirsInTheWayOf(error: EditError): boolean {
  return theirsInTheWay.has(error);
}

/**
 * Whether a tracked edit's refusal is another person's pending change in its way, which the person is
 * asked to accept (#1601, the audit's accept question), never asked to make without tracking: their
 * line break taken in or changed with other text, changes of theirs that the edit would hide in
 * code, or, beside a grid table, a change of theirs that only a replacement could take in and the
 * edit made without tracking would lose (#2289).
 */
export function pendingInTheWay(error: EditError): boolean {
  return (
    error.code === 'would-hide-marks' ||
    error.message === THEIRS_TAKEN_IN ||
    error.message === THEIR_BREAK_TAKEN ||
    error.message === THEIR_BREAK_CHANGED ||
    error.message === GRID_THEIRS ||
    error.message === THEIRS_FIRST ||
    error.message.startsWith(TAKES_THEIRS)
  );
}

/** `commitEdit` for a tracked change: a refusal of placement that writers share says what can't be
 * tracked, in the words the editor asks in (#1601). */
function commitTracked(...args: Parameters<typeof commitEdit>): TextChange[] {
  try {
    return commitEdit(...args);
  } catch (error) {
    throw trackedWords(error);
  }
}

/** A piece of typed text: text, or a line break with the prefix of the next line (format §3.4).
 * `prefix` is the container prefix of the line the break ends. A fenced code block is one piece
 * of text with a line break after it (`fence`): no marker goes inside it (format §3.5), and none
 * after the closing fence on its line, where a renderer would no longer read it as one. */
type Token = { text: string; fence?: boolean } | { brk: string; prefix: string };

/** A line of typed text that opens a fenced code block, after the container prefix of its line:
 * up to three spaces, the fence, and the info string, which can't hold a backtick if the fence is
 * made of them. A tab or four spaces make indented code instead. */
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)$/;
/** A line that may be a fence, after the container prefix of its line, however indented. */
const FENCE_LIKE = /^[ \t]*(?:`{3,}|~{3,})/;
/** A container prefix whose content column is known: quote markers with one space after them (but
 * the last), and list markers with one space after them. */
const PLAIN_CONTAINER = /^(?:> |(?:[-*+]|\d{1,9}[.)]) )*>?$/;
/** The first list marker of a line, after its quote markers: the number of an ordered one. */
const FIRST_ITEM = /^((?:[ \t]*>[ ]?)*)([ \t]*)(?:[-*+]|(\d{1,9})[.)])([ \t]+)/;

/**
 * Whether the list item that the container `prefix` of a line starts, if it starts one, is an item:
 * an ordered one numbered other than 1 can't interrupt a paragraph (CommonMark), so it is text
 * unless a blank line comes before it (`blankBefore`) or the line before (`above`) is an item of
 * the list that it goes on, whose content starts to the right of its marker.
 */
function startsItem(prefix: string, blankBefore: boolean, above: string): boolean {
  const item = FIRST_ITEM.exec(prefix);
  if (!item || item[3] === undefined || Number(item[3]) === 1 || blankBefore) return true;
  const column = (item[1] ?? '').length + (item[2] ?? '').length;
  const before = FIRST_ITEM.exec(above);
  return (
    before !== null &&
    (before[1] ?? '').split('>').length === (item[1] ?? '').split('>').length &&
    before[0].length > column
  );
}

/** A container prefix with the spaces after its last list marker that its item's content starts
 * after (CommonMark: one to four), taken from `rest`, the line after it. Undefined when five or more
 * follow, or a tab, which make indented code of the rest. */
function withItemSpaces(prefix: string, rest: string): string | undefined {
  if (!/(?:[-*+]|\d[.)]) $/.test(prefix)) return prefix;
  const spaces = /^[ \t]*/.exec(rest)?.[0] ?? '';
  if (spaces.includes('\t') || spaces.length > 3) return undefined;
  return prefix + spaces;
}

/** Why typed text with a fence in it is refused. */
const FENCE_REFUSED = "A code block can't be tracked as typed here.";

/**
 * The fenced code block that opens on the line of `typed` that starts at `at`, after `container`,
 * the container prefix of that line, as CommonMark reads it: where it ends, at the end of the line
 * of its closing fence, and the prefix that the line after it needs to stay in the same container.
 * Every line of the block has that prefix, or is blank in the same container, and the closing
 * fence is the opening one's character, at least as long, after up to three spaces. Undefined when
 * that can't be told for sure:
 *
 * - a closing fence that ends `typed` closes the block only when the line goes on with nothing
 *   after the typed text (`lineEndsAfter`);
 * - in a list or a quote, the line after the block must be blank (`blankAfter` at the end of the
 *   typed text), or the line break written before the closer would part the block from it with a
 *   blank line, which can make a tight list loose, an enclosing one too.
 */
function fencedBlock(
  typed: string,
  at: number,
  container: string,
  where: TypedAt,
): { end: number; prefix: string } | undefined {
  const open = FENCE_OPEN.exec(typed.slice(at, lineEnd(typed, at)));
  const run = open?.[2];
  if (!run || (run.startsWith('`') && open[3]?.includes('`'))) return undefined;
  const prefix = continuationPrefix(container);
  const quoted = prefix.trimEnd();
  for (let start = typed.indexOf('\n', at) + 1; start > 0; start = typed.indexOf('\n', start) + 1) {
    const end = lineEnd(typed, start);
    const line = typed.slice(start, end);
    if (/^[ \t>]*$/.test(line)) {
      if (!line.startsWith(quoted) || /[>]/.test(line.slice(quoted.length))) return undefined;
      continue;
    }
    if (!line.startsWith(prefix)) return undefined;
    const inner = line.slice(prefix.length);
    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(inner)?.[1];
    if (close?.startsWith(run.charAt(0)) && close.length >= run.length) {
      const last = end === typed.length;
      if (last && where.rest.trim() !== '') return undefined;
      const after = last ? where.following : followingLine(typed, end, where);
      // In a list or a quote, a blank line must follow: the line after the closing fence, typed
      // or the text that follows the typed text on its line, has nothing but the quote markers of
      // the block's container (`>` is a quote of its own in a list). Nowhere may indented code
      // follow.
      const next = typed.slice(end).replace(/^\r?\n/, '');
      const newline = next.indexOf('\n');
      const line = newline === -1 ? next + where.rest : next.slice(0, newline);
      const blank = last
        ? where.blankAfter
        : line.replace(/\r$/, '').startsWith(quoted) &&
          /^[ \t]*$/.test(line.replace(/\r$/, '').slice(quoted.length));
      if (prefix !== '' && !blank) return undefined;
      if (after !== undefined && indentedCode(after, prefix)) return undefined;
      return { end, prefix };
    }
    // A line of the code that a reader could take for a fence of indented code, were the block's
    // opening fence taken away by a decision: the scan and a renderer may read it otherwise.
    if (/^(?: {4}| {0,3}\t)[ \t]*(?:`{3,}|~{3,})/.test(inner)) return undefined;
  }
  return undefined;
}

/** Whether a line after a block would be indented code: four columns of indentation, or a tab,
 * after `prefix`, the container prefix of the block's lines, or after its quote markers when it
 * is not in that container. */
function indentedCode(line: string, prefix: string): boolean {
  const rest = line.startsWith(prefix)
    ? line.slice(prefix.length)
    : line.slice(/^(?:[ \t]*>[ \t]?)*/.exec(line)?.[0].length ?? 0);
  const at = line.length - rest.length;
  return codeIndented(line.slice(0, at), rest);
}

/** The first line with text after the line of `typed` that ends at `end`: a line of the typed
 * text, the last of them with the text after it on its line, or the line after the typed text. */
function followingLine(typed: string, end: number, where: TypedAt): string | undefined {
  for (
    let start = typed.indexOf('\n', end) + 1;
    start > 0;
    start = typed.indexOf('\n', start) + 1
  ) {
    const stop = lineEnd(typed, start);
    const line = typed.slice(start, stop) + (stop === typed.length ? where.rest : '');
    if (!/^[ \t>]*$/.test(line)) return line;
    if (stop === typed.length) return where.following;
  }
  return where.rest.trim() === '' ? where.following : where.rest;
}

/** Where a typed text stands, for its fences: `prefix` is what stands before it on its line, when
 * that is nothing but a container prefix, so that the text starts the line's text. */
interface TypedAt {
  prefix?: string;
  /** What comes before the typed text on its line, without markers. */
  before: string;
  /** The line above the one the typed text starts on, without markers, if there is one. */
  above?: string;
  /** How many blank lines are right above the one the typed text starts on. */
  blanksAbove?: number;
  /** The first line with text above those blank lines, without markers, if there is one. */
  previous?: string;
  /** What follows the typed text on its line, without markers. */
  rest: string;
  /** The line after the one the typed text ends on is blank, or there is none. */
  blankAfter: boolean;
  /** The first line with text after the one the typed text ends on, if there is one. */
  following?: string;
  /** The blank lines between the one the typed text ends on and `following`. */
  between?: string[];
  /** Whether a div is open in the list item whose lines have `container` for their prefix, on its
   * lines up to the typed text (pandoc files only). */
  divOpen?: (container: string) => boolean;
}

/**
 * The typed text as text and breaks. `linePrefix` is the container prefix of the line it goes in.
 * A fenced code block is one piece (`fencedBlock`); a line that may be a fence and is not one of
 * those is refused, as a fence that its markers would keep open or put inside code.
 *
 * @throws EditError when a line of the typed text may be a fence that is not a whole block.
 */
function tokenize(typed: string, linePrefix: string, where?: TypedAt): Token[] {
  const eol = typed.includes('\r\n') ? '\r\n' : '\n';
  const read = readTokens(typed, linePrefix, where, false);
  // A div typed in a list item in a quote, whose fence lines are read at their start only once each
  // break takes the item's indentation after the quote's markers (#1300).
  if (where && read.divInItem && isPandoc()) {
    const wide = readTokens(typed, linePrefix, where, true).tokens;
    wholeIndentedCode(wide, linePrefix, where, eol);
    if (wholeDivInItem(wide, linePrefix, where)) return wide;
  }
  const { tokens } = read;
  if (where) wholeIndentedCode(tokens, linePrefix, where, eol);
  if (where && isPandoc()) wholeDivs(tokens, linePrefix, where);
  if (where) breaksAsFileReads(tokens);
  return tokens;
}

/**
 * Whether typed lines that start with a marker go in on their own, where their insertion's markers
 * keep the file reading as its newest view (#2225): with nothing after them on their line; one
 * blank line apart from the text above and below them or none, or one each side where no list is
 * above, which the typed list would go on; and not in front of an item's later lines. Elsewhere
 * the break is the line's, as before, which is refused: the insertion's opener alone on its line
 * between a list and the typed items, or a blank line of the run left stray. Items a blank line
 * below a list, which that opener would part from it, are written as the list's replacement
 * (`itemsBelowList`, #2215).
 */
function itemTypedAlone(where: TypedAt | undefined): boolean {
  if (!where || where.rest.trim() !== '') return false;
  if (where.following !== undefined && /^[ \t]/.test(where.following)) return false;
  const above = where.blanksAbove ?? 0;
  const below = where.following === undefined ? 0 : (where.between?.length ?? 0);
  if (above === 0 && below === 0) return true;
  return (
    above === 1 &&
    below === 1 &&
    !(
      where.previous !== undefined &&
      /^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(where.previous)
    )
  );
}

/** A line's text after one to three spaces, with no tab: a paragraph's, never code nor a marker's. */
const LEADING_SPACES = /^ {1,3}(?![ \t>]|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))\S/;

/** A list or quote marker that starts a line after less than four columns, with no tab before it. */
const TYPED_MARKER = /^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$))/;

/**
 * The typed text as text and breaks, before its code and divs are made whole (`tokenize`). With
 * `itemIndent` a break in a list in a quote takes the item's indentation after the quote's markers
 * (`breakLength`); `divInItem` tells whether a line would then be a div's fence that is none
 * without it.
 */
function readTokens(
  typed: string,
  linePrefix: string,
  where: TypedAt | undefined,
  itemIndent: boolean,
): { tokens: Token[]; divInItem: boolean } {
  const tokens: Token[] = [];
  let divInItem = false;
  const eol = typed.includes('\r\n') ? '\r\n' : '\n';
  let prefix = linePrefix;
  let at = 0;
  // Whether `at` starts the text of a line, and the container prefix of that line when it is
  // known: the prefix of the line the typed text goes in, when that is quote and list markers
  // alone; after a break, the container of the line before as far as the next line goes on with
  // it, or the markers that the break takes, or nothing.
  let lineStarts = where?.prefix !== undefined;
  let container =
    PLAIN_CONTAINER.test(linePrefix) &&
    startsItem(
      linePrefix,
      where?.above === undefined || /^[ \t>]*$/.test(where.above),
      where?.above ?? '',
    )
      ? linePrefix
      : undefined;
  // How much of the line after `at` belongs to its container.
  let skip = 0;
  if (container !== undefined && lineStarts) {
    container = withItemSpaces(container, typed);
    skip = container === undefined ? 0 : container.length - linePrefix.length;
  }
  for (;;) {
    if (where && lineStarts) {
      const block =
        container === undefined ? undefined : fencedBlock(typed, at + skip, container, where);
      if (block) {
        tokens.push({ text: typed.slice(at, block.end) + eol + block.prefix, fence: true });
        prefix = linePrefixAt(typed, block.end);
        at = block.end;
      } else if (FENCE_LIKE.test(typed.slice(at + skip, lineEnd(typed, at)))) {
        throw new EditError(FENCE_REFUSED, 'no-legal-placement');
      }
    }
    const newline = typed.indexOf('\n', at);
    if (newline === -1) break;
    const end = newline > at && typed[newline - 1] === '\r' ? newline - 1 : newline;
    const syntax = HARD_BREAK.exec(typed.slice(at, end))?.[0] ?? '';
    const start = end - syntax.length;
    // The typed text's first line, where it starts the line's text, has the line's prefix and
    // the markers it starts with itself (`- pqa` typed on an empty line is an item's line): the
    // break after it takes the indentation of that item's lines, as the file reads it (#2191).
    // Only a list or quote marker after less than four columns starts one: white space alone is
    // no container (`    pqc` is code, a tab too), and its break is the line's as before.
    if (
      at === 0 &&
      lineStarts &&
      TYPED_MARKER.test(typed.slice(0, start)) &&
      itemTypedAlone(where)
    ) {
      const line = linePrefix + typed.slice(0, start);
      prefix = linePrefixAt(line, line.length);
    } else if (at === 0 && lineStarts && LEADING_SPACES.test(typed.slice(0, start))) {
      // A first line indented by one to three spaces is a paragraph's, and the file reads its line
      // with them (`linePrefixAt`): so does its break, which takes them on the next line (#2415).
      const line = linePrefix + typed.slice(0, start);
      prefix = linePrefixAt(line, line.length);
    }
    const length = breakLength(prefix, typed.slice(start), true, itemIndent);
    // Whether the line after the break opens a div once the break takes the item's indentation (a
    // lone closing fence is no div typed, `wholeDivs`).
    if (!itemIndent && where) {
      const wide = start + breakLength(prefix, typed.slice(start), true, true);
      const line = typed.slice(wide, lineEnd(typed, wide));
      if (wide > start + length && DIV_FENCE_TYPED.test(line) && DIV_OPENING.test(line)) {
        divInItem = true;
      }
    }
    if (start > at) tokens.push({ text: typed.slice(at, start) });
    const brk = typed.slice(start, start + length);
    tokens.push({ brk, prefix });
    // The line the break ends, for whether the next line goes on its list.
    const begin = start === 0 ? -1 : typed.lastIndexOf('\n', start - 1);
    const above =
      begin === -1 ? (where?.before ?? '') + typed.slice(0, start) : typed.slice(begin + 1, start);
    prefix = linePrefixAt(brk, brk.length);
    at = Math.max(start + length, at + 1);
    lineStarts = true;
    const taken = brk.slice(brk.lastIndexOf('\n') + 1);
    const goesOn = container === undefined ? undefined : continuationPrefix(container);
    const line = taken + typed.slice(at, lineEnd(typed, at));
    if (goesOn !== undefined && goesOn.startsWith(taken) && line.startsWith(goesOn)) {
      container = goesOn;
    } else if (
      (taken === '' || (PLAIN_CONTAINER.test(taken) && /[^ \t]/.test(taken))) &&
      startsItem(taken, /\n[ \t>]*\r?\n/.test(brk), above)
    ) {
      container = withItemSpaces(taken, typed.slice(at));
    } else container = undefined;
    skip = container === undefined ? 0 : container.length - taken.length;
  }
  if (at < typed.length) tokens.push({ text: typed.slice(at) });
  return { tokens, divInItem };
}

/**
 * The div that `wholeTopDiv` makes one piece in a list item in a quote, read with each break
 * taking the item's indentation after the quote's markers (`readTokens`): whether it did. The
 * breaks left before the div are splits, which every writer reads as the quote's markers alone
 * (`breakLength`), so the indentation goes back to the text after each of them.
 */
function wholeDivInItem(tokens: Token[], linePrefix: string, where: TypedAt): boolean {
  const endsInBreak = tokens.length > 0 && 'brk' in tokens[tokens.length - 1]!;
  if (where.rest.trim() !== '' && !endsInBreak) return false;
  if (!wholeTopDiv(tokens, linePrefix, where)) return false;
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i]!;
    const next = tokens[i + 1]!;
    if (!('brk' in token) || !('text' in next)) continue;
    const length = breakLength(token.prefix, token.brk);
    if (length >= token.brk.length) continue;
    tokens[i] = { brk: token.brk.slice(0, length), prefix: token.prefix };
    tokens[i + 1] = { ...next, text: token.brk.slice(length) + next.text };
  }
  return true;
}

/**
 * A break after a typed line led by white space that is no code (a later line of a paragraph,
 * lazily in a quote): the file reads the break with that line's whole prefix, its white space too
 * (`breakEnd`), and so takes as much of the next line's indentation. The tokens give the break
 * that much, so that the writer and the reader agree on its length (a third line of four spaces
 * in a quote with no space after `>`, the review of #2444).
 */
function breaksAsFileReads(tokens: Token[]): void {
  for (let i = 2; i + 1 < tokens.length; i++) {
    const brk = tokens[i];
    const line = tokens[i - 1];
    const next = tokens[i + 1];
    const before = tokens[i - 2];
    if (!brk || !('brk' in brk) || !line || !('text' in line) || line.fence) continue;
    if (!next || !('text' in next) || next.fence || !before || !('brk' in before)) continue;
    const taken = before.brk.slice(before.brk.lastIndexOf('\n') + 1);
    // (The pass over the break before may have moved this line's lead into that break.)
    if (!/^[ \t]/.test(line.text) && !/[ \t]$/.test(taken)) continue;
    const whole = taken + line.text;
    const prefix = linePrefixAt(whole, whole.length);
    const length = breakLength(prefix, brk.brk + next.text, true);
    if (length <= brk.brk.length) continue;
    const more = next.text.slice(0, length - brk.brk.length);
    if (!/^[ \t]+$/.test(more)) continue;
    tokens[i] = { brk: brk.brk + more, prefix };
    tokens[i + 1] = { ...next, text: next.text.slice(more.length) };
  }
}

/** Whether a line break holds a blank line. */
const BLANK_IN_BREAK = /\n[ \t>]*\r?\n/;

/** Whether a token is a line of indented code: text indented four columns past where the text of
 * its container starts, after `container`, the prefix the break before it takes (a tab to the next
 * stop of four from the line's start, as the reader counts it, #2444). */
const isCodeLine = (token: Token | undefined, container: string): boolean =>
  token !== undefined &&
  'text' in token &&
  token.fence !== true &&
  codeIndented(container, token.text);

/**
 * When the typed text ends with an indented code block, as CommonMark reads it there, or a blank
 * line in it follows one, the block is one piece, as a fenced one is, with the line break after it
 * and the prefix of its container, so that no split stands in it and the closer, or the split of
 * the line break after it, goes alone on the line after it (format §3.3): written at the end of its
 * last line, either would be code. Its lines are indented four spaces past where the text of their
 * container starts, with blank lines between them, back to a blank line in the typed text, or to
 * its start at the start of a line with a blank line or no line above it; nothing follows the last
 * one on its line, and in a list or a quote a blank line comes after it, as after a fence. Any
 * other code is refused (`inside-code`).
 */
function wholeIndentedCode(tokens: Token[], linePrefix: string, where: TypedAt, eol: string): void {
  /** The prefix the line of token `i` has: what the break before it takes, else the line's. */
  const containerOf = (i: number): string => {
    const brk = tokens[i - 1];
    return brk && 'brk' in brk ? brk.brk.slice(brk.brk.lastIndexOf('\n') + 1) : linePrefix;
  };
  // An item's text goes on at its indentation: a line the break takes less of, indented as far as
  // the text of the item the typed text starts in, is the item's, whatever its prefix says, and is
  // no code of the prefix's (a tab after a blank line in an item, the review of #2444).
  const goesOn = continuationPrefix(linePrefix);
  const inItem = (i: number): boolean => {
    const taken = containerOf(i);
    const token = tokens[i];
    if (!token || !('text' in token) || taken.length >= goesOn.length) return false;
    if (!goesOn.startsWith(taken) || !/^ *$/.test(goesOn.slice(taken.length))) return false;
    return leadColumns(taken + token.text) >= goesOn.length;
  };
  // In a list item or a quote, a line with a tab within its first tab stop is left to the narrower
  // write, as before #2415: the code block written whole there, with its closer on the line after
  // it, reads otherwise in a quoted item (the review of #2444; spaces are written whole as before).
  const tabInContainer = (i: number): boolean => {
    const token = tokens[i];
    // (A tab within the first tab stop only: four spaces in front of it are code by themselves,
    // written whole as four spaces are, #2444's review, round 2.)
    if (!token || !('text' in token) || !/^ {0,3}\t/.test(token.text)) return false;
    return containerOf(i) !== '' || goesOn !== '';
  };
  const codeAt = (i: number): boolean =>
    !inItem(i) && !tabInContainer(i) && isCodeLine(tokens[i], containerOf(i));
  for (let last = tokens.length - 1; last >= 0; last--) {
    if (!codeAt(last)) continue;
    // The first line of the block, and the container of its lines: what the break before its last
    // line takes of the line, or the prefix of the line the typed text starts on.
    let first = last;
    let container: string | undefined;
    for (let i = last - 1; ; i -= 2) {
      if (i < 0) {
        const above = where.above;
        if (where.prefix === undefined || (above !== undefined && !/^[ \t>]*$/.test(above))) return;
        container ??= linePrefix;
        break;
      }
      const brk = tokens[i];
      if (!brk || !('brk' in brk)) return;
      container ??= brk.brk.slice(brk.brk.lastIndexOf('\n') + 1);
      // A blank line goes on with the code when a line of it comes before; a line of text that the
      // code would go on reads it as no code.
      const code = codeAt(i - 1);
      if (BLANK_IN_BREAK.test(brk.brk) && !code) break;
      if (!code) return;
      first = i - 1;
    }
    if (continuationPrefix(container) !== container) return;
    // At the end of the typed text, nothing follows on its line; before more of it, a blank line.
    const next = tokens[last + 1];
    const blankAfter = next && 'brk' in next ? BLANK_IN_BREAK.test(next.brk) : where.blankAfter;
    if (next === undefined && where.rest.trim() !== '') return;
    if (tokens.slice(last + 1).some((token) => 'text' in token) && !blankAfter) return;
    if (container !== '' && !blankAfter) return;
    const lines = tokens
      .slice(first, last + 1)
      .map((token) => ('text' in token ? token.text : token.brk));
    tokens.splice(first, last + 1 - first, { text: lines.join('') + eol + container, fence: true });
    last = first;
  }
}

/** The prefix of a line that ends in a list marker. */
const LIST_PREFIX_END = /(?:[-*+]|\d{1,9}[.)])[ \t]+$/;

/** A line of typed text that is the fence of a pandoc div: three or more colons, then attributes. */
const DIV_FENCE_TYPED = /^ {0,3}:{3,}(?:[ \t{][^\r\n]*)?$/;

/**
 * Typed text with the fence of a pandoc div in it (format §3.1, rule 9, §9.4): pandoc takes a fence
 * only when nothing else is on its line, and the splits of the lines of a typed div would stand at
 * the end of each fence line. From the first fence line to the end of the typed text it is one
 * piece, with no marker inside, as a fenced code block is: the insertion is the div whole, and its
 * closer stands alone on the line after the closing fence. Only at the top level, at the start of
 * a line, with nothing after the text on its last line; anywhere else the text is written as it was.
 */
function wholeDivs(tokens: Token[], linePrefix: string, where: TypedAt): void {
  // What follows the typed text is on the line of its last text, unless the text ends with a break
  // (a div typed whole at the start of a paragraph, with the blank line after it, #1169).
  const endsInBreak = tokens.length > 0 && 'brk' in tokens[tokens.length - 1]!;
  if (where.rest.trim() !== '' && !endsInBreak) return;
  if (wholeTopDiv(tokens, linePrefix, where) || where.rest.trim() !== '') return;
  // Typed text that ends in a bare fence line and is no div at the top level (a div closed
  // wherever it opened, as in a quote or after text on its line): the closer stands alone on the
  // line after it (#1088).
  const last = tokens.at(-1);
  if (
    !last ||
    !('text' in last) ||
    last.fence === true ||
    !/(?:^|\n)[ \t>]*:{3,}[ \t]*$/.test(last.text)
  ) {
    return;
  }
  const eol = last.text.includes('\r\n') ? '\r\n' : '\n';
  // The prefix of the fence's line, and the prefix of the lines of the item the typing is in: the
  // fence stands in that item when it has up to three spaces more, as pandoc reads a fence.
  const brk = tokens.at(-2);
  const tail = brk && 'brk' in brk ? brk.brk.slice(brk.brk.lastIndexOf('\n') + 1) : linePrefix;
  const line = tail + last.text.slice(last.text.lastIndexOf('\n') + 1);
  const own = continuationPrefix(line.slice(0, prefixLength(line)));
  const container = continuationPrefix(linePrefix);
  const inItem =
    /[ \t]$/.test(container.replace(/^(?:[ \t]*>[ ]?)*/, '')) &&
    own.startsWith(container) &&
    /^ {0,3}$/.test(own.slice(container.length));
  if (!inItem) {
    tokens[tokens.length - 1] = { text: last.text + eol + linePrefix, fence: true };
    return;
  }
  // In a list item (#1300) the closer behind the bullet of the line the typing started on would
  // start an item nobody typed, and behind the item's indentation would leave a line of spaces in
  // the newest view. A fence that closes no div open above it in the item is text to pandoc too, and
  // takes the closer at its end, as any text does. One that closes a div stands as a div typed in
  // the item does (`closerInList`).
  if (!where.divOpen?.(container)) return;
  const at = closerInList(tokens.slice(0, -1), linePrefix, where);
  if (at.whole) {
    const text = tokens.map((token) => ('text' in token ? token.text : token.brk)).join('');
    tokens.splice(0, tokens.length, { text: text + eol + at.closer, fence: true });
  } else tokens[tokens.length - 1] = { text: last.text + eol + at.closer, fence: true };
}

/**
 * The div that `wholeDivs` makes one piece: whether it did. In a quote or a list item every line of
 * the typed div goes on in the container of the one before (the prefix after each of its breaks is
 * the same, and the container's own continuation), and the closer stands alone on the line after the
 * closing fence, behind that prefix, as for a fenced code block (#1234); a div whose lines leave the
 * container, or whose breaks are some other kind, is written as it was.
 */
function wholeTopDiv(tokens: Token[], linePrefix: string, where: TypedAt): boolean {
  let first = tokens.findIndex((token, i) => {
    if (!('text' in token) || token.fence === true) return false;
    const before = tokens[i - 1];
    const atLineStart = before === undefined ? where.prefix !== undefined : 'brk' in before;
    return atLineStart && DIV_FENCE_TYPED.test(token.text.split('\n')[0]?.replace(/\r$/, '') ?? '');
  });
  if (first < 0) return false;
  // At the top level the breaks after the last text stay behind the div, after its closer, as for a
  // code block (#1169); in a container they are part of what the lines are read by (#1234).
  const lastText = tokens.findLastIndex((token) => 'text' in token);
  let rest = linePrefix === '' ? tokens.slice(first, lastText + 1) : tokens.slice(first);
  if (rest.some((token) => 'text' in token && token.fence === true)) return false;
  // The container of the lines after the first: what each break leaves on its next line.
  const tails = rest.flatMap((token) =>
    'brk' in token ? [token.brk.slice(token.brk.lastIndexOf('\n') + 1)] : [],
  );
  const container = tails.at(-1) ?? linePrefix;
  let closer = container;
  // In a list a div is never written with a marker on a fence line (it reads otherwise than the
  // view): where no form below holds it, it is the signal that the list's edit is widened or asked
  // about, not the old form (#1234).
  const inList =
    linePrefix !== '' && (LIST_PREFIX_END.test(linePrefix) || !/>[ ]?$/.test(container));
  const bail = (): boolean => {
    if (inList) throw new EditError(DIV_IN_ITEM, 'no-legal-placement');
    return false;
  };
  // (At the top level a break's tail may be a block's mark typed on the next line, as a heading's `## `.)
  if (linePrefix !== '') {
    // A lone fence line has no line after it that the container could be read from: the old form.
    if (tails.length === 0) return false;
    if (tails.some((tail) => tail !== container)) return bail();
    if (continuationPrefix(container) !== container) return bail();
    // In a list item the closer alone on its line inside the item is an HTML block after the div's
    // text, which a tight item reads with a line break that the view lacks (#1234). Two forms read
    // alike. Where the last line break before the fence is blank, the div is a block of its own in
    // an item that is loose in every state: all the typed text before the fence goes into the
    // insertion with it (no `split`, so no state has the div glued to the text before it), and the
    // closer stands in the item. Otherwise the closer stands at the prefix of the list's parent,
    // outside the item, as a quote's closer stands at the quote's prefix, which reads alike where
    // the item is the last block of its list; anywhere else the list is replaced (the widening).
    if (inList) {
      const at = closerInList(tokens.slice(0, first), linePrefix, where);
      if (at.whole) {
        rest = tokens.slice(0);
        first = 0;
      }
      closer = at.closer;
    }
    // A typed line that is not the container's would end the div there.
    if (
      rest.some(
        (token) => 'brk' in token && token.prefix !== container && token.prefix !== linePrefix,
      )
    ) {
      return bail();
    }
  } else if (rest.some((token) => 'brk' in token && token.prefix !== '')) return false;
  const text = rest.map((token) => ('text' in token ? token.text : token.brk)).join('');
  // The break after the last line is the one that the closer stands behind (format §3.3).
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const done = /\n[ \t>]*$/.test(text) && (linePrefix === '' ? /\n$/.test(text) : true);
  tokens.splice(first, rest.length, { text: done ? text : text + eol + closer, fence: true });
  return true;
}

/**
 * Where the closer of a div typed in a list item stands (format §9.4, #1234). In a list item the
 * closer alone on its line inside the item is an HTML block after the div's text, which a tight
 * item reads with a line break that the view lacks. Two forms read alike. Where the last line break
 * before the fence is blank (`lead` is the typed text before it), the div is a block of its own in
 * an item that is loose in every state: all the typed text before the fence goes into the insertion
 * with it (`whole`: no `split`, so no state has the div glued to the text before it), and the closer
 * stands in the item, at its own prefix, which in a quote is more than the quote's. Otherwise the
 * closer stands at the prefix of the list's parent, outside the item, as a quote's closer stands at
 * the quote's prefix, which reads alike where the item is the last block of its list; anywhere else
 * the list is replaced (the widening, which the refusal is the signal of).
 *
 * @throws EditError when more of the list follows the item.
 */
function closerInList(
  lead: readonly Token[],
  linePrefix: string,
  where: TypedAt,
): { closer: string; whole: boolean } {
  const lastBreak = lead.at(-1);
  if (lastBreak && 'brk' in lastBreak && BLANK_IN_BREAK.test(lastBreak.brk)) {
    return { closer: continuationPrefix(linePrefix), whole: true };
  }
  // The prefix of the outermost list's parent: the quote markers before its lists, or none.
  const parent = /^(?:[ \t]*>[ ]?)*/.exec(linePrefix)?.[0] ?? '';
  // A blank line with fewer of the parent's quote markers ends the quote, and the list in it,
  // whatever follows (#1300).
  const depth = (line: string) => line.split('>').length;
  const following = where.following;
  if (
    following !== undefined &&
    following.startsWith(parent) &&
    !(where.between ?? []).some((line) => depth(line) < depth(parent)) &&
    /^(?:[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t])/.test(following.slice(parent.length))
  ) {
    throw new EditError(DIV_IN_ITEM, 'no-legal-placement');
  }
  return { closer: parent, whole: false };
}

/** What the tokens write: breaks before the last text are in the insertion, those after it behind. */
function typingOf(tokens: readonly Token[]): Typing {
  const lastText = tokens.findLastIndex((token) => 'text' in token);
  const part = (token: Token) =>
    'text' in token
      ? token.text
      : SPLIT + String.fromCharCode(LENGTH + token.brk.length) + token.brk;
  const last = tokens[lastText];
  return {
    inner: tokens
      .slice(0, lastText + 1)
      .map(part)
      .join(''),
    trail: tokens
      .slice(lastText + 1)
      .map(part)
      .join(''),
    ...(last && 'fence' in last && last.fence ? { fenced: true } : {}),
  };
}

/**
 * The breaks between two lines of typed text, written as text of the change, not as splits: the
 * one insertion holds them, and rejecting it takes them with it (#1964). The breaks before the
 * first text and after the last stay splits. True when a break was changed.
 */
function innerBreaks(tokens: Token[]): boolean {
  let changed = false;
  for (let i = 1; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    if (token && 'brk' in token && 'text' in tokens[i - 1]! && 'text' in tokens[i + 1]!) {
      tokens[i] = { text: token.brk };
      changed = true;
    }
  }
  return changed;
}

/**
 * The hard breaks of typed text (a backslash, or two spaces or more, before the line break), from
 * the change's start up to its first line break that is no hard break, where the change ends in
 * text: written as text of the change, not as splits (#2478). Text typed between them is passed
 * over, so a hard break after typed text is made text too. A hard break leaves the line in its paragraph, so the
 * change holds it as it holds the line's text. True when a break was changed.
 */
function hardBreaksAsText(tokens: Token[]): boolean {
  const last = tokens.at(-1);
  if (!last || !('text' in last) || last.text === '') return false;
  let changed = false;
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i]!;
    if (!('brk' in token)) continue;
    if (!/^(?:\\| {2,})\r?\n[ \t>]*$/.test(token.brk)) return changed;
    tokens[i] = { text: token.brk };
    changed = true;
  }
  return changed;
}

/** A line of a table: pipes, after the prefix of its container. */
const TABLE_LINE = /^[ \t]*(?:>[ \t]*)*\|/;

/**
 * Where the text typed has the rows of a table, one line after another (the table is a block of its
 * own, or in an item or a quote), the breaks between its rows are text of the change, not splits: a
 * row that ends in a marker is no delimiter row, so the file read as it is, every change pending,
 * would show the table as a paragraph (#1279). The breaks before the first row and after the last stay
 * splits. True when a break was changed.
 */
function tableRowBreaks(tokens: Token[]): boolean {
  let changed = false;
  for (let i = 1; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    const before = tokens[i - 1];
    const after = tokens[i + 1];
    if (
      token &&
      'brk' in token &&
      before &&
      'text' in before &&
      after &&
      'text' in after &&
      TABLE_LINE.test(before.text.slice(before.text.lastIndexOf('\n') + 1)) &&
      TABLE_LINE.test(after.text)
    ) {
      tokens[i] = { text: token.brk };
      changed = true;
    }
  }
  return changed;
}

/**
 * The spaces that end the line before `position`, as the text shows them (the markers between them
 * and in front of `position` are not seen), and whether they stand together in the file, right
 * behind one another and right in front of `position`, with no marker among or after them.
 */
function spacesBefore(plan: Plan, position: number): { spaces: number; together: boolean } {
  let spaces = 0;
  let together = true;
  let p = position;
  while (spaces < 64) {
    const q = stepLeft(plan.text, plan.markers, p);
    if (q >= p || plan.text[q] !== ' ') break;
    if (q + 1 !== p) together = false;
    spaces++;
    p = q;
  }
  return { spaces, together };
}

/** Why two spaces at a line's end are refused when the next line starts with something that the
 * change can't take in: it would have to go on past the line break (format §3.1, 6). */
const HARD_BREAK_SYNTAX = "Two spaces at the end of this line can't be tracked here.";
const HARD_BREAK_NEXT_LINE =
  "Two spaces at the end of this line can't be tracked beside another person's change on the next line.";

/** Why a change on the blank line under a line that ends in two spaces is refused when another
 * change stands between them and the end of the line: what is typed there goes on the paragraph,
 * which makes the spaces a hard break, and no change may stand between them and the line end. */
const HARD_BREAK_SEPARATED =
  "Text typed here can't be tracked beside the change at the end of the line above.";

/**
 * A change that touches a break takes all of it, with the prefix of the next block: a deletion
 * never leaves a bullet or a `#` behind a marker, and a join takes the break and the prefix of the
 * second block (format §3.4). A point inside a break moves to its start. A change that starts in
 * front of the prefix of a block, or in it, and goes on past it, changes the text after the prefix,
 * and the prefix stays: the block keeps its type.
 *
 * A change that is inside the prefix of a block, such as a number that is replaced by the next one,
 * does not touch the line break in front of it; the marker can't stand in the prefix, so the change
 * is widened to the start of the break and to the end of the prefix, and the text that comes into it
 * is typed again on either side: `lead` before what is typed, `kept` after.
 *
 * So is a change that replaces text inside a blank line of the break, as the `>` of the blank line
 * between two paragraphs of a quote does when a space is typed after it (#358): it takes no line
 * break away, and the marker can't stand on that line, so it is widened to the whole break and the
 * prefix of the block after it, and what stays of the break is typed again on either side, as text:
 * `lead` before what is typed, `tail` after. Its line breaks are not new, so `tail`, which holds
 * them, is not typed as breaks; `kept`, the rest of a prefix, never holds one. A deletion there is
 * not this: it takes the break, or is `blankLineCut`'s, or, in the shapes that rule does not know,
 * is written as a join (#447).
 *
 * The break after the text of a setext heading holds its underline (`breakLength`), but a change
 * that starts inside the underline or behind it, and does not take all of it, does not touch the
 * heading's own text: it starts behind the underline, where no marker may stand, and is refused. A
 * replacement that takes all of the underline is the rule above, with the underline typed again.
 */
function coverBreaks(
  plan: Plan,
  from: number,
  to: number,
  typed = '',
): Range & { kept: string; lead: string; tail: string; retype: boolean } {
  let kept = '';
  let lead = '';
  let tail = '';
  let retype = false;
  // The first line of the file has no break in front of it.
  const first = from < to ? prefixEnd(plan, from) : undefined;
  if (first !== undefined && to > first) from = first;
  for (const found of breaksOfBody(plan, from, to)) {
    const prefix = lineStart(plan.text, found.end);
    if (from === to) {
      // Text typed in the prefix of a block goes after it. Text typed in the blank lines between
      // two blocks stays where it is: it is a block of its own (format §3.4).
      // Words typed at the start of a line whose prefix is only white space, the indent of an
      // item's line, go after it too, as after a split: the line after a break that a substitution
      // holds (#438). Not a bullet or a heading, which is typed in front of the prefix.
      const indent =
        prefix === from &&
        /^[ \t]+$/.test(plan.text.slice(prefix, found.end)) &&
        /^[\p{L}\p{M}\p{Extended_Pictographic}:]/u.test(typed);
      if ((prefix < from || indent) && from < found.end) {
        from = found.end;
        to = from;
      }
    } else if (found.end > from && found.start < to) {
      // A range that takes a setext underline whole, with the line break in front of it, and ends
      // where the underline does, takes the break after it no further: the blank lines that follow
      // stay, as they keep the text above and the block below apart, and the text above is a
      // paragraph without its underline (#441). The marker of the deletion stands after text, on
      // the line above (not at the start of one: a range that starts a line, as the second line of
      // a heading does, is written as before), and what is above is words, not another block's
      // line (a comment, a fence, a definition, a rule, front matter).
      const underEnd = from <= found.start ? underlineOfBreak(plan.text, found.start) : undefined;
      // (A replacement from the line above, clamped at the end of the body in front of the spaces
      // that end the underline, is the same range: the spaces are the text's end, #2427. Only where
      // the typed text ends on the retyped underline's line: past it, its breaks would be splits
      // inside the replacement, and the one after the underline would end the heading. Where the
      // write then reads otherwise, it is written wide, as before: `trackedEdits`.)
      if (
        !underlineClampOff &&
        typed !== '' &&
        !/(?:^|\n)[ \t>]*(?:=+|-+)[ \t]*\r?\n/.test(typed) &&
        underEnd !== undefined &&
        to < underEnd &&
        to === bodyEnd(plan) &&
        /^[ \t]*$/.test(plan.text.slice(to, underEnd)) &&
        from > lineStart(plan.text, from) &&
        textLike(plan.text.slice(lineStart(plan.text, found.start), found.start))
      ) {
        to = underEnd;
        underlineClampUsed = true;
      }
      if (
        underEnd !== undefined &&
        to === underEnd &&
        underEnd < found.end &&
        from > lineStart(plan.text, from) &&
        textLike(plan.text.slice(lineStart(plan.text, found.start), found.start))
      ) {
        continue;
      }
      // From the very start of a line with a prefix, past the prefix, is a change of the block's
      // text, and does not touch the break in front of it.
      const insidePrefix = from >= prefix && prefix < found.end;
      // Not when the break is the author's own split's: the split branch below cancels it, and
      // the break must not go with it.
      const own = () => splitUnits(plan).some((u) => u.own && u.marker.to === found.start);
      if (insidePrefix && to <= found.end && from > found.start && !own()) {
        // Inside the prefix: the line break stays, and so do the rest of the prefix on either side.
        lead = visibleText(plan.text, plan.markers, found.start, from);
        kept = visibleText(plan.text, plan.markers, to, found.end);
        from = found.start;
        to = found.end;
        continue;
      }
      // Inside the prefix after the author's own split, an item's marker that Enter typed: it is
      // her own new text, so the split is cancelled with its break, and the break is typed again
      // with what replaces the marker, its line breaks as new splits (#2367). Moved past the
      // prefix, the change would leave the marker it replaces in place.
      // Not white space alone, which turns the item into code or a blank line, refused as before.
      if (insidePrefix && to <= found.end && from > found.start && from < to && /\S/.test(typed)) {
        lead = visibleText(plan.text, plan.markers, found.start, from);
        tail = visibleText(plan.text, plan.markers, to, found.end);
        retype = true;
        from = found.start;
        to = found.end;
        continue;
      }
      // A range that starts inside the underline of a setext heading that the break holds, or
      // behind it, and does not take all of it, starts behind it: the underline is the heading's
      // own, and a deletion that took it would leave a paragraph (#372). No marker may stand
      // there, so the change is refused.
      const under =
        from > found.start && from < prefix ? underlineOfBreak(plan.text, found.start) : undefined;
      const partly = under !== undefined && !(from <= lineStart(plan.text, under) && to >= under);
      // Replaced text inside one line of the break between its first line break and the line of the
      // next block, with no line break in the range: the break stays, all of it, with what is typed
      // in it. (A deletion there is another rule: `blankLineCut`, or it takes the break.)
      if (
        (typed !== '' || deletedInBlank(plan, from, to)) &&
        !partly &&
        from > found.start &&
        lineStart(plan.text, from) < prefix &&
        to <= lineEnd(plan.text, from)
      ) {
        lead = visibleText(plan.text, plan.markers, found.start, from);
        tail = visibleText(plan.text, plan.markers, to, found.end);
        // The break of the author's own split is her own insertion: the split is cancelled with
        // its break, and what stays of it is typed again with what is typed, its line breaks as
        // new splits, not as raw line breaks in an insertion (#419).
        retype = own();
        // Two spaces or more at the end of the line above are a hard break once the line under it
        // goes on the paragraph (what is typed is not blank): in front of the opener, and not in the
        // text that is typed again, they would no longer end their line for a reader that does not
        // know the markers. They go into the change, where they stand right in front of the break;
        // where another change stands between them and it, the change is refused.
        const { spaces, together } = spacesBefore(plan, found.start);
        const next = (lead + typed + tail).split(/\r?\n/)[1] ?? '';
        let begin = found.start;
        if (spaces >= 2 && /[^ \t>]/.test(next)) {
          if (!together) throw new EditError(HARD_BREAK_SEPARATED, 'no-legal-placement');
          begin = found.start - spaces;
          lead = ' '.repeat(spaces) + lead;
        }
        from = begin;
        to = found.end;
        continue;
      }
      if (from > found.start && (from > prefix || (insidePrefix && to > found.end))) {
        from = found.end;
      } else {
        from = under !== undefined && partly ? under : Math.min(from, found.start);
      }
      // The rest of a prefix that the range ends in is written again after what replaces it.
      if (to > prefix && to < found.end) kept = plan.text.slice(to, found.end);
      to = Math.max(to, found.end);
    }
  }
  return { from, to, kept, lead, tail, retype };
}

/**
 * Whether `from` to `to` is white space and quote markers inside one blank line of a quote, in the
 * break between two blocks, where `blankLineCut` has no rule: the indentation in front of the
 * markers, or a line of the break of a split. Such a deletion takes no line break away, and is
 * written as a substitution that keeps the break, as the replaced text of #358 is (#447).
 */
function deletedInBlank(plan: Plan, from: number, to: number): boolean {
  const { text } = plan;
  if (from >= to || !/^[ \t>]+$/.test(text.slice(from, to))) return false;
  const line = text.slice(lineStart(text, from), lineEnd(text, from));
  if (to > lineEnd(text, from) || !/^[ \t>]*$/.test(line) || !line.includes('>')) return false;
  const read = blockQuoteAt(text, lineStart(text, from));
  return read !== undefined;
}

/**
 * Where the text of a block starts, when `position` is in front of its prefix (`- `, `> `, `## `),
 * at the start of its line, or in the prefix: after it. Undefined for any other position.
 */
function prefixEnd(plan: Plan, position: number): number | undefined {
  const { text } = plan;
  const found = breaksOfBody(plan, position, position).find(
    (b) => lineStart(text, b.end) <= position && position < b.end,
  );
  if (found) return found.end;
  // The first line of the body has no break in front of it: of the file, or after front matter.
  const start = plan.bodyStart;
  if (lineStart(text, position) === start) {
    const end = start + breakLength('', `\n${text.slice(start, start + 4096)}`, false) - 1;
    if (position < end) return end;
  }
  return undefined;
}

/** Where the text of the body ends: before the ledger and the line breaks that end the text. */
function bodyEnd(plan: Plan): number {
  let end = plan.parsed.ledgerRange?.from ?? plan.text.length;
  while (end > 0 && /\s/.test(plan.text[end - 1] ?? '')) end--;
  return end;
}

/** Where the body's text ends as CommonMark reads it: before the ledger, and before the spaces,
 * tabs and line breaks in front of it. Other white space, a no-break space or a form feed, is
 * text. */
function textEnd(plan: Plan): number {
  let end = plan.parsed.ledgerRange?.from ?? plan.text.length;
  while (end > 0 && /[ \t\r\n]/.test(plan.text[end - 1] ?? '')) end--;
  return end;
}

/**
 * The breaks between lines of the body, near `from` to `to`: not the one in front of the ledger.
 * The body after front matter is read as a file of its own (format §3.8): no change takes the line
 * break that ends the closing line, and the blank lines after it are the body's leading ones.
 */
function breaksOfBody(plan: Plan, from: number, to: number) {
  const end = bodyEnd(plan);
  return breaksBetween(plan.text, from, to, plan.markers, plan.bodyStart).filter(
    (found) => found.start < end,
  );
}

/**
 * Where the line that holds `position` starts, as the text shows it: a line break inside the
 * carrier of an opener (`- <!--ins k3x9-->⏎  text`) is no line break, and the line starts where the
 * line that holds the opener does.
 */
function visualLineStart(plan: Plan, position: number): number {
  let line = lineStart(plan.text, position);
  for (let step = 0; step <= plan.markers.length; step++) {
    const inside = plan.markers.find((m) => m.from < line && line < m.to);
    if (!inside) break;
    line = lineStart(plan.text, inside.from);
  }
  return line;
}

/** A prefix with its numbers taken out, to tell whether two blocks are items of the same list. */
const shape = (prefix: string): string => prefix.replace(/\d+/g, '#');

/** The list marker that ends a container prefix, as an item's first line has it (a task item's
 * box after the marker is no part of it). */
const LIST_MARKER_END = /(?<=^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/;

/** A thematic break (CommonMark §4.1), which outranks a list item on its line: `* ***`, `- ---`. */
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/**
 * Whether the deletion of an item's first block may bring the item's next block up to its marker
 * (`coverBlocks`, #1510), and whether a write used that form: `editsWidening` writes a change
 * again without it where no fine form of it is written.
 */
let ownNextForm = { allowed: true, used: false };

/**
 * Whether the line breaks between the lines of a typed text are written as text of the insertion,
 * not as splits: `editsWidening` writes a change again so where two splits that it makes would leave
 * a break that reads otherwise in some order of decisions (#1964, format §3.4).
 */
let breaksAsText = false;
/** Whether a write with `breaksAsText` made the breaks between typed lines text (`innerBreaks`),
 * which the whole file is read again for; hard breaks alone in one paragraph (`hardBreaksAsText`)
 * are read in their paragraph. */
let breaksAsTextLines = false;

/** The refusals of `checkBreaks` where both splits of the pair are new, made by the edit itself. */
const ownBreaksDepend = new WeakSet<EditError>();

/**
 * The form the deletion of whole blocks is written in (`coverBlocks`): `first`, as the rules there
 * say; `front`, the break in front of the blocks taken in place of the one after them; `inside`, the
 * opener after the part of the blocks' prefix that the block after shares. `offered` is whether a
 * write could have taken another form than the first: `editsWidening` writes a change again in the
 * next one where the file reads otherwise than its newest view.
 */
let deletedForm: { form: 'first' | 'front' | 'inside'; offered: boolean } = {
  form: 'first',
  offered: false,
};

/** A line that starts inside a container: indented, or with a quote's or a list's marker (or with
 * a marker, which hides what it starts with). */
const STARTS_IN_CONTAINER = /^(?:[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t]|<!--)/;

/** Whether `line`, past the quote markers, is indented four columns or more past the white space
 * that `lead` has past its own: indented code in the container `lead` starts (#1943). */
function indentedPast(lead: string, line: string): boolean {
  const past = (text: string) => text.replace(/^(?:[ \t]*>[ \t]?)*/, '');
  const columns = (text: string) => {
    let n = 0;
    for (const char of text) {
      if (char === ' ') n++;
      else if (char === '\t') n += 4 - (n % 4);
      else break;
    }
    return n;
  };
  const own = past(lead);
  return /\S/.test(line) && columns(past(line)) >= own.replace(/\S[^]*$/, '').length + 4;
}

/** The start of the first line of the block that ends at the break starting at `end`. */
function firstLineBefore(
  plan: Plan,
  blocks: readonly { start: number; end: number }[],
  end: number,
) {
  const { text } = plan;
  const prior = blocks.findLast((found) => found.end <= end);
  let line = prior ? lineStart(text, prior.end) : plan.bodyStart;
  // The blank lines at the start of the body are no line of the block.
  while (!prior && line < end && /^[ \t]*\r?\n/.test(text.slice(line, line + 200))) {
    line = nextLineStart(text, lineEnd(text, line));
  }
  return text.slice(line, line + 12);
}

/** What a block's first line has in front of its text: a container prefix, then the `#`s of a
 * heading. */
const BLOCK_LEAD =
  /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*(?:[ \t]*\[[ xX]\](?=[ \t]))?[ \t]*(?:#{1,6}[ \t]+)?$/;

/** Whether the last line of `text` is a line break and nothing but the prefix of a block after it
 * (`> `, `6. `, `## `): a marker that follows it starts the line of the block. */
function endsInPrefix(text: string): boolean {
  const lineBreak = text.lastIndexOf('\n');
  return lineBreak !== -1 && BLOCK_LEAD.test(text.slice(lineBreak + 1));
}

/** A range to delete, and the position whose surroundings decide where its marker may go, when that
 * is not the start of the range: the start of a deleted prefix is no place for a marker, but the
 * text of the block that it belongs to is. */
interface Cover extends Range {
  at?: number;
}

/**
 * Whether another person's insertion or replacement, on one line, has text inside `from`..`to`,
 * past its first character (#2401). Its markers stay where they are, in the text of the block, so the deletion
 * around them is written in pieces on the block's lines and not as deleted blocks, whose openers
 * each take a line of their own and part the block in some order of deciding.
 */
function othersTextWithin(plan: Plan, from: number, to: number): boolean {
  const me = plan.ctx.author.handle;
  return plan.markers.some(
    (m) =>
      m.role === 'open' &&
      m.from > from &&
      m.to < to &&
      (m.mark?.kind === 'ins' || m.mark?.kind === 'sub') &&
      m.mark.entry.by !== me &&
      // Within a line: a mark that holds a line break (a split's, a block's) is written as before.
      m.mark.segments.every(
        (segment) =>
          !/[\r\n]/.test(plan.text.slice(segment.open.from, (segment.close ?? segment.open).to)),
      ),
  );
}

/**
 * Whether a range at the top level that is written in pieces would leave a prefix that joins two
 * blocks (#2532): the range starts after a heading's `#`s and reaches the line of a block under
 * it, whose text then follows them, or it ends at or in a container's prefix (`inPrefix`), which
 * the pieces take, and the block's text joins the one above.
 */
function leavesPrefix(plan: Plan, from: number, to: number): boolean {
  if (inPrefix(plan, to)) return true;
  const start = prefixEnd(plan, from) ?? from;
  const head = visibleText(plan.text, plan.markers, visualLineStart(plan, start), start);
  if (!/^#{1,6}[ \t]+$/.test(head)) return false;
  const line = visualLineStart(plan, to);
  return line > start && visibleText(plan.text, plan.markers, line, to).trim() === '';
}

/**
 * The deleted blocks (`coverBlocks`) where the pieces would leave a prefix that joins two blocks
 * (`leavesPrefix`, #2532), noted in `prefixWritten`: the write is kept only where each new mark can
 * be accepted and rejected alone, before and after any one decision of another person's mark
 * (`prefixChecked`); else the pieces, as the Epic wrote it (the review of #2555).
 */
function prefixCover(plan: Plan, from: number, to: number): Cover | undefined {
  const cover = coverBlocks(plan, from, to) ?? firstPrefix(plan, from, to);
  if (cover) prefixWritten.used = true;
  return cover;
}

/**
 * Where the blocks of `prefixCover` can't be decided: the pieces, as the Epic wrote them, where they
 * read as Track Changes off does; else refused, so that the edit is widened (§3.12), its old text
 * holding the other person's marks (`prefixChecked`).
 */
function prefixPieces(plan: Plan, from: number, to: number): undefined {
  if (prefixWritten.mode !== 'wide') return undefined;
  const failed = plan.parsed.marks.find((mark) => mark.id === undecidedBy.id);
  const theirs =
    failed ??
    plan.markers.find(
      (m) =>
        m.role === 'open' &&
        m.from > from &&
        m.to < to &&
        m.mark !== undefined &&
        m.mark.kind !== 'cmt' &&
        m.mark.kind !== 'hl' &&
        m.mark.entry.by !== plan.ctx.author.handle,
    )?.mark;
  const named = theirs ? nameOf(plan.parsed, theirs, plan.ctx.author) : "another person's change";
  throw new EditError(
    `This deletion can't be tracked without joining the blocks after it to the text above, around ${named}.`,
    'no-legal-placement',
  );
}

/** Whether a write took the blocks for `leavesPrefix` (`prefixCover`), and whether it may. */
const prefixWritten: { used: boolean; mode: 'blocks' | 'pieces' | 'wide' } = {
  used: false,
  mode: 'blocks',
};

/**
 * `run` (the edits written in `text`; `first` for the run that draws the ids, the others draw them
 * again), where it took the blocks of `prefixCover` (#2532), kept only where each new mark can be
 * accepted and rejected alone, before and after one decision of another person's mark (the review of
 * #2555: else accepting the author's deletion is refused while another person's substitution in the
 * heading is pending, "a marker would start a line"). Else made again in pieces, as before, where
 * the newest view reads as Track Changes off makes the edit; else widened (§3.12).
 *
 * In a long file the form is chosen on the blocks around the edits (`excerptOf`), a file of their
 * own, and the file is written once, in that form: the checks decide and read only those blocks (the
 * review of #2555, round 2: they read the whole file for each decision).
 */
function prefixChecked(
  text: string,
  edits: readonly TextChange[],
  author: string,
  run: (text: string, edits: readonly TextChange[], first: boolean) => TrackedEdits,
): TrackedEdits {
  const was = { ...prefixWritten };
  const wasUndecided = undecidedBy.id;
  undecidedBy.id = undefined;
  let first = true;
  const once = (mode: 'blocks' | 'pieces' | 'wide', on: string, these: readonly TextChange[]) => {
    prefixWritten.mode = mode;
    prefixWritten.used = false;
    const made = first;
    first = false;
    return run(on, these, made);
  };
  /** The form `once` takes in `on`: undefined where the blocks aren't asked for at all. */
  const formIn = (on: string, these: readonly TextChange[]) => {
    let written: TrackedEdits | undefined;
    try {
      written = once('blocks', on, these);
    } catch (error) {
      if (!(error instanceof EditError) || !prefixWritten.used) throw error;
    }
    if (!prefixWritten.used) return { mode: undefined, written };
    if (written && eachDecidable(on, written, author)) return { mode: 'blocks' as const, written };
    const pieces = once('pieces', on, these);
    return readsAsOff(on, these, pieces)
      ? { mode: 'pieces' as const, written: pieces }
      : { mode: 'wide' as const, written: undefined };
  };
  try {
    // Only a deletion across a line break over a mark can take the blocks (`leavesPrefix`).
    const across = edits.some(
      (edit) =>
        edit.insert === '' &&
        edit.from < edit.to &&
        text.indexOf('<!--', edit.from) !== -1 &&
        text.indexOf('<!--', edit.from) < edit.to &&
        text.slice(edit.from, edit.to).includes('\n'),
    );
    const part = across ? excerptOf(text, parse(text), edits) : undefined;
    if (part) {
      const local = edits.map((edit) => ({
        ...edit,
        from: part.toExcerpt(edit.from),
        to: part.toExcerpt(edit.to),
      }));
      let chosen: { mode: 'blocks' | 'pieces' | 'wide' | undefined } | undefined;
      try {
        chosen = formIn(part.text, local);
      } catch (error) {
        // Refused in the excerpt: the file is read whole, below.
        if (!(error instanceof EditError)) throw error;
      }
      // Written once in the file, in the form the blocks around the edits take.
      if (chosen) return once(chosen.mode ?? 'blocks', text, edits);
    }
    const { mode, written } = formIn(text, edits);
    if (mode === 'wide') return once('wide', text, edits);
    if (written) return written;
    return once('blocks', text, edits);
  } finally {
    Object.assign(prefixWritten, was);
    undecidedBy.id = wasUndecided;
  }
}

/**
 * Whether `written`'s newest view reads as Track Changes off's for `edits`, or as the same deletion
 * taken from the start of its first line, the blocks deleted as blocks (§3.4), as Markdown reads
 * them (one edit; else true).
 */
function readsAsOff(text: string, edits: readonly TextChange[], written: TrackedEdits): boolean {
  const edit = edits[0];
  if (edits.length !== 1 || !edit) return true;
  // As Markdown reads them: blank lines and the line breaks of the file don't count.
  const view = (changes: readonly TextChange[]) =>
    readHtmlExactly(newestView(applyChanges(text, changes)).text);
  const made = view(written.changes);
  const lineStart = text.lastIndexOf('\n', edit.from - 1) + 1;
  for (const one of [edit, { ...edit, from: lineStart }]) {
    try {
      if (made === view(untrackedEdit(text, one))) return true;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      if (one === edit) return true;
    }
  }
  return false;
}

/**
 * Whether each new mark of `written` can be accepted and rejected alone, as written and after any
 * one decision of another person's mark in the span the changes cover: their marks elsewhere are
 * not tried, so the trials are a few decisions for the marks of the blocks the edit touches, not
 * one for each mark in the file.
 */
function eachDecidable(text: string, written: TrackedEdits, author: string): boolean {
  const file = applyChanges(text, written.changes);
  const ids = new Set(written.markIds);
  const parsed = parse(file);
  const mine = parsed.marks.filter((mark) => ids.has(mark.id));
  if (mine.length === 0) return true;
  let low = Infinity;
  let high = -Infinity;
  for (const mark of mine) {
    for (const one of mark.segments) {
      low = Math.min(low, one.open.from);
      high = Math.max(high, (one.close ?? one.open).to);
    }
  }
  const states = [file];
  /** The other person's mark decided in each state; none as written. */
  const sources: (string | undefined)[] = [undefined];
  for (const mark of parsed.marks) {
    if (ids.has(mark.id) || mark.entry.by === author || mark.kind === 'cmt' || mark.kind === 'hl') {
      continue;
    }
    const near = mark.segments.some(
      (one) => one.open.from < high && (one.close ?? one.open).to > low,
    );
    if (!near) continue;
    for (const decide of [accept, reject]) {
      try {
        states.push(applyChanges(file, decide(file, mark.id)));
        sources.push(mark.id);
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
  }
  /** Whether each new mark present in `state` can be accepted and rejected alone there. */
  const decidable = (state: string) => {
    const present = new Set(parse(state).marks.map((mark) => mark.id));
    for (const id of ids) {
      if (!present.has(id)) continue;
      for (const decide of [accept, reject]) {
        try {
          decide(state, id);
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          return false;
        }
      }
    }
    return true;
  };
  for (const [index, state] of states.entries()) {
    if (decidable(state)) continue;
    // The other person's mark the form fails on, for the words of the refusal: the one decided in
    // this state, or, as written, the first whose decision lets the author's marks be decided.
    undecidedBy.id =
      sources[index] ??
      sources.find((id, at) => id !== undefined && decidable(states[at]!)) ??
      undefined;
    return false;
  }
  return true;
}

/** The other person's mark that the blocks form of #2532 couldn't be decided around
 * (`eachDecidable`), for the refusal's words. */
const undecidedBy: { id: string | undefined } = { id: undefined };

/** Whether `at` is at the start of a line in a container, or in its prefix (a quote's `>`, an
 * item's marker), with no text of the line in front of it: a range that ends there leaves the line's
 * prefix, which a range that touches the break in front of it takes. */
function inPrefix(plan: Plan, at: number): boolean {
  const PREFIX = /^[ \t]*(?:>|[-*+](?=[ \t\r]|$)|\d{1,9}[.)](?=[ \t\r]|$))/;
  const line = visualLineStart(plan, at);
  const front = visibleText(plan.text, plan.markers, line, at);
  if (front.trim() === '') {
    const end = plan.text.indexOf('\n', at);
    return PREFIX.test(
      visibleText(plan.text, plan.markers, at, end === -1 ? plan.text.length : end),
    );
  }
  // Each marker followed by white space or the end of the front: a quote's `>`s and items' markers,
  // never the dashes of a setext underline or a rule (`--` of `---`).
  return /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]*)+$/.test(front);
}

/** Whether the text at `from` is in no container: nothing but a heading's `#`s in front of it. */
function atTopLevel(plan: Plan, from: number): boolean {
  const start = prefixEnd(plan, from) ?? from;
  const line = visualLineStart(plan, start);
  return /^(?:#{1,6}[ \t]+)?$/.test(visibleText(plan.text, plan.markers, line, start));
}

/**
 * The deletion of all the text of blocks that hold another person's text (`othersTextWithin`), with
 * the break in front of them and the first one's prefix, not the break after: `Before.<!--del ab12
 * ⏎⏎The --><!--ins k3x9-->…`. The markers stay on the line of the text in front, as at the end of
 * the text, and no opener takes a line of its own. All the text of the body is deleted as blocks
 * (`coverBlocks`). Undefined where the range is not that, or no block is in front, or the break in
 * front holds a setext underline: the deletion is then written on the block's lines, or widened
 * (format §3.12), at the top level, and as deleted blocks in a container.
 */
function frontCover(plan: Plan, from: number, to: number): Cover | undefined {
  const { text } = plan;
  const cover = coverBlocks(plan, from, to);
  if (!cover) return undefined;
  const blocks = breaksOfBody(plan, 0, text.length).filter((found) => found.block);
  const start = prefixEnd(plan, from) ?? from;
  const before = blocks.findLast((found) => found.end <= start);
  // All the text of the body: nothing is left for an opener to part.
  if (!before && visibleText(text, plan.markers, cover.to, bodyEnd(plan)).trim() === '') {
    return cover;
  }
  if (!before || underlineOfBreak(text, before.start) !== undefined) return undefined;
  // Only the prefix of the first block's line comes between the break and its text.
  if (
    visibleText(text, plan.markers, before.end, start).trim() !== '' &&
    !/^[ \t>\-*+\d.)]*$/.test(text.slice(before.end, start))
  ) {
    return undefined;
  }
  // The markers go behind the last line in front, which must end in text that a marker may follow:
  // not a fence, a rule, a link reference definition, or an item or heading with no text (#2471).
  const line = text.slice(lineStart(text, before.start), before.start).replace(/\r$/, '');
  const bare = line.replace(/^(?:[ \t]*(?:>|[-*+](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))*[ \t]*/, '');
  if (
    bare === '' ||
    /^#{1,6}[ \t]*$/.test(bare) ||
    THEMATIC_BREAK.test(line) ||
    THEMATIC_BREAK.test(bare) ||
    FENCE_LIKE.test(bare) ||
    /^\[[^\]]+\]:/.test(bare)
  ) {
    return undefined;
  }
  // The break after the last block stays, where the range takes it, but not one that holds a setext
  // heading's underline: the deleted heading goes with it, or the block in front would take it.
  const trailing = blocks.find((found) => found.start < to && to <= found.end);
  const next = blocks.find((found) => found.start >= to - 1 && found.start <= to + 1);
  if (next && underlineOfBreak(text, next.start) !== undefined) return undefined;
  if (trailing && underlineOfBreak(text, trailing.start) !== undefined) return undefined;
  const end = trailing ? trailing.start : to;
  // The line in front, up to the end of the deletion: what `frontChecked` reads.
  const line0 = lineStart(text, before.start);
  frontWritten.from = frontWritten.used ? Math.min(frontWritten.from, line0) : line0;
  frontWritten.to = frontWritten.used ? Math.max(frontWritten.to, end) : end;
  frontWritten.used = true;
  return { from: before.start, to: end };
}

/** Whether a write took the front form (`frontCover`), and whether it may: a write that took it and
 * reads otherwise, or is refused, is made again without it (#2471). */
const frontWritten: { used: boolean; on: boolean; from: number; to: number } = {
  used: false,
  on: true,
  from: 0,
  to: 0,
};

/**
 * There are no empty blocks (format §3.4): a deletion of all the text of one or more blocks deletes
 * the blocks, with the break that follows the last one, or the break in front of the first one when
 * it is at the end of the text. The range may start in front of the prefix of the first block
 * (`- `, `> `, `## `), where the text of the block starts, and end anywhere in the break after the
 * last block, up to the start of the line of the block that follows. Returns undefined when the
 * range is not that.
 *
 * What the blocks around the deleted ones have for syntax is never touched. The deleted block has
 * its prefix deleted with it, so that the block that follows does not become a part of it
 * (`## Commands⏎⏎Requires` leaves `Requires`, not a heading), unless that block is the next item of
 * the same list or quote: then the prefix stays in front of the deletion and takes the place of
 * the prefix of the next item, which the deletion takes, because a marker can not stand between
 * two items (`- one`, `- two`, `- three` without `two` leaves `- one`, `- three`).
 *
 * The break after the text of a setext heading holds its underline (`breakLength`), which is the
 * heading's own, and no marker may stand behind it (#372). So the blocks at the end of the text,
 * under a heading, go without the break in front of them, as the only block of a text does (the
 * opener stands where the first of them was, and the blank lines above it stay: the deletion is
 * written as that block's alone, with no break at either end of its payload); a range that starts
 * behind the underline starts at the first of the blocks; and a deleted setext heading takes its
 * own underline, with the break after it.
 */
function coverBlocks(plan: Plan, from: number, to: number): Cover | undefined {
  const { text, markers } = plan;
  const breaks = breaksOfBody(plan, 0, text.length);
  const blocks = breaks.filter((found) => found.block);
  // A range that starts behind a setext heading's underline, in the blank lines under it, and goes
  // on into the block after them starts where that block does: the blank lines stay, as they do in
  // front of the first block of the body, and the underline is not the range's to take (#372).
  const through = breaks.find((found) => found.start < from && from < lineStart(text, found.end));
  if (through && to > through.end) {
    const under = underlineOfBreak(text, through.start);
    if (under !== undefined && under <= from) from = lineStart(text, through.end);
  }
  // The text of the first block starts after its prefix, where a range that starts in front of it,
  // or in it, starts too.
  const start = prefixEnd(plan, from) ?? from;
  const before = blocks.findLast((found) => found.end <= start);
  const firstAfter = blocks.find((found) => lineStart(text, found.end) >= to);
  // What stands in front of the text of the first block on its line: its prefix, with the `#`s of a
  // heading. Indentation that Markdown ignores is no text.
  const line = visualLineStart(plan, start);
  const lead = visibleText(text, markers, line, start);
  // The text starts a block when nothing but its prefix comes between it and the break before it,
  // which may be on the other side of the markers of other marks that start the block.
  const gap = visibleText(text, markers, before?.end ?? Math.min(plan.bodyStart, line), line);
  const starts = gap.trim() === '' && BLOCK_LEAD.test(lead);
  const ends = firstAfter
    ? visibleText(text, markers, to, Math.max(to, firstAfter.start)) === ''
    : visibleText(text, markers, to, bodyEnd(plan)).trim() === '';
  if (!starts || !ends) return undefined;
  const first = lead === '' ? start : line;
  const newlines = (a: number, b: number) => text.slice(a, b).split('\n').length - 1;
  // The break in front of the deleted blocks holds the underline of a setext heading above them
  // (`breakLength`), which is the heading's own: no marker may stand behind it, and a deletion that
  // took it would leave the heading's text a paragraph. That break stays, and does not go with the
  // blocks, as no break does in front of the first block of the body.
  const underlined = before !== undefined && underlineOfBreak(text, before.start) !== undefined;
  if (firstAfter) {
    // The blank lines that follow the first break are part of it: the block starts after them.
    let after = firstAfter;
    // Each block of the chain starts where the one before it ends, so it is no longer than the list.
    for (
      let next = blocks.find((b) => b.start === after.end), n = 0;
      next && n < blocks.length;
      n++
    ) {
      after = next;
      const end = after.end;
      next = blocks.find((b) => b.start === end);
    }
    const next = lineStart(text, after.end);
    const prefix = text.slice(next, after.end);
    const sibling = lead !== '' && CONTAINER_PREFIX.test(lead) && shape(lead) === shape(prefix);
    // The block after is the next block of the same item, under a blank line and indented to the
    // item's text: the item stays, and that block becomes its first, as the next item's text does
    // after a sibling's (#1510). Taking the item's marker with the deleted block would give that
    // block to the item above, or take it out of the list, and the marker's line between them, an
    // HTML block, would part it from the item above in the file only. Not where the block after,
    // up on the marker's line, would be a thematic break (`* ***`), which would leave the list;
    // nor after a heading's `#`s or a task item's box, which stay in front of the opener; nor for
    // a range that takes the item's marker too, which takes the item, as it did. Where no fine
    // form of it is written, the change is written without it (`editsWidening`).
    const marker = LIST_MARKER_END.exec(lead);
    const own = continuationPrefix(lead);
    if (
      ownNextForm.allowed &&
      marker &&
      from >= start &&
      CONTAINER_PREFIX.test(lead) &&
      newlines(after.start, next) >= 2 &&
      text.startsWith(own, next) &&
      !THEMATIC_BREAK.test(
        lead.slice(marker.index) +
          text.slice(next + own.length, lineEnd(text, next)).replace(/\r$/, ''),
      )
    ) {
      ownNextForm.used = true;
      return { from: start, to: next + own.length };
    }
    // The blocks around the deleted ones stay as far apart as the break that is left between them
    // keeps them. When the one after the deleted blocks is the stronger, it stays, and the one in
    // front of them goes: the last item of a list and a paragraph after it. The blank lines at the
    // start of the body are no break between blocks: the break after the deleted ones goes. Not
    // where the break in front of them holds an underline (above), nor where the break after them
    // does, because the deleted block is a setext heading: the deletion would end in front of its
    // underline, and leave it under the block in front, to make a heading of that.
    const keepsAfter =
      before &&
      !underlined &&
      underlineOfBreak(text, firstAfter.start) === undefined &&
      visibleText(text, markers, plan.bodyStart, before.start).trim() !== '' &&
      newlines(before.start, lineStart(text, before.end)) < newlines(firstAfter.start, next);
    if (keepsAfter) return { from: before.start, to: Math.max(firstAfter.start, start) };
    if (sibling) {
      // Indented code after the deleted blocks comes up under the block in front: after a list it
      // is the last item's text in the newest view, where the file, with the opener's line between
      // them, keeps it code (#1943). The break in front of the blocks is offered there too, as
      // below, and `editsWidening` takes it where the first form reads otherwise.
      if (before && indentedPast(lead, text.slice(next, lineEnd(text, next)))) {
        deletedForm.offered = true;
        if (
          deletedForm.form === 'front' &&
          !underlined &&
          underlineOfBreak(text, firstAfter.start) === undefined &&
          visibleText(text, markers, plan.bodyStart, before.start).trim() !== ''
        ) {
          return { from: before.start, to: Math.max(firstAfter.start, start) };
        }
      }
      return { from: start, to: after.end };
    }
    // The opener goes to the start of the blocks' line, and their prefix goes with them: its line,
    // an HTML block at the left edge, ends every quote and list item. Where the block in front and
    // the block after are in one (a loose item's last paragraph, with an item after it; a paragraph
    // of a quote, with a heading of the quote after it; a paragraph between two lists, which are
    // one without it), the file would read as two quotes or two lists, or the block after as no
    // part of the item, and its newest view otherwise. Two more forms are offered there, and
    // `editsWidening` takes the first that the file reads as its newest view: the break in front of
    // the blocks goes instead, as above, the opener at the end of the block in front; or the opener
    // stays on the blocks' line, after the part of their prefix that the block after has too,
    // inside the container the two share. The breaks that can't go are the ones above.
    if (
      before &&
      STARTS_IN_CONTAINER.test(text.slice(next, next + 12)) &&
      STARTS_IN_CONTAINER.test(firstLineBefore(plan, blocks, before.start))
    ) {
      deletedForm.offered = true;
      if (
        deletedForm.form === 'front' &&
        !underlined &&
        underlineOfBreak(text, firstAfter.start) === undefined &&
        visibleText(text, markers, plan.bodyStart, before.start).trim() !== ''
      ) {
        return { from: before.start, to: Math.max(firstAfter.start, start) };
      }
      if (deletedForm.form === 'inside') {
        // The white space and quote markers that start both lines.
        let shared = 0;
        while (
          line + shared < start &&
          /[ \t>]/.test(text[line + shared]!) &&
          text[line + shared] === text[next + shared]
        ) {
          shared++;
        }
        if (shared > 0) return { from: line + shared, to: next + shared, at: start };
      }
    }
    if (lead === '') return { from: first, to: next };
    return { from: first, to: next, at: start };
  }
  if (before && !underlined) return { from: before.start, to };
  return lead === '' ? { from: first, to } : { from: first, to, at: start };
}

/**
 * A deletion of the prefix of the first line of the body alone, a list marker or a quote's `>`
 * with the text after it staying (taking a longer list's or quote's first block out of it, #248):
 * the deleted prefix is the mark's text, and its opener stands where the prefix was, alone on the
 * line, for the text that stays is the block it starts, which the opener's line break and blank
 * line carry (format §3.3). Undefined for any other range.
 */
function firstPrefix(plan: Plan, from: number, to: number): Cover | undefined {
  const { text } = plan;
  // The first line of the body, or the first after the blank lines that follow front matter.
  const above = text.slice(plan.bodyStart, from);
  if (!/^(?:[ \t]*\r?\n)*$/.test(above) || prefixEnd(plan, from) !== to) return undefined;
  if (plan.markers.some((marker) => marker.to <= from)) return undefined;
  const line = text.slice(from, lineEnd(text, from));
  const prefix = text.slice(from, to);
  if (!FIRST_PREFIX.test(prefix) || line.length === prefix.length) return undefined;
  // A marker right after it (another mark's, which the deletion would join, or a comment's) would
  // stand at the start of the line, with the text after it on the line.
  if (plan.markers.some((marker) => marker.from === to || marker.from < to)) {
    throw new EditError(FIRST_PREFIX_MARK, 'no-legal-placement');
  }
  // The lines below it, up to the next blank line, as the file reads them and as the newest and the
  // original view do: an item that can't interrupt a paragraph (an ordered item that isn't numbered
  // 1, an empty one) or an underline would become a line of the text above it, or make a heading of
  // it. Where the three disagree about those lines (a pending deletion that empties an item reads
  // as text in the file and as an empty item in the view), nothing is written. Where a mark is on
  // them the item's reading is not the file's to rely on either, so only plain lines are let through.
  // From the first line of the body on: front matter above it is not a line of the item's block.
  const newest = newestView(text);
  const original = originalView(text);
  const reads = [
    below(text.slice(from)),
    below(newest.text.slice(newest.map.fromSource(from))),
    below(original.text.slice(original.map.fromSource(from))),
  ];
  const classes = reads.map((lines) => lines.map(lineClass));
  const agree = classes.every((one) => one.join(' ') === (classes[0] ?? []).join(' '));
  const all = classes.flat();
  // Where no line below is one of those in any reading, the lines that another person's pending
  // insertion or split adds or takes in some of them change nothing about how the rest reads (#291).
  const unlike = all.includes('unlike');
  // A deletion or substitution there can empty a line in some orders of decisions. A split's break is read with the prefix of the line it ends: without the marker the next line
  // has none, and rejecting the split would leave the line's indentation behind, so one in the
  // lines of the item is not let through where the readings of the lines below differ.
  const splits = plan.parsed.marks.some(
    (mark) =>
      (mark.kind === 'split' || mark.kind === 'del' || mark.kind === 'sub') &&
      mark.segments.some((segment) => inItemLines(text, from, segment.open.from)),
  );
  if (
    all.includes('rule') ||
    (!agree && splits) ||
    (unlike && (!agree || markedBelow(plan, from)))
  ) {
    throw new EditError(FIRST_PREFIX_BELOW, 'no-legal-placement');
  }
  return { from, to, at: to };
}

/** The first prefix of a body that is taken out of it: a marker, and a task item's box. */
const FIRST_PREFIX = /^[ \t]*(?:[-+*]|\d{1,9}[.)]|>)[ \t]*(?:\[[ xX]\][ \t]+)?$/;

/** Why a first prefix with another mark right after it can't be taken out. */
const FIRST_PREFIX_MARK =
  "Taking out this bullet can't be tracked while the line starts with a pending change.";

/** Why a first prefix can't be taken out over the lines below it. */
const FIRST_PREFIX_BELOW =
  "Taking out this bullet can't be tracked, because the lines under it would join its text.";

/** The lines of a view after its first line, up to the next blank line, without their CRs. */
function below(view: string): string[] {
  const lines = view.split('\n').map((l) => l.replace(/\r$/, ''));
  const found: string[] = [];
  for (const l of lines.slice(1)) {
    if (/^[ \t>]*$/.test(l)) break;
    found.push(l);
  }
  return found;
}

/** How a line below reads: an item that can't interrupt a paragraph, an underline or rule, other. */
function lineClass(line: string): 'unlike' | 'rule' | 'other' {
  if (/^[ \t>]*(?:=+|-{2,}|[*_]{3,})[ \t]*$/.test(line)) return 'rule';
  const item = /^[ \t>]*(?:(\d{1,9})[.)]|[-+*])(?:[ \t]|$)/.exec(line);
  if (!item) return 'other';
  // An empty item, of any number, can't interrupt a paragraph either.
  if (/^[ \t>]*(?:\d{1,9}[.)]|[-+*])[ \t]*$/.test(line)) return 'unlike';
  return item[1] !== undefined && item[1] !== '1' ? 'unlike' : 'other';
}

/** Whether `at` is on a line from the one that `from` is on, up to the next blank line. */
function inItemLines(text: string, from: number, at: number): boolean {
  if (at < from) return false;
  let end = lineEnd(text, from);
  for (let next = nextLineStart(text, end); next < text.length; next = nextLineStart(text, end)) {
    if (/^[ \t>]*$/.test(text.slice(next, lineEnd(text, next)))) break;
    end = lineEnd(text, next);
  }
  return at <= end;
}

/** Whether a marker stands on the lines after the first one, up to the next blank line. */
function markedBelow(plan: Plan, from: number): boolean {
  const { text } = plan;
  let at = nextLineStart(text, from);
  for (; at < text.length; at = nextLineStart(text, at)) {
    const row = text.slice(at, lineEnd(text, at));
    if (/^[ \t>]*$/.test(row)) return false;
    if (row.includes('<!--')) return true;
  }
  return false;
}

/**
 * A deletion of the whole first line of a block that goes on takes the line break after it, with the
 * indentation of the next line. A marker that is alone on its line in front of the lines of a block
 * is the opener of the mark that starts the block (format §3.3), and would take the line break for
 * its own: it is not text of the deleted line, but it would be lost from both views.
 */
function coverLine(plan: Plan, from: number, to: number): Range {
  const { text, markers } = plan;
  const next = breaksOfBody(plan, from, to).find((b) => b.start >= to);
  // The range starts where the text of a block does.
  const starts = lineStartKind(text, from, markers) === 'block';
  if (!starts || !next || next.block || visibleText(text, markers, to, next.start) !== '') {
    return { from, to };
  }
  return { from, to: next.end };
}

/** The refusal of a marker that would start a line of a paragraph (format §3.2). */
const MARKER_STARTS_LINE = "A change at the start of this line can't be tracked.";

/** Why a deletion that starts at the beginning of a wrapped line, and is not all the text of lines
 * of one paragraph (`wrappedLineStart`), is refused: what to do instead. */
const WRAPPED_LINE_START = "A deletion that starts at the beginning of this line can't be tracked.";

/** The message of a replacement that would leave a line with no text, which can't be written. */
const BLANK_LINE = "An edit that leaves a line with only spaces on it can't be tracked.";

/**
 * A deletion of the whole first line of a block that goes on, in a replacement that keeps the line
 * break after it, which `coverLine` would take: the replacement asks for the line to stay, with
 * nothing on it but white space. Where another person's closer stays on the line after the deleted
 * text, the deletion's marker is not alone on its line, and the line is written as asked. Alone
 * there, the marker would take the line break for its own (format §3.3). A line of white space is a
 * blank line, so the line may go with its break as `coverLine` takes it, when the next line has
 * what the deleted text has in front of it: the next line's text then stands where it stood, and
 * the views read as asked. Anything else is refused.
 *
 * @throws EditError when the line can't be written as asked.
 */
function keepLine(plan: Plan, from: number, to: number): Range {
  const covered = coverLine(plan, from, to);
  if (covered.to === to) return covered;
  const { text, markers } = plan;
  const end = lineEnd(text, to);
  const me = plan.ctx.author.handle;
  const closed = markers.some(
    (marker) =>
      marker.role === 'close' &&
      from <= marker.from &&
      marker.to <= end &&
      marker.mark?.entry.by !== me,
  );
  if (closed) return { from, to };
  const lead = visibleText(text, markers, visualLineStart(plan, from), from);
  const next = visibleText(text, markers, lineStart(text, covered.to), covered.to);
  if (lead !== next) throw new EditError(BLANK_LINE, 'no-legal-placement');
  return covered;
}

/**
 * Breaks at the end of the typed text are followed by the text that stays after it, and the two
 * are read together when the split is decided: a bullet that follows would be taken for the prefix
 * of the break (`breakEnd`). When the break is typed in front of a block that has a prefix, it is
 * written in front of the break that is already there instead, which comes to the same text: a
 * new paragraph before a heading is a new paragraph after the previous block. Where that does not
 * work, the edit is refused.
 */
function settleTrail(
  plan: Plan,
  range: Range,
  tokens: readonly Token[],
): { range: Range; tokens: readonly Token[] } {
  const lastText = tokens.findLastIndex((token) => 'text' in token);
  const trailing = tokens.slice(lastText + 1).flatMap((token) => ('brk' in token ? [token] : []));
  if (trailing.length === 0) return { range, tokens };
  const joined = trailing.map((token) => token.brk).join('');
  const after = plan.text.slice(range.to, range.to + 200);
  let offset = 0;
  let clear = true;
  for (const token of trailing) {
    if (breakLength(token.prefix, joined.slice(offset) + after) !== token.brk.length) clear = false;
    offset += token.brk.length;
  }
  if (clear) return { range, tokens };
  if (range.from === range.to) {
    const found = breaksOfBody(plan, range.from, range.to).find(
      (b) =>
        b.start < range.from &&
        range.from === lineStart(plan.text, b.end) &&
        plan.text.slice(b.start, range.from) === joined,
    );
    if (found) {
      const at = { from: found.start, to: found.start };
      const moved = [...trailing, ...tokens.slice(0, lastText + 1)];
      return beforeItem(plan, at, moved) ?? { range: at, tokens: moved };
    }
  }
  const before = beforeItem(plan, range, tokens);
  if (before) return before;
  throw breakAtTextEnd();
}

/** The words of a line break at the end of a text that no marker can hold. */
export const BREAK_AT_TEXT_END = "A line break at the end of this text can't be tracked.";

/** The refusal of a line break at the end of a text that no marker can hold (`BREAK_AT_TEXT_END`):
 * also what the editor asks about where the break parts a callout's head from text another person
 * has a pending change in (#2018). */
export function breakAtTextEnd(): EditError {
  return new EditError(BREAK_AT_TEXT_END, 'no-legal-placement');
}

/** A line break of one line, with the container prefix after it and nothing else. */
const ONE_LINE_BREAK = /^[ \t]*\r?\n[ \t>]*$/;

/**
 * The typed text, when it ends with a line break of one line in front of the line break before a
 * list item, as the line break that parts the item from the text above it with a blank line (format
 * §3.4): the line break is text of the change, the last, and the closer stands alone on the line
 * after it, as after a fence, so that the change ends with the line break and rejecting it takes
 * the line break away with it. As a split, its break would take the line break in front of the
 * item and the item's marker, which are not new. Undefined for anything else.
 */
function beforeItem(
  plan: Plan,
  range: Range,
  tokens: readonly Token[],
): { range: Range; tokens: readonly Token[] } | undefined {
  const lastText = tokens.findLastIndex((token) => 'text' in token);
  const trailing = tokens.slice(lastText + 1);
  const last = trailing.at(-1);
  if (!last || !('brk' in last) || !ONE_LINE_BREAK.test(last.brk)) return undefined;
  const after = plan.text.slice(range.to, range.to + 200);
  const next = /^\r?\n([^\r\n]*)/.exec(after);
  const item = next?.[1] ?? '';
  // A line of three or more dashes below it is the same, where the change starts at the line break
  // of the item's line (a block above it, such as a comment): a rule that the blank line keeps a
  // rule, where without it the text above would underline as a heading. (At the file's first line,
  // the key's replacement of the list holds it.)
  const rule = /^[ \t>]*-{3,}[ \t]*$/.test(item) && /^\r?\n/.test(plan.text.slice(range.from));
  if (!next || !(FIRST_ITEM.test(item) || rule)) return undefined;
  if (breakLength(last.prefix, last.brk + after) === last.brk.length) return undefined;
  // Only behind text that is no item of that list, which a blank line would make loose: between
  // the items of a tight list a line break alone keeps no bullet (format §3.4).
  const typed = tokens.slice(0, -1).map((token) => ('text' in token ? token.text : token.brk));
  const head = plan.text.slice(Math.max(0, range.from - 4096), range.from) + typed.join('');
  const lines = head
    .split('\n')
    .map((line) => line.replace(/<!--[^]*?-->/g, '').replace(/\r$/, ''));
  // Line breaks alone, with no text typed between them and the item: the text above them is what
  // the item follows, and a list item there would be the same list in the newest view, which
  // reads the blank lines as a loose list, while the closer in front of the item ends it.
  let start = lines.length - 1;
  if (tokens.every((token) => 'brk' in token)) {
    while (start > 0 && /^[ \t>]*$/.test(lines[start] ?? '')) start--;
  }
  for (let i = start; i >= 0; i--) {
    const line = lines[i] ?? '';
    if (/^[ \t>]*$/.test(line)) break;
    if (sameListLevel(line, item)) return undefined;
  }
  return { range, tokens: [...tokens.slice(0, -1), { text: last.brk, fence: true }] };
}

/** Whether two lines start items at the same depth of quotes and the same indentation. */
function sameListLevel(a: string, b: string): boolean {
  const x = FIRST_ITEM.exec(a);
  const y = FIRST_ITEM.exec(b);
  if (!x || !y) return false;
  const depth = (quotes: string | undefined) => (quotes ?? '').split('>').length;
  return depth(x[1]) === depth(y[1]) && (x[2] ?? '').length === (y[2] ?? '').length;
}

/** The first character of `s`, as a whole code point. */
const firstChar = (s: string): string | undefined =>
  s === '' ? undefined : String.fromCodePoint(s.codePointAt(0) ?? 0);

/** The text that follows `position` on its line, without the markers: a few characters of it. */
function visibleAfter(plan: Plan, position: number): string {
  const end = Math.min(plan.text.length, position + 64);
  return visibleText(plan.text, plan.markers, position, end).split(/\r?\n/)[0] ?? '';
}

/** Where markers stand in `visibleAfter(plan, position)`, as the indices of the characters that one
 * is in front of, `shift` later in a text that something is written in front of. */
function marksAfter(plan: Plan, position: number, shift: number): Set<number> {
  const end = Math.min(plan.text.length, position + 64);
  const { offsets } = visible(plan.text, plan.markers, position, end);
  const marks = new Set<number>();
  for (let i = 1; i < offsets.length; i++) {
    if ((offsets[i] ?? 0) - (offsets[i - 1] ?? 0) > 1) marks.add(shift + i);
  }
  return marks;
}

/** The text that comes before `position` on its line, without the markers: a few characters. */
function visibleBefore(plan: Plan, position: number): string {
  const start = Math.max(0, position - 64);
  return visibleText(plan.text, plan.markers, start, position).split(/\r?\n/).at(-1) ?? '';
}

/** An edit as it will be written: the range it replaces, and the text of that range that is
 * written again on either side of what is typed. */
interface Placed {
  from: number;
  to: number;
  left: string;
  right: string;
}

/** Whether a line that starts with a number, indented `indent`, is left of the content column of the
 * nearest list item above it in the same block: an item of that list, not text of its paragraph. */
function isSiblingNumber(text: string, line: number, indent: number): boolean {
  let at = line;
  for (let n = 0; n < 50 && at > 0; n++) {
    at = lineStart(text, at - 1);
    const above = text.slice(at, lineEnd(text, at));
    if (/^[ \t>]*$/.test(above)) return false;
    const item = /^([ \t>]*)(\d{1,9}[.)]|[-+*])([ \t]+)/.exec(above);
    if (item) {
      return indent < (item[1]?.length ?? 0) + (item[2]?.length ?? 0) + (item[3]?.length ?? 0);
    }
  }
  return false;
}

/**
 * The end of the first word of the text on the line that starts at `at`, past its prefix and a
 * heading's `#`s, where a closer may follow it; past blank lines first, to the next block's first
 * word. Undefined where no text comes before the ledger or the end of the file, or where the line
 * starts with a marker.
 */
function nextWordEnd(
  plan: Plan,
  at: number,
  /** Set to where the last word of the body ends, when it ends in a backslash, so that no closer
   * can follow it: the caller may take the end of the body in (`endOfBody`, #913). */
  tail?: { at?: number },
): number | undefined {
  const { text, markers } = plan;
  const limit = plan.parsed.ledgerRange?.from ?? text.length;
  let line = at;
  let blank = false;
  while (line < limit && /^[ \t>]*$/.test(text.slice(line, lineEnd(text, line)))) {
    const next = nextLineStart(text, line);
    if (next > text.length) return undefined;
    line = next;
    blank = true;
  }
  if (line >= limit) return undefined;
  let end = lineEnd(text, line);
  const lineText = text.slice(line, end);
  const lead = prefixLength(lineText);
  // The author's own markers at the start of the text go into the change, which may rewrite them;
  // another person's, or a comment that is no mark, are no place for it.
  let start = line + lead;
  while (text.startsWith('<!--', start)) {
    const marker = markers.find((m) => m.from === start && m.role !== 'ledger');
    if (!marker?.mark || marker.mark.entry.by !== plan.ctx.author.handle) return undefined;
    start = marker.to;
  }
  end = lineEnd(text, start);
  // A line that is only syntax, a definition or the start of an HTML block takes no closer (§3.1,
  // 7 and 9): a setext underline there would also stop being one, and a rule be read as text.
  const rest = text.slice(start, end);
  // A line that opens a container (a deeper quote, a list item) starts the first block of it: a tag
  // alone on it is an HTML block there, as after a blank line.
  const above = text.slice(lineStart(text, line - 1), Math.max(0, line - 1));
  const opens = !blank && line > 0 && opensContainer(above, lineText.slice(0, lead));
  if (SYNTAX_LINE.test(rest) || startsHtmlBlock(rest, blank || opens)) return undefined;
  let p = start + (/^#{1,6}[ \t]+/.exec(rest)?.[0].length ?? 0);
  if (p >= end) return undefined;
  // The word, markers in it included, and not the line break behind a marker that ends it.
  const skip = (q: number): number => {
    const m = markers.find((r) => r.from === q && r.to > q && r.role !== 'ledger');
    return m ? skip(m.to) : q;
  };
  for (p = skip(p); p < end && !/\s/.test(text[p] ?? ' '); p = skip(p + 1)) {
    // A character of the word.
  }
  // Not inside a code span, which takes no marker: after it, and the rest of the word. Nor right
  // after a backslash that the word ends with, which would escape it: the character after it goes
  // too, or the line break and the first word of the next line.
  for (let again = 0; again < 8; again++) {
    const span = codeSpanAt(text, markers, p);
    if (span) p = span.to;
    else if (p < end && oddBackslashes(visibleText(text, markers, line, p))) {
      p = stepRight(text, markers, p);
      continue;
    } else if (p >= end && oddBackslashes(visibleText(text, markers, line, p))) {
      if (tail && endOfBody(plan, p)) tail.at = p;
      return nextWordEnd(plan, nextLineStart(text, p), tail);
    } else break;
    while (p < end && !/\s/.test(text[p] ?? ' ')) p = stepRight(text, markers, p);
  }
  return p;
}

/**
 * Whether the prefix of a line opens a container that the line above is not in: more quote markers
 * than it has, or a list marker (CommonMark's first block of a container is not a continuation of
 * the paragraph above, so a tag alone on the line is an HTML block).
 */
function opensContainer(above: string, prefix: string): boolean {
  const quotes = (line: string) => line.slice(0, prefixLength(line)).split('>').length - 1;
  return quotes(prefix) > quotes(above) || /(?:[-*+]|\d{1,9}[.)])[ \t]/.test(prefix);
}

/** The text of a line, past its container prefix, that is only syntax: a thematic break, a setext
 * underline, an empty heading, a fence, a table's delimiter row or any table row, or a link
 * reference definition. */
const SYNTAX_LINE =
  /^(?:(?:[-*_][ \t]*){3,}|=+[ \t]*|-+[ \t]*|#{1,6}[ \t]*|(?:`{3,}|~{3,}).*|\|.*|\[[^\]]+\]:.*)$/;

/** The block-level tag names of CommonMark's sixth kind of HTML block. */
const HTML_BLOCK_TAGS =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';

/** CommonMark's seven starts of an HTML block, the first six of which interrupt a paragraph. */
const HTML_START = [
  /^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i,
  /^<!--/,
  /^<\?/,
  /^<![A-Za-z]/,
  /^<!\[CDATA\[/,
  new RegExp(`^</?(?:${HTML_BLOCK_TAGS})(?:[ \\t>]|/>|$)`, 'i'),
];

/**
 * Whether a line, past its container prefix, starts an HTML block, where a marker is not read: one
 * of CommonMark's seven starts, the seventh only where it can't go on with a paragraph (`blank`:
 * after a blank line). A line that starts with an inline tag or an autolink is text.
 */
function startsHtmlBlock(line: string, blank: boolean): boolean {
  if (HTML_START.some((start) => start.test(line))) return true;
  return blank && HTML_START_7.test(line);
}

/**
 * Whether a closer may stand at `at` (at or after `to`) once `typed` has replaced `from` to `to`:
 * the place read in the text as the edit leaves it (format §3.1).
 */
function closerFits(plan: Plan, from: number, to: number, typed: string, at: number): boolean {
  const { text, markers } = plan;
  const delta = typed.length - (to - from);
  const edited = text.slice(0, from) + typed + text.slice(to);
  const moved = markers.map((m) => (m.from >= to ? { from: m.from + delta, to: m.to + delta } : m));
  return inspectPlace(edited, moved, at + delta).kind === 'ok';
}

/** Your own insertion or substitution of one segment with no marker in its text, around a range. */
function ownPlain(
  plan: Plan,
  kind: 'ins' | 'sub',
  from: number,
  to: number,
): Container | undefined {
  return plan.containers.find(
    (c) =>
      c.own &&
      c.mark.kind === kind &&
      c.mark.segments.length === 1 &&
      c.content.from <= from &&
      to <= c.content.to &&
      !plan.markers.some((m) => c.content.from <= m.from && m.to <= c.content.to),
  );
}

/**
 * Where a change that ends in a backslash puts its closer at the end of the document, where nothing
 * but white space follows it before the ledger or the end of the file (format §3.1): after the line
 * break that ends the last block, which the change takes in, so that the closer stands alone on
 * the line after it, and no block follows to be read with it. The body has none where the ledger
 * follows at once, the line breaks in front of it being its own (§2.5), or the file ends: then the
 * change brings one of its own (`bring`), as its last text. `at` is where the text ends. Undefined
 * where anything but white space follows.
 */
function endOfBody(plan: Plan, at: number): { end: number; bring: boolean } | undefined {
  const { text } = plan;
  const rest = text.slice(at, plan.parsed.ledgerRange?.from ?? text.length);
  if (!/^\s*$/.test(rest)) return undefined;
  const lineBreak = /^\r?\n/.exec(rest);
  return lineBreak ? { end: at + lineBreak[0].length, bring: false } : { end: at, bring: true };
}

/**
 * Why no word follows a backslash at `at` for the closer to stand after: another person's marker
 * starts what follows (named, as `backslashBeforeAt` names it), or the next line takes no closer.
 */
function noWordReason(plan: Plan, at: number): string {
  const found = otherMarkerAhead(plan, at);
  return found
    ? backslashBeforeAt(plan.parsed, found.from, plan.ctx.author)
    : BACKSLASH_BEFORE_SYNTAX;
}

/** Another person's marker that starts the text at `at` or the first line with text after it. */
function otherMarkerAhead(plan: Plan, at: number): MarkerRange | undefined {
  const { text, markers } = plan;
  const starts = (position: number) =>
    markers.find(
      (m) => m.from === position && m.mark && m.mark.entry.by !== plan.ctx.author.handle,
    );
  let found = starts(at);
  for (let line = nextLineStart(text, at), n = 0; !found && line < text.length && n < 50; n++) {
    const lead = line + prefixLength(text.slice(line, lineEnd(text, line)));
    found = starts(lead);
    if (lead < lineEnd(text, line)) break;
    line = nextLineStart(text, line);
  }
  return found;
}

/**
 * Where the closer of your own insertion or substitution goes once its text ends in a backslash,
 * which would escape it, or in a line break and the prefix of a block (format §3.1): after the next
 * character, or the line break and the first word of the next line, or the paragraph break and the
 * next block's first word, or, at the end of the document, its final line break. `at` is where the
 * closer is now. Returns the end, or the words of why there is none.
 */
function ownBackslashTakes(plan: Plan, at: number): number | string {
  const { text, markers } = plan;
  const last = endOfBody(plan, at);
  if (last) return last.bring ? at : last.end;
  const next = stepRight(text, markers, at);
  if (next === at) return BACKSLASH_AT_END;
  const inWay = markers.find((m) => m.from >= at && m.from < next);
  if (inWay) return backslashBeforeAt(plan.parsed, inWay.from, plan.ctx.author);
  const lineBreak = /[\r\n]/.test(text.slice(at, next));
  const end = lineBreak ? nextWordEnd(plan, nextLineStart(text, at)) : next;
  if (end === undefined) return noWordReason(plan, at);
  const across = markers.find((m) => m.from < end && m.to > at);
  if (across) return backslashBeforeAt(plan.parsed, across.from, plan.ctx.author);
  return end;
}

/**
 * Writes an edit in your own insertion or substitution with its closer moved on to `end`: the
 * insertion becomes a substitution of the same id, and a substitution takes more, `text[at, end)`,
 * where `at` is where its closer is. The edit is made in its text as it is.
 */
function ownTakes(
  plan: Plan,
  c: Container,
  edit: { from: number; to: number; typed: string },
  end: number,
): void {
  const { text } = plan;
  const { id } = c.mark;
  // Nothing to take: the document ends here, and the text gets a line break of its own, in front
  // of the closer (`endOfBody`).
  if (end === c.close.to) {
    const brk = plan.eol;
    if (edit.to === c.close.from) {
      plan.changes.push({ from: edit.from, to: edit.to, insert: edit.typed + brk });
    } else {
      plan.changes.push(
        { from: edit.from, to: edit.to, insert: edit.typed },
        { from: c.close.from, to: c.close.from, insert: brk },
      );
    }
    plan.spans.push({ from: edit.from, to: c.close.to });
    plan.touched.push(id);
    return;
  }
  const was = c.mark.kind === 'sub' ? (c.mark.payload ?? '') : '';
  const old = was + payloadText(text.slice(c.close.to, end), plan.eol);
  plan.changes.push(
    { from: c.open.from, to: c.open.to, insert: `<!--sub ${id} ${encodePayloadText(old)}-->` },
    { from: edit.from, to: edit.to, insert: edit.typed },
    { from: c.close.from, to: c.close.to, insert: '' },
    { from: end, to: end, insert: `<!--/${id}-->` },
  );
  plan.spans.push({ from: c.open.from, to: end });
  plan.touched.push(id);
}

/**
 * An edit at the end of your own insertion or substitution after which its text ends in a
 * backslash, which would escape its closer (format §3.1): a backslash typed there, or the text after
 * one deleted, as in correcting a path. The insertion becomes a substitution of the same id, and a
 * substitution takes more (`ownBackslashTakes`), as a typed backslash takes it. Returns whether it
 * wrote that. Where nothing can follow, typing goes on to the rules of ordinary edits, which refuse
 * it or write it there, and a deletion is refused.
 */
function ownBackslashEnd(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text } = plan;
  // Only what the text ends with matters: an edit that leaves a character other than a backslash
  // last, in what follows it, changes no ending.
  const c = ownPlain(plan, 'ins', from, to) ?? ownPlain(plan, 'sub', from, to);
  if (!c || c.open.to !== c.content.from) return false;
  if (to < c.content.to && text[c.content.to - 1] !== '\\') return false;
  const tail = text.slice(to, c.content.to);
  if (!oddBackslashes(text.slice(c.content.from, from) + typed + tail)) return false;
  if (typed !== '' && onDefinitionLine(plan, from)) return false;
  // A deletion has no other form: where nothing can follow, it is refused here, as typing is.
  const none = (reason: string) => {
    if (typed === '') throw new EditError(reason, 'no-legal-placement');
    return false;
  };
  const end = ownBackslashTakes(plan, c.close.to);
  if (typeof end === 'string') return none(end);
  // At the end of the document the closer stands alone on its line, after a line break.
  if (!endOfBody(plan, c.close.to) && !closerFits(plan, from, to, typed, end)) {
    return none(backslashBefore(nameOf(plan.parsed, c.mark, plan.ctx.author)));
  }
  ownTakes(plan, c, { from, to, typed }, end);
  return true;
}

/**
 * An edit in the text of your own insertion or substitution after which its markers would change
 * how an emphasis delimiter next to them flanks (format §3.1, rule 5): `_f_` typed key by key after
 * a letter leaves the opener between the letter and the first `_`, which a renderer then reads as
 * the start of emphasis where the newest view has none (#1306). The mark takes the character on one
 * side, or on both, as a new change there does: the insertion becomes a substitution of the same
 * id, and a substitution takes more. Returns whether it wrote that.
 *
 * Only a mark of one piece on one line, with no marker in its text or against its own (`ownPlain`),
 * outside a table: any other is written as before. Where no character can be taken, the edit has no
 * fine form (`ReadsOtherwise`), and the unit that holds it is replaced; unless the markers changed
 * the reading before the edit too, which is the file's doing and stays as it is.
 */
function ownEmphasisTakes(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text, markers } = plan;
  const c = ownPlain(plan, 'ins', from, to) ?? ownPlain(plan, 'sub', from, to);
  const segment = c?.mark.segments[0];
  if (!c || !segment) return false;
  const was = text.slice(c.content.from, c.content.to);
  const now = text.slice(c.content.from, from) + typed + text.slice(to, c.content.to);
  if (now === '' || /[\r\n]/.test(now) || /[\r\n]/.test(was)) return false;
  // Cheap first: a delimiter next to one of the two markers, before the edit or after it.
  const next = [text[c.open.from - 1], was[0], was.at(-1), now[0], now.at(-1), text[c.close.to]];
  if (!next.some((char) => char !== undefined && DELIMITERS.test(char))) return false;
  if (isTableRowAt(text, from)) return false;
  // The opener of a mark that starts its block has a line of its own (§3.3): only its closer is
  // next to text.
  const carried = segment.carrier !== undefined;
  const start = carried ? c.content.from : c.open.from;
  if (emphasisKept(plan, start, c.close.to, now, '', !carried)) return false;
  const free = (a: number, b: number) =>
    a < b &&
    !/[\r\n]/.test(text.slice(a, b)) &&
    !markers.some((m) => m.from < b && m.to > a) &&
    !plan.containers.some((k) => k !== c && k.content.to > a && k.content.from < b);
  // No marker stands against the mark's own on the side that grows: the character is the next one.
  const l =
    carried || markers.some((m) => m.to === c.open.from)
      ? c.open.from
      : stepLeft(text, markers, c.open.from);
  const r = markers.some((m) => m.from === c.close.to)
    ? c.close.to
    : stepRight(text, markers, c.close.to);
  const grown = (a: number, b: number) =>
    text.slice(a, c.open.from) + now + text.slice(c.close.to, b);
  const fits = (a: number, b: number) =>
    (a === c.open.from || free(a, c.open.from)) &&
    (b === c.close.to || free(c.close.to, b)) &&
    emphasisKept(plan, a === c.open.from ? start : a, b, grown(a, b), '', !carried) &&
    (a === c.open.from ||
      inspectPlace(text, markers, a, { after: grown(a, b) + visibleAfter(plan, b) }).kind ===
        'ok') &&
    (b === c.close.to || closerFits(plan, from, to, typed, b));
  const ways: [number, number][] = [
    [c.open.from, r],
    [l, c.close.to],
    [l, r],
  ];
  const way = ways.find(([a, b]) => (a < c.open.from || b > c.close.to) && fits(a, b));
  if (!way) {
    if (!emphasisKept(plan, start, c.close.to, was, '', !carried)) return false;
    throw new ReadsOtherwise();
  }
  const [a, b] = way;
  const { id } = c.mark;
  const old =
    payloadText(text.slice(a, c.open.from), plan.eol) +
    (c.mark.kind === 'sub' ? (c.mark.payload ?? '') : '') +
    payloadText(text.slice(c.close.to, b), plan.eol);
  const opener = `<!--sub ${id} ${encodePayloadText(old)}-->`;
  if (a < c.open.from) {
    plan.changes.push(
      { from: a, to: a, insert: opener },
      { from: segment.open.from, to: segment.open.to, insert: '' },
    );
  } else plan.changes.push({ from: segment.open.from, to: segment.open.to, insert: opener });
  plan.changes.push({ from, to, insert: typed });
  if (b > c.close.to) {
    plan.changes.push(
      { from: c.close.from, to: c.close.to, insert: '' },
      { from: b, to: b, insert: `<!--/${id}-->` },
    );
  }
  plan.spans.push({ from: a, to: b });
  plan.touched.push(id);
  return true;
}

/** What Enter and Shift-Enter type: a hard break's backslash, line breaks, and the next line's
 * prefix, a list item's bullet or number and box among it. */
const TYPED_BREAK =
  /^\\?(?:[ \t>]*\r?\n)+[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?$/;

/**
 * A line break typed right after a backslash in the text of your own substitution or insertion, as
 * Return after a backslash typed at a line's end (`<!--sub ID \nb-->\\⏎b<!--/ID-->`), in a list
 * item (`⏎- `, `⏎2. `) or after `C:\` in your own insertion: written as it is, plain, in that
 * text, in front of the spaces that the key takes away, as Enter in front of a space does. A split
 * there would stand right after the backslash, which would escape its marker; the change holds the
 * break, and rejecting it gives back the text as it was. Where the text then ends in a backslash
 * (Enter between the two of `\\`), or in the prefix of a line that the closer would start, it
 * takes more, as a typed backslash does (`ownBackslashTakes`).
 */
function ownBreakAfterBackslash(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text } = plan;
  if (!TYPED_BREAK.test(typed) || (from !== to && !/^[ \t]+$/.test(text.slice(from, to)))) {
    return false;
  }
  const c = ownPlain(plan, 'sub', from, to) ?? ownPlain(plan, 'ins', from, to);
  if (!c || c.open.to !== c.content.from) return false;
  if (!oddBackslashes(text.slice(c.content.from, from))) return false;
  const now = typed + text.slice(to, c.content.to);
  const lineEnd = text.indexOf('\n', c.close.to);
  const after = text.slice(c.close.to, lineEnd === -1 ? text.length : lineEnd);
  const start = text.slice(c.content.from, from) + now;
  // The closer would stand after the prefix of a line, in front of text: it takes that text, up to
  // the end of its first word.
  const prefixed = endsInPrefix(start) && after.trim() !== '';
  const end = oddBackslashes(start)
    ? ownBackslashTakes(plan, c.close.to)
    : prefixed
      ? (/^[ \t]*\S+/.exec(after)?.[0].length ?? 0) + c.close.to
      : undefined;
  if (typeof end === 'string') throw new EditError(end, 'no-legal-placement');
  if (end === undefined) {
    plan.changes.push({ from, to, insert: typed });
    plan.spans.push({ from, to });
    plan.touched.push(c.mark.id);
    return true;
  }
  if (plan.markers.some((m) => m.from < end && m.to > c.close.to)) return false;
  ownTakes(plan, c, { from, to, typed }, end);
  return true;
}

/**
 * An edit in the text of your own insertion at the end of the document that a backslash made bring
 * a line break of its own (`endOfBody`), after which its text no longer ends in a backslash: the
 * line break goes, and the closer follows the text again, as the substitution that a backslash made
 * goes back to an insertion (`ownBackslashLeft`). Where the edit takes all the text but the line
 * break, the insertion goes with its markers. Returns whether it wrote the edit.
 */
function ownBringLeft(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text } = plan;
  // Only where an insertion ends the body with a line break: a closer after one.
  const end = plan.parsed.ledgerRange?.from ?? text.length;
  if (!/\n<!--\/\w+-->$/.test(text.slice(Math.max(0, end - 24), end))) return false;
  const c = ownPlain(plan, 'ins', from, to);
  if (!c || c.open.to !== c.content.from) return false;
  const gap = c.content.to - plan.eol.length;
  if (gap < c.content.from || text.slice(gap, c.content.to) !== plan.eol || to > gap) return false;
  if (endOfBody(plan, c.close.to)?.bring !== true) return false;
  if (!oddBackslashes(text.slice(c.content.from, gap))) return false;
  const mine = text.slice(c.content.from, from) + typed + text.slice(to, gap);
  // Not where the closer would then follow a line break and the prefix of a block.
  if (oddBackslashes(mine) || /\n[ \t>]*$/.test(mine)) return false;
  if (mine === '') {
    // All the text of the insertion is gone: it goes, with its markers.
    plan.changes.push({ from: c.open.from, to: c.close.to, insert: '' });
    plan.spans.push({ from: c.open.from, to: c.close.to });
    return true;
  }
  plan.changes.push({ from, to: c.content.to, insert: typed + text.slice(to, gap) });
  plan.spans.push({ from, to: c.content.to });
  plan.touched.push(c.mark.id);
  return true;
}

/**
 * An edit in your own substitution that a backslash made (above, or `legalize`) after which its
 * new text is text of yours and then its old text, unchanged, with no backslash at the end of what
 * is yours: it is an insertion of that text again, of the same id, in front of the old text, which
 * stays where it is, plain. Returns whether it wrote that.
 */
function ownBackslashLeft(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text } = plan;
  const c = ownPlain(plan, 'sub', from, to);
  if (!c || c.open.to !== c.content.from) return false;
  const old = restoredPayload(c.mark.payload ?? '', plan.eol);
  const tail = c.content.to - old.length;
  if (old === '' || tail < c.content.from || to > tail || text.slice(tail, c.content.to) !== old) {
    return false;
  }
  const mine = text.slice(c.content.from, from) + typed + text.slice(to, tail);
  // Only where a backslash is in your text or is taken out of it: the substitution was a
  // backslash's.
  const backslash = mine.includes('\\') || text.slice(from, to).includes('\\');
  if (mine === '' || !backslash || oddBackslashes(mine) || /\n[ \t>]*$/.test(mine)) {
    return false;
  }
  if (!closerFits(plan, from, to, typed, tail)) return false;
  const { id } = c.mark;
  const closer = `<!--/${id}-->`;
  plan.changes.push({ from: c.open.from, to: c.open.to, insert: `<!--ins ${id}-->` });
  if (to === tail) plan.changes.push({ from, to, insert: typed + closer });
  else plan.changes.push({ from, to, insert: typed }, { from: tail, to: tail, insert: closer });
  plan.changes.push({ from: c.close.from, to: c.close.to, insert: '' });
  plan.spans.push({ from: c.open.from, to: c.close.to });
  plan.touched.push(id);
  return true;
}

const AFTER_BRING = "A line break right after a backslash in a list can't be tracked.";

/**
 * How many markers of a file's body start a line (after its prefix) right after a line that ends in
 * an unescaped backslash, in a list, with more than the marker on it or text after it: the closer
 * that stands alone after the line break a backslash brought at the end of the document (format
 * §3.2) is the last line, and it is only allowed there, in a list; a blank line and a line with a
 * marker on it read otherwise to the list that goes on or breaks off after it. A marker after a
 * prefix is never allowed there.
 */
function bringsBroken(text: string, parsed: Parsed): number {
  const body = text.slice(0, parsed.ledgerRange?.from ?? text.length);
  const lines = body.split(/\r?\n/);
  const item = (at: number) => {
    // A list item holds the line when a bullet or a number starts it or an unbroken run of lines
    // above it, or when it is indented under one.
    for (let i = at, n = 0; i >= 0 && n < 40; i--, n++) {
      const line = lines[i] ?? '';
      if (/^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(line)) return true;
      if (line.trim() === '' && !/^[ \t]/.test(lines[at] ?? '')) return false;
    }
    return false;
  };
  let count = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const lead = /^(?:[ \t>]|[-+*][ \t]|\d{1,9}[.)][ \t])*/.exec(line)?.[0].length ?? 0;
    if (!/^<!--\/?[a-z]+ ?\w{0,4}/.test(line.slice(lead))) continue;
    // The line above, past the lines that hold nothing but markers.
    let above = i - 1;
    while (above > 0 && (lines[above] ?? '').replace(/<!--[^>]*-->/g, '') === '') above--;
    if (!oddBackslashes((lines[above] ?? '').replace(/<!--[^>]*-->/g, ''))) continue;
    const alone = lead === 0 && /^(?:<!--[^>]*-->)*$/.test(line);
    const more = lines.slice(i + 1).some((l) => l.trim() !== '');
    // A bullet or a number in front of the marker, or the marker after the indent or the line
    // that ends the item, in a list.
    const bullet = /[-+*\d][.)]?[ \t]/.test(line.slice(0, lead));
    if (bullet || ((!alone || more) && item(above))) count++;
  }
  return count;
}

/**
 * Where a marker stands right after the closer of a substitution, or the marker of a deletion, whose
 * old text ends in an unescaped backslash: rejecting that change gives the text back in front of
 * the marker, which it would escape (format §3.1). After a deletion, only the opener of a mark
 * that `created` has (an edit's own new marks): the deletions that were there already, and the
 * closers of other changes after them, are as other edits left them.
 */
function restoredEscapes(text: string, parsed: Parsed, created: ReadonlySet<string>): number[] {
  const limit = parsed.ledgerRange?.from ?? text.length;
  const at: number[] = [];
  for (const mark of parsed.marks) {
    if (mark.kind !== 'sub' && mark.kind !== 'del') continue;
    for (const segment of mark.segments) {
      const old = segment.payload ?? mark.payload ?? '';
      if (!oddBackslashes(old)) continue;
      const end = segment.close?.to ?? segment.open.to;
      if (end >= limit || !text.startsWith('<!--', end)) continue;
      const next = /^<!--[a-z]+ (\w{4})/.exec(text.slice(end, end + 16))?.[1];
      if (mark.kind === 'sub' || (next !== undefined && created.has(next))) at.push(end);
    }
  }
  return at;
}

/** Whether text ends in an unescaped backslash: an odd number of them. */
function oddBackslashes(text: string): boolean {
  return (/\\+$/.exec(text)?.[0].length ?? 0) % 2 === 1;
}

/**
 * Why a backslash can't stand right in front of a marker, naming the change it belongs to (`name`,
 * as `nameOf` gives it): other Markdown readers would show the marker as text.
 */
function backslashBefore(name: string): string {
  return `A backslash right before ${name} can't be tracked.`;
}

/** The words of `backslashBefore` for the mark whose marker starts at `at` in `parsed`. */
function backslashBeforeAt(parsed: Parsed, at: number, author: Person): string {
  const mark = markerRanges(parsed).find((m) => m.from === at && m.mark !== undefined)?.mark;
  if (!mark) return backslashBefore('another change');
  return backslashBefore(nameOf(parsed, mark, author));
}

/** Why a change can't be written next to a mark that someone else has not decided yet. */
function changesHow(parsed: Parsed, mark: MarkRange, author: Person): string {
  return `This edit would change how ${nameOf(parsed, mark, author)} reads, so it can't be tracked.`;
}

/** Why a backslash that ends a block is refused: the change's marker would follow it, and other
 * Markdown readers would show the marker as text. */
const BACKSLASH_AT_END = "A backslash at the end of a paragraph can't be tracked.";

/** Why a replacement of text that ends in a backslash is refused: deciding the changes in another
 * order could leave the backslash right in front of the marker of the new text, which it escapes. */
const BACKSLASH_OLD = "Replacing text that ends in a backslash can't be tracked in one step.";

/** Why a change can't start after the backslash that ends a line: the change would take it in, with
 * the changes next to it, and deciding those in another order could read it otherwise. */
const BACKSLASH_TAKEN = "This change can't be tracked next to a backslash.";

/** Why a backslash can't end a link reference definition: the marker would stand in its destination,
 * and the line would no longer read as a definition. */
const BACKSLASH_DEFINITION = "A backslash at the end of a link definition can't be tracked.";

/** Whether the line that holds `position` is a link reference definition. */
function onDefinitionLine(plan: Plan, position: number): boolean {
  const { text, markers } = plan;
  const line = visibleText(text, markers, lineStart(text, position), lineEnd(text, position));
  return /^[ \t>]*\[[^\]\n]+\]:/.test(line);
}

/** Why a backslash can't end a block when the line after it takes no change (a rule, a fence, a
 * table, a definition, a heading's #s, code, a block of HTML, or a word that ends in a backslash at
 * the end of the document): the marker would have to follow the backslash, or start that line. */
const BACKSLASH_BEFORE_SYNTAX = "A backslash here can't be tracked.";

/** The characters of emphasis delimiters. */
const DELIMITERS = /[*_~]/;

/** Whether the lines of `from` and `to` start and end a paragraph: the lines around them are blank
 * as they read, or there are none. */
function aloneInBlock(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  const blank = (a: number, b: number) => /^\s*$/.test(visibleText(text, markers, a, b));
  const start = lineStart(text, from);
  if (start > 0 && !blank(lineStart(text, start - 1), start - 1)) return false;
  const end = lineEnd(text, to);
  if (end >= text.length) return true;
  const next = nextLineStart(text, end);
  return next >= text.length || blank(next, lineEnd(text, next));
}

/**
 * Whether the markers of a change leave the emphasis in the text around it as it reads without them
 * (format §3.1, rule 5): `content` is the text the change writes, with a `SPLIT` in front of each
 * line break that is a split. A marker reads as punctuation to a delimiter run next to it, which
 * can change what the run does; where the run closes an emphasis that opens in `content`, in the
 * same pair with or without the markers, it is no change (#81). The whole line is read, and
 * only when a delimiter is next to a marker: the check costs nothing for other keys.
 */
function emphasisKept(
  plan: Plan,
  from: number,
  to: number,
  content: string,
  trail: string,
  /** Whether an opener stands at `from`: not one that has a line of its own above the block it
   * starts (format §3.3), which no delimiter is next to. */
  opener = true,
): boolean {
  // The whole line: an emphasis opened far back on it pairs with a closer here (#81).
  const before = visibleText(plan.text, plan.markers, lineStart(plan.text, from), from);
  const after =
    trail !== ''
      ? '\n'
      : (visibleText(plan.text, plan.markers, to, lineEnd(plan.text, to)).split(/\r?\n/)[0] ?? '');
  // The splits are markers too: each stands where its `SPLIT` was.
  let text = before;
  const joints = new Set<number>(opener ? [before.length] : []);
  for (let i = 0; i < content.length; i++) {
    if (content[i] === SPLIT) {
      i++;
      joints.add(text.length);
    } else text += content[i];
  }
  joints.add(text.length);
  const near = [before.at(-1), content[0], text.at(-1), after[0]];
  if (!near.some((c) => c !== undefined && DELIMITERS.test(c))) return true;
  const read = unreadDelimiters(text + after);
  // A paragraph of its own, a blank line or the document's edge on either side, with the change at
  // its end, holds every pair its text can make: a run that no pair uses has nothing to open with, whatever the markers
  // make of its flanks (a fence's tildes typed on a line of their own, with Track Changes on).
  if (trail === '' && after === '' && !/\n/.test(content) && aloneInBlock(plan, from, to)) {
    return sameReading(read, joints);
  }
  return sameEmphasis(read, joints);
}

/** Whether `where`, the start of a deletion from `from` to `to`, is the first row of a table that
 * the deletion covers whole: a table is deleted as a block (format §3.4, §3.7). */
function coversTable(plan: Plan, where: number, from: number, to: number): boolean {
  if (from >= to || !plan.text.includes('|')) return false;
  const table = tableStartsAt(plan.text, plan.parsed, where);
  return table !== null && from <= table.from && table.to <= to;
}

/**
 * Whether the author's own insertion, with `inner` as its text before the caret, would end in two
 * spaces or more after text, with a line break behind its closer (comments, which are no text, may
 * stand between): its closer would then stand between a hard break's spaces and the line end.
 */
function endsHardBreak(plan: Plan, own: Container, inner: string): boolean {
  const written = visibleBefore(plan, own.content.from) + inner;
  const line = written.slice(written.lastIndexOf('\n') + 1);
  return (
    / {2,}$/.test(line) &&
    /[^ \t>]/.test(line) &&
    // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
    // span from the first `<!--` to the last `-->`, text between them too, which the code here was
    // written and tested against (a reader's markers would change what it writes).
    /^(?:<!--[^]*?-->)?\r?\n/.test(plan.text.slice(own.close.to))
  );
}

/**
 * Widens an edit until none of the markers it needs would stand where format §3.1 and §3.2 do not
 * allow it: over the whole of a construct that takes no marker inside it, by a character where a
 * marker would change how emphasis flanks, over the line break in front of a wrapped line. The text
 * that comes into the range is written again in the same place, so that the newest and the original
 * view stay as they are; it makes a deletion a substitution.
 *
 * @throws EditError when there is no place at all.
 */
function legalize(plan: Plan, range: Range, typing: Typing, at?: number): Placed {
  const { text, markers } = plan;
  let { from, to } = range;
  const start = from;
  let left = '';
  let right = '';
  // A change inside the author's own insertion changes its text and writes no marker. Nor does a
  // deletion of nothing but the author's own text and splits, which goes with its markers, as a
  // line typed on a blank line with a line break of it, where no other marker stands in it: one
  // that stays, as the marker of another person's comment, is placed as for any change.
  const own = plan.containers.find((c) => c.own && c.content.from <= from && to <= c.content.to);
  // Unless the typed text ends the insertion's text with a backslash, which would escape its
  // closer: then the insertion takes the character after it as well, below.
  // Nor if it ends in two spaces or more with a line break after its closer: those are a hard break,
  // and no marker may stand between them and the line end (format §3.1, rule 6).
  const typed = own ? visibleText(text, markers, own.content.from, from) + typing.inner : '';
  if (
    own &&
    !(to === own.content.to && (oddBackslashes(typed) || endsHardBreak(plan, own, typed)))
  ) {
    return { from, to, left, right };
  }
  const goes = (marker: MarkerRange) =>
    marker.mark !== undefined &&
    ownOf(plan, marker.mark) &&
    (marker.mark.kind === 'ins' || marker.mark.kind === 'sub' || marker.mark.kind === 'split');
  if (
    isEmpty(typing) &&
    from < to &&
    markers.every((marker) => marker.to <= from || to <= marker.from || goes(marker)) &&
    piecesIn(plan, from, to).every((piece) => piece.how === 'cancel' || piece.container?.own)
  ) {
    return { from, to, left, right };
  }
  const refuse = (reason: string): never => {
    throw new EditError(reason, 'no-legal-placement');
  };
  /** Whether growing the change to the left, to `a`, or to the right, to `b`, would go in through a
   * marker of another person's pending format change into its text: the change would write that
   * text again, and take the bold or italic out from under their mark, which is theirs to decide
   * (#265). A change that stands inside the mark's text already is the author's own to grow there. */
  const intoTheirFormat = (a: number, b: number) =>
    plan.parsed.marks.some(
      (mark) =>
        mark.kind === 'fmt' &&
        mark.entry.by !== plan.ctx.author.handle &&
        mark.segments.some(
          (segment) =>
            segment.close !== undefined &&
            ((a < from && segment.close.to <= from && a < segment.close.from) ||
              (b > to && segment.open.from >= to && b > segment.open.to)),
        ),
    );
  const grow = (a: number, b: number) => {
    if (plan.frontEnd >= 0 && a <= plan.frontEnd) throw new EditError(FRONT_MATTER, 'front-matter');
    // Into the text of another person's format change (#265): read in every order of decisions
    // once written (`editsOnce`), and the unit is replaced where that reads otherwise.
    if (intoTheirFormat(a, b)) plan.emphasis.intoFormat = true;
    if (a < from) {
      left = visibleText(text, markers, a, from) + left;
      from = a;
    }
    if (b > to) {
      right += visibleText(text, markers, to, b);
      to = b;
    }
  };
  // Whether the closer goes alone on the line after the document's final line break.
  let atEnd = false;
  // Whether the change starts in front of the backslash that a marker would have followed.
  let grew = false;
  /** Whether the markers leave the emphasis next to the change as it reads without them. */
  const kept = () => {
    const now = left + typing.inner + right;
    const next = [text[from - 1], now[0], now.at(-1), text[to]];
    return (
      !next.some((c) => c !== undefined && DELIMITERS.test(c)) ||
      emphasisKept(plan, from, to, now, typing.trail)
    );
  };
  /** Whether a marker stands against the change, which the markers of both read as punctuation to
   * the delimiters between them: then it is written as typed first, and read in every order of
   * decisions (`emphasisReadsAlike`), and written again by a character if that reads otherwise. */
  /** Whether a marker of a mark that is no split touches the change. A format change counts for
   * text that the change writes (#484): a deletion leaves the runs beside it to the views. */
  const stands = (m: MarkerRange) =>
    m.mark !== undefined &&
    m.mark.kind !== 'split' &&
    (m.mark.kind !== 'fmt' || (typing.inner !== '' && !isAlignPayload(m.segment?.payload ?? ''))) &&
    m.to >= from &&
    m.from <= to;
  // Whether the change was written again by a character for the sake of the marks against it.
  let byCharacter = false;
  const touch = () => {
    const against = markers.filter((m) => stands(m));
    for (const m of against) if (m.mark) plan.emphasis.near.add(m.mark.id);
    if (against.length > 0) plan.emphasis.touched = true;
    return against.length > 0;
  };
  /** Whether the text from `a` to `b`, which the change would write again, is text of an insertion
   * or substitution: that is not the change's to write again (it would take the mark in). (The marker of a
   * deletion holds no text, and the change may stand on either side of it.) */
  const reaches = (a: number, b: number) =>
    plan.containers.some(
      (c) =>
        c.content.to > a && c.content.from < b && (c.content.to <= from || c.content.from >= to),
    );
  /** The words of a refusal that names the mark that stands against the change. */
  const againstWords = () => {
    const standing = markers.filter((m) => stands(m));
    const other =
      standing.find(
        (m) => m.mark?.kind === 'ins' || m.mark?.kind === 'sub' || m.mark?.kind === 'del',
      ) ?? standing[0];
    return other?.mark
      ? changesHow(plan.parsed, other.mark, plan.ctx.author)
      : 'A marker here would change how the text next to it is emphasized.';
  };
  /** Whether a delimiter stands in the change, next to it, or in or next to a mark that stands
   * against it: then deciding that mark can put delimiters next to the markers of the change. */
  const delimiters = () => {
    const touching = markers.filter((m) => stands(m));
    if (touching.length === 0) return false;
    for (const m of touching) if (m.mark) plan.emphasis.near.add(m.mark.id);
    const chars = [
      left + typing.inner + right,
      visibleBefore(plan, from).at(-1),
      visibleAfter(plan, to)[0],
    ];
    for (const m of touching) {
      const same = markers.filter((o) => o.mark === m.mark);
      const a = Math.min(...same.map((o) => o.from));
      const b = Math.max(...same.map((o) => o.to));
      chars.push(text.slice(a, b), visibleBefore(plan, a).at(-1), visibleAfter(plan, b)[0]);
    }
    return chars.some((c) => c !== undefined && DELIMITERS.test(c));
  };
  for (let attempt = 0; attempt < 24; attempt++) {
    const state = `${from} ${to} ${left} ${right}`;
    let content = left + typing.inner + right;
    const first = firstChar(content);
    // A prefix that the change takes away is no place for the marker, but what it leaves is.
    const where = from === start && at !== undefined ? at : from;
    const open = inspectPlace(text, markers, where, {
      after: content + visibleAfter(plan, to),
      afterMarks: marksAfter(plan, to, content.length),
    });
    // A table that the deletion covers whole goes as a block, its first row an opener's place.
    if (open.kind === 'refuse') {
      if (coversTable(plan, where, from, to)) {
        // No marker stands in front of it.
      } else if (splitInPrefix === where && from === to && content === '') {
        // A line break alone, typed inside a task's spaces after another person's markers (#2595):
        // its split ends the line, and the spaces after it go down with the new item.
      } else {
        // Right after a backslash at the end of a line, which would escape the opener: the change
        // takes the backslash in and starts in front of it (format §3.1).
        const backslash = open.backslash;
        if (open.trailing !== undefined && where === from) {
          // Among the trailing spaces of a hard break: the change starts in front of them.
          grow(open.trailing, to);
        } else if (
          backslash === undefined ||
          where !== from ||
          text.slice(backslash, from) !== '\\'
        ) {
          refuse(open.reason);
        } else if (endsInPrefix(`\n${visibleBefore(plan, backslash)}`)) {
          // The backslash starts its line's text: the opener in front of it would start the line.
          refuse(MARKER_STARTS_LINE);
        } else {
          grew = true;
          grow(backslash, to);
        }
      }
    } else if (open.kind === 'construct') grow(open.from, open.to);
    else if (open.kind === 'flank') {
      const p = stepLeft(text, markers, from);
      if (p === from || /[\r\n]/.test(text.slice(p, from))) {
        refuse("This edit can't be tracked next to bold or italic text.");
      }
      grow(p, to);
    } else if (open.kind === 'continuation' && first !== SPLIT) {
      const start = breakStart(text, from);
      // The break belongs to a split, and the line break can't be written twice.
      if (markers.some((m) => m.role === 'open' && m.mark?.kind === 'split' && m.to === start)) {
        refuse("Text at the start of the line after someone else's line break can't be tracked.");
      }
      grow(start, to);
    }
    // The text as the opener's widening left it.
    content = left + typing.inner + right;
    if (content !== '') {
      // The closer comes right after the text, not at the start of the line it is on now; after a
      // closing fence, alone on the line after it (format §3.3).
      const joined =
        (/[^\r\n]$/.test(content) && !/[\r\n][ \t>]*$/.test(content)) ||
        (typing.fenced === true && right === '');
      const close = inspectPlace(text, markers, to, {
        before: visibleBefore(plan, from) + content,
        ...(typing.trail !== '' ? { after: SPLIT } : {}),
        ...(joined ? { joined: true } : {}),
      });
      if (close.kind === 'refuse' && close.trailing !== undefined) {
        // Among or behind the trailing spaces of a hard break: the change goes on past the line
        // break, to the end of the first word of the next line.
        const tail: { at?: number } = {};
        const ahead = nextWordEnd(plan, nextLineStart(text, to), tail);
        const last =
          ahead === undefined && tail.at !== undefined ? endOfBody(plan, tail.at) : undefined;
        if (last && tail.at !== undefined) {
          // The next line is the body's last word and ends in a backslash, which would escape the
          // closer: the change takes the word and the line break that ends the body (#913).
          atEnd = true;
          grow(from, last.bring ? tail.at : last.end);
          if (last.bring) right += plan.eol;
          continue;
        }
        if (ahead === undefined) {
          refuse(otherMarkerAhead(plan, to) ? HARD_BREAK_NEXT_LINE : HARD_BREAK_SYNTAX);
        }
        grow(from, ahead ?? to);
      } else if (close.kind === 'refuse') refuse(close.reason);
      else if (close.kind === 'construct') grow(close.from, close.to);
      else if (
        close.kind === 'flank' &&
        (typing.inner === '' ||
          !kept() ||
          (touch() && plan.emphasis.mode > 0 && !reaches(to, stepRight(text, markers, to))))
      ) {
        const p = stepRight(text, markers, to);
        if (p === to || /[\r\n]/.test(text.slice(to, p))) {
          refuse("This edit can't be tracked next to bold or italic text.");
        }
        grow(from, p);
      } else if (
        (!kept() || (plan.emphasis.mode > 0 && delimiters())) &&
        !markers.some(
          (m) =>
            (m.from < to && m.to > from) ||
            (m.to >= from && m.from <= to && (m.mark?.kind === 'fmt' || m.mark?.kind === 'split')),
        )
      ) {
        // The markers read as punctuation to the delimiters next to them, as to a run that both of
        // them stand next to. Where a marker stands there already, in the range or next to it, the
        // text is read with it. One character more on the right, or on the left, or both, whichever
        // leaves it as it was.
        const l = stepLeft(text, markers, from);
        const r = stepRight(text, markers, to);
        const room = (a: number, b: number) => !/[\r\n]/.test(text.slice(a, b)) && a !== b;
        const keptAt = (a: number, b: number) =>
          emphasisKept(
            plan,
            a,
            b,
            visibleText(text, markers, a, from) +
              left +
              typing.inner +
              right +
              visibleText(text, markers, to, b),
            typing.trail,
          );
        if (!touch()) {
          if (room(to, r) && keptAt(from, r)) grow(from, r);
          else if (room(l, from) && keptAt(l, to)) grow(l, to);
          else if (room(l, from) && room(to, r)) grow(l, r);
          else refuse("This edit can't be tracked next to bold or italic text.");
        } else if (plan.emphasis.mode > 0 && !byCharacter) {
          // Next to another mark, as typed has been read otherwise: by a character on one side or
          // both, never into the text or the marker of another person's mark, and each way is read
          // in every order of decisions, the one that leaves the emphasis as it was first.
          const free = (a: number, b: number) => room(a, b) && !reaches(a, b);
          const ways: [number, number][] = [];
          if (free(to, r)) ways.push([from, r]);
          if (free(l, from)) ways.push([l, to]);
          if (free(l, from) && free(to, r)) ways.push([l, r]);
          ways.sort((x, y) => Number(keptAt(...y)) - Number(keptAt(...x)));
          plan.emphasis.options = Math.max(plan.emphasis.options, ways.length);
          const way = ways[Math.min(plan.emphasis.mode, ways.length) - 1];
          if (way) {
            byCharacter = true;
            grow(...way);
          } else refuse(againstWords());
        }
      }
    }
    // A deletion that leaves a space on the inner side of a delimiter (`**a b ⟦c⟧**`) is read
    // by the markers as a delimiter next to punctuation, which pairs, where the newest view's
    // delimiter next to a space does not (format §3.1, rule 5, #814): it takes the character on
    // one side, or both, that leaves the emphasis as the newest view reads it.
    if (
      content === '' &&
      from < to &&
      typing.trail === '' &&
      [text[from - 1], text[to]].some((c) => c !== undefined && DELIMITERS.test(c)) &&
      !markers.some((m) => m.role !== 'ledger' && m.to >= from - 1 && m.from <= to + 1) &&
      !emphasisKept(plan, from, to, '', '')
    ) {
      const l = stepLeft(text, markers, from);
      const r = stepRight(text, markers, to);
      const room = (a: number, b: number) => !/[\r\n]/.test(text.slice(a, b)) && a !== b;
      const ways: [number, number][] = [];
      const blank = (a: number, b: number) => /^\s+$/.test(text.slice(a, b));
      if (room(l, from) && blank(l, from)) ways.push([l, to]);
      if (room(to, r) && blank(to, r)) ways.push([from, r]);
      const way = ways.find(([a, b]) => emphasisKept(plan, a, b, '', ''));
      if (way) {
        [from, to] = way;
        continue;
      }
      // No space to take (`a*b_*  c` without its spaces, where the marker lets the `*` close in
      // front of the letter): the character on one side, or on both, written again, as for typed
      // text (#1306).
      const again = (a: number, b: number) =>
        visibleText(text, markers, a, from) + visibleText(text, markers, to, b);
      const wider = (
        [
          [from, r],
          [l, to],
          [l, r],
        ] as const
      ).find(
        ([a, b]) =>
          (a === from || room(a, from)) &&
          (b === to || room(to, b)) &&
          emphasisKept(plan, a, b, again(a, b), ''),
      );
      if (wider) {
        grow(...wider);
        continue;
      }
    }
    // Nor may it follow an unescaped backslash, which would escape it (format §3.1): the change
    // takes the character after the backslash as well, which it escapes or stands in front of, or
    // the line break and the next word.
    const now = left + typing.inner + right;
    if (now !== '' && oddBackslashes(visibleBefore(plan, from) + now)) {
      if (onDefinitionLine(plan, from)) refuse(BACKSLASH_DEFINITION);
      // At the end of the document: the closer goes after the line break that ends it, or after one
      // of the change's own (`endOfBody`).
      const last = endOfBody(plan, to);
      if (last) {
        atEnd = true;
        if (last.bring) right += plan.eol;
        else grow(from, last.end);
        continue;
      }
      const p = stepRight(text, markers, to);
      const lineBreak = p !== to && /[\r\n]/.test(text.slice(to, p));
      const ahead = lineBreak ? nextWordEnd(plan, nextLineStart(text, to)) : undefined;
      if (p === to) refuse(BACKSLASH_AT_END);
      if (lineBreak && ahead === undefined) refuse(noWordReason(plan, to));
      grow(from, ahead ?? p);
      continue;
    }
    // The closer must not start a line either, after the prefix of its block as well (`6. `): the
    // change goes on to the end of the next word. A line that has nothing but markers after the
    // closer has no text to be read as raw HTML.
    const full = left + typing.inner + right;
    if (
      full !== '' &&
      typing.trail === '' &&
      !(typing.fenced === true && right === '') &&
      endsInPrefix(full) &&
      !atEnd &&
      (/\n[ \t>]*$/.test(full) || visibleAfter(plan, to).trim() !== '')
    ) {
      let p = to;
      while (text[p] === ' ' || text[p] === '\t') p = stepRight(text, markers, p);
      if (p >= text.length || text[p] === '\r' || text[p] === '\n') {
        // Breaks typed after a backslash and the line break that is there: the closer goes after
        // the line break and the first word of the line after it, as for a backslash alone.
        const end =
          typing.plain === true && p === to && p < text.length
            ? nextWordEnd(plan, nextLineStart(text, p))
            : undefined;
        if (end === undefined) refuse(MARKER_STARTS_LINE);
        grow(from, end ?? p);
        continue;
      }
      while (p < text.length && !/\s/.test(text[p] ?? ' ')) p = stepRight(text, markers, p);
      // A step past markers takes the character after them, which may be a CRLF's `\r`: its `\n`
      // goes too, as an LF file's line break does, never half of it (#2472).
      if (text[p - 1] === '\r' && text[p] === '\n') p++;
      grow(from, p);
    }
    if (state === `${from} ${to} ${left} ${right}`) {
      if (right !== '' && typing.trail !== '') refuse(MARKER_STARTS_LINE);
      // A change that took in the backslash in front of it is one substitution, or nothing: with
      // other changes in its range, deciding them in another order could read it otherwise.
      if (grew && !soleReplace(plan, from, to, { ...typing, inner: left + typing.inner + right })) {
        refuse(BACKSLASH_TAKEN);
      }
      if (delimiters()) plan.emphasis.touched = true;
      return { from, to, left, right };
    }
  }
  return refuse("This change can't be tracked here.");
}

/**
 * Where text typed at `position`, or a range that starts there, goes when that is in front of the
 * opener of another person's change of a block's type, quote or indent, and only the container's
 * syntax and markers stand before it on its line: behind the opener and its carrier, at the start
 * of the block's text, where the caret on the other side of the hidden markers would type it
 * (format §2.6). The arrow keys and Home leave the caret on either side. In front of the opener,
 * the text would start the block, and rejecting the change could no longer find its opener where a
 * mark that starts the block stands. Closers of marks that end where the block starts may stand in
 * front of the opener.
 */
function pastBlockOpener(plan: Plan, position: number): number {
  const { text, markers, ctx } = plan;
  const prefix = text.slice(lineStart(text, position), position).replace(/<!--.*?-->/g, '');
  if (!CONTAINER_PREFIX.test(prefix)) return position;
  let at = position;
  for (let step = 0; step <= markers.length; step++) {
    const marker = markers.find((m) => m.from === at && m.to > at);
    if (!marker) return position;
    if (marker.role === 'close') {
      at = marker.to;
      continue;
    }
    const { mark, segment } = marker;
    const isBlockChange =
      marker.role === 'open' &&
      mark?.kind === 'fmt' &&
      mark.entry.by !== ctx.author.handle &&
      /(?:^| )was=/.test(segment?.payload ?? mark.payload ?? '');
    return isBlockChange ? marker.to : position;
  }
  return position;
}

/** Typed text that starts with a line break, perhaps with the syntax of a hard break before it. */
const STARTS_WITH_BREAK = /^(?:[ \t]*|\\)\r?\n/;

/** Line breaks without the white space next to them, which Markdown does not read. */
const breaksOnly = (text: string) => text.replace(/[ \t]*\r?\n[ \t]*/g, '\n');

/**
 * Whether line breaks typed at `at` come out the same written behind the break of `unit`: `at` is
 * where the break ends, or it is in front of the break on its line (at its marker, in front of it
 * with nothing but markers between, or inside it), and the breaks typed and the break that is
 * there read the same in either order, up to the white space next to their line breaks: line
 * breaks alone, or a quote's markers on blank lines. Enter at the end of the line above a split is
 * then Enter on the line after it.
 */
function behindBreak(plan: Plan, unit: SplitUnit, at: number, typed: string): boolean {
  if (at === unit.end) return true;
  if (at > unit.end) return false;
  const { text, markers } = plan;
  if (at < unit.marker.from) {
    if (lineStart(text, unit.marker.from) > at) return false;
    if (visibleText(text, markers, at, unit.marker.from) !== '') return false;
  }
  const jumped = visibleText(text, markers, at, unit.end);
  return breaksOnly(typed + jumped) === breaksOnly(jumped + typed);
}

/** Whether the break of a split takes a blank line: it can take no more (format §3.4). */
function takesBlankLine(text: string, unit: SplitUnit): boolean {
  return text.slice(unit.marker.to, unit.end).split('\n').length > 2;
}

/** How long the break of `unit` is with `typed` written behind it, when it is read that long, as
 * Enter twice makes a break a blank line. */
function grownBreak(plan: Plan, unit: SplitUnit, typed: string): number | undefined {
  const { text } = plan;
  const written = text.slice(unit.marker.to, unit.end) + typed;
  const rest = written + text.slice(unit.end, unit.end + 200);
  const read = breakLength(linePrefixAt(text, unit.marker.to), rest);
  return read === written.length ? read : undefined;
}

/** Where a typed line break goes when it goes behind a break: a split of its own, or the break of
 * the author's own split behind it made longer. */
interface Behind {
  change: TextChange;
  longer?: { id: string; length: number };
}

/**
 * Line breaks typed next to the break of a split that is a blank line already, which can take no
 * more, go behind it, on the line after the blank line (format §3.4). In front of it, the break of
 * a new split would take that blank line in once the split behind it was accepted, and rejecting
 * the new split would then take away the other's line breaks too: the two would read differently
 * in different decision orders. Behind it, the first break takes nothing more, whatever is decided.
 * Where another split stands there already, the author's own makes its break longer, as Enter
 * twice does; behind one whose break is a blank line as well, the break goes on behind that. Else
 * the breaks are a split of their own. Undefined when the text is not that.
 */
function splitBehind(plan: Plan, at: number, typed: string): Behind | undefined {
  const { text, markers } = plan;
  if (!STARTS_WITH_BREAK.test(typed)) return undefined;
  const units = splitUnits(plan);
  // The line breaks typed and those they go behind read the same in either order.
  const commutes = (place: number) => {
    const jumped = visibleText(text, markers, at, place);
    return breaksOnly(typed + jumped) === breaksOnly(jumped + typed);
  };
  for (const unit of units) {
    if (!takesBlankLine(text, unit) || !behindBreak(plan, unit, at, typed)) continue;
    let place = unit.end;
    for (let next = units.find((u) => u.marker.from === place); next;) {
      const length = next.own ? grownBreak(plan, next, typed) : undefined;
      if (length !== undefined) {
        if (!commutes(next.end)) return undefined;
        return {
          change: { from: next.end, to: next.end, insert: typed },
          longer: { id: next.id, length },
        };
      }
      if (!takesBlankLine(text, next) || next.end <= place) break;
      place = next.end;
      next = units.find((u) => u.marker.from === place);
    }
    if (!commutes(place)) return undefined;
    const tokens = tokenize(typed, linePrefixAt(text, place));
    if (tokens.length === 0) return undefined;
    // A bare line break typed in a list goes in behind the indentation of the line it stands on,
    // which would leave the text after it out of the item: the last break takes the indentation
    // with it, as Enter's own does (#120).
    const indent = text.slice(lineStart(text, place), place);
    let insert = '';
    for (const [i, token] of tokens.entries()) {
      if (!('brk' in token)) return undefined;
      const brk =
        i === tokens.length - 1 && /^[ \t]+$/.test(indent) && !token.brk.endsWith(indent)
          ? token.brk + indent
          : token.brk;
      insert += SPLIT + String.fromCharCode(LENGTH + brk.length) + brk;
    }
    return { change: { from: place, to: place, insert } };
  }
  return undefined;
}

/**
 * A line break typed right after the break of the author's own split, or right in front of it (at
 * the end of the line above), makes that break longer and leaves one split (format §3.4): Enter
 * twice in the middle of a paragraph is one split whose break is a blank line. The break is written
 * as it is, behind the break that is there, and the split keeps its marker and its entry. The
 * breaks of other splits may come right after it, one after the other, and the line break goes in
 * front of them. Undefined when the text is not that, or when the break would not be read as long
 * as it was written (it is a blank line already, or a bullet follows it): the break is then a
 * split of its own.
 */
function longerBreak(
  plan: Plan,
  at: number,
  typed: string,
): { change: TextChange; id: string; length: number } | undefined {
  const { text } = plan;
  const units = splitUnits(plan);
  const tokens = tokenize(typed, linePrefixAt(text, at));
  if (tokens.length === 0 || !tokens.every((token) => 'brk' in token)) return undefined;
  for (const unit of units) {
    if (!unit.own) continue;
    // Where its break ends, and where the breaks that follow it end.
    const ends = [unit.end];
    for (let next = units.find((u) => u.marker.from === unit.end); next;) {
      ends.push(next.end);
      const end = next.end;
      next = ends.length > units.length ? undefined : units.find((u) => u.marker.from === end);
    }
    if (!ends.includes(at) && !behindBreak(plan, unit, at, typed)) continue;
    const length = grownBreak(plan, unit, typed);
    if (length === undefined) continue;
    return { change: { from: unit.end, to: unit.end, insert: typed }, id: unit.id, length };
  }
  return undefined;
}

/**
 * Whether a blank line between `from` and `to` is content, not nothing (format §3.4): in fenced or
 * indented code, an HTML comment, or a block of raw text, where it is a line of the code or the
 * text. Blank lines there are never written or taken away without a mark.
 */
function blankLinesMatter(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  const verbatim = (plan.verbatim ??= scan(text).verbatim);
  // A range ends at the line break of its last line, which a CRLF's `\r` is part of: a place at the
  // end of that line, before the `\r`, is not in the block.
  const ends = (range: Range) => (text[range.to - 1] === '\r' ? range.to - 1 : range.to);
  return (
    verbatim.some((range) => range.from < to && from < ends(range)) ||
    betweenIndentedCode(text, from, markers)
  );
}

/** What the original text has between two places that the newest text has not: the text of the
 * deletions and substitutions there. */
function originalBetween(plan: Plan, from: number, to: number): string {
  return plan.markers
    .filter((m) => m.role === 'open' && m.from >= from && m.to <= to)
    .map((m) =>
      m.mark?.kind === 'del' || m.mark?.kind === 'sub'
        ? plainPayload(m.segment?.payload ?? '')
        : '',
    )
    .join('');
}

/**
 * Where line breaks typed at `position` are written, when that is at a block boundary and they are
 * written as they are, with no mark (format §3.4): at the end of a block's text, in the blank lines
 * between two blocks, in front of the first block, or at the end of the text. Blank lines between
 * blocks do not change what is rendered, and a split there would leave an empty block. Undefined
 * for a position in the middle of a block, where a line break is a split. `quoteLines`: the lines
 * written are blank lines of a quote, with its markers, which make no list the quote is in loose.
 *
 * `skip`: a split of the author's own at `position` whose marker and break the edit takes away, and
 * whose break stays as the line breaks `kept` (`blankBreak`): the place is read in the text without
 * them, where the text goes on at the end of its break, and the break of the blocks there must have
 * a blank line already, or the blocks around must read the same with `kept` as without it
 * (`readsAlike`), or the place must end the text, so that the line breaks can be taken out plain
 * again as far as the original has them.
 */
function plainBreakAt(
  plan: Plan,
  position: number,
  quoteLines = false,
  skip?: SplitUnit,
  kept = '',
  typed = '\n',
): number | undefined {
  const { text, markers } = plan;
  const after = skip ? skip.end : position;
  // Next to a break that someone inserted, the original text goes on: a split, and not a boundary.
  const units = splitUnits(plan).filter((u) => u.marker.from !== skip?.marker.from);
  const near = (p: number) => units.some((u) => u.marker.from <= p && p <= u.end);
  if (near(position) || near(after)) return undefined;
  // The breaks around the place: one that holds it, or the one at the end of its line.
  const blocks = breaksOfBody(plan, after, lineEnd(text, after)).filter((found) => found.block);
  const end = bodyEnd(plan);
  let at: number | undefined;
  let found = blocks.find((b) => b.start <= after && after <= lineStart(text, b.end));
  const original = (from: number, to: number) => originalBetween(plan, from, to);
  // The end of the closing fence of code in a container (the block reading of the breaks does not
  // see it): the break after it is between two blocks.
  const fenceEnd = !skip && position === lineEnd(text, position) && endsFenceAt(plan, position);
  if (fenceEnd) at = position;
  else if (found) at = position;
  else {
    // At the end of the last line of a block, with only markers after it on that line, and no
    // text of the original in them: the block would go on in the original text.
    found = blocks.find(
      (b) =>
        b.start > after &&
        !text.slice(after, b.start).includes('\n') &&
        visibleText(text, markers, after, b.start) === '' &&
        original(after, b.start).trim() === '',
    );
    if (found) at = skip ? position : found.start;
    // In front of the first block of the body, or in the white space before it.
    else if (
      !skip &&
      visibleText(text, markers, Math.min(plan.bodyStart, position), position).trim() === '' &&
      original(Math.min(plan.bodyStart, position), position).trim() === ''
    ) {
      at = position;
    }
    // After the last block: at the end of its last line, or in the white space after it.
    else if (
      visibleText(text, markers, after, end).trim() === '' &&
      original(after, end).trim() === ''
    ) {
      at = skip || position >= end ? position : pastMarkers(plan, position);
    }
  }
  if (at === undefined || near(at)) return undefined;
  if (skip) {
    const blank =
      found && text.slice(found.start, lineStart(text, found.end)).split('\n').length > 2;
    if (!blank && !readsAlike(plan, skip.marker.from, skip.end, kept, '')) return undefined;
  }
  // A blank line is content in code and raw text, and between the items of a tight list it makes the
  // list loose: there Enter is a split, or is refused, and never plain.
  if ([position, at, after].some((p) => blankLinesMatter(plan, p, p))) return undefined;
  if (quoteLines) return at;
  // A blank line that is a visible change, a quote split in two or a paragraph ended in front of a
  // line that went on it, is no plain break (#136): the break is a split, or is widened.
  if (!skip && readsOtherwise(plan, at, at, typed, '')) return undefined;
  const read = skip ? text.slice(0, skip.marker.from) + text.slice(skip.end) : text;
  if (loosensList(read, at, skip ? markers.filter((m) => m.to <= at) : markers)) return undefined;
  return at;
}

/**
 * The deletion of line breaks and nothing else, when blank lines are left between the blocks: the
 * Backspace over a line break that Enter wrote (format §3.4). It writes no mark, as Enter did, and
 * brings back the text that was there before. Undefined for any other deletion, which is a join:
 * one that leaves the blocks with less than a blank line between them, or one that takes a line
 * break from code, or from the break of a split, or from next to a marker.
 */
function plainCut(plan: Plan, from: number, to: number): TextChange | undefined {
  const { text, markers } = plan;
  const cut = text.slice(from, to);
  if (!/^[ \t\r\n]*$/.test(cut) || !cut.includes('\n')) return undefined;
  // Not a part of a CRLF.
  const halved = (at: number) => text[at - 1] === '\r' && text[at] === '\n';
  if (halved(from) || halved(to)) return undefined;
  // The white space around it, as far as it goes, with no marker or carrier in it.
  let a = from;
  while (a > 0 && /[ \t\r\n]/.test(text[a - 1] ?? '')) a--;
  let b = to;
  while (b < text.length && /[ \t\r\n]/.test(text[b] ?? '')) b++;
  if (markers.some((m) => m.from < b && m.to > a)) return undefined;
  const breaks = (s: string) => (s.match(/\n/g) ?? []).length;
  const left = breaks(text.slice(a, b)) - breaks(cut);
  // White space with no text before it, or none after it, is no break between blocks: nothing is
  // joined, in the newest text or in the original. White space is spaces, tabs and line breaks: a
  // no-break space or a form feed is text, as CommonMark reads it.
  const end = textEnd(plan);
  const blank = (s: string) => /^[ \t\r\n]*$/.test(s);
  const alone = (text0: string, original: string) => blank(text0) && blank(original);
  // The body starts after front matter, as a file of its own.
  const start = Math.min(plan.bodyStart, a);
  const edge =
    alone(visibleText(text, markers, start, a), originalBetween(plan, start, a)) ||
    alone(visibleText(text, markers, b, end), originalBetween(plan, b, end));
  // One line break left between two blocks that read the same without a blank line between them,
  // as Enter at the end of a paragraph that a heading follows leaves them: as far apart as the
  // original has them.
  const apart = left === 1 && !edge && readsAlike(plan, from, to, cut, '');
  if (left < 2 && !edge && !apart) return undefined;
  if (splitUnits(plan).some((u) => u.marker.from <= b && a <= u.end)) return undefined;
  if (blankLinesMatter(plan, a, b)) return undefined;
  return { from, to, insert: '' };
}

/**
 * The deletion of a run of a quote's blank lines at the end of its text, in one edit: the line
 * breaks, the quote markers and the spaces of lines that have nothing else on them, which leave
 * the blocks around them reading as they did (`readsAlike`). The editor's Return in an empty
 * paragraph of a quote takes the markers one quote at a time (`blankLineCut`); this is the same
 * written at once, plain (format §3.4). Undefined for any other deletion: one that leaves a mark,
 * a split or code in the run, or a quote that goes on after the run, which it would part.
 */
function quoteRunCut(plan: Plan, from: number, to: number): TextChange | undefined {
  const { text, markers } = plan;
  // The spaces left on the last line of the run go with it.
  const end = lineEnd(text, to);
  if (/^[ \t]*$/.test(text.slice(to, end))) to = end;
  const cut = text.slice(from, to);
  if (!/^(?:\r?\n[ \t>]*)+$/.test(cut) || !cut.includes('>')) return undefined;
  const halved = (at: number) => text[at - 1] === '\r' && text[at] === '\n';
  if (halved(from) || halved(to) || to !== end) return undefined;
  // After a line of text, in a quote.
  const before = text.slice(lineStart(text, from), from);
  if (/^[ \t>]*$/.test(before)) return undefined;
  if (markers.some((m) => m.role !== 'ledger' && m.from <= to && m.to >= from - 1)) {
    return undefined;
  }
  if (splitUnits(plan).some((u) => u.marker.from <= to && from <= u.end)) return undefined;
  if (blankLinesMatter(plan, from, to)) return undefined;
  if (!readsAlike(plan, from, to, cut, '')) return undefined;
  return { from, to, insert: '' };
}

/** How many lines above and below the place `readsAlike` reads, at most, to find the top level. */
const READ_LINES = 200;

/**
 * Whether the blocks around `[from, to)` read the same with `blank` there, line breaks that leave a
 * blank line between two blocks, as with `close` there, which leaves none (format §3.4): read from
 * the line at the top level above them to the one below (`sameBlocks`), a line break written or
 * taken out plain there changes nothing that is rendered. Not where a mark is near, whose views
 * could read otherwise (another person's comment is read through: it is in neither view), nor far
 * from the top level.
 */
function readsAlike(plan: Plan, from: number, to: number, blank: string, close: string): boolean {
  const around = readAround(plan, from, to);
  return around !== undefined && sameBlocks(around.head, blank, close, around.tail);
}

/**
 * Whether the blocks around `[from, to)` are read, and are other blocks with `blank` there than
 * with `close`: a blank line that splits a quote in two, or ends the paragraph that a line that
 * only looks like a fence went on (#136). False where the reading gives up, which is not a
 * difference, and where it finds none.
 */
function readsOtherwise(
  plan: Plan,
  from: number,
  to: number,
  blank: string,
  close: string,
): boolean {
  const around = readAround(plan, from, to);
  if (!around) return false;
  const wide = readBlocks(around.head + blank + around.tail);
  const narrow = readBlocks(around.head + close + around.tail);
  if (!wide || !narrow) return false;
  return (
    wide.length !== narrow.length ||
    wide.some((block, i) => {
      const other = narrow[i];
      return other?.path !== block.path || other.kind !== block.kind || other.text !== block.text;
    })
  );
}

/** The text around `[from, to)` that `readsAlike` reads: from the line at the top level above to the
 * one below, with the markers of comments read through. Undefined where it can't be read. */
function readAround(
  plan: Plan,
  from: number,
  to: number,
): { head: string; tail: string } | undefined {
  const { text, markers } = plan;
  // A carriage return alone ends a line for CommonMark, and not for the lines read here.
  if (text.includes('\r') && /\r(?!\n)/.test(text)) return undefined;
  const floor = plan.frontEnd >= 0 ? nextLineStart(text, plan.frontEnd) : 0;
  const end = textEnd(plan);
  const verbatim = (plan.verbatim ??= scan(text).verbatim);
  const inside = (at: number) => verbatim.some((range) => range.from < at && at < range.to);
  const blankAt = (at: number) => /^[ \t]*$/.test(text.slice(at, lineEnd(text, at)));
  // The first line: at the first column after a blank line, in no block that goes on over blank
  // lines, or the first line of the body.
  let top = lineStart(text, from);
  for (let n = 0; top > floor; n++) {
    const above = lineStart(text, top - 1);
    if (/[^ \t\r\n]/.test(text[top] ?? '') && blankAt(above) && !inside(top)) break;
    if (n === READ_LINES) return undefined;
    top = above;
  }
  top = Math.max(top, floor);
  if (htmlOpenAbove(text, top, floor)) return undefined;
  // The last line: one that blank lines follow, then a line at the first column or the end of the
  // body, in no block that goes on over blank lines.
  let bottom = lineEnd(text, to);
  for (let n = 0; nextLineStart(text, bottom) <= end; n++) {
    let next = nextLineStart(text, bottom);
    if (blankAt(next) && !inside(bottom)) {
      while (next <= end && blankAt(next)) next = nextLineStart(text, next);
      if (next > end || /[^ \t\r\n]/.test(text[next] ?? '')) break;
    }
    if (n === READ_LINES) return undefined;
    bottom = lineEnd(text, nextLineStart(text, bottom));
  }
  // No mark near but comments, whose markers are read through.
  const comments: MarkerRange[] = [];
  for (const marker of markers) {
    if (marker.role === 'ledger' || marker.to <= top || marker.from >= bottom) continue;
    if (from <= marker.from && marker.to <= to) continue;
    if (marker.mark?.kind !== 'cmt') return undefined;
    comments.push(marker);
  }
  const marked = (c: Container) =>
    c.mark.kind !== 'cmt' && c.content.from < bottom && top < c.content.to;
  if (plan.containers.some(marked)) return undefined;
  const head = visibleText(text, comments, top, from);
  const tail = visibleText(text, comments, to, bottom);
  return { head, tail };
}

/**
 * Whether an HTML block that only its end ends, blank lines or not, started at the first column of
 * a line above `at` and is open there: one of `<?`, `<!` and a letter, or `<![CDATA[`. (A comment
 * and a block of raw text are `Scan.verbatim`.)
 */
function htmlOpenAbove(text: string, at: number, floor: number): boolean {
  for (const [start, end] of [
    ['<?', '?>'],
    ['<![CDATA[', ']]>'],
    ['<!', '>'],
  ] as const) {
    // Each one above `at`, the last first (`lastIndexOf` takes a place before the text's start for
    // its start, and finds what starts there again).
    let i = at > 0 ? text.lastIndexOf(start, at - 1) : -1;
    for (; i >= floor; i = i > 0 ? text.lastIndexOf(start, i - 1) : -1) {
      if (start === '<!' && !/[A-Za-z]/.test(text[i + 2] ?? '')) continue;
      if (!/^ {0,3}$/.test(text.slice(lineStart(text, i), i))) continue;
      const closed = text.indexOf(end, i + start.length);
      if (closed === -1 || closed >= at) return true;
      break;
    }
  }
  return false;
}

/**
 * Whether the line after the one that holds `position` has nothing on it, no quote marker either, or
 * there is none (the ledger is none): a quote that the line holding `position` is in ends with it.
 */
function quoteEndsAt(text: string, position: number): boolean {
  const next = nextLineStart(text, position);
  return next > text.length || /^[ \t]*$/.test(text.slice(next, lineEnd(text, next)));
}

/**
 * Whether the line after the one that holds `position` is a blank line of `quote`, the quote that
 * line is in: its quote markers and nothing else, as deep, in a quote that goes on from the line
 * above (`blockQuoteAt`). A blank line of the quote written next to it reads as one with it.
 */
function blankQuoteLineAfter(text: string, position: number, quote: string): boolean {
  const next = nextLineStart(text, position);
  if (next > text.length) return false;
  const line = text.slice(next, lineEnd(text, next));
  if (!/^[ \t>]*$/.test(line) || line.trimEnd() !== quote) return false;
  const read = blockQuoteAt(text, next);
  return read !== undefined && !read.opens && read.quote === quote;
}

/**
 * The text with each blank line of a quote that another blank line of the same quote follows left
 * out: a renderer reads the two as one (format §3.4).
 */
function withoutQuoteRuns(text: string): string {
  const lines = text.split('\n');
  let at = 0;
  const kept = lines.filter((line, i) => {
    const start = at;
    at += line.length + 1;
    const next = lines[i + 1];
    if (next === undefined || !/^[ \t]*>[ \t>]*\r?$/.test(line)) return true;
    if (next.trimEnd() !== line.trimEnd()) return true;
    const read = blockQuoteAt(text, start);
    return read === undefined || read.opens;
  });
  return kept.join('\n');
}

/**
 * What starts a fence or an HTML block, at the start of a line's text: after it, a quote marker at
 * the start of a line is code or raw text, not a quote. Of the HTML blocks only those CommonMark
 * starts: a line that begins with a tag of its own, a comment, a declaration or the like, not any
 * `<` (an autolink, or a tag with text after it on its line, is ordinary text).
 */
const FENCE_START = /^(`{3,}|~{3,})(.*)$/;
const HTML_ENDS: readonly [RegExp, RegExp | 'blank'][] = [
  [/^<(?:script|pre|style|textarea)(?=[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [/^<![A-Za-z]/, />/],
  [
    /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s>]|\/>|$)/i,
    'blank',
  ],
  // Any other tag alone on its line, which only starts a block where a paragraph is not open.
  [
    /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/,
    'blank',
  ],
];

/** A line of a block, as `rawAtEnd` reads it: how many quote markers it is in, and its text. */
interface BlockLine {
  depth: number;
  text: string;
}

/**
 * Whether a fence or an HTML block is open at the end of the last of `lines`, or that line starts
 * one (it is not an ordinary line of text whose end Enter can read). A fence closes with a fence of
 * its kind that is no shorter, an HTML block with its end (a comment's `-->`) or, for the kinds
 * that go on to a blank line, with a line that has nothing in it after the quote markers it was
 * opened in; a line with fewer quote markers ends either, and one with more has them as text.
 */
function rawAtEnd(lines: readonly BlockLine[]): boolean {
  let fence: { mark: string; depth: number } | undefined;
  let html: { end: RegExp | 'blank'; depth: number } | undefined;
  let last = false;
  /** Whether the line above is a line of text of a paragraph. */
  let underText = false;
  for (const [i, { depth, text: raw }] of lines.entries()) {
    const own = raw.replace(/\r$/, '');
    let starts = false;
    /** The line is the closing fence: code, but a break after it is outside the code. */
    let closes = false;
    if (fence && depth < fence.depth) fence = undefined;
    if (html && depth < html.depth) html = undefined;
    if (fence !== undefined) {
      const line = '>'.repeat(depth - fence.depth) + own;
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close && close[0] === fence.mark[0] && close.length >= fence.mark.length) {
        fence = undefined;
        closes = true;
      }
      starts = true;
    } else if (html !== undefined) {
      const line = '>'.repeat(depth - html.depth) + own;
      if (html.end === 'blank' ? line.trim() === '' : html.end.test(line)) html = undefined;
      starts = html !== undefined || line.trim() !== '';
    } else {
      const text = own.trimStart();
      const opens = FENCE_START.exec(text);
      if (opens && !(opens[1]?.[0] === '`' && (opens[2] ?? '').includes('`'))) {
        fence = { mark: opens[1] ?? '```', depth };
        starts = true;
      } else if (text.startsWith('<')) {
        let kind = HTML_ENDS.find(([start]) => start.test(text));
        // A tag alone on its line (the last kind) cannot interrupt a paragraph: under a line of
        // text it is text of that paragraph.
        if (kind === HTML_ENDS.at(-1) && underText) kind = undefined;
        if (kind) {
          starts = true;
          const [, end] = kind;
          // The kinds with an end condition may end on the line itself.
          if (!(end !== 'blank' && end.test(text.slice(1)))) html = { end, depth };
        }
      }
    }
    underText = !starts && own.trim() !== '';
    // A line that is code or raw text, or starts it, is not read as a line of a quote.
    if (i === lines.length - 1) {
      last = (starts && !closes) || fence !== undefined || html !== undefined;
    }
  }
  return last;
}

/** Container markers that each stand no more than three columns in: a quote's, a list item's. */
const OPENERS = /^(?: {0,3}(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}))*/;

/** Whether the line that holds `position` is the closing line of a fenced block, in a container. */
function endsFenceAt(plan: Plan, position: number): boolean {
  const end = lineEnd(plan.text, position);
  const verbatim = (plan.verbatim ??= scan(plan.text).verbatim);
  return verbatim.some(
    (range) => range.kind === 'fence' && (range.to === end || range.to === end + 1),
  );
}

/**
 * The quote that the line holding `position` is a line of, as a renderer reads the blocks, or
 * undefined: its quote markers, with the indentation of the list items around them (`>`, `> >`,
 * `  >`). Read up from the line through the lines of its block (to the top of the text, or a line
 * with nothing on it): the lines down from the one that opens the quote have its markers in front
 * of their text, as deep or deeper; that line is the first of the block, or follows a line in the
 * containers around the quote, and has each of its markers no more than three columns in; no line
 * of the block from its first holds the start of a fence or an HTML block, or code indented in the
 * quote, which would make the quote markers after it code or raw text. `opens` tells whether the
 * line is the one that opens the quote. A line of the quote that does not open it, with nothing but
 * quote markers on it, is a blank line of the quote; one that opens it is a quote of its own, a
 * block that a renderer shows even with nothing in it. Anything else is read as no quote, and
 * edits there take the tracked path.
 */
function blockQuoteAt(
  text: string,
  position: number,
): { quote: string; opens: boolean } | undefined {
  const lineAt = (start: number) => text.slice(start, lineEnd(text, start));
  const prefixOf = (line: string) => line.slice(0, prefixLength(line));
  const quoteOf = (line: string) => continuationPrefix(prefixOf(line)).trimEnd();
  const quote = quoteOf(lineAt(lineStart(text, position)));
  if (!quote.includes('>')) return undefined;
  const around = quote.slice(0, quote.lastIndexOf('>')).trimEnd();
  let opened = false;
  let opens = false;
  /** The lines of the block from the position's line up, after their container syntax. */
  const contents: BlockLine[] = [];
  for (let start = lineStart(text, position); ;) {
    const line = lineAt(start);
    const prefix = prefixOf(line);
    contents.push({ depth: (prefix.match(/>/g) ?? []).length, text: line.slice(prefix.length) });
    if (!opened) {
      if (!quoteOf(line).startsWith(quote)) return undefined;
      // More than the one space after the last quote marker, and three more, is indented code.
      if (indentColumns(prefix.slice(prefix.lastIndexOf('>') + 1)) > 4) return undefined;
    }
    // The first line of the body has none above it, after front matter too (format §3.8).
    const above = isBodyStart(text, start) ? undefined : lineStart(text, start - 1);
    const first = above === undefined || /^[ \t]*$/.test(lineAt(above));
    if (!opened && (first || quoteOf(lineAt(above ?? 0)) === around)) {
      // The line that opens the quote, in the containers of the line above it.
      if ((OPENERS.exec(line)?.[0].length ?? 0) < prefix.trimEnd().length) return undefined;
      opens = start === lineStart(text, position);
      opened = true;
    }
    if (first) return rawAtEnd(contents.toReversed()) ? undefined : { quote, opens };
    start = above ?? 0;
  }
}

/**
 * The text without the blank lines that end a quote (`quoteEndsAt`) and do not open it
 * (`blockQuoteAt`): a renderer reads them as nothing more (format §3.4).
 */
function withoutQuoteEnds(text: string): string {
  const lines = text.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const gone = lines.map(() => false);
  for (let i = lines.length - 1; i > 0; i--) {
    const line = lines[i] ?? '';
    if (!/^[ \t>]*>[ \t>]*\r?$/.test(line)) continue;
    const next = lines[i + 1];
    const ends = next === undefined || /^[ \t]*\r?$/.test(next) || gone[i + 1] === true;
    const start = starts[i] ?? 0;
    const read = blockQuoteAt(text, start);
    gone[i] = ends && read !== undefined && !read.opens;
  }
  return lines.filter((_, i) => !gone[i]).join('\n');
}

/**
 * The deletion of the quote markers or the white space of a blank line, and nothing else, which
 * leaves it a blank line: the Backspace over the `> ` that Enter at the end of a quote wrote, and
 * over the indentation of a list item's lines that is left of it (format §3.4). A renderer reads
 * the line as it did, or the quote as ending a line earlier where the line is a blank line of a
 * quote that goes on from the line above (`blockQuoteAt`) and ends with it (`quoteEndsAt`): it
 * writes no mark, as Enter did. Undefined for any other deletion: of quote markers that open a
 * quote of their own, which a renderer shows, or that are text of an HTML block or code, or of the
 * indentation in front of them, which takes the line out of its list item; or for a line with a
 * marker on it, or in the break of a split. `refused` when the quote goes on after the line, which
 * taking its markers out would part.
 */
function blankLineCut(plan: Plan, from: number, to: number): TextChange | 'refused' | undefined {
  const { text, markers } = plan;
  const cut = text.slice(from, to);
  if (!/^[ \t>]+$/.test(cut)) return undefined;
  const start = lineStart(text, from);
  const end = lineEnd(text, from);
  const line = text.slice(start, end);
  if (to > end || !/^[ \t>]*$/.test(line)) return undefined;
  if (markers.some((m) => m.role !== 'ledger' && m.from < end + 1 && m.to > start)) {
    return undefined;
  }
  if (splitUnits(plan).some((u) => u.marker.from <= end && start < u.end)) return undefined;
  if (blankLinesMatter(plan, start, end)) return undefined;
  const first = line.indexOf('>');
  if (first === -1) return { from, to, insert: '' };
  const read = blockQuoteAt(text, start);
  if (read === undefined || read.opens) return undefined;
  // White space after the first quote marker leaves the line where it is.
  if (!cut.includes('>')) return from > start + first ? { from, to, insert: '' } : undefined;
  return quoteEndsAt(text, end) ? { from, to, insert: '' } : 'refused';
}

/** A word of letters, digits and emoji, with punctuation that no construct starts with: a closer
 * may follow it. */
const PLAIN_WORD =
  /^[\p{L}\p{N}\p{Extended_Pictographic}][\p{L}\p{N}\p{M}\p{Extended_Pictographic}.,;!?'"-]*$/u;

/**
 * Taking out the quote markers of a blank line of a quote that another blank line of the same quote
 * stands next to, as deep, where the quote goes on after them with text: the editor's Backspace on
 * the line that Enter at the end of a paragraph of the quote wrote (format §3.4). The line left,
 * empty or with the markers of the quotes around, parts the quote, which a reader sees, and no
 * marker can stand in a prefix: it is a substitution of the break from the end of the line above to
 * the end of the first word of the line after, whose new text is the break as it now is (the text
 * there, with the edit made). Its old text is the break without the line, which read as one with
 * the other blank line: the original text loses it, plain, and reads as it did. Only a plain word
 * may follow, where the closer goes (`PLAIN_WORD`), behind a heading's `#`s. Returns whether it
 * wrote that.
 */
function quoteRunSub(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  const start = lineStart(text, from);
  const end = lineEnd(text, from);
  const markup = text.slice(start, end).trimEnd();
  /** Whether the line that starts at `at` is a blank line with the same quote markers. */
  const same = (at: number) => {
    const line = text.slice(at, lineEnd(text, at));
    return /^[ \t>]*$/.test(line) && line.trimEnd() === markup;
  };
  let first = start;
  while (first > 0 && same(lineStart(text, first - 1))) first = lineStart(text, first - 1);
  let last = start;
  while (nextLineStart(text, last) <= text.length && same(nextLineStart(text, last))) {
    last = nextLineStart(text, last);
  }
  if ((first === start && last === start) || first === 0) return false;
  // Text on the line above and on the line below, in the quote, as deep or deeper.
  const above = lineStart(text, first - 1);
  const below = nextLineStart(text, last);
  if (below > text.length) return false;
  const belowEnd = lineEnd(text, below);
  const belowLine = text.slice(below, belowEnd);
  if (/^[ \t>]*$/.test(text.slice(above, lineEnd(text, above))) || /^[ \t>]*$/.test(belowLine)) {
    return false;
  }
  const read = blockQuoteAt(text, below);
  if (!read || read.opens || !read.quote.startsWith(markup)) return false;
  // The first word of the line's text, behind a heading's `#`s.
  const lead = prefixLength(belowLine);
  const textStart = below + lead + (/^#{1,6}[ \t]+/.exec(belowLine.slice(lead))?.[0].length ?? 0);
  let wordEnd = textStart;
  while (wordEnd < belowEnd && !/\s/.test(text[wordEnd] ?? ' ')) wordEnd++;
  if (!PLAIN_WORD.test(text.slice(textStart, wordEnd))) return false;
  const at = lineEnd(text, above);
  if (markers.some((m) => m.from < wordEnd && m.to > at)) return false;
  const lineBreak = text[start - 2] === '\r' ? start - 2 : start - 1;
  const old = text.slice(at, lineBreak) + text.slice(end, wordEnd);
  const id = newMark(plan);
  // Written as three changes, opener, the edit and closer, around the text that stays: an edit of
  // the same keystroke inside it (the editor's Enter that leaves a quote takes the markers of two
  // blank lines at once) still finds its text there, in the new text of the substitution.
  const opener = `<!--sub ${id} ${encodePayload(old, plan.eol)}-->`;
  plan.changes.push(
    { from: at, to: at, insert: opener },
    { from, to, insert: '' },
    { from: wordEnd, to: wordEnd, insert: `<!--/${id}-->` },
  );
  plan.spans.push({ from: at, to: wordEnd });
  plan.raw.push(id);
  plan.plain = true;
  return true;
}

/** How many columns white space takes, a tab to the next multiple of four. */
function columns(space: string): number {
  let width = 0;
  for (const c of space) width = c === '\t' ? width + 4 - (width % 4) : width + 1;
  return width;
}

/**
 * Whether `typed` is line breaks with white space alone after the last, typed at the end of a
 * line's text, where the white space is no wider than that line's indentation: a blank line
 * whatever it holds (#204).
 */
function blankLineTyped(plan: Plan, from: number, typed: string): boolean {
  const lines = /^(?:[ \t]*\r?\n)+([ \t]*)$/.exec(typed);
  if (!lines) return false;
  const { text, markers } = plan;
  if (visibleText(text, markers, from, lineEnd(text, from)).trim() !== '') return false;
  return columns(lines[1] ?? '') <= columns(linePrefixAt(text, from).replace(/[^\t]/g, ' '));
}

/**
 * Where a closer may stand after the first word that starts at `start`, once `edit` is made: past
 * the word, and then past a whole construct the place is inside, or a character where the closer
 * would change how emphasis flanks (format §3.1). Undefined where that goes past `end`, the end of
 * the line, or the place is refused.
 */
function closerAfterWord(
  plan: Plan,
  edit: TextChange,
  start: number,
  end: number,
): number | undefined {
  const { text, markers } = plan;
  const delta = edit.insert.length - (edit.to - edit.from);
  const edited = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  const moved = markers.map((m) =>
    m.from >= edit.to ? { from: m.from + delta, to: m.to + delta } : m,
  );
  let p = start;
  while (p < end && !/\s/.test(text[p] ?? ' ')) p = stepRight(text, markers, p);
  for (let attempt = 0; attempt < 16 && p <= end; attempt++) {
    // Not inside a code span, which takes no marker: after it, and the rest of the word.
    const span = codeSpanAt(edited, moved, p + delta);
    if (span) {
      p = span.to - delta;
      while (p < end && !/\s/.test(text[p] ?? ' ')) p = stepRight(text, markers, p);
      continue;
    }
    const place = inspectPlace(edited, moved, p + delta);
    if (place.kind === 'ok') return p;
    if (place.kind === 'construct' && place.to - delta > p) p = place.to - delta;
    else if (place.kind === 'construct' || place.kind === 'flank') p = stepRight(text, markers, p);
    else return undefined;
  }
  return undefined;
}

/**
 * Return next to a hard line break (format §3.4): an edit that replaces the syntax of a hard break
 * (a backslash, or two spaces or more, at the end of a line), its line break and the prefix of the
 * line after it by a paragraph break, line breaks and prefix characters with a blank line among
 * them. Kept as the line break the two have in common and the rest typed, it would leave the break
 * syntax as a literal backslash at the end of a paragraph, or a marker where none may stand.
 *
 * - The break of your own pending split (its marker right in front of the syntax): the split takes
 *   the paragraph break as its break, written as it is, and stays.
 * - A hard break in the original text: a substitution of the break, from the syntax to the end of
 *   the first word of the line after, where its closer may stand (`closerAfterWord`), whose new text is
 *   the paragraph break and that word.
 *
 * Returns whether it wrote that; anything else goes on to the rules of ordinary edits.
 */
function hardBreakReturn(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text, markers } = plan;
  if (plan.parsed.ledgerRange !== null && to > plan.parsed.ledgerRange.from) return false;
  if (!/^(?:\r?\n|[ \t>])*$/.test(typed) || (typed.match(/\n/g)?.length ?? 0) < 2) return false;
  const end = lineEnd(text, from);
  const syntax = text.slice(from, end);
  // A backslash that is no escaped one (`\\\\` is a backslash as text, and no hard break).
  const backslash = syntax === '\\' && oddBackslashes(text.slice(lineStart(text, from), from + 1));
  if (!backslash && !(/^ {2,}$/.test(syntax) && text[from - 1] !== ' ')) return false;
  const next = nextLineStart(text, from);
  if (next > text.length) return false;
  const nextEnd = lineEnd(text, next);
  const nextLine = text.slice(next, nextEnd);
  const lead = prefixLength(nextLine);
  if (to < next || to > next + lead) return false;
  if (lead === nextLine.length) return false;
  // In someone's insertion or substitution, the edit is theirs to read: the rules of typing.
  if (plan.containers.some((c) => c.content.from <= from && to <= c.content.to)) return false;
  if (markers.some((m) => m.from < to && m.to > from)) return false;
  const split = markers.find((m) => m.to === from && m.mark?.kind === 'split');
  // Another person's pending hard break has no form: a substitution after their marker, or a join
  // of their break and a split of the author's, reads otherwise in some order of the decisions. It
  // is refused, as any edit of their pending line break is, until it is decided.
  if (split?.mark && split.mark.entry.by !== plan.ctx.author.handle) return false;
  if (split?.mark) {
    // The split's break, as it is now.
    plan.changes.push({ from, to, insert: typed });
    plan.spans.push({ from, to });
    plan.touched.push(split.mark.id);
    return true;
  }
  // The first word of the line after, and what a closer can't stand inside of with it (a whole
  // construct, the run of emphasis it is in), which the closer follows.
  const wordEnd = closerAfterWord(plan, { from, to, insert: typed }, next + lead, nextEnd);
  if (wordEnd === undefined || markers.some((m) => m.from < wordEnd && m.to > from)) return false;
  const old = text.slice(from, wordEnd);
  const id = newMark(plan);
  plan.changes.push(
    { from, to: from, insert: `<!--sub ${id} ${encodePayload(old, plan.eol)}-->` },
    { from, to, insert: typed },
    { from: wordEnd, to: wordEnd, insert: `<!--/${id}-->` },
  );
  plan.spans.push({ from, to: wordEnd });
  plan.raw.push(id);
  return true;
}

/**
 * Text taken out of the new text of a substitution of the author's own, in one segment with no
 * marker in it, which leaves it new text with its closer behind text: the new text changes in place,
 * as the author's own pending change does (format §3.6), and nothing is widened, for no other
 * change reads it. Where the new text is its old text again, the substitution goes and the old
 * text stays where it is, plain; where the two differ only in a run of blank lines of a quote, which
 * reads as one line, it goes and the new text stays, plain. Returns whether it did that.
 */
function ownSubEdit(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  const sub = plan.containers.find(
    (c) =>
      c.own &&
      c.mark.kind === 'sub' &&
      c.mark.segments.length === 1 &&
      c.content.from <= from &&
      to <= c.content.to,
  );
  if (!sub || markers.some((m) => m.from < sub.content.to && m.to > sub.content.from)) {
    return false;
  }
  const now = text.slice(sub.content.from, from) + text.slice(to, sub.content.to);
  const old = sub.mark.segments[0]?.payload ?? sub.mark.payload ?? '';
  const same = now.replaceAll('\r\n', '\n') === old;
  // Or the two read as one another up to a run of blank lines of a quote read as one, as when the
  // old text of a parted quote's substitution left out one blank line of a run (`quoteRunSub`):
  // the substitution goes, and the new text stays, plain, in both views.
  const blankless = (s: string) => s.replace(/\r?\n[ \t>]*(?=\r?\n)/g, '');
  const quietly =
    !same &&
    now.includes('>') &&
    blankless(now.replaceAll('\r\n', '\n')) === blankless(old) &&
    (() => {
      const around = (inner: string) =>
        text.slice(0, sub.open.from) + inner + text.slice(sub.close.to);
      const [a, b] = differingBlocks(around(old), around(now));
      return withoutQuoteRuns(a) === withoutQuoteRuns(b);
    })();
  if (same || quietly) {
    plan.changes.push(
      { from: sub.open.from, to: sub.open.to, insert: '' },
      { from, to, insert: '' },
      { from: sub.close.from, to: sub.close.to, insert: '' },
    );
    if (quietly) plan.plain = true;
  } else if (now.trim() === '' || endsInPrefix(now)) {
    return false;
  } else {
    plan.changes.push({ from, to, insert: '' });
    // New text that now starts with a line break must not become the carrier of the opener.
    if (/^\r?\n/.test(now)) plan.raw.push(sub.mark.id);
  }
  plan.spans.push({ from, to });
  plan.touched.push(sub.mark.id);
  return true;
}

/** Gives every `split` of the changes from `start` on its marker and its entry. */
function materialize(plan: Plan, start: number): void {
  const added = plan.changes.slice(start).toSorted((a, b) => a.from - b.from || a.to - b.to);
  for (const change of added) {
    change.insert = change.insert.replace(/\uE000([\uE100-\uF8FF])/g, (_, length: string) => {
      const id = newMark(plan);
      plan.breaks.set(id, length.charCodeAt(0) - LENGTH);
      return `<!--split ${id}-->`;
    });
  }
}

/** Where text typed in place of `[from, to)` stands on its lines, for its fences. */
function typedAt(plan: Plan, from: number, to: number): TypedAt {
  const { text, markers } = plan;
  const before = visibleBefore(plan, from);
  const end = bodyEnd(plan);
  const lines: string[] = [];
  for (let at = text.indexOf('\n', to) + 1; at > 0 && at < end && lines.length < 100;) {
    const line = visibleText(text, markers, at, lineEnd(text, at)).replace(/\r$/, '');
    lines.push(line);
    if (!/^[ \t>]*$/.test(line)) break;
    at = text.indexOf('\n', at) + 1;
  }
  const following = lines.at(-1);
  const top = lineStart(text, from);
  const above =
    top <= plan.bodyStart
      ? undefined
      : visibleText(text, markers, lineStart(text, top - 1), lineEnd(text, top - 1));
  // The blank lines right above, and the line with text above them (at most 100 lines up).
  let blanksAbove = 0;
  let previous: string | undefined;
  for (let at = top; at > plan.bodyStart && blanksAbove < 100;) {
    at = lineStart(text, at - 1);
    const line = visibleText(text, markers, at, lineEnd(text, at)).replace(/\r$/, '');
    if (!/^[ \t>]*$/.test(line)) {
      previous = line;
      break;
    }
    blanksAbove++;
  }
  return {
    ...(CONTAINER_PREFIX.test(before) ? { prefix: before } : {}),
    before,
    ...(above !== undefined ? { above: above.replace(/\r$/, '') } : {}),
    blanksAbove,
    ...(previous !== undefined ? { previous } : {}),
    rest: visibleAfter(plan, to),
    blankAfter: lines.length === 0 || /^[ \t>]*$/.test(lines[0] ?? ''),
    ...(following !== undefined && !/^[ \t>]*$/.test(following)
      ? { following, between: lines.slice(0, -1) }
      : {}),
    ...(isPandoc() ? { divOpen: (container: string) => divOpenInItem(plan, from, container) } : {}),
  };
}

/** A div's fences, after the prefix of a list item's lines: up to three spaces and three colons or
 * more, with attributes after the opening one (`div-ends.ts`). */
const DIV_OPENING = /^ {0,3}:{3,}[ \t]*\S/;
const DIV_CLOSING = /^ {0,3}:{3,}[ \t]*$/;

/**
 * Whether a div is open in the list item whose lines have `container` for their prefix, on its
 * lines up to `from`: its first line (the one with its bullet) and the lines under it, as the
 * newest view shows them. A fence in an item opens and closes divs in the item only, and a code
 * block holds none. Where the item's first line isn't found (a lazy line on the way, or more than
 * 200 lines above), a div is taken to be open, the form that holds either way.
 */
function divOpenInItem(plan: Plan, from: number, container: string): boolean {
  const { text, markers } = plan;
  const lines: string[] = [];
  let start = lineStart(text, from);
  lines.push(visibleText(text, markers, start, from));
  while (lines.length < 200) {
    const line = lines[0]!.replace(/\r$/, '');
    const prefix = line.slice(0, prefixLength(line));
    // The item's first line: a bullet whose content column is the container's.
    if (/(?:[-*+]|\d{1,9}[.)])[ \t]/.test(prefix) && continuationPrefix(prefix) === container) {
      lines[0] = line.slice(prefix.length);
      break;
    }
    if (!line.startsWith(container) && !/^[ \t>]*$/.test(line)) return true;
    lines[0] = line.slice(container.length);
    if (start <= plan.bodyStart) return true;
    start = lineStart(text, start - 1);
    lines.unshift(visibleText(text, markers, start, lineEnd(text, start)));
  }
  if (lines.length >= 200) return true;
  let open = 0;
  let code: string | undefined;
  for (const line of lines) {
    const fence = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (code !== undefined) {
      if (fence?.startsWith(code.charAt(0)) && fence.length >= code.length) code = undefined;
    } else if (fence) code = fence;
    else if (DIV_CLOSING.test(line)) open = Math.max(0, open - 1);
    else if (DIV_OPENING.test(line)) open++;
  }
  return open > 0;
}

/**
 * Changes the break of the author's own split that holds `[from, to)`, when replacing that with
 * `typed` leaves a break that is read as long as what is then written: the white space or the
 * prefix of the next line taken out of it, or replaced by white space, or one of its line breaks
 * taken out, with a line break left. Enter in the middle of a quote or a list item writes the next
 * line's `> ` or bullet in the break, and Backspace right after it takes the `> ` away, or makes
 * the bullet the item's indentation; a space typed on the blank line of a paragraph break is a part
 * of the break too (`typedInBreak`); Backspace after Enter twice takes one of the two line breaks of
 * the blank line. The split stays, with the break so changed, as an insertion of the author's own
 * does when its text changes. Taking out its last line break cancels the split.
 *
 * A split of the author's own right behind the break, as Enter three times leaves it, would stand
 * alone on the line after the line break of a break that took a blank line no more: the break takes
 * the other's in, as far as it reads, and the other's marker goes, or moves behind it with the rest
 * of its break, as `joinSplits` joins them. Returns whether the break was changed.
 */
function editedBreak(plan: Plan, from: number, to: number, typed: string): boolean {
  const { text } = plan;
  if (!/^[ \t]*$/.test(typed)) return false;
  // Not a part of a CRLF.
  if ([from, to].some((at) => text[at - 1] === '\r' && text[at] === '\n')) return false;
  const units = splitUnits(plan);
  const unit = units.find((u) => u.own && u.marker.to <= from && to <= u.end);
  if (!unit) return false;
  const prefix = linePrefixAt(text, unit.marker.to);
  const left = text.slice(unit.marker.to, from) + typed + text.slice(to, unit.end);
  const read = breakLength(prefix, left + text.slice(unit.end, unit.end + 200));
  if (read === 0 || read !== left.length) return blankBreak(plan, unit, from, to, typed, left);
  plan.changes.push({ from, to, insert: typed });
  plan.spans.push({ from, to });
  plan.touched.push(unit.id);
  plan.breaks.set(unit.id, left.length);
  // A split right behind the break that it does not take in stays where it is. Where the break
  // takes no more (it is a blank line still, or a bullet keeps the line after it apart), that is
  // the form Enter makes. Where it is another person's split, or the break is one line break, its
  // marker is alone on the line after that line break, and the last check of the edit refuses it
  // (`checkBreaks`, format §3.4, two breaks side by side).
  const second = units.find((u) => u.own && u.marker.from === unit.end);
  if (!second) return true;
  const joined = left + text.slice(second.marker.to, second.end);
  const reads = breakLength(prefix, joined + text.slice(second.end, second.end + 200));
  if (reads <= left.length) return true;
  plan.changes.push({ from: second.marker.from, to: second.marker.to, insert: '' });
  plan.breaks.set(unit.id, Math.min(reads, joined.length));
  if (reads < joined.length) {
    const at = second.marker.to + reads - left.length;
    plan.changes.push({
      from: at,
      to: at,
      insert: text.slice(second.marker.from, second.marker.to),
    });
    plan.breaks.set(second.id, second.end - at);
    plan.touched.push(second.id);
  }
  return true;
}

/**
 * The break of the author's own split edited into line breaks and white space, or blank lines of
 * the quote its line is in, `left`, which it would not read as written: the editor's Backspace
 * makes the bullet that Enter typed at the end of the last item of a list the item's indentation,
 * and the line it leaves is a blank line (in a quote, one of the quote, at its end), which the
 * break would take together with the line break after it, the one in front of the next block. A
 * blank line at a block boundary changes nothing that is rendered (format §3.4): where Enter would
 * write these line breaks plain in the text without the split (`plainBreakAt`, the split skipped),
 * with a blank line in front of the next block already, a block that keeps apart without one, or
 * the end of the text, the split is cancelled, and the break stays as it now is, plain, as Enter
 * writes it there. Returns whether it did that.
 */
function blankBreak(
  plan: Plan,
  unit: SplitUnit,
  from: number,
  to: number,
  typed: string,
  left: string,
): boolean {
  const [head = '', ...lines] = left.split(/\r?\n/);
  if (!/^[ \t]*$/.test(head) || lines.length === 0) return false;
  if (!lines.every((line) => /^[ \t]*$/.test(line))) {
    // Or blank lines of the quote that the split's line is in, as the bullet of an item in a quote
    // made indentation leaves it, where the quote ends there, or a blank line of it follows, as
    // Enter at the end of a quote writes one.
    const { text } = plan;
    const quote = blockQuoteAt(text, unit.marker.from)?.quote;
    const quoteLine = (line: string) => line.replace(/[ \t]+$/, '') === quote;
    if (quote === undefined || !lines.every(quoteLine)) return false;
    if (!quoteEndsAt(text, unit.end) && !blankQuoteLineAfter(text, unit.end, quote)) return false;
  }
  // Where Enter would write these line breaks plain in the text without the split.
  if (plainBreakAt(plan, unit.marker.from, false, unit, left) !== unit.marker.from) return false;
  plan.changes.push(
    { from: unit.marker.from, to: unit.marker.to, insert: '' },
    { from, to, insert: typed },
  );
  plan.spans.push({ from: unit.marker.from, to: unit.marker.to }, { from, to });
  plan.touched.push(unit.id);
  plan.plain = true;
  return true;
}

/**
 * Whether `[from, to)` takes nothing but text of the break of a split of the author's own: it ends
 * inside the break, past the marker, and starts in the break or in front of the marker with only
 * markers between: Backspace at the start of the line after Enter. An edit after which the break
 * still reads as written was made by `editedBreak` already, so what comes here takes the break's
 * last line break, which cancels the split (format §3.4), and deletes no block: Enter in front of
 * the first word of a list item or a heading leaves the block in front of the split empty (`- `,
 * `## `), and taking out the break must not take that for a block whose text is all deleted.
 */
function inOwnBreak(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  return splitUnits(plan).some(
    (unit) =>
      unit.own &&
      unit.marker.to < to &&
      to <= unit.end &&
      (from >= unit.marker.to || visibleText(text, markers, from, unit.marker.to) === ''),
  );
}

/**
 * Whether `[from, to)` deletes nothing but text of insertions of the author's own, and all of it,
 * so that each goes with its markers (`deletionChanges`): it has nothing left in it, or nothing but
 * splits of the author's own, which stay, behind text on the line of its opener. The file is then
 * as it was before the text was typed, which is no block of the original deleted, even when the
 * text was all of a block's: the letter typed after Enter at the end of a list item, in one
 * insertion with the split, leaves the new item as Enter made it; the letter typed on a blank line
 * after a heading, a block of its own, leaves the line breaks as Enter wrote them (format §3.4).
 */
function ownTextOnly(plan: Plan, from: number, to: number): boolean {
  const { text, markers } = plan;
  const pieces = piecesIn(plan, from, to);
  if (pieces.length === 0) return false;
  const containers = new Set<Container>();
  for (const piece of pieces) {
    const container = piece.container;
    if (!container?.own || container.mark.kind !== 'ins') return false;
    containers.add(container);
  }
  const ownSplits = splitUnits(plan).filter((unit) => unit.own);
  for (const { content, open } of containers) {
    // What of its text the deletion leaves.
    const rest: Range[] = [];
    let at = content.from;
    for (const piece of pieces) {
      if (piece.to <= content.from || piece.from >= content.to) continue;
      if (piece.from > at) rest.push({ from: at, to: piece.from });
      at = Math.max(at, piece.to);
    }
    if (at < content.to) rest.push({ from: at, to: content.to });
    const splitsOnly = rest.every((range) =>
      ownSplits.some((unit) => unit.marker.from === range.from && unit.end === range.to),
    );
    if (!splitsOnly) return false;
    // A split that stays must not start the line once the opener in front of it goes.
    const before = visibleText(text, markers, lineStart(text, open.from), open.from);
    if (rest.length > 0 && CONTAINER_PREFIX.test(before)) return false;
  }
  return true;
}

/**
 * Text typed inside the break of a split, past its marker, but for the line after it: in the syntax
 * of a hard break, or on the blank line of a paragraph break (format §3.4). In front of the marker
 * it would stand on the line above, and behind the break on the line below. In the break of a split
 * of the author's own, the break is typed again with the text where it was typed, and the split is
 * cancelled, as if the two had been typed together: one insertion. On the blank line, the text is a
 * line of the split's block, after the prefix that the block's lines have (`> ` in a quote, the
 * indentation of a list item's lines), so that its line breaks read as the split's did. Splits of
 * the author's own right behind the break, which Enter three times leaves, are typed again with it:
 * the line break after the text would stand right in front of theirs. In another person's break,
 * the text is refused until that change is decided: parted by the text, the break would read
 * otherwise once the split is decided.
 *
 * @throws EditError when the split is another person's.
 */
function typedInBreak(
  plan: Plan,
  unit: SplitUnit,
  at: number,
  typed: string,
): { from: number; to: number; typed: string } {
  const { text, parsed } = plan;
  if (!unit.own) {
    const mark = parsed.marks.find((candidate) => candidate.id === unit.id);
    const name = mark ? nameOf(parsed, mark, plan.ctx.author) : 'this line break';
    throw new EditError(`Text typed inside ${name} can't be tracked.`, 'no-legal-placement');
  }
  let head = text.slice(unit.marker.to, at);
  let tail = text.slice(at, unit.end);
  // The blank line: from the end of the first line break to the line break that ends it.
  const first = STARTS_WITH_BREAK.exec(text.slice(unit.marker.to, unit.end));
  const start = unit.marker.to + (first?.[0].length ?? 0);
  const newline = text.indexOf('\n', start);
  if (first && at >= start && newline !== -1 && newline < unit.end) {
    const blankEnd = text[newline - 1] === '\r' ? newline - 1 : newline;
    const prefix = continuationPrefix(linePrefixAt(text, unit.marker.from));
    head = text.slice(unit.marker.to, start) + prefix;
    tail = text.slice(blankEnd, unit.end);
  }
  plan.units.push({ ...unit, how: 'cancel' });
  const units = splitUnits(plan);
  let end = unit.end;
  for (
    let next = units.find((u) => u.own && u.marker.from === end);
    next && next.end > end;
    next = units.find((u) => u.own && u.marker.from === end)
  ) {
    plan.units.push({ ...next, how: 'cancel' });
    tail += text.slice(next.marker.to, next.end);
    end = next.end;
  }
  return { from: unit.marker.from, to: end, typed: head + typed + tail };
}

function planEdit(plan: Plan, edit: TextChange): void {
  const { text, markers } = plan;
  if (edit.from < 0 || edit.to < edit.from || edit.to > text.length) {
    throw new RangeError(
      `The edit ${edit.from}-${edit.to} is out of order or outside the text (${text.length} characters)`,
    );
  }
  let typed = inEol(edit.insert, plan.eol);
  if (typed !== '') assertNoMarkup(typed);
  // Front matter takes no change (format §3.8), but line breaks put at the end of its closing line
  // are the body's: the empty paragraph that Enter opens there.
  const afterFront =
    edit.from === plan.frontEnd && edit.to === edit.from && /^(?:\r?\n)+$/.test(typed);
  if (plan.frontEnd >= 0 && edit.from <= plan.frontEnd && !afterFront) {
    throw new EditError(FRONT_MATTER, 'front-matter');
  }
  let from: number;
  let to: number;
  if (edit.from === edit.to) {
    from = to = snapOut(markers, edit.from, false);
  } else {
    from = snapOut(markers, edit.from, true);
    to = snapOut(markers, edit.to, false);
    // Both ends in one marker: no text is touched, and the typed text goes where the range ends.
    if (from >= to) from = to;
    // A range from in front of the opener of another person's block change starts at the block's
    // text, behind the opener, as text typed there does (format §2.6).
    else from = Math.min(pastBlockOpener(plan, from), to);
  }
  // A paragraph break in place of a hard line break (Return next to it) is written whole, before
  // the line break it has in common with the hard break is kept and the rest refused.
  if (from < to && hardBreakReturn(plan, from, to, typed)) return;
  // A backslash that would end your own insertion, typed or left by a deletion, and the text after
  // the one that a backslash ended once it no longer does (format §3.1).
  if (
    ownBringLeft(plan, from, to, typed) ||
    ownBreakAfterBackslash(plan, from, to, typed) ||
    ownBackslashEnd(plan, from, to, typed) ||
    ownBackslashLeft(plan, from, to, typed) ||
    ownEmphasisTakes(plan, from, to, typed)
  ) {
    return;
  }
  // The white space that a replacement has in common with the text it replaces, at either end,
  // stays as it is: a line break is not taken away and typed again.
  let keepsBreak = false;
  if (from < to && typed !== '') {
    const old = visibleText(text, markers, from, to);
    const same = (a: string | undefined, b: string | undefined) => a === b && /\s/.test(a ?? '');
    // Not into the middle of a break: it is all kept, or all covered.
    const breaks = breaksOfBody(plan, from, to);
    const inside = (p: number) => breaks.some((b) => b.start < p && p < b.end);
    let head = 0;
    while (head < old.length && head < typed.length && same(old[head], typed[head])) head++;
    // Only a break that is typed again, not any white space; and not where what is typed after it
    // starts with a line of only a hard break's backslash, which no change can start (#2478).
    if (!old.slice(0, head).includes('\n') || /^\\\r?\n/.test(typed.slice(head))) head = 0;
    let start = from;
    for (let i = 0; i < head; i++) start = stepRight(text, markers, start);
    if (inside(start)) {
      start = from;
      head = 0;
    }
    // The end, up to what the start keeps: a break that the start can't keep, as when a blank line
    // is added in front of a quote, the end keeps.
    let tail = 0;
    const limit = Math.min(old.length, typed.length) - head;
    while (tail < limit && same(old.at(-1 - tail), typed.at(-1 - tail))) tail++;
    if (!old.slice(old.length - tail).includes('\n')) tail = 0;
    let end = to;
    for (let i = 0; i < tail; i++) end = stepLeft(text, markers, end);
    if (inside(end)) {
      end = to;
      tail = 0;
    }
    from = start;
    to = end;
    typed = typed.slice(head, typed.length - tail);
    keepsBreak = tail > 0;
  }
  if (from === to && typed === '') return;
  // Past the ledger there is no paragraph: the text goes where it is, without the rules above.
  const past = plan.parsed.ledgerRange !== null && from >= plan.parsed.ledgerRange.to;
  // Text taken out of the new text of a substitution of the author's own changes it in place.
  if (!past && from < to && typed === '' && ownSubEdit(plan, from, to)) return;
  // The quote markers and the white space of a blank line are taken out as Enter put them in, with
  // the white space after them where it ends the text (format §3.4). Where the quote goes on, its
  // markers can't be: a marker can't stand in a prefix, and the quote would be parted in two. Next
  // to another blank line of the quote, the parted quote is a substitution of the break.
  if (!past && from < to && typed === '') {
    const cut = blankLineCut(plan, from, to);
    if (cut === 'refused' && quoteRunSub(plan, from, to)) return;
    if (cut === 'refused') {
      throw new EditError(
        "This edit would split the quote in two, so it can't be tracked.",
        'no-legal-placement',
      );
    }
    if (cut) {
      plan.changes.push(cut);
      plan.plain = true;
      return;
    }
  }
  // The white space that ends the text is not a part of it: a range that reaches into it stops. In
  // the break of the author's own split, as after Enter at the end of the last item, it is the
  // break's, and the edit of the break is made as it is (`editedBreak`).
  if (!past && from < to) {
    const end = bodyEnd(plan);
    const inBreak = (u: SplitUnit) => u.own && u.marker.to <= from && to <= u.end;
    if (
      from < end &&
      to > end &&
      visibleText(text, markers, end, to).trim() === '' &&
      !splitUnits(plan).some(inBreak)
    ) {
      to = end;
    }
  }
  const first = from;
  const point = from === to;
  // The break of the author's own split gets longer, and stays one split.
  if (!past && point && typed !== '') {
    const longer = longerBreak(plan, from, typed);
    if (longer) {
      plan.changes.push(longer.change);
      plan.touched.push(longer.id);
      plan.breaks.set(longer.id, longer.length);
      return;
    }
    const behind = splitBehind(plan, from, typed);
    if (behind) {
      const start = plan.changes.length;
      plan.changes.push(behind.change);
      plan.spans.push({ from: behind.change.from, to: behind.change.to });
      if (behind.longer) {
        plan.touched.push(behind.longer.id);
        plan.breaks.set(behind.longer.id, behind.longer.length);
      } else materialize(plan, start);
      return;
    }
  }
  // Line breaks and nothing else, at a block boundary, are written as they are (format §3.4).
  if (!past && point && typed !== '') {
    const linePrefix = linePrefixAt(text, from);
    const tokens = tokenize(typed, linePrefix);
    // Only white space, or the quote markers of the line's own quote on a line with nothing else,
    // which goes on from the line above in that quote and is a blank line of it, as the editor's
    // Enter types it at the end of a quote: a bullet or another quote after the break is a block of
    // its own. The line must be a line of a quote as the blocks are read (`blockQuoteAt`), not of
    // an HTML block or code, and the quote must end there, with a line that has nothing on it, or
    // with the text, as Backspace takes the markers out again (`blankLineCut`), or go on with a
    // blank line of the quote, which the new line stands next to, as one with it.
    const [end = '', ...lines] = typed.split(/\r?\n/);
    // White space alone after the last line break, at the end of a line's text, is a blank line
    // too, up to the indentation of that line: the editor's Enter in an item's paragraph indented
    // past the item's text column types the column's spaces, which are no prefix of the line
    // (#204). Never more, and never in front of text, where it could make the text code.
    const breaks =
      (tokens.every((token) => 'brk' in token) || blankLineTyped(plan, from, typed)) &&
      /^[ \t]*$/.test(end);
    // The quote is read only for quote markers typed after a line break.
    const marked = breaks && lines.some((line) => line.includes('>'));
    const quote = marked ? blockQuoteAt(text, from)?.quote : undefined;
    let quoted =
      quote !== undefined &&
      (quoteEndsAt(text, from) ||
        blankQuoteLineAfter(text, from, quote) ||
        // After the closing fence of code, the quote goes on with the text under it, and the blank
        // lines of the break are blank lines of the quote between two of its blocks.
        endsFenceAt(plan, from));
    const plain =
      breaks &&
      lines.every((line) => {
        // A line of white space ends the quote: quote markers after it open a quote of their own.
        if (/^[ \t]*$/.test(line)) quoted = false;
        else if (!quoted || line.trimEnd() !== quote) return false;
        return true;
      });
    // Lines of a quote's markers are no blank lines of a list that the quote is in.
    const quoteLines = lines.length > 0 && lines.every((line) => line.includes('>'));
    const at = plain ? plainBreakAt(plan, from, quoteLines, undefined, '', typed) : undefined;
    if (at !== undefined) {
      plan.changes.push({ from: at, to: at, insert: typed });
      plan.plain = true;
      return;
    }
  }
  // Line breaks taken out of blank lines that stay are taken out as they were put in.
  if (!past && from < to && typed === '') {
    const cut = plainCut(plan, from, to) ?? quoteRunCut(plan, from, to);
    if (cut) {
      plan.changes.push(cut);
      plan.plain = true;
      return;
    }
  }
  // The markup of the line after the break of a split of the author's own, white space in that
  // break, or one of its line breaks, taken out or made white space: the split stays, with the
  // break so changed.
  if (!past && from < to && editedBreak(plan, from, to, typed)) return;
  // A deletion of all the text of blocks deletes the blocks, and leaves the syntax of the ones
  // around them as it is. Any other change that touches a break takes all of it. A deletion of the
  // break of the author's own split cancels the split, and the block in front of it stays, empty as
  // Enter in front of its first word left it. A deletion of all the text of the author's own
  // insertions takes the insertions away, and what was there before they were typed stays.
  const blocks =
    !past &&
    from < to &&
    typed === '' &&
    !inOwnBreak(plan, from, to) &&
    !ownTextOnly(plan, from, to)
      ? ((othersTextWithin(plan, from, to) && frontWritten.on
          ? frontCover(plan, from, to)
          : undefined) ??
        // Not where the pieces would leave a prefix to join two blocks: a heading's `#`s above a
        // block whose line the range reaches, or a container's prefix under it (#2532).
        (othersTextWithin(plan, from, to) && atTopLevel(plan, from)
          ? !leavesPrefix(plan, from, to)
            ? undefined
            : prefixWritten.mode === 'blocks'
              ? prefixCover(plan, from, to)
              : prefixPieces(plan, from, to)
          : (coverBlocks(plan, from, to) ?? firstPrefix(plan, from, to))))
      : undefined;
  // The text of a prefix that a change inside it is widened by, in front of what is typed, and the
  // text of a break that a change inside a blank line of it is widened by, behind it.
  let lead = '';
  let tail = '';
  if (blocks) ({ from, to } = blocks);
  else if (!past) {
    const covered = coverBreaks(plan, from, to, typed);
    ({ from, to } = covered);
    typed += covered.kept;
    lead = covered.lead;
    tail = covered.tail;
    if (covered.retype) {
      typed = lead + typed + tail;
      lead = '';
      tail = '';
    }
  }
  const covers = { from, to };
  // Whether the range starts at the text of a line that goes on a paragraph, and no marker may stand
  // there: a refusal of that is told in the words of what to do instead.
  let startsWrapped = false;
  if (from === to && typed === '') return;
  // A range that starts in the prefix of a block keeps the prefix; what is typed in place of it
  // does not write it again.
  const skipped = text.slice(first, from);
  if (from > first && typed.startsWith(skipped)) {
    // Text typed inside the prefix goes after it, and the rest of the prefix after the text.
    typed = typed.slice(skipped.length) + (point ? skipped : '');
  }
  // Text typed at the start of a block's text, in front of the opener of another person's change
  // of the block, goes behind the opener (format §2.6).
  if (!past && from === to && typed !== '' && !STARTS_WITH_BREAK.test(typed)) {
    from = to = pastBlockOpener(plan, from);
  }
  if (!past && !blocks && from < to && typed === '') {
    // All the text of a wrapped line goes with the line break in front of it, where a marker would
    // start the line (#427); a replacement that keeps a break asks for the line to stay.
    const wrapped = keepsBreak
      ? undefined
      : wrappedLineStart(text, plan.parsed, markers, from, to, { marker: true });
    if (
      wrapped !== undefined &&
      // (the text typed after a split of your own, all of it yours, goes as it did)
      (!splitUnits(plan).some((unit) => unit.own) || !ownTextOnly(plan, from, to))
    ) {
      from = wrapped;
    } else {
      startsWrapped = !keepsBreak && atWrappedLine(text, plan.parsed, markers, from);
      ({ from, to } = keepsBreak ? keepLine(plan, from, to) : coverLine(plan, from, to));
    }
  }
  // The break of a split stays with its marker (format §3.4).
  if (!past) {
    for (const unit of splitUnits(plan)) {
      if (from === to) {
        // Text typed inside the break, past its marker: at the start of the line after it, in front
        // of that line's prefix, it goes after the prefix, as text typed in the prefix does
        // (`coverBreaks`); in the syntax of a hard break or on a blank line, `typedInBreak` places it.
        if (unit.marker.to < from && from < unit.end) {
          if (from >= lineStart(text, unit.end)) from = to = unit.end;
          else ({ from, to, typed } = typedInBreak(plan, unit, from, typed));
        }
        // Text typed right after the marker, at the end of the line, goes in front of marker and
        // break, which is the same place to the eye.
        if (from !== to) continue;
        if (from === unit.marker.to) from = to = unit.marker.from;
        else if (unit.own && from === unit.end && typed !== '' && !STARTS_WITH_BREAK.test(typed)) {
          // Text typed on the line after the break of a split of the author's own: marker and break
          // are typed again with the text, so that they are part of one insertion with it.
          plan.units.push({ ...unit, how: 'cancel' });
          typed = plan.text.slice(unit.marker.to, unit.end) + typed;
          from = unit.marker.from;
          to = unit.end;
        } else if (from === unit.end && STARTS_WITH_BREAK.test(typed) && !/\d+[.)]/.test(typed)) {
          // Another break right after the break of a split, which it can't make longer (it is a
          // blank line, or a bullet follows): a split of its own, in front of that one. A break
          // that carries a list number stays behind it, where the number was counted for.
          from = to = unit.marker.from;
        }
      } else if (from < unit.end && to > unit.marker.to) {
        // A split that the edit takes the break of already.
        if (plan.units.some((u) => u.marker.from === unit.marker.from && u.how !== undefined)) {
          continue;
        }
        if (unit.own) {
          // A split of the author's own that is deleted is cancelled: marker and break go.
          from = Math.min(from, unit.marker.from);
          to = Math.max(to, unit.end);
          plan.units.push({ ...unit, how: 'cancel' });
        } else if (typed === '' && from >= unit.marker.to && to <= unit.end) {
          // The break of another person's split is deleted, as a deletion of its own after the
          // marker: that is a join.
          from = unit.marker.to;
          to = unit.end;
          plan.units.push({ ...unit, how: 'join' });
        } else {
          throw new EditError(THEIR_BREAK_TAKEN, 'no-legal-placement');
        }
      }
    }
  }
  let typing: Typing = { inner: typed, trail: '' };
  if (!past) {
    const tokens = tokenize(typed, linePrefixAt(text, from), typedAt(plan, from, to));
    // A line break typed right after a backslash is text of the change, with no split: a split
    // would stand right after the backslash, which would escape its marker (format §3.1).
    let plain = false;
    if (tokens.some((token) => 'brk' in token)) {
      let written = visibleBefore(plan, from);
      for (const [i, token] of tokens.entries()) {
        if ('text' in token) written += token.text;
        else {
          if (oddBackslashes(written)) {
            tokens[i] = { text: token.brk };
            plain = true;
          }
          written += token.brk;
        }
      }
    }
    // The rows of a table typed as a block are one line break apart in the text of the change, with no
    // split between them: a row that ends in a marker is no delimiter row, so the file read as it is
    // (every change pending) would show the table as a paragraph (#1279).
    if (tableRowBreaks(tokens)) plain = true;
    // Where the splits of the breaks would read otherwise in some order, each depending on the
    // other's decision, the breaks between the typed lines are text of the change (#1964).
    if (breaksAsText && innerBreaks(tokens)) {
      plain = true;
      breaksAsTextLines = true;
    }
    // Hard breaks typed next to a hard break, with text after them in the same paragraph: the
    // breaks are text of the change, so that no split's marker starts the line of only a backslash
    // (format §3.12, #2478).
    if (breaksAsText && hardBreaksAsText(tokens)) plain = true;
    // The line break in front of a prefix is typed again as text, not as a break: it is not new. A
    // split that the range took in is cancelled with its break, and the break is not typed again.
    if (lead !== '' && from === covers.from && to === covers.to) tokens.unshift({ text: lead });
    // What stays of a break after a change inside a blank line of it is typed again as text too,
    // its line breaks and the prefix of the next block with them.
    if (tail !== '' && from === covers.from && to === covers.to) tokens.push({ text: tail });
    const settled = settleTrail(plan, { from, to }, tokens);
    ({ from, to } = settled.range);
    typing = { ...typingOf(settled.tokens), ...(plain ? { plain: true } : {}) };
  }
  let placed: Placed;
  try {
    placed = past
      ? { from, to, left: '', right: '' }
      : legalize(plan, { from, to }, typing, blocks?.at);
  } catch (error) {
    if (startsWrapped && error instanceof EditError && error.message === MARKER_STARTS_LINE) {
      throw new EditError(WRAPPED_LINE_START, error.code);
    }
    throw error;
  }
  // The old text ends in a backslash that a marker follows right after it: only a substitution
  // keeps that text in its marker, where deciding the changes in another order would give it back
  // in front of the marker of the new text (format §3.1).
  if (
    !past &&
    placed.from < placed.to &&
    placed.left + typing.inner + placed.right !== '' &&
    text[placed.to - 1] === '\\' &&
    oddBackslashes(
      visibleBefore(plan, placed.from) + visibleText(text, markers, placed.from, placed.to),
    ) &&
    !soleReplace(plan, placed.from, placed.to, {
      ...typing,
      inner: placed.left + typing.inner + placed.right,
    })
  ) {
    throw new EditError(BACKSLASH_OLD, 'no-legal-placement');
  }
  plan.spans.push({ from: placed.from, to: placed.to });
  // Widening can take a split into the range. The break is in the text that is written again.
  if (!past && (placed.from < from || placed.to > to)) {
    for (const unit of splitUnits(plan)) {
      if (!(placed.from < unit.end && placed.to > unit.marker.to)) continue;
      if (plan.units.some((u) => u.marker.from === unit.marker.from && u.how !== undefined))
        continue;
      if (unit.own && placed.from <= unit.marker.from && unit.end <= placed.to) {
        plan.units.push({ ...unit, how: 'cancel' });
      } else {
        throw new EditError(THEIR_BREAK_CHANGED, 'no-legal-placement');
      }
    }
  }
  const full: Typing = {
    inner: placed.left + typing.inner + placed.right,
    trail: typing.trail,
  };
  const start = plan.changes.length;
  const createdBefore = plan.created.length;
  if (placed.from === placed.to) {
    const typedAt = typeAt(plan, placed.from, full, true);
    plan.changes.push({ from: typedAt.at, to: typedAt.at, insert: typedAt.text });
    if (typedAt.later) {
      plan.changes.push({
        from: typedAt.later.at,
        to: typedAt.later.at,
        insert: typedAt.later.text,
      });
    }
  } else replaceRange(plan, placed.from, placed.to, full);
  materialize(plan, start);
  carryFenceOpeners(plan, start, plan.created.slice(createdBefore));
  if (/^\r?\n/.test(full.inner)) plan.raw.push(...plan.created.slice(createdBefore));
  if (past) plan.exempt.push(...plan.created.slice(createdBefore));
}

/**
 * Gives the openers of new marks whose text starts with a fence at the start of a block their own
 * line now (format §3.3), not after the edit as other openers get it: in front of the fence on its
 * line, the opener would keep the fence from being read, and the code block from ending.
 */
function carryFenceOpeners(plan: Plan, start: number, ids: readonly string[]): void {
  const { text, markers } = plan;
  for (const change of plan.changes.slice(start)) {
    for (const id of ids) {
      const opener = new RegExp(`^((?:<!--[^]*?-->)*?)<!--(?:ins|sub) ${id}(?: [^]*?)?-->`).exec(
        change.insert,
      );
      if (!opener) continue;
      const end = opener[0].length;
      if (!/^(?:`{3,}|~{3,})/.test(change.insert.slice(end))) continue;
      if (lineStartKind(text, change.from, markers) !== 'block') continue;
      const prefix = text.slice(lineStart(text, change.from), change.from);
      const form = scaffold(prefix, plan.eol, afterBullet(text, change.from, markers));
      change.insert = change.insert.slice(0, end) + form + change.insert.slice(end);
    }
  }
}

/** Why a tracked change can't go in code, fenced, indented or in a code span, or in an HTML
 * comment (format §2.1). */
const IN_CODE = "A change inside code or an HTML comment can't be tracked here.";

/** Why a change on the line of an empty list item is refused when it would make code of it, as
 * Backspace after Enter does when it puts spaces for the bullet in front of the next item's: the
 * code is the change's own, so the words say what to do instead. */
const EMPTY_ITEM_IN_CODE =
  "This edit would turn the empty list item into code, so it can't be tracked.";

/** Why a change under a bullet that a pending line break turned into an underline is refused when
 * it would make code of it: the newest view reads the bullet as the underline of the text above it
 * (an empty item can't interrupt a paragraph), and the lines under it are indented four columns
 * past that text, which is code there (#143). */
const UNDERLINED_BULLET_IN_CODE =
  "Text typed under this bullet would be code, so it can't be tracked.";

/** Why a raw line break at the start of a bullet item's text, under text, is not written (#443): its
 * marker would stand on the bullet's line, which the file reads as an item and the newest view as
 * the underline of the text above it. */
const UNDERLINING_SPLIT =
  "A line break at the start of this bullet can't be tracked: the empty bullet would turn the text above it into a heading.";

/** The line of an empty list item, in a view. */
const EMPTY_ITEM = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/;

/**
 * How many openers with a carrier stand on a line where text of a change comes first (a space that
 * another person's insertion holds, as when it is typed at the start of the line after a paragraph
 * break inside that insertion). Deciding the change that holds the space leaves the opener with a
 * carrier or without one, so the line breaks that the carrier stands for are read in one order and
 * not in another (#108).
 */
function carriedBehindText(text: string, parsed: Parsed): number {
  let count = 0;
  // White space in the text of a change, and no part of a carrier (which holds the prefix of its
  // block's line).
  const inside = (at: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some(
        (s) =>
          s.content.from <= at &&
          at < s.content.to &&
          !(s.carrier && s.carrier.from <= at && at < s.carrier.to),
      ),
    ) &&
    !parsed.marks.some((mark) =>
      mark.segments.some((s) => s.carrier && s.carrier.from <= at && at < s.carrier.to),
    );
  for (const mark of parsed.marks) {
    for (const segment of mark.segments) {
      // Only the later segment of a change that another change's text parts.
      if (!segment.carrier || segment === mark.segments[0]) continue;
      const start = lineStart(text, segment.open.from);
      if (!/[ \t]/.test(text.slice(start, segment.open.from))) continue;
      for (let at = start; at < segment.open.from; at++) {
        if ((text[at] === ' ' || text[at] === '\t') && inside(at)) {
          count++;
          break;
        }
      }
    }
  }
  return count;
}

/** Throws when a marker this call wrote would not be read: it is in code or in an HTML comment.
 * That is the case for a mark it made, and for the marks of other people that it closed and
 * opened again around the new text. */
function checkMarks(plan: Plan, after: string, parsed: Parsed): void {
  // A list number with a marker right behind it and text after it is text to a reader that doesn't
  // know the markers, and a sibling item in the view when it stands at or left of the content of the
  // item above it: the edit wrote one where there was none (a change that took the line break and the
  // number of the next item, #248, walk seed 511). Typed numbers are the person's own.
  const bare = /^([ \t>]*)\d{1,9}[.)]<!--\/[a-z0-9]+--> /gm;
  const wrote = (re: RegExp, text: string) =>
    [...text.matchAll(re)].filter((m) => isSiblingNumber(text, m.index, m[1]?.length ?? 0)).length;
  if (
    wrote(bare, after) > wrote(bare, plan.text) ||
    carriedBehindText(after, parsed) > carriedBehindText(plan.text, plan.parsed)
  ) {
    throw new EditError("These changes can't be tracked together.", 'no-legal-placement');
  }
  const segments = new Map(parsed.marks.map((mark) => [mark.id, mark.segments.length]));
  const had = new Map(plan.parsed.marks.map((mark) => [mark.id, mark.segments.length]));
  const split = new Map<string, number>();
  for (const id of plan.split) split.set(id, (split.get(id) ?? 0) + 1);
  const unread =
    plan.created.some((id) => !segments.has(id)) ||
    [...split].some(([id, times]) => (segments.get(id) ?? 0) < (had.get(id) ?? 0) + times);
  if (unread) throw new EditError(IN_CODE, 'inside-code');
  // A line break that starts the text of a mark is text. An opener that stands alone on its line
  // after the prefix of a block, such as the line of an empty item, has the line break after it for
  // its carrier, which no view shows and no decision keeps.
  for (const id of plan.raw) {
    if (parsed.marks.find((mark) => mark.id === id)?.segments.some((s) => s.carrier)) {
      throw new EditError("These changes can't be tracked together.", 'no-legal-placement');
    }
  }
  // A segment of another person's mark that the edit made, whose text starts with a line break on
  // the line of a block's prefix (`2. ⏎> beta` cut after the prefix), has the same carrier, and the
  // break is in no view (#430). It is written as a replacement of the unit instead.
  const afterPrefix = (text: string, open: { from: number }) => {
    const line = text.slice(text.lastIndexOf('\n', open.from - 1) + 1, open.from);
    return /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/.test(line.replace(/<!--[^]*?-->/g, ''));
  };
  const carriers = (marks: Parsed['marks'], text: string) =>
    new Map(
      marks.map((mark) => [
        mark.id,
        mark.segments.filter((s) => s.carrier && s.open && afterPrefix(text, s.open)).length,
      ]),
    );
  const carried = carriers(plan.parsed.marks, plan.text);
  // (Not the author's own deletion that grew into the form of `coverBlocks`, which takes the rest
  // of an item's first line, the blank line and the indentation, and whose opener stands alone after
  // the marker by design (#1510, #1519): its line break is the deleted text's.)
  const grown = (id: string) =>
    ownNextForm.used &&
    parsed.marks.some(
      (mark) => mark.id === id && mark.kind === 'del' && mark.entry.by === plan.ctx.author.handle,
    );
  // (Nor an opener that started an item's text with text after it on its line, which the placement
  // gives its line once its list is loose, in a mark of as many segments as before, #1974.)
  const startedLine = new Set(
    plan.parsed.warnings.flatMap((w) => (w.code === 'line-start-marker' && w.id ? [w.id] : [])),
  );
  for (const [id, count] of carriers(parsed.marks, after)) {
    if (grown(id)) continue;
    if (startedLine.has(id) && segments.get(id) === had.get(id)) continue;
    if (count > (carried.get(id) ?? Infinity)) {
      throw new EditError("These changes can't be tracked together.", 'no-legal-placement');
    }
  }
  // Each break is read as long as it was written. It is not when the line it follows has another
  // prefix in the new text than in the old, because another change was made on the way.
  const limit = parsed.ledgerRange?.from;
  for (const mark of parsed.marks) {
    const length = plan.breaks.get(mark.id);
    const open = mark.segments[0]?.open;
    if (length === undefined || !open) continue;
    if (breakEnd(after, open.to, limit) - open.to !== length) {
      throw new EditError("These changes can't be tracked together.", 'no-legal-placement');
    }
  }
}

/**
 * Throws when the edit leaves a split whose break could read otherwise once the changes next to it
 * are decided, where the file had no such break of that split (format §3.4): two line breaks side
 * by side, read differently in different decision orders.
 */
function checkBreaks(plan: Plan, after: string, parsed: Parsed): void {
  const depends = breakComesToDepend(plan.text, plan.parsed, after, parsed, plan.markers);
  if (!depends) return;
  const words = pairWords(parsed, depends, plan.ctx.author, plan.ledger, plan.created);
  const error = new EditError(
    `This edit would leave ${words.pair}, so it can't be tracked.`,
    'no-legal-placement',
  );
  // Two splits of the author's, one of them made by the edit, the one depending on the other; or a
  // split the edit made that depends on another person's change (lines pasted into their item,
  // #2024): written again with the breaks between the typed lines as text (`breaksAsText`).
  const own = (id: string) => plan.ledger.marks[id]?.by === plan.ctx.author.handle;
  if (
    (own(depends.split) &&
      own(depends.other) &&
      (plan.created.includes(depends.split) || plan.created.includes(depends.other))) ||
    (own(depends.split) && plan.created.includes(depends.split) && !own(depends.other))
  ) {
    ownBreaksDepend.add(error);
  }
  throw error;
}

/** The message of a change that came out different from the edit. */
export const SELF_CHECK = "Track Changes can't record this edit without changing other text.";

/**
 * Looks at what the changes make of the file, as a last check: the newest text is the edits made
 * to the newest text, up to white space that Markdown ignores, and the original text is as it was.
 * A change that comes out different would damage the document without a word, so it is refused.
 * Edits past the ledger are looked at too: there, as in the body, a deleted CR alone would come
 * back as an LF that joins a CR in front of it into one CRLF (format §2.5).
 */
function selfCheck(
  plan: Plan,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
  views: Views,
): void {
  const { text } = plan;
  const view = views.newest(text);
  const edited = edits
    .map((edit) => ({
      from: view.map.fromSource(edit.from),
      to: view.map.fromSource(edit.to),
      insert: inEol(edit.insert, plan.eol),
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const intended = applyChanges(view.text, edited);
  const after = applyChanges(text, changes);
  // A change that touches a break takes all of it with the prefix of the next block, or the break
  // of a block that is deleted whole: only the letters, and their order, are compared. Where no
  // edit takes a line break away, so are the places of the line breaks among them, however many
  // there are: text that lands on another line than the one it was typed on reads otherwise, with
  // the same letters (#111).
  const lines = edited.every((edit) => !/[\r\n]/.test(view.text.slice(edit.from, edit.to)));
  // Digits count too where no edit takes a line break away, so that a lost line break between lines
  // that hold only numbers is seen (#418); not the number of a list item, which a deletion of a
  // block's text takes with its prefix.
  const letters = (s: string) =>
    s
      .replace(/\r\n?/g, '\n')
      .replace(lines ? /^[ \t>]*\d{1,9}[.)](?=[ \t]|$)/gm : /^$/g, '')
      .replace(lines ? /[^\p{L}\p{N}\n]+/gu : /[^\p{L}]+/gu, '')
      .replace(/\n+/g, '\n')
      .replace(/^\n|\n$/g, '');
  // The original text of a deletion has the line breaks of its payload, which are LF.
  const lf = (s: string) => s.replaceAll('\r\n', '\n').replace(/\n+$/, '');
  // Line breaks that were written plain are in the original text as well, as blank lines, and so
  // are the blank lines of a quote that end it, or that another blank line of the quote follows,
  // which are looked for only where the original texts differ otherwise, and only in the blocks
  // where they differ.
  const blank = (s: string) => s.replace(/\s*\n\s*/g, '\n').trim();
  const was = lf(views.original(text).text);
  const is = lf(views.original(after).text);
  // Blank lines of a quote right under a fence line: between a block of code and the block under
  // it, which no reader sees.
  const underFence = (s: string) =>
    s.replace(/^([ \t>]*(?:`{3,}|~{3,})[ \t]*\n)(?:[ \t]*>[ \t>]*\n)+/gm, '$1');
  const quiet = (s: string) => blank(underFence(withoutQuoteEnds(withoutQuoteRuns(s))));
  const quietly = () => {
    const [a, b] = differingBlocks(is, was);
    return quiet(a) === quiet(b);
  };
  const kept = plan.plain ? blank(is) === blank(was) || quietly() : is === was;
  // Most edits come out as they were meant, to the letter; the comparison of the letters is for
  // those that differ in white space.
  const now = views.newest(after).text;
  if ((now !== intended && letters(now) !== letters(intended)) || !kept) {
    throw new EditError(SELF_CHECK, 'no-legal-placement');
  }
}

/**
 * The lines of `a` and of `b` where the two differ, with the lines around them out to a line with
 * nothing on it, or to the edge of the text: what the readings of a quote's blank lines look at
 * (`blockQuoteAt`, `withoutQuoteEnds`, `withoutQuoteRuns`), which read the same in the lines that
 * are left out.
 */
function differingBlocks(a: string, b: string): [string, string] {
  const x = a.split('\n');
  const y = b.split('\n');
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (
    tail < x.length - head &&
    tail < y.length - head &&
    x[x.length - 1 - tail] === y[y.length - 1 - tail]
  ) {
    tail++;
  }
  const blank = (line: string | undefined) => /^[ \t]*\r?$/.test(line ?? '');
  while (head > 0 && !blank(x[head - 1])) head--;
  while (tail > 0 && !blank(x[x.length - tail])) tail--;
  return [x.slice(head, x.length - tail).join('\n'), y.slice(head, y.length - tail).join('\n')];
}

/** Whether the line of `view` that `position` (of the source) is on is an empty list item. */
function onEmptyItem(view: DocView, position: number): boolean {
  const at = view.map.fromSource(position);
  return EMPTY_ITEM.test(view.text.slice(lineStart(view.text, at), lineEnd(view.text, at)));
}

/**
 * Whether the line of `view` that `position` (of the source) is on comes under a bullet that a
 * split's marker stands on and that the view reads as the underline of the text above it: with, in
 * between, the lines of its break, blank or indented four columns, which are code there (#143).
 */
function underUnderliningBullet(text: string, view: DocView, position: number): boolean {
  const shown = view.text;
  const row = (start: number) => shown.slice(start, lineEnd(shown, start));
  const above = (start: number) => (start === 0 ? -1 : lineStart(shown, start - 1));
  const bare = (line: string) => /^[ \t>]*-[ \t]*$/.test(line);
  /** Whether a line is blank, or indented four columns past its quote markers. */
  const apart = (line: string) =>
    /^[ \t>]*$/.test(line) || /^(?:[ \t]{0,3}>[ \t]?)*(?: {4}|\t)/.test(line);
  let bullet = above(lineStart(shown, view.map.fromSource(position)));
  while (bullet >= 0 && !bare(row(bullet)) && apart(row(bullet))) bullet = above(bullet);
  if (bullet < 0 || !bare(row(bullet))) return false;
  const over = above(bullet);
  if (over < 0 || !underliningBullet(row(over), row(bullet))) return false;
  // The line of the file that the bullet is from holds the marker of the split.
  const source = view.map.toSource(bullet, 1);
  return text.slice(lineStart(text, source), lineEnd(text, source)).includes('<!--split ');
}

/** The words for a change whose markers would stand in indented code (format §2.1). */
function inCodeWords(text: string, edits: readonly TextChange[], views: Views): string {
  const view = views.newest(text);
  if (edits.some((edit) => onEmptyItem(view, edit.from))) return EMPTY_ITEM_IN_CODE;
  // Typed text with a line of four columns in it is code of its own, whatever stands above it.
  const plain = edits.filter((edit) => !/(?:^|\n)(?: {4}|\t)/.test(edit.insert));
  if (plain.some((edit) => underUnderliningBullet(text, view, edit.from))) {
    return UNDERLINED_BULLET_IN_CODE;
  }
  return IN_CODE;
}

/**
 * How many bullets there are that the newest view of `text` reads as the underline of the text above
 * (an empty item can't interrupt a paragraph) and that a split's marker stands on, which the file
 * reads as an item (#143, #443).
 */
function underliningSplits(text: string): number {
  const view = newestView(text);
  const shown = view.text;
  let count = 0;
  // Every line after the first of the body (front matter is no text above it), with the line before it.
  for (
    let start = shown.indexOf('\n', bodyStart(shown)) + 1;
    start > 0 && start <= shown.length;
    start = shown.indexOf('\n', start) + 1 || shown.length + 1
  ) {
    const line = shown.slice(start, lineEnd(shown, start));
    if (!/^[ \t>]*-[ \t]*$/.test(line)) continue;
    const over = lineStart(shown, start - 1);
    if (!underliningBullet(shown.slice(over, start - 1).replace(/\r$/, ''), line)) continue;
    const source = view.map.toSource(start, 1);
    if (text.slice(lineStart(text, source), lineEnd(text, source)).includes('<!--split ')) count++;
  }
  return count;
}

/**
 * `written`, the fine write of an edit, or an alert where it would put a split's marker on a bullet
 * that the file reads as an item and the newest view as the underline of the text above it, where
 * no write reads alike in both: the words say what to do (#443). Such a bullet that the file had
 * already (another person's break) is not the edit's, and its own edits stay.
 */
function noUnderliningSplit(text: string, written: TrackedEdits): TrackedEdits {
  if (!written.changes.some((change) => change.insert.includes('<!--split '))) return written;
  const after = applyChanges(text, written.changes);
  const now = underliningSplits(after);
  if (now > 0 && now > underliningSplits(text) && readsOtherMicromark(text, written.changes))
    throw new EditError(UNDERLINING_SPLIT, 'no-legal-placement');
  return written;
}

/** What `trackedEdits` gives: the changes of the file, and which marks they made or changed. */
export interface TrackedEdits {
  changes: TextChange[];
  /** The marks that are new. */
  markIds: string[];
  /** Marks of the author that grew or changed in place: an insertion that was typed in, a
   * deletion that took more text. */
  extendedIds: string[];
}

/** What a line of a view starts with before its text: quote markers, a bullet or a number with a
 * box, a heading's `#`s, indentation. */
export const LINE_PREFIX =
  /^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+))*[ \t]*/;

/** Text that starts a block of its own at the start of a line's text: a heading, a quote, a list
 * item, a fence, a table row or a thematic break. */
const STARTS_BLOCK =
  /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|```|~~~|\||(?:\*[ \t]*){3,}$|(?:-[ \t]*){3,}$|(?:_[ \t]*){3,}$)/;

/**
 * Throws when an edit inside another person's pending change of a block's type, quote or indent
 * would change what rejecting that change reads as the block's lines: a deletion of the whole text
 * of a line of a block of more than one line, a change of a line's prefix (a heading's `#`s, a
 * bullet, a box, `>`), or a line whose text, as the edit leaves it, starts what it didn't before:
 * a block of its own (`# `, `> `, `- `, `1. `, a fence, `|`), or white space that makes it code
 * once the change is rejected (four columns), or that moves the content of an item, and the
 * blocks under it out of the item, where the text follows a bullet in one reading of the change
 * and not as far in the other. The text of a line is judged as the edit leaves it, whatever was
 * typed, so that two edits can't come to what one may not. Typing words is fine, and so is
 * retyping the whole text of a block of one line.
 */
function checkBlockEdits(
  parsed: Parsed,
  edits: readonly TextChange[],
  author: Person,
  views: Views,
): void {
  const blocks = othersBlockChanges(parsed, author);
  if (blocks.length === 0) return;
  const view = views.newest(parsed.text);
  const { text } = view;
  for (const edit of edits) {
    for (const block of blocks) {
      const segment = block.segments.find(
        (s) => s.close && s.open.from <= edit.from && edit.to <= s.close.to,
      );
      if (!segment?.close) continue;
      const from = view.map.fromSource(edit.from);
      const to = view.map.fromSource(edit.to);
      const top = view.map.fromSource(segment.open.to);
      const bottom = view.map.fromSource(segment.close.from);
      // Where each line of the block starts, where its prefix ends (with the one space after its
      // last marker), where its text starts and where it ends.
      const lines: { start: number; lead: number; text: number; end: number }[] = [];
      for (let at = text.lastIndexOf('\n', top - 1) + 1; at <= bottom;) {
        const end = text.indexOf('\n', at) === -1 ? text.length : text.indexOf('\n', at);
        const prefix = LINE_PREFIX.exec(text.slice(at, end))?.[0] ?? '';
        const bare = prefix.replace(/[ \t]+$/, '');
        lines.push({
          start: at,
          lead: at + (bare === '' ? 0 : Math.min(prefix.length, bare.length + 1)),
          text: at + prefix.length,
          end: Math.min(end, bottom),
        });
        at = end + 1;
      }
      const wholeLine =
        lines.length > 1 &&
        from < to &&
        lines.some((line) => line.text < line.end && from <= line.text && line.end <= to);
      const prefix = from < to && lines.some((line) => from < line.lead && line.start < to);
      const line = lines.find((candidate) => candidate.lead <= from && from <= candidate.end);
      if (
        wholeLine ||
        prefix ||
        (line && startsOtherwise(text, line, from, to, edit.insert, block, segment))
      ) {
        throw decideFirst(parsed, block);
      }
    }
  }
}

/** How many columns of white space a text starts with: a tab goes to the next stop of four. */
function leadingColumns(text: string): number {
  let column = 0;
  for (const char of /^[ \t]*/.exec(text)?.[0] ?? '')
    column = char === '\t' ? column + 4 - (column % 4) : column + 1;
  return column;
}

/**
 * Whether the edit `[from, to)` → `insert` leaves the text of `line` (from the end of its prefix,
 * in the newest view `text`) starting otherwise, under another person's block change: with block
 * syntax, or with white space that makes it code, or that moves an item's content (see
 * `checkBlockEdits`).
 */
function startsOtherwise(
  text: string,
  line: { start: number; lead: number; end: number },
  from: number,
  to: number,
  insert: string,
  block: MarkRange,
  segment: Segment,
): boolean {
  const old = text.slice(line.lead, lineEnd(text, line.lead));
  const now =
    `${text.slice(line.lead, from)}${insert}${text.slice(to, lineEnd(text, to))}`.split('\n')[0] ??
    '';
  if (STARTS_BLOCK.test(now) && !STARTS_BLOCK.test(old)) return true;
  const columns = leadingColumns(now);
  if (columns <= leadingColumns(old)) return false;
  if (columns >= 4) return true;
  // Right after a bullet in one reading and not in the other (a box is text, a paragraph or a
  // heading has none, a number is wider): only an indent change keeps the same marker in both.
  const payload = segment.payload ?? block.payload ?? '';
  const was = /(?:^| )was=([a-z0-9]+)/.exec(payload)?.[1];
  if (was === 'indent') return false;
  const bullet =
    was === 'ul' ||
    was === 'ol' ||
    /(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(text.slice(line.start, line.lead));
  return bullet && blockUnder(text, line.start);
}

/**
 * Whether a block is under the item whose first line starts at `start` of `text`: a nested list,
 * a quote, a fence or a heading on an indented line, or an indented line after a blank line, as a
 * second paragraph. Lines of the item's paragraph, indented or lazy, are none.
 */
function blockUnder(text: string, start: number): boolean {
  let blank = false;
  for (let at = nextLineStart(text, start); at < text.length; at = nextLineStart(text, at)) {
    const line = text.slice(at, lineEnd(text, at));
    if (/^[ \t]*\r?$/.test(line)) {
      blank = true;
      continue;
    }
    if (leadingColumns(line) === 0) {
      if (blank || STARTS_BLOCK.test(line)) return false;
      continue;
    }
    if (blank || STARTS_BLOCK.test(line.trimStart())) return true;
  }
  return false;
}

/**
 * Throws when the edit put a line break, or the prefix that starts a line, into a pending change in
 * or at the edges of another person's pending change of a block's type, from the end of the block
 * before it to the start of the block after it (`blockEdges`): rejecting that change takes the
 * block's syntax from its lines, and what the block is and where it ends would depend on the other
 * change, as a new line after a heading is a paragraph of its own and after a list item more of the
 * item. For a numbered item that doesn't start at 1, also a break in the lines right above it,
 * where it doesn't go on with a numbered list in one of the views (`continuesList`). The ranges
 * are taken before the edit as well as after it, as the edit can move what touches the block. Also
 * when the edit put text in front of the change's opener on its line, or changed the container's
 * syntax there: rejecting the change needs its opener where a mark that starts the block stands,
 * after that syntax. Typing within a line of the block is fine.
 */
function checkBlockChanges(
  before: Parsed,
  after: string,
  read: Parsed,
  author: Person,
  views: Views,
  /** The edit's changes of the body, in offsets of the text before. */
  changes: readonly TextChange[],
): void {
  const blocks = othersBlockChanges(read, author);
  if (blocks.length === 0) return;
  const old = new Map(before.marks.map((mark) => [mark.id, mark]));
  for (const block of blocks) {
    const was = old.get(block.id);
    if (!was) continue;
    // Text left in front of the opener, or the container's syntax there taken away or changed (a
    // number for another number is the same syntax).
    const lost = opensBlock(before.text, was) && !opensBlock(after, block);
    if (lost || containerOf(before.text, was) !== containerOf(after, block)) {
      throw decideFirst(read, block);
    }
  }
  // A line break that a view reads in its text, or a line's prefix alone as its old text. A line
  // break that only carries a marker is in no view.
  const newestAfter = views.newest(after);
  let newestBeforeView: DocView | undefined;
  const breaksOf = (text: string, mark: MarkRange, view: DocView) => [
    ...viewBreaks(text, mark, view),
    ...mark.segments
      .filter((segment) => /^[ \t]*>[ \t>]*$/.test(segment.payload ?? ''))
      .map((segment) => segment.open.from),
  ];
  // The block of each block change with its edges, after the edit and, once asked for, before it.
  // For a numbered item that doesn't start at 1, now or once the change is rejected, also where the
  // lines right above it start that touch it (`touchingAbove`), as a break there can end the list
  // that it goes on with, and the start of its line, to read that by.
  type Edges = Range & { above: number; top: number; delimiter: string | undefined };
  // Where none of the edit's changes stands in the lines above a block, or at the line break in
  // front of it, those lines read the same before the edit and after it, and their breaks count
  // the same: they aren't read. A change in the block or below it leaves them as they are; one
  // above them stands apart where a blank line that no pending change wrote comes between
  // (`blankBetween`).
  // So it is where the edit only types or takes out words after the start of a line's text: no
  // line break, and every line it changes is the same kind of line after it (`lineKind`).
  const words = () => {
    const lines = new Map<number, TextChange[]>();
    for (const change of changes) {
      if (
        change.insert.includes('\n') ||
        before.text.slice(change.from, change.to).includes('\n')
      ) {
        return false;
      }
      const start = lineStart(before.text, change.from);
      lines.set(start, [...(lines.get(start) ?? []), change]);
    }
    for (const [start, edits] of lines) {
      const was = before.text.slice(start, lineEnd(before.text, start));
      let now = was;
      for (const edit of edits.toSorted((a, b) => b.from - a.from)) {
        now = now.slice(0, edit.from - start) + edit.insert + now.slice(edit.to - start);
      }
      if (lineKind(withoutMarkers(was)) !== lineKind(withoutMarkers(now))) return false;
    }
    return true;
  };
  let typing: boolean | undefined;
  const quiet = new Map<string, boolean>();
  const apart = (was: MarkRange | undefined) => {
    if (!was) return false;
    if ((typing ??= changes.length > 0 && words())) return true;
    let value = quiet.get(was.id);
    if (value === undefined) {
      const first = was.segments[0];
      const top = first ? lineStart(before.text, first.open.from) : 0;
      value =
        changes.length > 0 &&
        changes.every(
          (change) =>
            change.from > top ||
            (change.to < top && blankBetween(before.text, before, change.to, top)),
        );
      quiet.set(was.id, value);
    }
    return value;
  };
  const edges = (text: string, parsed: Parsed, block: MarkRange): Edges => {
    const first = block.segments[0];
    const last = block.segments.at(-1);
    if (!first || !last) return { from: 0, to: -1, above: 0, top: 0, delimiter: undefined };
    const top = lineStart(text, first.open.from);
    const range = blockEdges(text, top, (last.close ?? last.open).to);
    const was = /(?:^| )was=(?:ol|task)=([^ ]*)/.exec(first.payload ?? block.payload ?? '')?.[1];
    const delimiter =
      numberedFromTwo(text.slice(top, first.open.from)) ??
      (was === undefined ? undefined : numberedFromTwo(was.replaceAll('\\x20', ' ')));
    const above =
      delimiter && !apart(old.get(block.id))
        ? Math.min(range.from, linesAboveStart(text, parsed, top))
        : range.from;
    return { ...range, above, top, delimiter };
  };
  const reachBefore = new Map<string, Edges>();
  const edgesBefore = (block: MarkRange) => {
    let range = reachBefore.get(block.id);
    if (!range) {
      range = edges(before.text, before, block);
      reachBefore.set(block.id, range);
    }
    return range;
  };
  // Where the edit changed the body: what it has in common before and after, at either end. The
  // range of a block before the edit counts too, as the text after it has it: a line break that
  // the edit put in the lines that touched the block can part them from it. Worked out once a
  // change holds a break that can be in such a range.
  let changed: { head: number; endBefore: number; endAfter: number; shift: number } | undefined;
  const changedStretch = () => {
    if (changed) return changed;
    const bodyBefore = before.text.slice(0, before.ledgerRange?.from ?? before.text.length);
    const bodyAfter = after.slice(0, read.ledgerRange?.from ?? after.length);
    const most = Math.min(bodyBefore.length, bodyAfter.length);
    let head = 0;
    while (head < most && bodyBefore.charCodeAt(head) === bodyAfter.charCodeAt(head)) head++;
    let tail = 0;
    while (
      tail < most - head &&
      bodyBefore.charCodeAt(bodyBefore.length - 1 - tail) ===
        bodyAfter.charCodeAt(bodyAfter.length - 1 - tail)
    ) {
      tail++;
    }
    changed = {
      head,
      endBefore: bodyBefore.length - tail,
      endAfter: bodyAfter.length - tail,
      shift: bodyAfter.length - bodyBefore.length,
    };
    return changed;
  };
  // A range's start or end in the stretch the edit changed, or at its edge, keeps to the side of it
  // away from what was typed there: text typed at the end of the block before, or at the start of
  // the block after, is not between them.
  const carried = (position: number, end: boolean) => {
    const stretch = changedStretch();
    if (position < stretch.head) return position;
    if (position > stretch.endBefore) return position + stretch.shift;
    return end ? stretch.head : stretch.endAfter;
  };
  // The body grew or shrank by this much: a range of the text before carries over to somewhere in
  // that range moved by up to it, which rules out most breaks without working out the stretch.
  const shift =
    (read.ledgerRange?.from ?? after.length) - (before.ledgerRange?.from ?? before.text.length);
  const spans = blocks.map((block) => {
    const now = edges(after, read, block);
    const was = old.get(block.id);
    const range = was ? edgesBefore(was) : undefined;
    return {
      block,
      was,
      now,
      range,
      from: range ? Math.min(now.above, range.above + Math.min(0, shift)) : now.above,
      to: range ? Math.max(now.to, range.to + Math.max(0, shift)) : now.to,
      reach: undefined as Edges | undefined,
      counts: undefined as { after: () => boolean; before: () => boolean } | undefined,
    };
  });
  const reachOf = (span: (typeof spans)[number]) => {
    if (span.reach) return span.reach;
    const { now, range } = span;
    span.reach = range
      ? {
          ...now,
          from: Math.min(now.from, carried(range.from, false)),
          to: Math.max(now.to, carried(range.to, true)),
          above: Math.min(now.above, carried(range.above, false)),
        }
      : now;
    return span.reach;
  };
  // The breaks of a change that count against a block change: those in its range, and those in
  // the lines right above a numbered item from 2 when, in some decision of the changes there, it
  // does not go on with a numbered list (`listGoesOnEveryWay`), so that a break there decides
  // whether it is an item or text. The decisions take in the newest view and the original view,
  // and others that the two don't read: a split above that one change ends the list with, and a
  // line typed under it that starts it again. Whether those lines count is worked out once for
  // each block and each side of the edit, and only once a break stands in them.
  const everyWay = (
    text: string,
    parsed: Parsed,
    newest: () => DocView,
    original: () => DocView,
    range: Edges,
    mark: MarkRange,
  ) => {
    let value: boolean | undefined;
    return () =>
      (value ??= listGoesOnEveryWay(
        text,
        parsed,
        newest(),
        original,
        range.top,
        range.delimiter ?? '.',
        mark.segments[0]?.payload ?? mark.payload ?? '',
      ));
  };
  const aboveCounts = (span: (typeof spans)[number]) => {
    if (span.counts) return span.counts;
    const { block, was, now, range } = span;
    const newestBefore = () => (newestBeforeView ??= views.newest(before.text));
    const every = everyWay(
      after,
      read,
      () => newestAfter,
      () => views.original(after),
      now,
      block,
    );
    const everyBefore =
      range && was
        ? everyWay(before.text, before, newestBefore, () => views.original(before.text), range, was)
        : undefined;
    span.counts = { after: () => !every(), before: () => !everyBefore?.() };
    return span.counts;
  };
  // A change counts by its line breaks, and in the lines above a numbered item from 2 also where
  // it stands at the start of a line (`lineStartsTouched`): it can make the line an item, or not.
  interface Stands {
    breaks: number[];
    starts: number[];
  }
  const counted = (text: string, at: Stands, range: Edges, above: () => boolean) =>
    at.breaks.filter((position) => {
      if (range.from <= position && position <= range.to) {
        // Not the break of a deletion of a whole block in front of this one (`onlyMarkers`).
        return position >= range.top || !onlyMarkers(text, position);
      }
      return range.above <= position && position < range.from && above();
    }).length +
    at.starts.filter(
      (position) =>
        range.above <= position &&
        position < range.from &&
        !at.breaks.includes(position) &&
        above(),
    ).length;
  // Where the lines above a numbered item from 2 are read, after the edit and before it.
  const aboveSpans = spans.filter(
    (span) => span.now.above < span.now.from || (span.range && span.range.above < span.range.from),
  );
  const standsAt = (text: string, parsed: Parsed, mark: MarkRange, view: () => DocView) => {
    const breaks = breaksOf(text, mark, view());
    const near = mark.segments.some((segment) =>
      aboveSpans.some((span) => span.from <= segment.open.from && segment.open.from <= span.to),
    );
    const starts = near ? lineStartsTouched(text, parsed, mark, view()) : [];
    return { breaks, starts };
  };
  for (const mark of read.marks) {
    if (
      mark.kind !== 'ins' &&
      mark.kind !== 'del' &&
      mark.kind !== 'sub' &&
      mark.kind !== 'split'
    ) {
      continue;
    }
    const now = standsAt(after, read, mark, () => newestAfter);
    if (now.breaks.length === 0 && now.starts.length === 0) continue;
    const positions = [...now.breaks, ...now.starts];
    let had: Stands | undefined;
    for (const [i, block] of blocks.entries()) {
      const span = spans[i];
      if (!span || !positions.some((position) => span.from <= position && position <= span.to)) {
        continue;
      }
      const count = counted(after, now, reachOf(span), aboveCounts(span).after);
      if (count === 0) continue;
      const prior = old.get(mark.id);
      had ??= prior
        ? standsAt(
            before.text,
            before,
            prior,
            () => (newestBeforeView ??= views.newest(before.text)),
          )
        : { breaks: [], starts: [] };
      const was = old.get(block.id);
      const counts =
        was && prior ? counted(before.text, had, edgesBefore(was), aboveCounts(span).before) : 0;
      if (count > counts) {
        // On the block's own lines, or only in the lines next to it.
        const first = block.segments[0];
        const last = block.segments.at(-1);
        const from = first ? lineStart(after, first.open.from) : 0;
        const to = last ? lineEnd(after, (last.close ?? last.open).to) : after.length;
        throw decideFirst(
          read,
          block,
          !positions.some((position) => from <= position && position <= to),
        );
      }
    }
  }
}

/** The pending changes of a block's type, quote or indent that are not `author`'s. */
function othersBlockChanges(parsed: Parsed, author: Person): MarkRange[] {
  return parsed.marks.filter(
    (mark) =>
      mark.kind === 'fmt' &&
      mark.entry.by !== author.handle &&
      mark.segments.some((segment) => /(?:^| )was=/.test(segment.payload ?? mark.payload ?? '')),
  );
}

/** Whether each opener of a block change stands where a mark that starts the block does, after
 * the container's syntax and other markers only, as rejecting it needs (format §2.6). */
function opensBlock(text: string, mark: MarkRange): boolean {
  return mark.segments.every((segment) =>
    CONTAINER_PREFIX.test(
      text.slice(lineStart(text, segment.open.from), segment.open.from).replace(/<!--.*?-->/g, ''),
    ),
  );
}

/** The container's syntax in front of each opener of a block change, without markers, and with its
 * numbers as `#`. */
function containerOf(text: string, mark: MarkRange): string {
  return mark.segments
    .map((segment) =>
      shape(withoutMarkers(text.slice(lineStart(text, segment.open.from), segment.open.from))),
    )
    .join('|');
}

/** The refusal of an edit under another person's block change, or `next` to it. */
function decideFirst(parsed: Parsed, block: MarkRange, next = false): EditError {
  const name = parsed.ledger.people.find((person) => person.handle === block.entry.by)?.name;
  return new EditError(
    next
      ? `This edit can't be tracked beside ${name ?? block.entry.by}'s change to the block next to it.`
      : `This edit can't be tracked inside ${name ?? block.entry.by}'s change to this block.`,
    'no-legal-placement',
  );
}

/**
 * Several edits to one file, each in offsets of `text` and none touching another, as tracked
 * changes by `ctx.author`: one list of changes for the text and the ledger, the ids of the marks
 * that are new, and those of the author's marks that changed.
 *
 * @throws EditError as `trackedEdit` does.
 */
export function trackedEdits(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits {
  const recorded = recordIds(ctx);
  return prefixChecked(text, edits, ctx.author.handle, (on, these, first) =>
    trackedEditsOnce(on, these, first ? recorded.ctx : recorded.replay()),
  );
}

/** `trackedEdits`, the blocks of `prefixCover` taken where `prefixWritten` allows them. */
function trackedEditsOnce(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits {
  // Under a div's fence but not at its line's content column, at a heading, or beside another
  // person's opener alone under the fence: as before #2268 (#2286).
  const writeOnce = (on: string, asked: readonly TextChange[], made: EditContext) =>
    asked.some((edit) => offFenceColumn(on, edit))
      ? withoutFenceStarts(() => editsWidening(on, asked, made, true))
      : editsWidening(on, asked, made, true);
  // The ids the write draws, for the same insertion at another place to draw again (#2448).
  const recorded = recordIds(ctx);
  // A replacement that `coverBreaks` took to the end of a setext underline at the body's end
  // (#2427) is checked, in every write tried here: where the file then reads otherwise, it is
  // written as before, wide, with the same ids.
  const writeOf = (on: string, asked: readonly TextChange[], made: EditContext): TrackedEdits => {
    let written: TrackedEdits;
    let used: boolean;
    // A table's writers write again through here (\`withPipes\`, the trial writes of
    // \`table-widen.ts\`), so each flag is given back as it was on entry, not reset.
    const usedBefore = underlineClampUsed;
    underlineClampUsed = false;
    try {
      written = writeOnce(on, asked, made);
      used = underlineClampUsed;
    } finally {
      underlineClampUsed = usedBefore;
    }
    if (!used || !readsOtherOnce(on, written.changes)) return written;
    const off = underlineClampOff;
    underlineClampOff = true;
    try {
      return writeOnce(on, asked, recorded.replay());
    } finally {
      underlineClampOff = off;
      underlineClampUsed = usedBefore;
    }
  };
  const taken = theirsTakenInSoFar();
  // Another person's mark was in the way of a write on a lazy line: another writer's write, or its
  // refusal, is not the answer: their change is theirs to accept, or their comment kept by an edit
  // without tracking, as where no writer makes one (#2445).
  // Only where the file's write folds another person's mark: another writer's write that keeps it
  // stands.
  const theirsInTheWay = (made: TrackedEdits) => {
    if (theirsTakenInSoFar() === taken) return;
    if (!foldsTheirs(text, edits, made.changes, ctx)) return;
    if (theirsTakenInMessage() !== TAKES_IN) {
      throw new EditError(THEIRS_TAKEN_IN, 'no-legal-placement');
    }
    // Only their comments are in the way, and the edit without tracking would hide them in code
    // too: that is the refusal, which names whose comments they are (#2465's review).
    if (edits.length === 1) {
      try {
        untrackedEdit(text, edits[0]!, { dialect: ctx.dialect });
      } catch (error) {
        if (error instanceof EditError && error.code === 'would-hide-marks' && error.marks) {
          throw error;
        }
      }
    }
    throw new EditError(TAKES_IN, 'no-legal-placement');
  };
  return withDialect(ctx.dialect, () => {
    const narrow = breakAfterHardBreak(text, edits, ctx);
    if (narrow) return narrow;
    let written: TrackedEdits;
    try {
      written = frontChecked(
        text,
        () => writeOf(text, edits, recorded.ctx),
        () => writeOf(text, edits, recorded.replay()),
      );
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      const bare = leadWrittenAsNothing(text, edits, ctx, undefined);
      if (bare) return bare;
      throw error;
    }
    // The author's insertion with their split right after its opener, at the end of a line of
    // quote marks only: the two are one suggestion, decided together (format §3.4, #2526).
    if (ctx.group === undefined && splitAtMarksLine(text, written, ctx)) {
      const group = newId(idsIn(text), ctx.random);
      const again = writeOf(text, edits, { ...recorded.replay(), group });
      if (splitAtMarksLine(text, again, { ...ctx, group })) written = again;
    }
    const lead = leadWrittenAsNothing(text, edits, ctx, written);
    const kept = () => keptOut(text, edits, ctx, written, writeOf, () => recorded.replay());
    let outside: TrackedEdits | undefined;
    if (!lead) {
      try {
        outside = foldsAround(text, edits, written, ctx);
      } catch (error) {
        // Asked only where no other write keeps their marks out either.
        outside = error instanceof EditError ? kept() : undefined;
        if (!outside) throw error;
      }
    }
    const made = besideGrid(
      text,
      ctx,
      lead ?? outside ?? kept() ?? written,
      () => edits,
      () =>
        edits.length === 1 ? untrackedEdit(text, edits[0]!, { dialect: ctx.dialect }) : undefined,
    );
    theirsInTheWay(made);
    return made;
  });
}

/** The first words of the refusal of a write that would take another person's change around the
 * edit into the author's (#2472): the editor asks to accept their change first. */
export const TAKES_THEIRS = 'Tracking this change would take';

/** Whether a write may fold another person's change that holds the edit (#2472); off only in the
 * test that compares with the writes before it. */
let askAround = true;

/** `run` as the writer wrote before #2472. */
export function withoutAskAround<T>(run: () => T): T {
  const was = askAround;
  askAround = false;
  try {
    return run();
  } finally {
    askAround = was;
  }
}

/** Whether only a line's containers (quote markers, a list's marker, a task's box) and markers of
 * changes stand in front of `at` on its line. */
function atTextStart(text: string, at: number): boolean {
  const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at).replace(/<!--[^]*?-->/g, '');
  return /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?$/.test(line);
}

/**
 * A write that takes into its old text another person's pending insertion or replacement whose
 * new text holds every edit (#2472): the text from a line's start to their closer deleted, where
 * the fine form would start the rest of the line with their closer, an HTML block. Accepting the
 * author's change would accept theirs. It is written instead as a deletion of the line break and
 * the word inside their text, and the author's own line break after their closer
 * (`is<!--del p2bd \n- bee--><!--/n8fx--><!--split k3x9-->⏎-  cat`), where that reads as the
 * newest view in every order and keeps their marks; where it doesn't, it is refused with words
 * that name whose changes it would take, and the ids of those marks, which the editor asks to
 * accept first. Nothing where the write keeps their marks.
 */
function foldsAround(
  text: string,
  edits: readonly TextChange[],
  written: TrackedEdits,
  ctx: EditContext,
): TrackedEdits | undefined {
  // Deletions only: text typed or pasted there is #2472's next step (a paste of items falls back
  // to other writes when a step is refused).
  if (!askAround || edits.length === 0 || written.changes.length === 0) return;
  // White space typed over the text there is its deletion, where the newest view reads alike: a
  // line's text starts at its first character that isn't white space.
  const typed = edits;
  edits = edits.map((edit) => spacesAsDeletion(text, edit));
  if (edits.some((edit) => edit.insert !== '' || edit.from === edit.to)) return;
  const from = edits.reduce((least, edit) => Math.min(least, edit.from), Infinity);
  const to = edits.reduce((most, edit) => Math.max(most, edit.to), -Infinity);
  // Cheap first: at a line's text start, and a write that reaches back past the edit (a fine
  // deletion's markers stand at it): no other key reads the marks again.
  if (!atTextStart(text, from) || !written.changes.some((change) => change.from < from)) return;
  const parsed = parse(text);
  // Their change holds the edits, and the write changes its opener.
  const around = parsed.marks.filter(
    (mark) =>
      mark.entry.by !== ctx.author.handle &&
      (mark.kind === 'ins' || mark.kind === 'sub' || mark.kind === 'hl' || mark.kind === 'cmt') &&
      // A move's copy is taken whole, with its other half, by design (#1517).
      mark.entry.move === undefined &&
      mark.segments.some(
        (segment) =>
          segment.close !== undefined &&
          segment.open.to <= from &&
          to <= segment.close.from &&
          // (All of their text taken is no edit inside it: a move's copy deleted whole, say.)
          !(from <= segment.content.from && to >= segment.close.from) &&
          atTextStart(text, from) &&
          written.changes.some(
            (change) => change.from < segment.open.to && segment.open.from < change.to + 1,
          ),
      ),
  );
  if (around.length === 0) return;
  const after = parse(applyChanges(text, written.changes));
  const folded = around.filter(
    (mark) => !after.marks.some((m) => m.id === mark.id && m.kind === mark.kind),
  );
  if (folded.length === 0) return;
  // White space typed over the text: the deletion's own write, where it keeps their marks.
  if (edits.some((edit, i) => edit !== typed[i])) {
    try {
      const deleted = trackedEdits(text, edits, ctx);
      if (keepsTheirs(text, deleted, folded)) return deleted;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  const outside = breakOutside(text, edits, folded, ctx) ?? lineRetyped(text, edits, folded, ctx);
  if (outside) return outside;
  const names = [...new Set(folded.map((mark) => mark.entry.by))].map(
    (by) => `${parsed.ledger?.people.find((person) => person.handle === by)?.name ?? by}’s`,
  );
  const whose =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
  const changes = folded.length === 1 ? 'pending change' : 'pending changes';
  throw new EditError(
    `${TAKES_THEIRS} ${whose} ${changes} into yours.`,
    'no-legal-placement',
    folded.map((mark) => mark.id),
  );
}

/** `edit`, white space typed over text, as the deletion of that text, where the newest view reads
 * alike either way; `edit` as it is otherwise. */
function spacesAsDeletion(text: string, edit: TextChange): TextChange {
  if (edit.from === edit.to || !/^[ \t]+$/.test(edit.insert)) return edit;
  const deletion = { ...edit, insert: '' };
  const view = newestView(text);
  const read = (change: TextChange) =>
    readHtmlPlain(
      applyChanges(view.text, [
        {
          from: view.map.fromSource(change.from),
          to: view.map.fromSource(change.to),
          insert: change.insert,
        },
      ]),
    );
  return read(edit) === read(deletion) ? deletion : edit;
}

/**
 * Whether `written` makes exactly two marks of the author's, an insertion and a split whose opener
 * stands right after the insertion's, at the end of a line of quote marks only (`><!--ins …--><!--split
 * …-->⏎> x<!--/…-->`). Decided alone there, the split would leave the opener alone on its line or
 * at the start of the text's line, so it goes with its insertion as one suggestion (format §3.4,
 * #2526). With `ctx.group`, both must be of it.
 */
function splitAtMarksLine(text: string, written: TrackedEdits, ctx: EditContext): boolean {
  const before = new Set(parse(text).marks.map((mark) => mark.id));
  const result = applyChanges(text, written.changes);
  const made = parse(result).marks.filter((mark) => !before.has(mark.id));
  const ins = made.find((mark) => mark.kind === 'ins');
  const split = made.find((mark) => mark.kind === 'split');
  if (made.length !== 2 || !ins || !split) return false;
  if (ins.segments.length !== 1 || split.segments.length !== 1) return false;
  if (![ins, split].every((mark) => mark.entry.by === ctx.author.handle)) return false;
  if (ctx.group !== undefined && ![ins, split].every((mark) => mark.entry.group === ctx.group)) {
    return false;
  }
  const open = ins.segments[0]!.open;
  if (split.segments[0]!.open.from !== open.to) return false;
  const lineStart = result.lastIndexOf('\n', open.from - 1) + 1;
  return /^(?: {0,3}>[ \t]?)+$/.test(result.slice(lineStart, open.from));
}

/**
 * The narrower write of a deletion at a line's text start whose fine form folds `folded`, other
 * people's changes around it (#2472): the line break before the line and the deleted text, inside
 * their text, deleted, and the same break typed after their closer, which is then the author's own.
 * The two are one suggestion (a group), decided together. Only for one deletion followed on its line
 * by closers of the folded marks, with nothing but white space between, the split after the last of
 * them; and only where the write keeps their marks, adds no warning, and reads as the newest view,
 * in the file and in every order of decisions near it.
 */
function breakOutside(
  text: string,
  edits: readonly TextChange[],
  folded: readonly MarkRange[],
  ctx: EditContext,
): TrackedEdits | undefined {
  const [edit] = edits;
  if (!edit || edits.length !== 1) return undefined;
  // Their segments that hold the edit, and the closers of folded marks after it, with only white
  // space between (Dee's insertion inside Cy's, both closing after the word): the split goes after
  // the last of them.
  const holding = folded
    .flatMap((mark) => mark.segments)
    .filter((s) => s.close !== undefined && s.open.to <= edit.from && edit.to <= s.close.from);
  const closers = new Map(holding.map((s) => [s.close!.from, s.close!.to]));
  let splitAt: number | undefined;
  for (let at = edit.to; ;) {
    while (text[at] === ' ' || text[at] === '\t') at++;
    const end = closers.get(at);
    if (end === undefined) break;
    splitAt = at = end;
  }
  if (splitAt === undefined) return undefined;
  // Back over the line's containers and the blank lines above it, to the end of the text before.
  let brk = text.lastIndexOf('\n', edit.from - 1);
  while (brk > 0) {
    const above = text.lastIndexOf('\n', brk - 1);
    if (!/^[ \t>]*\r?$/.test(text.slice(above + 1, brk))) break;
    brk = above;
  }
  if (brk <= 0) return undefined;
  if (text[brk - 1] === '\r') brk--;
  const prefix = text.slice(brk, edit.from);
  if (holding.some((s) => brk < s.content.from) || prefix.includes('<!--')) return undefined;
  const plan: TextChange[] = [
    { from: brk, to: edit.to, insert: '' },
    { from: splitAt, to: splitAt, insert: prefix },
  ];
  // One suggestion: alone, the deletion leaves the word's item without its text, and the split
  // a line that reads as neither the old nor the new.
  const group = ctx.group ?? newId(idsIn(text), ctx.random);
  let written: TrackedEdits;
  try {
    written = trackedEdits(text, plan, { ...ctx, group });
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  return keepsTheirs(text, written, folded) ? written : undefined;
}

/** Whether `written` keeps `folded`, other people's changes, as they were, and adds no warning and
 * no escape, and reads as the newest view, in the file and in every order of decisions near it. */
function keepsTheirs(text: string, written: TrackedEdits, folded: readonly MarkRange[]): boolean {
  const result = applyChanges(text, written.changes);
  const after = parse(result);
  if (after.warnings.length > parse(text).warnings.length) return false;
  const kept = (mark: MarkRange) =>
    after.marks.some(
      (m) => m.id === mark.id && m.kind === mark.kind && m.entry.by === mark.entry.by,
    );
  const escapes = (file: string) => file.split('<!-\\-').length;
  if (!folded.every(kept) || escapes(result) > escapes(text)) return false;
  if (readsOtherMicromark(text, written.changes)) return false;
  const first = written.changes.reduce((least, change) => Math.min(least, change.from), Infinity);
  const last = written.changes.reduce(
    (most, change) => Math.max(most, change.from + change.insert.length),
    -Infinity,
  );
  return !ordersReadOtherwiseNear(result, first, last);
}

/**
 * The narrower write of a deletion at a soft line's text start, inside other people's changes
 * (`folded`) that close later on the line (#2472): the author's replacement inside their text, from
 * the line break before the line to the next marker on it or the line's end, whose new text is the
 * break and the rest of the line, so that no marker starts the line and their closers stay as they
 * were. Only where the line goes on a paragraph (no blank line above it), and the write keeps their
 * marks (`keepsTheirs`).
 */
function lineRetyped(
  text: string,
  edits: readonly TextChange[],
  folded: readonly MarkRange[],
  ctx: EditContext,
): TrackedEdits | undefined {
  const [edit] = edits;
  if (!edit || edits.length !== 1) return undefined;
  let brk = text.lastIndexOf('\n', edit.from - 1);
  if (brk <= 0) return undefined;
  const above = text.lastIndexOf('\n', brk - 1);
  if (/^[ \t>]*\r?$/.test(text.slice(above + 1, brk))) return undefined;
  if (text[brk - 1] === '\r') brk--;
  const end = lineEnd(text, edit.to);
  const marker = text.indexOf('<!--', edit.to);
  const stop = marker >= 0 && marker < end ? marker : end;
  if (!/\S/.test(text.slice(edit.to, stop))) return undefined;
  const holding = folded
    .flatMap((mark) => mark.segments)
    .filter((s) => s.close !== undefined && s.content.from <= brk && stop <= s.close.from);
  if (holding.length === 0 || text.slice(brk, edit.from).includes('<!--')) return undefined;
  const plan: TextChange[] = [
    { from: brk, to: stop, insert: text.slice(brk, edit.from) + text.slice(edit.to, stop) },
  ];
  let written: TrackedEdits;
  try {
    written = trackedEdits(text, plan, ctx);
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  return keepsTheirs(text, written, folded) ? written : undefined;
}

/**
 * A line break typed right after a hard break's backslash (text typed before it too), where
 * another person has a mark on the break's line or the next (#2478): the backslash, the break and that line's
 * first letter (or entity) are replaced, with the typed text after the backslash, so that the
 * change stops in front of their mark, which stays as it is. The fine write of the edit as typed can't place the opener after the backslash, which
 * would escape it, and the widening would take the whole next line, the mark with it. Undefined
 * where that write is refused, or the edit is any other.
 */
function breakAfterHardBreak(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits | undefined {
  const [edit] = edits;
  if (edits.length !== 1 || !edit || edit.from !== edit.to || !/[\r\n]/.test(edit.insert)) {
    return undefined;
  }
  const at = edit.from;
  // Typed after a backslash break, or in front of a break of two spaces or more (#2535).
  const spaces = / {2,}(?=\r?\n)/y;
  spaces.lastIndex = at;
  const twoSpaces = text[at - 1] !== ' ' && spaces.test(text);
  const backslash = text[at - 1] === '\\' && /^[\r\n]/.test(text.slice(at, at + 1));
  if (!backslash && !twoSpaces) return undefined;
  // A backslash escaped by another is no hard break.
  if (backslash && /(?<!\\)(?:\\\\)*\\$/.test(text.slice(Math.max(0, at - 64), at - 1))) {
    return undefined;
  }
  const from = backslash ? at - 1 : at;
  const breakAt = backslash ? at : spaces.lastIndex;
  const next = breakAt + (text.startsWith('\r\n', breakAt) ? 2 : 1);
  // Only a hard break inside one paragraph: the next line goes on with the same quote marks and
  // starts no block (C1 of #2510's second review); a write across a block's end would leave a
  // decision of one of its marks alone with a line that neither view has.
  const lineFrom = lineStart(text, from);
  const nextLine = text.slice(next, lineEnd(text, next));
  const nextLead = /^[ \t>]*/.exec(nextLine)?.[0] ?? '';
  const quotes = (lead: string) => lead.replace(/[^>]/g, '').length;
  // The break's line's container marks: quote marks, indents and an item's marker.
  const ownLead =
    /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))*/.exec(text.slice(lineFrom, from))?.[0] ?? '';
  if (quotes(nextLead) !== quotes(ownLead)) return undefined;
  const startsBlock = (line: string) =>
    /^(?:#{1,6}(?:[ \t]|$)|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|```|~~~|<|\||=+[ \t]*$|(?:[-*_][ \t]*){3,}$)/.test(
      line,
    );
  if (startsBlock(nextLine.slice(nextLead.length))) return undefined;
  // The break's own block is a paragraph (C1′ of #2510's third review): not an ATX heading's line,
  // nor the text of a setext heading, nor a table's header row, whose underline or delimiter row
  // comes after it before the paragraph's next blank line.
  if (/^#{1,6}(?:[ \t]|$)/.test(text.slice(lineFrom + ownLead.length, from))) return undefined;
  for (let at = next; at < text.length;) {
    const end = lineEnd(text, at);
    const line = text.slice(at, end).replace(/^[ \t>]*/, '');
    if (line.trim() === '') break;
    if (
      /^(?:=+|-+)[ \t]*$/.test(line) ||
      (/^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(line) && line.includes('|'))
    ) {
      return undefined;
    }
    at = end + (text.startsWith('\r\n', end) ? 2 : 1);
  }
  // No line the typed text makes starts a block (m1′ of the same review): a heading, an item, a
  // quote, a fence or a rule typed after the break would end the paragraph there.
  if (
    edit.insert
      .split(/\r?\n/)
      .slice(1)
      .some((line) => {
        // Past the container's own marks: a quote mark beyond them starts a quote.
        const own = line.startsWith(nextLead) ? line.slice(nextLead.length) : line.trimStart();
        return startsBlock(own) || own.startsWith('>');
      })
  ) {
    return undefined;
  }
  // Every line the typed text makes inside a quote or an item carries its marks (I2 of the same
  // review): a blank line typed there, or one of only its marks (I2′ of the third), would leave a
  // line out of the container where one split is rejected alone.
  const inner = edit.insert.split(/\r?\n/).slice(1, -1);
  if (
    ownLead.length > 0 &&
    inner.some((line) => !line.startsWith(nextLead) || /^[ \t>]*$/.test(line))
  ) {
    return undefined;
  }
  const start = next + nextLead.length;
  const letter = text.codePointAt(start);
  if (letter === undefined || /[\s*_~`\\[!<]/.test(String.fromCodePoint(letter))) return undefined;
  // The first letter, or an entity whole (`&amp;`).
  const entity = /^&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\d]{0,31});/.exec(
    text.slice(start, start + 40),
  );
  if (letter === 0x26 && !entity) return undefined;
  const end = start + (entity ? entity[0].length : letter > 0xffff ? 2 : 1);
  // Only where another person has a mark on the break's line or the next, and no mark covers
  // any of what is replaced.
  const parsed = parse(text);
  const lineTo = lineEnd(text, next);
  const theirs = parsed.marks.some(
    (mark) =>
      mark.entry.by !== ctx.author.handle &&
      mark.segments.some((segment) => segment.open.from >= lineFrom && segment.open.from <= lineTo),
  );
  if (!theirs) return undefined;
  const covered = parsed.marks.some((mark) =>
    mark.segments.some(
      (segment) => segment.open.from < end && (segment.close?.to ?? segment.open.to) > from,
    ),
  );
  if (covered) return undefined;
  try {
    return editsWidening(
      text,
      [{ from, to: end, insert: `${text.slice(from, at)}${edit.insert}${text.slice(at, end)}` }],
      ctx,
      false,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return undefined;
  }
}

/**
 * Whether the front form's write reads otherwise (`readsOtherMicromark`), read on an excerpt only:
 * from the start of the line in front of the deleted blocks to the end of the block after them,
 * with the ledger, the changes shifted into it. The whole file where a change falls outside it.
 */
function frontReadsOther(text: string, changes: readonly TextChange[]): boolean {
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  const from = frontWritten.from;
  const blank = /\r?\n[ \t]*\r?\n/g;
  let to = ledger;
  blank.lastIndex = frontWritten.to;
  // The break after the deletion, then the block after it, up to the next break.
  const first = blank.exec(text);
  if (first && first.index < ledger) {
    blank.lastIndex = first.index + first[0].length;
    const second = blank.exec(text);
    if (second && second.index < ledger) to = second.index;
  }
  const body = changes.filter((change) => change.from < ledger);
  if (body.some((change) => change.from < from || change.to > to)) {
    return readsOtherMicromark(text, changes);
  }
  const excerpt = text.slice(from, to) + text.slice(ledger);
  const shift = ledger - to;
  const moved = changes.map((change) =>
    change.from < ledger
      ? { ...change, from: change.from - from, to: change.to - from }
      : { ...change, from: change.from - from - shift, to: change.to - from - shift },
  );
  return readsOtherMicromark(excerpt, moved, true);
}

/**
 * `write`, made again without the front form of a deletion of blocks that hold another person's text
 * (`frontCover`) where it took that form and the file then reads otherwise, or the write was refused
 * (#2471). The ids are drawn again, so the marks are the same.
 */
function frontChecked(
  text: string,
  write: () => TrackedEdits,
  rewrite: () => TrackedEdits,
): TrackedEdits {
  const was = frontWritten.used;
  frontWritten.used = false;
  const again = () => {
    const on = frontWritten.on;
    frontWritten.on = false;
    try {
      return rewrite();
    } finally {
      frontWritten.on = on;
    }
  };
  try {
    let written: TrackedEdits;
    try {
      written = write();
    } catch (error) {
      if (!(error instanceof EditError) || !frontWritten.used) throw error;
      return again();
    }
    if (frontWritten.used && frontReadsOther(text, written.changes)) return again();
    return written;
  } finally {
    frontWritten.used = was;
  }
}

/**
 * Spaces typed at the start of a block's text where Markdown reads none (`paragraphStartLead`) are
 * written as nothing where the edit as typed takes another person's pending mark into a
 * replacement, of any kind, or is refused where their mark stands in the block (format §3.2,
 * #2302). Elsewhere the edit's own write stands, so that spaces typed one at a time in a paragraph
 * with no such mark still reach indented code. Undefined where the edit's own write stands.
 */
function leadWrittenAsNothing(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  written: TrackedEdits | undefined,
): TrackedEdits | undefined {
  if (edits.length !== 1) return undefined;
  const [edit] = edits;
  // Spaces alone: a word after them is written as the edit's own write writes it.
  if (!edit || edit.from !== edit.to || !/^ +$/.test(edit.insert)) return undefined;
  const others = parse(text).marks.filter((mark) => mark.entry.by !== ctx.author.handle);
  if (others.length === 0) return undefined;
  // Cheap first: another person's mark in what the write replaces, or where it was refused, in
  // the block, from its line to the blank line under it. The whole file's checks come after.
  const meets = (from: number, to: number) =>
    others.some((mark) =>
      mark.segments.some(
        (segment) => segment.open.from < to && (segment.close ?? segment.open).to > from,
      ),
    );
  if (written) {
    if (!written.changes.some((change) => meets(change.from, Math.max(change.to, change.from + 1))))
      return undefined;
  } else {
    const blank = /\r?\n[ \t>]*\r?\n/.exec(text.slice(edit.from));
    const end = blank ? edit.from + blank.index : text.length;
    const start = text.lastIndexOf('\n', edit.from - 1) + 1;
    if (!others.some((mark) => mark.segments.some((s) => s.open.from < end && s.open.to > start)))
      return undefined;
  }
  const bare = paragraphStartLead(text, edit);
  if (!bare) return undefined;
  if (written) {
    const after = parse(applyChanges(text, written.changes));
    const live = (mark: (typeof others)[number]) =>
      after.marks.some((m) => m.id === mark.id && m.kind === mark.kind);
    if (others.every(live)) return undefined;
  }
  return { ...NO_EDITS };
}

/**
 * The write with each replacement of its own that it closes right after a tag alone on its line,
 * where its own new split follows with its break, written with that break in its new text: the
 * closer then starts the next line after the blank line, and the split is not written. That tag is
 * CommonMark's seventh kind of HTML block, which a marker after it on its line would make a
 * paragraph, though the newest view reads it as a block (format §3.3, §3.5). It is the write of an
 * image given a size that parts its paragraph, where the replacement stops before another
 * person's split after the image (#2005). Kept only where the file then reads as its newest view
 * and did not before.
 */
function closersOffLoneTags(text: string, written: TrackedEdits): TrackedEdits {
  const { changes } = written;
  if (!changes.some((change) => /><!--\/[a-z0-9]{4}-->/.test(change.insert))) return written;
  // Changes that touch are one, so that a closer and the split after it are read together.
  const joined: TextChange[] = [];
  for (const change of changes.toSorted((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last && last.to === change.from) {
      joined[joined.length - 1] = { ...last, to: change.to, insert: last.insert + change.insert };
    } else joined.push(change);
  }
  const dropped: string[] = [];
  const next = joined.map((change) => {
    const insert = change.insert.replace(
      /(^|\n)([ \t>]*)(<[^<>\n]+>)(<!--\/([a-z0-9]{4})-->)<!--split ([a-z0-9]{4})-->(\r?\n[ \t>]*\r?\n[ \t>]*)/g,
      (
        whole,
        start: string,
        prefix: string,
        tag: string,
        closer: string,
        id: string,
        split: string,
        gap: string,
        at: number,
      ) => {
        const before =
          start === '' && at === 0 ? text.slice(lineStart(text, change.from), change.from) : '';
        if (!/^[ \t>]*$/.test(before) || !HTML_START_7.test(tag)) return whole;
        // A replacement of this write, and a split of this write.
        if (
          !new RegExp(`<!--sub ${id} `).test(change.insert) ||
          parse(text).marks.some((m) => m.id === split)
        ) {
          return whole;
        }
        dropped.push(split);
        return `${start}${prefix}${tag}${gap}${closer}`;
      },
    );
    return insert === change.insert ? change : { ...change, insert };
  });
  if (dropped.length === 0) return written;
  // The splits' entries go from the ledger.
  const out = next.map((change) =>
    change.insert.includes('<!-- redlines')
      ? {
          ...change,
          insert: change.insert.replace(
            new RegExp(`^  (?:${dropped.join('|')}): .*\\r?\\n`, 'gm'),
            '',
          ),
        }
      : change,
  );
  if (!readsOtherOnce(text, changes) || readsOtherMicromark(text, out)) return written;
  const after = applyChanges(text, out);
  if (parse(after).warnings.length > parse(applyChanges(text, changes)).warnings.length) {
    return written;
  }
  return { ...written, changes: out };
}

/**
 * A write, and where its own splits would leave a break that reads otherwise in some order of
 * decisions, the same write with the breaks between its typed lines as text of the insertion:
 * rejecting the insertion takes them with it, and nothing else decides them (format §3.4, #1964).
 * Where that write is refused too, or the file it makes reads otherwise than its newest view (a
 * closer behind a setext underline or a rule that the paste ends with, which then is text), the
 * first refusal stands, and the edit is widened as before.
 */
function asTextWhereBreaksDepend(
  text: string,
  write: (retry: boolean) => TrackedEdits,
): TrackedEdits {
  try {
    return write(false);
  } catch (error) {
    if (!(error instanceof EditError) || !ownBreaksDepend.has(error) || breaksAsText) throw error;
    breaksAsText = true;
    breaksAsTextLines = false;
    let again: TrackedEdits;
    let lines: boolean;
    try {
      again = write(true);
    } catch (thrown) {
      if (!(thrown instanceof EditError)) throw thrown;
      throw error;
    } finally {
      breaksAsText = false;
      lines = breaksAsTextLines;
      breaksAsTextLines = false;
    }
    // (The whole file where typed lines became text, which a setext underline or a rule after them
    // reads otherwise; the paragraph alone where only hard breaks in it did, #2478.)
    if (readsOtherMicromark(text, again.changes, lines)) throw error;
    return again;
  }
}

/** Nothing changed: what an edit that writes nothing makes. */
const NO_EDITS: TrackedEdits = { changes: [], markIds: [], extendedIds: [] };

/**
 * `trackedEdits` for an edit that a key knows no fine form reads right for, though the format's
 * own check accepts one (a reader of the file reads it otherwise than the newest view): it is
 * written as a replacement of its unit at once, and where no unit holds it, as `trackedEdits` does.
 */
export function widenedFirstEdits(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits {
  return withDialect(ctx.dialect, () => {
    // In or beside a grid table, the edit is fitted first (format §9.7).
    if (gridEdits(text, edits)) return editsWidening(text, edits, ctx, true);
    // Spaces typed at the start of an item's text are left out (format §3.2).
    // Nor is white space at the start of a heading's text, after the marker (#1608).
    const spaced = headingStartSpacesAll(text, itemStartSpacesAll(text, cellEdits(text, edits)));
    if (spaced.length === 0) return { ...NO_EDITS };
    return atTheirItemFront(text, spaced, ctx, (list, made) => widenedFirst(text, list, made));
  });
}

/** `widenedFirstEdits` of edits fitted to their cells and items. */
function widenedFirst(text: string, spaced: readonly TextChange[], ctx: EditContext): TrackedEdits {
  return againInOwnSub(
    text,
    spaced,
    ctx,
    (made) => widenedAtOnce(text, spaced, made) ?? editsWideningOnce(text, spaced, made, true),
    (again, more, made) =>
      widenedAtOnce(again, more, made) ?? editsWideningOnce(again, more, made, true),
    readsOtherOnce,
  );
}

/** `trackedEdits` as marks at the grain of the edit only: what reads alike in every order, or the
 * refusal. For the tests of the fine forms, and for writers that compose edits by position, which a
 * replacement moves. */
export function fineEdits(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits {
  return withDialect(ctx.dialect, () => {
    const recorded = recordIds(ctx);
    return prefixChecked(text, edits, ctx.author.handle, (on, these, first) => {
      const written = editsWidening(on, these, first ? recorded.ctx : recorded.replay(), false);
      if (ctx.group !== undefined || !splitAtMarksLine(on, written, ctx)) return written;
      // The author's insertion with their split right after its opener, at the end of a line of
      // quote marks only: one suggestion (format §3.4, #2526), as `trackedEdits` writes it.
      const group = newId(idsIn(on), ctx.random);
      const again = editsWidening(on, these, { ...recorded.replay(), group }, false);
      return splitAtMarksLine(on, again, { ...ctx, group }) ? again : written;
    });
  });
}

/** `trackedEdit` as marks at the grain of the edit only (see `fineEdits`). */
export function fineEdit(text: string, edit: TextChange, ctx: EditContext): TextChange[] {
  return fineEdits(text, [edit], ctx).changes;
}

/**
 * Where text typed at `at` goes in a file that is a deletion of its blocks alone (a table deleted
 * with nothing else in the file, format §3.4): after the deletion's marker, not before it. The
 * newest view has nothing there, so the two places read alike, and after the marker the text is a
 * paragraph of its own, below the deleted blocks, where the editor draws them (#470); before it the
 * text shares the marker's line and the deleted table is drawn as source. Otherwise `at`.
 */
/** Whether the break being written was moved past white space at an item's text start (#2586). */
let spaceMoved = false;

/** Where a line break typed inside a task's spaces after another person's markers is written as
 * typed, its split there, though the newest view reads those spaces as the prefix (#2595). */
let splitInPrefix: number | undefined;

/** A marker: `<!--`, then anything but `-->`, then `-->` (it never runs on into the text after it). */
const MARKER = '<!--(?:(?!-->)[^])*-->';
const MARKERS_AT_END = new RegExp(`(?:${MARKER})+$`);
const MARKERS_THEN_SPACES = new RegExp(`^((?:${MARKER})*)( +)`);

/** The task's box: what stands in front of a task's text (its marker, white space, the box). */
const TASK_PREFIX = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+$/;

/**
 * A line break typed among another person's markers alone at an item's text start, spaces after
 * them (`- <!--del cq29 pw-->‸ more`, `- ‸<!--del cq29 pw-->  `), moved past the markers after it
 * and the spaces (#2586): `{ edits, typed: false }`. In a task, with the caret inside those spaces
 * (`- [ ] <!--del cq29 pw--> ‸ more`), after their deletion, the break stays where it was typed:
 * `{ edits, typed: true }`.
 * Outside a task only deletions stand there: another mark there (an empty insertion) leaves a line
 * that rejecting the split can't join again. Undefined for any other edit: a tab (code in a quote's
 * item), or a marker of someone's that holds text.
 */
function pastItemPrefixSpace(
  text: string,
  edits: readonly TextChange[],
): { edits: TextChange[]; typed: boolean } | undefined {
  const edit = edits.length === 1 ? edits[0]! : undefined;
  if (!edit || edit.from !== edit.to || !/^\r?\n/.test(edit.insert)) return undefined;
  const before = text.slice(lineStart(text, edit.from), edit.from);
  const bare = before.replace(new RegExp(MARKER, 'g'), '');
  const task = TASK_PREFIX.test(bare);
  // One marker of theirs, a deletion or (in a task, one space after it) an empty insertion; after
  // the spaces, text that is no marker, or the line's end. Two of their marks there, or another
  // after the spaces, are written as without this rule.
  const lone = (markers: string, spaces: string, rest: string) => {
    const found = [...markers.matchAll(new RegExp(MARKER, 'g'))].map((m) => m[0]);
    if (found.length !== 1 && !(found.length === 2 && found[1]!.startsWith('<!--/'))) return false;
    if (rest.startsWith('<!--')) return false;
    if (found[0]!.startsWith('<!--del ')) return true;
    return task && spaces === ' ' && found.length === 2 && /^<!--ins /.test(found[0]!);
  };
  const lineRest = text.slice(edit.from, lineEnd(text, edit.from));
  // The caret inside the spaces after their marker.
  const inside = /^(.*?-->)( +)$/.exec(before);
  if (inside && task && MARKERS_AT_END.test(inside[1]!)) {
    const mine = MARKERS_AT_END.exec(inside[1]!)![0];
    const after = /^( *)(.*)$/.exec(lineRest)!;
    // Their deletion only: after their empty insertion no write here reads alike (#2595).
    if (!/\S/.test(after[2]!) || !lone(mine, ' ', after[2]!) || !mine.startsWith('<!--del '))
      return undefined;
    return { edits: [{ ...edit }], typed: true };
  }
  if (!ITEM_PREFIX_ALONE.test(bare)) return undefined;
  const run = MARKERS_THEN_SPACES.exec(text.slice(edit.from));
  if (!run || (run[1] === '' && !before.includes('<!--'))) return undefined;
  const markers = `${MARKERS_AT_END.exec(before)?.[0] ?? ''}${run[1]}`;
  if (!lone(markers, run[2]!, text.slice(edit.from + run[0].length))) return undefined;
  if (!task && !markers.startsWith('<!--del ')) return undefined;
  const at = edit.from + run[0].length;
  return { edits: [{ ...edit, from: at, to: at }], typed: false };
}

function pastLoneDeletion(text: string, at: number): number {
  const parsed = parse(text);
  const [only] = parsed.marks;
  const segment = only?.segments[0];
  if (parsed.marks.length !== 1 || only?.kind !== 'del' || only.segments.length !== 1) return at;
  if (!segment || segment.carrier || segment.open.from !== at) return at;
  const end = parsed.ledgerRange?.from ?? text.length;
  if (!/^\s*$/.test(text.slice(0, at)) || !/^\s*$/.test(text.slice(segment.open.to, end)))
    return at;
  return segment.open.to;
}

/**
 * Text and a line break typed at once (a paste) at the end of the line above the author's own
 * paragraph break: the line break is typed behind the break, at the start of the next paragraph,
 * which is the same text (three line breaks in a row), where it leaves no break side by side with
 * the split's, whose orders of decision read differently (#120, §3.4). Undefined where the edit is
 * no such paste: not at the end of a line right in front of the author's own split, whose break is a
 * blank line and nothing else, in a paragraph with no prefix.
 */
function lineBreakBehind(
  text: string,
  edit: TextChange,
  ctx: EditContext,
): TextChange[] | undefined {
  const typed = /^([^\r\n]+)\n$/.exec(edit.insert);
  if (!typed || edit.from !== edit.to) return undefined;
  const open = /^<!--split ([a-z0-9]{4})-->/.exec(text.slice(edit.from, edit.from + 40));
  if (!open) return undefined;
  const mark = parse(text).marks.find((found) => found.id === open[1]);
  const segment = mark?.segments[0];
  if (mark?.kind !== 'split' || mark.entry.by !== ctx.author.handle || !segment) return undefined;
  const end = breakEnd(text, segment.open.to);
  if (text.slice(segment.open.to, end) !== '\n\n' || /^[ \t>]/.test(text.slice(end, end + 1))) {
    return undefined;
  }
  return [
    { from: edit.from, to: edit.to, insert: typed[1] ?? '' },
    { from: end, to: end, insert: '\n' },
  ];
}

/**
 * `write` of `edits`, where Return typed after the carrier of another person's opener alone on an
 * item's line is made in front of the opener, the same place to the eye, as from the caret on its
 * other side (#2406). Kept only where that write takes no other person's mark in; otherwise the
 * edit is written as before #2406, its refusal kept: never a replacement over their mark.
 */
function atTheirItemFront(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  write: (list: readonly TextChange[], made: EditContext) => TrackedEdits,
): TrackedEdits {
  const [edit] = edits;
  const front =
    edit && edits.length === 1
      ? theirItemFront(text, edit, (id) =>
          parse(text).marks.some(
            (mark) =>
              mark.id === id &&
              mark.entry.by !== ctx.author.handle &&
              (mark.kind === 'ins' || mark.kind === 'del' || mark.kind === 'sub'),
          ),
        )
      : undefined;
  if (!edit || front === undefined) return write(edits, ctx);
  // (The write as before draws the ids the first try did.)
  const { random } = ctx;
  const drawn: Uint8Array[] = [];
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
    const moved = write([{ ...edit, from: front, to: front }], first);
    if (!takesOthers(text, moved.changes, ctx.author.handle)) return moved;
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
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
  return withoutBeforeTheirs(() => write(edits, again));
}

function editsWidening(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  return atTheirItemFront(text, edits, ctx, (list, made) =>
    editsWideningAt(text, list, made, widening),
  );
}

function editsWideningAt(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  // An edit in the new text of the author's own substitution changes it in place, or takes it away
  // where it gives its old text back; it never writes one inside it (#2031). A grid table is fitted
  // to its grid first (format §9.7), and keeps its own writes.
  if (text.includes('<!--sub ') && gridEdits(text, edits)) {
    return editsWideningOnce(text, edits, ctx, widening);
  }
  return againInOwnSub(
    text,
    edits,
    ctx,
    (made) => editsWideningOnce(text, edits, made, widening),
    (again, more, made) => editsWideningOnce(again, more, made, true),
    readsOtherOnce,
  );
}

function editsWideningOnce(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  if (!widening) return closersOffLoneTags(text, editsWideningAll(text, edits, ctx, widening));
  // The ids the fine write drew, for the replacement of the unit to draw again.
  const drawn: Uint8Array[] = [];
  const original = ctx.random;
  const first: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = original(n);
          drawn.push(Uint8Array.from(bytes));
          return bytes;
        },
      }
    : ctx;
  const written = closersOffLoneTags(text, editsWideningAll(text, edits, first, widening));
  if (!closesLoneTagAtOwnSplit(text, written) || !readsOtherOnce(text, written.changes)) {
    return written;
  }
  // A lone tag closed on its line, where the author's own new split parts it from the text after
  // it, and the closer can't start that text's line (a marker there makes the line raw HTML):
  // the unit is replaced, with the parting and the text in its new text (format §3.5, #2105).
  let next = 0;
  const again: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = drawn[next++];
          return bytes?.length === n ? bytes : original(n);
        },
      }
    : ctx;
  let whole: TrackedEdits | undefined;
  try {
    whole = widenedAtOnce(text, edits, again, false, true);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
  return whole && !readsOtherOnce(text, whole.changes) ? whole : written;
}

/**
 * Changes that make the same file as `changes`: the body's as one change, from the first character
 * it changes to the last, and the ledger's as another. Reading them reads the paragraphs the edit
 * is in, where a replacement that `widen` wrote in a file with no ledger yet runs from the unit to
 * the end of the file, which would be read whole.
 */
function narrowed(text: string, changes: readonly TextChange[]): readonly TextChange[] {
  if (changes.length === 0) return changes;
  const file = applyChanges(text, changes);
  const oldEnd = parse(text).ledgerRange?.from ?? text.length;
  const newEnd = parse(file).ledgerRange?.from ?? file.length;
  // (white space at the end of the body goes with the ledger)
  const oldBody = text.slice(0, oldEnd).trimEnd();
  const newBody = file.slice(0, newEnd).trimEnd();
  let head = 0;
  while (head < oldBody.length && head < newBody.length && oldBody[head] === newBody[head]) head++;
  let tail = 0;
  while (
    tail < oldBody.length - head &&
    tail < newBody.length - head &&
    oldBody[oldBody.length - 1 - tail] === newBody[newBody.length - 1 - tail]
  ) {
    tail++;
  }
  const out: TextChange[] = [];
  if (head < oldBody.length - tail || head < newBody.length - tail) {
    out.push({
      from: head,
      to: oldBody.length - tail,
      insert: newBody.slice(head, newBody.length - tail),
    });
  }
  if (text.slice(oldBody.length) !== file.slice(newBody.length)) {
    out.push({ from: oldBody.length, to: text.length, insert: file.slice(newBody.length) });
  }
  return out;
}

/** What `readsOtherMicromark` answered for a list of changes to a text, so that a write it was asked
 * of already (`closersOffLoneTags`, then `editsWidening`) is not read again: on a large file each
 * read is seconds. */
const readOther = new WeakMap<readonly TextChange[], { text: string; other: boolean }>();

/** `readsOtherMicromark` of `changes`, read once for each list and text, over the paragraphs they
 * change (`narrowed`). */
export function readsOtherOnce(text: string, changes: readonly TextChange[]): boolean {
  const known = readOther.get(changes);
  if (known?.text === text) return known.other;
  const other = readsOtherMicromark(text, narrowed(text, changes));
  readOther.set(changes, { text, other });
  return other;
}

/**
 * Whether a write closes one of its replacements right after a tag alone on its line, with a new
 * split of its own after the closer: the tag is then a paragraph in the file, where the newest view
 * reads CommonMark's seventh kind of HTML block (format §3.5).
 */
function closesLoneTagAtOwnSplit(text: string, written: TrackedEdits): boolean {
  const lone = /(^|\n)[ \t>]*(<[^<>\n]+>)<!--\/[a-z0-9]{4}--><!--split ([a-z0-9]{4})-->/g;
  return written.changes.some((change) =>
    [...change.insert.matchAll(lone)].some(
      (at) =>
        HTML_START_7.test(at[2] ?? '') &&
        written.markIds.includes(at[3] ?? '') &&
        (at[1] !== '' ||
          at.index > 0 ||
          /^[ \t>]*$/.test(text.slice(lineStart(text, change.from), change.from))),
    ),
  );
}

/** `editsWidening`, before the closers of its new marks are moved off a lone tag's line. */
function editsWideningAll(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  // A grid table of a pandoc file holds no markers, and its lines stay as long as each other
  // (format §9.7): an edit in one is fitted to its grid and written as a replacement of the table,
  // and one beside it keeps the blank line between them, and its markers off the table's lines.
  const grid = gridEdits(text, edits);
  if (!grid) {
    if (widening && edits.length === 1 && itemsBelowMarkedList(text, edits[0]!)) {
      // Worked out on the text near the list (#2320's review).
      return writtenNear(text, edits[0]!, (near, edit) => itemsBelowMarked(near, edit, ctx))!;
    }
    return breakWithPrefix(text, edits, ctx, widening);
  }
  if (changesNothing(text, grid.edits)) {
    return { changes: grid.edits, markIds: [], extendedIds: [] };
  }
  const stands = (done: TrackedEdits) =>
    gridsStand(text, applyChanges(text, done.changes), grid.tables);
  const whole = (): TrackedEdits => {
    // Heard as a table only where the edit is in one: beside it, the unit is the text's own.
    // Another person's pending change stays out of the replacement, and is never reached for in
    // the block beside the table: where it can't, the editor asks (#2278).
    const write = () => widenedAtOnce(text, grid.edits, ctx, false, false, true);
    const made = !widening ? undefined : grid.inside ? heardAsTables(write) : write();
    const done = made && closedUnder(made, text);
    if (done && stands(done)) return done;
    throw new EditError(GRID_TRACK, 'no-legal-placement');
  };
  if (grid.inside) {
    // In the new text of the author's own pending change, the table is theirs to edit as it is.
    const own = ownAround(text, grid.edits, ctx);
    return own ? { changes: grid.edits, markIds: [], extendedIds: [own] } : whole();
  }
  const fine = editsWideningIn(text, grid.edits, ctx, widening);
  return stands(fine) ? fine : whole();
}

/** Whether a bare break may be written again with its line's prefix (#2371); off only in a test that
 * compares with the writes before it. */
let breakPrefix = true;

/** `run` as the writer wrote before #2371's prefixed break. */
export function withoutBreakPrefix<T>(run: () => T): T {
  const was = breakPrefix;
  breakPrefix = false;
  try {
    return run();
  } finally {
    breakPrefix = was;
  }
}

/** Whether the break `edit` with the line's continuation `prefix` after it reads, in the newest
 * view and in plain CommonMark, as the bare break does (#2386's review). */
function meansBare(text: string, edit: TextChange, prefix: string): boolean {
  const view = newestView(text);
  const at = view.map.fromSource(edit.from);
  const read = (insert: string) =>
    readHtmlPlain(applyChanges(view.text, [{ from: at, to: at, insert }]));
  return read(edit.insert) === read(edit.insert + prefix);
}

/**
 * A bare line break typed in a block that has a container prefix (an item's indent, a quote's
 * markers) leaves its new line at the left edge, a lazy line of the paragraph. Where that write
 * would replace a unit whose old text takes in another person's pending change (a callout two items
 * deep, #2371), or where it is refused, the break is written with the line's continuation prefix
 * instead: the same paragraph to every reader, and the split stands beside their mark, as it does
 * one level up.
 * Elsewhere the break is written as it was typed.
 */
function breakWithPrefix(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  const edit = edits.length === 1 ? edits[0]! : undefined;
  const bare = edit && edit.from === edit.to && /^\r?\n$/.test(edit.insert);
  const prefix = bare ? continuationPrefix(linePrefixAt(text, edit.from)) : '';
  if (!breakPrefix || !edit || !widening || prefix === '' || /\S/.test(prefix.replace(/>/g, ''))) {
    return editsWideningIn(text, edits, ctx, widening);
  }
  // The ids the first write drew are drawn again by the second, so that it writes the same marks.
  const drawn: Uint8Array[] = [];
  const original = ctx.random;
  const first: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = original(n);
          drawn.push(Uint8Array.from(bytes));
          return bytes;
        },
      }
    : ctx;
  let written: TrackedEdits | undefined;
  let firstError: EditError | undefined;
  try {
    written = editsWideningIn(text, edits, first, widening);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    firstError = error;
  }
  if (written && !foldsOthers(text, written.changes, ctx.author.handle)) return written;
  let next = 0;
  const again: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = drawn[next++];
          return bytes?.length === n ? bytes : original(n);
        },
      }
    : ctx;
  let prefixed: TrackedEdits;
  try {
    prefixed = editsWideningIn(text, [{ ...edit, insert: edit.insert + prefix }], again, widening);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    if (written) return written;
    throw firstError ?? error;
  }
  // The prefixed write is kept only where the prefixed edit means the bare one (a lazy line of the
  // same paragraph: on a heading's, a code block's or a table row's line, or before text that
  // starts a block, the bare line leaves the item or quote, and the prefixed one would not), where
  // it folds nothing, and where the file as written reads as its newest view. Its orders of
  // decisions are held by the fine write itself (`editsWideningIn`). Elsewhere the first write, or
  // its refusal, stands.
  if (
    meansBare(text, edit, prefix) &&
    !foldsOthers(text, prefixed.changes, ctx.author.handle) &&
    !readsOtherMicromark(text, prefixed.changes)
  )
    return prefixed;
  if (written) return written;
  throw firstError!;
}

/** Whether `changes` take a mark of another person's out of the file's marks: into the old text of
 * a replacement, where it is decided with it. */
function foldsOthers(text: string, changes: readonly TextChange[], author: string): boolean {
  const theirs = parse(text).marks.filter((mark) => mark.entry.by !== author);
  if (theirs.length === 0) return false;
  const after = new Set(parse(applyChanges(text, changes)).marks.map((mark) => mark.id));
  return theirs.some((mark) => !after.has(mark.id));
}

/**
 * Whether `changes` replace text that holds another person's pending change or comment: a write
 * that would fold it into the author's replacement (#2319).
 */
function takesOthers(text: string, changes: readonly TextChange[], author: string): boolean {
  const theirs = parse(text).marks.filter((mark) => mark.entry.by !== author);
  return changes.some(
    (change) =>
      change.from < change.to &&
      theirs.some((mark) =>
        mark.segments.some(
          (segment) =>
            segment.open.from < change.to && (segment.close ?? segment.content).to > change.from,
        ),
      ),
  );
}

/**
 * Blocks typed or pasted on a blank line below a block (`edit`, an insertion with a line break),
 * written as an insertion that starts at the end of the block's last line: the blank lines between
 * and the blocks, which the newest view reads as the edit made there (one more blank line, which
 * no reader shows). Undefined unless that write takes in or moves no other person's change, the file
 * reads as its newest view, that view reads as the edit asked for, and every order of deciding the
 * marks around it reads alike (#2320, #2329). Where the blocks end in a line break, the same without
 * it is tried too, then the blocks without it where they are put, as the fine write writes them
 * (#2320's review), and last replacements of the blank stretch they are put in, or of the next
 * block by them and it, with no other person's change in their old text (#2435's review).
 */
function insertedAfterBlockAbove(
  text: string,
  edit: TextChange,
  ctx: EditContext,
  again: () => EditContext,
): TrackedEdits | undefined {
  const start = lineStart(text, edit.from);
  const trimmed = edit.insert.replace(/\r?\n$/, '');
  const tries: TextChange[] = [];
  const body = parse(text).ledgerRange?.from ?? text.length;
  // The end of the block above (its last line's, before a `\r`), where there is one.
  let above: number | undefined;
  // The line above, past blank lines (quote markers aside), with text: the block's last line.
  let line = start;
  while (line > 0) {
    line = lineStart(text, line - 1);
    const here = text.slice(line, lineEnd(text, line));
    if (/^[ \t>]*\r?$/.test(here)) continue;
    const end = lineEnd(text, line) - (text[lineEnd(text, line) - 1] === '\r' ? 1 : 0);
    const gap = text.slice(end, edit.from);
    if (end !== start) {
      above = end;
      tries.push({ from: end, to: end, insert: gap + edit.insert });
      if (trimmed !== edit.insert) tries.push({ from: end, to: end, insert: gap + trimmed });
    }
    break;
  }
  // The blocks without their last line break, where they are put: an insertion after a definition
  // or a table row can't be written (a marker there ends it), and this can (#2320's review).
  if (trimmed !== edit.insert) tries.push({ ...edit, insert: trimmed });
  const insertions = tries.length;
  // Last, replacements of the blank stretch the paste is put in, and nothing more, each with the
  // text Track Changes off writes there (#2435's review): from the end of the block above to the
  // paste (a quote's own `⏎>⏎> `), or past it to the next block (the blank lines after a table's
  // last row); and the paste written in front of the next block, as a replacement of that block by
  // the paste and it. Each holds no other person's change in its old text.
  const plain = applyChanges(text, [edit]);
  const grown = edit.insert.length - (edit.to - edit.from);
  // The start of the next line with text after the edit's line (quote markers aside), in the body.
  let next: number | undefined;
  for (let at = lineEnd(text, edit.to); at < body; at = lineEnd(text, at)) {
    at += text[at] === '\r' ? 2 : 1;
    if (at >= body) break;
    if (!/^[ \t>]*\r?$/.test(text.slice(at, lineEnd(text, at)))) {
      next = at;
      break;
    }
  }
  const stretch = (from: number, to: number) => {
    if (from <= to && from <= edit.from && to >= edit.to && to <= body) {
      tries.push({ from, to, insert: plain.slice(from, to + grown) });
    }
  };
  if (above !== undefined) {
    stretch(above, edit.to);
    stretch(above, Math.min(body, lineEnd(text, edit.to) + 1));
    if (next !== undefined) stretch(above, next);
  }
  if (next !== undefined && edit.from === edit.to && trimmed.trim() !== '') {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const prefix = /^[ \t>]*/.exec(text.slice(lineStart(text, edit.from), edit.from))![0];
    const blank = prefix.replace(/[ \t]+$/, '');
    const nextEnd = blankAfter(text, next)?.from ?? body;
    if (/^>?$/.test(blank) && nextEnd <= body) {
      tries.push({
        from: next,
        to: nextEnd,
        insert: `${trimmed.replace(/\r?\n/g, `${eol}${prefix}`)}${eol}${blank}${eol}${prefix}${text.slice(next + prefix.length, nextEnd)}`,
      });
    }
  }
  const asked = readAlikeTarget(text, edit);
  const theirs = othersOf(text, ctx.author.handle);
  for (const [index, change] of tries.entries()) {
    if (change.insert.trim() === '') continue;
    const replaces = index >= insertions;
    if (replaces && (change.from === change.to || takesOthers(text, [change], ctx.author.handle))) {
      continue;
    }
    // A replacement of the stretch as the writer writes it, then, where it refuses that or its
    // write doesn't stand, as a replacement of the stretch's own text alone (`stretchReplaced`).
    const ways: (() => TrackedEdits | undefined)[] = replaces
      ? [
          () =>
            stretchWritten(text, change, plain, grown, body, again) ??
            editsWideningIn(text, [change], again(), false),
          () => stretchReplaced(text, change, again()),
        ]
      : [() => editsWideningIn(text, [change], again(), false)];
    for (const way of ways) {
      let done: TrackedEdits | undefined;
      try {
        done = way();
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      if (done && stands(done, change, replaces)) return done;
    }
  }
  return undefined;

  /** Whether a write of a try stands: the gates below. */
  function stands(done: TrackedEdits, change: TextChange, replaces: boolean): boolean {
    // An insertion: nothing of the body is taken out or replaced (the ledger aside). Where the
    // blocks are put, the fine write's own unit may be (the line break after a table row), with no
    // other person's change in it (`othersOf` below).
    // A replacement of the stretch: nothing of the body outside it, or, where the writer takes in
    // more of the blank lines (`stretchWritten`), nothing but white space and `>`.
    const put = change.from === edit.from && !replaces;
    if (replaces) {
      const outside = (c: TextChange) =>
        text.slice(c.from, Math.max(c.from, Math.min(c.to, change.from))) +
        text.slice(Math.max(c.from, change.to), Math.max(c.to, change.to));
      if (done.changes.some((c) => c.from < body && /[^\s>]/.test(outside(c)))) return false;
    } else if (!put && done.changes.some((c) => c.from < body && c.from !== c.to)) return false;
    const file = applyChanges(text, done.changes);
    if (othersOf(file, ctx.author.handle) !== theirs) return false;
    if (readsOtherAsIs(file) || !readAlike(newestView(file).text, asked)) return false;
    const own = parse(file).marks.filter((mark) => done.markIds.includes(mark.id));
    const ends = own.flatMap((mark) =>
      mark.segments.map((s) => ({ from: s.open.from, to: (s.close ?? s.open).to })),
    );
    if (ends.length === 0) return false;
    const first = minOf(ends.map((e) => e.from));
    const last = maxOf(ends.map((e) => e.to));
    if (ordersReadNear(file, first, last) !== 'alike') return false;
    // A mark on the body's last blank lines, before the ledger: rejecting every mark of the file
    // there can lose a line break of the original (a paste in front of a quote's `>` on the line
    // under the list, where the original's last line is `> `). Read there only, as the file's
    // decisions read, since it costs the file (#2435's review, round 3).
    // (the ledger's range starts with the blank lines in front of its comment)
    const ledger = text.indexOf('<!-- redlines', body);
    const atEnd = (c: TextChange) =>
      c.from <= (ledger < 0 ? text.length : ledger) &&
      /^\s*$/.test(text.slice(Math.min(c.from, body), body)) &&
      c.insert.includes('<!--') &&
      !c.insert.includes('<!-- redlines');
    if (done.changes.some(atEnd)) {
      try {
        if (newestView(applyChanges(file, rejectAll(file))).text !== originalView(file).text) {
          return false;
        }
      } catch (error) {
        if (error instanceof EditError) return false;
        throw error;
      }
    }
    return true;
  }
}

/**
 * A replacement of `change.from`..`change.to` by `change.insert` and nothing more: for a replacement of
 * the blank stretch around blocks put below a block, which the fine writer reads as its line breaks
 * and refuses where no marker can hold the last of them (a closer in front of a quote's `>`), though
 * the replacement as a whole holds it (#2435's review, round 3). The caller's gates decide.
 */
function stretchReplaced(text: string, change: TextChange, ctx: EditContext): TrackedEdits {
  // The end that the old and the new text share (line breaks, white space, a quote's `>`) stays
  // after the closer, which would otherwise start a line.
  let { to, insert } = change;
  while (
    to > change.from &&
    insert.length > 0 &&
    /[\s>]/.test(text[to - 1]!) &&
    text[to - 1] === insert[insert.length - 1]
  ) {
    to--;
    insert = insert.slice(0, -1);
  }
  const plan = createPlan(text, ctx);
  const id = newMark(plan);
  const old = encodePayload(text.slice(change.from, to), plan.eol);
  const changes = commitTracked(
    text,
    [{ from: change.from, to, insert: `<!--sub ${id} ${old}-->${insert}<!--/${id}-->` }],
    plan.ledger,
    { parsed: plan.parsed, created: [id] },
  );
  return { changes, markIds: [id], extendedIds: [] };
}

/**
 * A replacement of the blank stretch around blocks put below a block (`insertedAfterBlockAbove`),
 * written over the range the writer takes: where it can't end the replacement where the stretch
 * does (a closer can't stand in front of a quote's `>`), it takes in more of the blank lines, and the
 * text Track Changes off writes there (`plain`) is written in that wider range. Only white space and
 * `>` are taken in, and none of another person's change. Undefined where the writer takes no more
 * than the stretch, or takes in anything else (#2435's review, round 3).
 */
function stretchWritten(
  text: string,
  change: TextChange,
  plain: string,
  grown: number,
  body: number,
  again: () => EditContext,
): TrackedEdits | undefined {
  let range = change;
  for (let pass = 0; pass < 3; pass++) {
    const done = editsWideningIn(text, [range], again(), false);
    const parts = done.changes.filter((c) => c.from < body);
    if (parts.length === 0) return undefined;
    const from = minOf(parts.map((c) => c.from));
    const to = maxOf(parts.map((c) => c.to));
    if (from >= range.from && to <= range.to) return pass === 0 ? undefined : done;
    const wider =
      text.slice(Math.min(from, range.from), range.from) +
      text.slice(range.to, Math.max(to, range.to));
    if (/[^\s>]/.test(wider) || to > body) return undefined;
    const next = { from: Math.min(from, range.from), to: Math.max(to, range.to) };
    range = { ...next, insert: plain.slice(next.from, next.to + grown) };
  }
  return undefined;
}

/**
 * Items written below a list that holds a change's marker (#2320), the first that stands of: the
 * write they had, where the file reads as its newest view and it takes in no other person's change;
 * the replacement of the list's last item with the blank lines, as below a list with no marker,
 * where that item holds none of theirs; the items as an insertion after the list's last item
 * (`insertedAfterBlockAbove`). Else the write they had, unless it takes theirs in: then their change
 * is in the edit's way, and the editor asks.
 */
/** Whether `itemsBelowMarked` is trying the write the items had, before its own. */
let writingBelowMarked = false;

function itemsBelowMarked(text: string, edit: TextChange, ctx: EditContext): TrackedEdits {
  const { ctx: first, replay } = recordIds(ctx);
  let done: TrackedEdits | undefined;
  let error: unknown;
  const outer = writingBelowMarked;
  writingBelowMarked = true;
  try {
    done = editsWideningIn(text, [edit], first, true);
  } catch (thrown) {
    if (!(thrown instanceof EditError)) throw thrown;
    error = thrown;
  } finally {
    writingBelowMarked = outer;
  }
  const folds = done !== undefined && takesOthers(text, done.changes, ctx.author.handle);
  if (done && !folds && !readsOtherAsIs(applyChanges(text, done.changes))) return done;
  // The list's last item replaced with the blank lines and the items, as below a list with no
  // marker (#2215), where that item holds no other person's change: their mark at its edge is let
  // be where every order of deciding it and the replacement reads alike (`theirsApart`, #2278).
  const below = itemsFromListAbove(text, [edit], true);
  if (below) {
    try {
      const item = widenedAtOnce(text, below, replay(), false, true, true);
      if (item && !takesOthers(text, item.changes, ctx.author.handle)) return item;
    } catch (thrown) {
      if (!(thrown instanceof EditError)) throw thrown;
    }
  }
  const after = insertedAfterBlockAbove(text, edit, ctx, replay);
  if (after) return after;
  // A replacement that would take their change in is never written: it is in the edit's way.
  if (folds) {
    const refused = new EditError(TAKES_IN, 'no-legal-placement');
    theirsInTheWay.add(refused);
    throw refused;
  }
  if (done) return done;
  throw error;
}

/**
 * `edit` where it puts blocks on an empty line (quote markers aside), as an insertion there: itself,
 * or, where it replaces the line break above that line with the line break and the blocks, the
 * blocks at the line's start. Undefined for anything else.
 */
function putBetweenBlocks(text: string, edit: TextChange): TextChange | undefined {
  let put: TextChange = edit;
  if (edit.from !== edit.to) {
    const old = text.slice(edit.from, edit.to);
    if (!/^\r?\n$/.test(old) || !edit.insert.startsWith(old)) return undefined;
    put = { from: edit.to, to: edit.to, insert: edit.insert.slice(old.length) };
  }
  const line = text.slice(lineStart(text, put.from), lineEnd(text, put.from));
  return /\r?\n/.test(put.insert) && /^[ \t>]*\r?$/.test(line) ? put : undefined;
}

/** The newest view of `text` with `edit` made in it, as Track Changes off makes it. */
function readAlikeTarget(text: string, edit: TextChange): string {
  return newestView(applyChanges(text, [edit])).text;
}

/** Other people's marks in `file`, each with its kind and its text, in order: a signature that a
 * write that leaves them as they were keeps. */
function othersOf(file: string, author: string): string {
  return parse(file)
    .marks.filter((mark) => mark.entry.by !== author)
    .map(
      (mark) =>
        `${mark.id} ${mark.kind} ${mark.segments
          .map((s) => `${file.slice(s.content.from, s.content.to)}${s.payload ?? ''}`)
          .join('|')}`,
    )
    .join(',');
}

/** The id of the author's own pending insertion or replacement whose new text holds all of `edits`,
 * when no other person's holds them inside it. */
function ownAround(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): string | undefined {
  const from = Math.min(...edits.map((edit) => edit.from));
  const to = Math.max(...edits.map((edit) => edit.to));
  let inner: { id: string; by: string; at: number } | undefined;
  for (const mark of parse(text).marks) {
    if (mark.kind !== 'ins' && mark.kind !== 'sub') continue;
    for (const segment of mark.segments) {
      if (!segment.close || segment.open.to > from || to > segment.close.from) continue;
      if (!inner || segment.open.to > inner.at) {
        inner = { id: mark.id, by: mark.entry.by, at: segment.open.to };
      }
    }
  }
  return inner && inner.by === ctx.author.handle ? inner.id : undefined;
}

function editsWideningIn(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  widening: boolean,
): TrackedEdits {
  edits = edits.map((edit) => wholeCharacters(text, edit));
  // Text typed into a cell is written as a cell holds it, a pipe `\|` and a line break `<br>`
  // (§3.7), before any form is chosen: the edit is then the one the editor's cell filter sends.
  const raw = edits;
  edits = cellEdits(text, edits);
  // An escape that the format wrote, not the caller: its fine write is held to how a reader of the
  // file reads it, as a widening write is, so that a pipe the base refused is never written wrong.
  const escaped = edits.some((edit, i) => edit.insert !== raw[i]?.insert);
  // Spaces typed at the start of an item's text are left out (format §3.2): no view shows them,
  // and each moves the column the item's text starts at, to code at the fifth (#1565).
  edits = itemStartSpacesAll(text, edits);
  // White space at the start of a heading's text is in no view, and a marker in front of it would
  // show it (format §3.2, #1608): it is left out, and a deletion there takes it.
  edits = headingStartSpacesAll(text, edits);
  // Text typed at an inserted row's or column's marker goes past the marker's space (#1787).
  edits = pastTableMarks(text, edits);
  if (edits.length === 0) return { ...NO_EDITS };
  if (edits.length === 1 && edits[0]!.from === edits[0]!.to && edits[0]!.insert !== '') {
    const at = pastLoneDeletion(text, edits[0]!.from);
    if (at !== edits[0]!.from) edits = [{ ...edits[0]!, from: at, to: at }];
  }
  const behind = edits.length === 1 ? lineBreakBehind(text, edits[0]!, ctx) : undefined;
  if (behind) edits = behind;
  // A deletion that empties the first item of a list right under a line of text takes the item
  // (#1509): Markdown has no empty item there. Its write is judged (`readsOtherAtBoundary`) as the
  // edit that was asked for, as the editor judges its own fine write, so that both write alike.
  const asked = edits;
  const taking = edits.length === 1 ? takingEmptiedItem(text, edits[0]!) : undefined;
  if (taking) edits = [taking];
  // Items written a blank line below a list (#2215): the list's last item, with the blank lines,
  // holds them. Tried first, as one unit, before the fine forms, which read the whole file again.
  const below = widening ? itemsFromListAbove(text, edits) : undefined;
  // Only items that join the list: other lines are an insertion as typed, which reads alike.
  if (below && itemsJoinListAbove(text, edits)) {
    try {
      const done = widenedAtOnce(text, below, ctx, false, true);
      if (done && !takesOthers(text, done.changes, ctx.author.handle)) return done;
    } catch {
      // no unit holds it: the fine forms are tried
    }
  }
  // A block's start typed into an empty item is a block of its own in the newest view, and the file
  // reads it as text of the item (#583): the whole item is written as a replacement.
  if (edits.some((edit) => startsBlockInEmptyItem(text, edit))) {
    const done = widening ? widenedAtOnce(text, edits, ctx) : undefined;
    if (done) return done;
    throw new EditError("This block can't be tracked as typed here.", 'no-legal-placement');
  }
  // The ids are drawn through `source`, which a try written again without the form of `coverBlocks`
  // (below) replays, so that it draws the ids the first try did.
  const original = ctx.random;
  const consumed: Uint8Array[] = [];
  let source = original
    ? (n: number) => {
        const bytes = original(n);
        consumed.push(Uint8Array.from(bytes));
        return bytes;
      }
    : undefined;
  const random = source && ((n: number) => source!(n));
  // The next try draws the ids that the first one did.
  const drawn: Uint8Array[] = [];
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
  const again = (): EditContext => {
    let next = 0;
    return random
      ? {
          ...ctx,
          random: (n) => {
            const bytes = drawn[next++];
            return bytes?.length === n ? bytes : random(n);
          },
        }
      : ctx;
  };
  // As typed first; where that reads otherwise next to another mark, each way of writing the change
  // again by a character, until one reads alike in every order of decisions, or none does.
  const fine = (list = edits, start = first): TrackedEdits => {
    for (let mode = 0; ; mode++) {
      // Each way of writing the change is tried once; a change that reads otherwise in all of them
      // is refused, never tried again.
      if (mode > MOST_MODES) {
        throw new EditError(NO_FINE_FORM, 'no-legal-placement');
      }
      try {
        // (Written again, with the ids the first try drew.)
        const once = asTextWhereBreaksDepend(text, (retry) =>
          editsOnce(text, list, mode === 0 && !retry ? start : again(), mode),
        );
        // A new item between a range's opener and items nested deeper: the opener goes to them
        // (#1570).
        const written = { ...once, changes: openerPastNewItem(text, once.changes) };
        // A deletion of whole lines written so that the newest view reads a line's prefix otherwise
        // than the edit asked (the list of the block after the deleted ones taken by the block
        // before them, #438): no fine write, and the unit is replaced.
        if (prefixesReadOtherwise(text, asked, written.changes)) throw new ReadsOtherwise();
        if (blockFormReadsOtherwise(text, asked, written.changes)) {
          throw new ReadsOtherwise();
        }
        // A deletion at the end of the text written in pieces around another person's mark (the
        // break in front of the last block of an item whose text their change starts, #1943) is
        // read in every order of decisions: where one reads otherwise, no fine form holds it, and
        // the unit is replaced over the range the deletion covers, which holds their change whole
        // and takes the blocks as the fine write does.
        const covered = endDeletionReadsOtherwise(text, asked, written.changes, ctx.author.handle);
        if (covered) {
          if (widening) {
            let whole: ReturnType<typeof widenedAtOnce>;
            try {
              whole = widenedAtOnce(text, [{ ...covered, insert: '' }], again(), false, true);
            } catch {
              // no unit holds it
            }
            if (whole && !readsOtherMicromark(text, whole.changes)) return whole;
          }
          throw new ReadsOtherwise();
        }
        // A hard break typed near another person's pending deletion of a block break or a
        // backslash, which reads otherwise in some order of decisions: the fine write is no write
        // (#265), and the unit is replaced.
        if (!widening && hardBreakBesideDeletionReadsOtherwise(text, list, written.changes)) {
          throw new ReadsOtherwise();
        }
        // A pipe the format escaped beside a backtick can pair the code spans of the cell otherwise
        // than its newest view does, away from the edit's boundary (`` `c` `` and `` `\|` `` side
        // by side, #1791): the whole stretch is read.
        const escapedOther = escaped && readsOtherMicromark(text, written.changes);
        if (
          !widening &&
          escaped &&
          (escapedOther || readsOtherAtBoundary(text, asked, written.changes))
        ) {
          throw new ReadsOtherwise();
        }
        // A marker on a definition's lines, which leaves every link that uses it with no address
        // (#1997): the unit is replaced, holding no other person's mark, or the edit is asked about.
        if (widening && definitionReadsOtherwise(text, list, written.changes)) {
          const whole = definitionUnit(text, list, ctx.author.handle, again);
          if (whole) return whole;
          throw new ReadsOtherwise();
        }
        if (widening && (escapedOther || readsOtherAtBoundary(text, asked, written.changes))) {
          // A write the format accepts that a reader of the file reads otherwise than the newest
          // view (#597, #601, #588): the unit is replaced, or the fine write is kept where it
          // can't be.
          let whole: ReturnType<typeof widenedAtOnce>;
          // What these tries widen is told only of the one taken (#2460).
          const heard = widenedSoFar();
          try {
            // A deletion out of a moved copy past its end is no fine write at all, as for a
            // paragraph's copy, whose fine form is refused: the replacement is taken (#1831).
            // Items written below a list, past its blank lines: the same edit made from the list's
            // end, which the list's last item holds with the blank lines, first; the list's own
            // ladder would take the block after it in too (#2215).
            const below = itemsFromListAbove(text, list);
            if (below) whole = widenedAtOnce(text, below, again(), false, true);
            // Where that fails, the list's own ladder, unless it would take in a change's marker in
            // the block after the items, which is never folded into the replacement.
            if (!whole && !(below && markerAfterItems(text, list))) {
              whole = widenedAtOnce(text, list, again(), false, !runsOutOfCopy(text, list));
            }
            // Items below a list never fold another person's change into a replacement (#2319).
            if (below && whole && takesOthers(text, whole.changes, ctx.author.handle)) {
              whole = undefined;
            }
            // A typed edit in a table's cell is held by the table's own unit, which the cells'
            // rungs of the ladder write (#490): where its fine write reads otherwise in some order
            // of decisions, the table that holds the cell is replaced.
            whole ??=
              list.every((edit) => scopeOf(text, edit.from, edit.to) === 'cell') &&
              (escapedOther || readsOtherInDecisions(text, list, written.changes))
                ? widenedAtOnce(text, list, again(), true, true)
                : undefined;
          } catch {
            // no unit holds it: the fine write stays
          }
          // A replacement that reads otherwise in some order of decisions where the fine write
          // does too (#1926: the unit holds the edit and not the change it reads against) mends
          // nothing: the fine write stays.
          if (
            whole &&
            !readsOtherMicromark(text, whole.changes) &&
            !(
              !readsOtherMicromark(text, written.changes) &&
              changesReadOtherwiseInOrders(text, list, whole.changes) &&
              changesReadOtherwiseInOrders(text, list, written.changes)
            )
          ) {
            // A line break after a container line's indentation (#2291) was a wrong write before
            // it was read: where the unit's replacement would take in another person's change, the
            // edit is asked about, not written over it.
            if (
              breakAfterLineIndent(text, asked) &&
              holdsTheirs(text, whole.changes, ctx.author.handle)
            ) {
              const question = new EditError(TAKES_IN, 'no-legal-placement');
              takesInAsked.add(question);
              throw question;
            }
            // Blocks put on an empty line between two blocks never fold another person's change
            // into the replacement: an insertion after the block above, or the question (#2320's
            // review: the empty line right under a list).
            const put = list.length === 1 ? putBetweenBlocks(text, list[0]!) : undefined;
            if (put && widening && takesOthers(text, whole.changes, ctx.author.handle)) {
              // Below a list that holds a change, `itemsBelowMarked` tries its own writes first.
              const after = writingBelowMarked
                ? undefined
                : writtenNear(text, put, (near, edit) =>
                    insertedAfterBlockAbove(near, edit, ctx, again),
                  );
              if (after) return after;
              const question = new EditError(TAKES_IN, 'no-legal-placement');
              takesInAsked.add(question);
              theirsInTheWay.add(question);
              throw question;
            }
            // An ordinary key never folds another person's change into the replacement (#2462).
            return keyAsksForTheirs(text, list, whole, again) ?? whole;
          }
          // The fine write stays: no replacement was written, and the notice says none was.
          forgetWidenings(heard);
          // The escaped pipe is never written wrong: the base refused it.
          if (escapedOther) throw new ReadsOtherwise();
          // The whole text of an item's first block, beside another person's change of the block
          // after it, that no unit holds (#1519): that change is decided first.
          const next = itemFirstBeside(text, list, true);
          if (next)
            throw decideFirst(
              parse(text),
              next,
              next.segments[0]!.open.from > lineEnd(text, list[0]!.to),
            );
          // A line break in front of indented text whose markers stand on the line it leaves
          // (#1765) is no fine write: it reads otherwise in some order.
          if (markersAfterIndent(text, list, written.changes)) throw new ReadsOtherwise();
        }
        return noUnderliningSplit(text, written);
      } catch (error) {
        if (!(error instanceof ReadsOtherwise)) throw error;
      }
    }
  };
  // The deletion of an item's first block that brings the item's next block up to its marker
  // (`coverBlocks`, #1510) is tried first. Where no fine form of it is written, the change is
  // written again without that form, with the same ids, before it is widened, so that the form
  // refuses or widens nothing that was written before it.
  let written: TrackedEdits | undefined;
  let error: unknown;
  const outer = ownNextForm;
  const outerForm = deletedForm;
  ownNextForm = { allowed: outer.allowed, used: false };
  deletedForm = { form: 'first', offered: false };
  try {
    written = fine();
    // Deleted blocks whose opener's line, at the left edge, parts the quote or the list that the
    // blocks around them share (micromark): the change is written again in the other forms of
    // `coverBlocks`, with the same ids, the break in front of the blocks first, then the opener
    // inside the container, and the first that reads as its newest view, and alike in every order
    // of deciding the marks around it, is taken. Where neither does, or is written, no fine form
    // is, and the unit is replaced.
    if (deletedForm.offered && cutsContainer(text, written.changes)) {
      written = undefined;
      error = new EditError(NO_FINE_FORM, 'no-legal-placement');
      for (const form of ['front', 'inside'] as const) {
        deletedForm = { form, offered: false };
        try {
          const other = fine(edits, again());
          if (!cutsContainer(text, other.changes) && !ordersDifferAround(text, other.changes)) {
            written = other;
            break;
          }
        } catch (thrown) {
          if (!(thrown instanceof EditError)) throw thrown;
        }
      }
    }
  } catch (thrown) {
    error = thrown;
    if (ownNextForm.used && thrown instanceof EditError) {
      let replayed = 0;
      source =
        original &&
        ((n: number) => {
          const bytes = consumed[replayed++];
          return bytes?.length === n ? bytes : original(n);
        });
      drawn.length = 0;
      ownNextForm = { allowed: false, used: false };
      try {
        const before = fine();
        // Taking the item's marker reads otherwise than the newest view in some shapes (the block
        // after, out of the list in the file, is the item above's in the view): such a write is
        // none, and the change is widened instead.
        if (!readsOtherMicromark(text, before.changes)) written = before;
      } catch (thrown) {
        error = thrown;
      }
    }
  } finally {
    ownNextForm = outer;
    deletedForm = outerForm;
  }
  // A deletion of whole lines that no form writes as asked (the selection starts on the blank line
  // above a block, #1675) leaves the text that the same deletion a line break later or earlier
  // leaves: that one is written, where it makes the newest view asked for and reads alike in every
  // order of decisions. Otherwise the unit is replaced, as before. Not where another person's change
  // is in the lines: the deletion would be written in pieces around their mark, which no check near
  // the write reads in every order (the review of #1808); the unit's replacement holds it whole.
  if (
    !written &&
    error instanceof EditError &&
    error.message === NO_FINE_FORM &&
    !othersInLines(text, edits, ctx.author.handle)
  ) {
    for (const turned of sameDeletions(text, edits)) {
      ownNextForm = { allowed: outer.allowed, used: false };
      try {
        const done = fine([turned], again());
        if (sameDeletionReads(text, edits, done.changes)) {
          written = done;
          break;
        }
      } catch (thrown) {
        if (!(thrown instanceof EditError)) throw thrown;
      } finally {
        ownNextForm = outer;
      }
    }
  }
  if (written) return written;
  // Where no fine form reads alike in every order, it is a replacement of the unit (format §3.12),
  // but where that replacement was already found to take in another person's change (#2291).
  if (!widening || takesInAsked.has(error as Error)) throw error;
  // Return right behind another person's markers at an item's text start, with spaces after them
  // (#2586): the newest view reads those spaces as the item's prefix, where no marker stands, and
  // the unit's replacement would take their marks into its old text. The break goes past the
  // spaces instead, which reads alike (an item's text starts at its first character that isn't
  // white space), and their marks stay where they are; in a task, typed inside the spaces, it is
  // written where it was typed (`splitInPrefix`). After the questions above: an ask stays one.
  const past = error instanceof EditError ? pastItemPrefixSpace(text, edits) : undefined;
  if (past) {
    const was = [spaceMoved, splitInPrefix] as const;
    if (past.typed) splitInPrefix = past.edits[0]!.from;
    else spaceMoved = true;
    try {
      const done = editsWideningIn(text, past.edits, again(), widening);
      if (!takesOthers(text, done.changes, ctx.author.handle)) return done;
    } catch (thrown) {
      if (!(thrown instanceof EditError)) throw thrown;
    } finally {
      [spaceMoved, splitInPrefix] = was;
    }
  }
  if (!(error instanceof EditError) || error.message !== UNDERLINING_SPLIT) {
    // A list marker typed in an item's text (#2410) is tried first as the item alone, their marks
    // kept out, which is what the guard below writes where the unit's replacement holds their
    // change, and with no mark of theirs in the way the same unit as that replacement: the common
    // case doesn't pay for the wide write first (#2439's third review). Not a task's box, which the
    // guard writes as the item's change of type.
    if (listInItem(text, edits) && error instanceof EditError && !boxTyped(text, edits)) {
      const first = widenedAtOnce(text, edits, again(), false, false, true);
      if (first && !readsOtherMicromark(text, first.changes)) return first;
    }
    const whole = widenedEdits(text, edits, again(), error);
    // A list marker typed in an item's text, which makes a list in the item (`  - 1. ‸sw`, #2410):
    // the replacement around it never takes another person's change in. The item alone is
    // replaced, their mark outside it, where that reads alike in every order (#2439's review);
    // where it doesn't (a task's box), it is in the edit's way, and the editor asks.
    if (
      listInItem(text, edits) &&
      error instanceof EditError &&
      holdsTheirs(text, whole.changes, ctx.author.handle)
    ) {
      // A task's box typed at the item's text start, in the author's own insertion: the item's
      // type changed, as the Task command writes it, a format change with their mark outside
      // (#2439's second review).
      const box = boxAsTask(text, edits, again());
      if (box) return box;
      const apart = widenedAtOnce(text, edits, again(), false, false, true);
      if (apart && !readsOtherMicromark(text, apart.changes)) return apart;
      const asked = new EditError(
        apartWords(text, whole.changes, ctx.author.handle),
        'no-legal-placement',
      );
      theirsInTheWay.add(asked);
      throw asked;
    }
    // A line break whose text after it ends a list (#2291): an indented paragraph under it is code
    // in the newest view, and another person's mark in it would be read there as text. The unit's
    // replacement reads otherwise too, and no write keeps their mark live: the edit would hide their
    // change in code, and the editor asks whether to accept it first (#1601).
    if (edits.some((edit) => /[\r\n]/.test(edit.insert))) {
      const hidden = hiddenInIndentedRest(text, edits, whole.changes, ctx.author.handle);
      // (with the ids of their marks there, which the question can accept, #2484)
      if (hidden) throw hiddenError(false, false, hidden);
    }
    // Items below a list never fold another person's change into a replacement (#2319): where the
    // container's own replacement would (a quote whose next block holds their change, #2329), their
    // change is in the edit's way, and the editor asks.
    // So for blocks typed or pasted on a blank line between two blocks, which neither block holds
    // (#2320), and on the empty line right under a block, which the editor sends as the line break
    // above it replaced by itself and the blocks: the blocks put on the empty line.
    const put = edits.length === 1 ? putBetweenBlocks(text, edits[0]!) : undefined;
    const between = put !== undefined;
    if (
      (below || between) &&
      error instanceof EditError &&
      takesOthers(text, whole.changes, ctx.author.handle)
    ) {
      // Before asking: the blocks as an insertion of their own after the block above, past its
      // last line, with their change outside it (#2320, #2329).
      const after = put
        ? writtenNear(text, put, (near, edit) => insertedAfterBlockAbove(near, edit, ctx, again))
        : undefined;
      if (after) return after;
      // Asked in words that name why: the fine write's own refusal names something else (a
      // marker in front of a bullet), which isn't what stops the edit here (#2319's last look).
      const question = new EditError(TAKES_IN, 'no-legal-placement');
      theirsInTheWay.add(question);
      throw question;
    }
    const apart = keyAsksForTheirs(text, edits, whole, again);
    if (apart) return apart;
    // On a definition's lines, the replacement holds no other person's mark and leaves no marker on
    // a definition's line (#1997).
    if (!onDefinitionLines(text, edits) || definitionWrites(text, whole, ctx.author.handle)) {
      return whole;
    }
    const narrow = definitionUnit(text, edits, ctx.author.handle, again);
    if (narrow) return narrow;
    // Every unit that holds it holds another person's change: theirs is in the edit's way.
    if (error instanceof EditError && holdsTheirs(text, whole.changes, ctx.author.handle)) {
      theirsInTheWay.add(error);
    }
    throw error;
  }
  // A split's marker on a bullet that reads two ways (#443): the unit is replaced where that reads
  // alike in the file and the newest view, and the person is told where it can't.
  let whole: TrackedEdits | undefined;
  try {
    whole = widenedEdits(text, edits, again(), error);
  } catch {
    // no unit holds it
  }
  if (whole && !readsOtherMicromark(text, whole.changes)) return whole;
  throw error;
}

/** The questions `editsWidening` asks where the replacement of the unit would take in another
 * person's change, which no later rung writes over (#2291). */
const takesInAsked = new WeakSet<Error>();

/** Whether another person's pending change (not a comment or a highlight) lies whole in the lines
 * `edits` take, with the line breaks beside them that `sameDeletions` may move the ends over: the
 * deletion is written around it, in pieces. A change of theirs that the lines are part of (a
 * deletion inside their insertion) is no such change. */
/**
 * The range of `text` that `changes`, the fine write of `edits`, a deletion, replace, where they
 * reach the end of the body around another person's mark (one that stands wholly in that range) and
 * read otherwise than the newest view in some order of decisions near them (#1943); undefined
 * otherwise. The end of the body only: there the deletion takes the break in front of the blocks
 * (`coverBlocks`), which can cross their marker.
 */
function endDeletionReadsOtherwise(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
  author: string,
): Range | undefined {
  if (edits.some((edit) => edit.insert !== '')) return undefined;
  const parsed = parse(text);
  const end = parsed.ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return undefined;
  const from = Math.min(...body.map((change) => change.from));
  const to = Math.max(...body.map((change) => change.to));
  if (text.slice(to, end).trim() !== '') return undefined;
  const around = parsed.marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.kind !== 'cmt' &&
      mark.kind !== 'hl' &&
      mark.segments.some(
        (segment) => segment.open.from >= from && (segment.close ?? segment.open).to <= to,
      ),
  );
  if (!around) return undefined;
  const after = applyChanges(text, changes);
  const shift = body.reduce(
    (sum, change) => sum + change.insert.length - (change.to - change.from),
    0,
  );
  return ordersReadOtherwiseNear(after, from, to + shift) ? { from, to } : undefined;
}

/**
 * The ids of other people's marks in the indented lines under the edits' line, down to the first
 * line of text at the first column (#2291), where `changes`, the unit's replacement, read otherwise
 * than their newest view: the rest of the container the edits are in. A line break whose text after
 * it ends the list makes those lines code in the newest view, where their markers would be text. A
 * mark further down, past the list, is not theirs to ask about. Undefined where there is none, or
 * the replacement reads as its newest view there.
 *
 * Read on that stretch alone, from the start of the block at the first column that holds the edits
 * to the end of the indented rest, with the ledger, so that the key costs the size of its list and
 * not of the file; and the answer is kept for the writer's retries of the same edits (#2484).
 */
function hiddenInIndentedRest(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
  author: string,
): readonly string[] | undefined {
  const key = `${author} ${JSON.stringify(edits)} ${JSON.stringify(changes)}`;
  if (hiddenKept?.text === text && hiddenKept.key === key) return hiddenKept.answer;
  const answer = hiddenRead(text, edits, changes, author);
  hiddenKept = { text, key, answer };
  return answer;
}

/** The last answer of `hiddenInIndentedRest`, for the retries of one edit. */
let hiddenKept: { text: string; key: string; answer: readonly string[] | undefined } | undefined;

function hiddenRead(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
  author: string,
): readonly string[] | undefined {
  let least = Infinity;
  let most = 0;
  for (const edit of edits) {
    least = Math.min(least, edit.from);
    most = Math.max(most, edit.to);
  }
  const from = lineStart(text, least);
  let to = lineEnd(text, most);
  while (to < text.length) {
    // (the next line starts after the break, which is two characters in a CRLF file)
    const start = text.indexOf('\n', to) + 1;
    if (start === 0) break;
    const next = lineEnd(text, start);
    if (/\S/.test(text.slice(start, next)) && !/^[ \t]/.test(text.slice(start, next))) break;
    to = next;
  }
  const parsed = parse(text);
  const ids = parsed.marks
    .filter(
      (mark) =>
        mark.entry.by !== author &&
        mark.segments.some((segment) => segment.open.from >= from && segment.open.from < to),
    )
    .map((mark) => mark.id);
  if (ids.length === 0) return undefined;
  // The stretch: from the block at the first column that holds the edits (a list's first item, or
  // the replacement's start where that is earlier) to the end of the rest, then the ledger.
  const ledger = text.lastIndexOf('<!-- redlines');
  const body = ledger === -1 ? text.length : ledger;
  let start = from;
  for (const change of changes) if (change.from < body) start = Math.min(start, change.from);
  start = lineStart(text, start);
  while (start > 0) {
    const above = lineStart(text, start - 1);
    const line = text.slice(above, lineEnd(text, above));
    // (a line of text at the first column after a blank line starts the block)
    const here = text.slice(start, lineEnd(text, start));
    if (/^\S/.test(here) && !/\S/.test(line)) break;
    start = above;
  }
  const end = changes.reduce((most, c) => (c.from < body ? Math.max(most, c.to) : most), to);
  // (anything else of the file: read whole, as before)
  // (their mark held in the replacement's old text, which reads as its newest view, is no less
  // hidden: the text it stands for is code once the replacement is accepted, review of #2484)
  // (held: only their marks in the lines under the edits' own, which become code; a mark of theirs
  // on the edit's line, held by a replacement that reads alike in every order, is #2325's form)
  const below = lineEnd(text, most);
  const under = new Set(
    parsed.marks
      .filter(
        (mark) =>
          ids.includes(mark.id) &&
          mark.segments.some((segment) => segment.open.from > below && segment.open.from < to),
      )
      .map((mark) => mark.id),
  );
  // (and held only where the newest text has code it hadn't: a held mark in a list's replacement
  // that stays a list is #2325's form, loose-item-opener's nested rows)
  const coded = (file: string) => indentedCodeBlocks(newestView(file).text).length;
  const holds = (file: string, written: readonly TextChange[]) => {
    const after = applyChanges(file, written);
    if (
      payloadMarksOf(parse(after)).some(({ mark }) => under.has(mark.id)) &&
      coded(after) > coded(file)
    ) {
      return true;
    }
    return readsOtherMicromark(file, written, true);
  };
  if (end > body) return holds(text, changes) ? ids : undefined;
  const eol = eolOf(text);
  const gap = ledger === -1 ? '' : `${eol}${eol}`;
  const part = `${text.slice(start, end)}${gap}${ledger === -1 ? '' : text.slice(ledger)}`;
  const shift = (at: number) => (at < body ? at - start : at - ledger + (end - start) + gap.length);
  const moved = changes.map((change) => ({
    from: shift(change.from),
    to: change.from < body ? change.to - start : shift(change.to),
    insert: change.insert,
  }));
  return holds(part, moved) ? ids : undefined;
}

function othersInLines(text: string, edits: readonly TextChange[], author: string): boolean {
  const from = Math.min(...edits.map((edit) => edit.from)) - 4;
  const to = Math.max(...edits.map((edit) => edit.to)) + 4;
  return parse(text).marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.kind !== 'cmt' &&
      mark.kind !== 'hl' &&
      mark.segments.every(
        (segment) =>
          segment.open.from >= from && (segment.close ?? segment.carrier ?? segment.open).to <= to,
      ),
  );
}

/**
 * The deletions that leave the text `edits` leaves, where `edits` is one deletion of whole lines
 * (from a line's start to the start of a later line): the same deletion a line break later, where
 * both lines it starts and ends at are blank (it then runs from the start of a line of text to the
 * start of one), a line break earlier (from the end of a line to the end of one), and two line breaks
 * earlier, where both ends follow a blank line (from the end of the text above the blank line: the
 * join form, which keeps the blank line under the deleted lines). None moves past a marker: the
 * characters it moves over are the line breaks alone.
 */
function sameDeletions(text: string, edits: readonly TextChange[]): TextChange[] {
  const [edit] = edits;
  if (edits.length !== 1 || !edit || edit.insert !== '' || edit.from >= edit.to) return [];
  const { from, to } = edit;
  const startsLine = (at: number) => at === 0 || text[at - 1] === '\n';
  if (!startsLine(from) || !startsLine(to)) return [];
  const breakAt = (at: number) => /^\r?\n/.exec(text.slice(at, at + 2))?.[0] ?? '';
  const breakBefore = (at: number) => /\r?\n$/.exec(text.slice(Math.max(0, at - 2), at))?.[0] ?? '';
  const found: TextChange[] = [];
  const later = breakAt(from);
  if (later !== '' && breakAt(to) === later) {
    found.push({ from: from + later.length, to: to + later.length, insert: '' });
  }
  const earlier = breakBefore(from);
  if (earlier !== '' && breakBefore(to) === earlier) {
    found.push({ from: from - earlier.length, to: to - earlier.length, insert: '' });
    const before = breakBefore(from - earlier.length);
    if (before !== '' && breakBefore(to - earlier.length) === before) {
      const shift = earlier.length + before.length;
      found.push({ from: from - shift, to: to - shift, insert: '' });
    }
  }
  return found;
}

/**
 * Whether `changes`, the write of a deletion that `sameDeletions` found for `edits`, makes the
 * newest view that `edits` ask for, and reads alike in every order of deciding the marks around it
 * (micromark): a write that the fine checks let through and the file reads otherwise is no write.
 */
function sameDeletionReads(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0) return false;
  const view = newestView(text);
  const asked = applyChanges(
    view.text,
    edits.map((edit) => ({
      from: view.map.fromSource(edit.from),
      to: view.map.fromSource(edit.to),
      insert: '',
    })),
  );
  const after = applyChanges(text, changes);
  if (newestView(after).text !== asked || readsOtherExactly(after)) return false;
  // The paragraphs the write is in, and one on either side: a list item above or below the deleted
  // lines reads its list from there (an ordered item after a marker's line starts a list of its own).
  const from = Math.min(...changes.map((change) => change.from));
  const to = Math.max(...changes.map((change) => change.from + change.insert.length));
  const first = Math.max(0, after.lastIndexOf('\n\n', Math.max(0, from - 1)));
  const next = after.indexOf('\n\n', to);
  const last = next < 0 ? to : next + 2;
  return !ordersReadOtherwiseNear(after, first, last) && !ordersDifferNear(after, first, last);
}

/**
 * Whether `changes`, a write of `edits` that delete whole lines of words of the newest view, puts a
 * marker at the start of a line (the deleted blocks in the form of §3.3, their opener on a line of
 * its own) where the file reads otherwise than its newest view in some order of deciding the marks
 * of its paragraphs and the paragraph on either side: the marker's line, an HTML block, ends a list
 * that the newest view goes on with after the deleted blocks (#1675).
 */
function blockFormReadsOtherwise(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (!wholeLinesOfWords(text, edits)) return false;
  // The ledger, written again after the body, is no marker of the body (a comment whose quote the
  // deletion took is written again there).
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  if (
    !changes.some(
      (change) =>
        change.from < ledger && change.insert.startsWith('<!--') && startsLineAt(text, change.from),
    )
  )
    return false;
  const after = applyChanges(text, changes);
  const from = Math.min(...changes.map((change) => change.from));
  const to = Math.max(...changes.map((change) => change.from + change.insert.length));
  const first = Math.max(0, after.lastIndexOf('\n\n', Math.max(0, from - 1)));
  const next = after.indexOf('\n\n', to);
  const last = next < 0 ? to : next + 2;
  return bodyReadsOtherMicromark(text, changes) || ordersDifferNear(after, first, last);
}

/** Whether `changes`, the write of deleted blocks, puts a marker in the body and makes a file that
 * micromark reads otherwise than its newest view (`deletedForm`). */
function cutsContainer(text: string, changes: readonly TextChange[]): boolean {
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  return (
    changes.some((change) => change.from < ledger && change.insert.includes('<!--')) &&
    bodyReadsOtherMicromark(text, changes)
  );
}

/** Whether the marks of the paragraphs `changes` are written in, and of the paragraph on either
 * side, give another text in one order of deciding them than in another (`ordersDifferNear`). */
function ordersDifferAround(text: string, changes: readonly TextChange[]): boolean {
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  const body = changes.filter((change) => change.from < ledger);
  if (body.length === 0) return false;
  const after = applyChanges(text, changes);
  const from = Math.min(...body.map((change) => change.from));
  const to = Math.max(...body.map((change) => change.from + change.insert.length));
  const first = Math.max(0, after.lastIndexOf('\n\n', Math.max(0, from - 1)));
  const next = after.indexOf('\n\n', to);
  return ordersDifferNear(after, first, next < 0 ? to : next + 2);
}

/**
 * `readsOtherMicromark` of the whole body, without the front matter: that is no Markdown, and
 * micromark, which knows none, reads front matter closed by `...` and the line under it as one
 * paragraph, where the format reads the body as a file of its own (format §3.8).
 */
function bodyReadsOtherMicromark(text: string, changes: readonly TextChange[]): boolean {
  const start = bodyStart(text);
  if (start === 0 || changes.some((change) => change.from < start)) {
    return readsOtherMicromark(text, changes, true);
  }
  const shifted = changes.map((change) => ({
    from: change.from - start,
    to: change.to - start,
    insert: change.insert,
  }));
  return readsOtherMicromark(text.slice(start), shifted, true);
}

function startsLineAt(text: string, at: number): boolean {
  return at === 0 || text[at - 1] === '\n';
}

/** Whether `edits` delete whole lines that hold words of the newest view: from a line's start to the
 * start of a later line. */
function wholeLinesOfWords(text: string, edits: readonly TextChange[]): boolean {
  if (!edits.every((edit) => edit.insert === '' && edit.from < edit.to)) return false;
  const view = newestView(text);
  return edits.every((edit) => {
    const from = view.map.fromSource(edit.from);
    const to = view.map.fromSource(edit.to);
    const startsLine = (pos: number) => pos === 0 || view.text[pos - 1] === '\n';
    return (
      from < to && startsLine(from) && startsLine(to) && /\p{L}/u.test(view.text.slice(from, to))
    );
  });
}

/**
 * Whether `changes`, a write of `edits` that delete whole lines of words of the newest view (from
 * a line's start to the start of a later line), change the prefix of a line that the edits leave
 * as it was: a bullet where a number was. The letters are the same (`selfCheck` reads no more), but
 * the block after the deleted lines is not (#438, seed 1357 of `REDLINES_FUZZ=3000`: the deletion
 * of a bullet list and the first item of a numbered list after it was written from the bullet's
 * text to the next item's, and that item came out a bullet).
 */
function prefixesReadOtherwise(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (!edits.every((edit) => edit.insert === '' && edit.from < edit.to)) return false;
  const view = newestView(text);
  const edited = edits.map((edit) => ({
    from: view.map.fromSource(edit.from),
    to: view.map.fromSource(edit.to),
    insert: '',
  }));
  const startsLine = (pos: number) => pos === 0 || view.text[pos - 1] === '\n';
  // Lines that hold words: a line break or an empty item alone is the Backspace that undoes an
  // Enter, which takes the line it was split from back as it was (#129).
  if (
    !edited.every(
      (edit) =>
        edit.from < edit.to &&
        startsLine(edit.from) &&
        startsLine(edit.to) &&
        /\p{L}/u.test(view.text.slice(edit.from, edit.to)),
    )
  ) {
    return false;
  }
  const prefixes = (shown: string) =>
    shown
      .split('\n')
      .filter((line) => /\S/.test(line))
      .map((line) =>
        (LINE_PREFIX.exec(line)?.[0] ?? '').replace(/\d+/g, '1').replace(/[ \t]+/g, ' '),
      );
  const intended = prefixes(
    applyChanges(
      view.text,
      edited.sort((a, b) => a.from - b.from),
    ),
  );
  const got = prefixes(newestView(applyChanges(text, changes)).text);
  // At the first line that reads otherwise: a prefix the edit asked to keep that the write changed.
  // Not one the write brought back where the edit left none: deleting the empty item of the
  // author's own Enter undoes the Enter, and the line it was split from keeps its prefix (#129).
  const at = intended.findIndex((prefix, i) => prefix !== got[i]);
  return at >= 0 && intended[at]!.trim() !== '';
}

/** A marker's closer alone on its line, and an ordered item that doesn't start at 1 on the next. */
const CLOSER_BEFORE_ITEM = /<!--\/\w+-->[ \t]*\r?\n[ \t]*(?!0*1[.)])\d{1,9}[.)](?:[ \t]|\r?\n|$)/;

/**
 * Whether a delimiter typed or taken out beside another person's mark is written so that the marks
 * give another text in one order of decisions than in another (#1136): the unit is replaced.
 */
function delimiterOrdersDiffer(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (!atDelimiter(text, edits)) return false;
  const after = applyChanges(text, changes);
  // A delimiter beside another person's pending italic: the newest view spells it with `*`, which
  // pairs with the typed run in the view and not in the file, where it stays `_`: the write that
  // micromark reads otherwise than the view is replaced as the unit, whose new text has the view's
  // spelling (#1136).
  const italic = edits.some((edit) => {
    const from = Math.max(0, text.lastIndexOf('\n\n', Math.max(0, edit.from - 1)));
    const to = text.indexOf('\n\n', edit.to);
    return /<!--fmt [a-z0-9]{4} \+italic/.test(text.slice(from, to < 0 ? text.length : to));
  });
  // The changes of the body: the ledger's is no paragraph, and reading to the body's end would take
  // in every mark below it (#2204: a `*` typed beside Bo's italic in a long loose list read
  // 'unread', and the write was widened over his italic).
  const bodyEnd = parse(text).ledgerRange?.from ?? text.length;
  const body = changes.filter(
    (change) => change.from < bodyEnd || !change.insert.includes('<!-- redlines'),
  );
  const near = new Set(body.length > 0 ? body : changes);
  // Where they are in the file they make (`after`): each is moved by the changes before it.
  let first = Infinity;
  let last = -Infinity;
  let delta = 0;
  for (const change of changes.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    if (near.has(change)) {
      first = Math.min(first, change.from + delta);
      last = Math.max(last, change.from + delta + change.insert.length);
    }
    delta += change.insert.length - (change.to - change.from);
  }
  if (
    italic &&
    (readsOtherMicromark(text, changes) || ordersReadOtherwiseNear(after, first, last))
  ) {
    return true;
  }
  // A pasted run that holds an HTML tag beside a delimiter reads in more ways than the file shows
  // it, in the orders of deciding the marks around it (#1135): each is read, not only compared.
  const tagged = edits.some((edit) => /<\/?[a-z]/i.test(edit.insert) && /[*_~]/.test(edit.insert));
  if (tagged && ordersReadOtherwiseNear(after, first, last)) return true;
  return ordersDifferNear(after, first, last) || changesReadOtherwiseInOrders(text, edits, changes);
}

/**
 * Whether `changes`, the write of `edits` at a delimiter, leave two changes or more in the
 * paragraph, all of one person's, the writer's (#1926), that read otherwise than the newest view in
 * some order of deciding them: deciding one can bring a letter, or the other's marker, against a
 * run that the write left reading as its view. The unit is replaced, the neighbor taken into the
 * one change. Not where another person's change is in the paragraph (their changes stay theirs),
 * nor where there are more changes or states than are read (`ordersReadNear`'s `unread`, a limit of
 * the reading, not a finding), nor where the file before the edit didn't read alike in every
 * order, which is the file's doing and stays as it is.
 */
function changesReadOtherwiseInOrders(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0 || edits.length === 0) return false;
  const after = applyChanges(text, changes);
  const first = Math.min(...changes.map((change) => change.from));
  const last = Math.max(...changes.map((change) => change.from + change.insert.length));
  return (
    ownChangesNear(after, first, last) &&
    ordersReadNear(after, first, last) === 'otherwise' &&
    ordersReadNear(
      text,
      Math.min(...edits.map((edit) => edit.from)),
      Math.max(...edits.map((edit) => edit.to)),
    ) === 'alike'
  );
}

/** Whether the paragraphs from `first` to `last` of `file` hold two changes or more (insertions,
 * deletions, substitutions, splits), all of one person's. The markers are counted from the text
 * first, the cheap test. */
function ownChangesNear(file: string, first: number, last: number): boolean {
  let from = Math.max(0, file.lastIndexOf('\n\n', Math.max(0, first - 1)));
  const next = file.indexOf('\n\n', last);
  const to = next < 0 ? file.length : next;
  if ((file.slice(from, to).match(/<!--(?:ins|del|sub|split) [a-z0-9]{4}/g)?.length ?? 0) < 2) {
    return false;
  }
  // A closer whose opener has a line of its own above the paragraph (format §3.3): from there.
  const here = file.slice(from, to);
  for (const [, id] of here.matchAll(/<!--\/([a-z0-9]{4})-->/g)) {
    if (new RegExp(`<!--(?:ins|del|sub) ${id}[ -]`).test(here)) continue;
    const opener = Math.max(
      ...['ins', 'del', 'sub'].map((k) => file.lastIndexOf(`<!--${k} ${id}`, from)),
    );
    if (opener < 0) continue;
    from = Math.min(from, Math.max(0, file.lastIndexOf('\n\n', Math.max(0, opener - 1))));
  }
  // The stretch with the ledger after it, so that the cost does not grow with the file.
  const ledger = file.lastIndexOf('<!-- redlines');
  const stretch = file.slice(from, to);
  const read = parse(ledger > to ? `${stretch}\n\n${file.slice(ledger)}` : stretch);
  const near = read.marks.filter(
    (mark) => mark.kind !== 'cmt' && mark.kind !== 'hl' && mark.kind !== 'fmt',
  );
  const people = new Set(near.map((mark) => mark.entry?.by ?? ''));
  return near.length >= 2 && people.size === 1 && !people.has('');
}

/** Another person's mark that starts after an edit taking the whole text of an item's first line
 * (`takesItemFirstLine`), in the item's next block: the change in the way of a write that reads
 * otherwise. Undefined for any other edit. */
function itemFirstBeside(
  text: string,
  edits: readonly TextChange[],
  onLine = false,
): MarkRange | undefined {
  const edit = edits.find((candidate) => takesItemFirstLine(text, candidate));
  if (!edit) return undefined;
  const parsed = parse(text);
  const author = parsed.marks.find((mark) =>
    mark.segments.some((s) => s.open.from <= edit.from && edit.to <= (s.close?.to ?? s.open.to)),
  )?.entry.by;
  const end = lineEnd(text, edit.to);
  return parsed.marks.find(
    (mark) =>
      mark.entry.by !== author &&
      mark.segments.some(
        (s) =>
          (s.open.from > end && s.open.from - end < 8) ||
          (onLine && s.open.from >= edit.to && s.open.from <= end),
      ),
  );
}

/** Whether `edit` deletes all the text of a list item's first line, from after its marker (a box or
 * a heading's marks with it) to the line's end. */
function takesItemFirstLine(text: string, edit: TextChange): boolean {
  if (edit.insert !== '' || edit.from >= edit.to) return false;
  const start = lineStart(text, edit.from);
  let lead = withoutMarkers(text.slice(start, edit.from));
  // The line after an item's marker whose text starts with a mark's opener, alone after a task's
  // box (format §3.3, `- [ ] <!--del k3x9 Tw-->⏎  o`): its text is the item's first line (the last
  // Delete of a task item's text a key at a time, #1715).
  if (/^[ \t>]*$/.test(lead) && start > 0) {
    const above = lineStart(text, start - 1);
    const line = text.slice(above, lineEnd(text, above));
    if (/<!--(?:ins|del|sub) /.test(line) && /-->[ \t]*$/.test(line)) lead = withoutMarkers(line);
  }
  if (!/^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+|#{1,6}[ \t]+)?$/.test(lead))
    return false;
  // What stays on the line is markers, and insertions of other people's at most (one typed at the
  // end of the text, #1519): the item's own text is all taken.
  const rest = text
    .slice(edit.to, lineEnd(text, edit.to))
    .replace(/<!--ins (\w+)-->[^]*?<!--\/\1-->/g, '');
  return withoutMarkers(rest).trim() === '';
}

/** A quote's line with markers and nothing else after its `>` and white space (whether that white
 * space is code's is `indentAfterQuote`'s to say). */
// The old reading in one pass, kept on purpose (#2629): markers one after another read as one
// span from the first `<!--` to the last `-->`, text between them too, which the code here was
// written and tested against (a reader's markers would change what it writes).
const MARKERS_AFTER_INDENT = /^([ \t>]*>[ \t]*)<!--[^]*-->[ \t]*$/;

/**
 * Whether a line break typed in front of indented text after a quote's `>` (`breakAfterIndent`,
 * #1765) is written with markers on the line it leaves, after the white space of code: blank in
 * the newest view, that line is text or code in some order of decisions.
 */
function markersAfterIndent(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0 || !breakAfterIndent(text, edits)) return false;
  const after = applyChanges(text, changes);
  const first = Math.min(...changes.map((change) => change.from));
  const last = Math.max(...changes.map((change) => change.from + change.insert.length));
  const lines = after.slice(lineStart(after, first), lineEnd(after, last)).split(/\r?\n/);
  return lines.some((line) => {
    const found = MARKERS_AFTER_INDENT.exec(line);
    return !!found && indentAfterQuote(found[1]!) >= 4;
  });
}

/**
 * Whether an edit takes text out from inside the copy of a move of blocks past the copy's end, into
 * the block after it (format §3.14, #1831): it joins the copy's last block to that block. A
 * paragraph's copy ends past its break, which the mover inserted, so no fine form writes that; a
 * list item's copy ends at its text's end, and the fine form, half in the copy and half after it,
 * reads otherwise in some orders once another person's change is in the copy (the move then carries
 * it, and the half after the copy stays where rejecting the move leaves the copy's text). Either way
 * it is a replacement of the unit that holds the whole move (§3.12).
 */
function runsOutOfCopy(text: string, edits: readonly TextChange[]): boolean {
  // Cheap first: a deletion, and a move of blocks in the ledger.
  if (!edits.some((edit) => edit.from < edit.to) || !/\bmove: /.test(text)) return false;
  return parse(text).marks.some((mark) => {
    if (mark.kind !== 'ins' || mark.payload !== undefined) return false;
    if (mark.entry.move === undefined || mark.entry.group === undefined) return false;
    const last = mark.segments.at(-1);
    if (!last?.close) return false;
    const { from: end, to: past } = last.close;
    return edits.some(
      (edit) =>
        edit.from < end &&
        edit.from >= openerRange(mark.segments[0]!).to &&
        edit.to > past &&
        /[\r\n]/.test(text.slice(past, edit.to)),
    );
  });
}

/**
 * Whether `changes`, a fine write of `edits`, are at a block's boundary (`atBlockBoundary`) and
 * make a file that micromark reads otherwise than its newest view (#597, #601, #588), or whether
 * an edit has a delimiter beside a break (`delimiterBesideBreak`, which the fine form can't hold
 * whatever it reads as). The editor answers it with the replacement of the unit, as `trackedEdits`
 * does (the fifth property of docs/hardening.md).
 */
export function readsOtherAtBoundary(
  text: string,
  asked: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  // Return after the carrier of another person's opener, which the write put in front of it, is
  // judged there, as the writer judged it (#2406).
  const edits = asked.map((edit) => {
    const front = theirItemFront(text, edit, changes);
    return front === undefined ? edit : { ...edit, from: front, to: front };
  });
  // A write right after a deletion that rejecting would leave a bare marker before reads alike as it
  // stands and otherwise once the deletion is rejected: the unit is replaced (#1104).
  if (edits.some((edit) => afterBareDeletion(text, edit.from))) return true;
  // An edit on a link reference definition's lines whose markers leave it no definition (#1997).
  if (definitionReadsOtherwise(text, edits, changes)) return true;
  if (hardBreakBesideDeletionReadsOtherwise(text, edits, changes)) return true;
  // A deletion from the block before a moved block's copy into it (#1517): the unit that holds the
  // whole move is replaced, as for one across the copy's end.
  if (joinsIntoCopy(text, edits)) return true;
  // A deletion that leaves a decision emptying a list item right under a line of text, which the
  // file reads as an item and its newest view as the underline or more of that text (#1509).
  if (emptiesItemInDecisions(text, edits, changes)) return true;
  // A closer's line between indented code and an item that starts at a number other than 1: micromark
  // reads the item after the closer as a list, and as text after the code without it (#601).
  if (
    changes.some((change) => change.insert.includes('<!--/')) &&
    CLOSER_BEFORE_ITEM.test(applyChanges(text, changes)) &&
    // (The item is outside the paragraph that the change is in, so the whole file is read.)
    readsOtherMicromark(text, changes, true)
  ) {
    return true;
  }
  // A line break typed in front of indented text, after a quote's `>` (#1765): the
  // line it leaves is blank in the newest view, and a fine write that puts markers on it, after
  // the white space of code, makes it a line of text or code in some order of decisions.
  if (
    breakAfterIndent(text, edits) &&
    (markersAfterIndent(text, edits, changes) || readsOtherMicromark(text, changes))
  ) {
    return true;
  }
  // A line break typed right after a container line's indentation (#2291): the split alone on the
  // line is a block of the item, and the text after it can end the list.
  if (breakAfterLineIndent(text, edits) && readsOtherMicromark(text, changes)) return true;
  // A deletion from inside a moved block's copy past its end (#1831): the unit that holds the whole
  // move is replaced.
  if (runsOutOfCopy(text, edits)) return true;
  // The deletion of the whole text of a list item's first block (#1519): beside another person's
  // deletion of the block after it, a box, a rule or a heading after the marker, or an insertion at
  // its end, the fine write can read otherwise than the newest view, and the unit is replaced.
  if (edits.some((edit) => takesItemFirstLine(text, edit))) {
    if (readsOtherMicromark(text, changes, true)) return true;
    // Beside another person's change on the line or under it, every order of deciding is read.
    const first = Math.min(...changes.map((change) => change.from));
    const last = Math.max(...changes.map((change) => change.from + change.insert.length));
    if (
      itemFirstBeside(text, edits, true) &&
      ordersReadOtherwiseNear(applyChanges(text, changes), first, last)
    ) {
      return true;
    }
  }
  return (
    crossesIntoBlockAbove(text, edits, changes) ||
    ((atBlockBoundary(text, edits) || atDelimiter(text, edits)) &&
      readsOtherMicromark(text, changes)) ||
    delimiterBesideBreak(text, edits) ||
    readsOtherInDecisions(text, edits, changes) ||
    // A delimiter beside another person's mark whose decisions give other texts (#1136): the editor
    // asks here, as `trackedEdits` does, so that both replace the unit.
    delimiterOrdersDiffer(text, edits, changes)
  );
}

/**
 * Whether `changes`, the fine write of `edits` on a link reference definition's lines, puts a
 * marker on the lines of one (format §3.2, rule 9, #1997), where the file reads it as text and what
 * uses its label has no address, or reads otherwise than its newest view another way (an opener
 * alone on its line under definitions in a tight item, which makes it loose), in the file or in
 * some order of its decisions.
 */
function definitionReadsOtherwise(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (!onDefinitionLines(text, edits)) return false;
  const after = applyChanges(text, changes);
  if (markedDefinitionLines(after) > markedDefinitionLines(text)) return true;
  if (readsOtherMicromark(text, changes, true)) return true;
  // (or in some order of decisions: rejecting a split right above an item's definition joins its
  // marker line to the definition's, a closer and all)
  const first = Math.min(...changes.map((change) => change.from));
  const last = Math.max(...changes.map((change) => change.from + change.insert.length));
  return ordersReadOtherwiseNear(after, first, last);
}

/** A line that is an item holding an item, the first's marker and the second's (`- *`, `> 1. -`). */
const ITEM_IN_ITEM = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+(?:[-*+]|\d{1,9}[.)])(?:[ \t].*)?$/;
/** Markers, left out of a line where its text is read. */
const MARKERS = /<!--(?:(?!-->)[^])*-->/g;
/** The opener of a comment or a highlight: its kind and id. */
const OPENER = /<!--(cmt|hl) ([a-z0-9]{4})-->/g;

/**
 * An ordinary key that leaves an item holding an item (#2462: a list marker typed in the item that
 * Return opened, `- *`, with a line break with it where the editor writes that item as the key is
 * typed), whose unit's replacement would hold another person's comment or highlight in its old
 * text, which accepting the replacement loses (their pending changes are held, which accepting it
 * settles, #2325): the key is asked about, in words that name whose comment it would take in,
 * and the editor offers to make it without tracking, which keeps it as it is. No narrower write
 * keeps it out and reads right mid-list (the review of #2491; at a list's end, #2481). Their marks
 * are read in the replacement's old text only, not in the whole file. Undefined elsewhere: the
 * replacement stands.
 */
function keyAsksForTheirs(
  text: string,
  edits: readonly TextChange[],
  whole: TrackedEdits,
  again: () => EditContext,
): TrackedEdits | undefined {
  if (edits.length !== 1) return undefined;
  const [edit] = edits;
  if (!edit || edit.from !== edit.to || edit.insert === '') return undefined;
  // Only where the key leaves an item that holds an item (`- *`, #2462). Elsewhere a
  // replacement that holds their marks, every order of deciding them reading alike, is the form
  // format §3.12 gives a key beside them (#265, #2311), and stays.
  // (the line the key leaves, its markers left out)
  const typed = applyChanges(text, edits);
  const end = edit.from + edit.insert.length;
  const keyed = typed.slice(lineStart(typed, end), lineEnd(typed, end)).replace(MARKERS, '');
  if (!ITEM_IN_ITEM.test(keyed)) return undefined;
  // (a table's cells keep their own rule: the table's replacement holds marks in its cells, and
  // every order of deciding them reads alike, format §3.12)
  if (scopeOf(text, edit.from, edit.to) === 'cell') return undefined;
  const { author } = again();
  // (their comments and highlights in the replacement's old text, read there and not in the whole
  // file: a replacement holds their tracked changes, which accepting it settles, every order
  // reading alike, format §3.12 and #2325, but a comment or a highlight in its old text is lost
  // when it is accepted)
  const span = findLedger(text);
  const body = span ? span.start : text.length;
  const found: { id: string; kind: 'cmt' | 'hl' }[] = [];
  for (const change of whole.changes) {
    if (change.to <= change.from || change.from >= body) continue;
    for (const opener of text.slice(change.from, Math.min(change.to, body)).matchAll(OPENER)) {
      found.push({ id: opener[2]!, kind: opener[1] as 'cmt' | 'hl' });
    }
  }
  if (found.length === 0) return undefined;
  const ledger = span ? readSpan(span).ledger : undefined;
  const byOf = (id: string) =>
    ledger?.marks[id]?.by ?? ledger?.comments.find((thread) => thread.id === id)?.by;
  const named: string[] = [];
  for (const { id, kind } of found) {
    const by = byOf(id);
    if (!by || by === author.handle) continue;
    const who = ledger?.people.find((person) => person.handle === by)?.name ?? by;
    const name = `${who}'s ${kind === 'cmt' ? 'comment' : 'highlight'}`;
    if (!named.includes(name)) named.push(name);
  }
  if (named.length === 0) return undefined;
  const list =
    named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : (named[0] ?? '');
  const question = new EditError(
    `This change can't be tracked without taking in ${list} next to it.`,
    'no-legal-placement',
  );
  // (asked once: the unit's replacement isn't looked for again where it is caught)
  takesInAsked.add(question);
  throw question;
}

/** Whether `changes` hold a mark of a person other than `author` in the old text of a payload:
 * deciding the author's change would decide theirs. */
/**
 * The words of the question before a list typed in an item beside another person's change
 * (#2439's second review): whose change the tracked write would take in, and that made without
 * tracking it stays theirs, pending.
 */
function apartWords(text: string, changes: readonly TextChange[], author: string): string {
  const parsed = parse(text);
  const inside = new Set(
    payloadMarksOf(parse(applyChanges(text, changes))).map(({ mark }) => mark.id),
  );
  const taken = parsed.marks.filter((mark) => mark.entry.by !== author && inside.has(mark.id));
  const people = [...new Set(taken.map((mark) => mark.entry.by))];
  const name =
    people.length === 1
      ? parsed.ledger.people.find((person) => person.handle === people[0])?.name
      : undefined;
  const whose =
    people.length > 1 ? "other people's" : name === undefined ? "another person's" : `${name}'s`;
  const many = taken.length > 1;
  return `This change can't be tracked apart from ${whose} pending ${many ? 'changes' : 'change'} next to it. Made without tracking, ${many ? 'they stay' : 'it stays'} pending, as ${many ? 'they are' : 'it is'}.`;
}

function holdsTheirs(text: string, changes: readonly TextChange[], author: string): boolean {
  const theirs = new Set(
    parse(text)
      .marks.filter((mark) => mark.entry.by !== author)
      .map((mark) => mark.id),
  );
  if (theirs.size === 0) return false;
  return payloadMarksOf(parse(applyChanges(text, changes))).some(({ mark }) => theirs.has(mark.id));
}

/**
 * The replacement of the unit that holds `edits` on a definition's lines (#1997), where it reads as
 * its newest view and alike in every order of decisions, and holds no other person's mark in its
 * old text: their change stays theirs to decide, never folded into the author's. The unit the
 * ladder takes first, and where that holds their mark, the narrower one without the block beside
 * it. Undefined where neither is written.
 */
function definitionUnit(
  text: string,
  edits: readonly TextChange[],
  author: string,
  again: () => EditContext,
): TrackedEdits | undefined {
  for (const narrow of [false, true]) {
    let whole: TrackedEdits | undefined;
    try {
      whole = widenedAtOnce(text, edits, again(), narrow, true);
    } catch {
      // no unit holds it
    }
    if (whole && definitionWrites(text, whole, author)) return whole;
  }
  return undefined;
}

/**
 * Whether `whole`, a replacement of the unit that holds an edit on a definition's lines, is
 * written (#1997): it holds no other person's mark in its old text, puts no marker on a
 * definition's line, and reads as its newest view and alike in every order of decisions.
 */
function definitionWrites(text: string, whole: TrackedEdits, author: string): boolean {
  if (holdsTheirs(text, whole.changes, author)) return false;
  const after = applyChanges(text, whole.changes);
  if (markedDefinitionLines(after) > markedDefinitionLines(text)) return false;
  if (readsOtherMicromark(text, whole.changes)) return false;
  const first = Math.min(...whole.changes.map((change) => change.from));
  const last = Math.max(...whole.changes.map((change) => change.from + change.insert.length));
  return !ordersReadOtherwiseNear(after, first, last);
}

/**
 * Whether an edit takes text out from before the copy of a move of blocks into the copy, across the
 * move's first opener (format §3.14, #1517): it joins the block before the copy to the copy's first
 * block. The half of it in the copy can't go back with the copy, and the half before it would join
 * that block to whatever followed it once the move is rejected, so that rejecting the move would take
 * the other person's change away with the copy. Like a deletion across the copy's end, which no fine
 * form writes, it is a replacement of the unit that holds the whole move (§3.12).
 */
function joinsIntoCopy(text: string, edits: readonly TextChange[]): boolean {
  // Cheap first: a deletion, and a move of blocks in the ledger.
  if (!edits.some((edit) => edit.from < edit.to) || !/\bmove: /.test(text)) return false;
  const parsed = parse(text);
  return parsed.marks.some((mark) => {
    if (mark.kind !== 'ins' || mark.payload !== undefined) return false;
    if (mark.entry.move === undefined || mark.entry.group === undefined) return false;
    const first = mark.segments[0];
    if (!first) return false;
    const start = openerRange(first).to;
    return edits.some((edit) => {
      if (edit.from >= start) {
        // The opener at the end of the block above (a list item's copy, whose break after the
        // move's split starts it): the break taken out from right after the opener and the split
        // joins that block to the copy all the same (#1818).
        const line = text.lastIndexOf('\n', first.open.from - 1) + 1;
        return (
          // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
          // span from the first `<!--` to the last `-->`, text between them too, which the code here was
          // written and tested against (a reader's markers would change what it writes).
          /^(?:<!--[\s\S]*-->)?$/.test(text.slice(start, edit.from)) &&
          /[\r\n]/.test(text.slice(edit.from, edit.to)) &&
          text
            .slice(line, first.open.from)
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/^[ \t>]*(?:[-*+]|\d{1,9}[.)])?[ \t]*/, '')
            .trim() !== ''
        );
      }
      if (edit.from >= first.open.from) return false;
      if (edit.to > start) return true;
      // Up to the copy's first text, with only white space and markers left between: the break
      // before the copy taken out from the end of a line's text (⌫ at the copy's start), which
      // joins the two. A deletion of whole lines before the copy joins nothing.
      const line = text.lastIndexOf('\n', edit.from - 1) + 1;
      return (
        // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
        // span from the first `<!--` to the last `-->`, text between them too, which the code here was
        // written and tested against (a reader's markers would change what it writes).
        /^\s*(?:<!--[\s\S]*-->\s*)?$/.test(text.slice(edit.to, start)) &&
        /[\r\n]/.test(text.slice(edit.from, edit.to)) &&
        text
          .slice(line, edit.from)
          .replace(/<!--[\s\S]*?-->/g, '')
          .trim() !== ''
      );
    });
  });
}

/**
 * A paragraph typed under the last block of the file, where that block is a table, an image alone,
 * a tag alone or a rule (`opensUnderBlock`, #1847): one edit that types a paragraph break and a
 * line of text at the end of the block's last line, or at the start of the line under it, with
 * nothing but blank lines and the ledger after it. Its opener goes alone on the line right under the
 * block, and its closer alone on the line after the text, `| 1 | 2 |⏎<!--ins k3x9-->⏎⏎x⏎<!--/k3x9-->`: the opener's carrier is its own line break and
 * the blank line is the insertion's (format §3.3), so rejecting it gives the file back byte for byte
 * and accepting it leaves `| 1 | 2 |⏎⏎x`, and the block's own lines are as they were. A split at the
 * block's end (#1834) would change the block while the change is pending; an opener after a blank
 * line (#514) left that blank line behind when rejected. Undefined for any other edit.
 */
function paragraphUnderBlock(
  plan: Plan,
  edits: readonly TextChange[],
  views: Views,
): TrackedEdits | undefined {
  const { text, eol } = plan;
  const edit = edits.length === 1 ? edits[0] : undefined;
  if (!edit || edit.from !== edit.to) return undefined;
  const typed = /^\r?\n[ \t]*\r?\n([^\r\n]*)$/.exec(edit.insert)?.[1];
  if (typed === undefined) return undefined;
  // The block's last line ends at the edit, or the edit starts the line under it.
  let end = edit.from;
  if (end >= eol.length && text.startsWith(eol, end - eol.length)) end -= eol.length;
  else if (!text.startsWith(eol, end)) return undefined;
  const under = end + eol.length;
  const start = lineStart(text, end);
  const line = text.slice(start, end);
  if (start <= plan.frontEnd || !opensUnderBlock(line, typed)) return undefined;
  plan.verbatim ??= scan(text).verbatim;
  if (plan.verbatim.some((v) => v.from <= end && v.to >= start)) return undefined;
  // Nothing after it but blank lines, then the ledger or the end of the file.
  const body = plan.parsed.ledgerRange?.from ?? text.length;
  if (text.slice(under, body).trim() !== '') return undefined;
  const id = newMark(plan);
  const changes = commitTracked(
    text,
    [{ from: under, to: under, insert: `<!--ins ${id}-->${eol}${eol}${typed}${eol}<!--/${id}-->` }],
    plan.ledger,
    { parsed: plan.parsed, created: [id], views },
  );
  return { changes, markIds: [id], extendedIds: [] };
}

/**
 * Edits inside one block of code, display math or raw text (format §3.5, rule 9): a substitution of
 * the whole block, with the old block as its payload and the newest code in the file. Edits in a
 * block that the author's own pending insertion or substitution holds edit the code and make no
 * mark; in one that another person's holds they are refused. Undefined when the edits are not in
 * the code of one block.
 */
function codeEdits(
  plan: Plan,
  edits: readonly TextChange[],
  views: Views,
): TrackedEdits | undefined {
  const { text, ctx } = plan;
  plan.verbatim ??= scan(text).verbatim;
  const found = codeBlockOf(
    text,
    plan.verbatim,
    edits.map((edit) => ({ ...edit, insert: inEol(edit.insert, plan.eol) })),
    plan.frontEnd,
    plan.markers,
  );
  if (!found) {
    // Text that follows a pending deletion of a break, indented as code is: code in the original
    // text, text of the block before it in the newest. No key goes there until it is decided.
    const first = edits[0];
    if (first && edits.length === 1) {
      const start = lineStart(text, first.from);
      const marker = plan.markers.find(
        (m) =>
          m.role === 'open' &&
          m.mark !== undefined &&
          m.from >= start &&
          m.to <= first.from &&
          lineEnd(text, m.to) >= first.from &&
          // Another person's deletion of a blank line: the text after it is code in the original.
          m.mark.entry.by !== ctx.author.handle &&
          /\n[ \t]*\r?\n[ \t]*$/.test(m.segment?.payload ?? '') &&
          /^(?: {4}|\t)/.test(text.slice(m.to, m.to + 4)),
      );
      if (marker?.mark) throw markInCode(plan.parsed, marker.mark, ctx.author);
    }
    return undefined;
  }
  const { block, edits: typed } = found;
  const holders = holdersOf(block, plan.containers);
  // A marker in the block's range, its fence or tag lines included, is a change in the code: the
  // block would go whole into the payload with it. Only the substitution that holds the block is
  // the author's own to edit through.
  for (const mark of plan.parsed.marks) {
    if (holders.some((holder) => holder.mark === mark)) continue;
    const inside = mark.segments.some(
      ({ open, close }) =>
        (open.from < block.to && open.to > block.from) ||
        (close !== undefined && close.from < block.to && close.to > block.from),
    );
    if (inside) throw markInCode(plan.parsed, mark, ctx.author);
  }
  // Another person's pending change that the block or the blank line that opens it holds or touches.
  // Your own marks never refuse a key here.
  for (const mark of block.near ?? []) {
    if (mark.entry.by !== ctx.author.handle && !holders.some((holder) => holder.mark === mark)) {
      throw markInCode(plan.parsed, mark, ctx.author);
    }
  }
  const theirs = holders.find((holder) => !holder.own);
  if (theirs) throw theirChange(plan.parsed, theirs.mark, ctx.author);
  if (!found.inCode) throw new EditError(NOT_CODE, 'no-legal-placement');
  const raw = text.slice(block.from, block.to);
  if (plan.eol === '\r\n' ? /(?<!\r)\n/.test(raw) : /\r\n/.test(raw)) {
    throw new EditError(MIXED_BREAKS, 'no-legal-placement');
  }
  for (const edit of typed) if (edit.insert !== '') assertNoMarkup(edit.insert);
  assertStillBlock(block, edited(text, block, typed));
  const now = edited(text, block, typed);
  if (holders.length > 0) {
    // The pending change already holds the block: the edits are the only change to the file.
    const intended = applyChanges(text, typed);
    const changes = commitTracked(text, typed, plan.ledger, {
      parsed: plan.parsed,
      keepLedger: true,
      views,
      verify: (after) => {
        if (after !== intended) throw new EditError(SELF_CHECK, 'no-legal-placement');
      },
    });
    const own = [...new Set(holders.map((holder) => holder.mark.id))];
    return { changes, markIds: [], extendedIds: own };
  }
  const id = newMark(plan);
  // The first line's prefix stays in front of the opener's line and carries on in its carrier.
  const old = text.slice(block.from + block.prefix.length, block.oldTo ?? block.to);
  // Where a blank line follows the block, the closer takes its place, so that the line break after
  // the closing fence is the block's, and the file keeps as many blank lines as it had: the payload
  // ends with that line break, and the closer stands at the start of the blank line. Otherwise the
  // closer goes on a line of its own, and accepting leaves one blank line more (format §3.3).
  const body = plan.parsed.ledgerRange?.from ?? text.length;
  const roomy =
    !block.unclosed &&
    block.prefix === '' &&
    text.startsWith(plan.eol + plan.eol, block.to) &&
    block.to + 2 * plan.eol.length <= body;
  const closer = `<!--/${id}-->`;
  const payload = payloadText(roomy ? old + plan.eol : old, plan.eol);
  const tail = roomy ? block.to + plan.eol.length : block.to;
  // A block with no closing fence gets one: the closer would stand inside its code otherwise. The
  // old block is the payload and stays as it was, so rejecting gives the unclosed block back.
  const fence = /`{3,}|~{3,}/.exec(block.open)?.[0] ?? '```';
  const added =
    block.unclosed && !closesAtEnd(block, now)
      ? (/\n$/.test(now) ? '' : plan.eol) + block.prefix + fence
      : '';
  const content =
    now.slice(block.prefix.length) + added + (roomy ? plan.eol : plan.eol + block.prefix);
  const changes = commitTracked(
    text,
    [
      {
        from: block.from,
        to: block.from,
        insert: `${block.prefix}<!--sub ${id} ${encodePayloadText(payload)}-->${plan.eol}${block.prefix.trimEnd()}${plan.eol}`,
      },
      ...typed,
      // The closing fence (an unclosed block's) and the closer follow the block's last character.
      roomy
        ? { from: tail, to: tail, insert: closer }
        : { from: block.to, to: block.to, insert: `${added}${plan.eol}${block.prefix}${closer}` },
    ],
    plan.ledger,
    {
      parsed: plan.parsed,
      created: [id],
      views,
      // The substitution holds the old block as its payload and the newest code as its text, and
      // the file is as it was around them: both views read as they did, but for the edits.
      verify: (after, parsed) => {
        const mark = parsed.marks.find((candidate) => candidate.id === id);
        const segment = mark?.segments[0];
        if (
          mark?.kind !== 'sub' ||
          mark.segments.length !== 1 ||
          !segment?.close ||
          !segment.carrier ||
          mark.payload !== payload ||
          after.slice(segment.carrier.to, segment.content.to) !== content ||
          !after.startsWith(text.slice(0, block.from)) ||
          !after.endsWith(text.slice(tail))
        ) {
          throw new EditError(SELF_CHECK, 'no-legal-placement');
        }
      },
    },
  );
  return { changes, markIds: [id], extendedIds: [] };
}

/** The words of the fine form's refusal where no way of writing a change reads alike in every order of
 * decisions: the editor and an agent's edit then write the unit as a replacement (format §3.12). */
export const NO_FINE_FORM = "Track Changes can't record this edit exactly.";

/** How many ways of writing a change next to a mark are tried (as typed, then by a character). */
const MOST_MODES = 8;

const SPLIT_ALONE = "A line break here can't be tracked.";

/** A split that stands alone on a line, with only closers in front of it, on a line that goes on a
 * paragraph: an HTML block that ends the paragraph, and the list it is in, which the file reads and
 * the newest view doesn't (#598, #615). Whether `changes` write one that `text` has not. */
function splitsAlone(text: string, changes: readonly TextChange[]): boolean {
  const alone = /^[ \t>]*(?:<!--\/[^>]*-->)+<!--split [^>]*-->[ \t]*$/;
  const count = (body: string) => {
    const lines = body.split('\n');
    let found = 0;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (!line.includes('<!--split') || !alone.test(line)) continue;
      // The line above has words of a paragraph: nothing but markers, quote marks and spaces would
      // be a blank line or a marker's own.
      // (A closing fence above is the code's: a split stands alone after it by design, §3.2.)
      const above = (lines[i - 1] ?? '').replace(/<!--[^]*?-->/g, '');
      // Nor is indented code above it, four columns in from this line.
      const indent = (l: string) => /^[ \t>]*/.exec(l)?.[0].replace(/>/g, '').length ?? 0;
      // Only in a list: the paragraph above starts with an item's marker (a quote or a paragraph
      // outside a list keeps the split alone after its closer, as a backslash's break does).
      let top = i - 1;
      while (top > 0 && /[^\s>]/.test((lines[top - 1] ?? '').replace(/<!--[^]*?-->/g, ''))) top--;
      const inList = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(
        (lines[top] ?? '').replace(/<!--[^]*?-->/g, ''),
      );
      if (
        inList &&
        /[^\s>]/.test(above) &&
        !/^[ \t>]*(?:`{3,}|~{3,})/.test(above) &&
        indent(above) - indent(line) < 4
      ) {
        found++;
      }
    }
    return found;
  };
  return count(applyChanges(text, changes)) > count(text);
}

const SPLIT_IN_INDENT = "A line break inside a pending indent change can't be tracked.";

/** Whether a split stands inside a change of an indent (`fmt … was=indent=…`): the blank line that
 * the split makes is spaced by which of the two is decided first (#605). */
function splitsIndent(after: string): number {
  if (!after.includes('indent=')) return 0;
  let n = 0;
  for (const open of after.matchAll(/<!--fmt (\w{4})\b[^>]*\bindent=[^>]*-->/g)) {
    const close = after.indexOf(`<!--/${open[1]}-->`, open.index);
    if (close < 0) continue;
    if (after.slice(open.index, close).includes('<!--split')) n++;
  }
  return n;
}

/** A change next to another mark, written as typed, reads otherwise in some order of decisions. */
class ReadsOtherwise extends Error {}

/** Whether `coverBreaks` took a replacement to the end of a setext underline at the body's end
 * (#2427) in the write being made, and whether it may: `trackedEdits` writes again without it where
 * that write reads otherwise. */
let underlineClampUsed = false;
let underlineClampOff = false;

function editsOnce(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  mode: number,
): TrackedEdits {
  const plan = createPlan(text, ctx, mode);
  const views = viewsOnce();
  // A caret between the CR and the LF of a line break is after the line break: text typed there
  // would leave a CR of its own, which Markdown reads as a line break.
  edits = edits.map((edit) =>
    edit.from === edit.to && text[edit.from - 1] === '\r' && text[edit.from] === '\n'
      ? { ...edit, from: edit.from + 1, to: edit.from + 1 }
      : edit,
  );
  // Code, display math and raw text take no markers: a change inside one replaces the block whole
  // (format §3.5).
  const code = codeEdits(plan, edits, views);
  if (code) return code;
  // A paragraph typed under the last block of the file where that block is a table, a picture or a
  // tag alone, or a rule: its opener goes on the line right under the block (#1847).
  const under = paragraphUnderBlock(plan, edits, views);
  if (under) return under;
  // Text typed into a cell is written as a cell holds it: a pipe `\|`, a line break `<br>` (§3.7).
  edits = cellEdits(text, edits, plan.parsed);
  checkTableEdits(text, edits, plan.parsed);
  checkAlignGap(text, edits, plan.parsed);
  // Text that starts with a space, typed right after a bare list marker, is written after the
  // marker's space, which is written as it is (format §3.2): the insertion never stands between
  // a marker and the space after it.
  const spaced = bareMarkerSpaces(text, edits, plan);
  if (spaced) return withPipes(text, spaced.edits, ctx, spaced.writes);
  // A marker at the start of a row without a leading pipe needs one (format §3.7, rule 7): write a
  // plain one first, and make the edit after it. A row has one leading pipe: where `leadingPipeAt`
  // writes it (at the start of the text, after the row's indent), the one that an emptied first cell
  // needs (`outerPipeWrites`, at the start of the line) is the same pipe, and an indented row would
  // be given a second, two cells where its delimiter row has one.
  const pipes: PipeWrite[] = edits.flatMap((edit) => {
    const at = leadingPipeAt(text, edit, plan.parsed);
    const outer = outerPipeWrites(text, edit, plan.parsed);
    return [
      ...(at === null ? [] : [{ at, insert: '| ', leading: true }]),
      ...(at === null ? outer : outer.filter((write) => !write.leading)),
    ];
  });
  const unique = pipes.filter(
    (write, i) => pipes.findIndex((o) => o.at === write.at && o.leading === write.leading) === i,
  );
  if (unique.length > 0) return withPipes(text, edits, ctx, unique);
  checkBlockEdits(plan.parsed, edits, ctx.author, views);
  for (const edit of edits) {
    // Text typed in a row or column the author inserted is part of its insertion (format §3.7).
    if (
      inOwnInsertedRow(text, edit, plan.parsed, ctx.author.handle) ||
      inOwnInsertedCol(text, edit, plan.parsed, ctx.author.handle)
    ) {
      const typed = inEol(edit.insert, plan.eol);
      if (typed !== '') assertNoMarkup(typed);
      plan.changes.push({ from: edit.from, to: edit.to, insert: typed });
    } else planEdit(plan, edit);
  }
  if (plan.changes.length === 0) return { changes: [], markIds: [], extendedIds: [] };
  // Widening an edit over a link or a break can make it reach into the next one. The changes of
  // one edit stand around the markers in its range, and another edit can fall between them: the
  // text that the widened edit writes again would then stand on the wrong side of it.
  const sorted = plan.changes.toSorted((a, b) => a.from - b.from || a.to - b.to);
  const meets = (a: Range, b: Range) =>
    b.from === b.to ? a.from < b.from && b.from < a.to : a.from < b.to && b.from < a.to;
  if (
    sorted.some((change, i) => i > 0 && change.from < (sorted[i - 1]?.to ?? 0)) ||
    plan.spans.some((a, i) => plan.spans.some((b, j) => i !== j && meets(a, b)))
  ) {
    throw new EditError(
      "Two of these changes touch the same spot, so they can't be tracked.",
      'no-legal-placement',
    );
  }
  // An edit that changes the author's own mark in place gives it the new note, which replaces the
  // old one (format §5.4); with no note, the old one stays.
  if (ctx.note !== undefined) {
    for (const id of new Set(plan.touched)) {
      const entry = plan.ledger.marks[id];
      if (entry !== undefined && !plan.created.includes(id)) entry.note = ctx.note;
    }
  }
  const changes = commitTracked(text, plan.changes, plan.ledger, {
    parsed: plan.parsed,
    created: [...new Set([...plan.created, ...plan.split])].filter(
      (id) => !plan.exempt.includes(id),
    ),
    exempt: plan.exempt,
    verify: (after, parsed, changes) => {
      checkMarks(plan, after, parsed);
      checkBlockChanges(plan.parsed, after, parsed, ctx.author, views, changes);
      checkBreaks(plan, after, parsed);
      // No key is written with a pipe of a row in a change of its own (format §3.7, rule 7).
      assertRowsStay(text, edits, changes, plan.parsed);
      // A change that stands against another mark reads as typed in every order of decisions, or
      // is written again by a character, or is refused (format §3.1, rule 5).
      if (plan.emphasis.touched) {
        const ids = new Set(plan.emphasis.near);
        if (!emphasisReadsAlike(after, ids)) {
          if (mode === 0 || mode < plan.emphasis.options) throw new ReadsOtherwise();
          const next = neighbours(after, ids);
          const other =
            next.find(
              (mark) => mark.entry.by !== ctx.author.handle && mark.entry.by !== 'unknown',
            ) ?? next[0];
          throw new EditError(
            other
              ? changesHow(parsed, other, ctx.author)
              : "This edit can't be tracked next to bold or italic text.",
            'no-legal-placement',
          );
        }
      }
      // A change that took in the text of another person's format change reads as its newest view in
      // every order of decisions, or is replaced with the unit that holds it (#265). A table cell
      // has no such replacement of its own here, and is written as before.
      if (
        plan.emphasis.intoFormat &&
        !edits.some((edit) => isTableRowAt(text, edit.from)) &&
        // An edit across a line break is no letter beside a run: its blocks are the unit's own.
        !edits.some((edit) => /\n/.test(text.slice(edit.from, edit.to) + edit.insert)) &&
        changes.length > 0 &&
        ordersReadOtherwiseNear(
          after,
          Math.min(...changes.map((change) => change.from)),
          Math.max(...changes.map((change) => change.from + change.insert.length)),
        )
      ) {
        throw new ReadsOtherwise();
      }
      // Whatever the path: no marker this edit brings right after an unescaped backslash.
      if (escapedMarkers(after, parsed) > escapedMarkers(text, plan.parsed)) {
        const at = escapedMarkerAt(after, parsed) ?? -1;
        throw new EditError(backslashBeforeAt(parsed, at, ctx.author), 'no-legal-placement');
      }
      if (bringsBroken(after, parsed) > bringsBroken(text, plan.parsed)) {
        throw new EditError(AFTER_BRING, 'no-legal-placement');
      }
      // Nor in any other order of decisions: the old text of a change, given back, ends in one.
      const now = restoredEscapes(after, parsed, new Set([...plan.created, ...plan.split]));
      if (now.length > 0 && now.length > restoredEscapes(text, plan.parsed, new Set()).length) {
        throw new EditError(
          backslashBeforeAt(parsed, now.at(-1) ?? -1, ctx.author),
          'no-legal-placement',
        );
      }
    },
    inCode: inCodeWords(text, edits, views),
    views,
  });
  selfCheck(plan, edits, changes, views);
  if (changes.some((change) => change.insert.includes('<!--split'))) {
    if (splitsAlone(text, changes)) throw new EditError(SPLIT_ALONE, 'no-legal-placement');
    if (splitsIndent(applyChanges(text, changes)) > splitsIndent(text)) {
      throw new EditError(SPLIT_IN_INDENT, 'no-legal-placement');
    }
  }
  const markIds = [...new Set(plan.created)];
  const extendedIds = [...new Set(plan.touched)].filter((id) => !markIds.includes(id));
  return { changes, markIds, extendedIds };
}

/** A list marker at the start of a line, after its quote markers and the markers of the items it
 * is nested in (each space belongs to one quantifier only, so that no line backtracks), with nothing after it: `-`, `*`, `+`, `1.` or `1)`, a bare marker. */
export const BARE_MARKER =
  /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))*[ \t]*(?:[-+*]|\d{1,9}[.)])$/;

/** What a thematic break, a setext underline, or a link reference definition
 * starts with, in the text typed into an empty list item: the file reads these lines as text of
 * the item, with the insertion's mark between the marker and them, and the view as a block. */
const BLOCK_START =
  /^(?:([-*_])(?:[ \t]*\1){2,}[ \t]*(?:\n|$)|\[[^\]\n]+\]:)|^[^\n]*\S[^\n]*\n[ \t]*(?:=+|-+)[ \t]*(?:\n|$)/;

/** A line of an item that is three or more of one of `-`, `*` and `_`, with spaces between. */
const THEMATIC_ITEM =
  /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)+([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** Whether the typed character completes a thematic break after an item's marker (`- --` and `-`):
 * the file, with the marks' comments in it, reads the line as an item of text. */
function makesThematicBreak(text: string, edit: TextChange, start: number): boolean {
  if (!/^[-*_ \t]+$/.test(edit.insert)) return false;
  let left = text.slice(start, edit.from).replace(/<!--[^]*?-->/g, '');
  // The opener of a mark that starts a block stands after the marker, and the text on the next line:
  // the item's line is the two together.
  if (/^[ \t]+[-*_ \t]*$/.test(left) && start > 0) {
    const above = text.slice(lineStart(text, start - 1), start - 1).replace(/<!--[^]*?-->/g, '');
    if (
      /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*(?:[-+*]|\d{1,9}[.)])[ \t]*$/.test(above)
    ) {
      left = `${above.replace(/[ \t]*$/, '')} ${left.trim()}`;
    }
  }
  const right = text.slice(edit.from, lineEnd(text, edit.from)).replace(/<!--[^]*?-->/g, '');
  if (!/^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]/.test(left + ' ') && left.trim() !== '') return false;
  const after = left + edit.insert + right.replace(/\r$/, '');
  return THEMATIC_ITEM.test(after) && !THEMATIC_ITEM.test(left + right.replace(/\r$/, ''));
}

/** Whether `edit` types, in an item with no text, text that starts a block of its own (#583). */
function startsBlockInEmptyItem(text: string, edit: TextChange): boolean {
  if (edit.from !== edit.to || edit.insert === '') return false;
  const start = lineStart(text, edit.from);
  if (makesThematicBreak(text, edit, start)) return true;
  if (
    !/^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))*[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]?$/.test(
      text.slice(start, edit.from),
    )
  )
    return false;
  // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
  // span from the first `<!--` to the last `-->`, text between them too, which the code here was
  // written and tested against (a reader's markers would change what it writes).
  if (!/^(?:<!--[^]*-->)?\r?$/.test(text.slice(edit.from, lineEnd(text, edit.from)))) return false;
  return BLOCK_START.test(edit.insert.replace(/^[ \t]+/, ''));
}

/**
 * The edits that write text with a space first right after a bare list marker (`-` or `2.` alone
 * on its line, an empty item to Markdown), as the space written as it is, with no mark, and the
 * rest of the text after it (format §3.2). An insertion that began with the space would stand
 * between the marker and its space: `-<!--ins x--> a<!--/x-->` is a paragraph to a reader that
 * doesn't know the markers, though the newest view has an item. Written as
 * `- <!--ins x-->a<!--/x-->` it reads as an item in every order of decisions, and rejected leaves
 * `- `, an empty item, as the bare marker was. A lone space is the space alone, with no mark at
 * all. A tab first is the marker's separator, written as typed. Undefined where no edit is such: a marker with text after it is no bare marker, and text
 * that doesn't start with a space needs none.
 */
function bareMarkerSpaces(
  text: string,
  edits: readonly TextChange[],
  plan: Plan,
): { edits: TextChange[]; writes: PipeWrite[] } | undefined {
  const writes: PipeWrite[] = [];
  const rest = edits.map((edit) => {
    if (edit.from !== edit.to || !/^[ \t]/.test(edit.insert)) return edit;
    if (plan.parsed.ledgerRange !== null && edit.from >= plan.parsed.ledgerRange.to) return edit;
    const at = snapOut(plan.markers, edit.from, false);
    const start = lineStart(text, at);
    if (!BARE_MARKER.test(text.slice(start, at))) return edit;
    // Nothing after it on the line but markers.
    // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
    // span from the first `<!--` to the last `-->`, text between them too, which the code here was
    // written and tested against (a reader's markers would change what it writes).
    if (!/^(?:<!--[^]*-->)?\r?$/.test(text.slice(at, lineEnd(text, at)))) return edit;
    // A tab is the marker's separator as typed: its content column is the tab's, not a space's.
    writes.push({ at, insert: edit.insert[0] ?? ' ', leading: true });
    return { ...edit, from: at, to: at, insert: edit.insert.slice(1) };
  });
  return writes.length > 0 ? { edits: rest, writes } : undefined;
}

/** The edits of `text` made as they are after the plain pipes `writes` (a leading `| ` before a marker
 * or in front of a first cell that the edit empties, a trailing ` |` after a last one) are written, in
 * order, and the changes mapped back, with the pipes written before them (format §3.7, rule 7). */
function withPipes(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  writes: readonly PipeWrite[],
): TrackedEdits {
  const sorted = writes.toSorted((a, b) => a.at - b.at || Number(b.leading) - Number(a.leading));
  const written = sorted.map(({ at, insert }) => ({ from: at, to: at, insert }));
  // Text at the place of a leading pipe moves after it; text at a trailing one stays before it.
  const shifted = (at: number) =>
    at +
    sorted
      .filter((write) => (write.leading ? write.at <= at : write.at < at))
      .reduce((sum, write) => sum + write.insert.length, 0);
  const moved = edits.map((edit) => ({
    ...edit,
    from: shifted(edit.from),
    to: shifted(edit.to),
  }));
  const done = trackedEdits(applyChanges(text, written), moved, ctx);
  // A change that widened over the pipe's space reaches into the pipe just written, and would come
  // back with its start after its end: the pipe goes without its space then, so that nothing of it
  // lies inside a change (#429).
  const reach = (at: number) => {
    let offset = 0;
    for (const w of sorted) {
      const place = w.at + offset;
      if (at > place && at < place + w.insert.length) return true;
      offset += w.insert.length;
    }
    return false;
  };
  if (
    writes.some((w) => w.leading && w.insert === '| ') &&
    done.changes.some((c) => c.from < c.to && reach(c.from))
  ) {
    return withPipes(
      text,
      edits,
      ctx,
      writes.map((w) => (w.leading ? { ...w, insert: '|' } : w)),
    );
  }
  // A position of the text with the pipes in it, back in the text without them: those just after a
  // pipe are where the pipe is written.
  const back = (at: number) => {
    let offset = 0;
    let passed = 0;
    for (const write of sorted) {
      const place = write.at + offset;
      if (place + write.insert.length <= at) passed += write.insert.length;
      offset += write.insert.length;
    }
    return at - passed;
  };
  const changes: TextChange[] = [];
  const used = new Set<PipeWrite>();
  // A bare marker's space that a change takes in (the replacement of the unit that holds the
  // marker, written after the space): the replacement is written from the text as it is, whose old
  // text is the marker without it, so that rejecting gives the file back (#2021).
  let offset = 0;
  for (const write of sorted) {
    const place = write.at + offset;
    const end = place + write.insert.length;
    if (/^[ \t]+$/.test(write.insert) && done.changes.some((c) => c.from < place && end <= c.to)) {
      throw new EditError(NO_FINE_FORM, 'no-legal-placement');
    }
    offset += write.insert.length;
  }
  for (const change of done.changes) {
    const from = back(change.from);
    for (const write of sorted) {
      if (write.at <= from && !used.has(write)) {
        used.add(write);
        changes.push({ from: write.at, to: write.at, insert: write.insert });
      }
    }
    changes.push({ ...change, from, to: back(change.to) });
  }
  for (const write of sorted) {
    if (!used.has(write)) changes.push({ from: write.at, to: write.at, insert: write.insert });
  }
  return { ...done, changes: changes.toSorted((a, b) => a.from - b.from || a.to - b.to) };
}

/**
 * The tracked change that an edit becomes, in offsets of `text`: the changes of the body and of the
 * ledger, where new marks get their entries `{ by, at }` with `note` and `group` when `ctx` has
 * them, and the author is added to the people. `edit` covers visible text; its offsets are UTF-16
 * code units, as in CodeMirror. Inserted text gets the file's line breaks.
 *
 * Which side of the hidden markers at a position the text lands on is the caller's choice, as is
 * the rule that typing at the end of a comment's range extends it and at its start does not
 * (format §4): `rangeEdge` gives the place that rule asks for. A file with a ledger ends with the
 * line break after the ledger, which the newest view shows as text; deleting the final line break
 * of the body leaves that one.
 *
 * @throws RangeError when the edit lies outside the text.
 * @throws EditError when the inserted text holds Redlines markup, when the change would be inside
 *   code or an HTML comment, or when the ledger can't be read.
 */
export function trackedEdit(text: string, edit: TextChange, ctx: EditContext): TextChange[] {
  return trackedEdits(text, [edit], ctx).changes;
}

/** Whether `edits` are one insertion on an item's line after which the line's text starts with a
 * list marker of its own: a list in the item (#2410). */
/**
 * A task's box (`[ ]`, `[x]`) completed by the space typed after it at the start of a list item's
 * text, the box all in the author's own pending insertion (`- <!--ins a-->[ ]<!--/a-->‸sw`): written
 * as the Task command writes the item, a format change of its type (`fmt was=ul`, its box checked
 * for `[x]`), the insertion taken back, where that reads alike in every order. Undefined otherwise
 * (#2439's second review).
 */
function boxAsTask(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
): TrackedEdits | undefined {
  const edit = edits[0];
  if (!edit || edits.length !== 1 || edit.from !== edit.to || !/^[ \t]$/.test(edit.insert)) {
    return undefined;
  }
  // The author's insertion that holds the box, which starts the item's text.
  const start = text.lastIndexOf('<!--ins ', edit.from);
  if (start < 0) return undefined;
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const lead = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+$/.exec(text.slice(from, start));
  if (!lead) return undefined;
  // (The opener on a line of its own, the box on the next, as an item's text that a marker starts
  // is written.)
  const own = /^<!--ins ([a-z0-9]+)-->(?:\r?\n[ \t>]*)?(\[[ xX]\])$/.exec(
    text.slice(start, edit.from),
  );
  if (!own) return undefined;
  const id = own[1]!;
  const closer = `<!--/${id}-->`;
  if (!text.startsWith(closer, edit.from)) return undefined;
  const parsed = parse(text);
  const mark = parsed.marks.find((m) => m.id === id);
  if (!mark || mark.kind !== 'ins' || mark.entry.by !== ctx.author.handle) return undefined;
  const marker = lead[0].trimEnd().replace(/^[ \t>]*/, '');
  if (!/^[-*+]$/.test(marker)) return undefined;
  try {
    const base = applyChanges(text, reject(text, id));
    const at = start;
    const end = base.indexOf('\n', at);
    const range = { from: at, to: end < 0 ? base.length : end };
    const made = trackedFormat(base, range, { kind: 'block', to: 'task' }, ctx);
    let out = applyChanges(base, made.changes);
    // A checked box (`[x]`, `[X]`): the task's new syntax checked, in the same format change, whose
    // rejection writes the bullet back whatever the box.
    const check = own[2]?.[1] ?? ' ';
    if (check !== ' ') {
      const box = out.indexOf('[ ]', at);
      if (box < 0 || box > out.indexOf('\n', at)) return undefined;
      out = out.slice(0, box + 1) + check + out.slice(box + 2);
      // Rejecting it gives the item as it was.
      const fmt = made.markIds[0];
      const body = (t: string) => t.slice(0, parse(t).ledgerRange?.from ?? t.length);
      if (!fmt || body(applyChanges(out, reject(out, fmt))) !== body(base)) return undefined;
    }
    // The body's change and the ledger's apart, so that the checks read the item, not the file
    // from it to the ledger.
    const ledger = (t: string) => parse(t).ledgerRange?.from ?? t.length;
    const changes = [
      ...spanChange(text, out, 0, ledger(text), 0, ledger(out)),
      ...spanChange(text, out, ledger(text), text.length, ledger(out), out.length),
    ];
    // Never a write that takes their mark in.
    if (readsOtherMicromark(text, changes) || holdsTheirs(text, changes, ctx.author.handle)) {
      return undefined;
    }
    return { changes, markIds: made.markIds, extendedIds: [] };
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

/** The one change that turns `a.slice(aFrom, aTo)` into `b.slice(bFrom, bTo)`, its common start and
 * end left out; none where they are the same. */
function spanChange(
  a: string,
  b: string,
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
): TextChange[] {
  let lo = 0;
  while (aFrom + lo < aTo && bFrom + lo < bTo && a[aFrom + lo] === b[bFrom + lo]) lo++;
  let hi = 0;
  while (aTo - hi > aFrom + lo && bTo - hi > bFrom + lo && a[aTo - 1 - hi] === b[bTo - 1 - hi]) {
    hi++;
  }
  if (aFrom + lo === aTo - hi && bFrom + lo === bTo - hi) return [];
  return [{ from: aFrom + lo, to: aTo - hi, insert: b.slice(bFrom + lo, bTo - hi) }];
}
/** Whether the edit types the space after a task's box (`[ ]`, `[x]`) at an item's text start. */
function boxTyped(text: string, edits: readonly TextChange[]): boolean {
  const edit = edits[0];
  if (!edit || edits.length !== 1) return false;
  const from = text.lastIndexOf('\n', edit.from - 1) + 1;
  const before = text
    .slice(from, edit.from)
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\r$/, '');
  return /\[[ xX]\]$/.test(before) || /^[ \t>]*\[[ xX]\]$/.test(before);
}
function listInItem(text: string, edits: readonly TextChange[]): boolean {
  if (edits.length !== 1) return false;
  const edit = edits[0]!;
  if (edit.from !== edit.to || edit.insert.includes('\n')) return false;
  const from = text.lastIndexOf('\n', edit.from - 1) + 1;
  const end = text.indexOf('\n', edit.to);
  const bare = (s: string) => s.replace(/<!--[^]*?-->/g, '').replace(/\r$/, '');
  const line = bare(
    text.slice(from, edit.from) + edit.insert + text.slice(edit.to, end < 0 ? text.length : end),
  );
  // The item's marker alone on the line above, a marker's opener after it (`- <!--ins …-->⏎    1. `).
  const above = from > 0 ? bare(text.slice(text.lastIndexOf('\n', from - 2) + 1, from - 1)) : '';
  const head = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(above)
    ? `${above.trimEnd()} ${line.replace(/^[ \t>]*/, '')}`
    : line;
  // A list marker, or a task's box, at the start of the item's text (#2410).
  return /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:[-*+]|\d{1,9}[.)]|\[[ xX]\])(?:[ \t]|$)/.test(head);
}
