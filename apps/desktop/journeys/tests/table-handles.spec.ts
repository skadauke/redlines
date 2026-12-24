// The table's handles (#1199): drawn as the picture's resize handles are, as hairlines in the theme's
// tokens (#1893), and the select-table handle drags the whole table to drop it before or after other
// blocks, as blocks are moved.

import type { Page } from '@playwright/test';
import { expect, test, type Journey, type Scheme } from '../src/journey.ts';

const TABLE = '| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n';
const DOC = `First paragraph.\n\n${TABLE}\nLast paragraph.\n`;

/** The pill of a handle: its ground, its line and any shadow. */
const pill = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el, '::before');
      const own = getComputedStyle(el);
      return {
        ground: style.backgroundColor,
        line: style.borderTopColor,
        width: style.borderTopWidth,
        shadow: style.boxShadow,
        own: own.boxShadow,
      };
    });

/** The colors the theme's tokens are, in this look. */
const tokens = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    document.querySelector('.cm-editor')!.append(probe);
    const read = (name: string) => {
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    const found = {
      card: read('--rl-card'),
      pressed: read('--rl-pressed'),
      ink2: read('--rl-ink-2'),
      ink3: read('--rl-ink-3'),
    };
    probe.remove();
    return found;
  });

async function open(start: (o: object) => Promise<Journey>, scheme: Scheme, tracking = false) {
  const j = await start({ doc: DOC, tracking, view: tracking ? 'redlines' : 'clean', scheme });
  await j.settle();
  await j.hover('1');
  await expect(j.page.locator('.rl-table-select')).toBeVisible();
  return j;
}

