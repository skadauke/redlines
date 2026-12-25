// What the block keys write (design: block editing, the matrix). Each key is a pure function of the
// state that gives plain edits of the text, which the tracked layer then records through the
// format's trackedEdit or untrackedEdit as typing is recorded, and where the caret and the empty
// paragraph go; or null to decline, so that CodeMirror's own key runs.
//
// A new block always gets a blank line above and below it, whatever the file's habit, so that no
// new block is read into its neighbour. The blocks around it keep their spacing.

import { syntaxTree } from '@codemirror/language';
import {
  type ChangeSet,
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Line,
  type Text,
} from '@codemirror/state';
import { TAKES_IN, type FormatOp, type MarkRange } from '@redlines/format';
import { dialectFacet } from '../dialect.ts';
import { atomsOf, onlyHidden, pastHidden } from '../tracked/decorations.ts';
import {
  authorFacet,
  bodyEnd,
  parsedField,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import type { Unnamed } from '../tracked/intent.ts';
import { heldEditEffect } from '../tracked/ask.ts';
import {
  acceptChoices,
  calloutHead,
  probeAnnotation,
  refusedEditEffect,
  setTrackingEffect,
  trackingField,
} from '../tracked/typing.ts';
import { planCodeReturn } from './code.ts';
import { BLANK } from './hidden.ts';
import { openBlock, type OpenRequest } from './open.ts';
import {
  type Block,
  blockAt,
  holdsMarkersOnly,
  isGapLine,
  listItems,
  neighbours,
  openConstructs,
  treeThrough,
} from './structure.ts';

/** A key's edit: plain changes, where the caret goes, and what it is, for the history. */
export interface KeyEdit {
  /** Plain edits of the text, in the state's offsets. Empty for a key that only moves the caret. */
  changes: ChangeSpec[];
  /** The selection after them, in the offsets of the text they make. */
  selection: EditorSelection;
  userEvent:
    | 'input.break'
    | 'input.break.line'
    | 'input.type'
    | 'input.paste'
    | 'delete.selection'
    | 'delete.backward.block'
    | 'delete.forward.block'
    | 'indent';
  /** Why the key does nothing, for people. */
  refusal?: string;
  /** A block change to make instead of the changes (Tasks 1.16, 1.17). */
  block?: FormatOp;
  /** Where the empty paragraph is after it, if the key opens one or keeps it open. */
  open?: OpenRequest;
  /**
   * Where the caret goes, as a position of the state's text that the edits leave in place: it
   * stays in front of that text however the tracked layer writes the edits. Otherwise the caret
   * goes where the tracked layer puts it, after the text the main edit inserts.
   */
  caretAt?: number;
  /** Where the caret goes, as a position of the text after the edits: for a final write whose
   * caret the key worked out itself (a widened Tab, `caretKeptInLine`). */
  caretExact?: number;
  /** The caret stays right before `caretBefore`, a position of the state's text (⌃O). */
  caretBefore?: number;
  /**
   * The selection's ends, positions of the state's text that the edits leave in place, which stay
   * with their text: the start in front of what an edit writes there, the end behind it.
   */
  range?: { anchor: number; head: number };
  /** The caret goes to the end of the open block's line (`open`), wherever the edits put it. */
  caretInOpen?: boolean;
  /**
   * The caret goes `col` characters into the line `down` lines below the one that holds `at`, a
   * position of the state's text: for a row of a table the key writes, whatever markers the
   * tracked layer puts on the lines between.
   */
  caretOnLine?: { at: number; down: number; col: number };
  /**
   * The caret goes right after the first `text` the edits leave after the start-of-text position
   * `from`: for text a key writes again, as the second half of a code span.
   */
  caretAfterText?: { from: number; text: string };
  /** Joins the step before it in the history, so that the two are one step to undo. */
  join?: boolean;
  /** Joins the newest step whatever its kind and time: the acceptance that Make Edit made first for
   * it (`accepted`), which is one step with the key. */
  joinsNewest?: boolean;
  /** ↓ at the end of code that is never closed: the changes write its closing fence, and the key
   * goes on to open the empty paragraph below it. */
  closeFence?: boolean;
  /** Kept in the record of Returns (Return and Shift-Return are, whatever their user event). */
  record?: boolean;
  /**
   * The changes are what the format wrote for a block change (`trackedFormat`, `untrackedFormat`),
   * markers and all: the tracked layer takes them as they are.
   */
  final?: boolean;
  /** What the format was asked for, recorded beside the changes (tracked/intent.ts). */
  intent?: Unnamed;
  /** The open empty paragraph goes with the caret's move, as an edit of its own. */
  close?: boolean;
  /**
   * The changes only open the empty paragraph, which the file never gets: they go in as they are,
   * past the tracked layer, where the format would mark them.
   */
  plain?: boolean;
  /**
   * Line breaks that open the empty paragraph, put in as they are once the tracked layer has written
   * `changes` (and the ledger, if it adds one): at the end of the body, or in front of what the
   * edits write at `at`, a position of the state's text; the caret and the open block on the line
   * `down` lines into them. For a Return whose mark the format writes only without them: the file
   * never gets them.
   */
  openPlain?: { insert: string; down: number; at?: number };
  /** What the key does instead when the format refuses its changes. */
  fallback?: KeyEdit;
  /**
   * With a `refusal` of a key that Track Changes refuses: what the key does with Track Changes off,
   * which the person is asked to make instead (#1601, `planOrAsk`).
   */
  untracked?: KeyEdit;
  /** Made without tracking, as Make Edit makes `untracked`: the tracked layer lets it through. */
  untrackedAnswer?: boolean;
  /**
   * With a `refusal` that pending changes around the selection are in the way of, or a plan that
   * the tracked layer would refuse or ask about because of them (#1862): the changes that accept
   * them and the question, which the person is asked instead; Make Edit accepts them and makes the
   * key's plan on the text they leave (`again`), as one step (#1601, `planOrAsk`).
   */
  accepted?: {
    changes: ChangeSet;
    title: string;
    again: (state: EditorState) => KeyEdit | null;
  };
  /**
   * Another person's mark is near a plan the tracked layer may refuse for it (Backspace at a file's
   * first item, #1862): `planOrAsk` tries the plan before it is made, and asks to accept that mark
   * first where accepting lets the key be made. Only such plans are tried, which keeps the cost off
   * every other key (the review of #1951).
   */
  othersNear?: boolean;
  /** The changes are written as a replacement of their unit at once: the format accepts a fine
   * form of them that a reader of the file reads otherwise than the newest view. */
  widenFirst?: boolean;
}

/** A key that is taken and does nothing, the caret left where it is. */
export function nothing(state: EditorState): KeyEdit {
  return { changes: [], selection: state.selection, userEvent: 'input.break' };
}

/** A key that only moves the caret. */
export function moveTo(pos: number): KeyEdit {
  return { changes: [], selection: EditorSelection.single(pos), userEvent: 'input.break' };
}

const LIST_MARKER = /([-*+]|\d{1,9}[.)])(?=[ \t]|$)/g;
// The box and the spaces after it, which are the task's text, not its column (`- [ ]  x` is at 2).
const TASK_BOX = /\[[ xX]\][ \t]*/;

/**
 * The syntax of a block's containers as a line after their first has it: a quote's `> `, an
 * item's indentation, up to its text, in the file's own characters (a tab stays a tab).
 */
export function continuation(state: EditorState, block: Block): string {
  const end = block.containers.at(-1)?.prefix.to ?? block.lines.from;
  let text = state.sliceDoc(block.lines.from, end);
  if (block.containers.some((c) => c.task)) text = text.replace(TASK_BOX, '');
  return text.replace(LIST_MARKER, (marker) => ' '.repeat(marker.length));
}

/** The syntax of a blank line in a block's containers: its quote markers, without spaces after. */
export const blankOf = (cont: string) => cont.replace(/[ \t]+$/, '');

/** The start of a block's text, past the hidden markers in front of it. */
export const textStart = (state: EditorState, block: Block) => {
  let pos = pastHidden(state, block.text.from, true);
  // Inside hidden text that goes on past the block's start (an opener right after hidden lines,
  // stepped over with them): past it, within the text.
  atomsOf(state).between(pos, pos, (from, to) => {
    if (from <= pos && to > pos) pos = Math.min(to, block.text.to);
  });
  return Math.max(pos, block.text.from);
};

/** The end of a block's text, before the hidden markers after it. */
export const textEnd = (state: EditorState, block: Block) => {
  let pos = pastHidden(state, block.text.to, false);
  // Inside hidden text that goes on past the block's end (another person's closer, stepped over
  // with the hidden lines after it): in front of it, within the text.
  atomsOf(state).between(pos, pos, (from, to) => {
    if (from < pos && to >= pos) pos = Math.max(from, block.text.from);
  });
  return Math.min(pos, block.text.to);
};

/** The block on the nearest line above `line` that isn't a break, if any. */
function lineAbove(state: EditorState, line: Line): Line | null {
  return line.number > 1 ? state.doc.line(line.number - 1) : null;
}

/** Whether the line after `line` is a blank line (or the end of the document). */
function blankAfter(state: EditorState, line: Line): boolean {
  if (line.number >= state.doc.lines) return true;
  return BLANK.test(state.doc.line(line.number + 1).text);
}

/** Whether the line before `line` is a blank line (or the start of the document). */
function blankBefore(state: EditorState, line: Line): boolean {
  const above = lineAbove(state, line);
  return !above || BLANK.test(above.text);
}

/** A heading's own syntax for a new heading of its level: `## `. */
const atxPrefix = (block: Block) => `${'#'.repeat(block.level ?? 1)} `;

/** A marker of a pending change, at the start of a text. */
const MARKER_START = /^<!--(?:\/[a-z0-9]+|(?:ins|del|sub|split|fmt|hl|cmt) [a-z0-9]+)[ -]/;

/**
 * A line that ends the paragraph above it and that no lazy line can be: a rule of `*` or `_`, an
 * opening fence, an ATX heading, or the start of an HTML block that may interrupt a paragraph:
 * CommonMark's types 1 to 6, a comment among them (`<!--`, `<?`, `<!` and a letter, `<![CDATA[`). A
 * comment's line ends the paragraph, whether it is a person's or one of Redlines' own markers, so
 * the alert keeps the Epic's write above it, never a replacement that takes in the line below and
 * whatever pending change of another person's is on it (#2222's third review).
 */
const ENDS_PARAGRAPH =
  /^ {0,3}(?:([*_])(?:[ \t]*\1){2,}[ \t]*$|`{3,}[^`]*$|~{3,}|#{1,6}(?:[ \t]|$)|<!--|<\?|<![A-Za-z]|<!\[CDATA\[|<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?:[ \t>]|\/>|$))/i;

/**
 * Whether Return at the end of a block writes as at a GitHub alert's first line, `[!NOTE]`, in a
 * quote: a line under it in the same paragraph. That is the marker's line with nothing more, since an
 * alert's marker with its text under it is one paragraph, whose end is the text's (#2070). Right
 * above a block that no lazy line can be (a rule of `*` or `_`, a fence, a heading, an HTML block),
 * the alert's text keeps that write, as before #2070: the empty paragraph's two edits there leave
 * the blank line above the block untracked, where this write asks first (#2222's second review).
 */
function isAlertLine(state: EditorState, block: Block): boolean {
  if (block.containers.at(-1)?.kind !== 'quote') return false;
  const { doc } = state;
  const first = doc.lineAt(block.text.from);
  if (!/^\[!\w+\]$/.test(first.text.slice(block.text.from - block.lines.from))) return false;
  const last = doc.lineAt(block.text.to);
  if (first.number === last.number) return true;
  return last.number < doc.lines && ENDS_PARAGRAPH.test(doc.line(last.number + 1).text);
}

/** Whether `line` is the first line of the block's paragraph and a callout's head that Markdown
 * reads as one paragraph with the text under it: a GitHub alert's marker line (`> [!NOTE]`, a title
 * after it), or a Quarto div's opening fence (`calloutHead`). */
const afterAlertMarker = (state: EditorState, block: Block, line: Line) => {
  if (line.from > block.text.from) return false;
  const quote = calloutHead(state, line.text);
  if (quote === null) return false;
  return quote === '' || block.containers.at(-1)?.kind === 'quote';
};

/**
 * In a Quarto document, whether the line under `line` is a div's closing fence (`:::` alone): the
 * parse reads it as a line of the paragraph above, the div's last, but it closes the div, so the
 * paragraph's text ends at `line`. A key there writes as at the text's end, never on the fence's line
 * (`text⏎x:::` would leave the div open).
 */
function fenceUnder(state: EditorState, line: Line): boolean {
  if (!fenceShape(state, line)) return false;
  const changes = fenceChanges(state, line);
  if (!changes.length) return true;
  // With Track Changes on, the author's own change there is written into as any (another person's
  // is asked about first, `fenceAccept`).
  const me = state.facet(authorFacet)?.handle;
  return !!state.field(trackingField, false) && changes.every((mark) => mark.entry.by === me);
}

/** The list item before `node` among its siblings, past the quote markers between them. */
function itemBeforeIn(node: SyntaxNode | null): SyntaxNode | null {
  let at = node?.prevSibling ?? null;
  while (at && at.name !== 'ListItem') at = at.prevSibling;
  return at;
}

/** Whether another person's mark has a marker in `from`–`to`. */
function othersMarkAt(state: EditorState, from: number, to: number): boolean {
  const parsed = state.field(parsedField, false);
  if (!parsed) return false;
  const me = state.facet(authorFacet)?.handle;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(
        ({ open, close }) =>
          (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
      ),
  );
}

/** Whether the tracked layer writes `edit` so that a mark of another person's is no longer live in
 * the file: taken into the old text of a replacement. */
function takesOthersIn(state: EditorState, edit: KeyEdit): boolean {
  const parsed = state.field(parsedField, false);
  if (!parsed) return false;
  const me = state.facet(authorFacet)?.handle;
  const theirs = parsed.marks.filter((mark) => mark.entry.by !== me).map((mark) => mark.id);
  if (theirs.length === 0) return false;
  const after = state.update({
    changes: edit.changes,
    selection: edit.selection,
    userEvent: edit.userEvent,
  }).state;
  if (after.doc === state.doc) return false;
  const live = new Set(after.field(parsedField).marks.map((mark) => mark.id));
  return theirs.some((id) => !live.has(id));
}

/** Return above a Quarto div's closing fence: an empty paragraph under the text, above the fence. */
function emptyAboveFence(block: Block, line: Line, cont: string): KeyEdit {
  const at = line.to;
  const empty = `\n${blankOf(cont)}\n${cont}`;
  return {
    changes: [{ from: at, insert: empty }],
    selection: EditorSelection.single(at + empty.length),
    userEvent: 'input.break',
    open: { at, assoc: 1, pressedIn: { from: block.lines.from, to: line.to } },
  };
}

/** `fenceUnder`'s shape, whatever pending changes are there. */
function fenceShape(state: EditorState, line: Line): boolean {
  if (state.facet(dialectFacet) !== 'pandoc' || line.number >= state.doc.lines) return false;
  // A fence's own line (a nested div's closing fence over the outer one's) is no text of the div.
  if (/^[ \t>]*:{3,}/.test(line.text)) return false;
  return /^[ \t>]*:{3,}[ \t]*$/.test(state.doc.line(line.number + 1).text);
}

/**
 * The pending changes (not comments) across the line break at the end of `line`, through the fence
 * under it and the line break after it. In one, the div is part of a change (a pasted callout,
 * another person's replacement of it, a paragraph typed after it), and with Track Changes off the
 * key writes as it did before #2189's fence rows, which say why it can't: an empty paragraph filled
 * there would lose the line break in front of the fence. A change that ends at the end of the line
 * (a word deleted there, a selection's) is none of these.
 */
function fenceChanges(state: EditorState, line: Line): MarkRange[] {
  const fence = state.doc.line(line.number + 1);
  return state.field(parsedField).marks.filter((mark) => {
    if (mark.kind === 'cmt' || !mark.segments.length) return false;
    const from = mark.segments[0]!.open.from;
    const last = mark.segments.at(-1)!;
    const to = last.close?.to ?? last.content.to;
    return from <= fence.to + 1 && to > line.to;
  });
}

