// The list of chats for documents that moved (#1592): chats kept for a path that holds no file are
// listed under the document's own, and attached to the open document only when the person says so.

import { expect, test } from '../src/journey.ts';

const RECORD = JSON.stringify({
  version: 2,
  conversations: [
    {
      id: 'one',
      title: '',
      turns: [
        {
          question: 'When does the importer ship?',
          answer: 'In April.',
          agent: { id: 'claude', name: 'Claude' },
          at: Date.now() - 86_400_000 * 3,
        },
      ],
      created: Date.now() - 86_400_000 * 3,
      updated: Date.now() - 86_400_000 * 3,
    },
    {
      id: 'two',
      title: 'Review of the security section',
      turns: [],
      created: Date.now() - 86_400_000,
      updated: Date.now() - 86_400_000,
    },
  ],
});

for (const scheme of ['light', 'dark'] as const) {
  test(`lists the chats of a document that moved, and attaches them on request (${scheme})`, async ({
    start,
  }) => {
    const j = await start({
      tracking: false,
      view: 'clean',
      scheme,
    });
    await j.press('Control+Meta+s');
    await j.page.evaluate(
      ([key, text]) => window.__redlines!.keepMovedChat(key!, text!),
      ['old-plan.md', RECORD],
    );
    // Another document takes the window, so that its chats are read and the moved ones looked for.
    await j.page.evaluate(() =>
      window.__redlines!.openFile('new-plan.md', '# The plan\n\nThe importer ships in April.\n'),
    );
    await expect
      .poll(() => j.page.evaluate(() => window.__redlines!.controller.state.path))
      .toBe('new-plan.md');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const rows = j.page.locator('.rl-chat-moved-row');
    await expect(rows).toHaveCount(1);
    await expect(j.page.locator('.rl-chat-moved-head')).toHaveText(
      'Chats for documents that moved',
    );
    await expect(rows.locator('.rl-chat-row-title')).toHaveText('old-plan.md');
    await expect(rows.locator('.rl-chat-row-meta')).toHaveText(/^2 chats · /);
    const list = j.page.locator('.rl-chat-list');
    expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await j.shot(`chat-moved-list-${scheme}`);

    await rows.locator('.rl-chat-row-more').click();
    await j.page.getByRole('menuitem', { name: 'Delete…' }).click();
    await expect(j.page.locator('.rl-chat-confirm')).toContainText(
      'Delete this moved document’s chats?',
    );
    await j.shot(`chat-moved-delete-${scheme}`);
    await j.press('Escape');

    await rows.locator('.rl-chat-attach').click();
    await expect(rows).toHaveCount(0);
    await expect(j.page.locator('.rl-chat-list .rl-chat-row-main')).toHaveCount(2);
    await expect(j.page.locator('.rl-chat-row-title').first()).toHaveText(
      'Review of the security section',
    );
    await j.shot(`chat-moved-attached-${scheme}`);
  });
}
