// The small windows at their own size (#2231, #2232): About Redlines with a test build's long
// version line, and setup's cards in the 560 by 440 point Preferences window, where the first start
// shows them, there also at the window zoom's largest. Each is the page at the size its window has (src-tauri/tauri.conf.json), and nothing
// in it runs past the window's edges.

import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

// The text size is the document's: About and Preferences keep their sizes at every one of them, so
// the 200% looks would draw these windows as the 100% ones do. What makes them larger is the window
// zoom, measured below in the 100% looks.
test.skip(({ textSize }) => textSize !== 1, 'the text size does not reach these windows');

/** The window's size in the app's own config, by its label. */
function windowSize(label: string): { width: number; height: number } {
  const config = JSON.parse(
    readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
  ) as { app: { windows: { label: string; width: number; height: number }[] } };
  const window = config.app.windows.find((each) => each.label === label);
  if (!window) throw new Error(`tauri.conf.json has no ${label} window`);
  return { width: window.width, height: window.height };
}

/**
 * Scroll bars as a Mac draws them when it shows them always (a mouse, a remote session): bars that
 * take their width in the box, where headless WebKit draws overlay bars that take none. For tests
 * only: the page's own style never sets them.
 */
async function classicScrollBars(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent =
        '::-webkit-scrollbar { width: 15px; height: 15px; background: #eee; }' +
        '::-webkit-scrollbar-thumb { background: #999; border-radius: 7px; }';
      document.head.append(style);
    });
  });
}

/** Every element of the page that scrolls, with how far. */
async function scrolling(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter((each) => {
        const style = getComputedStyle(each);
        return /auto|scroll/.test(style.overflowY) && each.scrollHeight > each.clientHeight;
      })
      .map(
        (each) => `${each.className || each.tagName}: ${each.scrollHeight - each.clientHeight}px`,
      ),
  );
}

/** The page in the look of the run: its scheme, with no motion. */
async function look(page: Page): Promise<void> {
  const scheme = test.info().project.name.startsWith('dark') ? 'dark' : 'light';
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
}

/** Every visible element of `root` that runs past the window's edges, by its class and text. */
async function outside(root: Locator): Promise<string[]> {
  return root.evaluate((element) => {
    const { innerWidth: width, innerHeight: height } = window;
    return [element, ...element.querySelectorAll('*')]
      .filter((each) => {
        const box = each.getBoundingClientRect();
        if (!box.width || !box.height || getComputedStyle(each).visibility === 'hidden') {
          return false;
        }
        return box.left < 0 || box.top < 0 || box.right > width + 0.5 || box.bottom > height + 0.5;
      })
      .map((each) => `${each.className || each.tagName}: ${(each.textContent ?? '').slice(0, 40)}`);
  });
}

