// The printed page (#1536): File › Print draws the document as the Clean view does, formulas and
// inline HTML among it. The system's dialog can't be driven, so the page's print is held, and the
// window is drawn with the print media, as the dialog lays it out: the page that prints, alone.
// A Quarto file's page (#1484) draws its callouts, columns, citations, references and include as the
// editor does.

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesFiles?: { write(path: string, text: string): void };
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const BIB = [
  '@book{knuth1984,',
  '  author = {Knuth, Donald E.},',
  '  title = {The {TeX}book},',
  '  publisher = {Addison-Wesley},',
  '  year = {1984}',
  '}',
  '',
  '@book{lamport1994,',
  '  author = {Lamport, Leslie},',
  '  title = {{LaTeX}: A Document Preparation System},',
  '  publisher = {Addison-Wesley},',
  '  year = {1994}',
  '}',
].join('\n');

const PART = [
  'This paragraph comes from _part.qmd, an include. It points back to @sec-methods and @knuth1984, and its formula is $x^2 + y^2 = r^2$.',
  '',
  '::: {.callout-tip}',
  '## A tip from the include',
  '',
  'This callout is in _part.qmd too.',
  ':::',
  '',
].join('\n');

/** A Quarto file with the whole of the layer a print draws (the shape of Build 23's). */
const QMD = [
  '---',
  'title: "Printing a Quarto file"',
  'bibliography: refs.bib',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  'This file has callouts, columns, references, citations, math and an include.',
  '',
  '::: {.callout-note}',
  '## A note',
  '',
  'A note says something the reader should know.',
  ':::',
  '',
  '::: {.callout-warning title="Mind the gap"}',
  'A warning, titled by its attributes.',
  ':::',
  '',
  '::: {.callout-tip collapse="true"}',
  '## A folded tip',
  '',
  'A tip that starts folded, which a page prints open.',
  ':::',
  '',
  '- A list item that holds a callout:',
  '',
  '  ::: {.callout-important}',
  '  ## Inside an item',
  '',
  '  The callout belongs to the item above it.',
  '  :::',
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
  '::: {.callout-note}',
  '## In a column',
  '',
  'A callout in the widest column.',
  ':::',
  ':::',
  ':::',
  '',
  '# Methods {#sec-methods}',
  '',
  'The method is in @sec-intro and the result in @fig-sketch, @tbl-owners and @eq-mass. It follows the work of Knuth [@knuth1984] and, with a page, Lamport [@lamport1994, p. 4; @knuth1984]. As @knuth1984 shows, the text and the program are one. One key is missing [@nobody2001, p. 4].',
  '',
  'Water is H~2~O, a square is x^2^, and the inline formula $a^2 + b^2 = c^2$ sits in the line; the display stands alone:',
  '',
  '$$ E = mc^2 $$ {#eq-mass}',
  '',
  '![A pencil sketch of the red caret](sketch.png){#fig-sketch width=40%}',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '| Beta      | Bo    |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  '{{< include _part.qmd >}}',
  '',
  '# References {#sec-refs}',
  '',
  '::: {#refs}',
  ':::',
  '',
].join('\n');

/** Build 23's "Copy out", the lines that printed as their source. */
const DOC = [
  '## Copy out',
  '',
  'The **bold** word, some `inline code`, and a plan. The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:',
  '',
  '$$ E = mc^2 $$',
  '',
  '> A quote, and a line of code under it.',
  '',
  '```js',
  'const total = items.length;',
  '```',
  '',
  'A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.',
  '',
].join('\n');

