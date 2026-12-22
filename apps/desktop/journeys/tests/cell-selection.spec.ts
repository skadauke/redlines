// A selection of cells under the right-click and the handles (#1885). Three faults of build 24's Test
// Drive, with two columns of three rows selected: a right-click on the empty part of a selected cell
// cleared the selection; a click on a row's handle put the handle away until the pointer moved; and
// a right-click beside the table left the selection to WebKit, which moved the page's own to the
// table's start a moment after the toolbar had opened for the cells.

import { expect, test, type Journey } from '../src/journey.ts';

const TABLE =
  '| Item | Count | Where |\n| --- | --- | --- |\n| Oil | 12 | Shed |\n| Wicks | 40 | Cabinet |\n| Glass | 3 | Shed |\n';
const DOC = `The stock, as counted in March.\n\n${TABLE}\nCounted again in June.\n`;

/** The box of the cell that holds `text`. */
async function cellBox(j: Journey, text: string) {
  const box = await j.page.locator('.rl-tc', { hasText: text }).first().boundingBox();
  expect(box, `the cell of ${text} is drawn`).not.toBeNull();
  return box!;
}

/** Selects the cells from Item to 40 with a drag, as a person does: two columns, three rows. */
async function selectCells(j: Journey): Promise<void> {
  const from = await j.pointOf('Item');
  const to = await j.pointOf('40', 'end');
  await j.drag({ x: from.x + 2, y: from.y }, { x: to.x - 2, y: to.y });
  await j.settle();
  await expect(j.page.locator('.rl-sel'), 'six cells are selected').toHaveCount(6);
}

/** What is selected: the editor's selection, the page's own, and the cells drawn selected. */
async function selection(j: Journey) {
  return j.page.evaluate(() => {
    const { view } = window.__redlines!.editor;
    const { anchor, head } = view.state.selection.main;
    const page = getSelection()!;
    const at = (node: Node | null, offset: number) =>
      node && view.contentDOM.contains(node)
        ? (view as unknown as { posAtDOM(node: Node, offset: number): number }).posAtDOM(
            node,
            offset,
          )
        : -1;
    return {
      editor: [anchor, head],
      page: [at(page.anchorNode, page.anchorOffset), at(page.focusNode, page.focusOffset)],
      cells: [...document.querySelectorAll('.rl-tc:has(.rl-sel)')].map((cell) =>
        (cell.textContent ?? '').trim(),
      ),
      // The class that takes the page's own highlight out of the rows while cells are selected.
      selecting: document.querySelector('.cm-editor')!.classList.contains('rl-cell-selecting'),
    };
  });
}

/**
 * The pixels of the table that drawing the text again changes: what WebKit left drawn that is no
 * longer so. A right-click beside the table left the cells that had been selected in the page's
 * highlight, over the rows, until something drew them again (the Test Drive's picture).
 */
async function stalePixels(j: Journey): Promise<number> {
  await j.settle();
  const clip = (await j.page.locator('.rl-tbl').boundingBox())!;
  const shown = await j.page.screenshot({ clip, caret: 'hide' });
  await j.page.evaluate(() => {
    const content = window.__redlines!.editor.view.contentDOM;
    content.style.display = 'none';
    void content.offsetHeight;
    content.style.display = '';
  });
  await j.settle();
  const drawn = await j.page.screenshot({ clip, caret: 'hide' });
  return j.page.evaluate(
    async ([one, two]) => {
      const read = async (base64: string) => {
        const bitmap = await createImageBitmap(
          await (await fetch(`data:image/png;base64,${base64}`)).blob(),
        );
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const [a, b] = await Promise.all([read(one!), read(two!)]);
      let differ = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (
          Math.abs(a[i]! - b[i]!) +
            Math.abs(a[i + 1]! - b[i + 1]!) +
            Math.abs(a[i + 2]! - b[i + 2]!) >
          30
        ) {
          differ++;
        }
      }
      return differ;
    },
    [shown.toString('base64'), drawn.toString('base64')],
  );
}

/** The page's selection is the editor's, and nothing is drawn that the editor doesn't have. */
async function expectInStep(j: Journey, what: string): Promise<void> {
  const now = await selection(j);
  expect(now.page, `${what}: the page's selection is the editor's`).toEqual(now.editor);
  expect(now.selecting, `${what}: the rows hide the page's highlight only for cells`).toBe(
    now.cells.length > 0,
  );
  expect(await stalePixels(j), `${what}: no highlight is left drawn over the table`).toBeLessThan(
    16,
  );
}

const SIX = ['Item', 'Count', 'Oil', '12', 'Wicks', '40'];

