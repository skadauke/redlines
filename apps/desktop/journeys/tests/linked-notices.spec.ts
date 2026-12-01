// A refusal with a way out offers it in the card itself (#1601): no name set, "Add your name in
// Preferences to track changes." with Open Preferences, and a ledger that can't be read, "The list
// of changes at the end of this file is damaged…" with Open in Plain. Each is shown beside the card
// of a refusal that has no button (a name no file can have), which is its sibling at the top center.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const DAMAGED = 'Intro text here.\n\n<!-- redlines\nversion: 1\npeople: {ada: {name: Ada\n-->\n';
const TOP = '.rl-notifications-top .rl-notification';

/** A name no file can have is refused, in a card at the top center with no button. */
async function siblingRefusal(page: Page): Promise<void> {
  await page.locator('.rl-title-name').dblclick();
  await page.locator('.rl-title-field').fill('a/b.md');
  await page.keyboard.press('Enter');
  await expect(page.locator(TOP)).toHaveCount(1);
}

test.describe('a refusal with a way out @views', () => {
  test('no name is set: the card offers Open Preferences', async ({ start }) => {
    const j = await start({
      doc: 'Intro text here.\n',
      file: 'notes.md',
      tracking: true,
      view: 'redlines',
    });
    await siblingRefusal(j.page);
    // The editor says this when a tracked edit finds no author (the page always has one).
    await j.page.evaluate(() =>
      window.__redlines!.refuse('Add your name in Preferences to track changes.'),
    );
    const card = j.page.locator(TOP, { hasText: 'Add your name' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Open Preferences' })).toBeVisible();
    await j.shot('author-unknown-card');
    await card.getByRole('button', { name: 'Open Preferences' }).click();
    // The plain page has no Preferences window: it says so, and the card is gone.
    await expect(card).toHaveCount(0);
    await expect(j.page.locator('.rl-notice')).toHaveText('Preferences are in the app.');
  });

  test('the ledger can’t be read: the card offers Open in Plain, which opens it', async ({
    start,
  }) => {
    const j = await start({ doc: DAMAGED, file: 'notes.md', tracking: true, view: 'redlines' });
    await siblingRefusal(j.page);
    await j.caretAfter('Intro');
    await j.type('x');
    const card = j.page.locator(TOP, { hasText: 'The list of changes' });
    await expect(card).toBeVisible();
    await expect(card).toContainText("Redlines can't record changes");
    await expect(card).not.toContainText('ledger');
    await j.shot('unreadable-ledger-card');
    await card.getByRole('button', { name: 'Open in Plain' }).click();
    await expect(card).toHaveCount(0);
    await expect(j.page.locator('.cm-content')).toContainText('<!-- redlines');
    expect(await j.cmText()).toBe(DAMAGED);
  });
});
