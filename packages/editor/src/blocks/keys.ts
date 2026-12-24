// The block keys (design: block editing, "Mechanism"): a keymap above the editor's others, in Clean
// and Redlines only (Plain keeps CodeMirror's and lang-markdown's keys). Each key plans its edit
// (`edits.ts`) and `applyKeyEdit` dispatches it as one step to undo, with the user event the
// tracked layer records it by, the record of Returns and the empty paragraph it opens.

import { isolateHistory } from '@codemirror/commands';
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  type Line,
  Prec,
  StateField,
  Text,
  type Transaction,
} from '@codemirror/state';
import { newestView, TAKES_IN, type TextChange } from '@redlines/format';
import { CUT_LINE, cutByBound } from '../nesting.ts';
import { syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { type Command, type EditorView, keymap } from '@codemirror/view';
import {
  authorFacet,
  bodyEnd,
  holdViewAnnotation,
  markupViewFacet,
  parsedField,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import { visibleSelection } from '../tracked/decorations.ts';
import {
  answeredAlready,
  heldEditEffect,
  runOf,
  untrackedAnswerAnnotation,
  untrackedAskFacet,
  untrackedTitle,
  wasHeld,
} from '../tracked/ask.ts';
import { plainIntent, recordedAs } from '../tracked/intent.ts';
import {
  acceptChoices,
  calloutHead,
  caretAfterNewestText,
  caretKeptFromEnd,
  probeAnnotation,
  refusedEditEffect,
  setTrackingEffect,
  trackingField,
  widenFirstAnnotation,
} from '../tracked/typing.ts';
import {
  type KeyEdit,
  inEmptyItemOverList,
  inRoomParagraph,
  NBSP_LINE,
  openAfterNestedList,
  planOpenAround,
  planReturn,
  planSelectionReturn,
  planShiftReturn,
  returnAtEnd,
  textEnd,
  textStart,
} from './edits.ts';
import { joinsNewestStep, joinsStep, undo } from '../history/index.ts';
import { nextTextStart, planBackspace, planDelete } from './joins.ts';
import { wrapCaret } from './wrap-caret.ts';
import {
  atBlockEnd,
  atTextEnd,
  blockMotion,
  lineEndIn,
  lineStartIn,
  lineText,
  planArrowLeft,
  planArrowRight,
  planMarksLeft,
  planParagraphMotion,
  transposeCrosses,
} from './motion.ts';
import { blockAt, neighbours, type Block } from './structure.ts';
import { openIndentedLine, shapeOf, openLineSpaces, planCodeTab } from './code.ts';
import { blockDrag } from './drag.ts';
import { blockHandle } from './handle.ts';
import { moveBlocks } from './move.ts';
import { planTab } from './tab.ts';
import { picturesOn } from '../picture-line.ts';
import { quartoCalloutBoxes } from '../preview/quarto-callout.ts';
import { convertTwin, htmlListMoves } from './twin.ts';
import {
  bareMarkerAt,
  inTaskList,
  parseClock,
  type ParseClock,
  pastedItems,
  planListPaste,
  outermostList,
  planRest,
} from './paste.ts';
import {
  closeOpen,
  takeAwayForKey,
  locateOf,
  type Locate,
  openBlock,
  openAnnotation,
  type OpenRequest,
  requestedLine,
  returnAnnotation,
  setOpenEffect,
  takeBack,
  takeBackChanges,
} from './open.ts';

/** Where a key's caret goes, once the tracked layer has written its edits (see `KeyEdit`). */
type KeyCaret =
  | { at: number }
  | { exact: number }
  | { before: number }
  | { range: { anchor: number; head: number } }
  | { inOpen: OpenRequest }
  | { afterText: { from: number; text: string } }
  | { onLine: { at: number; down: number; col: number } };

const caretAnnotation = Annotation.define<KeyCaret>();

/** For an edit that is no key's: the caret goes after `text`, found from `from`, once the tracked
 * layer has written the edit. */
export const caretAfterText = (from: number, text: string) =>
  caretAnnotation.of({ afterText: { from, text } });

/** The empty paragraph's line breaks at the end of the body, after the tracked edit (`KeyEdit`). */
const openPlainAnnotation = Annotation.define<{ insert: string; down: number; at?: number }>();

/**
 * Puts the caret where a key said, once the tracked layer has written the key's edits: in front of
 * the text that followed it, in the empty paragraph, or after the text it wrote again. CodeMirror
 * runs transaction filters from the lowest precedence up, so at the highest this one runs after the
 * typing filter.
 */
const keyCaret = Prec.highest(
  EditorState.transactionFilter.of((tr) => {
    const atEnd = tr.annotation(openPlainAnnotation);
    if (atEnd && tr.docChanged) {
      // After the body, as the tracked layer left it (in front of its ledger), or in front of what
      // it wrote at `at`.
      const end =
        atEnd.at !== undefined
          ? tr.changes.mapPos(atEnd.at, -1)
          : (bodyEnd(tr.state.field(parsedField)) ?? tr.newDoc.length);
      const doc = tr.newDoc.replace(end, end, Text.of(atEnd.insert.split('\n')));
      const line = doc.line(tr.newDoc.lineAt(end).number + atEnd.down);
      const caret =
        atEnd.at !== undefined ? end : line.from + (/^[ \t>]*/.exec(line.text)?.[0].length ?? 0);
      return [
        tr,
        {
          changes: { from: end, insert: atEnd.insert },
          selection: EditorSelection.cursor(caret),
          effects: setOpenEffect.of({ empty: { from: line.from, to: line.to }, pressedIn: null }),
          sequential: true,
        },
      ];
    }
    const caret = tr.annotation(caretAnnotation);
    if (caret === undefined || !tr.docChanged) return tr;
    let pos: number;
    if ('range' in caret) {
      // Each end stays with its text: the start of the selection after what is written at it, the
      // end before it.
      const { anchor, head } = caret.range;
      const forward = anchor <= head;
      const a = tr.changes.mapPos(anchor, forward ? 1 : -1);
      const h = tr.changes.mapPos(head, forward ? -1 : 1);
      const selection = visibleSelection(tr.state, EditorSelection.single(a, h));
      return [tr, { selection, sequential: true }];
    }
    if ('exact' in caret) pos = Math.min(caret.exact, tr.newDoc.length);
    else if ('at' in caret) pos = inReplaced(tr, caret.at) ?? tr.changes.mapPos(caret.at, 1);
    else if ('before' in caret) {
      pos = inReplaced(tr, caret.before) ?? tr.changes.mapPos(caret.before, -1);
    } else if ('onLine' in caret) {
      const line = requestedLine(tr, {
        at: caret.onLine.at,
        assoc: -1,
        down: caret.onLine.down,
      });
      pos = line.from + caret.onLine.col;
    } else if ('inOpen' in caret) {
      // After the line's container syntax, in front of any markers on it.
      const line = requestedLine(tr, caret.inOpen);
      pos = line.from + (/^[ \t>]*/.exec(line.text)?.[0].length ?? 0);
    } else {
      const from = tr.changes.mapPos(caret.afterText.from, -1);
      const found = tr.newDoc.sliceString(from).indexOf(caret.afterText.text);
      if (found < 0) return tr;
      pos = from + found + caret.afterText.text.length;
      pos = afterTextInReplacement(tr, pos, caret.afterText.from, caret.afterText.text);
    }
    // Never inside text the caret steps over (the closer of a mark and the deletion after it).
    let shown = visibleSelection(tr.state, EditorSelection.single(pos)).main.head;
    // A caret at the end of a line's text, with the tracked layer's closer written at it, was
    // taken to the near end of the hidden range that the closer and the line breaks after it make:
    // the start of the next block (#508). It stays in front of the closer, on its own line.
    if ('at' in caret) {
      const before = tr.changes.mapPos(caret.at, -1);
      const line = tr.newDoc.lineAt(pos).number;
      if (before !== pos && tr.newDoc.lineAt(shown).number !== line) {
        const back = visibleSelection(tr.state, EditorSelection.single(before)).main.head;
        if (tr.newDoc.lineAt(back).number === line) shown = back;
      }
    }
    return [tr, { selection: EditorSelection.cursor(shown), sequential: true }];
  }),
);

/**
 * A caret asked for after the text before a block (`afterText`), where the key's write is a
 * replacement of that block (format §3.12) that holds the place: the caret is found in the newest
 * text, where the new text starts, as it is when the block is the file's first (#2202). Found in the
 * file, it would stand in front of the hidden opener, and be taken back over it to the end of the
 * block above, or in a copy of the block above that the replacement took in.
 */
function afterTextInReplacement(tr: Transaction, pos: number, from: number, text: string): number {
  let held = false;
  let closed = false;
  const edits: TextChange[] = [];
  tr.changes.iterChanges((fromA, toA, fromB, toB, insert) => {
    const written = insert.toString();
    edits.push({ from: fromA, to: toA, insert: written });
    if (!written.includes('<!--sub ')) return;
    if (fromB <= pos && pos < toB) held = true;
    // A replacement that closed a fenced block (format §3.5, #2284) ends past the typed text, which
    // the caret, found in the file, can then pass: it counts wherever the caret was found.
    if (fenceLines(written) > fenceLines(tr.startState.sliceDoc(fromA, toA))) closed = true;
  });
  if (!held && !closed) return pos;
  return caretAfterNewestText(tr.startState, edits, from, text, closed) ?? pos;
}

/** How many lines of a text are fences, outside its comments (a replacement's old text). */
function fenceLines(text: string): number {
  return text.replace(/<!--[^]*?-->/g, '').match(/^[ \t>]*(?:`{3,}|~{3,})/gm)?.length ?? 0;
}

/**
 * Where a caret that stood inside text that a replacement of its unit took in (format §3.12) goes:
 * in the new text, at the same distance from its end, and not after the whole replacement. Null
 * where no replacement holds the position.
 */
function inReplaced(tr: Transaction, at: number): number | null {
  let held = false;
  const edits: TextChange[] = [];
  tr.changes.iterChanges((from, to, _a, _b, insert) => {
    edits.push({ from, to, insert: insert.toString() });
    // A replacement of a unit starts the unit's text: after the prefix of its line, nothing else.
    const before = tr.startState.doc.sliceString(tr.startState.doc.lineAt(from).from, from);
    if (
      from < at &&
      at < to &&
      insert.toString().startsWith('<!--sub ') &&
      /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:\[[ xX]\][ \t]+)?$/.test(before)
    ) {
      held = true;
    }
  });
  return held ? caretKeptFromEnd(tr.startState, edits, at) : null;
}

/**
 * Puts the browser's own selection exactly where CodeMirror puts the caret, after a key that
 * rebuilt the lines (#1158). When the line's elements change under a selection, WebKit moves the
 * selection's node and offset to wherever the removal leaves them (the end of the line's element,
 * past its last child), and CodeMirror, which finds that position equivalent to the one it wants,
 * leaves it: the native caret then has no box to stand in and shows late, at the next selection
 * change, with the keys typed meanwhile going in at a place the page no longer holds.
 */
function seatCaret(view: EditorView): void {
  const { main } = view.state.selection;
  if (!main.empty || !view.hasFocus || view.composing) return;
  const root = view.root as unknown as { getSelection?: () => Selection | null };
  const selection = root.getSelection?.();
  if (!selection?.focusNode || !view.contentDOM.contains(selection.focusNode)) return;
  const at = view.domAtPos(main.head);
  if (
    selection.isCollapsed &&
    selection.focusNode === at.node &&
    selection.focusOffset === at.offset
  ) {
    return;
  }
  selection.collapse(at.node, at.offset);
}

/** The annotations a key's edit is made with: its history step, the Return's record, the tracked
 * layer's way of writing it and where the caret goes. A probe of the edit is made with them too. */
export function keyEditAnnotations(
  state: EditorState,
  edit: KeyEdit & { isolateBefore?: boolean },
): Annotation<unknown>[] {
  // A step that the next joins is isolated only from the step before it.
  const isolate = edit.isolateBefore ? 'before' : edit.join ? 'after' : 'full';
  const annotations: Annotation<unknown>[] = [isolateHistory.of(isolate)];
  if (edit.untrackedAnswer) annotations.push(untrackedAnswerAnnotation.of(true));
  if (edit.join && !edit.isolateBefore) annotations.push(joinsStep.of(true));
  if (edit.joinsNewest) annotations.push(joinsNewestStep.of(true));
  if (edit.record ?? edit.userEvent.startsWith('input.break')) {
    annotations.push(returnAnnotation.of(true));
  }
  let located = edit.open;
  if (edit.open) {
    // Where the line stands in the text the key planned, for a write that replaces the text round it.
    let locate: Locate | undefined;
    if (!edit.open.item && !edit.open.line && !edit.final) {
      const planned = state.update({ changes: edit.changes, filter: false });
      const at = locateOf(planned.newDoc, requestedLine(planned, edit.open));
      if (at) locate = at;
    }
    located = locate ? { ...edit.open, locate } : edit.open;
    annotations.push(openAnnotation.of(located));
  }
  if (edit.open?.line) annotations.push(holdViewAnnotation.of(true));
  // A plain edit goes past the tracked layer, which records the intent of every other: its changes
  // as they are (the open empty paragraph's lines, at a quote's start or indented code's end).
  if (edit.intent) annotations.push(recordedAs(edit.intent));
  else if (edit.plain)
    annotations.push(recordedAs(plainIntent(state, state.changes(edit.changes))));
  if (edit.plain) annotations.push(trackedEditAnnotation.of(true));
  if (edit.widenFirst) annotations.push(widenFirstAnnotation.of(true));
  if (edit.openPlain) annotations.push(openPlainAnnotation.of(edit.openPlain));
  if (edit.range) annotations.push(caretAnnotation.of({ range: edit.range }));
  else if (edit.caretBefore !== undefined) {
    annotations.push(caretAnnotation.of({ before: edit.caretBefore }));
  } else if (edit.caretExact !== undefined) {
    annotations.push(caretAnnotation.of({ exact: edit.caretExact }));
  } else if (edit.caretAt !== undefined) annotations.push(caretAnnotation.of({ at: edit.caretAt }));
  else if (edit.caretInOpen && edit.open)
    annotations.push(caretAnnotation.of({ inOpen: located ?? edit.open }));
  else if (edit.caretOnLine) annotations.push(caretAnnotation.of({ onLine: edit.caretOnLine }));
  else if (edit.caretAfterText) {
    annotations.push(caretAnnotation.of({ afterText: edit.caretAfterText }));
  }
  return annotations;
}

/**
 * Dispatches a key's edit: one step to undo, apart from the typing around it, recorded by the
 * tracked layer as its user event says, and, for a Return, kept in the record of Returns.
 */
export function applyKeyEdit(
  view: EditorView,
  edit: KeyEdit & { isolateBefore?: boolean },
): boolean {
  // Another person's change in the key's way: asked to accept it first (#1601, #1862).
  if (edit.accepted && askedAccept(view, edit.accepted)) return true;
  if (edit.refusal) {
    if (edit.untracked && askedUntracked(view, edit.refusal, edit.untracked)) return true;
    view.dispatch({ effects: refusedEditEffect.of(edit.refusal) });
    return true;
  }
  if (edit.close && closeOpen(view, edit.selection)) return true;
  if (!edit.changes.length) {
    // Never inside text the caret steps over.
    const selection = visibleSelection(view.state, edit.selection);
    if (!selection.eq(view.state.selection)) {
      view.dispatch({ selection, scrollIntoView: true });
    }
    return true;
  }
  const annotations = keyEditAnnotations(view.state, edit);
  if (edit.final) {
    // A block change as the format wrote it: final, markers and all. Made in Clean, it shows in
    // the markup view, as typing's tracked changes do.
    annotations.push(trackedEditAnnotation.of(true));
    const before = view.state.doc;
    const tracked = view.state.field(trackingField, false);
    view.dispatch({
      changes: edit.changes,
      userEvent: edit.userEvent,
      annotations,
      scrollIntoView: true,
    });
    if (tracked && view.state.doc !== before && view.state.field(viewModeField) === 'clean') {
      view.dispatch({ effects: setViewModeEffect.of(view.state.facet(markupViewFacet)) });
    }
    if (view.state.doc !== before) seatCaret(view);
    return true;
  }
  const tr = view.state.update({
    changes: edit.changes,
    selection: edit.selection,
    userEvent: edit.userEvent,
    annotations,
    scrollIntoView: true,
    ...(edit.fallback && !edit.fallback.refusal
      ? { annotations: [...annotations, probeAnnotation.of(true)] }
      : {}),
  });
  // Refused, where the key has another form: that one. A question beats a refusal: where the other
  // form only refuses, the person is asked whether to make this one without tracking, in the words
  // of the key's refusal (#1601).
  const held = wasHeld(tr);
  const refusal = edit.fallback?.refusal;
  if (held && refusal !== undefined && edit.fallback?.untracked === undefined) {
    const title = untrackedTitle(refusal);
    view.dispatch({
      effects: tr.effects.map((effect) =>
        effect.is(heldEditEffect) && effect.value.reason === 'untrackable'
          ? heldEditEffect.of({ ...effect.value, words: { title } })
          : effect,
      ),
    });
    return true;
  }
  if (edit.fallback && (held || tr.effects.some((effect) => effect.is(refusedEditEffect)))) {
    // The other form is the same step of the history: one that joins the step before it (the
    // deletion of a selection that Shift-Return replaces) joins it in either form, under the same
    // name, or Undo would take back only the key and leave the deletion (#1821).
    const step = {
      ...(edit.join ? { join: true, userEvent: edit.userEvent } : {}),
      ...(edit.record !== undefined ? { record: edit.record } : {}),
      ...(edit.joinsNewest ? { joinsNewest: true } : {}),
      ...(edit.isolateBefore ? { isolateBefore: true } : {}),
    };
    return applyKeyEdit(view, {
      ...edit.fallback,
      ...step,
      ...(edit.untrackedAnswer ? { untrackedAnswer: true } : {}),
    });
  }
  view.dispatch(tr);
  if (tr.docChanged) seatCaret(view);
  return true;
}

/**
 * A key that Track Changes refuses, whose plan with Track Changes off is an edit (`untracked`): held
 * for the sheet, whose title says what can't be tracked in the words of the refusal, and made
 * without tracking on Make Edit (format §3.13, #1601), or made at once when the person answered
 * already. False where there is no host to ask.
 */
function askedUntracked(view: EditorView, refusal: string, untracked: KeyEdit): boolean {
  const { state } = view;
  if (!state.facet(untrackedAskFacet)) return false;
  const title = untrackedTitle(refusal);
  const make = (at: EditorView) => applyKeyEdit(at, { ...untracked, untrackedAnswer: true });
  const now = Date.now();
  if (answeredAlready(state, 'untrackable', now, title)) {
    make(view);
    view.dispatch({ effects: runOf('untrackable', now, title) });
    return true;
  }
  view.dispatch({
    effects: heldEditEffect.of({
      reason: 'untrackable',
      words: { title },
      doc: state.doc,
      changes: state.changes([]),
      selection: undefined,
      annotations: [],
      scrollIntoView: false,
      make,
    }),
  });
  return true;
}

/**
 * A key that pending changes around the selection are in the way of: held for the sheet, which asks
 * whether to accept them ("Making this edit accepts Bo Chen's 1 pending change in this list item.
 * Make the edit?"), and on Make Edit they are accepted and the key's plan is made on the text they
 * leave, as one step to undo (design §3.4, #1601). Asked every time. False where there is no host
 * to ask.
 */
function askedAccept(view: EditorView, accepted: NonNullable<KeyEdit['accepted']>): boolean {
  const { state } = view;
  if (!state.facet(untrackedAskFacet)) return false;
  const make = (at: EditorView) => {
    const spec = {
      changes: accepted.changes,
      annotations: [trackedEditAnnotation.of(true), isolateHistory.of('before')],
      userEvent: 'input.break',
    };
    // Nothing is decided for a key that can't be made after all.
    const planned = accepted.again(at.state.update(spec).state);
    if (!planned || planned.refusal) return;
    at.dispatch(spec);
    const again = accepted.again(at.state);
    if (again && !again.refusal) applyKeyEdit(at, { ...again, joinsNewest: true });
  };
  view.dispatch({
    effects: heldEditEffect.of({
      reason: 'accept-pending',
      words: { title: accepted.title },
      doc: state.doc,
      changes: state.changes([]),
      selection: undefined,
      annotations: [],
      scrollIntoView: false,
      make,
    }),
  });
  return true;
}

/** Whether the tracked layer holds a key's edit in `state` because writing it would take in the
 * pending changes next to it (`TAKES_IN`): it asks to make it without tracking. */
function takesIn(state: EditorState, edit: KeyEdit): boolean {
  const tr = state.update({
    changes: edit.changes,
    selection: edit.selection,
    userEvent: edit.userEvent,
    ...(edit.widenFirst ? { annotations: widenFirstAnnotation.of(true) } : {}),
  });
  return tr.effects.some(
    (effect) => effect.is(heldEditEffect) && !!effect.value.words?.title.startsWith(TAKES_IN),
  );
}

/** Whether the tracked layer would refuse or hold a key's edit in `state`, as its dispatch would. */
function refusedIn(state: EditorState, edit: KeyEdit): boolean {
  if (edit.final || edit.plain) return false;
  const tr = state.update({
    changes: edit.changes,
    selection: edit.selection,
    userEvent: edit.userEvent,
    ...(edit.widenFirst ? { annotations: widenFirstAnnotation.of(true) } : {}),
  });
  return wasHeld(tr) || tr.effects.some((effect) => effect.is(refusedEditEffect));
}

/**
 * The edit a key plans (`plan`), and, where it is refused and a host can ask: where accepting the
 * pending changes around the selection lets the key be made, those changes, which the person is
 * asked to accept (`accepted`); else, with Track Changes on, what the key does with Track Changes
 * off (`untracked`), which the person is asked to make instead (#1601).
 */
function planOrAsk<T extends unknown[]>(
  state: EditorState,
  plan: (state: EditorState, ...rest: T) => KeyEdit | null,
  ...rest: T
): KeyEdit | null {
  const edit = plan(state, ...rest);
  if (!edit || !state.facet(untrackedAskFacet)) return edit;
  // A pending change that accepting lets the key past was what it was refused for: the person is
  // asked to accept it, and the key is made as it is meant to be, tracked with Track Changes on.
  const again = (at: EditorState) => plan(at, ...rest);
  const acceptable = (choices: ReturnType<typeof acceptChoices>) => {
    for (const choice of choices) {
      const after = state.update({
        changes: choice.changes,
        annotations: trackedEditAnnotation.of(true),
      }).state;
      const planned = again(after);
      if (!planned || planned.refusal || planned.changes.length === 0) continue;
      if (refusedIn(after, planned)) continue;
      return { changes: choice.changes, title: choice.words.title, again };
    }
    return null;
  };
  if (!edit.refusal) {
    // A plan the tracked layer would refuse, or ask to make without tracking, where another
    // person's change is in its way: asked to accept that change first, as for a plan refused
    // (Backspace at a file's first item, whose line Bo's split ends, #1862). Only a plan that says
    // another person's mark is near (`othersNear`) is tried before it is made: no other key pays
    // for the try (the review of #1951).
    if (!edit.othersNear || edit.changes.length === 0 || edit.final || edit.plain) return edit;
    if (!refusedIn(state, edit)) return edit;
    // A key whose replacement would take another person's changes into its old text is asked
    // about as an edit made without tracking, which keeps them (#2202): accepting them is no price
    // of the key, which, refused for them, never asked it before.
    if (takesIn(state, edit)) return edit;
    const choices = acceptChoices(state);
    if (!choices.length) return edit;
    const accepted = acceptable(choices);
    return accepted ? { ...edit, accepted } : edit;
  }
  // A plan refused for taking another person's change in, that names its own edit without
  // tracking (`untracked`), asks that, never to accept their change first (#2202, #2368).
  if (edit.untracked && edit.refusal === TAKES_IN) return edit;
  const accepted = acceptable(acceptChoices(state));
  if (accepted) return { ...edit, accepted };
  if (!state.field(trackingField, false)) return edit;
  const off = state.update({ effects: setTrackingEffect.of(false) }).state;
  const untracked = plan(off, ...rest);
  return untracked && !untracked.refusal && untracked.changes.length > 0
    ? { ...edit, untracked }
    : edit;
}

/** A line's quote markers, list marker and box, which a pasted item is written with anew. */
const PASTED_MARKERS = /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\](?:[ \t]+|$))?)?/;

/** The characters of `source` by count, but white space and digits (which a list renumbers). */
function characters(source: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const char of source)
    if (!/[\s\d]/.test(char)) counts.set(char, (counts.get(char) ?? 0) + 1);
  return counts;
}

/**
 * Whether the newest text of `after` holds every character of the pasted `text` that the newest
 * text of `before` didn't (its markers and boxes aside, which a paste writes anew): nothing of the
 * paste was dropped (#2107).
 */
export function holdsPaste(before: string, after: string, text: string): boolean {
  const was = characters(newestView(before).text);
  const now = characters(newestView(after).text);
  const wanted = text
    .split('\n')
    .map((line) => line.replace(PASTED_MARKERS, ''))
    .join('\n');
  for (const [char, count] of characters(wanted)) {
    if ((now.get(char) ?? 0) - (was.get(char) ?? 0) < count) return false;
  }
  return true;
}

/**
 * A paste of list items into a list item (`planListPaste`): one step to undo, a selection in the
 * item deleted first as typing deletes it. False where the paste is not that, and goes in as text.
 * It goes in whole or not at all (#2107): a step after the first that the tracked layer would refuse
 * or ask about, or that has no plan, puts its text in instead, and a paste that still lost some of
 * its text is taken back and left to the text path.
 */
export function pasteListItems(
  view: EditorView,
  text: string,
  clock: ParseClock = parseClock(),
): boolean {
  const pasted = pastedItems(text);
  if (!pasted) return false;
  const { state } = view;
  const { main } = state.selection;
  if (state.selection.ranges.length > 1) return false;
  // One budget for the parser for the whole paste (the caller's, which `place` takes from after
  // it), which every step below takes from: where the parse can't reach the list in it, the list is
  // read from its lines (#2091).
  /** What the tracked layer does with an edit on `at`: makes it, refuses it, or asks about it. */
  const probe = (at: EditorState, edit: KeyEdit): 'made' | 'refused' | 'asked' => {
    if (edit.refusal) return edit.untracked ? 'asked' : 'refused';
    if (edit.accepted) return 'asked';
    // The transaction `applyKeyEdit` makes, not dispatched: with the annotations the edit is made
    // with (a widened write, a Return's record), the probe's only where the edit has another form.
    const annotations = keyEditAnnotations(at, edit);
    if (edit.final) annotations.push(trackedEditAnnotation.of(true));
    if (edit.fallback && !edit.fallback.refusal) annotations.push(probeAnnotation.of(true));
    const effects = at.update({
      changes: edit.changes,
      selection: edit.selection,
      userEvent: edit.userEvent,
      annotations,
    }).effects;
    const refusedHere = effects.some((effect) => effect.is(refusedEditEffect));
    const heldHere = effects.some((effect) => effect.is(heldEditEffect));
    // Where the edit has another form, `applyKeyEdit` makes that one when this is refused or held,
    // or asks in the other form's words where that one only refuses.
    if (edit.fallback && (refusedHere || heldHere)) {
      if (heldHere && edit.fallback.refusal !== undefined && !edit.fallback.untracked)
        return 'asked';
      return probe(at, {
        ...edit.fallback,
        ...(edit.join ? { join: true, userEvent: edit.userEvent } : {}),
      });
    }
    if (refusedHere) return 'refused';
    return heldHere ? 'asked' : 'made';
  };
  /** In a list of tasks, whether the tracked layer has no fine form for an edit: the paste goes in
   * as text there, as before #1876 (#2043). */
  const unfineInTasks = (at: EditorState, edit: KeyEdit) =>
    at
      .update({
        changes: edit.changes,
        selection: edit.selection,
        userEvent: edit.userEvent,
        annotations: probeAnnotation.of(true),
      })
      .effects.some((effect) => effect.is(refusedEditEffect) || effect.is(heldEditEffect));
  /** The text before and after the last step that went in, read only where `rest` needs it. */
  let written: { before: EditorState; after: EditorState } | null = null;
  /**
   * A step after the first: made only where the tracked layer makes it as it is (a question in the
   * middle of a paste would leave its first steps made and the rest to an answer). Whether it went in.
   */
  const step = (edit: KeyEdit | null): boolean => {
    if (!edit || probe(view.state, edit) !== 'made') return false;
    const before = view.state;
    applyKeyEdit(view, edit);
    if (view.state.doc.eq(before.doc)) return false;
    written = { before, after: view.state };
    return true;
  };
  /** The paste as text at the caret, joined to its step, where the items didn't go in. */
  const asText = (): boolean => {
    const at = view.state.selection.main.head;
    return step({
      changes: [{ from: at, insert: text }],
      selection: EditorSelection.single(at + text.length),
      userEvent: 'delete.selection',
      join: true,
    });
  };
  /** What followed the list in the paste, after the list, in the same step to undo; where that
   * isn't made, after the last pasted item's line, as text: never at a caret with text after it. */
  const rest = (): void => {
    const trailing = pasted.at(-1)?.trailing;
    if (!trailing) return;
    // The end of the last pasted item. With Track Changes off the caret is after it, where the
    // items' step put it; with it on, the caret the tracked layer leaves can stand on another line
    // (#2123), and the item is found in what the step wrote.
    const at = written?.after === view.state ? itemsEnd(written.before, view.state, pasted) : null;
    const itemEnd = at ?? view.state.selection.main.head;
    // Where the tracked layer widened the items' step to the list's replacement beside another
    // person's mark, what followed goes after the whole list, as before (#2395 review).
    const widened =
      !!written &&
      written.after === view.state &&
      mySubs(written.after) > mySubs(written.before) &&
      othersMarkIn(written.before, 0, written.before.doc.length);
    const planned = widened
      ? planRest(view.state, pasted, clock, itemEnd, 'list')
      : planRestPlaced(view.state, pasted, clock, itemEnd);
    if (planned && step({ ...planned, joinsNewest: true })) {
      caretAfterItems(view, pasted, trailing);
      return;
    }
    // Where that isn't made, after the line of the last pasted item.
    const end = view.state.doc.lineAt(at ?? view.state.selection.main.head).to;
    step({
      changes: [{ from: end, insert: `\n\n${trailing.join('\n')}` }],
      selection: view.state.selection,
      userEvent: 'input.paste',
      joinsNewest: true,
    });
  };
  /** The end of a paste whose first step went in: all of it is in, or it is taken back (one Undo,
   * its steps being one step) and left to the text path, which writes it as text or refuses it
   * with its own words: never half a paste, and never a paste that says nothing. */
  const finish = (base: Text): boolean => {
    if (holdsPaste(base.toString(), view.state.doc.toString(), text)) return true;
    if (!view.state.doc.eq(state.doc))
      undo({ state: view.state, dispatch: (tr) => view.dispatch(tr) });
    if (!view.state.doc.eq(state.doc)) console.error('A list paste taken back left a change');
    return false;
  };
  // The plan is made as it is. Where the tracked layer has no fine form for it (an item that holds
  // code, another person's mark beside the caret, with Track Changes on), it widens it to the unit
  // that holds it, written with the items as items, or asks, as for any edit: a paste of items
  // never goes in as text, which would leave its first marker in the item (#1876). In a list of
  // tasks the paste goes in as text there, as before (`inTaskList`). Where the first step would be
  // refused, the paste goes in as text too.
  const tasks = inTaskList(state, main.head, clock);
  if (main.empty) {
    const bare = bareMarkerAt(state);
    if (bare !== null) {
      // The space after the marker first, written as it is, then the paste after it: one step.
      const space: KeyEdit & { isolateBefore?: boolean } = {
        changes: [{ from: bare, insert: ' ' }],
        selection: EditorSelection.single(bare + 1),
        userEvent: 'input.paste',
        plain: true,
        isolateBefore: true,
      };
      const after = state.update({
        changes: space.changes,
        selection: space.selection,
        annotations: trackedEditAnnotation.of(true),
      }).state;
      const planned = planListPaste(after, pasted, clock);
      if (!planned || probe(after, planned) !== 'made') return false;
      applyKeyEdit(view, space);
      if (view.state.doc.eq(state.doc)) return false;
      const items = planListPaste(view.state, pasted, clock);
      if (step(items && { ...items, userEvent: 'delete.selection', join: true })) rest();
      else asText();
      return finish(state.doc);
    }
    const planned = planListPaste(state, pasted, clock);
    if (!planned) return false;
    const first = probe(state, planned);
    if (first === 'refused' || (tasks && unfineInTasks(state, planned))) return false;
    // With Track Changes on, the items and what followed them in one insertion where that is made as
    // it is: the rest written as a step after the items' own insertion may have none.
    const trailing = pasted.at(-1)?.trailing;
    const whole =
      first === 'made' && trailing && state.field(trackingField, false)
        ? planItemsWithRest(state, planned, pasted, clock)
        : null;
    if (whole) {
      if (!applyKeyEdit(view, whole)) return false;
      if (view.state.doc.eq(state.doc)) return true;
      caretAfterItems(view, pasted, trailing!);
      return finish(state.doc);
    }
    if (!applyKeyEdit(view, planned)) return false;
    // Asked about: the question writes it, or nothing.
    if (first === 'asked' || view.state.doc.eq(state.doc)) return true;
    written = { before: state, after: view.state };
    rest();
    return finish(state.doc);
  }
  // Over a selection: planned on the text without it first, so that nothing is deleted for a paste
  // that then goes in as text.
  // Both ends in the text of an item (a selection over a marker or a checkbox is text's way).
  const inText = (pos: number) => {
    const block = blockAt(state, pos);
    return (
      block?.kind === 'paragraph' &&
      block.containers.at(-1)?.kind === 'item' &&
      pos >= textStart(state, block) &&
      pos <= Math.max(textEnd(state, block), textStart(state, block))
    );
  };
  if (!inText(main.from) || !inText(main.to)) return false;
  const deletion: KeyEdit = {
    changes: [{ from: main.from, to: main.to }],
    selection: EditorSelection.single(main.from),
    // Named as the paste is, which the history joins it to.
    userEvent: 'input.paste',
  };
  if (probe(state, deletion) !== 'made') return false;
  const without = state.update({ ...deletion, changes: deletion.changes }).state;
  const planned = planListPaste(without, pasted, clock);
  if (
    !planned ||
    probe(without, planned) === 'refused' ||
    (tasks && unfineInTasks(without, planned))
  ) {
    return false;
  }
  applyKeyEdit(view, { ...deletion, isolateBefore: true });
  // Refused: nothing more.
  if (view.state.doc.eq(state.doc)) return true;
  const deleted = view.state.doc;
  // Named as a deletion, which the history joins to the step before it (only typing and deletions
  // join); the step keeps the name of the first, Paste. The plan was made on the text without the
  // selection above; where it is gone after the real deletion, or isn't made, the text goes in.
  const items = planListPaste(view.state, pasted, clock);
  // With Track Changes on, the items and what followed them as one insertion, as at a caret.
  const trailing = pasted.at(-1)?.trailing;
  const whole =
    items && trailing && view.state.field(trackingField, false)
      ? planItemsWithRest(view.state, items, pasted, clock)
      : null;
  if (whole && step({ ...whole, userEvent: 'delete.selection', join: true })) {
    caretAfterItems(view, pasted, trailing!);
  } else if (step(items && { ...items, userEvent: 'delete.selection', join: true })) rest();
  else asText();
  return finish(deleted);
}

/**
 * What followed a pasted list, right after the last pasted item (`planRest`, #2342), with Track
 * Changes on or off: there, else right after the item's text, wherever the edit is made as it is and
 * lies in no other person's change; else after the whole list, as before, which the base wrote
 * soundly beside their changes.
 */
function planRestPlaced(
  state: EditorState,
  pasted: PastedItem[],
  clock: ParseClock,
  at: number,
): KeyEdit | null {
  for (const where of ['item', 'inside'] as const) {
    const edit = planRest(state, pasted, clock, at, where);
    if (!edit) return null;
    if (!inOthersChange(state, edit) && !unfine(state, edit)) return edit;
  }
  // Beside another person's change, after the whole list, as before; else the tracked layer widens
  // the split to the list's replacement, which reads as Track Changes off does.
  const list = outermostList(state, at, clock);
  if (list && othersMarkIn(state, list.from, list.to)) {
    return planRest(state, pasted, clock, at, 'list');
  }
  return planRest(state, pasted, clock, at, 'item');
}

/** How many replacements of the author's own the text holds. */
function mySubs(state: EditorState): number {
  const me = state.facet(authorFacet)?.handle;
  return state
    .field(parsedField)
    .marks.filter((mark) => mark.kind === 'sub' && mark.entry.by === me).length;
}

/** Whether a mark of another person has a marker in `from`–`to`. */
function othersMarkIn(state: EditorState, from: number, to: number): boolean {
  const me = state.facet(authorFacet)?.handle;
  return state
    .field(parsedField)
    .marks.some(
      (mark) =>
        mark.entry.by !== me &&
        mark.segments.some(
          ({ open, close }) =>
            (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
        ),
    );
}

/**
 * The items and what followed them as one edit (#2342), where the items' plan is a plain one: the
 * tracked layer writes it as one insertion, where the rest written after the items' own insertion
 * as a second step has no fine form (at an item's start or in its middle). Null where it isn't
 * made as it is, or lies in another person's change.
 */
function planItemsWithRest(
  state: EditorState,
  planned: KeyEdit,
  pasted: PastedItem[],
  clock: ParseClock,
): KeyEdit | null {
  const plain = ['changes', 'selection', 'userEvent', 'caretAfterText'];
  if (Object.keys(planned).some((key) => !plain.includes(key))) {
    return null;
  }
  const items = ChangeSet.of(planned.changes, state.doc.length);
  const mid = state.update({ changes: items, selection: planned.selection, filter: false }).state;
  // The end of the last pasted item, in what the items' plan wrote: the caret it leaves can be on
  // the line after it, where the item it was pasted in the middle of goes on.
  const text = lastPastedText(pasted);
  let at = -1;
  items.iterChanges((_fromA, _toA, fromB, toB, inserted) => {
    const found = inserted.toString().lastIndexOf(text);
    if (text && found >= 0 && toB > fromB) at = fromB + found + text.length;
  });
  if (at < 0) return null;
  const rest = planRest(mid, pasted, clock, at, 'item');
  if (!rest) return null;
  const restSet = ChangeSet.of(rest.changes, mid.doc.length);
  const both = items.compose(restSet);
  const changes: { from: number; to: number; insert: string }[] = [];
  both.iterChanges((from, to, _fromB, _toB, inserted) => {
    const last = changes.at(-1);
    if (last && from - last.to <= 1) {
      last.insert += state.sliceDoc(last.to, from) + inserted.toString();
      last.to = to;
    } else changes.push({ from, to, insert: inserted.toString() });
  });
  const edit: KeyEdit = {
    changes,
    selection: planned.selection.map(restSet, -1),
    userEvent: planned.userEvent,
    ...(planned.caretAfterText ? { caretAfterText: planned.caretAfterText } : {}),
  };
  if (inOthersChange(mid, rest)) return null;
  // After code, the blank line in front of the next item is the closer's own line, which the
  // tracked layer puts it on: written again, the insertion would leave two once accepted (#2395).
  // The blank line goes after the closing fence, whatever follows it: at the end of the insertion, or
  // in front of the marker of the item the paste split.
  const [only] = changes;
  const closer = /(\n[ \t>]*(?:```|~~~)[^\n]*)\n[ \t>]*(?=\n[^\n]*$|$)/;
  if (changes.length === 1 && only && closer.test(only.insert)) {
    const shorter: KeyEdit = {
      ...edit,
      changes: [{ ...only, insert: only.insert.replace(closer, '$1') }],
    };
    if (!unfine(state, shorter)) return shorter;
  }
  return unfine(state, edit) ? null : edit;
}

/** Whether an edit's first change lies strictly inside another person's change, from its opener
 * to its closer (a comment over a list too), or right in front of one that starts on the next line
 * (a comment on the item below): a split there has no order that decides it (#2395). */
function inOthersChange(state: EditorState, edit: KeyEdit): boolean {
  const first = ChangeSet.of(edit.changes, state.doc.length);
  let at = -1;
  first.iterChangedRanges((from) => {
    if (at < 0) at = from;
  });
  if (at < 0) return false;
  const me = state.facet(authorFacet)?.handle;
  const line = state.doc.lineAt(at);
  const next = line.number < state.doc.lines ? state.doc.line(line.number + 1).to : line.to;
  return state.field(parsedField).marks.some((mark) => {
    if (mark.entry.by === me) return false;
    const start = mark.segments[0]?.open.from;
    const last = mark.segments.at(-1);
    const end = last ? (last.close ?? last.content).to : undefined;
    if (start === undefined || end === undefined) return false;
    return (at > start && at < end) || (start >= at && start <= next);
  });
}

/** Whether the tracked layer has no fine form for `edit`: it would widen it, refuse it or ask. */
function unfine(state: EditorState, edit: KeyEdit): boolean {
  return state
    .update({
      changes: edit.changes,
      selection: edit.selection,
      userEvent: edit.userEvent,
      annotations: probeAnnotation.of(true),
    })
    .effects.some((effect) => effect.is(refusedEditEffect) || effect.is(heldEditEffect));
}

/**
 * The caret after the last pasted item once what followed it went in: where the tracked layer
 * wrote the list's replacement, the caret it leaves is at the replacement's edge. Found in the
 * text the step wrote: the last pasted item's text, the last one in front of what followed.
 */
function caretAfterItems(
  view: EditorView,
  pasted: readonly PastedItem[],
  trailing: string[],
): void {
  const last = view.state.field(lastChange, false);
  const text = lastPastedText(pasted);
  const rest = trailing.find((line) => line.trim() !== '')?.trim();
  if (!last || !text || !rest) return;
  let from = -1;
  last.changes.iterChangedRanges((_fromA, _toA, fromB) => {
    if (from < 0) from = fromB;
  });
  const doc = view.state.doc.toString();
  const restAt = doc.indexOf(rest, Math.max(0, from));
  if (restAt < 0) return;
  const textAt = doc.lastIndexOf(text, restAt);
  if (textAt < 0 || textAt < from - text.length - 1) return;
  const caret = textAt + text.length;
  if (view.state.selection.main.head === caret) return;
  view.dispatch({ selection: EditorSelection.cursor(caret), userEvent: 'select' });
}

/** The last change to the text: the text it was made to, and its changes. */
const lastChange = StateField.define<{ before: Text; changes: ChangeSet } | null>({
  create: () => null,
  update: (value, tr) =>
    tr.docChanged ? { before: tr.startState.doc, changes: tr.changes } : value,
});

/**
 * With Track Changes on, where the last pasted item's text ends in what the tracked step that made
 * `after` of `before` wrote (its changes, in the body): never text that stood there before, as a
 * search of the document could find. Null with Track Changes off, where the step was several
 * changes, or where the item's text isn't in what it wrote.
 */
function itemsEnd(
  before: EditorState,
  after: EditorState,
  pasted: readonly PastedItem[],
): number | null {
  if (!after.field(trackingField, false)) return null;
  const last = after.field(lastChange, false);
  const text = lastPastedText(pasted);
  if (!last || last.before !== before.doc || !text) return null;
  const bodyBefore = bodyEnd(before.field(parsedField)) ?? before.doc.length;
  const bodyAfter = bodyEnd(after.field(parsedField)) ?? after.doc.length;
  let from = -1;
  let to = -1;
  // What it wrote in the body: not the ledger, which a tracked step writes too, at the end.
  last.changes.iterChangedRanges((fromA, _toA, fromB, toB) => {
    const end = Math.min(toB, bodyAfter);
    if (fromA > bodyBefore || end <= fromB) return;
    if (from < 0) from = fromB;
    to = Math.max(to, end);
  });
  if (from < 0 || to <= from) return null;
  const found = after.sliceDoc(from, to).lastIndexOf(text);
  return found < 0 ? null : from + found + text.length;
}

/** An item of a pasted list, as `pastedItems` reads it. */
type PastedItem = NonNullable<ReturnType<typeof pastedItems>>[number];

/** The last line of text of the last pasted item, without its marker: the deepest last one's. */
function lastPastedText(items: readonly PastedItem[]): string {
  const item = items.at(-1);
  if (!item) return '';
  if (item.more?.some((line) => line.trim() !== '')) {
    const line = item.more.findLast((each) => each.trim() !== '')!;
    return line.trim().replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '');
  }
  if (item.kids.length) return lastPastedText(item.kids);
  return item.text.split('\n').at(-1)!.trim();
}

/**
 * A key that acts in Clean and Redlines, and leaves Plain to CodeMirror. So it does on a line the
 * parse's depth bound cut (#2258's review): there the editor's tree holds fewer quotes and lists
 * than the file, and a write planned from it would be the tree's, not the file's. An edit inside
 * the line's text goes through and the format tracks it; one that would change its quotes and
 * lists is told (`cutLineGuard`).
 */
function blockKey(run: Command): Command {
  return (view) =>
    view.state.field(viewModeField, false) !== 'raw' && !onCutLine(view.state) && run(view);
}

/** Whether a line of the selection was cut by the parse's depth bound (`cutByBound`). */
function onCutLine(state: EditorState): boolean {
  return state.selection.ranges.some(
    (range) => cutByBound(state, range.head) || cutByBound(state, range.anchor),
  );
}

/**
 * Takes the open empty line back, from the record or, with none, as leaving it does, the caret at
 * the end of the text above. False when it can't go.
 */
function takeBackEmptyLine(view: EditorView): boolean {
  // The Return after it joins its step: one step to undo.
  if (takeBack(view, 'delete.selection', undefined, 'before')) return true;
  const { doc } = view.state;
  const open = openBlock(view.state);
  if (!open) return false;
  const above = doc.line(doc.lineAt(open.empty.from).number - 1);
  const syntax = /(?:\\| {2,})$/.exec(above.text)?.[0].length ?? 0;
  return closeOpen(view, EditorSelection.single(above.to - syntax));
}

/**
 * Return or Shift-Return again in the empty item that Return at the end of an item's text just left
 * above the item's nested list, with Track Changes on (#1814): that Return is taken back, and the
 * key opens the empty paragraph after the list, as it does with Track Changes off. The format takes
 * the item's removal and the list's move only as two changes, which it can't track together.
 */
function leaveNestedItem(view: EditorView): boolean {
  if (!inEmptyItemOverList(view.state)) return false;
  if (!takeBack(view, 'delete.selection', undefined, 'before')) return false;
  const again = openAfterNestedList(view.state);
  if (again) {
    applyKeyEdit(view, { ...again, userEvent: 'delete.selection', join: true, record: true });
  }
  return true;
}

/** Whether the caret is on the open empty line Shift-Return left. */
function onOpenLine(state: EditorState): boolean {
  const open = openBlock(state);
  const { main } = state.selection;
  return !!open?.line && main.empty && main.head >= open.empty.from && main.head <= open.empty.to;
}

/**
 * Whether the caret is in an open empty paragraph where Shift-Return does what Return does (#2552):
 * not an empty item, nor Shift-Return's line, and not two where Return itself writes wrong: the
 * paragraph ⌘↩ opened in a list item, whose Return Undo doesn't give back (#2584), and the one under
 * a callout's head, whose Return takes the callout's text out of it (#2585). There it does nothing,
 * as before.
 */
function inOpenParagraph(state: EditorState): boolean {
  const open = openBlock(state);
  const { main } = state.selection;
  if (
    !open ||
    open.item ||
    open.line ||
    !main.empty ||
    main.head < open.empty.from ||
    main.head > open.empty.to
  ) {
    return false;
  }
  const pressed = open.pressedIn && blockAt(state, open.pressedIn.from);
  if (pressed && pressed.kind === 'paragraph' && pressed.containers.at(-1)?.kind === 'item') {
    return false;
  }
  // The first line with text above it: a callout's head, past the quote's blank lines.
  const { doc } = state;
  let at = doc.lineAt(open.empty.from).number - 1;
  while (at >= 1 && /^[ \t>]*$/.test(doc.line(at).text)) at--;
  return at < 1 || calloutHead(state, doc.line(at).text) === null;
}

const returnKey = blockKey((view) => {
  // In the open empty item Markdown can't hold at its level: out one level, where it can.
  const open = openBlock(view.state);
  const { main } = view.state.selection;
  if (open?.item && main.empty && main.head >= open.empty.from && main.head <= open.empty.to) {
    const out = planOrAsk(view.state, planTab, true);
    if (out) return applyKeyEdit(view, out);
  }
  if (open?.line && main.empty && main.head >= open.empty.from && main.head <= open.empty.to) {
    // On the empty line Shift-Return opened: that is taken back, and Return opens an empty
    // paragraph below the block (two steps: replacing the line break in one edit would leave the
    // split pending).
    if (!takeBackEmptyLine(view)) return true;
    // After Shift-Return again on it (#2338), the line it was held on before is open again: every
    // one is taken back, so that Return starts the item as after one Shift-Return.
    for (let more = 0; more < 100 && onOpenLine(view.state); more++) {
      if (!takeBack(view, 'delete.selection', undefined, 'none')) break;
    }
    const again = planReturn(view.state);
    return again
      ? applyKeyEdit(view, { ...again, userEvent: 'delete.selection', join: true, record: true })
      : true;
  }
  // On the open line that Return at the end of indented code left: that Return is taken back, and
  // the key opens the empty paragraph after the code.
  const indented = main.empty ? openIndentedLine(view.state, main.head) : null;
  if (indented && takeBack(view, 'delete.selection', undefined, 'before')) {
    const code = blockAt(view.state, view.state.selection.main.head);
    const again = code && returnAtEnd(view.state, code);
    return again
      ? applyKeyEdit(view, { ...again, userEvent: 'delete.selection', join: true, record: true })
      : true;
  }
  if (leaveNestedItem(view)) return true;
  // In the paragraph ⌘↩ opened in a list item (its indent alone on its line, under the item's
  // paragraph): that is taken back, and Return makes the new item it makes at the end of the item's
  // text, as Return did there before ⌘↩ opened paragraphs (#2315's review: the new item written into
  // the paragraph's lines was refused with Track Changes on, at a loose list's last item).
  if (open && !open.item && !open.line && open.pressedIn && main.empty) {
    const line = view.state.sliceDoc(open.empty.from, open.empty.to);
    const pressed = blockAt(view.state, open.pressedIn.from);
    if (
      main.head >= open.empty.from &&
      main.head <= open.empty.to &&
      /^[ \t]+$/.test(line.replace(/^(?:[ \t]*> ?)+/, '')) &&
      pressed?.kind === 'paragraph' &&
      pressed.containers.at(-1)?.kind === 'item' &&
      takeBack(view, 'delete.selection', undefined, 'before')
    ) {
      const again = planReturn(view.state);
      return again
        ? applyKeyEdit(view, { ...again, userEvent: 'delete.selection', join: true, record: true })
        : true;
    }
  }
  // Return again in the empty paragraph: `&nbsp;` is typed into it, a line of room (format §3.4;
  // with Track Changes on, the paragraph is the author's insertion), and Return opens the next
  // empty paragraph below it: one step to undo.
  if (inRoomParagraph(view.state)) {
    const head = view.state.selection.main.head;
    applyKeyEdit(view, {
      changes: [{ from: head, insert: NBSP_LINE }],
      selection: EditorSelection.single(head + NBSP_LINE.length),
      userEvent: 'input.type',
      record: true,
      join: true,
      isolateBefore: true,
    });
    const then = planReturn(view.state);
    if (then) {
      applyKeyEdit(view, { ...then, userEvent: 'delete.selection', join: true, record: true });
    }
    return true;
  }
  const over = planSelectionReturn(view.state);
  if (over) {
    const before = view.state.doc;
    applyKeyEdit(view, { ...over.deletion, join: false, isolateBefore: true });
    // Refused: nothing more.
    if (view.state.doc.eq(before) || !over.then) return true;
    const then = over.then(view.state);
    if (then) applyKeyEdit(view, then);
    return true;
  }
  const edit = planOrAsk(view.state, planReturn);
  return edit ? applyKeyEdit(view, edit) : false;
});

/**
 * Shift-Return: a hard line break in a block's text (`planShiftReturn`). Over a selection, the
 * selection goes as typing deletes it, then the hard break, in one step to undo.
 */
/** A key edit that changes nothing, to carry a refusal. */
const nothingAt = (state: EditorState): KeyEdit => ({
  changes: [],
  selection: state.selection,
  userEvent: 'input.break.line',
});

/**
 * Shift-Return on the empty line Shift-Return opened at a paragraph's end (#2338): one more hard
 * break, a line of only a backslash where the empty line was, and the empty line under it. Kept in
 * the record of Returns with the first: leaving the line with nothing typed takes them all back,
 * since breaks at a paragraph's end read as none.
 */
function breakAgainOnLine(view: EditorView): boolean {
  const { state } = view;
  const open = openBlock(state);
  const { head } = state.selection.main;
  if (!open?.line || head < open.empty.from || head > open.empty.to) return false;
  const line = state.doc.lineAt(head);
  const lead = state.sliceDoc(line.from, head);
  if (!/^[ \t>]*$/.test(lead)) return false;
  const insert = `\\\n${lead}`;
  return applyKeyEdit(view, {
    changes: [{ from: head, insert }],
    selection: EditorSelection.single(head + insert.length),
    userEvent: 'input.break.line',
    open: { at: head, assoc: 1, down: 1, line: true },
    caretInOpen: true,
    record: true,
    // With Track Changes on, the line and its break are the author's own insertion already, which
    // this line break goes into as it is (#2338).
    plain: true,
  });
}

const shiftReturnKey = blockKey((view) => {
  const { main } = view.state.selection;
  if (!main.empty) {
    if (view.state.selection.ranges.length > 1) return false;
    const before = view.state.doc;
    // Refused whole, before anything is deleted, where the line break would be refused after it
    // (inside a heading).
    const deleted = view.state.update({
      changes: [{ from: main.from, to: main.to }],
      selection: EditorSelection.single(main.from),
    }).state;
    const refusal = planShiftReturn(deleted)?.refusal;
    if (refusal) return applyKeyEdit(view, { ...nothingAt(view.state), refusal });
    // Deleted as typing deletes it, a join across blocks.
    applyKeyEdit(view, {
      changes: [{ from: main.from, to: main.to }],
      selection: EditorSelection.single(main.from),
      userEvent: 'delete.selection',
      isolateBefore: true,
    });
    if (view.state.doc.eq(before)) return true;
    // Named as the deletion is, which the history joins it to; kept in the record of Returns. It
    // joins the deletion's step whatever came between: a deletion the tracked layer widened, with
    // its notice, left the step closed to a join by time and selection, and Undo took back only
    // the line break (#1821).
    const then = planShiftReturn(view.state);
    if (then) {
      applyKeyEdit(view, {
        ...then,
        userEvent: 'delete.selection',
        join: true,
        joinsNewest: true,
        record: true,
      });
    }
    return true;
  }
  if (leaveNestedItem(view)) return true;
  if (breakAgainOnLine(view)) return true;
  // In the empty paragraph that Return or ⌘↩ just opened: what Return does there (#2552). A hard
  // break has nothing to break after in it, and Markdown can't write one there; a key typed is
  // never a silent no-op.
  if (inOpenParagraph(view.state)) return returnKey(view);
  const edit = planOrAsk(view.state, planShiftReturn);
  return edit ? applyKeyEdit(view, edit) : false;
});

/**
 * Backspace right after a Return takes it back, from the record; at a block's edge it acts on
 * blocks (`planBackspace`); otherwise CodeMirror's. Option- and Command-Backspace act as it at an
 * edge, and are CodeMirror's inside the text.
 */
const backspaceKey = blockKey((view) => {
  if (takeBack(view)) return true;
  const edit = planOrAsk(view.state, planBackspace);
  return edit ? applyKeyEdit(view, edit) : false;
});

/**
 * Delete in an empty block right after the Return that opened it takes the Return back; at a
 * block's end it joins the next block (`planDelete`); otherwise CodeMirror's.
 */
const deleteKey = blockKey((view) => {
  if (takeBack(view, 'delete.forward.block', nextTextStart)) return true;
  const edit = planOrAsk(view.state, planDelete);
  return edit ? applyKeyEdit(view, edit) : false;
});

/** The kinds of block in which Tab does nothing, and keeps the focus in the document. */
const TAB_DOES_NOTHING = new Set(['paragraph', 'heading', 'rule', 'definition']);

/**
 * Tab and Shift-Tab: in a list item the item moves (`planTab`); in a paragraph, a heading or a
 * quote nothing does, and the focus stays in the document, as in a word processor, with Escape and
 * then Tab (CodeMirror's `tabFocusMode`, which keydown handles before any key) or ⇧⌥M to leave.
 * The blocks that give Tab a meaning of their own (code, tables, front matter) decline here.
 */
const tabKey = (outdent: boolean): Command => {
  const key = blockKey((view) => {
    if (view.state.selection.ranges.length > 1) return false;
    // Tab in an item of an HTML list (that has an exact twin) converts the list first (#690), and
    // only when there is an item above to go under (or, for Shift-Tab, a level to leave).
    if (htmlListMoves(view.state, outdent) && convertTwin(view) !== true) return true;
    const edit = planOrAsk(view.state, planTab, outdent);
    if (edit) return applyKeyEdit(view, edit);
    const block = blockAt(view.state, view.state.selection.main.head);
    // Code, display math, HTML blocks and front matter indent by their own unit.
    const code = block && planCodeTab(view.state, block, outdent);
    if (code) return applyKeyEdit(view, code);
    return !!block && TAB_DOES_NOTHING.has(block.kind);
  });
  // On a line the depth bound cut, Tab and Shift-Tab change its lists: told, and nothing written.
  return (view) => {
    if (view.state.field(viewModeField, false) === 'raw' || !onCutLine(view.state))
      return key(view);
    view.dispatch({ effects: refusedEditEffect.of(CUT_LINE) });
    return true;
  };
};

/**
 * Indents or outdents the list items at the selection, as Tab and Shift-Tab do (the Paragraph
 * menu's Indent and Outdent, ⌘] and ⌘[). False where the selection isn't in a list item.
 */
export function indentItems(view: EditorView, outdent: boolean): boolean {
  const edit = planOrAsk(view.state, planTab, outdent);
  return edit ? applyKeyEdit(view, edit) : false;
}

/** A key that only moves the caret, as `plan` says, or declines. */
const motionKey = (plan: (state: EditorState) => KeyEdit | null) =>
  blockKey((view) => {
    const edit = plan(view.state);
    return edit ? applyKeyEdit(view, edit) : false;
  });

/** ⇧⌥↑ and ⇧⌥↓ select by paragraph: never CodeMirror's, which move the source line. (⌥↑ and ⌥↓ move
 * the blocks, `move.ts`.) */
const paragraphKey = (forward: boolean, extend: boolean) =>
  blockKey((view) => {
    const edit = planParagraphMotion(view.state, forward, extend);
    return edit ? applyKeyEdit(view, edit) : true;
  });

/**
 * ⌥← and ⌥→ (Ctrl off the Mac; with ⇧, selecting): by word, and at a block's edge across its break, as they cross a
 * line break in other Mac apps: the word move goes on from the end of the text above, or the start
 * of the text below, never resting in the hidden lines between. Inside the text it is CodeMirror's.
 */
const groupKey = (forward: boolean, extend: boolean) =>
  blockKey((view) => {
    const { state } = view;
    if (state.selection.ranges.length > 1) return false;
    const { anchor, head } = state.selection.main;
    const crossing = (forward ? planArrowRight : planArrowLeft)(
      state.update({ selection: EditorSelection.cursor(head) }).state,
    );
    if (!crossing) return false;
    const from = crossing.selection.main.head;
    const at = view.moveByGroup(EditorSelection.cursor(from), forward).head;
    return applyKeyEdit(view, {
      ...crossing,
      selection: extend ? EditorSelection.single(anchor, at) : EditorSelection.single(at),
    });
  });

/**
 * ⇧← and ⇧→ at a block's edge: the selection's head goes where ← and → take the caret, across the
 * break to the end of the text above or the start of the text below in one press, over the prefix
 * between whether it shows or not (design: block editing, "Arrows, clicks, selection"). CodeMirror's
 * would stop in the prefix, and select the space of a heading's `## ` (walk seed 539, #1321), which
 * Return or typing then replaced, taking the heading's syntax apart. Inside the text it is
 * CodeMirror's.
 */
const extendKey = (forward: boolean) =>
  blockKey((view) => {
    const { state } = view;
    if (state.selection.ranges.length > 1) return false;
    const { anchor, head } = state.selection.main;
    const crossing = (forward ? planArrowRight : planArrowLeft)(
      state.update({ selection: EditorSelection.cursor(head) }).state,
    );
    if (!crossing) return false;
    const at = crossing.selection.main.head;
    // At the end of the last block, nowhere to go: the selection stays.
    if (at === head) return true;
    return applyKeyEdit(view, { ...crossing, selection: EditorSelection.single(anchor, at) });
  });

/**
 * ⌘← and ⌃A, ⌘→, ⌃E and End: the visual line's start or end, the block's text on its first or last
 * row. End rests in front of the hidden closers that end the text, where typing leaves the caret
 * (#434): CodeMirror's End goes past them, to a place that the DOM can't tell from the start of
 * the next line, where a command that changes the text takes the caret to the next block.
 */
const lineBoundaryKey = (forward: boolean) =>
  blockKey((view) => {
    const { main } = view.state.selection;
    if (view.state.selection.ranges.length > 1) return false;
    // As CodeMirror's own line boundary keys: the layout's answer, or, where that is where the caret
    // is already (the end of a wrapped row), the end of the whole line; and the side the answer has
    // (`assoc`), which keeps the caret on the row it was moved to, not the start of the next one.
    const visual = view.lineBlockAt(main.head);
    let moved = view.moveToLineBoundary(main, forward, true);
    if (moved.head === main.head && moved.head !== (forward ? visual.to : visual.from)) {
      moved = view.moveToLineBoundary(main, forward, false);
    }
    // With no layout, or one that answers on the wrong side of the caret, the line's own end.
    let boundary = moved.head;
    const line = view.state.doc.lineAt(main.head);
    if (forward ? boundary < main.head : boundary > main.head) {
      boundary = forward ? line.to : line.from;
    }
    const pos = forward
      ? lineEndIn(view.state, main.head, boundary)
      : lineStartIn(view.state, main.head, boundary);
    const assoc = pos === moved.head ? moved.assoc : forward ? -1 : 1;
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(pos, assoc)]),
      userEvent: 'select',
      scrollIntoView: true,
    });
    return true;
  });

