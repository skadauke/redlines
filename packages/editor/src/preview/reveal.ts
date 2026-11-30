// What a selection shows of the syntax it is over (#1571). The document is drawn finished, and the
// source of an element (a heading's `#`s, the asterisks of bold, a formula's TeX, a chip's text)
// shows only where it is being edited: while a caret is in it. A selection across blocks is not
// editing any one of them, and showing the source of everything it covers made headings grow their
// marks, bold gain a gap and formulas fall back to TeX. A selection shows an element's source only
// when it is made inside the element and is not all of it, a word chosen in a link's text or a line
// of code in its block. One that covers an element, reaches into it from beside it, or is exactly
// the element, leaves it drawn, and drawn, it is selected as a whole.

import type { EditorState } from '@codemirror/state';

/** A selection range: what the editor's `SelectionRange` and the table of a test both are. */
interface Reach {
  from: number;
  to: number;
  empty: boolean;
}

/**
 * Whether a range shows the source of the element `from`–`to`: a caret in it or at its ends, or a
 * selection that lies inside it and is not all of it.
 *
 * `reach` is for the marks that start a block (a heading's `#`s, a quote's `>`), whose hidden part
 * takes the space after them too: a selection within `from`–`reach`, all of it too, shows them, so
 * that Shift-→ from the start of the line selects them as they are drawn, a character a press,
 * and they go when the selection reaches the text. A caret shows them as in `from`–`to`.
 */
export function showsSource(range: Reach, from: number, to: number, reach?: number): boolean {
  if (range.empty) return range.from <= to && range.to >= from;
  if (reach !== undefined) return range.from >= from && range.to <= reach;
  return range.from >= from && range.to <= to && (range.from > from || range.to < to);
}

/** Whether the selection shows the source of the element `from`–`to` (`showsSource`). */
export function revealsSource(
  state: EditorState,
  from: number,
  to: number,
  reach?: number,
): boolean {
  return state.selection.ranges.some((range) => showsSource(range, from, to, reach));
}

/**
 * `revealsSource` for the lines `first` to `last` (1-based, inclusive), from the start of the
 * first to the end of the last: the fences of a div, a caption.
 */
export function revealsLines(state: EditorState, first: number, last: number): boolean {
  return revealsSource(state, state.doc.line(first).from, state.doc.line(last).to);
}

/**
 * Whether the selection is in the lines `first` to `last` (1-based, inclusive), where what it is in
 * is out of the way, not a source to show: a caret there, or a selection with an end there, which
 * opens a folded callout or the columns it would draw. A selection that reaches from before the
 * lines to after them leaves them as they are.
 */
export function selectionIn(state: EditorState, first: number, last: number): boolean {
  const start = state.doc.line(first).from;
  const end = state.doc.line(last).to;
  return state.selection.ranges.some(
    (range) => range.from <= end && range.to >= start && !(range.from < start && range.to > end),
  );
}
