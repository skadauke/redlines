// Dragging selected text (#2355): a press inside a selection that is not whole blocks, and a drag,
// moves the selected text to where it is let go, as a picture is dragged. While dragging, a drop caret
// (the drop line's blue) stands where the text would land and the first words go with the pointer;
// letting go inside the selection, or Escape, moves nothing, and a press that doesn't move is a
// click, which puts the caret there. Plain has none of it: there a press is CodeMirror's own, whose
// drag moves the file's text as it is. With ⌥ held at the drop the text is copied there instead, as
// on the Mac: its newest text, typed in, tracked with Track Changes on (`copyText`).
//
// The move is the text's deletion where it stood and its insertion where it lands, in one step to
// undo. With Track Changes on it is written as a cut and a paste are (a deletion and an insertion, or
// a widened replacement), and the text that lands is its newest text. The marks in it go with it
// as they are, each still its author's, as a moved block carries them (format §3.14): with Track
// Changes off the file's own text is moved, markers and all; with it on, text that holds another
// person's insertion, replacement or format change is moved so too, untracked, after the question,
// since a tracked move would land their words as the mover's own, and so is text whose tracked move
// would take another person's change beside it in. Where no host can ask, it moves nothing and the
// notice says why. A piece that cuts a mark or a format in two takes in the whole of it, so that it
// closes in both places; a paragraph that starts with a marker, which the editor's tree reads as
// HTML, is read for that without its markers (`readNodes`).

