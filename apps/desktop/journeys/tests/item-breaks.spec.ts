// A list item takes several line breaks: ⇧↩ next to a hard break makes another one, an empty line
// in the item, where it used to be refused (#2338).

import { expect, test } from '../src/journey.ts';

const DOC = ['- Harbor office', '- Cotton wicks', ''].join('\n');

for (const tracking of [false, true]) {
  test.describe(`⇧↩ twice in a list item, Track Changes ${tracking ? 'on' : 'off'}`, () => {
    test('an empty line in the item', async ({ start }) => {
      const j = await start({ doc: DOC, tracking });
      await j.caretAfter('- Harbor office');
      await j.press('Shift+Enter', 'Shift+Enter');
      await j.type('lantern keeper');
      await j.settle();
      const file = await j.text();
      expect(file).toContain('\\\n  \\\n  ');
      await expect(j.page.locator('.cm-content')).toContainText('lantern keeper');
      await j.baseline(tracking ? 'item-breaks-tracked' : 'item-breaks');
    });
  });
}
