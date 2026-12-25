// The empty paragraph Return opens, and the record of Returns (design: block editing, "The empty
// paragraph" and "Taking a Return back").
//
// Markdown can't hold an empty paragraph, so the one Return opens exists only while the caret is in
// it, or in the block Return was pressed in: type and it is a paragraph, leave it and it goes, and
// the file never gets it. Everything that reads the document for the file reads `textWithoutOpen`,
// the text as if it had been taken back.
//
// The record keeps the last Returns pressed one after the other, each with the exact changes that
// undo it, so that Backspace right after a Return takes it back byte for byte (`takeBack`), and so
// that leaving the empty paragraph takes back the Returns that opened it, outside the history, which
// then drops their steps: ⌘Z after that undoes what came before them. Any other edit ends the record;
// the empty paragraph then goes as an ordinary edit of its own, which ⌘Z brings back.

import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import {
  Annotation,
  type ChangeDesc,
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  type Line,
  Prec,
  StateEffect,
  StateField,
  type Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { EditError, reject, type TextChange } from '@redlines/format';
import type { ViewMode } from '../api.ts';
import { lineChanges } from '../diff.ts';
import { agentCaretFacet } from '../history/caret-facet.ts';
import { agentOf, doneDepth, dropStepsEffect, startsOver } from '../history/index.ts';
import { visibleSelection } from '../tracked/decorations.ts';
import {
  authorFacet,
  parsedField,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import { openBlockFacet, refusedEditEffect, trackingField } from '../tracked/typing.ts';
import { EMPTY_ITEM, MARKER, unsoundEmptyItem, unsoundEmptyLine } from './empty-item.ts';
import { BLANK } from './hidden.ts';
import { blockAt, isGapLine, loose, type Span, treeThrough } from './structure.ts';

/** The empty paragraph, or the empty line, that Return opened, while it is open. */
interface OpenBlock {
  /** Its line, from start to end: empty, or a container's syntax alone (`> `, an item's indent). */
  empty: Span;
  /** The lines of the block Return was pressed in, where the caret may be while it stays open. */
  pressedIn: Span | null;
  /**
   * An empty list item that Markdown can't hold at its level (`empty-item.ts`), open as an empty
   * paragraph is: its line is the item's, marker and all, left out of the file with its line break.
   */
  item?: true;
  /**
   * An empty line Shift-Return opened at a block's end (`shift-line.ts`): a hard break and a line
   * that holds a no-break space, left out of the file with them, as the empty paragraph is. Typing
   * replaces the space.
   */
  line?: true;
}

/** What one Return did, kept so that it can be taken back exactly. */
interface Taken {
  /** The changes that undo it, from the document after it to the one before. */
  changes: ChangeSet;
  /** The view it switched from, as a split switches Clean to Redlines; null when it didn't. */
  view: ViewMode | null;
  /** The selection before it, which taking it back gives back. */
  before: EditorSelection;
  /** Where it left the caret: Backspace takes it back only from there. */
  caret: number;
  /** The open block before it, which taking it back gives back. */
  openBefore: OpenBlock | null;
  /** Whether it opened the empty block (there was none before it). */
  opened: boolean;
  /**
   * What it did, as made, when its step in the history is joined to the one before it (a Return
   * over a selection, or on the empty line Shift-Return opened, whose take-back it follows); null
   * when it is a step of its own.
   */
  joined: ChangeSet | null;
  /** How many steps were done before it, to take the history back to (`dropStepsEffect`). */
  depth: number;
}

/** Where a key's transaction leaves the open block, in its start document's offsets. */
export interface OpenRequest {
  /** A position on the open block's line, mapped through the transaction with `assoc`. */
  at: number;
  assoc: -1 | 1;
  /** How many lines above that position the open block's line is. */
  up?: number;
  /**
   * How many lines below `at` the open block's line is, `at` mapped to the start of the text the
   * key inserts there (`assoc` is then not used). For a key at the end of a document: the ledger
   * the tracked layer appends there goes after the key's text, and mapping `at` forward would
   * land past it.
   */
  down?: number;
  /** The block Return was pressed in, where the caret may be while it stays open. */
  pressedIn?: Span | null;
  /** The line is an empty item's, not an empty paragraph's. */
  item?: true;
  /** The line is the empty line Shift-Return opened (`OpenBlock.line`). */
  line?: true;
  /**
   * Where the open line stands among its neighbours in the document the key planned (`locate`), for
   * a tracked write that replaced the text round it, which no position maps through.
   */
  locate?: Locate;
}

/** The text above and below the run of blank lines that holds the open line, and its place in it. */
export interface Locate {
  above: string | null;
  below: string | null;
  blanks: number;
  index: number;
}

const BLANK_LINE = /^[ \t>]*$/;
// (without the markers on the line: a substitution's closer stands behind its last line)
const trimmed = (text: string) => text.replace(/<!--(?:(?!-->)[^])*-->/g, '').trim();

/** What surrounds a blank line: the lines of text above and below its run of blank lines. */
export function locateOf(doc: Text, line: Line): Locate | null {
  if (!BLANK_LINE.test(line.text)) return null;
  let first = line.number;
  while (first > 1 && BLANK_LINE.test(doc.line(first - 1).text)) first--;
  let last = line.number;
  while (last < doc.lines && BLANK_LINE.test(doc.line(last + 1).text)) last++;
  return {
    above: first > 1 ? trimmed(doc.line(first - 1).text) : null,
    below: last < doc.lines ? trimmed(doc.line(last + 1).text) : null,
    blanks: last - first + 1,
    index: line.number - first,
  };
}

/**
 * The blank lines that the open line stands among, from the end of the line above them (the break
 * that ends it) to the end of the last: a change that ends or starts in them leaves their count to
 * the open block's take-back, which counts the blank lines as the file has them.
 */
export function blankRun(doc: Text, open: OpenBlock): Span & { lines: number } {
  const line = doc.lineAt(open.empty.from);
  let first = line.number;
  while (first > 1 && BLANK_LINE.test(doc.line(first - 1).text)) first--;
  let last = line.number;
  while (last < doc.lines && BLANK_LINE.test(doc.line(last + 1).text)) last++;
  return {
    from: first > 1 ? doc.line(first - 1).to : 0,
    to: doc.line(last).to,
    lines: last - first + 1,
  };
}

/** Whether two runs of blank lines read alike: the same text round them, and as many lines. */
const sameRun = (a: Locate, b: Locate) =>
  a.above === b.above && a.below === b.below && a.blanks === b.blanks;

const sameLocate = (a: Locate | null, b: Locate) =>
  a !== null &&
  a.above === b.above &&
  a.below === b.below &&
  a.blanks === b.blanks &&
  a.index === b.index;

/**
 * The line a write put the open line at, found by its neighbours in the changed text: for a tracked
 * write that replaced the unit round it (a substitution of a whole list), where the line the key
 * planned maps to no line of it (walk seeds 80 and 260 of `REDLINES_FUZZ=300`).
 */
function locatedLine(tr: Transaction, locate: Locate, near: number): Line | null {
  const doc = tr.newDoc;
  let from = doc.lines + 1;
  let to = 0;
  tr.changes.iterChangedRanges((_a, _b, fromB, toB) => {
    from = Math.min(from, doc.lineAt(fromB).number);
    to = Math.max(to, doc.lineAt(toB).number);
  });
  let found: Line | null = null;
  for (let n = Math.max(1, from - 1); n <= Math.min(doc.lines, to + 1); n++) {
    if (!sameLocate(locateOf(doc, doc.line(n)), locate)) continue;
    // The nearest to where the mapping put it, if several read alike.
    if (!found || Math.abs(n - near) < Math.abs(found.number - near)) found = doc.line(n);
  }
  return found;
}

/** Marks a key's transaction that opens (or keeps) the empty block, and where. */
export const openAnnotation = Annotation.define<OpenRequest>();

/** Marks a Return, whose transaction the record keeps. */
export const returnAnnotation = Annotation.define<true>();

/**
 * Marks a take-back of Returns. One that goes in outside the history (`addToHistory: false`) the
 * history's guard leaves out of the changes made outside it (`history/guard.ts`), since it maps the
 * steps of the Returns it takes back to nothing; one that is a step of its own is named for typing
 * (`history/names.ts`).
 */
export const takeBackAnnotation = Annotation.define<true>();

/** Sets the open block, or closes it: for tests, a reload and the take-backs. */
export const setOpenEffect = StateEffect.define<OpenBlock | null>({
  map: (open, mapping) => (open ? mapOpen(open, mapping) : null),
});

/** Takes the last Return out of the record (Backspace took it back). */
const poppedEffect = StateEffect.define<null>();

/** Ends the record. */
const endRecordEffect = StateEffect.define<null>();

/**
 * Whether a mouse button is down in the editor: a take-back waits for the selection to end.
 * Exported for tests, which can't press a button in CodeMirror under happy-dom.
 */
export const pointerEffect = StateEffect.define<boolean>();

const pointerField = StateField.define<boolean>({
  create: () => false,
  update: (down, tr) => tr.effects.findLast((e) => e.is(pointerEffect))?.value ?? down,
});

/** The open block through a change, or null when the change took its line apart. */
function mapOpen(open: OpenBlock, mapping: ChangeDesc): OpenBlock | null {
  let touched = false;
  mapping.iterChangedRanges((from, to) => {
    if (from <= open.empty.to && to >= open.empty.from) touched = true;
  });
  if (touched) return null;
  const empty = { from: mapping.mapPos(open.empty.from, 1), to: mapping.mapPos(open.empty.to, -1) };
  // Text typed at the start of the block Return was pressed in (as Return at its start leaves the
  // caret there) is in that block.
  const pressedIn = open.pressedIn && {
    from: mapping.mapPos(open.pressedIn.from, -1),
    to: mapping.mapPos(open.pressedIn.to, 1),
  };
  return {
    empty,
    pressedIn: pressedIn && pressedIn.from <= pressedIn.to ? pressedIn : null,
    ...(open.item ? { item: true as const } : {}),
    ...(open.line ? { line: true as const } : {}),
  };
}

/** The blocks whose blank lines are content: no empty paragraph opens in them. */
const HOLDERS = new Set([
  'FencedCode',
  'CodeBlock',
  'HTMLBlock',
  'CommentBlock',
  'ProcessingInstructionBlock',
  'FrontMatter',
]);

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

function inHolder(state: EditorState, pos: number): boolean {
  for (
    let node: ReturnType<typeof syntaxTree>['topNode'] | null = treeThrough(
      state,
      pos,
    ).resolveInner(pos, 1);
    node;
    node = node.parent
  ) {
    if (HOLDERS.has(node.name)) return true;
  }
  return false;
}

/** Whether a line is blank for a reader: white space and quote markers, or markers alone. */
const gap = (state: EditorState, line: Line) => isGapLine(state, line);

/**
 * The empty paragraph the caret is on, if it is one: an empty line (or a container's syntax alone)
 * with a blank line, or the document's edge, on either side, outside the blocks whose blank lines
 * are content. An empty document is one empty paragraph.
 */
function emptyParagraphAt(state: EditorState): OpenBlock | null {
  const { main } = state.selection;
  if (!main.empty || state.field(viewModeField, false) === 'raw') return null;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  if (!BLANK.test(line.text) || inHolder(state, line.from)) return null;
  const blankAt = (n: number) => n < 1 || n > doc.lines || gap(state, doc.line(n));
  if (!blankAt(line.number - 1) || !blankAt(line.number + 1)) return null;
  // Quote markers with no line of the quote right above them open a quote of their own, which
  // Markdown renders even with nothing in it: an empty quote stays when the caret leaves it.
  if (
    line.text.includes('>') &&
    !(line.number > 1 && doc.line(line.number - 1).text.includes('>'))
  ) {
    return null;
  }
  return { empty: { from: line.from, to: line.to }, pressedIn: null };
}

/** A line that is a marker's opener alone, after a container's syntax: a carrier's line. */
const OWN_LINE_OPENER = /^[> \t]*<!--(?:ins|sub|del|fmt|hl|cmt) [^]*?-->[ \t]*$/;

/**
 * The empty paragraph right above the block the caret is in, when ⌘Z or ⇧⌘Z has just put it back
 * (a Return at a block's start, taken back, and Undone: the caret is in the block under it, where
 * the Return left it), opened as the Return opened it.
 */
function emptyParagraphAbove(tr: Transaction): OpenBlock | null {
  if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
  const { state } = tr;
  const { main } = state.selection;
  if (!main.empty || state.field(viewModeField, false) === 'raw') return null;
  const { doc } = state;
  // On an opener's own line, the block is the one its carrier opens, under the blank line.
  const at = doc.lineAt(main.head);
  const carried =
    OWN_LINE_OPENER.test(at.text) &&
    at.number + 2 <= doc.lines &&
    gap(state, doc.line(at.number + 1))
      ? doc.line(at.number + 2).from
      : main.head;
  // On the empty paragraph itself, where the caret is put out of the opener's hidden line: the
  // block is the one under the opener's own line.
  const under =
    BLANK.test(at.text) &&
    at.number + 4 <= doc.lines &&
    gap(state, doc.line(at.number + 1)) &&
    OWN_LINE_OPENER.test(doc.line(at.number + 2).text) &&
    gap(state, doc.line(at.number + 3))
      ? doc.line(at.number + 4).from
      : null;
  const block =
    blockAt(state, main.head) ??
    (carried !== main.head ? blockAt(state, carried) : null) ??
    (under === null ? null : blockAt(state, under));
  if (!block) return null;
  let first = doc.lineAt(block.lines.from).number;
  // An opener on a line of its own above the block, with a blank line after it, is its carrier
  // (format §3.3): the empty paragraph is above it (the review of #2541).
  while (
    first >= 5 &&
    OWN_LINE_OPENER.test(doc.line(first - 2).text) &&
    gap(state, doc.line(first - 1))
  ) {
    first -= 2;
  }
  const line = first >= 3 ? doc.line(first - 2) : null;
  if (!line || !BLANK.test(line.text) || inHolder(state, line.from)) return null;
  if (
    !gap(state, doc.line(first - 1)) ||
    (line.number > 1 && !gap(state, doc.line(line.number - 1)))
  ) {
    return null;
  }
  let touched = false;
  tr.changes.iterChangedRanges((_a, _b, fromB, toB) => {
    if (fromB <= line.to + 1 && toB >= line.from - 1) touched = true;
  });
  if (!touched) return null;
  return {
    empty: { from: line.from, to: line.to },
    pressedIn: { from: block.lines.from, to: block.lines.to },
  };
}

/**
 * The documents that Tab (or Return) opened an empty item in, this session: the last few, kept
 * so that Undo and Redo, which bring such a document back whole, open the item again. An unsound
 * empty item that the file already holds, or that nothing of the person's made, is in none.
 */
const madeItems = StateField.define<readonly Text[]>({
  create: () => [],
  update(made, tr) {
    // A reload that starts the history over leaves no step that could bring one of them back:
    // what the file then holds is the file's own, even where it is the same text.
    if (startsOver(tr)) return [];
    const request = tr.annotation(openAnnotation);
    const opened = request ? request.item || request.line : emptiedItemAt(tr) !== null;
    return opened && tr.docChanged ? [...made.slice(-49), tr.newDoc] : made;
  },
});

/**
 * The open empty item the caret is on after ⌘Z or ⇧⌘Z has brought back a document that the person's
 * own Tab opened it in. Never found from the caret's place alone.
 */
function emptyItemAt(tr: Transaction): OpenBlock | null {
  if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
  const { state } = tr;
  const { main } = state.selection;
  if (!main.empty || state.field(viewModeField, false) === 'raw') return null;
  if (!state.field(madeItems, false)?.some((doc) => doc.eq(state.doc))) return null;
  const line = state.doc.lineAt(main.head);
  if (!unsoundEmptyLine(state.doc, line.number) || inHolder(state, line.from)) return null;
  return { empty: { from: line.from, to: line.to }, pressedIn: null, item: true };
}

/**
 * What stops an unsound empty item from being taken back: a pending change or a comment on its line
 * or beginning at the end of the line above that isn't the break of a split of the author's own
 * (`marks`: the take-back would decide it), or what follows the item (`below`: its own lines, or an
 * item that can't start a list under the text above, which would read as text of that line once the
 * item is gone).
 */
type EmptiedProblem = 'marks' | 'below';

/** How the line `n + 1` of `doc` follows the item on line `n` after it is taken back. */
function followsOk(doc: Text, n: number, quote: string, indent: number): boolean {
  if (n >= doc.lines) return true;
  const below = /^((?:[ \t]*>)*)([ \t]*)(.*)$/.exec(doc.line(n + 1).text)!;
  const text = below[3]!;
  if (text.trim() === '') return true;
  const same = quote.replaceAll(/[ \t]/g, '');
  if (below[1]!.replaceAll(/[ \t]/g, '') !== same) return false;
  const deep = below[1]! === '' ? below[2]!.length : Math.max(0, below[2]!.length - 1);
  // Its own lines, or what it holds, are deeper than its marker.
  if (deep > indent) return false;
  // What can start a block right under text: an item with text (a bullet, or a number that starts
  // a list), a heading, a fence. Not a number other than 1, an empty item, an underline or text.
  return /^(?:[-*+][ \t]+\S|1[.)][ \t]+\S|#{1,6}(?:[ \t]|$)|`{3}|~{3})/.test(text);
}

/**
 * The item Markdown can't hold that an edit of the person's left their caret in after taking all of
 * its text, as the one character that Backspace takes does: `- one⏎  - ‸` after a selection, a
 * cluster or a cut took the text. The file must not hold the empty item (it read the text above it
 * as a heading, or the item as more of that text, while the editor drew an empty item), so it is
 * taken back with its break, unless `problem` says it can't be (`EmptiedProblem`). Null where the
 * edit left no such item: it reaches past the item's line (the ledger's own changes aside), or took
 * no text from it.
 */
function emptiedItem(
  start: EditorState,
  changes: ChangeDesc,
  doc: Text,
  head: number,
): { line: Line; problem: EmptiedProblem | null } | null {
  const line = doc.lineAt(head);
  // The edit first, which costs nothing for typing: it took text away, from this line alone, and
  // wrote nothing else but the ledger's changes (a pending change that goes with its text).
  const ledger = start.field(parsedField, false)?.ledgerRange?.from ?? Infinity;
  let emptied = false;
  let inside = true;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (fromA >= ledger) return;
    // The part of a change that lies in the body, without the breaks that end it: a ledger that
    // goes with its last mark takes the blank lines in front of it, which join the change.
    let bodyTo = Math.min(toA, ledger);
    if (toA >= ledger) {
      while (bodyTo > fromA && /\s/.test(start.sliceDoc(bodyTo - 1, bodyTo))) bodyTo--;
    }
    if (bodyTo === fromA && toA >= ledger) return;
    if (fromB < line.from || toB > line.to) inside = false;
    else if (start.doc.lineAt(fromA).number !== start.doc.lineAt(bodyTo).number) inside = false;
    else if (start.sliceDoc(fromA, bodyTo).trim() !== '') emptied = true;
  });
  if (!inside || !emptied || line.number < 2) return null;
  // Empty as it reads: the markers of pending changes on the line are no text.
  const found = EMPTY_ITEM.exec(line.text.replaceAll(MARKER, ''));
  if (!found || !unsoundEmptyItem(doc, line.number, found[1]!, found[2]!.length, found[3]!)) {
    return null;
  }
  const indent = found[1] === '' ? found[2]!.length : Math.max(0, found[2]!.length - 1);
  if (!followsOk(doc, line.number, found[1]!, indent)) return { line, problem: 'below' };
  if (new RegExp(MARKER.source).test(line.text)) return { line, problem: 'marks' };
  // The line above is the same line in the start document: the edit is inside the item's line.
  const above = doc.line(line.number - 1);
  if (!/<!--(?:split|ins|del|sub|fmt)\b[^>]*-->$/.test(above.text)) return { line, problem: null };
  const me = start.facet(authorFacet)?.handle;
  const own = start
    .field(parsedField, false)
    ?.marks.some(
      (mark) =>
        mark.kind === 'split' &&
        mark.entry.by === me &&
        mark.segments.some((g) => g.open.to === above.to),
    );
  return { line, problem: own === true ? null : 'marks' };
}

