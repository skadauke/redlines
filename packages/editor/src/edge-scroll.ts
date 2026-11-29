// One edge scroll for every drag (#1364): a selection, a block, a table, a table's rows or columns,
// and a file from the sidebar. While the pointer is near the edge of what scrolls, or past it, the
// scroller moves on every frame, faster the farther the pointer is in, and the drag is told, so
// that its selection or its drop line follows. It stops when the pointer comes back, or the drag
// ends.
//
// What scrolls is the page, wherever it scrolls: in the app it is the page's scroller around the
// editor, not the editor's own box, which is as tall as the document. Its edges are where the page
// can be seen: inside the room a title bar floating over it keeps, or a footer (the scroller's
// scroll padding, and the editor's scroll margins).
//
// The selection a drag makes is CodeMirror's own, whose scroll runs on a timer of 50 ms, in steps
// (#1364); `selectionEdgeScroll` turns that off and scrolls with this instead.

import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

/** How far inside the visible edge the scroll starts, in px. */
export const EDGE_ZONE = 20;
/** The speed at the zone's inner edge, in px a second. */
const SPEED_BASE = 120;
/** What each px deeper into the zone, or past the edge, adds to the speed, in px a second. */
const SPEED_GAIN = 14;
/** The fastest it goes, in px a second. */
const SPEED_MOST = 6000;
/** The longest frame counted, in ms: a stalled page doesn't jump when it comes back. */
const FRAME_MOST = 50;

type Axis = 'x' | 'y';

/**
 * The speed, in px a second, for a pointer at `at` on an axis whose visible part runs from `start`
 * to `end`: negative toward the start, positive toward the end, 0 away from both edges.
 */
export function edgeSpeed(at: number, start: number, end: number): number {
  const zone = Math.min(EDGE_ZONE, Math.max(0, (end - start) / 4));
  const speed = (depth: number) => Math.min(SPEED_MOST, SPEED_BASE + SPEED_GAIN * depth);
  if (at < start + zone) return -speed(start + zone - at);
  if (at > end - zone) return speed(at - (end - zone));
  return 0;
}

const scrolls = (el: Element, axis: Axis): boolean => {
  const style = getComputedStyle(el);
  const overflow = axis === 'y' ? style.overflowY : style.overflowX;
  if (!/auto|scroll/.test(overflow)) return false;
  return axis === 'y' ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth;
};

/**
 * What scrolls the editor's document on `axis`: the nearest box around its text that scrolls, the
 * editor's own included, or the document's scrolling element; null when nothing does.
 */
export function pageScroller(view: EditorView, axis: Axis = 'y'): HTMLElement | null {
  for (let el: HTMLElement | null = view.scrollDOM; el; el = el.parentElement) {
    if (el === el.ownerDocument.body || el === el.ownerDocument.documentElement) break;
    if (scrolls(el, axis)) return el;
  }
  const root = view.dom.ownerDocument.scrollingElement;
  if (root instanceof HTMLElement) {
    const size =
      axis === 'y' ? root.scrollHeight > root.clientHeight : root.scrollWidth > root.clientWidth;
    if (size) return root;
  }
  return null;
}

/** The part of `scroller` that can be seen, in client coordinates, on `axis`. */
function visible(
  view: EditorView,
  scroller: HTMLElement,
  axis: Axis,
): { start: number; end: number } {
  const win = view.dom.ownerDocument.defaultView ?? window;
  const root = scroller === scroller.ownerDocument.scrollingElement;
  const rect = root
    ? { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight }
    : scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  const px = (value: string) => Number.parseFloat(value) || 0;
  // The editor's own margins: the room the host keeps clear above and below what it scrolls to.
  const margins = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const source of view.state.facet(EditorView.scrollMargins)) {
    const m = source(view);
    if (!m) continue;
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      margins[side] = Math.max(margins[side], m[side] ?? 0);
    }
  }
  if (axis === 'y') {
    // Without a sideways scrollbar, which takes room at the bottom.
    const bottom = root ? rect.bottom : rect.top + scroller.clientTop + scroller.clientHeight;
    return {
      start: rect.top + Math.max(px(style.scrollPaddingTop), margins.top),
      end: bottom - Math.max(px(style.scrollPaddingBottom), margins.bottom),
    };
  }
  const right = root ? rect.right : rect.left + scroller.clientLeft + scroller.clientWidth;
  return {
    start: rect.left + Math.max(px(style.scrollPaddingLeft), margins.left),
    end: right - Math.max(px(style.scrollPaddingRight), margins.right),
  };
}

export interface EdgeScrollOptions {
  /** Told after each step the scroller took, so that what the drag shows follows. */
  onScroll: () => void;
  /** The axis: up and down (the default), or sideways. */
  axis?: Axis;
  /** What scrolls; default the page around the editor (`pageScroller`). */
  scroller?: () => HTMLElement | null;
  /** Whether the drag is still going on, asked before every step: when it says no, the scroll stops. */
  alive?: () => boolean;
}

/** An edge scroll in progress: told where the pointer is, and when the drag is over. */
export interface EdgeScroll {
  /** The pointer is at `x`, `y`, in client coordinates. */
  move(x: number, y: number): void;
  /** The drag is over: the scroll stops. */
  stop(): void;
}

/**
 * Scrolls `view`'s page on every frame while the pointer is at its edge (`edgeSpeed`). Only a
 * pointer across from the scroller counts, or one out of the window: a drag still over the sidebar
 * at the window's bottom doesn't scroll the document.
 */
