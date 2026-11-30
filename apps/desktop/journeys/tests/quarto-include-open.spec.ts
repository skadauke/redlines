// An include's Open (#1587): a light gray pill in the theme's tokens, a click opens the file here as
// it did, a ⇧-click opens it in a window of its own, and resting on it says both in the app's hint.
// The development page's host records the windows it is asked for (`window.__redlinesWindows`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesFiles?: { write(path: string, text: string): void };
    __redlinesWindows?: { path: string | null; line: number | null }[];
  }
}

const PART = ['The included part, a file of its own.', '', 'A second paragraph of it.', ''].join(
  '\n',
);

const DOC = [
  '# Methods {#sec-methods}',
  '',
  'Before the include.',
  '',
  '{{< include _part.qmd >}}',
  '',
  'After the include.',
  '',
].join('\n');

test.describe('quarto include open @blocks', () => {
  test('Open is a light gray pill, opens here on a click and in a new window on a ⇧-click', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await page.evaluate(
      async ([part, doc]) => {
        window.__redlinesFiles!.write('_part.qmd', part as string);
        await window.__redlines!.openFile('main.qmd', doc as string);
      },
      [PART, DOC],
    );
    await j.caretAtEnd();
    const open = page.locator('.rl-include-open');
    await expect(open).toHaveCount(1);
    await expect(page.locator('.rl-include-body .cm-content')).toContainText('The included part');
    await j.settle();

    // A light gray pill: a ground of its own that is not the page's, fully rounded, with room.
    const pill = await open.evaluate((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        ground: style.backgroundColor,
        radius: parseFloat(style.borderTopLeftRadius),
        height: box.height,
        width: box.width,
        size: parseFloat(style.fontSize),
      };
    });
    expect(pill.ground, 'a ground of its own').not.toMatch(/rgba?\(0, 0, 0, 0\)|transparent/);
    expect(pill.radius, 'a pill: rounded to half its height at least').toBeGreaterThanOrEqual(
      pill.height / 2,
    );
    expect(pill.width, 'room at its sides').toBeGreaterThan(40);
    expect(pill.size, 'in the interface’s small size').toBeGreaterThanOrEqual(12);
    await j.shot('quarto-include-open-pill');

    // Resting on it says what a click and a ⇧-click do, in the app's hint.
    await j.hover(open);
    await expect(page.locator('.rl-title-hint')).toHaveText(
      'Open _part.qmd. ⇧-click opens it in a new window.',
    );
    await j.shot('quarto-include-open-hint');
    await page.mouse.move(5, 300);

    // A ⇧-click asks for a window of its own, and this document stays as it is.
    const before = await j.cmText();
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      open.click({ modifiers: ['Shift'] }),
    ]);
    await popup.close();
    const windows = await page.evaluate(() => window.__redlinesWindows ?? []);
    expect(windows.at(-1)?.path ?? '').toMatch(/_part\.qmd$/);
    expect(await j.cmText()).toBe(before);

    // A click opens the file here, as it did.
    await open.click();
    await expect.poll(() => j.cmText()).toBe(PART);
  });
});
