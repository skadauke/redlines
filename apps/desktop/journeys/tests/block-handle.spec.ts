// The handle beside every block (#2355): it shows beside the block under the pointer, in the margin
// left of the change bars; a click selects the block, a drag moves it (an item with its nested items,
// a heading with its section). A press inside a selection that is not whole blocks drags its text.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Harbor office',
  '',
  'The lantern keeper opens the Harbor office at dusk.',
  '',
  '- Cotton wicks',
  '  - Trimmed short',
  '  - Kept dry',
  '- Lamp oil',
  '',
  '# Supplies',
  '',
  'Oil and wicks, kept in the shed.',
  '',
].join('\n');

const body = (text: string) => text.split('\n<!-- redlines')[0]!;

test.describe('the handle beside every block @blocks', () => {
  test('shows beside the block under the pointer, left of the bars, and a click selects it', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const { page } = j;
    const handle = page.locator('.rl-block-handle');
    const item = await j.pointOf('Kept dry');
    await page.mouse.move(item.x, item.y);
    // The text's left edge in the handle's own editor, and the margin left of it.
    const text = await page.evaluate(() => {
      const scroller = document.querySelector('.rl-block-handle')!.closest('.cm-scroller')!;
      const content = scroller.querySelector('.cm-content')!.getBoundingClientRect();
      return { x: content.left, margin: content.left - scroller.getBoundingClientRect().left };
    });
    if (text.margin < 24 + 6 + 24) {
      // No margin for it (large text in this window): no handle, as there are no change bars.
      await expect(handle).toBeHidden();
      return;
    }
    await expect(handle).toBeVisible();
    await expect(handle).toHaveAttribute('aria-label', 'Select the item, or drag it');
    const box = (await handle.boundingBox())!;
    expect(box.x + box.width, 'in the margin, left of the change bars').toBeLessThan(text.x - 24);
    expect(Math.abs(box.y + box.height / 2 - item.y), 'beside the line').toBeLessThan(12);
    // The pointer goes along the row to the handle, and it stays.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
    await expect(handle).toBeVisible();
    await j.settle();
    await j.shot('handle-on-item');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await j.selectedText()).toBe('Kept dry');
    // A heading's handle takes its section.
    const heading = await j.pointOf('Harbor office');
    await page.mouse.move(heading.x, heading.y);
    await expect(handle).toHaveAttribute('aria-label', 'Select the section, or drag it');
    await j.shot('handle-on-heading');
  });

  for (const tracking of [false, true]) {
    test(`a drag from an item's handle moves it with its nested items, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      const { page } = j;
      const handle = page.locator('.rl-block-handle');
      const margin = await page.evaluate(() => {
        const scroller = document.querySelector('.rl-block-handle')!.closest('.cm-scroller')!;
        const content = scroller.querySelector('.cm-content')!;
        return content.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
      });
      test.skip(margin < 24 + 6 + 24, 'no margin for the handle at this text size');
      const item = await j.pointOf('Cotton wicks');
      await page.mouse.move(item.x, item.y);
      await expect(handle).toBeVisible();
      const box = (await handle.boundingBox())!;
      const to = await j.pointOf('Lamp oil');
      await page.mouse.move(box.x + 12, box.y + 12);
      await page.mouse.down();
      await page.mouse.move(box.x + 12, box.y + 50, { steps: 6 });
      await page.mouse.move(box.x + 12, to.y + 14, { steps: 10 });
      await j.settle();
      await expect(page.locator('.rl-drop-line')).toHaveCount(1);
      if (!tracking) await j.shot('handle-drag-line');
      await page.mouse.up();
      await j.settle();
      const text = body(await j.cmText());
      if (!tracking) {
        expect(text).toContain('- Lamp oil\n- Cotton wicks\n  - Trimmed short\n  - Kept dry');
      } else {
        expect(await page.locator('.rl-moved').count()).toBeGreaterThan(0);
        await j.shot('handle-drag-tracked');
      }
    });
  }

  test('a drag inside a selection of words moves the words, and Undo puts them back', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const { page } = j;
    await j.selectText('kept in the shed');
    const from = await j.pointOf('in the');
    const to = await j.pointOf('Oil and');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 20, from.y + 2, { steps: 4 });
    await page.mouse.move(to.x - 14, to.y, { steps: 8 });
    await j.settle();
    await expect(page.locator('.rl-drop-caret')).toHaveCount(1);
    await j.shot('text-drag-caret');
    await page.mouse.up();
    await j.settle();
    await expect(page.locator('.rl-drop-caret')).toHaveCount(0);
    expect(body(await j.cmText())).toContain('kept in the shedOil and wicks, .');
    expect(await j.selectedText()).toBe('kept in the shed');
    await j.press('Meta+z');
    await j.settle();
    expect(body(await j.cmText())).toContain('Oil and wicks, kept in the shed.');
  });
});