for (const [kind, about, lines] of [
  ['a test build', { version: '0.2.0-dev', build: 'build 25 · a67e48c-20261222.0447' }, 2],
  ['a release', { version: '0.2.0', build: '1a2b3c4' }, 1],
] as const) {
  test(`About Redlines with ${kind}'s version line: the build tag whole, every button whole (#2231)`, async ({
    page,
  }) => {
    await page.setViewportSize(windowSize('about'));
    await look(page);
    // Nothing in About scrolls, even where the Mac shows scroll bars always.
    await classicScrollBars(page);
    // The app's side of the page: its name, version and build, and the mark its icon shows.
    await page.addInitScript((answer) => {
      let callbacks = 0;
      Object.assign(window, {
        __TAURI_INTERNALS__: {
          metadata: {
            currentWindow: { label: 'about' },
            currentWebview: { windowLabel: 'about', label: 'about' },
          },
          transformCallback: () => ++callbacks,
          unregisterCallback: () => {},
          invoke: (command: string) =>
            Promise.resolve(
              command === 'about'
                ? { name: 'Redlines', ...answer }
                : command === 'app_icon_mark'
                  ? 'caret'
                  : null,
            ),
        },
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
      });
    }, about);
    await page.goto('/about.html');
    const version = page.locator('#version');
    await expect(version).toHaveText(`Version ${about.version} (${about.build})`);
    // First the window: every line and the Acknowledgements button whole in it, nothing scrolled
    // (#2231: at 296 points a test build's line pushed the button out).
    await expect(page.getByRole('button', { name: 'Acknowledgements' })).toBeInViewport({
      ratio: 1,
    });
    expect(await outside(page.locator('main'))).toEqual([]);
    expect(await scrolling(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      windowSize('about').height,
    );
    // Then the line: the tag, parentheses and all, on one line, which breaks only before it.
    const lineHeight = await version.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect(Math.round((await version.boundingBox())!.height / lineHeight)).toBe(lines);
    const tag = version.locator('.rl-about-build');
    await expect(tag).toHaveText(`(${about.build})`);
    expect((await tag.boundingBox())!.height).toBeLessThanOrEqual(lineHeight + 1);
  });
}

/** Every visible element of `root` that runs past the window's left or right edge. */
async function sideways(root: Locator): Promise<string[]> {
  return root.evaluate((element) =>
    [element, ...element.querySelectorAll('*')]
      .filter((each) => {
        const box = each.getBoundingClientRect();
        return box.width && box.height && (box.left < 0 || box.right > window.innerWidth + 0.5);
      })
      .map((each) => `${each.className || each.tagName}: ${(each.textContent ?? '').slice(0, 40)}`),
  );
}

/**
 * What of a card's words and fields runs under its scroll bar, or past it: what is past the inner
 * edge of the box that scrolls.
 */
async function underTheBar(sheet: Locator): Promise<string[]> {
  return sheet.locator('.rl-onb-content').evaluate((box) => {
    const inner = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
    return [...box.querySelectorAll('*')]
      .filter((each) => {
        const rect = each.getBoundingClientRect();
        return rect.width && rect.height && rect.right > inner + 0.5;
      })
      .map((each) => `${each.className || each.tagName}: ${(each.textContent ?? '').slice(0, 40)}`);
  });
}

/** Goes through setup's cards from the first, with `check` on each: a long name, then each card. */
async function throughTheCards(sheet: Locator, check: (card: string) => Promise<void>) {
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Welcome to Redlines');
  await check('Welcome');
  await sheet.getByRole('button', { name: 'Get Started' }).press('Enter');
  await expect(sheet).toContainText('Filled in from this Mac’s account.');
  await check('Sign your changes');
  // A name longer than the field: the field keeps its width, and the card stays in the window.
  await sheet.getByLabel('Name').fill('Augusta Ada King, Countess of Lovelace and of Ockham');
  await check('a long name');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Your agents');
  await expect(
    sheet.getByRole('button', { name: 'Continue' }),
    'Continue waits until the agents are found (#2351)',
  ).toBeEnabled();
  await check('Your agents');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
  await check('Finder and Terminal');
  await sheet.getByRole('button', { name: 'Install and Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-install-result').nth(1)).toContainText('Installed');
  await check('Finder and Terminal, installed');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Try it in a real document');
  await check('Try it');
}

test("the first run's screens fit a window of Preferences' size (#2232, #2351)", async ({
  page,
}) => {
  await page.setViewportSize(windowSize('preferences'));
  await look(page);
  // As the walk of build 25 saw it: a Mac that shows scroll bars always, and the first start's
  // guess with the line that says where it came from, a row more.
  await classicScrollBars(page);
  await page.goto('/welcome.html?identity-from=account');
  const sheet = page.locator('.rl-onb');
  // Each card is whole in the window, scrolls not at all, and nothing of it is under a bar.
  await throughTheCards(sheet, async (card) => {
    expect(await outside(sheet), card).toEqual([]);
    expect(await scrolling(page), card).not.toContainEqual(
      expect.stringMatching(/^rl-onb-content/),
    );
    expect(await underTheBar(sheet), card).toEqual([]);
  });
});

// The window zoom at its largest, 200% (#2232). The app grows Preferences with the zoom, so the
// page keeps its 560 by 440 (src-tauri/src/zoom.rs, `zoomed_size`), unless the screen holds the
// window back: on a 1280 by 800 screen it is 1120 by 776 points, which leaves the page 560 by 388.
// A page zoom of 200% lays a page out as a page of half the window's points at 100% does, with
// `--rl-zoom` at 2 (the frame's units, zoom.css): that is what stands in for it here, through the
// level the app hands a new page (`__REDLINES_ZOOM__`).
for (const [screen, height] of [
  ['with room for it', windowSize('preferences').height],
  ['held to a 1280 by 800 screen', 388],
] as const) {
  test(`the first run's screens at a window zoom of 200%, ${screen}: in the window, nothing under a bar (#2232, #2351)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: windowSize('preferences').width, height });
    await look(page);
    await classicScrollBars(page);
    await page.addInitScript(() => Object.assign(window, { __REDLINES_ZOOM__: 2 }));
    await page.goto('/welcome.html?identity-from=account');
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--rl-zoom'),
      ),
    ).toBe('2');
    const sheet = page.locator('.rl-onb');
    await throughTheCards(sheet, async (card) => {
      // The card is in the window; where the window is shorter than the card, its box scrolls,
      // and what it scrolls is below until scrolled to, but nothing runs past a side.
      await expect(sheet, card).toBeInViewport({ ratio: 1 });
      expect(await sideways(sheet), card).toEqual([]);
      expect(await underTheBar(sheet), card).toEqual([]);
      // And every button can be scrolled to, and is then whole in the window.
      for (const button of await sheet.getByRole('button').all()) {
        if (!(await button.isVisible())) continue;
        await button.scrollIntoViewIfNeeded();
        await expect(button, `${card}: ${await button.textContent()}`).toBeInViewport({ ratio: 1 });
      }
    });
  });
}

test('a screen that does scroll shows its bar, and nothing under it (#2232, #2351)', async ({
  page,
}) => {
  // A window shorter than a Mac's screen ever is, so that the first question must scroll.
  await page.setViewportSize({ width: 480, height: 300 });
  await look(page);
  await page.goto('/welcome.html?identity-from=mixed');
  const sheet = page.locator('.rl-onb');
  await sheet.getByRole('button', { name: 'Get Started' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Sign your changes');
  await expect(page.locator('body.rl-welcome-cut')).toHaveCount(1);
  expect(await scrolling(page)).toContainEqual(expect.stringMatching(/^rl-onb-content/));
  // The bar is drawn all the time, not only while the words move: it takes its width beside them,
  // so that the words are laid out beside it, and never under it.
  expect(
    await sheet
      .locator('.rl-onb-content')
      .evaluate((box) => (box as HTMLElement).offsetWidth - box.clientWidth),
  ).toBeGreaterThan(0);
  expect(await underTheBar(sheet)).toEqual([]);
  // The card itself is in the window; what it scrolls is below it until scrolled to.
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: test.info().outputPath(`shots/welcome-scrolls-${test.info().project.name}.png`),
  });
});
