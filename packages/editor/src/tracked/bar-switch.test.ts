// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from '../index.ts';
import { barMeasure, type BarMeasure, hotBar } from './bar-layer.ts';
import {
  type BarGeometry,
  barClickHandlers,
  barSwitch,
  lookedAt,
  switchLookAt,
} from './bar-switch.ts';
import { viewModeField } from './field.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const doc =
  'Alpha.\nBeta <!--ins b2b2-->two<!--/b2b2--> three.\nGamma.\n\n<!-- redlines\nversion: 1\nmarks:\n  b2b2: {by: ada, at: 2026-10-31T09:30Z}\n-->\n';

/**
 * A layout for happy-dom, which has none: lines 20 px high in Simple and 30 in Redlines, 100 px
 * from the left, in a scroller whose `scrollTop` is a plain number.
 */
const LEFT = 100;
const heightIn = (view: EditorView) => (view.state.field(viewModeField) === 'redlines' ? 30 : 20);
const layout: BarGeometry = {
  locate(view, x, y) {
    const h = heightIn(view);
    const n = Math.floor((y + view.scrollDOM.scrollTop) / h) + 1;
    if (n < 1 || n > view.state.doc.lines) return null;
    const line = view.state.doc.line(n);
    const node = view.domAtPos(line.from).node;
    const element = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line');
    if (!element) return null;
    const top = (n - 1) * h - view.scrollDOM.scrollTop;
    return { element, pos: line.from, from: line.from, rect: { left: LEFT, top, bottom: top + h } };
  },
  lineTop: (view, pos) =>
    (view.state.doc.lineAt(pos).number - 1) * heightIn(view) - view.scrollDOM.scrollTop,
};

function load(options: Partial<EditorOptions> = {}) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    extensions: [barSwitch({ geometry: layout })],
    ...options,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  return editor;
}

/** The bar of the second line: 24 px left of the line, and its target 12 px each side of that. */
const ON_BAR = { x: LEFT - 23, y: 35 };
const mouse = (type: string, at: { x: number; y: number }, init: MouseEventInit = {}) =>
  new MouseEvent(type, {
    clientX: at.x,
    clientY: at.y,
    button: 0,
    bubbles: true,
    cancelable: true,
    detail: 1,
    ...init,
  });
/** A press and release; returns whether the press was taken (its default prevented). */
function click(editor: Editor, at = ON_BAR, init: MouseEventInit = {}, moveTo = at): boolean {
  const down = mouse('mousedown', at, init);
  editor.view.scrollDOM.dispatchEvent(down);
  document.dispatchEvent(mouse('mouseup', moveTo, init));
  return down.defaultPrevented;
}
const viewOf = (editor: Editor) => editor.getUiState().view;

