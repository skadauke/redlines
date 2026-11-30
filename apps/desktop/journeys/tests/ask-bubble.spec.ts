// Ask's bubble (#1378): a long answer scrolls in a bubble of about half the window, the bubble is
// resized by its edges and keeps its size, and it stays until Esc or its close button.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# The plan',
  '',
  'The importer ships in April, after the security review.',
  '',
  'The tests run in CI on every pull request.',
  '',
  'Nobody has to install anything to read the files.',
  '',
].join('\n');

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;
    test(`a long answer scrolls, the edges resize the bubble, and it stays (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      const bubble = j.page.locator('.rl-qa');
      const exchange = bubble.locator('.rl-qa-exchange');

      await j.page.getByText('The importer ships in April').click({ clickCount: 3 });
      await j.press('Alt+Meta+a');
      await expect(bubble).toBeVisible();
      await expect(bubble.getByRole('button', { name: 'Close' })).toBeVisible();
      await j.shot(`ask-bubble-open-${look}`);
      await j.page.locator('.rl-qa textarea').fill('Give me a long answer');
      await j.press('Enter');
      const allow = bubble.getByRole('button', { name: 'Just This Document' });
      if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
      await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
      await j.settle();

      // About half the window, and the rest scrolls, with no scroll bar across. A large text size
      // leaves the exchange less than the two lines of the answer that the bubble always shows,
      // under the agent's name (#1589): it is as high as they need, which is its least height.
      const windowHeight = await j.page.evaluate(() => innerHeight);
      const box = await bubble.boundingBox();
      const least = await bubble.evaluate(
        (el) => parseFloat(/min\(([\d.]+)px/.exec(el.style.minHeight)?.[1] ?? '0') || 0,
      );
      expect(box!.height).toBeLessThanOrEqual(Math.max(windowHeight / 2, least) + 1);
      const scroll = await exchange.evaluate((el) => ({
        down: el.scrollHeight > el.clientHeight,
        across: el.scrollWidth > el.clientWidth,
      }));
      expect(scroll).toEqual({ down: true, across: false });
      await j.shot(`ask-bubble-long-answer-${look}`);

      // A click in the text leaves it.
      await j.page.locator('.cm-content').getByText('The plan').click();
      await j.page.waitForTimeout(400);
      await expect(bubble).toBeVisible();

      // The corner makes it wider and taller.
      const corner = await bubble.locator('.rl-qa-edge-corner').boundingBox();
      const x = corner!.x + corner!.width / 2;
      const y = corner!.y + corner!.height / 2;
      await j.page.mouse.move(x, y);
      await j.page.mouse.down();
      await j.page.mouse.move(x + 60, y + 60, { steps: 4 });
      await j.page.mouse.up();
      const wider = await bubble.boundingBox();
      // The corner is in the window: under a short document the editor makes room for the bubble.
      expect(y).toBeLessThan(windowHeight);
      expect(wider!.width).toBeGreaterThan(box!.width + 40);
      expect(wider!.height).toBeGreaterThan(box!.height + 40);
      await j.shot(`ask-bubble-resized-${look}`);

      // Closed, and opened again: the size is kept.
      await bubble.getByRole('button', { name: 'Close' }).click();
      await expect(bubble).toBeHidden();
      await j.page.getByText('The tests run in CI').click({ clickCount: 3 });
      await j.press('Alt+Meta+a');
      await expect(bubble).toBeVisible();
      expect(Math.abs((await bubble.boundingBox())!.width - wider!.width)).toBeLessThanOrEqual(1);
      await j.press('Escape');
      await expect(bubble).toBeHidden();
    });
  }
}
