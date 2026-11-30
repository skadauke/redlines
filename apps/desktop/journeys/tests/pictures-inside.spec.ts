// File › Save a Copy with Pictures Inside… (#1604): one file for sending, each picture written
// inside it, a notification that says GitHub won't show them, and the document itself unchanged.

import { expect, test } from '../src/journey.ts';

const DOC = 'A cat:\n\n![A cat](pictures/cat.png)\n\nThe end.\n';

test('a copy with the pictures inside is saved, and the document is as it was', async ({
  start,
}) => {
  const j = await start({ doc: DOC, file: 'cats.md', tracking: false, view: 'clean' });
  // The page keeps its pictures in memory: this one is a red square, as a file beside the document.
  await j.page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c33';
    context.fillRect(0, 0, 120, 80);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b!), 'image/png'),
    );
    window.__redlinesImages!.replace('pictures/cat.png', blob);
  });
  expect(await j.menu('Save a Copy with Pictures Inside…')).toBe(true);
  const card = j.page.locator('.rl-notification');
  await expect(card).toContainText('Saved “cats (Pictures Inside).md” with 1 picture inside');
  await expect(card).toContainText('GitHub doesn’t show pictures inside a file');
  await expect(card).toContainText('This document is unchanged');
  await j.shot('copy-saved');
  expect(await j.text()).toBe(DOC);
});