describe('the click on a change bar', () => {
  it("switches Simple to Redlines and back on a click on a bar's target", () => {
    const editor = load({ view: 'simple' });
    expect(click(editor)).toBe(true);
    expect(viewOf(editor)).toBe('redlines');
    expect(editor.getUiState().markupView).toBe('redlines');
    click(editor);
    expect(viewOf(editor)).toBe('simple');
    expect(editor.getUiState().markupView).toBe('simple');
    // The edge of the target, and a little beyond it.
    click(editor, { x: LEFT - 23 + 12, y: 35 });
    expect(viewOf(editor)).toBe('redlines');
    click(editor, { x: LEFT - 23 + 14, y: 35 });
    expect(viewOf(editor)).toBe('redlines');
  });

  it('keeps the line under the pointer where it was', async () => {
    const editor = load({ view: 'simple' });
    const { scrollDOM } = editor.view;
    scrollDOM.scrollTop = 7;
    const line = editor.view.state.doc.line(2).from;
    const before = layout.lineTop(editor.view, line);
    click(editor, { x: ON_BAR.x, y: before + 5 });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // Lines above grew 10 px each; the scroller moved so that the line stayed.
    expect(layout.lineTop(editor.view, line)).toBeCloseTo(before, 0);
    expect(scrollDOM.scrollTop).toBe(17);
  });

  it('switches the looks for a command as for a click, keeping the line it is given where it was (#330)', async () => {
    const editor = load({ view: 'simple' });
    const { scrollDOM } = editor.view;
    scrollDOM.scrollTop = 7;
    const line = editor.view.state.doc.line(2).from;
    const before = layout.lineTop(editor.view, line);
    switchLookAt(editor.view, line, layout);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(viewOf(editor)).toBe('redlines');
    expect(editor.getUiState().markupView).toBe('redlines');
    expect(layout.lineTop(editor.view, line)).toBeCloseTo(before, 0);
    expect(scrollDOM.scrollTop).toBe(17);
    // And back, the line where it was again.
    switchLookAt(editor.view, line, layout);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(viewOf(editor)).toBe('simple');
    expect(layout.lineTop(editor.view, line)).toBeCloseTo(before, 0);
    expect(scrollDOM.scrollTop).toBe(7);
  });

  describe('a line that moves after the switch (#415)', () => {
    /** The layout, with `moved` px added to every line's top once the test says CodeMirror re-estimated. */
    function late() {
      const state = { moved: 0 };
      const geometry: BarGeometry = {
        ...layout,
        lineTop: (view, pos) => layout.lineTop(view, pos) + state.moved,
      };
      return { state, geometry };
    }
    const frames = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it('puts the line back when the lines above it are estimated again a moment later', async () => {
      const editor = load({ view: 'simple' });
      const { scrollDOM } = editor.view;
      const { state, geometry } = late();
      const line = editor.view.state.doc.line(2).from;
      const before = geometry.lineTop(editor.view, line);
      switchLookAt(editor.view, line, geometry);
      await frames(50);
      expect(geometry.lineTop(editor.view, line)).toBeCloseTo(before, 0);
      // The correction that came after the two passes: the line is 300 px lower.
      state.moved = 300;
      await frames(100);
      expect(geometry.lineTop(editor.view, line)).toBeCloseTo(before, 0);
      expect(scrollDOM.scrollTop).toBe(10 + 300);
    });

    it.each(['touchstart', 'pointerdown', 'keydown'])('lets go at a %s', async (type) => {
      const editor = load({ view: 'simple' });
      const { scrollDOM } = editor.view;
      const { state, geometry } = late();
      const line = editor.view.state.doc.line(2).from;
      switchLookAt(editor.view, line, geometry);
      await frames(50);
      scrollDOM.dispatchEvent(new Event(type, { bubbles: true }));
      const there = scrollDOM.scrollTop;
      state.moved = 300;
      await frames(100);
      expect(scrollDOM.scrollTop).toBe(there);
    });

    it('lets go when the person scrolls, and after its time', async () => {
      const editor = load({ view: 'simple' });
      const { scrollDOM } = editor.view;
      const { state, geometry } = late();
      const line = editor.view.state.doc.line(2).from;
      switchLookAt(editor.view, line, geometry);
      await frames(50);
      scrollDOM.dispatchEvent(new Event('wheel', { bubbles: true }));
      const there = scrollDOM.scrollTop;
      state.moved = 300;
      await frames(100);
      expect(scrollDOM.scrollTop).toBe(there);
      // And it does not keep holding for good.
      switchLookAt(editor.view, line, geometry);
      await frames(900);
      const settled = scrollDOM.scrollTop;
      state.moved = 500;
      await frames(100);
      expect(scrollDOM.scrollTop).toBe(settled);
    });
  });

  describe('what a switch with no pointer keeps in place (#330)', () => {
    const rect = (top: number, bottom: number) => ({
      top,
      bottom,
      left: 0,
      right: 600,
      width: 600,
      height: bottom - top,
      x: 0,
      y: top,
      toJSON: () => ({}),
    });
    /** An editor whose scroller shows 0 to 100 px, under `inset` px of title bar, and a caret in its second line. */
    function looking(inset = 0) {
      const editor = load({
        view: 'simple',
        extensions: [
          barSwitch({ geometry: layout }),
          EditorView.scrollMargins.of(() => ({ top: inset })),
        ],
      });
      const { view } = editor;
      const second = view.state.doc.line(2).from;
      view.dispatch({ selection: { anchor: second + 3 } });
      vi.spyOn(view.scrollDOM, 'getBoundingClientRect').mockReturnValue(rect(0, 100));
      const caretAt = (top: number | null) =>
        vi
          .spyOn(view, 'coordsAtPos')
          .mockReturnValue(top === null ? null : { left: 0, right: 5, top, bottom: top + 20 });
      const topLine = vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue({ from: 7 } as never);
      return { editor, view, second, caretAt, topLine };
    }

    it('is the caret’s own row, not its line, while the caret is wholly on the screen', () => {
      const { view, second, caretAt } = looking();
      caretAt(40);
      expect(lookedAt(view)).toEqual({ pos: second + 3, row: true });
    });

    it('is the line at the top of the screen when the caret is below, above or partly off it, or has no place', () => {
      const { view, caretAt, topLine } = looking();
      for (const top of [300, -50, 90, null]) {
        caretAt(top);
        expect(lookedAt(view), String(top)).toEqual({ pos: 7, row: false });
      }
      expect(topLine).toHaveBeenCalledTimes(4);
    });

    it('does not count a caret under the title bar, nor the part of the screen it covers', () => {
      // The bar floats over the top 52 px of the scroller: a caret at 30 is under it, and the top
      // of what is shown is the first line below it.
      const { view, caretAt, topLine } = looking(52);
      caretAt(30);
      expect(lookedAt(view)).toEqual({ pos: 7, row: false });
      expect(topLine).toHaveBeenLastCalledWith(52);
      caretAt(60);
      expect(lookedAt(view).row).toBe(true);
    });

    it('keeps the caret’s row where it was, not the top of its line', async () => {
      // The caret's row is 100 px down in Simple and 160 in Redlines, the lines above it having
      // grown: the page scrolls 60 px, as the row's own coordinates say.
      const { editor, view, second } = looking();
      view.scrollDOM.scrollTop = 7;
      vi.spyOn(view, 'coordsAtPos').mockImplementation(() => {
        // Where the row is on the screen: its place in the page, less how far the page is scrolled.
        const top = (viewOf(editor) === 'simple' ? 100 : 160) - (view.scrollDOM.scrollTop - 7);
        return { left: 0, right: 5, top, bottom: top + 20 };
      });
      switchLookAt(view, second + 3, layout, undefined, true);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(viewOf(editor)).toBe('redlines');
      expect(view.scrollDOM.scrollTop).toBe(67);
    });
  });

  it('switches nothing in Clean or Plain', () => {
    for (const view of ['clean', 'raw'] as const) {
      const editor = load({ view });
      switchLookAt(editor.view, 0, layout);
      expect(viewOf(editor)).toBe(view);
    }
  });

  it('moves no selection, caret or focus', () => {
    for (const focused of [true, false]) {
      const editor = load({ view: 'simple' });
      const { view } = editor;
      const edge = view.state.doc.line(2).from;
      view.dispatch({ selection: EditorSelection.range(edge, edge + 4) });
      if (focused) view.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
      const [selection, hadFocus, active] = [
        view.state.selection,
        view.hasFocus,
        document.activeElement,
      ];
      click(editor);
      expect(view.state.selection.eq(selection)).toBe(true);
      expect(view.hasFocus).toBe(hadFocus);
      expect(document.activeElement).toBe(active);
      expect(viewOf(editor)).toBe('redlines');
    }
  });

  it('does nothing for a press that moves 5 px, and for a press in Clean or Plain', () => {
    const editor = load({ view: 'simple' });
    click(editor, ON_BAR, {}, { x: ON_BAR.x + 5, y: ON_BAR.y });
    expect(viewOf(editor)).toBe('simple');
    for (const view of ['clean', 'raw'] as const) {
      editor.setViewMode(view);
      expect(click(editor)).toBe(false);
      expect(viewOf(editor)).toBe(view);
    }
  });

  it('leaves a press with a modifier, and a press beside a line with no bar, to the editor', () => {
    const editor = load({ view: 'simple' });
    for (const init of [
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
      { ctrlKey: true },
    ]) {
      expect(click(editor, ON_BAR, init)).toBe(false);
    }
    expect(click(editor, { x: LEFT - 23, y: 5 })).toBe(false);
    expect(click(editor, { x: LEFT + 40, y: 35 })).toBe(false);
    expect(viewOf(editor)).toBe('simple');
  });

  it('switches once on a double-click', () => {
    const editor = load({ view: 'simple' });
    click(editor);
    const second = click(editor, ON_BAR, { detail: 2 });
    expect(second).toBe(true);
    expect(viewOf(editor)).toBe('redlines');
  });

  it('asks the handlers first, and switches only when none handles it', () => {
    const asked: number[] = [];
    const editor = load({
      view: 'simple',
      extensions: [
        barSwitch({ geometry: layout }),
        barClickHandlers.of((_view, pos) => (asked.push(pos), false)),
        barClickHandlers.of((_view, pos) => (asked.push(pos), asked.length < 3)),
      ],
    });
    click(editor);
    expect(viewOf(editor)).toBe('simple');
    expect(asked).toEqual([7, 7]);
    click(editor);
    expect(viewOf(editor)).toBe('redlines');
  });

  it('makes the bar under the pointer wider, with a hand, and takes both away on leave', () => {
    const editor = load({ view: 'simple' });
    const { scrollDOM } = editor.view;
    const hot = () => editor.view.state.field(hotBar)?.from ?? null;
    const line2 = editor.view.state.doc.line(2).from;
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    expect(hot()).toBe(line2);
    expect(scrollDOM.style.cursor).toBe('pointer');
    scrollDOM.dispatchEvent(mouse('mouseleave', ON_BAR));
    expect(hot()).toBeNull();
    expect(scrollDOM.style.cursor).toBe('');

    editor.setViewMode('redlines');
    scrollDOM.dispatchEvent(mouse('mousemove', { x: ON_BAR.x, y: 35 }));
    expect(hot()).toBe(line2);
    // A move off the target.
    scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT + 50, y: 35 }));
    expect(hot()).toBeNull();
  });

  it('marks the whole editor while the pointer is over any bar, so that every bar is wider and the hand shows (#501)', () => {
    const editor = load({ view: 'simple' });
    const { scrollDOM, dom } = editor.view;
    const marked = () => dom.classList.contains('rl-bars-hot');
    expect(marked()).toBe(false);
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    expect(marked()).toBe(true);
    // Off the target, and out of the editor, the bars are as they were.
    scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT + 50, y: 35 }));
    expect(marked()).toBe(false);
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    scrollDOM.dispatchEvent(mouse('mouseleave', ON_BAR));
    expect(marked()).toBe(false);
    // A press on the bar takes it away.
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    scrollDOM.dispatchEvent(mouse('mousedown', ON_BAR));
    expect(marked()).toBe(false);
    // (Its release is the click, which switches the look.)
    document.dispatchEvent(mouse('mouseup', ON_BAR));
    editor.setViewMode('simple');
    scrollDOM.scrollTop = 0;
    // A switch of the look takes it away, and so does the text's changing.
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    expect(marked()).toBe(true);
    editor.setViewMode('redlines');
    expect(marked()).toBe(false);
    editor.setViewMode('simple');
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    expect(marked()).toBe(true);
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, annotations: [] });
    expect(marked(), 'an edit').toBe(false);
    // A drag from elsewhere that crosses the margin is no hover.
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR, { buttons: 1 }));
    expect(marked()).toBe(false);
    // In Clean there is no bar to be over.
    editor.setViewMode('clean');
    scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    expect(marked()).toBe(false);
  });

  it('shows no hint, however long the pointer rests on a bar', async () => {
    const editor = load({ view: 'simple' });
    editor.view.scrollDOM.dispatchEvent(mouse('mousemove', ON_BAR));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(document.querySelector('.rl-bar-hint')).toBeNull();
    expect(document.querySelector('.cm-tooltip')).toBeNull();
  });

  it('keeps the line when only the switch makes an ancestor scroll', () => {
    // A document that fits in Simple: nothing scrolls. Redlines is taller, and the element around
    // the editor then scrolls, so that is the one to move, chosen after the switch.
    const around = document.createElement('div');
    around.style.overflowY = 'auto';
    document.body.append(around);
    const parent = document.createElement('div');
    around.append(parent);
    const geometry: BarGeometry = {
      locate: (view, x, y) => layout.locate(view, x, y),
      lineTop: (view, pos) =>
        (view.state.doc.lineAt(pos).number - 1) * heightIn(view) - around.scrollTop,
    };
    const editor = createEditor(parent, {
      doc,
      author: ada,
      view: 'simple',
      extensions: [barSwitch({ geometry })],
    });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    open.push(editor);
    Object.defineProperty(around, 'clientHeight', { configurable: true, get: () => 100 });
    Object.defineProperty(around, 'scrollHeight', {
      configurable: true,
      get: () => (viewOf(editor) === 'redlines' ? 400 : 100),
    });
    click(editor);
    expect(viewOf(editor)).toBe('redlines');
    // Line 2 sat 20 px down in Simple and is 30 px down in Redlines: the page scrolls 10 px.
    expect(around.scrollTop).toBe(10);
    expect(editor.view.scrollDOM.scrollTop).toBe(0);
  });
  describe('the bar of a paragraph that wraps over three screen lines, the second holding a change', () => {
    const para = 'One two three four five six seven eight nine ten eleven twelve ';
    const wrapped = `${para}<!--ins b2b2-->thirteen<!--/b2b2--> fourteen fifteen sixteen.\n\n<!-- redlines\nversion: 1\nmarks:\n  b2b2: {by: ada, at: 2026-10-31T09:30Z}\n-->\n`;
    const idx = wrapped.indexOf('thirteen');
    const end = wrapped.indexOf('\n\n');
    const breaks = [idx - 10, idx + 20];
    /** Screen lines 24 px high from the top, the paragraph's left edge at 100. */
    const measure: BarMeasure = {
      screenLines: (_view, line) => ({
        left: LEFT,
        lines: [
          { from: line.from, to: breaks[0]!, top: 0, bottom: 24 },
          { from: breaks[0]!, to: breaks[1]!, top: 24, bottom: 48 },
          { from: breaks[1]!, to: end, top: 48, bottom: 72 },
        ],
      }),
    };

    /** The editor with its own real geometry, the layout stood in for by the measure and three stubs. */
    function loadWrapped(view: 'simple' | 'redlines' = 'simple', page: BarMeasure = measure) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: wrapped,
        author: ada,
        view,
        extensions: [barMeasure.of(page)],
      });
      forceParsing(editor.view, editor.view.state.doc.length, 5000);
      open.push(editor);
      Object.assign(editor.view.contentDOM, {
        getBoundingClientRect: () => ({ left: LEFT, right: LEFT + 600, top: 0, bottom: 72 }),
      });
      Object.assign(editor.view, {
        posAtCoords: ({ y }: { y: number }) => (y < 24 ? 0 : y < 48 ? idx : idx + 25),
      });
      return editor;
    }
    const press = (editor: Editor, y: number) => click(editor, { x: LEFT - 23, y });

    it('is a target only beside the screen line that holds the change', () => {
      for (const [y, switches] of [
        [10, false],
        [30, true],
        [47, true],
        [60, false],
      ] as const) {
        const editor = loadWrapped();
        expect(press(editor, y), `a press at ${y}`).toBe(switches);
        expect(viewOf(editor), `a press at ${y}`).toBe(switches ? 'redlines' : 'simple');
      }
    });

    it('widens only that bar when the pointer is on it', () => {
      const editor = loadWrapped();
      const { scrollDOM } = editor.view;
      scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT - 23, y: 10 }));
      expect(editor.view.state.field(hotBar)).toBeNull();
      scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT - 23, y: 30 }));
      expect(editor.view.state.field(hotBar)).toEqual({ from: breaks[0] });
      scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT - 23, y: 60 }));
      expect(editor.view.state.field(hotBar)).toBeNull();
    });

    it('measures nothing for a pointer beside a line that holds no change', () => {
      // A plain line above the paragraph: it is measured only where it holds a change, since a long
      // paragraph is costly to measure and the pointer crosses many lines.
      const plain = 'Plain line.\n\n';
      const measured: number[] = [];
      const counting: BarMeasure = {
        screenLines: (view, line) => {
          measured.push(line.from);
          return measure.screenLines(view, line);
        },
      };
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: plain + wrapped,
        author: ada,
        view: 'simple',
        extensions: [barMeasure.of(counting)],
      });
      forceParsing(editor.view, editor.view.state.doc.length, 5000);
      open.push(editor);
      Object.assign(editor.view.contentDOM, {
        getBoundingClientRect: () => ({ left: LEFT, right: LEFT + 600, top: 0, bottom: 72 }),
      });
      Object.assign(editor.view, { posAtCoords: () => 3 });
      editor.view.scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT - 23, y: 10 }));
      expect(measured).toEqual([]);
      // Beside a line that holds one it measures, to know which screen lines the bar is beside.
      Object.assign(editor.view, { posAtCoords: () => plain.length + idx });
      editor.view.scrollDOM.dispatchEvent(mouse('mousemove', { x: LEFT - 23, y: 30 }));
      expect(measured).toEqual([plain.length]);
    });

    it('tells the handlers which piece of the bar was clicked, so the one beside those screen lines', () => {
      const asked: [number, string | undefined, { from: number; to: number } | undefined][] = [];
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: wrapped,
        author: ada,
        view: 'simple',
        extensions: [
          barMeasure.of(measure),
          barClickHandlers.of((_view, pos, mark, span) => {
            asked.push([pos, mark, span]);
            return true;
          }),
        ],
      });
      forceParsing(editor.view, editor.view.state.doc.length, 5000);
      open.push(editor);
      Object.assign(editor.view.contentDOM, {
        getBoundingClientRect: () => ({ left: LEFT, right: LEFT + 600, top: 0, bottom: 72 }),
      });
      Object.assign(editor.view, { posAtCoords: () => idx });
      click(editor, { x: LEFT - 23, y: 30 });
      // The start of the line, and the part of it that the bar's piece stands beside.
      expect(asked).toEqual([[0, undefined, { from: breaks[0], to: breaks[1] }]]);
    });

    it('works the same in Redlines, where the bar is just as short', () => {
      const editor = loadWrapped('redlines');
      expect(press(editor, 10)).toBe(false);
      expect(press(editor, 30)).toBe(true);
      expect(viewOf(editor)).toBe('simple');
    });
  });

  describe('a struck block’s bar (a block deleted whole, drawn as a block)', () => {
    const BLOCK_TOP = 30;
    const struckDoc =
      'One.\n\n<!--del b2b2 Two.\\n\\n-->\n\nThree.\n\n<!-- redlines\nversion: 1\nmarks:\n  b2b2: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';
    /** Redlines draws the struck block between "One." and "Three."; Simple's lines are 20 px. */
    function loadStruck(
      handlers: ((view: EditorView, pos: number, mark?: string) => boolean)[] = [],
    ) {
      let block: Element | null = null;
      const geometry: BarGeometry = {
        locate(view, _x, y) {
          block = view.contentDOM.querySelector('.rl-struck');
          if (!block || y < BLOCK_TOP || y > BLOCK_TOP + 24) return null;
          Object.assign(block, {
            getBoundingClientRect: () => ({ left: LEFT, top: BLOCK_TOP, bottom: BLOCK_TOP + 24 }),
          });
          return {
            element: block,
            pos: view.posAtDOM(block),
            mark: (block as HTMLElement).dataset['mark'] ?? '',
            rect: { left: LEFT, top: BLOCK_TOP, bottom: BLOCK_TOP + 24 },
          };
        },
        // Simple draws "One." in 20 px and "Three." under it: where the block was drawn it is not.
        lineTop: (view, pos) =>
          (view.state.doc.lineAt(pos).number > 1 ? 20 : 0) - view.scrollDOM.scrollTop,
      };
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: struckDoc,
        author: ada,
        extensions: [barSwitch({ geometry }), ...handlers.map((h) => barClickHandlers.of(h))],
      });
      forceParsing(editor.view, editor.view.state.doc.length, 5000);
      open.push(editor);
      return editor;
    }
    const onBlock = { x: LEFT - 23, y: BLOCK_TOP + 5 };

    it('switches to Simple, and the block below takes the place the block had', () => {
      const editor = loadStruck();
      expect(editor.view.contentDOM.querySelector('.rl-struck')).not.toBeNull();
      expect(click(editor, onBlock)).toBe(true);
      expect(viewOf(editor)).toBe('simple');
      // "Three." now stands 10 px higher than the block did: the page scrolled to put it back.
      expect(editor.view.scrollDOM.scrollTop).toBe(-10);
      expect(editor.view.contentDOM.querySelector('.rl-struck')).toBeNull();
    });

    it('asks the bar handlers with the id of its change', () => {
      const asked: [number, string | undefined][] = [];
      const editor = loadStruck([
        (_view, pos, mark) => {
          asked.push([pos, mark]);
          return true;
        },
      ]);
      click(editor, onBlock);
      expect(asked).toEqual([[expect.any(Number), 'b2b2']]);
      // A handler took it: nothing switched.
      expect(viewOf(editor)).toBe('redlines');
    });
  });
});