import { isolateHistory } from '@codemirror/commands';
import { language, syntaxTree } from '@codemirror/language';
import {
  ChangeSet,
  EditorSelection,
  type EditorState,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { type MarkRange, newestView, parse, type Parsed } from '@redlines/format';
import {
  answeredAlready,
  heldEditEffect,
  runOf,
  untrackedAnswerAnnotation,
  untrackedAskFacet,
  untrackedTitle,
  type UntrackedWords,
} from '../tracked/ask.ts';
import {
  authorFacet,
  parsedField,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import { plainIntent, recordedAs } from '../tracked/intent.ts';
import { refusedEditEffect, trackingField } from '../tracked/typing.ts';
import { edgeScroll } from '../edge-scroll.ts';
import { pushAll } from '../many.ts';

/** The pointer must move this far from the press before it is a drag and not a click. */
const DRAG_SLOP = 4;

const setDropCaret = StateEffect.define<number | null>();

class DropCaret extends WidgetType {
  override eq(): boolean {
    return true;
  }
  override toDOM(): HTMLElement {
    const caret = document.createElement('span');
    caret.className = 'rl-drop-caret';
    caret.setAttribute('aria-hidden', 'true');
    return caret;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

export const dropCaretField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setDropCaret)) continue;
      return effect.value === null
        ? Decoration.none
        : Decoration.set([
            Decoration.widget({ widget: new DropCaret(), side: 1 }).range(effect.value),
          ]);
    }
    return value.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const DROP_CARET_THEME = EditorView.baseTheme({
  '.rl-drop-caret': {
    position: 'relative',
    display: 'inline-block',
    width: '0',
    height: '1em',
    verticalAlign: 'text-bottom',
    pointerEvents: 'none',
  },
  // Two layers of the drop line's blue, so that the caret reads among the words (#2460).
  '.rl-drop-caret::after': {
    content: '""',
    position: 'absolute',
    left: '-1px',
    top: '-0.15em',
    bottom: '-0.2em',
    width: '2px',
    borderRadius: '1px',
    backgroundColor: 'var(--rl-drop, rgba(10, 100, 255, 0.45))',
    boxShadow: '0 0 0 1px var(--rl-drop, rgba(10, 100, 255, 0.45))',
  },
  '&.rl-text-dragging, &.rl-text-dragging .cm-content': { cursor: 'default' },
  // ⌥ held: the drop copies, as the Mac shows it.
  '&.rl-text-copying, &.rl-text-copying .cm-content': { cursor: 'copy' },
  '.rl-text-drag-ghost': {
    position: 'fixed',
    zIndex: '20',
    maxWidth: '240px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '2px 6px',
    boxSizing: 'border-box',
    border: '1px solid var(--rl-ink-3)',
    borderRadius: '6px',
    backgroundColor: 'var(--rl-card)',
    color: 'var(--rl-ink-2)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui-small)',
    opacity: '0.9',
    pointerEvents: 'none',
  },
  '@media print': { '.rl-text-drag-ghost': { display: 'none' } },
});

/** A mark's marker, an opener or a closer, that a slice holds without its other half. */
const STRAY = /<!--\/?(?:[a-z]+ )?[a-z0-9]{4}(?: [^>]*)?-->/g;

/**
 * Text as it lands with Track Changes on: its newest text, without the markers of its marks or a
 * half of one, as a paste of it is (`plainText` in the clipboard, which this file can't import: the
 * clipboard's imports come back to the drag). Only the person's own marks and comments are in it:
 * text that holds another person's change is moved as the file has it (`textMovePlan`).
 */
function plainOf(text: string): string {
  return text.includes('<!--') ? newestView(text).text.replace(STRAY, '') : text;
}

/** The kinds of mark whose text is the change: another person's of these, moved as the mover's
 * own text, would be decided by the mover's move (rejecting it would leave their words). */
const CONTENT_KINDS = new Set(['ins', 'sub', 'fmt']);

/** The inline formats whose two markers a moved piece must take both of, or neither. */
const FORMATS = new Set([
  'Emphasis',
  'StrongEmphasis',
  'Strikethrough',
  'InlineCode',
  'Link',
  // An inline HTML element the editor draws: its opening and closing tags (`<b>`, `</b>`; `<sub>`,
  // `</sub>`; `<sup>`, `</sup>`), as a format's two marks.
  'HtmlElement',
  'Subscript',
  'Superscript',
]);

/** Where text with markers in it can't land: code. (A block that starts with a marker parses as an
 * HTML block, so that is no sign of raw HTML; the ledger is left out by its range.) */
const NO_MARKERS = new Set(['InlineCode', 'FencedCode', 'CodeBlock']);

type Span = { from: number; to: number };

const holds = (outer: Span, inner: Span) => outer.from <= inner.from && inner.to <= outer.to;
const inside = (pos: number, span: Span) => span.from < pos && pos < span.to;

/** From a mark's first marker to the end of its last. */
function extentOf(mark: MarkRange): Span {
  const first = mark.segments[0]!.open.from;
  let last = first;
  for (const segment of mark.segments) {
    last = Math.max(last, segment.open.to, segment.carrier?.to ?? 0, segment.close?.to ?? 0);
  }
  return { from: first, to: last };
}

/** A mark's markers, with the line break that an opener on a line of its own carries. */
function markersOf(mark: MarkRange): Span[] {
  return mark.segments.flatMap((segment) => [
    segment.carrier ? { from: segment.open.from, to: segment.carrier.to } : segment.open,
    ...(segment.close ? [segment.close] : []),
  ]);
}

/** Whether `range` takes one marker of a pair and not the other, or stops inside one. */
function cuts(range: Span, markers: readonly Span[]): boolean {
  if (markers.some((m) => inside(range.from, m) || inside(range.to, m))) return true;
  const taken = markers.filter((m) => holds(range, m)).length;
  return taken > 0 && taken < markers.length;
}

/** A node of the reading of the text: its name, where it is in the file, and, for a format, its two
 * markers there. */
interface Read {
  name: string;
  from: number;
  to: number;
  markers: Span[] | undefined;
}

/** Inline HTML read whole (#2460), each alone: a piece that stops inside one takes it in. A tag
 * (`<br>`, `<wbr>`, and the tags of an element the editor doesn't draw, as `<u>`, which are taken
 * one by one, not as a pair), an HTML comment and an entity (`&amp;`). The tags of an element the
 * editor draws are a format's (`FORMATS`). */
const INLINE_HTML = new Set([
  'HTMLTag',
  'HtmlBreak',
  'HtmlWbr',
  'HtmlDropped',
  'HtmlChip',
  'Comment',
  'Entity',
]);

/** Blocks the editor's tree reads as HTML or a comment, which a line that starts with a marker is. */
const MARKER_LED = new Set(['HTMLBlock', 'CommentBlock']);

/**
 * The nodes named in `names` that the text over `from`–`to` holds, in the file's offsets. Read from
 * the editor's syntax tree, but for a block that starts with a marker, which the tree reads as HTML:
 * that block is read again with the marks' markers left out, as the format reads it, so that a
 * format or a code span in it is seen as anywhere else.
 */
function readNodes(
  state: EditorState,
  parsed: Parsed,
  from: number,
  to: number,
  names: ReadonlySet<string>,
): Read[] {
  const found: Read[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (MARKER_LED.has(node.name)) {
        pushAll(found, readAgain(state, parsed, node.from, node.to, names));
        return false;
      }
      if (!names.has(node.name)) return;
      found.push({
        name: node.name,
        from: node.from,
        to: node.to,
        markers: formatMarkers(node.node),
      });
    },
  });
  return found;
}

