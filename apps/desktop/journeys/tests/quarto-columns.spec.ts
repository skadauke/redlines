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
    [...document.querySelectorAll<HTMLElement>('.rl-columns .rl-columns-row > .rl-column')].map(
      (column) => {
        const rect = column.getBoundingClientRect();
        return { left: rect.left, top: rect.top, width: rect.width, text: column.innerText };
      },
    ),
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
    // ⇧⌘A selects the whole document at once; ⌘A goes by steps (#2354).
    await j.press('Meta+Shift+a');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    expect(await j.cmText()).toBe(DOC);
  });

  test('take a double-click, a triple-click, a drag and Shift as text does', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    await j.caretAfter('After the columns.');
    const right = j.page.locator('.rl-columns .rl-column').nth(1);
    const word = async (text: string) => (await right.getByText(text).boundingBox())!;
    // A double-click selects the word under it, and the div opens when the button comes up.
    let box = await word('A second');
    await j.page.mouse.dblclick(box.x + 30, box.y + box.height / 2);
    expect(await j.selectedText()).toBe('second');
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    // A triple-click selects the line.
    await j.click('After the columns.');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    box = await word('A second');
    await j.page.mouse.click(box.x + 30, box.y + box.height / 2, { clickCount: 3 });
    expect(await j.selectedText()).toContain('on the right.');
    expect(await j.selectedText()).not.toContain(':::');
    // A drag inside a column selects what it passes, and nothing moves until it is let go.
    await j.click('After the columns.');
    box = await word('A second');
    await j.page.mouse.move(box.x + 2, box.y + box.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 6 });
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    await j.page.mouse.up();
    expect((await j.selectedText()).length).toBeGreaterThan(3);
    expect(await j.selectedText()).not.toContain(':::');
    // A drag from the text above into a column ends in the column's text, not at its fence.
    await j.click('After the columns.');
    const before = await j.pointOf('Before the columns.');
    box = await word('A second');
    await j.page.mouse.move(before.x + 2, before.y);
    await j.page.mouse.down();
    await j.page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 8 });
    await j.page.mouse.up();
    const caret = await j.caret();
    expect(caret.lineText).toContain('on the right.');
    // Shift-click extends the selection into a column.
    await j.click('After the columns.');
    await j.caretAfter('Before the columns.');
    box = await word('A second');
    await j.page.keyboard.down('Shift');
    await j.page.mouse.click(box.x + 20, box.y + box.height / 2);
    await j.page.keyboard.up('Shift');
    expect(await j.selectedText()).toContain('::: {.columns}');
    expect((await j.caret()).lineText).toContain('on the right.');
    expect(await j.cmText()).toBe(DOC);
  });

  test('a right-click acts where it is, and a click on a bar switches the look', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('redlines'));
    await j.caretAfter('After the columns.');
    const right = j.page.locator('.rl-columns .rl-column').nth(1);
    const box = (await right.getByText('A second').boundingBox())!;
    await j.page.mouse.click(box.x + 30, box.y + box.height / 2, { button: 'right' });
    await expect(j.page.locator('.rl-toolbar')).toBeVisible();
    expect((await j.caret()).lineText).toContain('on the right.');
    await j.press('Escape');
    // The left column's insertion has its bar in the gap; a click on it switches the look.
    await j.caretAfter('After the columns.');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    const bar = (await j.page.locator('.rl-columns .rl-bar-seg').first().boundingBox())!;
    const before = await j.uiState().then((ui) => ui['view']);
    await j.page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await expect.poll(() => j.uiState().then((ui) => ui['view'])).not.toBe(before);
    expect(await j.cmText()).toBe(DOC);
  });

  test('leave ⌘↓ and Find alone, and follow a target added outside', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'columns.qmd', tracking: false });
    await j.caretAfter('Before the columns.');
    await j.press('Meta+ArrowDown');
    expect((await j.caret()).lineText).toBe('After the columns.');
    await expect(j.page.locator('.rl-columns')).toHaveCount(1);
    // A heading added before the target renames nothing, but a new section number is drawn: here
    // the reference's text is the heading's, and changing the heading draws the column again.
    await j.caretAfter('# Introduction');
    await j.type(' and aims');
    await j.caretAfter('After the columns.');
    await expect(j.page.locator('.rl-columns .rl-xref')).toHaveText('Introduction and aims');
  });

  test('stack in a narrow window, all at once', async ({ start }) => {
    const doc = DOC.replace(
      ':::\n:::\n\nAfter',
      ':::\n::: {.column}\nA third.\n:::\n::: {.column}\nA fourth.\n:::\n:::\n\nAfter',
    );
    const j = await start({ doc, file: 'columns.qmd', tracking: false });
    await j.page.setViewportSize({ width: 560, height: 800 });
    await j.caretAfter('After the columns.');
    await j.settle();
    const boxes = await columnBoxes(j.page);
    expect(boxes).toHaveLength(4);
    // One under the other, every one at the same left: no rows of three and one.
    for (const box of boxes.slice(1)) expect(Math.abs(box.left - boxes[0]!.left)).toBeLessThan(2);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.top).toBeGreaterThan(boxes[i - 1]!.top);
    await j.shot('quarto-columns-narrow');
  });
});
