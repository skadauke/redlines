// The agent menu (#1379): in Ask's bubble, the agent's name with its model opens the agents, and
// hovering one opens its models in a submenu, so that one click picks both; the keys do the same.

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;
    test(`the bubble's agent menu opens the models on hover, and one click picks both (${look})`, async ({
      start,
    }) => {
      const j = await start({
        doc: DOC,
        tracking: false,
        view: 'clean',
        query: '?models',
        scheme,
        textSize,
      });
      const bubble = j.page.locator('.rl-qa');
      await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
      await j.press('Alt+Meta+a');
      await expect(bubble).toBeVisible();
      const who = bubble.locator('.rl-qa-who');
      await expect(who.locator('.rl-agent-name')).toHaveText('Claude');

      await who.click();
      const list = j.page.locator('.rl-agent-menu:not(.rl-agent-submenu)');
      await expect(list).toBeVisible();
      await j.page.locator('.rl-agent-row', { hasText: 'Claude' }).hover();
      const sonnet = j.page.getByRole('menuitemradio', { name: 'Sonnet' });
      await expect(sonnet).toBeVisible();
      // Both lists are in the window, and the submenu beside the list.
      const box = await list.boundingBox();
      const sub = await j.page.locator('.rl-agent-submenu').boundingBox();
      const size = j.page.viewportSize()!;
      for (const b of [box!, sub!]) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(size.width);
        expect(b.y + b.height).toBeLessThanOrEqual(size.height);
      }
      expect(
        Math.abs(sub!.x - (box!.x + box!.width)) < 8 || sub!.x + sub!.width <= box!.x + 8,
      ).toBe(true);
      await j.shot(`agent-menu-bubble-${look}`);
      await sonnet.click();
      await expect(list).toBeHidden();
      await expect(who.locator('.rl-agent-model')).toHaveText('· Sonnet');
      // The keyboard went back to the question.
      expect(await j.page.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');

      // By keyboard: Tab to the button, ↓ opens, → opens the models, ↓ moves, Return picks.
      await who.focus();
      await j.press('ArrowDown');
      await expect(list).toBeVisible();
      await j.press('ArrowRight');
      await expect(sonnet).toBeFocused();
      await j.press('ArrowUp');
      await j.press('Enter');
      await expect(who.locator('.rl-agent-model')).toHaveText('· Opus');
      // Esc closes the menu, and leaves the bubble open.
      await who.click();
      await j.press('Escape');
      await expect(list).toBeHidden();
      await expect(bubble).toBeVisible();
    });
  }
}
