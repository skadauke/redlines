// A focused thing shows its whole outline (#1868): in the onboarding's sheet, whose words scroll, a
// field's ring was cut off at the left and right, and the first color's at the left. Tab goes
// through every screen of the onboarding and every pane of Preferences, and at each stop the ring
// the page draws (an outline, with its offset) must lie inside everything that clips it.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

/** The page in the look of the run, as onboarding.spec.ts opens it. */
async function open(page: Page, url: string): Promise<void> {
  const look = test.info().project.name;
  const scheme = look.startsWith('dark') ? 'dark' : 'light';
  const textSize = look.endsWith('-200') ? 2 : 1;
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.addInitScript(
    ([appearance, textSize]) => {
      localStorage.setItem(
        'redlines.settings',
        JSON.stringify({ appearance, textSize, showWordCount: false, spellCheck: false }),
      );
    },
    [scheme, textSize] as const,
  );
  await page.goto(url);
}

/**
 * What the focused element is, and how far its outline reaches past what clips it: nothing when the
 * whole ring shows. WebKit's own ring (`outline: auto`) is drawn some 3 px wide whatever width the
 * style says.
 */
function focusedRing(): { name: string; cut: string[] } | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return null;
  const style = getComputedStyle(el);
  const name =
    `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(/\s+/)[0]}` : ''} ` +
    `"${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}"`;
  if (style.outlineStyle === 'none') return { name, cut: [] };
  const width = style.outlineStyle === 'auto' ? 3 : parseFloat(style.outlineWidth);
  if (!(width > 0)) return { name, cut: [] };
  const reach = width + Math.max(0, parseFloat(style.outlineOffset) || 0);
  const box = el.getBoundingClientRect();
  const ring = {
    left: box.left - reach,
    top: box.top - reach,
    right: box.right + reach,
    bottom: box.bottom + reach,
  };
  const cut: string[] = [];
  const over = (side: string, by: number, clipper: string) => {
    if (by > 0.5) cut.push(`${side} by ${by.toFixed(1)}px (${clipper})`);
  };
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const ps = getComputedStyle(parent);
    if (ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
    const outer = parent.getBoundingClientRect();
    const left = outer.left + parent.clientLeft;
    const top = outer.top + parent.clientTop;
    const clipper = `${parent.tagName.toLowerCase()}.${String(parent.className).split(/\s+/)[0]}`;
    if (ps.overflowX !== 'visible') {
      over('left', left - ring.left, clipper);
      over('right', ring.right - (left + parent.clientWidth), clipper);
    }
    if (ps.overflowY !== 'visible') {
      over('top', top - ring.top, clipper);
      over('bottom', ring.bottom - (top + parent.clientHeight), clipper);
    }
  }
  over('left', -ring.left, 'the window');
  over('top', -ring.top, 'the window');
  over('right', ring.right - window.innerWidth, 'the window');
  over('bottom', ring.bottom - window.innerHeight, 'the window');
  return { name, cut };
}

/**
 * Tab from where the focus is, through everything `scope` holds, until the focus leaves it or comes
 * back to where it began. Says each stop whose ring is cut, and how many stops there were. WebKit's
 * Tab stops at fields and menus only, and Option-Tab at buttons and boxes too: a sheet that moves
 * the focus itself takes Tab, a pane takes Option-Tab.
 */
async function walk(
  page: Page,
  scope: string,
  key = 'Tab',
): Promise<{ stops: number; cut: string[]; names: string[] }> {
  const cut: string[] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  let stops = 0;
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press(key);
    const inside = await page.evaluate(
      (selector) => !!document.activeElement?.closest(selector),
      scope,
    );
    if (!inside) break;
    const at = await page.evaluate(focusedRing);
    if (!at) break;
    const where = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const box = el.getBoundingClientRect();
      return `${el.tagName} ${Math.round(box.left + window.scrollX)} ${Math.round(box.top)} ${el.textContent}`;
    });
    if (seen.has(where)) break;
    seen.add(where);
    stops += 1;
    names.push(at.name);
    for (const line of at.cut) cut.push(`${at.name}: ${line}`);
  }
  return { stops, cut, names };
}

test.describe('a focused thing shows its whole outline (#1868) @views', () => {
  // The window the app shows it in is Preferences' own (560 by 440, `PREFERENCES_SIZE` in
  // src-tauri/src/zoom.rs), where the words scroll at 200%; the journeys' window is larger.
  for (const size of [
    { name: 'wide', width: 1280, height: 800 },
    { name: 'window', width: 560, height: 440 },
  ]) {
    test(`the onboarding (${size.name}): every field, swatch, box and button of its three screens`, async ({
      page,
    }) => {
      const look = test.info().project.name;
      const options = {
        scheme: look.startsWith('dark') ? 'dark' : 'light',
        textSize: look.endsWith('-200') ? 2 : 1,
      };
      const shot = (name: string) =>
        writeShot(page, test.info(), shotName(`${name}-${size.name}`, options));
      await page.setViewportSize({ width: size.width, height: size.height });
      await open(page, '/welcome.html');
      const sheet = page.locator('.rl-onb');

      // The welcome: the keys are on Get Started.
      await expect(sheet.getByRole('button', { name: 'Get Started' })).toBeFocused();
      expect((await walk(page, '.rl-onb')).cut, 'the welcome').toEqual([]);
      await sheet.getByRole('button', { name: 'Get Started' }).press('Enter');

      // 1. You: the Name field has the focus, and the keys put it there, so its ring is drawn.
      await expect(sheet.locator('.rl-onb-title')).toHaveText('Sign your changes');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(sheet.getByLabel('Name')).toBeFocused();
      expect((await page.evaluate(focusedRing))?.cut, 'the Name field').toEqual([]);
      await shot('focus-onboarding-name');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(sheet.getByRole('radio', { name: 'Red' })).toBeFocused();
      expect((await page.evaluate(focusedRing))?.cut, 'the first color').toEqual([]);
      await shot('focus-onboarding-color');
      await sheet.getByLabel('Name').focus();
      const you = await walk(page, '.rl-onb');
      expect(you.cut, 'Sign your changes').toEqual([]);
      expect(you.stops, you.names.join(', ')).toBeGreaterThanOrEqual(6);
      await sheet.getByRole('button', { name: 'Continue' }).press('Enter');

      // 2. Your agent.
      await expect(sheet.locator('select')).toBeVisible();
      // Continue waits until the agents are found (#2351), and then the keys go to the choice.
      await expect(sheet.getByRole('button', { name: 'Continue' })).toBeEnabled();
      // The keys go to the choice as the agents are found, unless they moved on first: put them
      // there, then leave and enter it by key, which always draws the ring.
      await sheet.locator('select').focus();
      await expect(sheet.locator('select')).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(sheet.locator('select')).toBeFocused();
      expect((await page.evaluate(focusedRing))?.cut, 'the agent menu').toEqual([]);
      await shot('focus-onboarding-agent');
      expect((await walk(page, '.rl-onb')).cut, 'Your agents').toEqual([]);
      await sheet.getByRole('button', { name: 'Continue' }).press('Enter');

      // 3. The installs: a box at the left edge of each row.
      await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
      await expect(sheet.locator('.rl-onb-install')).toHaveCount(2);
      await sheet.locator('.rl-onb-install input').first().focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(sheet.locator('.rl-onb-install input').first()).toBeFocused();
      expect((await page.evaluate(focusedRing))?.cut, 'the first box').toEqual([]);
      await shot('focus-onboarding-installs');
      const installs = await walk(page, '.rl-onb');
      expect(installs.cut, 'the installs').toEqual([]);
      expect(installs.stops, installs.names.join(', ')).toBeGreaterThanOrEqual(5);
    });
  }

  test('Preferences: everything Tab reaches in every pane, and in an agent’s sheet', async ({
    start,
  }) => {
    // A document is open, so that the Shortcuts pane has its commands to list.
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    await open(page, '/preferences.html');
    const tabs = page.getByRole('tab');
    await expect(tabs.first()).toBeVisible();
    const names = await tabs.allTextContents();
    expect(names.length).toBeGreaterThanOrEqual(4);
    for (const name of names) {
      await page.getByRole('tab', { name, exact: true }).click();
      // From the pane's tab, Tab goes into the pane.
      await page.getByRole('tab', { name, exact: true }).focus();
      const pane = await walk(page, '.rl-pref-pane', 'Alt+Tab');
      expect(pane.cut, `the ${name} pane`).toEqual([]);
      expect(pane.stops, `the ${name} pane has something to focus`).toBeGreaterThan(0);
      // The picture: the pane's first stop, with the keys' focus on it.
      await page.getByRole('tab', { name, exact: true }).focus();
      await page.keyboard.press('Alt+Tab');
      await writeShot(page, j.info, shotName(`focus-preferences-${name}`, j.options));
    }

    // An agent's sheet, over the Agents pane.
    await page.getByRole('tab', { name: 'Agents', exact: true }).click();
    await page.locator('.rl-agent-row').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.rl-pref-sheet')).toBeVisible();
    const sheet = await walk(page, '.rl-pref-sheet', 'Alt+Tab');
    expect(sheet.cut, 'the agent’s sheet').toEqual([]);
    expect(sheet.stops).toBeGreaterThan(1);
    await writeShot(page, j.info, shotName('focus-preferences-agent-sheet', j.options));
  });
});
