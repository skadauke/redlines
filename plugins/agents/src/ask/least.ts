// The least height Ask's bubble can have (#1589). The bubble is as high as its text, up to the most
// the person gave it (or half the window), and the exchange scrolls past that; every other part is
// held at its own height (`flex: none`). A bubble made smaller than those parts need, then, did not
// shrink them: the exchange went to nothing, with the question and the answer in it, and the
// field and the agent row hung out of the box over the text behind.
//
// So the bubble is given a least height, the `min-height` that wins over its `max-height`: the
// parts that are not the exchange, the padding under them, and a few lines of the exchange (or all
// of it when it is shorter), so that a bubble made small still shows what was asked and answered,
// and scrolls the rest. It is read from the layout, as the parts are laid out now, and read again
// whenever one of them changes.

import { BUBBLE_EXCHANGE_FIT, BUBBLE_EXCHANGE_LEAST } from './styles.ts';

/**
 * The least height of the bubble `root`, in pixels of the window, or 0 where it isn't laid out.
 * `under` are the parts that sit under `exchange` in the column and are held at their own height,
 * `scale` is the note scale, which every length of the bubble is multiplied by, and `ceiling` is
 * about half the window, which a bubble grows to hold its text up to and scrolls it past.
 *
 * Its field and its agent row, and what sits with them, are held whatever the window. Of the
 * exchange it holds as much as half the window leaves, and no fewer than three lines, and no more
 * than four, or all of it when it is shorter.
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
  ceiling: number,
): number {
  const win = root.ownerDocument.defaultView ?? window;
  let bottom = 0;
  for (const part of under) bottom = Math.max(bottom, part.offsetTop + part.offsetHeight);
  if (bottom <= 0) return 0;
  const padding = parseFloat(win.getComputedStyle(root).paddingBottom) || 0;
  // The borders, which `clientHeight` leaves out of the box's own height.
  const borders = Math.max(0, root.offsetHeight - root.clientHeight);
  const parts = bottom - exchange.offsetHeight + padding + borders;
  const room = Math.min(
    Math.max(ceiling - parts, BUBBLE_EXCHANGE_LEAST * scale),
    BUBBLE_EXCHANGE_FIT * scale,
  );
  return Math.ceil(parts + Math.min(exchange.scrollHeight, room));
}
