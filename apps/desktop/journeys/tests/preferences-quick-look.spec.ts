// Preferences › General says when another app's file type claims `.qmd` files, which Quick Look then
// shows as plain text (#1359), under the Quick Look row's own line. The dev page's `?quarto-claimed`
// answers as such a Mac does, with made-up names.

import { expect, test } from '../src/journey.ts';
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
});