/**
 * Above a Quarto div's closing fence, with Track Changes on, in another person's pending change
 * (their replacement of the whole callout): a write there would cut their change in two, which then
 * can't be rejected. The person is asked to accept it first, and the key is made on the text that
 * leaves (`again`); where accepting doesn't let it be made, the key writes as before.
 */
function fenceAccept(
  state: EditorState,
  line: Line,
  again: (state: EditorState) => KeyEdit | null,
): KeyEdit | null {
  if (!state.field(trackingField, false) || !fenceShape(state, line)) return null;
  const me = state.facet(authorFacet)?.handle;
  const theirs = new Set(
    fenceChanges(state, line)
      .filter((mark) => mark.entry.by !== me)
      .map((mark) => mark.id),
  );
  if (!theirs.size) return null;
  const at = { from: line.to, to: line.to };
  for (const choice of acceptChoices(state, [at], undefined, (mark) => theirs.has(mark.id))) {
    const after = state.update({
      changes: choice.changes,
      annotations: trackedEditAnnotation.of(true),
    }).state;
    const planned = again(after);
    if (!planned || planned.refusal || !planned.changes.length) continue;
    return {
      changes: [],
      selection: state.selection,
      userEvent: 'input.break',
      accepted: { changes: choice.changes, title: choice.words.title, again },
    };
  }
  return null;
}

/**
 * ⇧↩ at the start of a callout's text, the line under its head (`> [!NOTE]⏎> ‸text`, or a Quarto
 * div's opening fence): an empty paragraph opened under the head and above the text, the caret in
 * it (`> [!NOTE]⏎>⏎> ‸⏎>⏎> text`), with Track Changes off and on. It is in the callout, and no part
 * of the file until something is typed in it. The parse reads the head's line and the text as one
 * paragraph; a backslash after the head, the hard break the rest of a paragraph's lines take,
 * would end the callout and make it a quote (#2018).
 */
function calloutTextStart(state: EditorState, block: Block, line: Line, lead: string): KeyEdit {
  // The line's syntax is the block's first line's (`> `, `  > ` in an item): each container's
  // prefix moves down with it. A lazy line, without the quote's `>`: Return's paragraph break.
  if (lead !== continuation(state, block)) return planReturn(state) ?? nothing(state);
  const marker = state.doc.line(line.number - 1);
  const blank = blankOf(lead);
  // A paragraph of its own under the marker, a blank line on either side of it, written at the end
  // of the marker's line in one insertion, as `returnAtEnd` writes one under code: the typing that
  // fills it is then written as one insertion after the marker (`throughOpenParagraph`).
  const insert = `\n${blank}\n${lead}\n${blank}`;
  return {
    changes: [{ from: marker.to, insert }],
    selection: EditorSelection.single(marker.to + insert.length - blank.length - 1),
    userEvent: 'input.break',
    // The caret is in it: leaving it, up or down, takes it back by the key's own record.
    open: { at: marker.to, assoc: 1, up: 1 },
    caretInOpen: true,
    // With Track Changes on, its line breaks go in as they are, as with it off: the parse reads them
    // inside the marker's paragraph, where the format would write them as a change of it, and the
    // empty paragraph is no change of the file. What is typed in it is written as the author's
    // replacement of the marker's paragraph (`calloutParted` in tracked/typing.ts).
    plain: !!state.field(trackingField, false),
  };
}

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** A list item, read from the syntax tree, with what a new item next to it is written with. */
export interface Item {
  node: SyntaxNode;
  /** The line its marker is on. */
  line: Line;
  /** What is in front of its marker on that line, as a later line of it has it (`> `, spaces). */
  indent: string;
  /** Its marker, `-` or `2.`. */
  marker: string;
  /** The white space after its marker, up to its box or its text. */
  after: string;
  task: boolean;
  /** Its list holds more than one item and is loose. */
  loose: boolean;
}

/** The list items a block is in, innermost first. */
export function itemsAround(state: EditorState, block: Block): Item[] {
  const tree = treeThrough(state, block.lines.to);
  const empty = block.text.from >= block.text.to;
  let node: SyntaxNode | null = empty
    ? tree.resolveInner(block.lines.to, -1)
    : tree.resolveInner(block.text.from, 1);
  const items: Item[] = [];
  const kinds = block.containers.filter((c) => c.kind === 'item').reverse();
  for (; node; node = node.parent) {
    if (node.name !== 'ListItem') continue;
    const mark = node.getChild('ListMark');
    if (!mark) continue;
    const line = state.doc.lineAt(mark.from);
    const rest = line.text.slice(mark.to - line.from);
    const space = /^[ \t]*/.exec(rest)?.[0] ?? '';
    const container = kinds[items.length];
    const list = node.parent;
    items.push({
      node,
      line,
      indent: line.text
        .slice(0, mark.from - line.from)
        .replace(LIST_MARKER, (m) => ' '.repeat(m.length)),
      marker: state.sliceDoc(mark.from, mark.to),
      after: space || ' ',
      // A box whose space is in a pending insertion of the author's (`- [ ]<ins> …`, after ⇧↩ in an
      // empty task with Track Changes on) is no task to the parse, but is one in the newest text, so
      // a new item after it gets a box too (#2065's review).
      task:
        node.getChild('Task') !== null ||
        /^[ \t]+\[[ xX]\][ \t]/.test(rest.replace(/<!--[^]*?-->/g, '')),
      loose: !!container?.loose && listItems(state, list).length > 1,
    });
  }
  return items;
}

/** The marker of a new item after `item`: its bullet, or the next number (or the same, in a list
 * numbered alike throughout, as `1.` all the way down). */
function nextMarker(state: EditorState, item: Item): string {
  const number = /^(\d+)([.)])$/.exec(item.marker);
  if (!number) return item.marker;
  const numbers = listItems(state, item.node.parent).map((other) => {
    const mark = other.getChild('ListMark');
    return mark ? Number.parseInt(state.sliceDoc(mark.from, mark.to), 10) : NaN;
  });
  const n = Number.parseInt(number[1]!, 10);
  const alike = numbers.length > 1 && numbers.every((m) => m === numbers[0]);
  return `${alike ? n : n + 1}${number[2]}`;
}

/** The syntax a new item after `item` starts with, on its own line. */
const newItem = (state: EditorState, item: Item) =>
  `${item.indent}${nextMarker(state, item)}${item.after}${item.task ? '[ ] ' : ''}`;

/** The change that turns line `line`'s text from its start into `target`, leaving what they share. */
export function retype(line: Line, upTo: number, target: string): ChangeSpec {
  const text = line.text.slice(0, upTo - line.from);
  let same = 0;
  while (same < target.length && same < text.length && target[same] === text[same]) same++;
  let end = 0;
  while (
    end < target.length - same &&
    end < text.length - same &&
    target[target.length - 1 - end] === text[text.length - 1 - end]
  ) {
    end++;
  }
  return {
    from: line.from + same,
    to: upTo - end,
    insert: target.slice(same, target.length - end),
  };
}

/** The nearest line above `line` that holds text. */
function textLineAbove(state: EditorState, line: Line): Line | null {
  for (let n = line.number - 1; n >= 1; n--) {
    const above = state.doc.line(n);
    if (!isGapLine(state, above)) return above;
  }
  return null;
}

/** Whether a block of an item is its last one, but for lists nested in it. */
export function lastInItem(state: EditorState, block: Block, item: Item): boolean {
  let child: SyntaxNode | null = treeThrough(state, block.lines.to).resolveInner(
    block.text.from,
    1,
  );
  while (child && child.parent && child.parent.from !== item.node.from) child = child.parent;
  for (let next = child?.nextSibling ?? null; next; next = next.nextSibling) {
    // In a quote, the marks of its later lines are nodes between the blocks.
    if (next.name === 'QuoteMark') continue;
    if (next.name !== 'BulletList' && next.name !== 'OrderedList') return false;
  }
  return true;
}

/**
 * Whether a list's first line, as it stands in the file, starts an item that can interrupt a
 * paragraph: a bullet, or a number 1, with text after it. Quote markers and indentation in front
 * are passed over.
 */
function interruptsParagraph(line: string): boolean {
  const item = /^(?:[ \t]*>)*[ \t]*(?:(\d{1,9})[.)]|[-*+])([ \t]+\S)?/.exec(line);
  if (!item || !item[2]) return false;
  return item[1] === undefined || Number(item[1]) === 1;
}

/**
 * Whether a list whose first line is `line` would be nested under a new item written as `sibling`:
 * its indentation, past the quote markers, reaches the new item's text. A wider marker than the
 * item's (`9.` to `10.`) leaves the list out of it.
 */
function nestsUnder(sibling: string, line: string): boolean {
  const unquoted = (text: string) => text.replace(/^(?:[ \t]*>[ ]?)*/, '');
  const column = /^[ \t]*(?:\d{1,9}[.)]|[-*+])[ \t]*/.exec(unquoted(sibling))?.[0].length ?? 0;
  const indent = /^[ \t]*/.exec(unquoted(line))?.[0].length ?? 0;
  return indent >= column;
}

/**
 * Where `block`, the last text of `item`, has the item's nested list after it with blank lines
 * between: the end of the last of those blank lines. Null where the list follows right under the
 * text, or no list does.
 */
function blankThenList(state: EditorState, block: Block, item: Item): number | null {
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  if (last.number >= doc.lines || !BLANK.test(doc.line(last.number + 1).text)) return null;
  let child: SyntaxNode | null = treeThrough(state, block.lines.to).resolveInner(
    block.text.from,
    1,
  );
  while (child && child.parent && child.parent.from !== item.node.from) child = child.parent;
  let list = child?.nextSibling ?? null;
  while (list && list.name === 'QuoteMark') list = list.nextSibling;
  if (!list || (list.name !== 'BulletList' && list.name !== 'OrderedList')) return null;
  const first = doc.lineAt(list.from);
  if (first.number <= last.number + 1) return null;
  // Only blank lines between the text and the list.
  for (let n = last.number + 1; n < first.number; n++) {
    if (!BLANK.test(doc.line(n).text)) return null;
  }
  return doc.line(first.number - 1).to;
}

/**
 * Whether the caret is in an empty list item that holds a nested list, with Track Changes on: the
 * item that Return at the end of an item's text leaves above the item's nested list (#1814).
 */
export function inEmptyItemOverList(state: EditorState): boolean {
  const { main } = state.selection;
  if (state.selection.ranges.length > 1 || !main.empty) return false;
  if (!state.field(trackingField, false)) return false;
  const block = blockAt(state, main.head);
  const item = block && itemsAround(state, block)[0];
  if (!block || !item || state.doc.lineAt(block.lines.from).number !== item.line.number)
    return false;
  const text = state
    .sliceDoc(block.text.from, block.text.to)
    .replace(/(?:<!--\/[a-z0-9]+-->)+[ \t]*$/, '');
  if (text.trim()) return false;
  return !!(item.node.getChild('BulletList') ?? item.node.getChild('OrderedList'));
}

/**
 * Return again in that empty item, once the Return that made it is taken back: the caret at the
 * end of the item's text, above its nested list (after a blank line or right under it). The empty
 * paragraph opens after the list, in the item's container, as `returnInEmptyItem` opens it with
 * Track Changes off; the file never gets it.
 */
export function openAfterNestedList(state: EditorState): KeyEdit | null {
  const { doc, selection } = state;
  const block = blockAt(state, selection.main.head);
  const item = block && itemsAround(state, block)[0];
  if (!block || !item || !lastInItem(state, block, item)) return null;
  const nested = [
    ...item.node.getChildren('BulletList'),
    ...item.node.getChildren('OrderedList'),
  ].sort((a, b) => b.to - a.to)[0];
  if (!nested || nested.from < block.lines.to) return null;
  // The list's last line of text: in a quote the list's node takes in the `>` line after it.
  let end = doc.lineAt(nested.to);
  while (end.from > nested.from && BLANK.test(end.text)) end = doc.line(end.number - 1);
  const cont = blankOf(item.indent);
  const apart = end.number < doc.lines && !BLANK.test(doc.line(end.number + 1).text);
  const insert = `\n${blankOf(cont)}\n${cont}${apart ? `\n${blankOf(cont)}` : ''}`;
  return {
    changes: [{ from: end.to, insert }],
    selection: EditorSelection.single(end.to + 2 + blankOf(cont).length + cont.length),
    userEvent: 'input.break',
    open: { at: end.to, assoc: 1, down: 2 },
    caretInOpen: true,
    plain: true,
  };
}

/**
 * The pending split whose break stands right above `line`: of the author's own, or another person's.
 * The blank lines between are the split's own (the break of a loose list holds its blank line:
 * `b<split>⏎⏎   - `). Null where the line above is no split's.
 */
function splitAbove(state: EditorState, line: Line): 'own' | 'theirs' | null {
  const { doc } = state;
  let n = line.number - 1;
  while (n > 1 && /^[ \t>]*$/.test(doc.line(n).text)) n--;
  if (n < 1) return null;
  const above = doc.line(n);
  const found = state
    .field(parsedField, false)
    ?.marks.find(
      (mark) => mark.kind === 'split' && mark.segments.some((g) => g.open.to === above.to),
    );
  if (!found) return null;
  return found.entry.by === state.facet(authorFacet)?.handle ? 'own' : 'theirs';
}

/**
 * A bare marker (`-`, `*`, `+`, `1.` or `1)` alone on its line) at the end of an item's text,
 * which the syntax tree reads as a line of that text, though the item's text ends before it and
 * CommonMark reads the line as an empty item of a list of its own: `1. text⏎-`, a bullet under
 * a numbered item, or a number under a bullet, or the other delimiter. The parse (like the
 * rule that an empty item can't interrupt a paragraph) takes it for more of the paragraph, and
 * a Return there would split the item, writing the split right behind the marker (`-<split>`),
 * which reads as text, not as the item (#581). It is the Return in an empty item: the item's
 * line as a block of its own, and the items around it, from the one whose text it is no more of.
 * Null for any other caret.
 */
function bareItemAt(
  state: EditorState,
  block: Block,
  head: number,
): { block: Block; items: Item[] } | null {
  const { doc } = state;
  const line = doc.lineAt(head);
  if (head !== line.to || line.to > block.text.to) return null;
  if (line.number <= doc.lineAt(block.lines.from).number) return null;
  const found = /^((?:[ \t]*>)*[ \t]*)([-+*]|\d{1,9}[.)])$/.exec(line.text);
  if (!found) return null;
  const column = found[1]!.length;
  const items = itemsAround(state, block);
  const text = (item: Item) => item.indent.length + item.marker.length + item.after.length;
  // As far in as the text of the innermost item, the line is more of its paragraph for CommonMark too.
  if (!items[0] || column >= text(items[0])) return null;
  // A line after it indented to its content column is its content: the item is not empty.
  if (line.number < doc.lines) {
    const next = doc.line(line.number + 1).text;
    const lead = /^(?:[ \t]*>)*[ \t]*/.exec(next)![0].length;
    if (next.trim() && lead >= column + found[2]!.length + 1 && /[^ \t>]/.test(next)) return null;
  }
  const outer = items.findIndex((item) => column >= text(item));
  const parents = outer < 0 ? [] : items.slice(outer);
  const bare: Item = {
    node: items[0].node,
    line,
    indent: found[1]!,
    marker: found[2]!,
    after: ' ',
    task: false,
    loose: false,
  };
  const own: Block = {
    ...block,
    lines: { from: line.from, to: line.to },
    text: { from: line.to, to: line.to },
  };
  return { block: own, items: [bare, ...parents] };
}

/** Return in an empty item: up a level, or out of the list at the top. One container per Return. */
/** Why Return is refused in the empty item of another person's pending split. */
const THEIR_SPLIT =
  "Another person's pending change made this item. Accept or reject it before moving it out of its list.";

