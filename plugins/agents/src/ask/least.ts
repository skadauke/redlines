// The least height Ask's bubble can have (#1589). The bubble is as high as its text, up to the most
// the person gave it (or half the window), and the exchange scrolls past that; every other part is
// held at its own height (`flex: none`). A bubble made smaller than those parts need, then, did not
// shrink them: the exchange went to nothing, with the question and the answer in it, and the
// field and the agent row hung out of the box over the text behind.
//
// So the bubble is given a least height, the `min-height` that wins over its `max-height`: the
// parts that are not the exchange, the padding under them, and of the exchange its newest turn
// from its question to two lines of its answer, under the agent's name, so that a bubble made
// small still shows what was asked and the start of what was answered, and scrolls the rest. It is
// read from the layout, as the parts are laid out now, and read again whenever one changes.

import { BUBBLE_ANSWER_LINES, BUBBLE_LINE, BUBBLE_QUESTION_LINES } from './styles.ts';

/**
 * How high the first `count` lines of the text of `answer` are, from its top: where the last of
 * them ends, as the lines are laid out (a paragraph is a line or more, with a margin under it), or
 * null where nothing is laid out, as in a window with no size.
 */
function linesHeight(answer: HTMLElement, count: number): number | null {
  const doc = answer.ownerDocument;
  const walker = doc.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const boxes: { top: number; bottom: number }[] = [];
  // A text node has a box for each line it is on. A few paragraphs are all that is needed.
  for (let node = walker.nextNode(); node && boxes.length < 40; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (box.height > 0) boxes.push({ top: box.top, bottom: box.bottom });
    }
  }
  if (boxes.length === 0) return null;
  boxes.sort((a, b) => a.top - b.top);
  // A box that starts under the bottom of the line so far is on the next line.
  let lines = 0;
  let bottom = 0;
  for (const box of boxes) {
    if (lines > 0 && box.top < bottom - 1) {
      bottom = Math.max(bottom, box.bottom);
      continue;
    }
    if (lines === count) break;
    lines++;
    bottom = box.bottom;
  }
  return bottom - answer.getBoundingClientRect().top;
}

/**
 * What the exchange holds at the least, in pixels: its newest turn from the top it is shown at (the
 * start of the exchange for the first turn, with the margin of its question, which collapses out of
 * the turn; the turn's own top for a later one, which the exchange scrolls to) down to the lines of
 * its answer that are always shown, or the question that waits for an answer, up to three lines of
 * it. The turns before it scroll out of view.
 */
function exchangeHeld(exchange: HTMLElement, scale: number): number {
  const block = exchange.lastElementChild as HTMLElement | null;
  if (!block) return 0;
  const turn = block.getBoundingClientRect();
  const origin =
    block === exchange.firstElementChild
      ? exchange.getBoundingClientRect().top - exchange.scrollTop
      : turn.top;
  const answer = block.querySelector<HTMLElement>('.rl-qa-answer');
  if (!answer) {
    return turn.top - origin + Math.min(turn.height, BUBBLE_QUESTION_LINES * BUBBLE_LINE * scale);
  }
  const text = answer.getBoundingClientRect();
  // The question and the agent's name are above the answer, and are as high as they are.
  const above = text.top - origin;
  const lines =
    linesHeight(answer, BUBBLE_ANSWER_LINES) ?? BUBBLE_ANSWER_LINES * BUBBLE_LINE * scale;
  return above + Math.min(text.height, lines);
}

/**
 * The least height of the bubble `root`, in pixels of the window, or 0 where it isn't laid out.
 * `under` are the parts that sit under `exchange` in the column and are held at their own height,
 * and `scale` is the note scale, which every length of the bubble is multiplied by.
 *
 * Its field and its agent row, and what sits with them, are held whatever the window. Of the
 * exchange it holds the newest turn down to two lines of its answer (`exchangeHeld`).
 *
 * Each part is read by where it ends in the box: the exchange takes the room it is given and
 * pushes the others down by it, so its room is taken away, and what is held of it is added.
 * This reads right however small the bubble is now, in a box too small for its parts too.
 */
export function leastHeight(
  root: HTMLElement,
  exchange: HTMLElement,
  under: readonly HTMLElement[],
  scale: number,
): number {
  const win = root.ownerDocument.defaultView ?? window;
  // Where the parts are laid from: the top of the box's padding, inside its border. Read as the
  // layout has them, in fractions of a pixel, which the rounded offsets are not: a line that is
  // cut off by a pixel is cut off.
  const inner = root.getBoundingClientRect().top + root.clientTop;
  let bottom = 0;
  for (const part of under) bottom = Math.max(bottom, part.getBoundingClientRect().bottom - inner);
  if (bottom <= 0) return 0;
  const padding = parseFloat(win.getComputedStyle(root).paddingBottom) || 0;
  // The borders, which `clientHeight` leaves out of the box's own height.
  const borders = Math.max(0, root.offsetHeight - root.clientHeight);
  const parts = bottom - exchange.getBoundingClientRect().height + padding + borders;
  return Math.ceil(parts + Math.min(exchange.scrollHeight, exchangeHeld(exchange, scale)));
}
