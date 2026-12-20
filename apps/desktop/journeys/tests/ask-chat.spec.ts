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
    // the first time, where the ask is kept. The line is as wide as the column, and the bubble,
    // 400 wide (#1590) and 800 at 200% text size, is over it: the click is beside the bubble, at
    // its right, or at its left where the bubble reaches the line's end (#1857).
    const line = (await j.page.getByText('The tests run in CI.').boundingBox())!;
    const over = (await bubble.boundingBox())!;
    const beside = [line.x + line.width - 20, line.x + 20].find(
      (x) => x < over.x - 4 || x > over.x + over.width + 4,
    );
    expect(beside, 'the line shows beside the bubble').toBeDefined();
    await j.page.mouse.click(beside!, line.y + line.height / 2);
    await j.page.waitForTimeout(500);
    await expect(bubble).toBeVisible();
    await bubble.getByRole('button', { name: 'Close' }).click();
    await expect(bubble).toBeHidden();
    // The sidebar was closed: it opens, and the tip points at its Chat tab, which it rings.
    const tip = j.page.locator('.rl-chat-tip');
    await expect(tip).toContainText('Every ask is kept in Chat.');
    await expect(j.page.locator('.rl-sidebar')).toBeVisible();
    const tab = j.page.getByRole('tab', { name: 'Chat' });
    await expect(tab).toHaveClass(/rl-tour-target/);
    const tipBox = (await tip.boundingBox())!;
    const tabBox = (await tab.boundingBox())!;
    expect(tipBox.y).toBeGreaterThan(tabBox.y + tabBox.height);
    expect(tipBox.y).toBeLessThan(tabBox.y + tabBox.height + 24);
    await j.shot('ask-chat-tip');
    // The keyboard stayed in the text.
    expect(await j.page.evaluate(() => document.activeElement?.className)).toContain('cm-content');
    await tip.getByRole('button', { name: 'OK' }).click();
    await expect(tip).toBeHidden();
    await expect(tab).not.toHaveClass(/rl-tour-target/);
    // Once: the next bubble closed says nothing.
    await j.page
      .locator('.cm-content')
      .getByText('The importer ships in April.')
      .click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
    await j.press('Escape');
    await expect(bubble).toBeHidden();
    await j.page.waitForTimeout(400);
    await expect(tip).toBeHidden();
    await j.press('Control+Meta+s');
    await expect(j.page.locator('.rl-sidebar')).toBeHidden();

    // The chat was not open: Open in Chat is the way to it, from a second Ask.
    await j.page.locator('.cm-content').getByText('The tests run in CI.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
    await bubble.getByRole('button', { name: 'Open in Chat' }).click();
    await expect(bubble).toBeHidden();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    // This Ask is a conversation of its own (#1592): its one turn, with the passage it was about.
    await expect(j.page.locator('.rl-chat-theirs')).toHaveCount(1);
    await expect(j.page.locator('.rl-chat-about-label').first()).toHaveText('Asked about');
    expect(await j.page.locator('.rl-chat-log').innerText()).not.toMatch(/\*\*|##|Sources:/);
    await j.shot('chat-with-asks');
    // The list has the three Asks, each its own conversation.
    await j.page.locator('.rl-chat-back').click();
    await expect(j.page.locator('.rl-chat-row')).toHaveCount(3);
    await j.shot('chat-list-of-asks');
  });
});
