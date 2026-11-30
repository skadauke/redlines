// Emphasis, code, links and math in a figure's or a table's caption are drawn, as in a paragraph,
// not shown as marks (#1626), and their marks show only where the caret is in the element.
// The page has no files: its development build has a stand-in for them (`window.__redlinesImages`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  '# Captions {#sec-captions}',
  '',
  '![A *very* **bold** `code` caption with $x^2$ and a [link](https://example.com)](sketch.png){#fig-marks}',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '',
  ': Owners *now*, **bold**, `code`, $y^2$ and a [link](https://example.com) {#tbl-marks}',
  '',
  'After the table.',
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

test.describe('quarto caption marks @blocks', () => {
  test("the marks in a figure's and a table's caption are drawn, not shown", async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await sketch(j);
    await j.page.evaluate((text) => window.__redlines!.openFile('captions.qmd', text), DOC);
    await j.caretAtEnd();
    const figure = j.page.locator('.cm-line.rl-figure');
    const table = j.page.locator('.cm-line.rl-table-caption');
    await expect(figure).toHaveCount(1);
    await expect(table).toHaveCount(1);
    // The formulas come once the engine has loaded.
    await expect(figure.locator('.rl-math math')).toHaveCount(1);
    await expect(table.locator('.rl-math math')).toHaveCount(1);
    await expect
      .poll(() =>
        figure.locator('.rl-image img').evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await j.settle();

    for (const [name, line] of [
      ['figure', figure],
      ['table', table],
    ] as const) {
      // What is read: the words, with none of the marks, the address or the dollars.
      const text = (await line.innerText()).replace(/\s+/g, ' ');
      expect(text, `${name}: no mark shows`).not.toMatch(/[*`[\]$]|https|example\.com/);
      // And they are drawn as what they are.
      const look = await line.evaluate((el) => {
        const style = (selector: string) => {
          const found = el.querySelector(selector);
          return found ? getComputedStyle(found) : null;
        };
        return {
          em: style('.rl-em')?.fontStyle,
          strong: Number(style('.rl-strong')?.fontWeight),
          code: style('.rl-code')?.fontFamily,
          link: style('.rl-link')?.textDecorationLine,
        };
      });
      expect(look.em, `${name}: emphasis is italic`).toBe('italic');
      expect(look.strong, `${name}: strong is bold`).toBeGreaterThanOrEqual(600);
      expect(look.code, `${name}: code is monospace`).toMatch(/cousine|mono/i);
      expect(look.link, `${name}: a link is underlined`).toContain('underline');
    }
    // A formula in the figure's caption is the size of the one in the table's.
    const [figureMath, tableMath] = await Promise.all(
      [figure, table].map((line) =>
        line.locator('.rl-math').evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
      ),
    );
    expect(figureMath, "a figure caption's formula is the table caption's size").toBeCloseTo(
      tableMath!,
      1,
    );
    await j.shot('quarto-caption-marks');

    // The marks show where the caret is in the element, and only there.
    await j.caretAfter('A *ver');
    const shown = (await figure.innerText()).replace(/\s+/g, ' ');
    expect(shown).toContain('*very*');
    expect(shown).not.toContain('**bold**');
    await expect(figure.locator('.rl-image img'), 'the picture stays drawn').toHaveCount(1);
    await j.shot('quarto-caption-marks-caret-in-figure');
    await j.caretAfter('Owners *no');
    expect(await table.innerText()).toContain('*now*');
    await j.shot('quarto-caption-marks-caret-in-table');
  });
});
