// What a refusal of a table used to ask the person to do, done by the editor (#1601, step 4): a
// column deleted in a table with a row shorter than its header fills the row first, and is a column's
// change, not a replacement of the whole table with its notice.

import { expect, test } from '../src/journey.ts';

test.describe('what a refusal of a table asked for, done @tables', () => {
  test('a column deleted in a table with a short row is a deletion of the column', async ({
    start,
  }) => {
    const doc = 'Intro\n\n| A | B | C |\n| - | - | - |\n| 1 |\n| 4 | 5 | 6 |\n\nAfter.\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('| C');
    expect(await j.menu('Delete Column')).toBe(true);
    await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
    await j.shot('short-row-column-deleted');
    const text = await j.text();
    expect(text).toMatch(/<!--del \w+ col=3 /);
    expect(text).not.toContain('<!--sub');
    expect(text).toContain('| 1 | |');
  });
});
