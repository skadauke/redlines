// The toolbar's Paragraph menu (#506, #2358): in the bar only where the selection holds paragraphs,
// headings or list items, converting between body text, headings, bullets, numbers and checklists,
// with Track Changes on and off.

import { expect, test, type Journey } from '../src/journey.ts';
import { isOpaque } from '../src/contrast.ts';

const DOC = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n';

const toolbar = (j: Journey) => j.page.locator('.rl-toolbar');
const top = (j: Journey, name: string) => toolbar(j).locator('.rl-toolbar-top', { hasText: name });

/** Selects from the start of `from` to the end of `to`. */
async function select(j: Journey, from: string, to: string) {
  const start = (await j.offsetAfter(from)) - from.length;
  const end = await j.offsetAfter(to);
  await j.place(start, end);
}

/** Chooses `item` of the Paragraph menu with the pointer. */
async function convert(j: Journey, item: string) {
  await top(j, 'Paragraph').click();
  await toolbar(j)
    .locator('.rl-toolbar-menu:not([hidden]) .rl-toolbar-item', { hasText: item })
    .click();
  await j.settle();
}

test.describe('the Paragraph menu @lists', () => {
  test('is in the bar where there is a paragraph, a heading or a list item to convert', async ({
    start,
  }) => {
    const j = await start({ doc: DOC + '\n```\ncode\n```\n', tracking: false, view: 'clean' });
    await j.dockToolbar();
    // A heading has it too: it makes the heading another level, or body text.
    await j.caretAfter('Title');
    await expect(top(j, 'Paragraph')).toHaveCount(1);
    await j.caretAfter('cod');
    await expect(top(j, 'Paragraph')).toHaveCount(0);
    await j.caretAfter('First');
    await expect(top(j, 'Paragraph')).toHaveCount(1);
    // A caret at the very start or end of a paragraph is in it too.
    await j.caretBefore('First paragraph.');
    await expect(top(j, 'Paragraph')).toHaveCount(1);
    await j.caretAfter('First paragraph.');
    await expect(top(j, 'Paragraph')).toHaveCount(1);
    // In the menu bar's order: Insert, Format, Paragraph, Review.
    const names = (await toolbar(j).locator('.rl-toolbar-top').allTextContents()).map((n) =>
      n.trim(),
    );
    expect(names).toEqual(['Ask', 'Comment', 'Insert', 'Format', 'Paragraph', 'Review', 'Edit']);
  });

  test('turns two paragraphs into a checklist, bullets, numbers and back', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.dockToolbar();
    await select(j, 'First paragraph.', 'Second paragraph.');
    await top(j, 'Paragraph').click();
    const menu = toolbar(j).locator('.rl-toolbar-menu:not([hidden])');
    expect(await isOpaque(menu)).toBe(true);
    // The headings are one line of short buttons; each one's hint gives its name and key.
    await menu.locator('[data-command="block.h2"]').hover();
    await expect(j.page.locator('.rl-toolbar-tip')).toContainText('Heading 2');
    // Beside the menu, level with the headings: never over a row's name, Body's or Quote's (#2358).
    const tip = (await j.page.locator('.rl-toolbar-tip').boundingBox())!;
    const h2 = (await menu.locator('[data-command="block.h2"]').boundingBox())!;
    const box = (await menu.boundingBox())!;
    expect(
      tip.x >= box.x + box.width || tip.x + tip.width <= box.x,
      'the hint is beside the menu',
    ).toBe(true);
    expect(Math.abs(tip.y + tip.height / 2 - (h2.y + h2.height / 2)), 'level with H2').toBeLessThan(
      4,
    );
    await j.shot('paragraph-menu');
    await menu.locator('.rl-toolbar-item', { hasText: 'Checklist' }).click();
    await j.settle();
    expect(await j.text()).toContain('- [ ] First paragraph.\n\n- [ ] Second paragraph.');
    await j.shot('checkboxes');
    await select(j, 'First paragraph.', 'Second paragraph.');
    await convert(j, 'Numbered List');
    expect(await j.text()).toContain('1. First paragraph.\n\n1. Second paragraph.');
    await select(j, 'First paragraph.', 'Second paragraph.');
    await convert(j, 'Bulleted List');
    expect(await j.text()).toContain('- First paragraph.\n\n- Second paragraph.');
    // Body takes the list off again.
    await select(j, 'First paragraph.', 'Second paragraph.');
    await convert(j, 'Body');
    expect(await j.text()).toContain('First paragraph.\n\nSecond paragraph.');
  });

  test('converts with Track Changes on, as changes that can be accepted or rejected', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.dockToolbar();
    await select(j, 'First paragraph.', 'Second paragraph.');
    await convert(j, 'Bulleted List');
    // Two tracked changes, one for each paragraph that became an item.
    expect((await j.text()).match(/<!--fmt \w+ was=p-->/g)).toHaveLength(2);
    await j.shot('bullets-tracked');
    // Undo restores the paragraphs.
    await j.press('Meta+z');
    await expect.poll(() => j.text()).not.toContain('was=p');
  });
});