/** The block `from`–`to` read again without its marks' markers (`readNodes`). */
function readAgain(
  state: EditorState,
  parsed: Parsed,
  from: number,
  to: number,
  names: ReadonlySet<string>,
): Read[] {
  const parser = state.facet(language)?.parser;
  if (!parser) return [];
  const markers = parsed.marks
    .flatMap(markersOf)
    .filter((m) => m.to > from && m.from < to)
    .sort((a, b) => a.from - b.from);
  if (markers.length === 0) return [];
  // The text without the markers, and for each of its characters, where it is in the file.
  const where: number[] = [];
  let text = '';
  let at = from;
  for (const marker of [...markers, { from: to, to }]) {
    for (let pos = at; pos < Math.min(marker.from, to); pos++) {
      where.push(pos);
      text += state.doc.sliceString(pos, pos + 1);
    }
    at = Math.max(at, marker.to);
  }
  const start = (i: number) => (i < where.length ? where[i]! : to);
  const end = (i: number) => (i > 0 ? where[i - 1]! + 1 : from);
  const found: Read[] = [];
  parser.parse(text).iterate({
    enter: (node) => {
      if (!names.has(node.name)) return;
      const markers = formatMarkers(node.node);
      found.push({
        name: node.name,
        from: start(node.from),
        to: end(node.to),
        markers: markers?.map((m) => ({ from: start(m.from), to: end(m.to) })),
      });
    },
  });
  return found;
}

/** An inline format's two markers: `**` and `**`, `[` and `](url)`. */
function formatMarkers(node: SyntaxNode): Span[] | undefined {
  const marks: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name.endsWith('Mark')) marks.push(child);
  }
  const open = marks[0];
  const close = node.name === 'Link' ? marks[1] : marks.at(-1);
  if (!open || !close || open === close) return undefined;
  return [
    { from: node.from, to: open.to },
    { from: close.from, to: node.to },
  ];
}

/** What a drag of text moves, read at the press: the selection, widened, and how it is written. */
export interface TextMovePlan {
  from: number;
  to: number;
  /**
   * The file's own text, markers and all, taken out and put in again, so that the marks in it go
   * with it as they are, each still its author's (format §3.14): with Track Changes off whenever it
   * holds a marker, and with it on when it holds another person's change, after the question.
   */
  verbatim: boolean;
  /** The text that lands. */
  insert: string;
  /** Another person's changes in it, by name ("Bo Chen's insertion"), for the question. */
  theirs: string[];
  /** Their changes are beside the text, not in it, and a tracked write would take them into the
   * mover's change (`foldedBy`): the question says so. */
  beside?: boolean;
}

/**
 * The text a drag of `from`–`to` moves (#2355). The range takes in whole any inline format it cuts
 * (`**`, `` ` ``, a link), so that the format closes in both places, and any change of another
 * person's that it touches, so that the change goes with it whole; text with markers in it takes in
 * whole any mark whose markers it would part. Null where there is nothing to move.
 */
