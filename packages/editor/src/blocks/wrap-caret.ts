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
import { EditorView, RectangleMarker, ViewPlugin, layer } from '@codemirror/view';
import { pastHidden } from '../tracked/decorations.ts';

/**
 * Where the caret's row starts, for a document in which Backspace was pressed with the caret on a
 * wrapped row, with the selection it was pressed with. By the document and the selection, not the
 * state: a key can meet a new state with both the same, as when the parse before it (`parseAhead`)
 * puts a longer tree in the view (#2115).
 */
const rowStarts = new WeakMap<EditorState['doc'], { selection: EditorSelection; start: number }>();

/** The row start noted for `state`, if its document and selection are the ones it was noted for. */
function rowStartOf(state: EditorState): number | undefined {
  const noted = rowStarts.get(state.doc);
  return noted && noted.selection.eq(state.selection, true) ? noted.start : undefined;
}

/** Backspace, with or without a modifier, and Ctrl-H, the Mac's. */
const deletesBackward = (event: KeyboardEvent) =>
  event.key === 'Backspace' || (event.ctrlKey && event.key === 'h');

const noteRow = EditorView.domEventObservers({
  keydown(event, view) {
    if (!deletesBackward(event)) return;
    // A note from an earlier key on the same document and selection is no answer for this one.
    rowStarts.delete(view.state.doc);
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
    if (start > state.doc.lineAt(selection.main.head).from) {
      rowStarts.set(state.doc, { selection, start });
    }
  },
});

const keepRow = Prec.highest(
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || !tr.isUserEvent('delete.backward')) return tr;
    // The block keys' own deletions place the caret themselves (`keyCaret`).
    if (tr.isUserEvent('delete.backward.block')) return tr;
    const start = rowStartOf(tr.startState);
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

// With Track Changes on the deleted character is a hidden range, and CodeMirror draws it as a widget
// with a zero-width buffer image on each side. The buffer in front of it stays at the end of the row
// above when the widget starts the next one, so that every place in front of the widget is, to the
// browser, the end of the row above: no side of the offset reaches the row below (#1703). When the
// caret is at such an offset and asks for the lower side, the editor draws its own caret at the start
// of the lower row (a layer), and the browser's is made clear for as long as it does.

/** The editor's own caret, drawn when the browser's would be at the end of the row above. */
const OWN = 'rl-own-caret';
const SHOWN = 'rl-own-caret-on';

/** The rectangle of what is drawn at `end` (the widget before it, or its text), where the caret belongs, if that is a row below the caret's. */
function lowerRow(view: EditorView, head: number, end: number): DOMRect | null {
  let node: Node | null;
  try {
    const at = view.domAtPos(end, 1);
    node = at.node.nodeType === Node.TEXT_NODE ? at.node : (at.node.childNodes[at.offset] ?? null);
    const above = view.coordsAtPos(head, -1);
    if (!node || !above) return null;
    // The hidden range's widget stands before `end`, between buffers: what is drawn of it is where
    // the caret is, and when it draws nothing (Simple and Clean), or fits the row above, the text
    // after it, which starts the row below.
    const below = (box: DOMRect) => box.height > 0 && (box.top + box.bottom) / 2 > above.bottom;
    let rect: DOMRect | null = null;
    for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
      if (sibling instanceof HTMLImageElement) continue;
      if (sibling instanceof HTMLElement) {
        const box = sibling.getBoundingClientRect();
        if (box.width > 0 && below(box)) rect = box;
      }
      break;
    }
    if (!rect) {
      const range = document.createRange();
      if (node.nodeType === Node.TEXT_NODE) {
        if (!(node as Text).length) return null;
        range.setStart(node, 0);
        range.setEnd(node, 1);
      } else range.selectNode(node);
      rect = range.getBoundingClientRect();
    }
    if (!below(rect)) return null;
    // A character typed here goes where the row has room for it: a break stands on either side of
    // the hidden range, so a letter that fits the row above lands there, and the browser's caret, at
    // that row's end, is the truth. The own caret is drawn only where no typical letter fits.
    const line = (node.parentElement ?? view.contentDOM).closest('.cm-line');
    const style = getComputedStyle(line ?? view.contentDOM);
    const context = document.createElement('canvas').getContext('2d');
    if (line && context) {
      context.font = style.font;
      const room =
        line.getBoundingClientRect().right - parseFloat(style.paddingRight) - above.right;
      if (room >= context.measureText('X').width) return null;
    }
    return rect;
  } catch {
    // No layout to ask (the view isn't shown).
    return null;
  }
}

/** Whether the caret asks for the lower side in front of a hidden range: no layout is read. */
function wantsOwn(view: EditorView): number {
  const { selection } = view.state;
  const { main } = selection;
  if (!view.hasFocus || selection.ranges.length !== 1 || !main.empty || main.assoc <= 0) return -1;
  const end = pastHidden(view.state, main.head, true);
  return end > main.head ? end : -1;
}

// The browser's caret is made clear as soon as the selection asks for the own one, so that it isn't
// drawn at the end of the row above for the frame before the layer measures; the layer sets it right
// (clear it again when the rows turn out to be the same).
const clearNative = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      view.contentDOM.classList.toggle(SHOWN, wantsOwn(view) >= 0);
    }
    update(update: {
      view: EditorView;
      selectionSet: boolean;
      docChanged: boolean;
      focusChanged: boolean;
    }) {
      if (update.selectionSet || update.docChanged || update.focusChanged)
        update.view.contentDOM.classList.toggle(SHOWN, wantsOwn(update.view) >= 0);
    }
    destroy() {}
  },
);

const ownCaret = layer({
  above: true,
  class: 'rl-own-caret-layer',
  markers(view) {
    const end = wantsOwn(view);
    const rect = end >= 0 ? lowerRow(view, view.state.selection.main.head, end) : null;
    view.contentDOM.classList.toggle(SHOWN, rect !== null);
    if (!rect) return [];
    const base = view.scrollDOM.getBoundingClientRect();
    // As the table's own caret (preview/theme.ts): a line 1 px wide, inset about 0.12em (a tenth of
    // the text's box, which follows the text size) from the top and bottom.
    const inset = 0.1 * rect.height;
    return [
      new RectangleMarker(
        OWN,
        rect.left - base.left + view.scrollDOM.scrollLeft,
        rect.top - base.top + view.scrollDOM.scrollTop + inset,
        null,
        Math.max(1, rect.height - 2 * inset),
      ),
    ];
  },
  update: (update) =>
    update.docChanged ||
    update.selectionSet ||
    update.focusChanged ||
    update.geometryChanged ||
    update.viewportChanged,
});

const ownCaretTheme = EditorView.baseTheme({
  [`.${SHOWN}`]: { caretColor: 'transparent' },
  [`.${OWN}`]: {
    position: 'absolute',
    width: '0',
    borderLeft: '1px solid var(--rl-caret, var(--rl-author-me, var(--rl-author-1)))',
    animation: 'rl-own-caret-blink 1.2s steps(1) infinite',
  },
  '@keyframes rl-own-caret-blink': { '50%': { opacity: '0' } },
});

/** Backspace's caret stays on the row it was on. */
export const wrapCaret: Extension = [keepRow, noteRow, clearNative, ownCaret, ownCaretTheme];
