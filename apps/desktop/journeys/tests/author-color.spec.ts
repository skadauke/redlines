// Your own color (#1316, design §5.5): the color you picked is the one your changes and your caret
// are drawn in, and no one else wears it, in either look; red until you pick another.

import { expect, test } from '../src/journey.ts';

const DOC = [
  'Ada wrote <!--ins k3x9-->this<!--/k3x9--> and Bo wrote <!--ins m4p7-->that<!--/m4p7-->.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
  '  m4p7: {by: bo, at: 2026-10-31T09:31Z}',
  '-->',
  '',
].join('\n');

/** The color an author color token is drawn as: what a probe in the page computes. */
const drawn = (page: import('@playwright/test').Page, n: number) =>
  page.evaluate((color) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--rl-author-${color})`;
    document.body.append(probe);
    const found = getComputedStyle(probe).color;
    probe.remove();
    return found;
  }, n);

test.describe('your own color @views', () => {
  test('is red until you pick another', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await expect(j.page.locator('.rl-ins', { hasText: 'this' }).first()).toHaveClass(
      /rl-author-1\b/,
    );
    await expect(j.page.locator('.rl-ins', { hasText: 'that' }).first()).not.toHaveClass(
      /rl-author-1\b/,
    );
  });

  test('draws your changes and your caret in the color you picked, and Bo, who had it, in another', async ({
    start,
  }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'redlines',
      settings: { authorColor: 4, people: [{ handle: 'bo', color: 4 }] },
    });
    const mine = j.page.locator('.rl-ins', { hasText: 'this' }).first();
    const bos = j.page.locator('.rl-ins', { hasText: 'that' }).first();
    await expect(mine).toHaveClass(/rl-author-4\b/);
    await expect(bos).toHaveClass(/rl-author-[2-8]\b/);
    await expect(bos).not.toHaveClass(/rl-author-4\b/);
    // The caret is in it too.
    await j.caretAfter('Ada wrote');
    const content = j.page.locator('.cm-content');
    expect(await content.evaluate((el) => getComputedStyle(el).caretColor)).toBe(
      await drawn(j.page, 4),
    );
    await j.shot('author-color-picked');
  });

  test('is drawn again when the color is changed in Preferences, in a window that is open', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const mine = j.page.locator('.rl-ins', { hasText: 'this' }).first();
    await expect(mine).toHaveClass(/rl-author-1\b/);
    // Another window of the app saves it: this one hears of it through the page's storage.
    await j.page.evaluate(() => {
      const key = 'redlines.settings';
      const now = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...now, authorColor: 6 }));
      window.dispatchEvent(new StorageEvent('storage', { key }));
    });
    await expect(mine).toHaveClass(/rl-author-6\b/);
  });
});
