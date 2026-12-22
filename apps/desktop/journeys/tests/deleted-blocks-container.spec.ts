// The last paragraph of a loose list item, and a paragraph of a quote, selected and deleted with
// Track Changes on (#1519). The deletion's opener, on a line of its own at the left edge, ended the
// list or the quote for every other reader; it is written at the end of the block above now, and
// drawn as it was: the deleted block struck, on a line of its own, where it stood.

import { expect, test } from '../src/journey.ts';

const LIST = ['Intro.', '', '- One', '', '- Two', '', '  Three.', '', '- Four', '', 'Outro.', ''];
const QUOTE = ['Intro.', '', '> One', '>', '> Two', '>', '> ## Four', '', 'Outro.', ''];
const QUOTED_HEADING = ['Intro.', '', '> One', '>', '> ## Three', '>', '> Four', '', 'Outro.', ''];

test.describe('a block deleted inside a list or a quote', () => {
  test('the last paragraph of an item stays a struck block, and the list one list', async ({
    start,
  }) => {
    const j = await start({ doc: LIST.join('\n'), tracking: true, view: 'redlines' });
    await j.shot('deleted-item-paragraph-before');
    await j.selectText('Three.');
    await j.press('Backspace');
    await j.settle();
    // The opener at the end of the block above, the break in front of the paragraph in its payload.
    expect(await j.text()).toMatch(/- Two<!--del \w{4} \\n\\n {2}Three\.-->\n\n- Four/);
    const struck = j.content.locator('.rl-struck');
    await expect(struck).toHaveCount(1);
    await expect(struck).toHaveText('Three.');
    // On a line of its own, between the two items.
    const two = (await j.content.locator('.cm-line', { hasText: 'Two' }).boundingBox())!;
    const four = (await j.content.locator('.cm-line', { hasText: 'Four' }).boundingBox())!;
    const box = (await struck.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(two.y + two.height - 1);
    expect(box.y + box.height).toBeLessThanOrEqual(four.y + 1);
    await j.shot('deleted-item-paragraph');
  });

  test('a paragraph of a quote in front of a heading stays in the quote', async ({ start }) => {
    const j = await start({ doc: QUOTE.join('\n'), tracking: true, view: 'redlines' });
    await j.selectText('Two');
    await j.press('Backspace');
    await j.settle();
    expect(await j.text()).toMatch(/> One<!--del \w{4} \\n>\\n> Two-->\n>\n> ## Four/);
    const struck = j.content.locator('.rl-struck');
    await expect(struck).toHaveCount(1);
    await expect(struck).toHaveText('Two');
    await j.shot('deleted-quote-paragraph');
  });

  // #1943: a heading deleted inside a quote is drawn as a heading in the quote, its `## ` no text.
  test('a heading of a quote is drawn as a heading when deleted', async ({ start }) => {
    const j = await start({ doc: QUOTED_HEADING.join('\n'), tracking: true, view: 'redlines' });
    await j.selectText('Three');
    await j.press('Backspace');
    await j.settle();
    expect(await j.text()).toMatch(/> One<!--del \w{4} \\n>\\n> ## Three-->\n>\n> Four/);
    const struck = j.content.locator('.rl-struck');
    await expect(struck).toHaveCount(1);
    await expect(struck.locator('.rl-h2')).toHaveText('Three');
    await expect(struck).not.toContainText('#');
    await j.shot('deleted-quote-heading');
  });

  test('in Clean the deleted paragraph is gone, and the list is one list', async ({ start }) => {
    const j = await start({ doc: LIST.join('\n'), tracking: true, view: 'redlines' });
    await j.selectText('Three.');
    await j.press('Backspace');
    await j.settle();
    const text = await j.text();
    const clean = await start({ doc: text, tracking: false, view: 'clean' });
    await expect(clean.content.locator('.rl-struck')).toHaveCount(0);
    await expect(clean.content.locator('.cm-line', { hasText: 'Three.' })).toHaveCount(0);
    await clean.shot('deleted-item-paragraph-clean');
  });
});
