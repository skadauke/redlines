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
    await expect(rows.locator('.rl-agent-name')).toHaveText([
      'Claude Code',
      'Codex',
      'Aria',
      'Moby',
    ]);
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
    await expect(sheet.getByLabel('Use Claude Code when no agent is named')).toBeChecked();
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

    // Add Agent…: the kinds of agent there are.
    await prefs.getByRole('button', { name: 'Add Agent…' }).click();
    await expect(prefs.getByRole('menuitem')).toHaveText([
      'Claude Code',
      'Codex',
      'OpenClaw on another computer…',
    ]);
    await shot('agents-add-menu');
    await prefs.keyboard.press('Escape');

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
});
