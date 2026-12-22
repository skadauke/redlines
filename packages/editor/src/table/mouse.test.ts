// @vitest-environment happy-dom
// Presses in a table's cells (design: tables, "The pointer"). happy-dom has no layout, so the cells'
// boxes are stubbed from a grid (a cell is 100 by 30), and `posAtCoords` answers what an engine's
// hit-test would: the text of some other cell, which the style must not trust. The real hit-testing
// runs in the WebKit script.
import { forceParsing } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import { EditorView, type MouseSelectionStyle } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, setViewModeEffect } from '../index.ts';
import { rectOf } from './cells.ts';
import { tablesOf } from './model.ts';
import { cellPosAt, onSelectedCells } from './mouse.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = '| a | b |\n| - | - |\n| one two | dd |\n|  | last |\n';

/** An editor on `doc` whose cells have boxes: column c of row r is at (100c, 30r), 100 by 30. */
function load(doc = DOC): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' } });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  const box = (left: number, top: number, width: number, height: number) =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
    }) as DOMRect;
  for (const table of editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-tbl')) {
    table.getBoundingClientRect = () =>
      box(0, 0, 200, 30 * table.querySelectorAll('.rl-trow').length);
    table.querySelectorAll<HTMLElement>('.rl-trow').forEach((row, r) => {
      row.querySelectorAll<HTMLElement>('.rl-tc').forEach((cell) => {
        const c = Number(cell.dataset['col']);
        cell.getBoundingClientRect = () => box(100 * c, 30 * r, 100, 30);
      });
    });
  }
  return editor;
}

/** Where the engine's own hit-test says a press is, whatever the cell. */
function hitTest(editor: Editor, pos: number) {
  (editor.view as { posAtCoords: unknown }).posAtCoords = () => pos;
}

const at = (find: string, offset = 0) => DOC.indexOf(find) + offset;

function press(editor: Editor, x: number, y: number, init: MouseEventInit = {}) {
  const event = new MouseEvent('mousedown', {
    clientX: x,
    clientY: y,
    button: 0,
    detail: 1,
    ...init,
  });
  const styles = editor.view.state.facet(EditorView.mouseSelectionStyle);
  let style: MouseSelectionStyle | null = null;
  for (const make of styles) {
    style = make(editor.view, event);
    if (style) break;
  }
  return { event, style };
}

