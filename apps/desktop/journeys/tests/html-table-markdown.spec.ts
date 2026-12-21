// An HTML table whose cells hold Markdown between blank lines (#1902), GitHub's way to put a list in
// a cell: drawn as one table, the list in its cell, with no closing tags left as text; a double-click
// opens its whole source, and a click away draws it again.

import { expect, test } from '../src/journey.ts';

const DOC = [
  'Fruit and what to say of it:',
  '',
  '<table>',
  '<tr><th>Fruit</th><th>Notes</th></tr>',
  '<tr><td>Apples</td><td>',
  '',
  '- red',
  '- **green**',
  '',
  '</td></tr>',
  '<tr><td>Plums</td><td>Small and sweet.</td></tr>',
  '</table>',
  '',
  'The end.',
  '',
].join('\n');

test.describe('an HTML table with Markdown in a cell @blocks', () => {
  test('is drawn as one table, and its source opens whole', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'fruit.md', tracking: false, view: 'clean' });
    await j.caretAfter('The end.');
    const block = j.page.locator('.rl-html-block');
    await expect(block).toHaveCount(1);
    await expect(block.locator('td li')).toHaveCount(2);
    const content = j.page.locator('.cm-content');
    await expect(content).not.toContainText('</td>');
    await expect(content).not.toContainText('</table>');
    await j.baseline('html-table-markdown');

    await block.dblclick();
    await expect(block).toHaveCount(0);
    await expect(content).toContainText('- red');
    await expect(content).toContainText('</table>');
    await j.shotWithCaret('html-table-markdown-source');
    await j.caretAfter('The end.');
    await expect(j.page.locator('.rl-html-block')).toHaveCount(1);
  });

  test('beside a Markdown table: drawn as a browser draws an HTML table', async ({ start }) => {
    const pipe = [
      '| Fruit | Notes |',
      '| --- | --- |',
      '| Apples | red, **green** |',
      '| Plums | Small and sweet. |',
      '',
    ].join('\n');
    const doc = DOC.replace('The end.', `The same as a Markdown table:\n\n${pipe}\nThe end.`);
    const j = await start({ doc, file: 'fruit.md', tracking: false, view: 'clean' });
    await j.caretAfter('The end.');
    await expect(j.page.locator('.rl-html-block')).toHaveCount(1);
    await expect(j.page.locator('.rl-tbl')).toHaveCount(1);
    await j.baseline('html-table-beside-pipe');
  });
});