/** ⌃K and ⌘⌦ at the end of a block's text act as Delete; elsewhere CodeMirror's. */
const deleteAtEndKey = blockKey((view) => atTextEnd(view.state) && deleteKey(view));

/**
 * An empty paragraph above or below the top-level block the caret is in, the caret in it (the
 * command palette's ⌥↩ and ⌘↩). Whether the caret now stands on a line a block can be written on:
 * true on a blank line already, false where no paragraph may be opened.
 */
export function openAround(view: EditorView, where: 'above' | 'below'): boolean {
  const edit = planOpenAround(view.state, where);
  if (edit) return applyKeyEdit(view, edit);
  return onBlankLine(view.state);
}

const onBlankLine = (state: EditorState): boolean =>
  state.selection.main.empty && state.doc.lineAt(state.selection.main.head).text.trim() === '';

/** Whether `openAround` would leave the caret on a line a block can be written on. */
export function canOpenAround(state: EditorState, where: 'above' | 'below'): boolean {
  return planOpenAround(state, where) !== null || onBlankLine(state);
}

/**
 * An empty paragraph after `block`, out of its item but in the containers round the item (a quote's
 * marks, an outer item's indent): Return at its end, one level out. Its blank line below, where the
 * next block is right under it, is in the same insertion.
 */
