// The text size, changed: by the keys, by a pinch and by another window. Each change keeps the
// reading place (reading-place.ts): the keys and other windows' changes keep the caret's line, else
// the top line; a pinch keeps the line under the pointer. The place goes back as a scroll target
// in the same call that sets the size, so that CodeMirror's next measure, in the next frame, lays
// the text out at the newest size and scrolls the line back before that frame is drawn: no frame
// shows a size without its place, and the pinch draws no frame of its own.

import type { EditorView } from '@codemirror/view';
import {
  marginFor,
  placeAt,
  placeBack,
  readingPlace,
  roomBelow,
  topInset,
  visibleTop,
  type ReadingPlace,
} from './reading-place.ts';
import { railSqueezes } from '@redlines/review';
import { applyTextSize, stepSize, watchPinch } from './text-size.ts';

interface TextZoomOptions {
  view: EditorView;
  scroller: HTMLElement;
  root: HTMLElement;
  /** The size in the settings now. */
  size(): number;
  save(size: number): void;
  /** Holds the rail in the state it has while the fingers are down (`ReviewController.holdRail`). */
  holdRail(held: boolean): void;
  /** The notice. */
  say(text: string): void;
}

export interface TextZoom {
  /** Larger and Smaller Text. */
  step(by: 1 | -1): void;
  /** Actual Text Size. */
  reset(): void;
  /** A size another window saved. */
  follow(size: number): void;
  stop(): void;
}

/** The theme's multiple for the notes and the margins (plugins/themes/src/tokens.css). */
const NOTE_SCALE = '--rl-note-scale';

/** How long after the person's wheel or touch the correction leaves the scroll alone. */
const SCROLLING_MS = 150;

/**
 * The longest a correction holds its place: it ends with its frame, and a page whose frames are held
 * back (in the background, or under load) mustn't keep putting the place back for longer (#1460).
 */
const HOLD_MS = 400;

/** "Text size 150%", the notice for a size. */
const said = (size: number) => `Text size ${Math.round(size * 100)}%`;

