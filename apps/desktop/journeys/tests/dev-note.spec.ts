// Write to Log… (#1387), dev and test builds only: its sheet takes a note of a few lines and
// screenshots, pasted, dropped, or the window's own as it was when the sheet was asked for. The page
// has no dev log (the app keeps it), so the journey opens the sheet itself, with a picture of the
// window that it took, as the app takes one before the sheet covers it.

import { expect, test } from '../src/journey.ts';

const DOC = '# Notes\n\nThe caret jumps to the top when I press Return in the second list.\n';

test.describe('Write to Log’s sheet @views', () => {
  test('takes a note and the window’s screenshot, and answers with both', async ({ start }) => {
    const j = await start({ doc: DOC, view: 'redlines' });
    const shot = (await j.page.screenshot()).toString('base64');
    await j.page.evaluate((base64) => {
      const page = window as unknown as { __devNote?: Promise<unknown> };
      // The page's own module, as Vite serves it, by a path the journey's types don't follow.
      const url = '/src/ui/dev-note.ts';
      page.__devNote = (import(url) as Promise<typeof import('../../src/ui/dev-note.ts')>).then(
        ({ askDevNote }) =>
          askDevNote({
            container: document.querySelector<HTMLElement>('.rl-app')!,
            restoreFocus: () => {},
            windowShot: { type: 'image/png', base64 },
          }),
      );
    }, shot);
    const sheet = j.page.locator('.rl-dev-note');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Add Screenshot of Window' })).toBeVisible();
    await j.shot('sheet-empty');
    await sheet
      .getByLabel('Note')
      .fill('The caret jumped to the top\nafter Return in the second list');
    await sheet.getByRole('button', { name: 'Add Screenshot of Window' }).click();
    await expect(sheet.locator('.rl-dev-note-shot img')).toHaveCount(1);
    await expect(sheet.getByRole('button', { name: 'Add Screenshot of Window' })).toBeDisabled();
    await j.shot('sheet-with-screenshot');
    await sheet.getByRole('button', { name: 'Write' }).click();
    await expect(sheet).toBeHidden();
    const answer = await j.page.evaluate(async () => {
      const page = window as unknown as { __devNote?: Promise<unknown> };
      const note = (await page.__devNote) as { note: string; images: unknown[] };
      return { note: note.note, images: note.images.length };
    });
    expect(answer).toEqual({
      note: 'The caret jumped to the top\nafter Return in the second list',
      images: 1,
    });
  });
});
