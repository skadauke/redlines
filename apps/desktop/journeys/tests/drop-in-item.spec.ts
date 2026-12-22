// A picture dropped on a list item lands in that item (#2191): the drop line shows under the item
// the pointer is over, from the item's text, and the picture becomes the item's own paragraph.
// Above the list's first item, below its last and between two lists, the line spans the column and
// the picture goes between the blocks.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'A paragraph above the list.',
  '',
  '- First item of the list.',
  '- Second item of the list.',
  '  - A nested item.',
  '- [ ] A task to do.',
  '- Last item of the list.',
  '',
  'A paragraph below the list.',
  '',
  '> - An item in a quote.',
  '> - Another in the quote.',
  '',
].join('\n');

/** An image file as Finder hands it to a drag. */
async function picture(j: Journey) {
  return j.page.evaluateHandle(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 60;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 120, 60);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
    return transfer;
  });
}

/** Opens the document, saved, so that it has a folder for the picture. */
async function open(j: Journey) {
  await j.press('Meta+s');
  await j.press('Control+Meta+s');
  await j.settle();
}

/** Drags the picture to `at`: where the drop line is then, from its left and top. */
async function dragTo(j: Journey, at: { x: number; y: number }, label = '') {
  const data = await picture(j);
  const content = j.page.locator('.cm-content');
  await content.dispatchEvent('dragover', { dataTransfer: data, clientX: at.x, clientY: at.y });
  const under = await j.page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.textContent?.slice(0, 40) ?? 'nothing',
    at,
  );
  await expect(
    j.page.locator('.rl-drop-line'),
    `${label} at ${at.x},${at.y} over ${under}`,
  ).toHaveCount(1);
  const line = await j.page.locator('.rl-drop-line').boundingBox();
  return {
    line: line!,
    drop: async () => {
      await content.dispatchEvent('drop', { dataTransfer: data, clientX: at.x, clientY: at.y });
      await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
      await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first()).toBeVisible();
    },
  };
}

/** Scrolls the line holding `needle` to the middle of the window. */
async function center(j: Journey, needle: string) {
  await j.caretAfter(needle);
  await j.page
    .locator('.cm-line', { hasText: needle })
    .first()
    .evaluate((line) => line.scrollIntoView({ block: 'center' }));
  await j.settle();
}

const LINK = /!\[\]\([^)]*red[^)]*\.png\)/.source;

test.describe('a picture dropped on a list item', () => {
  test('shows the line under the item, from its text, and lands in it', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false });
    await open(j);
    const over = await j.pointOf('Second item');
    const drag = await dragTo(j, { x: over.x + 40, y: over.y });
    const text = await j.pointOf('Second item');
    expect(Math.abs(drag.line.x - text.x), 'the line starts at the item’s text').toBeLessThan(3);
    const nested = await j.pointOf('A nested item');
    expect(drag.line.y, 'under the second item’s own line').toBeLessThan(nested.y);
    expect(drag.line.y).toBeGreaterThan(over.y);
    await j.baseline('drop-item-line');
    await drag.drop();
    await j.baseline('drop-item-dropped');
    expect(await j.text()).toMatch(
      new RegExp(`- Second item of the list\\.\\n\\n  ${LINK}\\n\\n  - A nested item\\.`),
    );
  });

  test('the innermost item where items nest, a task, and an item in a quote', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false });
    await open(j);
    // From the bottom up: a picture dropped holds the text above it where it is on the screen.
    for (const needle of ['An item in a quote', 'A task to do', 'A nested item']) {
      // In view first, in the middle of the window: at a large text size the later items are below
      // it.
      await center(j, needle);
      const over = await j.pointOf(needle);
      const drag = await dragTo(j, { x: over.x + 40, y: over.y }, needle);
      const at = needle === 'A task to do' ? await j.pointOf('[ ] A task') : over;
      expect(Math.abs(drag.line.x - at.x), `${needle}: from the item’s text`).toBeLessThan(3);
      await drag.drop();
    }
    const text = await j.text();
    expect(text).toMatch(new RegExp(`  - A nested item\\.\\n\\n    ${LINK}\\n\\n- \\[ \\] A task`));
    expect(text).toMatch(new RegExp(`- \\[ \\] A task to do\\.\\n\\n  ${LINK}\\n\\n- Last item`));
    expect(text).toMatch(
      new RegExp(`> - An item in a quote\\.\\n>\\n>   ${LINK}\\n>\\n> - Another`),
    );
    await j.baseline('drop-item-nested-task-quote');
  });

  test('below the last item and above the first, the list’s own gap', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false });
    await open(j);
    // Over the last item's line: in it.
    await center(j, 'Last item');
    const last = await j.pointOf('Last item');
    const inLast = await dragTo(j, { x: last.x + 40, y: last.y });
    expect(Math.abs(inLast.line.x - last.x), 'the last item: in it').toBeLessThan(3);
    // Over the paragraph below the list, near its top: after the list, across the column.
    await center(j, 'Last item');
    const lastNow = await j.pointOf('Last item');
    const below = await j.pointOf('A paragraph below');
    // Halfway between the item's text and the paragraph's, at any text size.
    const after = await dragTo(j, { x: below.x + 40, y: (lastNow.y + below.y) / 2 });
    expect(after.line.x, 'after the list: the column').toBeLessThan(last.x - 10);
    await j.baseline('drop-item-after-list-line');
    await after.drop();
    // Above the list, in the room above its first line: before it.
    // Halfway between the paragraph's text and the item's, at any text size.
    await center(j, 'A paragraph above');
    const above = await j.pointOf('A paragraph above');
    const first = await j.pointOf('First item');
    const before = await dragTo(j, { x: first.x + 40, y: (above.y + first.y) / 2 });
    expect(before.line.x, 'before the list: the column').toBeLessThan(first.x - 10);
    expect(before.line.y).toBeLessThan(first.y);
    await before.drop();
    const text = await j.text();
    expect(text).toMatch(
      new RegExp(`- Last item of the list\\.\\n\\n${LINK}\\n\\nA paragraph below`),
    );
    expect(text).toMatch(
      new RegExp(`A paragraph above the list\\.\\n\\n${LINK}\\n\\n- First item`),
    );
  });

  test('with Track Changes on, one change, which rejecting takes away', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true });
    await open(j);
    const over = await j.pointOf('First item');
    const drag = await dragTo(j, { x: over.x + 40, y: over.y });
    await drag.drop();
    await j.baseline('drop-item-tracked');
    const text = await j.text();
    const ids = [...text.matchAll(/<!--(?:ins|sub) (\w+)/g)].map((m) => m[1]!);
    expect(ids).toHaveLength(1);
    expect(await j.drawn()).toContain('First item of the list.');
    // Rejected, as the change's card does: the file as it was.
    await j.page.evaluate((id) => window.__redlines!.editor.reject(id), ids[0]!);
    await j.settle();
    expect((await j.text()).split('\n<!-- redlines')[0]).toBe(DOC);
    await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)')).toHaveCount(0);
  });
});
