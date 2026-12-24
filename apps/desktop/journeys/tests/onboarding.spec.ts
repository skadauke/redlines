// The first-launch onboarding (#1206, design §5.11a), in its two windows on the dev page. The first
// three screens are the first run's own window (`/welcome.html`, #2350, where the installs only say
// so); the tour is the document window's (`/?onboarding`). Each screen and card
// has a picture in the look the run is in.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

/**
 * The page in the look of the run (what `start` does for the other journeys): its scheme and text
 * size, with a quiet window, no word count and no spelling underlines.
 */
async function open(page: Page, url: string, width = 480, height = 600): Promise<void> {
  const look = test.info().project.name;
  const scheme = look.startsWith('dark') ? 'dark' : 'light';
  const textSize = look.endsWith('-200') ? 2 : 1;
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  // The first run's window is 480 points wide (tauri.conf.json), and the tour's page is a document
  // window's size.
  if (url.startsWith('/welcome.html')) await page.setViewportSize({ width, height });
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
 * The part of the page that the first run's window shows: as tall as what it shows, as
 * src/welcome/main.ts fits the window. The pointer goes to an empty place at its top. The page is
 * clipped rather than resized, since a resize leaves WebKit's page without the keys.
 */
async function asWindow(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const height = await page.evaluate(() =>
    Math.ceil(document.querySelector('.rl-onb')!.getBoundingClientRect().bottom),
  );
  await page.mouse.move(470, 4);
  return { x: 0, y: 0, width: 480, height };
}

/**
 * A picture of the first run's window, in the light and dark looks only: the window keeps its own
 * sizes at every text size (`--rl-size-ui-frame`), so a "-200" picture would be the same pixels as
 * the 100% one. The window zoom has its own test below, which says what each screen keeps in view.
 */
async function windowShot(page: Page, name: string): Promise<void> {
  const look = test.info().project.name;
  if (look.endsWith('-200')) return;
  const clip = await asWindow(page);
  await expect.soft(page).toHaveScreenshot(`onboarding-${name}-${look}.png`, {
    clip,
    timeout: 10_000,
  });
}

/** From the welcome to the first question, by the keyboard: the keys start on Get Started. */
async function begin(page: Page): Promise<void> {
  const start = page.locator('.rl-onb').getByRole('button', { name: 'Get Started' });
  await expect(start).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.rl-onb-title')).toHaveText('Sign your changes');
}

test('the first run’s window: the welcome, the three questions and the offer, by the keyboard (#2351)', async ({
  page,
}) => {
  // Each screen is reached with the keyboard: after a mouse click WebKit draws the focus ring of the
  // select (or leaves it out) as its timing falls, and the pointer is left over whichever button
  // the next card puts there (hovered, or not). The pointer is also moved to an empty place.
  const shot = (name: string) => windowShot(page, name);
  await open(page, '/welcome.html');
  const sheet = page.locator('.rl-onb');
  await expect(sheet).toBeVisible();

  // The welcome, in the website's words.
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Welcome to Redlines');
  await expect(sheet).toContainText('See every change.');
  await expect(sheet.locator('.rl-onb-icon')).toBeVisible();
  await shot('0-welcome');
  await begin(page);

  // 1. You.
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Sign your changes');
  await expect(sheet.getByLabel('Handle')).not.toHaveValue('');
  // Your color (#1316): the theme's eight, red chosen.
  await expect(sheet.getByRole('radio')).toHaveCount(8);
  await expect(sheet.getByRole('radio', { name: 'Red' })).toBeChecked();
  await shot('1-you');
  // Tab goes from the fields to the swatches, at the chosen one, and an arrow chooses the next.
  await sheet.getByLabel('Handle').press('Tab');
  await expect(sheet.getByRole('radio', { name: 'Red' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sheet.getByRole('radio', { name: 'Violet' })).toBeChecked();
  await shot('1-you-violet');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  // Continue saved it with the name, as Preferences would.
  expect(await page.evaluate(() => localStorage.getItem('redlines.settings'))).toContain(
    '"authorColor":2',
  );

  // 2. Your agent.
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Your agents');
  await expect(sheet.locator('select')).toBeVisible();
  // The card focuses the select itself once the agents are found, and WebKit draws its ring or not
  // as its timing falls (the runner's pictures differ): leave and enter it by key, which always
  // draws the ring.
  await expect(sheet.locator('select')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(sheet.locator('select')).toBeFocused();
  expect(await sheet.locator('select').evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  await expect(sheet.getByRole('checkbox', { name: 'Teach them Redlines' })).toBeChecked();
  await shot('2-agent');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');

  // 3. Finder and Terminal: the two rows, then what each install said.
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
  await expect(sheet.locator('.rl-onb-install')).toHaveCount(2);
  await shot('3-setup');
  await sheet.getByRole('button', { name: 'Install and Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-install-result').nth(1)).toContainText('Installed');
  await shot('3-setup-done');
  await expect(sheet.getByRole('button', { name: 'Continue' })).toBeFocused();
  await page.keyboard.press('Enter');

  // The offer: the document to try it in.
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Try it in a real document');
  await expect(sheet.getByRole('button', { name: 'Try It' })).toBeFocused();
  await shot('4-try');
  await page.keyboard.press('Enter');
  await expect(page.locator('.rl-sheet-backdrop')).toHaveCount(0);
  // It tells the document window, which then runs the tour, and is done for good.
  expect(await page.evaluate(() => localStorage.getItem('redlines.onboarding'))).toBe('done');
  expect(await page.evaluate(() => localStorage.getItem('redlines.welcome-result'))).toContain(
    'finished',
  );
});

test('the extras say the Quick Look preview is on already, and ask nothing for it (#1872)', async ({
  page,
}) => {
  // The dev page's `?quick-look=on` answers as a Mac where both extensions are on.
  await open(page, '/welcome.html?quick-look=on');
  const sheet = page.locator('.rl-onb');
  await begin(page);
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Your agents');
  await expect(
    sheet.getByRole('button', { name: 'Continue' }),
    'Continue waits until the agents are found (#2351)',
  ).toBeEnabled();
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
  const box = sheet.getByRole('checkbox', { name: 'Quick Look preview' });
  await expect(box).toBeDisabled();
  await expect(box).toBeChecked();
  const row = sheet
    .locator('.rl-onb-install')
    .filter({ has: page.getByRole('checkbox', { name: 'Quick Look preview' }) });
  await expect(row).toContainText('Already on.');
  await expect(row).not.toContainText('System Settings');
  await windowShot(page, '3-setup-on');
  // Install leaves it as it was.
  await sheet.getByRole('button', { name: 'Install and Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-install-result').nth(1)).toContainText('Installed');
  await expect(row).toContainText('Already on.');
});

for (const [query, said] of [
  [
    'fails',
    'System Settings is open at the Quick Look extensions: turn on Redlines Quick Look and Redlines Thumbnails there.',
  ],
  [
    'elsewhere',
    'Only the Redlines in Applications turns these on, and this copy runs from somewhere else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines Thumbnails in System Settings.',
  ],
] as const) {
  test(`the extras say where to turn Quick Look on when the app can’t (${query}, #1872)`, async ({
    page,
  }) => {
    // `fails`: turning them on didn't take; `elsewhere`: a copy that isn't the installed one.
    await open(page, `/welcome.html?quick-look=${query}`);
    const sheet = page.locator('.rl-onb');
    await begin(page);
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Your agents');
    await expect(
      sheet.getByRole('button', { name: 'Continue' }),
      'Continue waits until the agents are found (#2351)',
    ).toBeEnabled();
    await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
    await sheet.getByRole('button', { name: 'Install and Continue' }).press('Enter');
    const row = sheet
      .locator('.rl-onb-install')
      .filter({ has: page.getByRole('checkbox', { name: 'Quick Look preview' }) });
    await expect(row.locator('.rl-onb-install-result')).toHaveText(said);
    await expect(sheet.locator('.rl-onb-install-result').nth(1)).toContainText('Installed');
    await windowShot(page, `3-setup-${query}`);
  });
}

for (const [source, said] of [
  ['git', 'Filled in from your git settings.'],
  ['account', 'Filled in from this Mac’s account.'],
  ['mixed', 'The name is from this Mac’s account, the handle from your git settings.'],
  ['none', null],
] as const) {
  test(`the first step says where the name and handle came from (${source}, #1869)`, async ({
    page,
  }) => {
    // A fresh profile (no name in Preferences); the dev page answers as the app does on a Mac
    // where they come from `source`.
    await open(page, `/welcome.html?identity-from=${source}`);
    const sheet = page.locator('.rl-onb');
    await begin(page);
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Sign your changes');
    const from = sheet.locator('.rl-onb-from');
    if (said === null) {
      await expect(sheet.getByLabel('Name')).toHaveValue('Me');
      await expect(from).toHaveCount(0);
    } else {
      await expect(sheet.getByLabel('Name')).toHaveValue('Ada Lovelace');
      await expect(from).toHaveText(said);
    }
    await windowShot(page, `1-you-from-${source}`);
    if (said === null) return;
    // VoiceOver reads it with each field.
    await expect(sheet.getByLabel('Name')).toHaveAccessibleDescription(said);
    await expect(sheet.getByLabel('Handle')).toHaveAccessibleDescription(said);
    // Edited, the line goes: it would no longer be true. Its line stays, so Continue doesn't move.
    const continueButton = sheet.getByRole('button', { name: 'Continue' });
    const before = await continueButton.boundingBox();
    await sheet.getByLabel('Handle').press('End');
    await page.keyboard.type('x');
    await expect(from).toBeHidden();
    await expect(sheet.getByLabel('Handle')).toHaveAccessibleDescription('');
    expect(await continueButton.boundingBox()).toEqual(before);
  });
}

test('Skip Setup ends the first run from the welcome, and says it was skipped', async ({
  page,
}) => {
  await open(page, '/welcome.html');
  await page.locator('.rl-onb').getByRole('button', { name: 'Skip Setup' }).click();
  await expect(page.locator('.rl-sheet-backdrop')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('redlines.welcome-result'))).toContain(
    'skipped',
  );
});

test('the first run’s window hides what is hidden, whatever its display (#2351)', async ({
  page,
}) => {
  await open(page, '/welcome.html');
  await begin(page);
  // The agents' screen hides its list, its choice and the skill's row until the agents are found:
  // each has a display of its own (grid, flex), which the window's `[hidden]` rule must beat.
  const shown = await page.evaluate(() => {
    const sheet = document.querySelector('.rl-onb')!;
    return ['rl-onb-agents', 'rl-onb-pick', 'rl-onb-install'].map((name) => {
      const el = document.createElement('div');
      el.className = name;
      el.hidden = true;
      sheet.append(el);
      const display = getComputedStyle(el).display;
      el.remove();
      return `${name}: ${display}`;
    });
  });
  expect(shown).toEqual(['rl-onb-agents: none', 'rl-onb-pick: none', 'rl-onb-install: none']);
});

test('every screen shows whole in the first run’s window, nothing scrolls, Skip Setup leads its buttons (#1323, #2350, #2351)', async ({
  page,
}) => {
  const look = test.info().project.name;
  await open(page, '/welcome.html');
  const sheet = page.locator('.rl-onb');
  /** The window, fitted to the screen, shows all of it: nothing scrolls, the buttons on one row. */
  const fits = async (screen: string) => {
    const clip = await asWindow(page);
    // The window is as tall as the card, and nothing inside the card scrolls.
    const scrolls = await page.evaluate(() => {
      const content = document.querySelector('.rl-onb-content')!;
      return content.scrollHeight - content.clientHeight;
    });
    expect(scrolls, `${screen}: nothing scrolls`).toBe(0);
    // The card starts at the window's top, and the window is no taller than a screen of a small Mac.
    expect(
      await page.evaluate(() => document.querySelector('.rl-onb')!.getBoundingClientRect().top),
      `${screen}: the card is the window`,
    ).toBe(0);
    expect(clip.height, `${screen}: the window fits a small screen`).toBeLessThanOrEqual(700);
    const boxes = await sheet.locator('.rl-sheet-buttons button').evaluateAll((buttons) =>
      buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return { name: b.textContent, top: r.top, right: r.right };
      }),
    );
    // The offer leads with the empty document in its place.
    const lead = screen === '4-try' ? 'New Empty Document' : 'Skip Setup';
    expect(boxes.map((b) => b.name)[0], `${screen}: ${lead} leads the row`).toBe(lead);
    for (const box of boxes) {
      expect(box.right, `${screen}: ${box.name} is inside the window`).toBeLessThanOrEqual(480);
      expect(box.top, `${screen}: ${box.name} is on the row`).toBe(boxes[0]!.top);
    }
    // Skip Setup is a button like the others, not link text.
    const skip = sheet.locator('.rl-onb-skip-all');
    expect(await skip.evaluate((b) => getComputedStyle(b).textDecorationLine)).toBe('none');
    await page.screenshot({
      clip,
      path: test.info().outputPath(`shots/onboarding-fit-${screen}-${look}.png`),
    });
  };
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Welcome to Redlines');
  await fits('0-welcome');
  await begin(page);
  await fits('1-you');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('select')).toBeVisible();
  await fits('2-agent');
  await sheet.getByRole('button', { name: 'Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
  await fits('3-setup');
  await sheet.getByRole('button', { name: 'Install and Continue' }).press('Enter');
  await expect(sheet.locator('.rl-onb-install-result').nth(1)).toContainText('Installed');
  await fits('3-setup-done');
  await page.keyboard.press('Enter');
  await expect(sheet.locator('.rl-onb-title')).toHaveText('Try it in a real document');
  await fits('4-try');
});

test('at a window zoom of 200% on a small screen, every screen’s buttons stay in view and its words scroll (#2350)', async ({
  page,
}) => {
  // The window is 480 points wide at every zoom times the zoom, so its page is 480 pixels wide
  // at 200% too; a page 240 wide is a window the zoom didn't widen, the worst a screen narrower
  // than 960 points leaves. 417 pixels is a 13-inch Mac's 835 points of visible height at 200%:
  // the app cuts the window there (`fit_welcome`), as the page's own height cuts it here.
  for (const width of [480, 240]) {
    await open(page, '/welcome.html', width, 417);
    const sheet = page.locator('.rl-onb');
    const inView = async (screen: string) => {
      // Let the card's size settle, and the page say whether it is cut.
      await page.waitForTimeout(100);
      const seen = await page.evaluate(() => {
        const content = document.querySelector('.rl-onb-content')!;
        const buttons = [...document.querySelectorAll('.rl-onb .rl-sheet-buttons button')].map(
          (b) => b.getBoundingClientRect(),
        );
        return {
          pageScrolls: document.scrollingElement!.scrollHeight - window.innerHeight,
          wordsHidden: content.scrollHeight - content.clientHeight,
          wordsScroll: getComputedStyle(content).overflowY,
          cut: document.body.classList.contains('rl-welcome-cut'),
          lowest: Math.max(...buttons.map((r) => r.bottom)),
          rightmost: Math.max(...buttons.map((r) => r.right)),
        };
      });
      const at = `${width}: ${screen}`;
      expect(seen.pageScrolls, `${at}: the window itself never scrolls`).toBeLessThanOrEqual(0);
      expect(seen.lowest, `${at}: the buttons are in view`).toBeLessThanOrEqual(417);
      expect(seen.rightmost, `${at}: the buttons are in view`).toBeLessThanOrEqual(width);
      if (seen.wordsHidden > 0) {
        expect(seen.cut, `${at}: cut to the screen`).toBe(true);
        expect(seen.wordsScroll, `${at}: the words scroll`).toBe('auto');
      }
    };
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Welcome to Redlines');
    await inView('0-welcome');
    await sheet.getByRole('button', { name: 'Get Started' }).click();
    await inView('1-you');
    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.locator('select')).toBeVisible();
    await inView('2-agent');
    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
    await inView('3-setup');
    await sheet.getByRole('button', { name: 'Back' }).click();
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Your agents');
    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Finder and Terminal');
    await page.keyboard.press('Escape');
    await expect(sheet.locator('.rl-onb-title')).toHaveText('Try it in a real document');
    await inView('4-try');
    if (width === 240) {
      await page.screenshot({
        path: test
          .info()
          .outputPath(`shots/onboarding-cut-3-setup-${test.info().project.name}.png`),
      });
    }
  }
});

test('the tour, by the keyboard alone: a change, the views and back, Bo’s change, and done (#2351)', async ({
  page,
}) => {
  const look = test.info().project.name;
  const shot = async (name: string) => {
    await page.mouse.move(700, 795);
    await expect.soft(page).toHaveScreenshot(`onboarding-${name}-${look}.png`, { timeout: 10_000 });
  };
  await open(page, '/?onboarding');
  const card = page.locator('.rl-tour-card');
  // The tour is in Welcome to Redlines, with Track Changes on.
  await expect(page.locator('.rl-title')).toHaveText('Welcome to Redlines');

  // 1. Make a change: the card points at the pen, and the keys are in the document.
  await expect(card).toHaveAttribute('aria-label', 'Make a change');
  await expect(card.locator('.rl-onb-step')).toHaveText('1 of 4');
  await expect(page.locator('[data-tour="pen"]')).toHaveClass(/rl-tour-target/);
  await expect(page.locator('.cm-content')).toBeFocused();
  await shot('4a-change');
  // Typed where a person might, between Bo’s first change and the next: the third card’s keys go
  // to the change it points at from there too.
  const reject = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('.cm-content')!, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf('accept or reject');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at + 'accept or reject'.length - 1);
      range.setEnd(node, at + 'accept or reject'.length);
      const box = range.getBoundingClientRect();
      return { x: box.right - 1, y: box.top + box.height / 2 };
    }
    return null;
  });
  expect(reject).not.toBeNull();
  await page.mouse.click(reject!.x, reject!.y);
  await page.keyboard.type(' Hi');
  await expect(card.locator('.rl-tour-done')).toContainText('That’s your change');
  await shot('4a-change-done');

  // 2. Switch views, by their keys, and back to Redlines: a tick for each.
  await expect(card).toHaveAttribute('aria-label', 'Switch views');
  await expect(page.locator('[data-tour="views"]')).toHaveClass(/rl-tour-target/);
  await shot('4b-views');
  for (const key of ['Alt+Meta+1', 'Alt+Meta+3', 'Alt+Meta+2']) await page.keyboard.press(key);
  await expect(card.locator('.rl-tour-tick.is-seen')).toHaveText([
    'Clean, seen',
    'Plain, seen',
    'Redlines, seen',
  ]);
  await shot('4b-views-done');

  // 3. Bo's change, both its parts ringed, the card under its paragraph and the keyboard way named:
  // the caret put before it, so that the card’s keys, as it says them, accept it.
  await expect(card).toHaveAttribute('aria-label', 'Accept or reject');
  await expect(card).toContainText('or press ⌥⌘] and then A');
  // Its struck text and its new text, both ringed.
  const parts = page.locator('.rl-tour-target');
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toHaveText('every edit');
  await expect(parts.nth(1)).toHaveText('each change');
  const lowest = Math.max(
    ...(await parts.evaluateAll((all) => all.map((part) => part.getBoundingClientRect().bottom))),
  );
  expect((await card.boundingBox())!.y).toBeGreaterThan(lowest);
  await shot('4c-decide');
  await page.keyboard.press('Alt+Meta+BracketRight');
  const review = page.getByRole('dialog', { name: 'Review changes' });
  await expect(review).toContainText('Replaced “every edit” with “each change”');
  await page.keyboard.press('a');
  await expect(card.locator('.rl-tour-done')).toBeVisible();
  // The change is gone from the page: the card stands in the middle, not in a corner.
  await expect(card).toHaveClass(/rl-tour-card-free/);
  await page.screenshot({
    path: test.info().outputPath(`shots/onboarding-4c-decided-${look}.png`),
  });

  // 4. Done, in the middle of the window, takes the keys; Review Changes, which the step opened, is
  // put away.
  await expect(card).toHaveAttribute('aria-label', 'You’re all set');
  await expect(review).toBeHidden();
  await expect(card.getByRole('button', { name: 'Done' })).toBeFocused();
  const box = (await card.boundingBox())!;
  const size = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThan(2);
  await shot('4d-done');
  await page.keyboard.press('Enter');
  await expect(page.locator('.rl-tour-card')).toHaveCount(0);
  await expect(page.locator('.rl-tour-target')).toHaveCount(0);
});