function outOfItem(state: EditorState, block: Block): KeyEdit {
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  const end = block.containers.at(-2)?.prefix.to ?? block.lines.from;
  const cont = state
    .sliceDoc(block.lines.from, Math.max(block.lines.from, end))
    .replace(/([-*+]|\d{1,9}[.)])(?=[ \t]|$)/g, (marker) => ' '.repeat(marker.length));
  const blank = cont.replace(/[ \t]+$/, '');
  const at = last.to;
  const insert = `\n${blank}\n${cont}`;
  const next = last.number < doc.lines ? doc.line(last.number + 1) : null;
  const glued = next !== null && !/^[\s>]*$/.test(next.text);
  return {
    changes: [{ from: at, insert: glued ? `${insert}\n${blank}` : insert }],
    selection: EditorSelection.single(at + insert.length),
    userEvent: 'input.break',
    ...(glued ? { caretAfterText: { from: at, text: insert } } : {}),
    open: {
      at,
      assoc: 1,
      ...(glued ? { up: 1 } : {}),
      pressedIn: { from: block.lines.from, to: block.lines.to },
    },
  };
}

/**
 * A new paragraph at the end of a list item's paragraph (`returnAtEnd`), its blank lines one
 * insertion at the end of the paragraph's line: the paragraph below, the item's or the next item's,
 * set apart with it. With Track Changes on a tight list turning loose is written as a replacement
 * of the list, as a new item over a list is (format §3.12).
 */
