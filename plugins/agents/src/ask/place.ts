// Where the bubble hangs: level with the selection, in the margin to the right of the text column,
// where the comment rail's notes are, so that it reads as a note does; and under the selection when
// the window leaves no room beside the column. It is placed in the editor's scroller, in the page's
// coordinates, so that it scrolls with the text.

import type { EditorView } from '@codemirror/view';
import { RAIL_GAP } from '@redlines/review';
import { BUBBLE_BESIDE_LEAST, BUBBLE_WIDTH } from './styles.ts';

/** The least space to the window's edge. */
export const EDGE = 16;
/** How much of a bubble that is moved stays in view at the window's foot: its top edge and its first line. */
export const GRIP_REACH = 32;
/** The space between the selection and a bubble under it. */
const BELOW = 8;

/**
 * The multiple the notes' lengths are drawn at, `--rl-note-scale` (the text size, held at 1 or
 * more), as `el` inherits it: a number the host set, or the theme's own rule, from the text size.
 */
export function noteScale(el: Element): number {
  const style = (el.ownerDocument.defaultView ?? window).getComputedStyle(el);
  const set = Number(style.getPropertyValue('--rl-note-scale').trim());
  if (Number.isFinite(set) && set > 0) return set;
  return Math.max(1, parseFloat(style.getPropertyValue('--rl-text-scale')) || 1);
}

/** The top and bottom of `from`–`to` in the window's coordinates, or null when it isn't drawn. */
function boxOf(view: EditorView, from: number, to: number): { top: number; bottom: number } | null {
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  if (start && end)
    return { top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
  // Not drawn (far from what is on screen): the block that holds it knows where it is.
  const block = view.lineBlockAt(from);
  const top = view.documentTop + block.top;
  return { top, bottom: top + block.height };
}

/**
 * What the window and the text column leave `bubble` (#1590): where the margin beside the column
 * starts, in the window's coordinates, and how much room it has from there to the window's edge,
 * for the width the bubble wants. The cap of an earlier place, which held it to the margin of that
 * time, is taken away first.
 */
function marginBeside(view: EditorView, bubble: HTMLElement) {
  const win = view.dom.ownerDocument.defaultView ?? window;
  const scroller = view.scrollDOM.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  const style = win.getComputedStyle(view.contentDOM);
  const scale = noteScale(bubble);
  // The right edge of the text column: the content's padding on its right keeps the rail's room.
  const columnRight = content.right - (parseFloat(style.paddingRight) || 0);
  bubble.style.maxWidth = '';
  // As wide as it is drawn: the person may have made it wider or narrower (#1378).
  const width = bubble.getBoundingClientRect().width || BUBBLE_WIDTH * scale;
  const beside = columnRight + RAIL_GAP * scale;
  return { scroller, content, style, scale, width, beside, room: scroller.right - EDGE - beside };
}

/**
 * Holds `bubble`, which the rail lays out in the margin beside the column, to the margin: as wide as
 * it wants, or as wide as the margin leaves it, so that it never hangs out of the window or makes
 * the page scroll across (#1590). The rail's notes start where the margin does.
 */
export function holdToMargin(view: EditorView, bubble: HTMLElement): void {
  const { room, width } = marginBeside(view, bubble);
  if (room > 0 && room < width) bubble.style.maxWidth = `${Math.floor(room)}px`;
}

/** Places `bubble` by the text `from`–`to` of `view`. */
export function placeBubble(
  view: EditorView,
  bubble: HTMLElement,
  range: { from: number; to: number },
): void {
  const box = boxOf(view, range.from, range.to);
  if (!box) return;
  const { scroller, content, style, scale, width, beside, room } = marginBeside(view, bubble);
  const originTop = scroller.top - view.scrollDOM.scrollTop;
  const originLeft = scroller.left - view.scrollDOM.scrollLeft;
  // In the margin when it leaves the room of a note, as wide as the margin if that is less than
  // the bubble wants (#1590).
  if (room >= Math.min(width, BUBBLE_BESIDE_LEAST * scale)) {
    if (room < width) bubble.style.maxWidth = `${Math.floor(room)}px`;
    bubble.style.left = `${beside - originLeft}px`;
    bubble.style.top = `${box.top - originTop}px`;
    return;
  }
  // Under the selection, within the column.
  const columnLeft = content.left + (parseFloat(style.paddingLeft) || 0);
  const left = Math.min(Math.max(columnLeft, scroller.left + EDGE), scroller.right - width - EDGE);
  bubble.style.left = `${Math.max(left, scroller.left + EDGE) - originLeft}px`;
  bubble.style.top = `${box.bottom + BELOW - originTop}px`;
}