test.describe('table handles @tables', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the grips and the select-table handle are hairlines in the theme’s tokens, no shadow (#1893) (${scheme})`, async ({
      start,
    }) => {
      const j = await open(start, scheme);
      const theme = await tokens(j.page);
      const hairline = {
        ground: theme.card,
        line: theme.ink3,
        width: '1px',
        shadow: 'none',
        own: 'none',
      };
      expect(await pill(j.page, '.rl-grip'), 'a row’s pill').toEqual(hairline);
      expect(await pill(j.page, '.rl-table-select'), 'the table’s handle').toEqual(hairline);
      const dots = await j.page
        .locator('.rl-table-select')
        .evaluate((el) => el.querySelectorAll('svg circle').length);
      expect(dots, 'with six dots').toBe(6);
      await j.shot(`table-handles-${scheme}`);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`a grip keeps its size under the pointer, and takes the pressed ground (#1369) (${scheme})`, async ({
      start,
    }) => {
      const j = await open(start, scheme);
      const theme = await tokens(j.page);
      const size = (selector: string) =>
        j.page
          .locator(selector)
          .first()
          .evaluate((el) => {
            const style = getComputedStyle(el, '::before');
            return { width: style.width, height: style.height, ground: style.backgroundColor };
          });
      // 6 × 22 px at 100% text; the handles follow the text size, held between 75% and 150%, on
      // whole pixels (#2357, docs/design.md): 9 × 33 px in the 200% looks.
      const textScale = await j.page
        .locator('.cm-content')
        .evaluate(
          (el) => parseFloat(getComputedStyle(el).getPropertyValue('--rl-text-scale')) || 1,
        );
      const scale = Math.min(1.5, Math.max(0.75, textScale));
      const px = (n: number) => `${Math.round(n * scale)}px`;
      for (const [selector, width, height] of [
        ['.rl-grip', px(6), px(22)],
        ['.rl-col-grip', px(22), px(6)],
      ] as const) {
        await j.hover(selector === '.rl-grip' ? '1' : 'A');
        expect(await size(selector), `${selector} away from the pointer`).toEqual({
          width,
          height,
          ground: theme.card,
        });
        await j.shot(`grip-rest-${selector.slice(4)}-${scheme}`);
        await j.page.locator(selector).first().hover();
        expect(await size(selector), `${selector} under the pointer`).toEqual({
          width,
          height,
          ground: theme.pressed,
        });
        await j.shot(`grip-hover-${selector.slice(4)}-${scheme}`);
      }
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`beside a picture's handles, for the look review (${scheme})`, async ({ start }) => {
      const j = await start({
        tracking: false,
        view: 'redlines',
        scheme,
      });
      await j.page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 150;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#c0392b';
        context.fillRect(0, 0, 400, 150);
        const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
        (
          window as unknown as { __redlinesImages: { replace(p: string, b: Blob): void } }
        ).__redlinesImages.replace('red.png', blob);
        window.__redlines!.editor.setDoc(
          `![A red square](red.png)\n\n| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n`,
        );
      });
      await j.caretAtEnd();
      const image = j.page.locator('.rl-image img');
      await expect
        .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
        .toBeGreaterThan(100);
      await image.click({ force: true });
      await j.hover('1');
      await expect(j.page.locator('.rl-grip').first()).toBeVisible();
      await expect(j.page.locator('.rl-image-handle').first()).toBeVisible();
      await j.shot(`picture-and-table-handles-${scheme}`);
    });
  }

  test('a drag from the select-table handle moves the whole table, and Undo puts it back', async ({
    start,
  }) => {
    const j = await open(start, 'light');
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const first = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'First paragraph' })
      .boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y - 40, { steps: 6 });
    await j.page.mouse.move(first.x + 40, first.y - 4, { steps: 8 });
    await expect(j.page.locator('.rl-drop-line'), 'a line shows where it will go').toHaveCount(1);
    await j.shot('table-dragging');
    await j.page.mouse.up();
    expect(await j.text(), 'the table is before the first paragraph').toBe(
      `${TABLE}\nFirst paragraph.\n\nLast paragraph.\n`
        .replace(/^/, '')
        .replace('\nFirst', '\nFirst'),
    );
    await j.press('Meta+z');
    expect(await j.text()).toBe(DOC);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`a grip's right-click opens the toolbar's Table menu, whose items act on its row (${scheme})`, async ({
      start,
    }) => {
      const j = await open(start, scheme);
      await j.page.locator('.rl-grip').first().click({ button: 'right' });
      // The toolbar at the pointer, with the Table menu down for the row (#1883).
      const menu = j.page.locator('.rl-toolbar-menu[aria-label="Table"]');
      await expect(menu).toBeVisible();
      await expect(j.page.locator('.rl-grip-menu'), 'no menu of the grip’s own').toHaveCount(0);
      await j.shot(`grip-table-menu-${scheme}`);
      // The toolbar goes, with its menu, and the pointer finds the grips again.
      await j.press('Escape');
      if (await j.page.locator('.rl-toolbar').isVisible()) await j.press('Escape');
      await expect(j.page.locator('.rl-toolbar')).toBeHidden();
      await j.settle();
      await j.hover('1');
      await j.page.locator('.rl-grip').first().click({ button: 'right' });
      await menu.locator('[data-command="table.insertRowBelow"]').click();
      await expect(menu).toBeHidden();
      expect(await j.text(), 'a row was inserted below the first').toMatch(
        /\| 1 \| 2 \|\n\|\s+\|\s+\|\n\| 3 \| 4 \|/,
      );
    });
  }

  test('a click on the select-table handle still selects the table, and Escape gives a drag up', async ({
    start,
  }) => {
    const j = await open(start, 'light');
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await j.page.mouse.click(at.x, at.y);
    await expect(j.page.locator('.rl-sel').first(), 'the cells are selected').toBeVisible();
    await j.hover('1');
    const again = (await j.page.locator('.rl-table-select').boundingBox())!;
    await j.page.mouse.move(again.x + 8, again.y + 8);
    await j.page.mouse.down();
    await j.page.mouse.move(again.x + 8, again.y - 60, { steps: 6 });
    await j.page.keyboard.press('Escape');
    await j.page.mouse.up();
    expect(await j.text()).toBe(DOC);
  });

  test('with Track Changes on, a moved table is one tracked move, and reads as a table', async ({
    start,
  }) => {
    const j = await open(start, 'light', true);
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const last = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'Last paragraph' })
      .boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y + 40, { steps: 6 });
    await j.page.mouse.move(last.x + 40, last.y + last.height + 8, { steps: 8 });
    await j.page.mouse.up();
    const text = await j.text();
    expect(text, 'the table is written again after the last paragraph').toMatch(
      /Last paragraph\.[\s\S]*\| A \| B \|/,
    );
    expect(text).toMatch(/<!--(?:ins|del|sub|move)/);
    // As the file reads: the newest text has the table after the paragraph, drawn as a table.
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('clean'));
    await expect(j.page.locator('.rl-tbl'), 'one table, drawn as a table').toHaveCount(1);
    const order = await j.page.locator('.cm-content').innerText();
    expect(order.indexOf('Last paragraph')).toBeLessThan(order.indexOf('A'));
  });

  test('a few pixels of a shaking hand move nothing', async ({ start }) => {
    for (const tracking of [false, true]) {
      const j = await open(start, 'light', tracking);
      const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
      const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      for (const [dx, dy] of [
        [5, 0],
        [0, -5],
        [0, 5],
        [4, 4],
        [0, -12],
        [12, 0],
      ] as const) {
        await j.page.mouse.move(at.x, at.y);
        await j.page.mouse.down();
        await j.page.mouse.move(at.x + dx / 2, at.y + dy / 2);
        await j.page.mouse.move(at.x + dx, at.y + dy);
        await j.page.mouse.up();
        expect(await j.text(), `${dx},${dy} moves nothing (tracking ${tracking})`).toBe(DOC);
        await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
        await j.hover('1');
      }
    }
  });

  test('a table moves with the caption that follows it', async ({ start }) => {
    const captioned = `First paragraph.\n\n${TABLE}\n: A caption {#tbl-one}\n\nLast paragraph.\n`;
    const j = await start({ doc: captioned, tracking: false, view: 'clean' });
    await j.settle();
    await j.hover('1');
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const first = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'First paragraph' })
      .boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y - 40, { steps: 6 });
    await j.page.mouse.move(first.x + 40, first.y - 4, { steps: 8 });
    await j.page.mouse.up();
    expect(await j.text(), 'the caption went with the table').toBe(
      `${TABLE}\n: A caption {#tbl-one}\n\nFirst paragraph.\n\nLast paragraph.\n`,
    );
  });

  test('with Track Changes on the caption travels with the table, and reads as a table', async ({
    start,
  }) => {
    const captioned = `First paragraph.\n\n${TABLE}\n: A caption {#tbl-one}\n\nLast paragraph.\n`;
    const j = await start({ doc: captioned, tracking: true, view: 'redlines' });
    await j.settle();
    await j.hover('1');
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const first = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'First paragraph' })
      .boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y - 40, { steps: 6 });
    await j.page.mouse.move(first.x + 40, first.y - 4, { steps: 8 });
    await j.page.mouse.up();
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('clean'));
    const shown = await j.page.locator('.cm-content').innerText();
    expect(shown.indexOf('A caption'), 'the caption is by the table').toBeLessThan(
      shown.indexOf('First paragraph'),
    );
    await expect(j.page.locator('.rl-tbl')).toHaveCount(1);
  });

  // Test Drive step 6.4 (#1373): Build 22's Roadmap table holds another person's pending change
  // (Bo's here, since the page signs in as Ada). Dragged down past the paragraph under it, with
  // Track Changes on, it is tracked with no question, and his change stays his, in the table.
  test('with Track Changes on a table that holds another person’s change moves tracked, with no question', async ({
    start,
  }) => {
    const roadmap =
      '| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q2 | Sync | Bo |\n| Q3 | Quarto | <!--sub q4dg Ada-->Bo<!--/q4dg--> |\n| Q4 | Word | Ada |';
    const doc = `## Roadmap\n\n${roadmap}\n\nA paragraph under the Roadmap table.\n\n## Picture\n\nLast.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  q4dg: {by: bo, at: 2026-11-19T14:05Z}\n-->\n`;
    for (const scheme of ['light', 'dark'] as const) {
      const j = await start({ doc, tracking: true, view: 'redlines', scheme });
      await j.settle();
      await j.hover('Q2');
      await expect(j.page.locator('.rl-table-select')).toBeVisible();
      const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
      const paragraph = (await j.page
        .locator('.cm-content .cm-line', { hasText: 'A paragraph under' })
        .boundingBox())!;
      await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await j.page.mouse.down();
      await j.page.mouse.move(handle.x + 10, handle.y + 60, { steps: 6 });
      await j.page.mouse.move(paragraph.x + 40, paragraph.y + paragraph.height + 8, { steps: 10 });
      await j.page.mouse.up();
      await expect(j.page.locator('.rl-sheet'), 'no question').toHaveCount(0);
      const file = await j.text();
      expect(file, 'Bo’s change stays, in the table').toContain(
        '| Q3 | Quarto | <!--sub q4dg Ada-->Bo<!--/q4dg--> |',
      );
      expect(file, 'tracked').toMatch(/<!--(?:ins|del) /);
      await j.shot(`table-held-moved-${scheme}`);
      await j.page.evaluate(() => window.__redlines!.editor.setViewMode('clean'));
      const shown = await j.page.locator('.cm-content').innerText();
      expect(shown.indexOf('A paragraph under'), 'the table is below the paragraph').toBeLessThan(
        shown.indexOf('Quarter'),
      );
      await expect(j.page.locator('.rl-tbl'), 'drawn as a table').toHaveCount(1);
    }
  });

  // Test Drive step 8.3 (#1569, #1463): the Roadmap table, with Bo's change in its Q3 row, dragged
  // past the Picture section (a picture whose replacement is pending, and an HTML <img>) to the gap
  // above "Third block". Tracked with no question, its copy carrying Bo's change, beside a plain
  // paragraph moved first (⌥↓), whose look it shares. The format's tests decide the move.
  test('with Track Changes on a table dragged past the Picture section carries another person’s change', async ({
    start,
  }) => {
    const row = '| Q3 | Quarto | <!--sub q4dg Ada-->Bo<!--/q4dg--> |';
    const roadmap = `| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q2 | Sync | Bo |\n${row}\n| Q4 | Word | Ada |`;
    const picture =
      '<!--sub x7vz ![A sketch](sketch.png)-->\n\n<img src="sketch.png" alt="A sketch" width="120">\n<!--/x7vz-->\n\n<img src="sketch.png" alt="Resized" width="80">';
    const body = `## Roadmap\n\n${roadmap}\n\nA paragraph under the Roadmap table.\n\n## Picture\n\n${picture}\n\n## Blocks\n\nFirst block to drag.\n\nSecond block to drag.\n\nThird block to drag.\n`;
    const doc = `${body}\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\n  cy: {name: Cy}\nmarks:\n  q4dg: {by: bo, at: 2026-11-19T14:05Z}\n  x7vz: {by: cy, at: 2026-11-19T14:05Z}\n-->\n`;
    for (const scheme of ['light', 'dark'] as const) {
      const j = await start({ doc, tracking: true, view: 'redlines', scheme });
      await j.settle();
      // A sibling: the first block moved down one place, a moved paragraph with no marks.
      await j.caretAfter('First block to');
      await j.press('Alt+ArrowDown');
      await j.settle();
      // At 200% text size the first block is below the window, and the caret took the page to it:
      // back to the table, as a person scrolls to what they take hold of (#1857). Over the middle of
      // a cell, away from its left edge, where the + of the first column's boundary stands in the
      // corner's place.
      await j.page.locator('.rl-tbl').scrollIntoViewIfNeeded();
      await j.settle();
      await j.page.locator('.rl-tc', { hasText: 'Q2' }).first().hover();
      await expect(j.page.locator('.rl-table-select')).toBeVisible();
      const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
      await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await j.page.mouse.down();
      await j.page.mouse.move(handle.x + 10, handle.y + 60, { steps: 6 });
      // Past the picture, which scrolls the window: aim at the third block once it is in view.
      const third = j.page.locator('.cm-content .cm-line', { hasText: 'Third block to drag.' });
      await third.scrollIntoViewIfNeeded();
      const box = (await third.boundingBox())!;
      await j.page.mouse.move(box.x + 40, box.y - 6, { steps: 12 });
      await j.settle();
      await j.page.mouse.up();
      await j.settle();
      await expect(j.page.locator('.rl-sheet'), 'no question').toHaveCount(0);
      const file = await j.text();
      expect(file, 'tracked').toMatch(/<!--del /);
      expect(file, 'Bo’s change, carried in the copy').toContain(row);
      expect(file, 'Cy’s replacement untouched').toContain(picture);
      await j.page
        .locator('.cm-content .cm-line', { hasText: 'Second block to drag.' })
        .scrollIntoViewIfNeeded();
      await j.settle();
      await j.shot(`table-carried-moved-${scheme}`);
      // The old place: the table as it read before Bo's change, deleted.
      await j.page
        .locator('.cm-content .cm-line', { hasText: 'Roadmap' })
        .first()
        .scrollIntoViewIfNeeded();
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`table-carried-old-place-${scheme}`);
      await j.page.evaluate(() => window.__redlines!.editor.setViewMode('clean'));
      const shown = await j.page.locator('.cm-content').innerText();
      expect(shown.indexOf('Second block'), 'the table is above the third block').toBeLessThan(
        shown.indexOf('Quarter'),
      );
      expect(shown.indexOf('Quarter')).toBeLessThan(shown.indexOf('Third block'));
      await expect(j.page.locator('.rl-tbl'), 'drawn as a table').toHaveCount(1);
    }
  });

  test('with Track Changes on a table moves to a far gap, as one tracked move that reads as a table', async ({
    start,
  }) => {
    const long = `One.\n\n${TABLE}\nThree.\n\nFour.\n\nFive.\n`;
    const j = await start({ doc: long, tracking: true, view: 'redlines' });
    await j.settle();
    await j.hover('1');
    await expect(j.page.locator('.rl-table-select')).toBeVisible();
    await j.page.locator('.rl-table-select').hover();
    await expect(j.page.locator('.rl-grip-hint')).toContainText('Select the table, or drag it');
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    const five = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'Five.' })
      .boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y + 60, { steps: 6 });
    await j.page.mouse.move(five.x + 40, five.y + five.height + 8, { steps: 10 });
    await j.page.mouse.up();
    const file = await j.text();
    expect(file, 'the table is written whole at the far end, its rows unsplit').not.toMatch(
      /\|<!--split/,
    );
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('clean'));
    const shown = await j.page.locator('.cm-content').innerText();
    // Dropped at the far end: after Five.
    expect(shown.indexOf('Five.')).toBeLessThan(shown.indexOf('A'));
    await expect(j.page.locator('.rl-tbl'), 'drawn as a table').toHaveCount(1);
  });
});
