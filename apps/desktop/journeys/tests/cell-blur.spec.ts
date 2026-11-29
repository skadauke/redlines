// A cell selection in an editor that has lost focus (#734): the cells stay selected in a quiet gray,
// as the system draws an inactive text selection, with no bands between the rows, and turn the
// selection's blue again with the focus. The focus goes to another input on the page, and the window
// blur is sent as the system sends it.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

const TABLE = '| A | B | C |\n| - | - | - |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n';

/** The paint of every selected cell, and what lies between the rows. */
const paint = (page: Page) =>
  page.evaluate(() => {
    const cells = [...document.querySelectorAll<HTMLElement>('.rl-tc')].filter((cell) =>
      cell.querySelector('.rl-sel'),
    );
    return {
      focused: document.activeElement?.className ?? '',
      cells: cells.length,
      fills: [
        ...new Set(
          cells.map((cell) => getComputedStyle(cell.querySelector('.rl-sel')!).backgroundColor),
        ),
      ],
      cellFills: [...new Set(cells.map((cell) => getComputedStyle(cell).backgroundColor))],
      tints: [...new Set(cells.map((cell) => getComputedStyle(cell).backgroundImage))],
      inks: [...new Set(cells.map((cell) => getComputedStyle(cell).color))],
      selection: [
        ...new Set(
          [...document.querySelectorAll('.rl-trow, .rl-trow *')]
            .map((el) => getComputedStyle(el, '::selection').backgroundColor)
            .filter((color) => color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent'),
        ),
      ],
    };
  });

async function selectCells(j: Journey) {
  const from = await j.pointOf('1');
  const to = await j.pointOf('8');
  await j.drag({ x: from.x + 2, y: from.y }, { x: to.x + 2, y: to.y });
  await expect(j.page.locator('.rl-cell-selecting')).toHaveCount(1);
}

test.describe('a cell selection that has lost the focus @tables', () => {
  test('keeps the selection’s blue while a grip’s menu, the editor’s own, has the focus', async ({
    start,
  }) => {
    const j = await start({ doc: `Intro\n\n${TABLE}`, tracking: false, view: 'clean' });
    await j.settle();
    await j.hover('4');
    await j.page.locator('.rl-grip').click({ button: 'right' });
    await j.page.locator('.rl-grip-item').first().waitFor({ state: 'visible' });
    await j.page.keyboard.press('ArrowDown');
    await expect(j.page.locator('.rl-grip-item:focus')).toHaveCount(1);
    const tints = (await paint(j.page)).tints;
    expect(tints, 'one tint').toHaveLength(1);
    expect(tints[0], 'the selection’s blue, not the inactive gray').not.toContain('color(srgb');
    await j.shot('cells-grip-menu');
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const how of ['another input', 'window blur'] as const) {
      test(`is drawn in an inactive gray, with no bands (${how}, ${scheme})`, async ({ start }) => {
        const j = await start({
          doc: `Intro\n\n${TABLE}`,
          tracking: false,
          view: 'clean',
          scheme,
        });
        await j.settle();
        await selectCells(j);
        const focused = await paint(j.page);
        expect(focused.cells, 'a 2 by 3 block of cells').toBe(6);
        await j.shot(`cells-focused-${scheme}`);
        if (how === 'another input') {
          await j.page.evaluate(() => {
            const input = document.createElement('input');
            input.id = 'elsewhere';
            input.style.cssText = 'position:fixed;left:8px;bottom:8px;';
            document.body.append(input);
            input.focus();
          });
        } else {
          await j.page.evaluate(() => {
            (document.activeElement as HTMLElement | null)?.blur();
            window.dispatchEvent(new Event('blur'));
          });
        }
        await expect(j.page.locator('.cm-editor.cm-focused')).toHaveCount(0);
        const blurred = await paint(j.page);
        expect(blurred.cells, 'the cells are still selected').toBe(6);
        expect(blurred.fills, 'the same paint on the cells').toEqual(focused.fills);
        expect(blurred.cellFills, 'and on their grounds').toEqual(focused.cellFills);
        expect(blurred.selection, 'no page highlight bands between the rows').toEqual(
          focused.selection,
        );
        expect(blurred.tints, 'one tint on every cell').toHaveLength(1);
        expect(blurred.tints, 'not the selection’s blue').not.toEqual(focused.tints);
        // A gray: its red, green and blue alike, within a few steps (WebKit gives a mixed color as
        // `color(srgb r g b)`, from 0 to 1).
        const tint = blurred.tints[0] ?? '';
        const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(tint);
        const rgb = /rgba?\((\d+), (\d+), (\d+)/.exec(tint);
        const [r, g, b] = srgb
          ? srgb.slice(1).map((v) => Number(v) * 255)
          : (rgb ?? []).slice(1).map(Number);
        expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), `a gray: ${tint}`).toBeLessThanOrEqual(
          6,
        );
        expect(blurred.inks, 'the text in its own ink').not.toEqual(focused.inks);
        await j.shot(`cells-blurred-${how === 'window blur' ? 'window' : 'input'}-${scheme}`);
        // With the focus back, the selection's blue again.
        await j.page.evaluate(() => window.__redlines!.editor.view.focus());
        await expect(j.page.locator('.cm-editor.cm-focused')).toHaveCount(1);
        expect((await paint(j.page)).tints, 'blue again').toEqual(focused.tints);
      });
    }
  }
});