function paragraphInItem(state: EditorState, block: Block): KeyEdit {
  const opened = returnAtEnd(state, block);
  const [first] = opened.changes as { from: number; insert: string }[];
  // The empty paragraph alone, with no blank line under it: the next item follows its text, so that
  // with Track Changes on it is one insertion in the item, which the list reads loose while it is
  // pending and tight again once it is rejected (#2230).
  const edit: KeyEdit = first
    ? { ...opened, changes: [first], open: opened.open && { ...opened.open, up: 0 } }
    : opened;
  if (!state.field(trackingField, false)) return edit;
  // In a quote the empty paragraph's lines hold `>`, which an insertion of them alone ends its
  // closer on: it goes in as it is, which the file never gets, and is written with the first
  // letter typed in it, one insertion in the item (#2315's review).
  if (first && /[^\s]/.test(first.insert)) return { ...edit, plain: true };
  // Where the format can't write it as it is, the list is replaced whole (format §3.12).
  return { ...edit, fallback: { ...edit, widenFirst: true } };
}

/** An item's marker and its task box, after any quote marks: what an item with no text holds. */
const ITEM_PREFIX = /^(?:[ \t]*>)*[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*/;

/**
 * Whether ⌘↩ opens a paragraph in the item at the end of `block`: a paragraph of an item, in a list
 * that holds no other person's change, with no nested list right under it. Over a nested list the
 * blank lines would end at that list's line, where Track Changes can't write them as they are.
 * Elsewhere ⌘↩ makes a new item, as Return does.
 */
function opensInItem(state: EditorState, block: Block | null): block is Block {
  if (!block || block.kind !== 'paragraph' || block.containers.at(-1)?.kind !== 'item')
    return false;
  // An item with no text: Return's (a new item, or out of the list), as before.
  const first = state.doc.lineAt(block.lines.from);
  if (state.sliceDoc(block.lines.from, block.lines.to).replace(ITEM_PREFIX, '').trim() === '') {
    return false;
  }
  // A lazy line in the paragraph (one not indented to the item's text): the format can't write the
  // new paragraph after it as it is, and would replace the list. A new item, as Return makes.
  const cont = state
    .sliceDoc(first.from, block.containers.at(-1)?.prefix.to ?? first.from)
    .replace(/\[[ xX]\][ \t]*$/, '')
    .replace(/[-+*]|\d{1,9}[.)]/, (marker) => ' '.repeat(marker.length));
  const lastLine = state.doc.lineAt(block.lines.to).number;
  for (let n = first.number + 1; n <= lastLine; n++) {
    if (!state.doc.line(n).text.startsWith(cont)) return false;
  }
  // A tab after the item's marker: the new paragraph's indent would be read otherwise (#2230).
  if (/^(?:[ \t]*>)*[ \t]*(?:[-+*]|\d{1,9}[.)])\t/.test(first.text)) return false;
  // Where another person's change is in the list (or in the quote round it), turning the list loose
  // would replace it whole, their change in it, or move their marker: a new item, with Track
  // Changes on or off.
  if (othersInBlock(state, block.lines.from)) return false;
  const { next } = neighbours(state, block);
  if (!next || next.containers.length <= block.containers.length) return true;
  return state.doc.lineAt(next.lines.from).number !== state.doc.lineAt(block.lines.to).number + 1;
}

