// Typing with Track Changes on (design §5.3–§5.5, format §3.6). A transaction filter rewrites the
// author's edits through the format's trackedEdit: typing becomes an insertion, deleting a
// deletion and replacing a substitution, each with the markers and the ledger entry the format
// writes for it, in one transaction, so one Undo takes it back exactly. A tracked edit made in
// Clean switches the view to Redlines, and Plain is read-only while Track Changes is on, because
// typing there could forge or break markers.
//
// With Track Changes off, outside Plain, an edit is an edit of the text itself (format §3.10), which
// the format's untrackedEdit writes: what is typed never becomes part of a pending change, and what
// is deleted is gone for good, with the marks that have no text left. It is one transaction too.
//
// With Track Changes on or off, outside Plain, Backspace and Delete never delete a marker: next to
// hidden text they act on the visible character beyond it, and nothing is typed after the ledger
// at the end of the file.

import { heldByOthers, heldWords } from './held-others.ts';
import { defaultKeymap, toggleBlockComment, toggleComment } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  Facet,
  findClusterBreak,
  type SelectionRange,
  StateEffect,
  type StateCommand,
  StateField,
  Text,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import {
  type Command,
  EditorView,
  type KeyBinding,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import {
  acceptMarks,
  ALERT_LINE,
  applyLedgerOps,
  emptyLedgerMap,
  ledgerEntries,
  type LedgerOp,
  ledgerOps,
  type PayloadMarks,
  setLedgerEntries,
  breakAtTextEnd,
  applyChanges,
  changesIn,
  type EditContext,
  EditError,
  type FormatOp,
  idsIn,
  type MarkRange,
  newId,
  closerRange,
  openerRange,
  parse,
  type Parsed,
  type Person,
  type Range,
  rangeEdge,
  SYNTAX_ONLY,
  type TextChange,
  fineEdit,
  fineEdits,
  gridCaret,
  type MarkdownDialect,
  trackedEdit,
  type Unit,
  type UnitKind,
  unitsOf,
  untrackedEdit,
  loneInlineTag,
  opensUnderBlock,
  readsOtherAtBoundary,
  reject,
  widenedFirstEdits,
  newestView,
  pendingInTheWay,
  TAKES_IN,
  TAKES_THEIRS,
  THEIRS_TAKEN_IN,
  theirsInTheWayOf,
  standsWhole,
  tierOfCode,
} from '@redlines/format';
import type { SyntaxNode } from '@lezer/common';
import { dialectFacet } from '../dialect.ts';
import { mixedFileText } from '../line-breaks.ts';
import { FileView } from './file-view.ts';
import { lineChanges } from '../diff.ts';
import {
  annotationsOfTransaction,
  answeredAlready,
  heldEditEffect,
  holdEdit,
  runOf,
  untrackedAnswerAnnotation,
  untrackedAskFacet,
  untrackedAsking,
  untrackedPlaceField,
  untrackedRunField,
  untrackedTitle,
  type UntrackedReason,
  type UntrackedWords,
} from './ask.ts';
import { AUTOCORRECTION, systemCorrections } from './corrections.ts';
import {
  plainIntent,
  recordedAs,
  recording,
  replaying,
  type TypingIntent,
  type Unnamed,
} from './intent.ts';
import { type FormatIntent, writeFormat } from './format-intent.ts';
import { atomsOf, onlyHidden, pastHidden } from './decorations.ts';
import {
  authorFacet,
  bodyEnd,
  holdViewAnnotation,
  markupViewFacet,
  parsedField,
  plainOnlyFacet,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from './field.ts';
import { picturesOn } from '../picture-line.ts';
import { calloutOf } from '../preview/callout.ts';
import { treeThrough } from '../blocks/structure.ts';

export const setTrackingEffect = StateEffect.define<boolean>();

/**
 * Switches Track Changes as part of a step that changes the text too (Accept All Changes and Stop
 * Tracking): `set` is the new state, and `back` the one that taking the step back, or doing it
 * again, sets. Its inverse swaps the two, so Undo gives back what the person had, and Redo always
 * does what the step did, whatever was switched by hand in between.
 */
export const trackingStepEffect = StateEffect.define<{ set: boolean; back: boolean }>();

/**
 * Whether the author's edits are tracked (design §5.4). It starts on when the file asks for it
 * (`tracking: everyone`, format §5.6).
 */
export const trackingField = StateField.define<boolean>({
  create: (state) =>
    !state.facet(plainOnlyFacet) && state.field(parsedField).ledger.tracking === 'everyone',
  update(on, tr) {
    // A Plain-only file is never tracked.
    if (tr.state.facet(plainOnlyFacet)) return false;
    for (const effect of tr.effects.toReversed()) {
      if (effect.is(setTrackingEffect)) return effect.value;
      if (effect.is(trackingStepEffect)) return effect.value.set;
    }
    return on;
  },
});

/** Comes with an edit that can't be made, such as a tracked change inside code: why, for people. */
export const refusedEditEffect = StateEffect.define<string>();

/** Marks a transaction whose several edits are one change by the author: the marks that Track
 * Changes writes for them share a group, and are decided together (format §3.7). */
export const editGroupAnnotation = Annotation.define<boolean>();

/** A transaction that is made only to learn whether the tracked layer takes it as marks at the grain
 * of the edit, for a key that has another form to try: it is not written as a replacement of a unit
 * (format §3.12), which is the last resort of the last form. */
export const probeAnnotation = Annotation.define<boolean>();

/** A transaction whose edit a key knows no fine form of reads right, though the format's own check
 * takes one: it is written as a replacement of its unit at once (format §3.12). */
export const widenFirstAnnotation = Annotation.define<boolean>();

export const RAW_READ_ONLY =
  'Plain is read-only while Track Changes is on. Turn Track Changes off to edit the source.';

/** Plain shows markers as text, which typing could forge or break while edits are tracked. */
export function rawIsReadOnly(state: EditorState): boolean {
  return state.field(trackingField) && state.field(viewModeField) === 'raw';
}

/** Raw while edits are tracked, where the host asks first and the person can make the edit
 * without tracking (`ask.ts`); without a host that asks, Raw is read-only there. */
function rawAsks(state: EditorState): boolean {
  return rawIsReadOnly(state) && state.facet(untrackedAskFacet) !== null;
}

/** Where tracked edits take their time and the random bytes of new ids from. */
interface EditSource {
  now: () => Date;
  random?: (n: number) => Uint8Array;
}

/** The clock and random source of tracked edits: the system's, unless tests fix them. */
export const editSourceFacet = Facet.define<EditSource, EditSource>({
  combine: (sources) => sources[0] ?? { now: () => new Date() },
});

/** What an edit says when it is tracked and no one is named. The app offers Preferences with it. */
export const NEEDS_AUTHOR = 'Add your name in Preferences to track changes.';

/** The editing author, at the current minute (format §2.4). */
export function contextFor(state: EditorState): EditContext {
  const author = state.facet(authorFacet);
  if (!author) throw new EditError(NEEDS_AUTHOR);
  const { now, random } = state.facet(editSourceFacet);
  return {
    author,
    time: `${now().toISOString().slice(0, 16)}Z`,
    random,
    dialect: state.facet(dialectFacet),
  };
}
/** `blockFormatChanges`, with the intent that wrote them, for the transaction that makes them. */
export function blockFormat(
  state: EditorState,
  range: Range,
  op: FormatOp,
  widening = false,
): { changes: TextChange[]; intent: Unnamed<FormatIntent> } {
  const text = state.doc.toString();
  const tracking = state.field(trackingField);
  const { random } = state.facet(editSourceFacet);
  const editing = state.facet(authorFacet);
  const author = editing ? { handle: editing.handle, name: editing.name } : null;
  if (tracking) {
    const ctx = contextFor(state);
    return writeFormat(text, {
      tracking,
      ranges: [range],
      op,
      writer: widening ? 'tracked' : 'fine',
      author: ctx.author,
      time: ctx.time,
      dialect: state.facet(dialectFacet),
      ...(random ? { random } : {}),
    });
  }
  return writeFormat(text, {
    tracking,
    ranges: [range],
    op,
    author,
    time: '',
    dialect: state.facet(dialectFacet),
    ...(random ? { random } : {}),
  });
}

/** A change of a transaction, in its start document's offsets. */
interface Edit extends TextChange {
  /** The change the main selection ends at, which the caret follows. */
  main: boolean;
}

function editsOf(tr: Transaction): Edit[] {
  const edits: Edit[] = [];
  const { head } = tr.newSelection.main;
  let main = -1;
  tr.changes.iterChanges((from, to, fromB, toB, inserted) => {
    if (fromB <= head && head <= toB) main = edits.length;
    edits.push({ from, to, insert: inserted.toString(), main: false });
  });
  if (main >= 0) edits[main]!.main = true;
  return edits;
}

/** Typing, pasting, dropping, deleting, moving and indenting text: what a person does to it. */
function isUserEdit(tr: Transaction): boolean {
  return ['input', 'delete', 'move', 'indent'].some((event) => tr.isUserEvent(event));
}

/** A command whose changes count as typing, so that Track Changes records them. */
function asInput(command: StateCommand): Command {
  return (view) =>
    command({
      state: view.state,
      dispatch: (tr) =>
        view.dispatch({
          changes: tr.changes,
          selection: tr.selection,
          effects: tr.effects,
          scrollIntoView: tr.scrollIntoView,
          userEvent: 'input.comment',
        }),
    });
}

/**
 * CodeMirror's default keymap. Its comment commands set no user event, so Track Changes would take
 * what they do for a change made by code: here they count as typing.
 */
export const editingKeymap: readonly KeyBinding[] = defaultKeymap.map((binding) => {
  if (binding.run === toggleComment) return { ...binding, run: asInput(toggleComment) };
  if (binding.run === toggleBlockComment) return { ...binding, run: asInput(toggleBlockComment) };
  return binding;
});

/** Edits that would reach past the body stop where it ends. */
function inBody(edits: Edit[], end: number | null): Edit[] {
  if (end === null) return edits;
  return edits.flatMap((edit) => {
    if (edit.to <= end) return [edit];
    const from = Math.min(edit.from, end);
    return from < end || edit.insert ? [{ ...edit, from, to: end }] : [];
  });
}

/**
 * A deletion of all the text between the markers of an inline format (`**a**`, `~~a~~`, a code
 * span) takes the markers too, from the outermost format it empties: what is left, `****`, is no
 * format and no text, and read again it would be something else (#584). Only where that text stands
 * whole in the file (`standsWhole`, the library's test).
 */
function emptiedFormats(state: EditorState, edits: Edit[]): Edit[] {
  const tree = syntaxTree(state);
  // The doc and its newest view, read only when a format is emptied: a keystroke pays nothing.
  let doc: string | undefined;
  let view: ReturnType<typeof newestView> | undefined;
  const whole = (from: number, to: number) => {
    doc ??= state.doc.toString();
    view ??= newestView(doc);
    return standsWhole(doc, from, to, view);
  };
  const widened = edits.map((edit) => {
    if (edit.insert || edit.from >= edit.to) return edit;
    let { from, to } = edit;
    for (let moved = true; moved;) {
      moved = false;
      for (let node: SyntaxNode | null = tree.resolveInner(from, 1); node; node = node.parent) {
        const first = node.firstChild;
        const last = node.lastChild;
        if (
          first &&
          last &&
          first !== last &&
          /Mark$/.test(first.name) &&
          /Mark$/.test(last.name) &&
          first.to === from &&
          last.from === to &&
          /^(StrongEmphasis|Emphasis|Strikethrough|InlineCode)$/.test(node.name) &&
          whole(from, to)
        ) {
          from = node.from;
          to = node.to;
          moved = true;
          break;
        }
      }
    }
    return from === edit.from && to === edit.to ? edit : { ...edit, from, to };
  });
  // Edits that now overlap (several carets) are one.
  const merged: Edit[] = [];
  for (const edit of widened) {
    const previous = merged.at(-1);
    if (previous && edit.from < previous.to) {
      merged[merged.length - 1] = {
        ...previous,
        to: Math.max(previous.to, edit.to),
        insert: previous.insert + edit.insert,
        main: previous.main || edit.main,
      };
    } else merged.push(edit);
  }
  return merged;
}

/** The visible character beside `pos`, past any hidden text, or null at the document's edge. */
function visibleChar(state: EditorState, pos: number, forward: boolean): Range | null {
  const at = pastHidden(state, pos, forward);
  const { doc } = state;
  if (forward ? at >= doc.length : at <= 0) return null;
  const line = doc.lineAt(at);
  // A line break is one character.
  if (at === (forward ? line.to : line.from)) {
    return forward ? { from: at, to: at + 1 } : { from: at - 1, to: at };
  }
  const end = line.from + findClusterBreak(line.text, at - line.from, forward);
  return forward ? { from: at, to: end } : { from: end, to: at };
}

/**
 * Backspace and Delete next to hidden text, which CodeMirror would delete whole because the caret
 * steps over it, delete the visible character beyond it instead (design §5.5).
 */
function pastHiddenText(state: EditorState, edits: Edit[], forward: boolean): Edit[] {
  return edits.flatMap((edit) => {
    if (edit.insert || !onlyHidden(state, edit.from, edit.to)) return [edit];
    const char = visibleChar(state, forward ? edit.to : edit.from, forward);
    return char ? [{ ...edit, ...char }] : [];
  });
}

/**
 * Enter, whose commands delete the spaces after the caret, or before it when they continue a list,
 * keeps them while Track Changes is on: the line break goes after them, the caret to the start of
 * the new line, and no deletion of a space appears beside the break. Spaces that are selected are
 * replaced by the break, as by any key.
 */
function keepingSpaces(tr: Transaction, edits: Edit[]): Edit[] {
  // CodeMirror's Enter commands, and only they, give their edits this user event.
  if (tr.annotation(Transaction.userEvent) !== 'input') return edits;
  const { doc, selection } = tr.startState;
  return edits.map((edit) => {
    // Spaces that are selected are Enter's to replace, as any key replaces them (#1030): only the
    // spaces that Enter itself takes besides, after or before the caret, are kept. Enter's edit may
    // reach past the selection (to the spaces after it, or back to the line's start).
    const range = selection.ranges.find(
      (r) => r.from < r.to && r.from >= edit.from && r.to <= edit.to,
    );
    if (
      range &&
      edit.insert.startsWith('\n') &&
      /^[ \t]+$/.test(doc.sliceString(edit.from, edit.to))
    ) {
      return { ...edit, from: range.from, to: range.to };
    }
    const spaces = edit.from < edit.to && /^[ \t]+$/.test(doc.sliceString(edit.from, edit.to));
    return spaces && edit.insert.startsWith('\n') ? { ...edit, from: edit.to } : edit;
  });
}

/**
 * The markers of a parse, in document order. An opener on a line of its own before a block comes
 * with its carrier, the line break, blank line and prefix after it (format §3.3), which go with it.
 */
function markersOf(parsed: Parsed): Range[] {
  const ranges: Range[] = [];
  for (const { segments } of parsed.marks) {
    for (const segment of segments) {
      ranges.push(openerRange(segment));
      if (segment.close) ranges.push(closerRange(parsed.text, segment.close));
    }
  }
  return ranges.sort((a, b) => a.from - b.from);
}

/**
 * A text as the newest view shows it (format §8): without its markers, the carriers of own-line
 * openers or the ledger. `hidden` holds those, in order, the ones that touch joined.
 */
interface Newest {
  text: string;
  hidden: Range[];
}

function newestOf(parsed: Parsed): Newest {
  const ranges = markersOf(parsed);
  if (parsed.ledgerRange) ranges.push(parsed.ledgerRange);
  const hidden: Range[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const last = hidden.at(-1);
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else hidden.push({ ...range });
  }
  let text = '';
  let pos = 0;
  for (const range of hidden) {
    text += parsed.text.slice(pos, range.from);
    pos = range.to;
  }
  return { text: text + parsed.text.slice(pos), hidden };
}

/** How many characters of the newest text come before `pos`. */
function newestOffset({ hidden }: Newest, pos: number): number {
  let gone = 0;
  for (const range of hidden) {
    if (range.from >= pos) break;
    gone += Math.min(range.to, pos) - range.from;
  }
  return pos - gone;
}

/** What is hidden after `offset` characters of the newest text, if anything. */
function hiddenAt({ hidden }: Newest, offset: number): Range | undefined {
  let gone = 0;
  for (const range of hidden) {
    const at = range.from - gone;
    if (offset <= at) return offset === at ? range : undefined;
    gone += range.to - range.from;
  }
  return undefined;
}

/**
 * The position after `offset` characters of the newest text: before what is hidden there
 * (`side` -1), or after it.
 */
function positionAt({ hidden }: Newest, offset: number, side: -1 | 1): number {
  let gone = 0;
  for (const range of hidden) {
    const at = range.from - gone;
    if (offset < at) break;
    if (offset === at) return side < 0 ? range.from : range.to;
    gone += range.to - range.from;
  }
  return offset + gone;
}

/** How many characters `a` and `b` share at their start. */
function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a.charCodeAt(n) === b.charCodeAt(n)) n++;
  return n;
}

