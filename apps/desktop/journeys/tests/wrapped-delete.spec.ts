// A deletion that starts at a wrapped line's text and goes on through the paragraphs after it
// (#1601, step 4): it takes the line break above in, as the old refusal told the person to do,
// with no question and no replacement of the paragraphs.

import { expect, test } from '../src/journey.ts';

test.describe('a deletion from a wrapped line @views', () => {
  test('through the next paragraph, it takes the line break above', async ({ start }) => {
    const doc = 'First line,\nsecond line.\n\nNext paragraph.\n\nThird paragraph.\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.selectText('second line.\n\nNext paragraph.');
    await j.press('Backspace');
    await j.settle();
    await j.shot('wrapped-deleted');
    await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
    expect(await j.text()).toMatch(
      /First line,<!--del \w+ \\nsecond line\.\\n\\nNext paragraph\.-->\n\nThird paragraph\./,
    );
  });
});
