// Preferences › Agents (#557, #558, #1382): a sheet for each agent with its Handle, and a handle
// that changes what the @ picker of a comment box offers. The page has a scripted agent with the id
// `claude` where the app has Claude Code, and no programs to look for, so the rows say what the
// page's scripted look found; what is looked at here is the handle, the update, the model and the
// default agent, each in the agent's sheet.

import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

test.describe('the agents pane @views', () => {
  test('a handle changes the name the picker offers, and a taken one is refused', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello world, this is a sentence.\n', tracking: false });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 700 });
    await prefs.goto('/preferences.html');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    // The list first: a row for each agent, with its state and its model.
    const rows = prefs.locator('.rl-agent-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Claude');
    await shot('agents-pane');
    const done = prefs.getByRole('button', { name: 'Done' });

    // A row opens the agent's sheet, with its handle.
    await rows.first().click();
    const claude = prefs.locator('[data-handle-of="claude"]');
    await expect(claude).toBeVisible();
    await expect(claude.getByLabel('Handle for Claude')).toHaveValue('claude');
    await expect(claude).toContainText('Shown as Claude');
    await shot('agents-pane-sheet');

    // Another agent's handle is refused, with a note, and the old one comes back.
    await claude.getByLabel('Handle for Claude').fill('codex');
    await claude.getByLabel('Handle for Claude').blur();
    await expect(claude).toContainText('Another agent is @codex.');
    await expect(claude.getByLabel('Handle for Claude')).toHaveValue('claude');
    await shot('agents-pane-handle-refused');

    await claude.getByLabel('Handle for Claude').fill('ada');
    await claude.getByLabel('Handle for Claude').blur();
    await expect(claude).toContainText('Shown as Ada');
    await shot('agents-pane-handle-ada');

    // The document window asks the settings at its next look: the picker offers Ada.
    await j.page.bringToFront();
    await j.selectText('sentence');
    await j.page.keyboard.press('Meta+Alt+m');
    await j.page.keyboard.type('@');
    const row = j.page.locator('.rl-picker-row').first();
    await expect(row).toContainText('Ada');
    await j.shot('agents-picker-ada');

    // The Model of an agent (#530): Default, then the models its program takes.
    await prefs.bringToFront();
    const model = prefs.getByLabel('Model for Claude');
    await expect(model.locator('option')).toHaveText(['Default', 'Opus', 'Sonnet', 'Haiku']);
    await model.selectOption('opus');
    await shot('agents-pane-model');
    await done.click();
    await expect(rows.first()).toContainText('Opus');

    // Update shows only for an agent with a newer version out (#527): the page's Codex has one.
    await rows.nth(1).click();
    await expect(prefs.getByRole('button', { name: 'Update Codex' })).toBeVisible();
    await expect(prefs.getByRole('button', { name: 'Update Claude Code' })).toHaveCount(0);
    await expect(prefs.locator('.rl-pref-sheet')).toContainText('Version 0.41.0 is available.');
    await shot('agents-pane-update');

    // The default agent (#528, #1382): a box in each sheet, which moves it from the other.
    await expect(rows.first()).toContainText('Default agent');
    await prefs.getByLabel('Use Codex when no agent is named').check();
    await done.click();
    await expect(rows.nth(1)).toContainText('Default agent');
    await expect(rows.first()).not.toContainText('Default agent');
    await shot('agents-pane-default-agent');
  });

  // An update shows that it runs (#1889): Update becomes a spinner and Updating…, waiting, and the
  // sheet ends with the version it came to; one that failed says so and offers its log. The page's
  // update takes a moment and brings Codex to 0.41.0; `?update=fail` makes it fail.
  test('an update shows that it runs, and how it ended (#1889)', async ({ start }) => {
    const j = await start({ doc: 'Hello world, this is a sentence.\n', tracking: false });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 560, height: 440 });
    const shot = (name: string) => writeShot(prefs, j.info, shotName(name, j.options));
    const open = async (url: string) => {
      await prefs.goto(url);
      await prefs.emulateMedia({ colorScheme: j.options.scheme });
      await prefs.getByRole('tab', { name: 'Agents' }).click();
      await prefs.locator('.rl-agent-row').nth(1).click();
    };

    await open('/preferences.html');
    const sheet = prefs.locator('.rl-pref-sheet');
    await prefs.getByRole('button', { name: 'Update Codex' }).click();
    const running = prefs.getByRole('button', { name: 'Updating Codex' });
    await expect(running).toBeDisabled();
    await expect(running).toHaveText('Updating…');
    await expect(running.locator('.rl-pref-spinner')).toBeVisible();
    await expect(prefs.getByRole('button', { name: 'Check Codex again' })).toBeDisabled();
    // The chip says it too; the Account line keeps its state.
    await expect(sheet.getByText('Updating…', { exact: true })).toHaveCount(2);
    await shot('agents-update-running');
    await expect(sheet).toContainText('Updated to version 0.41.0.');
    await expect(running).toHaveCount(0);
    await expect(sheet).not.toContainText('is available');
    await shot('agents-update-done');

    await open('/preferences.html?update=fail');
    await prefs.getByRole('button', { name: 'Update Codex' }).click();
    // In plain words, with what to do; the updater's own line small under it.
    await expect(sheet).toContainText(
      'The update didn’t finish. It wasn’t allowed to write where the program is installed. Run it in Terminal yourself: npm install -g @openai/codex@latest',
    );
    await expect(sheet.locator('.rl-pref-detail')).toHaveText('npm error code EACCES');
    await expect(
      prefs.getByRole('button', { name: 'Show the log of the update of Codex' }),
    ).toBeEnabled();
    await shot('agents-update-failed');
  });

  // Web access (#529): one switch for every agent, off by default. With it off, an agent that
  // wants the web asks; Allow Always turns the switch on, and the Ask bubble says the web was used.
  test('web access: the switch, the ask, and the bubble’s note', async ({ start }) => {
    const j = await start({ doc: 'Hello world, this is a sentence.\n', tracking: false });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 700 });
    await prefs.goto('/preferences.html');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    const web = prefs.getByLabel('Let agents use the web');
    await expect(web).not.toBeChecked();
    await expect(prefs.locator('[data-row="Web access"]')).toContainText(
      'Allow Once, or Allow Always',
    );
    await writeShot(prefs, j.info, shotName('agents-pane-web-off', j.options));

    // Ask something that needs the web: the card asks first.
    const ask = async (question: string) => {
      await j.page.bringToFront();
      await j.selectText('sentence');
      await j.page.keyboard.press('Meta+Alt+a');
      await j.page.keyboard.type(question);
      await j.page.keyboard.press('Enter');
    };
    await ask('Is this on the web?');
    const consent = j.page.getByRole('button', { name: 'Just This Document' });
    if (await consent.isVisible({ timeout: 3000 }).catch(() => false)) await consent.click();
    const card = j.page.locator('.rl-notification', { hasText: 'wants to use the web' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('button')).toHaveText([
      'Don’t Allow',
      'Allow Once',
      'Allow Always',
    ]);
    await j.shot('web-ask');

    // Allow Once: the answer used the web, and the bubble says so; the switch stays off.
    await card.getByRole('button', { name: 'Allow Once' }).click();
    await expect(j.page.locator('.rl-qa-web')).toHaveText('Used the web for this answer.');
    await j.shot('web-bubble-note');
    await prefs.bringToFront();
    await prefs.reload();
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    await expect(prefs.getByLabel('Let agents use the web')).not.toBeChecked();

    // Allow Always turns the switch on, and nothing asks again.
    await j.page.keyboard.press('Escape');
    await ask('And is that on the web too?');
    await j.page
      .locator('.rl-notification', { hasText: 'wants to use the web' })
      .getByRole('button', { name: 'Allow Always' })
      .click();
    await expect(j.page.locator('.rl-qa-web')).toHaveText('Used the web for this answer.');
    await prefs.bringToFront();
    await prefs.reload();
    await prefs.getByRole('tab', { name: 'Agents' }).click();
    await expect(prefs.getByLabel('Let agents use the web')).toBeChecked();
    await writeShot(prefs, j.info, shotName('agents-pane-web-on', j.options));
  });
});