/** How many characters `a` and `b` share at their end, leaving out the first `start` of each. */
function sharedEnd(a: string, b: string, start: number): number {
  let n = 0;
  const most = Math.min(a.length, b.length) - start;
  while (n < most && a.charCodeAt(a.length - 1 - n) === b.charCodeAt(b.length - 1 - n)) n++;
  return n;
}

/** A block's markers at the start of a line: quote marks, a list item's bullet, a heading's. */
const BLOCK_MARKERS = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]|#{1,6})(?=[ \t]|$))+[ \t]*/;

/** The end of the block markers of the line that holds `pos`, when `pos` is inside them; else `pos`. */
function pastBlockMarkers(text: string, pos: number): number {
  const start = text.lastIndexOf('\n', pos - 1) + 1;
  const end = text.indexOf('\n', pos);
  const markers = BLOCK_MARKERS.exec(text.slice(start, end < 0 ? text.length : end))?.[0] ?? '';
  return pos > start && pos < start + markers.length ? start + markers.length : pos;
}

/**
 * Where typed text ends in the newest text after the edit, `next`, given the newest text before it,
 * `old`, and the edit's range there, `from` to `to` (see `caretAfter`).
 */
function typedEnd(old: string, next: string, from: number, to: number, typed: string): number {
  // Text typed inside a block's markers, as between a bullet and its space, goes after them.
  for (const at of new Set([from, pastBlockMarkers(old, from)])) {
    const typedOn = old.slice(0, at) + typed;
    if (next.startsWith(typedOn)) return typedOn.length;
  }
  // The first tracked edit writes the ledger, after which the text ends in one line break.
  const oldText = old.replace(/\n+$/, '');
  let nextText = next.replace(/\n+$/, '');
  // Typed text that reaches the end of the text keeps its own line breaks there.
  if (to >= oldText.length) {
    const breaks = /\n*$/.exec(typed)![0].length;
    nextText = next.slice(0, Math.min(next.length, nextText.length + breaks));
  }
  const kept = nextText.length - Math.max(0, oldText.length - to);
  const differ = nextText.length - sharedEnd(oldText, nextText, sharedStart(oldText, nextText));
  /** How many of the typed text's last characters the newest text has right before `at`. */
  const typedBefore = (at: number) => {
    let n = 0;
    while (
      n < at &&
      n < typed.length &&
      next.charCodeAt(at - 1 - n) === typed.charCodeAt(typed.length - 1 - n)
    ) {
      n++;
    }
    return n;
  };
  return typedBefore(differ) > typedBefore(kept) ? differ : kept;
}

/**
 * Where the caret goes after a tracked edit (format §3.6): after the text typed; before text
 * deleted with Backspace, so that Backspace goes on to the left; and after text deleted otherwise,
 * so that typing then follows it, as a replacement's new text does.
 *
 * It is found in the newest text before and after the edit. The format keeps that text what the
 * edit means, but it may change more than the edit's range: it widens a deletion to a whole link
 * destination or a split's whole break, drops the next block's prefix when typed text joins two
 * blocks, keeps the prefix of a block (`# `, `- `) that typed text repeats or replaces, puts text
 * typed inside a block's markers after them, moves the next item's bullet in front of text typed
 * over a whole item, and with the first tracked edit, which writes the ledger, changes how the text
 * ends.
 *
 * Typed text usually follows the text before the edit, as it was, or the block's markers it was
 * typed inside: then the caret goes right after it. Otherwise, as when the format keeps a prefix in
 * front of it, the texts are compared without the line breaks that end them, except those of typed
 * text that reaches the end: typed text ends where the text after the edit starts again,
 * counted from that end (`kept`), or where the two texts start to agree at that end (`differ`),
 * whichever the typed text ends at, and `kept` when both are. Deleted text starts where the two
 * texts first differ, and no later than the edit.
 *
 * The caret goes before what is hidden there, so that typing goes on inside an insertion, except
 * after typed text that ends a line, when markers on lines of their own open the block below it
 * (format §3.3), as when it splits someone's inserted paragraph: then it goes to that block's text.
 */
function caretAfter(before: Parsed, after: Parsed, edit: TextChange, backward: boolean): number {
  const old = newestOf(before);
  const next = newestOf(after);
  const from = newestOffset(old, edit.from);
  let offset: number;
  if (edit.insert) {
    offset = typedEnd(old.text, next.text, from, newestOffset(old, edit.to), edit.insert);
  } else {
    offset = Math.min(sharedStart(old.text, next.text), from);
  }
  offset = Math.max(0, Math.min(offset, next.text.length));
  const below = edit.insert.endsWith('\n') ? hiddenAt(next, offset) : undefined;
  const opensBlock =
    below !== undefined && (below.from === 0 || after.text[below.from - 1] === '\n');
  // The new text of a replacement that this edit made (format §3.12) starts after its opener: the
  // text typed at its start is in it, not in front of it.
  const hidden = hiddenAt(next, offset);
  const startsNew =
    hidden !== undefined &&
    after.marks.some(
      (mark) =>
        mark.kind === 'sub' &&
        before.ledger.marks[mark.id] === undefined &&
        mark.segments.some((segment) => {
          const from = openerRange(segment).from;
          const line = after.text.slice(after.text.lastIndexOf('\n', from - 1) + 1, from);
          return (
            from === hidden.from &&
            /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:\[[ xX]\][ \t]+)?$/.test(line)
          );
        }),
    );
  const pos = positionAt(
    next,
    offset,
    opensBlock || startsNew || !(edit.insert || backward) ? 1 : -1,
  );
  const end = bodyEnd(after);
  return end === null ? pos : Math.min(pos, end);
}

/**
 * Where the caret at `head` goes after `changes`, a replacement of a unit that the format wrote
 * (format §3.12): in the newest text, which keeps what stands after the caret, the same characters
 * from its end, in the new text of the replacement and not in the old text it holds.
 */
export function caretKeptFromEnd(
  state: EditorState,
  changes: readonly TextChange[],
  head: number,
): number {
  const text = state.doc.toString();
  const before = parse(text);
  const after = parse(applyChanges(text, changes));
  const old = newestOf(before);
  const next = newestOf(after);
  const kept = old.text.length - newestOffset(old, head);
  const offset = Math.max(0, Math.min(next.text.length, next.text.length - kept));
  const pos = positionAt(next, offset, -1);
  const end = bodyEnd(after);
  return end === null ? pos : Math.min(pos, end);
}

/**
 * Where a caret asked for after `needle`, searched from `from`, goes after `changes`, a replacement
 * of a unit that the format wrote (format §3.12): found in the newest text, which keeps the text
 * above the unit as it was, so that the caret lands in the replacement's new text and not in the
 * old text it holds, nor in a copy of the block above that it took in (#2202). Null where `needle`
 * doesn't stand right at `from` in the newest text, before the changes and after them (or, with
 * `typed`, after them only, behind the same text as before).
 */
export function caretAfterNewestText(
  state: EditorState,
  changes: readonly TextChange[],
  from: number,
  needle: string,
  typed = false,
): number | null {
  const text = state.doc.toString();
  const old = newestOf(parse(text));
  const start = newestOffset(old, from);
  const after = parse(applyChanges(text, changes));
  const next = newestOf(after);
  if (!next.text.startsWith(needle, start)) return null;
  // Only text that stands right at `from`: the break after the block above, or, with `typed`, the
  // text the key typed there, which the newest text has after the same text as before (a line
  // break in code whose replacement closed the fenced block, #2284). A caret asked for after text
  // further on is found in the file, as before.
  if (
    !old.text.startsWith(needle, start) &&
    !(typed && next.text.slice(0, start) === old.text.slice(0, start))
  ) {
    return null;
  }
  const found = start;
  const pos = positionAt(next, found + needle.length, 1);
  const end = bodyEnd(after);
  return end === null ? pos : Math.min(pos, end);
}

/** The syntax at a line's start, before its text: quote markers, indentation, a list marker, a
 * checkbox. */
const LINE_SYNTAX = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?/;

/**
 * Where the caret at `head` goes after `changes`, a block change of its own item that the format
 * wrote as a replacement of the list (a widened Tab): on the same line of the newest text, at the
 * same distance from the start of the line's text. The lines above it are as they were, and the
 * lines below (its sub-items, re-indented) count for nothing (#1441 review). Where that line's text
 * is not the same after the change, as the end does (`caretKeptFromEnd`).
 */
export function caretKeptInLine(
  state: EditorState,
  changes: readonly TextChange[],
  head: number,
): number {
  const text = state.doc.toString();
  const after = parse(applyChanges(text, changes));
  const old = newestOf(parse(text));
  const next = newestOf(after);
  const offset = newestOffset(old, head);
  const lineStart = old.text.lastIndexOf('\n', offset - 1) + 1;
  const line = (t: string, from: number) =>
    t.slice(from, (t.indexOf('\n', from) + 1 || t.length + 1) - 1);
  const was = line(old.text, lineStart);
  const lead = LINE_SYNTAX.exec(was)?.[0].length ?? 0;
  const column = offset - lineStart - lead;
  const number = old.text.slice(0, lineStart).split('\n').length - 1;
  let start = 0;
  for (let n = 0; n < number && start !== -1; n++) start = next.text.indexOf('\n', start) + 1 || -1;
  if (column < 0 || start === -1) return caretKeptFromEnd(state, changes, head);
  const now = line(next.text, start);
  const nowLead = LINE_SYNTAX.exec(now)?.[0].length ?? 0;
  if (now.slice(nowLead) !== was.slice(lead)) return caretKeptFromEnd(state, changes, head);
  const pos = positionAt(next, start + nowLead + column, -1);
  const end = bodyEnd(after);
  return end === null ? pos : Math.min(pos, end);
}

interface Tracked {
  /** In the offsets of the text the edits were made to. */
  changes: ChangeSet;
  /** Where the caret goes, when the main edit made a change. */
  caret: number | null;
  /** What the filter was given, for the intent recorded beside these changes. */
  intent?: Omit<TypingIntent, 'id'>;
}

/** Who edits, when, and where the ids come from: what an intent is derived again with. */
interface Replay {
  author: Person | null;
  time: string;
  random: (n: number) => Uint8Array;
}

/**
 * The edits, in offsets of `text` (whose parse is `parsed`), as tracked changes by the editing
 * author. Each goes through trackedEdit on its own, the last first, so the others keep their
 * offsets.
 *
 * @throws EditError when the format refuses an edit, or when its result would start a line with a
 *   marker.
 */
function trackEdits(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  backward: boolean,
  grouped: boolean | string = false,
  widening: boolean | 'first' = false,
  replay?: Replay,
): Tracked {
  const base: EditContext = replay
    ? {
        author: replay.author as Person,
        time: replay.time,
        random: replay.random,
        dialect: state.facet(dialectFacet),
      }
    : contextFor(state);
  // Every id the format draws is kept, so that the edit can be derived again with the same ones.
  const drawing = recording(base.random);
  const tracked = trackEditsWith(state, text, parsed, edits, backward, grouped, widening, {
    ...base,
    random: drawing.random,
  });
  return {
    ...tracked,
    intent: {
      kind: 'typing',
      tracking: true,
      edits,
      backward,
      grouped,
      widening,
      author: base.author,
      time: base.time,
      drawn: drawing.drawn,
    },
  };
}

function trackEditsWith(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  backward: boolean,
  grouped: boolean | string,
  widening: boolean | 'first',
  context: EditContext,
): Tracked {
  let ctx = context;
  // A group of its own for several edits, or the one a caller has made for them.
  if (typeof grouped === 'string') ctx = { ...ctx, group: grouped };
  else if (grouped && edits.length > 1) ctx = { ...ctx, group: newId(idsIn(text), ctx.random) };
  const together = widening === false ? deletedTogether(state, text, parsed, edits, ctx) : null;
  if (together) return together;
  return formatEdits(
    text,
    parsed,
    edits,
    backward,
    (doc, edit, read) => {
      // Text typed beside the hidden markers of a comment's or a highlight's range lands where
      // format §4 says, whichever side of them the caret rests on; the format knows the place.
      const write =
        widening === 'first'
          ? (at: string, change: TextChange, made: typeof ctx) =>
              widenedFirstEdits(at, [change], made).changes
          : widening
            ? trackedEdit
            : (at: string, change: TextChange, made: typeof ctx) => {
                const fine = fineEdit(at, change, made);
                // A fine write that micromark reads otherwise than the newest view is replaced by the
                // write of the whole unit (#597, #601, #588), as the format library writes it; where
                // it refuses (another person's change that no unit can take in, #1519), so do the
                // keys, and the fine write never goes in.
                if (readsOtherAtBoundary(at, [change], fine)) return trackedEdit(at, change, made);
                return fine;
              };
      if (edit.from !== edit.to) return write(doc, edit, ctx);
      const at = rangeEdge(read, edit.from, edit.insert);
      return write(doc, { from: at, to: at, insert: edit.insert }, ctx);
    },
    fileTextFor(state, text),
    true,
    ctx.dialect,
  );
}

/** The file's text where it has line breaks of more than one kind and `text` is the document. */
function fileTextFor(state: EditorState, text: string): string | null {
  const file = mixedFileText(state);
  return file !== null && text === state.doc.toString() ? file : null;
}

/** How many deletions are written together (below it, one at a time, as each is checked). */
const TOGETHER = 8;

/**
 * Many deletions with room between them (the text of the cells of a rectangle that ⌫ clears) as
 * marks, written in one pass: each edit planned and read on its own made a 300-row column take
 * seconds (#456). `fineEdits` makes the per-cell checks of format §3.7 once, for all of them. Null
 * when the edits are not that, or the format refuses them together: then each is written in turn.
 * The caret goes where the last deletion starts; the tracked layer moves it out of hidden text.
 */
