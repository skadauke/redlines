// A table and a picture have the same handle at their top left (#1883): a drag from it moves the
// object, as blocks move (a tracked move with Track Changes on), and a click selects it. A right-click
// on the object or on any of its handles opens the toolbar at the pointer with the object's menu
// down: the Image menu for a picture, the Table menu for a table, for the row or the column under a
// row's or a column's handle. The page has no files: its development build has a stand-in for them
// (`window.__redlinesImages`).

import type { Locator, Page } from '@playwright/test';
import { expect, test, type Journey, type Scheme, type Start } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const PICTURE = '![A red square](red.png)';
const DOC = `Intro line before the picture.\n\n${PICTURE}\n\nThe end.\n`;
const TABLE = '| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n';

async function save(page: Page, width: number, height: number) {
  await page.evaluate(
    async ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    },
    { width, height },
  );
}

/** The document with the picture drawn 300 px wide, the caret away from it. */
async function open(start: Start, scheme: Scheme = 'light', tracking = false) {
  const j = await start({ tracking: false, view: 'redlines', scheme });
  const scale = j.options.textSize;
  await save(j.page, 300 / scale, 150 / scale);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), DOC);
  await j.caretAtEnd();
  if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
  const image = j.page.locator('.rl-image img');
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
    .toBeGreaterThan(100);
  return { j, image };
}

/** The selection's ends in the text. */
const selection = (j: Journey): Promise<number[]> =>
  j.page.evaluate(() => {
    const { main } = window.__redlines!.editor.view.state.selection;
    return [Math.min(main.anchor, main.head), Math.max(main.anchor, main.head)];
  });

const imageMenu = (j: Journey) => j.page.locator('.rl-toolbar-menu[aria-label="Image"]');
const tableMenu = (j: Journey) => j.page.locator('.rl-toolbar-menu[aria-label="Table"]');

/** The move handle, shown as the pointer comes onto the picture. */
async function moveHandle(j: Journey, image: Locator) {
  await image.hover({ force: true });
  const handle = j.page.locator('.rl-image-move');
  await expect(handle).toHaveCSS('opacity', '1');
  return handle;
}

