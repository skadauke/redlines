// Asking the Preferences window to show a pane, from another window: a failed run's line in a
// document offers to open Preferences › Agents. The request is a value in the page's storage, which
// every window of the app shares and which tells the other windows of a change (as settings.ts
// does), so it needs nothing of the app's Rust side and no capability. The window that takes it
// takes it away, and a request that waited too long was for a window that never opened.

/** The panes of the Preferences window (`PANES` in panes.ts, which a test holds this to). */
export type RequestedPane = 'general' | 'appearance' | 'editor' | 'agents' | 'shortcuts';

/**
 * What the palette asks of the Agents pane besides showing it (#1382): to open Add Agent…, or to
 * look at every agent again.
 */
/**
 * What the pane does besides showing itself: Add Agent…'s menu, another look at every agent, or
 * the sheet of one agent, by its id (a failure's button, #1878), and for a failure's Sign In…, its
 * own sign-in started there (`signIn`).
 */
export type RequestedAction = 'add' | 'check' | { agent: string; signIn?: true };

export const PANE_REQUEST_KEY = 'redlines.preferences-pane';

/** How long a request waits for a window to open before it is no request. */
export const REQUEST_MS = 10_000;

/**
 * Asks for `pane`, which a Preferences window shows as it opens, or at once if it is open, and for
 * `setting` in it (a row's label, #1879), which it scrolls to and marks.
 */
export function requestPane(
  pane: RequestedPane,
  now: number = Date.now(),
  action?: RequestedAction,
  setting?: string,
): void {
  try {
    // The time makes every request a change, which a window that is open is told of.
    localStorage.setItem(
      PANE_REQUEST_KEY,
      JSON.stringify({
        pane,
        at: now,
        ...(action ? { action } : {}),
        ...(setting ? { setting } : {}),
      }),
    );
  } catch {
    // Storage can be switched off: Preferences then opens as it would have.
  }
}

const PANES: readonly string[] = ['general', 'appearance', 'editor', 'agents', 'shortcuts'];

/** What the request last read asked besides the pane, until it is taken. */
let waitingAction: RequestedAction | null = null;
/** The setting the request last read named, until it is taken. */
let waitingSetting: string | null = null;

/** The setting the request just taken or heard of named, once: none the second time. */
export function takeRequestedSetting(): string | null {
  const setting = waitingSetting;
  waitingSetting = null;
  return setting;
}

/** The action the request just taken or heard of asked for, once: none the second time. */
export function takeRequestedAction(): RequestedAction | null {
  const action = waitingAction;
  waitingAction = null;
  return action;
}

/** The pane a stored request asks for, if it is one and is not too old. */
function paneOf(stored: string | null, now: number): RequestedPane | null {
  waitingAction = null;
  waitingSetting = null;
  if (stored === null) return null;
  let request: unknown;
  try {
    request = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof request !== 'object' || request === null) return null;
  const { pane, at, action, setting } = request as Record<string, unknown>;
  if (typeof pane !== 'string' || !PANES.includes(pane)) return null;
  if (typeof at !== 'number' || now - at > REQUEST_MS || at - now > REQUEST_MS) return null;
  if (action === 'add' || action === 'check') waitingAction = action;
  else if (typeof action === 'object' && action !== null) {
    const { agent, signIn } = action as Record<string, unknown>;
    if (typeof agent === 'string' && agent !== '') {
      waitingAction = signIn === true ? { agent, signIn } : { agent };
    }
  }
  // A row's label: short words, never markup, which only finds a row by its label.
  if (typeof setting === 'string' && setting.length > 0 && setting.length <= 80) {
    waitingSetting = setting;
  }
  return pane as RequestedPane;
}

/** Takes the request waiting, for a window that has just opened: its pane, or none. */
export function takePaneRequest(now: number = Date.now()): RequestedPane | null {
  try {
    const stored = localStorage.getItem(PANE_REQUEST_KEY);
    localStorage.removeItem(PANE_REQUEST_KEY);
    return paneOf(stored, now);
  } catch {
    return null;
  }
}

/**
 * Calls `onRequest` with the pane when a request comes while the window is open (the browser tells
 * a window of every change but its own), and takes the request away. Returns a function that
 * stops it.
 */
export function watchPaneRequests(onRequest: (pane: RequestedPane) => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key !== PANE_REQUEST_KEY) return;
    const pane = paneOf(event.newValue, Date.now());
    if (pane === null) return;
    try {
      localStorage.removeItem(PANE_REQUEST_KEY);
    } catch {
      // Left, it is too old to count soon enough.
    }
    onRequest(pane);
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
