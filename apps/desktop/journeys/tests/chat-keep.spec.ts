// Keep in Document (#1592): an answer in the Chat tab, or the whole exchange, is written as an
// ordinary comment thread on the passage it was about, after the person says yes, and says plainly
// that a kept chat goes wherever the file goes.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# The plan',
  '',
  'The importer ships in April, after the security review.',
  '',
  'The tests run in CI on every pull request.',
  '',
].join('\n');

/** Asks `question` about `text`, waits for the answer, and closes the bubble. */
async function askAbout(j: Journey, text: string, question: string): Promise<void> {
  const bubble = j.page.locator('.rl-qa');
  await j.page.locator('.cm-content').getByText(text).click({ clickCount: 3 });
  await j.press('Alt+Meta+a');
  await expect(bubble).toBeVisible();
  await j.page.locator('.rl-qa textarea').fill(question);
  await j.press('Enter');
  const allow = bubble.getByRole('button', { name: 'Just This Document' });
  if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
  await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
  await bubble.getByRole('button', { name: 'Close' }).click();
  await expect(bubble).toBeHidden();
}

for (const scheme of ['light', 'dark'] as const) {
  test(`asks, and keeps an answer as a comment on its passage (${scheme})`, async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean', scheme });
    await j.press('Control+Meta+s');
    await askAbout(j, 'The importer ships in April', 'When does the importer ship?');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    await j.page.locator('.rl-chat-row-main').first().click();
    const answer = j.page.locator('.rl-chat-theirs').first();
    await answer.hover();
    await j.page.getByRole('button', { name: 'Keep in Document' }).click();
    const card = j.page.locator('.rl-chat-keep');
    await expect(card).toBeVisible();
    await expect(card).toContainText('On “The importer ships in April');
    await expect(card).toContainText('goes wherever the file goes');
    // Nothing is written until the person says so.
    expect(await j.text()).not.toContain('<!--cmt');
    // Nothing is cut off at the side of the column.
    const box = await card.boundingBox();
    const column = await j.page.locator('.rl-chat').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(column!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(column!.x + column!.width);
    await j.shot(`chat-keep-card-${scheme}`);

    await j.page.getByRole('button', { name: 'Keep This Answer' }).click();
    await expect(card).toBeHidden();
    const text = await j.text();
    expect(text).toContain('<!--cmt');
    expect(text).toContain('When does the importer ship?');
    await j.shot(`chat-kept-${scheme}`);
  });
}

test('a keep that can’t stand on its passage goes at the top, and Escape asks nothing (light)', async ({
  start,
}) => {
  const j = await start({ doc: DOC, tracking: false, view: 'clean', scheme: 'light' });
  await j.press('Control+Meta+s');
  await j.page.getByRole('tab', { name: 'Chat' }).click();
  await j.page
    .getByRole('button', { name: 'New Chat' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await j.page.locator('.rl-chat-field').fill('What does this document say?');
  await j.page.locator('.rl-chat-field').press('Enter');
  await expect(j.page.locator('.rl-chat-theirs')).toContainText('scripted answer', {
    timeout: 6000,
  });
  await j.page.locator('.rl-chat-theirs').first().hover();
  await j.page.getByRole('button', { name: 'Keep in Document' }).click();
  await expect(j.page.locator('.rl-chat-keep')).toContainText('At the top of the document');
  await j.press('Escape');
  await expect(j.page.locator('.rl-chat-keep')).toBeHidden();
  expect(await j.text()).not.toContain('<!--cmt');
  await j.page.locator('.rl-chat-theirs').first().hover();
  await j.page.getByRole('button', { name: 'Keep in Document' }).click();
  await j.page.getByRole('button', { name: 'Keep This Answer' }).click();
  const text = await j.text();
  expect(text.indexOf('<!--cmt')).toBeLessThan(text.indexOf('The importer'));
});
