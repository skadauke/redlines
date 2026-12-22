// Delete and Backspace on whole rows and columns (#1877): selected from its handle, a row or a
// column goes with the key, as a tracked deletion with Track Changes on, and the simple look shows
// that it went. Any other rectangle of cells is only cleared.

import { expect, test, type Journey, type ViewName } from '../src/journey.ts';

const TABLE =
  '| Item  | Count | Where   |\n| ----- | ----- | ------- |\n| Oil   | 12    | Shed    |\n| Wicks | 40    | Cabinet |\n| Glass | 3     | Shed    |\n';
const DOC = `Supplies.\n\n${TABLE}\nThe sea keeps no ledger.\n`;

/** The table's lines, and the deleted rows and columns kept below it, as the file has them. */
const tableOf = (text: string) =>
  text.slice(text.indexOf('| '), text.indexOf('The sea')).trimEnd().split('\n');

/** The first cells of the rows drawn, from the top, the ghost rows of deleted ones among them as
 * `~text~` (a deleted header's is in the table's head, drawn first). */
const firstCells = (j: Journey) =>
  j.page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.rl-tbl .rl-trow')]
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map((row) => {
        const text = row.querySelector('.rl-tc')?.textContent?.trim() ?? '';
        return row.classList.contains('rl-ghost') ? `~${text}~` : text;
      }),
  );

/** The rows of the table that carry a change bar (a row's bar is the row's own), by their first cell. */
const barredRows = (j: Journey) =>
  j.page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.rl-tbl > .rl-trow.rl-bar')].map((row) => {
      // Drawn: a line at the left of the row's first cell, of some width, in a color.
      const cell = row.querySelector<HTMLElement>('.rl-tc');
      const bar = cell ? getComputedStyle(cell, '::before') : null;
      const drawn =
        bar !== null && parseFloat(bar.width) > 0 && bar.backgroundColor !== 'rgba(0, 0, 0, 0)';
      return `${cell?.textContent?.trim() ?? ''}${drawn ? '' : ' (not drawn)'}`;
    }),
  );

async function open(start: (o: object) => Promise<Journey>, view: ViewName, tracking = true) {
  const j = await start({ doc: DOC, tracking, view });
  await j.settle();
  return j;
}

/** Selects the row of `needle` by a click on its handle. */
async function selectRow(j: Journey, needle: string) {
  await j.hover(needle);
  const grip = j.page.locator('.rl-grip').first();
  await expect(grip).toBeVisible();
  await grip.click();
  await expect(j.page.locator('.rl-sel'), 'the row’s three cells are selected').toHaveCount(3);
}

