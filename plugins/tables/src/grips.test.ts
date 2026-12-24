// @vitest-environment happy-dom
import { captionEnd } from './grips.ts';
import { forceParsing } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { runScopeHandlers } from '@codemirror/view';
import {
  createEditor,
  type Editor,
  moveRows,
  rectOf,
  touchedCols,
  touchedRows,
  wholeRect,
} from '@redlines/editor';
import {
  CONTEXT_MENU_EVENT,
  type ContextMenuOffer,
  OBJECT_MENU_EVENT,
  type ObjectMenuRequest,
} from '@redlines/plugin-api/context-menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTables } from './index.ts';

const DOC = `Intro.\n\n| a | b |\n| - | - |\n| 11 | 12 |\n| 21 | 22 |\n| 31 | 32 |\n\nAfter.\n`;

/** Where the table is drawn: its left edge, and the top of its first row; rows are 40 px high. */
const LEFT = 100;
const TOP = 100;
let tableLeft = LEFT;
/** Where a second table in the document is drawn (its top), when a test has one. */
let secondTop: number | null = null;
/** Where the paragraph after the table is drawn (its top), when a test has it near. */
let nextTop: number | null = null;

const rect = (left: number, top: number, width: number, height: number): DOMRect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
  x: left,
  y: top,
  toJSON: () => ({}),
});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('cm-editor')) return rect(0, 0, 800, 600);
    if (this.classList.contains('rl-tbl')) {
      const second = secondTop !== null && this !== document.querySelector('.rl-tbl');
      // Each column is 200 px wide, and the table as wide as its columns (two, unless a test has more).
      const cols =
        this.querySelector('.rl-trow')?.querySelectorAll('.rl-tc:not(.rl-ghost-col)').length ?? 2;
      return rect(tableLeft, second ? (secondTop ?? TOP) : TOP, Math.max(2, cols) * 200, 160);
    }
    if (nextTop !== null && this.classList.contains('cm-line') && !this.closest('.rl-trow')) {
      return rect(LEFT, nextTop, 400, 24);
    }
    const line = this.closest('.rl-trow');
    // The cells are 200 px wide, side by side: the columns' boxes.
    if (this.classList.contains('rl-tc') && line && !this.classList.contains('rl-ghost-col')) {
      const index = Number(line.getAttribute('aria-rowindex')) - 1;
      return rect(tableLeft + Number(this.dataset['col']) * 200, TOP + index * 40, 200, 40);
    }
    if (this.classList.contains('rl-trow') && line) {
      const index = Number(this.getAttribute('aria-rowindex')) - 1;
      return rect(tableLeft, TOP + index * 40, 400, 40);
    }
    return rect(0, 0, 0, 0);
  });
});

const mounted: { editor: Editor; remove: () => void }[] = [];
function mount(doc = DOC, tracking = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  mounted.push({ editor, remove: createTables(editor) });
  return editor;
}
afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
  tableLeft = LEFT;
  secondTop = null;
  nextTop = null;
});

const layer = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-grips');
const grip = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-grip');
const move = (editor: Editor, x: number, y: number) =>
  editor.view.dom.dispatchEvent(
    new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }),
  );
const mouse = (target: EventTarget, type: string, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
/** The middle of row `n` (the header is 0). */
const rowY = (n: number) => TOP + n * 40 + 20;
const menuItems = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll('.rl-grip-item')].map((el) => el.textContent);

