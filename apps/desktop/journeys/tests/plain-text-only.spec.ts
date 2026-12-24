// Plain is the file's own text (#2356): no command runs there but Find, the outline, the toolbar
// and Review Changes. The review bar left open in Redlines closes when Plain is shown, and its A and
// R keys decide nothing there; Accept All Changes and Stop Tracking, the Table menu, the Format menu
// and the palette's rows are grayed, with one reason.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'The lantern keeper trims the <!--ins k3x9-->cotton <!--/k3x9-->wicks.',
  '',
  '| Item | Count |',
  '| ---- | ----- |',
  '| Cotton wicks | 40 |',
  '| Lamp oil | 12 |',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-10-31T09:30Z}',
  '-->',
  '',
].join('\n');

const IN_PLAIN = "Plain is the file's own text. Switch to Clean or Redlines for this.";

async function chooseView(j: Journey, label: string): Promise<void> {
  await j.page.getByRole('button', { name: 'View', exact: true }).hover();
  const item = j.page
    .locator('.rl-menu-item')
    .filter({ visible: true })
    .filter({ hasText: new RegExp(`^${label}`) });
  await item.click();
  await j.settle();
}

test.describe('Plain is text only @views', () => {
  test('the review bar left open closes in Plain, and its keys decide nothing', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const panel = j.page.locator('.rl-review-panel');
    expect(await j.menu('Review Changes')).toBe(true);
    await expect(panel).toBeVisible();
    await j.shot('bar-open-in-redlines');

    await chooseView(j, 'Plain');
    await expect(panel).toHaveCount(0);
    for (const key of ['a', 'r']) await j.page.keyboard.press(key);
    // The keys typed text in Plain, as any key does there: they decided no change.
    expect(await j.text()).toContain('<!--ins k3x9-->cotton <!--/k3x9-->');
    expect(await j.menuEnabled('Accept All Changes and Stop Tracking')).toBe(false);
    await j.shot('plain-bar-closed');
  });

  test('the Table and Format menus and the palette are grayed in Plain', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'raw' });
    await j.caretAfter('Lamp oil');
    for (const row of ['Insert Row Below', 'Delete Row', 'Bold', 'Quote']) {
      expect([row, await j.menuEnabled(row)]).toEqual([row, false]);
    }
    expect(await j.menuEnabled('Find')).toBe(true);
    const reasons = (await j.uiState()).disabledReasons as Record<string, string>;
    expect(reasons['table.insertRowBelow']).toBe(IN_PLAIN);
    expect(reasons['format.bold']).toBe(IN_PLAIN);

    await j.dockToolbar();
    const toolbar = j.page.locator('.rl-toolbar');
    await j.page.mouse.move(300, 300);
    await j.page.mouse.move(310, 305);
    // The palette shows no Table menu in Plain, where no table command runs, and grays Format's rows.
    await expect(toolbar.locator('.rl-toolbar-top', { hasText: 'Table' })).toHaveCount(0);
    await toolbar.locator('.rl-toolbar-top', { hasText: 'Format' }).click();
    const row = toolbar.locator('.rl-toolbar-item[data-command="format.bold"]');
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await j.shot('plain-palette-format');
    const before = await j.text();
    // Playwright waits for an aria-disabled row to be enabled; the press is sent as it is.
    await row.click({ force: true });
    await j.settle();
    expect(await j.text()).toBe(before);
  });
});