test.describe('print @print', () => {
  test('prints formulas, a line break, a key and an unknown tag as the Clean view draws them', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    // The editor draws the formulas once the engine is loaded.
    await expect(j.page.locator('.cm-content .rl-math math')).toHaveCount(2);
    await j.shot('clean-view');
    // The dialog is the system's; the page stays filled until the person is back.
    await j.page.evaluate(() => {
      window.print = () => {};
    });
    await j.menu('Print…');
    const page = j.page.locator('#rl-print');
    await expect(page.locator('.rl-math math')).toHaveCount(2);
    await expect(page.locator('.rl-math-block math[display="block"]')).toHaveCount(1);
    await expect(page.locator('kbd')).toHaveText('Esc');
    await expect(page.locator('p br')).toHaveCount(1);
    const text = (await page.textContent()) ?? '';
    expect(text).toContain('a made-up tag around two words');
    expect(text).not.toMatch(/\$|<|>/);
    await j.page.emulateMedia({ media: 'print' });
    await j.shot('printed');
    await j.page.emulateMedia({ media: 'screen' });
  });

  test('prints a Quarto file with its callouts, columns, citations, references and include', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'clean' });
    await page.evaluate(
      async ([bib, part]) => {
        window.__redlinesFiles!.write('refs.bib', bib as string);
        window.__redlinesFiles!.write('_part.qmd', part as string);
        // A sketch on warm paper, wider than a column.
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
      },
      [BIB, PART],
    );
    await page.evaluate((text) => window.__redlines!.openFile('print-quarto.qmd', text), QMD);
    // The window reads the bibliography and the include, and the editor draws what it has read.
    await expect(page.locator('.cm-content .rl-cite').first()).toHaveText('(Knuth 1984)');
    // (The include is drawn once its line is in view; it is read before.)
    await j.caretAtEnd();
    await expect(page.locator('.rl-include-body .cm-content')).not.toHaveCount(0);
    await j.caretAtStart();
    await j.shot('quarto-clean-view');
    await page.evaluate(() => {
      window.print = () => {};
    });
    await j.menu('Print…');
    const sheet = page.locator('#rl-print');
    // What the editor draws, as the page: no fence, id, attribute or key of the layer shows.
    const text = (await sheet.textContent()) ?? '';
    expect(text).not.toMatch(/:::|\{#|\{\{<|\[@|@sec-|@fig-|@tbl-|@eq-|@knuth|~2~|\^2\^|collapse=/);
    await expect(sheet.locator('blockquote.rl-callout')).toHaveCount(6);
    await expect(sheet.locator('.rl-callout-title')).toHaveText([
      'A note',
      'Mind the gap',
      'A folded tip',
      'Inside an item',
      'In a column',
      'A tip from the include',
    ]);
    await expect(sheet.locator('.rl-cite').first()).toHaveText('(Knuth 1984)');
    await expect(sheet.locator('.rl-xref')).toHaveText([
      'Introduction',
      'Figure 1',
      'Table 1',
      'Equation 1',
      'Methods',
    ]);
    await expect(sheet.locator('sub')).toHaveText('2');
    await expect(sheet.locator('.rl-refs .rl-ref')).toHaveCount(2);
    await expect(sheet.locator('.rl-table-caption')).toHaveText('Table 1: Who owns what');
    // Printed: the columns stand side by side, at their widths, with the picture inside its own.
    await page.emulateMedia({ media: 'print' });
    const boxes = await sheet.locator('.rl-columns > .rl-column').evaluateAll((columns) =>
      columns.map((column) => {
        const rect = column.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width };
      }),
    );
    expect(boxes).toHaveLength(3);
    expect(boxes[1]!.x, 'the second column is beside the first').toBeGreaterThan(
      boxes[0]!.x + boxes[0]!.width - 1,
    );
    expect(boxes[2]!.x, 'and the third beside the second').toBeGreaterThan(
      boxes[1]!.x + boxes[1]!.width - 1,
    );
    expect(Math.abs(boxes[1]!.y - boxes[0]!.y), 'on one line').toBeLessThan(2);
    expect(boxes[2]!.width, 'the widest column takes what the others leave').toBeGreaterThan(
      boxes[0]!.width,
    );
    await j.shot('quarto-printed');
    // On the paper's own width (Letter, an inch of margin each side: 6.5 in, 624 px), the whole page.
    const columnsAt = async (width: number) => {
      await page.setViewportSize({ width, height: 900 });
      return sheet
        .locator('.rl-columns > .rl-column')
        .evaluateAll((columns) => columns.map((column) => column.getBoundingClientRect().y));
    };
    const letter = await columnsAt(624);
    expect(letter[1], 'side by side on Letter paper').toBeLessThan(letter[0]! + 2);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: 624, height });
    await j.shot('quarto-printed-page');
    // A page too narrow for its columns stacks them: the second is under the first.
    const narrow = await columnsAt(400);
    expect(narrow[1], 'stacked on a narrow page').toBeGreaterThan(narrow[0]! + 20);
    expect(narrow[2], 'and the third under the second').toBeGreaterThan(narrow[1]! + 20);
    await page.emulateMedia({ media: 'screen' });
  });
});