export function followTextZoom(win: Window, options: TextZoomOptions): TextZoom {
  const { view, scroller, root } = options;
  // The size the page is laid out at, and, while the fingers are down, the line they hold.
  let current = options.size();
  let place: ReadingPlace | null = null;
  let began = current;

  // When the person last scrolled with the wheel or a touch, which `settle` leaves alone.
  let lastScrollInput = -Infinity;
  const onScrollInput = (event: Event) => {
    if (!(event instanceof WheelEvent && event.ctrlKey)) lastScrollInput = performance.now();
  };
  win.addEventListener('wheel', onScrollInput, { capture: true, passive: true });
  win.addEventListener('touchmove', onScrollInput, { capture: true, passive: true });

  // The place the frame's correction holds (see `settle`), since when, and where it left the
  // scroll (null before it has moved it): a scroll from anywhere else ends it.
  let settling: ReadingPlace | null = null;
  let settlingSince = 0;
  let left: number | null = null;
  let frame = 0;
  /** The correction lets go: the scroll is where it is, and the reading place with it. */
  const yieldScroll = () => {
    settling = null;
    left = null;
  };
  /**
   * After CodeMirror has measured and scrolled, in the same frame and before it is drawn, puts
   * right what is left: the scroll target is worked out from CodeMirror's estimate of the new
   * layout, and the line it lands on can be a pixel or two off in WebKit. The line's real row is
   * read and the scroll moved by the difference. It cannot be a `requestMeasure`: CodeMirror
   * applies the scroll target last in a measure, after the requests have run, and a request queued
   * to follow it would keep it from running. So it runs when CodeMirror's measure ends (see below)
   * and again in the frame's own callback.
   */
  const settle = () => {
    const kept = settling;
    if (!kept) return;
    // The person is scrolling (the wheel or a touch, not a pinch's): the scroll is theirs.
    if (performance.now() - lastScrollInput < SCROLLING_MS) return;
    // Anything else that scrolled since the last correction (the app's own scroll into view, Find,
    // the outline, a script) has the last word, and the correction ends there (#1460); and so it
    // does when its frame is late.
    if (
      (left !== null && Math.abs(scroller.scrollTop - left) > 0.5) ||
      performance.now() - settlingSince > HOLD_MS
    ) {
      yieldScroll();
      return;
    }
    const coords = view.coordsAtPos(Math.min(kept.pos, view.state.doc.length));
    if (!coords) return;
    const want = marginFor(kept, 1, roomBelow(view, scroller));
    const off = coords.top - visibleTop(view, scroller) - want;
    // CodeMirror put the line near its place, within its estimate's error: a line far from it was
    // scrolled to by something else, asked for in the same frame, which has the last word.
    if (left === null && Math.abs(off) > scroller.clientHeight / 3) {
      yieldScroll();
      return;
    }
    const before = scroller.scrollTop;
    // WebKit keeps a scroll position in whole pixels and drops a smaller step, so the position
    // is rounded: each correction leaves the line within half a pixel of where it is wanted.
    if (Math.abs(off) > 0.25) scroller.scrollTop = Math.round(before + off);
    left = scroller.scrollTop;
    // Where the run of changes has left the scroll: a change from here goes on with the same place.
    if (sticky && sticky.place === kept) sticky.scroll = scroller.scrollTop;
  };
  const frameEnd = () => {
    frame = 0;
    settle();
    yieldScroll();
  };
  // CodeMirror's frame callback calls `view.measure()`, which ends with the scroll target applied.
  // Ours follows it at once, in the same call, so that nothing is drawn between the two. (An update
  // listener would run then too, but one in the state is lost with every `setState`.)
  // (`measure` is in CodeMirror's code but not in its types.) Guarded, and chained to whatever
  // measure the view has, so that a second follower, or a CodeMirror without it, does no harm.
  type Measure = (this: EditorView, flush?: boolean) => void;
  const measuring = view as unknown as { measure?: Measure };
  const before =
    measuring.measure ?? (Object.getPrototypeOf(view) as { measure?: Measure }).measure;
  const hadOwn = Object.prototype.hasOwnProperty.call(view, 'measure');
  let stopped = false;
  const wrapper: Measure = function (this: EditorView, flush?: boolean) {
    before?.call(this, flush);
    if (!stopped && settling) settle();
  };
  if (typeof before === 'function') measuring.measure = wrapper;

  /** Sets the size and hands CodeMirror the place, in the one call. */
  const apply = (size: number, kept: ReadingPlace) => {
    current = size;
    applyTextSize(root, size);
    view.dispatch({ effects: placeBack(view, scroller, kept) });
    // After CodeMirror's own frame callback, which the dispatch has asked for by now (or an
    // earlier call did): callbacks of a frame run in the order they were asked for.
    settling = kept;
    settlingSince = performance.now();
    left = null;
    if (!frame) frame = win.requestAnimationFrame(frameEnd);
  };
  /**
   * The place a run of keys or other windows' changes holds. Each change aims at the place the
   * first of the run took, not at the line's top as the last one left it, or the errors of single
   * steps pile up. A new place is taken when the caret, the document or the person's own scroll
   * is not where the last change left it.
   */
  let sticky: {
    place: ReadingPlace;
    head: number;
    doc: unknown;
    layout: string;
    /** Where the first correction left the scroll; NaN before it has run. */
    scroll: number;
  } | null = null;
  /** What the place was taken in: a window zoom, a resize or a switch of view makes it another. */
  const layoutKey = () =>
    [
      root.style.getPropertyValue('--rl-zoom'),
      scroller.clientWidth,
      scroller.clientHeight,
      // The room kept above the text: the find bar adds to the title bar's as it opens.
      topInset(view),
      /\brl-view-\w+/.exec(view.dom.className)?.[0],
    ].join('|');
  const stickyPlace = (): ReadingPlace => {
    const { doc, selection } = view.state;
    const head = selection.main.head;
    const layout = layoutKey();
    if (
      sticky &&
      sticky.doc === doc &&
      sticky.head === head &&
      sticky.layout === layout &&
      // Before the first correction the scroll is where the place was taken.
      (Number.isNaN(sticky.scroll) || sticky.scroll === scroller.scrollTop)
    ) {
      return sticky.place;
    }
    const place = readingPlace(view, scroller);
    sticky = { place, head, doc, layout, scroll: NaN };
    return place;
  };
  /** A change that is not a pinch. */
  const change = (size: number) => apply(size, stickyPlace());

  // The pinch is on, and the size the notes and margins are held at (null: they follow the text).
  let pinching = false;
  let held: number | null = null;
  /**
   * The margin notes and the margins grow with the text above 100% (`--rl-note-scale`). Where the
   * window has room for them beside the column they follow the fingers. Where it hasn't, the rail
   * held beside the column would take more of the window with each frame, and a picture, as wide as
   * the column, would shrink while the text grew (#1157): from the frame that would squeeze the
   * column they keep the size they had before it, until the fingers lift. `before` is the size the
   * page is at, `size` the one it is going to.
   */
  const holdNotes = (size: number, before: number) => {
    if (held !== null) return;
    const column = parseFloat(getComputedStyle(root).getPropertyValue('--rl-column')) || 680;
    const width = scroller.clientWidth;
    if (!railSqueezes({ width, column, textScale: size })) return;
    held = Math.max(1, before);
    root.style.setProperty(NOTE_SCALE, String(held));
  };
  const releaseNotes = () => {
    held = null;
    root.style.removeProperty(NOTE_SCALE);
  };

  const stopPinch = watchPinch(win, {
    size: () => current,
    start: (point) => {
      began = current;
      sticky = null;
      place = placeAt(view, scroller, point);
      // A second `gesturestart` before the `gestureend` is the same pinch: it keeps what is held.
      if (!pinching) {
        pinching = true;
        held = null;
        holdNotes(current, current);
      }
      options.holdRail(true);
    },
    change: (size) => {
      if (!place) return;
      holdNotes(size, current);
      apply(size, place);
    },
    end: (size) => {
      place = null;
      pinching = false;
      // Before the rail is let go, so that it measures the size the notes are to have.
      releaseNotes();
      // Where the fingers stopped is the size; nothing snaps to the ladder.
      if (size !== began) {
        options.save(size);
        options.say(said(size));
      }
      options.holdRail(false);
    },
  });

  return {
    step(by) {
      const size = stepSize(current, by);
      if (size === current) return;
      change(size);
      options.save(size);
      options.say(said(size));
    },
    reset() {
      if (current === 1) return;
      change(1);
      options.save(1);
      options.say(said(1));
    },
    follow(size) {
      // The fingers are down: the pinch's size is the size, and is saved when they lift.
      if (place || size === current) return;
      change(size);
    },
    stop() {
      stopPinch();
      releaseNotes();
      stopped = true;
      win.removeEventListener('wheel', onScrollInput, { capture: true });
      win.removeEventListener('touchmove', onScrollInput, { capture: true });
      // Our wrapper of `measure` goes if it is the view's own; if another has wrapped it since, it
      // stays in that chain, and does nothing.
      if (measuring.measure === wrapper) {
        if (hadOwn) measuring.measure = before;
        else delete measuring.measure;
      }
      win.cancelAnimationFrame(frame);
    },
  };
}
