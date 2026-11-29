// The tip on the Chat tab (#1378): the first time a bubble with an answer is closed, a card of the
// tour's look points at the sidebar's Chat tab, the sidebar open or closed before.

import { expect, test } from '../src/journey.ts';

for (const scheme of ['light', 'dark'] as const) {
  for (const sidebar of ['open', 'closed'] as const) {
    test(`points at the Chat tab, the sidebar ${sidebar} (${scheme})`, async ({ start }) => {
      const j = await start({
        doc: 'The importer ships in April.\n\nThe tests run in CI.\n',
        tracking: false,
        view: 'clean',
        scheme,
      });
      const aside = j.page.locator('.rl-sidebar');
      if (sidebar === 'open') {
        await j.press('Control+Meta+s');
        await expect(aside).toBeVisible();
      }
      const bubble = j.page.locator('.rl-qa');
      await j.page
        .locator('.cm-content')
        .getByText('The importer ships in April.')
        .click({ clickCount: 3 });
      await j.press('Alt+Meta+a');
      await j.press('Enter');
      await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
      await j.press('Escape');
      await expect(bubble).toBeHidden();
      const tip = j.page.locator('.rl-chat-tip');
      await expect(tip).toHaveText(/Every ask is kept in Chat\./);
      await expect(aside).toBeVisible();
      const tab = j.page.getByRole('tab', { name: 'Chat' });
      await expect(tab).toHaveClass(/rl-tour-target/);
      // The arrow is over the tab: the card's top is just under it, and spans its middle.
      const card = (await tip.boundingBox())!;
      const at = (await tab.boundingBox())!;
      const middle = at.x + at.width / 2;
      expect(card.y).toBeGreaterThan(at.y + at.height);
      expect(card.x).toBeLessThan(middle);
      expect(card.x + card.width).toBeGreaterThan(middle);
      await j.shot(`ask-chat-tip-sidebar-${sidebar}-${scheme}`);
      // A click on the tab puts it away, and shows the chat.
      await tab.click();
      await expect(tip).toBeHidden();
      await expect(j.page.locator('.rl-chat')).toBeVisible();
    });
  }
}
