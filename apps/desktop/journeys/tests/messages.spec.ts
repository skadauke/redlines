// Where a message shows (#1556): a refusal or a warning at the top center, under the title bar and
// over the page, and news or a question in the lower right. None takes the focus, and a warning
// stays until it is read. The kinds, the places and the table of every message are in
// docs/design.md §5.15, and `messages.node.test.ts` holds the sources to them.

import { expect, test } from '../src/journey.ts';

const ASKING = [
  'The cat sat on the mat, and the cat slept.',
  '',
  '<!-- redlines',
  'version: 1',
  'tracking: everyone',
  '-->',
  '',
].join('\n');

const TOP = '.rl-notifications-top .rl-notification';
const CORNER = '.rl-notifications:not(.rl-notifications-top) .rl-notification';

test.describe('where a message shows @views', () => {
  test('a refusal is at the top center, a file’s own setting in the lower right', async ({
    start,
  }) => {
    const j = await start({ doc: ASKING, file: 'asking.md' });
    const top = j.page.locator(TOP);
    const corner = j.page.locator(CORNER);
    // The file asks everyone to track changes: news, in the corner, with nothing at the top.
    await expect(corner).toHaveCount(1);
    await expect(corner.first()).toContainText('asks everyone to track');
    await expect(top).toHaveCount(0);

    // Beside it, news that offers Undo: Replace All's, also in the corner.
    await j.caretAtStart();
    await j.press('ControlOrMeta+f');
    await expect(j.page.locator('.rl-find-bar')).toBeVisible();
    await j.type('cat');
    await j.press('Tab');
    await j.type('dog');
    await j.page.getByRole('button', { name: 'Replace All' }).click();
    await j.page.keyboard.press('Escape');
    await expect(corner).toHaveCount(2);
    await j.caretAtEnd();

    // A name no file can have is refused, at the top center, and the keyboard stays in the text.
    await j.page.locator('.rl-title-name').dblclick();
    await j.page.locator('.rl-title-field').fill('a/b.md');
    await j.page.keyboard.press('Enter');
    await expect(top).toHaveCount(1);
    await expect(top.first()).toContainText('isn’t a name a file can have');
    // The document says one thing at a time: the refusal took the place of its news.
    await expect(corner).toHaveCount(1);
    await expect(corner.first()).toContainText('Replaced 2 matches');
    expect(
      await j.page.evaluate(() => !!document.activeElement?.closest('.rl-notifications')),
    ).toBe(false);

    // Under the title bar, over the page, in the middle of the window.
    const [card, bar, win] = await Promise.all([
      top.first().boundingBox(),
      j.page.locator('.rl-titlebar').boundingBox(),
      Promise.resolve(j.page.viewportSize()),
    ]);
    expect(card!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
    expect(Math.abs(card!.x + card!.width / 2 - win!.width / 2)).toBeLessThan(40);
    // It stays: longer than the passing words' time, until its cross takes it away.
    await j.page.waitForTimeout(3500);
    await expect(top).toHaveCount(1);
    await j.shot('messages-refusal-top-news-corner');
    await top.first().getByRole('button', { name: 'Dismiss' }).click();
    await expect(top).toHaveCount(0);
    await expect(corner).toHaveCount(1);
  });

  test('passing words are below a warning that stays, and give the line back', async ({
    start,
  }) => {
    const j = await start({ doc: ASKING, file: 'asking.md' });
    await j.caretAtEnd();
    await j.page.locator('.rl-title-name').dblclick();
    await j.page.locator('.rl-title-field').fill('a/b.md');
    await j.page.keyboard.press('Enter');
    const top = j.page.locator(TOP);
    await expect(top).toHaveCount(1);
    // A passing word (a refusal of a key) under it, not over it.
    await j.caretAfter('cat');
    await j.press('Meta+]');
    const notice = j.page.locator('.rl-notice:not([hidden])');
    await expect(notice).toBeVisible();
    const [cardBox, noticeBox] = await Promise.all([
      top.first().boundingBox(),
      notice.boundingBox(),
    ]);
    expect(noticeBox!.y).toBeGreaterThanOrEqual(cardBox!.y + cardBox!.height);
    await j.shot('messages-passing-below-warning');
    await expect(notice).toBeHidden({ timeout: 6000 });
    await expect(top).toHaveCount(1);
  });

  test('one of each kind on the sheet: refusal and warning on top, question and news in the corner', async ({
    start,
  }) => {
    const j = await start({});
    const lines: string[] = [];
    j.page.on('console', (message) => {
      if (message.text().startsWith('SHEET-CHECK')) lines.push(message.text());
    });
    await j.page.goto('/?sheet-check');
    await expect
      .poll(() => lines.some((line) => line.includes('done')), { timeout: 20_000 })
      .toBe(true);
    const kinds = (selector: string) =>
      j.page
        .locator(selector)
        .evaluateAll((cards) => cards.map((c) => (c as HTMLElement).dataset['kind']));
    expect(await kinds(TOP)).toEqual(['warning', 'refusal']);
    expect(await kinds(CORNER)).toEqual(['news', 'ask', 'ask']);
    await j.shot('messages-one-of-each-kind');
  });
});