/** Whether a transaction is an edit of the person's, as typing and deleting are. */
const editedByPerson = (tr: Transaction): boolean =>
  tr.docChanged &&
  !tr.annotation(Transaction.remote) &&
  !tr.annotation(takeBackAnnotation) &&
  (tr.isUserEvent('input') || tr.isUserEvent('delete'));

/**
 * The open empty item the caret is in after an edit of the person's, Track Changes off, that took
 * all of the text of an item Markdown can't hold empty (`emptiedItem`): opened here, for every edit
 * that can do it, not in the keys one at a time, as an empty line between blank lines is opened
 * when the caret lands on it. With Track Changes on the format deletes the whole item.
 */
function emptiedItemAt(tr: Transaction): OpenBlock | null {
  if (!editedByPerson(tr)) return null;
  const { state } = tr;
  const { main } = state.selection;
  if (!main.empty || state.field(viewModeField, false) === 'raw') return null;
  if (state.field(trackingField, false)) return null;
  const found = emptiedItem(tr.startState, tr.changes, tr.newDoc, main.head);
  if (!found || found.problem !== null || inHolder(state, found.line.from)) return null;
  return { empty: { from: found.line.from, to: found.line.to }, pressedIn: null, item: true };
}

const EMPTIED_NEXT_TO_CHANGE =
  "This would leave an empty item that Markdown can't hold under the text above it, and a pending change or a comment next to it can't be taken out with it. Decide the change (or remove the comment) first, or leave some text in the item.";