export function edgeScroll(view: EditorView, options: EdgeScrollOptions): EdgeScroll {
  const axis = options.axis ?? 'y';
  const win = view.dom.ownerDocument.defaultView ?? window;
  const find = options.scroller ?? (() => pageScroller(view, axis));
  let at: { x: number; y: number } | null = null;
  let frame = 0;
  let last = 0;
  // What a frame's scroll couldn't take, below a pixel, for the next.
  let carry = 0;
  let stopped = false;

  const speedNow = (): { scroller: HTMLElement; speed: number } | null => {
    const scroller = at && find();
    if (!at || !scroller) return null;
    // Across from the scroller, or out of the window.
    const outside = at.x < 0 || at.y < 0 || at.x > win.innerWidth || at.y > win.innerHeight;
    if (!outside && scroller !== scroller.ownerDocument.scrollingElement) {
      const rect = scroller.getBoundingClientRect();
      const across =
        axis === 'y'
          ? at.x >= rect.left && at.x <= rect.right
          : at.y >= rect.top && at.y <= rect.bottom;
      if (!across) return null;
    }
    const span = visible(view, scroller, axis);
    const speed = edgeSpeed(axis === 'y' ? at.y : at.x, span.start, span.end);
    return speed === 0 ? null : { scroller, speed };
  };

  const tick = (now: number) => {
    frame = 0;
    if (stopped) return;
    if (options.alive && !options.alive()) {
      stopped = true;
      return;
    }
    const moving = speedNow();
    if (!moving) {
      last = 0;
      carry = 0;
      return;
    }
    const dt = last ? Math.min(FRAME_MOST, Math.max(0, now - last)) : 1000 / 60;
    last = now;
    const { scroller, speed } = moving;
    const want = (speed * dt) / 1000 + carry;
    const step = Math.trunc(want);
    carry = want - step;
    if (step !== 0) {
      const before = axis === 'y' ? scroller.scrollTop : scroller.scrollLeft;
      if (axis === 'y') scroller.scrollTop = before + step;
      else scroller.scrollLeft = before + step;
      const after = axis === 'y' ? scroller.scrollTop : scroller.scrollLeft;
      if (after !== before) options.onScroll();
      // At the end already: nothing is carried to push against it.
      else carry = 0;
    }
    frame = win.requestAnimationFrame(tick);
  };

  return {
    move(x, y) {
      if (stopped) return;
      at = { x, y };
      if (!frame && speedNow()) frame = win.requestAnimationFrame(tick);
    },
    stop() {
      stopped = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/** What `selectionEdgeScroll` uses of CodeMirror's mouse selection, which it doesn't export. */
interface MouseSelectionShape {
  setScrollSpeed(sx: number, sy: number): void;
  select(event: MouseEvent): void;
  lastEvent: MouseEvent;
  dragging: boolean | null;
}

/** CodeMirror's mouse selection in progress in `view`, when it has the shape this relies on. */
export function mouseSelectionOf(view: EditorView): MouseSelectionShape | null {
  const input = (view as unknown as { inputState?: { mouseSelection?: unknown } }).inputState;
  const selection = input?.mouseSelection as Partial<MouseSelectionShape> | null | undefined;
  if (
    !selection ||
    typeof selection.setScrollSpeed !== 'function' ||
    typeof selection.select !== 'function' ||
    !('lastEvent' in selection) ||
    !('dragging' in selection)
  ) {
    return null;
  }
  return selection as MouseSelectionShape;
}

/**
 * A selection dragged past the page's edge scrolls with `edgeScroll`, on every frame, and grows as
 * the page scrolls; CodeMirror's own scroll, on a timer, is turned off for it. Where CodeMirror's
 * mouse selection hasn't the shape this knows (an upgrade changed it), CodeMirror's scroll is left
 * as it is.
 */
export const selectionEdgeScroll: Extension = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private scroll: EdgeScroll | null = null;
    private selection: MouseSelectionShape | null = null;

    constructor(view: EditorView) {
      this.view = view;
      const doc = view.dom.ownerDocument;
      // Before CodeMirror hears it, and wherever the pointer is: a widget that keeps a move to
      // itself doesn't stop the scroll.
      doc.addEventListener('mousemove', this.onMove, true);
      doc.addEventListener('mouseup', this.onUp, true);
      // The window lost the pointer: no move tells of it, and the scroll would go on.
      doc.defaultView?.addEventListener('blur', this.onUp);
    }

    private readonly onMove = (event: MouseEvent) => {
      const selection = mouseSelectionOf(this.view);
      if (!selection || event.buttons === 0) return this.end();
      if (selection !== this.selection) {
        this.end();
        this.selection = selection;
        // CodeMirror's timer is never started: this scrolls instead.
        selection.setScrollSpeed(0, 0);
        selection.setScrollSpeed = () => {};
        this.scroll = edgeScroll(this.view, {
          // CodeMirror may end its selection with nothing this hears (a key typed): it stops then.
          alive: () => mouseSelectionOf(this.view) === selection,
          onScroll: () => {
            const current = mouseSelectionOf(this.view);
            // A selection being made, not a selection being dragged away as content.
            if (current !== selection || selection.dragging === true) return;
            selection.select(selection.lastEvent);
          },
        });
      }
      // A drag of the selection's content, as text to drop elsewhere, is the browser's to scroll.
      if (selection.dragging === true) return;
      this.scroll?.move(event.clientX, event.clientY);
    };

    private readonly onUp = () => this.end();

    private end() {
      this.scroll?.stop();
      this.scroll = null;
      this.selection = null;
    }

    destroy() {
      this.end();
      const doc = this.view.dom.ownerDocument;
      doc.removeEventListener('mousemove', this.onMove, true);
      doc.removeEventListener('mouseup', this.onUp, true);
      doc.defaultView?.removeEventListener('blur', this.onUp);
    }
  },
);
