// A comment over list items is one band per line, with no boxes at the markers (#1570): the
// comment's own tint and the darker one of its selected note began at each line's start and were
// drawn as two boxes over the indent of each nested item, beside the bands of text.

import { expect, test } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    quote: |-',
  '      Connection worked!',
  '    text: |-',
  '      Is this the default?',
  '-->',
].join('\n');

/** A comment that starts at the end of an item's line and covers the nested items after it. */
const DOC = `A paragraph before the list.\n\n- OpenClaw<!--cmt c2dk-->\n  - Connection worked!\n  - We should of course now be able to ask OpenClaw as well, and the onboarding should ask if it should be the default.\n  - Third item<!--/c2dk-->\n  - When it is available it must be an option.\n\n${LEDGER}\n`;

/** The same comment over the items after its line at the same level. */
const SIBLINGS = `A paragraph before the list.\n\n- OpenClaw<!--cmt c2dk-->\n- Connection worked!\n- Third item<!--/c2dk-->\n- When it is available it must be an option.\n\n${LEDGER}\n`;

test.describe('a comment over list items @lists @review', () => {
  test('is one band per line, with no boxes at the markers', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    // A click in the commented text selects its note, which tints its anchor again.
    await j.click('Connection', { button: 'left' });
    await j.settle();
    const bands = await j.page
      .locator('.rl-cmt, .rl-anchor')
      .evaluateAll((all) => all.map((band) => band.textContent ?? ''));
    expect(bands.length, 'the comment is tinted').toBeGreaterThan(0);
    // Every band begins at its line's text: never with an indent or a marker.
    for (const band of bands) expect(band).not.toMatch(/^(?:\s|(?:[-*+]|\d+[.)])\s)/);
    // Each commented item has a band over its words.
    for (const words of ['Connection worked!', 'We should of course', 'Third item']) {
      expect(
        bands.some((band) => band.includes(words)),
        `a band over "${words}"`,
      ).toBe(true);
    }
    // And none lies left of the bullets: the tinted boxes are the text's alone.
    const outside = await j.page.evaluate(() => {
      const bullets = [...document.querySelectorAll<HTMLElement>('.cm-line')]
        .filter((line) => /Connection|We should|Third item/.test(line.textContent ?? ''))
        .map((line) => line.getBoundingClientRect().left);
      const left = Math.min(
        ...[...document.querySelectorAll('.rl-cmt, .rl-anchor')].flatMap((band) =>
          [...band.getClientRects()].map((box) => box.left),
        ),
      );
      return { left, lines: bullets };
    });
    // The leftmost tinted box starts well in from the line's own left edge (the indent and the
    // bullet are in between).
    expect(outside.left).toBeGreaterThan(Math.min(...outside.lines) + 20);
    await j.shot('list-tint', { clip: { x: 100, y: 60, width: 760, height: 330 } });
  });

  // Return at the end of the line whose end the comment starts at, over the items after it at the
  // same level: the new item stays outside the comment, and what is typed in it is not tinted
  // (#1570). Before, the new item was in the comment.
  for (const tracking of [false, true]) {
    test(`Return before it leaves the new item out of it, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: SIBLINGS, tracking, view: 'redlines' });
      await j.caretAfter('OpenClaw');
      await j.press('Enter');
      await j.type('Added');
      await j.settle();
      const bands = await j.page
        .locator('.rl-cmt, .rl-anchor')
        .evaluateAll((all) => all.map((band) => band.textContent ?? ''));
      expect(bands.length, 'the comment is still tinted').toBeGreaterThan(0);
      expect(bands.some((band) => band.includes('Added'))).toBe(false);
      expect(bands.some((band) => band.includes('Connection worked!'))).toBe(true);
      await j.shot(`return-before-${tracking ? 'tracked' : 'plain'}`, {
        clip: { x: 100, y: 60, width: 760, height: 360 },
      });
    });
  }

  // The same over items nested under the line (the Test Drive's shape): the opener goes to the
  // first nested item, and the new item and what is typed in it stay out of the comment (#1570).
  for (const tracking of [false, true]) {
    test(`Return before it, over nested items, leaves the new item out of it, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.caretAfter('OpenClaw');
      await j.press('Enter');
      await j.type('Added');
      await j.settle();
      const bands = await j.page
        .locator('.rl-cmt, .rl-anchor')
        .evaluateAll((all) => all.map((band) => band.textContent ?? ''));
      expect(bands.length, 'the comment is still tinted').toBeGreaterThan(0);
      expect(bands.some((band) => band.includes('Added'))).toBe(false);
      expect(bands.some((band) => band.includes('Connection worked!'))).toBe(true);
      await j.shot(`return-before-nested-${tracking ? 'tracked' : 'plain'}`, {
        clip: { x: 100, y: 60, width: 760, height: 360 },
      });
    });
  }

  // Nested items that are task items keep their boxes, in their places, when the opener goes to the
  // first of them (the review of #1783): the box stays in front of the opener.
  test('Return before it, over nested task items, keeps their boxes', async ({ start }) => {
    const tasks = DOC.replace('  - Connection worked!', '  - [ ] Connection worked!').replace(
      '  - Third item',
      '  - [x] Third item',
    );
    const j = await start({ doc: tasks, tracking: true, view: 'redlines' });
    const boxes = () => j.page.locator('.rl-task').count();
    const before = await boxes();
    expect(before).toBe(2);
    await j.caretAfter('OpenClaw');
    await j.press('Enter');
    await j.type('Added');
    await j.settle();
    expect(await boxes()).toBe(before);
    // The nested boxes stand at one column, as they did.
    const lefts = await j.page
      .locator('.rl-task')
      .evaluateAll((all) => all.map((box) => Math.round(box.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    await j.shot('return-before-nested-tasks', { clip: { x: 0, y: 0, width: 1200, height: 420 } });
  });
});
