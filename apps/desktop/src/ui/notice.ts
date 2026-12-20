// Notices: one slim line under the title bar, never a dialog, for a moment: a passing word on what
// was just done or refused, such as "Track Changes on", which then gives the line back. What the
// document says of itself, and every warning, stays until it is dismissed, in a card above the line
// (`notifications.ts`, #1556): the notice's column at the top center holds both, the cards first.
// The line stays as long as its words take to read, by the app's one rule (`stayMs`, #1863), and
// while the pointer rests on it.

import { leaveWhenRead, type Leaving } from '@redlines/plugin-api/leaving';

/** The least the line stays: a word or two, such as "Zoom 110%". */
export const NOTICE_FLOOR_MS = 2400;

export interface Notice {
  /** Shows a notice for a moment. */
  flash(text: string): void;
  /**
   * The column at the top center that holds the line and, above it, the cards of the warnings and
   * refusals that stay (`createNotifications`' `top`).
   */
  readonly column: HTMLElement;
  destroy(): void;
}

export function createNotice(container: HTMLElement): Notice {
  const column = document.createElement('div');
  column.className = 'rl-notices';
  const box = document.createElement('div');
  box.className = 'rl-notice';
  box.setAttribute('role', 'status');
  box.hidden = true;
  const text = document.createElement('span');
  box.append(text);
  column.append(box);
  container.append(column);

  let leaving: Leaving | undefined;

  return {
    column,
    flash(next) {
      leaving?.stop();
      text.textContent = next;
      box.hidden = false;
      leaving = leaveWhenRead(box, next, NOTICE_FLOOR_MS, () => {
        box.hidden = true;
        text.textContent = '';
      });
    },
    destroy() {
      leaving?.stop();
      column.remove();
    },
  };
}
