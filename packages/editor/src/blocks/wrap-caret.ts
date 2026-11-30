// Backspace leaves the caret on the row it was on (#1555).
//
// At a soft wrap one offset is the end of a row and the start of the next, and a cursor's side
// (`assoc`) says which of them the caret is drawn at. CodeMirror's deletion backwards makes it -1,
// the row above: right after text of that row, wrong when the character taken was the first of the
// caret's own row, where the caret jumped up to the end of the row above (Word's stays). So a
// Backspace from a caret on a wrapped row, ending at that row's start, leaves the caret on the side
// of the lower row. The cursor's side at the start of a line, or one that isn't at a wrap, means
// nothing and is left alone.
//
// Where a row starts is the layout's, which a transaction filter shouldn't ask for: reading it can
// flush a measure that dispatches, under a transaction already made. So the key reads it, before any
// handler does (an observer), for the state it was pressed in, and the filter, which runs after the
// tracked layer has written the deletion (at the highest precedence the filters run last, as
// `keyCaret`'s does), finds it by that state.
import { type Extension, EditorSelection, EditorState, Prec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** Where the caret's row starts, for a state in which Backspace was pressed with the caret on a wrapped row. */
const rowStarts = new WeakMap<EditorState, number>();

/** Backspace, with or without a modifier, and Ctrl-H, the Mac's. */
const deletesBackward = (event: KeyboardEvent) =>
  event.key === 'Backspace' || (event.ctrlKey && event.key === 'h');

const noteRow = EditorView.domEventObservers({
  keydown(event, view) {
    if (!deletesBackward(event)) return;
    const { selection } = view.state;
    if (selection.ranges.length !== 1 || !selection.main.empty) return;
    const { state } = view;
    let start: number;
    try {
      start = view.moveToLineBoundary(selection.main, false, true).head;
    } catch {
      // No layout to ask (the view isn't shown): the caret is left as CodeMirror puts it.
      return;
    }
    // Asking can flush a measure that changes the state: what was read is of another one.
    if (view.state !== state) return;
    // The start of a line is no wrap: there is no side to keep.
    if (start > state.doc.lineAt(selection.main.head).from) rowStarts.set(state, start);
  },
});

const keepRow = Prec.highest(
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || !tr.isUserEvent('delete.backward')) return tr;
    // The block keys' own deletions place the caret themselves (`keyCaret`).
    if (tr.isUserEvent('delete.backward.block')) return tr;
    const start = rowStarts.get(tr.startState);
    if (start === undefined) return tr;
    const { main, ranges } = tr.newSelection;
    if (ranges.length !== 1 || !main.empty || main.head !== start || main.assoc > 0) return tr;
    // Nothing before the row's start changed, so that the offset means the same in both texts.
    let first = Infinity;
    tr.changes.iterChangedRanges((from) => {
      first = Math.min(first, from);
    });
    if (first < start) return tr;
    // A selection, not a cursor: a cursor given as a spec's selection is made again from its ends, and loses its side.
    const selection = EditorSelection.create([EditorSelection.cursor(start, 1)]);
    return [tr, { selection, sequential: true }];
  }),
);

/** Backspace's caret stays on the row it was on. */
export const wrapCaret: Extension = [keepRow, noteRow];
