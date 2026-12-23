// Plain shows the file's text, and nothing of the review layer (#2336): no card, badge, dot or
// line to the text is drawn there, also when Plain is chosen with a card selected, a badge open or
// Ask's bubble open, at a wide and a narrow window. Back in Redlines they come back.

import { expect, test, type Journey } from '../src/journey.ts';

// Mark ids have no vowels, `y`, `l`, `0` or `1` (format §2.3).
const CROWD = ['c2dk', 'c3fm', 'c4gp', 'c5hq', 'c6jr', 'c7kt'];
const LONE = 'c9nx';

const DOC = [
  '# The harbor log',
  '',
  `The keeper writes ${CROWD.map((id, i) => `<!--cmt ${id}-->word${i}<!--/${id}-->`).join(' ')} in the log every evening, and nobody else reads it.`,
  '',
  'The lamp is lit at dusk, and the wick is trimmed before it.',
  '',
  `The office keeps the <!--cmt ${LONE}-->spare wicks<!--/${LONE}--> in a tin box.`,
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'comments:',
  ...[...CROWD, LONE].flatMap((id, i) => [
    `  ${id}:`,
    `    by: ${i % 2 ? 'ada' : 'bo'}`,
    '    at: 2026-11-27T09:41Z',
    '    text: |-',
    `      Comment ${i}: which one is meant here?`,
  ]),
  '-->',
  '',
].join('\n');

/** What of the review layer is drawn and seen: cards, badges, dots and the lines to the text. */
async function reviewDrawn(j: Journey): Promise<string[]> {
  return j.page.evaluate(() => {
    const seen = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        box.width > 0 &&
        box.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        !el.closest('[hidden]')
      );
    };
    const found: string[] = [];
    for (const name of ['rl-note', 'rl-note-dot', 'rl-badge', 'rl-link', 'rl-badge-panel']) {
      const count = [...document.querySelectorAll(`.${name}`)].filter(seen).length;
      if (count) found.push(`${count} .${name}`);
    }
    return found;
  });
}

async function chooseView(j: Journey, label: string): Promise<void> {
  await j.page.getByRole('button', { name: 'View', exact: true }).hover();
  const item = j.page
    .locator('.rl-menu-item')
    .filter({ visible: true })
    .filter({ hasText: new RegExp(`^${label}`) });
  await item.click();
  await j.settle();
}

for (const width of [1400, 820]) {
  test.describe(`Plain at ${width} px @views`, () => {
    test('a selected card: nothing of the review is drawn in Plain, and it comes back', async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      await j.page.setViewportSize({ width, height: 900 });
      await j.settle();
      await j.page.locator('.cm-content').getByText('spare wicks').click();
      await j.settle();
      expect((await reviewDrawn(j)).length, 'Redlines draws the review').toBeGreaterThan(0);
      await j.shot(`plain-review-${width}-redlines`);
      await chooseView(j, 'Plain');
      expect(await reviewDrawn(j), 'nothing of the review in Plain').toEqual([]);
      await j.shot(`plain-review-${width}-plain`);
      await chooseView(j, 'Redlines');
      expect((await reviewDrawn(j)).length, 'back in Redlines').toBeGreaterThan(0);
    });

    test('a badge open, or the crowd’s card shown: nothing in Plain', async ({ start }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      await j.page.setViewportSize({ width, height: 900 });
      await j.settle();
      const badge = j.page.locator('.rl-badge').first();
      const dot = j.page.locator('.rl-note-dot').first();
      if (await badge.isVisible()) await badge.click();
      else await dot.click();
      await j.settle();
      await j.shot(`plain-review-${width}-open`);
      await chooseView(j, 'Plain');
      expect(await reviewDrawn(j), 'nothing of the review in Plain').toEqual([]);
      await j.shot(`plain-review-${width}-open-plain`);
    });

    test('Ask’s bubble open: nothing of the review in Plain', async ({ start }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      await j.page.setViewportSize({ width, height: 900 });
      await j.settle();
      await j.page.getByText('The lamp is lit at dusk').click({ clickCount: 3 });
      await j.press('Alt+Meta+k');
      await expect(j.page.locator('.rl-qa')).toBeVisible();
      await j.shot(`plain-review-${width}-ask`);
      await chooseView(j, 'Plain');
      expect(await reviewDrawn(j), 'nothing of the review in Plain').toEqual([]);
      await j.shot(`plain-review-${width}-ask-plain`);
      await chooseView(j, 'Clean');
      expect(await reviewDrawn(j), 'nor in Clean').toEqual([]);
      await chooseView(j, 'Redlines');
      expect((await reviewDrawn(j)).length, 'back in Redlines').toBeGreaterThan(0);
    });
  });
}