function deletedTogether(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  ctx: EditContext,
): Tracked | null {
  if (edits.length < TOGETHER) return null;
  if (
    edits.some(
      (edit, i) =>
        edit.insert !== '' || edit.from >= edit.to || (i > 0 && edit.from <= edits[i - 1]!.to),
    )
  ) {
    return null;
  }
  // A file with line breaks of more than one kind is written on its own text, so that a payload
  // names the kind of each break a deletion takes out (#924, #1057).
  const file = fileTextFor(state, text);
  const view = file === null ? null : new FileView(file);
  const on = view ? view.text : text;
  const onParsed = view ? parse(on) : parsed;
  try {
    const written = fineEdits(
      on,
      view ? edits.map((edit) => ({ ...edit, ...view.changeToFile(edit) })) : edits,
      ctx,
    ).changes;
    const changes = ChangeSet.of(
      view ? written.map((change) => view.changeToDoc(change)) : written,
      text.length,
    );
    const after = parse(applyChanges(on, written), onParsed);
    if (lineStartMarkers(after) > lineStartMarkers(onParsed)) return null;
    const main = edits.find((edit) => edit.main);
    return { changes, caret: main ? changes.mapPos(main.from, -1) : null };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

/**
 * The edits as edits of the text itself, with Track Changes off (format §3.10): what the format's
 * untrackedEdit makes of each, as `trackEdits` does. Who edits is not recorded, so no author is
 * needed; the marks that typed text splits take their ids from the edit source.
 *
 * @throws EditError when the format refuses an edit.
 */
function untrackEdits(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  backward: boolean,
  replay?: Replay,
): Tracked {
  const drawing = recording(replay ? replay.random : state.facet(editSourceFacet).random);
  const { random } = drawing;
  // Who edits is not recorded; a refusal names their own changes "yours".
  const editing = replay ? replay.author : state.facet(authorFacet);
  const author = editing ? { handle: editing.handle, name: editing.name } : undefined;
  const made = formatEdits(
    text,
    parsed,
    edits,
    backward,
    (doc, edit) => untrackedEdit(doc, edit, { random, author, dialect: state.facet(dialectFacet) }),
    fileTextFor(state, text),
    false,
    state.facet(dialectFacet),
  );
  return {
    ...made,
    intent: {
      kind: 'typing',
      tracking: false,
      edits,
      backward,
      grouped: false,
      widening: false,
      author: editing ?? null,
      time: '',
      drawn: drawing.drawn,
    },
  };
}

/**
 * The changes an intent makes on `state`'s text, with the author, time and ids it was recorded
 * with: what the tracking filter wrote for it, byte for byte, on the text it was made on. On other
 * text they are the changes it would have made there, and the ids that are taken there are drawn
 * past.
 *
 * @throws EditError when the format refuses the edits there.
 */
export function deriveIntent(state: EditorState, intent: TypingIntent): ChangeSet {
  const replay: Replay = {
    author: intent.author,
    time: intent.time,
    random: replaying(intent),
  };
  const revert = intent.revert
    ? ChangeSet.of(
        intent.revert.map(({ from, to, insert }) => ({ from, to, insert })),
        state.doc.length,
      )
    : null;
  // The text the edits were made to: the start text, or with a composition taken back.
  const text = revert ? revert.apply(state.doc).toString() : state.doc.toString();
  if (intent.exact) {
    const written = ChangeSet.of(
      intent.edits.map(({ from, to, insert }) => ({ from, to, insert })),
      text.length,
    );
    return revert ? revert.compose(written) : written;
  }
  const parsed = revert ? parse(text, state.field(parsedField)) : state.field(parsedField);
  const made = (
    intent.tracking
      ? trackEdits(
          state,
          text,
          parsed,
          intent.edits,
          intent.backward,
          intent.grouped,
          intent.widening,
          replay,
        )
      : untrackEdits(state, text, parsed, intent.edits, intent.backward, replay)
  ).changes;
  return revert ? revert.compose(made) : made;
}

/**
 * The edits as the changes that `make` gives for each, given the text and its parse, the last
 * first, and where the caret goes. Its refusals say what can't be `tracked`, for tracked changes.
 */
function formatEdits(
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  backward: boolean,
  make: (text: string, edit: TextChange, parsed: Parsed) => TextChange[],
  file: string | null = null,
  tracked = false,
  dialect?: MarkdownDialect,
): Tracked {
  // A file with line breaks of more than one kind is written on its own text, so that the format
  // sees the kind of each break a change takes out (#924); what it writes comes back as the
  // document's changes.
  let view = file === null ? null : new FileView(file);
  let fileParsed = view ? parse(view.text) : null;
  let changes = ChangeSet.empty(text.length);
  let caret: number | null = null;
  let before = parsed;
  for (let i = edits.length - 1; i >= 0; i--) {
    const edit = edits[i]!;
    const mapped = {
      from: changes.mapPos(edit.from, -1),
      to: changes.mapPos(edit.to, -1),
      insert: edit.insert,
    };
    // A part of the keystroke whose text a change of another part took in, as a substitution of a
    // whole construct does, would be lost: the keystroke is refused whole, and says so.
    if (edit.from < edit.to && mapped.from === mapped.to) {
      throw new EditError(
        tracked
          ? "These changes overlap, so they can't be tracked together."
          : 'A part of this edit falls inside a change that another part of it made. Make the changes one at a time.',
        'no-legal-placement',
      );
    }
    let result: TextChange[];
    let fileNext: string | null = null;
    if (view && fileParsed) {
      const made = make(view.text, view.changeToFile(mapped), fileParsed);
      result = made.map((change) => view!.changeToDoc(change));
      if (made.length) fileNext = applyChanges(view.text, made);
    } else {
      result = make(text, mapped, before);
    }
    if (!result.length) continue;
    const step = ChangeSet.of(result, text.length);
    const next = applyChanges(text, result);
    const after = parse(next, before);
    // Where the format puts a marker at the start of a line (format §3.2), a renderer reads the
    // rest of the line as raw HTML. That is the format's to prevent; until it does everywhere, the
    // editor refuses such a change rather than write it.
    if (lineStartMarkers(after) > lineStartMarkers(before)) {
      throw new EditError(
        tracked
          ? "Track Changes can't record this edit."
          : "Redlines can't make this change here yet.",
        'no-legal-placement',
      );
    }
    if (edit.main) {
      // In a grid table the format fits the edit to the grid, and knows where the caret is then.
      caret = gridCaret(text, mapped, next, dialect) ?? caretAfter(before, after, mapped, backward);
    } else if (caret !== null) caret = step.mapPos(caret, -1);
    changes = changes.compose(step);
    text = next;
    before = after;
    if (view && fileNext !== null) {
      fileParsed = parse(fileNext, fileParsed ?? undefined);
      view = new FileView(fileNext);
    }
  }
  return { changes, caret };
}

/** How many markers start a line of text. */
const lineStartMarkers = (parsed: Parsed) =>
  parsed.warnings.filter((warning) => warning.code === 'line-start-marker').length;

/**
 * A transaction's annotations, such as the user event that history groups typing by, whether to
 * add it to the history, and other extensions' own, with the tracked layer's mark.
 */
function annotationsOf(tr: Transaction): Annotation<unknown>[] {
  // CodeMirror reads annotations by type only; a transaction keeps the list in `annotations`.
  const all = (tr as unknown as { annotations?: readonly Annotation<unknown>[] }).annotations;
  return [...(all ?? []), trackedEditAnnotation.of(true)];
}

/** A transaction's edits, rewritten, as a transaction of their own. */
function rewritten(
  tr: Transaction,
  changes: ChangeSet,
  caret: number | null,
  effects: readonly StateEffect<unknown>[] = [],
  intent?: Omit<TypingIntent, 'id'>,
): TransactionSpec {
  // From the transaction's new document back to its start, and on to the rewritten one.
  const mapping = tr.changes.invertedDesc.composeDesc(changes.desc);
  return {
    changes,
    selection: caret === null ? tr.newSelection.map(mapping) : EditorSelection.cursor(caret),
    effects: [...StateEffect.mapEffects(tr.effects, mapping), ...effects],
    annotations: [...annotationsOf(tr), ...(intent ? [recordedAs(intent)] : [])],
    scrollIntoView: tr.scrollIntoView,
  };
}

/**
 * Nothing, with the reason for people; or without one, for a correction the Mac made on its own,
 * which is left out unsaid, as if it hadn't been offered.
 */
function refused(tr: Transaction, error: EditError): TransactionSpec {
  return tr.isUserEvent(AUTOCORRECTION)
    ? {}
    : { effects: refusedEditEffect.of(refusalWords(tr.startState, error)) };
}

/**
 * The words of a refusal for people. An edit that would hide only other people's comments in code
 * names whose comments they are: a comment has nothing to accept, and no question fits (#2465's
 * review). Any other refusal in its own words.
 */
function refusalWords(state: EditorState, error: EditError): string {
  if (error.code !== 'would-hide-marks' || !error.marks?.length) return error.message;
  const parsed = state.field(parsedField);
  const me = state.facet(authorFacet)?.handle;
  const marks = parsed.marks.filter((mark) => error.marks!.includes(mark.id));
  if (marks.length === 0 || marks.some((mark) => mark.kind !== 'cmt' || mark.entry.by === me)) {
    return error.message;
  }
  const who = ownersOf(state, parsed, marks);
  const one = marks.length === 1;
  return `This edit would hide ${who} ${one ? 'comment' : 'comments'} in code, where ${one ? 'it' : 'they'} would no longer be read. Edit the source in Plain with Track Changes off instead.`;
}

/**
 * Edits of `text` (whose parse is `parsed`) as the author's, the way typing makes them: tracked
 * changes with Track Changes on, plain text with it off, in the offsets of `text`. With `group`,
 * the tracked marks share that group. For a change made of several edits and of more than the edits,
 * such as a paste over cells that adds rows (`table/paste.ts`).
 *
 * @throws EditError when the format refuses an edit.
 */
export function authoredChanges(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly TextChange[],
  group?: string,
): ChangeSet {
  return authoredWrite(state, text, parsed, edits, group).changes;
}

/** `authoredChanges`, with the typing intent that wrote them, to record beside them. */
export function authoredWrite(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly TextChange[],
  group?: string,
): { changes: ChangeSet; intent: Omit<TypingIntent, 'id'> } {
  const made = edits.map((edit): Edit => ({ ...edit, main: false }));
  const done = state.field(trackingField)
    ? trackEdits(state, text, parsed, made, false, group ?? made.length > 1)
    : untrackEdits(state, text, parsed, made, false);
  return { changes: done.changes, intent: done.intent! };
}
/** `untrackedChanges`, with the typing intent that wrote them. */
export function untrackedWrite(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly TextChange[],
): { changes: ChangeSet; intent: Omit<TypingIntent, 'id'> } {
  const done = untrackEdits(
    state,
    text,
    parsed,
    edits.map((edit): Edit => ({ ...edit, main: false })),
    false,
  );
  return { changes: done.changes, intent: done.intent! };
}

/**
 * An edit in an empty list item's line right under a line of text (`  - t⏎    - ‸`), which the
 * editor reads as an item and the file as that text's setext underline, so that the format answers
 * it as a line of syntax alone: the same edit as the item's line typed again from the end of the
 * line above, which a replacement of the unit that holds both can write (#1652). Null for any other
 * edit.
 */
function underlineItemEdit(state: EditorState, edit: Edit | undefined): Edit | null {
  // Text typed or pasted there; a deletion in the line is the keys' to answer, as before.
  if (!edit || edit.from !== edit.to || edit.insert === '') return null;
  // Text whose first line starts no item (`- a⏎- b`, `1. a`, `  - a`), and with no line that starts
  // another block (a heading, a quote, a fence, a thematic break, a setext underline, an HTML
  // block), and not a blank or ending in a blank line: an item at its start would write two markers
  // on one line, or move `t` off its own marker, and a block would read otherwise than it shows, so
  // those stay as they were (refused, and asked about where there is a host). A word, lines of plain
  // text, and the items a list paste plans after the empty item's own marker (`a⏎    - b`, #1652)
  // go in as typed.
  // Nor text that starts with a line break, after white space at most (Return's `⏎    - `, a paste
  // of `⏎x`, or of ` ⏎- b`, a no-break space or a form feed first among it): it would put a
  // split under the item's line, which leaves the text out of the list (the reviews of #1706 and
  // #1732).
  const item = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
  const [head = ''] = edit.insert.split('\n');
  if (
    edit.insert.trim() === '' ||
    /\n[ \t]*$/.test(edit.insert) ||
    /^\s*\n/.test(edit.insert) ||
    item.test(head) ||
    /^[ \t]*(?:#{1,6}(?:[ \t]|$)|>|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|=+[ \t]*$|<[a-zA-Z/!?])/m.test(
      edit.insert,
    )
  )
    return null;
  const { doc } = state;
  const line = doc.lineAt(edit.from);
  if (line.number === 1 || edit.to > line.to) return null;
  const bare = line.text.replace(/<!--[^]*?-->/g, '');
  if (!/^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/.test(bare)) return null;
  if (doc.line(line.number - 1).text.trim() === '') return null;
  return {
    from: line.from - 1,
    to: line.to,
    insert:
      `\n${doc.sliceString(line.from, edit.from)}${edit.insert}${doc.sliceString(edit.to, line.to)}`.replace(
        /[ \t]+$/,
        '',
      ),
    main: edit.main,
  };
}

/**
 * The open empty block (`blocks/open.ts`) that typing with Track Changes on is written through: an
 * empty list item that Markdown can't hold at its level yet, as the empty sub-item that Return and
 * Tab open under a line of text, which the file reads as that text's setext underline; or the empty
 * paragraph Return opened, which the file doesn't have. Its line, from start to end, the changes
 * that take it back out of the document with the Returns that opened it, and whether it is an
 * item. Null when neither is open. Provided by the block keys, which keep the open block.
 */
export const openBlockFacet = Facet.define<OpenBlockOf>();

/** The open empty block of a state, as `openBlockFacet` gives it. */
type OpenBlockOf = (
  state: EditorState,
) => { back: ChangeSet; from: number; to: number; item: boolean } | null;

/** What an edit typed in the open empty block is, as an edit of the text without it (`throughOpenBlock`). */
interface OpenBlockEdit {
  /** The changes that take the open block back, from the document to `text`. */
  back: ChangeSet;
  /** The document's text without the open block: the file's. */
  text: Text;
  /** The edit, in the offsets of `text`: the block's line typed again with what was typed in it. */
  edit: Edit;
  /**
   * For the empty paragraph, where the caret goes: after `length` characters from `at` in `text`, as
   * the newest text has them once the edit is in, wherever the insertion stands.
   */
  caret?: { at: number; length: number };
  /** Whether the open block is an empty item (else the empty paragraph). */
  item: boolean;
  /**
   * The empty paragraph is under a callout's marker line (`> [!NOTE]`), with the callout's text
   * right under it: Markdown reads the marker and the text as one paragraph, so a paragraph between
   * them parts it, which only a write of the paragraph whole holds (#2018).
   */
  underCallout?: true;
}

/**
 * An edit typed in the open empty block, with Track Changes on, as the file sees it: the block's
 * line, and the line breaks the Return wrote before it, typed with the edit as one insertion at the
 * end of the text above, in the text without the open block, so that the Return's break is inside
 * the insertion and rejecting it gives the file back as it was before the Return.
 *
 * For an empty item (#1567): the document holds the item's line after the Return's split, where the
 * file would read it as the underline of the text above (a split's break then reaches past it, to
 * the next block). For the empty paragraph (#1826): the document holds its line between two blank
 * lines where the file has one, and the edit written there kept both of them as the file's own, so
 * that rejecting it left two blank lines where the file had one (`a⏎⏎⏎⏎b`). So the edit is written
 * against the file's text, as the text of an input method is against the text before it. Null for
 * any other edit.
 */
function throughOpenBlock(state: EditorState, edits: readonly Edit[]): OpenBlockEdit | null {
  const edit = edits.length === 1 ? edits[0] : undefined;
  if (!edit || edit.insert === '') return null;
  const open = state
    .facet(openBlockFacet)
    .reduce<ReturnType<OpenBlockOf>>((found, of) => found ?? of(state), null);
  if (!open || edit.from < open.from || edit.to > open.to) return null;
  if (!open.item) return throughOpenParagraph(state, open.back, edit);
  // The take-back deletes the line with what the Returns wrote before it (and the ledger's entries
  // for them, which is elsewhere): that deletion is where the line goes again.
  const found: { from: number; to: number; deleted: boolean }[] = [];
  open.back.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA <= open.from && toA >= open.to) {
      found.push({ from: fromA, to: toA, deleted: inserted.length === 0 });
    }
  });
  const range = found[0];
  if (!range?.deleted) return null;
  const { doc } = state;
  // The Return's own split goes with the take-back; anything else in the line is no open block's.
  const line = (
    doc.sliceString(range.from, edit.from) +
    edit.insert +
    doc.sliceString(edit.to, range.to)
  ).replace(/<!--split [^>]*-->/g, '');
  if (line.includes('<!--')) return null;
  const at = open.back.mapPos(range.from, -1);
  return {
    back: open.back,
    text: open.back.apply(doc),
    edit: { from: at, to: at, insert: line, main: edit.main },
    item: open.item,
  };
}

