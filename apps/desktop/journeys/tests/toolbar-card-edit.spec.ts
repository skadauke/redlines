// Your own comment and replies in the review card that a right-click or ⇧⌘P stacks above the
// toolbar (#1465): a ⋯ on each of yours (Edit in place, Delete), "(edited)" after an edited text,
// and the toolbar's arrow keys reach the ⋯ as they reach the card's other buttons.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'The importer ships <!--cmt c2dk-->in April<!--/c2dk--> with the new parser.',
  '',
  'A second paragraph of text.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: ada',
  '    at: 2026-11-20T09:41Z',
  '    edited: 2026-11-20T10:02Z',
  '    replies:',
  '      - id: r5tw',
  '        by: bo',
  '        at: 2026-11-20T09:50Z',
  '        text: |-',
  '          May is safer.',
  '      - id: r6tw',
  '        by: ada',
  '        at: 2026-11-20T09:55Z',
  '        text: |-',
  '          Then May it is.',
  '    text: |-',
  '      Which month do we ship?',
  '-->',
  '',
].join('\n');

const bubble = (j: Journey) => j.page.locator('.rl-toolbar .rl-toolbar-bubble');

test.describe('your own comment in the toolbar’s card @views', () => {
  test('has a ⋯ on yours, says edited, edits in place and deletes', async ({ start }) => {
    const j = await start({ doc: DOC, view: 'redlines' });
    await j.click('April', { button: 'right' });
    await expect(bubble(j)).toContainText('Which month do we ship?');
    // "(edited)" after the comment's text; a ⋯ on the comment and on Ada's reply, not on Bo's.
    await expect(bubble(j).locator('.rl-bubble-text .rl-note-edited')).toHaveText('(edited)');
    await expect(bubble(j).locator('.rl-bubble-more')).toHaveCount(2);
    await j.shot('card-own-comment');

    // The arrow keys reach the comment's ⋯ along the actions row.
    await bubble(j).getByRole('button', { name: 'Resolve' }).focus();
    await j.press('ArrowRight');
    await j.press('ArrowRight');
    await expect(bubble(j).locator('.rl-bubble-actions .rl-bubble-more')).toBeFocused();

    // Each reply's dot is its author's color: Bo's is not Ada's.
    const dots = await bubble(j)
      .locator('.rl-bubble-head .rl-dot')
      .evaluateAll((all) => all.map((dot) => getComputedStyle(dot).backgroundColor));
    expect(dots[1], 'Bo’s dot').not.toBe(dots[0]);
    expect(dots[2], 'Ada’s reply').toBe(dots[0]);

    // Its menu, above it inside the card; Escape puts the menu away, with the keyboard back on
    // the ⋯, and the card stays.
    const more = bubble(j).locator('.rl-bubble-actions .rl-bubble-more');
    await j.press('Enter');
    const menu = bubble(j).locator('.rl-bubble-actions .rl-note-menu');
    await expect(menu).toBeVisible();
    await j.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    await expect(bubble(j)).toBeVisible();

    // The question before a thread others replied to is deleted: Escape takes it away, not the card.
    await more.click();
    await menu.getByRole('menuitem', { name: 'Delete' }).click();
    const question = bubble(j).locator('.rl-note-question');
    await expect(question).toContainText('Delete this comment and its 2 replies?');
    await j.shot('card-own-comment-question');
    await j.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(bubble(j)).toBeVisible();
    await expect(more).toBeFocused();
    expect(await j.text()).toContain('Which month do we ship?');

    await more.click();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText(['Edit', 'Delete']);
    await j.shot('card-own-comment-menu');

    // Edit in place: the text in a box with Save; ⌘↩ saves, and the card goes.
    await menu.getByRole('menuitem', { name: 'Edit' }).click();
    const box = bubble(j).locator('textarea');
    await expect(box).toHaveValue('Which month do we ship?');
    await expect(bubble(j).getByRole('button', { name: 'Save' })).toBeVisible();
    await j.shot('card-own-comment-edit');
    await box.fill('Which month do we ship, April or May?');
    await box.press('Meta+Enter');
    await expect.poll(() => j.text()).toContain('Which month do we ship, April or May?');
    await j.shot('card-own-comment-saved');
    await expect(bubble(j)).toBeHidden();

    // Delete your reply from the card.
    await j.click('April', { button: 'right' });
    await bubble(j).locator('.rl-bubble-reply .rl-bubble-more').click();
    await bubble(j)
      .locator('.rl-bubble-reply .rl-note-menu')
      .getByRole('menuitem', { name: 'Delete' })
      .click();
    expect(await j.text()).not.toContain('Then May it is.');
    expect(await j.text()).toContain('May is safer.');
  });
});
