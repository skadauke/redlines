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

/** The room the handle needs left of the text: its size, which follows the text within the other
 * handles' limits (#2357), the gap, and the change bars' place. */
const NEEDS = `(() => {
  const scroller = document.querySelector('.rl-block-handle').closest('.cm-scroller');
  const content = scroller.querySelector('.cm-content').getBoundingClientRect();
  const scale = parseFloat(getComputedStyle(scroller).getPropertyValue('--rl-text-scale')) || 1;
  const size = Math.round(24 * Math.min(1.5, Math.max(0.75, scale)));
  return {
    x: content.left,
    margin: content.left - scroller.getBoundingClientRect().left,
    needs: size + 6 + 24,
    size,
  };
})()`;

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
    const text = (await page.evaluate(NEEDS)) as {
      x: number;
      margin: number;
      needs: number;
      size: number;
    };
    if (text.margin < text.needs) {
      // No margin for it (large text in this window): no handle, as there are no change bars.
      await expect(handle).toBeHidden();
      return;
    }
    await expect(handle).toBeVisible();
    await expect(handle).toHaveAttribute('title', 'Drag to move the item · click to select it');
    const box = (await handle.boundingBox())!;
    expect(Math.round(box.width), 'the size of the other handles at this text size').toBe(
      text.size,
    );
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
    await expect(handle).toHaveAttribute('title', 'Drag to move the section · click to select it');
    await j.shot('handle-on-heading');
  });

  for (const tracking of [false, true]) {
    test(`a drag from an item's handle moves it with its nested items, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      const { page } = j;
      const handle = page.locator('.rl-block-handle');
      const room = (await page.evaluate(NEEDS)) as { margin: number; needs: number };
      test.skip(room.margin < room.needs, 'no margin for the handle at this text size');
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

  test('a quote’s handle takes the whole quote and moves it among the blocks', async ({
    start,
  }) => {
    const doc = 'Intro words.\n\n> The lantern keeper\n> opens at dusk.\n\nAfter the quote.\n';
    const j = await start({ doc, tracking: false, view: 'redlines' });
    const { page } = j;
    const handle = page.locator('.rl-block-handle');
    const line = await j.pointOf('opens at dusk');
    await page.mouse.move(line.x, line.y);
    const room = (await page.evaluate(NEEDS)) as { margin: number; needs: number };
    test.skip(room.margin < room.needs, 'no margin for the handle at this text size');
    await expect(handle).toBeVisible();
    await expect(handle).toHaveAttribute('title', 'Drag to move the quote · click to select it');
    const quote = await j.pointOf('The lantern keeper');
    const box = (await handle.boundingBox())!;
    expect(
      Math.abs(box.y + box.height / 2 - quote.y),
      'beside the quote’s first line',
    ).toBeLessThan(12);
    await j.shot('handle-on-quote');
    const to = await j.pointOf('After the quote');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 12, box.y + 50, { steps: 6 });
    await page.mouse.move(box.x + 12, to.y + 30, { steps: 10 });
    await j.settle();
    await expect(page.locator('.rl-drop-line')).toHaveCount(1);
    await page.mouse.up();
    await j.settle();
    expect(body(await j.cmText()).trimEnd()).toBe(
      'Intro words.\n\nAfter the quote.\n\n> The lantern keeper\n> opens at dusk.',
    );
  });

  test('in the simple look, and in a narrow window', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'simple' });
    const { page } = j;
    const handle = page.locator('.rl-block-handle');
    const item = await j.pointOf('Trimmed short');
    await page.mouse.move(item.x, item.y);
    const room = (await page.evaluate(NEEDS)) as { margin: number; needs: number };
    if (room.margin >= room.needs) await expect(handle).toBeVisible();
    else await expect(handle).toBeHidden();
    await j.shot('handle-simple');
    // A narrow window: shown only where its margin has room for it.
    await page.setViewportSize({ width: 560, height: 640 });
    await j.settle();
    const narrow = await j.pointOf('Trimmed short');
    await page.mouse.move(narrow.x + 4, narrow.y);
    await page.mouse.move(narrow.x, narrow.y);
    await j.settle();
    const small = (await page.evaluate(NEEDS)) as { margin: number; needs: number };
    if (small.margin >= small.needs) await expect(handle).toBeVisible();
    else await expect(handle).toBeHidden();
    await j.shot('handle-narrow');
  });
});