const EMPTIED_BELOW =
  "An item with no text can't stay under a line of text. Leave some text in it, or delete the whole item.";

/**
 * An edit of the person's, Track Changes off, that would leave an empty item Markdown can't hold
 * (`emptiedItem`) that can't be taken back: next to a pending change, which taking it back would
 * decide, or followed by lines that would read as text of the line above. Refused, in words that say
 * what to do. Where the format has rewritten the edit this reads the rewritten one.
 */
const emptiedRefusal = EditorState.transactionFilter.of((tr) => {
  if (!editedByPerson(tr) || tr.annotation(openAnnotation)) return tr;
  const start = tr.startState;
  const { main } = tr.newSelection;
  if (!main.empty || start.field(trackingField, false)) return tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const found = emptiedItem(start, tr.changes, tr.newDoc, main.head);
  if (!found?.problem || inHolder(tr.state, found.line.from)) return tr;
  const words = found.problem === 'below' ? EMPTIED_BELOW : EMPTIED_NEXT_TO_CHANGE;
  return { effects: refusedEditEffect.of(words) };
});

/** A line of a no-break space alone, after a container's syntax: the empty line of Shift-Return. */
const EMPTY_LINE = /^[ \t>]*\u00a0$/;

/**
 * The empty line Shift-Return opened, when ⌘Z or ⇧⌘Z has brought back a document that the person's
 * own Shift-Return opened it in (typing in it, undone): open again, the caret in it.
 */
function emptyLineAt(tr: Transaction): OpenBlock | null {
  if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
  const { state } = tr;
  const { main } = state.selection;
  if (!main.empty || state.field(viewModeField, false) === 'raw') return null;
  if (!state.field(madeItems, false)?.some((doc) => doc.eq(state.doc))) return null;
  const line = state.doc.lineAt(main.head);
  if (!hardBreakEndsAbove(state.doc, line) || inHolder(state, line.from)) return null;
  const text = removableLine(state.doc, line);
  return text ? { empty: { from: line.from, to: line.to }, pressedIn: null, line: true } : null;
}

