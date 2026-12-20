// #1848: ↓ at the end of the document, from a picture that is the last line of a list item, then a
// letter. The letter is a paragraph of its own below the list, in the file as the view draws it:
// never at the document's start, nor on the line under the picture, where the file reads it as
// going on the picture's paragraph while the view drew it below the list.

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

test.describe('↓ below a picture in a list item @blocks', () => {
  for (const [name, doc] of [
    ['intro', 'Intro.\n\n- item\n\n  ![a picture](picture.png)\n'],
    ['alone', '- item\n\n  ![a picture](picture.png)\n'],
    ['first-line', '- ![a picture](picture.png)\n'],
  ] as const) {
    for (const tracking of [true, false]) {
      test(`${name}: types below the picture, not at the document's start, Track Changes ${tracking ? 'on' : 'off'} (#1848)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines' });
        await save(j.page, 'picture.png');
        await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), doc);
        if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
        await expect(j.page.locator('.rl-image img')).toBeVisible();
        await j.caretAfter('picture.png)');
        await j.press('ArrowDown');
        await j.type('x');
        await j.settle();
        await j.shotWithCaret(`picture-down-${name}-${tracking ? 'tracked' : 'plain'}`);
        const text = await j.cmText();
        // The file as the Plain view shows it: the letter after a blank line, at the column's left.
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('raw'));
        await j.settle();
        await j.shot(`picture-down-${name}-${tracking ? 'tracked' : 'plain'}-file`);
        const body = doc.trimEnd();
        if (tracking) {
          expect(text.split('\n\n<!-- redlines')[0], 'an insertion below the list').toMatch(
            new RegExp(
              `^${body.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\n<!--ins (\\w+)-->\\n\\nx<!--/\\1-->$`,
            ),
          );
        } else {
          expect(text, 'a paragraph below the list').toBe(`${body}\n\nx\n`);
        }
      });
    }
  }
});
