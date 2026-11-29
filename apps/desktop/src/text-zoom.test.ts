// @vitest-environment happy-dom
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followTextZoom, type TextZoom } from './text-zoom.ts';

const DOC = ['first line', 'second line', 'third line', 'fourth line'].join('\n');
const SCALE = '--rl-text-scale';

let zooms: TextZoom[] = [];

/**
 * A real editor whose layout is stubbed (as reading-place.test.ts does), the caret on line two. The
 * scroller starts 52 px down, under a bar above it; with `floating` it reaches the top of the
 * window, and the bar's 52 px floating over it are a scroll margin: the same arrangement.
 */
function setup(size = 1, floating = false, width = 800) {
  const scroller = document.createElement('div');
  document.body.append(scroller);
  const box = floating ? { top: 0, height: 772 } : { top: 52, height: 720 };
  scroller.getBoundingClientRect = () => new DOMRect(0, box.top, 800, box.height);
  Object.defineProperty(scroller, 'clientHeight', { value: box.height });
  Object.defineProperty(scroller, 'clientWidth', { value: width, configurable: true });
  const edits = vi.fn();
  const view = new EditorView({
    state: EditorState.create({
      doc: DOC,
      selection: { anchor: 14 },
      extensions: [
        EditorView.updateListener.of((update) => {
          if (update.docChanged) edits();
        }),
        floating ? EditorView.scrollMargins.of(() => ({ top: 52 })) : [],
      ],
    }),
    parent: scroller,
  });
  Object.defineProperty(view, 'documentTop', { get: () => 20 });
  Object.defineProperty(view, 'defaultLineHeight', { get: () => 27 });
  view.lineBlockAt = (pos: number) => {
    const line = view.state.doc.lineAt(pos);
    return { from: line.from, top: (line.number - 1) * 30 } as ReturnType<
      EditorView['lineBlockAt']
    >;
  };
  view.lineBlockAtHeight = (height: number) => {
    const index = Math.max(0, Math.min(3, Math.floor(height / 30)));
    return view.lineBlockAt(view.state.doc.line(index + 1).from);
  };
  view.coordsAtPos = () => ({ left: 0, right: 5, top: 100, bottom: 120 });
  view.posAtCoords = () => 25;
  const root = document.documentElement;
  root.style.removeProperty(SCALE);
  const calls = {
    holdRail: vi.fn(),
    save: vi.fn(),
    say: vi.fn(),
  };
  // What the page showed at each dispatch, and what the dispatch carried.
  const seen: { scale: string; effects: boolean }[] = [];
  const dispatch = view.dispatch.bind(view) as (...specs: TransactionSpec[]) => void;
  view.dispatch = ((...specs: TransactionSpec[]) => {
    const [spec] = specs;
    seen.push({ scale: root.style.getPropertyValue(SCALE), effects: !!spec?.effects });
    dispatch(...specs);
  }) as EditorView['dispatch'];
  const zoom = followTextZoom(window, { view, scroller, root, size: () => size, ...calls });
  zooms.push(zoom);
  return { zoom, view, root, edits, seen, ...calls };
}

function gesture(type: string, scale?: number): Event {
  const event = new Event(type, { cancelable: true });
  if (scale !== undefined) Object.defineProperty(event, 'scale', { value: scale });
  return event;
}
const send = (type: string, scale?: number) => window.dispatchEvent(gesture(type, scale));