describe('row grips', () => {
  it('draws the handle beside the hovered row, close to the table edge, in a layer hidden from assistive technology', () => {
    const editor = mount();
    expect(layer(editor)?.getAttribute('aria-hidden')).toBe('true');
    expect(grip(editor)).toBeNull();
    move(editor, LEFT + 50, rowY(2));
    expect(grip(editor)?.dataset['row']).toBe('2');
    const left = parseFloat(grip(editor)?.style.left ?? '');
    // 14 px of reach, ending a hair before the table: its pill is close to the table, not floating off.
    expect(left + 14).toBeLessThanOrEqual(LEFT);
    expect(LEFT - (left + 14)).toBeLessThanOrEqual(4);
    // Over the strip beside the table too.
    move(editor, LEFT - 30, rowY(3));
    expect(grip(editor)?.dataset['row']).toBe('3');
    // Not over the table or its strips: none.
    move(editor, 700, rowY(1));
    expect(grip(editor)).toBeNull();
  });

  it('shows a hint on the grip after the title bar delay, and not before', () => {
    vi.useFakeTimers();
    try {
      const editor = mount();
      move(editor, LEFT + 50, rowY(2));
      const el = grip(editor);
      expect(el?.getAttribute('aria-label')).toMatch(/move the row/);
      const tip = () => editor.view.dom.querySelector<HTMLElement>('.rl-grip-hint');
      el?.dispatchEvent(new MouseEvent('mouseenter'));
      vi.advanceTimersByTime(399);
      expect(tip()?.hidden).toBe(true);
      vi.advanceTimersByTime(1);
      expect(tip()?.hidden).toBe(false);
      expect(tip()?.textContent).toMatch(/move the row/);
      el?.dispatchEvent(new MouseEvent('mouseleave'));
      expect(tip()?.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never leaves the window', () => {
    tableLeft = 20;
    const editor = mount();
    move(editor, 60, rowY(1));
    expect(parseFloat(grip(editor)?.style.left ?? '')).toBeGreaterThanOrEqual(4);
  });

  it('moves up to the table when the margin is narrow, and stays 4 px inside the window', () => {
    for (const [table, near] of [
      [48, 4],
      [30, 4],
    ] as const) {
      tableLeft = table;
      const editor = mount();
      move(editor, table + 50, rowY(1));
      const left = parseFloat(grip(editor)?.style.left ?? '');
      // 14 px of reach: its right edge is close to the table's, never over it.
      expect(left + 14).toBeLessThanOrEqual(table);
      expect(table - (left + 14)).toBeLessThanOrEqual(near);
      expect(left).toBeGreaterThanOrEqual(4);
    }
  });

  it('hides at the next keystroke', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    expect(grip(editor)).not.toBeNull();
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(grip(editor)).toBeNull();
  });

  it('selects the row when a click is released, and opens no menu', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'mousedown', { clientX: 60, clientY: rowY(2) });
    // Nothing is highlighted before the release.
    expect(rectOf(editor.view.state)).toBeNull();
    mouse(window, 'mouseup', { clientX: 60, clientY: rowY(2) });
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 2, last: 2, rectangle: true });
    expect(menuItems(editor)).toEqual([]);
  });

  // #1885: the new selection put the handle away, and it came back only when the pointer moved.
  it('keeps the handle under the pointer after the click that selected its row', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'mousedown', { clientX: 90, clientY: rowY(2) });
    mouse(window, 'mouseup', { clientX: 90, clientY: rowY(2) });
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 2, last: 2 });
    expect(grip(editor)?.dataset['row']).toBe('2');
    // A release that was no handle's shows none: the keys put them away, and a click in the text
    // elsewhere is no move of the pointer.
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(grip(editor)).toBeNull();
    mouse(window, 'mouseup', { clientX: 90, clientY: rowY(2) });
    expect(grip(editor)).toBeNull();
  });

  it('selects the row on a right-click and opens its menu, with counted titles', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 2, last: 2, rectangle: true });
    expect(menuItems(editor)).toEqual([
      'Insert Row Above',
      'Insert Row Below',
      'Delete Row',
      'Delete Table',
      'Move Row Up',
      'Move Row Down',
      'Clear Contents',
    ]);
    // ⇧-press extends: two rows.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    move(editor, LEFT + 50, rowY(3));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(3), shiftKey: true });
    expect(menuItems(editor)).toContain('Delete 2 Rows');
    expect(menuItems(editor)).toContain('Insert 2 Rows Above');
  });

  it('runs a menu item as its command does', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
      (el) => el.textContent === 'Delete Row',
    );
    mouse(item!, 'mousedown');
    expect(editor.getDoc()).not.toContain('| 21 |');
    expect(editor.getDoc()).toContain('| 11 | 12 |');
    expect(menuItems(editor)).toEqual([]);
  });

  it('is used from the keyboard: arrows choose, Return runs, Escape closes (#1248)', async () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    const key = (k: string, init: KeyboardEventInit = {}) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
    const chosen = () => document.activeElement?.textContent;
    expect(menuItems(editor).length).toBeGreaterThan(0);
    expect(chosen(), 'nothing is chosen until a key').not.toBe('Insert Row Above');
    key('ArrowDown');
    expect(chosen()).toBe('Insert Row Above');
    key('ArrowDown');
    expect(chosen()).toBe('Insert Row Below');
    key('ArrowUp');
    expect(chosen()).toBe('Insert Row Above');
    key('ArrowUp');
    expect(chosen(), 'it wraps').toBe('Clear Contents');
    key('Home');
    expect(chosen()).toBe('Insert Row Above');
    key('Tab');
    expect(chosen(), 'Tab goes on, inside the menu').toBe('Insert Row Below');
    key('Tab', { shiftKey: true });
    expect(chosen()).toBe('Insert Row Above');
    key('ArrowDown');
    key('ArrowDown');
    expect(chosen()).toBe('Delete Row');
    key('Enter');
    expect(editor.getDoc(), 'Return runs the chosen item').not.toContain('| 21 |');
    expect(menuItems(editor)).toEqual([]);
    // Escape closes it, and the document has the keys again.
    move(editor, LEFT + 50, rowY(1));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(1) });
    key('ArrowDown');
    key('Escape');
    expect(menuItems(editor)).toEqual([]);
    await Promise.resolve();
    expect(document.activeElement, 'the document has the keys again').toBe(editor.view.contentDOM);
  });

  it('disables Move Row Up at the first row and Move Row Down at the last, with the reason', () => {
    const editor = mount();
    const items = () => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-grip-item')];
    const named = (name: string) => items().find((el) => el.textContent === name);
    const lastRow = (DOC.match(/^\| /gm) ?? []).length - 2;
    move(editor, LEFT + 50, rowY(0));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(0) });
    expect(named('Move Row Up')?.getAttribute('aria-disabled')).toBe('true');
    expect(named('Move Row Up')?.title).toBe('The row is at the top.');
    expect(named('Move Row Down')?.hasAttribute('aria-disabled')).toBe(false);
    // A click on a disabled item does nothing and leaves the menu open.
    const before = editor.getDoc();
    mouse(named('Move Row Up')!, 'mousedown');
    expect(editor.getDoc()).toBe(before);
    expect(items().length).toBeGreaterThan(0);
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    move(editor, LEFT + 50, rowY(lastRow));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(lastRow) });
    expect(named('Move Row Down')?.getAttribute('aria-disabled')).toBe('true');
    expect(named('Move Row Down')?.title).toBe('The row is at the bottom.');
    expect(named('Move Row Up')?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('clears the contents of the row with Clear Contents', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
      (el) => el.textContent === 'Clear Contents',
    );
    mouse(item!, 'mousedown');
    expect(editor.getDoc()).not.toContain('21');
    expect(editor.getDoc()).toContain('11');
  });

  it('deletes the table from the menu, as the command does', () => {
    for (const tracking of [false, true]) {
      const editor = mount(DOC, tracking);
      move(editor, LEFT + 50, rowY(2));
      mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
      const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
        (el) => el.textContent === 'Delete Table',
      );
      mouse(item!, 'mousedown');
      expect(menuItems(editor)).toEqual([]);
      if (tracking) expect(editor.getDoc()).toMatch(/<!--del \w{4} /);
      else expect(editor.getDoc()).toBe('Intro.\n\nAfter.\n');
    }
  });

  it('closes the menu on Esc and keeps the selection', () => {
    const editor = mount();
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    expect(menuItems(editor)).not.toEqual([]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menuItems(editor)).toEqual([]);
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 2, last: 2, rectangle: true });
  });
});

