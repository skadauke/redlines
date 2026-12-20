// How a document window goes once it may close (#1860). WebKit's display link has been seen to call
// into the scrolling tree of a web view that was already destroyed, and crash the app, when a window
// was closed: the window is hidden first, which stops its drawing, and destroyed a few frames later.
// A mitigation: the cause is WebKit's, and was never made to happen on purpose.

/** The window, as far as closing it goes: Tauri's window has both. */
export interface ClosingWindow {
  hide(): Promise<void>;
  destroy(): Promise<void>;
}

/**
 * How long a hidden window waits to be destroyed: a few frames, at 60 and at 120 Hz. WebKit may
 * stretch a hidden page's timers, which only makes the wait longer, where nobody sees it.
 */
export const QUIET_MS = 50;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Hides the window, lets its last frames pass, then destroys it. A window that can't be hidden is
 * destroyed at once, as before.
 */
export async function closeQuietly(
  win: ClosingWindow,
  wait: (ms: number) => Promise<void> = pause,
): Promise<void> {
  try {
    await win.hide();
    await wait(QUIET_MS);
  } catch (error) {
    console.error('Could not hide the window before closing it', error);
  }
  await win.destroy();
}