test('the tour ends with Esc from the document, and Next goes on without waiting (#2351)', async ({
  page,
}) => {
  await open(page, '/?onboarding');
  const card = page.locator('.rl-tour-card');
  await expect(card).toHaveAttribute('aria-label', 'Make a change');
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card).toHaveAttribute('aria-label', 'Switch views');
  await page.locator('.cm-content').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rl-tour-card')).toHaveCount(0);
});

test('the tour by ⌥⌘Return, as a screen reader hears it (#2351)', async ({ page }) => {
  await open(page, '/?onboarding');
  const card = page.locator('.rl-tour-card');
  const spoken = page.locator('.rl-tour-spoken[aria-live="polite"]');
  await expect(card).toHaveAttribute('aria-label', 'Make a change');
  await expect(spoken).toContainText('Make a change, 1 of 4. Track Changes is on.');
  await expect(card.locator('.rl-tour-keys')).toHaveText('⌥⌘↩ Next · Esc Skip Tour');
  // The keys are in the document, and ⌥⌘Return presses Next there.
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('Alt+Meta+Enter');
  await expect(card).toHaveAttribute('aria-label', 'Switch views');
  await expect(spoken).toContainText('Switch views, 2 of 4.');
  await page.keyboard.press('Alt+Meta+Enter');
  await expect(spoken).toContainText('or press ⌥⌘] and then A.');
  await page.keyboard.press('Alt+Meta+Enter');
  await expect(card.getByRole('button', { name: 'Done' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(spoken).toHaveCount(0);
});

test('the tour’s third card by the mouse: the change’s hover card is over the tour’s card (#2351)', async ({
  page,
}) => {
  await open(page, '/?onboarding');
  const card = page.locator('.rl-tour-card');
  await expect(card).toHaveAttribute('aria-label', 'Make a change');
  await page.keyboard.press('Alt+Meta+Enter');
  await page.keyboard.press('Alt+Meta+Enter');
  await expect(card).toHaveAttribute('aria-label', 'Accept or reject');
  const change = page.locator('.cm-content [data-mark="b4qd"]').last();
  await change.hover();
  const hover = page
    .locator('.cm-tooltip-hover')
    .filter({ has: page.getByRole('button', { name: 'Accept' }) });
  const accept = hover.getByRole('button', { name: 'Accept' });
  await expect(accept).toBeVisible();
  // What is drawn on top at the middle of Accept is the hover card: the tour's card (z-index 410)
  // is under CodeMirror's hover card wherever the two meet.
  const box = (await accept.boundingBox())!;
  await expect
    .poll(() =>
      page.evaluate(
        ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.cm-tooltip-hover'),
        [box.x + box.width / 2, box.y + box.height / 2],
      ),
    )
    .toBe(true);
  await accept.click();
  await expect(card.locator('.rl-tour-done')).toContainText('Decided');
  await expect(card).toHaveAttribute('aria-label', 'You’re all set', { timeout: 5000 });
});