describe('the handles follow the text size, within limits (#2357)', () => {
  const colGrip = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-col-grip');
  const corner = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-table-select');

  // The text size, and the handles' scale: held between 75% and 150%.
  for (const [text, scale] of [
    [0.25, 0.75],
    [0.5, 0.75],
    [1, 1],
    [1.25, 1.25],
    [2, 1.5],
    [4, 1.5],
  ] as const) {
    it(`at ${text * 100}%, the grips, the + and the table's handle are ${scale} times their size`, () => {
      const editor = mount();
      // Where the app sets it, the root, the editor inherits it; happy-dom reads an element's own.
      editor.view.contentDOM.style.setProperty('--rl-text-scale', String(text));
      move(editor, LEFT + 50, rowY(2));
      const row = grip(editor);
      // Its reach ends 2 px (scaled) before the table, and it is as tall as its span (26 px), scaled.
      const left = parseFloat(row?.style.left ?? '');
      // Each length is on whole pixels, so the place is the sum of the rounded ones.
      const r = (px: number) => Math.round(px * scale);
      expect(left).toBe(LEFT - r(2) - r(14));
      expect(parseFloat(row?.style.height ?? '')).toBe(r(26));
      // The table's handle, a 24 px square, at its top left corner.
      const square = corner(editor);
      expect(parseFloat(square?.style.left ?? '')).toBe(LEFT - r(24));
      expect(parseFloat(square?.style.top ?? '')).toBe(TOP - r(24));
      // The column's grip, above the table, as wide as its span.
      move(editor, LEFT + 300, TOP - 10 * scale);
      expect(parseFloat(colGrip(editor)?.style.top ?? '')).toBe(TOP - r(2) - r(14));
      expect(parseFloat(colGrip(editor)?.style.width ?? '')).toBe(r(26));
    });
  }

  it("sizes the drawing in the style by the theme's scale, and keeps its lines", async () => {
    const { GRIPS_STYLE } = await import('./grips.ts');
    expect(GRIPS_STYLE).toContain(
      '.rl-grip { width: round(calc(14px * var(--rl-mark-scale, 1)), 1px); height: round(calc(26px * var(--rl-mark-scale, 1)), 1px); }',
    );
    expect(GRIPS_STYLE).toContain(
      '.rl-table-select { width: round(calc(24px * var(--rl-mark-scale, 1)), 1px); height: round(calc(24px * var(--rl-mark-scale, 1)), 1px);',
    );
    // A 1 px line stays 1 px.
    expect(GRIPS_STYLE).not.toMatch(/calc\(1px/);
  });
});

describe('column grips', () => {
  const colGrip = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-col-grip');
  const colPlus = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-col-plus');
  /** The middle of column `n`. */
  const colX = (n: number) => LEFT + n * 200 + 100;

  it('draws the grip above the hovered column, in the strip above the table', () => {
    const editor = mount();
    expect(colGrip(editor)).toBeNull();
    move(editor, colX(1), TOP - 10);
    expect(colGrip(editor)?.dataset['col']).toBe('1');
    const top = parseFloat(colGrip(editor)?.style.top ?? '');
    // In the strip above the table, which is 28 px, and in the window.
    expect(top).toBeGreaterThanOrEqual(TOP - 28);
    // Close to the table's top edge: its pill is not floating above it.
    expect(top + 14).toBeLessThanOrEqual(TOP);
    expect(TOP - (top + 14)).toBeLessThanOrEqual(4);
    // Over the table too, and not away from it.
    move(editor, colX(0), rowY(2));
    expect(colGrip(editor)?.dataset['col']).toBe('0');
    move(editor, colX(0), TOP - 60);
    expect(colGrip(editor)).toBeNull();
    move(editor, 700, rowY(1));
    expect(colGrip(editor)).toBeNull();
    expect(layer(editor)?.getAttribute('aria-hidden')).toBe('true');
  });

  it('measures the columns again when the table has been scrolled sideways in its box', () => {
    const editor = mount();
    move(editor, colX(0), TOP - 10);
    expect(colGrip(editor)?.dataset['col']).toBe('0');
    // The box scrolls the table 200 px left: what was column 1 is where column 0 was. The page, the
    // text and the table's top are as they were; only its left edge has moved.
    tableLeft = LEFT - 200;
    move(editor, colX(0), TOP - 10);
    expect(colGrip(editor)?.dataset['col']).toBe('1');
  });

  it('puts the grips away when the table scrolls in its box, which no event of the editor tells', () => {
    const editor = mount();
    move(editor, colX(0), TOP - 10);
    expect(colGrip(editor)).not.toBeNull();
    // A scroll event does not bubble: it is heard by its capture, from whatever scrolls in the page.
    editor.view.dom
      .querySelector('.rl-tbl-scroll')!
      .dispatchEvent(new Event('scroll', { bubbles: false }));
    expect(colGrip(editor)).toBeNull();
    move(editor, LEFT + 50, rowY(2));
    expect(grip(editor)).not.toBeNull();
    editor.view.dom
      .querySelector('.rl-tbl-scroll')!
      .dispatchEvent(new Event('scroll', { bubbles: false }));
    expect(grip(editor)).toBeNull();
  });

  it('selects the column when a click is released, and opens no menu', () => {
    const editor = mount();
    move(editor, colX(0), TOP - 10);
    mouse(colGrip(editor)!, 'mousedown', { clientX: colX(0), clientY: TOP - 10 });
    expect(rectOf(editor.view.state)).toBeNull();
    mouse(window, 'mouseup', { clientX: colX(0), clientY: TOP - 10 });
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 0, last: 0, rectangle: true });
    expect(menuItems(editor)).toEqual([]);
    // The handle is still there, under the pointer (#1885).
    expect(colGrip(editor)?.dataset['col']).toBe('0');
  });

  it('selects the column on a right-click and opens its menu, with counted titles', () => {
    const editor = mount();
    move(editor, colX(0), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(0), clientY: TOP - 10 });
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 0, last: 0, rectangle: true });
    expect(menuItems(editor)).toEqual([
      'Insert Column Left',
      'Insert Column Right',
      'Delete Column',
      'Delete Table',
      'Move Column Left',
      'Move Column Right',
      'Align Left',
      'Align Center',
      'Align Right',
      'Default Alignment',
      'Clear Contents',
    ]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10, shiftKey: true });
    expect(menuItems(editor)).toContain('Delete 2 Columns');
    expect(menuItems(editor)).toContain('Insert 2 Columns Left');
  });

  it('runs a menu item as its command does, and Esc keeps the selection', () => {
    const editor = mount();
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menuItems(editor)).toEqual([]);
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 1, last: 1, rectangle: true });
    mouse(window, 'mouseup', { clientX: colX(1), clientY: TOP - 10 });
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
      (el) => el.textContent === 'Delete Column',
    );
    mouse(item!, 'mousedown');
    expect(editor.getDoc()).not.toContain('| b |');
    expect(editor.getDoc()).toContain('| 11 |');
  });

  it('aligns the column from its menu, the caret’s alignment checked', () => {
    const editor = mount();
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    const checked = () =>
      [...editor.view.dom.querySelectorAll('.rl-grip-item[aria-checked="true"]')].map(
        (el) => el.textContent,
      );
    expect(checked()).toEqual(['Default Alignment']);
    const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
      (el) => el.textContent === 'Align Center',
    );
    mouse(item!, 'mousedown');
    expect(editor.getDoc()).toMatch(/\| -+ \| :-+: \|/);
    // The column is still selected, and the menu says what it has now.
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 1, last: 1 });
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    expect(checked()).toEqual(['Align Center']);
  });

  it('aligns the column from its menu with Track Changes on: a point mark in the header, the column still selected and checked', () => {
    // The mark ends the header's last cell whichever column is aligned: it is the table's, not the column's.
    for (const [col, title, written] of [
      [1, 'Align Center', /\| a \| b<!--fmt \w{4} align=[^>]*--> \|\n\| - \| :-: \|\n/],
      [0, 'Align Right', /\| a \| b<!--fmt \w{4} align=[^>]*--> \|\n\| -: \| - \|\n/],
    ] as const) {
      const editor = mount(DOC, true);
      const open = () => {
        move(editor, colX(col), TOP - 10);
        mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(col), clientY: TOP - 10 });
      };
      const checked = () =>
        [...editor.view.dom.querySelectorAll('.rl-grip-item[aria-checked="true"]')].map(
          (el) => el.textContent,
        );
      open();
      expect(checked(), title).toEqual(['Default Alignment']);
      const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
        (el) => el.textContent === title,
      );
      mouse(item!, 'mousedown');
      expect(editor.getDoc(), title).toMatch(written);
      expect(editor.getDoc().match(/<!--fmt /g), title).toHaveLength(1);
      // The column is still selected, and the menu says what it has now.
      expect(touchedCols(editor.view.state), title).toMatchObject({ first: col, last: col });
      open();
      expect(checked(), title).toEqual([title]);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
  });

  it('clears the contents of the column with Clear Contents', () => {
    const editor = mount();
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
      (el) => el.textContent === 'Clear Contents',
    );
    mouse(item!, 'mousedown');
    expect(editor.getDoc()).not.toContain('22');
    expect(editor.getDoc()).toContain('21');
  });

  for (const tracking of [false, true]) {
    it(`clears the cell of a column that is one cell, with Clear Contents, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      // A table of a header alone: the column is the header's cell, and one cell is no rectangle.
      const doc = 'Intro.\n\n| a | b |\n| - | - |\n\nAfter.\n';
      const editor = mount(doc, tracking);
      move(editor, colX(1), TOP - 10);
      mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
      expect(rectOf(editor.view.state)).toBeNull();
      const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
        (el) => el.textContent === 'Clear Contents',
      );
      mouse(item!, 'mousedown');
      // The cell of the column goes, and the other is as it was.
      if (tracking) {
        expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['del']);
        expect(editor.getDoc()).toContain('| a | <!--del ');
        expect(editor.getDoc()).toContain('| a |');
      } else {
        expect(editor.getDoc()).toBe('Intro.\n\n| a |  |\n| - | - |\n\nAfter.\n');
      }
      expect(editor.getDoc()).toContain('| - | - |');
    });

    it(`clears the cell of a row that is one cell, with Clear Contents, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      // A table of one column and a header alone: the row is that one cell.
      const doc = 'Intro.\n\n| a |\n| - |\n\nAfter.\n';
      const editor = mount(doc, tracking);
      move(editor, LEFT + 30, rowY(0));
      mouse(grip(editor)!, 'contextmenu', { clientX: LEFT - 20, clientY: rowY(0) });
      expect(rectOf(editor.view.state)).toBeNull();
      const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
        (el) => el.textContent === 'Clear Contents',
      );
      mouse(item!, 'mousedown');
      if (tracking) {
        expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['del']);
      } else {
        expect(editor.getDoc()).toBe('Intro.\n\n|  |\n| - |\n\nAfter.\n');
      }
    });

    it(`deletes the table from the column menu, as the command does, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = mount(DOC, tracking);
      move(editor, colX(1), TOP - 10);
      mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
      const item = [...editor.view.dom.querySelectorAll('.rl-grip-item')].find(
        (el) => el.textContent === 'Delete Table',
      );
      mouse(item!, 'mousedown');
      expect(menuItems(editor)).toEqual([]);
      if (tracking) {
        // One deletion of the table, kept in the file where it was, and nothing else written.
        expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['del']);
        expect(editor.getDoc().startsWith('Intro.\n\n<!--del ')).toBe(true);
        expect(editor.getDoc()).toContain('-->\n\nAfter.\n');
        expect(editor.getDoc()).not.toContain('\n| a | b |');
      } else {
        expect(editor.getDoc()).toBe('Intro.\n\nAfter.\n');
      }
    });
  }

  it('shows a + within 8 px of a column boundary in the top strip, and not at 9', () => {
    const editor = mount();
    move(editor, LEFT + 200 + 9, TOP - 10);
    expect(colPlus(editor)).toBeNull();
    move(editor, LEFT + 200 + 8, TOP - 10);
    expect(colPlus(editor)?.dataset['boundary']).toBe('1');
    expect(editor.view.dom.querySelector('.rl-col-plus-line')).not.toBeNull();
    mouse(colPlus(editor)!, 'mousedown');
    const header = editor.getDoc().split('\n')[2] ?? '';
    expect(header.split('|').length).toBe(5);
    expect(editor.getDoc()).toContain('| a ');
  });

  it('writes a tracked column there when Track Changes is on', () => {
    const editor = mount(DOC, true);
    move(editor, LEFT + 400 - 4, TOP - 10);
    mouse(colPlus(editor)!, 'mousedown');
    expect(editor.getDoc().match(/<!--ins \w+ col-->/g)).toHaveLength(1);
  });
});

describe('edge widgets', () => {
  const q = (editor: Editor, selector: string) =>
    editor.view.dom.querySelector<HTMLElement>(selector);
  /** The table: 400 px wide from LEFT, 160 tall from TOP (four rows). */
  const RIGHT = LEFT + 400;
  const BOTTOM = TOP + 160;

  it('shows Add column right of the table over its rightmost column, and not over the first', () => {
    const editor = mount();
    move(editor, LEFT + 100, TOP + 60);
    expect(q(editor, '.rl-edge-col')).toBeNull();
    move(editor, LEFT + 300, TOP + 60);
    const widget = q(editor, '.rl-edge-col');
    expect(widget).not.toBeNull();
    // 4 px right of the table, as tall as it.
    expect(parseFloat(widget?.style.left ?? '')).toBe(RIGHT + 4);
    expect(parseFloat(widget?.style.height ?? '')).toBe(160);
    // Reached from the table: it stays while the pointer is over it.
    move(editor, RIGHT + 12, TOP + 60);
    expect(q(editor, '.rl-edge-col')).not.toBeNull();
    move(editor, RIGHT + 60, TOP + 60);
    expect(q(editor, '.rl-edge-col')).toBeNull();
  });

  it('shows Add row below the table over its bottom row, and not over the first row', () => {
    const editor = mount();
    move(editor, LEFT + 100, TOP + 60);
    expect(q(editor, '.rl-edge-row')).toBeNull();
    move(editor, LEFT + 100, BOTTOM - 10);
    const widget = q(editor, '.rl-edge-row');
    expect(widget).not.toBeNull();
    expect(parseFloat(widget?.style.top ?? '')).toBe(BOTTOM + 4);
    expect(parseFloat(widget?.style.width ?? '')).toBe(400);
  });

  it('makes Add row shorter where the next paragraph is near, so it never covers its first line (#631)', () => {
    nextTop = BOTTOM + 14;
    const editor = mount();
    move(editor, LEFT + 100, BOTTOM - 10);
    const widget = q(editor, '.rl-edge-row');
    expect(widget).not.toBeNull();
    const height = parseFloat(widget?.style.height ?? '');
    // 4 px under the table, ending 2 px above the paragraph.
    expect(BOTTOM + 4 + height).toBeLessThanOrEqual(BOTTOM + 14);
    expect(height).toBeGreaterThanOrEqual(8);
    // With the paragraph far, the strip is its full 20 px.
    nextTop = BOTTOM + 80;
    move(editor, LEFT + 300, BOTTOM - 10);
    move(editor, LEFT + 100, BOTTOM - 10);
    expect(parseFloat(q(editor, '.rl-edge-row')?.style.height ?? '')).toBe(20);
  });

  it('keeps the + on the row strip at the smallest text size (#2357)', () => {
    const editor = mount();
    editor.view.contentDOM.style.setProperty('--rl-text-scale', '0.5');
    nextTop = BOTTOM + 80;
    move(editor, LEFT + 300, BOTTOM - 10);
    move(editor, LEFT + 100, BOTTOM - 10);
    const strip = q(editor, '.rl-edge-row');
    // Its full length at 75%, 15 px, and the + is drawn in it, as in the column's strip.
    expect(parseFloat(strip?.style.height ?? '')).toBe(15);
    expect(strip?.querySelector('svg')).not.toBeNull();
  });

  it('adds a column at the end, and a row at the end, on a click', () => {
    const editor = mount();
    move(editor, LEFT + 300, TOP + 60);
    mouse(q(editor, '.rl-edge-col')!, 'mousedown');
    expect((editor.getDoc().split('\n')[2] ?? '').split('|').length).toBe(5);
    move(editor, LEFT + 100, BOTTOM - 10);
    mouse(q(editor, '.rl-edge-row')!, 'mousedown');
    expect(
      editor
        .getDoc()
        .split('\n')
        .filter((l) => l.startsWith('|')).length,
    ).toBe(6);
  });

  it('writes tracked insertions with Track Changes on', () => {
    const editor = mount(DOC, true);
    move(editor, LEFT + 300, TOP + 60);
    mouse(q(editor, '.rl-edge-col')!, 'mousedown');
    expect(editor.getDoc().match(/<!--ins \w+ col-->/g)).toHaveLength(1);
    move(editor, LEFT + 100, BOTTOM - 10);
    mouse(q(editor, '.rl-edge-row')!, 'mousedown');
    expect(editor.getDoc()).toMatch(/<!--ins \w+ row-->/);
  });

  it('selects the whole table from the corner widget', () => {
    const editor = mount();
    move(editor, LEFT + 100, TOP + 60);
    const corner = q(editor, '.rl-table-select');
    expect(corner).not.toBeNull();
    // At the table's corner, its 24 px reach ending there, not over it, on whole pixels (#1893).
    expect(parseFloat(corner?.style.left ?? '') + 24).toBeLessThanOrEqual(LEFT);
    expect(parseFloat(corner?.style.top ?? '') + 24).toBeLessThanOrEqual(TOP);
    expect(corner?.style.left).toMatch(/^-?\d+px$/);
    // A button VoiceOver names and explains, with the picture's six dots (#1883).
    expect(corner?.getAttribute('role')).toBe('button');
    expect(corner?.getAttribute('aria-label')).toBe('Select the table, or drag it');
    expect(corner?.getAttribute('aria-description')).toMatch(/drag to move it/);
    expect(corner?.querySelectorAll('svg circle')).toHaveLength(6);
    mouse(corner!, 'mousedown');
    const rect = rectOf(editor.view.state);
    expect(rect?.table.rows.length).toBe(4);
    expect(touchedRows(editor.view.state)?.first).toBe(0);
    expect(touchedRows(editor.view.state)?.last).toBe(3);
    expect(touchedCols(editor.view.state)?.last).toBe(1);
    // Gone while the press may become a drag of the table, and back when it is released (#1885).
    expect(q(editor, '.rl-table-select')).toBeNull();
    mouse(window, 'mouseup', { clientX: LEFT - 12, clientY: TOP - 12 });
    expect(q(editor, '.rl-table-select')).not.toBeNull();
  });

  it('go at the next keystroke', () => {
    const editor = mount();
    move(editor, LEFT + 300, BOTTOM - 10);
    expect(q(editor, '.rl-edge-col')).not.toBeNull();
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(q(editor, '.rl-edge-col')).toBeNull();
    expect(q(editor, '.rl-edge-row')).toBeNull();
    expect(q(editor, '.rl-table-select')).toBeNull();
  });
});

describe('edge widgets, the corner and crowding', () => {
  const q = (editor: Editor, selector: string) =>
    editor.view.dom.querySelector<HTMLElement>(selector);

  it('keeps the corner square while the pointer moves along the strips, and over it no + takes it', () => {
    const editor = mount();
    // Over the corner's lower half, where the + at the first row boundary would be: the square stays.
    move(editor, LEFT - 8, TOP - 6);
    expect(q(editor, '.rl-table-select')).not.toBeNull();
    expect(q(editor, '.rl-plus')).toBeNull();
    // Along the left strip at the boundary between two rows: the + shows and the square stays.
    move(editor, LEFT - 8, TOP + 40);
    expect(q(editor, '.rl-plus')).not.toBeNull();
    expect(q(editor, '.rl-table-select')).not.toBeNull();
  });

  it('shows no Add row where another table is within the reach of its own strip', () => {
    const editor = mount(`${DOC}\n| x | y |\n| - | - |\n| 1 | 2 |\n\nEnd.\n`);
    // Alone, the bottom row has its Add row.
    secondTop = TOP + 1000;
    move(editor, LEFT + 100, TOP + 160 - 10);
    expect(q(editor, '.rl-edge-row')).not.toBeNull();
    move(editor, 700, 700);
    // The second table is 20 px below the first: its strip above it is where Add row would be.
    secondTop = TOP + 160 + 20;
    move(editor, LEFT + 100, TOP + 160 - 10);
    expect(q(editor, '.rl-edge-row')).toBeNull();
  });
});

describe('a click on a grip inside a selection takes its own row or column alone (#1370)', () => {
  const WIDE = `Intro.\n\n| a | b | c |\n| - | - | - |\n| 11 | 12 | 13 |\n| 21 | 22 | 23 |\n| 31 | 32 | 33 |\n\nAfter.\n`;
  const colGrip = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-col-grip');
  const colX = (n: number) => LEFT + n * 200 + 100;
  /** A press on the grip of row `n` and its release at `y` (a drag when `y` is far), ⇧ held or not. */
  const rowPress = (editor: Editor, n: number, shiftKey = false, y = rowY(n)) => {
    move(editor, LEFT + 50, rowY(n));
    mouse(grip(editor)!, 'mousedown', { clientX: 60, clientY: rowY(n), shiftKey });
    if (y !== rowY(n)) {
      move(editor, 60, rowY(n) + 10);
      move(editor, 60, y);
    }
    mouse(window, 'mouseup', { clientX: 60, clientY: y });
  };
  const colPress = (editor: Editor, n: number, shiftKey = false, x = colX(n)) => {
    move(editor, colX(n), TOP - 10);
    mouse(colGrip(editor)!, 'mousedown', { clientX: colX(n), clientY: TOP - 10, shiftKey });
    if (x !== colX(n)) {
      move(editor, colX(n) + 10, TOP - 10);
      move(editor, x, TOP - 10);
    }
    mouse(window, 'mouseup', { clientX: x, clientY: TOP - 10 });
  };
  const firsts = (editor: Editor) =>
    editor
      .getDoc()
      .split('\n')
      .filter((line) => /^\| \d+ \|/.test(line))
      .map((line) => line.split('|')[1]?.trim());
  const header = (editor: Editor) =>
    (editor.getDoc().split('\n')[2] ?? '')
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());

  it('rows: a click selects its row alone, ⇧-click extends, and a drag moves the whole selection', () => {
    const editor = mount(WIDE);
    rowPress(editor, 1);
    rowPress(editor, 3, true);
    expect(touchedRows(editor.view.state), '⇧ extends').toMatchObject({ first: 1, last: 3 });
    rowPress(editor, 2);
    expect(touchedRows(editor.view.state), 'the click takes row 2 alone').toMatchObject({
      first: 2,
      last: 2,
      rectangle: true,
    });
    rowPress(editor, 1, true);
    expect(touchedRows(editor.view.state), '⇧ extends from it').toMatchObject({
      first: 1,
      last: 2,
    });
    // A drag that starts on row 1, inside the selection, takes rows 1 and 2 after row 3.
    rowPress(editor, 1, false, TOP + 4 * 40 + 20);
    expect(firsts(editor)).toEqual(['31', '11', '21']);
    expect(touchedRows(editor.view.state), 'the moved rows stay selected').toMatchObject({
      first: 2,
      last: 3,
    });
  });

  it('columns: a click selects its column alone, ⇧-click extends, and a drag moves the whole selection', () => {
    const editor = mount(WIDE);
    colPress(editor, 0);
    colPress(editor, 2, true);
    expect(touchedCols(editor.view.state), '⇧ extends').toMatchObject({ first: 0, last: 2 });
    colPress(editor, 1);
    expect(touchedCols(editor.view.state), 'the click takes column 1 alone').toMatchObject({
      first: 1,
      last: 1,
      rectangle: true,
    });
    colPress(editor, 0, true);
    expect(touchedCols(editor.view.state), '⇧ extends from it').toMatchObject({
      first: 0,
      last: 1,
    });
    // A drag that starts on column 0, inside the selection, takes columns 0 and 1 after column 2.
    colPress(editor, 0, false, LEFT + 3 * 200 - 10);
    expect(header(editor)).toEqual(['c', 'a', 'b']);
    expect(touchedCols(editor.view.state), 'the moved columns stay selected').toMatchObject({
      first: 1,
      last: 2,
    });
  });
});

describe('whole rows through the grip when the last selected row is shorter (#455)', () => {
  const SHORT = `Intro.\n\n| a | b | c |\n| - | - | - |\n| 11 | 12 | 13 |\n| 21 |\n| 31 | 32 | 33 |\n\nAfter.\n`;
  it('keeps moved rows selected whole when the last of them is shorter (rowsSelected)', () => {
    const editor = mount(SHORT);
    move(editor, LEFT + 50, rowY(1));
    mouse(grip(editor)!, 'mousedown', { clientX: 60, clientY: rowY(1), button: 0 });
    mouse(window, 'mouseup', { clientX: 60, clientY: rowY(1) });
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'mousedown', {
      clientX: 60,
      clientY: rowY(2),
      button: 0,
      shiftKey: true,
    });
    mouse(window, 'mouseup', { clientX: 60, clientY: rowY(2) });
    // Rows 1 and 2 move down one place, after the row 31: they stay selected as whole rows.
    expect(moveRows(editor.view, false)).toBe(true);
    const rect = rectOf(editor.view.state);
    expect(rect?.rows).toEqual([2, 3]);
    expect(rect?.cols, 'all three columns').toEqual([0, 2]);
    expect(rect && wholeRect(rect)).toBe('row');
  });

  for (const tracking of [false, true]) {
    it(`selects the rows whole, and ⌫⌫ deletes them, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = mount(SHORT, tracking);
      // The grip over row 1, then ⇧ over row 2 (the short one): a click and its release each.
      move(editor, LEFT + 50, rowY(1));
      mouse(grip(editor)!, 'mousedown', { clientX: 60, clientY: rowY(1), button: 0 });
      mouse(window, 'mouseup', { clientX: 60, clientY: rowY(1) });
      move(editor, LEFT + 50, rowY(2));
      mouse(grip(editor)!, 'mousedown', {
        clientX: 60,
        clientY: rowY(2),
        button: 0,
        shiftKey: true,
      });
      mouse(window, 'mouseup', { clientX: 60, clientY: rowY(2) });
      const rect = rectOf(editor.view.state);
      expect(rect?.rows, 'rows 1 and 2').toEqual([1, 2]);
      expect(rect?.cols, 'all three columns').toEqual([0, 2]);
      expect(rect && wholeRect(rect), 'whole rows').toBe('row');
      // ⌫ clears the cells, ⌫ again deletes the rows.
      const back = () =>
        runScopeHandlers(
          editor.view,
          new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }),
          'editor',
        );
      expect(back()).toBe(true);
      expect(back()).toBe(true);
      const doc = editor.getDoc();
      if (tracking) {
        // The rows are tracked deletions, not gone: their text stays in the file for the decision.
        expect(editor.getParsed().marks.some((mark) => mark.kind === 'del')).toBe(true);
      } else {
        expect(doc).not.toContain('| 11 |');
        expect(doc).not.toContain('| 21 |');
      }
      expect(doc).toContain('| 31 | 32 | 33 |');
    });
  }
});

