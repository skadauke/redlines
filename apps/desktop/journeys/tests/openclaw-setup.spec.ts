// The OpenClaw setup in a window of its own (openclaw-setup.html): larger than Preferences, with the
// sheet's steps in a column that reads well. The page has scripted answers (src/preferences/
// dev-openclaw.ts); what is looked at is the layout of each step, and that Cancel finishes the
// sheet. In the app the window is closed by it, which a plain page can't do.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

/**
 * The step's last row (Cancel, Back and the step's main button) is in the window, and the agent's
 * name field is as high as the setup code's (#1859): at the window's size the step used to run past
 * its foot, and squeezed the name to a bar.
 */
async function expectStepFits(page: Page): Promise<void> {
  const view = page.viewportSize();
  const foot = await page.locator('.rl-oc-foot').boundingBox();
  expect(foot, 'the foot is drawn').not.toBeNull();
  expect((foot?.y ?? 0) + (foot?.height ?? 0), 'the foot is in view').toBeLessThanOrEqual(
    view?.height ?? 0,
  );
  const heights = await page
    .locator('input.rl-oc-field')
    .evaluateAll((fields) => fields.map((field) => (field as HTMLElement).offsetHeight));
  expect(new Set(heights).size, `the fields' heights are alike: ${heights.join(', ')}`).toBe(1);
}

