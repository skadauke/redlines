// #2357: the handles of tables and pictures follow the text size, held between 75% and 150%, as a
// checklist's boxes follow it. At 50% the table's row grip is three quarters of its size, at 200%
// half again as large; the window zoom scales them as it scales everything. Lines keep their width.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

/** Saves a flat-colored picture at `path`, for the page's stand-in for files. */
async function save(page: Page, path: string): Promise<void> {
  await page.evaluate(async (path) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 120;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#5b7fa6';
    context.fillRect(0, 0, 240, 120);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    (
      window as unknown as { __redlinesImages: { replace(path: string, blob: Blob): void } }
    ).__redlinesImages.replace(path, blob);
  }, path);
}

const DOC = [
  'The lantern keeper keeps a list.',
  '',
  '| Item | Count |',
  '| ---- | ----- |',
  '| Cotton wicks | 40 |',
  '| Lamp oil | 12 |',
  '',
  '![the harbor](harbor.png)',
  '',
  'After the picture.',
  '',
].join('\n');

const scale = (page: Page) =>
  page.evaluate(() =>
    Number(document.documentElement.style.getPropertyValue('--rl-text-scale') || '1'),
  );

/** Presses Larger or Smaller Text until the text size is `target`. */
async function sizeTo(j: { page: Page; press(key: string): Promise<void> }, target: number) {
  for (let i = 0; i < 20 && (await scale(j.page)) !== target; i++) {
    await j.press((await scale(j.page)) < target ? 'Control+Meta+=' : 'Control+Meta+-');
  }
  expect(await scale(j.page)).toBe(target);
}

const box = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    // As drawn, not rounded here: every length of a handle is on whole pixels (docs/widgets.md).
    const { width, height } = el.getBoundingClientRect();
    return { width, height };
  }, selector);

test.describe('handles follow the text size @tables', () => {
  for (const [text, mark] of [
    [0.5, 0.75],
    [1, 1],
    [2, 1.5],
  ] as const) {
    test(`at ${text * 100}%, the table's and the picture's handles are ${mark} times their size (#2357)`, async ({
      start,
    }) => {
      // Walking the text size takes a few presses, each one laid out again.
      test.setTimeout(120_000);
      const j = await start({ tracking: false, view: 'redlines' });
      await save(j.page, 'harbor.png');
      await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
      await expect(j.page.locator('.rl-image img')).toBeVisible();
      await sizeTo(j, text);
      await j.settle();

      // The pointer over the table's second row: its grip and the table's handle show.
      const cell = j.page.locator('.rl-tc', { hasText: 'Cotton wicks' }).first();
      await cell.scrollIntoViewIfNeeded();
      await cell.hover();
      await expect(j.page.locator('.rl-grip')).toBeVisible();
      const grip = await box(j.page, '.rl-grip');
      const corner = await box(j.page, '.rl-table-select');
      expect(grip?.width).toBe(Math.round(14 * mark));
      expect(corner).toEqual({ width: Math.round(24 * mark), height: Math.round(24 * mark) });
      await j.shot(`marks-table-${text * 100}`);

      // The picture selected: its handle at the top left and its resize handles.
      const picture = j.page.locator('.rl-image img');
      await picture.scrollIntoViewIfNeeded();
      // The picture's frame takes the press (its handles are in it).
      await picture.click({ force: true });
      await picture.hover({ force: true });
      await expect(j.page.locator('.rl-image-move')).toBeVisible();
      const move = await box(j.page, '.rl-image-move');
      const resize = await box(j.page, '.rl-image-handle');
      expect(move).toEqual({ width: Math.round(24 * mark), height: Math.round(24 * mark) });
      expect(resize?.width).toBe(Math.round(14 * mark));
      await j.shot(`marks-picture-${text * 100}`);
    });
  }
});
