// Preferences › General › Command line knows whether `redlines` is installed (#1890): this copy's
// link says where it is, with Remove in place of Install; another copy of Redlines' is offered
// Replace; somebody else's is named, and Install stays; none offers Install. The dev page's
// `?cli=<state>` answers as the app would, and Install and Remove change it.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const LABEL = 'Command line';

/** Preferences' own window. */
const WINDOW = { width: 560, height: 440 };

test.describe('the Command line row of Preferences @views', () => {
  async function preferences(j: Journey, state: string) {
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize(WINDOW);
    await prefs.goto(`/preferences.html?cli=${state}`);
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    return prefs;
  }

  /** Takes the picture of the pane, scrolled to the row. */
  async function shot(j: Journey, prefs: Page, name: string) {
    await prefs.locator(`[data-row="${LABEL}"]`).scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName(name, j.options));
  }

  test('says where it is installed, and Remove takes it away (#1890)', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'this');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    const status = row.locator('[role="status"]');
    await expect(status).toHaveText('Installed at /usr/local/bin/redlines.');
    await expect(row.getByRole('button', { name: 'Install the command line' })).toBeHidden();
    await shot(j, prefs, 'preferences-command-line-installed');
    await row.getByRole('button', { name: 'Remove the command line' }).click();
    await expect(status).toHaveText('Removed. redlines no longer works in a new Terminal window.');
    await expect(row.getByRole('button', { name: 'Install the command line' })).toBeFocused();
    await expect(row.getByRole('button', { name: 'Remove the command line' })).toBeHidden();
    await shot(j, prefs, 'preferences-command-line-removed');
  });

  test('offers Replace for another copy, and names somebody else’s (#1890)', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'other');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[role="status"]')).toHaveText(
      'Another copy of Redlines is installed at /usr/local/bin/redlines. Replace links this one.',
    );
    await expect(
      row.getByRole('button', { name: 'Replace the other copy’s command line' }),
    ).toHaveText('Replace');
    await shot(j, prefs, 'preferences-command-line-other');
    await row.getByRole('button', { name: 'Replace the other copy’s command line' }).click();
    await expect(row.getByRole('button', { name: 'Remove the command line' })).toBeVisible();

    const theirs = await preferences(j, 'notOurs');
    const theirRow = theirs.locator(`[data-row="${LABEL}"]`);
    await expect(theirRow.locator('[role="status"]')).toHaveText(
      '/usr/local/bin/redlines is a link to /opt/node/bin/redlines, which Redlines leaves as it is.',
    );
    await expect(theirRow.getByRole('button', { name: 'Install the command line' })).toBeVisible();
    await shot(j, theirs, 'preferences-command-line-not-ours');
  });
});