/**
 * A single edit at the start of the block that Return opened an empty paragraph above, in a quote:
 * typed (or deleted) right where the paragraph's take-back ends, or deleting across the
 * whole of it (a Backspace that joins the block to the one above). The take-back, and the edit in the
 * offsets of the file's text, the text without the paragraph, which the file has: written against
 * the document, the edit's old text took the paragraph's lines in, and a rejection wrote them into
 * the file (#2088's second look). Null for any other edit, and where the take-back puts any text
 * back (a replacement the Return wrote).
 */
function belowOpenBlock(
  state: EditorState,
  edits: readonly Edit[],
): { back: ChangeSet; edit: Edit; whole: boolean } | null {
  const edit = edits.length === 1 ? edits[0] : undefined;
  if (!edit || (edit.insert === '' && edit.from === edit.to)) return null;
  const open = state
    .facet(openBlockFacet)
    .reduce<ReturnType<OpenBlockOf>>((found, of) => found ?? of(state), null);
  if (!open || open.item) return null;
  const { doc } = state;
  // Below the open paragraph's line, in a quote (at the top level the file has the fine write as it
  // stands, and in a list item the Return's lines are already out of the file: #2288's first look).
  const line = doc.lineAt(edit.to);
  if (line.number <= doc.lineAt(open.to).number || !/^[ \t]*>/.test(line.text)) {
    return null;
  }
  const ledger = state.field(parsedField).ledgerRange?.from ?? doc.length;
  let start = doc.length;
  let end = -1;
  let inserts = false;
  open.back.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA >= ledger) return;
    if (inserted.length) inserts = true;
    start = Math.min(start, fromA);
    end = Math.max(end, toA);
  });
  if (inserts || end < 0) return null;
  const whole = edit.from <= start && edit.to >= end && edit.from < edit.to;
  if (!whole && edit.from !== end) return null;
  const from = open.back.mapPos(edit.from, -1);
  const to = Math.max(from, open.back.mapPos(edit.to, 1));
  return { back: open.back, edit: { ...edit, from, to }, whole };
}

/**
 * The edit below the open empty paragraph (`belowOpenBlock`), written in the file's text, with the
 * paragraph's lines put back above it (and the ledger entry of a split that made them): the changes
 * from the document as it stands, which leave those lines alone, so that the paragraph is still open
 * where it was and its take-back leaves the file the edit wrote. They are recorded as they are. Null
 * where the write would reach into those lines.
 */
function writtenBelowOpenBlock(
  state: EditorState,
  below: { back: ChangeSet; edit: Edit; whole: boolean },
  write: (text: string, parsed: Parsed) => Tracked,
): Tracked | null {
  const { doc } = state;
  const docText = doc.toString();
  const fileText = below.back.apply(doc);
  const text = fileText.toString();
  const parsed = parse(text);
  const made = write(text, parsed);
  // An edit across the whole paragraph takes it away: the take-back, then the edit in the file.
  if (below.whole) {
    const changes = below.back.compose(made.changes);
    return { changes, caret: made.caret, intent: trackedExact(state, changes) };
  }
  // What the edit wrote starts where it was typed, after the open lines: a write that reaches back
  // past them (an insertion of the author's own above, that it goes on, as a split a Return in the
  // text wrote) would put them after it, into the file (#2088's second look).
  const ledger = parsed.ledgerRange?.from ?? text.length;
  let reachesBack = false;
  made.changes.iterChangedRanges((fromA) => {
    if (fromA < below.edit.from && fromA < ledger) reachesBack = true;
  });
  if (reachesBack) return null;
  // The open lines again, in front of what the edit put in where they were: the take-back's
  // changes undone, but for the ledger's, which the ledger's entries put back below.
  const lines: TextChange[] = [];
  below.back.invert(doc).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA === toA && !inserted.toString().includes('<!-- redlines')) {
      lines.push({ from: fromA, to: toA, insert: inserted.toString() });
    }
  });
  const again = ChangeSet.of(lines, text.length).map(made.changes, true);
  const withLines = again.apply(made.changes.apply(fileText)).toString();
  const entries = ledgerEntries(withLines);
  const before = ledgerEntries(docText);
  const kept = ledgerEntries(text);
  if (entries.unreadable || before.unreadable) return null;
  for (const [id, entry] of before.marks) {
    if (!kept.marks.has(id) && !entries.marks.has(id)) entries.marks.set(id, entry);
  }
  for (const [handle, person] of before.people) {
    if (!entries.people.has(handle)) entries.people.set(handle, person);
  }
  const final = applyChanges(withLines, setLedgerEntries(withLines, entries));
  // The body and the ledger apart: one stretch from the edit to the ledger's change would be taken
  // back as a whole, and another window's letter typed in it would land after the words (#2420).
  // (The blank lines before the ledger go with it: a ledger written new brings one.)
  // The ledger as the file reads it: a line in the body that starts as one does (a fenced sample of
  // the format) is no ledger (#2461).
  const ledgerAt = (text: string) => {
    let at = parse(text).ledgerRange?.from ?? text.length;
    while (at > 0 && text[at - 1] === '\n') at--;
    return at;
  };
  const docLedger = ledgerAt(docText);
  const finalLedger = ledgerAt(final);
  const changes = ChangeSet.of(
    [
      ...lineChanges(docText.slice(0, docLedger), final.slice(0, finalLedger)),
      ...lineChanges(docText.slice(docLedger), final.slice(finalLedger)).map((change) => ({
        ...change,
        from: change.from + docLedger,
        to: change.to + docLedger,
      })),
    ],
    doc.length,
  );
  // The open lines untouched: what the edit wrote is after them.
  let touched = false;
  below.back.iterChanges((from, to) => {
    if (doc.sliceString(from, to).includes('<!-- redlines')) return;
    changes.iterChangedRanges((fromA, toA) => {
      if (fromA < to && toA > from) touched = true;
    });
  });
  if (touched) return null;
  const caret = made.caret === null ? null : again.mapPos(made.caret, 1);
  return { changes, caret, intent: trackedExact(state, changes) };
}

/**
 * The intent of a tracked write made of exact changes: replayed as they are (`exact`), and
 * tracked, so that the history records the marks it wrote and Undo takes them back as the
 * person's own when another person's edit reaches them (#2461). Recorded as untracked, the step
 * kept no marks, and Undo mapped its changes over the other person's markers.
 */
function trackedExact(state: EditorState, changes: ChangeSet): Omit<TypingIntent, 'id'> {
  return { ...plainIntent(state, changes), tracking: true };
}

/**
 * An edit typed in the empty paragraph Return opened, as `throughOpenBlock` writes it: the text that
 * the take-back deletes round the paragraph's line (the Returns' line breaks, and a split of the
 * author's own on the line, as in a quote), typed again with the edit, as one insertion into the
 * file's text, put as far back as it goes (`a<ins>⏎⏎x</ins>⏎⏎b`, the Return's break first). Null
 * where the edit, or what it leaves, isn't text of a paragraph of its own (white space and quote
 * markers alone, which a reader sees as no block, or other markers in the way), or where the
 * take-back keeps line breaks of the file's between what it deletes (Return at the end of a heading
 * with a block right under it): the edit is then written as typed, as it is where the format has no
 * fine form of the insertion (the end of a fence, a setext underline).
 */
function throughOpenParagraph(
  state: EditorState,
  back: ChangeSet,
  edit: Edit,
): OpenBlockEdit | null {
  const { doc } = state;
  const ledger = state.field(parsedField).ledgerRange?.from ?? doc.length;
  let from = doc.length;
  let to = 0;
  let inserts = false;
  back.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA >= ledger) return;
    if (inserted.length) inserts = true;
    from = Math.min(from, fromA);
    to = Math.max(to, toA);
  });
  if (inserts || from > edit.from || to < edit.to) return null;
  const text = back.apply(doc);
  const start = back.mapPos(from, -1);
  const kept = text.sliceString(start, back.mapPos(to, 1));
  const typed = (
    doc.sliceString(from, edit.from) +
    edit.insert +
    doc.sliceString(edit.to, to)
  ).replace(/<!--split [a-z0-9]+-->/g, '');
  // The take-back's deletion whole, with nothing of the file's between its pieces: where Return
  // wrote breaks on both sides of one it had (a heading with a block right under it), the insertion
  // would end in a line break of its own, which typing and deleting at its end then meet.
  if (typed.includes('<!--') || /^[\s>]*$/.test(typed) || kept !== '') return null;
  // Nor a block's syntax alone (`# `, `- ` put in at once): the format writes it as a split of its
  // own with no text in it, which the next Return leaves behind. Typed a character at a time, the
  // marker's first character is text, and the rest goes into its insertion.
  if (
    !/\S/.test(
      typed.replace(/^[\s>]*(?:(?:#{1,6}|[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/, ''),
    )
  )
    return null;
  // The kept text is the start and the end of the typed text, with the insertion between them.
  let head = 0;
  while (head < kept.length && kept[head] === typed[head]) head++;
  if (!typed.endsWith(kept.slice(head)) || typed.length - kept.length < 1) return null;
  let insert = typed.slice(head, typed.length - (kept.length - head));
  let pos = start + head;
  // As far back as it goes: the Return's break goes first, at the end of the text above.
  while (pos > 0 && insert.endsWith('\n') && text.sliceString(pos - 1, pos) === '\n') {
    insert = insert.at(-1) + insert.slice(0, -1);
    pos--;
  }
  // A paragraph of its own: the Return's break, a blank line, first. Where the Return wrote a line
  // of the block above (a single break), the edit is written as typed.
  if (!/^\n[ \t>]*\n/.test(insert)) return null;
  // Not after a table, a picture or a tag alone, whose last line the split would change, but at the
  // end of the file, after its line break, where the writer opens the paragraph under the block with
  // its opener on the line right under it (`opensUnderBlock`, #1847).
  if (!splitsFromText(state, pos) && !opensAtEnd(text, pos, insert)) return null;
  // The caret goes after what was typed, which the insertion may hold line breaks after.
  const length = (doc.sliceString(from, edit.from) + edit.insert).replace(
    /<!--split [a-z0-9]+-->/g,
    '',
  ).length;
  const at = { from: pos, to: pos, insert, main: edit.main };
  const underCallout = calloutParted(state, text, pos, insert);
  return {
    back,
    text,
    edit: at,
    caret: { at: start, length },
    item: false,
    ...(underCallout ? { underCallout } : {}),
  };
}

/**
 * The head of a callout that Markdown reads as the first line of a paragraph with the text under
 * it: a GitHub alert's marker line (`> [!NOTE]`, a title after it), whose quote's syntax is
 * returned, or in a Quarto document a div's opening fence (`::: {.callout-note}`), whose is `''`.
 * Null for any other line.
 */
export function calloutHead(state: EditorState, line: string): string | null {
  const quote = /^(?:[ \t]*>)+[ \t]?/.exec(line)?.[0];
  if (quote) return ALERT_LINE.test(line.slice(quote.length)) ? quote : null;
  return state.facet(dialectFacet) === 'pandoc' && /^:{3,}[ \t]*[^:\s]/.test(line) ? '' : null;
}

/**
 * Whether `insert`, a paragraph put at `pos`, parts a callout's head from its text (`calloutHead`):
 * `pos` is the end of the head's line, the line after it is the callout's text in the same
 * container, and the insertion ends in a blank line, so that the text after it stays a paragraph
 * of the callout.
 */
function calloutParted(state: EditorState, text: Text, pos: number, insert: string): boolean {
  const line = text.lineAt(pos);
  if (pos !== line.to || line.number >= text.lines) return false;
  const quote = calloutHead(state, line.text);
  if (quote === null) return false;
  const next = text.line(line.number + 1).text;
  if (!next.startsWith(quote.trimEnd()) || BLANK_LINE.test(next)) return false;
  return /\n[ \t>]*$/.test(insert) && /^\n[ \t>]*\n/.test(insert);
}

const BLANK_LINE = /^[ \t>]*$/;

/** Whether `insert`, a paragraph break and a line of text at `pos`, the end of the last block of the
 * file's text with its line break after it, is one the writer opens under that block (#1847). */
function opensAtEnd(text: Text, pos: number, insert: string): boolean {
  const typed = /^\n[ \t]*\n([^\n]*)$/.exec(insert)?.[1];
  return (
    typed !== undefined &&
    /^\r?\n\s*(?:<!-- redlines[\s\S]*)?$/.test(text.sliceString(pos)) &&
    opensUnderBlock(text.lineAt(pos).text, typed)
  );
}

/**
 * Whether the paragraph typed below the text that ends at `pos` (the same in the document and in the
 * file's text, since the open paragraph is below it) may start with a split at the end of that text
 * (`throughOpenParagraph`, #1826). Not after a table's last row: with the split rejected and the
 * insertion accepted, the text would stand after the row's last pipe, a cell past the header's that
 * every reader drops, so that what was accepted shows nowhere. Nor after an image alone in its
 * paragraph (`picturesOn`, as the view draws it), which a marker on its line keeps from being a
 * figure (format §3.3), nor after a tag
 * alone on its line, whose HTML block a marker after it makes a paragraph while the change is
 * pending, nor after a Quarto div's closing fence. There the text is written on its own line below the block, as ↓ at the end of the
 * document wrote it (#514), and the block's lines are left as they are. False where the parse
 * hasn't reached `pos`.
 */
function splitsFromText(state: EditorState, pos: number): boolean {
  const tree = treeThrough(state, pos);
  if (tree.length < pos) return false;
  // A Quarto div's closing fence, which a marker after it would keep from closing (#1848).
  if (
    state.facet(dialectFacet) === 'pandoc' &&
    /^[ \t]*:{3,}[ \t]*$/.test(state.doc.lineAt(pos).text)
  ) {
    return false;
  }
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === 'Table') return false;
    // A paragraph, or a task's text, of one line of pictures alone, in any container (#1848).
    if (node.name === 'Paragraph' || node.name === 'Task') {
      const line = state.doc.lineAt(pos);
      return !(firstDrawnLine(state, node) === line.number && picturesOn(state, line));
    }
    if (node.name === 'HTMLBlock') return !loneInlineTag(state.sliceDoc(node.from, pos));
  }
  return true;
}

