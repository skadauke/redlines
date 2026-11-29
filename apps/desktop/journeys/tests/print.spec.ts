// The printed page (#1536): File › Print draws the document as the Clean view does, formulas and
// inline HTML among it. The system's dialog can't be driven, so the page's print is held, and the
// window is drawn with the print media, as the dialog lays it out: the page that prints, alone.

import { expect, test } from '../src/journey.ts';

/** Build 23's "Copy out", the lines that printed as their source. */
const DOC = [
  '## Copy out',
  '',
  'The **bold** word, some `inline code`, and a plan. The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:',
  '',
  '$$ E = mc^2 $$',
  '',
  '> A quote, and a line of code under it.',
  '',
  '```js',
  'const total = items.length;',
  '```',
  '',
  'A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.',
  '',
].join('\n');

test.describe('print @print', () => {
  test('prints formulas, a line break, a key and an unknown tag as the Clean view draws them', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    // The editor draws the formulas once the engine is loaded.
    await expect(j.page.locator('.cm-content .rl-math math')).toHaveCount(2);
    await j.shot('clean-view');
    // The dialog is the system's; the page stays filled until the person is back.
    await j.page.evaluate(() => {
      window.print = () => {};
    });
    await j.menu('Print…');
    const page = j.page.locator('#rl-print');
    await expect(page.locator('.rl-math math')).toHaveCount(2);
    await expect(page.locator('.rl-math-block math[display="block"]')).toHaveCount(1);
    await expect(page.locator('kbd')).toHaveText('Esc');
    await expect(page.locator('p br')).toHaveCount(1);
    const text = (await page.textContent()) ?? '';
    expect(text).toContain('a made-up tag around two words');
    expect(text).not.toMatch(/\$|<|>/);
    await j.page.emulateMedia({ media: 'print' });
    await j.shot('printed');
    await j.page.emulateMedia({ media: 'screen' });
  });
});
