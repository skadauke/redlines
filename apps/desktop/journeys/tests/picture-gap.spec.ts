// A picture on a line of its own starts where its line starts (#1552): the space above it is the
// space between blocks and no more, so in a column it lines up with the text beside it. CodeMirror's
// zero-width buffers beside a widget each made a line box next to the picture, an empty line above
// it and another below.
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
  'The text above the picture.',
  '',
  '![A sketch of the caret](sketch.png)',
  '',
  'The text below it.',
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
  'The widest column holds words.',
  ':::',
  ':::',
  '',
  'After the columns.',
  '',
].join('\n');

test.describe('a picture on its own line @blocks', () => {
  test('has no empty line above it or below it, and lines up with the text beside it', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 110;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#e8e2d6';
      context.fillRect(0, 0, 300, 110);
      context.strokeStyle = '#c0392b';
      context.lineWidth = 8;
      context.beginPath();
      context.moveTo(105, 92);
      context.lineTo(150, 18);
      context.lineTo(195, 92);
      context.stroke();
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('sketch.png', blob);
    });
    await page.evaluate((text) => window.__redlines!.openFile('pictures.qmd', text), DOC);
    await j.caretAtEnd();
    await expect(page.locator('.rl-image img')).toHaveCount(2);
    await expect
      .poll(() =>
        page
          .locator('.rl-image img')
          .first()
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await j.settle();
    const read = await page.evaluate(() => {
      const box = (el: Element) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      };
      const lines = [...document.querySelectorAll('.cm-content > .cm-line')];
      const line = lines.find((each) => each.querySelector(':scope > .rl-image-own'))!;
      const above = line.previousElementSibling!;
      const picture = line.querySelector('.rl-image-own')!;
      const columns = [...document.querySelectorAll('.rl-columns .rl-column')].map((column) => ({
        text: (column.textContent ?? '').trim().slice(0, 12),
        first: box(column.querySelector('.cm-line')!),
        picture: column.querySelector('.rl-image-own')
          ? box(column.querySelector('.rl-image-own')!)
          : null,
        item: column.querySelector('.rl-li') ? box(column.querySelector('.rl-li')!) : null,
      }));
      const space = parseFloat(getComputedStyle(line).paddingTop);
      return {
        line: box(line),
        above: box(above),
        picture: box(picture),
        below: box(line.nextElementSibling!),
        space,
        columns,
      };
    });
    // On a line of its own, in the document: only the space between blocks above the picture, and
    // nothing under it but its own room.
    expect(
      read.picture.top - read.above.bottom,
      'the space above is the space between blocks',
    ).toBeCloseTo(read.space, 0);
    expect(read.line.height, 'the line holds the space above and the picture').toBeCloseTo(
      read.space + read.picture.height,
      0,
    );
    // In a column, it starts where the column does, beside the text of the others.
    const [first, second] = read.columns;
    expect(first?.picture, 'the picture is in the first column').not.toBeNull();
    expect(
      Math.abs(first!.picture!.top - second!.first.top),
      'the picture starts where the next column’s text does',
    ).toBeLessThan(1.5);
    expect(first!.first.height, 'the column’s line is the picture').toBeCloseTo(
      first!.picture!.height,
      0,
    );
    await j.shot('picture-gap-columns');
  });
});
