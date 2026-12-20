// #1849: a reference-style picture (`![a picture][pic]`, with `[pic]: picture.png` below) is drawn
// from its definition, one whose definition is missing stays the text it reads as, and text typed
// under the definition with Track Changes on leaves the definition one: the insertion opens on a
// line of its own, as below a rule, and never stands on the definition's line, where every picture
// that uses it would lose it.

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

const DOC = 'Intro.\n\n![a picture][pic]\n\n[pic]: picture.png\n';

test.describe('a reference-style picture @blocks', () => {
  test('is drawn from its definition, and one with none stays text (#1849)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await save(j.page, 'picture.png');
    await j.page.evaluate(
      (doc) => window.__redlines!.editor.setDoc(doc),
      `${DOC}\n![no definition][none]\n`,
    );
    await j.caretAtStart();
    await j.settle();
    await j.shot('reference-picture-drawn');
    await expect(j.page.locator('.rl-image img'), 'the defined one is drawn').toHaveCount(1);
    await expect(j.content).toContainText('![no definition][none]');
  });

  test('text typed under the definition leaves it one (#1849)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await save(j.page, 'picture.png');
    await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
    await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
    await expect(j.page.locator('.rl-image img')).toHaveCount(1);
    await j.caretAtEnd();
    await j.type('x');
    await j.settle();
    await j.shotWithCaret('reference-picture-end');
    const body = (await j.cmText()).split('\n\n<!-- redlines')[0]!;
    // The definition's line ends with its address: no marker after it.
    expect(body, 'the definition stays a line of its own').toMatch(
      /\n\[pic\]: picture\.png\n<!--ins (\w+)-->\n\nx<!--\/\1-->$/,
    );
    await expect(j.page.locator('.rl-image img'), 'the picture is still drawn').toHaveCount(1);
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('raw'));
    await j.settle();
    await j.shot('reference-picture-end-file');
  });
});
