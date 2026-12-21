// A comment in a row or a column deleted with Track Changes on (format §3.7, rule 4; #1475): it
// stays with the deletion until the deletion is decided. The ghost row, or the ghost cell, draws the
// commented words struck in the comment's tint, without markers, and the note stays in the rail
// beside it; rejecting the deletion gives the row back with the comment on its words.

import { expect, test, type Journey } from '../src/journey.ts';

const TABLE = [
  '| Item  | Count | Where   |',
  '| ----- | ----- | ------- |',
  '| Oil   | 12    | Shed    |',
  '| <!--cmt c3fm-->Wicks<!--/c3fm--> | <!--cmt d4gn-->40<!--/d4gn--> | Cabinet |',
  '| Glass | 3     | Shed    |',
].join('\n');
const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c3fm:',
  '    by: bo',
  '    at: 2026-11-27T10:02Z',
  '    quote: |-',
  '      Wicks',
  '    text: |-',
  '      Are these the long ones?',
  '  d4gn:',
  '    by: bo',
  '    at: 2026-11-27T10:03Z',
  '    quote: |-',
  '      40',
  '    text: |-',
  '      Forty seems a lot.',
  '-->',
].join('\n');
const DOC = `Supplies.\n\n${TABLE}\n\nThe sea keeps no ledger.\n\n${LEDGER}\n`;

/** The row or column's deletion line, as the file has it. */
const deletionLine = async (j: Journey) =>
  (await j.text()).split('\n').find((line) => line.startsWith('<!--del ')) ?? '';

/** Whether the rail shows notes: at a large text size the window leaves it no room, and they are
 * compact, shown from their marks. */
const railShown = (j: Journey) =>
  j.page.evaluate(() => !document.querySelector('.rl-note.rl-note-compact'));

/** How far apart the tops of the note and of `selector`'s first element are, in pixels. */
const noteBeside = (j: Journey, id: string, selector: string) =>
  j.page.evaluate(
    ([id, selector]) => {
      const note = document.querySelector<HTMLElement>(`.rl-note[data-note="${id}"]`);
      const there = document.querySelector<HTMLElement>(selector);
      if (!note || !there) return null;
      return Math.abs(note.getBoundingClientRect().top - there.getBoundingClientRect().top);
    },
    [id, selector] as const,
  );

test.describe('A comment kept in a deleted row or column @tables', () => {
  test('the ghost row draws it in its tint, its note beside it, and rejecting gives it back', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.settle();
    const before = await j.text();
    // The row of Wicks, from its handle.
    await j.hover('Cabinet');
    const grip = j.page.locator('.rl-grip').first();
    await expect(grip).toBeVisible();
    await grip.click();
    await expect(j.page.locator('.rl-sel')).toHaveCount(3);
    await j.press('Delete');
    await j.caretAfter('ledger');
    await j.settle();
    expect(await deletionLine(j), 'the comments stay in the deletion').toMatch(
      /^<!--del \w+ row=2 \\\| <!-\\-cmt c3fm-\\->Wicks<!-\\-\/c3fm-\\-> \\\| <!-\\-cmt d4gn-\\->40<!-\\-\/d4gn-\\-> \\\| Cabinet \\\|-->$/,
    );
    const ghost = j.page.locator('.rl-trow.rl-ghost');
    await expect(ghost.locator('.rl-tc')).toHaveText(['Wicks', '40', 'Cabinet']);
    await expect(ghost.locator('.rl-cmt .rl-del'), 'the commented words, tinted').toHaveText([
      'Wicks',
      '40',
    ]);
    if (await railShown(j)) {
      await expect(j.page.locator('.rl-note[data-note="c3fm"]')).toBeVisible();
      const apart = await noteBeside(j, 'c3fm', '.rl-trow.rl-ghost');
      expect(apart, 'the note is beside the ghost row').not.toBeNull();
      expect(apart ?? Infinity).toBeLessThan(60);
    }
    await j.baseline('row-keeps-comment');
    // Undo, as rejecting does, gives the file back as it was.
    await j.press('Meta+z');
    await j.settle();
    expect(await j.text()).toBe(before);
  });

  test('a ghost cell of a deleted column draws it the same way', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.settle();
    await j.hover('12');
    const grip = j.page.locator('.rl-col-grip').first();
    await expect(grip).toBeVisible();
    await grip.click();
    await expect(j.page.locator('.rl-sel')).toHaveCount(4);
    await j.press('Delete');
    await j.caretAfter('ledger');
    await j.settle();
    expect(await deletionLine(j)).toMatch(/^<!--del \w+ col=2 .*<!-\\-cmt d4gn-\\->40<!-\\-\/d4gn/);
    await expect(j.page.locator('.rl-ghost-col .rl-cmt .rl-del')).toHaveText(['40']);
    if (await railShown(j)) {
      await expect(j.page.locator('.rl-note[data-note="d4gn"]')).toBeVisible();
    }
    await j.shot('column-keeps-comment');
  });
});
