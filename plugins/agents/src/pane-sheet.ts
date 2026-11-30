// A sheet of the Agents pane (#1382): one agent's details over the pane, in the window's own
// look: a header (its icon, name, what it is, its state), the rows, and a foot with Done. It is
// modal: the pane under it can't be reached by keys or by a screen reader while it is up, Tab stays
// in it, Esc and Done close it, and the focus goes back to what opened it. It lives in the pane's
// own container, so that the window drawing the pane again takes it away with the pane.

import { button, el, uniqueId } from './pane-dom.ts';

export interface PaneSheetOptions {
  /** Where the sheet goes: the pane's container, which the window clears when it draws again. */
  host: HTMLElement;
  /** What the sheet covers: it can't be reached while the sheet is up. */
  over: HTMLElement;
  /** The agent's icon, name, what it is and its state, which the caller keeps up to date. */
  header: HTMLElement;
  /** The element of the header that names the sheet, for a screen reader. */
  title: HTMLElement;
  /** The rows, drawn by the caller. */
  body: HTMLElement;
  /** A line in the foot, beside the buttons. */
  note?: string;
  /** Buttons of the foot, before Done (Remove…). */
  actions?: readonly HTMLElement[];
  /** What had the focus before the sheet came up: it gets it back. */
  returnFocus?: HTMLElement | null;
  /** Called once the sheet has closed, by whatever way. */
  onClose?: () => void;
}

export interface PaneSheet {
  element: HTMLElement;
  close(): void;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])';

/** Puts the sheet up. */
export function openPaneSheet(options: PaneSheetOptions): PaneSheet {
  const { host, over, header, title, body } = options;
  const backdrop = el('div', 'rl-pref-sheet-backdrop');
  const sheet = el('div', 'rl-pref-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.tabIndex = -1;
  if (!title.id) title.id = uniqueId();
  sheet.setAttribute('aria-labelledby', title.id);

  const done = button('Done');
  done.classList.add('rl-pref-sheet-done');
  const foot = el('div', 'rl-pref-sheet-foot');
  const lead = el('div', 'rl-pref-sheet-lead');
  if (options.actions?.length) lead.append(...options.actions);
  if (options.note) lead.append(el('span', 'rl-pref-note', options.note));
  foot.append(lead, done);

  sheet.append(header, body, foot);
  backdrop.append(sheet);
  host.append(backdrop);
  over.setAttribute('inert', '');
  over.setAttribute('aria-hidden', 'true');

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    over.removeAttribute('inert');
    over.removeAttribute('aria-hidden');
    const back = options.returnFocus;
    if (back?.isConnected) back.focus();
    options.onClose?.();
  };

  done.addEventListener('click', close);
  sheet.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // A choice that is open takes the key first, as the system's own do.
      if (event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    // Tab stays in the sheet: from its last control it goes to its first, and back.
    const controls = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (node) => !node.hidden && node.getAttribute('aria-hidden') !== 'true',
    );
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    const active = sheet.ownerDocument.activeElement;
    if (event.shiftKey && (active === first || active === sheet)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // The sheet itself has the focus: a screen reader says its name, and Tab goes to the first control.
  sheet.focus();
  return { element: sheet, close };
}