/**
 * The number of a paragraph's first line as the view draws it: its own first line, or, in an alert,
 * the line after the alert's type (and title), which the view draws as the alert's head (#1848).
 */
function firstDrawnLine(state: EditorState, paragraph: SyntaxNode): number {
  const first = state.doc.lineAt(paragraph.from).number;
  const quote = paragraph.parent;
  const alert = quote && calloutOf(state, quote);
  return alert && state.doc.lineAt(alert.from).number === first ? first + 1 : first;
}

/**
 * A deletion of all the text of a paragraph typed in the empty paragraph Return opened, which the
 * write through it made one insertion of the author's own with the Return's break first
 * (`a<ins><split>⏎⏎x</ins>⏎⏎b`, `throughOpenParagraph`): the paragraph is empty again, as Return
 * left it. Deleting the text alone would leave the split on the break, the file's own (#1826): so
 * the insertion is taken back (`revert`, its rejection, which takes the split's entry with it),
 * and the Return's line breaks are typed again at the end of the text above, where the empty
 * paragraph opens as the Return opened it, the caret in it. Null for any other edit.
 */
function emptiedParagraph(
  state: EditorState,
  edits: readonly Edit[],
): { revert: TextChange[]; edit: Edit } | null {
  const edit = edits.length === 1 ? edits[0] : undefined;
  if (!edit || edit.insert !== '' || edit.from === edit.to) return null;
  const parsed = state.field(parsedField);
  const me = state.facet(authorFacet)?.handle;
  const { doc } = state;
  // An insertion of the author's own, or the new text of a replacement of theirs that the typing
  // went into.
  const mark = parsed.marks.find(
    (m) =>
      (m.kind === 'ins' || m.kind === 'sub') &&
      m.entry.by === me &&
      m.segments.length === 1 &&
      m.segments[0]!.content.from <= edit.from &&
      m.segments[0]!.content.to === edit.to,
  );
  const segment = mark?.segments[0];
  if (!mark || !segment?.close) return null;
  // The author's split, the breaks after it, then the text deleted: the last paragraph of the
  // insertion, which may hold paragraphs before it (a line of room, Return again).
  const before = doc.sliceString(segment.content.from, edit.from);
  const found = /<!--split ([a-z0-9]+)-->(\n[ \t>]*\n[ \t>]*)$/.exec(before);
  if (!found || doc.sliceString(edit.from, edit.to).includes('<!--')) return null;
  const split = parsed.marks.find((m) => m.id === found[1]);
  if (split?.kind !== 'split' || split.entry.by !== me) return null;
  // The text of a block of the top level or of a quote: in a list, the open paragraph's take-back
  // reads the list round it, which the plain breaks would make another (loose or tight). The
  // insertion stands at the end of the text above, or, written on a line of its own (an opener
  // with its carrier), its text starts a line.
  const line = doc.lineAt(segment.carrier ? segment.content.from : segment.open.from);
  const above = segment.carrier
    ? doc.sliceString(line.from, segment.content.from + 1)
    : doc.sliceString(line.from, segment.open.from);
  if (!/\S/.test(above) || /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|^[ \t]/.test(above))
    return null;
  const breaks = found[2]!;
  // The breaks go in after the splits that stand right after the mark's closer (the author's own
  // split of the text above, which the insertion stood in front of), as Return put them.
  let after = segment.close.to;
  for (let next; (next = /^<!--split [a-z0-9]+-->/.exec(doc.sliceString(after, after + 40)));) {
    after += next[0].length;
  }
  // A paragraph of its own: a blank line, or the end of the body, after it (a deletion of the
  // break after it, Delete at its end, joined the next block into it).
  const rest = doc.sliceString(after, Math.min(doc.length, after + 200));
  const ledger = parsed.ledgerRange?.from ?? doc.length;
  if (after < ledger && !/^\n[ \t>]*\n/.test(rest)) return null;
  try {
    if (found.index === 0) {
      if (mark.kind !== 'ins' || segment.carrier) return null;
      // All of the insertion: it goes, and the breaks go in where it stood, at the end of the text
      // above.
      const revert = reject(doc.toString(), mark.id);
      const at = segment.open.from + (after - segment.close.to);
      return { revert, edit: { from: at, to: at, insert: breaks, main: edit.main } };
    }
    // Its last paragraph: the split and the text go, with the split's entry, and the breaks go in
    // after the mark's closer.
    const entry = reject(doc.toString(), split.id).filter((change) => change.from >= ledger);
    const gone = { from: segment.content.from + found.index, to: edit.to, insert: '' };
    const at = after - (gone.to - gone.from);
    return {
      revert: [gone, ...entry],
      edit: { from: at, to: at, insert: breaks, main: edit.main },
    };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

/** Whether the text that `changes` delete holds a mark, or a part of one, that isn't the editing
 * author's own: its marker would be folded into the author's widened write. */
function foldsOthers(changes: ChangeSet, parsed: Parsed, state: EditorState): boolean {
  const author = state.facet(authorFacet)?.handle;
  let folds = false;
  changes.iterChangedRanges((fromA, toA) => {
    for (const mark of parsed.marks) {
      if (mark.entry.by === author) continue;
      for (const segment of mark.segments) {
        const to = segment.close?.to ?? segment.content.to;
        if (segment.open.from < toA && to > fromA) folds = true;
      }
    }
  });
  return folds;
}

/** A callout's stretch of the text, for a write under its head (`calloutExcerpt`). */
interface CalloutExcerpt {
  /** The stretch's text, and the ledger with the blank line before it where the file has one. */
  text: string;
  /** Where the stretch starts and ends in the take-back's text. */
  from: number;
  to: number;
  /** Where the body ends, in the take-back's text: before the ledger's blank line, or at the end. */
  end: number;
  /** Whether the file has a ledger, which the stretch's text carries. */
  ledger: boolean;
}

const EXCERPT_MOST = 65_536;

const EXCERPT_BLANK = /^[ \t]*$/;

/**
 * For tests: whether a write under a callout's head is made in the callout's stretch (`on`), and how
 * many were (`taken`). Off, the whole text is written, as before #2176: the differential of the two
 * holds them to the same bytes (#2183).
 */
export const excerptWrites = { on: true, taken: 0 };

/**
 * The stretch of the text the open paragraph's take-back leaves that a write under a callout's head
 * reads (#2176): the callout (an alert's quote, or a Quarto div to its closing fence), the block
 * before it and the block after it, with the ledger after them. The write and its checks read only
 * that, so that a keystroke in the paragraph costs what the callout costs, not what the file does.
 * Null where the stretch can't be told apart from the rest by its lines alone (the callout indented
 * or in a list, a fence of code or an HTML comment that may run across a blank line, a stretch of
 * more than 64 KB), or from the rest by its marks (a mark, a move or a group with a part on each
 * side of its edge, a file the parser read with a warning, or joined from several): the whole text
 * is written then.
 */
function calloutExcerpt(state: EditorState, through: OpenBlockEdit): CalloutExcerpt | null {
  if (!excerptWrites.on) return null;
  const { text, back } = through;
  const parsed = state.field(parsedField);
  if (parsed.warnings.length > 0 || parsed.earlierLedgers.length > 0) return null;
  // Where the body ends: at the ledger's blank line, or, with no ledger yet, at the text's end, where
  // the format writes one.
  const ledgerRange = parsed.ledgerRange;
  const ledger = ledgerRange ? back.mapPos(ledgerRange.from, 1) : text.length;
  const head = text.lineAt(through.edit.from);
  if (!/^(?:>|:{3})/.test(head.text)) return null;
  const blank = (n: number) => EXCERPT_BLANK.test(text.line(n).text);
  // The body's last line: the ledger's range starts at its end.
  const last = text.lineAt(ledger).number;
  // Up: the callout's first line, then the block before it.
  let first = head.number;
  while (first > 1 && !blank(first - 1)) first--;
  while (first > 1 && blank(first - 1)) first--;
  while (first > 1 && !blank(first - 1)) first--;
  // Down: the end of the callout (a Quarto div's closing fence), then the block after it.
  let end = head.number;
  if (head.text.startsWith(':')) {
    let depth = 0;
    for (; end <= last; end++) {
      const line = text.line(end).text;
      if (/^:{3,}[ \t]*$/.test(line)) depth--;
      else if (/^:{3,}/.test(line)) depth++;
      if (depth === 0) break;
    }
    if (depth !== 0) return null;
  }
  while (end < last && !blank(end + 1)) end++;
  while (end < last && blank(end + 1)) end++;
  while (end < last && !blank(end + 1)) end++;
  const from = text.line(first).from;
  const to = text.line(end).to;
  if (to > ledger || to - from > EXCERPT_MOST) return null;
  const stretch = text.sliceString(from, to);
  // A fence of code, or an HTML comment open at a line's end, may hold blank lines: the blocks
  // would be read otherwise than in the file.
  if (/^[ \t>]*(?:```|~~~)/m.test(stretch)) return null;
  if (stretch.split('<!--').length !== stretch.split('-->').length) return null;
  if (!apartAtEdges(parsed, back, from, to)) return null;
  const tail = ledgerRange ? text.sliceString(ledger) : '';
  return { text: `${stretch}${tail}`, from, to, end: ledger, ledger: !!ledgerRange };
}

/**
 * Whether every mark of the file stands wholly inside the stretch from `from` to `to` (in the
 * take-back's text) or wholly outside it, and every move and every group with a part inside has
 * all its parts inside (#2183): a write in the stretch then reads every mark it decides with.
 */
function apartAtEdges(parsed: Parsed, back: ChangeSet, from: number, to: number): boolean {
  const sides = new Map<string, boolean>();
  for (const mark of parsed.marks) {
    let side: boolean | null = null;
    for (const segment of mark.segments) {
      const start = back.mapPos(segment.open.from, 1);
      const end = back.mapPos(segment.close?.to ?? segment.content.to, -1);
      const here = start >= from && end <= to ? true : end <= from || start >= to ? false : null;
      if (here === null || (side !== null && side !== here)) return false;
      side = here;
    }
    sides.set(mark.id, side ?? false);
  }
  // The marks in payloads stand where their owners do.
  const all: [MarkRange, boolean][] = parsed.marks.map((mark) => [mark, sides.get(mark.id)!]);
  const walk = (payloads: readonly PayloadMarks[]) => {
    for (const payload of payloads) {
      const side = sides.get(payload.owner);
      if (side === undefined) continue;
      for (const mark of payload.marks) {
        if (!sides.has(mark.id)) sides.set(mark.id, side);
        all.push([mark, side]);
      }
      walk(payload.payloads);
    }
  };
  walk(parsed.payloads);
  const groups = new Map<string, boolean>();
  for (const [mark, side] of all) {
    const { move, group } = mark.entry;
    if (move !== undefined && sides.get(move) !== side) return false;
    if (group !== undefined) {
      if (groups.has(group) && groups.get(group) !== side) return false;
      groups.set(group, side);
    }
  }
  return true;
}

/** The ids of the marks a parse read, in the body and in payloads. */
function idsRead(parsed: Parsed): Set<string> {
  const ids = new Set(parsed.marks.map((mark) => mark.id));
  const walk = (payloads: readonly PayloadMarks[]) => {
    for (const payload of payloads) {
      for (const mark of payload.marks) ids.add(mark.id);
      walk(payload.payloads);
    }
  };
  walk(parsed.payloads);
  return ids;
}

/**
 * The write through the open paragraph's take-back under a callout's head, in the callout's
 * stretch of the text (`calloutExcerpt`), mapped back to the whole text: what `track` writes
 * there, with the same checks, which read only the stretch and the ledger (#2176).
 */
function trackExcerpt(
  start: EditorState,
  through: OpenBlockEdit,
  excerpt: CalloutExcerpt,
  widening: boolean | 'first',
  tr: Transaction,
  backward: boolean,
): Tracked {
  const { text, from, to, end } = excerpt;
  const parsed = parse(text);
  const edit = { ...through.edit, from: through.edit.from - from, to: through.edit.to - from };
  const made = trackEdits(
    start,
    text,
    parsed,
    [edit],
    backward,
    tr.annotation(editGroupAnnotation) === true,
    widening,
  );
  if (!through.item && deletesBody(made.changes, parsed)) {
    if (foldsOthers(made.changes, parsed, start)) throw new FoldsOthers();
  }
  // The body's changes in the whole text, moved by where the stretch starts. The ledger's are not
  // taken: the stretch's ledger is written again from the marks the stretch holds, and drops the
  // entries of every other (#2183). Where the stretch ends before the body does, a change at its end
  // or after it is no write of the stretch alone: the whole text is written instead.
  const length = to - from;
  const atEnd = to === end;
  const comment = excerpt.ledger ? text.indexOf('<!-- redlines', length) : -1;
  const mapped: TextChange[] = [];
  let apart = false;
  made.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const insert = inserted.toString();
    // With no ledger yet, the format adds one at the stretch's end, as at the file's: it is written
    // at the file's below.
    if (!excerpt.ledger && fromA === length && toA === length && /^\n\n<!-- redlines/.test(insert))
      return;
    if (toA < length || (toA === length && (fromA < length || atEnd))) {
      mapped.push({ from: fromA + from, to: toA + from, insert });
    } else if (comment < 0 || fromA < comment) apart = true;
  });
  if (apart) throw new ExcerptApart();
  const after = made.changes.apply(Text.of(text.split('\n'))).toString();
  // The ledger: the whole file's, with the entries the write adds or changes, and without those of
  // the stretch's marks it takes away; then written as every edit writes it, in the order of the
  // body, which reads the whole body's markers once.
  const read = idsRead(parsed);
  const was = ledgerEntries(text);
  const ops: LedgerOp[] = [];
  for (const op of ledgerOps(was, ledgerEntries(after))) {
    if (op.op === 'removeMark') {
      if (read.has(op.id)) ops.push(op);
    } else if (op.op === 'addMark' || op.op === 'addPerson') ops.push(op);
    else throw new ExcerptApart();
  }
  // The stretch's text carries the file's whole ledger.
  const whole = excerpt.ledger ? was : emptyLedgerMap();
  if (whole.unreadable) throw new ExcerptApart();
  const body = ChangeSet.of(mapped, through.text.length);
  const bodyText = body.apply(through.text).toString();
  let ledger: TextChange[];
  try {
    ledger = setLedgerEntries(bodyText, applyLedgerOps(whole, ops));
  } catch (error) {
    if (error instanceof EditError) throw new ExcerptApart();
    throw error;
  }
  const changes = body.compose(ChangeSet.of(ledger, bodyText.length));
  excerptWrites.taken++;
  let caret: number | null = made.caret === null ? null : made.caret + from;
  if (through.caret && made.caret !== null) {
    // In the newest text, which holds the typed text whole wherever the insertion stands.
    const offset = newestOffset(newestOf(parsed), through.caret.at - from) + through.caret.length;
    const parsedAfter = parse(after, parsed);
    const pos = positionAt(newestOf(parsedAfter), offset, -1);
    const bodyEndAfter = bodyEnd(parsedAfter);
    caret = (bodyEndAfter === null ? pos : Math.min(pos, bodyEndAfter)) + from;
  }
  const revert: TextChange[] = [];
  through.back.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    revert.push({ from: fromA, to: toA, insert: inserted.toString() });
  });
  return {
    changes: through.back.compose(changes),
    caret,
    ...(made.intent ? { intent: { ...made.intent, edits: [through.edit], revert } } : {}),
  };
}

/** A write in a callout's stretch that changes the text between the stretch and the ledger. */
class ExcerptApart extends Error {}

/**
 * Whether a mark that isn't the editing author's stands in the paragraph of a callout's head that
 * the open paragraph parts (`calloutParted`), from the head's line to the end of the text under it,
 * or touches it at either edge: in the text the open paragraph's take-back leaves.
 */
function othersAtHead(state: EditorState, through: OpenBlockEdit): boolean {
  const { text } = through;
  const head = text.lineAt(through.edit.from);
  let end = head;
  while (end.number < text.lines && !BLANK_LINE.test(text.line(end.number + 1).text)) {
    end = text.line(end.number + 1);
  }
  const author = state.facet(authorFacet)?.handle;
  // The marks of the text the take-back leaves: the same as the document's outside the open
  // paragraph, which holds none of its own. In the callout's stretch, where there is one (#2176).
  const excerpt = calloutExcerpt(state, through);
  const shift = excerpt?.from ?? 0;
  const marks = excerpt
    ? parse(excerpt.text).marks
    : parse(text.toString(), state.field(parsedField)).marks;
  const [from, to] = [head.from - 1 - shift, end.to + 1 - shift];
  return marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.segments.some(
        (segment) => segment.open.from <= to && (segment.close?.to ?? segment.content.to) >= from,
      ),
  );
}

/** The write through the open paragraph's take-back, turned down for the write as typed. */
class ThroughRefused extends Error {}

/** The widened write under a callout's marker, turned down: it would fold another person's pending
 * change into the author's replacement (#2018). */
class FoldsOthers extends Error {}

/** Whether tracked changes delete any of the body of `text` (the ledger's own changes aside). */
function deletesBody(changes: ChangeSet, parsed: Parsed): boolean {
  const ledger = parsed.ledgerRange?.from ?? Infinity;
  let deletes = false;
  changes.iterChangedRanges((fromA, toA) => {
    if (fromA < toA && fromA < ledger) deletes = true;
  });
  return deletes;
}

/**
 * The author's edits as tracked changes; or, where no mark and no unit holds them, the question
 * whether to make them without tracking; or nothing, with the reason, when they can't be made.
 * `plain` are the edits as the filter gives them to an edit made without tracking.
 */
function trackedSpec(
  tr: Transaction,
  edits: Edit[],
  backward: boolean,
  plain: Edit[],
): TransactionSpec | readonly (Transaction | TransactionSpec)[] {
  const start = tr.startState;
  let tracked: Tracked | null = null;
  // Typed in the open empty block: written against the text without it, then put after its
  // take-back.
  let through = throughOpenBlock(start, edits);
  const track = (widening: boolean | 'first', these: readonly Edit[] = edits): Tracked => {
    // Under a callout's head, written in the callout's stretch of the file and mapped back (#2176).
    const excerpt = through?.underCallout ? calloutExcerpt(start, through) : null;
    if (through && excerpt) {
      try {
        return trackExcerpt(start, through, excerpt, widening, tr, backward);
      } catch (error) {
        if (!(error instanceof ExcerptApart)) throw error;
      }
    }
    const text = through ? through.text.toString() : start.doc.toString();
    const parsed = through ? parse(text, start.field(parsedField)) : start.field(parsedField);
    const made = trackEdits(
      start,
      text,
      parsed,
      through ? [through.edit] : these,
      backward,
      tr.annotation(editGroupAnnotation) === true,
      widening,
    );
    if (!through) return made;
    // In the empty paragraph, a write that would replace a unit of the text round it to hold the
    // Return's break is turned down: the edit is written as typed instead, in the document as it
    // stands (#1826).
    // Under a callout's marker the paragraph's write is the write of the marker's paragraph whole,
    // the author's own (#2018): taken, where it folds no other person's pending change in.
    if (!through.item && deletesBody(made.changes, parsed)) {
      if (!through.underCallout) throw new ThroughRefused();
      if (foldsOthers(made.changes, parsed, start)) throw new FoldsOthers();
    }
    let { caret } = made;
    if (through.caret && caret !== null) {
      // In the newest text, which holds the typed text whole wherever the insertion stands.
      const offset = newestOffset(newestOf(parsed), through.caret.at) + through.caret.length;
      const after = parse(made.changes.apply(through.text).toString(), parsed);
      const pos = positionAt(newestOf(after), offset, -1);
      const end = bodyEnd(after);
      caret = end === null ? pos : Math.min(pos, end);
    }
    const revert: TextChange[] = [];
    through.back.iterChanges((from, to, _fromB, _toB, inserted) => {
      revert.push({ from, to, insert: inserted.toString() });
    });
    return {
      ...made,
      changes: through.back.compose(made.changes),
      caret,
      ...(made.intent ? { intent: { ...made.intent, revert } } : {}),
    };
  };
  // All the text of a paragraph typed in the empty paragraph deleted: the paragraph empty again, as
  // Return left it (`emptiedParagraph`). Its line breaks are the open paragraph's, which the file
  // never gets: they go in as they are, as Return wrote them.
  const emptied = through ? null : emptiedParagraph(start, edits);
  if (emptied) {
    const revert = ChangeSet.of(emptied.revert, start.doc.length);
    const breaks = ChangeSet.of(emptied.edit, revert.newLength);
    tracked = {
      changes: revert.compose(breaks),
      caret: emptied.edit.from + emptied.edit.insert.length,
      intent: { ...plainIntent(start, breaks), revert: emptied.revert },
    };
  }
  // The empty paragraph's write through its take-back is tried alone first; where it has no fine
  // form, the edit is written as before, in the document as it stands.
  let held: EditError | null = null;
  // Under a callout's head with another person's pending change in the head's paragraph, or at its
  // edges, no write of the author's holds the break without reading otherwise in some order of
  // decisions: the person is asked first (#2018).
  if (through?.underCallout && !tracked && othersAtHead(start, through)) {
    held = breakAtTextEnd();
    through = null;
  }
  if (through && !through.item && !tracked) {
    try {
      // Under a callout's head the paragraph has no fine form: it is written as the author's
      // replacement of the head's paragraph at once (#2018).
      const first = through.underCallout || tr.annotation(widenFirstAnnotation) === true;
      tracked = track(first ? 'first' : false);
    } catch (error) {
      const turnedDown =
        error instanceof EditError ||
        error instanceof ThroughRefused ||
        error instanceof FoldsOthers;
      if (!turnedDown) throw error;
      // Where no write of the paragraph holds it (it would fold another person's pending change in,
      // or one ends at its edge), the person is asked to make the edit without tracking: written as
      // typed in the document as it stands, the open paragraph's line breaks would be the file's
      // own, which a rejection leaves behind.
      if (through.underCallout) held = error instanceof EditError ? error : breakAtTextEnd();
      if (!tracked) through = null;
    }
  }
  // Typed at the start of the block that Return opened an empty paragraph above, in a quote or a list
  // item (#2003): written in the file's text, without the paragraph, and the paragraph's lines put
  // back above it, so that the take-back leaves the file Track Changes off gives, accepted. Written
  // next to the Return's lines, the letter's insertion took them in, into the file.
  const below = through || tracked ? null : belowOpenBlock(start, edits);
  if (below) {
    try {
      tracked = writtenBelowOpenBlock(start, below, (text, parsed) =>
        trackEdits(
          start,
          text,
          parsed,
          [below.edit],
          backward,
          tr.annotation(editGroupAnnotation) === true,
        ),
      );
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  try {
    if (held) throw held;
    try {
      tracked ??= tr.annotation(widenFirstAnnotation) === true ? track('first') : track(false);
    } catch (error) {
      // No fine form: the unit that holds the edit is replaced, unless a key has another form to
      // try first.
      if (!(error instanceof EditError)) throw error;
      // (Several edits are composed by position, which a replacement moves: they stay refused.)
      if (edits.length > 1) throw error;
      if (tr.annotation(probeAnnotation) === true) {
        // But in an empty item the file reads as the underline of the text above (#1652), the
        // item's line typed again (below) is the only form the edit has: a list paste's plan,
        // whose other form is the paste as text, takes it.
        const again = error.message === SYNTAX_ONLY ? underlineItemEdit(start, edits[0]) : null;
        if (!again) throw error;
        tracked = track(true, [again]);
      } else {
        try {
          tracked = track(true);
        } catch (wider) {
          // Typed in an empty item the file reads as the underline of the text above (#1652): the
          // edit is the item's line typed again after that text's end, which the unit's
          // replacement holds.
          const again =
            wider instanceof EditError && wider.message === SYNTAX_ONLY
              ? underlineItemEdit(start, edits[0])
              : null;
          if (!again) throw wider;
          tracked = track(true, [again]);
        }
      }
    }
  } catch (error) {
    if (error instanceof EditError) {
      // Front matter takes no mark: the person is asked first (design §3.1), where there is a host
      // to ask. A correction the Mac made on its own is left out unsaid.
      if (
        error.code === 'front-matter' &&
        start.facet(untrackedAskFacet) &&
        !tr.isUserEvent(AUTOCORRECTION)
      ) {
        return askedAbout(tr, edits, backward);
      }
      // No mark and no unit holds it (format §3.13): asked about, in the words of the refusal, and
      // made without tracking on Make Edit (#1601). A key that has another form to try is refused
      // here, and tries it.
      if (
        asksFirst(error) &&
        start.facet(untrackedAskFacet) &&
        !tr.isUserEvent(AUTOCORRECTION) &&
        tr.annotation(probeAnnotation) !== true
      ) {
        const asked = askedUntrackable(tr, plain, backward, error.message);
        if (asked) return asked;
      }
      // Another person's pending change in its way: asked whether to accept it, and the edit is
      // tracked after (#1601). So is an edit on a definition's lines that their change is in every
      // unit of, where it can't be made untracked either (#1997).
      if (
        (pendingInTheWay(error) || theirsInTheWayOf(error)) &&
        start.facet(untrackedAskFacet) &&
        !tr.isUserEvent(AUTOCORRECTION) &&
        tr.annotation(probeAnnotation) !== true
      ) {
        const asked = acceptedTracked(tr, edits, backward, error);
        if (asked) return asked;
        // On a lazy line, where the edit can't be tracked after their change is accepted either:
        // asked to be made without tracking, which keeps their change as it is (#2445).
        if (error.message === THEIRS_TAKEN_IN) {
          const untracked = askedUntrackable(tr, plain, backward, TAKES_IN);
          if (untracked) return untracked;
        }
      }
      return refused(tr, error);
    }
    throw error;
  }
  if (tracked.changes.empty) return {};
  const toRedlines =
    tr.annotation(holdViewAnnotation) !== true && suggests(start, start.doc, edits, tracked.changes)
      ? [setViewModeEffect.of(start.facet(markupViewFacet))]
      : [];
  return rewritten(tr, tracked.changes, tracked.caret, toRedlines, tracked.intent);
}

/**
 * Whether an edit that the tracked layer refused with `error` is asked about, to be made without
 * tracking: any refusal that a replacement of a unit is tried for (a mark that can't stand there,
 * code, a pending change that a mark would change), and none that no write sets right (an unreadable
 * ledger, Redlines' own markup in the text, an author nobody named), which stay refusals. Another
 * person's pending change in the edit's way is for the person to accept, not to edit around without
 * tracking (`pendingInTheWay`): they are asked whether to accept it (`acceptedTracked`, #1601).
 */
const asksFirst = (error: EditError): boolean =>
  tierOfCode(error.code) === 'widen' && !pendingInTheWay(error);

/**
 * An edit that can't be tracked, and that no unit holds (format §3.13): held for the sheet, whose
 * title says what can't be tracked (`why`), or made at once without tracking when the person
 * answered already. Null when it can't be made without tracking either, so that the refusal stands
 * and nobody is asked a question whose yes would be refused.
 */
function askedUntrackable(
  tr: Transaction,
  edits: Edit[],
  backward: boolean,
  why: string,
): TransactionSpec | readonly (Transaction | TransactionSpec)[] | null {
  const start = tr.startState;
  let made: Tracked;
  try {
    made = untrackEdits(start, start.doc.toString(), start.field(parsedField), edits, backward);
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
  const title = untrackedTitle(why);
  const now = Date.now();
  if (!answeredAlready(start, 'untrackable', now, title)) {
    return holdEdit(tr, 'untrackable', annotationsOfTransaction(tr), { title });
  }
  const spec = untrackedResult(tr, made);
  const ran = { effects: runOf('untrackable', now, title), sequential: true };
  return Array.isArray(spec)
    ? [...(spec as readonly (Transaction | TransactionSpec)[]), ran]
    : [spec as TransactionSpec, ran];
}

/** An edit in front matter: made at once without tracking when the person answered already, and
 * held for the sheet when not. */
function askedAbout(
  tr: Transaction,
  edits: Edit[],
  backward: boolean,
): TransactionSpec | readonly (Transaction | TransactionSpec)[] {
  const now = Date.now();
  if (!answeredAlready(tr.startState, 'front-matter', now)) {
    return holdEdit(tr, 'front-matter', annotationsOfTransaction(tr));
  }
  const made = untrackedSpec(tr, edits, backward);
  const ran = { effects: runOf('front-matter', now), sequential: true };
  return Array.isArray(made)
    ? [...(made as readonly (Transaction | TransactionSpec)[]), ran]
    : [made as TransactionSpec, ran];
}

/**
 * Whether a tracked edit made in Clean suggests something, which switches the view to the markup view so
 * that suggestions are never invisible to their author (design §5.3): whether the format wrote
 * more than the plain edit would have, unlike a line break at the end of a paragraph.
 */
function suggests(state: EditorState, doc: Text, edits: readonly Edit[], tracked: ChangeSet) {
  if (state.field(viewModeField) !== 'clean') return false;
  return !tracked.apply(doc).eq(ChangeSet.of(edits, doc.length).apply(doc));
}

/** The unit the edits are in, as the sheet names it. */
const UNIT_WORDS: Record<UnitKind, string> = {
  block: 'paragraph',
  code: 'code block',
  table: 'table',
  item: 'list item',
  list: 'list',
  quote: 'quote',
};

/**
 * The smallest unit that holds the edits, or the range of the units they reach, with the nearest
 * unit wholly before it and wholly after it, whose changes an edit at its edge can be in the way of
 * (another person's line break at the end of the paragraph before, #107).
 */
function unitAround(
  text: string,
  parsed: Parsed,
  edits: readonly { from: number; to: number }[],
): { range: Range; word: string | null; before?: Range; after?: Range } {
  const from = Math.min(...edits.map((edit) => edit.from));
  const to = Math.max(...edits.map((edit) => edit.to));
  const all = unitsOf(text, parsed);
  let units = all.filter((unit) => unit.lineFrom <= to && from <= unit.to);
  while (units.length === 1) {
    const inside = units[0]!.children.filter((unit) => unit.lineFrom <= to && from <= unit.to);
    if (inside.length === 0) break;
    units = inside;
  }
  const first = units[0];
  const last = units.at(-1);
  // On a blank line between units (the blank line of a paragraph break): the units around it.
  const range = first && last ? { from: first.lineFrom, to: last.to } : { from, to };
  let before: Range | undefined;
  let after: Range | undefined;
  const visit = (unit: Unit) => {
    // Of the units that end before the range, the one that ends last, and the smallest of those.
    if (unit.to < range.from && (!before || unit.to > before.to || unit.lineFrom > before.from)) {
      before = { from: unit.lineFrom, to: unit.to };
    }
    if (unit.lineFrom > range.to && (!after || unit.lineFrom < after.from || unit.to < after.to)) {
      after = { from: unit.lineFrom, to: unit.to };
    }
    unit.children.forEach(visit);
  };
  all.forEach(visit);
  return {
    range,
    word: !first
      ? null
      : units.length > 1
        ? 'selection'
        : // The text of a list item is its paragraph: the person sees an item.
          first.kind === 'block' && first.parent?.kind === 'item'
          ? UNIT_WORDS.item
          : UNIT_WORDS[first.kind],
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
  };
}

/** "Bo Chen's and your": whose changes `marks` are. */
function ownersOf(state: EditorState, parsed: Parsed, marks: readonly MarkRange[]): string {
  const me = state.facet(authorFacet)?.handle;
  const others: string[] = [];
  let mine = false;
  for (const { entry } of marks) {
    if (entry.by === me) mine = true;
    else {
      const name =
        entry.by === 'unknown'
          ? 'an unknown author'
          : (parsed.ledger.people.find((person) => person.handle === entry.by)?.name ?? entry.by);
      if (!others.includes(name)) others.push(name);
    }
  }
  const owners = [...others.map((name) => `${name}'s`), ...(mine ? ['your'] : [])];
  return owners.length > 2
    ? `${owners.slice(0, -1).join(', ')} and ${owners.at(-1)}`
    : owners.join(' and ');
}

/**
 * The question of an edit that accepting `marks` lets be made (#1601): "Making this edit accepts Bo
 * Chen's 1 pending change in this paragraph. Make the edit?", whose changes, how many and where;
 * or, where the refusal (`why`) was changes the edit would hide in code, or another person's line
 * break that it takes in, what the edit would do to them.
 */
function acceptWords(
  state: EditorState,
  parsed: Parsed,
  marks: readonly MarkRange[],
  where: string,
  why?: EditError,
  /** What the question asks last, for a command that names what it does ("Make the text bold?"). */
  ask = 'Make the edit?',
): UntrackedWords {
  const who = ownersOf(state, parsed, marks);
  const n = marks.length;
  // A replacement that holds other people's pending changes settles them when accepted (#2325).
  const held = heldByOthers(
    parsed,
    marks,
    state.facet(authorFacet)?.handle ?? '',
    new Set(marks.map((mark) => mark.id)),
  );
  const holds = held.length ? `, which also ${n === 1 ? 'holds' : 'hold'} ${heldWords(held)}` : '';
  // Changes of one suggestion are decided together, so some may lie outside the unit.
  const group = marks.some((mark) => mark.entry.group) ? ', with the rest of their suggestion' : '';
  if (why?.code === 'would-hide-marks' && !group) {
    const changes = n === 1 ? 'pending change' : `${n} pending changes`;
    const them = n === 1 ? 'it' : 'them';
    return {
      title: `This edit would hide ${who} ${changes} inside code${holds}. Accept ${them} and make the edit?`,
    };
  }
  // Their change around the edit, which its only tracked write would take into the author's
  // (#2472), or a write on a lazy line that every unit would take their change into (#2445):
  // accepted first, the edit is tracked as it is anywhere else.
  if ((why?.message === THEIRS_TAKEN_IN || why?.message.startsWith(TAKES_THEIRS)) && !group) {
    const changes = n === 1 ? 'pending change' : `${n} pending changes`;
    const them = n === 1 ? 'it' : 'them';
    return {
      title: `This edit would take ${who} ${changes} into yours. Accept ${them} and make the edit?`,
    };
  }
  if (why && pendingInTheWay(why) && n === 1 && marks[0]!.kind === 'split') {
    return {
      title: `This edit would take in ${who} pending line break. Accept it and make the edit?`,
    };
  }
  if (marks.every((mark) => mark.entry.by === 'unknown')) {
    const changes = n === 1 ? 'a pending change' : `${n} pending changes`;
    return {
      title: `This edit would accept ${changes} whose author is unknown ${where}${group}${holds}. ${ask}`,
    };
  }
  const changes = n === 1 ? '1 pending change' : `${n} pending changes`;
  return { title: `Making this edit accepts ${who} ${changes} ${where}${group}${holds}. ${ask}` };
}

/** The changes that `range` touches, as `changesIn` finds them, but no comment: it has nothing to
 * accept. */
const pendingIn = (parsed: Parsed, range: Range) =>
  changesIn(parsed, range).filter((mark) => mark.kind !== 'cmt');

/**
 * An edit that can't be made beside the pending changes around it is made after they are accepted
 * (design §3.4): they are the text that the person sees, and the edit was made against it. The
 * smallest set that lets it be made is accepted (`acceptLadder`). With Track Changes off the edit is
 * then made as it is; with it on (`tracking`), tracked. Nothing when there are none to accept, or
 * the edit still can't be made after them. The changes are one step: the acceptance and the edit,
 * in the offsets of `text`. `why` is the refusal it answers.
 */
function acceptPlan(
  state: EditorState,
  text: string,
  parsed: Parsed,
  edits: readonly Edit[],
  backward: boolean,
  why?: EditError,
  tracking = false,
  /** The marks the refusal named (`why.marks`), on Make Edit too, where `why` is gone. */
  named = why?.marks,
): { tracked: Tracked; words: UntrackedWords } | null {
  // The changes a refusal that they would be taken into the author's names (#2472): those alone
  // first, the question naming only them. Past them, the ladder, in the words of any other
  // acceptance.
  const first = why?.message.startsWith(TAKES_THEIRS) ? (named ?? []) : [];
  if (first.length > 0) {
    const marks = parsed.marks.filter((mark) => first.includes(mark.id));
    const made =
      marks.length === first.length && acceptedThen(state, text, marks, edits, backward, tracking);
    // (Where the edit's write after them would take in another mark, the ladder decides it too.)
    if (made && keepsOthers(text, parsed, first, made)) {
      return { tracked: made, words: acceptWords(state, parsed, marks, '', why) };
    }
  }
  for (const { marks, where } of acceptLadder(text, parsed, edits, named)) {
    const made = acceptedThen(state, text, marks, edits, backward, tracking);
    if (made) {
      const words = acceptWords(state, parsed, marks, where, first.length > 0 ? undefined : why);
      return { tracked: made, words };
    }
  }
  return null;
}

/** Whether `made`, written on `text`, keeps every mark of `parsed` but those of `decided`, live and
 * unescaped. */
function keepsOthers(
  text: string,
  parsed: Parsed,
  decided: readonly string[],
  made: Tracked,
): boolean {
  let after = '';
  let at = 0;
  made.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    after += text.slice(at, from) + inserted.toString();
    at = to;
  });
  after += text.slice(at);
  const live = new Set(parse(after).marks.map((mark) => mark.id));
  const escapes = (file: string) => file.split('<!-\\-').length;
  return (
    parsed.marks.every((mark) => decided.includes(mark.id) || live.has(mark.id)) &&
    escapes(after) <= escapes(text)
  );
}

/**
 * For a key whose plan the pending changes around the selection are in the way of (`blocks/keys.ts`,
 * #1601): the changes to accept, in the order `acceptPlan` tries them, each as the changes that
 * accept them and the words of the question. The key is planned again on the text they leave.
 */
export function acceptChoices(
  state: EditorState,
  /** Where the edit is: the selection, for a key; a command's ranges, for a format (#2080). */
  ranges: readonly Range[] = [state.selection.main],
  /** What the question asks last, where the command names what it does ("Make the text bold?"). */
  ask?: string,
  /** The marks that may be accepted: a choice with another in it is left out. */
  only?: (mark: MarkRange) => boolean,
): { changes: ChangeSet; words: UntrackedWords }[] {
  const text = state.doc.toString();
  const parsed = state.field(parsedField);
  const choices: { changes: ChangeSet; words: UntrackedWords }[] = [];
  for (const { marks, where } of acceptLadder(text, parsed, ranges)) {
    if (only && !marks.every(only)) continue;
    try {
      const decided = acceptMarks(
        text,
        marks.map((mark) => mark.id),
      );
      choices.push({
        changes: ChangeSet.of(decided, text.length),
        words: acceptWords(state, parsed, marks, where, undefined, ask),
      });
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
  }
  return choices;
}

/** The most changes of a unit next to the edit that are tried one at a time. */
const ONE_AT_A_TIME = 6;

/**
 * The pending changes an edit can be made after, smallest first, so that nothing is accepted that
 * isn't in its way: those of its unit; then one change of the unit right before it alone, the
 * nearest first, then one of the unit right after it (another person's line break at the end of the
 * paragraph before, #107, is accepted alone, and a change elsewhere in that paragraph or in the
 * edit's own stays pending); then each of those with the unit's own; only then all of the unit
 * before or after, alone and with the unit's own, and last everything. Each with where they are, as the
 * question says it ("in this paragraph", "next to this paragraph", or "here" on a blank line).
 */
function acceptLadder(
  text: string,
  parsed: Parsed,
  edits: readonly { from: number; to: number }[],
  /** The marks the refusal named, wherever they are (`EditError.marks`): tried last, alone. */
  named: readonly string[] = [],
): { marks: MarkRange[]; where: string }[] {
  const unit = unitAround(text, parsed, edits);
  const { range, before, after } = unit;
  const own = unit.word ? pendingIn(parsed, range) : [];
  const ownIds = new Set(own.map((mark) => mark.id));
  const start = (mark: MarkRange) => mark.segments[0]?.open.from ?? 0;
  const near = (side: Range | undefined, last: boolean) =>
    side
      ? pendingIn(parsed, side)
          .filter((mark) => !ownIds.has(mark.id))
          .sort((a, b) => (last ? start(b) - start(a) : start(a) - start(b)))
      : [];
  const above = near(before, true);
  const below = near(after, false);
  // A change goes with the other changes of its suggestion, which are decided together.
  const withGroup = (mark: MarkRange) =>
    [...above, ...below].filter(
      (other) =>
        other.id === mark.id || (!!mark.entry.group && other.entry.group === mark.entry.group),
    );
  const ones = [...above.slice(0, ONE_AT_A_TIME), ...below.slice(0, ONE_AT_A_TIME)];
  // Smallest first: the unit's own, one change next to it alone, then with the unit's own, then
  // all of one side, alone and with the unit's own, and last everything.
  const tries: MarkRange[][] = [
    own,
    ...ones.map(withGroup),
    ...ones.map((mark) => [...own, ...withGroup(mark)]),
    above,
    below,
    [...own, ...above],
    [...own, ...below],
    [...own, ...above, ...below],
    // (the marks an edit would hide in code further down than the units next to it, #2484)
    parsed.marks.filter((mark) => named.includes(mark.id) && mark.kind !== 'cmt'),
  ];
  const tried = new Set<string>();
  const ladder: { marks: MarkRange[]; where: string }[] = [];
  for (const marks of tries) {
    const key = marks
      .map((mark) => mark.id)
      .sort()
      .join(' ');
    if (marks.length === 0 || tried.has(key)) continue;
    tried.add(key);
    const where = !unit.word
      ? 'here'
      : marks.every((mark) => ownIds.has(mark.id))
        ? `in this ${unit.word}`
        : `next to this ${unit.word}`;
    ladder.push({ marks, where });
  }
  return ladder;
}

/**
 * `changes` with each change that takes only markers away, and text after what it keeps, split
 * into those deletions, so that an edit maps onto the text between them. Accepting insertions
 * nested with their closers side by side, at the body's end, is one change over all of them and
 * the ledger (#2472: Dee's inside Cy's at a soft line's end), and an edit inside it would map to
 * its two ends, the wrong way round.
 */
function markersOnly(text: string, changes: readonly TextChange[]): TextChange[] {
  return changes.flatMap((change) => {
    const old = text.slice(change.from, change.to);
    if (!old.includes('<!--') || !old.replace(/<!--[^]*?-->/g, '').startsWith(change.insert)) {
      return [change];
    }
    const parts: TextChange[] = [];
    const cut = (from: number, to: number) => {
      const last = parts.at(-1);
      if (last && last.to === from) last.to = to;
      else parts.push({ from, to, insert: '' });
    };
    let kept = 0;
    for (const token of old.matchAll(/<!--[^]*?-->|[^]/g)) {
      const from = change.from + token.index;
      if (token[0].length > 1 || kept >= change.insert.length) cut(from, from + token[0].length);
      else kept++;
    }
    return parts;
  });
}

/** The edits made after `marks` are accepted, tracked or not, as one change of `text`; nothing when
 * they still can't be made, or are inside text that accepting takes away. */
function acceptedThen(
  state: EditorState,
  text: string,
  marks: readonly MarkRange[],
  edits: readonly Edit[],
  backward: boolean,
  tracking: boolean,
): Tracked | null {
  try {
    const decided = markersOnly(
      text,
      acceptMarks(
        text,
        marks.map((mark) => mark.id),
      ),
    );
    const accept = ChangeSet.of(decided, text.length);
    const accepted = applyChanges(text, decided);
    const moved = edits.map((edit) => ({
      ...edit,
      from: accept.mapPos(edit.from, 1),
      to: accept.mapPos(edit.to, -1),
    }));
    // An edit inside text that accepting takes away has nowhere to go: not this way.
    if (moved.some((edit) => edit.from > edit.to)) return null;
    const reparsed = parse(accepted);
    let made: Tracked;
    if (!tracking) made = untrackEdits(state, accepted, reparsed, moved, backward);
    else {
      // As typing tracks it: a fine form, else the unit that holds it replaced.
      try {
        made = trackEdits(state, accepted, reparsed, moved, backward);
      } catch (error) {
        if (!(error instanceof EditError) || moved.length > 1) throw error;
        made = trackEdits(state, accepted, reparsed, moved, backward, false, true);
      }
    }
    return { changes: accept.compose(made.changes), caret: made.caret };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

/**
 * The author's edits with Track Changes off (format §3.10), or nothing, with the reason, when they
 * can't be made. An edit that the format leaves as it is goes in as it is.
 */
function untrackedSpec(
  tr: Transaction,
  edits: Edit[],
  backward: boolean,
): TransactionSpec | readonly (Transaction | TransactionSpec)[] {
  const start = tr.startState;
  let result: Tracked;
  try {
    result = untrackEdits(start, start.doc.toString(), start.field(parsedField), edits, backward);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    // The other people's pending changes around the edit are what it can't be made beside: the
    // person is asked whether to accept them, and the edit is made after (design §3.4).
    const plan =
      !start.field(trackingField) &&
      start.facet(untrackedAskFacet) &&
      !tr.isUserEvent(AUTOCORRECTION)
        ? acceptPlan(start, start.doc.toString(), start.field(parsedField), edits, backward, error)
        : null;
    if (!plan) return refused(tr, error);
    if (tr.annotation(untrackedAnswerAnnotation) === true) {
      return rewritten(tr, plan.tracked.changes, plan.tracked.caret);
    }
    return holdEdit(tr, 'accept-pending', annotationsOfTransaction(tr), plan.words);
  }
  return untrackedResult(tr, result);
}

/** Put on a tracked edit held for the question of accepting (`acceptedTracked`): Make Edit makes it
 * tracked, after the acceptance. */
const acceptTrackedAnnotation = Annotation.define<boolean>();

/** Put on it with the marks the refusal named (`EditError.marks`), which Make Edit accepts from
 * wherever they are (the review of #2484). */
const acceptNamedAnnotation = Annotation.define<readonly string[]>();

/** Put on it with the refusal itself where it names the changes it would take into the author's
 * (#2472): Make Edit tries those first, as the question did. */
const acceptWhyAnnotation = Annotation.define<EditError>();

/**
 * With Track Changes on, an edit that another person's pending change is in the way of (`why`: their
 * line break taken in, or their changes hidden in code), which no unit holds either: the person is
 * asked whether to accept the changes around it, and the edit is tracked after (#1601). Made at once
 * when this is Make Edit's answer. Null when accepting them doesn't let the edit be tracked.
 */
function acceptedTracked(
  tr: Transaction,
  edits: Edit[],
  backward: boolean,
  why?: EditError,
): TransactionSpec | null {
  const start = tr.startState;
  // (On Make Edit the refusal is gone: what it named and, for #2472's, itself ride on the edit.)
  const asked = why ?? tr.annotation(acceptWhyAnnotation);
  const named = asked?.marks ?? tr.annotation(acceptNamedAnnotation);
  const plan = acceptPlan(
    start,
    start.doc.toString(),
    start.field(parsedField),
    edits,
    backward,
    asked,
    true,
    named,
  );
  if (!plan) return null;
  if (tr.annotation(untrackedAnswerAnnotation) !== true) {
    return holdEdit(
      tr,
      'accept-pending',
      [
        ...annotationsOfTransaction(tr),
        acceptTrackedAnnotation.of(true),
        ...(named ? [acceptNamedAnnotation.of(named)] : []),
        ...(asked?.message.startsWith(TAKES_THEIRS) ? [acceptWhyAnnotation.of(asked)] : []),
      ],
      plan.words,
    );
  }
  const toRedlines = suggests(start, start.doc, edits, plan.tracked.changes)
    ? [setViewModeEffect.of(start.facet(markupViewFacet))]
    : [];
  return rewritten(tr, plan.tracked.changes, plan.tracked.caret, toRedlines);
}

/** An edit made without tracking, as `untrackEdits` wrote it for the transaction. */
function untrackedResult(
  tr: Transaction,
  result: Tracked,
): TransactionSpec | readonly (Transaction | TransactionSpec)[] {
  if (JSON.stringify(result.changes.toJSON()) === JSON.stringify(tr.changes.toJSON())) {
    // Marked so that the caret moves out of hidden text, which the edit can leave it in when it
    // brings markers together.
    return [
      tr,
      {
        annotations: [
          trackedEditAnnotation.of(true),
          ...(result.intent ? [recordedAs(result.intent)] : []),
        ],
        sequential: true,
      },
    ];
  }
  return rewritten(tr, result.changes, result.caret, [], result.intent);
}

/** Closers of marks and nothing else: what ends the body's text, in front of the hidden ledger. */
const CLOSERS = /^(?:<!--\/[^\n>]*-->)+$/;

/**
 * A selection that reaches past the body, onto the line after the hidden ledger, stops at it: in
 * front of the closers that end the body's text when the end is inside them, which are hidden
 * together with the ledger after them (#393).
 */
function selectionInBody(tr: Transaction): Transaction | readonly TransactionSpec[] {
  const end = bodyEnd(tr.startState.field(parsedField));
  const selection = tr.newSelection;
  if (end === null || selection.ranges.every((r) => r.anchor <= end && r.head <= end)) return tr;
  let stop = end;
  // The end of the body inside the closers that end its text: in front of them. (Inside only line
  // breaks that end it, the end is where a new line goes.)
  if (!tr.docChanged && tr.isUserEvent('select')) {
    atomsOf(tr.startState).between(end, end, (from, to) => {
      if (from < end && end < to && CLOSERS.test(tr.startState.sliceDoc(from, end))) stop = from;
    });
  }
  const ranges = selection.ranges.map((r) =>
    EditorSelection.range(Math.min(r.anchor, stop), Math.min(r.head, stop)),
  );
  return [tr, { selection: EditorSelection.create(ranges, selection.mainIndex), sequential: true }];
}

/** What text composed at `from` is written as, which a place can ask to change: a table's cell
 * escapes a pipe (`table/escape.ts`). Each value gets the text the one before it made. */
export const composedTextFacet =
  Facet.define<(state: EditorState, from: number, text: string) => string>();

/** Text an input method composes outside Plain (see `compositionField`). */
function isDeferred(tr: Transaction): boolean {
  return (
    tr.isUserEvent('input.type.compose') &&
    !tr.annotation(trackedEditAnnotation) &&
    tr.annotation(untrackedAnswerAnnotation) !== true &&
    (tr.startState.field(viewModeField) !== 'raw' || rawAsks(tr.startState))
  );
}

const typingFilter = EditorState.transactionFilter.of((tr) => {
  const start = tr.startState;
  const answered = tr.annotation(untrackedAnswerAnnotation) === true;
  if (start.field(viewModeField) === 'raw') {
    // Markdown's own Enter and Backspace edit without looking at the read-only setting.
    if (!(tr.docChanged && isUserEdit(tr) && rawIsReadOnly(start)) || answered) return tr;
    if (!start.facet(untrackedAskFacet)) return { effects: refusedEditEffect.of(RAW_READ_ONLY) };
    // A correction the Mac made on its own is left out unsaid, as in front matter.
    if (tr.isUserEvent(AUTOCORRECTION)) return {};
    // An input method's composition goes in as it is, and is asked about when it ends.
    if (isDeferred(tr)) return tr;
    const now = Date.now();
    if (answeredAlready(start, 'raw', now)) {
      return [tr, { effects: runOf('raw', now), sequential: true }];
    }
    return holdEdit(tr, 'raw', annotationsOfTransaction(tr));
  }
  if (tr.annotation(trackedEditAnnotation) || tr.annotation(Transaction.remote)) return tr;
  if (!tr.docChanged) return tr.selection ? selectionInBody(tr) : tr;
  if (!isUserEdit(tr) || isDeferred(tr)) return tr;
  let edits = inBody(editsOf(tr), bodyEnd(start.field(parsedField)));
  const backward = tr.isUserEvent('delete.backward');
  // The block keys' edits cover the break as a reader sees it, hidden lines and all (blocks/).
  const block = tr.isUserEvent('delete.backward.block') || tr.isUserEvent('delete.forward.block');
  if (!block && (backward || tr.isUserEvent('delete.forward'))) {
    edits = pastHiddenText(start, edits, !backward);
  }
  // A cut or a drag keeps what it takes as it is: the clipboard holds the text with its markers.
  if (
    tr.isUserEvent('delete') &&
    !tr.isUserEvent('delete.cut') &&
    !tr.isUserEvent('delete.dragMove')
  ) {
    edits = emptiedFormats(start, edits);
  }
  if (start.field(trackingField) && answered && tr.annotation(acceptTrackedAnnotation)) {
    // Make Edit on the question of accepting: the changes around it accepted, the edit tracked.
    return acceptedTracked(tr, keepingSpaces(tr, edits), backward) ?? {};
  }
  if (start.field(trackingField) && !answered) {
    return trackedSpec(tr, keepingSpaces(tr, edits), backward, edits);
  }
  return untrackedSpec(tr, edits, backward);
});

/** Text being composed: where it is now, and the text it replaced. */
interface Composition {
  from: number;
  to: number;
  replaced: string;
}

const composedEffect = StateEffect.define<null>();

/**
 * An input method changes the text it composes in the page and expects to find it there; rewriting
 * it into a tracked change midway would break the composition. So composed text goes in plain, and
 * when the composition ends it becomes a tracked change, or with Track Changes off what the format
 * makes of an untracked edit (the text moved out of an insertion it was composed at the end of), in
 * a step that history joins to it.
 */
const compositionField = StateField.define<Composition | null>({
  create: () => null,
  update(pending, tr) {
    if (tr.effects.some((effect) => effect.is(composedEffect))) return null;
    if (!tr.docChanged) return pending;
    const doc = tr.startState.doc;
    if (isDeferred(tr)) {
      let next = pending;
      tr.changes.iterChangedRanges((from, to) => {
        if (!next) next = { from, to, replaced: doc.sliceString(from, to) };
        // The composition reaches outside what it composed so far: that text it replaced.
        if (from < next.from)
          next = { ...next, from, replaced: doc.sliceString(from, next.from) + next.replaced };
        if (to > next.to)
          next = { ...next, to, replaced: next.replaced + doc.sliceString(next.to, to) };
      });
      return (
        next && {
          ...next,
          from: tr.changes.mapPos(next.from, -1),
          to: tr.changes.mapPos(next.to, 1),
        }
      );
    }
    if (!pending) return null;
    let touched = false;
    tr.changes.iterChangedRanges((from, to) => {
      if (from < pending.to && to > pending.from) touched = true;
    });
    // A change to the composed text from elsewhere, such as a reload, ends the wait.
    if (touched) return null;
    return {
      ...pending,
      from: tr.changes.mapPos(pending.from, 1),
      to: tr.changes.mapPos(pending.to, -1),
    };
  },
});

/** Turns a finished composition into a tracked change, or an untracked edit with Track Changes
 * off, or takes it back when that can't be. */
function finishComposition(view: EditorView): void {
  const { state } = view;
  const pending = state.field(compositionField, false);
  if (!pending || view.composing) return;
  const composed = state
    .facet(composedTextFacet)
    .reduce(
      (text, write) => write(state, pending.from, text),
      state.sliceDoc(pending.from, pending.to),
    );
  if (composed === pending.replaced) {
    view.dispatch({ effects: composedEffect.of(null) });
    return;
  }
  const back = state.changes({ from: pending.from, to: pending.to, insert: pending.replaced });
  const edits = lineChanges(pending.replaced, composed).map((change, i, all) => ({
    from: pending.from + change.from,
    to: pending.from + change.to,
    insert: change.insert,
    main: i === all.length - 1,
  }));
  const effects: StateEffect<unknown>[] = [composedEffect.of(null)];
  let changes = back;
  let selection: SelectionRange | undefined;
  let intent: Unnamed<TypingIntent> | undefined;
  const inRaw = state.field(viewModeField) === 'raw';
  const asker = state.facet(untrackedAskFacet);
  /** The composition taken back, and held for the sheet (design §3.1). */
  const hold = (reason: UntrackedReason, words?: UntrackedWords, tracked = false) => {
    const base = back.apply(state.doc);
    const last = edits.at(-1);
    view.dispatch({
      changes: back,
      effects: [
        composedEffect.of(null),
        heldEditEffect.of({
          reason,
          ...(words ? { words } : {}),
          doc: base,
          changes: ChangeSet.of(
            edits.map(({ from, to, insert }) => ({ from, to, insert })),
            base.length,
          ),
          selection: last && EditorSelection.single(last.from + last.insert.length),
          annotations: [
            Transaction.userEvent.of('input.type'),
            ...(tracked ? [acceptTrackedAnnotation.of(true)] : []),
          ],
          scrollIntoView: true,
        }),
      ],
      annotations: [
        trackedEditAnnotation.of(true),
        untrackedAnswerAnnotation.of(true),
        Transaction.userEvent.of('input.type.compose'),
      ],
    });
  };
  if (inRaw && asker) {
    // Raw while edits are tracked: the text stays as composed when it was answered for already.
    if (answeredAlready(state, 'raw', Date.now())) {
      view.dispatch({ effects: [composedEffect.of(null), runOf('raw', Date.now())] });
    } else hold('raw');
    return;
  }
  try {
    const base = back.apply(state.doc);
    const text = base.toString();
    const parsed = parse(text, state.field(parsedField));
    const tracking = state.field(trackingField);
    let made: Tracked;
    let kept = !tracking;
    try {
      made = (tracking ? trackEdits : untrackEdits)(state, text, parsed, edits, false);
    } catch (error) {
      if (error instanceof EditError && asker && (!tracking || pendingInTheWay(error))) {
        // Beside other people's pending changes: asked whether to accept them (design §3.4), and
        // with Track Changes on, the composition is tracked after (#1601).
        const plan = acceptPlan(state, text, parsed, edits, false, error, tracking);
        if (plan) return hold('accept-pending', plan.words, tracking);
      }
      if (error instanceof EditError && asker && tracking && asksFirst(error)) {
        // No mark holds it (format §3.13): asked about as typing is, in the words of the refusal,
        // where it can be made without tracking; refused as it was where it can't.
        let untracked: Tracked;
        try {
          untracked = untrackEdits(state, text, parsed, edits, false);
        } catch (other) {
          throw other instanceof EditError ? error : other;
        }
        const title = untrackedTitle(error.message);
        if (!answeredAlready(state, 'untrackable', Date.now(), title)) {
          return hold('untrackable', { title });
        }
        made = untracked;
        kept = true;
        effects.push(runOf('untrackable', Date.now(), title));
      } else {
        if (!(error instanceof EditError && error.code === 'front-matter' && asker && tracking)) {
          throw error;
        }
        if (!answeredAlready(state, 'front-matter', Date.now())) return hold('front-matter');
        made = untrackEdits(state, text, parsed, edits, false);
        kept = true;
        effects.push(runOf('front-matter', Date.now()));
      }
    }
    // Text composed with Track Changes off that goes in as it was composed needs no step.
    if (kept && made.changes.apply(base).eq(state.doc)) {
      view.dispatch({ effects });
      return;
    }
    changes = back.compose(made.changes);
    if (made.intent) {
      intent = {
        ...made.intent,
        revert: [{ from: pending.from, to: pending.to, insert: pending.replaced }],
      };
    }
    if (made.caret !== null) selection = EditorSelection.cursor(made.caret);
    if (tracking && !kept && suggests(state, base, edits, made.changes)) {
      effects.push(setViewModeEffect.of(state.facet(markupViewFacet)));
    }
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    effects.push(refusedEditEffect.of(error.message));
  }
  view.dispatch({
    changes,
    selection,
    effects,
    annotations: [
      trackedEditAnnotation.of(true),
      Transaction.userEvent.of('input.type.compose'),
      ...(intent ? [recordedAs(intent)] : []),
    ],
  });
}

class CompositionEnd {
  readonly view: EditorView;
  timer: ReturnType<typeof setTimeout> | undefined;

  constructor(view: EditorView) {
    this.view = view;
  }

  update(update: ViewUpdate): void {
    if (update.state.field(compositionField) && !update.view.composing) this.schedule();
  }

  /** After the update, and after CodeMirror reads the composition's last change. */
  schedule(): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      finishComposition(this.view);
    }, 0);
  }

  destroy(): void {
    clearTimeout(this.timer);
  }
}

const compositionEnd = ViewPlugin.fromClass(CompositionEnd, {
  eventHandlers: {
    compositionend() {
      this.schedule();
    },
  },
});

/** Plain is read-only while Track Changes is on (see `rawIsReadOnly`). */
const rawWhileTracking = EditorState.readOnly.compute(
  [trackingField, viewModeField, untrackedAskFacet],
  (state) => rawIsReadOnly(state) && !rawAsks(state),
);

/** In Plain while it is read-only, says why what the page would edit doesn't go in. */
function sayReadOnly(view: EditorView): void {
  if (rawIsReadOnly(view.state) && !rawAsks(view.state))
    view.dispatch({ effects: refusedEditEffect.of(RAW_READ_ONLY) });
}

/**
 * Typing, deleting, pasting, cutting and dropping in Plain while it is read-only, which the editor
 * takes no change from. Undo and Redo say why themselves.
 */
const rawEditsRefused = EditorView.domEventObservers({
  beforeinput(event, view) {
    if (!event.inputType.startsWith('history')) sayReadOnly(view);
  },
  paste: (_event, view) => sayReadOnly(view),
  cut: (_event, view) => sayReadOnly(view),
  drop: (_event, view) => sayReadOnly(view),
});

/** Track Changes: the setting, and the author's edits as tracked changes while it is on. */
export function trackedTyping(): Extension {
  return [
    trackingField,
    compositionField,
    typingFilter,
    compositionEnd,
    rawWhileTracking,
    rawEditsRefused,
    untrackedRunField,
    untrackedPlaceField,
    untrackedAsking,
    systemCorrections(),
  ];
}