/**
 * Whether a pending change, or a comment, of someone other than the author lies in the top-level
 * block that holds `pos`, or round it: read from the parse the editor keeps.
 */
function othersInBlock(state: EditorState, pos: number): boolean {
  const parsed = state.field(parsedField, false);
  if (!parsed) return true;
  const { doc } = state;
  // The start: the top-level block that holds `pos`, and the block before it. The tree is read only
  // where it is parsed; elsewhere from the document's start.
  let from = 0;
  if (syntaxTreeAvailable(state, pos)) {
    let top = syntaxTree(state).resolveInner(pos, 1);
    while (top.parent && top.parent.parent) top = top.parent;
    if (top.parent) from = (top.prevSibling ?? top).from;
  }
  // The end, from the text, never from a tree that may stop short (#2230): past the lines the list
  // can hold (blank, indented, an item's, a quote's or a lazy line after text), then the block after
  // it, which a replacement may take in. More than the list is read, never less.
  let line = doc.lineAt(pos);
  let blank = false;
  let past = false;
  while (line.number < doc.lines) {
    const next = doc.line(line.number + 1);
    const text = next.text;
    const empty = text.trim() === '';
    if (past && empty) break;
    if (!past && !empty && blank && !/^(?:[ \t]|>|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/.test(text)) {
      past = true;
    }
    blank = empty;
    line = next;
  }
  const to = line.to;
  const author = state.facet(authorFacet)?.handle;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.segments.some(
        (segment) => segment.open.from <= to && (segment.close ?? segment.content).to >= from,
      ),
  );
}

