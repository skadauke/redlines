// A setting another window asked for (#1879): a sentence that names "Preferences › Agents" opens
// this window there, and the row it named is scrolled to, given the keyboard and marked for a
// moment, so that the eye finds it. A pane can draw a row a little after it shows (the Agents pane
// asks the app about its agents first), so the row is waited for, a short while.

/** How long the mark stays before it fades. */
export const MARK_MS = 1600;
/** How long it fades for (`.rl-pref-row-unmarking` in preferences.css). */
export const FADE_MS = 600;
/** How long a row that isn't drawn yet is waited for. */
const WAIT_MS = 2000;

/** The row labelled `label` in `pane`, if it is there. */
function rowOf(pane: HTMLElement, label: string): HTMLElement | null {
  for (const row of pane.querySelectorAll<HTMLElement>('.rl-pref-row')) {
    if (row.dataset['row'] === label) return row;
  }
  return null;
}

/**
 * Scrolls `pane` to the row labelled `label`, puts the keyboard on its control and marks it. Returns
 * a function that stops waiting and takes the mark away, for a pane that changes first.
 */
export function markSetting(pane: HTMLElement, label: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | null = null;
  const mark = (row: HTMLElement) => {
    marked = row;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    row.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    const control = row.querySelector<HTMLElement>(
      '.rl-pref-control :is(select, input, button, textarea, [tabindex="0"])',
    );
    control?.focus({ preventScroll: true });
    row.classList.add('rl-pref-row-marked');
    timer = setTimeout(() => {
      // It fades, and then nothing of it is left on the row.
      row.classList.replace('rl-pref-row-marked', 'rl-pref-row-unmarking');
      timer = setTimeout(() => row.classList.remove('rl-pref-row-unmarking'), FADE_MS);
    }, MARK_MS);
  };
  const found = rowOf(pane, label);
  if (found) {
    mark(found);
    return () => {
      clearTimeout(timer);
      marked?.classList.remove('rl-pref-row-marked', 'rl-pref-row-unmarking');
    };
  }
  const watcher = new MutationObserver(() => {
    const row = rowOf(pane, label);
    if (!row) return;
    watcher.disconnect();
    clearTimeout(timer);
    mark(row);
  });
  watcher.observe(pane, { childList: true, subtree: true });
  timer = setTimeout(() => watcher.disconnect(), WAIT_MS);
  return () => {
    watcher.disconnect();
    clearTimeout(timer);
    marked?.classList.remove('rl-pref-row-marked', 'rl-pref-row-unmarking');
  };
}
