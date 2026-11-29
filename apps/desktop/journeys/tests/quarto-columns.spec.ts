// Quarto's columns sit side by side (#1357): a `.columns` div draws its columns at their widths,
// each as the rest of the document is drawn (a list, math, a reference, a tracked change), and a
// click in one opens the div to its source with the caret where the click was. In a narrow window
// the columns stack.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '---',
  'title: "Columns"',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  'Before the columns.',
  '',
  '::: {.columns}',
  '::: {.column width="40%"}',
  'The left column holds a <!--ins t7mn-->short <!--/t7mn-->list:',
  '',
  '- one',
  '- two',
  ':::',
  '::: {.column width="60%"}',
  'The right column has $a^2 + b^2 = c^2$ and points to @sec-intro.',
  '',
  'A second <!--cmt c2dk-->paragraph<!--/c2dk--> on the right.',
  ':::',
  ':::',
  '',
  'After the columns.',
  '',
  '<!-- redlines',
  'version: 1',
  'view: redlines',
  'people:',
  '  ada: {name: Ada}',
  '  bo: {name: Bo}',
  'marks:',
  '  t7mn: {by: bo, at: 2026-11-19T14:02Z}',
  'comments:',
  '  c2dk:',
  '    by: ada',
  '    at: 2026-11-19T14:05Z',
  '    text: |-',
  '      Which paragraph?',
  '-->',
  '',
].join('\n');

/** The columns drawn: each one's box. */
const columnBoxes = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.rl-columns > .rl-column')].map((column) => {
      const rect = column.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, text: column.innerText };
    }),
  );

test.describe('quarto columns @blocks', () => {
  test('sit side by side at their widths, drawn as the document is', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    await j.caretAfter('After the columns.');
    const boxes = await columnBoxes(j.page);
    expect(boxes).toHaveLength(2);
    const [left, right] = boxes;
    expect(left!.top).toBe(right!.top);
    expect(right!.left).toBeGreaterThan(left!.left + left!.width);
    // 40% and 60%, near enough, with the gap between them.
    expect(right!.width / left!.width).toBeGreaterThan(1.3);
    expect(right!.width / left!.width).toBeLessThan(1.7);
    const shown = await j.page.locator('.cm-content').first().innerText();
    expect(shown).not.toContain(':::');
    expect(shown).not.toContain('<!--');
    expect(shown).not.toContain('{.column');
    // A tracked change, a list, math and a reference, each drawn.
    await expect(j.page.locator('.rl-columns .rl-math')).toHaveCount(1);
    await expect(j.page.locator('.rl-columns .rl-xref')).toHaveText('Introduction');
    expect(left!.text).toContain('short');
    expect(await j.cmText()).toBe(DOC);
    await j.shot('quarto-columns');
  });

  test('a click in a column opens the div with the caret there, and leaving draws it again', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: true });
    await j.caretAfter('After the columns.');
    const word = j.page.locator('.rl-columns .rl-column').nth(1).getByText('A second paragraph');
    const box = (await word.boundingBox())!;
    await j.page.mouse.click(box.x + 3, box.y + box.height / 2);
    const caret = await j.caret();
    expect(caret.lineText).toBe('A second <!--cmt c2dk-->paragraph<!--/c2dk--> on the right.');
    expect(caret.column).toBeLessThanOrEqual(1);
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    await expect(j.page.locator('.rl-div-chip')).toHaveCount(3);
    await j.shotWithCaret('quarto-columns-open');
    await j.click('After the columns.');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    expect(await j.cmText()).toBe(DOC);
  });

  test('open to the arrow keys from above and below, and stay drawn under Select All', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    const opener = DOC.indexOf('::: {.columns}');
    const closer = DOC.indexOf(':::\n\nAfter') + 3;
    await j.caretAfter('Before the columns.');
    await j.press('ArrowDown');
    let { head } = await j.caret();
    expect(head).toBeGreaterThanOrEqual(opener);
    expect(head).toBeLessThanOrEqual(closer);
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    await j.caretBefore('After the columns.');
    await j.press('ArrowUp');
    ({ head } = await j.caret());
    expect(head).toBeGreaterThanOrEqual(opener);
    expect(head).toBeLessThanOrEqual(closer);
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    await j.press('Meta+a');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    expect(await j.cmText()).toBe(DOC);
  });

  test('stack in a narrow window', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    await j.page.setViewportSize({ width: 420, height: 800 });
    await j.caretAfter('After the columns.');
    await j.settle();
    const [left, right] = await columnBoxes(j.page);
    expect(right!.top).toBeGreaterThan(left!.top);
    expect(Math.abs(right!.left - left!.left)).toBeLessThan(2);
    await j.shot('quarto-columns-narrow');
  });
});