export function textMovePlan(
  state: EditorState,
  from0: number,
  to0: number,
  /** Moved as the file has it, whatever it holds: where the tracked write would fold a change. */
  asItIs = false,
): TextMovePlan | null {
  if (from0 >= to0) return null;
  const text = state.doc.toString();
  const parsed = state.field(parsedField, false) ?? parse(text);
  const me = state.facet(authorFacet)?.handle;
  const tracking = state.field(trackingField, false) ?? false;
  // Nothing of the ledger, nor the blank lines before it, which keep it a block of its own.
  const ledger = parsed.ledgerRange?.from ?? text.length;
  const body = text.slice(0, ledger).trimEnd().length;
  const range: Span = { from: Math.min(from0, body), to: Math.min(to0, body) };
  if (range.from >= range.to) return null;
  const theirs = (mark: MarkRange) => mark.entry.by !== me && CONTENT_KINDS.has(mark.kind);
  const overlaps = (span: Span) => span.to > range.from && span.from < range.to;
  const take = (span: Span) => {
    if (holds(range, span)) return false;
    range.from = Math.min(range.from, span.from);
    range.to = Math.max(range.to, span.to);
    return true;
  };
  const widen = (whole: boolean) => {
    for (let changed = true; changed;) {
      changed = false;
      for (const mark of parsed.marks) {
        const extent = extentOf(mark);
        if (!overlaps(extent) || holds(range, extent)) continue;
        if (theirs(mark) || (whole && cuts(range, markersOf(mark))))
          changed = take(extent) || changed;
      }
      for (const node of readNodes(state, parsed, range.from, range.to, FORMATS)) {
        if (node.markers && cuts(range, node.markers)) changed = take(node) || changed;
      }
      for (const node of readNodes(state, parsed, range.from, range.to, INLINE_HTML)) {
        if (cuts(range, [node])) changed = take(node) || changed;
      }
    }
  };
  widen(false);
  const inRange = parsed.marks.filter(
    (mark) => holds(range, extentOf(mark)) || overlaps(extentOf(mark)),
  );
  const hasMarker = inRange.some((mark) => markersOf(mark).some(overlaps));
  const verbatim = asItIs || (tracking ? inRange.some(theirs) : hasMarker);
  if (verbatim) widen(true);
  const slice = text.slice(range.from, range.to);
  const insert = verbatim ? slice : plainOf(slice);
  if (!insert) return null;
  const names = new Set<string>();
  for (const mark of parsed.marks) {
    if (theirs(mark) && holds(range, extentOf(mark))) names.add(nameOf(parsed, mark));
  }
  return { from: range.from, to: range.to, verbatim, insert, theirs: [...names] };
}

const KIND_WORDS: Record<string, string> = {
  ins: 'insertion',
  sub: 'replacement',
  fmt: 'format change',
  del: 'deletion',
  cmt: 'comment',
};

/** A change as the question names it: "Bo Chen’s insertion". */
function nameOf(parsed: Parsed, mark: MarkRange): string {
  const by = mark.entry.by;
  const name =
    by === 'unknown'
      ? 'someone'
      : (parsed.ledger.people.find((person) => person.handle === by)?.name ?? by);
  return `${name}\u2019s ${KIND_WORDS[mark.kind] ?? 'change'}`;
}

/**
 * The other people's marks that a tracked write folded: no longer marks of the text after it (kept,
 * if at all, in the old text of the mover's replacement), so that accepting the move would decide
 * them, or take their comment away.
 */
function foldedBy(before: EditorState, after: EditorState): string[] {
  if (after.doc === before.doc) return [];
  const me = before.facet(authorFacet)?.handle;
  const was = before.field(parsedField, false) ?? parse(before.doc.toString());
  const now = after.field(parsedField, false) ?? parse(after.doc.toString());
  const standing = new Set(now.marks.map((mark) => mark.id));
  const names = new Set<string>();
  for (const mark of was.marks) {
    if (mark.entry.by === me || standing.has(mark.id)) continue;
    names.add(nameOf(was, mark));
  }
  return [...names];
}

/** Whether the tracked layer held or refused the edit, or wrote nothing of it. */
function stopped(tr: Transaction): boolean {
  if (!tr.docChanged) return true;
  return tr.effects.some((effect) => effect.is(heldEditEffect) || effect.is(refusedEditEffect));
}

/** Whether `pos` is in a block that starts with a marker, which the editor's tree reads as HTML. */
function markerLed(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.from > pos) return false;
    if (node.to >= pos) return MARKER_LED.has(node.name);
  }
  return false;
}

/**
 * Where the text lands for a drop at `pos`, or null where it can't: inside itself, and, for text
 * moved with its markers, inside code or raw HTML. Inside a mark, such text lands after the mark,
 * since a mark holds no other.
 */
export function dropPlace(state: EditorState, plan: TextMovePlan, pos: number): number | null {
  let at = pos;
  if (plan.verbatim) {
    const parsed = state.field(parsedField, false) ?? parse(state.doc.toString());
    for (const mark of parsed.marks) {
      const extent = extentOf(mark);
      if (inside(at, extent)) at = extent.to;
    }
    if (parsed.ledgerRange && at >= parsed.ledgerRange.from) return null;
    if (readNodes(state, parsed, at, at, NO_MARKERS).some((node) => inside(at, node))) return null;
  }
  return at >= plan.from && at <= plan.to ? null : at;
}

