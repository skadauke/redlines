// Notices: one slim line under the title bar, never a dialog, for a moment: a passing word on what
// was just done or refused, such as "Track Changes on", which then gives the line back. What the
// document says of itself, which stays until it is dismissed, is a notification instead
// (`document-notice.ts`, #1325).

const PASSING_MS = 2400;

export interface Notice {
  /** Shows a notice for a moment. */
  flash(text: string): void;
  destroy(): void;
}

export function createNotice(container: HTMLElement): Notice {
  const box = document.createElement('div');
  box.className = 'rl-notice';
  box.setAttribute('role', 'status');
  box.hidden = true;
  const text = document.createElement('span');
  box.append(text);
  container.append(box);

  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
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
      box.remove();
    },
  };
}
