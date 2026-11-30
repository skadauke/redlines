// Notices: one slim line under the title bar, never a dialog, for a moment: a passing word on what
// was just done or refused, such as "Track Changes on", which then gives the line back. What the
// document says of itself, and every warning, stays until it is dismissed, in a card above the line
// (`notifications.ts`, #1556): the notice's column at the top center holds both, the cards first.

const PASSING_MS = 2400;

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

  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    column,
    flash(next) {
      clearTimeout(timer);
      text.textContent = next;
      box.hidden = false;
      timer = setTimeout(() => {
        box.hidden = true;
        text.textContent = '';
      }, PASSING_MS);
    },
    destroy() {
      clearTimeout(timer);
      column.remove();
    },
  };
}
