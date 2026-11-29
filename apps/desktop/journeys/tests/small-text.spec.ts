// The text size goes down to 25% (#1389): ⌃⌘− walks 67%, 50%, 33% and 25% below the window zoom's
// 80%, the margin notes are dots (they can't shrink past their 13 px), and a click still lands on the
// letter under the pointer. The interface keeps its size.

import { expect, test } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  'marks:',
  '  c7mw: {by: ada, at: 2026-11-28T10:00Z}',
  'comments:',
  '  c7mw:',
  '    by: ada',
  '    at: 2026-11-28T10:00Z',
  '    text: A note that keeps its size.',
  '-->',
].join('\n');

const PARAGRAPHS = Array.from(
  { length: 12 },
  (_, i) => `Paragraph ${i + 1}, which is long enough to wrap across the column at the usual size.`,
);

const DOC = [
  '# Small text',
  '',
  'A paragraph with <!--cmt c7mw-->a comment<!--/c7mw--> on it.',
  '',
  '| Name | Role |',
  '| ---- | ---- |',
  '| Ada | Author |',
  '',
  ...PARAGRAPHS.flatMap((p) => [p, '']),
  LEDGER,
  '',
].join('\n');

const scale = (j: { page: import('@playwright/test').Page }) =>
  j.page.evaluate(() =>
    Number(document.documentElement.style.getPropertyValue('--rl-text-scale') || '1'),
  );

test.describe('small text @views', () => {
  test('Smaller Text goes down to 25%, the notes become dots, and a click lands', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const rail = j.page.locator('.rl-rail');
    const sizes: number[] = [];
    for (let i = 0; i < 16; i++) {
      await j.press('Control+Meta+-');
      const now = await scale(j);
      if (sizes.at(-1) !== now) sizes.push(now);
      // The least size before #1389, with the notes beside the text.
      if (now === 0.8) {
        await j.page.waitForTimeout(600);
        await j.shot('text-80');
      }
      if (now === 0.5) {
        await j.page.waitForTimeout(600);
        await j.shot('text-50');
      }
    }
    // The rungs below 80%, in order, and it holds at 25%.
    expect(sizes.slice(-5)).toEqual([0.8, 0.67, 0.5, 0.33, 0.25]);
    // The menu knows the size at once: Smaller Text is off at 25%, Larger Text on.
    expect(await j.menuEnabled('Smaller Text')).toBe(false);
    expect(await j.menuEnabled('Larger Text')).toBe(true);
    // The table fits its column again at the new size: it doesn't scroll (#1389).
    await expect
      .poll(() =>
        j.page.evaluate(() => {
          const box = document.querySelector('.rl-tbl-scroll');
          return box ? box.scrollWidth <= box.clientWidth + 1 : false;
        }),
      )
      .toBe(true);
    // The notes are dots, however wide the window.
    await expect(rail).toHaveClass(/rl-rail-compact/);
    await j.page.waitForTimeout(600);
    await j.shot('text-25');

    // A click on a letter of the last paragraph puts the caret before it.
    const text = await j.cmText();
    // A wide letter, the w of "which": 'l' is a pixel wide at 25%.
    const at = text.indexOf('Paragraph 12') + 'Paragraph 12, '.length;
    // A third of the way into the letter, a few pixels wide at 25%: its left edge is the nearest
    // place for the caret.
    const point = await j.pointAt(at);
    const next = await j.pointAt(at + 1);
    await j.page.mouse.click(point.x + (next.x - point.x) / 3, point.y);
    expect((await j.caret()).head).toBe(at);
  });
});
