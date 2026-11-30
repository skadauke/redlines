// A Quarto figure's caption (#1585): an image with a `{#fig-…}` id on a line of its own is drawn with
// "Figure 1: …" under its picture, numbered as the cross-references to it are and in the style of
// the table's caption beside it, in every look. Its words are text in the line, edited where they
// are, with the picture still drawn; the syntax around them is hidden, and the attributes are a chip.
// The page has no files: its development build has a stand-in for them (`window.__redlinesImages`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  '# Methods {#sec-methods}',
  '',
  'The sketch is @fig-sketch, a second one @fig-second, and the owners are in @tbl-owners.',
  '',
  '![A pencil sketch of the red caret](sketch.png){#fig-sketch}',
  '',
  '![The same sketch, once more, with a caption that is long enough to wrap onto a second line under its picture, centered as Quarto centers it](sketch.png){#fig-second}',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '| Beta      | Bo    |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  'A paragraph after the table.',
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

test.describe('quarto figure captions @blocks', () => {
  for (const view of ['redlines', 'simple', 'clean'] as const) {
    test(`a figure's caption is under its picture, as the table's is, in ${view}`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view });
      await sketch(j);
      await j.page.evaluate((text) => window.__redlines!.openFile('figures.qmd', text), DOC);
      await j.caretAtEnd();
      const figures = j.page.locator('.cm-line.rl-figure');
      await expect(figures, 'both figures are drawn as figures').toHaveCount(2);
      await expect
        .poll(() =>
          figures
            .first()
            .locator('.rl-image img')
            .evaluate((img) => (img as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
      await j.settle();
      const read = await j.page.evaluate(() => {
        const lines = [...document.querySelectorAll('.cm-line.rl-figure')];
        const of = (line: Element) => {
          const picture = line.querySelector('.rl-image img')!.getBoundingClientRect();
          const label = line.querySelector('.rl-figure-label')!.getBoundingClientRect();
          const words = line.querySelector('.rl-figure-words')!.getBoundingClientRect();
          return {
            text: line.textContent,
            pictureBottom: picture.bottom,
            pictureCenter: picture.left + picture.width / 2,
            labelTop: label.top,
            labelLeft: label.left,
            wordsRight: words.right,
            lineCenter: (() => {
              const box = line.getBoundingClientRect();
              return box.left + box.width / 2;
            })(),
          };
        };
        const style = (selector: string) => {
          const el = document.querySelector(selector)!;
          const css = getComputedStyle(el);
          return { size: css.fontSize, weight: css.fontWeight, color: css.color };
        };
        return {
          figures: lines.map(of),
          figureLabel: style('.rl-figure-label'),
          tableLabel: style('.rl-table-caption-label'),
          figureWords: style('.rl-figure-words'),
          tableText: style('.rl-table-caption'),
          refs: [...document.querySelectorAll('.rl-xref')].map((link) => link.textContent),
        };
      });
      expect(read.figures[0]?.text).toBe('Figure 1: A pencil sketch of the red caret#fig-sketch');
      expect(read.figures[1]?.text).toMatch(/^Figure 2: The same sketch, once more/);
      expect(read.refs).toEqual(['Figure 1', 'Figure 2', 'Table 1']);
      // Under the picture, and centered under it as Quarto centers it.
      for (const figure of read.figures) {
        expect(figure.labelTop, 'the caption starts below the picture').toBeGreaterThanOrEqual(
          figure.pictureBottom - 1,
        );
        expect(
          Math.abs(figure.pictureCenter - figure.lineCenter),
          'the picture is centered',
        ).toBeLessThan(2);
      }
      // In the table caption's style: the same size, weight and grays.
      expect(read.figureLabel).toEqual(read.tableLabel);
      expect(read.figureWords.size).toBe(read.tableText.size);
      expect(read.figureWords.color).toBe(read.tableText.color);
      expect(await j.page.locator('.cm-content').innerText()).not.toMatch(/!\[|\]\(|\{#fig/);
      await j.shot(`quarto-figure-caption-${view}`);
    });
  }

  test('the caption words are edited in place, and the chip opens the braces', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await sketch(j);
    await j.page.evaluate((text) => window.__redlines!.openFile('figures.qmd', text), DOC);
    await j.caretAtEnd();
    const figures = j.page.locator('.cm-line.rl-figure');
    await expect(figures.first().locator('.rl-image img')).toHaveCount(1);
    // A click in the words puts the caret there, and the picture stays drawn.
    await figures.first().locator('.rl-figure-words').click();
    await j.type(' **bold**', 'fast');
    const text = await j.cmText();
    // Where the click was, inside the alt text, between `![` and `](`.
    expect(text).toMatch(/!\[A pencil sketch.*\*\*bold\*\*.*red caret\]\(sketch\.png\)/);
    await expect(
      figures.first().locator('.rl-image img'),
      'the picture is still drawn',
    ).toHaveCount(1);
    expect(await figures.first().textContent()).toMatch(
      /^Figure 1: A pencil sketch .*bold.*red caret/,
    );
    await j.shot('quarto-figure-caption-editing');
    // The chip opens just the braces (#1586): the picture and the caption stay drawn.
    await figures.first().locator('.rl-attr-chip').click();
    await expect(figures.first().locator('.rl-attr-source')).toHaveText('{#fig-sketch}');
    await expect(figures.first().locator('.rl-image img')).toHaveCount(1);
    expect((await j.caret()).lineText).toMatch(/\]\(sketch\.png\)\{#fig-sketch\}$/);
    await j.shot('quarto-figure-caption-source');
  });
});
