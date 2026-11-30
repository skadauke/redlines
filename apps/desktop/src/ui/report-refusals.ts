// The offer Report a Problem makes (#1562): a sheet, as the alert's (untracked-sheet.ts), that asks
// whether to put the refusals the Mac kept in the report. A report becomes a public GitHub issue,
// and the lines around a refusal are the person's document: they go in only when the person says
// so, and the person reads the report before sending it. Return is Leave Out, so that a person who
// presses it by habit gives nothing away; Include is a click, or ⌘↩. Escape cancels the report.

export type RefusalsAnswer = 'include' | 'leave-out' | 'cancel';

interface RefusalsSheetOptions {
  /** The window the sheet is attached to. */
  container: HTMLElement;
  /** How many refusals the Mac kept that it offers: the newest. */
  kept: number;
  /** How many of them the report has room for, which the link's length allows: the newest. */
  fit: number;
  /** Gives the keyboard back to the editor when the sheet closes. */
  restoreFocus: () => void;
}

export function askAboutRefusals(options: RefusalsSheetOptions): Promise<RefusalsAnswer> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'rl-sheet-backdrop';
    const sheet = document.createElement('div');
    sheet.className = 'rl-sheet rl-refusals-sheet';
    sheet.setAttribute('role', 'alertdialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'rl-refusals-title');
    sheet.setAttribute('aria-describedby', 'rl-refusals-detail');
    const title = document.createElement('div');
    title.id = 'rl-refusals-title';
    title.className = 'rl-sheet-title';
    title.textContent = 'Include your recent refusals in this report?';
    const { kept, fit } = options;
    const detail = document.createElement('div');
    detail.id = 'rl-refusals-detail';
    detail.className = 'rl-sheet-detail';
    // What it holds, and what of it the link has room for: the report's last line says the rest.
    const kept_ =
      fit >= kept
        ? `Redlines kept ${kept > 1 ? `the last ${kept} things` : 'the last thing'} it refused to do, `
        : `Redlines kept ${kept} things it refused to do. The report has room for ${
            fit > 1 ? `the newest ${fit}` : 'the newest one'
          }, `;
    detail.textContent =
      `${kept_}with the lines of your document around ${Math.min(fit, kept) > 1 ? 'each' : 'it'}. ` +
      'The report opens in your browser, and you read it before you send it.';
    const button = (text: string, extra = '') => {
      const made = document.createElement('button');
      made.type = 'button';
      made.className = `rl-sheet-button${extra}`;
      made.textContent = text;
      return made;
    };
    const cancel = button('Cancel');
    const leaveOut = button('Leave Out', ' rl-sheet-default');
    const include = button('Include');
    const buttons = document.createElement('div');
    buttons.className = 'rl-sheet-buttons';
    buttons.append(cancel, leaveOut, include);
    sheet.append(title, detail, buttons);
    backdrop.append(sheet);
    options.container.append(backdrop);
    leaveOut.focus();
    // The key that raised the sheet may still be down: its release must not answer it.
    const opened = Date.now();
    const settled = () => Date.now() - opened > 150;

    const done = (answer: RefusalsAnswer) => {
      backdrop.remove();
      options.restoreFocus();
      resolve(answer);
    };
    cancel.addEventListener('click', () => settled() && done('cancel'));
    leaveOut.addEventListener('click', () => settled() && done('leave-out'));
    include.addEventListener('click', () => settled() && done('include'));
    backdrop.addEventListener('keydown', (event) => {
      const focusable = [cancel, leaveOut, include];
      if (event.key === 'Escape') {
        event.preventDefault();
        done('cancel');
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        done('include');
      } else if (event.key === 'Enter') {
        event.preventDefault();
        done(
          event.target === include ? 'include' : event.target === cancel ? 'cancel' : 'leave-out',
        );
      } else if (event.key === 'Tab') {
        // The sheet is modal: the keyboard stays in it.
        event.preventDefault();
        const at = focusable.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.shiftKey ? -1 : 1;
        focusable[(at + step + focusable.length) % focusable.length]?.focus();
      }
    });
    // A click outside the sheet is nothing: it doesn't answer.
    backdrop.addEventListener('mousedown', (event) => {
      if (event.target === backdrop) event.preventDefault();
    });
  });
}