function returnInEmptyItem(state: EditorState, block: Block, items: Item[], bare = false): KeyEdit {
  const { doc } = state;
  const item = items[0]!;
  const line = doc.lineAt(block.lines.from);
  const nested = bare
    ? null
    : (item.node.getChild('BulletList') ?? item.node.getChild('OrderedList'));
  const parent = items[1];
  if (parent && !nested) {
    // Up one level: the item's syntax as its parent's next item has it.
    const target = `${parent.indent}${nextMarker(state, parent)}${parent.after}${item.task ? '[ ] ' : ''}`;
    // Up to where the markers behind the syntax start, which stay where they are.
    const syntaxEnd =
      line.to - (/(?:(?:<!--\/[a-z0-9]+-->)+[ \t]*)?$/.exec(line.text)?.[0].length ?? 0);
    const change = retype(line, syntaxEnd, target);
    // The item a Return of the author's own made, with Track Changes on: its line is the syntax of
    // that Return's pending split, and the new syntax goes over it as it is, as Tab's does, with no
    // mark. Typed over, the format takes the break with the old marker and writes the new one at
    // the end of the text above (`1. a⏎   - b‸`, Return twice: `b<ins>2. </ins>`, #440). Another
    // person's split is theirs to decide first, as for Tab.
    const split = state.field(trackingField, false) ? splitAbove(state, line) : null;
    if (split === 'theirs') return { ...nothing(state), refusal: THEIR_SPLIT };
    // Over an item of its list that can't interrupt a paragraph (numbered from other than 1, or
    // empty), the first letter typed in the new item puts a blank line between them
    // (`apartFromList`, typed.ts), with Track Changes on only in a replacement of the author's own
    // that holds them both: the list's, at once (#2004).
    const next = line.number < doc.lines ? doc.line(line.number + 1).text : '';
    const child = /^[ \t>]*(?:(\d{1,9})[.)]|[-*+])([ \t]+\S)?/.exec(next);
    const apart =
      child !== null && (child[1] === undefined ? !child[2] : !(child[1] === '1' && child[2]));
    return {
      changes: [change],
      selection: EditorSelection.single(line.from + target.length),
      userEvent: 'input.break',
      ...(split === 'own' ? { final: true, caretAt: syntaxEnd } : {}),
      // (The caret after the new syntax, as far from the end of the list's new text as it was.)
      ...(split === null && apart && state.field(trackingField, false)
        ? { widenFirst: true, caretAt: syntaxEnd }
        : {}),
    };
  }
  // Out of the list: an empty paragraph after it, in the containers around it. With Track Changes
  // on, the format takes a line of a quote's `> ` alone for syntax it won't write: the empty
  // paragraph's line is `>`, which typing fills as well.
  const tracking = state.field(trackingField, false);
  const above = textLineAbove(state, line);
  // The next item, or block, right under it.
  const below = !nested && line.number < doc.lines && !BLANK.test(doc.line(line.number + 1).text);
  // (Between a line of text and the next item the write is a replacement of the list, which holds
  // the quote's `> ` as it is.)
  const cont = tracking && !(below && above) ? blankOf(item.indent) : item.indent;
  const from = above ? above.to : line.from;
  const insert = `${above ? '\n' : ''}${blankOf(cont)}\n${cont}`;
  // At the end of a file with no ledger yet, a Return that writes a mark makes the tracked layer
  // add the ledger, which takes the file's last line break and a blank line in front of it as
  // its own (format §9) when the text ends in one: one more keeps the empty paragraph in the body.
  const ledgerless = tracking && !state.field(parsedField, false)?.ledgerRange;
  const tail = (end: number) =>
    ledgerless && end === doc.length && insert.endsWith('\n') ? '\n' : '';
  // The first line of the file, an empty item's marker alone on it: nothing is in front of it for
  // the format to write a mark around, so the empty item's deletion alone is tracked (the format
  // takes the break after it with it, and a following item's marker), and the empty paragraph's
  // line breaks go in front of it as they are (#248).
  const atFileStart: KeyEdit | null =
    tracking &&
    !nested &&
    line.from === 0 &&
    /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?$/.test(line.text)
      ? {
          changes: [{ from: line.from, to: line.to }],
          selection: EditorSelection.single(line.from),
          userEvent: 'input.break',
          openPlain: { insert: '\n\n', down: 0, at: 0 },
        }
      : null;
  const changes: ChangeSpec[] = [];
  let at: number;
  let caret: number;
  if (nested) {
    // It holds nested items: they go back under the item above, and the empty paragraph opens
    // after them, as taking back the Return that made it and leaving the list would give. A blank
    // line above the empty item stays: the text above had it before the list (#1814), where a list
    // numbered from other than 1 needs it, or it would be more of that text. That is the write that
    // puts the new item right over its list; where Return kept a blank line between them too (a
    // task item over a list numbered from 3, or from 2, an empty sublist, a second paragraph), the
    // blank above is the loose item's own, and it goes with the empty item, or two would stand
    // over the list (review of #1820).
    const blankAbove =
      line.number > 1 &&
      BLANK.test(doc.line(line.number - 1).text) &&
      !(line.number < doc.lines && BLANK.test(doc.line(line.number + 1).text));
    const gone = blankAbove ? line.from - 1 : from;
    // The list's last line of text: in a quote the list's node takes in the `>` line after it.
    let end = doc.lineAt(nested.to);
    while (end.number > line.number + 1 && BLANK.test(end.text)) end = doc.line(end.number - 1);
    const apart = end.number < doc.lines && !BLANK.test(doc.line(end.number + 1).text);
    caret = end.to - (line.to - gone) + insert.length;
    changes.push({ from: gone, to: line.to });
    changes.push({ from: end.to, insert: insert + tail(end.to) });
    at = end.to;
    if (apart) changes.push({ from: end.to + 1, insert: `${blankOf(cont)}\n` });
  } else {
    // The next item, or block, right under it: a blank line between them too, in the same edit.
    // With Track Changes on that is line breaks alone, which the format writes behind text that is
    // no item of the list (the empty first item of a list). Behind an item of the same list it
    // has no fine form for them (the newest view would read one loose list, and the closer in
    // front of the next item would end it for other readers), and replaces the list: the same
    // text as with Track Changes off, so that what is typed in the empty paragraph gives the file
    // that gives (#2004), not one blank line short, where a letter typed was the next item's lazy
    // line.
    changes.push({
      from,
      to: line.to,
      insert: below ? `${insert}\n${blankOf(cont)}` : insert + tail(line.to),
    });
    // The start of the text the change writes, from which the open line is `down` lines on.
    at = below ? line.to : from;
    caret = from + insert.length;
    if (below) {
      // Where the format refuses the fine form outright (a bare marker's line, made only of
      // formatting symbols), the same text as the list's replacement at once.
      const widened: KeyEdit = {
        changes: [...changes],
        selection: EditorSelection.single(caret),
        userEvent: 'input.break',
        open: { at, assoc: 1, up: 1 },
        caretInOpen: true,
        widenFirst: true,
      };
      // On the file's first line, with nothing above to write a mark behind: the empty paragraph
      // right above the next item, and else the empty item's deletion alone (#248).
      const first: KeyEdit = {
        changes: [{ from, to: line.to, insert: insert + tail(line.to) }],
        selection: EditorSelection.single(caret),
        userEvent: 'input.break',
        open: { at: from, assoc: 1, down: lineBreaks(insert) },
        caretInOpen: true,
        ...(atFileStart ? { fallback: atFileStart } : {}),
      };
      return {
        changes,
        selection: EditorSelection.single(caret),
        userEvent: 'input.break',
        open: { at, assoc: 1, up: 1 },
        ...(tracking ? { caretInOpen: true } : {}),
        ...(tracking ? { fallback: above ? widened : first } : {}),
      };
    }
  }
  return {
    changes,
    selection: EditorSelection.single(caret),
    userEvent: 'input.break',
    open: { at, assoc: 1, down: lineBreaks(insert) },
    // In it, wherever the tracked layer puts the caret after the text it writes.
    caretInOpen: true,
    // At the end of the body with Track Changes on, where the format may write the empty item's
    // deletion only with nothing after it: the empty paragraph's line breaks go in as they are,
    // after it.
    ...(tracking && !nested && atBodyEnd(state, line)
      ? {
          fallback: {
            changes: [{ from, to: line.to }],
            selection: EditorSelection.single(from),
            userEvent: 'input.break',
            openPlain: { insert, down: lineBreaks(insert) },
          },
        }
      : atFileStart
        ? { fallback: atFileStart }
        : {}),
  };
}

/**
 * The end of the line above `head`, when `head` is at the start of a line's text after a soft
 * line break inside a paragraph (not a hard one): where Return and Shift-Return act for it.
 */
function softLineStart(state: EditorState, head: number): number | null {
  const block = blockAt(state, head);
  if (!block || block.kind !== 'paragraph') return null;
  const line = state.doc.lineAt(head);
  if (line.from <= block.text.from) return null;
  // At the start of the text or in front of it, in the prefix or the indentation.
  if (head > line.from + (/^[ \t>]*/.exec(line.text)?.[0].length ?? 0)) return null;
  if (hardBreakAt(state, block, head)) return null;
  return state.doc.line(line.number - 1).to;
}

/** Whether only white space follows a line (or a position) in the body, up to the ledger. */
function atBodyEnd(state: EditorState, line: Line | number): boolean {
  const parsed = state.field(parsedField, false);
  const end = (parsed && bodyEnd(parsed)) ?? state.doc.length;
  const at = typeof line === 'number' ? line : line.to;
  return at <= end && !state.sliceDoc(at, end).trim();
}

/** How many line breaks a text holds. */
const lineBreaks = (text: string) => text.split('\n').length - 1;

/** How many list items a line's text is in. */
function itemDepth(state: EditorState, line: Line): number {
  const block = blockAt(state, line.to);
  return block ? itemsAround(state, block).length : 0;
}

/** A line that ends in a hard break: two spaces, or a backslash that no other backslash escapes
 * (`\\` is a backslash, no break, #291). */
const HARD_BREAK_END = /(?:(?<!\\)(?:\\\\)*\\| {2,})$/;

/** Why Return at the start of a nested list's first item, under the text of its item, is refused. */
const NEEDS_BLANK_LINE =
  "A list can't start right under a line of text. Put a blank line above it first.";

/** Why Return at the start of a nested list's first item, under a line that ends in a hard break, is refused. */
const NEEDS_BLANK_AFTER_HARD_BREAK = "A blank line right after a hard line break can't be tracked.";

/**
 * Return at the start of a done task's text with Track Changes on (#2285): a task not done above it,
 * as one insertion at the end of the line above (the item above's last line, the blank line over
 * a tight list, or the line of text over a loose one), the caret staying with the text. Null
 * elsewhere.
 */
function doneTaskAbove(
  state: EditorState,
  item: Item,
  start: number,
  between: string,
): KeyEdit | null {
  const { doc } = state;
  const quotes = (text: string) => (/^[ \t>]*/.exec(text)?.[0].match(/>/g) ?? []).length;
  // A box not done and one space, as Track Changes off writes a new item (`newItem`), whatever
  // spacing the done item has after its box.
  const line = `\n${item.indent}${item.marker}${item.after}[ ] `;
  const n = item.line.number;
  if (n === 1) return null;
  const over = doc.line(n - 1);
  // The list's first item after a blank line in the same container: a tight list's on that blank
  // line, a loose list's with the others (the format puts no closer on the blank line under it).
  const first = BLANK.test(over.text) && n > 2 && quotes(over.text) === quotes(item.line.text);
  if (!item.node.prevSibling && !first) return null;
  // A list in a quote, with the quote's blank line (`>`) over this, its second item or a later
  // one: an insertion at the end of that line puts its opener on it, which the format writes as a
  // replacement of the whole list, taking in another person's marks there, or, under a line of
  // text there (a paragraph, a callout's title), as two tight lists (the review of #2317). The
  // empty item goes in at the end of the item above, with a blank line of the quote's own: the list
  // is as loose as it was, and reads as Track Changes off writes it (which puts no blank line
  // between the new item and this one).
  const itemBefore = (node: typeof item.node | null) => {
    let at = node?.prevSibling ?? null;
    while (at && at.name !== 'ListItem') at = at.prevSibling;
    return at;
  };
  const inQuote = BLANK.test(over.text) && quotes(item.line.text) > 0 && !!itemBefore(item.node);
  if (first && !item.loose && !inQuote) {
    const insert = line;
    return {
      changes: [{ from: over.to, insert }],
      selection: EditorSelection.single(start + insert.length),
      userEvent: 'input.break',
      caretAt: start,
    };
  }
  // Under the item above, or the line of text above a loose list: at the end of the last line with
  // text, with the list's blank line in a loose list.
  let k = n - 1;
  while (k > 1 && BLANK.test(doc.line(k).text)) k--;
  if (BLANK.test(doc.line(k).text)) return null;
  // A pending split on that line, or the line a split made (a Return made there, or here before):
  // the format writes a second break beside it, in a list of `*`, as a replacement of the whole list,
  // which takes in another person's marks after it. The key writes as before there.
  const split = /<!--split [a-z0-9]+-->/;
  if (split.test(doc.line(k).text) || (k > 1 && split.test(doc.line(k - 1).text))) return null;
  if (first && quotes(doc.line(k).text) !== quotes(item.line.text)) return null;
  const at = doc.line(k).to;
  const insert = `${inQuote && !between ? `\n${blankOf(item.indent)}` : between}${line}`;
  return {
    changes: [{ from: at, insert }],
    selection: EditorSelection.single(start + insert.length),
    userEvent: 'input.break',
    caretAt: start,
  };
}

/** Return in a paragraph of a list item. */
/** Whether `item` is the first of its list right under a line of text, which it interrupts (walk
 * seed 54): a line of text above it, not blank, of a container no deeper than the list. */
function underText(state: EditorState, item: Item, depth: number): boolean {
  const above = item.node.prevSibling ? null : lineAbove(state, item.line);
  return !!above && !BLANK.test(above.text) && itemDepth(state, above) < depth;
}

