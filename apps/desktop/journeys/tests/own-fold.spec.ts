// C3 of #1899's sweep (the review of #2135): Heading 2 on an item of a list that holds your own
// pending insertion, with Track Changes on, replaced the whole list and took the insertion into the
// replacement's old text, where rejecting the heading lost it. Now it asks first, in the sheet for
// an edit that can't be tracked: Return is Cancel, and Make Edit writes the heading without a mark,
// the insertion still yours to decide.

import { expect, test } from '../src/journey.ts';

const ledger = (who: string) =>
  [
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada}',
    '  bo: {name: Bo Chen}',
    'marks:',
    `  p9q8: {by: ${who}, at: 2026-12-21T09:30Z}`,
    '-->',
    '',
  ].join('\n');
const LIST =
  '# Notes\n\n- Gulls nest on the roof\n- Tide tables<!--ins p9q8--> for March<!--/p9q8-->\n- Rope in the shed\n';

test.describe('a heading on an item of a list that holds a pending change @lists', () => {
  for (const who of ['ada']) {
    test(`asks first, Return cancels, Make Edit keeps ${who}'s insertion live`, async ({
      start,
    }) => {
      const doc = LIST + ledger(who);
      const j = await start({ doc, tracking: true, view: 'redlines' });
      await j.caretAfter('Gulls');
      await j.press('Meta+2');
      const sheet = j.page.locator('.rl-sheet');
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText(
        "This change can't be tracked apart from the pending changes next to it. Make the edit without tracking?",
      );
      expect(await j.text()).toBe(doc);
      await j.shot(`own-fold-sheet-${who}`);
      await expect(sheet).toHaveAttribute('data-ready', '');
      await j.press('Enter');
      await expect(sheet).toBeHidden();
      expect(await j.text()).toBe(doc);

      await j.press('Meta+2');
      await expect(sheet).toBeVisible();
      await j.page.waitForTimeout(200);
      await sheet.getByRole('button', { name: 'Make Edit' }).click();
      await expect(sheet).toBeHidden();
      await j.settle();
      const after = await j.text();
      expect(
        after.startsWith(
          '# Notes\n\n## Gulls nest on the roof\n- Tide tables<!--ins p9q8--> for March<!--/p9q8-->\n- Rope in the shed\n',
        ),
      ).toBe(true);
      expect(after, 'no other mark').not.toMatch(/<!--(sub|ins|del|fmt) (?!p9q8)/);
      // Nothing tells of a replacement, which wasn't written.
      await expect(j.page.getByText('Tracked as a replacement')).toHaveCount(0);
      await j.shot(`own-fold-made-${who}`);
    });
  }
});