/** Whether the line is an empty line (above) with the end of a hard break on the line before. */
function hardBreakEndsAbove(doc: Text, line: Line): boolean {
  return line.number > 1 && /(?<!\\)(?:\\\\)*(?:\\| {2,})$/.test(doc.line(line.number - 1).text);
}

/** Whether `line` holds an empty line's no-break space, alone but for the markers on it. */
function removableLine(doc: Text, line: Line): boolean {
  return EMPTY_LINE.test(line.text.replace(/<!--[^]*?-->/g, ''));
}

/** The line of the new document a key's open request names (`OpenRequest`). */
export function requestedLine(tr: Transaction, request: OpenRequest): Line {
  const line = mappedLine(tr, request);
  if (!request.locate || request.item || request.line) return line;
  const at = locateOf(tr.newDoc, line);
  if (at && at.index !== request.locate.index && sameRun(at, request.locate)) {
    // In a run of blank lines that reads as the planned one, at another of its lines: the write
    // replaced the text round the run (a substitution of the list, #2004), and the mapping put the
    // line at the run's edge. The line the key planned is the one at its place in the run.
    return tr.newDoc.line(line.number - at.index + request.locate.index);
  }
  if (sameLocate(at, request.locate)) return line;
  // A blank line the mapping found stays (the tracked layer's markers round it change its context),
  // but for one past the text the key planned round it, where the write replaced that text whole
  // and the mapping put the line after it (⌘↩ in an item of a list with text after it, #2230):
  // there, the line that reads as the planned one, if the write has one.
  if (BLANK_LINE.test(line.text)) {
    const past = at && at.above !== request.locate.above && at.above === request.locate.below;
    return (past && locatedLine(tr, request.locate, line.number)) || line;
  }
  return locatedLine(tr, request.locate, line.number) ?? line;
}

function mappedLine(tr: Transaction, request: OpenRequest): Line {
  const doc = tr.newDoc;
  if (request.line) {
    // The empty line is found by its no-break space, wherever the tracked layer wrote the break
    // (inside a closer in front of the caret, or ahead of a ledger it adds).
    let held = -1;
    tr.changes.iterChanges((_fromA, _toA, fromB, _toB, text) => {
      const at = text.toString().lastIndexOf('\u00a0');
      if (at >= 0) held = fromB + at;
    });
    if (held >= 0) return doc.lineAt(held);
  }
  if (request.down !== undefined) {
    const at = tr.changes.mapPos(request.at, -1);
    return doc.line(Math.min(doc.lines, doc.lineAt(at).number + request.down));
  }
  let at = tr.changes.mapPos(request.at, request.assoc);
  // At the file's end, the ledger the tracked layer adds there in the same change goes after the
  // position: the open block's line is the body's last, never one of the ledger's (⌘Return twice at
  // the end of a quote whose last line is lazy, #2047).
  const ledger = tr.state.field(parsedField, false)?.ledgerRange;
  if (ledger && at > ledger.from) at = ledger.from;
  return doc.line(Math.max(1, doc.lineAt(at).number - (request.up ?? 0)));
}

/** The open block a key asked for, in the transaction's new document. */
function requested(tr: Transaction, request: OpenRequest): OpenBlock | null {
  const line = requestedLine(tr, request);
  if (request.item) {
    return { empty: { from: line.from, to: line.to }, pressedIn: null, item: true };
  }
  if (request.line) {
    return { empty: { from: line.from, to: line.to }, pressedIn: null, line: true };
  }
  if (!gap(tr.state, line)) return null;
  let pressedIn: Span | null = null;
  if (request.pressedIn) {
    const from = tr.changes.mapPos(request.pressedIn.from, 1);
    const to = tr.changes.mapPos(request.pressedIn.to, -1);
    if (from <= to && (to < line.from || from > line.to)) pressedIn = { from, to };
    // A block the change replaced whole (a tracked Return at the start of an item's paragraph
    // whose text begins with a space is written as a substitution of it: walk seed 201 of
    // `REDLINES_FUZZ=300`) has no span to map, and the one mapped leaves the caret out: the
    // caret's own line is where it may be.
    const head = tr.newSelection.main.head;
    if (!pressedIn || head < pressedIn.from || head > pressedIn.to) {
      const caretLine = tr.newDoc.lineAt(head);
      if (caretLine.number !== line.number) pressedIn = { from: caretLine.from, to: caretLine.to };
    }
  }
  return { empty: { from: line.from, to: line.to }, pressedIn };
}

/** The empty paragraph or line that is open, if any. */
const openBlockField = StateField.define<OpenBlock | null>({
  create: () => null,
  update(open, tr) {
    const set = tr.effects.findLast((effect) => effect.is(setOpenEffect));
    if (set) return set.value;
    if (tr.state.field(viewModeField, false) === 'raw') return null;
    const request = tr.annotation(openAnnotation);
    if (request && tr.docChanged) return requested(tr, request);
    // Undo and Redo bring back a text this session had: what was open in it then is open again, or
    // nothing, as it was (#2572: Redo made the item a Return wrote into the file an open one, or
    // wrote the paragraph ⌘↩ had open into it).
    const known = openAsItWas(tr);
    if (known !== undefined) return known;
    if (!tr.docChanged) {
      // A selection that moves onto an empty paragraph of the record's (⌘Z after a take-back puts
      // it there with a change) is found below; a caret that only moves keeps what is open.
      return open;
    }
    if (open) {
      const mapped = mapOpen(open, tr.changes);
      if (mapped) return mapped;
    }
    // A change that leaves the caret on an empty line between blank lines opens it: ⌘Z of typing
    // in it, of a take-back, deleting all of a paragraph's text.
    if (tr.annotation(Transaction.remote)) return null;
    return (
      emptyParagraphAt(tr.state) ??
      emptyParagraphAbove(tr) ??
      openedAgain(tr) ??
      itemParagraphAgain(tr) ??
      emptyItemAt(tr) ??
      emptyLineAt(tr) ??
      emptiedItemAt(tr)
    );
  },
});

/** The record of the last Returns pressed one after the other. */
export const recordField = StateField.define<readonly Taken[]>({
  create: () => [],
  update(record, tr) {
    for (const effect of tr.effects) {
      if (effect.is(endRecordEffect)) return [];
      if (effect.is(poppedEffect)) return record.slice(0, -1);
    }
    if (tr.annotation(returnAnnotation) && tr.docChanged) {
      const view = tr.startState.field(viewModeField, false) ?? null;
      const now = tr.state.field(viewModeField, false) ?? null;
      const openBefore = tr.startState.field(openBlockField, false) ?? null;
      const openAfter = tr.state.field(openBlockField, false) ?? null;
      return [
        ...record,
        {
          changes: tr.changes.invert(tr.startState.doc),
          view: view !== now ? view : null,
          before: tr.startState.selection,
          caret: tr.newSelection.main.head,
          openBefore,
          opened: openBefore === null && openAfter !== null,
          // Whether the history added the Return to the step before it, which it does only for
          // an edit next to that step's: a closer between them keeps the Return a step of its own.
          joined: doneDepth(tr.state) === doneDepth(tr.startState) ? tr.changes : null,
          depth: doneDepth(tr.startState),
        },
      ];
    }
    // Undo and Redo bring back the Returns of the text they bring back, with what was open in it
    // (`openAsItWas`, #2572): the file the open block leaves out is what it was.
    const seen = seenAgain(tr);
    if (seen && tr.state.field(openBlockField, false) === seen.open) return seen.record;
    // Any other edit ends it: typing, a command, a decision, an agent's edit.
    return tr.docChanged ? [] : record;
  },
});

/**
 * The documents that had an open block, this session: the last few, with the block and where the
 * caret was in it, kept so that Undo and Redo of an agent's step, which bring such a document back
 * whole, open the block again. An agent's edit that comes down on the open paragraph takes it back
 * in its own step (`applyAgentEdit`), and Undo of that step gives the paragraph back with the caret
 * where the agent's text changed, in no place the paragraph is in (walk seed 201 of
 * `REDLINES_FUZZ=300`).
 */
