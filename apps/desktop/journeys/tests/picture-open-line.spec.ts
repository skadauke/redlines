// A picture pasted on the empty line a Return key opened is written on that line (#1886, build
// 24's Test Drive). ⌘↩ in a list item that holds more than its first line opens an empty
// paragraph in the item, and Shift-Return an empty line; either looked like a blank line between
// blocks, so the picture went after the whole list: the document's end, when the list is last.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Field notes',
  '',
  'What to check in the new build:',
  '',
  '- Open the report',
  '- Take a screenshot of the chart',
  '',
  '  It goes right under this step.',
  '- Send it to the team',
  '',
].join('\n');

/** The markers a tracked change may put there. */
const M = '(?:<!--[^>]*-->)*';

/** Pastes a red picture at the caret, as ⌘V does with an image on the clipboard. */
async function pastePicture(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 160, 90);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', {
      clipboardData: transfer,
      bubbles: true,
      cancelable: true,
    });
    document.querySelector('.cm-content')!.dispatchEvent(event);
  });
}

for (const tracking of [false, true]) {
  const mode = tracking ? 'tracked' : 'untracked';
  test.describe(`a picture pasted on the empty line a Return key opened, ${mode}`, () => {
    test('after ⌘↩ in a list item it is in the item, under the line', async ({ start }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      // Saved, so that the document has a folder for the image.
      await j.press('Meta+s');
      await j.press('Control+Meta+s');
      await j.caretAfter('Take a screenshot');
      await j.press('Meta+Enter');
      await pastePicture(j.page);
      const image = j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first();
      await image.waitFor({ timeout: 5000 }).catch(() => undefined);
      await j.shot(`picture-after-command-return-${mode}`);
      await expect(image).toBeVisible();
      const text = await j.text();
      expect(text).toMatch(
        new RegExp(
          `chart${M}\\n\\n {2}!\\[\\]\\([^)]*red\\.png\\)${M}\\n\\n {2}It goes right under this step\\.\\n- Send it`,
        ),
      );
    });

    test('after Shift-Return in the last item it is on the new line of the item', async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.press('Meta+s');
      await j.press('Control+Meta+s');
      await j.caretAfter('Send it to the team');
      await j.press('Shift+Enter');
      await pastePicture(j.page);
      const image = j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first();
      await image.waitFor({ timeout: 5000 }).catch(() => undefined);
      await j.shot(`picture-after-shift-return-${mode}`);
      await expect(image).toBeVisible();
      const text = await j.text();
      // A hard break, then the picture at the item's indent; no no-break space is left in the file.
      expect(text).toMatch(new RegExp(`team${M}\\\\\\n {2}!\\[\\]\\([^)]*red\\.png\\)${M}\\n`));
      expect(text).not.toContain('\u00a0');
    });
  });
}
