// A window closed in the middle of a scroll (#1860). The app crashed once as a window closed: WebKit's
// display link reached the scrolling tree of a web view that was gone. The app now hides a window
// first and destroys it a few frames later (`close-window.ts`, the app's own windows only). Here,
// where a window is a page of the browser, pages on a long document are closed again and again while
// they scroll, by the wheel and by a smooth scroll the page runs itself, and the browser, and the
// window that stays, go on as before. It never crashed here before the change either: it holds
// WebKit's side of the close, not the app's order.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const LONG = Array.from(
  { length: 120 },
  (_, n) => `Paragraph ${n + 1} of a long document, long enough to scroll a good way down.`,
).join('\n\n');

const ROUNDS = 12;

/** How far the document of `page` is scrolled down. */
const scrolled = (page: Page) =>
  page.evaluate(() => document.querySelector('.rl-scroller')!.scrollTop);

/** Opens another window on the long document, as the journeys' own pages are opened. */
async function openOther(page: Page): Promise<Page> {
  const other = await page.context().newPage();
  await other.goto('/');
  await other.waitForFunction(() => window.__redlines !== undefined, undefined, {
    timeout: 60_000,
  });
  await other.evaluate((text) => window.__redlines!.controller.createWith(text), LONG);
  await other.waitForFunction(() => document.querySelectorAll('.cm-line').length > 10);
  return other;
}

test.describe('a window closed in the middle of a scroll @files', () => {
  test('closes, again and again, and the window that stays goes on (#1860)', async ({ start }) => {
    test.setTimeout(240_000);
    const j = await start({ doc: 'The window that stays.\n', tracking: false, view: 'clean' });
    const browser = j.page.context().browser();
    for (let round = 0; round < ROUNDS; round++) {
      const other = await openOther(j.page);
      const box = (await other.locator('.cm-content').boundingBox())!;
      await other.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height, 400) / 2);
      if (round % 2 === 0) {
        // The wheel: the scroll is under way, and the window closes before it ends.
        await other.mouse.wheel(0, 240);
        // The rest are still on their way when the window closes, which turns them away.
        for (let tick = 0; tick < 6; tick++) other.mouse.wheel(0, 240).catch(() => {});
      } else {
        // A smooth scroll the page runs, frame by frame, cut off by the close.
        await other.evaluate(() => {
          const scroller = document.querySelector('.rl-scroller')!;
          scroller.scrollBy({ top: 4000, behavior: 'smooth' });
        });
      }
      // It has started to move, and closes now, on its way down.
      await expect.poll(() => scrolled(other)).toBeGreaterThan(0);
      await other.close();
      expect(other.isClosed()).toBe(true);
    }
    // The browser is still there, and so is the window that stayed: it takes typing as before.
    if (browser) expect(browser.isConnected()).toBe(true);
    await j.caretAfter('stays.');
    await j.type(' Still here.', 'burst');
    expect(await j.text()).toBe('The window that stays. Still here.\n');
  });
});
