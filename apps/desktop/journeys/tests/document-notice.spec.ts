// What the document says of itself is a notification in the lower-right corner, as the others are
// (#1325): a file that asks everyone to track changes says so there, not in a line over the title.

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

test('a file that asks everyone to track changes says so in a notification', async ({ start }) => {
  const j = await start({ doc: ASKING, file: 'asking.md' });
  const cards = j.page.locator('.rl-notification');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('this file asks everyone to track their changes');
  // Nothing is said over the title.
  await expect(j.page.locator('.rl-notice')).toBeHidden();

  // Beside another notification: Replace All's, which offers Undo.
  await j.caretAtStart();
  await j.press('ControlOrMeta+f');
  await expect(j.page.locator('.rl-find-bar')).toBeVisible();
  await j.type('cat');
  await j.press('Tab');
  await j.type('dog');
  await j.page.getByRole('button', { name: 'Replace All' }).click();
  await j.page.keyboard.press('Escape');
  await expect(cards).toHaveCount(2);
  await j.shot('document-notice-beside-another');

  // Its cross closes it, and it doesn't come back.
  await cards.filter({ hasText: 'asks everyone' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect(cards).toHaveCount(1);
  await j.caretAtEnd();
  await j.type(' More.');
  await expect(cards.filter({ hasText: 'asks everyone' })).toHaveCount(0);
});