describe('the widgets share the look of the app (#672)', () => {
  it('draws every handle as a hairline: no shadow, no color of its own, the theme’s tokens (#1893)', async () => {
    const { GRIPS_STYLE } = await import('./grips.ts');
    expect(GRIPS_STYLE).not.toContain('--rl-page');
    // No handle, + or strip has a shadow or a color written out: in the dark look a white slab was
    // brighter than the text.
    const rules = GRIPS_STYLE.replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .filter((rule) =>
        /\.rl-(grip|col-grip|table-select|plus|col-plus|edge-add)(?![\w-])/.test(rule),
      );
    expect(rules.length).toBeGreaterThan(8);
    for (const rule of rules) {
      expect(rule, rule).not.toMatch(/box-shadow/);
      expect(rule, rule).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    }
    expect(GRIPS_STYLE).toMatch(/\.rl-plus, \.rl-col-plus \{\s*cursor: pointer;/);
    expect(GRIPS_STYLE).toMatch(/\.rl-edge-add \{\s*cursor: pointer;/);
    // Every + is a button to read, so its glyph keeps 4.5:1: the secondary ink, never --rl-ink-3.
    for (const name of ['.rl-plus, .rl-col-plus {', '.rl-edge-add {']) {
      // The rule that draws it, not the one that places it.
      const at = GRIPS_STYLE.indexOf(`${name}\n  cursor: pointer;`);
      const rule = GRIPS_STYLE.slice(at, GRIPS_STYLE.indexOf('}', at));
      expect(at, name).toBeGreaterThan(-1);
      expect(rule, name).toMatch(/[\s;]color: var\(--rl-ink-2\)/);
    }
  });

  it('draws the pills and the table’s handle alike: the card’s ground and one line of the ink’s gray', async () => {
    const { GRIPS_STYLE } = await import('./grips.ts');
    const rest = /border: 1px solid var\(--rl-ink-3\)[^}]*background: var\(--rl-card\)/;
    const pill = /\.rl-grip::before, \.rl-col-grip::before \{([^}]*)\}/.exec(GRIPS_STYLE)?.[1];
    const select = /\.rl-table-select::before \{([^}]*)\}/.exec(GRIPS_STYLE)?.[1];
    expect(pill, 'the pill').toMatch(rest);
    expect(select, 'the table’s handle').toMatch(rest);
    // Under the pointer both take the pressed ground and a darker line; pressed, they fill with it.
    for (const name of ['.rl-grip:hover::before', '.rl-table-select:hover::before']) {
      const rule = new RegExp(`${name.replace(/[.:]/g, '\\$&')}[^{]*\\{([^}]*)\\}`).exec(
        GRIPS_STYLE,
      )?.[1];
      expect(rule, name).toMatch(
        /background: var\(--rl-pressed\); border-color: var\(--rl-ink-2\)/,
      );
    }
    for (const name of ['.rl-grip:active::before', '.rl-table-select:active::before']) {
      const rule = new RegExp(`${name.replace(/[.:]/g, '\\$&')}[^{]*\\{([^}]*)\\}`).exec(
        GRIPS_STYLE,
      )?.[1];
      expect(rule, name).toMatch(/background: var\(--rl-ink-2\)/);
    }
  });

  it('keeps the grips one size under the pointer (#1369)', async () => {
    const { GRIPS_STYLE } = await import('./grips.ts');
    expect(GRIPS_STYLE).not.toMatch(/\.rl-(col-)?grip::before[^{]*\{[^}]*transition/);
    const hover = [...GRIPS_STYLE.matchAll(/\.rl-grip:hover::before[^{]*\{([^}]*)\}/g)].map(
      (match) => match[1],
    );
    expect(hover).toHaveLength(1);
    expect(hover[0]).not.toMatch(/width|height/);
  });
});

