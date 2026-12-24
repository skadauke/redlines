// The line the view holds still while it is scrolled (#1972).
//
// While the person scrolls, CodeMirror measures what it drew and corrects the heights of the lines
// it had only counted, and keeps one line, the anchor, where it was on the screen. It takes for the
// anchor the line at the top of the window. Scrolled fast toward the top (a fling), the line there
// was never drawn: its own height is a count, and the lines the person sees under it, drawn in the
// frame before, move with every correction of it. The text went further than the wheel turned.
//
// CodeMirror takes the first drawn line instead only where it is near the window's top (200 px). The
// anchor is taken here from the lines drawn in the frame before wherever one is in the window: what
// the person sees is what stays still.

import type { EditorView } from '@codemirror/view';

/** A line block, as CodeMirror's view state gives it. */
interface Block {
  from: number;
  top: number;
}

/** The parts of CodeMirror's view state this reads. */
interface ViewState {
  viewport: { from: number };
  viewportLines: readonly Block[];
  visibleTop: number;
  visibleBottom: number;
  lineBlockAtHeight(height: number): Block;
  scrollAnchorAt: ((this: ViewState, scrollOffset: number) => Block) & { [DRAWN]?: true };
}

const DRAWN = Symbol('redlines.drawnScrollAnchor');

/**
 * Makes CodeMirror hold still a line it drew in the frame before, for `view` and every view after it.
 * False when its internals aren't what this knows, and its own anchor stays.
 */
export function drawnScrollAnchor(view: EditorView): boolean {
  const state = (view as unknown as { viewState?: ViewState }).viewState;
  if (
    !state ||
    typeof state.scrollAnchorAt !== 'function' ||
    // (The one argument, the scroll offset, that the patch passes on.)
    state.scrollAnchorAt.length !== 1 ||
    typeof state.lineBlockAtHeight !== 'function' ||
    !Array.isArray(state.viewportLines)
  ) {
    return false;
  }
  const shared = Object.getPrototypeOf(state) as ViewState;
  if (shared.scrollAnchorAt[DRAWN]) return true;
  const own = shared.scrollAnchorAt;
  const drawn = function (this: ViewState, scrollOffset: number): Block {
    const top = this.lineBlockAtHeight(scrollOffset + 8);
    if (top.from >= this.viewport.from) return top;
    // The window's top was not drawn: the first line that was, where it is in the window.
    const first = this.viewportLines[0];
    const height = this.visibleBottom - this.visibleTop;
    if (first && height > 0 && first.top < scrollOffset + height) return first;
    return own.call(this, scrollOffset);
  };
  shared.scrollAnchorAt = Object.assign(drawn, { [DRAWN]: true as const });
  return true;
}
