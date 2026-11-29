// An Ask is a turn in the document's chat (#1194): its answer shows in the bubble, with Open in
// Chat; the bubble stays until it is closed (#1378), and the first close says once that every ask
// is kept in Chat; the turn is in the chat, with the passage it was about.

import { expect, test } from '../src/journey.ts';

test.describe('Ask and the chat', () => {
  test('an Ask lands in the chat, Open in Chat shows it, and the bubble stays until it is closed', async ({
    start,
  }) => {
    const j = await start({
      doc: 'The importer ships in April.\n\nThe tests run in CI.\n',
      tracking: false,
      view: 'clean',
    });
    const bubble = j.page.locator('.rl-qa');

    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await expect(bubble).toBeVisible();
    await j.page.locator('.rl-qa textarea').fill('When does it ship?');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
    await expect(bubble.getByRole('button', { name: 'Open in Chat' })).toBeVisible();
    await j.shot('ask-bubble-with-chat');

    // The bubble stays for a click in the text, and goes by its close button, which says once,
    // the first time, where the ask is kept.
    await j.page.getByText('The tests run in CI.').click();
    await j.page.waitForTimeout(500);
    await expect(bubble).toBeVisible();
    await bubble.getByRole('button', { name: 'Close' }).click();
    await expect(bubble).toBeHidden();
    const hint = j.page.locator('.rl-notification[data-key="ask-chat-hint"]');
    await expect(hint).toContainText('Every ask is kept in Chat.');
    await j.shot('ask-chat-hint');
    await hint.getByRole('button', { name: 'Show Chat' }).click();
    await expect(j.page.locator('.rl-chat')).toBeVisible();
    await expect(j.page.locator('.rl-chat-theirs')).toHaveCount(1);
    await j.press('Control+Meta+c');

    // The chat was not open: Open in Chat is the way to it, from a second Ask.
    await j.page.getByText('The tests run in CI.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
    await bubble.getByRole('button', { name: 'Open in Chat' }).click();
    await expect(bubble).toBeHidden();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    await expect(j.page.locator('.rl-chat-theirs')).toHaveCount(2);
    await expect(j.page.locator('.rl-chat-about-label').first()).toHaveText('Asked about');
    expect(await j.page.locator('.rl-chat-log').innerText()).not.toMatch(/\*\*|##|Sources:/);
    await j.shot('chat-with-asks');
  });
});
