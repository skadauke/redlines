// The Chat tab lists the document's conversations (#1592): each Ask and each chat with a title from
// its first question, the agent and the time; New Chat and Search above, and Rename and Delete… in
// a row's ⋯ menu.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# The plan',
  '',
  'The importer ships in April, after the security review.',
  '',
  'The tests run in CI on every pull request.',
  '',
  'Nobody has to install anything to read the files.',
  '',
].join('\n');

/** Asks `question` about `text`, waits for the answer, and closes the bubble. */
async function askAbout(j: Journey, text: string, question: string): Promise<void> {
  const bubble = j.page.locator('.rl-qa');
  await j.page.locator('.cm-content').getByText(text).click({ clickCount: 3 });
  await j.press('Alt+Meta+a');
  await expect(bubble).toBeVisible();
  await j.page.locator('.rl-qa textarea').fill(question);
  await j.press('Enter');
  const allow = bubble.getByRole('button', { name: 'Just This Document' });
  if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
  await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
  await bubble.getByRole('button', { name: 'Close' }).click();
  await expect(bubble).toBeHidden();
}

/** Three Asks, then the Chat tab at the list. */
async function withThreeAsks(j: Journey): Promise<void> {
  await askAbout(j, 'The importer ships in April', 'When does the importer ship?');
  await askAbout(j, 'The tests run in CI', 'Which tests run on every pull request?');
  await askAbout(j, 'Nobody has to install', 'Who reads the files?');
  await j.page.getByRole('tab', { name: 'Chat' }).click();
  await expect(j.page.locator('.rl-chat-list')).toBeVisible();
  await expect(j.page.locator('.rl-chat-row')).toHaveCount(3);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`lists the conversations, and opens one with its way back (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean', scheme });
    await j.press('Control+Meta+s');
    await withThreeAsks(j);
    const rows = j.page.locator('.rl-chat-row');
    // The newest first, each with its title, the agent and the time.
    await expect(rows.locator('.rl-chat-row-title')).toHaveText([
      'Who reads the files?',
      'Which tests run on every pull request?',
      'When does the importer ship?',
    ]);
    await expect(rows.first().locator('.rl-chat-row-meta')).toHaveText(/^Claude · Today /);
    await expect(j.page.locator('.rl-chat-privacy')).toContainText('Kept on this Mac');
    // Nothing is cut off at the side of the column.
    const list = j.page.locator('.rl-chat-list');
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await j.shot(`chat-list-${scheme}`);

    await rows.nth(2).hover();
    await expect(rows.nth(2).locator('.rl-chat-row-more')).toBeVisible();
    await rows.nth(1).locator('.rl-chat-row-more').click();
    await expect(j.page.locator('.rl-chat-menu')).toContainText('Rename');
    await expect(j.page.locator('.rl-chat-menu')).toContainText('Delete…');
    await j.shot(`chat-list-menu-${scheme}`);
    await j.press('Escape');
    await expect(j.page.locator('.rl-chat-menu')).toBeHidden();

    await rows.nth(2).locator('.rl-chat-row-main').click();
    await expect(j.page.locator('.rl-chat-head-title')).toHaveText('When does the importer ship?');
    await expect(j.page.locator('.rl-chat-head-meta')).toHaveText(/^Claude · Today /);
    await expect(j.page.locator('.rl-chat-theirs')).toHaveCount(1);
    await j.shot(`chat-conversation-${scheme}`);
    await j.page.locator('.rl-chat-back').click();
    await expect(rows).toHaveCount(3);
  });
}

test('starts a new chat, searches, renames and deletes (light)', async ({ start }) => {
  const j = await start({ doc: DOC, tracking: false, view: 'clean', scheme: 'light' });
  await j.press('Control+Meta+s');
  await withThreeAsks(j);
  const rows = j.page.locator('.rl-chat-row');

  // New Chat: a conversation once its first message is sent, first in the list.
  await j.page.getByRole('button', { name: 'New Chat' }).click();
  await expect(j.page.locator('.rl-chat-empty')).toBeVisible();
  await j.page.locator('.rl-chat-field').fill('What does this document say?');
  await j.page.locator('.rl-chat-field').press('Enter');
  await expect(j.page.locator('.rl-chat-theirs')).toContainText('scripted answer', {
    timeout: 6000,
  });
  await j.page.locator('.rl-chat-back').click();
  await expect(rows).toHaveCount(4);
  await expect(rows.first().locator('.rl-chat-row-title')).toHaveText(
    'What does this document say?',
  );

  // Search: the titles, and the words of the answers.
  const search = j.page.getByRole('textbox', { name: 'Search chats' });
  await search.fill('pull request');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('.rl-chat-row-title')).toHaveText(
    'Which tests run on every pull request?',
  );
  await search.fill('zzz nothing');
  await expect(j.page.locator('.rl-chat-none')).toHaveText('No chats match “zzz nothing”.');
  await j.shot('chat-list-search-none');
  await search.fill('');
  await expect(rows).toHaveCount(4);

  // Rename, from the row's menu.
  await rows.nth(1).locator('.rl-chat-row-more').click();
  await j.page.getByRole('menuitem', { name: 'Rename' }).click();
  const rename = j.page.locator('.rl-chat-rename');
  await expect(rename).toBeFocused();
  await rename.fill('Which tests run in CI?');
  await rename.press('Enter');
  await expect(rows.nth(1).locator('.rl-chat-row-title')).toHaveText('Which tests run in CI?');

  // Delete… asks first.
  await rows.nth(1).locator('.rl-chat-row-more').click();
  await j.page.getByRole('menuitem', { name: 'Delete…' }).click();
  await expect(j.page.locator('.rl-chat-confirm')).toContainText('Delete this chat?');
  await expect(j.page.locator('.rl-chat-confirm-title')).toHaveText('“Which tests run in CI?”');
  await j.shot('chat-delete-confirm');
  await j.page.getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(4);
  await rows.nth(1).locator('.rl-chat-row-more').click();
  await j.page.getByRole('menuitem', { name: 'Delete…' }).click();
  await j.page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(3);
});
