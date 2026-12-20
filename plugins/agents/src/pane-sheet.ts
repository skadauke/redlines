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

  // The rows scroll inside the sheet, under a header and over a foot that stay (#1887).
  const scroller = el('div', 'rl-pref-sheet-body');
  scroller.append(body);
  sheet.append(header, scroller, foot);
  backdrop.append(sheet);
  host.append(backdrop);
  over.setAttribute('inert', '');
  over.setAttribute('aria-hidden', 'true');

  const doc = sheet.ownerDocument;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    doc.removeEventListener('keydown', onKey);
    doc.removeEventListener('focusin', onFocusIn);
    over.removeAttribute('inert');
    over.removeAttribute('aria-hidden');
    const back = options.returnFocus;
    if (back?.isConnected) back.focus();
    options.onClose?.();
  };

  done.addEventListener('click', close);
  // The window drawing the pane again takes the sheet away without closing it: it lets go then.
  const gone = () => {
    if (closed || sheet.isConnected) return closed;
    closed = true;
    doc.removeEventListener('keydown', onKey);
    doc.removeEventListener('focusin', onFocusIn);
    over.removeAttribute('inert');
    over.removeAttribute('aria-hidden');
    return true;
  };
  const newest = () =>
    doc
      .querySelectorAll('[aria-modal="true"]')
      .item(-1 + doc.querySelectorAll('[aria-modal="true"]').length) === sheet;
  const controlsOf = () =>
    [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (node) => !node.hidden && node.getAttribute('aria-hidden') !== 'true',
    );
  // Esc and Tab also work when the focus has fallen out of the sheet onto the page (WebKit without Full Keyboard Access skips buttons, so Tab from the
  // last field goes to the page).
  const handle = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      // A choice that is open takes the key first, as the system's own do.
      if (event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    // Tab stays in the sheet, and moves among its controls itself: where the browser leaves buttons
    // out of the Tab order (WebKit without Full Keyboard Access) its own next stop could be the page.
    const controls = controlsOf();
    if (!controls.length) return;
    event.preventDefault();
    const at = controls.findIndex((node) => node === doc.activeElement);
    const step = event.shiftKey ? -1 : 1;
    const next = at < 0 ? (event.shiftKey ? controls.length - 1 : 0) : at + step;
    controls[(next + controls.length) % controls.length]?.focus();
  };
  // Whatever takes the focus out of the sheet (a click on the tab strip, a Tab the browser took
  // elsewhere) gives it back.
  const onFocusIn = (event: FocusEvent) => {
    if (gone()) return;
    const target = event.target;
    // Not into another sheet (one that is up over this one has its own guard).
    if (target instanceof Element && !target.closest('[aria-modal="true"]') && newest())
      (controlsOf()[0] ?? sheet).focus();
  };
  // The sheet reads its own keys; the document, only those that fell on the page.
  const onKey = (event: KeyboardEvent) => {
    if (gone() || event.target !== doc.body || !newest()) return;
    handle(event);
  };
  sheet.addEventListener('keydown', handle);
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('focusin', onFocusIn);

  // The sheet itself has the focus: a screen reader says its name, and Tab goes to the first control.
  sheet.focus();
  return { element: sheet, close };
}
