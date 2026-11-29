// A click on a piece of syntax that the preview draws in place of its source (a heading's
// attributes, a div's chip, a typeset formula) puts the caret in that source, at the start of its
// own text, which then shows, as it does when the caret arrives by the keys (#1356). Clicking away
// draws it again. A drag that starts there selects from that place to the pointer, as a drag from
// text does. CodeMirror would put the caret beside a replaced range, not in it, so the press is a
// mouse selection style of its own; a Shift-click, a right-click and a click with a modifier are
// left to the editor.

import { EditorSelection, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** Where in its source a drawn piece's press starts: `inside` characters after the piece's start. */
type Inside = (state: EditorState, from: number) => number;

const sources = new WeakMap<Element, Inside>();

/** Whether a press is a plain click, the only one a drawn piece takes; any other is the editor's. */
export function plainPress(event: Event): boolean {
  return (
    event.type === 'mousedown' &&
    event instanceof MouseEvent &&
    event.button === 0 &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.ctrlKey
  );
}

/**
 * Marks `element`, a widget's drawing, as one whose press goes into its source, at `inside`
 * characters after the widget's start. The place is read from the document at the press (a widget's
 * drawing outlives a change to its source's length). The widget lets the editor have its presses
 * (its `ignoreEvent` is false for them), and `sourcePresses` takes them.
 */
export function pressToSource(element: HTMLElement, inside: Inside): void {
  sources.set(element, inside);
}

/** The length of what `pattern` matches at `from`, the syntax before the source's own text. */
export function leadAt(state: EditorState, from: number, pattern: RegExp): number {
  return (
    pattern.exec(state.sliceDoc(from, Math.min(state.doc.length, from + 200)))?.[0].length ?? 0
  );
}

/** How far the pointer moves before a press is a drag, in pixels. */
const DRAG = 4;

/** The mouse selection of a plain press on a drawn piece: its source's start, to the pointer. */
export const sourcePresses: Extension = EditorView.mouseSelectionStyle.of((view, event) => {
  if (!plainPress(event) || !(event.target instanceof Node)) return null;
  let element: Element | null =
    event.target instanceof Element ? event.target : event.target.parentElement;
  let inside: Inside | undefined;
  for (; element && element !== view.contentDOM; element = element.parentElement) {
    inside = sources.get(element);
    if (inside) break;
  }
  if (!element || !inside) return null;
  let from: number;
  try {
    from = view.posAtDOM(element);
  } catch {
    return null;
  }
  let start = Math.min(from + inside(view.state, from), view.state.doc.length);
  // The caret goes in first, which shows the source: the mouse selection reads the atomic ranges
  // (the chip, the formula) once, as it starts, and would push a place inside one to its edge.
  view.dispatch({ selection: { anchor: start }, userEvent: 'select.pointer' });
  const { clientX, clientY } = event;
  return {
    get(current) {
      const moved =
        Math.abs(current.clientX - clientX) > DRAG || Math.abs(current.clientY - clientY) > DRAG;
      const head = moved ? view.posAtCoords({ x: current.clientX, y: current.clientY }) : null;
      return EditorSelection.single(start, head ?? start);
    },
    update(update) {
      if (update.docChanged) start = update.changes.mapPos(start);
      return false;
    },
  };
});
