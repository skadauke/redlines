// The notification that says an agent's program or the Redlines skill can be updated (#1558): in the
// lower right, as news, with Update and Not Now, never taking the focus. The page's `?agent-updates`
// stands scripted answers in: Claude Code has a newer version out and its skill is older than the
// app's; Codex is up to date.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n';

test.describe('the update notices @views', () => {
  test('say what can be updated, and Update does it and says so', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, query: '?agent-updates' });
    const card = j.page.locator('.rl-notification', { hasText: 'Updates are available' });
    await expect(card).toBeVisible({ timeout: 8000 });
    await expect(card).toContainText('Claude Code and the Redlines skill for Claude Code');
    await expect(card.getByRole('button')).toHaveText(['Not Now', 'Update']);
    // News that asks nothing now: it doesn't take the keyboard from the document.
    expect(
      await j.page.evaluate(() => document.activeElement?.closest('.rl-notification') !== null),
    ).toBe(false);
    await j.shot('agent-updates-card');

    await card.getByRole('button', { name: 'Update' }).click();
    const done = j.page.locator('.rl-notification', { hasText: 'Updated Claude Code' });
    await expect(done).toBeVisible({ timeout: 8000 });
    await expect(done).toContainText('Updated Claude Code and the Redlines skill for Claude Code.');
    await j.shot('agent-updates-done');
  });

  test('Not Now puts it away', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, query: '?agent-updates' });
    const card = j.page.locator('.rl-notification', { hasText: 'Updates are available' });
    await expect(card).toBeVisible({ timeout: 8000 });
    await card.getByRole('button', { name: 'Not Now' }).click();
    await expect(card).toHaveCount(0);
    // What was put away is still there for the palette: it is a command, not news.
    await j.caretAfter('importer');
    await j.press('Meta+Shift+P');
    await j.page.keyboard.type('Update Claude');
    await expect(j.page.locator('.rl-toolbar-result-name').first()).toHaveText(
      'Update Claude Code',
    );
    await j.shot('agent-updates-palette');
  });
});
