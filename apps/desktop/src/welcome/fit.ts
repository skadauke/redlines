// The first run's window's measures and keys (#2350), apart from its page so that they are tested.

/**
 * Where the card's bottom would be with nothing in it scrolling, in the page's pixels: its bottom
 * now, and what its words hold beyond their box while the window is cut to the screen and they
 * scroll. The body is never shorter than the window, so its height can't say it.
 */
export function naturalBottom(card: HTMLElement): number {
  const content = card.querySelector<HTMLElement>('.rl-onb-content');
  const hidden = content ? Math.max(0, content.scrollHeight - content.clientHeight) : 0;
  return card.getBoundingClientRect().bottom + hidden;
}

/**
 * The card takes its keys on its backdrop, as it does over Preferences. In a window that is only
 * the card, a click on its words leaves the focus on the page's body, outside the backdrop, where
 * Escape and Tab would do nothing; this hands such a key to the backdrop, as if pressed there.
 */
export function forwardKeys(doc: Document): void {
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' && event.key !== 'Tab') return;
    // The card took it already: a screen it drew in its place is not to take it again (#2351).
    if (event.defaultPrevented) return;
    const backdrop = doc.querySelector('.rl-sheet-backdrop');
    if (!backdrop || (event.target instanceof Node && backdrop.contains(event.target))) return;
    const again = new KeyboardEvent('keydown', {
      key: event.key,
      shiftKey: event.shiftKey,
      bubbles: true,
      cancelable: true,
    });
    backdrop.dispatchEvent(again);
    if (again.defaultPrevented) event.preventDefault();
  });
}
