// Ask's key is ⌥⌘K (#1864): the toolbar's hint says it, the key opens the question, ⌥⌘A no longer
// does, and Preferences › Shortcuts lists it. The menu bar's row is the app's own, which a page
// can't draw: `shortcut-book.test.ts` holds its key.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const DOC = 'The importer ships in April.\n';

/** The page in the look of the run, as focus-outlines.spec.ts opens it. */
async function open(page: Page, url: string): Promise<void> {
  const look = test.info().project.name;
  const scheme = look.startsWith('dark') ? 'dark' : 'light';
  const textSize = look.endsWith('-200') ? 2 : 1;
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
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

test.describe('Ask’s key @views', () => {
  test('⌥⌘K asks about the selection, the hint says so, and ⌥⌘A does nothing', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await j.settle();
    await expect(bubble).toBeHidden();
    await j.dockToolbar();
    await j.page.locator('.rl-toolbar .rl-toolbar-top', { hasText: 'Ask' }).hover();
    await expect(j.page.locator('.rl-toolbar-tip')).toHaveText('Ask⌥⌘K');
    await j.shot('ask-key-hint');
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    await j.shot('ask-key-opens');
  });

  test('Preferences › Shortcuts lists Ask with ⌥⌘K', async ({ start }) => {
    // A document is open, so that the Shortcuts pane has its commands to list.
    const j = await start({ doc: DOC, tracking: false });
    const page = await j.page.context().newPage();
    await open(page, '/preferences.html');
    await page.getByRole('tab', { name: 'Shortcuts', exact: true }).click();
    await page.locator('.rl-pref-kfilter').fill('Ask');
    const row = page.locator('.rl-pref-krow', { hasText: 'Ask…' });
    await expect(row.locator('.rl-pref-key')).toHaveText('⌥⌘K');
    await writeShot(page, j.info, shotName('ask-key-preferences', j.options));
  });
});
