// @vitest-environment happy-dom
// The line held still while the view scrolls is one drawn in the frame before (#1972). happy-dom
// has no layout, so the view state's blocks stand in for it here; the journey
// `scroll-steady.spec.ts` flings the long document through real layout.
//
// The patch wraps an internal of CodeMirror's, `ViewState.prototype.scrollAnchorAt`, at the version
// the lockfile pins. Where an update of `@codemirror/view` renames it, or changes what it takes (one
// argument, the scroll offset) or what the patch reads beside it (`lineBlockAtHeight`,
// `viewportLines`), the patch leaves CodeMirror's own anchor, and the first test here fails.
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { drawnScrollAnchor } from './scroll-anchor.ts';

interface Block {
  from: number;
  top: number;
}

interface ViewState {
  viewport: { from: number };
  viewportLines: Block[];
  visibleTop: number;
  visibleBottom: number;
  lineBlockAtHeight(height: number): Block;
  scrollAnchorAt(scrollOffset: number): Block;
}

const views: EditorView[] = [];

function view(): { view: EditorView; state: ViewState } {
  const made = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: 'line\n'.repeat(100) }),
  });
  views.push(made);
  return { view: made, state: (made as unknown as { viewState: ViewState }).viewState };
}

/** The view state as it stands after a fling: the first drawn line `drawnTop` px down the page. */
function flung(state: ViewState, drawnTop: number, window = 600): void {
  const undrawn = { from: 10, top: 1000 };
  const drawn = { from: 200, top: drawnTop };
  Object.defineProperties(state, {
    viewport: { value: { from: 200 }, configurable: true },
    viewportLines: { value: [drawn], configurable: true },
    visibleTop: { value: 1000, configurable: true },
    visibleBottom: { value: 1000 + window, configurable: true },
    lineBlockAtHeight: { value: () => undrawn, configurable: true },
  });
}

afterEach(() => {
  for (const made of views.splice(0)) made.destroy();
});

describe('the line held still while the view scrolls', () => {
  it('finds in CodeMirror’s view state the function it wraps, and patches it', () => {
    const { view: made, state } = view();
    expect(typeof state.scrollAnchorAt).toBe('function');
    expect(state.scrollAnchorAt.length).toBe(1);
    expect(drawnScrollAnchor(made)).toBe(true);
  });

  it('is the first drawn line, wherever it is in the window', () => {
    const { view: made, state } = view();
    expect(drawnScrollAnchor(made)).toBe(true);
    // CodeMirror's own anchor is the drawn line only within 200 px of the window's top.
    flung(state, 1450);
    expect(state.scrollAnchorAt(1000)).toEqual({ from: 200, top: 1450 });
  });

  it('is the line at the top where that line was drawn', () => {
    const { view: made, state } = view();
    drawnScrollAnchor(made);
    const top = { from: 300, top: 1000 };
    Object.defineProperties(state, {
      viewport: { value: { from: 200 }, configurable: true },
      lineBlockAtHeight: { value: () => top, configurable: true },
    });
    expect(state.scrollAnchorAt(1000)).toBe(top);
  });

  it('is CodeMirror’s own where no drawn line is in the window', () => {
    const { view: made, state } = view();
    drawnScrollAnchor(made);
    flung(state, 2400);
    // CodeMirror's anchor: the drawn line is more than 200 px below the top, the top's line.
    expect(state.scrollAnchorAt(1000)).toEqual({ from: 10, top: 1000 });
  });

  it('is patched once for every view', () => {
    const { view: first } = view();
    const { view: second, state } = view();
    expect(drawnScrollAnchor(first)).toBe(true);
    // (Read as a value: the method is compared, never called.)
    const patched: unknown = Reflect.get(state, 'scrollAnchorAt');
    expect(drawnScrollAnchor(second)).toBe(true);
    expect(Reflect.get(state, 'scrollAnchorAt')).toBe(patched);
  });

  it('leaves a view state it doesn’t know as it is', () => {
    const { view: made, state } = view();
    Object.defineProperty(state, 'scrollAnchorAt', { value: undefined, configurable: true });
    expect(drawnScrollAnchor(made)).toBe(false);
  });
});
