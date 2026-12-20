// Every failure of a run says what happened and offers one thing to do next (#1878), in the same
// line in Ask's bubble, a comment's thread and the chat. The page's scripted agent fails with a
// cause when the last line of a question or a comment says `fail <cause>`, and `fail once <cause>`
// answers when it is tried again (src/dev-agents.ts). Each row of the table in docs/design.md §8.6
// is a picture here, for the look review.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

/** Each cause, and the button its line offers. */
const ROWS: [string, string][] = [
  ['not-installed', 'Install…'],
  ['too-old', 'Update…'],
  ['signed-out', 'Sign In…'],
  ['no-agent', 'Set Up an Agent…'],
  ['model', 'Choose a Model…'],
  ['unsupported', 'Choose an Agent…'],
  ['unreachable', 'Try Again'],
  ['network', 'Try Again'],
  ['limit', 'Try Again'],
  ['busy', 'Try Again'],
  ['timed-out', 'Try Again'],
  ['stopped', 'Try Again'],
  ['changed', 'Try Again'],
  ['tools', 'Try Again'],
];

test.describe('a failure says what to do, with one button', () => {
  test('in Ask’s bubble, for every cause, and Try Again asks again', async ({ start }) => {
    // Fourteen failures in a row, each a moment of the scripted agent's.
    test.setTimeout(90_000);
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await expect(bubble).toBeVisible();
    const field = bubble.locator('textarea');
    const failed = bubble.locator('.rl-live-line-failed');
    for (const [cause, label] of ROWS) {
      await field.fill(`fail ${cause}`);
      await j.press('Enter');
      await expect(failed.getByRole('button', { name: label })).toBeVisible({ timeout: 6000 });
      // One button that does the next thing, then the log, smaller, then the cross.
      await expect(failed.locator('.rl-live-line-do')).toHaveCount(1);
      await expect(failed.getByRole('button', { name: 'Show log' })).toBeVisible();
      // Nothing raw, and no command to type.
      expect(await failed.innerText()).not.toMatch(/`|<!--|auth login|codex login/);
      await j.shot(`failure-ask-${cause}`);
    }

    await field.fill('fail once network');
    await j.press('Enter');
    await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await failed.getByRole('button', { name: 'Try Again' }).click();
    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toContainText('scripted answer', { timeout: 8000 });
    await expect(failed).toHaveCount(0);
    await j.shot('failure-ask-tried-again');
  });

  test('in a comment’s thread, and Try Again runs it again', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'redlines',
      settings: { agentAccess: 'document' },
    });
    /** Comments on `word` with `text`, and returns the thread's note. */
    const comment = async (word: string, text: string) => {
      await j.selectText(word);
      await j.press('Alt+Meta+m');
      const box = j.page.locator('.rl-note-box textarea');
      await expect(box).toBeVisible();
      await box.fill(text);
      await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
      return j.page.locator('.rl-note', { hasText: text });
    };
    const signedOut = await comment('importer', '@claude fail signed-out');
    const line = signedOut.locator('.rl-live-line-failed');
    await expect(line.getByRole('button', { name: 'Sign In…' })).toBeVisible({ timeout: 6000 });
    await expect(line).toContainText("Claude isn't signed in.");
    await j.shot('failure-comment-signed-out');

    // The script fails this one once: Try Again runs the same post, and Claude replies.
    const network = await comment('tests', '@claude fail once network');
    const again = network.locator('.rl-live-line-failed');
    await expect(again.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await j.shot('failure-comment-network');
    await again.getByRole('button', { name: 'Try Again' }).click();
    await expect(network).toContainText('Scripted reply, for development.', { timeout: 8000 });
    await expect(again).toHaveCount(0);
    await j.shot('failure-comment-tried-again');
  });

  test('in the chat, and the message that failed stays in its history', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    await j.press('Control+Meta+s');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    const field = chat.locator('.rl-chat-field');
    await field.fill('fail once limit');
    await field.press('Enter');
    const failed = chat.locator('.rl-chat-live .rl-live-line-failed');
    await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await expect(failed).toContainText('usage limit');
    await j.shot('failure-chat-limit');
    await failed.getByRole('button', { name: 'Try Again' }).click();
    await expect(chat.locator('.rl-chat-theirs')).toContainText('scripted answer', {
      timeout: 8000,
    });
    await expect(chat.locator('.rl-chat-ended')).toHaveText(
      'Couldn’t answer: Claude has hit its usage limit.',
    );
    await j.shot('failure-chat-tried-again');
  });
});
