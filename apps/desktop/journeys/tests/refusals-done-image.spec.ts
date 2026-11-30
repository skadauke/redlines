// What a refusal of a picture used to say, done by the editor (#1601, step 4): a picture pasted
// where it wouldn't be drawn (here, inside a link's address) goes on a line of its own after the
// paragraph, and nothing is said.

import { expect, test } from '../src/journey.ts';

const DOC = [
  'See [the plan](https://example.com/plan) for the dates.',
  '',
  'Second paragraph, after a gap.',
  '',
].join('\n');

/** Pastes a red picture at the caret, as ⌘V does with an image on the clipboard. */
async function pastePicture(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 160, 90);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', {
      clipboardData: transfer,
      bubbles: true,
      cancelable: true,
    });
    document.querySelector('.cm-content')!.dispatchEvent(event);
  });
}

test.describe('what a refusal of a picture asked for, done', () => {
  test("a picture pasted at a heading's # goes on its own line after the heading", async ({
    start,
  }) => {
    const j = await start({
      doc: '# The plan\n\nFirst paragraph.\n',
      tracking: true,
      view: 'redlines',
    });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    await j.caretAfter('#');
    await pastePicture(j.page);
    const image = j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first();
    await image.waitFor({ timeout: 5000 }).catch(() => undefined);
    await j.shot('image-pasted-at-heading-mark');
    await expect(image).toBeVisible();
    const text = await j.text();
    expect(text).toMatch(/^# The plan\n/);
    expect(text).toMatch(/!\[\]\([^)]*red\.png\)[\s\S]*First paragraph\./);
  });

  test('a picture pasted inside a link address goes on its own line after the paragraph', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    // Saved, so that the document has a folder for the image.
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    await j.caretAfter('https://exam');
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, 160, 90);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
      const event = new ClipboardEvent('paste', {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      });
      document.querySelector('.cm-content')!.dispatchEvent(event);
    });
    // The shot is taken whether or not the picture came, so that a refusal shows in it too.
    const image = j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first();
    await image.waitFor({ timeout: 5000 }).catch(() => undefined);
    await j.shot('image-pasted-in-address');
    await expect(image).toBeVisible();
    const text = await j.text();
    expect(text).toContain('See [the plan](https://example.com/plan) for the dates.');
    expect(text).toMatch(/for the dates\.\s*<!--ins \w+-->\s*!\[\]\([^)]*red\.png\)/);
  });
});