interface Opened {
  doc: Text;
  open: OpenBlock;
  head: number;
}

const openedDocs = StateField.define<readonly Opened[]>({
  create: () => [],
  update(list, tr) {
    if (startsOver(tr)) return [];
    const open = tr.state.field(openBlockField, false) ?? null;
    if (!open) return list;
    const entry = { doc: tr.newDoc, open, head: tr.newSelection.main.head };
    return list.at(-1)?.doc === tr.newDoc
      ? [...list.slice(0, -1), entry]
      : [...list.slice(-19), entry];
  },
});

/** A text of this session's, and what was open in it, the last few (`openAsItWas`). */
interface Seen {
  doc: Text;
  open: OpenBlock | null;
  /** The Returns of `recordField` then: while a block is open, they say what the file holds. */
  record: readonly Taken[];
}

const seenDocs = StateField.define<readonly Seen[]>({
  create: () => [],
  update(list, tr) {
    if (startsOver(tr)) return [];
    const open = tr.state.field(openBlockField, false) ?? null;
    const record = tr.state.field(recordField, false) ?? [];
    const last = list.at(-1);
    if (last && last.doc === tr.newDoc && last.open === open && last.record === record) return list;
    const entry = { doc: tr.newDoc, open, record };
    return last?.doc === tr.newDoc ? [...list.slice(0, -1), entry] : [...list.slice(-39), entry];
  },
});

/**
 * What was open in the text the person's own Undo or Redo brings back, when this session had that
 * text: its open block, where the selection is in it, or null. Undefined where it can't tell (a
 * text it hadn't, a selection out of the block, an agent's step, which `openedAgain` answers).
 */
function openAsItWas(tr: Transaction): OpenBlock | null | undefined {
  const entry = seenAgain(tr);
  if (!entry) return undefined;
  if (entry.open === null) return null;
  return inOpen(entry.open, tr.newSelection) ? entry.open : undefined;
}

/** The text of this session's that the person's own Undo or Redo brings back, if it had it. */
function seenAgain(tr: Transaction): Seen | undefined {
  if (!tr.docChanged || (!tr.isUserEvent('undo') && !tr.isUserEvent('redo'))) return undefined;
  if (agentOf(tr) !== null || tr.startState.field(viewModeField, false) === 'raw') return undefined;
  return tr.startState.field(seenDocs, false)?.findLast((seen) => seen.doc.eq(tr.newDoc));
}

/** The record of the open document that Undo or Redo of an agent's step has brought back, if it has. */
function reopened(start: EditorState, tr: Transaction): Opened | null {
  if (!tr.docChanged || (!tr.isUserEvent('undo') && !tr.isUserEvent('redo'))) return null;
  if (agentOf(tr) === null || start.field(viewModeField, false) === 'raw') return null;
  return start.field(openedDocs, false)?.findLast((entry) => entry.doc.eq(tr.newDoc)) ?? null;
}

/** The open block of a document that Undo or Redo of an agent's step has brought back. */
function openedAgain(tr: Transaction): OpenBlock | null {
  const entry = reopened(tr.startState, tr);
  return entry && inOpen(entry.open, tr.newSelection) ? entry.open : null;
}

/**
 * The paragraph ⌘↩ opened in a list item (its line the item's indentation alone, under the item's
 * paragraph), when the person's ⌘Z or ⇧⌘Z has brought back a document it was open in: open again.
 * Return there takes the ⌘↩ back and makes a new item in one step, and Undo of that step gave the
 * line back as the file's, a stray blank line that made the list loose (#2584).
 */
function itemParagraphAgain(tr: Transaction): OpenBlock | null {
  if (!tr.docChanged || (!tr.isUserEvent('undo') && !tr.isUserEvent('redo'))) return null;
  if (agentOf(tr) !== null || tr.startState.field(viewModeField, false) === 'raw') return null;
  const entry = tr.startState.field(openedDocs, false)?.findLast((e) => e.doc.eq(tr.newDoc));
  const open = entry?.open;
  if (!open || open.item || open.line || !open.pressedIn || !inOpen(open, tr.newSelection)) {
    return null;
  }
  const line = tr.newDoc.sliceString(open.empty.from, open.empty.to);
  if (!/^[ \t]+$/.test(line.replace(/^(?:[ \t]*> ?)+/, ''))) return null;
  const pressed = blockAt(tr.state, open.pressedIn.from);
  return pressed?.kind === 'paragraph' && pressed.containers.at(-1)?.kind === 'item' ? open : null;
}

/** Where the caret goes, in the open block that Undo or Redo of an agent's step has brought back. */
const reopeningCaret = agentCaretFacet.of((tr) => {
  const entry = reopened(tr.startState, tr);
  return entry ? EditorSelection.single(Math.min(entry.head, tr.newDoc.length)) : null;
});

/** The open block, if any. */
export function openBlock(state: EditorState): OpenBlock | null {
  return state.field(openBlockField, false) ?? null;
}

/** The Returns that opened the open block, from the record, last first; null if it has none. */
function openers(state: EditorState, leaving = false): readonly Taken[] | null {
  const open = openBlock(state);
  const record = state.field(recordField, false) ?? [];
  if (!open || !record.length) return null;
  let first = record.findLastIndex((taken) => taken.opened);
  if (first < 0) return null;
  // The caret leaving after a Return in an empty item that ended its list: taken back, the Returns
  // would bring the empty item back. That item is the one the Return before it made, which goes
  // with it (#669). An item that was in the file before is the file's, and comes back as it was.
  // The file, while the block is open, is as it was before the Return.
  let back = first;
  if (leaving) {
    while (back >= 0 && bringsItemBack(state, open, record.slice(back).reverse())) back--;
    if (back >= 0) first = back;
  }
  return record.slice(first).reverse();
}

/** A line of an item's marker alone (and its box). */
const EMPTY_ITEM_LINE = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?$/;

/** Whether taking back these Returns leaves an empty item where the open block was. */
function bringsItemBack(state: EditorState, open: OpenBlock, takes: readonly Taken[]): boolean {
  let changes = takes[0]!.changes;
  for (const taken of takes.slice(1)) changes = changes.compose(taken.changes);
  const gone = changes.apply(state.doc);
  return [-1, 1].some((assoc) =>
    EMPTY_ITEM_LINE.test(gone.lineAt(changes.mapPos(open.empty.from, assoc)).text),
  );
}

/**
 * The changes that take the open block away without a record: its line and a blank line beside
 * it, with the line break between them, or null when it can't go plainly (a marker on its line).
 */
function removal(state: EditorState, open: OpenBlock): ChangeSet | null {
  const { doc } = state;
  const line = doc.lineAt(open.empty.from);
  if (open.item) return itemRemoval(state, line);
  if (open.line) return lineRemoval(state, line);
  // The split of the author's own that the Return wrote on the line, as it does in a quote, once
  // the record is gone (a decision made while the block is open: walk seed 374, #1321): the line
  // goes with it, and its ledger entry.
  const entry = BLANK.test(line.text) ? [] : ownSplitEntry(state, line);
  if (!entry) return null;
  const going = (range: { from: number; to: number }) =>
    ChangeSet.of([range, ...entry], doc.length);
  const plainBlank = (n: number) => n >= 1 && n <= doc.lines && BLANK.test(doc.line(n).text);
  const n = line.number;
  const tight = tightListAround(state, line);
  if (tight) return going(tight);
  // The blank line that goes with it is one of the same quotes, where one is beside it: at a quote's
  // first line in an item, the line above is the item's and the one below the quote's (`  First.⏎⏎
  // > ⏎  >⏎  > a`), and the item's taken out made `  >` of it, a change no mark holds (#2088).
  const quotes = (k: number) => (doc.line(k).text.match(/>/g) ?? []).length;
  const alike = (k: number) => plainBlank(k) && quotes(k) === quotes(n);
  const other = alike(n - 1)
    ? n - 1
    : alike(n + 1)
      ? n + 1
      : plainBlank(n - 1)
        ? n - 1
        : plainBlank(n + 1)
          ? n + 1
          : n;
  const a = Math.min(n, other);
  const b = Math.max(n, other);
  let from: number;
  let to: number;
  if (b < doc.lines) {
    from = doc.line(a).from;
    to = doc.line(b + 1).from;
  } else if (a > 1) {
    from = doc.line(a - 1).to;
    to = doc.line(b).to;
  } else {
    from = 0;
    to = doc.length;
  }
  return from < to ? going({ from, to }) : null;
}

