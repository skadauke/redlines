// The alert (design: widen, alert or disable, §3.1): a sheet that drops from the title bar, modal to
// its window, when an edit can't be tracked and the person is asked whether to make it without
// tracking. It is the one place the app interrupts; notices and notifications never do. Return and
// Escape are Cancel, so that a person who types and presses Return doesn't make an untracked edit by
// habit; Make Edit is a click, or ⌘↩.

import type {
  UntrackedAnswer,
  UntrackedAsker,
  UntrackedReason,
  UntrackedWords,
} from '@redlines/editor';
import type { UntrackedAnswers } from '../untracked-answers.ts';

/** How long the sheet waits before a key or a click answers it: the key that raised it may still
 * be down, and a Return typed fast was meant for the text. */
const SETTLE_MS = 150;

interface UntrackedSheetOptions {
  /** The window the sheet is attached to. */
  container: HTMLElement;
  /** The path of the document, which "Don't ask again" is kept for; null before it is saved. */
  path: () => string | null;
  answers: UntrackedAnswers;
  /**
   * Gives the keyboard back to the editor when the sheet closes, where it was in the editor's text
   * or nowhere. Where it was elsewhere (the review bar, whose Accept asked), it goes back there.
   */
  restoreFocus: () => void;
}

export function createUntrackedSheet(options: UntrackedSheetOptions): UntrackedAsker {
  const { container, answers } = options;
  let open = false;

  const ask = (reason: UntrackedReason, words: UntrackedWords): Promise<UntrackedAnswer> =>
    new Promise((resolve) => {
      open = true;
      // Where the keyboard was: given back there when the sheet closes, unless that is the
      // editor's text (or nothing), which the host gives back as it does (`restoreFocus`).
      const before = document.activeElement;
      const back =
        before instanceof HTMLElement && before !== document.body && !before.closest('.cm-content')
          ? before
          : null;
      const backdrop = document.createElement('div');
      backdrop.className = 'rl-sheet-backdrop';
      const sheet = document.createElement('div');
      sheet.className = 'rl-sheet';
      sheet.setAttribute('role', 'alertdialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.setAttribute('aria-labelledby', 'rl-sheet-title');
      const title = document.createElement('div');
      title.id = 'rl-sheet-title';
      title.className = 'rl-sheet-title';
      // The title says what can't be tracked, or what accepting decides, and asks (#1601).
      title.textContent = words.title;
      // A question of accepting has no detail line, and no "Don't ask again": it decides other
      // people's changes, and is asked every time (design §3.4).
      const own = reason === 'accept-pending';
      const detail = document.createElement('div');
      detail.id = 'rl-sheet-detail';
      detail.className = 'rl-sheet-detail';
      if (!own && words.detail) {
        detail.textContent = words.detail;
        sheet.setAttribute('aria-describedby', 'rl-sheet-detail');
      }
      const label = document.createElement('label');
      label.className = 'rl-sheet-check';
      const check = document.createElement('input');
      check.type = 'checkbox';
      label.append(check, document.createTextNode("Don't ask again in this document"));
      const buttons = document.createElement('div');
      buttons.className = 'rl-sheet-buttons';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'rl-sheet-button rl-sheet-default';
      cancel.textContent = 'Cancel';
      const make = document.createElement('button');
      make.type = 'button';
      make.className = 'rl-sheet-button';
      make.textContent = words.confirm ?? 'Make Edit';
      buttons.append(cancel, make);
      if (own) sheet.append(title, buttons);
      else sheet.append(title, ...(words.detail ? [detail] : []), label, buttons);
      backdrop.append(sheet);
      container.append(backdrop);
      cancel.focus();
      // The key that raised the sheet may still be down: its release must not answer it.
      const opened = Date.now();
      const settled = () => Date.now() - opened > SETTLE_MS;
      // Once it answers keys, the sheet says so (`data-ready`), for a check that presses one.
      setTimeout(() => sheet.setAttribute('data-ready', ''), SETTLE_MS + 10);

      const done = (answer: UntrackedAnswer) => {
        if (answer === 'make' && check.checked) answers.skip(options.path());
        backdrop.remove();
        open = false;
        // An element that can't take it any more (gone, hidden or disabled since: the bar after
        // its last change was accepted) leaves the keyboard on nothing: the editor takes it.
        const takes =
          back?.isConnected &&
          !back.matches(':disabled') &&
          !back.closest('[hidden]') &&
          back.checkVisibility?.() !== false;
        if (takes) back.focus();
        if (!back || document.activeElement !== back) options.restoreFocus();
        resolve(answer);
      };
      cancel.addEventListener('click', () => settled() && done('cancel'));
      make.addEventListener('click', () => settled() && done('make'));
      backdrop.addEventListener('keydown', (event) => {
        const focusable = own ? [cancel, make] : [check, cancel, make];
        // A key pressed as the sheet opens (the Return after a word typed fast) answers nothing: it
        // was meant for the text, and the sheet waits until it can have been seen.
        if (event.key === 'Escape') {
          event.preventDefault();
          if (settled()) done('cancel');
        } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (settled()) done('make');
        } else if (event.key === 'Enter' && event.target !== make) {
          event.preventDefault();
          if (settled()) done('cancel');
        } else if (event.key === 'Tab') {
          // The sheet is modal: the keyboard stays in it.
          event.preventDefault();
          const at = focusable.indexOf(document.activeElement as HTMLInputElement);
          const step = event.shiftKey ? -1 : 1;
          focusable[(at + step + focusable.length) % focusable.length]?.focus();
        }
      });
      // A click outside the sheet is nothing: it doesn't answer.
      backdrop.addEventListener('mousedown', (event) => {
        if (event.target === backdrop) event.preventDefault();
      });
    });

  return {
    ask,
    skip: () => !open && answers.skipped(options.path()),
  };
}
