// Dragging selected text (#2355): a press inside a selection that is not whole blocks, and a drag,
// moves the selected text to where it is let go, as a picture is dragged. While dragging, a drop caret
// (the drop line's blue, 2 px) stands where the text would land; letting go inside the selection, or
// Escape, moves nothing, and a press that doesn't move is a click, which puts the caret there.
//
// The move is the text's deletion where it stood and its insertion where it lands, in one step to
// undo: the edit CodeMirror's own drop makes (`move.drop`), which Track Changes writes as it writes
// a cut and a paste (a deletion and an insertion, never a fold of another person's mark: where no
// tracked write holds, the edit widens, or asks before it is made untracked). The text that lands is
// the selection's newest text, without the markers of the marks in it, as a paste of it would be.

import { EditorSelection, type EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { newestView } from '@redlines/format';
import { edgeScroll } from '../edge-scroll.ts';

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
  '.rl-drop-caret::after': {
    content: '""',
    position: 'absolute',
    left: '-1px',
    top: '-0.1em',
    bottom: '-0.15em',
    width: '2px',
    borderRadius: '1px',
    backgroundColor: 'var(--rl-drop, rgba(10, 100, 255, 0.45))',
  },
  '&.rl-text-dragging, &.rl-text-dragging .cm-content': { cursor: 'default' },
});

/** A mark's marker, an opener or a closer, that a slice holds without its other half. */
const STRAY = /<!--\/?(?:[a-z]+ )?[a-z0-9]{4}(?: [^>]*)?-->/g;

/**
 * Text as it lands: its newest text, without the markers of its marks or a half of one, as a paste
 * of it is (`plainText` in the clipboard, which this file can't import: the clipboard's imports
 * come back to the drag).
 */
function plainOf(text: string): string {
  return text.includes('<!--') ? newestView(text).text.replace(STRAY, '') : text;
}

/**
 * The changes that move `from`–`to` of `state` to `at`, and the selection after it, on the text
 * that lands; null where nothing moves (a place inside the text, or nothing to move).
 */
export function textMove(
  state: EditorState,
  from: number,
  to: number,
  at: number,
): {
  changes: { from: number; to?: number; insert?: string }[];
  selection: EditorSelection;
} | null {
  if (from >= to || (at >= from && at <= to)) return null;
  const insert = plainOf(state.sliceDoc(from, to));
  if (!insert) return null;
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

/**
 * Starts a drag of the selected text from a press inside the selection; false where the press is no
 * such drag (no selection, several, a press outside it), which leaves it to the editor.
 */
export function startTextDrag(view: EditorView, event: MouseEvent): boolean {
  const { state } = view;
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
  event.preventDefault();
  view.focus();
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const start = { x: event.clientX, y: event.clientY };
  const pressed = state.doc;
  const { from, to } = main;
  let dragging = false;
  let at: number | null = null;
  let point = start;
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
    view.dom.classList.remove('rl-text-dragging');
    if (at !== null) show(null);
  };
  function abandon() {
    finish();
  }
  function follow() {
    if (!dragging) return;
    if (!view.state.doc.eq(pressed)) return abandon();
    const pos = view.posAtCoords(point, false);
    show(pos >= from && pos <= to ? null : pos);
  }
  const onMove = (e: MouseEvent) => {
    point = { x: e.clientX, y: e.clientY };
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_SLOP) return;
    if (!dragging) {
      dragging = true;
      view.dom.classList.add('rl-text-dragging');
    }
    follow();
    scroll.move(e.clientX, e.clientY);
  };
  const onUp = () => {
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
    const move = textMove(view.state, from, to, target);
    if (!move) return;
    view.dispatch({ ...move, userEvent: 'move.drop', scrollIntoView: true });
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