/**
 * The ledger's edits that take out the entry of the author's own split whose marker is all a blank
 * line holds besides its container syntax, or null when the line holds anything else. The marker
 * goes with the line.
 */
function ownSplitEntry(state: EditorState, line: Line): TextChange[] | null {
  const parsed = state.field(parsedField, false);
  const ledger = parsed?.ledgerRange;
  if (!parsed || !ledger) return null;
  const me = state.facet(authorFacet)?.handle;
  const splits = parsed.marks.filter(
    (mark) =>
      mark.kind === 'split' &&
      mark.segments.some((g) => g.open.from >= line.from && g.open.to <= line.to),
  );
  const [split] = splits;
  if (splits.length !== 1 || !split || split.entry.by !== me) return null;
  const marker = split.segments.find((g) => g.open.from >= line.from && g.open.to <= line.to)!;
  const rest =
    line.text.slice(0, marker.open.from - line.from) + line.text.slice(marker.open.to - line.from);
  if (!BLANK.test(rest)) return null;
  try {
    return reject(state.doc.toString(), split.id).filter((edit) => edit.from >= ledger.from);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return null;
  }
}

/** What `itemRemoval` found for a document, so that a file read isn't a parse each time. */
let lastItemRemoval: { doc: Text; line: number; changes: ChangeSet | null } | undefined;

/**
 * The changes that take an open empty item away: its line and the line break before it, and with
 * Track Changes on the split of the author's own that made the break, rejected, which takes its
 * ledger entry with it. Null when the line is no item's.
 */
function itemRemoval(state: EditorState, line: Line): ChangeSet | null {
  const { doc } = state;
  const hit = lastItemRemoval;
  if (hit && hit.doc === doc && hit.line === line.from) return hit.changes;
  let changes: ChangeSet | null = null;
  if (line.number > 1 && /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(line.text)) {
    const above = doc.line(line.number - 1);
    const split = state
      .field(parsedField, false)
      ?.marks.find(
        (mark) => mark.kind === 'split' && mark.segments.some((g) => g.open.to === above.to),
      );
    if (split) {
      try {
        changes = splitRejection(state, line, split.id);
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    changes ??= state.changes({ from: above.to, to: line.to });
  }
  lastItemRemoval = { doc, line: line.from, changes };
  return changes;
}

/**
 * The rejection of the split that made an open item's break, as changes of the document. The item
 * is one that Markdown can't hold under the text above it (a nested bullet there is the text's
 * underline), and the format reads it as that: its break reaches over the blank line below the item
 * and joins the next block into the text above (`- one<split>⏎  - ⏎⏎Para.` gave `- onePara.`, and
 * the file text with it, #439). So the split is rejected where the item is an item, at the level of
 * its parent, with the change of its indentation first: the two are one set of changes of the
 * document, with the ledger's entries taken along.
 */
function splitRejection(state: EditorState, line: Line, id: string): ChangeSet {
  const { doc } = state;
  const text = doc.toString();
  const marker = /^[ \t>]*(?=(?:[-*+]|\d{1,9}[.)])[ \t]*$)/.exec(line.text)?.[0].length ?? 0;
  // The item's parent, and what stands in front of its marker: from a tree that reaches the item.
  const tree = treeThrough(state, line.to);
  let node: SyntaxNode | null = tree.resolveInner(line.from + marker, 1);
  while (node && node.name !== 'ListItem') node = node.parent;
  let parent: SyntaxNode | null = node?.parent ?? null;
  while (parent && parent.name !== 'ListItem') parent = parent.parent;
  const mark = parent?.getChild('ListMark');
  if (!mark) return ChangeSet.of(reject(text, id), doc.length);
  const parentLine = doc.lineAt(mark.from);
  const indent = parentLine.text
    .slice(0, mark.from - parentLine.from)
    .replace(/[-*+]|\d{1,9}[.)]/g, (found) => ' '.repeat(found.length));
  const outdent = { from: line.from, to: line.from + marker, insert: indent };
  const outdented = ChangeSet.of(outdent, doc.length);
  const rejected = reject(outdented.apply(doc).toString(), id);
  return outdented.compose(ChangeSet.of(rejected, outdented.newLength));
}

/**
 * The changes that take an open empty line away: its line and the hard break before it. With Track
 * Changes on the split of the author's own that made the break, rejected, which takes its ledger
 * entry with it. Null when the line is no empty line's.
 */