afterEach(() => {
  for (const zoom of zooms) zoom.stop();
  zooms = [];
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('followTextZoom', () => {
  it('applies each size with its place in one call, so that no frame shows one without the other', () => {
    const { seen } = setup();
    send('gesturestart');
    send('gesturechange', 1.1);
    send('gesturechange', 1.2);
    send('gesturechange', 1.2);
    // One dispatch for each new size; the size is on the page, and the dispatch carries the place.
    expect(seen).toEqual([
      { scale: '1.1', effects: true },
      { scale: '1.2', effects: true },
    ]);
    send('gestureend');
  });

  it('holds the rail from the first event until the fingers lift, and saves once', () => {
    const { holdRail, save, say } = setup();
    send('gesturestart');
    expect(holdRail).toHaveBeenCalledTimes(1);
    expect(holdRail).toHaveBeenLastCalledWith(true);
    send('gesturechange', 1.2);
    send('gesturechange', 1.37);
    expect(save).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
    send('gestureend');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(1.37);
    expect(holdRail).toHaveBeenCalledTimes(2);
    expect(holdRail).toHaveBeenLastCalledWith(false);
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('Text size 137%');
  });

  describe('the notes and margins in a pinch (#1157)', () => {
    const noteScale = (root: HTMLElement) => root.style.getPropertyValue('--rl-note-scale');

    it('keeps them at the size they had where the window has no room for them to grow', () => {
      const { root } = setup(1.5);
      expect(noteScale(root)).toBe('');
      send('gesturestart');
      // The rail is held beside the column: if its space grew with the text, the column, and a
      // picture as wide as it, would shrink as the text grew.
      expect(noteScale(root)).toBe('1.5');
      send('gesturechange', 1.2);
      send('gesturechange', 1.6);
      expect(root.style.getPropertyValue(SCALE)).toBe('2.4');
      expect(noteScale(root)).toBe('1.5');
      send('gestureend');
      expect(noteScale(root)).toBe('');
    });

    it('lets them grow with the text where the window has room, and holds them from the frame it has not', () => {
      const { root } = setup(1, false, 1200);
      send('gesturestart');
      expect(noteScale(root)).toBe('');
      send('gesturechange', 1.1);
      expect(noteScale(root)).toBe('');
      // 120% would take the column's width: the notes stay as they were at 110%.
      send('gesturechange', 1.2);
      expect(noteScale(root)).toBe('1.1');
      send('gesturechange', 1.6);
      expect(noteScale(root)).toBe('1.1');
      send('gestureend');
      expect(noteScale(root)).toBe('');
    });

    it('never holds them in a window wide enough for every size', () => {
      const { root } = setup(1, false, 4000);
      send('gesturestart');
      send('gesturechange', 2);
      send('gesturechange', 3.5);
      expect(noteScale(root)).toBe('');
      send('gestureend');
    });

    it('takes the size once for a pinch, whatever the number of gesturestarts', () => {
      const { root } = setup(1.5);
      send('gesturestart');
      send('gesturechange', 1.3);
      expect(noteScale(root)).toBe('1.5');
      send('gesturestart');
      expect(noteScale(root)).toBe('1.5');
      send('gesturechange', 1.1);
      expect(noteScale(root)).toBe('1.5');
      send('gestureend');
      expect(noteScale(root)).toBe('');
    });

    it('holds them at 100% when a pinch starts below it', () => {
      const { root } = setup(0.9);
      send('gesturestart');
      expect(noteScale(root)).toBe('1');
      send('gestureend');
    });

    it('puts them back when the follower is stopped with the fingers down', () => {
      const { root, zoom } = setup(1.5);
      send('gesturestart');
      expect(noteScale(root)).toBe('1.5');
      zoom.stop();
      expect(noteScale(root)).toBe('');
    });
  });

  it('lets the rail go when the window loses the focus with the fingers down', () => {
    const { holdRail, save } = setup();
    send('gesturestart');
    send('gesturechange', 1.5);
    window.dispatchEvent(new Event('blur'));
    send('gestureend');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(1.5);
    expect(holdRail).toHaveBeenLastCalledWith(false);
    expect(holdRail).toHaveBeenCalledTimes(2);
  });

  it("steps from a size between rungs to the next, keeping the caret's line", () => {
    const { zoom, root, seen, save, say } = setup(1.37);
    zoom.step(1);
    expect(save).toHaveBeenCalledWith(1.5);
    expect(root.style.getPropertyValue(SCALE)).toBe('1.5');
    expect(seen).toEqual([{ scale: '1.5', effects: true }]);
    expect(say).toHaveBeenCalledWith('Text size 150%');
    // From 150% the next one down is 125%.
    zoom.step(-1);
    expect(save).toHaveBeenLastCalledWith(1.25);
    // 200% was the top of the ladder once: the text goes on to 250%, 300% and 400%.
    const past = setup(2);
    past.zoom.step(1);
    expect(past.save).toHaveBeenCalledWith(2.5);
    expect(past.say).toHaveBeenCalledWith('Text size 250%');
    // The top of the ladder.
    const top = setup(4);
    top.zoom.step(1);
    expect(top.save).not.toHaveBeenCalled();
    expect(top.seen).toEqual([]);
  });

  it('goes back to 100% with reset, and says nothing at 100%', () => {
    const { zoom, root, save, say } = setup(1.37);
    zoom.reset();
    expect(root.style.getPropertyValue(SCALE)).toBe('1');
    expect(save).toHaveBeenCalledWith(1);
    expect(say).toHaveBeenCalledWith('Text size 100%');
    zoom.reset();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('takes the place before applying a size another window saved', () => {
    const { zoom, view, root, seen, save, say } = setup(1);
    const scaleWhenRead: string[] = [];
    view.coordsAtPos = () => {
      scaleWhenRead.push(root.style.getPropertyValue(SCALE));
      return { left: 0, right: 5, top: 100, bottom: 120 };
    };
    root.style.setProperty(SCALE, '1');
    zoom.follow(1.37);
    expect(scaleWhenRead).toEqual(['1']);
    expect(root.style.getPropertyValue(SCALE)).toBe('1.37');
    expect(seen).toEqual([{ scale: '1.37', effects: true }]);
    // Not saved again, nor said: it is another window's.
    expect(save).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
    // The size it already has changes nothing.
    zoom.follow(1.37);
    expect(seen).toHaveLength(1);
  });

  it('leaves a size from another window until the fingers lift', () => {
    const { zoom, root } = setup(1);
    send('gesturestart');
    send('gesturechange', 1.2);
    zoom.follow(1.75);
    expect(root.style.getPropertyValue(SCALE)).toBe('1.2');
    send('gestureend');
  });

  it("puts right what is left of the line's place once CodeMirror has measured", async () => {
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    zoom.follow(1.1);
    // CodeMirror's scroll left the caret's row 2 px low.
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 102 - scroller.scrollTop,
      bottom: 122 - scroller.scrollTop,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(2);
    // Where it is wanted, nothing moves.
    view.coordsAtPos = () => ({ left: 0, right: 5, top: 100, bottom: 120 });
    zoom.follow(1.25);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(2);
  });

  it('puts the place right by the room under a bar that floats over the scroller', async () => {
    const { zoom, view } = setup(1, true);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    zoom.follow(1.1);
    // The caret's row was 100 px down the window, 48 below the bar; CodeMirror left it 2 px low.
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 102 - scroller.scrollTop,
      bottom: 122 - scroller.scrollTop,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(2);
  });

  it('keeps a line near the bottom of the window in sight, by the room under the bar', async () => {
    const { zoom, view } = setup(1, true);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    // The caret's row is drawn at 750 to 770, in a window 772 high with 52 of it under the bar:
    // 698 below the bar, and a line can go 772 - 52 - 27 = 693 below it, no more.
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 750 - scroller.scrollTop,
      bottom: 770 - scroller.scrollTop,
    });
    zoom.follow(1.1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Wanted 693 below the bar, which is 745 down: the row at 750 is 5 too low.
    expect(scroller.scrollTop).toBe(5);
  });

  it('rounds the correction to whole pixels, which is all WebKit keeps of a scroll', async () => {
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    zoom.follow(1.1);
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 100.6 - scroller.scrollTop,
      bottom: 120.6 - scroller.scrollTop,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(1);
  });

  it("aims every change of a run at the first one's place, so that errors do not pile up", async () => {
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    let extra = 0;
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 100 + extra - scroller.scrollTop,
      bottom: 120 + extra - scroller.scrollTop,
    });
    zoom.follow(1.1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The line was left 0.4 px low, under a correction. A second change aims at the first place
    // (the row at 100), not at 100.4: landing 0.6 low it moves the scroll by a pixel, where a
    // place taken again would have found 0.2 and left it.
    extra = 0.4;
    zoom.follow(1.25);
    extra = 0.6;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(1);
    // The person scrolls: the next change takes a place of its own.
    scroller.scrollTop = 30;
    extra = 0;
    zoom.follow(1.5);
    extra = 0.4;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(30);
  });

  describe('the run of changes keeps its anchor until the layout is another', () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 50));

    /** A first change, then `disturb`, then a second: the scroll the second leaves. */
    async function secondLeaves(disturb: (made: ReturnType<typeof setup>) => void) {
      const made = setup(1);
      const { zoom, view } = made;
      const scroller = view.dom.parentElement!;
      scroller.scrollTop = 0;
      let extra = 0;
      view.coordsAtPos = () => ({
        left: 0,
        right: 5,
        top: 100 + extra - scroller.scrollTop,
        bottom: 120 + extra - scroller.scrollTop,
      });
      zoom.follow(1.1);
      await wait();
      extra = 0.4;
      disturb(made);
      zoom.follow(1.25);
      extra = 0.6;
      await wait();
      return scroller.scrollTop;
    }

    it('keeps it when nothing changed (the control)', async () => {
      expect(await secondLeaves(() => {})).toBe(1);
    });

    it('takes a new place after a window zoom', async () => {
      expect(await secondLeaves(({ root }) => root.style.setProperty('--rl-zoom', '1.25'))).toBe(0);
    });

    it('takes a new place after a resize', async () => {
      expect(
        await secondLeaves(({ view }) =>
          Object.defineProperty(view.dom.parentElement!, 'clientWidth', {
            configurable: true,
            value: 640,
          }),
        ),
      ).toBe(0);
    });

    it('takes a new place after a switch of view', async () => {
      expect(await secondLeaves(({ view }) => view.dom.classList.add('rl-view-raw'))).toBe(0);
    });

    it('takes a new place after the document changes or the caret moves', async () => {
      expect(
        await secondLeaves(({ view }) => view.dispatch({ changes: { from: 0, insert: 'x' } })),
      ).toBe(0);
      expect(await secondLeaves(({ view }) => view.dispatch({ selection: { anchor: 3 } }))).toBe(0);
    });

    it('goes on with the first place when two keys come in one frame', () => {
      const { zoom, view } = setup(1);
      const coords = vi.fn(() => ({ left: 0, right: 5, top: 100, bottom: 120 }));
      view.coordsAtPos = coords;
      zoom.follow(1.1);
      const taken = coords.mock.calls.length;
      zoom.follow(1.25);
      expect(coords.mock.calls.length).toBe(taken);
    });
  });

  it('leaves a scroll the person is making alone', async () => {
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    let extra = 0;
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 100 + extra - scroller.scrollTop,
      bottom: 120 + extra - scroller.scrollTop,
    });
    // A wheel (not a pinch's, which has Ctrl) a moment before the change.
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 10 }));
    zoom.follow(1.1);
    // CodeMirror's scroll left the line 2 px low: a correction would move the scroll.
    extra = 2;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(0);
  });

  it('gives way to a scroll the app or a script makes while it holds the place, and ends there (#1460)', () => {
    // The page's frames are held back (in the background, or under load): the correction runs
    // with CodeMirror's measures alone.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 0;
    zoom.follow(1.1);
    // CodeMirror's scroll left the caret's row 2 px low.
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 102 - scroller.scrollTop,
      bottom: 122 - scroller.scrollTop,
    });
    const measure = () => (view as unknown as { measure(): void }).measure();
    measure();
    // The correction: the line was 2 px low.
    expect(scroller.scrollTop).toBe(2);
    // The app scrolls (Find's next match, the outline, Ask's bubble, a script): it stays.
    scroller.scrollTop = 900;
    measure();
    expect(scroller.scrollTop).toBe(900);
    measure();
    expect(scroller.scrollTop).toBe(900);
  });

  it('gives way to a scroll asked for in the same frame as the change, which puts the line far off', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    scroller.scrollTop = 600;
    zoom.follow(1.1);
    // The line the place holds is far above the window after the measure: the scroll is another's.
    view.coordsAtPos = () => ({ left: 0, right: 5, top: -900, bottom: -880 });
    (view as unknown as { measure(): void }).measure();
    expect(scroller.scrollTop).toBe(600);
  });

  it('holds its place no longer than a moment when its frame is late', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
      const { zoom, view } = setup(1);
      const scroller = view.dom.parentElement!;
      scroller.scrollTop = 0;
      zoom.follow(1.1);
      view.coordsAtPos = () => ({
        left: 0,
        right: 5,
        top: 110 - scroller.scrollTop,
        bottom: 130 - scroller.scrollTop,
      });
      vi.advanceTimersByTime(1000);
      (view as unknown as { measure(): void }).measure();
      expect(scroller.scrollTop).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes only its own wrapper of the view's measure, and keeps another's working", async () => {
    const { zoom, view } = setup(1);
    const scroller = view.dom.parentElement!;
    const own = () => Object.prototype.hasOwnProperty.call(view, 'measure');
    expect(own()).toBe(true);
    let extra = 0;
    view.coordsAtPos = () => ({
      left: 0,
      right: 5,
      top: 100 + extra - scroller.scrollTop,
      bottom: 120 + extra - scroller.scrollTop,
    });
    const second = followTextZoom(window, {
      view,
      scroller,
      root: document.documentElement,
      size: () => 1,
      save: vi.fn(),
      holdRail: vi.fn(),
      say: vi.fn(),
    });
    zooms.push(second);
    // The first goes first: the second's wrapper, on top of it, still corrects.
    zoom.stop();
    scroller.scrollTop = 0;
    second.follow(1.1);
    extra = 2;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scroller.scrollTop).toBe(2);
    // The second goes: nothing of ours is left on the view's own.
    second.stop();
    expect(typeof (view as unknown as { measure: unknown }).measure).toBe('function');
  });

  it('puts the view back as it was when the only follower stops', () => {
    const { zoom, view } = setup(1);
    expect(Object.prototype.hasOwnProperty.call(view, 'measure')).toBe(true);
    zoom.stop();
    expect(Object.prototype.hasOwnProperty.call(view, 'measure')).toBe(false);
  });

  it('is never an edit', () => {
    const { zoom, view, edits, seen } = setup(1);
    const doc = view.state.doc;
    send('gesturestart');
    send('gesturechange', 1.3);
    send('gestureend');
    zoom.step(1);
    zoom.reset();
    zoom.follow(0.8);
    expect(seen.length).toBeGreaterThan(3);
    expect(view.state.doc).toBe(doc);
    expect(edits).not.toHaveBeenCalled();
  });
});
