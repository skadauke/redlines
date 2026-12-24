// A hint on an item near the window's edge is inside the window (#2193): it is centred on its
// item, and one wider than its item, on an item at the window's right edge, ran past it.

import { expect, test } from '../src/journey.ts';

const DOC = 'A line of text that runs to the right side of the column, to be clicked at its end.\n';

test.describe('the toolbar hint near the window edge @views', () => {
  test('a hint on an item at the window’s right edge stays inside the window', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, view: 'redlines' });
    await j.page.setViewportSize({ width: 1024, height: 700 });
    await j.settle();
    await j.click('its end', { button: 'right' });
    const panel = j.page.locator('.rl-toolbar');
    await expect(panel).toBeVisible();
    // The bar moved so that Comment, whose hint is wider than it, ends 8 px from the window's
    // right edge, where a bar's last item stands when the bar is put against that edge.
    const comment = panel.getByRole('button', { name: /^Comment/ });
    await comment.evaluate((button) => {
      const bar = button.closest<HTMLElement>('.rl-toolbar')!;
      const shift = button.getBoundingClientRect().right - bar.getBoundingClientRect().left;
      bar.style.left = `${window.innerWidth - 8 - shift}px`;
    });
    await comment.hover();
    const tip = j.page.locator('.rl-toolbar-tip');
    await expect(tip).toBeVisible();
    await j.settle();
    await j.shot('hint-at-right-edge');
    const box = await tip.boundingBox();
    const width = j.page.viewportSize()!.width;
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  });
});