function lineRemoval(state: EditorState, line: Line): ChangeSet | null {
  const { doc } = state;
  if (line.number < 2 || !removableLine(doc, line)) return null;
  // The breaks Shift-Return wrote again on the line (#2338): lines of only a backslash, which go
  // with it, up to the line whose break the first one was.
  let above = doc.line(line.number - 1);
  while (above.number > 1 && /^[ \t>]*\\$/.test(above.text)) above = doc.line(above.number - 1);
  const parsed = state.field(parsedField, false);
  // The insertion of the author's own that holds the break and the line, whole: its rejection
  // takes the split and the ledger's entries with it. Only markers stand between its opener and
  // the break, each matched to its own `-->` (one pattern across them took in an insertion earlier
  // on the line, whose rejection took its text out of the file: walk seed 376, #1321), and it
  // closes on the empty line.
  const made = parsed?.marks.find(
    (mark) =>
      mark.kind === 'ins' &&
      mark.segments.some(
        (g) =>
          g.open.from >= above.from &&
          g.open.to <= above.to &&
          g.close !== undefined &&
          g.close.from >= line.from &&
          g.close.to <= line.to + 1 &&
          /^(?:<!--(?:(?!-->)[^])*-->)*(?:\\| {2,})$/.test(doc.sliceString(g.open.to, above.to)),
      ),
  );
  if (made) {
    try {
      return ChangeSet.of(reject(doc.toString(), made.id), doc.length);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  const syntax = /(?:\\| {2,})$/.exec(above.text)?.[0].length ?? 0;
  const from = above.to - syntax;
  if (!doc.sliceString(from, line.to).includes('<!--')) return state.changes({ from, to: line.to });
  // Markers on the line (the closer of the insertion the break went into, after ⌘Z gave the line
  // back without the record of its Return: walk seed 376, #1321): never through them, which would
  // leave them in pieces. The hard break, the line's container syntax and its no-break space go,
  // and the markers stay where they stand; so does the split of the author's own in front of the
  // break, with its ledger entry.
  const space = line.text.lastIndexOf(' ');
  const prefix = /^[ \t>]*/.exec(line.text)?.[0].length ?? 0;
  if (space < prefix) return null;
  const changes = [
    { from, to: line.from + prefix },
    { from: line.from + space, to: line.from + space + 1 },
  ];
  const me = state.facet(authorFacet)?.handle;
  const split = parsed?.marks.find(
    (mark) =>
      mark.kind === 'split' &&
      mark.entry.by === me &&
      mark.segments.some((g) => g.open.to === from),
  );
  const ledger = parsed?.ledgerRange;
  if (!split || !ledger) return state.changes(changes);
  try {
    // The rejection of the split takes its marker and its entry; its edits of the body are the
    // break's, which `changes` makes here, so only the ledger's are kept.
    const entry = reject(doc.toString(), split.id).filter((edit) => edit.from >= ledger.from);
    const marker = split.segments.find((g) => g.open.to === from)!.open;
    return ChangeSet.of(
      [{ from: marker.from, to: line.from + prefix }, changes[1]!, ...entry],
      doc.length,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return state.changes(changes);
  }
}

/**
 * In the middle of a tight list, the blank lines around the open line, and their line breaks,
 * which leave the items on either side of it right on top of each other again: one blank line
 * left between them would turn the list loose. Null elsewhere, where one blank line stays.
 */
function tightListAround(state: EditorState, line: Line): { from: number; to: number } | null {
  const { doc } = state;
  let first = line.number;
  let last = line.number;
  while (first > 1 && BLANK.test(doc.line(first - 1).text)) first--;
  while (last < doc.lines && BLANK.test(doc.line(last + 1).text)) last++;
  if (first <= 1 || last >= doc.lines) return null;
  const above = doc.line(first - 1);
  const below = doc.line(last + 1);
  // The line below starts an item of a list that the text above is in.
  const marker = /^[ \t>]*(?=(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/.exec(below.text);
  if (!marker) return null;
  // The tree through the item below: on the state after a decision it can stop short (#2172).
  let item: SyntaxNode | null = treeThrough(state, below.from).resolveInner(
    below.from + marker[0].length,
    1,
  );
  while (item && item.name !== 'ListItem') item = item.parent;
  const list = item?.parent;
  if (!item || !list || item.from !== below.from + marker[0].length) return null;
  if (list.from > above.from) return null;
  // Tight but for the open line's gap: read without it.
  const gap = { from: above.to, to: below.from - 1 };
  const apart = {
    sliceDoc: (from = 0, to = doc.length) =>
      from <= gap.from && gap.to <= to
        ? state.sliceDoc(from, gap.from) + state.sliceDoc(gap.to, to)
        : state.sliceDoc(from, to),
  };
  return loose(apart, list) ? null : gap;
}

/**
 * The changes that take the open block back: the Returns that opened it, from the record, when
 * nothing else was done since; otherwise its line and a blank line beside it. Null when nothing is
 * open, or it can't be taken back. `leaving` is the caret leaving the block (an empty item the
 * Return ended its list from doesn't come back, #669), not the file's text while it is open.
 */
export function takeBackChanges(state: EditorState, leaving = false): ChangeSet | null {
  const open = openBlock(state);
  if (!open) return null;
  const takes = openers(state, leaving);
  if (takes) {
    let changes = takes[0]!.changes;
    for (const taken of takes.slice(1)) changes = changes.compose(taken.changes);
    return changes;
  }
  return removal(state, open);
}

/**
 * The document's text as the file has it: with the open block taken back. With `leaving`, as it
 * is once the caret leaves the block.
 */
export function textWithoutOpen(state: EditorState, leaving = false): string {
  const changes = takeBackChanges(state, leaving);
  return changes ? changes.apply(state.doc).toString() : state.doc.toString();
}

/** Whether a selection is in the open block, or in the block Return was pressed in. */
function inOpen(open: OpenBlock, selection: EditorSelection): boolean {
  const { head, anchor } = selection.main;
  const inside = (span: Span | null, pos: number) =>
    span !== null && pos >= span.from && pos <= span.to;
  return (
    (inside(open.empty, head) && inside(open.empty, anchor)) ||
    (inside(open.pressedIn, head) && inside(open.pressedIn, anchor))
  );
}

/** The take-back of the open block, for a state, as a transaction after `selection`. */
function takeBackSpec(
  state: EditorState,
  selection: EditorSelection,
): { spec: TransactionSpec; outside: boolean } | null {
  const open = openBlock(state);
  if (!open) return null;
  const takes = openers(state, true);
  const changes = takeBackChanges(state, true);
  if (!changes)
    return { spec: { effects: [setOpenEffect.of(null), endRecordEffect.of(null)] }, outside: true };
  const effects: StateEffect<unknown>[] = [setOpenEffect.of(null), endRecordEffect.of(null)];
  const view = takes?.findLast((taken) => taken.view !== null)?.view;
  if (view) effects.push(setViewModeEffect.of(view));
  // Where the selection's ends stand once the block is gone: not inside text that the caret steps
  // over (the closer of a mark and the line breaks after it, which the open block kept apart).
  const gone = state.update({
    changes,
    selection: selection.map(changes),
    effects: [setOpenEffect.of(null)],
    filter: false,
  }).state;
  const mapped = visibleSelection(gone);
  if (takes) {
    // From the record: outside the history, which goes back to its depth before the first of the
    // Returns, whatever was done and taken back between them.
    const first = takes.at(-1)!;
    effects.push(
      dropStepsEffect.of({
        // A joined Return's step is the deletion's too: that step stays, and only the Return is
        // taken out of it.
        depth: first.depth,
        joined: first.joined,
      }),
    );
    return {
      spec: {
        changes,
        selection: mapped,
        effects,
        annotations: [
          Transaction.addToHistory.of(false),
          takeBackAnnotation.of(true),
          trackedEditAnnotation.of(true),
        ],
      },
      outside: true,
    };
  }
  // An edit of its own, which ⌘Z brings back with the caret inside.
  return {
    spec: {
      changes,
      selection: mapped,
      effects,
      annotations: [
        isolateHistory.of('full'),
        trackedEditAnnotation.of(true),
        takeBackAnnotation.of(true),
        Transaction.userEvent.of('delete.block'),
      ],
    },
    outside: false,
  };
}

/**
 * Takes the open block back when the selection leaves it and the block Return was pressed in, and
 * before the view switches to Plain. A mouse selection waits for the button to come up, so that the
 * text under the pointer doesn't move first; an input method's composition is never interrupted.
 */
const leaving = EditorState.transactionFilter.of((tr) => {
  const start = tr.startState;
  const open = openBlock(start);
  if (!open) return tr;
  if (
    tr.annotation(takeBackAnnotation) ||
    tr.annotation(Transaction.remote) ||
    tr.annotation(openAnnotation) ||
    tr.effects.some((effect) => effect.is(setOpenEffect)) ||
    tr.isUserEvent('input.type.compose')
  ) {
    return tr;
  }
  const toRaw = tr.effects.some((effect) => effect.is(setViewModeEffect) && effect.value === 'raw');
  if (!toRaw && tr.state.field(pointerField)) return tr;
  if (tr.docChanged) {
    // Typing in it fills it; a change elsewhere (a decision) keeps it open, mapped, with the record
    // ended. The caret leaves it with the next transaction.
    return tr;
  }
  if (!toRaw && inOpen(open, tr.newSelection)) return tr;
  const back = takeBackSpec(start, tr.newSelection);
  if (!back) return tr;
  if (back.outside) return [tr, { ...back.spec, sequential: true }];
  // An edit of its own goes into the transaction that moves the caret, so that ⌘Z puts the caret
  // back inside.
  return {
    ...back.spec,
    effects: [...tr.effects, ...((back.spec.effects as StateEffect<unknown>[]) ?? [])],
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * Backspace (or Delete) right after a Return, with the caret where that Return left it: takes it
 * back from the record exactly, as an edit of its own that ⌘Z brings back, with the view it
 * switched from. False when there is no such Return.
 */
export function takeBack(
  view: EditorView,
  userEvent = 'delete.backward.block',
  place?: (state: EditorState) => number | null,
  isolate: 'full' | 'before' | 'none' = 'full',
): boolean {
  const { state } = view;
  const record = state.field(recordField, false) ?? [];
  const last = record.at(-1);
  const { main } = state.selection;
  if (!last || !main.empty || main.head !== last.caret || state.selection.ranges.length > 1) {
    return false;
  }
  // Delete takes a Return back only from the empty block it opened.
  const open = openBlock(state);
  if (place && (!open || main.head < open.empty.from || main.head > open.empty.to)) return false;
  const effects: StateEffect<unknown>[] = [
    poppedEffect.of(null),
    setOpenEffect.of(last.openBefore),
  ];
  if (last.view) effects.push(setViewModeEffect.of(last.view));
  view.dispatch({
    changes: last.changes,
    selection: last.before,
    effects,
    annotations: [
      trackedEditAnnotation.of(true),
      takeBackAnnotation.of(true),
      // ('none': joins the step before it, a take-back that goes on one already made.)
      ...(isolate === 'none' ? [] : [isolateHistory.of(isolate)]),
    ],
    userEvent,
    scrollIntoView: true,
  });
  // Delete: the caret at the start of the next block's text, where the rules put it, in the same
  // step to undo.
  const at = place?.(view.state);
  if (at !== undefined && at !== null) {
    view.dispatch({
      selection: EditorSelection.cursor(at),
      userEvent: 'select',
      scrollIntoView: true,
    });
  }
  return true;
}

/**
 * Takes the open block away as the caret moves to `selection` (given in the offsets of the text
 * with it), as leaving it does: Backspace or Delete in it with no Return to take back. False when
 * nothing is open.
 */
export function closeOpen(view: EditorView, selection: EditorSelection): boolean {
  const back = takeBackSpec(view.state, selection);
  if (!back) return false;
  view.dispatch({ ...back.spec, scrollIntoView: true });
  return true;
}

/**
 * Takes the open block away as an edit in the history, the record ended, for a key that then acts
 * elsewhere and joins this step (⌘↩ with the open block away from the caret, #2464): one ⌘Z brings
 * both back, the block as it was. False when nothing is open or it can't go.
 */
export function takeAwayForKey(view: EditorView): boolean {
  const { state } = view;
  if (!openBlock(state)) return false;
  const changes = takeBackChanges(state, true);
  if (!changes) return false;
  view.dispatch({
    changes,
    selection: state.selection.map(changes),
    effects: [setOpenEffect.of(null), endRecordEffect.of(null)],
    annotations: [
      isolateHistory.of('before'),
      trackedEditAnnotation.of(true),
      takeBackAnnotation.of(true),
      Transaction.userEvent.of('delete.selection'),
    ],
  });
  return true;
}

/** Tells the state when a mouse button goes down in the editor and comes up anywhere. */
const pointer = ViewPlugin.define(
  (view) => {
    const up = () => {
      window.removeEventListener('mouseup', up, true);
      if (view.state.field(pointerField)) view.dispatch({ effects: pointerEffect.of(false) });
    };
    return {
      destroy: () => window.removeEventListener('mouseup', up, true),
      down() {
        if (!openBlock(view.state)) return;
        window.addEventListener('mouseup', up, true);
        view.dispatch({ effects: pointerEffect.of(true) });
      },
    };
  },
  {
    eventHandlers: {
      mousedown(event) {
        if (event.button === 0) this.down();
        return false;
      },
    },
  },
);

/**
 * The open block and the record on the content element, so that the page can be asked:
 * `data-rl-open-block` the open block's line number (none while nothing is open), and
 * `data-rl-returns` how many Returns the record holds. Not a class on the line: the empty
 * paragraph is drawn exactly as a body line, so that the first composed character changes nothing.
 */
const observable = EditorView.contentAttributes.compute(
  [openBlockField, recordField],
  (state): Record<string, string> => {
    const open = openBlock(state);
    const attributes: Record<string, string> = {
      'data-rl-returns': String(state.field(recordField).length),
    };
    if (open) attributes['data-rl-open-block'] = String(state.doc.lineAt(open.empty.from).number);
    return attributes;
  },
);

/** The empty block, the record, and their take-backs. */
export function openBlocks(): Extension {
  return [
    openBlockField,
    madeItems,
    openedDocs,
    seenDocs,
    recordField,
    pointerField,
    reopeningCaret,
    Prec.high(emptiedRefusal),
    Prec.high(leaving),
    Prec.highest(pointer),
    observable,
    // What typing in an open empty item (#1567) or the empty paragraph (#1826) is written
    // against, with Track Changes on.
    openBlockFacet.of((state) => {
      const open = openBlock(state);
      const back = open && !open.line ? takeBackChanges(state) : null;
      return open && back
        ? { back, from: open.empty.from, to: open.empty.to, item: open.item === true }
        : null;
    }),
  ];
}

/** What a new version of the file does to the document, with the open block kept where it can be. */
interface ThroughOpen {
  changes: ChangeSet;
  /** Where the caret goes, when the open block decides it; else null. */
  selection: EditorSelection | null;
  effects: StateEffect<unknown>[];
}

/**
 * A new version of the file while the empty paragraph is open (an agent's edit, a reload): the new
 * text is diffed against `textWithoutOpen`, what the file had, not the live text, and the open block
 * goes back in where it was when the blocks on either side of it survive. Otherwise the caret goes
 * to the end of the block above. Null when nothing is open.
 */
export function throughOpen(state: EditorState, next: Text): ThroughOpen | null {
  const open = openBlock(state);
  const back = takeBackChanges(state);
  if (!open || !back) return null;
  const { doc } = state;
  const base = back.apply(doc);
  const diff = ChangeSet.of(lineChanges(base.toString(), next.toString()), base.length);
  if (diff.empty) return { changes: ChangeSet.empty(doc.length), selection: null, effects: [] };
  const restore = back.invert(doc);
  // Where the open block was taken out, in the file's text, and the blocks on either side.
  let from = base.length;
  let to = 0;
  restore.iterChangedRanges((fromA, toA) => {
    from = Math.min(from, fromA);
    to = Math.max(to, toA);
  });
  if (from > to) from = to = back.mapPos(open.empty.from, -1);
  let above: Line | null = null;
  for (let n = base.lineAt(from).number; n >= 1 && !above; n--) {
    const line = base.line(n);
    if (!BLANK.test(line.text) && line.from < from) above = line;
  }
  let below: Line | null = null;
  for (let n = base.lineAt(to).number; n <= base.lines && !below; n++) {
    const line = base.line(n);
    if (!BLANK.test(line.text) && line.to > to) below = line;
  }
  // The break the open block was in, between the ends of the blocks on either side: a change in
  // it (a block beside it gone, a block put there) takes the open block's place away. Changes in
  // the blocks themselves leave it.
  const gap = { from: above?.to ?? -1, to: below?.from ?? base.length + 1 };
  let survives = true;
  const gone = (line: Line | null) => line !== null && fromA0(line);
  function fromA0(line: Line): boolean {
    let whole = false;
    diff.iterChangedRanges((fromA, toA) => {
      if (fromA < toA && fromA <= line.from && toA >= line.to) whole = true;
    });
    return whole;
  }
  if (gone(above) || gone(below) || open.item || open.line) survives = false;
  diff.iterChangedRanges((fromA, toA) => {
    if (fromA < gap.to && toA > gap.from && (fromA !== toA || (fromA > gap.from && fromA < gap.to)))
      survives = false;
  });
  if (!survives) {
    const changes = back.compose(diff);
    const end = above ? diff.mapPos(above.to, -1) : 0;
    return {
      changes,
      selection: EditorSelection.single(end),
      effects: [setOpenEffect.of(null), endRecordEffect.of(null)],
    };
  }
  const again = restore.map(diff);
  const changes = back.compose(diff).compose(again);
  // The text of the open block's line, as it was taken out, goes back in as a piece.
  let piece = { from: open.empty.from, to: open.empty.from };
  back.iterChanges((fromA, toA) => {
    if (fromA <= open.empty.from && open.empty.from <= toA) piece = { from: fromA, to: toA };
  });
  const start = again.mapPos(diff.mapPos(back.mapPos(piece.from, -1), 1), -1);
  const shift = (pos: number) => start + (pos - piece.from);
  const empty = { from: shift(open.empty.from), to: shift(open.empty.to) };
  const pressedIn = open.pressedIn && {
    from: changes.mapPos(open.pressedIn.from, 1),
    to: changes.mapPos(open.pressedIn.to, -1),
  };
  const { main } = state.selection;
  const inside = main.empty && main.head >= open.empty.from && main.head <= open.empty.to;
  return {
    changes,
    selection: inside ? EditorSelection.single(shift(main.head)) : null,
    effects: [setOpenEffect.of({ empty, pressedIn }), endRecordEffect.of(null)],
  };
}
