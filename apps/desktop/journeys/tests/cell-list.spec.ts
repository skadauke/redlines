// A list written as HTML in a table's cell (#1900), the only way a GitHub table holds a list: drawn as
// a list, its tags hidden; Return in an item starts the next, typed into as a person does, and Return
// in the empty last one ends the list. In a Quarto file a note says that Quarto drops it.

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

  test('says in a Quarto file that Quarto drops it', async ({ start }) => {
    const j = await start({ doc: TABLE, file: 'fruit.qmd', tracking: false, view: 'clean' });
    await j.caretAfter('The end.');
    await expect(j.page.locator('.rl-tli-note')).toHaveCount(2);
    await j.baseline('cell-list-quarto');
  });
});