function returnInItem(state: EditorState, block: Block, head: number): KeyEdit | null {
  const items = itemsAround(state, block);
  const item = items[0];
  if (!item) return null;
  // Markers behind an empty item's syntax (the closer of the insertion that holds a Return's break
  // and the new line, `-  <!--/id-->`) are no text of it (#464).
  const inText = state
    .sliceDoc(block.text.from, block.text.to)
    .replace(/(?:<!--\/[a-z0-9]+-->)+[ \t]*$/, '');
  if (block.text.from >= block.text.to || !inText.trim()) {
    return returnInEmptyItem(state, block, items);
  }
  // An item whose text is only the opener of a comment or a highlight whose range starts with the
  // line break after it (the item that Return in front of such an opener made, #1570): its text
  // starts in front of the opener, where text typed goes outside the range (an HTML block, or, after
  // a task item's box, a paragraph). Past the opener, the hidden text of a loose list goes on over
  // the blank line to the next item's bullet, where Return put the caret and the next key typed in
  // front of that bullet.
  const openerOnly =
    (block.kind === 'html' || block.kind === 'paragraph') &&
    /^(?:<!--(?:cmt|hl) [a-z0-9]+(?: [^]*?)?-->)+[ \t]*$/.test(
      state.sliceDoc(block.text.from, block.text.to),
    );
  const start = openerOnly ? block.text.from : textStart(state, block);
  const end = textEnd(state, block);
  const between = item.loose ? `\n${blankOf(item.indent)}` : '';
  const sibling = newItem(state, item);
  const refuse = (refusal: string): KeyEdit => ({ ...nothing(state), refusal });
  const first = state.doc.lineAt(block.lines.from).number === item.line.number;
  // Return over a selection that starts the text of a nested first item, under the text of its
  // item, with Track Changes on: the deletion has gone in first, and the item's own line holds
  // only its syntax and the struck text, with the rest of its text on the line below, where the
  // caret stands. The item is then empty in the newest view, which a break right under the text of
  // the item above would read as an underline: the empty item goes in above it with the blank
  // line, as for a Return at the start of the first item (#395).
  if (
    head <= start &&
    !first &&
    state.field(trackingField, false) &&
    items.length > 1 &&
    state.doc.lineAt(block.lines.from).number === item.line.number + 1 &&
    /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/.test(item.line.text.replace(/<!--[^]*?-->/g, '')) &&
    /<!--del /.test(item.line.text)
  ) {
    const above = item.node.prevSibling ? null : lineAbove(state, item.line);
    if (
      above &&
      !BLANK.test(above.text) &&
      itemDepth(state, above) < items.length &&
      !HARD_BREAK_END.test(above.text)
    ) {
      const joined = `\n${blankOf(item.indent)}\n${item.indent}${item.marker}${item.after}`;
      return {
        changes: [{ from: above.to, insert: joined }],
        selection: EditorSelection.single(head + joined.length),
        userEvent: 'input.break',
        caretAt: head,
        fallback: refuse(NEEDS_BLANK_LINE),
      };
    }
  }
  // An item whose text is only markers (`- <!--del cq29 pw-->`, which the parse reads as an HTML
  // block), with Track Changes off, the caret after them and nothing of the item below: Return at
  // the end of the item's text, the new item after the markers, which stay in the item they are in
  // (#2539). With text of the item below them, as Delete at the text's start leaves it (#292), it is
  // the start of that text. With Track Changes on the format writes the split after them already,
  // and the start's path keeps a task's own writes (#2551's review). Not for a list's first item
  // right under a line of text, nor an item with a list under it, which keep the start's path: the
  // new item after the markers is not what reaches the file there (#2551's review).
  const afterMarkers =
    head >= block.text.to &&
    !state.field(trackingField, false) &&
    holdsMarkersOnly(state, block) &&
    lastInItem(state, block, item) &&
    !item.node.getChild('BulletList') &&
    !item.node.getChild('OrderedList') &&
    !underText(state, item, items.length);
  if (head <= start && first && !afterMarkers) {
    // An empty item above, the caret staying with the text. A task item keeps its own box: the
    // new item's goes in front of it.
    // With Track Changes on, the format takes no marker in front of the box: the empty item above
    // keeps the box as it is, and the item takes a copy of it.
    const box = item.node.getChild('Task');
    const tracking = state.field(trackingField, false);
    // A done task (`- [x] ‸Book the room`) with Track Changes on: the empty item above is a task not
    // done, as with Track Changes off (#2285), written at the end of the line above, so that the
    // done item's line, its box and another person's marks on it stay as they are: as Return at the
    // end of the item above writes it, or, for a list's first item under a line of text, in the one
    // insertion above. Where the item's container has no line above it (a list's first item on the
    // container's first line), the key writes as it does for any task: the new item takes a copy of
    // the box; and where the format refuses the write, too.
    const isDone = !!box && tracking && /^\[[xX]\]/.test(state.sliceDoc(box.from, box.from + 3));
    // A task not done in a list of `*`, under an item, likewise (#2190): there the format writes the
    // item's own new line as a replacement of the whole list, which takes in another person's marks.
    const starred = !!box && tracking && item.marker.startsWith('*') && !!item.node.prevSibling;
    const done = isDone || starred ? doneTaskAbove(state, item, start, between) : null;
    const at = box && !tracking ? box.from : block.text.from;
    const insert = !box
      ? `${between}\n${sibling}`
      : tracking
        ? `${between}\n${item.indent}${item.marker}${item.after}${state.sliceDoc(box.from, block.text.from)}`
        : `[ ] ${between}\n${item.indent}${item.marker}${item.after}`;
    // The first item of a list right under a line of text (it interrupts that paragraph): an empty
    // item can't, so a blank line goes between them, as in front of any block on top of another
    // (walk seed 54). Under an item of another list, as deep or deeper, the format keeps its own
    // rule for a break in front of an item, which this is not the place to change. In the text of
    // an item the blank line would make the item loose, which a change can't write: its closer
    // would stand on the blank line, with Track Changes on the key says so.
    const above = item.node.prevSibling ? null : lineAbove(state, item.line);
    const under = above && !BLANK.test(above.text) && itemDepth(state, above) < items.length;
    // Where the blank line and the new item are one insertion: in the text of an item, and for a
    // bullet `-`, whose empty item reads as the text's underline once the blank line above it is
    // rejected and the item is not (#443). A bullet of `+` or `*` and a number read as text then,
    // which the two insertions below keep.
    // Only under a line of text the format can put a split after: not under front matter, a code
    // fence, a setext underline, a rule or a link reference definition, which keep the old form.
    const aboveBlock = above ? blockAt(state, above.from) : null;
    const textAbove =
      !!above &&
      !!aboveBlock &&
      ['paragraph', 'heading', 'table'].includes(aboveBlock.kind) &&
      !/^[ \t>]*(?:=+|-+|\*{3,}|_{3,})[ \t]*$/.test(above.text) &&
      !/^[ \t>]*\[[^\]]+\]:/.test(above.text);
    // In a quote, a line of the quote's own text right above (a paragraph, a callout's title): the
    // new item and the blank line it needs go in as one insertion at the end of that line, as in the
    // text of an item. Two insertions, or a copy of the box at the item's text, were written as a
    // replacement of the item or the quote, which took in another person's marks in them (#2368).
    const quoteDepth = (text: string) => (/^[ \t>]*/.exec(text)?.[0].match(/>/g) ?? []).length;
    const inQuoteText =
      !!above &&
      tracking &&
      quoteDepth(item.line.text) > 0 &&
      quoteDepth(above.text) === quoteDepth(item.line.text) &&
      !HARD_BREAK_END.test(above.text) &&
      // An item's text that starts with a mark's opener, with no box before it: the write moved
      // the text under the opener to a line of its own, inside that mark (the key's write with
      // Track Changes off does the same); the key writes as before there.
      (!!box || start === block.text.from) &&
      !/^[ \t>]*(?:=+|-+|\*{3,}|_{3,}|`{3,}|~{3,})[ \t]*$/.test(above.text);
    const joinedBreak = items.length > 1 || (item.marker === '-' && textAbove) || inQuoteText;
    if (under && tracking && joinedBreak && HARD_BREAK_END.test(above.text)) {
      // A hard break above: the break typed after its backslash would put a marker right behind it.
      return refuse(NEEDS_BLANK_AFTER_HARD_BREAK);
    }
    if (under && tracking && joinedBreak) {
      // In the text of an item the blank line is one insertion with the new item's line, at the end
      // of the line above: the format writes it as a split whose break is the blank line and the
      // item, which reads alike in every order (a blank line of its own, with the closer of an
      // insertion on it, would be no blank line to a reader that doesn't know the markers; #248).
      // The new item takes the first item's own number: the list starts where it did and reads, by
      // position, as it did with one more item (the next number would put it ahead of `1.`).
      // In a loose list the new item still stands right above the first one, with no blank line
      // between them: the list is as loose as it was, whatever lies between its items (a looseness
      // belongs to the list). A blank line there, after the one that goes over the item, was
      // written as two splits, the second a marker line in column 0, which ended the item above
      // (walk seed 23 of the lists side by side).
      // A task item's box goes with it, as the other forms of the key keep it; a done one's as a box
      // not done.
      const copy = !box ? '' : isDone ? '[ ] ' : state.sliceDoc(box.from, block.text.from);
      const joined = `\n${blankOf(item.indent)}\n${item.indent}${item.marker}${item.after}${copy}`;
      return {
        changes: [{ from: above.to, insert: joined }],
        selection: EditorSelection.single(start + joined.length),
        userEvent: 'input.break',
        caretAt: start,
        fallback: refuse(NEEDS_BLANK_LINE),
      };
    }
    const apart = above && under ? [{ from: above.to, insert: `\n${blankOf(item.indent)}` }] : [];
    const added = apart.reduce((total, change) => total + change.insert.length, 0);
    const edit: KeyEdit = {
      changes: [...apart, { from: at, insert }],
      selection: EditorSelection.single(start + added + insert.length),
      userEvent: 'input.break',
      caretAt: start,
    };
    // A list's first task item whose own text holds another person's pending mark, with no line of
    // text above it in its container to write the new item at the end of: where the tracked layer
    // writes the item's new line as a replacement of the item that takes in their mark (in a list
    // of `*`, whose typed bullet the format reads as an emphasis delimiter, #2393), the key asks to
    // make the edit without tracking, which keeps every mark (#2368). Never to accept their change
    // (#2202): the edit Track Changes off makes is the one asked about. Tried only there: no other
    // key pays for it.
    if (
      !done &&
      tracking &&
      box &&
      !itemBeforeIn(item.node) &&
      othersMarkAt(state, item.line.from, block.lines.to) &&
      takesOthersIn(state, edit)
    ) {
      const untracked = planReturn(state.update({ effects: setTrackingEffect.of(false) }).state);
      return {
        ...nothing(state),
        refusal: TAKES_IN,
        ...(untracked && !untracked.refusal ? { untracked } : {}),
      };
    }
    return done ? { ...done, fallback: edit } : edit;
  }
  // The start of a later paragraph of the item: an empty paragraph above it, in the item, as in
  // any paragraph (Return, and Shift-Return which is Return here, never a new item; #621).
  if (head <= start && !first && block.kind === 'paragraph') {
    // Not on a soft line break (the lines above are another block's, a blank line or a block that
    // takes no text), which Return at the start of the line takes to the end of the line above.
    const over = lineAbove(state, state.doc.lineAt(block.lines.from));
    const prev = neighbours(state, block).prev;
    if ((over && BLANK.test(over.text)) || (prev && prev.kind !== 'html')) {
      return returnAtStart(state, block, start);
    }
  }
  if (head >= end) {
    // A paragraph of the item comes after this one: an empty paragraph in the item, between them.
    if (!lastInItem(state, block, item)) return returnAtEnd(state, block);
    // The item's nested list after a blank line: the new item takes it, as it does a list right
    // under the text, and stands right above it, with the blank line in front of the new item. An
    // empty item ends at a blank line (an item starts with at most one), so a list after a blank
    // line under it would be no child of it: at the top level its items would join the outer list,
    // and deeper they would read as indented code (#1814). With Track Changes on, no mark at the
    // grain of the edit reads so (the blank line stays the text's, and rejecting the new item would
    // leave the list right under the text): the list is replaced whole (format §3.12).
    const at = state.doc.lineAt(block.lines.to).to;
    const insert = `${between}\n${sibling}`;
    const after: KeyEdit = {
      changes: [{ from: at, insert }],
      selection: EditorSelection.single(at + insert.length),
      userEvent: 'input.break',
    };
    const below = blankThenList(state, block, item);
    // A task item's box is text, which the file gets at once: under it, a list that can't
    // interrupt a paragraph (numbered from other than 1, or an empty first item) would be more of
    // that text. The new item goes right under the text, as before #1814: its box keeps it an item
    // across the blank line, and the list after the blank line is its own (review of #1820).
    const boxed =
      below !== null &&
      /\[[ xX]\][ \t]*$/.test(sibling) &&
      !interruptsParagraph(state.doc.lineAt(below + 1).text);
    if (below !== null && !boxed && nestsUnder(sibling, state.doc.lineAt(below + 1).text)) {
      const over = `\n${sibling}`;
      return {
        changes: [{ from: below, insert: over }],
        selection: EditorSelection.single(below + over.length),
        userEvent: 'input.break',
        // Where the format refuses to replace the list (the only item of a list at the top
        // level), the key writes what it wrote before.
        ...(state.field(trackingField, false) ? { widenFirst: true, fallback: after } : {}),
      };
    }
    return after;
  }
  const line = state.doc.lineAt(head);
  // The end of the line, or in front of the hidden markers that end it: the author's own insertion
  // typed there ends in its closer, which the caret stays in front of (#2286).
  const atLineEnd = head === line.to || head === pastHidden(state, line.to, false);
  if (atLineEnd && line.to < block.text.to && fenceShape(state, line)) {
    // Above a Quarto div's closing fence, which the parse reads as a line of the item's text: the
    // end of the div's text. In a list in the div, the new item goes under the line, the fence
    // staying on its own line below it (#2189), never in the new item.
    const accept = fenceAccept(state, line, planReturn);
    if (accept) return accept;
    // A later paragraph of the item, in a div in the item: an empty paragraph in the div.
    if (fenceUnder(state, line) && !first) {
      return emptyAboveFence(block, line, continuation(state, block));
    }
    if (fenceUnder(state, line)) {
      const insert = `${between}\n${sibling}`;
      return {
        changes: [{ from: line.to, insert }],
        selection: EditorSelection.single(line.to + insert.length),
        userEvent: 'input.break',
      };
    }
  }
  if (head === line.to && line.to < block.text.to && !hardBreakAt(state, block, head)) {
    // At a soft line break, the end of a source line inside the item's text: Return at the start
    // of the next line's text, the soft break becoming the new item's line break.
    const next = state.doc.line(line.number + 1);
    const text = next.from + (/^[ \t>]*/.exec(next.text)?.[0].length ?? 0);
    const insert = `${between}\n${sibling}`;
    return {
      changes: [{ from: head, to: text, insert }],
      selection: EditorSelection.single(head + insert.length),
      userEvent: 'input.break',
      // After the new item's syntax, however the format writes the break (a substitution of a
      // lazy line takes its text with it).
      caretAfterText: { from: head, text: insert },
    };
  }
  const hard = hardBreakRunAt(state, block, head);
  if (hard) {
    const insert = `${between}\n${sibling}`;
    return {
      changes: [{ from: hard.from, to: hard.to, insert }],
      selection: EditorSelection.single(hard.from + insert.length),
      userEvent: 'input.break',
      caretAt: hard.to,
    };
  }
  const { caretAfterText, ...change } = splitAt(state, head, `${between}\n${sibling}`);
  return {
    changes: [change],
    selection: EditorSelection.single(change.from + change.insert.length),
    userEvent: 'input.break',
    ...(caretAfterText ? { caretAfterText } : {}),
  };
}

/** Return in the empty paragraph open in a list item: a new item after it, or nothing. */
function returnInOpenItem(state: EditorState, line: Line): KeyEdit {
  const above = textLineAbove(state, line);
  const prev = above && blockAt(state, above.to);
  if (!prev || !above) return nothing(state);
  const items = itemsAround(state, prev);
  const item = items.find((it) => continuationOf(it) === line.text);
  if (!item) return nothing(state);
  // Between two paragraphs of the item: nothing.
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const next = state.doc.line(n);
    if (isGapLine(state, next)) continue;
    const block = blockAt(state, next.from);
    if (block && itemsAround(state, block).some((it) => it.node.from === item.node.from)) {
      return nothing(state);
    }
    break;
  }
  const insert = `${item.loose ? `\n${blankOf(item.indent)}` : ''}\n${newItem(state, item)}`;
  return {
    changes: [{ from: above.to, to: line.to, insert }],
    selection: EditorSelection.single(above.to + insert.length),
    userEvent: 'input.break',
  };
}

/** The syntax of a line after an item's first, as far as `item`, for a block in it. */
function continuationOf(item: Item): string {
  return `${item.indent}${' '.repeat(item.marker.length)}${item.after}`;
}

/** A line of room: it holds only a no-break space entity, which every reader draws as empty. */
export const NBSP_LINE = '&nbsp;';

/**
 * Whether Return is in the open empty paragraph at the top level, where it writes a line of room.
 */
export function inRoomParagraph(state: EditorState): boolean {
  const open = openBlock(state);
  const { main } = state.selection;
  if (
    !open ||
    state.selection.ranges.length > 1 ||
    !main.empty ||
    main.head < open.empty.from ||
    main.head > open.empty.to
  ) {
    return false;
  }
  return state.doc.lineAt(open.empty.from).text === '' && !open.item && !open.line;
}

/** Return in the open empty paragraph. */
function returnInOpen(state: EditorState, head: number): KeyEdit | null {
  const open = openBlock(state);
  if (!open || head < open.empty.from || head > open.empty.to) return null;
  const { doc } = state;
  const line = doc.lineAt(open.empty.from);
  const syntax = line.text;
  // At the top level: nothing (Markdown keeps no second empty paragraph). In a list item: a new
  // item after it, or nothing between two of its paragraphs.
  // (Return again in the empty paragraph at the top level writes a line of room: `keys.ts`.)
  if (!/>[ \t]?$/.test(syntax)) return syntax ? returnInOpenItem(state, line) : nothing(state);
  // In a quote: out of it one level, from the end of the block above, as the empty paragraph opened
  // after it. In the middle of the quote, this parts it.
  const above = lineAbove(state, line);
  const higher = above && lineAbove(state, above);
  if (!above || !higher || !BLANK.test(above.text) || isGapLine(state, higher)) {
    return nothing(state);
  }
  // Under code: the empty paragraph after it, as at the top level, which Markdown keeps no second
  // one of; taking the quote's markers out there would part the quote around the code.
  const before = blockAt(state, higher.from);
  if (before?.kind === 'code' || before?.kind === 'math') return nothing(state);
  const quote = syntax.lastIndexOf('>');
  const cont = syntax.slice(0, quote) + syntax.slice(quote + 1).replace(/^[ \t]/, '');
  // Each line's quote marker taken out on its own, as Backspace over them one at a time would:
  // the format then writes it plain where the quote reads the same, at its end, and as a change
  // where it parts the quote.
  // In a quote in a quote, the blank line above stays the inner quote's, which it ends: taking its
  // marker out too would part the outer quote for the format.
  const lines: (readonly [Line, string])[] = /\S/.test(cont)
    ? [[line, cont]]
    : [
        [above, blankOf(cont)],
        [line, cont],
      ];
  const changes: ChangeSpec[] = [];
  for (const [at, target] of lines) {
    let same = 0;
    while (same < target.length && target[same] === at.text[same]) same++;
    changes.push({ from: at.from + same, to: at.to, insert: target.slice(same) });
  }
  const shrunk = lines.length > 1 ? above.text.length - blankOf(cont).length : 0;
  return {
    changes,
    selection: EditorSelection.single(line.from - shrunk + cont.length),
    userEvent: 'input.break',
    open: { at: line.to, assoc: 1 },
  };
}

/** A rule of `-` (three or more, spaces between allowed), which reads as an underline under text. */
const DASH_RULE = /^ {0,3}-[ \t]*-[ \t]*-[ \t-]*$/;
/** The start of a list item. */
const ITEM_START = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

/**
 * Whether the line right under a quote's last line (`last`) is a rule of `-` or a list item (in a
 * list item, the next item, in a list where no one has a pending mark): the shapes of #2069, where
 * Return's empty paragraph and the blank line below it go in as one insertion.
 */
function gluedBelow(state: EditorState, block: Block, last: Line): boolean {
  if (!block.containers.some((c) => c.kind === 'quote')) return false;
  const { doc } = state;
  if (last.number >= doc.lines) return false;
  const below = doc.line(last.number + 1).text;
  if (DASH_RULE.test(below)) return true;
  if (!ITEM_START.test(below)) return false;
  // Outside an item the one insertion is at the quote's end and rewrites nothing of the list below,
  // so another person's mark there, or on the quote's last line, stays as it is.
  if (!block.containers.some((c) => c.kind === 'item')) return true;
  // The list's lines, up and down to the first line out of it (one neither blank, indented nor an
  // item, or below a blank line, one neither indented nor an item): none of them holds a marker.
  const inList = (text: string) => /^[ \t]/.test(text) || ITEM_START.test(text);
  let from = last.from;
  for (let n = last.number - 1; n >= 1; n--) {
    const line = doc.line(n);
    if (!BLANK.test(line.text) && !inList(line.text)) break;
    from = line.from;
  }
  let to = last.to;
  for (let n = last.number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (
      BLANK.test(line.text)
        ? !inList(n < doc.lines ? doc.line(n + 1).text : '')
        : !inList(line.text)
    )
      break;
    to = line.to;
  }
  return !doc.sliceString(from, to).includes('<!--');
}

/**
 * Return at the end of a block's text: an empty paragraph below it. With `outside` the paragraph
 * is outside the block's quotes (↓ from the end of the document), not one more in them.
 */
export function returnAtEnd(state: EditorState, block: Block, outside = false): KeyEdit {
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  const cont = outside ? '' : continuation(state, block);
  const at = last.to;
  const changes: ChangeSpec[] = [];
  let insert: string;
  if (!outside && isAlertLine(state, block)) {
    // Into the alert's body, on the line under its marker.
    insert = `\n${cont}`;
  } else {
    insert = `\n${blankOf(cont)}\n${cont}`;
  }
  const caret = at + insert.length;
  let merged = false;
  changes.push({ from: at, insert });
  // Right above a line that starts an HTML block (a person's comment, a block tag; not a marker of
  // a pending change, nor the ledger), the empty paragraph needs no blank line under it: that line
  // ends the paragraph typed in it, as Markdown reads it. Written there, the blank line would part
  // the quote from the line below with a change that takes in another person's pending change in
  // the quote (#2417).
  if (
    !(!outside && isAlertLine(state, block)) &&
    !blankAfter(state, last) &&
    !htmlBelow(doc, last)
  ) {
    // The block below is right under this one: the empty paragraph gets a blank line below it too.
    const next = neighbours(state, block).next;
    const below = next ? blankOf(continuation(state, next)) : '';
    // Under code that is one insertion at the end of its closing line (the same text): the
    // format writes it as one break there, where two edits would part a quote or an item. So it is
    // for the shapes where the two edits are refused together, or the blank line goes in untracked,
    // and the letter typed next went into the text above (#2069, #2222's review): a quote's text (an
    // alert's too) right above a rule of `-` or a list item, where, in a list item, no one else has
    // a pending change in the list (there the one insertion is written over the whole list, which
    // would take that change in).
    if ((block.kind === 'code' || gluedBelow(state, block, last)) && last.to < state.doc.length) {
      changes[0] = { from: at, insert: `${insert}\n${below}` };
      merged = true;
    } else changes.push({ from: last.to + 1, insert: `${below}\n` });
  }
  return {
    changes,
    selection: EditorSelection.single(caret),
    userEvent: 'input.break',
    ...(merged ? { caretAfterText: { from: at, text: insert } } : {}),
    open: {
      at,
      assoc: 1,
      // The merged insertion ends on the blank line below the empty one.
      ...(merged ? { up: 1 } : {}),
      pressedIn: { from: block.lines.from, to: block.lines.to },
    },
  };
}

/**
 * Where an empty paragraph opened above a block goes: in front of its own syntax, after its
 * containers' (`> `), or, at the top level, in front of the lines of markers alone right above it
 * (another person's pending change to the block), so that they stay with the block.
 */
function aboveAt(state: EditorState, block: Block): number {
  const { doc } = state;
  const first = doc.lineAt(block.lines.from);
  const own = block.containers.at(-1)?.prefix.to ?? first.from;
  if (block.containers.length) return own;
  let at = first.from;
  for (let n = first.number - 1; n >= 1; n--) {
    const line = doc.line(n);
    if (!isGapLine(state, line)) break;
    if (!BLANK.test(line.text)) at = line.from;
  }
  return at;
}

/** Whether `pos` is inside the text of a pending change (not at its edge). */
function insideMark(state: EditorState, pos: number): boolean {
  const marks = state.field(parsedField, false)?.marks ?? [];
  return marks.some(
    (mark) =>
      mark.kind !== 'cmt' &&
      mark.segments.some((segment) => segment.content.from < pos && pos < segment.content.to),
  );
}

/** Whether the block's own container is a list item in a quote (`> - a⏎>⏎>   b`). */
function listInQuote(block: Block): boolean {
  return (
    block.containers.at(-1)?.kind === 'item' &&
    block.containers.some((container) => container.kind === 'quote')
  );
}

/** Return at the start of a block's text: an empty paragraph above it, the caret staying. */
function returnAtStart(state: EditorState, block: Block, start: number, outside = false): KeyEdit {
  const { doc } = state;
  // Outside the block's quotes and items: the paragraph goes above the whole of the top-level block.
  const at = aboveAt(state, outside ? { ...block, containers: [] } : block);
  const cont = outside ? '' : continuation(state, block);
  const line = doc.lineAt(at);
  const changes: ChangeSpec[] = [];
  const above = lineAbove(state, line);
  if (at === line.from && above && !blankBefore(state, line)) {
    // The block above is right on top of this one: a blank line between it and the new paragraph.
    changes.push({ from: above.to, insert: `\n${blankOf(cont)}` });
  }
  const insert = `\n${blankOf(cont)}\n${cont}`;
  // In a container, where the block above ends one blank line up and this line's syntax is the
  // block's continuation, the text between the end of that block and this one's syntax is the very
  // text inserted (`⏎⏎  `, `⏎>⏎> `): put at that end instead, it writes the same text, as line
  // breaks typed at the end of a block, which the tracked layer writes as they are (format §3.4),
  // a quote's blank lines included, and the open paragraph's line is then out of the file whole.
  // Elsewhere it goes after the syntax, as it is (below).
  const text = line.number > 2 ? doc.line(line.number - 2) : null;
  const end = text && !BLANK.test(text.text) ? text.to : -1;
  // Only where the lines are blank lines the format writes plain: an item's indentation, or the
  // markers of the quote the block is right in. In a list in a quote (`>   `) they are blank lines
  // of the list as well, which the format replaces the item to hold: there they go after the syntax.
  const plainLines = /^[ \t]*$/.test(cont) || /^[ \t]*(?:> ?)+$/.test(cont);
  const atEnd =
    plainLines &&
    at > line.from &&
    changes.length === 0 &&
    end >= 0 &&
    doc.sliceString(end, at) === insert;
  changes.push({ from: atEnd ? end : at, insert });
  return {
    changes,
    selection: EditorSelection.single(start),
    userEvent: 'input.break',
    open: atEnd
      ? { at: end, assoc: 1, pressedIn: { from: start, to: block.lines.to } }
      : { at, assoc: -1, pressedIn: { from: start, to: block.lines.to } },
    caretAt: start,
    // In a container, the lines go in as they are: the file never gets them, and a letter typed
    // then at the block's start is written without them (#2003). As a split of the block's line, the
    // letter's insertion took them into the file.
    // Only where the open line is then container syntax alone, which its take-back removes whole: on
    // a marker's line (`> - > ‸a`, `- > ‸a`) nothing could take them back (#2088's second look).
    // A paragraph's only: a heading's line typed on reads as the heading's (`> ## ‸Apples`).
    // Not in a list in a quote (`> - a⏎>⏎>   ‸b`), where a second Return in the open paragraph
    // would put the first one's lines in the file as they are, untracked; nor inside a pending
    // change (after a line break in another person's insertion, `- <ins>\⏎  ‸app</ins>`), where a
    // letter after them would start a line inside it (#2288's first look).
    ...(!atEnd &&
    !outside &&
    block.kind === 'paragraph' &&
    block.containers.length &&
    !listInQuote(block) &&
    !insideMark(state, at) &&
    changes.length === 1 &&
    BLANK.test(doc.sliceString(line.from, at))
      ? { plain: true }
      : {}),
  };
}

