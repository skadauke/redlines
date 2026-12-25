// Preferences › Agents with a scroll bar that is always shown (#2256): nothing is drawn to the right
// of the pane's scroll bar, or over it, at any height or window zoom, at the top, the middle and the
// bottom of the pane. The page's WebKit draws overlay scroll bars, so a classic one of 15 px is
// given to it, as "Show scroll bars: Always" gives the app's.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const CLASSIC = `
  ::-webkit-scrollbar { width: 15px; height: 15px; background: Canvas; }
  ::-webkit-scrollbar-thumb { background: GrayText; border: 4px solid Canvas; border-radius: 8px; }
`;

/** What is drawn over the pane's scroll bar or to its right: every element outside the pane's
 * scrolled content (whose own box clips it there) with a visible box in that strip. */
async function overTheBar(prefs: Page): Promise<string[]> {
  return prefs.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('.rl-pref-pane:not([hidden])')!;
    const box = pane.getBoundingClientRect();
    const bar = pane.offsetWidth - pane.clientWidth;
    // The strip from the scroll bar's left edge to the window's right edge, over the pane's height.
    const left = box.left + pane.clientLeft + pane.clientWidth;
    const found: string[] = [];
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      if (el === pane || el.contains(pane)) continue;
      const style = getComputedStyle(el);
      // Inside the pane, only what escapes its clip (a fixed box) can draw there.
      if (pane.contains(el) && style.position !== 'fixed') continue;
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (Number(style.opacity) === 0) continue;
      for (const rect of el.getClientRects()) {
        if (rect.width === 0 || rect.height === 0) continue;
        const across = rect.right > left && rect.left < window.innerWidth;
        const down = rect.bottom > box.top && rect.top < box.bottom;
        if (across && down) {
          found.push(`${el.tagName.toLowerCase()}.${el.className} at ${Math.round(rect.left)}`);
          break;
        }
      }
    }
    return bar > 0 ? found : ['no scroll bar'];
  });
}

test.describe('the Agents pane with its scroll bar always shown (#2256) @views', () => {
  for (const [width, height] of [
    [560, 420],
    [720, 600],
    [900, 800],
  ] as const) {
    test(`nothing beside the scroll bar, ${width}×${height}, at every zoom and scroll`, async ({
      start,
    }) => {
      const j = await start({ doc: 'The importer ships in April.\n', tracking: false });
      const prefs = await j.page.context().newPage();
      await prefs.setViewportSize({ width, height });
      await prefs.goto('/preferences.html?oc=card,command&node=connected');
      await prefs.emulateMedia({ colorScheme: j.options.scheme });
      await prefs.addStyleTag({ content: CLASSIC });
      await prefs.getByRole('tab', { name: 'Agents' }).click();
      await expect(prefs.locator('.rl-agent-row').first()).toBeVisible();
      for (const zoom of [1, 1.25, 1.5]) {
        await prefs.evaluate((z) => {
          document.documentElement.style.zoom = String(z);
        }, zoom);
        const pane = prefs.locator('.rl-pref-pane:not([hidden])');
        // WebKit gives a scroller the styled scroll bar when its overflow is set again.
        await pane.evaluate((el: HTMLElement) => {
          el.style.overflowY = 'hidden';
          void el.offsetWidth;
          el.style.overflowY = '';
        });
        const room = await pane.evaluate((el) => el.scrollHeight - el.clientHeight);
        if (zoom === 1.5 && height === 420) {
          expect(room, 'the pane scrolls here').toBeGreaterThan(0);
        }
        for (const [where, part] of [
          ['top', 0],
          ['middle', 0.5],
          ['bottom', 1],
        ] as const) {
          await pane.evaluate((el, p) => {
            el.scrollTop = (el.scrollHeight - el.clientHeight) * p;
          }, part);
          await prefs.waitForTimeout(50);
          if (room === 0 && where !== 'top') continue;
          expect(await overTheBar(prefs), `${zoom * 100}%, ${where}`).toEqual(
            room > 0 ? [] : ['no scroll bar'],
          );
          if (where !== 'middle') {
            const at = `${width}x${height}-${zoom * 100}-${where}`;
            await writeShot(prefs, j.info, shotName(`prefs-agents-bar-${at}`, j.options));
          }
        }
      }
    });
  }
});