test.describe('the handle at the top left, and the object’s menu (#1883) @tables', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`a picture has a table’s handle at its top left, outside its corner (${scheme})`, async ({
      start,
    }) => {
      const { j, image } = await open(start, scheme);
      await expect(j.page.locator('.rl-image-move')).toHaveCSS('opacity', '0');
      const handle = await moveHandle(j, image);
      const at = (await handle.boundingBox())!;
      const picture = (await image.boundingBox())!;
      expect(at.x + at.width, 'left of the picture').toBeLessThanOrEqual(picture.x);
      expect(at.y + at.height, 'above the picture').toBeLessThanOrEqual(picture.y);
      expect(picture.x - (at.x + at.width), 'at its corner').toBeLessThan(6);
      // The table's, as it is drawn: the same size and the same ground.
      const look = (selector: string) =>
        j.page.locator(selector).evaluate((el) => {
          const drawn = getComputedStyle(el, '::before');
          return [
            el.getBoundingClientRect().width,
            el.getBoundingClientRect().height,
            drawn.backgroundColor,
            drawn.borderTopColor,
            drawn.borderRadius,
            drawn.boxShadow,
            el.getAttribute('role'),
            el.querySelectorAll('svg circle').length,
          ];
        });
      const pictureLook = await look('.rl-image-move');
      await j.shot(`picture-move-handle-${scheme}`);
      await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), `${TABLE}\nAfter.\n`);
      await j.settle();
      await j.hover('1');
      await expect(j.page.locator('.rl-table-select')).toBeVisible();
      expect(pictureLook).toEqual(await look('.rl-table-select'));
    });
  }

  test('a click on the picture’s handle selects the picture, and changes nothing', async ({
    start,
  }) => {
    const { j, image } = await open(start);
    const handle = await moveHandle(j, image);
    await handle.click();
    await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
    const from = DOC.indexOf(PICTURE);
    expect(await selection(j)).toEqual([from, from + PICTURE.length]);
    expect(await j.text()).toBe(DOC);
  });

  test('a drag from the picture’s handle moves the picture, and Undo puts it back', async ({
    start,
  }) => {
    const { j, image } = await open(start);
    const handle = await moveHandle(j, image);
    const box = (await handle.boundingBox())!;
    const end = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'The end' })
      .boundingBox())!;
    await j.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(box.x + 10, box.y + 40, { steps: 6 });
    await j.page.mouse.move(end.x + 40, end.y + end.height + 8, { steps: 8 });
    await expect(j.page.locator('.rl-drop-line'), 'a line shows where it will go').toHaveCount(1);
    await j.shot('picture-dragging');
    await j.page.mouse.up();
    expect(await j.text(), 'the picture is after the last paragraph').toBe(
      `Intro line before the picture.\n\nThe end.\n\n${PICTURE}\n`,
    );
    await j.press('Meta+z');
    expect(await j.text()).toBe(DOC);
  });

  test('with Track Changes on, a moved picture is a tracked move', async ({ start }) => {
    const { j, image } = await open(start, 'light', true);
    const handle = await moveHandle(j, image);
    const box = (await handle.boundingBox())!;
    const intro = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'Intro line' })
      .boundingBox())!;
    await j.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(box.x + 10, box.y - 40, { steps: 6 });
    await j.page.mouse.move(intro.x + 40, intro.y - 4, { steps: 8 });
    await j.page.mouse.up();
    const text = await j.text();
    expect(text, 'the picture is written again before the first paragraph').toMatch(
      /^[\s\S]*red\.png[\s\S]*Intro line/,
    );
    expect(text).toMatch(/<!--(?:ins|del|sub|move)/);
    await j.shot('picture-moved-tracked');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`a right-click on a picture selects it and opens the Image menu (${scheme})`, async ({
      start,
    }) => {
      const { j, image } = await open(start, scheme);
      const from = DOC.indexOf(PICTURE);
      await image.click({ button: 'right', force: true });
      await expect(imageMenu(j)).toBeVisible();
      expect(await selection(j)).toEqual([from, from + PICTURE.length]);
      await j.shot(`picture-image-menu-${scheme}`);
      // The menu's items act on the picture.
      await imageMenu(j).locator('[data-command="image.align.right"]').click();
      expect(await j.text()).toMatch(/align="right"/);
    });
  }

  test('a right-click on the picture’s handles opens the same Image menu', async ({ start }) => {
    const { j, image } = await open(start);
    const from = DOC.indexOf(PICTURE);
    for (const selector of ['.rl-image-move', '.rl-image-handle-right']) {
      await j.press('Escape');
      await j.caretAtEnd();
      await image.hover({ force: true });
      await j.page.locator(selector).click({ button: 'right' });
      await expect(imageMenu(j), selector).toBeVisible();
      expect(await selection(j), selector).toEqual([from, from + PICTURE.length]);
      expect(await j.text(), `${selector}: nothing changed`).toBe(DOC);
    }
  });

  test('a right-click on a column’s handle opens the Table menu for the column', async ({
    start,
  }) => {
    const j = await start({ doc: `Intro.\n\n${TABLE}`, tracking: false, view: 'clean' });
    await j.settle();
    const cell = await j.pointOf('B');
    await j.page.mouse.move(cell.x + 2, cell.y);
    const grip = j.page.locator('.rl-col-grip');
    await expect(grip).toBeVisible();
    await grip.click({ button: 'right' });
    await expect(tableMenu(j)).toBeVisible();
    await tableMenu(j).locator('[data-command="table.deleteColumn"]').click();
    const text = await j.text();
    expect(text, 'the column is gone').not.toMatch(/\bB\b|\b2\b|\b4\b/);
    expect(text, 'the other stays').toMatch(/\| A \|[\s\S]*\| 1 \|[\s\S]*\| 3 \|/);
  });

  test('a right-click in a cell opens the toolbar as in the text, with no menu down', async ({
    start,
  }) => {
    const j = await start({ doc: `Intro.\n\n${TABLE}`, tracking: false, view: 'clean' });
    await j.settle();
    const cell = await j.pointOf('3');
    await j.page.mouse.click(cell.x + 2, cell.y, { button: 'right' });
    await expect(j.page.locator('.rl-toolbar')).toBeVisible();
    await expect(j.page.locator('.rl-toolbar-menu:not([hidden])')).toHaveCount(0);
  });
});