/**
 * An empty paragraph opened above or below the top-level block the caret is in, outside its quotes
 * and its list, with the caret in it: what the command palette's ⌥↩ and ⌘↩ do before a block is
 * written there. Null where the caret is in no block (a blank line, which is where a block is
 * written already), and where nothing may go before or after the block (front matter, the ledger).
 */
export function planOpenAround(state: EditorState, where: 'above' | 'below'): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1) return null;
  const head = selection.main.head;
  let top = syntaxTree(state).topNode.firstChild;
  while (top && top.to < head) top = top.nextSibling;
  if (!top || top.from > head) return null;
  if (top.name === 'FrontMatter' && where === 'above') return null;
  const block = blockAt(state, where === 'above' ? top.from : top.to);
  if (!block) return null;
  if (where === 'below') return returnAtEnd(state, block, true);
  const edit: KeyEdit = {
    ...returnAtStart(state, block, textStart(state, block), true),
    caretInOpen: true,
  };
  delete edit.caretAt;
  return edit;
}

/**
 * The hard line break the caret is on either side of, in a block's text: its syntax (a backslash,
 * or two or more spaces), the line break and the next line's prefix, up to its text.
 */
export function hardBreakAt(
  state: EditorState,
  block: Block,
  head: number,
): { from: number; to: number } | null {
  const { doc } = state;
  const line = doc.lineAt(head);
  const ending = (l: Line) => /(?<!\\)(?:\\\\)*(\\| {2,})$/.exec(l.text);
  const prefixEnd = (l: Line) => l.from + (/^[ \t>]*/.exec(l.text)?.[0].length ?? 0);
  // Before (or inside) the break's syntax, at the end of a line of the block's text.
  if (line.to < block.text.to) {
    const match = ending(line);
    const from = match ? line.to - match[1]!.length : -1;
    if (match && head >= from) return { from, to: prefixEnd(doc.line(line.number + 1)) };
  }
  // At the start of the line after one.
  if (line.from > block.text.from && head <= prefixEnd(line)) {
    const above = doc.line(line.number - 1);
    const match = ending(above);
    if (match) return { from: above.to - match[1]!.length, to: prefixEnd(line) };
  }
  return null;
}

/**
 * The run of hard line breaks the caret is beside (`hardBreakAt`), with the lines of only a
 * backslash before and after it that Shift-Return wrote again (#2338): Return takes them all, as it
 * takes one, so that no backslash is left at a paragraph's end, where it is a literal one.
 */
export function hardBreakRunAt(
  state: EditorState,
  block: Block,
  head: number,
): { from: number; to: number } | null {
  const hard = hardBreakAt(state, block, head);
  if (!hard) return null;
  const { doc } = state;
  const only = (l: Line) => /^[ \t>]*\\$/.test(l.text);
  const prefixEnd = (l: Line) => l.from + (/^[ \t>]*/.exec(l.text)?.[0].length ?? 0);
  let { from, to } = hard;
  // Back: while the break's line holds only it, the break on the line above goes too.
  for (
    let line = doc.lineAt(from);
    only(line) && line.number > 1 && line.from >= block.text.from;
  ) {
    const above = doc.line(line.number - 1);
    const match = /(?<!\\)(?:\\\\)*(\\| {2,})$/.exec(above.text);
    if (!match || above.to <= block.text.from) break;
    from = above.to - match[1]!.length;
    line = above;
  }
  // On: the lines of only a backslash at the caret's side of the run.
  for (let line = doc.lineAt(to); only(line) && line.to < block.text.to;) {
    const next = doc.line(line.number + 1);
    to = prefixEnd(next);
    line = next;
  }
  return { from, to };
}

/** The inline syntax whose delimiters the caret is right inside of, at an edge of its text. */
const EDGED = new Set([
  'Emphasis',
  'StrongEmphasis',
  'Strikethrough',
  'InlineCode',
  'Link',
  'Subscript',
  'Superscript',
  'HtmlElement',
]);

/**
 * A position at the edge of an inline construct's text, right inside its delimiters, moved out of
 * them: a break there goes outside the construct (`**‸bold**` breaks in front of the `**`).
 */
function outsideEdges(state: EditorState, head: number): number {
  const tree = treeThrough(state, head);
  let at = head;
  for (let moved = true; moved;) {
    moved = false;
    for (const side of [-1, 1] as const) {
      for (let node: SyntaxNode | null = tree.resolveInner(at, side); node; node = node.parent) {
        if (!EDGED.has(node.name)) continue;
        const marks = node.getChildren(
          node.name === 'Link'
            ? 'LinkMark'
            : node.name === 'InlineCode'
              ? 'CodeMark'
              : node.name === 'Strikethrough'
                ? 'StrikethroughMark'
                : node.name === 'Subscript'
                  ? 'SubscriptMark'
                  : node.name === 'Superscript'
                    ? 'SuperscriptMark'
                    : node.name === 'HtmlElement'
                      ? 'HtmlTagMark'
                      : 'EmphasisMark',
        );
        const open = marks[0];
        const close = node.name === 'Link' ? marks[1] : marks.at(-1);
        if (open && open.to === at && node.from < at) {
          at = node.from;
          moved = true;
        } else if (close && close !== open && close.from === at && node.to > at) {
          at = node.to;
          moved = true;
        }
        if (moved) break;
      }
      if (moved) break;
    }
  }
  return at;
}

/**
 * The paragraph break `insert` at `head`, in the inline constructs open there: each is closed
 * before the break and opened again after it (a link's destination repeated), and white space at
 * the split goes outside the delimiters, after the break. An atom (an image, an autolink, a tag)
 * the caret is inside of is never parted: the break goes after it.
 */
