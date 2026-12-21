// Help › Start as a New Install… and Restore My Setup (#1874), dev builds only: the cards they show.
// The page's `?new-install=start` or `?new-install=restore` stands scripted answers in: a setup is
// set aside, and the last restore couldn't put the preferences back. So the page shows the warning
// at the top, the reminder that this is a new install, and the question the menu's row asks.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n';

test.describe('a new install for testing @views', () => {
  test('Start as a New Install asks first, and says what it sets aside', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, query: '?new-install=start' });
    const question = j.page.locator('.rl-notification', { hasText: 'Start as a new install' });
    await expect(question).toBeVisible({ timeout: 8000 });
    await expect(question).toContainText('Help › Restore My Setup puts it all back');
    await expect(question.getByRole('button', { name: 'Start as New Install' })).toBeVisible();
    const reminder = j.page.locator('.rl-notification', { hasText: 'This is a new install' });
    await expect(reminder).toBeVisible();
    const warning = j.page.locator('.rl-notification', { hasText: 'couldn’t do all of it' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('the preferences couldn’t go back');
    // None of them takes the keyboard from the document.
    expect(
      await j.page.evaluate(() => document.activeElement?.closest('.rl-notification') !== null),
    ).toBe(false);
    await j.shot('new-install-start');
  });

  test('Restore My Setup asks first, and says nothing is lost', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, query: '?new-install=restore' });
    const question = j.page.locator('.rl-notification', { hasText: 'Restore your setup' });
    await expect(question).toBeVisible({ timeout: 8000 });
    await expect(question).toContainText('puts your own setup back');
    await expect(question.getByRole('button', { name: 'Restore My Setup' })).toBeVisible();
    await j.shot('new-install-restore');
  });
});