test.describe('a selection of cells @tables', () => {
  for (const tracking of [false, true]) {
    test(`a right-click anywhere in the selected cells keeps them selected, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: tracking ? 'redlines' : 'clean' });
      await j.settle();
      await selectCells(j);
      const before = await selection(j);
      // Right of the 40, where the Test Drive's red dot is; in the room under a header's text; on
      // a selected cell's text; and at the far end of a cell of the first column.
      const forty = await cellBox(j, '40');
      const item = await cellBox(j, 'Item');
      const oil = await cellBox(j, 'Oil');
      const points = [
        { name: 'right of 40', x: forty.x + forty.width - 12, y: forty.y + forty.height / 2 },
        { name: 'under Item', x: item.x + item.width / 2, y: item.y + item.height - 3 },
        { name: 'on Oil', x: oil.x + 8, y: oil.y + oil.height / 2 },
        { name: 'the end of Oil’s cell', x: oil.x + oil.width - 4, y: oil.y + 3 },
      ];
      for (const point of points) {
        await j.page.mouse.click(point.x, point.y, { button: 'right' });
        await j.settle();
        await expect(
          j.page.locator('.rl-toolbar'),
          `${point.name}: the toolbar opens`,
        ).toBeVisible();
        const now = await selection(j);
        expect(now.cells, `${point.name}: the six cells stay selected`).toEqual(SIX);
        expect(now.editor, `${point.name}: the selection is as it was`).toEqual(before.editor);
        await expectInStep(j, point.name);
        if (point.name === 'right of 40') await j.shot('cells-right-click-inside');
        await j.press('Escape');
        await expect(j.page.locator('.rl-toolbar')).toBeHidden();
        expect((await selection(j)).cells, `${point.name}: and after the toolbar`).toEqual(SIX);
      }
      expect(await j.text(), 'nothing was written').toBe(DOC);
    });
  }

  test('a Control-click in the selected cells, a right-click on a Mac, keeps them selected', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.settle();
    await selectCells(j);
    const before = await selection(j);
    const forty = await cellBox(j, '40');
    const oil = await cellBox(j, 'Oil');
    for (const point of [
      { name: 'right of 40', x: forty.x + forty.width - 12, y: forty.y + forty.height / 2 },
      { name: 'on Oil', x: oil.x + 8, y: oil.y + oil.height / 2 },
    ]) {
      await j.page.keyboard.down('Control');
      await j.page.mouse.click(point.x, point.y);
      await j.page.keyboard.up('Control');
      await j.settle();
      await expect(j.page.locator('.rl-toolbar'), `${point.name}: the toolbar opens`).toBeVisible();
      const now = await selection(j);
      expect(now.cells, `${point.name}: the six cells stay selected`).toEqual(SIX);
      expect(now.editor, `${point.name}: the selection is as it was`).toEqual(before.editor);
      await expectInStep(j, point.name);
      if (point.name === 'right of 40') await j.shot('cells-control-click-inside');
      await j.press('Escape');
      await expect(j.page.locator('.rl-toolbar')).toBeHidden();
    }
    expect(await j.text(), 'nothing was written').toBe(DOC);
  });

  test('a right-click on a cell that is not selected selects where it is', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.settle();
    // Where, in the header: between the selection's two ends in the text, and not selected. And
    // Cabinet, after its end.
    for (const word of ['Where', 'Cabinet']) {
      await selectCells(j);
      const box = await cellBox(j, word);
      await j.page.mouse.click(box.x + box.width - 12, box.y + box.height / 2, { button: 'right' });
      await j.settle();
      await expect(j.page.locator('.rl-toolbar'), `${word}: the toolbar opens`).toBeVisible();
      expect(await j.selectedText(), `${word}: the word of the cell under the pointer`).toBe(word);
      expect((await selection(j)).cells, `${word}: no cell is selected`).toEqual([]);
      await expectInStep(j, word);
      await j.press('Escape');
    }
  });

  test('a right-click beside the table leaves no cell selected, and neither does a click elsewhere', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.settle();
    const table = (await j.page.locator('.rl-tbl').boundingBox())!;
    const wicks = await cellBox(j, 'Wicks');
    // The pointer rests left of the table, at the row of Wicks, and the cells are selected with no
    // move of it, which puts the handles away: as after a click on a handle, which stood there and
    // was gone until the pointer moved (the last journey: it stays now, and takes the right-click).
    await j.page.mouse.move(table.x - 12, wicks.y + wicks.height / 2);
    const text = await j.cmText();
    await j.place(text.indexOf('Item'), text.indexOf('40') + 2);
    await j.settle();
    await expect(j.page.locator('.rl-grip'), 'no handle is under the pointer').toHaveCount(0);
    expect((await selection(j)).cells, 'cells are selected').toEqual(SIX);
    await j.shot('cells-before-right-click-beside');

    await j.page.mouse.down({ button: 'right' });
    await j.page.mouse.up({ button: 'right' });
    await j.settle();
    await expect(j.page.locator('.rl-toolbar'), 'the toolbar opens').toBeVisible();
    expect((await selection(j)).cells, 'no cell is selected').toEqual([]);
    // As a right-click there does with no cells selected: the row's first word, so that the
    // toolbar's Table menu is for the row of the right-click, and not for row 1, column 1.
    expect(await j.selectedText(), 'the row’s first word').toBe('Wicks');
    await expectInStep(j, 'beside the table');
    await j.shot('cells-right-click-beside');
    await j.press('Escape');
    expect((await selection(j)).cells, 'and none after the toolbar').toEqual([]);

    // A click in the text after the table, and one below the text: no cell stays selected.
    await selectCells(j);
    await j.click('Counted');
    await j.settle();
    expect((await selection(j)).cells, 'after a click in the text').toEqual([]);
    await expectInStep(j, 'a click in the text');
    await selectCells(j);
    const after = await j.pointOf('Counted');
    await j.page.mouse.click(after.x + 300, after.y + 120);
    await j.settle();
    expect((await selection(j)).cells, 'after a click below the text').toEqual([]);
    await expectInStep(j, 'a click below the text');
    await j.shot('cells-click-elsewhere');
  });

  test('a right-click in the window’s margin, outside the text column, changes nothing and the cells are drawn whole', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.settle();
    await selectCells(j);
    const before = await selection(j);
    const wicks = await cellBox(j, 'Wicks');
    // Left of the text column, where nothing of the table's stands (its handles are inside it).
    const column = (await j.content.boundingBox())!;
    test.skip(column.x < 40, 'At 200% the text column fills the window: there is no margin.');
    // The margin has no menu (#1575): the right-click is answered with none, and nothing moves.
    await j.page.mouse.click(column.x - 20, wicks.y + wicks.height / 2, { button: 'right' });
    await j.settle();
    await expect(j.page.locator('.rl-toolbar'), 'no toolbar').toBeHidden();
    const now = await selection(j);
    expect(now.cells, 'the six cells, whole').toEqual(SIX);
    expect(now.editor).toEqual(before.editor);
    await expectInStep(j, 'the margin');
    await j.shot('cells-right-click-margin');
  });

  test('a click on a row’s handle, a column’s and the table’s selects, and the handle stays under the pointer', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.settle();
    await j.hover('Wicks');
    const row = j.page.locator('.rl-grip');
    await expect(row).toBeVisible();
    await row.click();
    await j.settle();
    expect((await selection(j)).cells, 'the row is selected').toEqual(['Wicks', '40', 'Cabinet']);
    await expect(row, 'the row’s handle stays').toBeVisible();
    expect(await row.getAttribute('data-row'), 'beside the same row').toBe('2');
    await j.shot('row-handle-stays');
    // It is there for the right-click that follows, with no move of the pointer between.
    await j.page.mouse.down({ button: 'right' });
    await j.page.mouse.up({ button: 'right' });
    // The row's menu: the toolbar's Table menu (#1883).
    const menu = j.page.locator('.rl-toolbar-menu[aria-label="Table"]');
    await expect(menu, 'the row’s menu opens').toBeVisible();
    expect((await selection(j)).cells, 'and the row is still selected').toEqual([
      'Wicks',
      '40',
      'Cabinet',
    ]);
    await j.press('Escape');
    if (await j.page.locator('.rl-toolbar').isVisible()) await j.press('Escape');
    await expect(j.page.locator('.rl-toolbar')).toBeHidden();

    await j.settle();
    await j.hover('Count');
    const column = j.page.locator('.rl-col-grip');
    await expect(column).toBeVisible();
    await column.click();
    await j.settle();
    expect((await selection(j)).cells, 'the column is selected').toEqual([
      'Count',
      '12',
      '40',
      '3',
    ]);
    await expect(column, 'the column’s handle stays').toBeVisible();

    await j.hover('Oil');
    const corner = j.page.locator('.rl-table-select');
    await expect(corner).toBeVisible();
    await corner.click();
    await j.settle();
    expect((await selection(j)).cells.length, 'the whole table is selected').toBe(12);
    await expect(corner, 'the table’s handle stays').toBeVisible();
    await j.shot('table-handle-stays');
  });
});
