// An answer's Markdown is drawn alike in Ask's bubble, the chat and what More opens of a reply
// (#1956): headings, lists, quotes, tables and code, and nothing of the Markdown itself shows. The
// page's scripted agent answers a question or a comment that says `show markdown` with one of each
// (src/dev-agents.ts). A reply's first line stays as typed.

import type { Locator } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

/** What an answer shows of the scripted agent's Markdown. */
async function expectDrawn(answer: Locator): Promise<void> {
  await expect(answer.getByRole('heading', { name: 'Two steps' })).toBeVisible();
  await expect(answer.locator('ol li')).toHaveText(['Draft the notes', 'Sign them in release.md']);
  await expect(answer.locator('ol strong')).toHaveText('notes');
  await expect(answer.locator('blockquote')).toHaveText('Nothing ships on a Friday.');
  await expect(answer.locator('th')).toHaveText(['Step', 'When', 'Who']);
  await expect(answer.locator('tbody tr')).toHaveCount(2);
  await expect(answer.locator('pre code')).toHaveText('pnpm release --dry-run');
  // Nothing of the Markdown shows.
  const words = await answer.innerText();
  expect(words).not.toMatch(/##|\*\*|```|\| :?-|^>/m);
}

test.describe('an agent’s Markdown', () => {
  test('in Ask’s bubble', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'release.md',
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    await bubble.locator('textarea').fill('show markdown');
    await j.press('Enter');
    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toContainText('The release', { timeout: 8000 });
    await expect(answer.locator('em')).toHaveText('Markdown');
    await expectDrawn(answer);
    // The table fits the bubble, or scrolls in place: the bubble never grows sideways.
    const [table, bubbleBox] = await Promise.all([
      answer.locator('.rl-md-table').boundingBox(),
      bubble.boundingBox(),
    ]);
    expect((table?.x ?? 0) + (table?.width ?? 0)).toBeLessThanOrEqual(
      (bubbleBox?.x ?? 0) + (bubbleBox?.width ?? 0),
    );
    await j.shot('answer-markdown-ask');
  });

  test('in a comment’s reply: its first line as typed, and More drawn', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'release.md',
      tracking: false,
      view: 'redlines',
      settings: { agentAccess: 'document' },
    });
    await j.selectText('importer');
    await j.press('Alt+Meta+m');
    const box = j.page.locator('.rl-note-box textarea');
    await expect(box).toBeVisible();
    await box.fill('@claude show markdown');
    await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
    // At 200% text the rail has room only for dots: the note opens from its dot.
    const dot = j.page.getByRole('button', { name: 'Note by Ada Lovelace' });
    if (await dot.isVisible()) await dot.click();
    const note = j.page.locator('.rl-note', { hasText: '@claude show markdown' });
    await expect(note).toContainText('The release, in *Markdown*, for development.', {
      timeout: 8000,
    });
    await note.locator('.rl-more').click();
    await expectDrawn(note.locator('.rl-comment-more'));
    await j.shot('answer-markdown-comment');
  });

  test('in the chat', async ({ start }) => {
    const j = await start({
      doc: DOC,
      file: 'release.md',
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    await j.press('Control+Meta+s');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    const field = chat.locator('.rl-chat-field');
    await field.fill('show markdown');
    await field.press('Enter');
    const answer = chat.locator('.rl-chat-theirs');
    await expect(answer).toContainText('The release', { timeout: 8000 });
    await expect(answer.locator('em')).toHaveText('Markdown');
    await expectDrawn(answer);
    await j.shot('answer-markdown-chat');
  });
});