describe('a press in a cell', () => {
  it('puts the caret in an empty cell, though the hit-test finds another cell’s text', () => {
    const editor = load();
    hitTest(editor, at('last'));
    const { event, style } = press(editor, 50, 75);
    const cell = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
    expect(style).not.toBeNull();
    expect(style!.get(event, false, false).main).toEqual(EditorSelection.cursor(cell.textFrom));
    expect(cell.textFrom).toBe(cell.textTo);
  });

  it('puts the caret at the end of the text for a press right of it', () => {
    const editor = load();
    // The engine finds the next cell's text, to the right.
    hitTest(editor, at('dd'));
    const { event, style } = press(editor, 90, 45);
    expect(style!.get(event, false, false).main.head).toBe(at('one two') + 'one two'.length);
  });

  it('puts the caret at the start of the text for a press left of it, where the hit-test is above', () => {
    const editor = load();
    hitTest(editor, at('| a |'));
    const { event, style } = press(editor, 105, 45);
    expect(style!.get(event, false, false).main.head).toBe(at('dd'));
  });

  it('puts the caret where the text is hit', () => {
    const editor = load();
    hitTest(editor, at('one two', 3));
    const { event, style } = press(editor, 20, 45);
    expect(style!.get(event, false, false).main.head).toBe(at('one two', 3));
  });

  it('works in the header', () => {
    const editor = load();
    hitTest(editor, at('| b |'));
    const { event, style } = press(editor, 20, 10);
    expect(style!.get(event, false, false).main.head).toBe(at('a |') + 1);
  });

  it('selects a word on a double press, and the cell’s text on a triple press', () => {
    const editor = load();
    hitTest(editor, at('one two', 5));
    const double = press(editor, 20, 45, { detail: 2 });
    const word = double.style!.get(double.event, false, false).main;
    expect([word.from, word.to]).toEqual([at('two'), at('two') + 3]);
    const triple = press(editor, 20, 45, { detail: 3 });
    const text = triple.style!.get(triple.event, false, false).main;
    expect([text.from, text.to]).toEqual([at('one two'), at('one two') + 7]);
  });

  it('selects cells when dragged into another cell, and text again back in the first', () => {
    const editor = load();
    hitTest(editor, at('one two', 4));
    const { style } = press(editor, 40, 45);
    hitTest(editor, at('dd', 1));
    const drag = new MouseEvent('mousemove', { clientX: 150, clientY: 45 });
    const range = style!.get(drag, false, false);
    editor.view.dispatch({ selection: range });
    // From the first cell to the one under the pointer: a rectangle of those two cells.
    const rect = rectOf(editor.view.state)!;
    expect([rect.anchor, rect.head]).toEqual([
      { row: 1, col: 0 },
      { row: 1, col: 1 },
    ]);
    expect(range.main.anchor).toBe(at('one two', 4));
    // Down into the row below, then back in the first cell: text again.
    hitTest(editor, at('last', 1));
    const down = style!.get(
      new MouseEvent('mousemove', { clientX: 150, clientY: 75 }),
      false,
      false,
    );
    editor.view.dispatch({ selection: down });
    expect(rectOf(editor.view.state)?.rows).toEqual([1, 2]);
    hitTest(editor, at('one two', 6));
    const back = style!.get(
      new MouseEvent('mousemove', { clientX: 60, clientY: 45 }),
      false,
      false,
    );
    expect([back.main.anchor, back.main.head]).toEqual([at('one two', 4), at('one two', 6)]);
    editor.view.dispatch({ selection: back });
    expect(rectOf(editor.view.state)).toBeNull();
  });

  it('goes on to where the pointer is when dragged out of the table (#1159)', () => {
    const editor = load();
    hitTest(editor, at('one two', 4));
    const { style } = press(editor, 40, 45);
    hitTest(editor, at('dd', 1));
    const out = style!.get(
      new MouseEvent('mousemove', { clientX: 500, clientY: 500 }),
      false,
      false,
    );
    expect([out.main.anchor, out.main.head]).toEqual([at('one two', 4), at('dd', 1)]);
  });

  it('makes a rectangle of a shift-press into another cell, from the selection’s anchor', () => {
    const editor = load();
    editor.view.dispatch({ selection: { anchor: at('one two', 4) } });
    hitTest(editor, at('dd'));
    const { event, style } = press(editor, 150, 75, { shiftKey: true });
    expect(style).not.toBeNull();
    editor.view.dispatch({ selection: style!.get(event, true, false) });
    const rect = rectOf(editor.view.state)!;
    expect(rect.rows).toEqual([1, 2]);
    expect(rect.cols).toEqual([0, 1]);
    // A shift-press in the same cell is text.
    editor.view.dispatch({ selection: { anchor: at('one two', 4) } });
    hitTest(editor, at('one two', 6));
    const same = press(editor, 60, 45, { shiftKey: true });
    editor.view.dispatch({ selection: same.style!.get(same.event, true, false) });
    expect(rectOf(editor.view.state)).toBeNull();
    expect(editor.view.state.selection.main.head).toBe(at('one two', 6));
  });

  it('refuses the browser’s drag of a selected rectangle, and moves nothing', () => {
    const editor = load();
    editor.view.dispatch({ selection: { anchor: at('one two'), head: at('last', 4) } });
    expect(rectOf(editor.view.state)).not.toBeNull();
    const before = editor.getDoc();
    const drag = new Event('dragstart', { cancelable: true, bubbles: true });
    editor.view.contentDOM.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    expect(editor.getDoc()).toBe(before);
    // Text selected inside one cell is dragged as anywhere.
    editor.view.dispatch({ selection: { anchor: at('one two'), head: at('one two', 3) } });
    const text = new Event('dragstart', { cancelable: true, bubbles: true });
    editor.view.contentDOM.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);
  });

  it('keeps selected cells on a Control-click on a Mac, which is a right-click there (#1918)', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const editor = load();
      const empty = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
      editor.view.dispatch({ selection: { anchor: at('one two'), head: empty.textFrom } });
      const kept = editor.view.state.selection;
      hitTest(editor, at('dd'));
      // On a selected cell: the press keeps the cells, for the menu the right-click opens.
      const { event, style } = press(editor, 50, 75, { ctrlKey: true });
      expect(style).not.toBeNull();
      expect(style!.get(event, false, false).eq(kept)).toBe(true);
      expect(style!.update({} as never)).toBe(false);
      // Off the selection, and with other modifiers, it is the editor's, as before.
      expect(press(editor, 150, 45, { ctrlKey: true }).style).toBeNull();
      expect(press(editor, 50, 75, { ctrlKey: true, shiftKey: true }).style).toBeNull();
    } finally {
      platform.mockRestore();
    }
  });

  it('is left to the editor with a Control-press away from a Mac, where Control is no right-click', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    try {
      const editor = load();
      const empty = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
      editor.view.dispatch({ selection: { anchor: at('one two'), head: empty.textFrom } });
      hitTest(editor, at('dd'));
      expect(press(editor, 50, 75, { ctrlKey: true }).style).toBeNull();
    } finally {
      platform.mockRestore();
    }
  });

  it('is left to the editor with other modifiers, in Plain, and outside a table', () => {
    const editor = load();
    hitTest(editor, at('dd'));
    expect(press(editor, 20, 45, { altKey: true }).style).toBeNull();
    expect(press(editor, 20, 45, { metaKey: true }).style).toBeNull();
    expect(press(editor, 20, 45, { button: 2 }).style).toBeNull();
    expect(press(editor, 500, 500).style).toBeNull();
    expect(press(editor, 500, 500, { shiftKey: true }).style).toBeNull();
    editor.view.dispatch({ effects: setViewModeEffect.of('raw') });
    expect(press(editor, 20, 45).style).toBeNull();
  });
});

