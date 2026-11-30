// Preferences › General › Default app for Markdown says what opens Markdown files and what opens
// `.qmd` files, and which other files share the type that macOS gives `.qmd` (#1559), before the
// button is pressed and after. The dev page's `?default-app=<state>` answers as such a Mac does, with
// made-up names; `&answer=kept` has macOS keep the other app for `.qmd` files.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import { shotName, writeShot } from '../src/shots.ts';

const LABEL = 'Default app for Markdown';

/** The real window's width, and a height that holds the rows around the one that is looked at. */
const WINDOW = { width: 560, height: 720 };

test.describe('the Default app row of Preferences @views', () => {
  async function preferences(j: Journey, query: string) {
    const prefs = await j.page.context().newPage();
    await prefs.setViewportSize(WINDOW);
    await prefs.goto(`/preferences.html?${query}`);
    await prefs.emulateMedia({ colorScheme: j.options.scheme });
    return prefs;
  }

  /** Takes the picture of the pane, scrolled to where the row's lines are, rows around them. */
  async function shot(j: Journey, prefs: Page, name: string) {
    await prefs.locator(`[data-row="${LABEL}"] [role="status"]`).last().scrollIntoViewIfNeeded();
    await writeShot(prefs, j.info, shotName(name, j.options));
  }

  test('says which app opens .qmd files, and which files share their type', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'default-app=other');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[role="status"]').first()).toHaveText(
      'Markdown files open in TextEdit.',
    );
    await expect(row.locator('[data-note="qmd"]')).toHaveText(
      '.qmd files open in Example Editor. Their file type is shared with .apib, .mdown, .mdtext, .mdtxt, .mdwn, .mdx, .mkd, .mmd, .rmarkdown and .rmd files, which would open in Redlines too, though it opens only .rmd of them.',
    );
    await expect(row.getByRole('button', { name: 'Make Redlines the Default' })).toBeEnabled();
    await shot(j, prefs, 'preferences-default-app-before');
  });

  test('says it in a line when the type is shared with two, or none', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const few = await preferences(j, 'default-app=few');
    await expect(few.locator(`[data-row="${LABEL}"] [data-note="qmd"]`)).toHaveText(
      '.qmd files open in Example Editor. Their file type is shared with .mdx and .rmd files, which would open in Redlines too, though it opens only .rmd of them.',
    );
    await shot(j, few, 'preferences-default-app-few');
    const own = await preferences(j, 'default-app=own');
    await expect(own.locator(`[data-row="${LABEL}"] [data-note="qmd"]`)).toHaveText(
      '.qmd files open in Example Editor.',
    );
  });

  test('makes Redlines the default for both, and says so', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'default-app=other');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await row.getByRole('button', { name: 'Make Redlines the Default' }).click();
    await expect(row.locator('[role="status"]').first()).toHaveText(
      'Markdown files now open in Redlines.',
    );
    await expect(row.locator('[data-note="qmd"]')).toHaveText('.qmd files now open in Redlines.');
    await expect(row.getByRole('button', { name: 'Make Redlines the Default' })).toBeDisabled();
    await shot(j, prefs, 'preferences-default-app-made');
  });

  test('says which app macOS kept for .qmd files, and leaves the button', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'default-app=few&answer=kept');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await row.getByRole('button', { name: 'Make Redlines the Default' }).click();
    await expect(row.locator('[data-note="qmd"]')).toHaveText(
      '.qmd files still open in Example Editor.',
    );
    await expect(row.getByRole('button', { name: 'Make Redlines the Default' })).toBeEnabled();
    await shot(j, prefs, 'preferences-default-app-kept');
  });

  test('says only what opens Markdown files where macOS says nothing of .qmd files', async ({
    start,
  }) => {
    // The row as it was before .qmd files were in it.
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'default-app=markdown');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[role="status"]')).toHaveText('Markdown files open in TextEdit.');
    await expect(row.locator('[data-note="qmd"]')).toHaveCount(0);
    await shot(j, prefs, 'preferences-default-app-markdown-only');
    await row.getByRole('button', { name: 'Make Redlines the Default' }).click();
    await expect(row.locator('[role="status"]')).toHaveText('Markdown files now open in Redlines.');
    await expect(row.locator('[data-note="qmd"]')).toHaveCount(0);
  });

  test('has nothing left to do once Redlines opens both', async ({ start }) => {
    const j = await start({ doc: 'Hello.\n', tracking: false });
    const prefs = await preferences(j, 'default-app=redlines');
    const row = prefs.locator(`[data-row="${LABEL}"]`);
    await expect(row.locator('[data-note="qmd"]')).toHaveText('.qmd files open in Redlines.');
    await expect(row.getByRole('button', { name: 'Make Redlines the Default' })).toBeDisabled();
    await shot(j, prefs, 'preferences-default-app-redlines');
  });
});
