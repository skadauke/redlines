// A click on a piece of syntax that the preview draws in place of its source (a heading's
// attributes, a div's chip, a typeset formula) puts the caret in that source, which then shows, as
// it does when the caret arrives by the keys (#1356). Clicking away draws it again. The press is the
// widget's own: CodeMirror would put the caret beside a replaced range, not in it.

import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** Whether a press is a plain click, the only one the widget takes; any other is the editor's. */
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
 * Listens on `element`, a widget's drawing, for a plain click, and puts the caret at `inside`
 * characters after the widget's start: where the source's own text begins, read from the document
 * at the click (a widget's drawing outlives a change to its source's length).
 */
export function pressToSource(
  view: EditorView,
  element: HTMLElement,
  inside: (state: EditorState, from: number) => number,
): void {
  element.addEventListener('mousedown', (event) => {
    if (!plainPress(event)) return;
    let from: number;
    try {
      from = view.posAtDOM(element);
    } catch {
      return;
    }
    event.preventDefault();
    const anchor = Math.min(from + inside(view.state, from), view.state.doc.length);
    // (The focus first, as the image's and the HTML block's presses do, so that the selection the
    // browser sets on focus is the one the dispatch then replaces.)
    view.focus();
    view.dispatch({ selection: { anchor }, userEvent: 'select.pointer' });
  });
}

/** The length of what `pattern` matches at `from`, the syntax before the source's own text. */
export function leadAt(state: EditorState, from: number, pattern: RegExp): number {
  return (
    pattern.exec(state.sliceDoc(from, Math.min(state.doc.length, from + 200)))?.[0].length ?? 0
  );
}
