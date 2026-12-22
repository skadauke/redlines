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
    await expect(
      row.getByRole('button', { name: 'Install the command line', exact: true }),
    ).toBeHidden();
    await shot(j, prefs, 'preferences-command-line-installed');
    await row.getByRole('button', { name: 'Remove the command line' }).click();
    await expect(status).toHaveText('Removed /usr/local/bin/redlines.');
    await expect(
      row.getByRole('button', { name: 'Install the command line', exact: true }),
    ).toBeFocused();
    await expect(row.getByRole('button', { name: 'Remove the command line' })).toBeHidden();
    await shot(j, prefs, 'preferences-command-line-removed');
  });

  test('where only an administrator may remove it, says the command, and Copy takes it (#1890)', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'root');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[role="status"]')).toHaveText(
      'Installed at /usr/local/bin/redlines. To remove it, open Terminal and run: sudo rm /usr/local/bin/redlines',
    );
    await expect(row.getByRole('button', { name: 'Remove the command line' })).toBeHidden();
    await expect(
      row.getByRole('button', { name: 'Copy the command that removes the command line' }),
    ).toBeVisible();
    await shot(j, prefs, 'preferences-command-line-root');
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

    // A copy that has gone, linked at home: Replace links this one there.
    const gone = await preferences(j, 'gone');
    const goneRow = gone.locator(`[data-row="${LABEL}"]`);
    await expect(goneRow.locator('[role="status"]')).toHaveText(
      '/Users/ada/.local/bin/redlines is a link to a copy of Redlines that has moved or gone. Replace links this one.',
    );
    await goneRow.getByRole('button', { name: 'Replace the other copy’s command line' }).click();
    await expect(goneRow.getByRole('button', { name: 'Remove the command line' })).toBeVisible();

    // Somebody else's has the name in /usr/local/bin: the home folder, at once.
    const theirs = await preferences(j, 'notOurs');
    const theirRow = theirs.locator(`[data-row="${LABEL}"]`);
    await expect(theirRow.locator('[role="status"]')).toHaveText(
      'Another program called redlines is at /usr/local/bin/redlines (a link to /opt/node/bin/redlines), which Redlines leaves as it is. Install in Your Home Folder puts this one in ~/.local/bin.',
    );
    await expect(
      theirRow.getByRole('button', { name: 'Install the command line', exact: true }),
    ).toBeHidden();
    await shot(j, theirs, 'preferences-command-line-not-ours');
    await theirRow
      .getByRole('button', { name: 'Install the command line in your home folder' })
      .click();
    await expect(theirRow.locator('[role="status"]')).toHaveText(
      'Linked at /Users/ada/.local/bin/redlines, so redlines now works in a new Terminal window.',
    );
    await expect(theirRow.getByRole('button', { name: 'Remove the command line' })).toBeVisible();
  });
});
