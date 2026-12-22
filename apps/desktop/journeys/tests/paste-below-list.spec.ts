// Items pasted a blank line below a list, with Track Changes on, join it as one list: the file is
// the list's replacement, not an insertion whose opener would part the items from the list (#2215).

import { expect, test } from '../src/journey.ts';

const DOC = ['- one', '- two', '', '', '', 'After the list.', ''].join('\n');

test.describe('items pasted below a list, Track Changes on', () => {
  test('they join the list', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true });
    await j.caretAfter('- two\n\n');
    await j.paste('- pqa\n- pqb');
    await j.settle();
    const file = await j.text();
    expect(file).toContain('<!--sub ');
    expect(file).not.toMatch(/\n<!--ins [a-z0-9]{4}-->\n/);
    await expect(j.page.locator('.cm-content')).toContainText('pqb');
    await j.baseline('paste-below-list');
  });
});