/**
 * ⌘Return: Return at the end of the block (Word's page break has no Markdown form), and in a list
 * item a new paragraph of the item.
 */
const richReturnAtEnd = blockKey((view) => {
  // In the empty paragraph Return opened in a quote, the end of the block is the caret: Return
  // there leaves the quote, taking the empty paragraph back, as in an empty item (#1962).
  const open = openBlock(view.state);
  const { main } = view.state.selection;
  const inOpen =
    open &&
    !open.item &&
    !open.line &&
    main.empty &&
    main.head >= open.empty.from &&
    main.head <= open.empty.to;
  const emptyLine = inOpen ? view.state.sliceDoc(open.empty.from, open.empty.to) : '';
  // An item's paragraph in a quote: its indent after the quote's marks.
  const itemLine = /^[ \t]+$/.test(emptyLine.replace(/^(?:[ \t]*> ?)+/, ''));
  // Out of a quote too, in the empty paragraph that Return or ⌘↩ opened: the block's end is the
  // caret, and ⌘↩ is Return there (its next paragraph, the one it opened written as it writes it),
  // never this paragraph written as blank lines alone, which no reader shows (#2464).
  if (inOpen && !itemLine) return returnKey(view);
  // In the empty paragraph ⌘↩ opened in a list item, its indent alone on its line, ⌘↩ again
  // leaves the list, as ⌘↩ twice did before (a new item, then out of it): the paragraph is taken
  // back and one is opened after the item, out of the list, in one step to undo (#2230).
  if (inOpen && itemLine && takeBack(view, 'delete.selection', undefined, 'before')) {
    const item = blockAt(view.state, view.state.selection.main.head);
    // In an item nested in another, what ⌘↩ twice did before: a new item one level out, which
    // Return makes in the empty item it opens (#2315's review: the paragraph out of the inner
    // item would leave the insertion's closer alone at the outer item's indent, ending the list).
    if (item?.containers.at(-2)?.kind === 'item') {
      const again = planReturn(view.state);
      if (again) {
        applyKeyEdit(view, { ...again, userEvent: 'delete.selection', join: true, record: true });
        const out = planReturn(view.state);
        if (out) {
          applyKeyEdit(view, {
            ...out,
            userEvent: 'delete.selection',
            join: true,
            joinsNewest: true,
            record: true,
          });
        }
      }
      return true;
    }
    const out =
      item && item.containers.at(-1)?.kind === 'item' ? outOfItem(view.state, item) : null;
    // It goes in as it is, which the file never gets, and is written with what is typed in it.
    return out
      ? applyKeyEdit(view, {
          ...out,
          userEvent: 'delete.selection',
          join: true,
          record: true,
          plain: true,
        })
      : true;
  }
  // On the line Shift-Return holds open after a hard break (`- One\\⏎  ‸`), which the file never
  // gets: the held line is taken back, every one after Shift-Return again (#2338), as Return takes
  // it back, and ⌘↩ then does from the end of the text what it does there alone (`- One⏎⏎  ‸`), in
  // one step to undo. Written from the held line, its new paragraph would put the line in the file
  // (#2446), and the key is never a no-op (#2449's review).
  const held =
    open?.line === true && main.empty && main.head >= open.empty.from && main.head <= open.empty.to;
  if (held) {
    // Where the file has the caret: at the end of the text the first hard break followed. The
    // take-back of a Return puts it back where it was before that Return, which after a hard break
    // whose text ends in a marker is past the break (#2449's second review).
    const back = takeBackChanges(view.state);
    const file = back?.apply(view.state.doc);
    const at = back?.mapPos(main.head, -1);
    if (!takeBackEmptyLine(view)) return true;
    for (let more = 0; more < 100 && onOpenLine(view.state); more++) {
      if (!takeBack(view, 'delete.selection', undefined, 'none')) break;
    }
    // (Planned from the caret there, not moved to it: a step of the caret alone would end the step
    // to undo.)
    const from =
      file && at !== undefined && view.state.doc.eq(file) && view.state.selection.main.head !== at
        ? view.state.update({ selection: EditorSelection.cursor(at) }).state
        : view.state;
    const edit = cmdReturnEdit(from);
    return edit
      ? applyKeyEdit(view, { ...edit, userEvent: 'delete.selection', join: true, record: true })
      : true;
  }
  // An empty paragraph or line held open away from the caret (Return or Shift-Return at a block's
  // start, the caret gone on into the text under it) is taken away first, as leaving it does: the
  // paragraph ⌘↩ opens is the only one held, and the other is never left in the file as blank lines
  // (#2464).
  const away = open !== null && !inOpenHere(view.state) && takeAwayForKey(view);
  // Over a selection, ⌘↩ acts where the caret is, as at a caret there: it never replaces the
  // selection, and never falls to CodeMirror's blank line under a paragraph's line, which the file
  // would keep (#2464). Where nothing is planned at the caret (code, an HTML block, math, front
  // matter), it is CodeMirror's line under the line, as at a caret there (#2537's review).
  const { main: at } = view.state.selection;
  const from = at.empty
    ? view.state
    : view.state.update({ selection: EditorSelection.cursor(at.head) }).state;
  const edit = cmdReturnEdit(from);
  if (edit) {
    return applyKeyEdit(view, away ? { ...edit, userEvent: 'delete.selection', join: true } : edit);
  }
  return away;
});