export function splitAt(
  state: EditorState,
  head: number,
  insert: string,
): { from: number; to: number; insert: string; caretAfterText?: { from: number; text: string } } {
  let at = outsideEdges(state, head);
  let open = openConstructs(state, at);
  const atom = open.find((c) => c.kind === 'atom');
  if (atom) {
    at = atom.to;
    open = openConstructs(state, at);
  }
  if (!open.length) return { from: at, to: at, insert };
  const code = open.find((c) => c.kind === 'code');
  if (code) {
    // A code span is parted as a whole, which Track Changes writes as one change of it: a change
    // inside code would not be read.
    const inner = open.slice(0, open.indexOf(code));
    const closes = [...inner]
      .reverse()
      .map((c) => (c.kind === 'link' ? (c.tail ?? c.close) : c.close));
    const opens = inner.map((c) => c.open);
    const left = state.sliceDoc(code.from + code.open.length, at);
    const right = state.sliceDoc(at, code.to - code.close.length);
    return {
      from: code.from,
      to: code.to,
      insert:
        `${code.open}${left}${code.close}${closes.join('')}${insert}` +
        `${opens.join('')}${code.open}${right}${code.close}`,
      caretAfterText: { from: code.from, text: `${insert}${opens.join('')}${code.open}` },
    };
  }
  const text = state.doc.lineAt(at).text;
  const lineFrom = state.doc.lineAt(at).from;
  let from = at;
  let to = at;
  while (from > lineFrom && /[ \t]/.test(text[from - 1 - lineFrom] ?? '')) from--;
  while (/[ \t]/.test(text[to - lineFrom] ?? '')) to++;
  const closes = [...open]
    .reverse()
    .map((c) => (c.kind === 'link' ? (c.tail ?? c.close) : c.close));
  const opens = open.map((c) => c.open);
  return {
    from,
    to,
    insert: `${closes.join('')}${insert}${state.sliceDoc(from, to)}${opens.join('')}`,
  };
}

/** Text after a quote's `> ` that would read as a block of its own, not the paragraph's text. */
const BLOCK_START =
  /^(?:[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|#{1,6}(?:[ \t]|$)|```|~~~|<|\||[ \t]*$|=+[ \t]*$|-+[ \t]*$|(?:[*_][ \t]*){3,}$|[ \t])/;

/**
 * What goes in front of a lazy line's text (`next`, whose leading syntax is `syntax` long) to make it
 * the start of a new paragraph in the quote whose continuation is `cont`: the rest of the blank
 * line, a line break and the continuation. Null where the line isn't lazy (it has the quote's `>`),
 * where its syntax isn't the start of the blank line's, or where its text would read as a block.
 */
function lazyStart(next: string, syntax: number, cont: string): string | null {
  const quotes = (text: string) => (text.match(/>/g) ?? []).length;
  const own = next.slice(0, syntax);
  if (quotes(own) >= quotes(cont)) return null;
  const blank = blankOf(cont);
  if (!blank.startsWith(own)) return null;
  if (BLOCK_START.test(next.slice(syntax))) return null;
  return `${blank.slice(own.length)}\n${cont}`;
}

/** Whether the line under `line` starts an HTML block that ends a paragraph (`ENDS_PARAGRAPH`: a
 * person's comment, `<?`, `<!` and a letter, CDATA, a block tag), and is neither a marker of a
 * pending change, which is hidden, nor the ledger's opening line. */
function htmlBelow(doc: Text, line: Line): boolean {
  if (line.number >= doc.lines) return false;
  const next = doc.line(line.number + 1).text;
  const start = next.trimStart();
  return (
    ENDS_PARAGRAPH.test(next) &&
    start.startsWith('<') &&
    !MARKER_START.test(start) &&
    !LEDGER_START.test(start)
  );
}

/** The ledger's opening line, which a reader takes as the ledger with one line break before it
 * (format §5.1, §9.5): no HTML line of the person's. */
const LEDGER_START = /^<!-- redlines(?:\s|$)/;

/** Return in the middle of a block's text: two blocks of its kind, the caret at the second's start. */
function returnInMiddle(state: EditorState, block: Block, head: number): KeyEdit {
  const cont = continuation(state, block);
  const { doc } = state;
  const line = doc.lineAt(head);
  // Either side of a hard line break: the hard break becomes the paragraph break.
  const hard = block.kind === 'paragraph' ? hardBreakRunAt(state, block, head) : null;
  if (hard) {
    const insert = `\n${blankOf(cont)}\n${cont}`;
    return {
      changes: [{ from: hard.from, to: hard.to, insert }],
      selection: EditorSelection.single(hard.from + insert.length),
      userEvent: 'input.break',
      caretAt: hard.to,
    };
  }
  let insert: string;
  if (block.kind === 'heading' && block.setext) {
    const underline = doc.lineAt(block.lines.to);
    const mark = underline.text.slice(cont.length).trim();
    insert = `\n${cont}${mark}\n${blankOf(cont)}\n${cont}`;
  } else if (block.kind === 'heading') {
    insert = `\n${blankOf(cont)}\n${cont}${atxPrefix(block)}`;
  } else if ((head === line.to || onlyHidden(state, head, line.to)) && line.to < block.text.to) {
    // Above a Quarto div's closing fence, the end of the div's text: an empty paragraph under the
    // text, as at the end of any text, above the fence (#2189).
    const accept = fenceAccept(state, line, planReturn);
    if (accept) return accept;
    if (fenceUnder(state, line)) return emptyAboveFence(block, line, cont);
    // At a soft line break, the end of a source line inside the paragraph (text that is deleted and
    // hidden after the caret is no text; walk seed 146): the paragraph break is
    // written there, and the caret goes to the start of the line below, which begins the new
    // paragraph. With Track Changes off the line break already there is one of the two; with it on,
    // both go in front of it, since rejecting a split of one would take the soft line break too.
    const next = doc.line(line.number + 1);
    const syntax = /^[ \t>]*/.exec(next.text)?.[0].length ?? 0;
    // A lazy line, without the quote's `>`, after a blank line of the quote is out of it: the new
    // paragraph's start in the quote goes in front of the lazy text, after the syntax it shares with
    // the blank line, so that the text stays in the quote (#2092). It is one insertion there: nothing
    // is taken out, so another person's mark hidden at the end of the line above stays as it was,
    // with Track Changes off too. A lazy line that would read as a block of its own in the quote (a
    // rule, an underline, a table row, a list item, a heading, a fence, HTML) keeps the write below,
    // and so does a quote in a list item: there the tracked write widens the insertion over the
    // quote's text, and would take in another person's mark hidden at the end of its line.
    const inItem = block.containers.some((c) => c.kind === 'item');
    const lazy = inItem ? null : lazyStart(next.text, syntax, cont);
    if (lazy !== null) {
      const from = next.from + syntax;
      return {
        changes: [{ from, insert: lazy }],
        selection: EditorSelection.single(from + lazy.length),
        userEvent: 'input.break',
        caretAt: from,
      };
    }
    insert = state.field(trackingField, false)
      ? `\n${blankOf(cont)}\n${cont}`
      : `\n${blankOf(cont)}`;
    return {
      changes: [{ from: head, insert }],
      selection: EditorSelection.single(head + insert.length + 1 + syntax),
      userEvent: 'input.break',
      caretAt: next.from + syntax,
    };
  } else {
    insert = `\n${blankOf(cont)}\n${cont}`;
  }
  const { caretAfterText, ...change } = splitAt(state, head, insert);
  return {
    changes: [change],
    selection: EditorSelection.single(change.from + change.insert.length),
    userEvent: 'input.break',
    ...(caretAfterText ? { caretAfterText } : {}),
  };
}

/**
 * Return at the caret: a new block (design: block editing, "The matrix"). A selection is
 * `planSelectionReturn`'s. Null declines: in code, a table, an HTML block and the other blocks
 * that take no text (but for Return in front of one), and on a line that is no block, CodeMirror's
 * key runs, until Task 1.18 binds them.
 */
export function planReturn(state: EditorState): KeyEdit | null {
  return besideTheirs(state, returnPlan(state));
}

function returnPlan(state: EditorState): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1 || !selection.main.empty) return null;
  const head = selection.main.head;
  // At the start of a line after a soft line break: Return at that break, the end of the line above.
  const atLine = softLineStart(state, head);
  if (atLine !== null) {
    return planReturn(state.update({ selection: EditorSelection.cursor(atLine) }).state);
  }
  const inOpen = returnInOpen(state, head);
  if (inOpen) return inOpen;
  const block = blockAt(state, head);
  if (!block) return null;
  // An item whose text starts with the marker of a pending deletion, alone after the item's marker
  // with the rest of the text on the next line (format §3.3), which the parse reads as an HTML
  // block: Return in front of it is Return at the start of the item's text, the empty item above
  // and the pending deletion staying with the text, not an empty paragraph above an HTML block
  // inside the item (#292, walk seed 1326).
  if (block.kind === 'html' && block.containers.at(-1)?.kind === 'item') {
    const item = itemsAround(state, block)[0];
    if (
      item &&
      item.line.number === state.doc.lineAt(block.lines.from).number &&
      holdsMarkersOnly(state, block) &&
      head <= textStart(state, block)
    ) {
      return returnInItem(state, block, head);
    }
  }
  if (block.kind !== 'paragraph' && block.kind !== 'heading') {
    // The very start of front matter: nothing goes before it.
    if (block.kind === 'front-matter' && head === block.text.from) return nothing(state);
    // Before a block that takes no text (a fence, a table, an HTML block): an empty paragraph above
    // it, as Word does above a table at the top of a document.
    // The caret goes into it: typed at the block's start, text would land in the fence or the row.
    // The caret in the indentation of an indented code block's first line is at its start too
    // (walk seed 276 of `REDLINES_FUZZ=300`): a line break there wrote a blank line above the code.
    // So is the caret in the spaces that start the text of indented code indented past its four
    // columns (walk seed 408 of `REDLINES_FUZZ=600`): a line of them alone is no line of the code.
    const lineOfHead = state.doc.lineAt(head);
    const inIndent =
      block.kind === 'code' &&
      lineOfHead.number === state.doc.lineAt(block.lines.from).number &&
      lineOfHead.number === state.doc.lineAt(block.text.from).number &&
      (head < block.text.from
        ? !/\S/.test(state.sliceDoc(lineOfHead.from, block.text.from))
        : !/\S/.test(state.sliceDoc(block.text.from, head)));
    if (
      ['code', 'table', 'html', 'rule'].includes(block.kind) &&
      (head === block.text.from || inIndent)
    ) {
      const above: KeyEdit = { ...returnAtStart(state, block, head), caretInOpen: true };
      delete above.caretAt;
      return above;
    }
    // At the end of an HTML block's last line: an empty paragraph after it. Inside it, a line
    // break in the block (CodeMirror's).
    // The same after a thematic break (typed `---` and Return).
    if (
      (block.kind === 'html' || block.kind === 'rule') &&
      head === state.doc.lineAt(block.lines.to).to
    ) {
      return returnAtEnd(state, block);
    }
    // In code, display math, an HTML block and front matter: a line break in the block, with the
    // line's indentation; the fence's and the closing line's own keys are `planCodeReturn`'s.
    return planCodeReturn(state, block, head);
  }
  if (block.kind === 'paragraph' && block.containers.at(-1)?.kind === 'item') {
    const bare = bareItemAt(state, block, head);
    if (bare) return returnInEmptyItem(state, bare.block, bare.items, true);
    return returnInItem(state, block, head);
  }
  const start = textStart(state, block);
  const end = textEnd(state, block);
  const open = openBlock(state);
  const table = head >= end && head > start ? tableFromRow(state, block, head) : null;
  if (table) return table;
  if (head <= start) {
    // Again at the start of a block whose empty paragraph is open above it: nothing.
    if (open?.pressedIn && open.pressedIn.from <= start && open.empty.to < head) {
      return nothing(state);
    }
    return returnAtStart(state, block, start);
  }
  if (head >= end) {
    // The empty paragraph this block's Return opened is still open below it: into it.
    if (open?.pressedIn && open.empty.from > head && open.pressedIn.to >= head) {
      return moveTo(open.empty.to);
    }
    // Right before a split that ends the line (another person's, or one of yours): the empty
    // paragraph opens after the split's break, at the start of the next block, as it does in front
    // of an opener there; a Return next to the split's marker would be written beside it.
    const next = splitEnds(state, block, end) ? neighbours(state, block).next : null;
    if (next && next.kind !== 'rule') {
      const above: KeyEdit = {
        ...returnAtStart(state, next, textStart(state, next)),
        caretInOpen: true,
        // With Track Changes on, the format would write the line breaks next to the split's break
        // as a split of their own, which no reader sees: they go in as they are, as the empty
        // paragraph is no change of the file. Typing in it is the format's whole-block insertion.
        plain: !!state.field(trackingField, false),
      };
      delete above.caretAt;
      return above;
    }
    const lazy = beforeTheirLazyLine(state, block, end);
    if (lazy) return lazy;
    return returnAtEnd(state, block);
  }
  return returnInMiddle(state, block, head);
}

/**
 * Return at the end of a quote's paragraph whose next line, without the quote's `>`, starts with
 * another person's insertion: the view reads that line as a lazy line of the paragraph (the markers
 * hidden), though the parse of the file reads an HTML block. The new paragraph's start in the
 * quote goes in front of it, as in front of any lazy line (#2092), and their insertion stays theirs,
 * in the quote (#2416). Not in a list item, as there.
 */
function beforeTheirLazyLine(state: EditorState, block: Block, end: number): KeyEdit | null {
  if (block.kind !== 'paragraph') return null;
  if (!block.containers.some((c) => c.kind === 'quote')) return null;
  if (block.containers.some((c) => c.kind === 'item')) return null;
  const { doc } = state;
  const line = doc.lineAt(end);
  if (end !== line.to || line.number >= doc.lines) return null;
  const next = doc.line(line.number + 1);
  if (!/^<!--ins [a-z0-9]+-->\S/.test(next.text)) return null;
  const cont = continuation(state, block);
  const blank = blankOf(cont);
  if (!/^(?:[ \t]*>)+[ \t]*$/.test(blank)) return null;
  // The line break and the new paragraph's start as one change from the end of the text, `\n` to
  // `\n>\n> `: written as the view reads it, the break stays Ada's and the insertion Bo's.
  const insert = `\n${blank}\n${cont}`;
  const edit: KeyEdit = {
    changes: [{ from: end, to: next.from, insert }],
    selection: EditorSelection.single(end + insert.length),
    userEvent: 'input.break',
    caretAt: next.from,
  };
  // Where the format can't write it on its own and would write the quote wide, their insertion in
  // its old text (a quote of two lines and more: #2416's proposal, (b)), Return asks, as before.
  if (state.field(trackingField, false) && foldsTheirs(state, edit)) return null;
  return edit;
}

/** A row of cells typed on a line of its own: pipes round at least one cell. */
const TYPED_ROW = /^\|(?:[^|\n]+\|)+[ \t]*$/;

/**
 * Return at the end of a paragraph that is one row of cells, `| a | b |`, alone at the top level
 * (typed syntax, design: block editing): the table's delimiter row, and a first row to type in,
 * the caret in its first cell. Null elsewhere, where Return opens an empty paragraph.
 */
function tableFromRow(state: EditorState, block: Block, head: number): KeyEdit | null {
  const { doc } = state;
  if (block.kind !== 'paragraph' || block.containers.length > 0) return null;
  const first = doc.lineAt(block.lines.from);
  const last = doc.lineAt(block.lines.to);
  // The markers of the author's own insertion on the line (its closer) are no part of the row.
  const row = first.text.replace(/<!--[^]*?-->/g, '');
  if (first.number !== last.number || head < first.from + row.length) return null;
  if (!TYPED_ROW.test(row) || state.sliceDoc(first.from, head) !== row) return null;
  if (!blankBefore(state, first) || !blankAfter(state, last)) return null;
  const cells = row.replace(/[ \t]+$/, '').split('|').length - 2;
  const delimiter = `|${' --- |'.repeat(cells)}`;
  const body = `|${'  |'.repeat(cells)}`;
  const insert = `\n${delimiter}\n${body}`;
  const tracking = state.field(trackingField, false);
  if (tracking) {
    // With Track Changes on the row must be the author's own pending insertion, and the rows join
    // it as text, with no split and no mark of their own (format §3.7); on any other paragraph
    // Return is an ordinary Return, and Paragraph › Table makes a table.
    const handle = state.facet(authorFacet)?.handle;
    const own = state
      .field(parsedField)
      .marks.some(
        (mark) =>
          mark.kind === 'ins' &&
          mark.entry.by === handle &&
          mark.segments.some(
            (g) =>
              g.close?.from === head &&
              g.content.to === head &&
              /^(?:<!--split [a-z0-9]+-->)?\n*$/.test(state.sliceDoc(g.content.from, first.from)),
          ),
      );
    if (!own) return null;
  }
  return {
    ...(tracking ? { final: true } : {}),
    changes: [{ from: head, insert }],
    selection: EditorSelection.single(head + insert.length),
    userEvent: 'input.break',
    record: false,
    caretOnLine: { at: head, down: 2, col: 2 },
  };
}

