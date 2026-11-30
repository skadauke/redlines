// @vitest-environment happy-dom
// A deletion backwards leaves the caret on the row it was on (#1555). At a soft wrap one offset is
// the end of a row and the start of the next, and the cursor's side (`assoc`) says which the caret is
// drawn at. CodeMirror's deletion makes it -1, the upper row, so that Backspace over the first
// character of a row drew the caret at the end of the row above. happy-dom has no layout, so the
// rows are the test's own (`moveToLineBoundary` answers as a wrap at `WRAP` would); the browser's
// drawing is the journey's (`apps/desktop/journeys/tests/wrap-caret.spec.ts`).
import { forceParsing } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const LONG =
  'The quick brown fox jumps over the lazy dog while the rest of this sentence keeps going so that it wraps onto a second row.';
const DOC = `Intro.\n\n${LONG}\n\nOutro.\n`;
/** Where the paragraph's second row starts: after "so that ". */
const START = DOC.indexOf('The quick');
const WRAP = START + LONG.indexOf('it wraps');

/** A view whose paragraph wraps at `WRAP`: every other line is one row. */
function mount(tracking: boolean, doc = DOC): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, tracking });
  open.push(editor);
  const { view } = editor;
  vi.spyOn(view, 'moveToLineBoundary').mockImplementation((range, forward) => {
    const line = view.state.doc.lineAt(range.head);
    const wraps = line.from <= WRAP && WRAP <= line.to && line.from === START;
    // The cursor at the wrap is on the row its side says; elsewhere the row the offset is in.
    const upper = range.head < WRAP || (range.head === WRAP && range.assoc < 0);
    const [from, to] = !wraps ? [line.from, line.to] : upper ? [line.from, WRAP] : [WRAP, line.to];
    return EditorSelection.cursor(forward ? to : from, forward ? -1 : 1);
  });
  return view;
}

/** A click: the caret at `pos`, on the side a click gives (CodeMirror's `posAtCoords` answers -1 or 1). */
function click(view: EditorView, pos: number, assoc: -1 | 1 = -1): void {
  view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(pos, assoc)]) });
}

/** Presses Backspace as the browser delivers it: a keydown on the content, which the observers see before the keymap does. */
function backspace(view: EditorView): void {
  forceParsing(view, view.state.doc.length, 5000);
  view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
  );
}

const caret = (view: EditorView) => {
  const { main } = view.state.selection;
  return { head: main.head, assoc: main.assoc, empty: main.empty };
};

describe.each([false, true])('Backspace with Track Changes %s (#1555)', (tracking) => {
  it('after the first character of a wrapped row keeps the caret on that row', () => {
    const view = mount(tracking);
    click(view, WRAP + 1);
    backspace(view);
    // The character went (struck, with Track Changes on): the caret is where it was, at the wrap,
    // on the side of the second row.
    expect(caret(view)).toEqual({ head: WRAP, assoc: 1, empty: true });
  });

  it('in the middle of a row asks for no side', () => {
    const view = mount(tracking);
    click(view, WRAP + 5);
    backspace(view);
    expect(caret(view).head).toBe(WRAP + 4);
    expect(caret(view).assoc).not.toBe(1);
  });

  it('at the end of the first row takes the character before it, and the caret stays on that row', () => {
    const view = mount(tracking);
    click(view, WRAP, -1);
    backspace(view);
    expect(caret(view).head).toBe(WRAP - 1);
    expect(caret(view).assoc).not.toBe(1);
  });

  it('at the start of the second row takes the character before the wrap, and asks for no side', () => {
    const view = mount(tracking);
    click(view, WRAP, 1);
    backspace(view);
    expect(caret(view).head).toBe(WRAP - 1);
    expect(caret(view).assoc).not.toBe(1);
  });

  it('after the first character of a paragraph asks for no side: the start of a line is no wrap', () => {
    const view = mount(tracking);
    click(view, START + 1);
    backspace(view);
    expect(caret(view).assoc).not.toBe(1);
  });

  it('over a selection asks for no side', () => {
    const view = mount(tracking);
    view.dispatch({ selection: EditorSelection.range(WRAP, WRAP + 2) });
    backspace(view);
    expect(caret(view).empty).toBe(true);
    expect(caret(view).assoc).not.toBe(1);
  });
});
