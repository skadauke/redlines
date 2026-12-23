// Preferences › Agents (#1382): the list of agents, a row each with its state and its model; a
// sheet for each row, with that agent's details (an agent Redlines runs, one added by command, and
// one the guided setup connected); Add Agent…; and Advanced, folded and open. The page's scripted
// Claude and Codex are the agents Redlines runs; `?oc=card,command` adds the two kinds of OpenClaw.

import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const DOC = 'The importer ships in April.\n';

test.describe('the list of agents @views', () => {
  test('a row for each agent, a sheet for each row, Add Agent… and Advanced', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      settings: { consent: { '*|/Users/ada/Documents/Drafts': 'folder' } },
    });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 1000 });
    await prefs.goto('/preferences.html?oc=card,command&node=connected');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    await prefs.getByRole('tab', { name: 'Agents' }).click();

    // The list: the agents Redlines runs, then the OpenClaw agents.
    const rows = prefs.locator('.rl-agent-row');
    await expect(rows).toHaveCount(4);
    await expect(rows.locator('.rl-agent-name')).toHaveText(['Claude', 'Codex', 'Aria', 'Moby']);
    await expect(rows.nth(0)).toContainText('Ready');
    await expect(rows.nth(2)).toContainText('OpenClaw on another computer');
    await expect(rows.nth(3)).toContainText('Ready');
    await expect(prefs.locator('.rl-pref-section')).toHaveText([
      'Your agents',
      'What agents may do',
    ]);
    await shot('agents-list');

    // An agent Redlines runs: its account, handle, model and whether Ask goes to it.
    await rows.nth(0).click();
    const sheet = prefs.locator('.rl-pref-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Runs on this Mac');
    await expect(sheet.getByLabel('Use Claude when no agent is named')).toBeChecked();
    await shot('agents-sheet-claude');
    // Esc closes it, and the focus is back on its row.
    await prefs.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(rows.nth(0)).toBeFocused();

    // One with an update out says which version, and offers it.
    await rows.nth(1).click();
    await expect(sheet.getByRole('button', { name: 'Update Codex' })).toBeVisible();
    await shot('agents-sheet-codex');
    await prefs.getByRole('button', { name: 'Done' }).click();

    // A sheet is modal (#1382): a letter does not open the filter under it, and Tab (five times,
    // where WebKit skips buttons) never leaves it; Esc still closes it, from wherever the focus is.
    await rows.nth(0).click();
    await expect(sheet).toBeVisible();
    await prefs.keyboard.press('d');
    await expect(sheet).toBeVisible();
    await expect(prefs.locator('.rl-pref-filter')).toBeHidden();
    for (let i = 0; i < 5; i++) {
      await prefs.keyboard.press('Tab');
      await expect(sheet).toBeVisible();
      expect(await prefs.evaluate(() => !!document.activeElement?.closest('.rl-pref-sheet'))).toBe(
        true,
      );
    }
    await prefs.keyboard.press('x');
    await expect(sheet).toBeVisible();
    await expect(prefs.locator('.rl-pref-filter')).toBeHidden();
    await prefs.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(rows.nth(0)).toBeFocused();

    // An OpenClaw agent added by command: its Gateway, its token file and what it is sent.
    await rows.nth(2).click();
    await expect(sheet).toContainText('wss://gateway.example.org');
    await expect(sheet).toContainText('It has no toolbox here; it reads on its own computer.');
    await shot('agents-sheet-aria');
    await prefs.getByRole('button', { name: 'Done' }).click();

    // One of the guided setup: its card, with who it writes as, its level and its folders.
    await rows.nth(3).click();
    await expect(sheet).toContainText('Writes as');
    await expect(sheet).toContainText('Suggest');
    await shot('agents-sheet-moby');
    await prefs.getByRole('button', { name: 'Done' }).click();

    // Add Agent… opens a menu of the kinds of agent (#2348), today OpenClaw alone: the agents
    // Redlines runs are listed already.
    await expect(prefs.locator('.rl-agent-add')).toContainText(
      'An OpenClaw agent, on this Mac or another computer.',
    );
    const add = prefs.getByRole('button', { name: 'Add Agent…' });
    await expect(add).toHaveAttribute('aria-haspopup', 'menu');
    await add.click();
    const kinds = prefs.getByRole('menu');
    await expect(kinds.getByRole('menuitem')).toHaveText(['OpenClaw…']);
    await expect(kinds.getByRole('menuitem', { name: 'OpenClaw…' })).toBeFocused();
    await add.scrollIntoViewIfNeeded();
    await kinds.scrollIntoViewIfNeeded();
    await shot('agents-add-menu');
    await prefs.keyboard.press('Escape');
    await expect(kinds).toBeHidden();
    await expect(add).toBeFocused();

    // Advanced is folded, and says what is in it; open, it holds what is for setting up and fixing.
    await prefs.setViewportSize({ width: 900, height: 1300 });
    const advanced = prefs.locator('details.rl-pref-advanced');
    await expect(advanced).not.toHaveAttribute('open', '');
    await advanced.locator('summary').click();
    await expect(advanced).toContainText('For setting up and fixing; most people never open this.');
    await expect(advanced.locator('[data-advanced="programs"]')).toContainText('Claude Code');
    await expect(advanced.locator('[data-advanced="openclaw"]')).toContainText('Token file');
    await shot('agents-advanced');
  });

  // Preferences is 560 by 440 (tauri.conf.json), and what is wrong at that size can't be seen in
  // a wider page (#1887): the row's focus ring cut by the list's corners, a sheet whose window
  // scrolls behind it, and Remembered answers set a letter a line with the pane scrolling sideways.
  test('at the window’s own size: rows, a sheet and Remembered answers fit (#1887)', async ({
    start,
  }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      settings: {
        consent: {
          '*|/Users/ada/Documents/Drafts': 'folder',
          'codex|/Users/ada/Projects/quarterly-report-for-the-board': 'document',
          '*|/Users/ada/Library/Mobile Documents/com~apple~CloudDocs/Shared/Notes': 'everything',
        },
        // A long model name stands in its column (it wraps rather than pushing the chip).
        agentModels: { codex: 'gpt-6.2-astra' },
      },
    });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 560, height: 440 });
    await prefs.goto('/preferences.html?oc=card,command&node=connected');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    const rows = prefs.locator('.rl-agent-row');
    await expect(rows).toHaveCount(4);

    // The row: its program's version, and on the right the model and Default agent.
    await expect(rows.nth(0).locator('.rl-agent-sub')).toContainText('Version');
    await expect(rows.nth(0).locator('.rl-agent-tag')).toHaveText('Default agent');
    await expect(rows.nth(1).locator('.rl-agent-tag')).toBeHidden();
    await expect(rows.nth(1).locator('.rl-agent-model-name')).toHaveText('GPT-6.2 Astra');
    // Each model reads after a small "Model:", which never breaks: the long name wraps after it,
    // and a model left to the agent is Default (#2347).
    await expect(rows.nth(1).locator('.rl-agent-model-line')).toHaveText('Model: GPT-6.2 Astra');
    await expect(rows.nth(2).locator('.rl-agent-model-line')).toHaveText('Model: Default');
    for (const at of [0, 1, 2, 3]) {
      const lines = await rows
        .nth(at)
        .locator('.rl-agent-model-label')
        .evaluate((label) => label.getClientRects().length);
      expect(lines).toBe(1);
    }
    await shot('agents-list-narrow-models');

    // The first row's focus ring follows the list's rounded corners.
    // Reached by the keys from the tab strip, so that its ring is drawn (WebKit's Tab skips buttons
    // without Full Keyboard Access; Alt+Tab doesn't).
    await prefs.getByRole('tab', { name: 'Agents' }).focus();
    for (let step = 0; step < 8; step++) {
      if (await rows.first().evaluate((row) => row === document.activeElement)) break;
      await prefs.keyboard.press('Alt+Tab');
    }
    expect(await rows.first().evaluate((row) => row.matches(':focus-visible'))).toBe(true);
    const corners = await rows.first().evaluate((row) => {
      const list = row.closest('.rl-agent-list')!;
      return [
        getComputedStyle(row).borderTopLeftRadius,
        getComputedStyle(list).borderTopLeftRadius,
      ];
    });
    expect(parseFloat(corners[0] ?? '0')).toBeGreaterThanOrEqual(parseFloat(corners[1] ?? '0') - 1);
    await shot('agents-window-focus');

    // Nothing in the pane is wider than it, and Remembered answers' words keep their width.
    const pane = prefs.locator('.rl-pref-pane');
    const wide = () => pane.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(await wide()).toBeLessThanOrEqual(0);
    const answer = prefs.locator('.rl-pref-item-text').first();
    await answer.scrollIntoViewIfNeeded();
    expect((await answer.boundingBox())!.width).toBeGreaterThan(160);
    await shot('agents-window-remembered');

    // An agent's sheet: a card inside the window, of one size, whose rows scroll inside it.
    await rows.nth(0).click();
    const sheet = prefs.locator('.rl-pref-sheet');
    await expect(sheet).toBeVisible();
    const fits = async () => {
      const box = (await sheet.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(560);
      expect(box.y + box.height).toBeLessThanOrEqual(440);
      return box;
    };
    const first = await fits();
    const backdrop = prefs.locator('.rl-pref-sheet-backdrop');
    expect(await backdrop.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
      0,
    );
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport();
    await shot('agents-window-sheet');
    // Rows taller than the card scroll inside it, under its header and over Done, as the skill's
    // rows do in the app: a shorter window shows it, since the page has no skill.
    await prefs.setViewportSize({ width: 560, height: 320 });
    const body = sheet.locator('.rl-pref-sheet-body');
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await backdrop.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
      0,
    );
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport();
    await expect(sheet.locator('.rl-pref-sheet-title')).toBeInViewport();
    // The keys above (Alt+Tab) moved the focus in the list, not a caret.
    // settle: the sheet's own scroll, in Preferences, which has no editor to measure.
    await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await shot('agents-window-sheet-scrolled');
    await prefs.setViewportSize({ width: 560, height: 440 });
    await sheet.getByRole('button', { name: 'Done' }).click();
    // Another agent's sheet is the same size.
    await rows.nth(1).click();
    expect(await fits()).toEqual(first);
    await sheet.getByRole('button', { name: 'Done' }).click();

    // Add Agent… › OpenClaw… opens the OpenClaw setup, in a window of its own (a tab of the page
    // here), at that window's own size.
    const opened = prefs.context().waitForEvent('page');
    await prefs.getByRole('button', { name: 'Add Agent…' }).click();
    await prefs.getByRole('menuitem', { name: 'OpenClaw…' }).click();
    const setup = await opened;
    await setup.setViewportSize({ width: 780, height: 720 });
    await setup.emulateMedia({ colorScheme: j.options.scheme });
    await expect(setup.locator('.rl-oc-sheet')).toBeVisible();
    await writeShot(setup, j.info, shotName('agents-window-add', j.options));
    await setup.close();

    // Every pane of Preferences, at this size, has no sideways scroll.
    for (const tab of ['General', 'Editor', 'Appearance', 'Agents', 'Shortcuts']) {
      await prefs.getByRole('tab', { name: tab }).click();
      expect(await wide(), tab).toBeLessThanOrEqual(0);
    }
  });

  // Preferences keeps its interface text's sizes at every text size, which is the document's
  // (AGENTS.md): what makes it larger is the window zoom, which grows the window with it. At 200%
  // on a 1280 by 800 screen the window is held to the screen, 1120 by 776, so the pane has 560 by
  // 388 points: less room than at 100%. The page's zoom stands in for the app's here.
  test('at 200% window zoom on a small screen: the pane and a sheet still fit (#1887)', async ({
    start,
  }) => {
    test.skip(
      test.info().project.name.endsWith('-200'),
      'the text size is the document’s; the window zoom is drawn in the 100% looks',
    );
    const j = await start({
      doc: DOC,
      tracking: false,
      settings: { consent: { '*|/Users/ada/Documents/Drafts': 'folder' } },
    });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 1120, height: 776 });
    await prefs.goto('/preferences.html?oc=card,command&node=connected');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    await prefs.evaluate(() => {
      document.documentElement.style.setProperty('zoom', '2');
      document.documentElement.style.setProperty('--rl-zoom', '2');
    });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    const rows = prefs.locator('.rl-agent-row');
    await expect(rows).toHaveCount(4);
    const pane = prefs.locator('.rl-pref-pane');
    expect(await pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await shot('agents-zoom-200-list');
    await prefs.locator('.rl-pref-item-text').first().scrollIntoViewIfNeeded();
    await shot('agents-zoom-200-remembered');
    await pane.evaluate((el) => (el.scrollTop = 0));
    await rows.nth(0).click();
    const sheet = prefs.locator('.rl-pref-sheet');
    await expect(sheet).toBeVisible();
    const box = (await sheet.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(776);
    expect(box.x + box.width).toBeLessThanOrEqual(1120);
    expect(
      await prefs
        .locator('.rl-pref-sheet-backdrop')
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(0);
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport();
    await shot('agents-zoom-200-sheet');
  });
});
