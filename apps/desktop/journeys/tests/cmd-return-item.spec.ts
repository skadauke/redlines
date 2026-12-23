// ⌘↩ at the end of a list item's paragraph opens a new paragraph in the item, and a picture pasted
// there is the item's own paragraph (#2230). An item whose only content is a picture is drawn with
// its marker beside the picture, however large.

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

/** Opens the document, saved, so that it has a folder for the picture. */
async function open(j: Journey) {
  await j.press('Meta+s');
  await j.press('Control+Meta+s');
  await j.settle();
}

/** Pastes a red picture of `w` × `h` at the caret, as a copied picture comes. */
async function pastePicture(j: Journey, w: number, h: number, drawn = true) {
  await j.page.evaluate(
    async ({ w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, w, h);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
      document
        .querySelector('.cm-content')!
        .dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
    },
    { w, h },
  );
  // Plain draws no picture: its link is the text.
  if (drawn) {
    await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first()).toBeVisible();
  } else {
    await expect.poll(async () => /red[^)]*\.png/.test(await j.text())).toBe(true);
  }
  await j.settle();
}

const LINK = /!\[\]\([^)]*red[^)]*\.png\)/.source;

test.describe('⌘↩ in a list item, then a picture', () => {
  test('the picture is the item’s own paragraph', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false });
    await open(j);
    await j.caretAfter('blue book.');
    await j.press('Meta+Enter');
    await j.settle();
    await pastePicture(j, 160, 90);
    expect(await j.text()).toMatch(
      new RegExp(`   Write it in the blue book\\.\\n\\n   ${LINK}\\n\\n3\\. Third`),
    );
    await j.baseline('cmd-return-item-picture');
  });

  test('in Plain too: the picture is the item’s own paragraph (#2326)', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'raw' });
    await open(j);
    await j.caretAfter('blue book.');
    await j.press('Meta+Enter');
    await j.settle();
    await pastePicture(j, 160, 90, false);
    expect(await j.text()).toMatch(
      new RegExp(`   Write it in the blue book\\.\\n\\n   ${LINK}\\n\\n3\\. Third`),
    );
  });

  test('with Track Changes on, one change, which rejecting takes away', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true });
    await open(j);
    await j.caretAfter('blue book.');
    await j.press('Meta+Enter');
    await j.settle();
    await pastePicture(j, 160, 90);
    expect(await j.text()).toMatch(
      new RegExp(`\\n\\n   ${LINK}<!--/[a-z0-9]{4}-->\\n\\n3\\. Third`),
    );
    await j.baseline('cmd-return-item-picture-tracked');
    const id = /<!--ins ([a-z0-9]{4})-->/.exec(await j.text())![1]!;
    await j.page.evaluate((mark) => window.__redlines!.editor.reject(mark), id);
    await j.settle();
    expect((await j.text()).split('\n<!-- redlines')[0]).toBe(DOC);
  });

  test('a tight list, Track Changes on: one insertion in the item, the list tight once rejected', async ({
    start,
  }) => {
    const TIGHT = '- one\n- two\n- three\n- four\n';
    const j = await start({ doc: TIGHT, tracking: true });
    await j.caretAfter('- two');
    await j.press('Meta+Enter');
    await j.settle();
    await j.page.keyboard.type('note');
    await j.settle();
    const file = await j.text();
    expect(file).toMatch(
      /^- one\n- two<!--ins ([a-z0-9]{4})--><!--split [a-z0-9]{4}-->\n\n {2}note<!--\/\1-->\n- three\n- four\n/,
    );
    expect(file, 'no replacement of the list').not.toContain('<!--sub ');
    await j.baseline('cmd-return-item-tight-tracked');
    const id = /<!--ins ([a-z0-9]{4})-->/.exec(file)![1]!;
    await j.page.evaluate((mark) => window.__redlines!.editor.reject(mark), id);
    await j.settle();
    expect((await j.text()).split('\n<!-- redlines')[0]).toBe(TIGHT);
  });

  for (const [w, h] of [
    [160, 90],
    [2400, 1350],
  ] as const) {
    test(`an item that is only a picture, ${w} px wide: its marker beside it`, async ({
      start,
    }) => {
      const j = await start({ doc: '1. First\n2. \n3. Third\n', tracking: false });
      await open(j);
      await j.caretAfter('First');
      await j.press('ArrowDown');
      await j.settle();
      await pastePicture(j, w, h);
      expect(await j.text()).toMatch(new RegExp(`\\n2\\. ${LINK}\\n3\\. Third`));
      const picture = (await j.page
        .locator('.cm-content img:not(.cm-widgetBuffer)')
        .first()
        .boundingBox())!;
      const marker = (await j.page
        .locator('.cm-line', { has: j.page.locator('img:not(.cm-widgetBuffer)') })
        .locator('.rl-list-mark')
        .boundingBox())!;
      expect(marker.x + marker.width, 'left of the picture').toBeLessThanOrEqual(picture.x + 1);
      expect(marker.y, 'beside it, not under it').toBeGreaterThanOrEqual(picture.y - 1);
      expect(marker.y + marker.height, 'beside it, not under it').toBeLessThanOrEqual(
        picture.y + picture.height + 1,
      );
      if (w > 1000) await j.baseline('cmd-return-item-only-picture');
    });
  }
});
