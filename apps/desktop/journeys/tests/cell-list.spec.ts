// A list written as HTML in a table's cell (#1900), the only way a GitHub table holds a list: drawn as
// a list, its tags hidden; Return in an item starts the next, typed into as a person does, and Return
// in the empty last one ends the list; ↑ and ↓ go item by item, and Tab is the table's. Two items
// joined with Track Changes on are drawn joined, never as tags. In a Quarto file a note says that
// Quarto drops it.

import { expect, test } from '../src/journey.ts';

const TABLE = [
  'Fruit and what to say of it:',
  '',
  '| Fruit | Notes |',
  '| --- | --- |',
  '| Apples | <ul><li>red</li><li>green</li></ul> |',
  '| Plums | Sizes: <ol><li>small</li><li>large</li></ol> and more |',
  '',
  'The end.',
  '',
].join('\n');

test.describe('a list in a table cell @tables', () => {
  test('is drawn as a list, and Return starts its next item', async ({ start }) => {
    const j = await start({ doc: TABLE, file: 'fruit.md', tracking: false, view: 'clean' });
    await j.caretAfter('The end.');
    const content = j.page.locator('.cm-content');
    await expect(content.locator('.rl-tli-marker')).toHaveCount(4);
    await expect(content).not.toContainText('<li>');
    await j.baseline('cell-list');

    await j.caretAfter('green');
    await j.press('Enter');
    await j.type('yellow');
    expect(await j.text()).toContain('<ul><li>red</li><li>green</li><li>yellow</li></ul>');
    await expect(content.locator('.rl-tli-marker')).toHaveCount(5);
    // Return twice ends the list, where it was.
    await j.press('Enter', 'Enter');
    expect(await j.text()).toContain('<li>yellow</li></ul> |');
    await j.shotWithCaret('cell-list-typed');
  });

  test('↑ and ↓ go item by item, then to the row; Tab goes to the next cell', async ({ start }) => {
    const j = await start({ doc: TABLE, file: 'fruit.md', tracking: false, view: 'clean' });
    const text = await j.text();
    const within = (needle: string) => {
      const at = text.indexOf(needle);
      return (pos: number) => pos >= at && pos <= at + needle.length;
    };
    await j.caretAfter('red');
    await j.press('ArrowDown');
    expect(within('green')((await j.caret()).head)).toBe(true);
    await j.press('ArrowDown');
    expect(within('Sizes: <ol><li>small')((await j.caret()).head)).toBe(true);
    await j.press('ArrowUp');
    expect(within('green')((await j.caret()).head)).toBe(true);
    await j.press('ArrowUp');
    expect(within('red')((await j.caret()).head)).toBe(true);
    // Tab is the table's: to the next cell, never an item's indent.
    await j.press('Tab');
    expect(within('Plums')((await j.caret()).head)).toBe(true);
    expect(await j.text()).toBe(text);
  });

  for (const view of ['redlines', 'simple'] as const) {
    test(`two items joined with Track Changes on are drawn joined, in ${view}`, async ({
      start,
    }) => {
      const j = await start({ doc: TABLE, file: 'fruit.md', tracking: true, view });
      await j.caretBefore('green');
      await j.press('Backspace');
      expect(await j.text()).toMatch(/red<!--del \w+ <\/li><li>-->green/);
      const content = j.page.locator('.cm-content');
      await expect(content).not.toContainText('</li>');
      await expect(content.locator('.rl-tli-marker')).toHaveCount(3);
      await j.caretAfter('The end.');
      await j.baseline(`cell-list-joined-${view}`);
    });
  }

  test('says in a Quarto file that Quarto drops it', async ({ start }) => {
    const j = await start({ doc: TABLE, file: 'fruit.qmd', tracking: false, view: 'clean' });
    await j.caretAfter('The end.');
    await expect(j.page.locator('.rl-tli-note')).toHaveCount(2);
    await j.baseline('cell-list-quarto');
  });
});
