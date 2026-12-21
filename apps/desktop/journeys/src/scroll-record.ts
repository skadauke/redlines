// What the page shows in every frame of a scroll (#1875): where the scroller is, how tall the page
// is, and where each drawn line of the document sits in the window. How far the text moved between
// two frames is read from the lines both hold (a line is known by where it starts in the document),
// whatever the scroll position says: a correction that moves `scrollTop` and leaves the text where
// it was is no jump, and text that moves while `scrollTop` holds is one.
//
// A frame is read after it is painted (a message posted from the animation frame), so it holds what
// the editor's own measuring, which runs in the same frame, left on the screen.

import type { Page } from '@playwright/test';

export interface Frame {
  /** When the frame was read, in ms. */
  t: number;
  scrollTop: number;
  scrollHeight: number;
  /** The wheel's travel since the frame before, in px (down is positive). */
  wheel: number;
  /**
   * Each line, table and other block drawn in the window: a number that says where it starts in
   * the document, and its top in the window.
   */
  lines: [number, number][];
  /** The height CodeMirror counts a line of text at, where it hasn't drawn one. */
  lineHeight: number;
}

interface Recorder {
  frames: Frame[];
  on: boolean;
  wheel: number;
}

/** Starts recording frames in the page; `stopRecording` gives them. */
export async function startRecording(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __scrollRecorder?: Recorder };
    const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
    const { view } = window.__redlines!.editor as unknown as {
      view: { contentDOM: HTMLElement; defaultLineHeight: number; posAtDOM(node: Node): number };
    };
    const rec: Recorder = { frames: [], on: true, wheel: 0 };
    w.__scrollRecorder = rec;
    const wheel = (event: WheelEvent) => {
      if (rec.on) rec.wheel += event.deltaY;
      else removeEventListener('wheel', wheel, true);
    };
    addEventListener('wheel', wheel, { capture: true, passive: true });
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      if (!rec.on) return;
      const box = scroller.getBoundingClientRect();
      const lines: [number, number][] = [];
      // Every line, also a table's rows (which stand in a box of their table's), and every block
      // that is no line: a picture's box, a formula. The room CodeMirror keeps for the lines it
      // hasn't drawn (`cm-gap`) is no part of the text.
      const blocks: Element[] = Array.from(view.contentDOM.querySelectorAll('.cm-line'));
      for (const el of Array.from(view.contentDOM.children)) {
        if (el.matches('.cm-line, .cm-gap') || el.querySelector('.cm-line')) continue;
        blocks.push(el);
      }
      for (const el of blocks) {
        const r = el.getBoundingClientRect();
        if (r.height === 0 || r.bottom <= box.top || r.top >= box.bottom) continue;
        try {
          // A block's box stands where its line starts: the two are told apart.
          const key = view.posAtDOM(el) * 2 + (el.classList.contains('cm-line') ? 1 : 0);
          lines.push([key, r.top]);
        } catch {
          // A line the editor is drawing again in this frame: the others say where the text is.
        }
      }
      rec.frames.push({
        t: performance.now(),
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        wheel: rec.wheel,
        lines,
        lineHeight: view.defaultLineHeight,
      });
      rec.wheel = 0;
    };
    const frame = () => {
      if (!rec.on) return;
      channel.port2.postMessage(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

export async function stopRecording(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const rec = (window as unknown as { __scrollRecorder: Recorder }).__scrollRecorder;
    rec.on = false;
    return rec.frames;
  });
}

/** A frame in which the text moved against the wheel, or further than the wheel turned. */
interface Jump {
  frame: number;
  /** How far the text moved up the window since the frame before, in px (the middle line's). */
  moved: number;
  /** The wheel's travel in that time. */
  wheel: number;
  scrollTop: number;
  scrollBefore: number;
  why: 'against the wheel' | 'further than the wheel' | 'no line in common';
}

/**
 * The jumps of a recording whose wheel turned one way, `direction` (1 is down): the frames in which
 * the text moved against the wheel by more than `slack` px, or further than the wheel had turned
 * since the frames before it (a wheel event's scroll may be drawn a frame or two after the event).
 * The slack is for what no eye sees: the scroll position is in whole px, and CodeMirror leaves a
 * line where it is when what was measured above it moved it by a px or less.
 */
export function jumps(frames: readonly Frame[], direction: 1 | -1, slack = 4): Jump[] {
  const found: Jump[] = [];
  /** Wheel travel not yet seen as movement of the text. */
  let owed = (frames[0]?.wheel ?? 0) * direction;
  for (let i = 1; i < frames.length; i++) {
    const before = frames[i - 1]!;
    const now = frames[i]!;
    owed += now.wheel * direction;
    const was = new Map(before.lines);
    const moves = now.lines
      .filter(([id]) => was.has(id))
      .map(([id, top]) => (was.get(id)! - top) * direction)
      .sort((a, b) => a - b);
    const at = {
      frame: i,
      wheel: now.wheel,
      scrollTop: now.scrollTop,
      scrollBefore: before.scrollTop,
    };
    if (moves.length === 0) {
      if (before.lines.length > 0 && now.lines.length > 0)
        found.push({ ...at, moved: NaN, why: 'no line in common' });
      owed = 0;
      continue;
    }
    const moved = moves[Math.floor(moves.length / 2)]!;
    if (moved < -slack) found.push({ ...at, moved, why: 'against the wheel' });
    else if (moved > owed + slack) found.push({ ...at, moved, why: 'further than the wheel' });
    owed = Math.max(0, owed - Math.max(0, moved));
  }
  return found;
}

/** Frames in which the scroll position moved against the wheel (what the issue asks to count). */
export function scrollBacks(frames: readonly Frame[], direction: 1 | -1, slack = 1): number[] {
  const found: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    if ((frames[i]!.scrollTop - frames[i - 1]!.scrollTop) * direction < -slack) found.push(i);
  }
  return found;
}
