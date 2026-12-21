// Links in an agent's answer are links (#1881), in Ask's bubble, a comment's replies and the chat:
// a Markdown link and an address written out go to the web, a file in the folder opens at its line,
// and any other address is the text the agent wrote. The page's scripted agent answers a question
// or a comment that says `show links` with one of each (src/dev-agents.ts).

import type { Locator } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

/** The links an answer shows, as the scripted agent writes them. */
async function expectLinks(answer: Locator): Promise<void> {
  const format = answer.getByRole('link', { name: 'the format' });
  await expect(format).toHaveAttribute('title', 'https://example.org/format');
  // The full stop after an address written out ends the sentence: it isn't part of the address.
  const guide = answer.getByRole('link', { name: 'https://example.org/guide', exact: true });
  await expect(guide).toHaveAttribute('title', 'https://example.org/guide');
  // A file in the folder is a link once it is found, and shows where it really is.
  await expect(answer.getByRole('link', { name: 'sample.md' })).toHaveAttribute(
    'title',
    /sample\.md$/,
  );
  // Anything else is what the agent wrote, and no link.
  await expect(answer).toContainText('[run me](javascript:alert(1))');
  await expect(answer.getByRole('link', { name: 'run me' })).toHaveCount(0);
}

test.describe('an agent’s links', () => {
  test('in Ask’s bubble', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'links.md',
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    await bubble.locator('textarea').fill('show links');
    await j.press('Enter');
    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toContainText('Some links', { timeout: 8000 });
    await expectLinks(answer);
    await answer.getByRole('link', { name: 'the format' }).hover();
    await j.shot('answer-links-ask');
  });

  test('in a comment’s reply', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'links.md',
      tracking: false,
      view: 'redlines',
      settings: { agentAccess: 'document' },
    });
    await j.selectText('importer');
    await j.press('Alt+Meta+m');
    const box = j.page.locator('.rl-note-box textarea');
    await expect(box).toBeVisible();
    await box.fill('@claude show links');
    await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
    // At 200% text the rail has room only for dots: the note opens from its dot.
    const dot = j.page.getByRole('button', { name: 'Note by Ada Lovelace' });
    if (await dot.isVisible()) await dot.click();
    const note = j.page.locator('.rl-note', { hasText: '@claude show links' });
    await expect(note).toContainText('Some links', { timeout: 8000 });
    // A reply's More opens the rest of it, and the links in it.
    await note.locator('.rl-more').click();
    await expectLinks(note);
    await j.shot('answer-links-comment');
  });

  test('in the chat', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'links.md',
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    await j.press('Control+Meta+s');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    const field = chat.locator('.rl-chat-field');
    await field.fill('show links');
    await field.press('Enter');
    const answer = chat.locator('.rl-chat-theirs');
    await expect(answer).toContainText('Some links', { timeout: 8000 });
    await expectLinks(answer);
    await j.shot('answer-links-chat');
  });
});
