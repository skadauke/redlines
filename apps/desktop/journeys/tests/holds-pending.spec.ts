// #2325: Claude made a paragraph a heading after Bo's pending break, and the writer widened its
// edit to a replacement that holds Bo's two changes in its old text (format §3.12). Accepting it
// keeps Bo's words whatever is decided on Bo's changes, so its card says so, and Accept asks first:
// Cancel (the default) leaves everything as it was, and Accept accepts it. Claude's change has a
// note, so the rail has a note for it too.

import { expect, test } from '../src/journey.ts';

const OLD =
  'The lantern keeper trims the wicks each night<!-\\-ins t2nq-\\-> before the ships come in.<!-\\-split pgxz-\\->\\n\\nCotton wicks<!-\\-/t2nq-\\-> burn cleaner than rope, and the glass stays clear.';
const NEW =
  'The lantern keeper trims the wicks each night before the ships come in.\n\n## Cotton wicks burn cleaner than rope, and the glass stays clear.';
const DOC = [
  '# Harbor office',
  '',
  `<!--sub k3x9 ${OLD}-->`,
  '',
  `${NEW}<!--/k3x9-->`,
  '',
  'The log is kept in the drawer by the door.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada}',
  '  bo: {name: Bo Chen}',
  '  claude-ada: {name: Claude, agent: true, for: ada}',
  'marks:',
  '  k3x9: {by: claude-ada, at: 2026-12-21T09:30Z, note: Cotton wicks as a heading of its own.}',
  '  t2nq: {by: bo, at: 2026-12-21T09:20Z}',
  '  pgxz: {by: bo, at: 2026-12-21T09:20Z}',
  '-->',
  '',
].join('\n');

const QUESTION =
  "Claude's change also holds 2 pending changes by Bo Chen. Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?";

test.describe('a change that holds another person’s pending changes @review', () => {
  test('its card says so, and Accept asks first: Cancel keeps it, Accept accepts it', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    expect(await j.text()).toBe(DOC);
    const note = j.page.locator('.rl-note-held');
    await expect(note.first(), 'the note says what the change holds').toHaveText(
      'Also holds 2 pending changes by Bo Chen',
    );
    await j.caretAfter('Cotton wicks burn');
    await j.press('Meta+Shift+P');
    const card = j.page.locator('.rl-bubble').filter({ has: j.page.locator('.rl-bubble-held') });
    await expect(card).toBeVisible();
    await expect(card.locator('.rl-bubble-held')).toHaveText(
      'Also holds 2 pending changes by Bo Chen',
    );
    await j.shot('holds-pending-card');

    await card.getByRole('button', { name: 'Accept' }).click();
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(QUESTION);
    await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(sheet.getByRole('button', { name: 'Accept' })).toBeVisible();
    await expect(sheet.getByText("Don't ask again")).toHaveCount(0);
    await j.shot('holds-pending-question');
    await expect(sheet).toHaveAttribute('data-ready', '');
    await j.press('Enter');
    await expect(sheet).toBeHidden();
    expect(await j.text(), 'Cancel accepts nothing').toBe(DOC);

    await j.caretAfter('Cotton wicks burn');
    await j.press('Meta+Shift+P');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Accept' }).click();
    await expect(sheet).toBeVisible();
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Accept' }).click();
    await expect(sheet).toBeHidden();
    await j.settle();
    const after = await j.text();
    expect(after).toContain(NEW);
    expect(after, 'no mark is left').not.toMatch(/<!--(sub|ins|del|split) /);
    await j.shot('holds-pending-accepted');
  });

  test('Accept All Changes and Stop Tracking on a selection of it asks first, and says it accepted only on Accept', async ({
    start,
  }) => {
    const ROW = 'Accept All Changes and Stop Tracking';
    const NEWS = '1 change accepted. Track Changes is off.';
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.selectText('Cotton wicks');
    expect(await j.menu(ROW)).toBe(true);
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(QUESTION);
    // Nothing is said while it asks, and nothing after Cancel.
    await expect(j.page.getByText(NEWS)).toHaveCount(0);
    await expect(sheet).toHaveAttribute('data-ready', '');
    await j.press('Escape');
    await expect(sheet).toBeHidden();
    await j.settle();
    expect(await j.text(), 'Cancel accepts nothing').toBe(DOC);
    await expect(j.page.getByText(NEWS)).toHaveCount(0);

    await j.selectText('Cotton wicks');
    expect(await j.menu(ROW)).toBe(true);
    await expect(sheet).toBeVisible();
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Accept' }).click();
    await expect(sheet).toBeHidden();
    await j.settle();
    expect(await j.text()).toContain(NEW);
    const news = j.page.locator('.rl-notification').filter({ hasText: NEWS });
    await expect(news, 'said once accepted').toBeVisible();
    await j.shot('holds-pending-accept-all');
    // Its Undo takes back the accept it announced.
    await news.getByRole('button', { name: 'Undo' }).click();
    await j.settle();
    expect(await j.text(), 'Undo gives the file back').toBe(DOC);
  });

  // #2193: the review bar moves on only once the decision is made. After Cancel it stays on
  // Claude's change, with the keyboard in the bar; after Accept it goes on to Bo's insertion.
  test('the review bar’s Accept asks first, and moves on only after Accept', async ({ start }) => {
    const doc = DOC.replace(
      'The log is kept in the drawer by the door.',
      'The log is kept<!--ins w2rf--> in the drawer<!--/w2rf--> by the door.',
    ).replace(
      '  pgxz: {by: bo, at: 2026-12-21T09:20Z}',
      '  pgxz: {by: bo, at: 2026-12-21T09:20Z}\n  w2rf: {by: bo, at: 2026-12-21T09:40Z}',
    );
    const j = await start({ doc, tracking: true, view: 'redlines' });
    expect(await j.text()).toBe(doc);
    expect(await j.menu('Review Changes')).toBe(true);
    const panel = j.page.locator('.rl-review-panel');
    const count = panel.locator('.rl-bar-count');
    await expect(count).toHaveText('Change 1 of 2');
    const sheet = j.page.locator('.rl-sheet');

    await j.press('a');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(QUESTION);
    await expect(count, 'nothing moves while it asks').toHaveText('Change 1 of 2');
    await expect(sheet).toHaveAttribute('data-ready', '');
    await j.press('Escape');
    await expect(sheet).toBeHidden();
    await j.settle();
    expect(await j.text(), 'Cancel accepts nothing').toBe(doc);
    await expect(count, 'after Cancel, the bar is on the same change').toHaveText('Change 1 of 2');
    await expect(panel.locator('.rl-rp-body')).toContainText('Claude');
    await expect(panel, 'the keyboard is back in the bar').toBeFocused();
    await j.shot('holds-pending-bar-cancelled');

    await panel.getByRole('button', { name: 'Accept' }).click();
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('data-ready', '');
    await sheet.getByRole('button', { name: 'Accept' }).click();
    await expect(sheet).toBeHidden();
    await j.settle();
    expect(await j.text()).toContain(NEW);
    await expect(count, 'after Accept, the bar is on Bo’s insertion').toHaveText('Change 1 of 1');
    await expect(panel.locator('.rl-rp-body')).toContainText('Bo Chen');
  });
});