/** Whether the caret is in the open block. */
function inOpenHere(state: EditorState): boolean {
  const open = openBlock(state);
  const { main } = state.selection;
  return !!open && main.empty && main.head >= open.empty.from && main.head <= open.empty.to;
}

/** ⌘↩ at the caret, out of the lines Return or Shift-Return hold open. */
function cmdReturnEdit(state: EditorState): KeyEdit | null {
  const atEnd = atBlockEnd(state);
  // At the end of a list item's paragraph, its last too: a new paragraph in the item, never a new
  // item, which Return makes (#2230). A picture pasted next is the item's.
  const block = atEnd && blockAt(atEnd, atEnd.selection.main.head);
  const inItem = atEnd && opensInItem(atEnd, block);
  // With Track Changes on, the list that turns loose is replaced whole, as a new item over a list is.
  return (atEnd && (inItem && block ? paragraphInItem(atEnd, block) : planReturn(atEnd))) || null;
}

const returnAtEndKey: Command = richReturnAtEnd;

/**
 * ↓ from the last line of the last block of the document, when it is a block with nothing after it
 * that a caret can take: a quote or an alert, code, a rule, an HTML block or a picture. It opens the
 * empty paragraph below it, as Return at its end does (and as ↓ does in a table, which Word and Docs
 * also keep one after), where the line after it would be one the block's own text goes on into: a
 * quote or a list carries on over a line with no blank line above it. Null in every other place, for
 * CodeMirror's ↓ (#514).
 */
