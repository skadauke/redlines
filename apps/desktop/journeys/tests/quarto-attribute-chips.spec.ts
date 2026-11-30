// A picture's id and attributes are a chip, as a heading's are (#1586): after a figure's caption, the
// id; under a picture with no id, its first attribute. A press on the chip opens just the braces, as
// source, with the picture and the caption still drawn. Opened for editing, a chip's source is the
// body's size, as a column chip's source is, and a closed chip stays small (#1582).
// The page has no files: its development build has a stand-in for them (`window.__redlinesImages`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const PICTURES = [
  '# Study design {#sec-design}',
  '',
  'Participants move through three stages. @fig-sketch shows the plan, and @tbl-owners the owners.',
  '',
  '![A sketch of the plan](sketch.png){#fig-sketch width=60%}',
  '',
  '![A second picture, with no id](sketch.png){.lightbox width=200px}',
  '',
  '| Workstream | Owner |',
  '|------------|-------|',
  '| Recruitment | Ada |',
  '',
  ': Owners {#tbl-owners}',
  '',
  'After the table.',
  '',
].join('\n');

const SIZES = [
  '# Study design {#sec-design}',
  '',
  'A paragraph of the body, whose size the chips are measured against.',
  '',
  '::: {.columns}',
  '::: {.column width="50%"}',
  'Left column.',
  ':::',
  '::: {.column width="50%"}',
  'Right column.',
  ':::',
  ':::',
  '',
  'After the columns.',
  '',
].join('\n');

async function sketch(j: { page: import('@playwright/test').Page }) {
  await j.page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 110;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#e8e2d6';
    context.fillRect(0, 0, 320, 110);
    context.strokeStyle = '#c0392b';
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(115, 92);
    context.lineTo(160, 18);
    context.lineTo(205, 92);
    context.stroke();
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('sketch.png', blob);
  });
}

test.describe('quarto attribute chips @blocks', () => {
  test("a figure's id is a chip after its caption, and a press opens just the braces", async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await sketch(j);
    await j.page.evaluate((text) => window.__redlines!.openFile('pictures.qmd', text), PICTURES);
    await j.caretAtEnd();
    const figure = j.page.locator('.cm-line.rl-figure');
    const plain = j.page.locator('.cm-line.rl-picture-attrs');
    await expect(figure).toHaveCount(1);
    await expect(plain).toHaveCount(1);
    await expect
      .poll(() =>
        figure.locator('.rl-image img').evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await j.settle();
    // The chip says the id: `width=60%` is in the source it opens. The picture with no id says its
    // first attribute.
    await expect(figure.locator('.rl-attr-chip')).toHaveText('#fig-sketch');
    await expect(plain.locator('.rl-attr-chip')).toHaveText('.lightbox');
    expect(await figure.textContent()).toBe('Figure 1: A sketch of the plan#fig-sketch');
    expect(await j.page.locator('.cm-content').innerText()).not.toMatch(/\{#fig|width=60|\]\(/);
    await j.shot('quarto-attribute-chips-closed');

    // A press on the chip opens the braces, and only them.
    await figure.locator('.rl-attr-chip').click();
    await expect(figure.locator('.rl-attr-source')).toHaveText('{#fig-sketch width=60%}');
    await expect(figure.locator('.rl-attr-chip')).toHaveCount(0);
    await expect(figure.locator('.rl-image img'), 'the picture stays drawn').toHaveCount(1);
    await expect(figure.locator('.rl-figure-label'), 'and so does the caption').toHaveText(
      'Figure 1: ',
    );
    const open = await j.page.evaluate(() => {
      const line = document.querySelector('.cm-line.rl-figure')!;
      const picture = line.querySelector('.rl-image img')!.getBoundingClientRect();
      const braces = line.querySelector('.rl-attr-source')!.getBoundingClientRect();
      const body = [...document.querySelectorAll('.cm-line')].find((each) =>
        each.textContent?.startsWith('Participants'),
      )!;
      return {
        bracesTop: braces.top,
        pictureBottom: picture.bottom,
        size: parseFloat(getComputedStyle(line.querySelector('.rl-attr-source')!).fontSize),
        bodySize: parseFloat(getComputedStyle(body).fontSize),
      };
    });
    expect(open.bracesTop, 'the braces are under the picture').toBeGreaterThanOrEqual(
      open.pictureBottom - 1,
    );
    expect(open.size, 'at the size of the body').toBeCloseTo(open.bodySize, 1);
    await j.shot('quarto-attribute-chips-figure-open');

    // The braces are edited as text, and the figure is still one when the caret leaves them.
    await j.caretAfter('width=6');
    await j.press('Backspace');
    await j.type('7', 'fast');
    expect(await j.cmText()).toContain('{#fig-sketch width=70%}');
    await j.caretAtEnd();
    await expect(figure.locator('.rl-attr-chip')).toHaveText('#fig-sketch');
    await expect(figure.locator('.rl-figure-label')).toHaveText('Figure 1: ');

    // The picture with no id opens its braces the same way.
    await plain.locator('.rl-attr-chip').click();
    await expect(plain.locator('.rl-attr-source')).toHaveText('{.lightbox width=200px}');
    await expect(plain.locator('.rl-image img')).toHaveCount(1);
    await j.shot('quarto-attribute-chips-picture-open');
  });

  test("a chip's source opens at the body's size, as a column chip's does", async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await j.page.evaluate((text) => window.__redlines!.openFile('sizes.qmd', text), SIZES);
    await j.caretAtEnd();
    const body = j.page.locator('.cm-line', { hasText: 'A paragraph of the body' });
    const size = (locator: import('@playwright/test').Locator) =>
      locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const bodySize = await size(body);
    // A heading's chip is small while it is closed.
    const headChip = j.page.locator('.cm-line .rl-attr-chip', { hasText: '#sec-design' });
    const chipSize = await size(headChip);
    expect(chipSize, 'a closed chip stays small').toBeLessThan(bodySize);
    await j.shot('quarto-attribute-chips-heading-closed');
    // Opened, its source is the body's size.
    await headChip.click();
    const headSource = j.page.locator('.cm-line .rl-attr-source');
    await expect(headSource).toHaveText('{#sec-design}');
    const headingSize = await size(headSource);
    expect(headingSize, 'a heading chip opens at the body size').toBeCloseTo(bodySize, 1);
    await j.shot('quarto-attribute-chips-heading-open');
    // A column chip's source is a line of the body: the same size.
    await j.caretAfter('Left column.');
    const columnChip = j.page
      .locator('.cm-line .rl-div-chip', { hasText: 'column width=50%' })
      .first();
    await expect(columnChip).toBeVisible();
    await j.shot('quarto-attribute-chips-column-closed');
    await columnChip.click();
    const fence = j.page.locator('.cm-line', { hasText: '::: {.column width="50%"}' }).first();
    await expect(fence).toBeVisible();
    const columnSize = await size(fence);
    expect(columnSize, 'a column chip opens at the body size').toBeCloseTo(bodySize, 1);
    expect(headingSize, 'and the two are the same size').toBeCloseTo(columnSize, 1);
    await j.shot('quarto-attribute-chips-column-open');
  });
});
