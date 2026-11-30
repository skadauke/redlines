// The offer Report a Problem makes (#1562): before the refusals the Mac kept go into a report, a
// sheet, as the alert's, asks. Return leaves them out, so that a person who presses it by habit
// gives nothing away; Include is a click or ⌘↩; Escape cancels the report. The page has no report to
// make it from, so the journey raises the sheet through the page's hook.

import { expect, test } from '../src/journey.ts';

test.describe('the offer to include refusals in a report @views', () => {
  test('asks first, in a sheet like the alert’s, and Return leaves them out', async ({ start }) => {
    const j = await start({ doc: 'Some words.\n', tracking: false, view: 'clean' });
    const answer = j.page.evaluate(() => window.__redlines!.askAboutRefusals(3, 3));
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Include your recent refusals in this report?');
    await expect(sheet).toContainText('the last 3 things it refused to do');
    await expect(sheet.getByRole('button')).toHaveText(['Cancel', 'Leave Out', 'Include']);
    // Leave Out is the default: it has the focus.
    await expect(sheet.getByRole('button', { name: 'Leave Out' })).toBeFocused();
    await j.shot('sheet-report-refusals');
    await j.page.waitForTimeout(200);
    await j.press('Enter');
    expect(await answer).toBe('leave-out');
    await expect(sheet).toBeHidden();
  });

  test('Include is a click, and Escape cancels the report', async ({ start }) => {
    const j = await start({ doc: 'Some words.\n', tracking: false, view: 'clean' });
    const sheet = j.page.locator('.rl-sheet');
    const included = j.page.evaluate(() => window.__redlines!.askAboutRefusals(1, 1));
    await expect(sheet).toContainText('the last thing it refused to do');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Include' }).click();
    expect(await included).toBe('include');
    await expect(sheet).toBeHidden();
    const cancelled = j.page.evaluate(() => window.__redlines!.askAboutRefusals(2, 2));
    await expect(sheet).toBeVisible();
    await j.page.waitForTimeout(200);
    await j.press('Escape');
    expect(await cancelled).toBe('cancel');
    await expect(sheet).toBeHidden();
  });

  test('says how many fit the link when fewer than were kept', async ({ start }) => {
    const j = await start({ doc: 'Some words.\n', tracking: false, view: 'clean' });
    const answer = j.page.evaluate(() => window.__redlines!.askAboutRefusals(5, 3));
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText('Redlines kept 5 things it refused to do.');
    await expect(sheet).toContainText('The report has room for the newest 3');
    await j.shot('sheet-report-refusals-room');
    await j.page.waitForTimeout(200);
    await j.press('Enter');
    expect(await answer).toBe('leave-out');
  });
});
