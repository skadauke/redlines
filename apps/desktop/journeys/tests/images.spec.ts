// Images: one alone in its paragraph is a block of its own, drawn the same with Track Changes on or
// off. With no alignment it stands at the left, as GitHub, Word and Quick Look draw it, and where the
// file centers it or puts it at the right, it is there (#1866). The page has no files: its
// development build has a stand-in for them (`window.__redlinesImages`, `DevImages` in `src/host.ts`).

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

/** Saves a flat-colored picture `width` × `height` at `path`, for the page's stand-in for files. */
async function save(page: Page, path: string, width: number, height: number): Promise<void> {
  await page.evaluate(
    async ({ path, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#5b7fa6';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      (
        window as unknown as { __redlinesImages: { replace(path: string, blob: Blob): void } }
      ).__redlinesImages.replace(path, blob);
    },
    { path, width, height },
  );
}

/** Where each drawn picture stands in its line: the gaps, in px, at its left and at its right. */
async function gaps(page: Page): Promise<{ left: number; right: number }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('.cm-content .rl-image-own img')].map((img) => {
      const line = img.closest('.cm-line')!;
      const style = getComputedStyle(line);
      const box = img.getBoundingClientRect();
      const column = line.getBoundingClientRect();
      return {
        left: box.left - (column.left + parseFloat(style.paddingLeft)),
        right: column.right - parseFloat(style.paddingRight) - box.right,
      };
    }),
  );
}

test.describe('images @blocks', () => {
  for (const tracking of [false, true]) {
    test(`an image alone in its paragraph stands at the left, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      // The sample document, which has a folder for its pictures (an Untitled one has none).
      const j = await start({ tracking: false, view: 'redlines' });
      await save(j.page, 'figure.png', 240, 120);
      await j.page.evaluate(() => window.__redlines!.editor.setDoc('Intro\n\n'));
      if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
      await j.caretAtEnd();
      await j.paste('![A figure](figure.png)');
      await j.press('Enter', 'Enter');
      await j.type('After');
      await j.settle();
      const image = j.page.locator('.rl-image');
      await expect(image, 'the image is drawn').toHaveCount(1);
      await expect(image, 'it is drawn as an image alone in its paragraph').toHaveClass(
        /rl-image-own/,
      );
      await expect(j.page.locator('.rl-image img')).toBeVisible();
      await j.shot(`image-alone-${tracking ? 'tracked' : 'plain'}`);
      // Its left edge is the column's: GitHub, Word and Quick Look draw it there (#1866).
      const [placed] = await gaps(j.page);
      expect(Math.abs(placed!.left), 'it starts at the column’s left edge').toBeLessThan(2);
      expect(placed!.right, 'with the room at its right').toBeGreaterThan(20);
    });
  }

  test('an image the file centers, or puts at the right, is there; one with none at the left (#1866)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await save(j.page, 'figure.png', 240, 120);
    await j.page.evaluate(
      (doc) => window.__redlines!.editor.setDoc(doc),
      [
        'A picture dragged in, as the editor writes it:',
        '',
        '<img src="figure.png" width="160">',
        '',
        'One the file centers:',
        '',
        '<img src="figure.png" width="160" align="center">',
        '',
        'And one at the right:',
        '',
        '<img src="figure.png" width="160" align="right">',
        '',
        'The end.',
        '',
      ].join('\n'),
    );
    // The caret at the start, so that the picture with no alignment is in view at every text size.
    await j.caretAtStart();
    await expect(j.page.locator('.cm-content .rl-image-own img')).toHaveCount(3);
    await j.settle();
    await j.baseline('image-places');
    const [none, centered, right] = await gaps(j.page);
    expect(Math.abs(none!.left), 'no alignment: at the left').toBeLessThan(2);
    expect(Math.abs(centered!.left - centered!.right), 'centered').toBeLessThan(2);
    expect(Math.abs(right!.right), 'at the right').toBeLessThan(2);
  });

  test('an image among words stays in its line', async ({ start }) => {
    const j = await start({
      doc: 'Words ![A cat](https://example.com/cat.png) more words\n',
      tracking: false,
      view: 'redlines',
    });
    await j.caretAtStart();
    await expect(j.page.locator('.rl-image')).not.toHaveClass(/rl-image-own/);
  });
});
