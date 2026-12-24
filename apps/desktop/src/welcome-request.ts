// The first-launch onboarding spans two windows (#1206, #2350, design §5.11a): the first run's own
// window (welcome/main.ts), which holds the app's install commands, runs its welcome, questions and offer,
// and the document window, which opened it, runs the tour. The first run's window leaves how it
// ended in the page's storage, which every window of the app shares, for the document window. It
// needs nothing of the app's Rust side and no capability.

export const WELCOME_RESULT_KEY = 'redlines.welcome-result';

/** How the first run's screens ended: through all three, or skipped from one. */
export type WelcomeResult = 'finished' | 'skipped';

/** Leaves how the first run's screens ended, for the window that opened them. */
export function reportWelcome(result: WelcomeResult, now: number = Date.now()): void {
  try {
    localStorage.setItem(WELCOME_RESULT_KEY, JSON.stringify({ result, at: now }));
  } catch {
    // The window that asked then waits for nothing: no tour, which is harmless.
  }
}

/** Calls `onResult` with how the first run's screens ended, once. Returns a function that stops it. */
export function watchWelcomeResult(onResult: (result: WelcomeResult) => void): () => void {
  const stop = () => window.removeEventListener('storage', listener);
  const listener = (event: StorageEvent) => {
    if (event.key !== WELCOME_RESULT_KEY || event.newValue === null) return;
    try {
      const { result } = JSON.parse(event.newValue) as { result?: unknown };
      if (result !== 'finished' && result !== 'skipped') return;
      stop();
      localStorage.removeItem(WELCOME_RESULT_KEY);
      onResult(result);
    } catch {
      // Not ours.
    }
  };
  window.addEventListener('storage', listener);
  return stop;
}
