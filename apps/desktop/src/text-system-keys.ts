// ⌃⌘← and ⌃⌘→ in a window that has no Back or Forward (Preferences, Welcome, OpenClaw's setup,
// About): the Mac's text system binds both keys (the paragraph's writing direction), and the
// menu bar, which is the last document window's, has Back and Forward on them. Left alone the key
// could play the alert sound, or go Back in the window behind (#2341). These windows take it, and
// do nothing with it. A document window runs its rows instead (`installTextSystemKeys`).

/** Whether a key press is ⌃⌘← or ⌃⌘→, with no other modifier. */
export function isBackOrForwardKey(event: KeyboardEvent): boolean {
  return (
    event.metaKey &&
    event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.code === 'ArrowLeft' || event.code === 'ArrowRight')
  );
}

/**
 * Takes ⌃⌘← and ⌃⌘→ that nothing nearer took (a shortcut being recorded keeps them), on the Mac.
 * Returns a function that stops it.
 */
export function swallowBackAndForward(
  target: Window = window,
  mac = /Macintosh/.test(navigator.userAgent),
): () => void {
  if (!mac) return () => {};
  const onKey = (event: KeyboardEvent) => {
    if (!event.defaultPrevented && isBackOrForwardKey(event)) event.preventDefault();
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
