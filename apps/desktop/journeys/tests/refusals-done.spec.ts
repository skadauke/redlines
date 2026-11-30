// What a refusal used to ask the person to do, done by the editor (#1601, step 4): an edit that
// the fine form refused is written at the grain the old words named, with no question and no notice
// that the whole paragraph was replaced.

import { expect, test } from '../src/journey.ts';

test.describe('what a refusal asked for, done @views', () => {
  test('text typed in front of a www. address takes the address in, not the paragraph', async ({
    start,
  }) => {
    const doc = 'See www.example.com for more.\n\nAnother paragraph.\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('See ');
    await j.type('x');
    await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
    await j.shot('www-typed');
    expect(await j.text()).toMatch(
      /See <!--sub \w+ www\.example\.com-->xwww\.example\.com<!--\/\w+--> for more\./,
    );
  });

  test('deleting the letter in front of a shortcode takes the word and the shortcode', async ({
    start,
  }) => {
    const doc = 'Camp abc:tent: here.\n\nAnother paragraph.\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('Camp abc');
    await j.press('Backspace');
    await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
    await j.shot('shortcode-deleted');
    expect(await j.text()).toMatch(/Camp <!--sub \w+ abc:tent:-->ab:tent:<!--\/\w+--> here\./);
  });
});
