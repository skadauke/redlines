// @vitest-environment happy-dom
// One edge scroll for every drag (#1364): its speed, the scroller it moves on every frame, and the
// hold it takes of CodeMirror's mouse selection, whose own scroll steps on a 50 ms timer. The page
// has no layout here, so the scroller is given its size.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from './index.ts';
import { EDGE_ZONE, edgeScroll, edgeSpeed, mouseSelectionOf, pageScroller } from './edge-scroll.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('the speed at an edge', () => {
  it('is none away from the edges, and grows the farther in the pointer is', () => {
    expect(edgeSpeed(400, 0, 800)).toBe(0);
    expect(edgeSpeed(800 - EDGE_ZONE - 1, 0, 800)).toBe(0);
    const near = edgeSpeed(800 - EDGE_ZONE / 2, 0, 800);
    const edge = edgeSpeed(800, 0, 800);
    const past = edgeSpeed(950, 0, 800);
    expect(near).toBeGreaterThan(0);
    expect(edge).toBeGreaterThan(near);
    expect(past).toBeGreaterThan(edge * 2);
    expect(edgeSpeed(5000, 0, 800)).toBeLessThanOrEqual(6000);
  });

  it('is up at the top, from where the page can be seen', () => {
    // A title bar's room, 52 px, floats over the top.
    expect(edgeSpeed(52 + EDGE_ZONE + 1, 52, 800)).toBe(0);
    expect(edgeSpeed(60, 52, 800)).toBeLessThan(0);
    expect(edgeSpeed(-100, 52, 800)).toBeLessThan(edgeSpeed(20, 52, 800));
  });
});

/** An editor inside a page that scrolls, 800 px tall, over a document 5000 px tall. */
function mountInPage(): { editor: Editor; page: HTMLElement } {
  const page = document.createElement('div');
  page.style.overflowY = 'auto';
  document.body.append(page);
  const editor = createEditor(page, { doc: 'One.\n\nTwo.\n', author: ada, tracking: false });
  mounted.push(editor);
  Object.defineProperties(page, {
    clientHeight: { value: 800, configurable: true },
    scrollHeight: { value: 5000, configurable: true },
    clientWidth: { value: 1000, configurable: true },
  });
  page.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 1000, height: 800 });
  return { editor, page };
}

describe('the scroll', () => {
  it('scrolls the page around the editor, not the editor’s own box', () => {
    const { editor, page } = mountInPage();
    expect(pageScroller(editor.view)).toBe(page);
  });

  it('moves the page on every frame while the pointer is held at the edge, and stops when it comes back', () => {
    const { editor, page } = mountInPage();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    let scrolled = 0;
    const scroll = edgeScroll(editor.view, { onScroll: () => scrolled++ });
    const run = (n: number, from: number) => {
      const tops: number[] = [];
      for (let i = 0; i < n; i++) {
        const next = frames.shift();
        if (!next) break;
        next(from + i * 16);
        tops.push(page.scrollTop);
      }
      return tops;
    };
    scroll.move(500, 400);
    expect(frames, 'nothing to do in the middle').toEqual([]);
    scroll.move(500, 820);
    const tops = run(20, 1000);
    expect(tops).toHaveLength(20);
    for (let i = 1; i < tops.length; i++) {
      expect(tops[i]!, `frame ${i} moved`).toBeGreaterThan(tops[i - 1]!);
    }
    expect(scrolled).toBe(20);
    // Back from the edge: the next frame is the last.
    scroll.move(500, 400);
    run(5, 2000);
    expect(frames).toEqual([]);
    const held = page.scrollTop;
    scroll.move(500, -50);
    run(10, 3000);
    expect(page.scrollTop, 'past the top, it scrolls up').toBeLessThan(held);
    scroll.stop();
    expect(frames.length).toBeLessThanOrEqual(1);
  });

  it('leaves the page where it is for a pointer beside it in the window, as over a sidebar', () => {
    const { editor, page } = mountInPage();
    // The window is 1024 by 768 here: the page is in it, beside a sidebar.
    Object.defineProperty(page, 'clientHeight', { value: 700 });
    page.getBoundingClientRect = () => DOMRect.fromRect({ x: 300, y: 0, width: 700, height: 700 });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const scroll = edgeScroll(editor.view, { onScroll: () => {} });
    scroll.move(100, 690);
    expect(frames).toEqual([]);
    scroll.move(500, 690);
    expect(frames).toHaveLength(1);
    scroll.stop();
  });
});

describe('the selection a drag makes', () => {
  it('is CodeMirror’s mouse selection, of the shape the edge scroll takes over', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: 'One two three.\n', author: ada, tracking: false });
    mounted.push(editor);
    const { view } = editor;
    view.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1 }),
    );
    // If an upgrade of CodeMirror changes it, this fails, and the edge scroll would be CodeMirror's
    // own again, in steps.
    const selection = mouseSelectionOf(view);
    expect(selection).not.toBeNull();
    expect(selection!.dragging).toBe(false);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
  });

  for (const how of ['the window loses the pointer', 'the selection ends with no move'] as const) {
    it(`stops scrolling the page when ${how}`, () => {
      const { editor, page } = mountInPage();
      const { view } = editor;
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
      // The scroll's own frames, not the editor's measuring.
      const ours = () => {
        const at = frames.findIndex((frame) => frame.name === 'tick');
        return at < 0 ? undefined : frames.splice(at, 1)[0];
      };
      // A selection being made, as CodeMirror's is (the shape the test above holds it to).
      const input = (view as unknown as { inputState: { mouseSelection: unknown } }).inputState;
      let selects = 0;
      input.mouseSelection = {
        setScrollSpeed: () => {},
        select: () => selects++,
        lastEvent: new MouseEvent('mousemove'),
        dragging: false,
      };
      // Held at the bottom edge.
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: 500, clientY: 790 }),
      );
      ours()?.(1000);
      const held = page.scrollTop;
      expect(held, 'it scrolls while held').toBeGreaterThan(0);
      expect(selects, 'and the selection follows').toBe(1);
      if (how === 'the window loses the pointer') window.dispatchEvent(new Event('blur'));
      else input.mouseSelection = null;
      for (let i = 0; i < 5; i++) ours()?.(1016 + i * 16);
      expect(page.scrollTop).toBe(held);
      expect(ours()).toBeUndefined();
      input.mouseSelection = null;
    });
  }
});
