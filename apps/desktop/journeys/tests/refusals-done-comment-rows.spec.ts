// What a refusal of a comment used to ask the person to do, done by the editor (#1601, step 4): a
// comment from one row into the next, while another person's move of rows is pending and no row that
// is not pending can hold its ends, is anchored inside one row.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '| <!--ins mvqz row--> Pears | 5 |',
  '| --- | --- |',
  '| Fruit | Count |',
  '| Apples | 3 |',
  '| Plums | 7 |',
  '',
  '<!--del mvkp row=3 \\| Pears \\| 5 \\|-->',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  mvqz: {by: bo, at: 2026-10-31T09:00Z, move: mvkp}',
  '  mvkp: {by: bo, at: 2026-10-31T09:00Z, move: mvqz}',
  '-->',
  '',
].join('\n');

test.describe('what a refusal of a comment asked for, done @review', () => {
  test('a comment from a moved header row into the next is made inside the header row', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.selectText('5 |\n| --- | --- |\n| Fru');
    await j.press('ControlOrMeta+Alt+m');
    const box = j.page.getByRole('textbox', { name: 'Comment' });
    await expect(box).toBeFocused();
    await j.type('Why here?', 'fast');
    await j.press('ControlOrMeta+Enter');
    await j.settle();
    await j.shot('comment-in-moved-row');
    const text = await j.text();
    expect(text).toMatch(/<!--cmt \w+-->Pears \| 5<!--\/\w+-->/);
  });
});
