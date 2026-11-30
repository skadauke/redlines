// The room the top center's column takes (#1556), kept two ways. It never meets the find bar: the
// bar floats at the top right over the page, and a card of a warning that stays under it could not
// be read or dismissed, so while the two would overlap the column sits below the bar, and goes back
// when Find closes or the bar is moved away. And the editor keeps text clear of it: the column's
// height is added to the editor's top scroll margin while a card shows, so a caret moved or typed
// toward the top is never under a card.

import { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { FIND_BAR_EVENT } from '@redlines/find';

/** The space between the find bar and the column that sits below it, in px. */
export const BELOW_FIND_GAP = 8;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * How far down the column goes to clear the find bar: 0 when the bar is not over what the column
 * draws, else enough to put it below the bar. `drawn` is what the column draws where it rests, the
 * span of its cards and the height they take.
 */
export function shiftBelowFind(drawn: Box | null, bar: Box | null): number {
  if (!drawn || !bar) return 0;
  const sideways = bar.left < drawn.right && bar.right > drawn.left;
  const down = bar.top < drawn.bottom && bar.bottom > drawn.top;
  return sideways && down ? Math.max(0, bar.bottom + BELOW_FIND_GAP - drawn.top) : 0;
}

const SHIFT = '--rl-notices-shift';

export interface NoticeRoom {
  /** The editor's top scroll margin for the column, to add to the editor. */
  readonly margin: Extension;
  /** Measures again, after something the column's place depends on changed. */
  update(): void;
  destroy(): void;
}

export function createNoticeRoom(column: HTMLElement, scroller: HTMLElement): NoticeRoom {
  const doc = column.ownerDocument;
  const win = doc.defaultView ?? window;
  const shift = () => Number.parseFloat(column.style.getPropertyValue(SHIFT)) || 0;

  /** What the column draws, where it rests (not shifted), or null when it draws nothing. */
  function drawn(): Box | null {
    let box: Box | null = null;
    for (const el of column.querySelectorAll<HTMLElement>('.rl-notification, .rl-notice')) {
      if (el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      box = box
        ? {
            left: Math.min(box.left, r.left),
            right: Math.max(box.right, r.right),
            top: Math.min(box.top, r.top),
            bottom: Math.max(box.bottom, r.bottom),
          }
        : { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }
    if (!box) return null;
    const s = shift();
    return { ...box, top: box.top - s, bottom: box.bottom - s };
  }

  function update(): void {
    const bar = doc.querySelector<HTMLElement>('.rl-find-bar')?.getBoundingClientRect() ?? null;
    const next = shiftBelowFind(drawn(), bar);
    if (next === shift()) return;
    if (next) column.style.setProperty(SHIFT, `${next}px`);
    else column.style.removeProperty(SHIFT);
  }

  /** The bottom of the column's cards, below the top of the scroller, while a card shows. */
  const room = (): { top: number } | null => {
    const cards = column.querySelector('.rl-notifications-top .rl-notification');
    if (!cards) return null;
    const rect = column.getBoundingClientRect();
    if (!rect.height) return null;
    return { top: Math.max(0, rect.bottom - scroller.getBoundingClientRect().top) };
  };
  // The find bar sits at the room the host keeps, not below this one: it gives way to it instead.
  const margin = Object.assign(() => room(), { rlBelowFind: true });

  const onChange = () => update();
  doc.addEventListener(FIND_BAR_EVENT, onChange);
  win.addEventListener('resize', onChange);
  const mutations = new MutationObserver(onChange);
  mutations.observe(column, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden'],
  });
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onChange);
  sizes?.observe(column);

  return {
    margin: EditorView.scrollMargins.of(margin),
    update,
    destroy() {
      doc.removeEventListener(FIND_BAR_EVENT, onChange);
      win.removeEventListener('resize', onChange);
      mutations.disconnect();
      sizes?.disconnect();
    },
  };
}
