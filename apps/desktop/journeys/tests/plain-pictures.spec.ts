// A picture pasted in Plain, which shows the file's own text (#2326): its Markdown goes in as text at
// the caret, on the caret's line, even in a list item's paragraph; nothing is moved and no place is
// looked for.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '1. First, open the gate',
  '2. Second, log the hour',
  '',
  '   Write it in the blue book.',
  '',
  '3. Third, lock the door',
  '',
].join('\n');

/** Saves the document, so that it has a folder for the picture. */
async function save(j: Journey) {
  await j.press('Meta+s');
  await j.press('Control+Meta+s');
  await j.settle();
}

/** Pastes a red picture at the caret, as a copied picture comes. */
async function pastePicture(j: Journey) {
  await j.page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 160, 90);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
    document
      .querySelector('.cm-content')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
      );
  });
  // Plain draws no picture: its link is the text.
  await expect.poll(async () => /red[^)]*\.png/.test(await j.text())).toBe(true);
  await j.settle();
}

const LINK = /!\[\]\([^)]*red[^)]*\.png\)/.source;

test.describe('a picture pasted in Plain', () => {
  test('goes in at the caret, as text, in a list item’s paragraph', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'raw' });
    await save(j);
    await j.caretAfter('blue book.');
    await pastePicture(j);
    expect(await j.text()).toMatch(
      new RegExp(`\\n\\n   Write it in the blue book\\.${LINK}\\n\\n3\\. Third`),
    );
    await j.shotWithCaret('plain-picture-in-item');
  });

  test('goes in at the caret on the item’s own line', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'raw' });
    await save(j);
    await j.caretAfter('log the hour');
    await pastePicture(j);
    expect(await j.text()).toMatch(new RegExp(`\\n2\\. Second, log the hour${LINK}\\n\\n   Write`));
    await j.shotWithCaret('plain-picture-on-item-line');
  });
});