describe('where a table ends with its caption (#1271)', () => {
  const end = (doc: string, table: string) => captionEnd(EditorState.create({ doc }), table.length);
  it('takes a Pandoc or Quarto caption paragraph that follows, after blank lines or none', () => {
    const table = '| A |\n| - |\n| 1 |';
    expect(end(`${table}\n\n: Caption {#tbl-x}\n\nAfter.`, table)).toBe(
      `${table}\n\n: Caption {#tbl-x}`.length,
    );
    expect(end(`${table}\n: Caption\nmore of it\n\nAfter.`, table)).toBe(
      `${table}\n: Caption\nmore of it`.length,
    );
    expect(end(`${table}\n\n\n: Caption`, table)).toBe(`${table}\n\n\n: Caption`.length);
  });
  it('is the table’s own end where no caption follows', () => {
    const table = '| A |\n| - |\n| 1 |';
    expect(end(table, table)).toBe(table.length);
    expect(end(`${table}\n\nAfter: not a caption.`, table)).toBe(table.length);
    expect(end(`${table}\n\n:not a caption`, table)).toBe(table.length);
  });
});

describe('a right-click on the corner widget and the + strips (#1575)', () => {
  const q = (editor: Editor, selector: string) =>
    editor.view.dom.querySelector<HTMLElement>(selector);
  /** What the app is offered; it takes every offer, as the desktop's does by drawing the menu. */
  const listen = () => {
    const offers: ContextMenuOffer[] = [];
    const stop = new AbortController();
    document.addEventListener(
      CONTEXT_MENU_EVENT,
      (offer) => {
        offers.push((offer as CustomEvent<ContextMenuOffer>).detail);
        offer.preventDefault();
      },
      { signal: stop.signal },
    );
    return { offers, stop: () => stop.abort() };
  };
  const rightClick = (target: Element) => {
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 90,
      clientY: 90,
      button: 2,
    });
    target.dispatchEvent(event);
    return event;
  };
  const labels = (offer: ContextMenuOffer | undefined) =>
    offer?.entries.map((entry) => (entry === 'divider' ? entry : entry.label));
  const run = (offer: ContextMenuOffer | undefined, label: string) => {
    const row = offer?.entries.find((entry) => entry !== 'divider' && entry.label === label);
    if (!row || row === 'divider') throw new Error(`no ${label} row`);
    row.run();
  };

  it('selects the whole table and offers the table’s menu, where the system’s showed Writing Tools', () => {
    const editor = mount();
    const { offers, stop } = listen();
    move(editor, LEFT + 100, TOP + 60);
    const event = rightClick(q(editor, '.rl-table-select')!);
    stop();
    expect(event.defaultPrevented, 'the system’s menu does not show').toBe(true);
    expect(labels(offers[0])).toEqual(['Clear Contents', 'Delete Table']);
    expect([offers[0]?.x, offers[0]?.y]).toEqual([90, 90]);
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 0, last: 3, rectangle: true });
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 0, last: 1 });
  });

  it('runs Delete Table and Clear Contents on the whole table', () => {
    const editor = mount();
    const { offers, stop } = listen();
    move(editor, LEFT + 100, TOP + 60);
    rightClick(q(editor, '.rl-table-select')!);
    run(offers[0], 'Clear Contents');
    // Every cell is emptied, the header's too, and the table stays.
    expect(editor.getDoc()).not.toMatch(/\| (a|b|11|12|21|22|31|32) /);
    expect(editor.getDoc()).toContain('| - | - |');
    move(editor, LEFT + 100, TOP + 60);
    rightClick(q(editor, '.rl-table-select')!);
    stop();
    run(offers[1], 'Delete Table');
    expect(editor.getDoc()).not.toContain('| - | - |');
    expect(editor.getDoc()).toContain('Intro.');
  });

  it('offers nothing from the + strips, whose click is their whole action', () => {
    const editor = mount();
    const { offers, stop } = listen();
    move(editor, LEFT + 300, TOP + 160 - 10);
    const strip = q(editor, '.rl-edge-col');
    expect(strip).not.toBeNull();
    const event = rightClick(strip!);
    stop();
    expect(offers).toEqual([]);
    expect(event.defaultPrevented, 'the app answers it, with no menu').toBe(false);
  });
});

