// A grid table of pandoc in a Quarto file is drawn as the lines it is, and stays a grid table as
// it is edited (#1901, format §9.7): typed text takes up the cell's padding or makes the column
// wider, Return gives the cell a line, a selection from the text into a cell takes the text and
// empties the cell, and with Track Changes on the table is replaced whole. The caret stays in the
// cell, after what was typed.

import { expect, test } from '../src/journey.ts';

const TABLE = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Apples  | - red   |',
  '|         | - green |',
  '+---------+---------+',
  '| Pears   | soft    |',
  '+---------+---------+',
];
const DOC = ['# Fruit', '', 'Before.', '', ...TABLE, '', 'After.', ''].join('\n');

/** The lines of the table in the document, without the markers around it. */
const tableOf = (text: string) =>
  text
    .replace(/<!--[^]*?-->/g, '')
    .split('\n')
    .filter((line) => /^[+|]/.test(line));

test.describe('grid tables @blocks', () => {
  for (const tracking of [false, true]) {
    const mode = tracking ? 'tracked' : 'untracked';
    test(`typing, a word after a space, and Return in a cell, ${mode}`, async ({ start }) => {
      const j = await start({ doc: DOC, file: 'fruit.qmd', tracking, view: 'redlines' });
      await j.caretAfter('Apples');
      await j.type(' and plums');
      expect(tableOf(await j.cmText()), 'typed past the padding').toEqual([
        '+------------------+---------+',
        '| Fruit            | Notes   |',
        '+==================+=========+',
        '| Apples and plums | - red   |',
        '|                  | - green |',
        '+------------------+---------+',
        '| Pears            | soft    |',
        '+------------------+---------+',
      ]);
      const notice = j.page.getByText('Tracked as a replacement of the whole table');
      if (tracking) await expect(notice, 'the first key says what was written').toBeVisible();
      await j.shot(`grid-table-typed-${mode}`);
      // The last one in the text: with Track Changes on, the old table is in the marker above.
      const after = async (needle: string) =>
        j.place((await j.cmText()).lastIndexOf(needle) + needle.length);
      await after('| Pe');
      await j.press('Enter');
      await j.type('x');
      const lines = tableOf(await j.cmText());
      expect(
        lines.every((line) => line.length === lines[0]!.length),
        lines.join('\n'),
      ).toBe(true);
      expect(lines.join('\n')).toContain('| Pe               | soft    |');
      expect(lines.join('\n')).toContain('| xars             |         |');
      await after('| soft');
      await j.press('Backspace', 'Backspace');
      expect(tableOf(await j.cmText()).join('\n')).toContain('| so      |');
      const caret = await j.caret();
      expect(caret.lineText.slice(0, caret.column), 'the caret, after the text left').toMatch(
        /\| so$/,
      );
      await j.shot(`grid-table-return-${mode}`);
    });

    test(`a selection from the text into a cell, deleted, ${mode}`, async ({ start }) => {
      const j = await start({ doc: DOC, file: 'fruit.qmd', tracking, view: 'redlines' });
      // From the middle of the paragraph above into the first cell: the text goes, the cell's
      // letters it took are emptied, and the grid stays. Nothing is refused or asked.
      const from = await j.offsetAfter('Be');
      await j.place(from, await j.offsetAfter('| Fr'));
      await j.press('Delete');
      await expect(j.page.getByText("can't", { exact: false }), 'no refusal').toHaveCount(0);
      const text = await j.cmText();
      expect(tableOf(text)).toEqual(
        TABLE.map((line) => line.replace('| Fruit   |', '| uit     |')),
      );
      expect(text.replace(/<!--[^]*?-->/g, '')).toContain(`Be\n\n${TABLE[0]}`);
      await j.shot(`grid-table-across-${mode}`);
    });

    test(`Backspace under the table, and Return at its end, ${mode}`, async ({ start }) => {
      const j = await start({ doc: DOC, file: 'fruit.qmd', tracking, view: 'redlines' });
      // Backspace at the start of the paragraph under the table joins nothing to the table: the
      // caret goes to the table's end, where typed text is a paragraph of its own.
      await j.caretBefore('After.');
      await j.press('Backspace');
      await j.type('x');
      await j.caretAfter(TABLE.join('\n'));
      await j.press('Enter');
      await j.type('Plums too.');
      const text = await j.cmText();
      expect(tableOf(text), 'the table as it was').toEqual(TABLE);
      const plain = text.replace(/<!--[^]*?-->/g, '').replace(/\n{2,}/g, '\n\n');
      expect(plain).toContain(`${TABLE.at(-1)}\n\nPlums too.\n\nx\n\nAfter.`);
      await j.shot(`grid-table-beside-${mode}`);
    });
  }
});