/**
 * The changes that move the plan's text to `at`, and the selection after it; null where nothing
 * moves (a place inside the text).
 */
export function textMove(
  plan: TextMovePlan,
  at: number,
): {
  changes: { from: number; to?: number; insert?: string }[];
  selection: EditorSelection;
} | null {
  const { from, to, insert } = plan;
  if (at >= from && at <= to) return null;
  const changes = [
    { from, to },
    { from: at, insert },
  ];
  // Where the text lands after the deletion: a place after it moves back by what was taken out.
  const landed = at > to ? at - (to - from) : at;
  return {
    changes,
    selection: EditorSelection.single(landed, landed + insert.length),
  };
}

const listed = (theirs: readonly string[]) =>
  theirs.length > 1 ? `${theirs.slice(0, -1).join(', ')} and ${theirs.at(-1)}` : (theirs[0] ?? '');

/**
 * Why the move isn't made where there is nobody to ask (a host with no sheet, as the tracked layer
 * refuses such an edit of typing): whose change, and that the text moves once it is decided.
 */
export function cantMoveTheirs(theirs: readonly string[], beside = false): string {
  const names = listed(theirs);
  const one = theirs.length <= 1;
  if (beside) {
    return `A tracked move here would take ${names} into your change. Accept or reject ${one ? 'it' : 'them'} first, then move the text.`;
  }
  return `${names.charAt(0).toUpperCase()}${names.slice(1)} ${one ? 'is' : 'are'} pending in this text, and a tracked move would make ${one ? 'it' : 'them'} your own. Accept or reject ${one ? 'it' : 'them'} first, then move the text.`;
}

/** The question before text that holds another person's change is moved untracked (#2355). */
function movingTheirs(theirs: readonly string[], beside = false): UntrackedWords {
  const names = listed(theirs);
  if (beside) {
    // A tracked write here would rewrite the paragraph and take their change in (a line that
    // starts with a marker, design §3.4): asked, and moved as the file has it, theirs untouched.
    return {
      title: untrackedTitle(`A tracked move here would take ${names} into your change.`),
      detail: `Without tracking, the text moves as it is, ${names} stays where it is, still pending, and the move leaves no change of yours to accept or reject.`,
    };
  }
  return {
    title: untrackedTitle(`A tracked move would make ${names} your own text.`),
    detail: `Without tracking, the text moves with ${names} in it, still pending, and the move leaves no change of yours to accept or reject.`,
  };
}

/**
 * Moves the plan's text to `at`: one step to undo. Tracked with Track Changes on, by the rules every
 * edit follows, and selected where it lands; text that holds another person's change is moved as
 * the file has it, with their marks in it, untracked, after the question. False where nothing moves.
 */
