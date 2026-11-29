// A local picture whose file isn't where its link says, as after a move made in Finder (#1350): a
// box with the file's name and Find…, in the grays of an include's block, on a line of its own
// and in a line of text. The page's folder in memory holds every picture it has, so a picture that
// can't be read stands for one that isn't there: its load fails, as the app's does.

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for Preview (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  '# Field notes',
  '',
  'The first picture is on a line of its own:',
  '',
  '![The shore at dawn](images/shore-at-dawn.png)',
  '',
  'And this one sits in a line of text, ![a gull](images/gull.png) between two words.',
  '',
].join('\n');

test('a missing picture is a box with its name and Find…', async ({ start }) => {
  const j = await start({ tracking: false, view: 'clean' });
  await j.page.evaluate(() => {
    for (const path of ['images/shore-at-dawn.png', 'images/gull.png']) {
      window.__redlinesImages!.replace(path, new Blob(['not a picture'], { type: 'image/png' }));
    }
  });
  await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
  await j.caretAtStart();
  const boxes = j.page.locator('.rl-image-box');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.first().locator('.rl-image-box-name')).toHaveText('shore-at-dawn.png');
  await expect(boxes.nth(1).locator('.rl-image-box-name')).toHaveText('gull.png');
  await expect(boxes.first().getByRole('button', { name: 'Find shore-at-dawn.png' })).toBeVisible();
  await j.shot('missing-pictures');
  // Find… takes the press, and the caret stays where it was.
  const head = () =>
    j.page.evaluate(() => window.__redlines!.editor.view.state.selection.main.head);
  const before = await head();
  await boxes.first().getByRole('button').click();
  await expect(j.page.locator('.rl-notice')).toContainText('Find Pictures… looks in the app.');
  expect(await head()).toBe(before);
});
