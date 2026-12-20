// Preferences › General says when another app's file type claims `.qmd` files, which Quick Look then
// shows as plain text (#1359), under the Quick Look row's own line. The dev page's `?quarto-claimed`
// answers as such a Mac does, with made-up names. The row also says whether the preview and Finder's
// thumbnails are on, and turns them on (#1872): `?quick-look=<state>` answers as a Mac where they
// are `on`, `off` or `unset`, or where turning them on `fails`.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const LABEL = 'Quick Look previews of Markdown files';

test.describe('the Quick Look row of Preferences @views', () => {
  test('says when another app’s type claims .qmd files', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 700 });
    await prefs.goto('/preferences.html?quarto-claimed');
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[data-note="quarto"]')).toHaveText(
      'On this Mac, .qmd files have another app’s file type (“Example Markdown”, from Example Editor), so Quick Look shows them as plain text, not in Redlines’ preview.',
    );
    await row.scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName('preferences-quick-look', j.options));
  });

  /** Preferences, in a page of its own, at `query`, in the run's look. */
  async function preferences(j: Journey, query: string): Promise<Page> {
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize({ width: 900, height: 700 });
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    await prefs.goto(`/preferences.html?${query}`);
    return prefs;
  }

  test('says the preview and thumbnails are on, naming their switches (#1872)', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'quick-look=on');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.getByRole('status')).toHaveText(
      'On: Redlines Quick Look and Redlines Thumbnails. System Settings can turn them off.',
    );
    await expect(row.getByRole('button', { name: 'Turn On' })).toBeHidden();
    await row.scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName('preferences-quick-look-on', j.options));
  });

  test('turns them on where they were turned off (#1872)', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'quick-look=off');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.getByRole('status')).toHaveText(
      'Turned off in System Settings. Press Turn On to switch on Redlines Quick Look and Redlines Thumbnails.',
    );
    await row.scrollIntoViewIfNeeded();
    await prefs.mouse.move(2, 690);
    await writeShot(prefs, j.info, shotName('preferences-quick-look-off', j.options));
    await row.getByRole('button', { name: 'Turn On' }).click();
    await expect(row.getByRole('status')).toHaveText(/^On: Redlines Quick Look/);
    await expect(row.getByRole('button', { name: 'Turn On' })).toBeHidden();
  });

  test('names the switches in System Settings where it couldn’t turn them on (#1872)', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'quick-look=fails');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await row.getByRole('button', { name: 'Turn On' }).click();
    await expect(row.getByRole('status')).toHaveText(
      'System Settings is open at the Quick Look extensions: turn on Redlines Quick Look and Redlines Thumbnails there.',
    );
    await row.scrollIntoViewIfNeeded();
    await prefs.mouse.move(2, 690);
    await writeShot(prefs, j.info, shotName('preferences-quick-look-fails', j.options));
  });

  test('says where it couldn’t read them (#1872)', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'quick-look=unknown');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.getByRole('status')).toHaveText(
      'Couldn’t read the Quick Look settings. Open System Settings and look for Redlines Quick Look and Redlines Thumbnails.',
    );
    await expect(row.getByRole('button', { name: 'Turn On' })).toBeHidden();
    await row.scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName('preferences-quick-look-unknown', j.options));
  });

  test('says why a copy that isn’t the installed one turns nothing on (#1872)', async ({
    start,
  }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'quick-look=elsewhere');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await row.getByRole('button', { name: 'Turn On' }).click();
    await expect(row.getByRole('status')).toHaveText(
      'Only the Redlines in Applications turns these on, and this copy runs from somewhere else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines Thumbnails in System Settings.',
    );
    await row.scrollIntoViewIfNeeded();
    await prefs.mouse.move(2, 690);
    await writeShot(prefs, j.info, shotName('preferences-quick-look-elsewhere', j.options));
  });
});
