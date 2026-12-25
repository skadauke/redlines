// Widening an edit (format §3.12). An edit that can't be written as marks at the grain it was made,
// so that every order of decisions reads alike, is written as one substitution of the smallest unit
// that holds it: the unit as the old text, the unit as it reads with the edit made as the new text.
// Other people's pending changes in the unit stay in the old text, as the marks they are, in the
// payload's encoding; your own fold into the replacement, as rejecting them would leave the unit.
//
// Nothing calls this yet: the writers that refuse today will call it in their turn. It is the one
// writer all of them share: they differ in why the fine form failed, not in what to write.

import { blankAfter, blankBefore } from './blank-lines.ts';
import { definitionsUsed, endsInDefinition } from './definitions.ts';
import { isPandoc, withDialect } from './dialect.ts';
import {
  INCLUDE_LINE,
  scaffold,
  continuationPrefix,
  bodyStart,
  lineEnd,
  lineStart,
} from './blocks.ts';
import { micromark } from 'micromark';
import {
  gfmAutolinkLiteral,
  gfmAutolinkLiteralHtml,
} from 'micromark-extension-gfm-autolink-literal';
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table';
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item';
import { asJudged, readHtml } from './micromark-read.ts';
import { applyChanges, eolOf } from './changes.ts';
import { accept, isDecidable, reject, rejectMarks } from './decide.ts';
import { addPerson, changesBetween, paragraphBreaks, workingLedger } from './edit-support.ts';
import { EditError } from './errors.ts';
import { idsIn, newId } from './ids.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import { normalizeLedger } from './ledger-order.ts';
import { markGroups, shapeOf as tableShapeOf, stands } from './orders-groups.ts';
import type { MarkGroup } from './orders-groups.ts';
import { setLedger } from './ledger-write.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import {
  intact,
  ledgerFor,
  payloadFile,
  payloadIdsOf,
  payloadMarksOf,
  payloadOfFile,
} from './payload-marks.ts';
import { decodePayload, encodePayload } from './payload.ts';
import {
  asBeforeLazyItemLines,
  lazyDecidedIn,
  lazyLineIn,
  lazyStartIn,
  looksLikeAStart,
  shapeOf,
  unitsOf,
} from './widen-units.ts';
import { TAKES_IN, THEIRS_TAKEN_IN } from './takes-in.ts';
import { maxOf, minOf } from './many.ts';
import type { Unit, UnitKind } from './widen-units.ts';
import type { EditContext, MarkEntry, MarkRange, Parsed, Range, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

/** The most top-level blocks one replacement holds, after closure (format §3.12). A list and a table
 * count as one. Past it the unit is not a reasonable thing to ask a reviewer to read. */
export const WIDEN_MOST_BLOCKS = 8;

export type UntrackableReason =
  /** The edit is in front matter, which no unit can hold. */
  | 'front-matter'
  /** The unit that holds the edit and what it touches is longer than `WIDEN_MOST_BLOCKS`. */
  | 'too-large'
  /** No unit passes the gate, or the end of the file can't hold the marks. */
  | 'no-unit';

/**
 * An edit that no unit can hold. It is not a refusal: the person is asked, and the edit is made
 * without tracking (format §3.13); an agent's edit is refused with words for the agent.
 */
export class Untrackable extends Error {
  override name = 'Untrackable';
  readonly reason: UntrackableReason;
  /** The number of blocks the unit would have held, for `too-large`. */
  readonly blocks: number | undefined;
  /** The people whose pending changes are in it. */
  readonly others: readonly string[];

  constructor(reason: UntrackableReason, message: string, blocks?: number, others: string[] = []) {
    super(message);
    this.reason = reason;
    this.blocks = blocks;
    this.others = others;
  }
}

/** What is replaced: the unit, in the file the replacement is written in. */
export interface WidenedUnit {
  kind: UnitKind;
  /** The rung of the ladder: 0 is the block (or the table, or the code block) the edit is in. */
  rung: number;
  /** Where the replaced text starts and ends in the file before the edit. */
  from: number;
  to: number;
  /** How many top-level blocks it holds. */
  blocks: number;
  /** How many sibling units it is: more than one is a run of them, whose `kind` is `block` (#2052). */
  siblings: number;
}

export interface Widened {
  /** Changes of the file as it was, for the body and the ledger. */
  changes: TextChange[];
  /** The file after them. */
  text: string;
  /** The id of the new substitution. */
  id: string;
  unit: WidenedUnit;
  /** The ids of other people's pending changes that are in its old text. */
  held: string[];
  /** The ids of other people's pending changes that end at the unit's edge without being in its old
   * text (a split's break right in front of it, an insertion right after it): they are decided
   * with the block next to them, and the replacement does not read alike in every order of
   * decisions with them (#107), so a widened edit keeps its refusal (#808). */
  touchingOthers: string[];
  /** The ids of the author's own pending changes in the unit, which folded into the replacement:
   * its old text has them rejected. */
  folded: string[];
}

/** A list item's marker, a bullet or a number, with the spaces after it and a task's box. */
const MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/;

/**
 * Writes `edits`, which are changes to the text of the newest view (what typing with Track
 * Changes off would write), as the replacement of the smallest unit that holds them and passes the
 * gate: the file with the replacement pending reads the newest text as intended, and the original
 * text as it was, and no marker starts a line that did not.
 *
 * @throws Untrackable when no unit holds the edit; EditError when the ledger can't be read.
 */
export function widen(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  /** Where another person's mark ends at the unit's edge, the unit with the block beside it, which
   * holds the mark whole, is tried before the unit is given with the mark left out (#265). */
  beside = false,
  /** For an edit that changes what holds whole blocks (a quote put around them, or taken off them,
   * format §2.6): the lines of those blocks in the newest view. The ladder starts at the blocks
   * themselves, their container's syntax with them, not at the text inside them, and a list or an
   * item may become blocks of another kind (a list parted around a quote). Every such write is kept
   * only where micromark reads its file as the newest view. */
  blocks?: Range,
): Widened {
  // On a lazy line of a paragraph that looks like the start of a block (`1.`, `#`, `-` four columns
  // into an item, `2.` at the top), the replacement must not take another person's pending mark in:
  // the line is read as the paragraph's, whose replacement would hold their mark in its old text.
  // The write that the units before #2445 make (the line alone, where an item's lazy line was read
  // as a block of its own) is tried first, then the paragraph's; where each holds their mark, the
  // edit is refused for it, and the editor asks to make it without tracking (format §3.12).
  const lazy = lazyLineEdited(text, edits);
  if (!lazy) return widenAsRead(text, edits, ctx, beside, blocks);
  const theirs = new Set(
    parse(text)
      .marks.filter((mark) => mark.entry.by !== ctx.author.handle)
      .map((mark) => mark.id),
  );
  // Their comments have nothing to accept: an edit that only those are in the way of is asked to be
  // made without tracking, which keeps them (`TAKES_IN`).
  const comments = new Set(
    parse(text)
      .marks.filter((mark) => mark.kind === 'cmt')
      .map((mark) => mark.id),
  );
  let changesHeld = false;
  const folds = (done: Widened) => {
    const held = done.held.filter((id) => theirs.has(id));
    if (held.some((id) => !comments.has(id))) changesHeld = true;
    return held.length > 0;
  };
  const original = ctx.random;
  const drawn: Uint8Array[] = [];
  const recording: EditContext = original
    ? {
        ...ctx,
        random: (n) => {
          const bytes = original(n);
          drawn.push(Uint8Array.from(bytes));
          return bytes;
        },
      }
    : ctx;
  // (A write not taken is no unit widened to, for the editor to tell of.)
  const told = heard.length;
  if (lazy === 'read') {
    // Read so before #2445 too: the write the units before it make, without their mark.
    const done = asBeforeLazyItemLines(() => widenAsRead(text, edits, ctx, beside, blocks));
    if (folds(done)) theirsTakenIn(changesHeld);
    return done;
  }
  const view = newestView(text);
  const lo = view.map.toSource(minOf(edits.map((edit) => edit.from)), -1);
  const hi = view.map.toSource(maxOf(edits.map((edit) => edit.to)), 1);
  const replay = (): EditContext => {
    let next = 0;
    return original
      ? {
          ...ctx,
          random: (n) => {
            const bytes = drawn[next++];
            return bytes?.length === n ? bytes : original(n);
          },
        }
      : ctx;
  };
  // In turn: the lines alone as the units before #2445 read them, the units as they read now, and
  // the ladder of the units before it; the first that takes no mark of theirs in is written.
  const tries: (() => Widened)[] = [
    () => {
      const was = linesOnly;
      linesOnly = { from: lineStart(text, lo), to: lineEnd(text, hi) };
      try {
        return asBeforeLazyItemLines(() => widenAsRead(text, edits, recording, beside, blocks));
      } finally {
        linesOnly = was;
      }
    },
    () => widenAsRead(text, edits, replay(), beside, blocks),
    () => asBeforeLazyItemLines(() => widenAsRead(text, edits, replay(), beside, blocks)),
  ];
  for (const attempt of tries.slice(0, 2)) {
    try {
      const done = attempt();
      if (!folds(done)) return done;
    } catch (error) {
      if (!(error instanceof Untrackable) && !(error instanceof EditError)) throw error;
    }
    heard.length = told;
  }
  // Else what the units before #2445 make: their refusal, or their write, which holds the mark. That
  // write is told of (`theirsTakenInSoFar`): where the file's write is one that folds their mark,
  // their change is in the edit's way, and the editor asks (`trackedEdits`).
  const done = tries[2]!();
  if (folds(done)) theirsTakenIn(changesHeld);
  return done;
}

/** How many times `widen` found another person's mark in the way of a lazy line's edit (#2445): a
 * write that another writer makes after it, which the units before #2445 never reached, is not
 * taken (`trackedEdits`). */
let theirsTakenInCount = 0;
export const theirsTakenInSoFar = (): number => theirsTakenInCount;

let theirsTakenInWhy = THEIRS_TAKEN_IN;
/** Why the last edit that `theirsTakenInSoFar` counts was refused. */
export const theirsTakenInMessage = (): string => theirsTakenInWhy;

function theirsTakenIn(changes: boolean): void {
  theirsTakenInCount++;
  theirsTakenInWhy = changes ? THEIRS_TAKEN_IN : TAKES_IN;
}

/** The quote marks at a line's start. */
const QUOTE_MARKS = /^(?:[ \t]{0,3}>[ \t]?)*/;

/** The lines a write of the units before #2445 must stay in (`widen`): the ladder ends past them. */
let linesOnly: Range | undefined;

/** Whether `edits` (in the newest view's offsets) touch a lazy line of a paragraph that looks like
 * the start of a block (`lazyStartIn`), before them or after them: `item` where only the flag of
 * #2445 reads it so (the units before it read a block there), `read` where they read it so too, or
 * where the edit makes such a line one (`x+ cd` under a paragraph). */
function lazyLineEdited(text: string, edits: readonly TextChange[]): 'item' | 'read' | false {
  if (edits.length === 0 || !/\n[ \t>]*(?:\d{1,9}[.)]|[-*+#>`~<])/.test(text)) return false;
  const view = newestView(text);
  const lo = minOf(edits.map((edit) => edit.from));
  const hi = maxOf(edits.map((edit) => edit.to));
  unitsOf(text, parse(text));
  const from = view.map.toSource(lo, -1);
  const to = view.map.toSource(hi, 1);
  if (lazyDecidedIn(from, to)) return 'item';
  if (lazyStartIn(from, to)) return 'read';
  // Or a line that looks like one, which the edit makes a lazy line: read in its paragraph, from
  // the blank line above it to the one under it, in the newest view after the edit.
  const line = view.text.slice(view.text.lastIndexOf('\n', lo - 1) + 1);
  // (An empty quote line is no start of a block: the edit that makes it a lazy line is written as
  // before, #2429.)
  if (!looksLikeAStart(line) || /^[ \t>]*\r?(?:\n|$)/.test(line)) return false;
  // (A move's edits come in the order it makes them, not the text's.)
  const after = applyChanges(
    view.text,
    edits.toSorted((a, b) => a.from - b.from || a.to - b.to),
  );
  // The quote marks the line keeps are its containers', and what follows them is what may look
  // like a start: text typed after a quote's `>` makes no line lazy (`> beta` to `> xbeta`).
  const kept = QUOTE_MARKS.exec(after.slice(after.lastIndexOf('\n', lo - 1) + 1))![0];
  if (!looksLikeAStart(line.startsWith(kept) ? line.slice(kept.length) : line)) return false;
  const end = hi + after.length - view.text.length;
  let start = after.lastIndexOf('\n', lo - 1) + 1;
  for (let lines = 0; start > 0 && lines < 200; lines++) {
    const top = after.lastIndexOf('\n', start - 2) + 1;
    if (/^[ \t>]*\r?$/.test(after.slice(top, start - 1))) break;
    start = top;
  }
  let stop = end;
  for (let lines = 0; stop < after.length && lines < 200; lines++) {
    const next = after.indexOf('\n', stop);
    if (next === -1) {
      stop = after.length;
      break;
    }
    const lineEnd = after.indexOf('\n', next + 1);
    if (/^[ \t>]*\r?$/.test(after.slice(next + 1, lineEnd === -1 ? after.length : lineEnd))) {
      stop = next;
      break;
    }
    stop = lineEnd === -1 ? after.length : lineEnd;
  }
  const region = after.slice(start, stop);
  unitsOf(region, parse(region));
  return lazyLineIn(lo - start, Math.max(lo, end) - start) ? 'read' : false;
}

function widenAsRead(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  beside: boolean,
  blocks: Range | undefined,
): Widened {
  const done = unlinkTakenMoves(
    text,
    withDialect(ctx.dialect, () => {
      // A replacement that takes in a half of a move of blocks takes in both, with the move's splits
      // (#1517); where no unit holds them all, the unit that holds the edit is written, and the move's
      // link is dropped (below).
      const parsed = parse(text);
      const halves = movesOf(text, parsed);
      // The try across a blank line (below) draws the ids the first try drew, and no more: it is
      // the same replacement, of other blocks.
      const original = ctx.random;
      const drawn: Uint8Array[] = [];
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
      const replay = (): EditContext => {
        let next = 0;
        return original
          ? {
              ...ctx,
              random: (n) => {
                const bytes = drawn[next++];
                return bytes?.length === n ? bytes : original(n);
              },
            }
          : ctx;
      };
      const attempt = (gap: boolean, by: EditContext): Widened => {
        if (halves.size === 0) return widenIn(text, parsed, edits, by, beside, halves, gap, blocks);
        try {
          return widenIn(text, parsed, edits, by, beside, halves, gap, blocks);
        } catch (error) {
          if (!(error instanceof Untrackable)) throw error;
          return widenIn(text, parsed, edits, by, beside, new Map(), gap, blocks);
        }
      };
      try {
        return attempt(false, first);
      } catch (error) {
        // A deletion that starts or ends on a blank line between blocks (whole lines selected from
        // the blank line above a block, #1675) is held by the blocks on both sides of the blank
        // line: no unit that starts or ends at the blank line holds it.
        if (
          !(error instanceof Untrackable) ||
          error.reason !== 'no-unit' ||
          !edits.every((edit) => edit.insert === '' && edit.from < edit.to)
        ) {
          throw error;
        }
        try {
          const done = attempt(true, replay());
          // The block on the far side may be read with the next one (an item made a lazy line of
          // the paragraph above), line breaks and all: such a write is none. Nor is one that reads
          // otherwise once another person's change beside it is decided (their deletion of the
          // break above an item: rejected, the item is of the list that the replacement's opener,
          // on a line of its own, ends).
          if (readsOtherExactly(done.text) || nearOrdersReadOtherwise(text, done)) throw error;
          return done;
        } catch (again) {
          if (again instanceof Untrackable) throw error;
          throw again;
        }
      }
    }),
  );
  // (A change of whole blocks is a replacement by rule, as code is: it was asked for, not widened.)
  if (blocks) return done;
  heard.push(done.unit);
  // What nobody took in this turn of the event loop was a try that was not written: it is dropped.
  if (heard.length === 1) queueMicrotask(() => (heard.length = 0));
  return done;
}

/**
 * Where each move of blocks stands, by its group: from the first marker of its halves and splits to
 * the end of the last, and, after a split, to the text after the break it stands for, which goes with
 * it (format §3.14). A replacement that takes in a half of a move takes in all of it (#1517): its old
 * text holds the move whole, which is decided there as in the file, and rejecting the replacement
 * gives it back pending. The moves of a table's rows and columns are not here: they stay in the table.
 */
function movesOf(text: string, parsed: Parsed): Map<string, Range> {
  const groups = new Map<string, MarkRange[]>();
  for (const mark of parsed.marks) {
    const group = mark.entry.group;
    if (group !== undefined) groups.set(group, [...(groups.get(group) ?? []), mark]);
  }
  const found = new Map<string, Range>();
  for (const [group, members] of groups) {
    if (!members.some((mark) => mark.entry.move !== undefined)) continue;
    if (members.some((mark) => /^(?:row|col)(?:=|$)/.test(mark.payload ?? ''))) continue;
    let from = Infinity;
    let to = -Infinity;
    for (const mark of members) {
      const extent = extentOf(mark);
      // Deciding a split takes its break away or keeps it: the old text holds the break, and the
      // first character after it, so that the decision there is the decision in the file.
      const next = mark.kind === 'split' ? /\S/.exec(text.slice(extent.to)) : null;
      from = Math.min(from, extent.from);
      to = Math.max(to, next ? extent.to + next.index + 1 : extent.to);
    }
    found.set(group, { from, to });
  }
  return found;
}

/**
 * A replacement whose old text takes in one half of a move of blocks and not the other (the copy,
 * with the changes in it, but not the kept copy at the old place): the two are no move from then on,
 * and the link between them is dropped, so that they are decided as an insertion and a deletion
 * are (format §3.14). A decision in the old text could not reach the kept copy, and one order of
 * deciding them would read otherwise than another (#1463).
 */
function unlinkTakenMoves(text: string, done: Widened): Widened {
  const read = parse(done.text);
  const top = new Set(read.marks.map((mark) => mark.id));
  const all = [...read.marks, ...payloadMarksOf(read).map((found) => found.mark)];
  const exists = new Set(all.map((mark) => mark.id));
  const apart = all.filter((mark) => {
    const partner = mark.entry.move;
    if (partner === undefined || mark.entry.group === undefined) return false;
    if (
      mark.payload === 'row' ||
      mark.payload === 'col' ||
      /^(?:row|col)=/.test(mark.payload ?? '')
    )
      return false;
    return exists.has(partner) && top.has(mark.id) !== top.has(partner);
  });
  if (apart.length === 0) return done;
  const ledger = structuredClone(read.ledger);
  for (const mark of apart) {
    const entry = ledger.marks[mark.id];
    if (entry) delete entry.move;
  }
  const after = applyChanges(done.text, setLedger(done.text, ledger));
  return { ...done, text: after, changes: changesBetween(text, after) };
}

/** The units `widen` wrote since the last `drainWidenings`, in this turn of the event loop. */
const heard: WidenedUnit[] = [];

/**
 * The units that edits were widened to since the last call, for the editor to say so (#1188): the
 * writer that makes a transaction takes them as it records the edit. Only what `widen` wrote in
 * this turn of the event loop is there, so that a try made long ago is not told as an edit's.
 */
export function drainWidenings(): WidenedUnit[] {
  return heard.splice(0, heard.length);
}

/** How many units have been heard: what `forgetWidenings` goes back to. */
export function widenedSoFar(): number {
  return heard.length;
}

/** Forgets the units heard since `widenedSoFar` said `count`: a widening tried, and not written. */
export function forgetWidenings(count: number): void {
  heard.splice(count);
}

/** Forgets the units heard from `from` up to `to` (`widenedSoFar` counts): a write tried and
 * written, then given up for one tried after it. */
export function forgetWideningsBetween(from: number, to: number): void {
  heard.splice(from, Math.max(0, to - from));
}

/**
 * Names the units heard while `write` ran as tables: a grid table of pandoc is a paragraph to the
 * parser, and a table to the person who is told what was replaced (format §9.7).
 */
export function heardAsTables<T>(write: () => T): T {
  const from = heard.length;
  const done = write();
  for (let i = from; i < heard.length; i++) heard[i] = { ...heard[i]!, kind: 'table' };
  return done;
}

function widenIn(
  text: string,
  parsed: Parsed,
  edits: readonly TextChange[],
  ctx: EditContext,
  beside: boolean,
  /** Where each move of blocks stands, which a unit that takes in a part of it holds whole. */
  halves: ReadonlyMap<string, Range>,
  /** An edit's end on a blank line between blocks takes the block on the far side of the blank line
   * in (`acrossGap`). */
  gap = false,
  /** The lines of the blocks whose container the edit changes, in the newest view (see `widen`). */
  blocks?: Range,
): Widened {
  const view = newestView(text);
  const sorted = edits.toSorted((a, b) => a.from - b.from || a.to - b.to);
  /** Whether an edit puts another list marker in place of one, at the start of a line's text. */
  const newMarkers = sorted.some(
    (edit) =>
      MARKER.test(view.text.slice(edit.from, edit.to)) &&
      MARKER.test(edit.insert) &&
      edit.insert !== view.text.slice(edit.from, edit.to) &&
      /^[ \t>]*$/.test(view.text.slice(view.text.lastIndexOf('\n', edit.from - 1) + 1, edit.from)),
  );
  const first = sorted[0];
  const last = sorted.at(-1);
  if (!first || !last) throw new Untrackable('no-unit', 'There is no edit to write.');
  /** Whether the first edit is on a thematic break's line, whose `*` or `-` is no item's marker:
   * taking one out may leave a list, whose marker the edit doesn't take out (`marker` below). */
  const onRule = (() => {
    // (At the text's start, `lastIndexOf` would still look at its first character.)
    const start = first.from === 0 ? 0 : view.text.lastIndexOf('\n', first.from - 1) + 1;
    const end = view.text.indexOf('\n', first.from);
    const line = view.text.slice(start, end < 0 ? undefined : end).replace(/^[ \t>]*/, '');
    return /^([-*_])[ \t]*(?:\1[ \t]*){2,}\r?$/.test(line);
  })();
  const spanFrom = first.from;
  const spanTo = Math.max(...sorted.map((edit) => edit.to));
  let sourceFrom = view.map.toSource(spanFrom, 1);
  // The end of the body, a point that the newest view's last line break stands at: the point is the
  // one before the ledger, not the ledger's end (an item with no text, last in the file).
  if (
    spanFrom === spanTo &&
    parsed.ledgerRange &&
    sourceFrom > parsed.ledgerRange.from &&
    // Only an item that has no text: the line up to the point is markers alone (a table's cell or
    // a paragraph at the end of the file keeps what it did).
    /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]*)+$/.test(
      text
        .slice(text.lastIndexOf('\n', sourceFrom - 1) + 1, sourceFrom)
        .replace(/<!--[^]*?-->/g, ''),
    ) &&
    // An opening fence that nothing closes is the code lane's, which keeps its refusal.
    !sorted.some((edit) => /^[ \t]*(?:`{3,}|~{3,})/.test(edit.insert))
  ) {
    sourceFrom = Math.min(sourceFrom, view.map.toSource(spanFrom, -1));
  }
  // The end of the body right after a deletion that rejecting would leave a bare marker behind: the
  // point is before the deletion, as it is for an item with no text (#1104).
  if (
    spanFrom === spanTo &&
    parsed.ledgerRange &&
    sourceFrom > parsed.ledgerRange.from &&
    afterBareDeletion(text, parsed.ledgerRange.from)
  ) {
    sourceFrom = Math.min(sourceFrom, view.map.toSource(spanFrom, -1));
  }
  // The end of the body in front of the closing delimiter of another person's format change, which
  // the newest view spells anew (`_f_` as `*f*`): the view's delimiter is none of the file's, and the
  // point maps past it and the line breaks to the ledger. It is the point in front of the delimiter
  // in the file (#1136).
  if (spanFrom === spanTo && parsed.ledgerRange && sourceFrom > parsed.ledgerRange.from) {
    const before = view.map.toSource(spanFrom, -1);
    const rest = text.slice(before, parsed.ledgerRange.from).replace(/<!--[^]*?-->/g, '');
    if (/[*_~]/.test(rest) && /^[*_~\s]*$/.test(rest)) sourceFrom = Math.min(sourceFrom, before);
  }
  // The end of the body's last line, whatever it ends in: the newest view's last line break is the
  // file's last, after the ledger, so the point after the line's last character maps past the
  // ledger, where no unit is (#1306). It is the point in front of the markers that end the line. An
  // edit there had no replacement: one whose fine form read otherwise was written so, and one that
  // had none was refused. A table's last row too: text typed into a cell it lacks, in the copy of a
  // row that is moving, is the table's replacement there as it is above a block (#1983).
  if (spanFrom === spanTo && parsed.ledgerRange && sourceFrom > parsed.ledgerRange.from) {
    sourceFrom = Math.min(sourceFrom, view.map.toSource(spanFrom, -1));
  }
  const sourceTo = Math.max(sourceFrom, view.map.toSource(spanTo, -1));
  if (
    sourceFrom < bodyStart(text) ||
    (parsed.ledgerRange && sourceFrom > parsed.ledgerRange.from)
  ) {
    throw new Untrackable('front-matter', "Front matter can't be marked as a change.");
  }
  const intended = applyChanges(view.text, sorted);
  const region = replacementText(parsed, text, sourceFrom, sourceTo);
  const units = unitsOf(text, parsed, region);
  const others = (range: Range) => othersIn(parsed, range, ctx);
  const across = gap ? acrossGap(text, sourceFrom, sourceTo) : undefined;
  if (gap && !across) throw new Untrackable('no-unit', 'No unit can hold this change.');
  const id = newId(idsIn(text), ctx.random);
  const whole = blocks && {
    from: Math.min(sourceFrom, view.map.toSource(blocks.from, 1)),
    to: Math.max(sourceTo, view.map.toSource(blocks.to, -1)),
  };
  let rung = across
    ? rungOf(units, across.from, across.to)
    : whole
      ? rungOfBlocks(units, whole, sourceFrom, sourceTo)
      : rungOf(units, sourceFrom, sourceTo);
  // Where no unit of its own holds the edit, the unit and the block after it are replaced together.
  let fromSpare = false;
  const boundary =
    rung !== undefined &&
    (atBlockBoundary(text, edits) ||
      // Indented code started in an empty line (the edits are in the newest view's places, and the
      // file's are those of the block's start).
      (sorted.some((edit) => /^(?: {4}|\t)/.test(edit.insert)) &&
        atBlockBoundary(
          text,
          sorted.map((edit) => ({
            ...edit,
            from: view.map.toSource(edit.from, 1),
            to: Math.max(view.map.toSource(edit.from, 1), view.map.toSource(edit.to, -1)),
          })),
        ))) &&
    !(rung.parent && rung.kind === 'code');
  const spares: Rung[] = [];
  if (rung && boundary) {
    const spare = withNext(units, rung);
    if (spare) spares.push(spare);
  }
  // The opener of a replacement that starts right under a bare marker's line is read as that item's
  // text by the shape check (a mark stands right behind a bare marker): the block before goes with it.
  if (rung && boundary && endsInBare(lineBefore(text, rung.lineFrom))) {
    const [only] = rung.units;
    const siblings = rung.parent ? rung.parent.children : units;
    const at = only ? siblings.indexOf(only) : -1;
    const before = siblings[at - 1];
    const after = siblings[at + 1];
    if (only && rung.units.length === 1 && before && at > 0) {
      spares.push(rungOfUnits(after ? [before, only, after] : [before, only], rung.parent));
    }
  }
  // A unit that closure brought back to one already tried would go up and down for ever.
  const tried = new Set<string>();
  // The lines whose rung gave up for its closer's line in a container, after a heading's closing
  // run (`tryRung`'s 'heading-run').
  const ownLine = new Set<string>();
  // The first write that another person's mark touches at the edge, kept if no wider unit holds it.
  let touching: Widened | undefined;
  const besides: Rung[] = [];
  let besideTried = false;
  for (let index = 0; rung; index++) {
    // Narrowed before the closure too: a mark of theirs around the unit whose closer stands further
    // down (after the paragraph under a table) does not make the unit grow to it.
    const start = theirsAround ? inside(text, parsed, rung, ctx.author.handle) : rung;
    const grown = closure(
      parsed,
      units,
      start,
      sourceFrom,
      sourceTo,
      region,
      halves,
      ctx.author.handle,
    );
    const closed = theirsAround ? inside(text, parsed, grown, ctx.author.handle) : grown;
    // A quote in an item and the blocks in it span the same text: each is tried, as the blocks
    // can't be written where the quote starts on the item's marker line (#107).
    const inItem = closed.kind === 'quote' && closed.parent?.kind === 'item';
    // A list at the top spans what its one item does, and may become several lists where the item
    // may not, when it ends in indented code (#1482): each is tried then.
    const topList =
      listOfBlocks(closed) &&
      /\n[ \t>]*(?: {4,}|\t)(?!(?:[-*+]|\d{1,9}[.)])[ \t])\S[^\n]*\s*$/.test(
        text.slice(closed.lineFrom, closed.to),
      );
    // A quote that holds a list spans the lines of the list, and is the rung that holds an edit
    // that ends the quote in the list's item (#1518): it is tried after the list, not taken for it.
    const quoteOfList =
      closed.kind === 'quote' &&
      closed.units.some((unit) => unit.children.some((child) => child.kind === 'list'));
    // A list spans what the stretch of all its items does. Where an edit gives an item another marker
    // (a change of the list's type, #2026), the list is tried after the stretch: the stretch writes
    // its items' text, and the list its markers too.
    // A list whose container holds any blocks spans the lines of its first item's blocks too, and is
    // the rung that holds an edit that takes the item's marker out (its first item out of the list, a
    // heading item or one with a sublist, #1952): for such an edit it is tried after them, not
    // taken for them. (An edit inside the item keeps the ladder it had: beside another person's
    // mark there, the key asks, #204. A list in a quote keeps it too: the quote is the rung there,
    // #1518.)
    const marker =
      !onRule &&
      closed.kind === 'list' &&
      closed.prefix === '' &&
      sourceFrom < (closed.units[0]?.children[0]?.from ?? sourceFrom);
    const asList =
      ofOneParagraph(closed) || topList || (closed.kind === 'list' && (newMarkers || marker));
    // (Whole blocks: a list and its items span the same lines, and start at other places.)
    // A quote that holds a div in a `.qmd` spans what the stretch of its blocks does, and is tried
    // after it: its closer stands after the quote, where the stretch's stands in it, after the div's
    // closing fence, which no marker may follow (#1994). That write is kept only where micromark
    // reads its file as the newest view.
    const quoteOfDiv =
      closed.kind === 'quote' &&
      !inItem &&
      !quoteOfList &&
      !whole &&
      isPandoc() &&
      /^[ \t>]*:{3,}/m.test(text.slice(closed.lineFrom, closed.to));
    const span = `${closed.lineFrom}:${closed.to}`;
    const plain = `${span}${asList ? ':list' : ''}`;
    const quoteAfterBlocks = quoteOfDiv && tried.has(plain);
    // Where a rung of these lines gave up because its closer would stand on a line of its own inside
    // its container after a heading's closing run, a rung of another prefix is another write of
    // them: such a heading alone in a quote is written as the quote, with its `>` (#2010).
    const other = ownLine.has(span) ? `:${JSON.stringify(closed.prefix)}` : '';
    const key = `${plain}${other}${inItem || quoteOfList || quoteOfDiv ? ':quote' : ''}${whole ? `:${closed.kind}:${closed.from}` : ''}`;
    if (tried.has(key)) {
      rung = widerThan(rung);
      continue;
    }
    tried.add(key);
    // The write of the units before #2445 is the edited lines alone, or none (`widen`).
    if (linesOnly && (closed.lineFrom < linesOnly.from || closed.to > linesOnly.to)) {
      throw new Untrackable('no-unit', 'No unit of these lines alone can hold this change.');
    }
    const blocks = topLevelBlocks(units, closed);
    if (blocks > WIDEN_MOST_BLOCKS) {
      throw new Untrackable(
        'too-large',
        `This change would replace ${blocks} blocks.`,
        blocks,
        others({ from: closed.lineFrom, to: closed.to }),
      );
    }
    gaveUp = undefined;
    // A block of one line whose container's marker the edit takes off (Backspace in front of a
    // heading's `#` in a quote or an item): its line, from the line's start, before the container
    // around it, which can hold another person's mark further down (#2496).
    const lineRung = lineOutOfContainer(text, parsed, closed, sorted, view, ctx.author.handle);
    // A task's text, after its box, where the edits are all after it: the box stays in front of the
    // opener, where a reader with GFM's task lists draws it (format §3.3, #2043). Else the item
    // from its box on, as before.
    const box = lineRung
      ? undefined
      : afterBox(text, parsed, closed, sorted, view, ctx.author.handle);
    const done =
      (lineRung &&
        tryRung(
          text,
          parsed,
          view,
          intended,
          sorted,
          lineRung,
          ctx,
          id,
          index,
          blocks,
          region,
          whole !== undefined,
        )) ||
      (box &&
        tryRung(
          text,
          parsed,
          view,
          intended,
          sorted,
          box,
          ctx,
          id,
          index,
          blocks,
          region,
          whole !== undefined,
        )) ||
      tryRung(
        text,
        parsed,
        view,
        intended,
        sorted,
        closed,
        ctx,
        id,
        index,
        blocks,
        region,
        whole !== undefined,
      );
    if (!done && gaveUp === 'heading-run') ownLine.add(span);
    // The unit with the block after it is kept only where micromark reads its file as the newest
    // view (the check of the oracle's reader), else the ladder ends in an alert.
    // A fence in the unit is read too where an edit starts in a line's indentation: one that leaves
    // the fence open (a line of its code less deep than its item) makes the closer a line of the
    // code, where the newest view reads the text otherwise. A keystroke in code costs what it did.
    const fenced =
      /^[ \t>]*(?:`{3,}|~{3,})/m.test(text.slice(closed.lineFrom, closed.to)) &&
      sorted.some((edit) => /^[ \t>]*$/.test(text.slice(lineStart(text, edit.from), edit.from)));
    // A line break typed in a unit that holds code is read too: the text after it may stand less deep
    // than the container, and the blocks after the unit read otherwise beside the closer (#586).
    const broken =
      sorted.some(
        (edit) => edit.insert.includes('\n') || text.slice(edit.from, edit.to).includes('\n'),
      ) && /^(?: {4,}|\t)\S|^[ \t>]*(?:`{3,}|~{3,})/m.test(text.slice(closed.lineFrom, closed.to));
    // Indented code with a list line close below it: the code's replacement puts its closer's line
    // between them, and micromark reads an item that doesn't start at 1 as one after it, and as text
    // after the code without it (#601). The item is outside the paragraph that the change is in, so
    // the whole file is read.
    const codeAboveItem = boundary && closed.kind === 'code';
    // A list that may become several lists (#1482) is read too: a closer that stands alone at the
    // margin in front of the next item of its list would start a new list there.
    const kept =
      done &&
      !(
        (fromSpare ||
          fenced ||
          broken ||
          codeAboveItem ||
          listOfBlocks(closed) ||
          whole ||
          quoteAfterBlocks) &&
        readsOtherMicromark(text, done.changes, codeAboveItem)
      )
        ? done
        : undefined;
    if (kept && (!beside || kept.touchingOthers.length === 0)) return kept;
    if (
      beside &&
      !besideTried &&
      (kept
        ? kept.touchingOthers.length > 0
        : parsed.marks.some(
            (mark) =>
              mark.entry.by !== ctx.author.handle &&
              touches(mark, edgeOf(text, closed.lineFrom, closed.to)),
          ))
    ) {
      // A rung that another person's mark touches at its edge, or that its decisions with the mark
      // do not read alike for (#107), is tried with the block beside it, which holds the mark.
      besideTried = true;
      for (const next of [withNext(units, rung, !!whole), withPrev(units, rung, !!whole)]) {
        if (next) besides.push(next);
      }
    }
    touching ??= kept;
    const next = besides.shift();
    if (next) {
      rung = next;
      fromSpare = false;
      continue;
    }
    const wider = widerThan(closed);
    const spare = wider ? undefined : spares.shift();
    if (wider) spares.length = 0;
    fromSpare = spare !== undefined;
    rung = wider ?? spare;
  }
  if (touching) return touching;
  trace?.('ladder-end');
  throw new Untrackable(
    'no-unit',
    'No unit can hold this change.',
    undefined,
    others({ from: sourceFrom, to: sourceTo }),
  );
}

/**
 * The rung of a block of one line from its line's start, its container's prefix in it, where the
 * edits take some of that prefix off and stay on the line, and another person has a mark further
 * down in the container (#2496): the line's own replacement leaves their mark outside it. Undefined
 * for any other rung.
 */
function lineOutOfContainer(
  text: string,
  parsed: Parsed,
  rung: Rung,
  edits: readonly TextChange[],
  view: ReturnType<typeof newestView>,
  author: string,
): Rung | undefined {
  if (rung.kind !== 'block' || rung.units.length !== 1 || !/[>*+\-\d]/.test(rung.prefix)) {
    return undefined;
  }
  const line = text.slice(rung.lineFrom, rung.to);
  if (/[\r\n]/.test(line)) return undefined;
  const lineFrom = view.map.fromSource(rung.lineFrom);
  const from = view.map.fromSource(rung.from);
  const to = view.map.fromSource(rung.to);
  // Only where the edits take marks off the line and type nothing in their place (Backspace), on a
  // heading's line or a line in a quote: not a Tab, a list type, or an item's own first line, whose
  // rungs the ladder has as before.
  if (!edits.some((edit) => edit.from < from && edit.to > edit.from)) return undefined;
  if (edits.some((edit) => edit.from < from && edit.insert !== '')) return undefined;
  const heading = /^#{1,6}(?:[ \t]|$)/.test(text.slice(rung.from, rung.to));
  if (!heading && !rung.prefix.includes('>')) return undefined;
  if (edits.some((edit) => edit.from < lineFrom || edit.to > to || /[\r\n]/.test(edit.insert))) {
    return undefined;
  }
  // A paragraph taken out of a quote into the list item that holds the quote, where the quote's
  // next line is its mark alone: the edit leaves a blank line there, and the line's own replacement
  // the quote mark, so the item would be tight, and read otherwise. A heading reads alike either way.
  const quote = rung.prefix.lastIndexOf('>');
  if (quote >= 0 && /(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(rung.prefix.slice(0, quote)) && !heading) {
    const mark = rung.prefix
      .slice(0, quote + 1)
      .replace(/[-*+]|\d{1,9}[.)]/g, (marker) => ' '.repeat(marker.length))
      .trimStart();
    const next = /\r?\n[ \t]*/y;
    next.lastIndex = rung.to;
    if (next.test(text)) {
      const after = text.slice(next.lastIndex).match(/^[^\r\n]*/)?.[0] ?? '';
      if (after.startsWith(mark) && /^[ \t]*$/.test(after.slice(mark.length))) return undefined;
    }
  }
  const end = topBlockEnd(text, rung.to);
  const theirs = parsed.marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.segments.some((segment) => segment.open.from >= rung.to && segment.open.from < end),
  );
  if (!theirs) return undefined;
  return { ...rung, from: rung.lineFrom, prefix: '', parent: undefined };
}

/**
 * The end of the top-level block whose line ends at `at`: the start of the first line after it
 * that starts at the margin with text that no container marks, or the line after a blank line
 * that has no indent or quote mark. Read line by line, LF or CRLF.
 */
function topBlockEnd(text: string, at: number): number {
  const ends = /\r?\n/g;
  ends.lastIndex = at;
  let blank = false;
  for (let match = ends.exec(text); match; match = ends.exec(text)) {
    const from = match.index + match[0].length;
    const next = text.indexOf('\n', from);
    const line = text.slice(from, next < 0 ? text.length : next).replace(/\r$/, '');
    if (line.startsWith('<!-- redlines')) return from;
    if (/^[ \t]*$/.test(line)) {
      blank = true;
      continue;
    }
    const marked = /^(?:[ \t]|>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/.test(line);
    if (!marked || (blank && !/^(?:[ \t]|>)/.test(line))) return from;
    blank = false;
    ends.lastIndex = from;
  }
  return text.length;
}

/**
 * The rung of a task item's text, or of its first block, after its box and the white space after it,
 * where no edit is in front of that: the replacement's opener then stands after the box, as GFM's task lists need it
 * (format §3.3, #2043). Undefined for any other rung.
 */
function afterBox(
  text: string,
  parsed: Parsed,
  rung: Rung,
  edits: readonly TextChange[],
  view: ReturnType<typeof newestView>,
  author: string,
): Rung | undefined {
  // (An item, or the first block of one, whose prefix ends in the bullet.)
  if (!/(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(rung.prefix)) return undefined;
  const box = /^\[[ xX]\](?:[ \t]+|(?=\r?\n|$))/.exec(text.slice(rung.from, rung.from + 64));
  if (!box) return undefined;
  const from = rung.from + box[0].length;
  const viewFrom = view.map.fromSource(from);
  // (White space typed right after the box is the text's start, which the opener on its own line
  // would leave out: that edit takes the box in, as before.)
  if (
    edits.some(
      (edit) => edit.from < viewFrom || (edit.from === viewFrom && /^\s/.test(edit.insert)),
    )
  ) {
    return undefined;
  }
  // Not over another person's mark, or a comment, in the text after the box: the rung after it
  // would take that in, where the rung with the box refuses or asks (the review of #2522).
  const range = { from, to: rung.to };
  if (
    parsed.marks.some(
      (mark) => (mark.kind === 'cmt' || mark.entry.by !== author) && touches(mark, range),
    )
  ) {
    return undefined;
  }
  return { ...rung, from, prefix: rung.prefix + box[0] };
}

/**
 * Whether `done`, a replacement of `text` across a blank line (`acrossGap`), reads otherwise than its
 * newest view (micromark), or leaves different texts, in some order of deciding the marks of the
 * paragraphs it is in and the paragraph on either side.
 */
function nearOrdersReadOtherwise(text: string, done: Widened): boolean {
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  const body = done.changes
    .filter((change) => change.from < ledger)
    .toSorted((a, b) => a.from - b.from);
  if (body.length === 0) return false;
  // Where the changes stand in the text they make.
  let shift = 0;
  let from = Infinity;
  let to = 0;
  for (const change of body) {
    from = Math.min(from, change.from + shift);
    to = Math.max(to, change.from + shift + change.insert.length);
    shift += change.insert.length - (change.to - change.from);
  }
  // Without the front matter, which micromark would read as Markdown (format §3.8).
  const start = bodyStart(done.text);
  const cut = from >= start ? start : 0;
  const after = done.text.slice(cut);
  from -= cut;
  to -= cut;
  const first = Math.max(0, after.lastIndexOf('\n\n', Math.max(0, from - 1)));
  const next = after.indexOf('\n\n', to);
  const last = next < 0 ? to : next + 2;
  return ordersReadOtherwiseNear(after, first, last) || ordersDifferNear(after, first, last);
}

/**
 * The source range `[from, to]` with a start at the start of a line moved back over the line breaks
 * and blank lines to the end of the text above, and an end at the start of a blank line moved on over
 * the blank lines to the start of the text below: the blocks on both sides of what is deleted, which
 * the newest view may read as one (a paragraph deleted between two items of one list, #1675).
 * Undefined where neither end moves.
 */
function acrossGap(text: string, from: number, to: number): Range | undefined {
  const blank = (at: number) =>
    (at === 0 || text[at - 1] === '\n') && /^[ \t]*\r?\n/.test(text.slice(at, at + 80));
  let a = from;
  if (from > 0 && text[from - 1] === '\n') while (a > 0 && /\s/.test(text[a - 1] ?? '')) a--;
  let b = to;
  if (blank(to)) while (b < text.length && /\s/.test(text[b] ?? '')) b++;
  return a === from && b === to ? undefined : { from: a, to: b };
}

/** The people, other than the author, who have pending changes in `range`. */
function othersIn(parsed: Parsed, range: Range, ctx: EditContext): string[] {
  const people = new Set<string>();
  for (const mark of parsed.marks) {
    if (mark.entry.by === ctx.author.handle || !touches(mark, range)) continue;
    const person = parsed.ledger.people.find((p) => p.handle === mark.entry.by);
    people.add(person?.name ?? mark.entry.by);
  }
  return [...people];
}

/** A unit, or the stretch of sibling units that a span covers. */
interface Rung {
  kind: UnitKind;
  from: number;
  lineFrom: number;
  to: number;
  prefix: string;
  tight: boolean;
  atomic: boolean;
  /** The units it is made of, and the one that holds them. */
  units: Unit[];
  parent: Unit | undefined;
}

function rungOfUnits(units: Unit[], parent: Unit | undefined): Rung {
  const first = units[0]!;
  const last = units.at(-1)!;
  return {
    kind: units.length === 1 ? first.kind : 'block',
    from: first.from,
    lineFrom: first.lineFrom,
    to: last.to,
    prefix: first.prefix,
    tight: first.tight,
    atomic: units.length === 1 && first.atomic,
    units,
    parent,
  };
}

/** The smallest unit, or stretch of siblings, that holds the source range `[from, to]`. */
function rungOf(units: readonly Unit[], from: number, to: number): Rung | undefined {
  let level: readonly Unit[] = units;
  let parent: Unit | undefined;
  for (;;) {
    const hit = level.filter((unit) => unit.lineFrom <= to && from <= unit.to);
    if (hit.length === 0) {
      // The range is between blocks, in blank lines: the block above it.
      const above = level.filter((unit) => unit.to < from).at(-1) ?? level[0];
      return above ? rungOfUnits([above], parent) : undefined;
    }
    const [only] = hit;
    if (hit.length === 1 && only) {
      // Down into the unit when what it holds is one block that holds the range.
      const inner = only.children.filter((unit) => unit.lineFrom <= to && from <= unit.to);
      if (inner.length > 0 && only.kind !== 'table' && !only.atomic) {
        level = only.children;
        parent = only;
        continue;
      }
      return rungOfUnits([only], parent);
    }
    return rungOfUnits(hit, parent);
  }
}

/**
 * The rung of whole blocks (`widen`): the stretch of sibling units that `whole` covers, or the
 * innermost one unit that holds it and the edit, from its own start on, so that a unit whose own
 * syntax the edit changes (the `>` of a quote taken off its blocks) is replaced itself, not the
 * blocks inside it.
 */
function rungOfBlocks(
  units: readonly Unit[],
  whole: Range,
  from: number,
  to: number,
): Rung | undefined {
  let level: readonly Unit[] = units;
  let parent: Unit | undefined;
  for (;;) {
    const hit = level.filter((unit) => unit.lineFrom <= whole.to && whole.from <= unit.to);
    const [only] = hit;
    if (!only) return undefined;
    if (hit.length > 1) return rungOfUnits(hit, parent);
    const inner = only.children.filter(
      (unit) => unit.lineFrom <= whole.to && whole.from <= unit.to,
    );
    const [child] = inner;
    const holds =
      child !== undefined &&
      inner.length === 1 &&
      only.kind !== 'table' &&
      !only.atomic &&
      child.from <= whole.from &&
      whole.to <= child.to &&
      child.from <= from &&
      to <= child.to;
    if (!holds) return rungOfUnits([only], parent);
    level = only.children;
    parent = only;
  }
}

/** The next larger unit around a rung: the unit that holds it. Undefined at the top. */
/** A unit with the one after it: the rung that holds both, for an edit that falls in the gap between
 * them (a line break typed after a bare marker, #588) or code that a list line follows (#601). */
function withNext(units: Unit[], rung: Rung, run = false): Rung | undefined {
  const last = rung.units.at(-1);
  // A stretch of blocks takes the one after it too where the edit is of whole blocks (`run`).
  if (!last || (rung.units.length !== 1 && !run)) return undefined;
  const siblings = rung.parent ? rung.parent.children : units;
  const at = siblings.indexOf(last);
  const next = siblings[at + 1];
  return at < 0 || !next ? undefined : rungOfUnits([...rung.units, next], rung.parent);
}

/** A unit with the one before it (see `withNext`). */
function withPrev(units: Unit[], rung: Rung, run = false): Rung | undefined {
  const [first] = rung.units;
  if (!first || (rung.units.length !== 1 && !run)) return undefined;
  const siblings = rung.parent ? rung.parent.children : units;
  const at = siblings.indexOf(first);
  const previous = siblings[at - 1];
  return at < 1 || !previous ? undefined : rungOfUnits([previous, ...rung.units], rung.parent);
}

function widerThan(rung: Rung): Rung | undefined {
  const parent = rung.parent;
  return parent ? rungOfUnits([parent], parent.parent) : undefined;
}

/**
 * The new text of the innermost substitution that holds the edit, where the edit is typed in text
 * that someone else's replacement wrote: the unit is found in that text, and written inside the
 * replacement (format §3.12, "Editing it"). Only where the new text starts a line, at the top.
 */
function replacementText(
  parsed: Parsed,
  text: string,
  from: number,
  to: number,
): Range | undefined {
  let found: Range | undefined;
  for (const mark of parsed.marks) {
    if (mark.kind !== 'sub') continue;
    for (const segment of mark.segments) {
      if (!segment.close) continue;
      const start = segment.carrier?.to ?? segment.content.from;
      const end = segment.content.to;
      if (start > from || to > end) continue;
      if (start !== 0 && text[start - 1] !== '\n') continue;
      if (!found || start >= found.from) found = { from: start, to: end };
    }
  }
  return found;
}

/** Whether the text of a mark holds all of `region`: the mark is around it, not in it. */
function encloses(mark: MarkRange, region: Range | undefined): boolean {
  return (
    region !== undefined &&
    mark.segments.some(
      (segment) =>
        segment.close !== undefined &&
        segment.content.from <= region.from &&
        region.to <= segment.content.to,
    )
  );
}

/**
 * The unit's range with what lies beside it that carries no text: the line breaks, white space and
 * quote marks between it and the next text on either side, so that a mark in the paragraph before
 * a quote's blank line (`>`) touches the unit as it does across a blank line (#107).
 */
function edgeOf(text: string, from: number, to: number): Range {
  let a = from;
  while (a > 0 && /[ \t>\r\n]/.test(text[a - 1] ?? '')) a--;
  let b = to;
  while (b < text.length && /[ \t>\r\n]/.test(text[b] ?? '')) b++;
  return { from: Math.min(a, from - 2), to: Math.max(b, to + 2) };
}

/**
 * While set, for a grid table (format §9.7), another person's insertion, comment or highlight
 * around a unit at the top of the document is no part of it: the unit is written inside it (#2278).
 */
let theirsAround = false;

/** `write`, with another person's mark around the unit left around it (`theirsAround`). */
export function withTheirsAround<T>(write: () => T): T {
  const before = theirsAround;
  theirsAround = true;
  try {
    return write();
  } finally {
    theirsAround = before;
  }
}

/**
 * Whether another person's insertion, comment or highlight holds all of a rung's lines in one
 * segment's text, its markers outside them: the rung is written inside it (#2278).
 */
function around(mark: MarkRange, rung: Rung, author: string): boolean {
  return (
    mark.entry.by !== author &&
    // A mark with no entry in the ledger is no one's to keep around the unit.
    mark.entry.at !== '' &&
    (mark.kind === 'ins' || mark.kind === 'cmt' || mark.kind === 'hl') &&
    encloses(mark, { from: rung.lineFrom, to: rung.to })
  );
}

/**
 * A rung at the top level whose lines of markers alone, above and below its text, hold only the
 * markers of other people's insertions, comments and highlights around all of that text: the
 * rung without those lines, so that the replacement is written inside the marks and leaves them
 * whole and theirs (#2278). Any other rung as it is.
 */
function inside(text: string, parsed: Parsed, rung: Rung, author: string): Rung {
  if (rung.parent || rung.prefix !== '') return rung;
  const lines: Range[] = [];
  for (let at = rung.lineFrom; at <= rung.to;) {
    const end = text.indexOf('\n', at);
    const to = end === -1 || end > rung.to ? rung.to : end;
    lines.push({ from: at, to: text[to - 1] === '\r' && to > at ? to - 1 : to });
    at = to + 1;
  }
  const marked = parsed.marks.filter((mark) =>
    mark.segments.some((s) => {
      const end = (s.close ?? s.carrier ?? s.open).to;
      return s.open.from < rung.to && end > rung.lineFrom;
    }),
  );
  const markers = marked
    .flatMap((mark) => mark.segments.flatMap((s) => [s.open, ...(s.close ? [s.close] : [])]))
    .sort((a, b) => a.from - b.from);
  // A line's text without the markers of marks: an HTML comment of the text's own stays.
  const bare = (line: Range) => {
    let left = '';
    let at = line.from;
    for (const marker of markers) {
      if (marker.to <= at || marker.from >= line.to) continue;
      left += text.slice(at, Math.max(at, marker.from));
      at = Math.max(at, marker.to);
    }
    return (left + text.slice(at, line.to)).trim();
  };
  const first = lines.findIndex((line) => bare(line) !== '');
  const last = lines.findLastIndex((line) => bare(line) !== '');
  const head = lines[first];
  const tail = lines[last];
  if (!head || !tail || (first === 0 && last === lines.length - 1)) return rung;
  const own = { from: head.from, to: tail.to };
  // Every marker on the lines left out is one of such a mark's, and none in the text is.
  const outside = (at: number) => at < own.from || at >= own.to;
  for (const mark of marked) {
    const ends = mark.segments.flatMap((s) => [s.open, ...(s.close ? [s.close] : [])]);
    const left = ends.filter((marker) => outside(marker.from));
    if (left.length === 0) continue;
    if (left.length !== ends.length) return rung;
    if (!around(mark, { ...rung, lineFrom: own.from, to: own.to }, author)) return rung;
  }
  return { ...rung, from: own.from, lineFrom: own.from, to: own.to };
}

/** Whether a mark has any marker in `range`. */
function touches(mark: MarkRange, range: Range): boolean {
  return mark.segments.some((segment) => {
    const end = (segment.close ?? segment.carrier ?? segment.open).to;
    return segment.open.from <= range.to && end >= range.from;
  });
}

/** Where a mark starts and ends. */
function extentOf(mark: MarkRange): Range {
  return {
    from: Math.min(...mark.segments.map((segment) => segment.open.from)),
    to: Math.max(
      ...mark.segments.map((segment) => (segment.close ?? segment.carrier ?? segment.open).to),
    ),
  };
}

/**
 * A unit must hold every mark it touches whole (format §3.12): a comment, a highlight or a change
 * that starts inside it and ends outside makes it grow to the blocks that hold the mark. A half of a
 * move of blocks makes it grow to the blocks that hold the whole move (`halves`).
 */
function closure(
  parsed: Parsed,
  units: readonly Unit[],
  start: Rung,
  spanFrom: number,
  spanTo: number,
  region: Range | undefined,
  halves: ReadonlyMap<string, Range>,
  author: string,
): Rung {
  let rung = start;
  for (let round = 0; round <= parsed.marks.length; round++) {
    let from = Math.min(rung.lineFrom, spanFrom);
    let to = Math.max(rung.to, spanTo);
    let grew = false;
    for (const mark of parsed.marks) {
      if (!touches(mark, { from: rung.lineFrom, to: rung.to })) continue;
      if (encloses(mark, region)) continue;
      // Another person's insertion, comment or highlight around all of the unit stays around it:
      // the unit is written inside it, as in a replacement's new text (format §3.6), and never
      // takes it in (#2278).
      if (theirsAround && around(mark, rung, author)) continue;
      const extent = halves.get(mark.entry.group ?? '') ?? extentOf(mark);
      if (extent.from < from) {
        from = extent.from;
        grew = true;
      }
      if (extent.to > to) {
        to = extent.to;
        grew = true;
      }
    }
    if (!grew) return rung;
    const bigger = rungOf(units, from, to);
    if (!bigger) return rung;
    rung = bigger;
  }
  return rung;
}

/** The top-level blocks that a rung's lines are in. */
function topLevelBlocks(units: readonly Unit[], rung: Rung): number {
  return units.filter((unit) => unit.lineFrom <= rung.to && rung.lineFrom <= unit.to).length;
}

function tryRung(
  text: string,
  parsed: Parsed,
  view: ReturnType<typeof newestView>,
  intended: string,
  edits: readonly TextChange[],
  rung: Rung,
  ctx: EditContext,
  id: string,
  index: number,
  blocks: number,
  region: Range | undefined,
  /** The edit changes what holds whole blocks (`widen`): the new text need not be one unit of the
   * kind the old one was. */
  wholeBlocks = false,
): Widened | undefined {
  let meant = intended;
  // The new text: the unit as the newest view has it, with the edits made.
  const viewFrom = view.map.fromSource(rung.from);
  let viewTo = view.map.fromSource(rung.to);
  // A unit that ends the body, whose last mark is another person's format change spelled in the view
  // with a delimiter of its own (`_f_` as `*f*`): the map ends the unit in front of that delimiter,
  // and the new text would lose it (#1136). The unit then runs to the end of the view's text.
  const bodyEnd = parsed.ledgerRange?.from ?? text.length;
  if (text.slice(rung.to, bodyEnd).trim() === '') {
    viewTo = Math.max(viewTo, view.text.replace(/\s+$/, '').length);
  }
  // Items written past a list's blank lines, made from the list's end (`itemsFromListAbove`,
  // #2215): the unit takes in the blank lines the edit replaces, in the view and in the file. No
  // other edit does.
  let rungTo = rung.to;
  for (const edit of edits) {
    if (!(edit as ListAboveEdit).listAbove || edit.from > viewTo || edit.to <= viewTo) continue;
    if (view.text.slice(viewTo, edit.to).trim() !== '') continue;
    const sourceTo = view.map.toSource(edit.to, -1);
    if (sourceTo < rungTo || text.slice(rungTo, sourceTo).trim() !== '') continue;
    viewTo = edit.to;
    rungTo = sourceTo;
  }
  if (edits.some((edit) => edit.from < viewFrom || edit.to > viewTo)) return giveUp('span');
  let now = applyChanges(
    view.text.slice(viewFrom, viewTo),
    edits.map((edit) => ({ ...edit, from: edit.from - viewFrom, to: edit.to - viewFrom })),
  );
  // Nothing left of the unit is a deletion of it, not a replacement.
  if (now.trim() === '') return giveUp('empty');
  const range = { from: rung.lineFrom, to: rungTo };
  // The new text is one unit of the kind the old one was: an edit that makes an item two, or takes
  // a block of it out of its container, is a change of the unit around it.
  // A list at the top of the document may become several lists: nothing around it holds them (an
  // outdent out of a nested list splits its parent, #1482).
  const atTop = ofOneParagraph(rung) || listOfBlocks(rung);
  const theirs = parsed.marks.some(
    (mark) =>
      mark.entry.by !== ctx.author.handle &&
      mark.segments.some(
        (s) => s.open.from < rung.to && (s.close?.to ?? s.open.to) > rung.lineFrom,
      ),
  );
  if (!wholeBlocks && !sameFrame(rung.kind, rung.prefix, now, atTop, atTop && !theirs)) {
    return giveUp('frame');
  }
  // Your own pending changes in the unit fold into the replacement: they are rejected in its old
  // text, as they would be by rejecting them, and their text is in the new text.
  const own = parsed.marks.filter(
    (mark) =>
      mark.entry.by === ctx.author.handle &&
      mark.kind !== 'cmt' &&
      mark.kind !== 'hl' &&
      isDecidable(mark) &&
      touches(mark, range) &&
      !encloses(mark, region),
  );
  const from = rung.from;
  const to = rungTo;
  let old = text.slice(from, to);
  if (own.length > 0) {
    // The unit holds its marks whole, so they are decided in it as a file of its own, with the
    // prefix of its first line (format §3.12, the same way a mark in an old text is decided).
    try {
      const inside = parsed.marks.filter((mark) => touches(mark, range));
      const ids = new Set(inside.flatMap((mark) => [mark.id, ...payloadIdsOf(parsed, mark)]));
      const proxy = payloadFile(text.slice(rung.lineFrom, to), ledgerFor(parsed, ids));
      if (!intact(proxy, text.slice(rung.lineFrom, to))) return giveUp('fold: unclosed');
      const made = applyChanges(
        proxy,
        rejectMarks(
          proxy,
          own.map((mark) => mark.id),
        ),
      );
      const folded = payloadOfFile(made, parse(made));
      if (!folded.startsWith(rung.prefix)) return giveUp('fold prefix');
      old = folded.slice(rung.prefix.length);
    } catch (error) {
      if (error instanceof EditError) return giveUp(`fold: ${error.message.slice(0, 60)}`);
      throw error;
    }
  }
  const before = text;
  const eol = eolOf(text, parsed.ledgerRange);
  const ledger = workingLedger(parsed.ledger);
  addPerson(ledger, ctx.author);
  const entry: MarkEntry = { by: ctx.author.handle, at: ctx.time };
  if (ctx.group !== undefined) entry.group = ctx.group;
  if (ctx.note !== undefined) entry.note = ctx.note;
  ledger.marks[id] = entry;
  const next = before.slice(to);
  // A fenced block that no fence closes runs to the end of its container, and would hold the
  // closer: the new text closes it, its closing fence after the prefix of the container's content,
  // as the code lane writes a fenced block with no closing fence (format §3.5, #2284). The old text
  // keeps it open. Only where the fence reads as the end of that block and nothing else: a line that
  // only looks like a fence's (a task's text, a quote in an item) is left as it was.
  const unclosed = openFenceAtEnd(now, rung.prefix);
  let closesFence = false;
  if (
    unclosed !== null &&
    closesOwnFence(rung, view.text.slice(viewFrom, viewTo), edits, viewFrom, unclosed, old, parsed)
  ) {
    const ending = /(?:\r?\n)*$/.exec(now)![0];
    const closed = `${now.slice(0, now.length - ending.length)}${eol}${unclosed.inner}${unclosed.fence}${ending}`;
    // Another person's pending change in the unit's old text would be folded into it, its text the
    // author's in the new text: the editor asks to make the edit without tracking instead, which
    // keeps every mark (#2202). Around the unit (their change holds it in its new text), the block
    // is left open and the rung goes on as without this close: a fence closed there read
    // otherwise in some order of decisions (the second review of #2292).
    const theirs = theirsAt(parsed, ctx, rung);
    const reads =
      theirs !== 'around' && sameReading(`${rung.prefix}${now}`, `${rung.prefix}${closed}`);
    if (reads && theirs === 'in') return giveUp('their mark');
    if (reads) {
      // The newest view the write is held to has the closing fence too.
      const at = meant.indexOf(now, viewFrom);
      if (at !== viewFrom) return giveUp('unclosed fence');
      meant = `${meant.slice(0, at)}${closed}${meant.slice(at + now.length)}`;
      now = closed;
      closesFence = true;
    }
  }
  // A block that is atomic, or a table, stands in the form of rule 9: where a blank line follows at
  // the top level, the closer stands in it and the payload ends with the block's line break.
  // A closer on a line of its own inside an item reads as a block of the item, which no marker may be:
  // a text that needs one there (it ends in a delimiter) goes to a unit that is not in a container.
  // A new text that ends in one line break (an Enter typed at the end of the unit) keeps the
  // break after the closer, as a plain line break: the closer then ends the line before it.
  // A new text that ends in indented code under one of its own items (an outdent moved it less deep
  // than the unit's prefix says, #1482): the closer stands alone on the next line, at the column
  // of that item's content, as after a fence (format §3.12), where a blank line follows the unit
  // to take the line it adds. With text right after the unit, that line would be a blank line of
  // the newest view that the person never typed: no closer has a place at this rung.
  // Only where the old prefix's reading misses the code (it is what moved), and the item holds
  // nothing but the code under its line: any other shape is left to the rungs as it was.
  const codeEnd = codeUnderItem(now, rung.prefix);
  const codeColumn =
    codeEnd !== null &&
    codeEnd.plain &&
    !riskyByPrefix(now, rung.prefix, next) &&
    /^\r?\n[ \t]*\r?\n/.test(next)
      ? codeEnd.column
      : null;
  const codeQuote = codeEnd?.quote.trim() === '' ? '' : (codeEnd?.quote ?? '');
  const trail =
    rung.prefix !== '' && !rung.atomic && !endsInDelimiter(now) && !riskyEnd(now, rung.prefix, next)
      ? (/(?<![\r\n])\r?\n$/.exec(now)?.[0] ?? '')
      : '';
  // A unit in a quote or an item that ends in a div's closing fence: the closer stands alone on the
  // line after the fence, behind the container's prefix, as after a code fence (format §9.4, #1994).
  // In a tight item that line is a block that the newest view lacks: the file is read below, and the
  // form is kept only where micromark reads it as its newest view, else the rungs above decide.
  const divEnd =
    isPandoc() &&
    rung.prefix !== '' &&
    !rung.atomic &&
    codeColumn === null &&
    !/\n[ \t>]*$/.test(now) &&
    /^ {0,3}:{3,}[ \t]*$/.test(lastLineOf(now, rung.prefix).replace(/\r$/, '')) &&
    !codeUnderItem(now, rung.prefix) &&
    !endsInCode(now, rung.prefix) &&
    riskyByPrefix(now, rung.prefix, next);
  if (trail !== '' && now.slice(0, now.length - trail.length).trim() !== '') {
    now = now.slice(0, now.length - trail.length);
  } else if (
    rung.prefix !== '' &&
    !rung.atomic &&
    !divEnd &&
    (endsInDelimiter(now) ||
      (riskyEnd(now, rung.prefix, next) && codeColumn === null) ||
      /\n[ \t>]*$/.test(now))
  ) {
    giveUp('delimiter');
    // A heading that ends in its closing run, or a link reference definition, whose closer would
    // stand on a line of its own inside the container (#2010, #1997): the ladder may try the same
    // lines with another prefix.
    const last = lastLineOf(now, rung.prefix);
    if (
      /^ {0,3}#{1,6}(?:[ \t].*)?[ \t]#+[ \t]*$/.test(last) ||
      endsInDefinition(`${rung.prefix}${now}`)
    ) {
      gaveUp = 'heading-run';
    }
    return undefined;
  }
  // An HTML block goes on over the line after it, a closer included: the closer stands after a blank
  // line, where it is an HTML block of its own (#597).
  const html = HTML_LINE.test(lastLineOf(now, rung.prefix));
  // (a setext underline or a rule is a line of its own, which the closer cannot join)
  const bare =
    endsInBare(now) && !/(?:^|\n)[ \t>]*(?:[-*+][ \t]+)*(?:-{2,}|={2,})[ \t]*$/.test(now);
  // (a table that is deleted leaves the lines after it, the HTML block that was its next line, which
  // is a block of its own once the table is gone: no table's closer is then in its way)
  const tableLeft = rung.kind === 'table' && now.includes('|');
  if (html && (rung.prefix !== '' || tableLeft)) return giveUp('html');
  const atomic =
    html ||
    rung.atomic ||
    rung.kind === 'table' ||
    endsInFence(old) ||
    endsInFence(now) ||
    endsInBare(now) ||
    endsInDelimiter(now) ||
    riskyEnd(now, rung.prefix, next);
  const blankAfter =
    atomic &&
    rung.prefix === '' &&
    /^\r?\n\r?\n[ \t]*\S/.test(next) &&
    !/^\r?\n\r?\n<!-- redlines/.test(next);
  // An indented line after the blank line goes on the indented code that the unit ends in: the closer
  // standing in the blank line would cut that block in two.
  if (blankAfter && /(?:^|\n)( {4}|\t)[^\n]*$/.test(now) && /^\r?\n\r?\n( {4}|\t)/.test(next)) {
    return giveUp('code goes on');
  }
  const closer = `<!--/${id}-->`;
  // The lines before and after the unit stand in its container, whose tightness is the item's: a
  // list's own tightness (it holds a blank line) says nothing of the blank line before it.
  const tight = rung.kind === 'list' && rung.parent ? rung.parent.tight : rung.tight;
  const body = now.replaceAll('\r\n', '\n').replaceAll('\n', eol);
  // Where a blank line follows the unit already, the break it would write is that blank line.
  const trailBreak = /^\r?\n[ \t>]*\r?\n/.test(next)
    ? ''
    : trail.replaceAll('\r\n', '\n').replaceAll('\n', eol);
  /** The file with the unit written, its opener standing in a container as tight as `asTight`.
   * With `keepBlank`, the closer of an atomic unit stands on a line of its own before the blank
   * line after the unit, which stays: text right after it would otherwise go on from the closer's
   * line (a paragraph after a quote that ends in code, #1518). */
  // A link reference definition right before a line of closers alone (another person's pending
  // insertion that holds it ends there): its closer joins that line, as it would stand in a blank
  // line, where its own line would add a line to the newest view (the review of #2165).
  const closersAfter =
    atomic &&
    rung.prefix === '' &&
    /^\r?\n(?:<!--\/[a-z0-9]+-->)+[ \t]*(?:\r?\n|$)/.test(next) &&
    endsInDefinition(now);
  const writeAs = (asTight: boolean, keepBlank = false): string | undefined => {
    const takesBlank = (blankAfter || closersAfter) && !keepBlank;
    const payload = takesBlank ? `${old}${eol}` : old;
    const opener = `<!--sub ${id} ${encodePayload(payload, eol)}-->`;
    const lead = scaffold(rung.prefix, eol, asTight);
    let written: string;
    let end = to;
    if (atomic) {
      const line =
        codeColumn !== null && rung.prefix !== '' && !rung.atomic
          ? `${codeQuote}${' '.repeat(codeColumn)}${closer}`
          : `${continuationPrefix(rung.prefix)}${closer}`;
      written = `${opener}${lead}${body}${html || (bare && rung.prefix === '') ? eol : ''}${eol}${line}`;
      if (takesBlank) end = to + eol.length;
    } else {
      written = `${opener}${lead}${body}${closer}${trailBreak}`;
    }
    return withLedger(applyChanges(before, [{ from, to: end, insert: written }]), ledger);
  };
  let done = writeAs(tight);
  if (!done) return giveUp('ledger');
  // Text right after the blank line that the closer took goes on from the closer's line: the closer
  // stands before the blank line instead, which stays.
  // A link reference definition's closer takes the blank line after it all the same, where only
  // the units read from the file say that the text after it goes on from it: micromark reads the
  // closer's line as an HTML block, which ends the definition's quote or item, and the closer kept
  // before the blank line would add a blank line to the newest view (the review of #2165).
  const definitionEnd = closersAfter || (blankAfter && endsInDefinition(`${rung.prefix}${now}`));
  if (
    blankAfter &&
    !passes(text, parsed, done, meant, id) &&
    !(definitionEnd && passes(text, parsed, done, meant, id, true))
  ) {
    const kept = writeAs(tight, true);
    if (kept && passes(text, parsed, kept, meant, id)) done = kept;
  }
  if (!passes(text, parsed, done, meant, id, definitionEnd)) {
    // An outdent that ends in code under its own item splits the list it leaves, and the part
    // that stays is as tight as the new text makes it, not as the old one was (#1482): the
    // opener's scaffold is tried that way too, and the gate decides.
    const other = codeColumn !== null ? writeAs(!tight) : undefined;
    if (!other || !passes(text, parsed, other, meant, id)) return undefined;
    done = other;
  }
  // (Read exactly, line breaks and all: in a tight item the closer's line adds one before `</li>`.)
  if (divEnd && readsOtherExactly(done)) return giveUp('div end');
  // The closer after a fence that the new text closes stands on a line of its own in the container,
  // which a tight item reads as a block of its own: read exactly, as a div's end is.
  if (closesFence && readsOtherAround(done, rung, text, parsed)) return giveUp('closed fence');
  const read = parse(done);
  const holder = read.marks.find((mark) => mark.id === id);
  const held = holder ? payloadIdsOf(read, holder) : [];
  return {
    changes: changesBetween(text, done),
    text: done,
    id,
    unit: {
      // An item's text that takes in the items written below its list (#2215) is told as the list
      // item it is, not as a paragraph.
      kind: rungTo !== rung.to && rung.kind === 'block' ? 'item' : rung.kind,
      rung: index,
      from: rung.from,
      to: rung.to,
      blocks,
      siblings: rung.units.length,
    },
    held,
    // Another person's mark that ends at the unit's edge (a split's break right in front of it, an
    // insertion right after it) is decided with the block next to it: the replacement would read
    // differently in some order (#107).
    touchingOthers: parsed.marks
      .filter(
        (mark) =>
          mark.entry.by !== ctx.author.handle &&
          !held.includes(mark.id) &&
          // A change that holds the unit in its new text is no neighbour: the unit is written
          // inside it (format §3.12).
          !encloses(mark, { from: rung.from, to: rung.to }) &&
          touches(mark, edgeOf(text, rung.lineFrom, rung.to)),
      )
      .map((mark) => mark.id),
    folded: own.map((mark) => mark.id),
  };
}

/** Whether the new text of a unit makes one unit of its kind after the prefix of the old: an item
 * stays one item, a list stays a list, a block of text stays one block. An edit that makes an item
 * two, or takes its text out of the list, belongs to the unit around it. */
function sameFrame(
  kind: UnitKind,
  prefix: string,
  now: string,
  single = false,
  paragraphFirst = single,
): boolean {
  // Code in a container that an edit makes text of is no code: its closer, on a line of its own,
  // would end a paragraph that the closer is no part of, so the unit around it takes it.
  if (kind === 'code' && /^ +$/.test(prefix)) {
    // A line of the text that stands less deep than its item leaves the item, and its code.
    return now
      .split(/\r?\n/)
      .slice(1)
      .every((line) => line.trim() === '' || line.startsWith(prefix));
  }
  if (kind !== 'item' && kind !== 'list') return true;
  const source = `${prefix}${now}`;
  const units = unitsOf(source, parse(source));
  // The prefix may hold quote markers: look inside them for the list.
  let top: readonly Unit[] = units;
  while (top.length === 1 && top[0]?.kind === 'quote') top = top[0].children;
  const [only] = top;
  // A list at the top of the document may turn into several blocks: nothing around it holds them.
  // Its first item may leave it as a paragraph above the rest (Backspace at a file's first item,
  // #291), where no other person's change is in its lines (`paragraphFirst`): one across its line
  // breaks would be read otherwise in the replacement's old text (the review of #1754).
  if (
    single &&
    (top.length > 1 || (paragraphFirst && top[0]?.kind === 'block')) &&
    top.every(
      (unit, i) =>
        unit.kind === 'list' ||
        (unit.kind === 'block' && (i === 0 ? paragraphFirst : top[0]?.kind === 'list')) ||
        // (indented code between them, which text that left the list can read as, #2291: not
        // last, where the replacement's closer would follow it, and only where no other person's
        // change is in the list's lines, which the replacement would fold into its old text)
        (unit.kind === 'code' &&
          paragraphFirst &&
          i > 0 &&
          i < top.length - 1 &&
          top[0]?.kind === 'list'),
    )
  ) {
    return true;
  }
  if (top.length !== 1 || only?.kind !== 'list') return false;
  return kind === 'list' || only.children.length === 1;
}

/** Whether a rung is a list whose container holds any blocks: at the top of the document, or in
 * quotes and nothing else. Its new text may be several lists (#1482). */
function listOfBlocks(rung: Rung): boolean {
  return rung.kind === 'list' && /^(?: {0,3}>[ \t]?)*$/.test(rung.prefix);
}

/** Whether a rung is a list at the top of the document with one item that holds one paragraph: the
 * same range as the paragraph's and the item's, which may turn into several lists (#1104). */
function ofOneParagraph(rung: Rung): boolean {
  const [list] = rung.units;
  const [item] = list?.children ?? [];
  const [text] = item?.children ?? [];
  return (
    rung.kind === 'list' &&
    rung.prefix === '' &&
    rung.units.length === 1 &&
    list?.children.length === 1 &&
    item?.children.length === 1 &&
    text?.children.length === 0
  );
}

/** The line before the one that starts at `at`, without the markers of changes in it. */
function lineBefore(text: string, at: number): string {
  if (at <= 0) return '';
  const from = lineStart(text, at - 1);
  const end = text[at - 2] === '\r' ? at - 2 : at - 1;
  return text.slice(from, end).replace(/<!--[^]*?-->/g, '');
}

/** What stands before a fence on its line, in a container: a quote's marker or a list's (a bullet
 * and a tab, which the units read from the file don't take for an item). */
const CONTAINER_LEAD = /(?:^|[ \t])(?:>|(?:[-*+]|\d{1,9}[.)])[ \t])/;

/**
 * Whether the replacement of `rung` closes the fenced block it ends in (format §3.5, #2284): a
 * fence in a container (a list's item, a quote) that was open before the edit, `was` the unit's
 * newest text then, and is the same fence after it, `unclosed` in the new text, the edits all after
 * its fence run (in its info string, or after it). Never a fence at the top level, which runs to
 * the end of the file and holds the ledger, nor one in a unit that reaches the ledger: those keep
 * the refusal of §3.5. Nor a fence that the edit opened, or whose code the edit ends: the rest of
 * the container is then read otherwise.
 */
function closesOwnFence(
  rung: Rung,
  was: string,
  edits: readonly TextChange[],
  viewFrom: number,
  unclosed: { at: number; fence: string },
  old: string,
  parsed: Parsed,
): boolean {
  const ledger = parsed.ledgerRange;
  if (ledger && rung.to > ledger.from) return false;
  if (/^[ \t>]*<!-- redlines(?:[ \t]|$)/m.test(old)) return false;
  const before = openFenceAtEnd(old, rung.prefix);
  if (before === null) return false;
  let code: Unit | undefined = rung.units.at(-1);
  while (code && code.kind !== 'code') code = code.children.at(-1);
  if (code ? code.parent === undefined : !CONTAINER_LEAD.test(before.lead)) return false;
  const opened = openFenceAtEnd(was, rung.prefix);
  return (
    opened !== null &&
    opened.at === unclosed.at &&
    opened.fence === unclosed.fence &&
    edits.every((edit) => edit.from - viewFrom >= opened.fenceTo)
  );
}

/** Where another person's mark stands: `in` the unit's old text, which its replacement would
 * fold, or only `around` it, their pending change holding the unit in its new text. Null where
 * none touches the unit. */
function theirsAt(parsed: Parsed, ctx: EditContext, rung: Rung): 'in' | 'around' | null {
  const unit = { from: rung.from, to: rung.to };
  let found: 'in' | 'around' | null = null;
  for (const mark of parsed.marks) {
    if (mark.entry.by === ctx.author.handle) continue;
    const touching = mark.segments.some(
      (segment) =>
        segment.open.from < rung.to && (segment.close?.to ?? segment.open.to) > rung.lineFrom,
    );
    if (!touching) continue;
    if (!encloses(mark, unit)) return 'in';
    found = 'around';
  }
  return found;
}

/**
 * `readsOtherExactly` of the written file, read at the top-level block that holds the unit: what
 * the closing fence and the closer change is in it. A whole read of a large file cost a second for
 * each rung (the review of #2292). The whole file is read where a mark crosses the block's edge.
 */
function readsOtherAround(done: string, rung: Rung, text: string, parsed: Parsed): boolean {
  let top: Unit | undefined = rung.units[0];
  while (top?.parent) top = top.parent;
  const last = rung.units.at(-1);
  let end: Unit | undefined = last;
  while (end?.parent) end = end.parent;
  if (!top || !end) return readsOtherExactly(done);
  const from = top.lineFrom;
  const to = end.to;
  const crosses = parsed.marks.some((mark) =>
    mark.segments.some((segment) => {
      const a = segment.open.from;
      const b = segment.close?.to ?? segment.open.to;
      return (a < from && b > from) || (a < to && b > to);
    }),
  );
  if (crosses || from > rung.lineFrom || to < rung.to) return readsOtherExactly(done);
  // The text after the block is as it was, up to the white space before the ledger, which the
  // write may change (a closer that took a line break, the ledger the first mark writes).
  const bodyEnd = parsed.ledgerRange?.from ?? text.length;
  const written = parse(done).ledgerRange;
  const doneBodyEnd = written?.from ?? done.length;
  const textEnd = endOfText(text, bodyEnd);
  let rest = to;
  while (rest < textEnd && /\s/.test(text[rest] ?? '')) rest++;
  let blockEnd = endOfText(done, doneBodyEnd);
  if (rest < textEnd) {
    blockEnd = rest + blockEnd - textEnd;
    const next = text.slice(rest, Math.min(textEnd, rest + 200));
    if (blockEnd < from || !done.startsWith(next, blockEnd)) return readsOtherExactly(done);
  }
  const eol = eolOf(text, parsed.ledgerRange);
  const ledgerText = written ? done.slice(written.from) : '';
  return readsOtherExactly(`${done.slice(from, blockEnd)}${eol}${eol}${ledgerText}`);
}

/** Where a text's last character that is not white space ends, before `end`. */
function endOfText(text: string, end: number): number {
  while (end > 0 && /\s/.test(text[end - 1] ?? '')) end--;
  return end;
}

/**
 * The fenced block that `text`, a unit's text with `prefix` in front of its first line, leaves open
 * at its end (it runs to the end with no closing fence), or null: its fence, and the prefix that a
 * line of its container's content has (the quote markers and the item's indentation).
 */
function openFenceAtEnd(
  text: string,
  prefix: string,
): {
  fence: string;
  inner: string;
  lead: string;
  at: number;
  fenceTo: number;
  lineTo: number;
} | null {
  const whole = `${prefix}${text}`;
  const end = whole.replace(/\s+$/, '').length;
  const range = scan(whole).verbatim.find((found) => found.kind === 'fence' && found.to >= end);
  if (!range) return null;
  const open = whole.slice(range.from, lineEnd(whole, range.from));
  const at = open.search(/`{3,}|~{3,}/);
  const fence = /^(?:`{3,}|~{3,})/.exec(open.slice(at))?.[0];
  if (at < 0 || !fence) return null;
  const last = whole.slice(lineStart(whole, end), end).replace(/^[ \t>]*/, '');
  const close = /^(`{3,}|~{3,})[ \t]*$/.exec(last)?.[1];
  if (
    lineStart(whole, end) > range.from &&
    close !== undefined &&
    close[0] === fence[0] &&
    close.length >= fence.length
  ) {
    return null;
  }
  return {
    fence,
    inner: continuationPrefix(open.slice(0, at)),
    lead: open.slice(0, at),
    at: range.from - prefix.length,
    fenceTo: range.from - prefix.length + at + fence.length,
    lineTo: range.from - prefix.length + open.length,
  };
}

/** Whether the last line of a text closes a fenced block: a closer written after it would be read
 * as part of the fence's line, so it stands alone on the line after (format §3.5). */
function endsInFence(text: string): boolean {
  return /(?:^|\n)[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(text);
}

/** Whether the last line of a text is a bare list marker (`-` or `1.` alone, after its quote and
 * list markers): no mark stands right behind one (format §3.2). */
function endsInBare(text: string): boolean {
  return /(?:^|\n)[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]*)+$/.test(text);
}

/** Whether a text ends in an emphasis delimiter, whose flanking looks at the character after it, or
 * in a backslash, which would escape a marker written right after it. */
function endsInDelimiter(text: string): boolean {
  return /[*_~\\]$/.test(text);
}

/** Hears why a rung was given up, for a test that asks (see `traceWidening`). */
let trace: ((why: string) => void) | undefined;

/** Why the last rung was given up, for the ladder to read (`widenIn`). */
let gaveUp: string | undefined;

/** Asks to be told why each rung of the ladder is given up. Pass undefined to stop. */
export function traceWidening(hear: ((why: string) => void) | undefined): void {
  trace = hear;
}

/** The last lines that don't hold a marker glued to them: indented code, a setext underline, a
 * thematic break, an ATX heading (its closing `#`s), a link reference definition, a table's
 * delimiter row, an HTML block. A closer stands alone on the line after them (format §3.12). */
const RISKY_LINES = [
  /^( {4,}|\t)/,
  /^ {0,3}(?:=+|-+)[ \t]*$/,
  /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  /^ {0,3}#{1,6}(?:[ \t].*)?#[ \t]*$/,
  /^ {0,3}\[[^\]]+\]:/,
  /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
];

/** An HTML block, which goes on over the line after it, a closer included, to a blank line. */
const HTML_LINE = /^ {0,3}<[/A-Za-z!?]/;

/** The last line of a text, without the prefix of its container (quote markers, bullets, the
 * indentation of an item's lines). */
function lastLineOf(text: string, prefix: string): string {
  const lines = text.split('\n');
  let last = lines.at(-1) ?? '';
  const inner = continuationPrefix(prefix);
  if (lines.length > 1 && inner !== '' && last.startsWith(inner)) last = last.slice(inner.length);
  return last.replace(/^(?: {0,3}(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]?)+/, '');
}

/** A list item's line: its indent, its marker, and the spaces before its content. */
/** A list item's line: its indent, then its markers, each with the spaces after it, before content
 * (`- - x` is two items, the inner one's content after both markers). */
const ITEM_LINE = /^( *)((?:(?:[-*+]|\d{1,9}[.)]) {1,4})+)(?=\S)/;
/** A thematic break: three or more of one of `-`, `*`, `_`, with spaces between. */
const BREAK_LINE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** The column a line of items' innermost content starts at (`ITEM_LINE`), or null for no item. The
 * markers end where the rest of the line is a thematic break (`- * * *` is one item, with a rule). */
function itemContent(line: string): number | null {
  const found = ITEM_LINE.exec(line);
  if (!found) return null;
  let column = (found[1] ?? '').length;
  const markers = found[2] ?? '';
  for (const marker of markers.matchAll(/(?:[-*+]|\d{1,9}[.)]) {1,4}/g)) {
    if (column > (found[1] ?? '').length && BREAK_LINE.test(line.slice(column))) break;
    column += marker[0].length;
  }
  return BREAK_LINE.test(line.slice((found[1] ?? '').length)) ? null : column;
}

/** The quote markers at the start of a line, `> > `, each with the space that may follow it. */
const QUOTE_LEAD = /^(?: {0,3}>(?: |(?=\S)|$))+/;

/**
 * Whether the last line of `text`, a unit's new text whose first line stands after `prefix`, is
 * indented code under an item of the new text itself (#1482), and if so the column the item's content
 * starts at, which a line after the code stands at to be in the item: four columns or more past the
 * content of the nearest item above it that holds it, after a blank line. An outdent moves an item
 * and the lines under it to less deep a column than the unit's old prefix says, so `lastLineOf`
 * with that prefix reads the code as a line of text. In a quote, the columns are counted after the
 * quote markers, which every line from the item down must have as the last line does; `quote` is
 * the last line's, which a line after the code starts with. Lines indented by tabs are left to
 * `lastLineOf`'s reading.
 */
function codeUnderItem(
  text: string,
  prefix: string,
): { column: number; plain: boolean; quote: string } | null {
  const raw = text.split(/\r?\n/);
  if (raw.length < 3) return null;
  raw[0] = `${prefix}${raw[0] ?? ''}`;
  const last = raw.length - 1;
  const quote = QUOTE_LEAD.exec(raw[last] ?? '')?.[0] ?? '';
  const depth = (quote.match(/>/g) ?? []).length;
  /** A line without the quote markers of the last line's depth, or null where it has others. */
  const inner = (line: string): string | null => {
    const lead = QUOTE_LEAD.exec(line)?.[0] ?? '';
    if ((lead.match(/>/g) ?? []).length !== depth) return null;
    return line.slice(lead.length);
  };
  const line = inner(raw[last] ?? '');
  if (line === null || line.trim() === '' || /^ *\t/.test(line)) return null;
  const indent = /^ */.exec(line)?.[0].length ?? 0;
  // The item that holds the line: the nearest above whose content starts at its indent or before.
  const lines: string[] = [];
  let item = -1;
  let content = 0;
  for (let n = last - 1; n >= 0; n--) {
    // A line in a quote of another depth (a quote inside the item, say) is text of the item, never
    // its code nor an item that holds the line: it stands for a line of text at the margin.
    const above = inner(raw[n] ?? '') ?? 'x';
    lines[n] = above;
    const column = itemContent(above);
    if (column === null) continue;
    if (column > indent) continue;
    item = n;
    content = column;
    break;
  }
  if (item < 0 || indent - content < 4) return null;
  // Code starts after a blank line: the nearest line above that is no code of the item ends a
  // paragraph, which code can't interrupt, unless a blank line stands between them.
  // Plain: between the item's line and the code, only blank lines and lines of the code, so that
  // nothing between them (a lazy line, a list inside) could put the code in another container.
  const between = lines.slice(item + 1, last);
  const plain = between.every(
    (each) => each.trim() === '' || (/^ */.exec(each)?.[0].length ?? 0) >= content + 4,
  );
  for (let n = last - 1; n >= item; n--) {
    const above = lines[n] ?? '';
    if (above.trim() === '') return { column: content, plain, quote: quote.replace(/ ?$/, ' ') };
    if (/^ *\t/.test(above)) return null;
    const lead = /^ */.exec(above)?.[0].length ?? 0;
    if (lead < content + 4) return null;
  }
  return null;
}

function riskyEnd(text: string, prefix: string, after: string): boolean {
  return (
    codeUnderItem(text, prefix) !== null ||
    riskyByPrefix(text, prefix, after) ||
    endsInCode(text, prefix)
  );
}

/**
 * Whether the last line of `text`, a unit's new text whose first line stands after `prefix`, is a
 * line of indented code as the text itself reads (#1518): where the new text ends the quote or the
 * item that `prefix` holds (a line break before a quote line's `>`, or right after it, or a `>`
 * deleted), its last line stands in a new quote, in no item, and its indentation is code there.
 * `lastLineOf` takes the old item's indentation off it and reads a line of text, as
 * `codeUnderItem` does the code under an item of the text: a closer after it would be code.
 */
function endsInCode(text: string, prefix: string): boolean {
  const whole = `${prefix}${text}`.replace(/\r\n/g, '\n');
  if (!whole.includes('\n') || whole.slice(whole.lastIndexOf('\n') + 1).trim() === '') return false;
  return indentedCodeBlocks(whole).some((block) => block.to >= whole.length);
}

/**
 * Whether the last line of `text`, a unit's new text that starts a list item (`prefix` ends in its
 * bullet), is a `:::` line in that item that pandoc reads as text, so that a closer may follow it as
 * it follows any text. A fence in an item opens and closes only divs in the item, so the item's
 * lines tell: those of `text`, and those of `after`, the text after the unit. A bare `:::` is text
 * where no div is open in the item's lines before it (#1777); an opening fence, with attributes,
 * where nothing of the item follows the unit, since a div that no fence closes is no div (#1789).
 * Anywhere else a div opened above the unit may be the one the fence closes, or one after it may
 * close the one it opens, and a quote in the item is left to that rule too.
 */
function fenceIsText(text: string, prefix: string, after: string): boolean {
  if (!/(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/.test(prefix)) return false;
  const inner = continuationPrefix(prefix);
  // (A CR alone, which a reader reads as a line break, is left to the rule. A blank line in the item
  // keeps its quote markers: one with fewer ends the quote, and the item with it.)
  if (/\r(?!\n)/.test(text) || /\r(?!\n)/.test(after.slice(0, 16384))) return false;
  const quotes = inner.trimEnd();
  const lines = text.split(/\r?\n/);
  const last = lines.pop() ?? '';
  // (An item whose bullet's line is blank ends at a blank line after it: left to the rule.)
  if (lines.length === 0 || /^[ \t]*$/.test(lines[0]!) || !last.startsWith(inner)) return false;
  const fence = last.slice(inner.length);
  const closing = /^ {0,3}:{3,}[ \t]*$/.test(fence);
  if (!closing && !(/^ {0,3}:{3,}[ \t]*\S/.test(fence) && itemEndsAt(after, inner))) return false;
  let open = 0;
  let code: string | undefined;
  for (const [i, whole] of lines.entries()) {
    const blank = /^[ \t>]*$/.test(whole) && whole.startsWith(quotes);
    if (i > 0 && !whole.startsWith(inner) && !blank) return false;
    const line = i === 0 ? whole : whole.slice(inner.length);
    // (A quote in the item can hold a div whose lines go on lazily: not told here.)
    if (/^ {0,3}>/.test(line)) return false;
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (code !== undefined) {
      if (fence?.startsWith(code.charAt(0)) && fence.length >= code.length) code = undefined;
    } else if (fence) code = fence;
    else if (/^ {0,3}:{3,}[ \t]*$/.test(line)) open = Math.max(0, open - 1);
    else if (/^ {0,3}:{3,}[ \t]*\S/.test(line)) open++;
  }
  return (open === 0 || !closing) && code === undefined;
}

/**
 * Whether the list item whose lines have `inner` for their prefix ends where `after` starts, at the
 * end of a line: the text goes on with no line of the item, nor a line that a paragraph could take
 * lazily (a line with text right after, that is no item's bullet).
 */
function itemEndsAt(after: string, inner: string): boolean {
  if (!/^(?:\r?\n|$)/.test(after)) return false;
  let blank = false;
  const lines = after
    .slice(0, 16384)
    .replace(/^\r?\n/, '')
    .split(/\r?\n/);
  for (const line of lines.slice(0, 200)) {
    if (/^[ \t>]*$/.test(line)) {
      blank = true;
      continue;
    }
    if (line.startsWith(inner)) return false;
    return blank || /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(line);
  }
  return true;
}

/** Whether the last line of `text`, read with the container prefix `prefix`, takes no closer; `after`
 * is the text after the unit. */
function riskyByPrefix(text: string, prefix: string, after: string): boolean {
  const line = lastLineOf(text, prefix);
  // The fence of a pandoc div: nothing but the fence may be on its line (format §3.1, rule 9).
  if (isPandoc() && /^[ \t>]*:{3,}/.test(line)) return !fenceIsText(text, prefix, after);
  // A Quarto include line, alone on its line, takes no marker after it either (#1087).
  if (isPandoc() && INCLUDE_LINE.test(line)) return true;
  // A definition's address or title on a line of its own, as well as its first line (#1997).
  return RISKY_LINES.some((risky) => risky.test(line)) || endsInDefinition(`${prefix}${text}`);
}

function giveUp(why: string): undefined {
  gaveUp = why;
  trace?.(why);
  return undefined;
}

/** The text with the ledger written for its body; undefined where it can't be written. */
function withLedger(body: string, ledger: ReturnType<typeof workingLedger>): string | undefined {
  try {
    return applyChanges(body, setLedger(body, normalizeLedger(body, ledger)));
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

/**
 * The gate of a rung (format §3.12): the file with the replacement pending reads the newest text as
 * intended and the original text as it was, the replacement and the marks in its old text are all
 * read, and no marker starts a line that did not.
 */
function passes(
  text: string,
  before: Parsed,
  after: string,
  intended: string,
  id: string,
  byReading = false,
): boolean {
  const why = failure(text, before, after, intended, id, byReading);
  if (why) trace?.(why);
  return why === undefined;
}

/** With `byReading`, the shapes of the file and its newest view are compared as micromark reads
 * them only, not as the units read from them say too. */
function failure(
  text: string,
  before: Parsed,
  after: string,
  intended: string,
  id: string,
  byReading = false,
): string | undefined {
  const read = parse(after);
  if (!read.marks.some((mark) => mark.id === id && mark.kind === 'sub')) return 'not read';
  const grew = (code: string) =>
    read.warnings.filter((w) => w.code === code).length >
    before.warnings.filter((w) => w.code === code).length;
  const bad = [
    'line-start-marker',
    'payload-mark',
    'unclosed-mark',
    'unopened-close',
    'kind-mismatch',
    'duplicate-id',
    'missing-entry',
    'orphan-entry',
    'orphan-thread',
  ].find(grew);
  if (bad) return `warning ${bad}`;
  if (paragraphBreaks(newestView(after).text) !== paragraphBreaks(intended)) return 'newest';
  const afterUnits = unitsOf(after, read);
  const meantUnits = unitsOf(intended, parse(intended));
  if (shapeOf(afterUnits) !== shapeOf(meantUnits)) {
    // A file whose structure already differs from its newest view's somewhere (another person's
    // pending deletion that empties an item, or a table row's) is no reason to refuse a replacement
    // elsewhere: the replacement may leave each difference as it is, or mend it, and add none
    // (#1372). The top-level units are compared with their words, so that two differences that
    // happen to leave the same shapes are not taken for none.
    const view = newestView(text).text;
    const had = partsOf(text, unitsOf(text, before));
    const was = partsOf(view, unitsOf(view, parse(view)));
    if (
      !byReading &&
      !noNewDifference(
        shapeDifferences(partsOf(after, afterUnits), partsOf(intended, meantUnits)),
        shapeDifferences(had, was),
      )
    )
      return 'shape';
    // The shapes allow it: micromark reads the file with the replacement otherwise than its newest
    // view in no run that the file did not have (a closer in indented code is read as its text, in
    // the review of #1441).
    const readRuns = (file: string) =>
      shapeDifferences(readTokens(bodyOf(file)), readTokens(newestView(file).text));
    if (!noNewDifference(readRuns(after), readRuns(text))) return 'shape read';
  }
  if (paragraphBreaks(originalView(after).text) !== paragraphBreaks(originalView(text).text)) {
    return 'original';
  }
  // Both decisions of the replacement can be made, and the new text is what it was meant to be.
  try {
    const kept = applyChanges(after, accept(after, id));
    if (paragraphBreaks(newestView(kept).text) !== paragraphBreaks(intended)) return 'accept';
    reject(after, id);
  } catch (error) {
    if (error instanceof EditError) return `decide: ${error.message.slice(0, 60)}`;
    throw error;
  }
  return undefined;
}

/** The top-level units of a text, each as its shape (`shapeOf`) and a hash of the words it reads
 * as, markers left out: what two readings of a file are compared by. */
function partsOf(text: string, units: readonly Unit[]): string[] {
  return units.map((unit) => {
    const words = text
      .slice(unit.lineFrom, unit.to)
      .replace(/<!--[^]*?-->/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    // FNV-1a, with the length: two long units that differ late are told apart.
    let hash = 0x811c9dc5;
    for (let i = 0; i < words.length; i++) {
      hash ^= words.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return `${shapeOf([unit])}@${words.length}:${(hash >>> 0).toString(36)}`;
  });
}

/**
 * Where two shapes differ: each run of top-level units that one has and the other has not, as the
 * two sides, from a diff of the units (the longest run they share kept). Two pairs of files have the
 * same difference where they have the same runs, wherever they stand. Null where the shapes are too
 * long to diff here, which counts as no match.
 */
function shapeDifferences(left: string[], right: string[]): string[] | null {
  let first = 0;
  while (first < left.length && first < right.length && left[first] === right[first]) first++;
  let l = left.length;
  let r = right.length;
  while (l > first && r > first && left[l - 1] === right[r - 1]) {
    l--;
    r--;
  }
  const x = left.slice(first, l);
  const y = right.slice(first, r);
  if (x.length * y.length > 250_000) return null;
  // The longest common subsequence, from the end, and the runs between its pairs.
  const n = x.length;
  const m = y.length;
  const len: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i]![j] =
        x[i] === y[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
  const runs: string[] = [];
  let i = 0;
  let j = 0;
  let gone: string[] = [];
  let come: string[] = [];
  const flush = () => {
    if (gone.length || come.length) runs.push(`${gone.join(',')}|${come.join(',')}`);
    gone = [];
    come = [];
  };
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      flush();
      i++;
      j++;
    } else if (j >= m || (i < n && len[i + 1]![j]! >= len[i]![j + 1]!)) gone.push(x[i++]!);
    else come.push(y[j++]!);
  }
  flush();
  return runs;
}

/** Whether every run of `after` is one of `before` (each used once): the replacement adds none. */
function noNewDifference(after: string[] | null, before: string[] | null): boolean {
  if (!after || !before) return false;
  const left = [...before];
  for (const run of after) {
    const at = left.indexOf(run);
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

/** The syntax of a block's first line, up to where an edit starts. */
const SYNTAX_PREFIX =
  /^(?:#{1,6}[ \t]*|[-*+][ \t]*|\d{1,9}[.)][ \t]*|<[^\s>]*|`{3,}[^`]*|~{3,}.*|\[[^\]\n]*\]:.*)$/;
const LIST_LINE = /^[ \t>]*(?:\d{1,9}[.)]|[-*+])(?:[ \t]|$)/;

/**
 * Whether an edit is where a fine write can read otherwise in the file than in the newest view: it
 * starts inside a block's syntax (the `>` of a tag, the space of `## `, right behind a bare
 * marker), or it is in indented code with a list item close below it. Only these are read by
 * micromark (`readsOtherMicromark`), so that a keystroke elsewhere costs what it did.
 */
export function atBlockBoundary(text: string, edits: readonly TextChange[]): boolean {
  return edits.some((edit) => {
    const start = lineStart(text, edit.from);
    const prefix = text
      .slice(start, edit.from)
      .replace(/<!--[^]*?-->/g, '')
      .replace(/^[ \t]*(?:>[ \t]*)*/, '');
    // Items written on an empty line below a list, past a blank line (#2215): the insertion's opener
    // alone on its line between them would end the list, which the newest view goes on.
    // So below a list that holds a change's marker, where the list's replacement can't be written
    // (#2320).
    if (itemsBelowList(text, edit, start, true)) return true;
    // A key typed into an empty line (a block start typed into an empty paragraph or item) is the
    // typed-syntax code's, not this check's.
    const typed =
      !/^[ \t]*\[[^\]\n]*\]:/.test(prefix) &&
      edit.from === edit.to &&
      edit.insert !== '' &&
      !/[\n\t]/.test(edit.insert) &&
      // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
      // span from the first `<!--` to the last `-->`, text between them too, which the code here was
      // written and tested against (a reader's markers would change what it writes).
      /^[ \t]*(?:<!--[^]*?-->[ \t]*)?(?:\r?\n|$)/.test(text.slice(edit.from));
    if (
      !typed &&
      prefix !== '' &&
      SYNTAX_PREFIX.test(prefix) &&
      // (a link definition only where a key is typed in it, #262)
      (edit.from === edit.to || !/^\[[^\]\n]*\]:/.test(prefix)) &&
      ((edit.insert.includes('\n') && (edit.from < edit.to || !/[ \t]$/.test(prefix))) ||
        !/[ \t]$/.test(prefix))
    ) {
      return true;
    }
    // Indented code started on an empty line (a tab or four spaces first) with a list line close
    // below it: micromark reads that line as text after the code, and as an item once a comment
    // line stands between (#1104).
    const startsCode =
      /^(?: {4}|\t)/.test(edit.insert) &&
      prefix === '' &&
      // The old reading in one pass, kept on purpose (#2629): markers one after another read as one
      // span from the first `<!--` to the last `-->`, text between them too, which the code here was
      // written and tested against (a reader's markers would change what it writes).
      /^[ \t]*(?:<!--[^]*?-->[ \t]*)?(?:\r?\n|$)/.test(text.slice(edit.to));
    // (Text typed in indented code is written as the whole code block, whose closer's line then
    // stands between the code and a list line below it: that is read too, #601.)
    if (!startsCode && !/^(?: {4}|\t)/.test(text.slice(start))) return false;
    let at = lineEnd(text, edit.to);
    for (let i = 0; i < 4 && at < text.length; i++) {
      // (A line's end is at its CR in a file with CRLF line breaks: the next line starts after both.)
      const from = at + (text[at] === '\r' ? 2 : 1);
      const next = lineEnd(text, from);
      if (LIST_LINE.test(text.slice(from, next))) return true;
      at = next;
    }
    return false;
  });
}

/**
 * Whether `edit` writes lines that start with a list marker on an empty line (quote markers aside)
 * whose nearest line with text above it, past blank lines, is a list's line: an item, or an item's
 * indented later line. Only the blank lines between are read.
 */
function itemsBelowList(text: string, edit: TextChange, start: number, marks = false): boolean {
  if (edit.from !== edit.to || !edit.insert.includes('\n') || !LIST_LINE.test(edit.insert)) {
    return false;
  }
  // (Items that end in a line break, or a run of blank lines above them, keep what they had.)
  if (/\n$/.test(edit.insert)) return false;
  if (!/^[ \t>]*$/.test(text.slice(start, edit.from))) return false;
  if (!/^[ \t>]*(?:\r?\n|$)/.test(text.slice(edit.from))) return false;
  if (start < 2) return false;
  const blank = lineStart(text, start - 1);
  if (/[^ \t>\r\n]/.test(text.slice(blank, start)) || blank < 1) return false;
  const line = text.slice(lineStart(text, blank - 1), blank - 1).replace(/\r$/, '');
  if (!LIST_LINE.test(line) && !/^(?:[ \t]*>)*(?: {2,}|\t)[^ \t]/.test(line)) return false;
  // A change's marker in the list keeps the write it had: the list's replacement would hold that
  // change in its old text. Only the list's lines are read, up to its first.
  // A list's item must be above: lines indented under code are no list's.
  let firstItem: string | undefined;
  for (let end = blank - 1; end > 0;) {
    const from = lineStart(text, end);
    const here = text.slice(from, end);
    if (!marks && here.includes('<!--')) return false;
    if (/^[ \t>]*\r?$/.test(here)) {
      const above = from > 0 ? text.slice(lineStart(text, from - 1), from - 1) : '';
      if (!LIST_LINE.test(above) && !/^(?:[ \t]*>)*(?: {2,}|\t)[^ \t]/.test(above)) break;
    } else if (LIST_LINE.test(here)) firstItem = here;
    else if (!/^(?:[ \t]*>)*(?: {2,}|\t)[^ \t]/.test(here)) break;
    end = from - 1;
  }
  return firstItem !== undefined;
}

/**
 * Whether `edit` writes items on an empty line below a list that holds a change's marker
 * (`itemsBelowList`, which leaves such a list out): the list's replacement would hold that change.
 */
export function itemsBelowMarkedList(text: string, edit: TextChange): boolean {
  const start = lineStart(text, edit.from);
  return !itemsBelowList(text, edit, start) && itemsBelowList(text, edit, start, true);
}

/**
 * Whether a change's marker (anyone's) is in the block after the items `edit` writes below a list,
 * past the blank lines: the list's own unit would take that block in (#2215).
 */
export function markerAfterItems(text: string, edits: readonly TextChange[]): boolean {
  return edits.some((edit) => {
    let at = text.indexOf('\n', edit.from);
    let seen = false;
    while (at >= 0 && at < text.length) {
      const next = text.indexOf('\n', at + 1);
      const here = text.slice(at + 1, next < 0 ? text.length : next);
      if (here.startsWith('<!-- redlines')) break;
      if (/^[ \t>]*\r?$/.test(here)) {
        if (seen) break;
      } else {
        if (here.includes('<!--')) return true;
        seen = true;
      }
      at = next;
    }
    return false;
  });
}

/** A list line's quote depth, its marker's column after the quotes, and the marker's kind (the
 * bullet, or the number's delimiter); undefined for a line that is no item's. */
function itemShape(line: string): string | undefined {
  const found = /^((?:[ \t]*>)*)([ \t]*)([-*+]|\d{1,9}([.)]))(?:[ \t]|$)/.exec(line);
  if (!found) return undefined;
  const depth = (found[1]!.match(/>/g) ?? []).length;
  return `${depth}|${found[2]!.replace(/^ /, '').length}|${found[4] ?? found[3]}`;
}

/**
 * Whether the items each edit of `itemsFromListAbove`'s writes below a list join that list: their
 * first line is an item at the column of an item of the list, in the same quote, with the same kind
 * of marker (`-`, `*`, `+`, or a number's `.` or `)`). Lines that start another list, or none, read
 * apart from it, and their insertion is written as typed (#2319's review).
 */
export function itemsJoinListAbove(text: string, edits: readonly TextChange[]): boolean {
  return edits.every((edit) => {
    const start = lineStart(text, edit.from);
    if (!itemsBelowList(text, edit, start)) return true;
    const first = text.slice(start, edit.from) + edit.insert.split('\n')[0]!;
    const shape = itemShape(first);
    if (shape === undefined) return false;
    // A line between in fewer quotes ends the quote: items in a quote below it start another.
    const depth = Number(shape.split('|')[0]);
    const quotes = (line: string) => (/^(?:[ \t]*>)*/.exec(line)![0].match(/>/g) ?? []).length;
    let end = start - 1;
    while (end > 0) {
      const from = lineStart(text, end);
      const here = text.slice(from, end).replace(/\r$/, '');
      if (quotes(here) < depth) return false;
      if (itemShape(here) === shape) return true;
      if (here.trim() !== '' && !/^[ \t>]+/.test(here) && itemShape(here) === undefined) break;
      end = from - 1;
    }
    return false;
  });
}

/** An edit `itemsFromListAbove` made, which the list's unit takes in with its blank lines. */
type ListAboveEdit = TextChange & { listAbove?: true };

/**
 * `edits` with each that writes items below a list (`itemsBelowList`) starting at the end of the
 * list's last line, the blank lines between taken into its text: the same edit, which the list's
 * unit holds where no block follows it (the end of the file). Undefined where none does.
 */
export function itemsFromListAbove(
  text: string,
  edits: readonly TextChange[],
  /** Below a list that holds a change's marker too: the caller holds the write to taking in no
   * other person's change (#2320). */
  marks = false,
): TextChange[] | undefined {
  let any = false;
  const out = edits.map((edit) => {
    const start = lineStart(text, edit.from);
    if (!itemsBelowList(text, edit, start, marks)) return edit;
    const from = lineStart(text, start - 1);
    const end = from - (text[from - 2] === '\r' ? 2 : 1);
    any = true;
    const made: ListAboveEdit = {
      from: end,
      to: edit.to,
      insert: text.slice(end, edit.from) + edit.insert,
      listAbove: true,
    };
    return made;
  });
  return any ? out : undefined;
}

/**
 * Whether an edit types a line break in front of text that four or more columns of white space
 * start after a quote's `>` and its space, tabs counted to their stops (`  >     ‸r`, a quote in an
 * item, #1765; `>⇥‸r` has two): the
 * line it leaves holds only that syntax and white space, a blank line to micromark that ends the
 * paragraph or the code the text was in, and a fine write's markers on it read otherwise in some
 * order of decisions. Only these are looked at for it (`readsOtherAtBoundary`).
 */
export function breakAfterIndent(text: string, edits: readonly TextChange[]): boolean {
  return edits.some((edit) => {
    if (!edit.insert.includes('\n')) return false;
    const before = text.slice(lineStart(text, edit.from), edit.from).replace(/<!--[^]*?-->/g, '');
    return /^[ \t>]*$/.test(before) && indentAfterQuote(before) >= 4;
  });
}

/** Whether Return at an item's text start goes in front of another person's opener there, and the
 * reads that let it (#2406); off only in a test that compares with the writes before it. */
let beforeTheirs = true;

/** Whether `withoutBeforeTheirs` is not running. */
export function itemStartBeforeTheirs(): boolean {
  return beforeTheirs;
}

/** `run` as the writer wrote before #2406. */
export function withoutBeforeTheirs<T>(run: () => T): T {
  const was = beforeTheirs;
  beforeTheirs = false;
  try {
    return run();
  } finally {
    beforeTheirs = was;
  }
}

/** An item's line with nothing after its prefix but a pending change's opener and its carrier: its
 * prefix and the opener's id. Not a task's: the new item's box with nothing after it is text to
 * micromark, and a box where the split follows it, so that line reads otherwise whichever side of
 * the opener the caret is (#2500). */
const OPENER_ALONE_ON_ITEM =
  /^([ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+)<!--(?:ins|del|sub) ([a-z0-9]{4})\b[^]*?-->\r?\n$/;

/** A Return that types a new item: a line break, the containers' prefix, an item's marker. */
const NEW_ITEM_TYPED = /^\r?\n[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;

/**
 * Where Return typed after the carrier of another person's opener alone on an item's line goes (as
 * the format writes a change typed at an item's text start, `- <!--ins k3x9-->⏎  ‸Z…`): in front of
 * the opener, the same place to the eye, where the caret on the opener's other side puts the
 * split, so that both are written and judged alike (#2406). `theirs` says whether a mark is another
 * person's; without it, the write `changes` must have put the author's split there. Undefined for
 * any other edit.
 */
export function theirItemFront(
  text: string,
  edit: TextChange,
  theirs: ((id: string) => boolean) | readonly TextChange[],
): number | undefined {
  if (!beforeTheirs || edit.from !== edit.to || !NEW_ITEM_TYPED.test(edit.insert)) return undefined;
  const start = lineStart(text, edit.from);
  if (start === 0 || !/^[ \t>]*$/.test(text.slice(start, edit.from))) return undefined;
  const above = lineStart(text, start - 1);
  const found = OPENER_ALONE_ON_ITEM.exec(text.slice(above, start));
  if (!found) return undefined;
  const front = above + found[1]!.length;
  if (typeof theirs === 'function') return theirs(found[2]!) ? front : undefined;
  return theirs.some((change) => change.from === front && change.insert.startsWith('<!--split '))
    ? front
    : undefined;
}

/**
 * Whether an edit types a line break (an insertion that starts with one) right after the white
 * space that starts a line of a container (an item's later paragraph, a nested item's text): the
 * split that stands for the break is then alone on that line, an HTML block of the item, and the
 * text after the break leaves the indentation behind, which can end the list. The list then reads
 * otherwise than its newest view (a tight list made loose by the block, #2291). Only these are read
 * for it (`readsOtherAtBoundary`).
 */
export function breakAfterLineIndent(text: string, edits: readonly TextChange[]): boolean {
  return edits.some((edit) => {
    // Only a typed break: a replacement whose new text holds a break (a picture sized as one edit,
    // with its parting) is written as it was, whose fine write reads as its newest view.
    if (edit.from !== edit.to || !/^\r?\n/.test(edit.insert)) return false;
    const before = text.slice(lineStart(text, edit.from), edit.from).replace(/<!--[^]*?-->/g, '');
    // (a quote's `>` and the one space that goes with it are its marker, not indentation)
    return /^[ \t>]*$/.test(before) && /^[ \t]+$/.test(before.replace(/^(?:[ \t]*>[ ]?)*/, ''));
  });
}

/**
 * How many columns of white space a quote line's content starts after its last `>`, as CommonMark
 * counts them: a tab goes to the next stop of four columns from the line's start, and one column
 * after the `>` is the quote's own (`>⇥r` has two, `>     r` four). -1 where `line` has no `>`.
 */
export function indentAfterQuote(line: string): number {
  const last = line.lastIndexOf('>');
  if (last < 0) return -1;
  let column = 0;
  for (let i = 0; i <= last; i++)
    column = line[i] === '\t' ? column + 4 - (column % 4) : column + 1;
  const start = column;
  for (let i = last + 1; i < line.length && (line[i] === ' ' || line[i] === '\t'); i++) {
    column = line[i] === '\t' ? column + 4 - (column % 4) : column + 1;
  }
  return Math.max(0, column - start - 1);
}

/**
 * Whether the text before `at` ends in pending deletions that, put back, leave its line a bare list
 * marker (`alpha<!--del k3x9 ⏎*-->`): rejecting them would put whatever is written there behind it.
 */
export function afterBareDeletion(text: string, at: number): boolean {
  const line = text.slice(lineStart(text, at), at);
  const tail = /(?:<!--del [a-z][a-z0-9]* (?:(?!-->)[^])*-->)+$/.exec(line);
  if (!tail) return false;
  let put = line.slice(0, tail.index).replace(/<!--[^]*?-->/g, '');
  for (const found of tail[0].matchAll(/<!--del [a-z][a-z0-9]* ((?:(?!-->)[^])*)-->/g)) {
    put += decodePayload(found[1] ?? '');
  }
  return /(?:^|\n)[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]*)*(?:[-*+]|\d{1,9}[.)])$/.test(put);
}

/**
 * The text with the `*` of each list bullet written `-` (#1961): a `*` in a line's container syntax
 * is a bullet or a rule, never an emphasis delimiter. That syntax is at most three spaces, block
 * quote markers (each `>` no further in than three spaces, so that it is no paragraph's text), then
 * bullets, each with a space or a tab after it. The space or tab keeps a `*` from opening emphasis,
 * and what stands in front of it from closing one. A `*` at the line's end isn't one: a fine write
 * can put a marker after it, which micromark reads as text it can close against (the review of
 * #2066). Only the text that an edit deletes is read so: a `*` that it types, or one beside it, is
 * a delimiter. The length and every position stay as they are.
 */
function bulletsUnstarred(text: string): string {
  return text.replace(
    /^ {0,3}(?:>[ \t]? {0,3})*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)+/gm,
    (prefix: string, at: number) =>
      // A rule of `*` is left as it is: it is no bullet, and #1961 needs none of it.
      STAR_RULE.test(text.slice(at, lineEnd(text, at))) ? prefix : prefix.replaceAll('*', '-'),
  );
}

/** A line that is a rule of `*`, in block quotes or not. */
const STAR_RULE = /^[ \t>]*(?:\*[ \t]*){3,}$/;

/** `text.slice(from, to)` with its bullets unstarred, read in whole lines, from the start of
 * `from`'s line to the end of `to`'s, which decide whether a `*` is one. */
function unstarredSlice(text: string, from: number, to: number): string {
  const start = lineStart(text, from);
  const end = Math.min(text.length, Math.max(to + 1, lineEnd(text, to)));
  return bulletsUnstarred(text.slice(start, end)).slice(from - start, to - start);
}

/**
 * Whether an edit is made at an emphasis delimiter in a paragraph that holds a marker: it replaces
 * or deletes a `*`, `_` or `~`, types one, or sits right against one (a marker between them does not
 * part them). A fine write there can leave the delimiter run cut by a marker, which micromark reads
 * otherwise than the newest view (#299, #265). Only these are read by micromark, so that a
 * keystroke elsewhere costs what it did.
 */
export function atDelimiter(text: string, edits: readonly TextChange[]): boolean {
  const DELIMITER = /[*_~]/;
  return edits.some((edit) => {
    let from = text.lastIndexOf('\n\n', Math.max(0, edit.from - 1));
    from = from < 0 ? 0 : from;
    let to = text.indexOf('\n\n', edit.to);
    to = to < 0 ? text.length : to;
    const paragraph = text.slice(from, to);
    // A marker in the paragraph, or just over its edge (a split's break, a deletion of one).
    const near = text.slice(Math.max(0, edit.from - 100), edit.to + 100);
    if (!paragraph.includes('<!--') && !/<!--(?:split|del)/.test(near)) return false;
    // A list's bullet `*` that the edit deletes is no delimiter (#1961). A `*` that it types is one,
    // whatever it may be once typed, and so is a `*` beside it: a marker written there, or a letter
    // typed in front of it, can let it open or close emphasis (the review of #2066).
    if (DELIMITER.test(edit.insert) || DELIMITER.test(unstarredSlice(text, edit.from, edit.to))) {
      return true;
    }
    const before = text.slice(from, edit.from).replace(/<!--[^]*?-->/g, '');
    const after = text.slice(edit.to, to).replace(/<!--[^]*?-->/g, '');
    return DELIMITER.test(before.slice(-1)) || DELIMITER.test(after.slice(0, 1));
  });
}

/**
 * Whether an edit that types or touches a delimiter run stands right against a pending split or
 * deletion (a block break, a word): deciding it reads the run in another place than the file shows
 * it, which only the replacement of the blocks that hold it keeps alike (#265). Not gated by
 * micromark's reading of the file as written: it reads alike as written, and not after the break
 * is decided.
 */
export function delimiterBesideBreak(text: string, edits: readonly TextChange[]): boolean {
  const DELIMITER = /[*_~]/;
  return edits.some((edit) => {
    const before = text.slice(Math.max(0, edit.from - 400), edit.from);
    const after = text.slice(edit.to, edit.to + 40);
    const beside =
      /<!--(?:split|del) [^>]*-->\s*$/.test(before) || /^\s*<!--(?:split|del) /.test(after);
    if (!beside) return false;
    const around = `${before.replace(/<!--[^]*?-->/g, '').slice(-1)}${after.replace(/<!--[^]*?-->/g, '').slice(0, 1)}`;
    // A list's bullet `*` that the edit writes at a line's start, before its space, is no delimiter
    // either (a sublist's marker typed in a new item, #2378's review).
    const head = before.replace(/<!--[^]*?-->/g, '');
    const atLineStart = /(?:^|\n)[ \t>]*$/.test(head);
    const inserted = (atLineStart ? edit.insert.replace(/^\*(?=[ \t])/, '') : edit.insert).replace(
      /(\n[ \t>]*)\*(?=[ \t])/g,
      '$1',
    );
    // A list's bullet `*` that the edit deletes is no delimiter (#1961); one beside it is (see
    // `atDelimiter`).
    return (
      DELIMITER.test(inserted) ||
      DELIMITER.test(unstarredSlice(text, edit.from, edit.to)) ||
      DELIMITER.test(around)
    );
  });
}

/** Where each change of `changes` ends up in the text they make: the stretch they touch there. */
function changedStretch(
  changes: readonly TextChange[],
  limit: number,
): { from: number; to: number } | undefined {
  let delta = 0;
  let from = Infinity;
  let to = -Infinity;
  for (const change of changes.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    // (the ledger is no text of the file's body, nor is a ledger written after the body's last
    // text with the blank line before it)
    const lead = ledgerLead(change);
    if (change.from + delta < limit && !(lead >= 0 && change.from + delta + lead >= limit)) {
      from = Math.min(from, change.from + delta);
      to = Math.max(to, change.from + delta + change.insert.length);
    }
    delta += change.insert.length - (change.to - change.from);
  }
  return from === Infinity ? undefined : { from, to };
}

/** Where a change writes a ledger with nothing but white space before it: the length of that
 * white space, or -1 where it writes text of the body. */
function ledgerLead(change: TextChange): number {
  const at = change.insert.indexOf('<!-- redlines');
  return at >= 0 && /^\s*$/.test(change.insert.slice(0, at)) ? at : -1;
}

/** Raw HTML that goes on past a blank line: a tag of raw text, a processing instruction, a declaration. */
const RAW_HTML = /<(?:pre|script|style|textarea)\b|<\?|<![A-Za-z[]/i;

/**
 * Whether text above a stretch can leave a block open in it: a fence that isn't plainly one (not
 * at the start of a line, or of the other kind, or not closed), raw HTML, or a comment that
 * isn't closed.
 */
function opensBlock(above: string): boolean {
  const fences = above.match(/^.*(?:`{3,}|~{3,}).*$/gm) ?? [];
  if (fences.length % 2 === 1) return true;
  let kind = '';
  for (const line of fences) {
    const plain = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!plain) return true;
    if (kind && kind !== plain[1]![0]) return true;
    kind = plain[1]![0]!;
  }
  return RAW_HTML.test(above) || above.split('<!--').length !== above.split('-->').length;
}

/**
 * The paragraphs the changes are in, between blank lines, of `body` (the file without its ledger),
 * where reading them alone reads them as the file does: no fence or raw HTML open above or in them,
 * no mark across their edges, no CRLF; undefined where it is not so.
 */
/** A list item's first line: a bullet or a number, then a space, a tab or the line's end. */
const ITEM_START = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\r?\n|$)/;

/** Whether the paragraph at `at` is part of a list or a container: indented, or an item's line. */
function listy(text: string, at: number): boolean {
  return text[at] === ' ' || text[at] === '\t' || ITEM_START.test(text.slice(at, at + 12));
}

/**
 * Where the stretch that starts at `from` is read from, so that it reads alone as it does in the
 * file. A stretch that starts indented is the rest of a container past a blank line in it (an
 * item's text, a nested list, the lines under a footnote): read alone, four spaces or a tab make it
 * indented code, where the markers are text, and even two can end a list a Return began (#2182).
 * Its container's own line is the first line above it that is not indented after a blank line,
 * however far up that is (#2204: three blank lines up at most gave the fifth paragraph of an item
 * no reading, and a write that needed none was widened). Inside a loose list that is the list's
 * first item: a write in one item can end the list, or join it to another, and change how its
 * other items read. The cost is the list's length, not the file's.
 */
function containerStart(text: string, from: number): number {
  for (;;) {
    if (from <= 0) return 0;
    const indented = text[from] === ' ' || text[from] === '\t';
    if (!indented && !ITEM_START.test(text.slice(from, from + 12))) return from;
    // Back over the blank lines above to the end of the paragraph before them, then to its start:
    // each pass moves up, past at least one line that is not blank.
    // (Back over a blank line's spaces too: from inside a blank line that holds its indentation,
    // `blankBefore` finds that blank line itself, which ends at `from`, #2558.)
    let end = from;
    while (end > 0 && (text[end - 1] === '\n' || text[end - 1] === '\r')) end--;
    if (end === from) return from;
    while (end > 0 && /[ \t\r\n]/.test(text[end - 1]!)) end--;
    let above = end > 0 ? (blankBefore(text, end - 1)?.to ?? 0) : 0;
    while (text[above] === '\n' || text[above] === '\r') above++;
    // An item's line goes on up only while the paragraph above is of its list.
    if (!indented && !listy(text, above)) return from;
    if (above >= from) return from;
    from = above;
  }
}

/**
 * Where the stretch that ends at `to` (a blank line, or `limit`) is read to: past the paragraphs
 * under it that are the rest of its container or its list (indented, or an item's line), when the
 * stretch is in one. A write in the stretch can end the container or the list, and those lines then
 * read otherwise than they did, which the stretch alone can't see (#2204: a Return in an item's
 * paragraph wrote a paragraph at the first column, which ended the list, and the next item's
 * paragraphs read as code). The cost is the list's length.
 */
function containerEnd(text: string, from: number, to: number, limit = text.length): number {
  const inList = listy(text, from);
  for (;;) {
    let next = to;
    while (next < limit && (text[next] === '\n' || text[next] === '\r')) next++;
    if (next === to || next >= limit) return to;
    const indented = text[next] === ' ' || text[next] === '\t';
    if (!indented && !(inList && ITEM_START.test(text.slice(next, next + 12)))) return to;
    const after = blankAfter(text, next)?.from;
    const further = after === undefined || after > limit ? limit : after;
    // (Each pass moves down: `blankAfter` from past the line breaks is after them.)
    if (further <= to) return to;
    to = further;
  }
}

function stretchOf(
  body: string,
  parsed: Parsed,
  changes: readonly TextChange[],
  atEnd = false,
): string | undefined {
  // (`atEnd`: a change at the end of the body is one of its last paragraph, not of the ledger.)
  const stretch = changedStretch(changes, body.length + (atEnd ? 1 : 0));
  if (!stretch || stretch.to > body.length || body.length <= 2000 || body.includes('\r')) {
    return undefined;
  }
  const lastBreak = body.lastIndexOf('\n\n', Math.max(0, stretch.from - 1));
  const nextBreak = body.indexOf('\n\n', stretch.to);
  // (an indented stretch is read from its container's own line)
  const from = containerStart(body, lastBreak < 0 ? 0 : lastBreak + 2);
  // (and to the end of its container, past the indented paragraphs under it)
  const to = containerEnd(body, from, nextBreak < 0 ? body.length : nextBreak);
  const here = body.slice(from, to);
  if (opensBlock(body.slice(0, from)) || opensBlock(here)) return undefined;
  // A mark that runs across a blank line is cut in two by the stretch.
  const across = (at: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some((segment) =>
        // (A deletion's opener alone on its line, with the carrier after it, is cut by a stretch
        // that starts at it, in its carrier or right after it: the stretch would leave out the
        // opener, whose HTML block parts the blocks around it, the review of #2612.)
        mark.kind === 'del' && segment.carrier
          ? segment.open.from <= at && segment.carrier.to >= at
          : segment.open.from < at &&
            // (a split is a point, which runs across nothing, and a deletion has no closer: it
            // runs to its opener's end, #2604)
            (segment.close?.to ??
              (mark.kind === 'split' || mark.kind === 'del' ? segment.open.to : Infinity)) > at,
      ),
    );
  if (across(from) || across(to)) return undefined;
  // The definitions outside it go after it, so that its references read as in the whole body (the
  // review of #2162).
  const definitions = definitionsUsed(body, from, to, here);
  if (definitions === undefined) return undefined;
  return definitions === '' ? here : `${here}\n\n${definitions}\n`;
}

/** The HTML that micromark, with GFM, reads `source` as, comments left out, as its tags and the
 * lines of text between them: white space kept, as in code. */
function readTokens(source: string): string[] {
  return (
    micromark(asJudged(source), {
      allowDangerousHtml: true,
      extensions: [gfmAutolinkLiteral(), gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
      htmlExtensions: [
        gfmAutolinkLiteralHtml(),
        gfmStrikethroughHtml(),
        gfmTableHtml(),
        gfmTaskListItemHtml(),
      ],
    })
      .replace(/<!--[^]*?-->/g, '')
      // (a CRLF file's line breaks are its LF file's: a closer's line leaves no CR behind)
      .split(/(<[^>]*>|\r?\n)/)
      .filter((token) => token !== '' && token !== '\n' && token !== '\r\n')
  );
}

/** A file's body, before its ledger. */
function bodyOf(file: string): string {
  const range = parse(file).ledgerRange;
  return range ? file.slice(0, range.from) : file;
}

/** The most marks in a paragraph that are decided in every order, and the most states read; over
 * either the unit is replaced, which is safe (#265). */
const MOST_NEAR_MARKS = 4;
const MOST_STATES = 100;

/**
 * Whether the marks of the paragraphs from `first` to `last` of `file` (four at most) give another
 * text in one order of deciding them than in another, each decision the same: a change that is
 * written with its block breaks as syntax (a deletion of a paragraph, an insertion of one) leaves a
 * blank line behind in some orders and not in others (#1136). Each state is read exactly, not by
 * micromark; the file is cut to the stretch with the ledger after it.
 */
export function ordersDifferNear(file: string, first: number, last: number): boolean {
  const parsed = parse(file);
  const end = parsed.ledgerRange?.from ?? file.length;
  const from = blankBefore(file, Math.max(0, first - 1))?.to ?? 0;
  const after = blankAfter(file, Math.min(last, end))?.from ?? -1;
  const to = after < 0 || after > end ? end : after;
  const ids = [
    ...new Set(
      parsed.marks
        .filter(
          (mark) =>
            mark.kind !== 'cmt' &&
            mark.kind !== 'hl' &&
            mark.segments.some((g) => g.open.from >= from && (g.close?.to ?? g.open.to) <= to),
        )
        .map((mark) => mark.id),
    ),
  ];
  if (ids.length === 0 || ids.length > 4) return false;
  const orders = (list: string[]): string[][] =>
    list.length <= 1
      ? [list]
      : list.flatMap((id, i) =>
          orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [id, ...rest]),
        );
  const every = orders(ids);
  for (let mask = 0; mask < 1 << ids.length; mask++) {
    const results = new Set<string>();
    for (const order of every) {
      let current = file;
      let refused = false;
      for (const id of order) {
        if (!parse(current).marks.some((mark) => mark.id === id)) continue;
        try {
          current = applyChanges(
            current,
            ((mask >> ids.indexOf(id)) & 1 ? accept : reject)(current, id),
          );
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          refused = true;
          break;
        }
      }
      if (!refused) results.add(current);
    }
    if (results.size > 1) return true;
  }
  return false;
}

/**
 * Whether `file`, a write that took in text of another person's format change, reads otherwise than
 * its newest view (micromark) in some order of deciding the marks of the paragraph or paragraphs
 * from `first` to `last`, or has more than four of them, or more states than are read, or a mark
 * that runs out of them (#265). Only that stretch is read in each state, with the ledger after it,
 * so that the cost does not grow with the file. A decision that is refused ends its order.
 */
export function ordersReadOtherwiseNear(file: string, first: number, last: number): boolean {
  return ordersReadNear(file, first, last) !== 'alike';
}

/**
 * How `file` reads in every order of deciding the marks of the paragraphs from `first` to `last`
 * (`ordersReadOtherwiseNear`): `alike` as its newest view in each, `otherwise` in one at least, and
 * `unread` where there are more of them, or of the states, than are read, or a mark runs out of
 * them: a limit of the reading, not a finding.
 */
export function ordersReadNear(
  file: string,
  first: number,
  last: number,
  /** For the tests: the walk over every mark together (`grouped: false`), and its bounds. */
  bounds: { grouped?: boolean; marks?: number; states?: number } = {},
): 'alike' | 'otherwise' | 'unread' {
  const mostMarks = bounds.marks ?? MOST_NEAR_MARKS;
  const mostStates = bounds.states ?? MOST_STATES;
  const parsed = parse(file);
  const end = parsed.ledgerRange?.from ?? file.length;
  // Blank lines in LF and CRLF alike (`blankBefore`, `blankAfter`).
  const startOf = (at: number) => blankBefore(file, Math.max(0, at - 1))?.to ?? 0;
  const endOf = (at: number) => {
    const after = blankAfter(file, Math.min(at, end))?.from;
    return after === undefined || after > end ? end : after;
  };
  let near = startOf(first);
  let from: number;
  let nearEnd = endOf(last);
  let to: number;
  // A mark that runs out of the paragraphs takes the paragraphs it spans in, a few times over; past
  // that the unit is replaced.
  let ids = new Set<string>();
  for (let round = 0; ; round++) {
    // The stretch is read from its container's own line (`containerStart`) to the end of the
    // container's paragraphs under it (`containerEnd`), and only the marks of the paragraphs it
    // started with are decided: the container's other lines are read as they stand, so that a long
    // item adds no marks to decide.
    from = containerStart(file, near);
    to = containerEnd(file, from, nearEnd, end);
    ids = new Set<string>();
    let grown = false;
    for (const mark of parsed.marks) {
      if (mark.kind === 'cmt' || mark.kind === 'hl') continue;
      for (const segment of mark.segments) {
        const stop = segment.close?.to ?? segment.open.to;
        const inside = segment.open.from >= from && stop <= to;
        const touches = segment.open.to > from && segment.open.from < to;
        if (touches && !inside) {
          near = Math.min(near, startOf(segment.open.from));
          nearEnd = Math.max(nearEnd, endOf(stop));
          grown = true;
        } else if (inside && stop > near && segment.open.from < nearEnd) ids.add(mark.id);
      }
    }
    if (!grown) break;
    if (round >= 3) return 'unread';
  }
  // The ledger only: the body after the stretch holds no mark that a decision here could reach.
  const tail = file.slice(end);
  // Marks in blocks that read apart, decided group by group (#2589); else all of them together.
  if (ids.size > 1 && bounds.grouped !== false) {
    const stretch = file.slice(from, to);
    const groups = markGroups(stretch, parse(stretch + tail).marks, ids);
    const grouped = groups && ordersReadGrouped(stretch, tail, groups);
    if (grouped !== undefined) return grouped;
  }
  if (ids.size > mostMarks) return 'unread';
  let over = false;
  const seen = new Set<string>();
  const walk = (stretch: string): boolean => {
    if (seen.has(stretch)) return true;
    seen.add(stretch);
    if (seen.size > mostStates) {
      over = true;
      return false;
    }
    if (readHtml(stretch) !== readHtml(newestView(stretch).text)) return false;
    const current = stretch + tail;
    for (const mark of parse(current).marks) {
      if (!ids.has(mark.id)) continue;
      for (const decide of [accept, reject]) {
        let next: string;
        try {
          next = applyChanges(current, decide(current, mark.id));
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          continue;
        }
        // The ledger changes with a decision; the stretch is what comes before it.
        if (!walk(next.slice(0, parse(next).ledgerRange?.from ?? next.length))) return false;
      }
    }
    return true;
  };
  if (walk(file.slice(from, to))) return 'alike';
  return over ? 'unread' : 'otherwise';
}

/**
 * `ordersReadNear` over `groups` of the marks of `stretch` (`markGroups`), each decided in every
 * order with the others as they stand: a state of one group, with the others as they are, is a
 * state of the whole, and where each block reads apart (`stands`, in every state read) the whole
 * reads as its blocks in every combination of the groups' states, so the groups' states are all
 * there is to read (#2589). Each group is held to the bounds alone. Undefined where a state of a
 * group doesn't read apart: the caller reads every mark together.
 */
function ordersReadGrouped(
  stretch: string,
  tail: string,
  groups: readonly MarkGroup[],
): 'alike' | 'otherwise' | 'unread' | undefined {
  let unread = false;
  for (const group of groups) {
    if (group.ids.size > MOST_NEAR_MARKS) {
      unread = true;
      continue;
    }
    // The text after the group is the same in every one of its states.
    const after = stretch.length - group.to;
    // (some cells of a table: the table's shape as it is, and as its newest view)
    const table = stretch.slice(group.from, group.to);
    const shape = tableShapeOf(table);
    const newestShape = tableShapeOf(newestView(table).text);
    const seen = new Set<string>();
    let over = false;
    let apart = true;
    const walk = (state: string): boolean => {
      if (seen.has(state)) return true;
      seen.add(state);
      if (seen.size > MOST_STATES) {
        over = true;
        return false;
      }
      const block = state.slice(group.from, state.length - after);
      const newest = newestView(block).text;
      // (a decision that changed text outside the group's blocks: a move's other half, a split's
      // break; the groups are then not apart)
      const outside =
        state.slice(0, group.from) !== stretch.slice(0, group.from) ||
        state.slice(state.length - after) !== stretch.slice(group.to);
      if (
        outside ||
        !stands(block) ||
        !stands(newest) ||
        (group.cells && (tableShapeOf(block) !== shape || tableShapeOf(newest) !== newestShape))
      ) {
        apart = false;
        return false;
      }
      if (readHtml(block) !== readHtml(newest)) return false;
      const current = state + tail;
      for (const mark of parse(current).marks) {
        if (!group.ids.has(mark.id)) continue;
        for (const decide of [accept, reject]) {
          let next: string;
          try {
            next = applyChanges(current, decide(current, mark.id));
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            continue;
          }
          if (!walk(next.slice(0, parse(next).ledgerRange?.from ?? next.length))) return false;
        }
      }
      return true;
    };
    if (walk(stretch)) continue;
    if (!apart) return undefined;
    if (over) unread = true;
    else return 'otherwise';
  }
  return unread ? 'unread' : 'alike';
}

/**
 * Whether micromark reads the file the changes make otherwise than its newest view. Only the
 * paragraphs the changes are in are read (`stretchOf`); otherwise, or with `whole`, the whole file,
 * which costs the size of the file: 380 ms for a key in 100 KB.
 */
export function readsOtherMicromark(
  text: string,
  changes: readonly TextChange[],
  whole = false,
): boolean {
  const file = applyChanges(text, changes);
  const parsed = parse(file);
  const ledger = parsed.ledgerRange;
  const read = readHtml;
  const body = ledger ? file.slice(0, ledger.from) : file;
  const here = whole ? undefined : stretchOf(body, parsed, changes);
  const afterRead = here ?? body;
  const afterNewest = here !== undefined ? newestView(here).text : newestView(file).text;
  // Each string is read once, and its reading kept for the comparison below (#2214).
  const afterReadHtml = read(afterRead);
  const afterNewestHtml = read(afterNewest);
  if (afterReadHtml === afterNewestHtml) return false;
  // A paragraph that begins with a marker is raw HTML to micromark, and reads otherwise than its
  // newest view before the change as well (#1092). That is the file's, not the change's: the change
  // reads otherwise only if it is read in the file differently than it is in the newest view.
  const old = parse(text);
  const oldBody = old.ledgerRange ? text.slice(0, old.ledgerRange.from) : text;
  // Text written at the end of the old body is in the body the file has now, and at the limit of
  // the old one: there it is a change of the last paragraph all the same, not one of the ledger,
  // which is left out (#1306: the old text had no stretch then, and a key at the end of a long last
  // paragraph that begins with a marker was taken to read otherwise).
  let delta = 0;
  const written = new Set<TextChange>();
  for (const c of changes.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    if (c.from + delta < body.length) written.add(c);
    delta += c.insert.length - (c.to - c.from);
  }
  const same = changes
    .filter(
      (c) =>
        (c.from < oldBody.length || written.has(c)) &&
        // (a ledger written after the body's last text is no change of its paragraphs)
        !(ledgerLead(c) >= 0 && /^\s*$/.test(text.slice(c.from, oldBody.length))),
    )
    .map((c) => ({ from: c.from, to: c.to, insert: ' '.repeat(c.to - c.from) }));
  const oldHere = here !== undefined ? stretchOf(oldBody, old, same, true) : undefined;
  if (here !== undefined && oldHere === undefined) return true;
  const oldRead = oldHere ?? oldBody;
  const oldNewest = oldHere !== undefined ? newestView(oldHere).text : newestView(text).text;
  const oldReadHtml = read(oldRead);
  const oldNewestHtml = read(oldNewest);
  if (oldReadHtml === oldNewestHtml) return true;
  const alike = (a: string, b: string): [string, string] => {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (
      end < a.length - start &&
      end < b.length - start &&
      a[a.length - 1 - end] === b[b.length - 1 - end]
    ) {
      end++;
    }
    return [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  };
  const [markedA, markedB] = alike(oldReadHtml, afterReadHtml);
  const [viewA, viewB] = alike(oldNewestHtml, afterNewestHtml);
  return markedA !== viewA || markedB !== viewB;
}

/**
 * Whether micromark reads the body of `text` otherwise than its newest view: the file as it stands, with no
 * change in question. A paragraph that begins with a marker is read so before any edit (#1092), which is no
 * cell's doing: only the table blocks are compared by callers that mean cells (`table-settle.ts`).
 */
export function readsOtherAsIs(text: string): boolean {
  const parsed = parse(text);
  const ledger = parsed.ledgerRange;
  const body = ledger ? text.slice(0, ledger.from) : text;
  return micromarkText(body) !== micromarkText(newestView(text).text);
}

/**
 * `readsOtherAsIs` with the line breaks read: a soft line break where the newest view has a space
 * (a marker's line, `4. <!--del x d-->`, made a lazy line of the paragraph above) reads otherwise
 * here, as the oracle of the suites reads it (format §12). Only white space that Markdown never
 * shows (before a line break or a closing tag, blank lines) is left out.
 */
export function readsOtherExactly(text: string): boolean {
  const parsed = parse(text);
  const ledger = parsed.ledgerRange;
  // Without the front matter, which micromark would read as Markdown (one closed by `...` and the
  // line under it as one paragraph), where the format reads the body as a file of its own (§3.8).
  const body = text.slice(bodyStart(text), ledger ? ledger.from : text.length);
  const view = newestView(text).text;
  return exactText(body) !== exactText(view.slice(bodyStart(view)));
}

/** Whether two texts read as the same blocks, whatever white space stands between the tags. */
function sameReading(a: string, b: string): boolean {
  const read = (source: string) => exactText(source).replace(/>\s+</g, '><').trim();
  return read(a) === read(b);
}

function exactText(source: string): string {
  return micromark(asJudged(source), {
    allowDangerousHtml: true,
    extensions: [gfmStrikethrough(), gfmTable()],
    htmlExtensions: [gfmStrikethroughHtml(), gfmTableHtml()],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+(?=<\/|\n|<br \/>)/g, '')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}

/** Whether micromark reads `a` and `b` alike, white space between blocks aside (the bodies, no ledger). */
export function readAlike(a: string, b: string): boolean {
  return micromarkText(bodyOf(a)) === micromarkText(bodyOf(b));
}

function micromarkText(source: string): string {
  return micromark(asJudged(source), {
    allowDangerousHtml: true,
    extensions: [gfmAutolinkLiteral(), gfmStrikethrough(), gfmTable(), gfmTaskListItem()],
    htmlExtensions: [
      gfmAutolinkLiteralHtml(),
      gfmStrikethroughHtml(),
      gfmTableHtml(),
      gfmTaskListItemHtml(),
    ],
  })
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();
}