// #1885: a right-click is judged by the cells' boxes, as a press is. The grid: `a` and `b` in the
// header at y 0-30, `one two` and `dd` at 30-60, the empty cell and `last` at 60-90.
describe('a point over selected cells', () => {
  it('is in the cell whose box holds it: at the end of a short text, in an empty cell', () => {
    const editor = load();
    // The engine finds the next cell's text for both.
    hitTest(editor, at('dd'));
    expect(cellPosAt(editor.view, 90, 45)).toBe(at('one two') + 'one two'.length);
    hitTest(editor, at('last'));
    const empty = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
    expect(cellPosAt(editor.view, 50, 75)).toBe(empty.textFrom);
    // Outside every cell, and in Plain, it is the editor's to say.
    expect(cellPosAt(editor.view, 500, 500)).toBeNull();
    editor.view.dispatch({ effects: setViewModeEffect.of('raw') });
    expect(cellPosAt(editor.view, 90, 45)).toBeNull();
  });

  it('is on the selection anywhere in a selected cell’s box, and nowhere else on the table', () => {
    const editor = load();
    // `one two` and the empty cell under it: the first column's two body cells.
    const empty = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
    editor.view.dispatch({ selection: { anchor: at('one two'), head: empty.textFrom } });
    expect(rectOf(editor.view.state)?.cols).toEqual([0, 0]);
    hitTest(editor, at('dd'));
    // Right of the short text, and in the empty cell: selected cells, though the engine finds `dd`.
    expect(onSelectedCells(editor.view, 90, 45)).toBe(true);
    expect(onSelectedCells(editor.view, 50, 75)).toBe(true);
    // `dd` lies between the selection's two ends in the text, and is not selected.
    expect(onSelectedCells(editor.view, 150, 45)).toBe(false);
    expect(onSelectedCells(editor.view, 150, 10)).toBe(false);
  });

  it('is off the selection beside the table, where the nearest place is inside its range', () => {
    const editor = load();
    const empty = tablesOf(editor.view.state)[0]!.rows[2]!.cells[0]!;
    editor.view.dispatch({ selection: { anchor: at('one two'), head: empty.textFrom } });
    // Left of the table at the last row: the engine finds that row's start, between the two ends.
    hitTest(editor, empty.textFrom);
    expect(onSelectedCells(editor.view, -20, 45)).toBe(false);
  });

  it('is the range’s to say with no cells selected, and away from the table', () => {
    const editor = load(`${DOC}\nAfter.\n`);
    hitTest(editor, at('one two', 2));
    // A caret, and text inside one cell.
    expect(onSelectedCells(editor.view, 20, 45)).toBeNull();
    editor.view.dispatch({ selection: { anchor: at('one two'), head: at('one two', 3) } });
    expect(onSelectedCells(editor.view, 20, 45)).toBeNull();
    // Cells selected, and a point on the paragraph after the table.
    editor.view.dispatch({ selection: { anchor: at('one two'), head: at('last', 4) } });
    hitTest(editor, editor.view.state.doc.length - 2);
    expect(onSelectedCells(editor.view, 20, 300)).toBeNull();
  });

  it('holds for the rows a selection from outside the table reaches', () => {
    const editor = load(`Before.\n\n${DOC}`);
    const doc = editor.view.state.doc.toString();
    // From the paragraph into the header: the header's cells are selected, the body's are not.
    editor.view.dispatch({ selection: { anchor: 2, head: doc.indexOf('a |') + 1 } });
    hitTest(editor, doc.indexOf('dd'));
    expect(onSelectedCells(editor.view, 150, 10)).toBe(true);
    expect(onSelectedCells(editor.view, 150, 45)).toBe(false);
  });
});

describe('text dropped on a cell', () => {
  it('is written as typing is: pipes escaped, line breaks as <br>', () => {
    const editor = load('| a | b |\n| - | - |\n| 12 | 3 |');
    const at = editor.view.state.doc.toString().indexOf('2 |');
    editor.view.dispatch({
      changes: { from: at, insert: 'a|b\nc' },
      selection: { anchor: at + 5 },
      userEvent: 'input.drop',
    });
    expect(editor.getDoc()).toBe('| a | b |\n| - | - |\n| 1a\\|b<br>c2 | 3 |');
  });
});