test.describe('Delete on whole rows and columns @tables', () => {
  for (const key of ['Delete', 'Backspace'] as const) {
    test(`${key} on a row selected from its handle removes it, as a tracked deletion`, async ({
      start,
    }) => {
      const j = await open(start, 'redlines');
      await selectRow(j, 'Wicks');
      await j.shot(`row-selected-${key.toLowerCase()}`);
      await j.press(key);
      await j.settle();
      const lines = tableOf(await j.text());
      expect(lines.slice(0, 4), 'the row left the table').toEqual([
        '| Item  | Count | Where   |',
        '| ----- | ----- | ------- |',
        '| Oil   | 12    | Shed    |',
        '| Glass | 3     | Shed    |',
      ]);
      expect(lines.at(-1), 'and is kept as a deleted row (format §3.7)').toMatch(
        /^<!--del \w+ row=2 \\\| Wicks \\\| 40 {4}\\\| Cabinet \\\|-->$/,
      );
      expect(await firstCells(j), 'drawn struck at its place').toEqual([
        'Item',
        'Oil',
        '~Wicks~',
        'Glass',
      ]);
      await j.shot(`row-deleted-${key.toLowerCase()}`);
    });
  }

  test('in the simple look a deleted row has a change bar, on the row that stands where it was', async ({
    start,
  }) => {
    const j = await open(start, 'simple');
    await selectRow(j, 'Wicks');
    await j.press('Delete');
    await j.caretAfter('ledger');
    await j.settle();
    expect(tableOf(await j.text()).at(-1)).toMatch(/^<!--del \w+ row=2 /);
    expect(await firstCells(j), 'no ghost row').toEqual(['Item', 'Oil', 'Glass']);
    expect(await barredRows(j), 'a bar beside the row below').toEqual(['Glass']);
    await j.baseline('row-deleted-simple');
    // The last row: the bar is beside the row above it, which is the last one now.
    await selectRow(j, 'Glass');
    await j.press('Backspace');
    await j.caretAfter('ledger');
    await j.settle();
    expect(await firstCells(j)).toEqual(['Item', 'Oil']);
    expect(await barredRows(j)).toEqual(['Oil']);
    await j.shot('rows-deleted-simple');
  });

  test('the header goes as a row does, and the first body row is the header', async ({ start }) => {
    const j = await open(start, 'redlines');
    await selectRow(j, 'Item');
    await j.press('Delete');
    await j.settle();
    const lines = tableOf(await j.text());
    expect(lines.slice(0, 2)).toEqual([
      '| Oil   | 12    | Shed    |',
      '| ----- | ----- | ------- |',
    ]);
    expect(lines.at(-1)).toMatch(/^<!--del \w+ row=0 \\\| Item /);
    expect(await firstCells(j)).toEqual(['~Item~', 'Oil', 'Wicks', 'Glass']);
    // In the one table (#1946): its cells stand over the header's, with no gap between the rows.
    const layout = await j.page.evaluate(() => {
      const ghost = document.querySelector<HTMLElement>('.rl-tbl .rl-trow.rl-ghost');
      const header = document.querySelector<HTMLElement>('.rl-tbl > .cm-line.rl-th');
      const lefts = (row: HTMLElement | null) =>
        [...(row?.querySelectorAll<HTMLElement>('.rl-tc') ?? [])].map((cell) =>
          Math.round(cell.getBoundingClientRect().left),
        );
      return {
        tables: document.querySelectorAll('.rl-tbl').length,
        ghost: lefts(ghost),
        header: lefts(header),
        gap: Math.round(
          (header?.getBoundingClientRect().top ?? 0) - (ghost?.getBoundingClientRect().bottom ?? 0),
        ),
      };
    });
    expect(layout.tables, 'one table, not a table for the ghost').toBe(1);
    expect(layout.ghost, 'the ghost’s cells over the header’s').toEqual(layout.header);
    expect(layout.gap, 'no gap between the ghost and the header').toBe(0);
    await j.baseline('header-deleted');
    // The grips find the table, as they do any other's: a row is selected from its handle.
    await selectRow(j, 'Wicks');
  });

  test('a column selected from its handle goes with the key, as a tracked deletion', async ({
    start,
  }) => {
    const j = await open(start, 'redlines');
    await j.hover('12');
    const grip = j.page.locator('.rl-col-grip').first();
    await expect(grip).toBeVisible();
    await grip.click();
    await expect(j.page.locator('.rl-sel'), 'the column’s four cells').toHaveCount(4);
    await j.press('Backspace');
    await j.settle();
    const lines = tableOf(await j.text());
    expect(lines[0]).toBe('| Item  | Where   |');
    expect(lines.at(-1)).toMatch(/^<!--del \w+ col=2 /);
    await j.caretAfter('ledger');
    await j.shot('column-deleted');
  });

  test('with Track Changes off the row is gone, and Undo gives it back', async ({ start }) => {
    const j = await open(start, 'clean', false);
    await selectRow(j, 'Wicks');
    await j.press('Delete');
    await j.settle();
    expect(await j.text()).toBe(DOC.replace('| Wicks | 40    | Cabinet |\n', ''));
    await j.press('Meta+z');
    expect(await j.text()).toBe(DOC);
  });

  test('cells that are no whole row or column are cleared, and stay', async ({ start }) => {
    const j = await open(start, 'redlines');
    const from = await j.pointOf('Wicks');
    const to = await j.pointOf('40');
    await j.drag({ x: from.x + 2, y: from.y }, { x: to.x + 2, y: to.y });
    await expect(j.page.locator('.rl-sel')).toHaveCount(2);
    await j.press('Delete');
    await j.settle();
    expect(await firstCells(j), 'every row is there, the text struck').toHaveLength(4);
    expect((await j.text()).match(/<!--del \w+ (Wicks|40)-->/g)).toHaveLength(2);
    expect(await j.text(), 'no row is deleted').not.toContain('row=');
    await j.shot('cells-cleared');
  });

  test('Delete Row is gray where the header can’t go', async ({ start }) => {
    const ragged = DOC.replace('| Oil   | 12    | Shed    |', '| Oil   | 12    |');
    const j = await start({ doc: ragged, tracking: true, view: 'redlines' });
    await j.settle();
    await j.caretAfter('| Ite');
    expect(await j.menuEnabled('Delete Row'), 'the header, above a row short of a cell').toBe(
      false,
    );
    await j.caretAfter('| Wic');
    expect(await j.menuEnabled('Delete Row'), 'any other row').toBe(true);
  });
});
