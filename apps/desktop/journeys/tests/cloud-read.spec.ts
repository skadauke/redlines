// A file in a cloud folder that isn't downloaded to the Mac (#383): the agent's read of it times
// out, and the window says, in its own words, that it may not be downloaded and what to do. A
// comment's reply, Ask's bubble and the chat say it alike: the page's scripted agent reads "the
// cloud file" when it is asked to (src/dev-agents.ts).

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

const WARNING =
  'Claude couldn’t read ~/Library/CloudStorage/Dropbox/plan.md: it’s in Dropbox, and may not be downloaded to this Mac. Download it in Finder, then ask again.';

/** Redlines' own words, whole: never the agent's. */
async function expectWarning(j: Journey): Promise<void> {
  await expect(j.page.getByText(WARNING)).toBeVisible({ timeout: 8000 });
}

test.describe('a cloud file that may not be downloaded', () => {
  test('from a comment', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'redlines',
      settings: { agentAccess: 'document' },
    });
    await j.selectText('importer');
    await j.press('Alt+Meta+m');
    const box = j.page.locator('.rl-note-box textarea');
    await expect(box).toBeVisible();
    await box.fill('@claude read the cloud file');
    await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
    await expectWarning(j);
    await j.settle();
    await j.shot('cloud-read');
  });

  test('from Ask’s bubble', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    await bubble.locator('textarea').fill('read the cloud file');
    await j.press('Enter');
    await expectWarning(j);
    // The question is answered all the same.
    await expect(bubble.locator('.rl-qa-answer')).toContainText('plan.md timed out', {
      timeout: 8000,
    });
    await j.settle();
    await j.shot('cloud-read-ask');
  });

  test('from the chat', async ({ start }) => {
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
    await field.fill('read the cloud file');
    await field.press('Enter');
    await expectWarning(j);
    await expect(chat.locator('.rl-chat-theirs')).toContainText('plan.md timed out', {
      timeout: 8000,
    });
    await j.settle();
    await j.shot('cloud-read-chat');
  });
});