test.describe('the OpenClaw setup window @views', () => {
  test('its steps have room, in a window of the app’s size', async ({ start }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    // The window opens at 780 by 720 points.
    await page.setViewportSize({ width: 780, height: 720 });
    await page.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(page, j.info, shotName(name, j.options));

    await page.goto('/openclaw-setup.html');
    const sheet = page.locator('.rl-oc-sheet');
    await expect(sheet.getByRole('heading', { name: 'Add an OpenClaw agent' })).toBeVisible();
    await shot('setup-window-start');

    // The sheet is a column in the middle of the window, no wider than it reads well.
    const box = await sheet.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(600);
    expect(box?.width ?? 0).toBeLessThanOrEqual(680);
    // Its text is the theme's size, never under 13 points.
    const size = await sheet
      .locator('.rl-oc-sub')
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(size).toBeGreaterThanOrEqual(13);

    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.getByText('Step 1 of 5')).toBeVisible();
    await shot('setup-window-this-mac');

    await sheet.getByRole('button', { name: 'Continue' }).click();
    await expect(sheet.getByText('Step 2 of 5')).toBeVisible();
    await shot('setup-window-computer');

    // Nothing is cut off at the window's sides, and the page never scrolls sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, 'no sideways scroll').toBe(false);

    // The window can be made smaller, down to its minimum, and the text wraps instead of squeezing.
    await page.setViewportSize({ width: 560, height: 480 });
    await shot('setup-window-computer-smallest');
    const small = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(small, 'no sideways scroll at the smallest').toBe(false);
  });

  test('the other steps and a failure, at the window’s size', async ({ start }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    await page.setViewportSize({ width: 780, height: 720 });
    await page.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(page, j.info, shotName(name, j.options));

    await page.goto('/openclaw-setup.html?oc=prompt&agent=Moby');
    await expect(page.locator('.rl-oc-sheet')).toContainText('Step 3 of 5');
    await shot('setup-window-prompt');
    await expectStepFits(page);
    // With no name typed yet, the field is the height of its sibling, and the row stays in view.
    await page.goto('/openclaw-setup.html?oc=prompt&agent=');
    await expect(page.locator('.rl-oc-sheet')).toContainText('Step 3 of 5');
    await shot('setup-window-prompt-no-name');
    await expectStepFits(page);
    // The window at 150% zoom is a page of 520 by 480 points: the step scrolls, the row stays in
    // view, and the page doesn't scroll sideways.
    await page.setViewportSize({ width: 520, height: 480 });
    await shot('setup-window-prompt-zoomed');
    await expectStepFits(page);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
      'no sideways scroll at 150% zoom',
    ).toBe(false);
    await page.setViewportSize({ width: 780, height: 720 });

    // A new Mac's two requests with one code, the chat's and then the tools' (#1338).
    await page.goto('/openclaw-setup.html?oc=approve&node=pairing-node');
    await expect(page.getByRole('heading', { name: /^Waiting for your agent/ })).toHaveText(
      'Waiting for your agent to approve this Mac (1 of 2)',
    );
    await shot('setup-window-approve-chat');
    await expect(page.getByRole('heading', { name: /^Waiting for your agent/ })).toHaveText(
      'Waiting for your agent to approve this Mac (2 of 2)',
      { timeout: 8000 },
    );
    await expect(page.locator('.rl-oc-sheet')).toContainText('the Gateway keeps');
    await shot('setup-window-approve-tools');

    await page.goto('/openclaw-setup.html?oc=approve&node=not-approved');
    await expect(page.locator('.rl-oc-fail')).toBeVisible();
    await shot('setup-window-approval-failed');

    await page.goto('/openclaw-setup.html?oc=mac&ts=missing');
    await expect(page.locator('.rl-oc-sheet')).toContainText('Tailscale');
    await shot('setup-window-tailscale-missing');

    await page.goto('/openclaw-setup.html?oc=failures');
    await shot('setup-window-failures');
  });

  // The last screen asks once whether the new agent answers Ask and the chat from now on (#1595),
  // and keeps the answer where Preferences keeps the default agent.
  test('the last screen asks whether the new agent is the default, and Preferences keep the answer', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    await page.setViewportSize({ width: 780, height: 720 });
    await page.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(page, j.info, shotName(name, j.options));
    const sheet = page.locator('.rl-oc-sheet');
    const stored = () =>
      page.evaluate(
        () =>
          (
            JSON.parse(localStorage.getItem('redlines.settings') ?? '{}') as {
              defaultAgent?: string;
            }
          ).defaultAgent ?? null,
      );

    // The app's own last screen: the agent is connected, and there is no test to run yet.
    await page.goto('/openclaw-setup.html?oc=test&agent=Moby');
    await expect(sheet.getByRole('heading', { name: 'Moby is connected.' })).toBeVisible();
    const question = sheet.locator('[data-question="default-agent"]');
    await expect(question.getByRole('heading')).toHaveText('Make Moby your default agent?');
    await expect(question).toContainText('often take a minute or more');
    await shot('setup-window-default-question');
    expect(await stored()).toBeNull();

    // Not Now leaves the default alone.
    await question.getByRole('button', { name: 'Not Now' }).click();
    await expect(question).toHaveCount(0);
    await expect(sheet).toContainText('Your default agent stays as it was');
    expect(await stored()).toBeNull();
    await shot('setup-window-default-declined');

    // Make Moby the Default sets it, as Preferences' own row would.
    await page.goto('/openclaw-setup.html?oc=test&agent=Moby');
    await page.getByRole('button', { name: 'Make Moby the Default' }).click();
    await expect(sheet).toContainText('Moby is your default agent');
    await expect(question).toHaveCount(0);
    expect(await stored()).toBe('moby-ada');
    await shot('setup-window-default-made');

    // Asked after the test passes, where the app has one to run: not before it, and once.
    await page.goto('/openclaw-setup.html?oc=test&agent=Ada&test=1');
    await expect(sheet.getByText('Ada answered')).toBeVisible();
    await expect(sheet.locator('[data-question="default-agent"] h2')).toHaveText(
      'Make Ada your default agent?',
    );
    await shot('setup-window-default-after-test');
    // Nothing raw shows, and the text is the theme's size.
    expect(await sheet.innerText()).not.toMatch(/<!--|\{#|\\n/);
    const size = await question
      .locator('p')
      .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(size).toBeGreaterThanOrEqual(13);
  });

  // Tailscale on this Mac: each check turns green or acts, in plain words (the page's scripted
  // answers; the wait screens take what was done as a query, macSetupFor in dev-openclaw.ts).
  test('Tailscale on this Mac: every check and what it offers', async ({ start }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    await page.setViewportSize({ width: 780, height: 720 });
    await page.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(page, j.info, shotName(name, j.options));
    const sheet = page.locator('.rl-oc-sheet');
    const states: [string, string, RegExp, string[]][] = [
      [
        'missing',
        'ts=missing',
        /checks that Tailscale signed it and Apple notarized it/,
        ['Install Tailscale', 'Get it from the App Store instead'],
      ],
      ['installing', 'ts=missing&mac=installing', /Downloading Tailscale 1.80.2/, []],
      [
        'app-store',
        'ts=missing&mac=app-store',
        /aren’t an administrator/,
        ['Open the App Store again'],
      ],
      [
        'install-failed',
        'ts=missing&mac=install-failed',
        /isn’t signed by Tailscale/,
        ['Try again'],
      ],
      ['off', 'ts=off', /turned off or not started/, ['Open Tailscale']],
      ['waiting', 'ts=off&mac=waiting', /Waiting for Tailscale to start/, []],
      ['allow', 'ts=off&mac=allow', /Network Extensions/, ['Open Tailscale', 'Restart Tailscale']],
      ['sign-in', 'ts=signed-out', /Sign in with the same account/, ['Sign in to Tailscale']],
      [
        'signing-in',
        'ts=signed-out&mac=signing-in',
        /finish signing in/,
        ['Open the sign-in page again'],
      ],
      [
        'hung',
        'ts=signed-out&mac=hung',
        /still doesn’t start/,
        ['Restart Tailscale', 'Sign in to Tailscale'],
      ],
      ['ready', 'ts=ready', /Can see 3 other computers/, []],
    ];
    for (const [name, query, words, buttons] of states) {
      await page.goto(`/openclaw-setup.html?oc=mac&${query}`);
      await expect(sheet, name).toContainText(words);
      for (const label of buttons) {
        await expect(sheet.getByRole('button', { name: label }), `${name}: ${label}`).toBeVisible();
      }
      // There is no Download button anywhere.
      await expect(sheet.getByRole('button', { name: /Download/ })).toHaveCount(0);
      await shot(`setup-tailscale-${name}`);
    }
  });

  // The all-green path: the window looks around first, and opens straight on the Gateways it found.
  test('opens on the Gateways it found when everything passes, and on the choice when not', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const page = await j.page.context().newPage();
    await page.setViewportSize({ width: 780, height: 720 });
    await page.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(page, j.info, shotName(name, j.options));
    const sheet = page.locator('.rl-oc-sheet');

    await page.goto('/openclaw-setup.html?discover=1');
    await expect(sheet.getByRole('heading', { name: 'Found your OpenClaws' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Connect to studio-mini' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Connect to home-server' })).toBeVisible();
    // The computer that is off is not asked about.
    await expect(sheet).not.toContainText('old-laptop');
    await shot('setup-gateways-found');
    await sheet.getByRole('button', { name: 'Connect to studio-mini' }).click();
    await expect(sheet).toContainText('Step 3 of 5');
    await expect(sheet).toContainText('studio-mini');
    await shot('setup-gateways-connect');
    await expectStepFits(page);

    // Nothing answers as OpenClaw: the choice, as ever.
    await page.goto('/openclaw-setup.html?discover=1&probe=none');
    await expect(sheet.getByRole('heading', { name: 'Add an OpenClaw agent' })).toBeVisible();
    // Tailscale is off: the choice too.
    await page.goto('/openclaw-setup.html?discover=1&ts=off');
    await expect(sheet.getByRole('heading', { name: 'Add an OpenClaw agent' })).toBeVisible();

    // The network's HTTPS certificates are off: said on the Mac's step, with the admin page.
    await page.goto('/openclaw-setup.html?oc=mac&ts=no-https');
    await expect(sheet).toContainText('HTTPS certificates are off for your network');
    await expect(sheet.getByRole('button', { name: 'Open the DNS page' })).toBeVisible();
    await shot('setup-https-off');
    await page.goto('/openclaw-setup.html?oc=mac');
    await expect(sheet).toContainText('HTTPS certificates are on for your network');
    await shot('setup-https-on');

    // No Gateway where Serve is off, and no certificates: the prompt for the agent, and the page.
    await page.goto('/openclaw-setup.html?oc=computer&ts=no-https&probe=none');
    await sheet.getByRole('radio', { name: 'studio-mini' }).click();
    await expect(sheet).toContainText('Tailscale Serve needs them');
    await expect(sheet.getByRole('button', { name: 'Copy a prompt for your agent' })).toBeVisible();
    await shot('setup-no-gateway-no-https');
  });

  test('Preferences › Agents has the agent in its list and Add Agent… for the setup, and no sheet', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello\n', tracking: false });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 560, height: 700 });
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    await prefs.goto('/preferences.html?oc=card');
    const moby = prefs.locator('.rl-agent-row', { hasText: 'Moby' });
    await expect(moby).toBeVisible();
    await writeShot(prefs, j.info, shotName('prefs-agents-openclaw', j.options));
    // The agent's card is in its sheet.
    await moby.click();
    await expect(prefs.locator('.rl-pref-sheet .rl-oc-card')).toBeVisible();
    await prefs.getByRole('button', { name: 'Done' }).click();
    // In the app Add Agent… › OpenClaw… opens the setup window (#2348: a menu, today of the one
    // kind to add); in a page it opens the setup page in a tab.
    const opened = prefs.context().waitForEvent('page');
    await prefs.getByRole('button', { name: 'Add Agent…' }).click();
    await prefs.getByRole('menuitem', { name: 'OpenClaw…' }).click();
    const setup = await opened;
    await expect(setup.locator('.rl-oc-sheet')).toBeVisible();
    await expect(prefs.locator('.rl-oc-sheet')).toHaveCount(0);
  });
});