/** Whether a split's marker stands between the end of a block's text and the end of its line. */
function splitEnds(state: EditorState, block: Block, end: number): boolean {
  const line = state.doc.lineAt(block.lines.to);
  return end <= line.to && /<!--split [a-z0-9]+-->/.test(state.sliceDoc(end, line.to));
}

/**
 * Return over a selection, as two edits that are one step to undo: the selection deleted as typing
 * deletes it, then, where the key makes a break, a Return at the caret (`then`), which alone is
 * recorded, so that Backspace right after joins the blocks again and leaves the deleted text
 * deleted, as in Word. A selection across blocks deletes the text selected in each and keeps each
 * block's kind: the blocks inside it go whole, and one break stays. A selection of all of one
 * block's text leaves an empty paragraph.
 */
export function planSelectionReturn(
  state: EditorState,
): { deletion: KeyEdit; then: ((state: EditorState) => KeyEdit | null) | null } | null {
  const { selection } = state;
  if (selection.ranges.length > 1 || selection.main.empty) return null;
  const { from, to } = selection.main;
  const first = blockAt(state, from);
  const last = blockAt(state, to);
  if (!first || !last) return null;
  const join = (edit: KeyEdit | null): KeyEdit | null =>
    edit && { ...edit, userEvent: 'delete.selection', join: true, record: true };
  const one = first.lines.from === last.lines.from;
  // All of the text of the blocks from the first to the last, which go whole, their syntax with
  // them, and leave one empty paragraph: of one block, or of blocks outside list items (whose
  // markers would part a list), or of the whole body (select-all).
  const covers = from <= textStart(state, first) && to >= textEnd(state, last);
  const inItem = (block: Block) => block.containers.some((c) => c.kind === 'item');
  const body = !neighbours(state, first).prev && !neighbours(state, last).next;
  if (one || (covers && ((!inItem(first) && !inItem(last)) || body))) {
    const firstLine = state.doc.lineAt(first.lines.from);
    const shared = sharedQuotes(firstLine.text, state.doc.lineAt(last.lines.from).text);
    const start = one ? from : firstLine.from + shared.length;
    const deletion: KeyEdit = {
      changes: [{ from: start, to }],
      selection: EditorSelection.single(start),
      userEvent: 'delete.selection',
    };
    if (covers) {
      // The text goes, and an empty paragraph opens: in its place with Track Changes off; with it
      // on, after the blocks' deletion, which stays: right after it at the end of the body, in
      // front of the block after it elsewhere.
      if (state.field(trackingField, false) && atBodyEnd(state, to)) {
        const cont = one ? continuation(state, first) : shared;
        if (body) {
          // All of the body: in front of the deletion, which a marker alone on its line starts,
          // and text typed after it couldn't follow. Outside any quote, which the deletion takes.
          return {
            deletion: { ...deletion, openPlain: { insert: '\n\n', down: 0, at: firstLine.from } },
            then: null,
          };
        }
        const insert = `\n${blankOf(cont)}\n${cont}`;
        return { deletion: { ...deletion, openPlain: { insert, down: 2 } }, then: null };
      }
      const then = (after: EditorState) =>
        after.field(trackingField, false) ? join(openAfterDeletion(after)) : null;
      const open: OpenRequest = { at: start, assoc: -1 };
      return { deletion: { ...deletion, open }, then };
    }
    return { deletion, then: (after) => join(planReturn(after)) };
  }
  const changes: ChangeSpec[] = [{ from, to: Math.max(from, textEnd(state, first)) }];
  const before = neighbours(state, last).prev;
  if (before && before.lines.from > first.lines.from) {
    // The blocks inside the selection go whole, with the breaks in front of them.
    changes.push({ from: first.lines.to, to: before.lines.to });
  }
  const start = textStart(state, last);
  changes.push({ from: Math.min(start, to), to });
  // The caret after it: in front of the text after the selection, never inside the syntax in front
  // of that text. A selection can end there (⇧⌘→ and ⇧⌥→ at the end of a paragraph select
  // `para[⏎⏎-] item`), and a letter typed after the bullet, the `>` or the `#` would take the block's
  // syntax apart (`-x item`).
  const after = Math.max(to, start);
  // Only the break between two blocks is selected (⇧← at the start of a block's text): nothing goes,
  // and the caret is at the start of the text after it, as after any selection across blocks.
  if (
    changes.every(
      (change) => (change as { from: number; to: number }).from >= (change as { to: number }).to,
    )
  ) {
    return {
      deletion: {
        changes: [],
        selection: EditorSelection.single(after),
        userEvent: 'delete.selection',
      },
      then: null,
    };
  }
  return {
    deletion: {
      changes,
      selection: EditorSelection.single(from),
      userEvent: 'delete.selection',
      // In front of the text after the selection, past the deletion's markers.
      caretAt: after,
    },
    then: null,
  };
}

/** The quote markers two lines start with alike, with the space after the last. */
function sharedQuotes(a: string, b: string): string {
  const quotes = (text: string) => /^(?:[ \t]*>)*[ \t]?/.exec(text)?.[0] ?? '';
  const qa = quotes(a);
  const qb = quotes(b);
  let n = 0;
  while (n < qa.length && n < qb.length && qa[n] === qb[n]) n++;
  return qa.slice(0, n);
}

/**
 * With Track Changes on, the empty paragraph beside a block whose text was all deleted, which the
 * deletion keeps, the caret in it.
 */
function openAfterDeletion(state: EditorState): KeyEdit | null {
  // Return at the start of the block after it, which opens the empty paragraph in front of the
  // deletion's line (in a break, as the format writes it plain), with the caret in it.
  const edit = planReturn(state);
  if (!edit?.open) return edit;
  const rest: KeyEdit = { ...edit, caretInOpen: true };
  delete rest.caretAt;
  return rest;
}

/** The no-break space a line holds until its first character is typed (design: Shift-Return). */
export const EMPTY_LINE_HOLD = '\u00a0';

/**
 * Shift-Return at the end of a paragraph's text: a hard break and an empty line after it, in the
 * block, the caret on it. The line holds a no-break space until the first character is typed (a
 * hard break with nothing after it is a literal backslash, and an empty line in a list would make
 * it loose); like the empty paragraph it is taken back when the caret leaves, and the file never
 * gets it. Null where the text before the caret can't take a hard break (it ends in a backslash or
 * is not text): Return's.
 */
function emptyLineAtEnd(state: EditorState, block: Block, head: number): KeyEdit | null {
  const { doc } = state;
  const line = doc.lineAt(head);
  // At the line's end, or right before only hidden markers that end it (the closer of the insertion
  // the line is in, after an earlier ⇧↩ and a letter with Track Changes on: else Return's new item).
  if (head !== line.to && !onlyHidden(state, head, line.to)) return null;
  if (state.field(viewModeField, false) === 'raw') return null;
  // After a backslash, or a hard break's spaces, the new break would not read as one.
  if (/[\\ \t]$/.test(state.sliceDoc(Math.max(line.from, head - 1), head))) return null;
  const insert = `\\\n${continuation(state, block)}${EMPTY_LINE_HOLD}`;
  return {
    changes: [{ from: head, insert }],
    selection: EditorSelection.single(head + insert.length - 1),
    userEvent: 'input.break.line',
    open: { at: head, assoc: 1, down: 1, line: true },
    caretInOpen: true,
    fallback: planReturn(state) ?? undefined,
  };
}

/**
 * Backspace over the only character of the line after a hard break, at the end of a paragraph's
 * text: the line goes back to the empty line Shift-Return opened, its no-break space in the
 * character's place, since a hard break with nothing after it is a literal backslash. Null
 * elsewhere.
 */
export function lastCharOfLine(state: EditorState, block: Block, head: number): KeyEdit | null {
  const { doc } = state;
  const line = doc.lineAt(head);
  if (block.kind !== 'paragraph' || line.number < 2 || line.from <= block.text.from) return null;
  if (head < textEnd(state, block) || doc.lineAt(block.text.to).number !== line.number) return null;
  const above = doc.line(line.number - 1);
  if (!/(?<!\\)(?:\\\\)*(?:\\| {2,})$/.test(above.text)) return null;
  const char = /(\P{M}\p{M}*)$/u.exec(doc.sliceString(line.from, head))?.[1];
  if (!char || char === EMPTY_LINE_HOLD) return null;
  const from = head - char.length;
  const before = doc.sliceString(line.from, from).replace(/<!--[^]*?-->/g, '');
  if (!/^[ \t>]*$/.test(before)) return null;
  return {
    changes: [{ from, to: head, insert: EMPTY_LINE_HOLD }],
    selection: EditorSelection.single(from),
    userEvent: 'delete.backward.block',
    open: { at: from, assoc: 1, line: true },
    caretInOpen: true,
  };
}

/**
 * Shift-Return in an empty list item, its marker alone on the line (with a space after it or not,
 * and a task's box): a line break in the item, as in an item with text (#2021), `- \⏎  ‸`, a
 * number's `2. \⏎   ‸` and a task's `- [ ] \⏎  ‸`. The marker gets its space first, which keeps the
 * item an item (a bare marker with text right after it is a paragraph, format §3.3) and a task's box
 * a box (`- [ ]\` is the text `[ ]`). The empty line after the break is the one Shift-Return opens
 * at the end of a text (`emptyLineAtEnd`), taken back when the caret leaves it. Return is the key
 * that leaves a list. Null where the caret's line is no empty item.
 */
function emptyItemLine(state: EditorState, block: Block, head: number): KeyEdit | null {
  const { doc } = state;
  const line = doc.lineAt(head);
  if (head !== line.to || state.field(viewModeField, false) === 'raw') return null;
  if (block.containers.at(-1)?.kind !== 'item' && !bareItemAt(state, block, head)) return null;
  const found = /^((?:[ \t]*>)*[ \t]*)([-+*]|\d{1,9}[.)])((?:[ \t]+\[[ xX]\])?)([ \t]*)$/.exec(
    line.text,
  );
  if (!found) return null;
  // The next line at the item's text column: the marker's width and the spaces after it (in a task,
  // the ones in front of the box), one where there are none, or more than four, which CommonMark
  // reads as one space and indented code (#2065's review: `-  \⏎   x`, not `  x`). A tab alone
  // after the marker is written as a tab, as `continuation` writes the lines after it: it goes on to
  // the next tab stop, the item's text column (`-\t\⏎ \tx`, #2119). Spaces and tabs mixed, and a
  // tab in front of a box with no space after it, keep the one space: there the tracked layer can't
  // write a line at the tab's column (#2145's review: `- a⏎  1.  \t` was refused).
  const lead = found[3] ? /^[ \t]*/.exec(found[3])![0] : found[4]!;
  const boxed = found[3] && !found[4];
  const after =
    lead === '\t' && !boxed
      ? lead
      : lead.includes('\t') || lead.length < 1 || lead.length > 4
        ? ' '
        : lead;
  const cont = `${found[1]!}${' '.repeat(found[2]!.length)}${after}`;
  const insert = `${found[4] ? '' : ' '}\\\n${cont}${EMPTY_LINE_HOLD}`;
  return {
    changes: [{ from: head, insert }],
    selection: EditorSelection.single(head + insert.length - 1),
    userEvent: 'input.break.line',
    open: { at: head, assoc: 1, down: 1, line: true },
    caretInOpen: true,
  };
}

const HEADING_ONE_LINE = 'A heading is one line. Press Return to start a new paragraph.';

/** Whether a mark of someone other than the author has a marker in `from`–`to`. */
function othersIn(state: EditorState, from: number, to: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  return !!parsed?.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(
        ({ open, close }) =>
          (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
      ),
  );
}

/**
 * Shift-Return right next to a hard break (`one\\‸⏎two`, `one\\⏎‸two`): one more, a line that holds
 * only a backslash, with the containers' prefix the next line has (format §3.4, #2338). A line of
 * only a backslash in a paragraph's middle is a hard break (micromark: `one<br><br>two`); the caret
 * goes to the start of the text after the breaks, as after the first.
 */
function breakAgain(
  state: EditorState,
  block: Block,
  there: { from: number; to: number },
): KeyEdit {
  // With Track Changes on the paragraph is replaced (format §3.12: a split's marker can't start the
  // line of only a backslash). Another person's change or comment in it would go into the
  // replacement's old text: asked first, to accept it or to make the break without tracking.
  const line = state.doc.lineAt(there.to);
  const lead = state.sliceDoc(line.from, there.to);
  const insert = `\\\n${lead}`;
  const edit: KeyEdit = {
    changes: [{ from: there.to, insert }],
    selection: EditorSelection.single(there.to + insert.length),
    userEvent: 'input.break.line',
  };
  if (
    state.field(trackingField, false) &&
    (othersIn(state, block.lines.from, block.lines.to) || foldsTheirs(state, edit))
  ) {
    // The break and the next line's first letter replaced, the new break in the replacement's new
    // text: their mark stays outside it, as it is (#2478).
    const narrow = breakAgainNarrow(state, there, lead);
    if (narrow) return narrow;
    // Beside a run of breaks (a third Shift-Return), the whole run, from its first break (m1 of
    // #2510's review).
    const run = hardBreakRunAt(state, block, there.to);
    if (run && (run.from !== there.from || run.to !== there.to)) {
      // The new break where the plain edit puts it, at the caret's break, and the caret after it
      // (I3 of #2510's second review).
      const longer = breakAgainNarrow(state, run, lead, there.to);
      if (longer) return longer;
    }
    return {
      ...nothing(state),
      refusal: breakTakesTheirs(state, block.lines.from, block.lines.to),
    };
  }
  return edit;
}

/**
 * Shift-Return again beside another person's mark, with Track Changes on (#2478): the old hard
 * break and the next line's first letter, written again with one more break between them, which
 * the tracked layer writes as a replacement of just those (format §3.4). Null where the next line
 * starts with a marker or an emphasis delimiter, where the letter is in another person's mark, or
 * where that write would take their mark in, refuse, or ask.
 */
