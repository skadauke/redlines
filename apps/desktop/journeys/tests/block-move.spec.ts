// Moving blocks (#516, #623): ⌥↑ and ⌥↓ move the paragraph, item or block the caret is in, and a drag
// of selected blocks shows a line between blocks, in the theme's red, where they will land.
// With Track Changes on a move is one suggestion; Undo puts it back.

import { expect, test } from '../src/journey.ts';

const DOC = [
  'First paragraph of the file.',
  '',
  'Second paragraph, the one that moves.',
  '',
  '- an item',
  '- another item',
  '',
  'Last paragraph.',
  '',
].join('\n');

const body = (text: string) => text.split('\n<!-- redlines')[0]!;
const order = (text: string, needles: string[]) =>
  needles
    .map((needle) => text.lastIndexOf(needle))
    .every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]!));

test.describe('moving blocks @blocks', () => {
  for (const tracking of [false, true]) {
    test(`⌥↓ and ⌥↑ move a paragraph, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.caretAfter('the one that');
      await j.press('Alt+ArrowDown');
      await j.settle();
      await j.shot(`move-down-${tracking ? 'tracked' : 'plain'}`);
      const down = await j.cmText();
      expect(order(down, ['First paragraph', 'an item', 'another item', 'Second paragraph'])).toBe(
        true,
      );
      // (With Track Changes on the old places keep their text, so the order is read off the plain file.)
      if (!tracking) {
        await j.press('Alt+ArrowUp');
        await j.press('Alt+ArrowUp');
        const up = await j.cmText();
        expect(order(up, ['Second paragraph', 'First paragraph'])).toBe(true);
      }
      await j.shot(`move-up-${tracking ? 'tracked' : 'plain'}`);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`a tracked move is drawn as one Moved block with a double underline, ${scheme} (#1201)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: true, view: 'redlines', scheme });
      await j.caretAfter('the one that');
      await j.press('Alt+ArrowDown');
      await j.settle();
      const moved = j.page.locator('.rl-ins.rl-moved').first();
      await expect(moved, 'the new place is drawn as a move').toContainText('Second paragraph');
      expect(
        await moved.evaluate((el) => getComputedStyle(el).textDecorationStyle),
        'a double underline, as a moved row has',
      ).toBe('double');
      await j.shot(`moved-block-${scheme}`);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`a drag of a selected paragraph shows the drop line and moves it, ${scheme}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: true, view: 'redlines', scheme });
      await j.selectText('Second paragraph, the one that moves.');
      const from = await j.pointOf('the one that');
      const to = await j.pointOf('Last paragraph.');
      const { page } = j;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 10, from.y + 30, { steps: 6 });
      await page.mouse.move(to.x, to.y - 10, { steps: 10 });
      await j.settle();
      const line = page.locator('.rl-drop-line');
      await expect(line, 'one drop line while dragging').toHaveCount(1);
      const box = (await line.boundingBox())!;
      const last = await j.pointOf('Last paragraph.');
      expect(Math.abs(box.y - last.y), 'the line is by the block it lands above').toBeLessThan(
        60 * j.options.textSize,
      );
      await j.shot(`drag-line-${scheme}`);
      await page.mouse.up();
      await j.settle();
      await expect(line).toHaveCount(0);
      const moved = body(await j.cmText());
      expect(
        order(moved, ['First paragraph', 'an item', 'Second paragraph', 'Last paragraph']),
      ).toBe(true);
      await j.shot(`drag-dropped-${scheme}`);
      await j.press('Meta+z');
      await j.settle();
      expect(order(body(await j.cmText()), ['First', 'Second paragraph', 'an item'])).toBe(true);
    });
  }

  // #1517: Bo typed " More." at the end of the copy of Ada's moved paragraph, beside the move's
  // insertion. Rejecting the move from its card takes the paragraph back with his text in it,
  // pending, where his text was left at the new place before, glued to the next paragraph.
  const EDGE = [
    '## Notes',
    '',
    '<!--del p9kt Two old words.\\n\\n-->',
    '',
    'Next paragraph.',
    '',
    '<!--ins jk7d-->',
    '',
    'Two old words.<!--/jk7d--><!--ins bbdp--> More.<!--/bbdp--><!--split zktk-->',
    '',
    'Last.',
    '',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    '  p9kt: {by: ada, at: 2026-10-31T09:00Z, group: s77m, move: jk7d}',
    '  jk7d: {by: ada, at: 2026-10-31T09:00Z, group: s77m, move: p9kt}',
    '  bbdp: {by: bo, at: 2026-10-31T09:00Z}',
    '  zktk: {by: ada, at: 2026-10-31T09:00Z, group: s77m}',
    '-->',
    '',
  ].join('\n');
  for (const scheme of ['light', 'dark'] as const) {
    test(`rejecting a move takes text typed at its copy's end back with the block, ${scheme} (#1517)`, async ({
      start,
    }) => {
      const j = await start({ doc: EDGE, tracking: true, view: 'redlines', scheme });
      await j.settle();
      await j.shot(`copy-edge-before-${scheme}`);
      await j.page.locator('.rl-ins.rl-moved').first().click();
      await j.settle();
      const card = j.page.locator('.rl-card', { hasText: 'Moved block' });
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Reject' }).click();
      await j.settle();
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`copy-edge-rejected-${scheme}`);
      const file = await j.text();
      expect(body(file), 'the paragraph at its old place, with Bo’s text pending').toContain(
        '## Notes\n\nTwo old words.<!--ins bbdp--> More.<!--/bbdp-->\n\nNext paragraph.',
      );
      expect(body(file), 'nothing left at the new place').toContain('Next paragraph.\n\nLast.');
    });
  }

  // Bo's move of a paragraph, pending; Ada makes a word of its copy bold. Her format change is a mark
  // of its own in the copy, as in a moved row, and rejecting Bo's move from its card takes the
  // paragraph back with the bold in it, pending (#1517). Before, it was a replacement of the whole
  // move (#1741), which kept the block at the new place until the replacement was rejected too.
  const BO_MOVED = [
    '## Notes',
    '',
    '<!--del p9kt Two old words.\\n\\n-->',
    '',
    'Next paragraph.',
    '',
    '<!--ins jk7d-->',
    '',
    'Two old words.<!--/jk7d--><!--split zktk-->',
    '',
    'Last.',
    '',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    '  p9kt: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: jk7d}',
    '  jk7d: {by: bo, at: 2026-10-31T09:00Z, group: s77m, move: p9kt}',
    '  zktk: {by: bo, at: 2026-10-31T09:00Z, group: s77m}',
    '-->',
    '',
  ].join('\n');

  for (const scheme of ['light', 'dark'] as const) {
    test(`a format change in a moved block's copy goes back with the block, ${scheme} (#1517)`, async ({
      start,
    }) => {
      const j = await start({ doc: BO_MOVED, tracking: true, view: 'redlines', scheme });
      await j.selectText('old', (await j.cmText()).indexOf('Next paragraph.'));
      await j.press('ControlOrMeta+b');
      await j.settle();
      // The caret out of the bold word, which shows its syntax while it is there.
      const last = await j.pointOf('Last.');
      await j.page.mouse.click(last.x, last.y);
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`copy-bold-${scheme}`);
      const file = body(await j.text());
      expect(file, 'the move as it was, at the old place').toMatch(/^## Notes\n\n<!--del p9kt /);
      expect(file, 'Ada’s format change in the copy').toMatch(
        /<!--ins jk7d-->\n\nTwo <!--fmt \w+ \+bold-->\*\*old\*\*<!--\/\w+--> words\.<!--\/jk7d-->/,
      );
      await j.page.locator('.rl-ins.rl-moved').first().click();
      await j.settle();
      const card = j.page.locator('.rl-card', { hasText: 'Moved block' });
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Reject' }).click();
      await j.settle();
      await j.page.mouse.move(5, 5);
      await j.settle();
      await j.shot(`copy-bold-rejected-${scheme}`);
      const back = body(await j.text());
      expect(back, 'the paragraph at its old place, with Ada’s bold pending').toMatch(
        /^## Notes\n\nTwo <!--fmt \w+ \+bold-->\*\*old\*\*<!--\/\w+--> words\.\n\nNext paragraph\.\n\nLast\./,
      );
    });
  }

  test('a click in selected blocks puts the caret there, and Escape lets a drag go', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.selectText('Second paragraph, the one that moves.');
    const at = await j.pointOf('the one that');
    await j.page.mouse.click(at.x, at.y);
    expect((await j.caret()).anchor).toBe((await j.caret()).head);
    await j.selectText('Second paragraph, the one that moves.');
    const to = await j.pointOf('Last paragraph.');
    await j.page.mouse.move(at.x, at.y);
    await j.page.mouse.down();
    await j.page.mouse.move(to.x, to.y - 10, { steps: 8 });
    await j.press('Escape');
    await j.page.mouse.up();
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    expect(order(body(await j.cmText()), ['First', 'Second paragraph', 'Last'])).toBe(true);
  });
});
