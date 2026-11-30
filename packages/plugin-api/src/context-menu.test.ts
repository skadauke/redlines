// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTEXT_MENU_EVENT,
  offerContextMenu,
  type ContextMenuEntry,
  type ContextMenuOffer,
} from './context-menu.ts';

/** Ends the listeners a test put on the page (the app's, in these tests). */
let stop = new AbortController();
beforeEach(() => {
  stop = new AbortController();
});
afterEach(() => {
  stop.abort();
  document.body.replaceChildren();
});

const ROWS: ContextMenuEntry[] = [{ label: 'Go to', run: () => {} }, 'divider'];

/**
 * A right-click on a button whose own listener offers `ROWS`, as a plugin's control does. Returns
 * what the listener was told and the right-click, after its dispatch.
 */
function rightClick(): { offered: boolean | null; event: MouseEvent } {
  const button = document.createElement('button');
  document.body.append(button);
  const result: { offered: boolean | null } = { offered: null };
  button.addEventListener('contextmenu', (click) => {
    result.offered = offerContextMenu(click, ROWS);
  });
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 41,
    clientY: 17,
    button: 2,
  });
  button.dispatchEvent(event);
  return { ...result, event };
}

describe('offering a menu for a right-click (#1575)', () => {
  it('sends the rows and the pointer’s place from the element that was clicked, up the page', () => {
    const heard: { at: EventTarget | null; offer: ContextMenuOffer }[] = [];
    document.addEventListener(
      CONTEXT_MENU_EVENT,
      (offer) => {
        heard.push({ at: offer.target, offer: (offer as CustomEvent<ContextMenuOffer>).detail });
        offer.preventDefault();
      },
      { signal: stop.signal },
    );
    rightClick();
    expect(heard).toHaveLength(1);
    expect(heard[0]?.at).toBe(document.querySelector('button'));
    expect(heard[0]?.offer).toEqual({ x: 41, y: 17, entries: ROWS });
  });

  it('answers the right-click when the app drew the menu, so that the system’s never shows', () => {
    document.addEventListener(CONTEXT_MENU_EVENT, (offer) => offer.preventDefault(), {
      signal: stop.signal,
    });
    const { offered, event } = rightClick();
    expect(offered).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it('reaches the app from an element that left the page while the right-click was handled', () => {
    const heard: ContextMenuOffer[] = [];
    document.addEventListener(
      CONTEXT_MENU_EVENT,
      (offer) => {
        heard.push((offer as CustomEvent<ContextMenuOffer>).detail);
        offer.preventDefault();
      },
      { signal: stop.signal },
    );
    const button = document.createElement('button');
    document.body.append(button);
    let offered: boolean | null = null;
    button.addEventListener('contextmenu', (click) => {
      // A handle redrawn by what the right-click selected is gone from the page by now.
      button.remove();
      offered = offerContextMenu(click, ROWS);
    });
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 9,
      clientY: 8,
    });
    button.dispatchEvent(event);
    expect(offered).toBe(true);
    expect(heard).toEqual([{ x: 9, y: 8, entries: ROWS }]);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves the right-click alone where no app is listening, as in a page that embeds the editor', () => {
    const { offered, event } = rightClick();
    expect(offered).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
});