function breakAgainNarrow(
  state: EditorState,
  there: { from: number; to: number },
  lead: string,
  /** Where in `there` the new break goes: at its end, or inside a run of breaks. */
  breakAt = there.to,
): KeyEdit | null {
  const line = state.doc.lineAt(there.to);
  const at = there.to;
  // In the new text of the author's own replacement: the new line after the old break's backslash,
  // which the replacement takes in as its text.
  const syntax = state.sliceDoc(there.from, there.from + 1) === '\\' ? there.from + 1 : -1;
  if (syntax !== -1 && inOwnSub(state, there.from, at)) {
    const own: KeyEdit = {
      changes: [{ from: syntax, insert: `\n${lead}\\` }],
      selection: EditorSelection.single(at + lead.length + 2),
      userEvent: 'input.break.line',
    };
    if (madeAsIs(state, own)) return own;
  }
  if (at >= line.to || state.sliceDoc(at, at + 4) === '<!--') return null;
  if (/[*_~`\\[<!]/.test(state.sliceDoc(at, at + 1))) return null;
  // Not where the letter is in another person's mark, its markers or its text: rejecting their
  // insertion would take the author's break with it (#2432's guard; m3 of #2510's review).
  if (othersIn(state, at, at + 1) || inTheirText(state, at)) return null;
  const code = state.doc.sliceString(at, at + 2).codePointAt(0)!;
  const end = at + (code > 0xffff ? 2 : 1);
  const insert = `${state.sliceDoc(there.from, breakAt)}\\\n${lead}`;
  const after = state.sliceDoc(breakAt, end);
  const edit: KeyEdit = {
    changes: [{ from: there.from, to: end, insert: insert + after }],
    selection: EditorSelection.single(there.from + insert.length),
    userEvent: 'input.break.line',
    caretAfterText: { from: there.from, text: insert },
  };
  return madeAsIs(state, edit) ? edit : null;
}

/** Whether the character at `at` is in the text of a mark of someone other than the author. */
function inTheirText(state: EditorState, at: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  return !!parsed?.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(({ open, close }) => !!close && open.to <= at && close.from > at),
  );
}

/** Whether `[from, to)` is in the new text of a replacement of the author's own. */
function inOwnSub(state: EditorState, from: number, to: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  return !!parsed?.marks.some(
    (mark) =>
      mark.kind === 'sub' &&
      mark.entry.by === me &&
      mark.segments.some(({ open, close }) => !!close && open.to <= from && close.from >= to),
  );
}

/** Whether the tracked layer writes `edit` as it is, no refusal, no question, and every pending
 * mark of another person's is still in the file: one probe, not dispatched. */
function madeAsIs(state: EditorState, edit: KeyEdit): boolean {
  const tr = state.update({
    changes: edit.changes,
    selection: edit.selection,
    userEvent: edit.userEvent,
    annotations: probeAnnotation.of(true),
  });
  if (tr.effects.some((effect) => effect.is(refusedEditEffect) || effect.is(heldEditEffect))) {
    return false;
  }
  const me = state.facet(authorFacet)?.handle;
  const theirs = (
    parsed: { marks: readonly { id: string; entry: { by: string } }[] } | undefined,
  ) => parsed?.marks.filter((mark) => mark.entry.by !== me).map((mark) => mark.id) ?? [];
  const before = theirs(state.field(parsedField, false));
  if (before.length === 0) return true;
  const after = new Set(theirs(tr.state.field(parsedField, false)));
  return before.every((id) => after.has(id));
}

/**
 * The words of the question before a line break whose replacement would take another person's mark
 * in (#2408): whose mark, and what it is. A comment or a highlight is no change to accept or
 * reject: made without tracking, it stays as it is (#2432's review).
 */
function breakTakesTheirs(state: EditorState, from: number, to: number): string {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  const theirs =
    parsed?.marks.filter(
      (mark) =>
        mark.entry.by !== me &&
        mark.segments.some(({ open, close }) => open.from < to && (close?.to ?? open.to) > from),
    ) ?? [];
  const people = [...new Set(theirs.map((mark) => mark.entry.by))];
  const name =
    people.length === 1
      ? parsed?.ledger.people.find((person) => person.handle === people[0])?.name
      : undefined;
  const whose =
    people.length > 1 ? "other people's" : name === undefined ? "another person's" : `${name}'s`;
  if (theirs.length > 0 && theirs.every((mark) => mark.kind === 'cmt' || mark.kind === 'hl')) {
    const what = theirs.every((mark) => mark.kind === 'cmt')
      ? theirs.length > 1
        ? 'comments'
        : 'comment'
      : theirs.every((mark) => mark.kind === 'hl')
        ? theirs.length > 1
          ? 'highlights'
          : 'highlight'
        : 'comments and highlights';
    return `This line break would take ${whose} ${what} into your change. Made without Track Changes, the ${what} ${theirs.length > 1 ? 'stay' : 'stays'} as ${theirs.length > 1 ? 'they are' : 'it is'}.`;
  }
  return `This line break would take ${whose} pending changes in this paragraph into yours. Accept or reject them first, or make the break with Track Changes off.`;
}

/**
 * A line break in a paragraph that has a hard break, with Track Changes on (#2408): the tracked
 * layer writes it as a replacement of the paragraph, whose old text would take another person's
 * pending change in it. Where it would, asked first, as Shift-Return again is (`breakAgain`);
 * elsewhere the edit as planned.
 */
function besideTheirs(state: EditorState, edit: KeyEdit | null): KeyEdit | null {
  if (!edit || edit.refusal !== undefined || edit.changes.length === 0) return edit;
  if (!state.field(trackingField, false)) return edit;
  const block = blockAt(state, state.selection.main.head);
  if (!block || block.kind !== 'paragraph') return edit;
  const lines = state.sliceDoc(block.lines.from, block.lines.to);
  if (!/(?<!\\)(?:\\\\)*(?:\\| {2,})\r?\n/.test(lines)) return edit;
  if (!othersIn(state, block.lines.from, block.lines.to) || !foldsTheirs(state, edit)) return edit;
  // The same edit carried on over the next line's first letter, written again: its replacement
  // ends after that letter, before their mark, which stays outside (#2432's review). The caret
  // goes where the edit put it, before the letter.
  const on = toNextLetter(state, edit);
  if (on && !foldsTheirs(state, on)) return on;
  return { ...nothing(state), refusal: breakTakesTheirs(state, block.lines.from, block.lines.to) };
}

/**
 * `edit`, one change that ends at the start of a line or in its containers (`>`, indent), carried
 * on over them and the line's first letter, which it takes out and writes again. Null where the
 * line starts with a marker, or the edit is of another shape.
 */
function toNextLetter(state: EditorState, edit: KeyEdit): KeyEdit | null {
  if (edit.changes.length !== 1) return null;
  const change = edit.changes[0] as { from?: number; to?: number; insert?: unknown };
  if (
    typeof change.from !== 'number' ||
    (change.insert !== undefined && typeof change.insert !== 'string')
  ) {
    return null;
  }
  const from = change.from;
  const to = change.to ?? from;
  const insert = typeof change.insert === 'string' ? change.insert : '';
  const line = state.doc.lineAt(to);
  if (!/^[ \t>]*$/.test(state.sliceDoc(line.from, to))) return null;
  let at = to;
  while (at < line.to && /[ \t>]/.test(state.sliceDoc(at, at + 1))) at++;
  // A marker, or an emphasis delimiter, which the letter after it would be read with (#2432's
  // second review): asked about, as before.
  if (
    at >= line.to ||
    state.sliceDoc(at, at + 4) === '<!--' ||
    /[*_~]/.test(state.sliceDoc(at, at + 1))
  ) {
    return null;
  }
  const code = state.doc.sliceString(at, at + 2).codePointAt(0)!;
  const end = at + (code > 0xffff ? 2 : 1);
  // Never inside another person's pending change: a replacement there would put the break in
  // their change and take their text into its old text (#2432's second review). A comment or a
  // highlight over the break holds Ada's replacement as it holds any text.
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (
    parsed?.marks.some(
      (mark) =>
        mark.entry.by !== me &&
        mark.kind !== 'cmt' &&
        mark.kind !== 'hl' &&
        mark.segments.some(({ open, close }) => open.from < end && (close?.to ?? open.to) > from),
    )
  ) {
    return null;
  }
  // The caret after the edit's own text, whatever the key asked: the letter is written again.
  const rest: KeyEdit = { ...edit };
  delete rest.caretAt;
  delete rest.caretExact;
  delete rest.caretBefore;
  delete rest.caretInOpen;
  delete rest.caretOnLine;
  delete rest.range;
  return {
    ...rest,
    changes: [{ from, to: end, insert: insert + state.sliceDoc(to, end) }],
    caretAfterText: { from, text: insert },
  };
}

/**
 * Whether the tracked layer's write of `edit` takes another person's pending mark into the old text
 * of a replacement (the unit it widens to can reach past the paragraph): a mark of theirs that
 * stands in the text before it and in no place after it.
 */
function foldsTheirs(state: EditorState, edit: KeyEdit): boolean {
  const me = state.facet(authorFacet)?.handle;
  const theirs = (
    parsed: { marks: readonly { id: string; entry: { by: string } }[] } | undefined,
  ) => new Set(parsed?.marks.filter((mark) => mark.entry.by !== me).map((mark) => mark.id) ?? []);
  const before = theirs(state.field(parsedField, false));
  if (before.size === 0) return false;
  const after = theirs(
    state
      .update({ changes: edit.changes, selection: edit.selection, userEvent: edit.userEvent })
      .state.field(parsedField, false),
  );
  return [...before].some((id) => !after.has(id));
}

/**
 * Shift-Return at the caret (design: block editing, "Shift-Return"): in the middle of a block's
 * text a hard line break, a backslash and a line break, the next line at the block's text column;
 * at a soft line break the backslash alone, in front of the line break that is there; at a block's
 * start or end what Return does, in this stage. Refused inside a heading, which is one line. Null
 * declines: in code and front matter CodeMirror's line break.
 */
/** What stands before a list item's text on its first line: containers, its marker, a box. */
const ITEM_LEAD =
  /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])[ \t]+)*?[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;

export function planShiftReturn(state: EditorState): KeyEdit | null {
  return besideTheirs(state, shiftReturnPlan(state));
}

function shiftReturnPlan(state: EditorState): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1 || !selection.main.empty) return null;
  const head = selection.main.head;
  const open = openBlock(state);
  if (open && head >= open.empty.from && head <= open.empty.to) return nothing(state);
  const block = blockAt(state, head);
  if (!block) return null;
  const refuse = (refusal: string): KeyEdit => ({ ...nothing(state), refusal });
  if (block.kind === 'heading') {
    // At its start or end, what Return does; inside it, refused.
    const inside = head > textStart(state, block) && head < textEnd(state, block);
    return inside ? refuse(HEADING_ONE_LINE) : planReturn(state);
  }
  // In front of a block that takes no text, and at an HTML block's end: what Return does.
  // A thematic break is one (walk seed 281 of `REDLINES_FUZZ=300`): CodeMirror's line break
  // wrote a stray blank line in front of it.
  if (['code', 'table', 'html', 'rule'].includes(block.kind) && head === block.text.from) {
    return planReturn(state);
  }
  if (block.kind === 'rule' && head === state.doc.lineAt(block.lines.to).to)
    return planReturn(state);
  if (block.kind !== 'paragraph') {
    return ['html', 'code', 'math', 'front-matter'].includes(block.kind) ? planReturn(state) : null;
  }
  const empty = emptyItemLine(state, block, head);
  if (empty) return empty;
  const start = textStart(state, block);
  const end = textEnd(state, block);
  if (head <= start) {
    // At the start of a list item's text: a line break in the item, as Word makes one (#1568), the
    // bullet on a line of its own and the text under it (`- \⏎  text`, micromark 4.0.2:
    // `<li><br />text</li>`). Return would add an item in front of it, which a line break doesn't.
    const line = state.doc.lineAt(start);
    const lead = state.sliceDoc(line.from, start).replace(/<!--[^]*?-->/g, '');
    // At the start of a callout's text that a marker of a pending change starts, which Markdown
    // reads as a block of its own under the head (`> [!NOTE]⏎> ‸<!--ins k3x9-->Y…`): the empty
    // paragraph under the head, as at the start of its text without the marker (#2018).
    const above = line.number > 1 ? state.doc.line(line.number - 1) : null;
    if (
      above &&
      line.from === block.lines.from &&
      MARKER_START.test(state.sliceDoc(block.text.from, start)) &&
      afterAlertMarker(state, block, above)
    ) {
      return calloutTextStart(state, block, line, state.sliceDoc(line.from, block.text.from));
    }
    if (block.containers.at(-1)?.kind === 'item' && ITEM_LEAD.test(lead) && start < end) {
      const insert = `\\\n${continuation(state, block)}`;
      return {
        changes: [{ from: start, insert }],
        selection: EditorSelection.single(start + insert.length),
        userEvent: 'input.break.line',
      };
    }
    return planReturn(state);
  }
  if (head >= end) {
    // At the end of a callout's head whose text line a marker of a pending change starts
    // (`> [!NOTE]‸⏎> <!--cmt c7q2-->text…`): the marker starts an HTML block, so the head is a
    // paragraph of its own, but the empty paragraph still goes under the head, as at the start of
    // the text (#2018). A backslash after the head would end the callout and make it a quote.
    const line = state.doc.lineAt(head);
    const below = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    const lead = below ? (/^[ \t>]*/.exec(below.text)?.[0] ?? '') : '';
    if (
      below &&
      head === line.to &&
      afterAlertMarker(state, block, line) &&
      MARKER_START.test(below.text.slice(lead.length))
    ) {
      return calloutTextStart(state, block, below, lead);
    }
    return emptyLineAtEnd(state, block, head) ?? planReturn(state);
  }
  const { doc } = state;
  const line = doc.lineAt(head);
  // Right before only hidden text that ends the line (the marker of a pending deletion, `alph‸<del
  // a>⏎`) is the soft break's end as well: the backslash goes behind the marker, in front of the
  // break, where the format writes it as the change that takes the break and the word after it
  // (#248). In front of the marker it would be a line break typed in the middle of the text.
  if ((head === line.to || onlyHidden(state, head, line.to)) && line.to < block.text.to) {
    // At the end of a callout's head with text under it (`> [!NOTE]‸⏎> text`, a title after the
    // marker, a Quarto div's opening fence): the empty paragraph under the head, as at the start of
    // the text. A backslash after the head would end the callout and make it a quote (#2189).
    if (afterAlertMarker(state, block, line)) {
      const below = doc.line(line.number + 1);
      return calloutTextStart(state, block, below, /^[ \t>]*/.exec(below.text)?.[0] ?? '');
    }
    // Above a Quarto div's closing fence: as at the end of the text (#2189).
    const accept = fenceAccept(state, line, planShiftReturn);
    if (accept) return accept;
    if (fenceUnder(state, line)) {
      // After a space, Return's paragraph, as `emptyLineAtEnd` has it, read in front of text a
      // pending deletion hides (a selection's, with Track Changes on), as with it off.
      const before = pastHidden(state, head, false);
      if (/[\\ \t]$/.test(state.sliceDoc(Math.max(line.from, before - 1), before))) {
        return planReturn(state);
      }
      return emptyLineAtEnd(state, block, head) ?? planReturn(state);
    }
    // At a soft line break: the backslash makes it a hard one.
    const brk = line.to;
    const there = hardBreakAt(state, block, brk);
    if (there) return breakAgain(state, block, there);
    const next = doc.line(line.number + 1);
    const lead = /^[ \t>]*/.exec(next.text)?.[0] ?? '';
    // After the hard break and the next line's `>` and indent, at its text, however the format
    // writes the backslash (a line break is never in a marker's payload as it is). In front of
    // them, what was typed or pasted next went in front of the quote's `>` (#1960).
    return {
      changes: [{ from: brk, insert: '\\' }],
      selection: EditorSelection.single(next.from + lead.length + 1),
      userEvent: 'input.break.line',
      caretAfterText: { from: brk, text: `\\\n${lead}` },
    };
  }
  // Right next to a hard break already: another one, on a line of its own (#2338).
  const there = hardBreakAt(state, block, head);
  if (there) return breakAgain(state, block, there);
  // At the start of a line after a soft line break: that break becomes a hard one.
  if (
    line.from > block.text.from &&
    head <= line.from + (/^[ \t>]*/.exec(line.text)?.[0].length ?? 0)
  ) {
    const above = doc.line(line.number - 1);
    const lead = /^[ \t>]*/.exec(line.text)?.[0] ?? '';
    // At the start of a callout's first line of text, the line under its marker: an empty
    // paragraph under the marker, in the callout, not a backslash that would end it (#2018).
    if (afterAlertMarker(state, block, above)) return calloutTextStart(state, block, line, lead);
    // The caret at the line's text, after its `>` and indent, as at the end of the line above.
    return {
      changes: [{ from: above.to, insert: '\\' }],
      selection: EditorSelection.single(line.from + lead.length + 1),
      userEvent: 'input.break.line',
      caretAfterText: { from: above.to, text: `\\\n${lead}` },
    };
  }
  // Never inside an atom or a code span, where a line break reads as a space: after it.
  let at = head;
  const parted = openConstructs(state, head).find((c) => c.kind === 'atom' || c.kind === 'code');
  if (parted) at = parted.to;
  const insert = `\\\n${continuation(state, block)}`;
  return {
    changes: [{ from: at, insert }],
    selection: EditorSelection.single(at + insert.length),
    userEvent: 'input.break.line',
  };
}
