// #2359: Backspace at the start of a quote in a quote, Track Changes on, takes one level off as
// Paragraph › Quote does: a change of format, its card "Formatted: Removed quote", with nothing
// struck. It wrote a join that began at the line above, and the old `> >` was drawn struck at the
// end of that line. The test document's opening lines, in Redlines and in Clean.

import { expect, test } from '../src/journey.ts';

const DOC = [
  'The keeper wrote back:',
  '',
  '> > The sea keeps no ledger,',
  '> > but the keeper does.',
  '',
  'After.',
  '',
].join('\n');

const card = (j: { page: import('@playwright/test').Page }) =>
  j.page.locator('.cm-tooltip .rl-card');

test.describe('Backspace at the start of a quote in a quote @blocks', () => {
  for (const view of ['redlines', 'clean'] as const) {
    test(`takes one level off as a change of format, nothing struck, in ${view} (#2359)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: true, view });
      await j.caretBefore('The sea');
      await j.press('Backspace');
      const text = await j.text();
      expect(text).toContain('<!--sub ');
      expect(text).not.toContain('<!--del ');
      // Nothing struck is drawn, on the line above or anywhere.
      await expect(j.content.locator('.rl-del')).toHaveCount(0);
      await expect(j.content.locator('.rl-struck')).toHaveCount(0);
      await j.shotWithCaret(`inner-quote-backspace-${view}`);
      if (view === 'clean') return;

      await j.click('keeps no ledger');
      await expect(card(j)).toContainText('Formatted: Removed quote');
      await j.shot('inner-quote-backspace-card');

      // Accept gives the one level; Reject the two, as the file was.
      await card(j).getByRole('button', { name: 'Accept' }).click();
      expect(await j.text()).toBe(DOC.replace(/^> > /gm, '> '));
      await j.press('ControlOrMeta+z');
      await j.click('keeps no ledger');
      await card(j).getByRole('button', { name: 'Reject' }).click();
      expect(await j.text()).toBe(DOC);
    });
  }
});