export function moveText(view: EditorView, plan: TextMovePlan, at: number): boolean {
  const { state } = view;
  const move = textMove(plan, at);
  if (!move) return false;
  if (plan.verbatim) {
    const changes = ChangeSet.of(move.changes, state.doc.length);
    const annotations = [
      trackedEditAnnotation.of(true),
      isolateHistory.of('full'),
      recordedAs(plainIntent(state, changes)),
    ];
    const effects: StateEffect<unknown>[] = [];
    if (state.field(trackingField, false)) {
      const words = movingTheirs(plan.theirs, plan.beside);
      const asker = state.facet(untrackedAskFacet);
      const now = Date.now();
      if (asker && answeredAlready(state, 'untrackable', now, words.title)) {
        annotations.push(untrackedAnswerAnnotation.of(true));
        effects.push(runOf('untrackable', now, words.title));
      } else if (asker) {
        view.dispatch({
          effects: heldEditEffect.of({
            reason: 'untrackable',
            words,
            doc: state.doc,
            changes,
            selection: move.selection,
            annotations: [Transaction.userEvent.of('move.drop'), ...annotations],
            scrollIntoView: true,
          }),
        });
        return true;
      } else {
        // Nobody to ask: nothing moves, and the notice says why (#2460).
        view.dispatch({ effects: refusedEditEffect.of(cantMoveTheirs(plan.theirs, plan.beside)) });
        return false;
      }
    }
    view.dispatch({
      changes,
      selection: move.selection,
      userEvent: 'move.drop',
      annotations,
      effects,
      scrollIntoView: true,
    });
    return true;
  }
  const tr = state.update({ ...move, userEvent: 'move.drop', scrollIntoView: true });
  // Where the tracked write would fold another person's change into the mover's (a widened
  // replacement that takes it in), the text is moved as the file has it, after the question:
  // never a fold that no one is told of.
  const folded = state.field(trackingField, false) ? foldedBy(state, tr.state) : [];
  if (folded.length > 0) {
    const asItIs = textMovePlan(state, plan.from, plan.to, true);
    const place = asItIs && dropPlace(state, asItIs, at);
    if (!asItIs || place === null) return false;
    // Named as in the text where they are, beside it where the text holds none of them.
    const beside = asItIs.theirs.length === 0;
    return moveText(view, { ...asItIs, theirs: beside ? folded : asItIs.theirs, beside }, place);
  }
  // With Track Changes off, an edit in a paragraph that starts with a marker, which micromark reads
  // as raw HTML before the move and after it (format #1092), is asked about as if it read otherwise
  // (`ACCEPT_FIRST`). Text with no marker in it, moved out of or into such a paragraph, changes no
  // mark: it is moved as the file has it, never with a question or a decision of another person's
  // change. Each part elsewhere must be one that the layer writes as it is.
  if (!state.field(trackingField, false) && !plan.verbatim && stopped(tr)) {
    const raw = textMovePlan(state, plan.from, plan.to, true);
    const place = raw && dropPlace(state, raw, at);
    const fine =
      raw &&
      place !== null &&
      raw.insert === plan.insert &&
      move.changes.every(
        (change) =>
          markerLed(state, change.from) ||
          !stopped(state.update({ changes: change, userEvent: 'move.drop' })),
      );
    if (fine) return moveText(view, raw, place);
  }
  view.dispatch(tr);
  // (Whether the text changed is read from the edit: comparing the two texts costs the file's size.)
  if (!tr.docChanged || !view.state.field(trackingField, false)) return true;
  // Written by the tracked layer, which may write it otherwise than asked (a widened replacement):
  // the moved text is found again in the newest view, and selected there. Read only with Track
  // Changes on, which alone needs it: the newest view costs the size of the file (#2460).
  const before = newestView(state.doc.toString());
  const viewFrom = before.map.fromSource(plan.from);
  const viewTo = before.map.fromSource(plan.to);
  const viewAt = before.map.fromSource(at);
  const after = newestView(view.state.doc.toString());
  const landed = viewAt > viewTo ? viewAt - (viewTo - viewFrom) : viewAt;
  const length = viewTo - viewFrom;
  if (after.text.slice(landed, landed + length) === before.text.slice(viewFrom, viewTo)) {
    view.dispatch({
      selection: EditorSelection.single(
        after.map.toSource(landed, 1),
        after.map.toSource(landed + length, -1),
      ),
      userEvent: 'select',
    });
  }
  return true;
}

/**
 * Copies the plan's text to `at`, as a drag with ⌥ held does on the Mac: its newest text, inserted
 * there as typed text is, tracked with Track Changes on; another person's marks in it are not
 * copied, and the text where it was stays as it is. False where nothing is written.
 */
export function copyText(view: EditorView, plan: TextMovePlan, at: number): boolean {
  const { state } = view;
  const insert = plainOf(state.sliceDoc(plan.from, plan.to));
  if (!insert || (at > plan.from && at < plan.to)) return false;
  const tr = state.update({
    changes: { from: at, insert },
    selection: EditorSelection.single(at, at + insert.length),
    userEvent: 'input.drop',
    scrollIntoView: true,
  });
  view.dispatch(tr);
  if (!tr.docChanged) return false;
  if (!view.state.field(trackingField, false)) return true;
  // Written with its markers: the copy is found in the newest view, and selected there, as a move.
  const viewAt = newestView(state.doc.toString()).map.fromSource(at);
  const after = newestView(view.state.doc.toString());
  if (after.text.slice(viewAt, viewAt + insert.length) === insert) {
    view.dispatch({
      selection: EditorSelection.single(
        after.map.toSource(viewAt, 1),
        after.map.toSource(viewAt + insert.length, -1),
      ),
      userEvent: 'select',
    });
  }
  return true;
}

