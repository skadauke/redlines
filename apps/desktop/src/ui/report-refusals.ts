// The offer Report a Problem makes (#1562): a sheet, as the alert's (untracked-sheet.ts), that asks
// whether to put the refusals the Mac kept in the report. A report becomes a public GitHub issue,
// and the lines around a refusal are the person's document: they go in only when the person says
// so, and the person reads the report before sending it. Return is Leave Out, so that a person who
// presses it by habit gives nothing away; Include is a click, or ⌘↩. Escape cancels the report.

export type RefusalsAnswer = 'include' | 'leave-out' | 'cancel';

interface RefusalsSheetOptions {
  /** The window the sheet is attached to. */
  container: HTMLElement;
  /** How many refusals the report may hold: the newest the Mac kept. */
  count: number;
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
    const many = options.count > 1;
    const detail = document.createElement('div');
    detail.id = 'rl-refusals-detail';
    detail.className = 'rl-sheet-detail';
    detail.textContent =
      `Redlines kept ${many ? `the last ${options.count} things` : 'the last thing'} it refused to do, ` +
      `with the lines of your document around ${many ? 'each' : 'it'}. ` +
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