function planDownAtEnd(view: EditorView): KeyEdit | null {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return null;
  const callout = planDownOutOfCallout(view);
  if (callout) return callout;
  const block = blockAt(state, main.head);
  if (!block || block.kind === 'table') return null;
  const quoted = block.containers.some((c) => c.kind === 'quote');
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  // The block's last line holds pictures and nothing to type in: drawn on their own, they leave the
  // caret no line of text there, in any container (#633, #1848).
  const picture = picturesOn(state, last) !== null;
  if (!quoted && !picture && !['code', 'rule', 'html'].includes(block.kind)) return null;
  // Code with no closing fence runs to the end of the file: a line after it is code (Return writes
  // a plain line break there). ↓ there writes the closing fence first (`closeFenceAtEnd`).
  const unclosed = block.kind === 'code' && !shapeOf(state, block).closes;
  if (unclosed && !shapeOf(state, block).opens) return null;
  // A block in an item stays with its list's keys (Return leaves it), but for a picture: a line
  // under it, at the end of the file, goes on the picture's paragraph in the file while the view
  // draws it below the list, and CodeMirror's ↓ from a picture drawn alone can land at the
  // document's start. ↓ there opens the paragraph below the list (#1848).
  if (!picture && block.containers.some((c) => c.kind === 'item')) return null;
  if (neighbours(state, block).next) return null;
  // On the block's last line; the lines above it are CodeMirror's.
  if (main.head < last.from) return null;
  // A row of the block below the caret's: ↓ moves to it. A move back is no row below (#1848).
  const moved = view.moveVertically(main, true).head;
  if (moved > main.head && moved <= last.to) return null;
  // Lines already there to go to: the file's last line break, and the lines of a gap, each a line
  // the caret can rest in once there are two (a blank one and the one to type in). The ledger's
  // gap is one line shorter, since the ledger's own line is no place for the caret.
  const parsed = state.field(parsedField, false);
  const end = parsed?.ledgerRange?.from ?? doc.length;
  const breaks = (doc.sliceString(last.to, end).match(/\n/g) ?? []).length;
  if (breaks - (end < doc.length ? 1 : 0) >= 2) return null;
  if (unclosed) {
    // The closing fence goes on the last line when that is empty (the code ends above it), and on
    // a new line under it otherwise, in the opening fence's own container syntax and indentation.
    const first = doc.lineAt(block.lines.from);
    const fence = /^[ \t>]*(`{3,}|~{3,})/.exec(first.text)?.[0] ?? '```';
    const empty = /^[ \t>]*$/.test(last.text) && last.number > first.number;
    const from = empty ? last.from : last.to;
    return {
      changes: [{ from, to: last.to, insert: (empty ? '' : '\n') + fence }],
      selection: EditorSelection.single(from + (empty ? 0 : 1) + fence.length),
      userEvent: 'input.break',
      closeFence: true,
    };
  }
  return returnAtEnd(
    state.update({ selection: EditorSelection.cursor(last.to) }).state,
    block,
    true,
  );
}

/** A Quarto div's closing fence (`:::`), alone on its line. */
const CLOSING_FENCE = /^[ \t]*:{3,}[ \t]*$/;

/**
 * The closing fence of the Quarto callout whose last line of text holds the caret, when the fence ends
 * the document: it is hidden there, and CodeMirror's ↓ lands on it, where a letter typed would no
 * longer close the callout (#1848). `gap` is whether the lines of a gap are already under it, for
 * the caret to go to. Null in every other place, and from a row of the line above its last.
 */
function calloutEndingDocument(view: EditorView): { fence: Line; gap: boolean } | null {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return null;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  // The callout's last line of text, its closing fence hidden (not folded, nor revealed).
  const box = quartoCalloutBoxes(state).find(
    (b) => b.open < line.number && line.number < b.close && b.last === b.close - 1,
  );
  if (!box) return null;
  for (let n = line.number + 1; n < box.close; n++) if (doc.line(n).text.trim() !== '') return null;
  const fence = doc.line(box.close);
  if (!CLOSING_FENCE.test(fence.text)) return null;
  // Nothing after the fence but blank lines and the ledger.
  const parsed = state.field(parsedField, false);
  const end = parsed?.ledgerRange?.from ?? doc.length;
  if (doc.sliceString(fence.to, end).trim() !== '') return null;
  const moved = view.moveVertically(main, true).head;
  if (moved > main.head && moved <= line.to) return null;
  // The lines of a gap, as for any block at the end (`planDownAtEnd`).
  const breaks = (doc.sliceString(fence.to, end).match(/\n/g) ?? []).length;
  return { fence, gap: breaks - (end < doc.length ? 1 : 0) >= 2 };
}

/** ↓ out of a callout that ends the document, with no gap under it: the empty paragraph below its
 * closing fence, as ↓ at the end of an alert opens (`calloutEndingDocument`). */
function planDownOutOfCallout(view: EditorView): KeyEdit | null {
  const found = calloutEndingDocument(view);
  if (!found || found.gap) return null;
  const { fence } = found;
  const block = blockAt(view.state, fence.from);
  if (!block) return null;
  const at = view.state.update({ selection: EditorSelection.cursor(fence.to) }).state;
  return returnAtEnd(at, block, true);
}

/**
 * ↑ from the first row of a block whose block above ends in a line of pictures alone: the caret
 * goes to the end of the pictures, where ↓ left it (#1848). CodeMirror's move into a line drawn as
 * pictures alone has no row of text to land on, and lands at the start of the line, before its
 * bullet, or at the document's start. Null anywhere else, for CodeMirror's ↑.
 */
function planUpOntoPictures(view: EditorView): EditorSelection | null {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return null;
  const block = blockAt(state, main.head);
  if (!block) return null;
  const line = state.doc.lineAt(main.head);
  if (line.from > block.lines.from) return null;
  // A row above in the same line (a line that wraps): CodeMirror's.
  const moved = view.moveVertically(main, false).head;
  if (moved < main.head && moved >= line.from) return null;
  const above = neighbours(state, block).prev;
  if (!above) return null;
  const spans = picturesOn(state, state.doc.lineAt(above.lines.to));
  const end = spans?.at(-1)?.to;
  return end === undefined ? null : EditorSelection.single(end);
}

/**
 * ↑ from the first row of the line under a Quarto callout whose closing fence is hidden: the caret
 * goes to the callout's last line of text (to the end of its pictures, where ↓ left it), never onto
 * the fence, where a letter typed would no longer close the callout (#1848). Null anywhere else, for
 * CodeMirror's ↑.
 */
function planUpIntoCallout(view: EditorView): EditorSelection | null {
  const { state } = view;
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return null;
  const { doc } = state;
  const line = doc.lineAt(main.head);
  // A row above in the same line (a line that wraps): CodeMirror's.
  const moved = view.moveVertically(main, false).head;
  if (moved < main.head && moved >= line.from) return null;
  // The lines between, blank but for the markers of changes (an insertion's opener on its own line).
  const blank = (n: number) =>
    doc
      .line(n)
      .text.replace(/<!--.*?-->/g, '')
      .trim() === '';
  let fence = line.number - 1;
  while (fence >= 1 && blank(fence)) fence--;
  const box = quartoCalloutBoxes(state).find((b) => b.close === fence && b.last === b.close - 1);
  if (!box || !CLOSING_FENCE.test(doc.line(fence).text)) return null;
  let last = fence - 1;
  while (last > box.open && blank(last)) last--;
  if (last <= box.open) return null;
  const target = doc.line(last);
  const end = picturesOn(state, target)?.at(-1)?.to;
  return EditorSelection.single(end ?? Math.min(target.from + (main.head - line.from), target.to));
}

const upKey = blockKey((view) => {
  const selection = planUpIntoCallout(view) ?? planUpOntoPictures(view);
  if (!selection) return false;
  view.dispatch({ selection, userEvent: 'select', scrollIntoView: true });
  return true;
});

const downKey = blockKey((view) => {
  // A gap already under a callout's hidden closing fence: the caret goes past the fence to it.
  const past = calloutEndingDocument(view);
  if (past?.gap) {
    const to = view.state.doc.line(past.fence.number + 2).from;
    view.dispatch({ selection: { anchor: to }, scrollIntoView: true, userEvent: 'select' });
    return true;
  }
  const edit = planDownAtEnd(view);
  // Code that is never closed: the closing fence, then the empty paragraph below it, one step to
  // undo (#570).
  if (!edit?.closeFence) return edit ? applyKeyEdit(view, edit) : false;
  applyKeyEdit(view, { ...edit, isolateBefore: true });
  const below = planDownAtEnd(view);
  if (below)
    applyKeyEdit(view, { ...below, userEvent: 'delete.selection', join: true, record: true });
  return true;
});

/** ⌃O: Return, with the caret left where it was. */
const openLineKey = blockKey((view) => {
  const edit = planReturn(view.state);
  if (!edit) return false;
  const rest: KeyEdit = { ...edit };
  delete rest.caretAt;
  delete rest.caretInOpen;
  delete rest.caretAfterText;
  return applyKeyEdit(view, { ...rest, caretBefore: view.state.selection.main.head });
});

/** ⇧⌘K: the line's text in its block goes, not its line break. */
const deleteLineKey = blockKey((view) => {
  const text = lineText(view.state);
  if (!text) return false;
  if (text.from < text.to) {
    view.dispatch({ changes: text, userEvent: 'delete.line', scrollIntoView: true });
  }
  return true;
});

/** ⌃L: selects the line's text in its block, not its line break. */
const selectLineKey = blockKey((view) => {
  const text = lineText(view.state);
  if (!text) return false;
  view.dispatch({ selection: EditorSelection.single(text.from, text.to), userEvent: 'select' });
  return true;
});

/** ⌃T: nothing across a line break, which would join two blocks. */
const transposeKey = blockKey((view) => transposeCrosses(view.state));

/**
 * The block keys' commands by the Mac key that runs them, for tests, which run where CodeMirror's
 * `mac` bindings don't apply.
 */
export const macBlockCommands: Readonly<Record<string, Command>> = {
  'Ctrl-h': backspaceKey,
  'Ctrl-d': deleteKey,
  'Ctrl-k': deleteAtEndKey,
  'Cmd-Delete': deleteAtEndKey,
  'Ctrl-o': openLineKey,
  'Ctrl-l': selectLineKey,
  'Ctrl-t': transposeKey,
  'Mod-Enter': returnAtEndKey,
  'Shift-Mod-k': deleteLineKey,
};

/** The block keys, above the editor's other keymaps. */
export function blockKeys(): Extension {
  return [
    Prec.highest(
      keymap.of([
        { key: 'Enter', run: returnKey },
        // Option-Return is Return, and Option-Shift-Return Shift-Return: no line break goes in
        // that the block keys don't write.
        { key: 'Alt-Enter', run: returnKey },
        { key: 'Shift-Enter', run: shiftReturnKey },
        { key: 'Alt-Shift-Enter', run: shiftReturnKey },
        { key: 'Backspace', run: backspaceKey },
        { key: 'Alt-Backspace', run: backspaceKey },
        { key: 'Mod-Backspace', run: backspaceKey },
        { key: 'Delete', run: deleteKey },
        { key: 'Alt-Delete', run: deleteKey },
        {
          key: 'ArrowLeft',
          run: motionKey((state) => planMarksLeft(state) ?? planArrowLeft(state)),
        },
        { key: 'ArrowRight', run: motionKey(planArrowRight) },
        { key: 'Shift-ArrowLeft', run: extendKey(false) },
        { key: 'Shift-ArrowRight', run: extendKey(true) },
        { key: 'Alt-ArrowUp', run: blockKey((view) => moveBlocks(view, true)) },
        { key: 'Alt-ArrowDown', run: blockKey((view) => moveBlocks(view, false)) },
        { key: 'Shift-Alt-ArrowUp', run: paragraphKey(false, true) },
        { key: 'Shift-Alt-ArrowDown', run: paragraphKey(true, true) },
        // The word move: ⌥ on the Mac, Ctrl elsewhere, as CodeMirror's own (#2309): a caret that
        // CodeMirror's word-left put at column 0 would be put back by the resting filter. A word
        // selection is no caret, which the filter leaves be: its ⇧ forms stay as they were.
        { key: 'Mod-ArrowLeft', mac: 'Alt-ArrowLeft', run: groupKey(false, false) },
        { key: 'Mod-ArrowRight', mac: 'Alt-ArrowRight', run: groupKey(true, false) },
        { key: 'Shift-Alt-ArrowLeft', run: groupKey(false, true) },
        { key: 'Shift-Alt-ArrowRight', run: groupKey(true, true) },
        { key: 'Tab', run: tabKey(false) },
        { key: 'Shift-Tab', run: tabKey(true) },
        { key: 'Mod-Enter', run: returnAtEndKey },
        { key: 'ArrowDown', run: downKey },
        { key: 'ArrowUp', run: upKey },
        { key: 'Shift-Mod-k', run: deleteLineKey },
        // End, as ⌘→ goes: in front of the closers that end a block's text (#434).
        { key: 'End', run: lineBoundaryKey(true) },
        // The Mac's own keys, CodeMirror's `emacsStyleKeymap` and its ⌘ line keys.
        { mac: 'Cmd-ArrowLeft', run: lineBoundaryKey(false) },
        { mac: 'Cmd-ArrowRight', run: lineBoundaryKey(true) },
        { mac: 'Ctrl-a', run: lineBoundaryKey(false) },
        { mac: 'Ctrl-e', run: lineBoundaryKey(true) },
        { mac: 'Ctrl-h', run: backspaceKey },
        { mac: 'Ctrl-d', run: deleteKey },
        { mac: 'Ctrl-k', run: deleteAtEndKey },
        { mac: 'Cmd-Delete', run: deleteAtEndKey },
        { mac: 'Ctrl-o', run: openLineKey },
        { mac: 'Ctrl-l', run: selectLineKey },
        { mac: 'Ctrl-t', run: transposeKey },
      ]),
    ),
    blockMotion({ paragraph: returnKey, line: shiftReturnKey }),
    // Before `keyCaret`: the filters run from the last up, and this one reads what the others made.
    wrapCaret,
    keyCaret,
    blockDrag(),
    blockHandle(),
    Prec.lowest(openLineSpaces),
    lastChange,
  ];
}