describe('a right-click on a handle opens the Table menu where a toolbar answers (#1883)', () => {
  const colX = (n: number) => LEFT + n * 200 + 100;
  const colGrip = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-col-grip');
  /** A toolbar, as the desktop's answers: it takes every request for the Table menu. */
  const answer = (editor: Editor) => {
    const asked: ObjectMenuRequest[] = [];
    const offers: ContextMenuOffer[] = [];
    const stop = new AbortController();
    editor.view.dom.addEventListener(
      OBJECT_MENU_EVENT,
      (event) => {
        asked.push((event as CustomEvent<ObjectMenuRequest>).detail);
        event.preventDefault();
      },
      { signal: stop.signal },
    );
    document.addEventListener(
      CONTEXT_MENU_EVENT,
      (offer) => offers.push((offer as CustomEvent<ContextMenuOffer>).detail),
      { signal: stop.signal },
    );
    return { asked, offers, stop: () => stop.abort() };
  };
  const ownMenu = (editor: Editor) => editor.view.dom.querySelector('.rl-grip-menu');

  it('for a row’s handle, with its row selected, and no menu of the handle’s own', () => {
    const editor = mount();
    const { asked, stop } = answer(editor);
    move(editor, LEFT + 50, rowY(2));
    mouse(grip(editor)!, 'contextmenu', { clientX: 60, clientY: rowY(2) });
    stop();
    expect(asked).toEqual([{ menu: 'table', x: 60, y: rowY(2) }]);
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 2, last: 2, rectangle: true });
    expect(ownMenu(editor)).toBeNull();
  });

  it('for a column’s handle, with its column selected', () => {
    const editor = mount();
    const { asked, stop } = answer(editor);
    move(editor, colX(1), TOP - 10);
    mouse(colGrip(editor)!, 'contextmenu', { clientX: colX(1), clientY: TOP - 10 });
    stop();
    expect(asked.map((a) => a.menu)).toEqual(['table']);
    expect(touchedCols(editor.view.state)).toMatchObject({ first: 1, last: 1, rectangle: true });
    expect(ownMenu(editor)).toBeNull();
  });

  it('for the corner, with the whole table selected, and nothing offered to the app', () => {
    const editor = mount();
    const { asked, offers, stop } = answer(editor);
    move(editor, LEFT + 100, TOP + 60);
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 90,
      clientY: 90,
      button: 2,
    });
    editor.view.dom.querySelector('.rl-table-select')!.dispatchEvent(event);
    stop();
    expect(event.defaultPrevented).toBe(true);
    expect(asked).toEqual([{ menu: 'table', x: 90, y: 90 }]);
    expect(offers).toEqual([]);
    expect(touchedRows(editor.view.state)).toMatchObject({ first: 0, last: 3, rectangle: true });
  });
});