/**
 * Starts a drag of the selected text from a press inside the selection; false where the press is no
 * such drag (no selection, several, a press outside it), which leaves it to the editor.
 */
export function startTextDrag(view: EditorView, event: MouseEvent): boolean {
  const { state } = view;
  // In Plain the press is CodeMirror's own, whose drag moves the file's text as it is.
  if (state.field(viewModeField, false) === 'raw') return false;
  if (state.selection.ranges.length > 1) return false;
  const { main } = state.selection;
  if (main.empty) return false;
  // A press on a picture, a rule or another drawn thing is its own: a picture drags as its block.
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('[contenteditable="false"]')) return false;
  const pressedAt = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  if (pressedAt < main.from || pressedAt > main.to) return false;
  // A press that is in the selection's line box but past its text is no press on it.
  const coords = view.coordsAtPos(pressedAt);
  if (coords && (event.clientY < coords.top - 2 || event.clientY > coords.bottom + 2)) return false;
  const found = textMovePlan(state, main.from, main.to);
  if (!found) return false;
  const plan: TextMovePlan = found;
  event.preventDefault();
  view.focus();
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const start = { x: event.clientX, y: event.clientY };
  const pressed = state.doc;
  let dragging = false;
  let at: number | null = null;
  let point = start;
  let ghost: HTMLElement | null = null;
  const scroll = edgeScroll(view, { onScroll: () => follow() });
  const show = (pos: number | null) => {
    if (pos === at) return;
    at = pos;
    view.dispatch({ effects: setDropCaret.of(pos) });
  };
  const finish = () => {
    doc.removeEventListener('mousemove', onMove, true);
    doc.removeEventListener('mouseup', onUp, true);
    doc.removeEventListener('keydown', onKey, true);
    win?.removeEventListener('blur', abandon);
    scroll.stop();
    view.dom.classList.remove('rl-text-dragging', 'rl-text-copying');
    ghost?.remove();
    ghost = null;
    if (at !== null) show(null);
  };
  function abandon() {
    finish();
  }
  function follow() {
    if (!dragging) return;
    if (!view.state.doc.eq(pressed)) return abandon();
    const pos = view.posAtCoords(point, false);
    show(dropPlace(view.state, plan, pos));
  }
  const onMove = (e: MouseEvent) => {
    point = { x: e.clientX, y: e.clientY };
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_SLOP) return;
    if (!dragging) {
      dragging = true;
      view.dom.classList.add('rl-text-dragging');
      ghost = ghostOf(view, plan.insert);
    }
    view.dom.classList.toggle('rl-text-copying', e.altKey);
    if (ghost) {
      ghost.style.left = `${e.clientX + GHOST_OFFSET}px`;
      ghost.style.top = `${e.clientY + GHOST_OFFSET}px`;
    }
    follow();
    scroll.move(e.clientX, e.clientY);
  };
  const onUp = (e: MouseEvent) => {
    const target = at;
    finish();
    if (!view.state.doc.eq(pressed)) return;
    if (!dragging) {
      view.dispatch({
        selection: EditorSelection.cursor(pressedAt),
        userEvent: 'select.pointer',
      });
      return;
    }
    if (target === null) return;
    // ⌥ held at the drop copies the text, and leaves it where it was (#2460).
    if (e.altKey) copyText(view, plan, target);
    else moveText(view, plan, target);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    abandon();
  };
  doc.addEventListener('mousemove', onMove, true);
  doc.addEventListener('mouseup', onUp, true);
  doc.addEventListener('keydown', onKey, true);
  win?.addEventListener('blur', abandon);
  return true;
}

/** How far from the pointer the dragged words go, in px. */
const GHOST_OFFSET = 14;

/** The first words of the dragged text, which go with the pointer while it drags. */
function ghostOf(view: EditorView, text: string): HTMLElement {
  const words = newestView(text).text.replace(STRAY, '').replace(/\s+/g, ' ').trim();
  const ghost = view.dom.ownerDocument.createElement('div');
  ghost.className = 'rl-text-drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.textContent = words.length > 40 ? `${words.slice(0, 40).trimEnd()}\u2026` : words;
  view.dom.append(ghost);
  return ghost;
}
