// Spelling and grammar (#1391): the editor draws the underlines itself, so they stay on their words
// as the page scrolls, and a right-click on one has the suggestions at once. The dev page checks
// with the bundled dictionary, which has no grammar.

import { expect, test } from '../src/journey.ts';

const FILLER = Array.from(
  { length: 40 },
  (_, i) => `Paragraph ${i + 1} is here so that the page has room to scroll.`,
).join('\n\n');
const DOC = `# Spelling\n\nI saw teh cat on the mat, and some \`codde\` too.\n\n${FILLER}\n\nAt the end, I recieve it.\n`;

test.describe('spelling @spelling', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`underlines stay on their words as the page scrolls, ${scheme}`, async ({ start }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'clean', spelling: true, scheme });
      const { page } = j;
      const mark = page.locator('.rl-spelling', { hasText: 'teh' });
      // The worker reads the dictionary when first asked.
      await expect(mark, 'the misspelled word is underlined').toHaveCount(1, { timeout: 20_000 });
      // Code is no prose: nothing in it is underlined.
      await expect(page.locator('.rl-spelling', { hasText: 'codde' })).toHaveCount(0);
      await j.shot('spelling-underlined');
      const word = async () =>
        page.evaluate(() => {
          const { view } = window.__redlines!.editor;
          const at = view.state.doc.toString().indexOf('teh');
          const box = view.coordsAtPos(at + 1);
          return box ? box.top : null;
        });
      const before = await mark.boundingBox();
      const wordBefore = await word();
      await page.evaluate(() => {
        document.querySelector('.rl-scroller')!.scrollTop += 90;
      });
      await j.settle();
      const after = await mark.boundingBox();
      const wordAfter = await word();
      expect(before && after && wordBefore !== null && wordAfter !== null).toBe(true);
      // The underline moved with its word, by the same distance.
      expect(Math.abs(after!.y - before!.y - (wordAfter! - wordBefore!))).toBeLessThan(1);
      expect(after!.y, 'the page scrolled').toBeLessThan(before!.y - 40);
      await j.shot('spelling-scrolled');
      // A right-click on it has the suggestions, the nearest first.
      await mark.click({ button: 'right' });
      await expect(page.locator('.rl-toolbar-suggestion').first()).toHaveText('the');
      await expect(page.locator('.rl-toolbar-ignore')).toHaveText('Ignore Spelling');
      await j.shot('spelling-right-click');
      await page.locator('.rl-toolbar-suggestion').first().click();
      await expect(mark).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => window.__redlines!.editor.getDoc()))
        .toContain('I saw the cat');
    });
  }
});
