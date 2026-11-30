// #1568, build 23's Test Drive, step 15.1: ⇧↩ at the start of "apples and pears", right after the
// bullet, with Track Changes on. It made an empty item in front of the item and put the change bar
// beside the line of text above. It is a line break in the item now, as Word makes one: the bullet
// on a line of its own, the text under it, and the caret in front of the text.

import { expect, test } from '../src/journey.ts';

const doc =
  '## Fruit\n\nFruit for the week:\n- apples and pears\n- cherries\n\n## Split\n\nMore.\n';

test.describe('⇧↩ at the start of an item @lists', () => {
  for (const tracking of [false, true]) {
    test(`a line break in the item, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.place(doc.indexOf('apples'));
      await j.press('Shift+Enter');
      await j.shot(`shift-return-item-${tracking ? 'tracked' : 'untracked'}`);
      // The text without its markers. A change that starts an item's text may stand alone at the
      // end of the bullet's line, the text on the line under it (format §2.6): read as one row.
      const newest = (await j.text())
        .split('<!-- redlines')[0]!
        .replace(/^( *(?:[-*+]|\d+[.)]) )((?:<!--[^]*?-->)+)\n *(?=\S)/gm, '$1$2')
        .replace(/<!--[^]*?-->/g, '');
      expect(newest).toContain('Fruit for the week:\n- \\\n  apples and pears\n- cherries');
      expect((await j.caret()).lineText.replace(/<!--[^]*?-->/g, '')).toBe('  apples and pears');
    });
  }
});
