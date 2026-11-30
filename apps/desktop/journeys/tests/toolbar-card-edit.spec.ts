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
/** The comment's ⋯, at the end of its own header row; each reply's is in its own. */
const commentMore = (j: Journey) =>
  bubble(j).locator('.rl-bubble > .rl-bubble-head .rl-bubble-more');

test.describe('your own comment in the toolbar’s card @views', () => {
  test('has a ⋯ on yours, says edited, edits in place and deletes', async ({ start }) => {
    const j = await start({ doc: DOC, view: 'redlines' });
    await j.click('April', { button: 'right' });
    await expect(bubble(j)).toContainText('Which month do we ship?');
    // "(edited)" after the comment's text; a ⋯ on the comment and on Ada's reply, not on Bo's.
    await expect(bubble(j).locator('.rl-bubble-text .rl-note-edited')).toHaveText('(edited)');
    await expect(bubble(j).locator('.rl-bubble-more')).toHaveCount(2);
    await j.shot('card-own-comment');

    // The arrow keys walk the card from the top: Home reaches the comment's ⋯, at the end of its
    // own header row (#1577), and Resolve and Reply, the last row, are walked along with ← and →.
    await bubble(j).getByRole('button', { name: 'Resolve' }).focus();
    await j.press('Home');
    await expect(commentMore(j)).toBeFocused();
    await bubble(j).getByRole('button', { name: 'Resolve' }).focus();
    await j.press('ArrowRight');
    await expect(bubble(j).getByRole('button', { name: 'Reply' })).toBeFocused();
    await commentMore(j).focus();

    // Each reply's dot is its author's color: Bo's is not Ada's.
    const dots = await bubble(j)
      .locator('.rl-bubble-head .rl-dot')
      .evaluateAll((all) => all.map((dot) => getComputedStyle(dot).backgroundColor));
    expect(dots[1], 'Bo’s dot').not.toBe(dots[0]);
    expect(dots[2], 'Ada’s reply').toBe(dots[0]);

    // Its menu, above it inside the card; Escape puts the menu away, with the keyboard back on
    // the ⋯, and the card stays.
    const more = commentMore(j);
    await j.press('Enter');
    const menu = bubble(j).locator('.rl-bubble > .rl-bubble-head .rl-note-menu');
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

  test('has each ⋯ at the right of the header of its own entry, a comment and a reply both yours (#1577)', async ({
    start,
  }) => {
    const both = [
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      'comments:',
      '  c2dk:',
      '    by: ada',
      '    at: 2026-11-27T09:41Z',
      '    replies:',
      '      - id: r6tw',
      '        by: ada',
      '        at: 2026-11-27T09:45Z',
      '        text: |-',
      '          And a reply of my own, to edit or delete.',
      '    text: |-',
      '      My own comment: edit it, then delete it.',
      '-->',
    ].join('\n');
    const j = await start({
      doc: `The <!--cmt c2dk-->importer<!--/c2dk--> ships in April.\n\n${both}\n`,
      view: 'redlines',
    });
    await j.click('importer', { button: 'right' });
    await expect(bubble(j)).toContainText('My own comment');
    // Each ⋯ is on its entry's header row: level with the row, its right edge at the row's.
    const heads = bubble(j).locator('.rl-bubble-head');
    await expect(heads).toHaveCount(2);
    for (const n of [0, 1]) {
      const head = (await heads.nth(n).boundingBox())!;
      const more = (await heads.nth(n).locator('.rl-bubble-more').boundingBox())!;
      expect(more.y, `entry ${n + 1}'s ⋯ is on its header row`).toBeGreaterThanOrEqual(head.y - 1);
      expect(more.y + more.height).toBeLessThanOrEqual(head.y + head.height + 1);
      expect(
        head.x + head.width - (more.x + more.width),
        `entry ${n + 1}'s ⋯ is at its right`,
      ).toBeLessThan(8);
    }
    // The card's last row is Resolve and Reply alone.
    await expect(bubble(j).locator('.rl-bubble-actions .rl-bubble-more')).toHaveCount(0);
    await j.shot('card-comment-and-reply-yours', {
      clip: (await j.page.locator('.rl-toolbar').boundingBox())!,
    });
  });

  test('keeps every ⋯ and time inside its header when the author’s name is long (#1577)', async ({
    start,
  }) => {
    const longName = 'Ada Augusta Byron King-Noel Countess of Lovelace the Enchantress of Number';
    const both = [
      '<!-- redlines',
      'version: 1',
      'people:',
      `  ada: {name: ${longName}}`,
      'comments:',
      '  c2dk:',
      '    by: ada',
      '    at: 2026-11-27T09:41Z',
      '    replies:',
      '      - id: r6tw',
      '        by: ada',
      '        at: 2026-11-27T09:45Z',
      '        text: |-',
      '          And a reply of my own, to edit or delete.',
      '    text: |-',
      '      My own comment: edit it, then delete it.',
      '-->',
    ].join('\n');
    const j = await start({
      doc: `The <!--cmt c2dk-->importer<!--/c2dk--> ships in April.\n\n${both}\n`,
      view: 'redlines',
    });
    await j.click('importer', { button: 'right' });
    await expect(bubble(j)).toContainText('My own comment');
    // The name gives way, with its ellipsis: the time and the ⋯ stay inside the header, which stays
    // inside the card, where nothing clips them.
    const card = (await bubble(j).locator('.rl-bubble').boundingBox())!;
    const heads = bubble(j).locator('.rl-bubble-head');
    await expect(heads).toHaveCount(2);
    for (const n of [0, 1]) {
      const head = (await heads.nth(n).boundingBox())!;
      const more = (await heads.nth(n).locator('.rl-bubble-more').boundingBox())!;
      const time = (await heads.nth(n).locator('.rl-bubble-time').boundingBox())!;
      const inside = (box: { x: number; width: number }) =>
        box.x + box.width <= head.x + head.width + 1;
      expect(inside(more), `entry ${n + 1}'s ⋯ is inside its header`).toBe(true);
      expect(inside(time), `entry ${n + 1}'s time is inside its header`).toBe(true);
      expect(more.x + more.width, `entry ${n + 1}'s ⋯ is inside the card`).toBeLessThanOrEqual(
        card.x + card.width,
      );
      const name = heads.nth(n).locator('.rl-bubble-name');
      expect(
        await name.evaluate((el) => el.scrollWidth > el.clientWidth),
        `entry ${n + 1}'s name is cut short with an ellipsis`,
      ).toBe(true);
    }
    // And the ⋯ works by mouse: its menu opens.
    await commentMore(j).click();
    await expect(
      bubble(j).locator('.rl-bubble > .rl-bubble-head .rl-note-menu').getByRole('menuitem'),
    ).toHaveText(['Edit', 'Delete']);
    await j.press('Escape');
    await j.shot('card-long-name', { clip: (await j.page.locator('.rl-toolbar').boundingBox())! });
  });
});
