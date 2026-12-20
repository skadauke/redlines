// A picture in a Quarto column (#1539) is drawn in its column, scaled to the column's width, in the
// frame with the handles every picture has, beside the same picture drawn as a figure below the
// columns. The document opens as a file does: its pictures are found once the host knows its
// folder, which is after the text is first drawn. A click on the picture opens the columns to
// their source, with the caret on the picture's line.
// The page has no files: its development build has a stand-in for them (`window.__redlinesImages`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  '# Pictures',
  '',
  '::: {.columns}',
  '::: {.column width="30%"}',
  '![A narrow sketch](sketch.png)',
  ':::',
  '::: {.column width="30%"}',
  '- one',
  '- two',
  '- three',
  ':::',
  '::: {.column}',
  'The widest column holds a few words.',
  ':::',
  ':::',
  '',
  '![A pencil sketch of the red caret](sketch.png){#fig-sketch}',
  '',
  'After the pictures.',
  '',
].join('\n');

test.describe('a picture in a quarto column @blocks', () => {
  test('is drawn in its column, at its width, as the figure below is', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    // A sketch on warm paper, wider than the column.
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 400;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#e8e2d6';
      context.fillRect(0, 0, 600, 400);
      context.strokeStyle = '#c0392b';
      context.lineWidth = 12;
      context.beginPath();
      context.moveTo(200, 320);
      context.lineTo(300, 80);
      context.lineTo(400, 320);
      context.stroke();
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('sketch.png', blob);
    });
    await j.page.evaluate((text) => window.__redlines!.openFile('pictures.qmd', text), DOC);
    await j.caretAfter('After the pictures.');
    const picture = j.page.locator('.rl-columns .rl-column').first().locator('.rl-image img');
    await expect(picture, 'the picture in the column is drawn').toHaveCount(1);
    await expect
      .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    // From the top, the heading above the columns too: every box that scrolls the text.
    await j.page.evaluate(() => {
      let box: HTMLElement | null = window.__redlines!.editor.view.contentDOM;
      for (; box; box = box.parentElement) box.scrollTop = 0;
    });
    await j.settle();
    await j.shot('quarto-column-picture');
    const { image, column } = await j.page.evaluate(() => {
      const first = document.querySelector('.rl-columns .rl-column')!;
      const img = first.querySelector('.rl-image img')!;
      return {
        image: img.getBoundingClientRect().width,
        column: first.getBoundingClientRect().width,
      };
    });
    expect(image, 'scaled to the column').toBeLessThanOrEqual(column + 0.5);
    expect(image, 'and as wide as it').toBeGreaterThan(column * 0.9);
    // In its frame, with the handle the others have: at its right, since it stands at the left (#1866).
    const handle = j.page
      .locator('.rl-columns .rl-column')
      .first()
      .locator('.rl-image-frame .rl-image-handle');
    await expect(handle).toHaveCount(1);
    await expect(handle).toHaveClass(/rl-image-handle-right/);
    // A click on it opens the columns, with the caret on its line.
    const box = (await picture.boundingBox())!;
    await j.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    expect((await j.caret()).lineText).toBe('![A narrow sketch](sketch.png)');
    expect(await j.cmText()).toBe(DOC);
  });
});
