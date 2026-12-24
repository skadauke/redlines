// `1. ` typed at the start of a new sub-item of a bulleted list makes that sublist numbered: the
// sub-item's bullet turns into `1.`, not a numbered list inside the bullet (#2339).

import { expect, test } from '../src/journey.ts';

const DOC = ['- Harbor office', '- Cotton wicks', ''].join('\n');

for (const tracking of [false, true]) {
  test.describe(`1. typed in a bullet's new sub-item, Track Changes ${tracking ? 'on' : 'off'}`, () => {
    test('the sublist is numbered', async ({ start }) => {
      const j = await start({ doc: DOC, tracking });
      await j.caretAfter('- Harbor office');
      await j.press('Enter', 'Tab');
      await j.type('1. lantern keeper');
      await j.press('Enter');
      await j.type('trimmed wicks');
      await j.settle();
      const file = await j.text();
      expect(file).not.toContain('- 1. ');
      await expect(j.page.locator('.cm-content')).toContainText('trimmed wicks');
      await j.baseline(tracking ? 'typed-sublist-tracked' : 'typed-sublist');
    });
  });
}
