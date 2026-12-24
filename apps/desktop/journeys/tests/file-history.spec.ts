// Back and Forward between the files a window has shown (#1865): File › Back and Forward, ⌃⌘← and
// ⌃⌘→, and the same two lines in the command palette, with no button on screen. Each file comes
// back with its caret and its scroll, a file opened from the middle drops what was ahead, and the
// rows are gray where there is nowhere to go.

import { expect, test, type Journey } from '../src/journey.ts';

/** A file long enough to scroll, each paragraph naming the file and itself. */
const long = (name: string) =>
  Array.from({ length: 80 }, (_, i) => `${name} file, paragraph ${i + 1} of its text.`).join(
    '\n\n',
  ) + '\n';

const ONE = long('First');
const TWO = long('Second');
const THREE = '# Third\n\nA short file.\n';

const open = (j: Journey, path: string, text: string) =>
  j.page.evaluate(([file, body]) => window.__redlines!.openFile(file!, body!), [path, text]);

/** Whether a row of the File menu can be chosen. */
const enabled = (j: Journey, row: string) =>
  j.page.evaluate((text) => window.__redlines!.menuRow(text)?.enabled ?? null, row);

/** Where the person is: the selection, and how far the page is scrolled. */
const place = (j: Journey) =>
  j.page.evaluate(() => {
    const { anchor, head } = window.__redlines!.editor.view.state.selection.main;
    return { anchor, head, scroll: document.querySelector('.rl-scroller')!.scrollTop };
  });

const toolbar = (j: Journey) => j.page.locator('.rl-toolbar');

test.describe('back and forward between files @files', () => {
  test('⌃⌘← and ⌃⌘→ step through the files, each at the place it was left', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'clean' });
    const sample = await j.text();
    // A window that has shown one file has nowhere to go.
    expect(await enabled(j, 'Back')).toBe(false);
    expect(await enabled(j, 'Forward')).toBe(false);

    await open(j, 'first.md', ONE);
    await j.caretAfter('paragraph 40 of');
    // Scrolled on from the caret, as a person reads on.
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 260);
    await j.settle();
    const leftFirst = await place(j);
    expect(leftFirst.scroll).toBeGreaterThan(500);
    await j.shot('first-file-left');

    await open(j, 'second.md', TWO);
    await j.caretAfter('paragraph 3 of');
    // Read once the place's scroll is drawn, a frame later: read before it, the scroll it left was
    // 1,151 px from where the file came back (once, under load).
    await j.settle();
    const leftSecond = await place(j);
    expect(await enabled(j, 'Back')).toBe(true);
    expect(await enabled(j, 'Forward')).toBe(false);

    // Back: the first file, with its caret and its scroll.
    await j.press('Control+Meta+ArrowLeft');
    await expect.poll(() => j.text()).toBe(ONE);
    await j.settle();
    const backInFirst = await place(j);
    expect(backInFirst.anchor).toBe(leftFirst.anchor);
    expect(backInFirst.head).toBe(leftFirst.head);
    expect(Math.abs(backInFirst.scroll - leftFirst.scroll)).toBeLessThanOrEqual(2);
    await j.shot('first-file-back');
    expect(await enabled(j, 'Forward')).toBe(true);

    // Forward: the second, as it was left.
    await j.press('Control+Meta+ArrowRight');
    await expect.poll(() => j.text()).toBe(TWO);
    await j.settle();
    const backInSecond = await place(j);
    expect(backInSecond.head).toBe(leftSecond.head);
    expect(Math.abs(backInSecond.scroll - leftSecond.scroll)).toBeLessThanOrEqual(2);
    expect(await enabled(j, 'Forward')).toBe(false);

    // The keyboard is in the document after a step: typing goes on at the caret.
    await j.press('Control+Meta+ArrowLeft');
    await expect.poll(() => j.text()).toBe(ONE);
    await j.burst('!');
    expect(await j.text()).toContain('paragraph 40 of! its text.');
    await j.press('Meta+z');
    expect(await j.text()).toBe(ONE);

    // All the way back, the sample the page opened with, and then nowhere further.
    await j.press('Control+Meta+ArrowLeft');
    await expect.poll(() => j.text()).toBe(sample);
    expect(await enabled(j, 'Back')).toBe(false);
    await j.press('Control+Meta+ArrowLeft');
    await j.settle();
    expect(await j.text()).toBe(sample);

    // A file opened from the middle of the history drops what was ahead.
    expect(await enabled(j, 'Forward')).toBe(true);
    await open(j, 'third.md', THREE);
    expect(await enabled(j, 'Forward')).toBe(false);
    expect(await j.menu('Back')).toBe(true);
    await expect.poll(() => j.text()).toBe(sample);
    expect(await j.menu('Forward')).toBe(true);
    await expect.poll(() => j.text()).toBe(THREE);
  });

  test('the command palette has Back and Forward, with their keys', async ({ start }) => {
    const j = await start({ tracking: false, view: 'clean' });
    const sample = await j.text();
    await open(j, 'third.md', THREE);
    await j.caretAfter('short');
    await j.press('Meta+Shift+P');
    await j.page.keyboard.type('back');
    const line = toolbar(j).locator('.rl-toolbar-result', { hasText: 'Back' }).first();
    await expect(line).toBeVisible();
    await expect(line).toContainText('⌃⌘←');
    await expect(line.locator('.rl-toolbar-result-name')).toHaveText(/^Back to “.+”$/);
    await j.shot('palette-back');
    await j.press('Enter');
    await expect.poll(() => j.text()).toBe(sample);

    // Forward is found the same way; Back, with nowhere to go, is not offered.
    await j.caretAtStart();
    await j.press('Meta+Shift+P');
    await j.page.keyboard.type('forward');
    const name = (text: RegExp) => toolbar(j).locator('.rl-toolbar-result-name', { hasText: text });
    // Each names the file it goes to, as the menu does (#2341).
    await expect(name(/^Forward to “third\.md”$/)).toHaveCount(1);
    await j.page.locator('.rl-toolbar-input').fill('back');
    await expect(name(/^Ask about/)).toHaveCount(1);
    await expect(name(/^Back$/)).toHaveCount(0);
    await j.shot('palette-no-back');
  });

  test('a file opened anew starts at its top, whatever the one before was scrolled to (#2185)', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'clean' });
    await open(j, 'first.md', ONE);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 1200);
    await j.settle();
    expect((await place(j)).scroll).toBeGreaterThan(1000);

    // The second file took the first one's scroll, and showed its paragraph 29 with the caret
    // above, out of sight, until a key moved it.
    await open(j, 'second.md', TWO);
    await j.settle();
    expect((await place(j)).scroll).toBe(0);
    await expect(page.getByText('Second file, paragraph 1 of its text.')).toBeInViewport();
    await j.shot('opened-anew-at-top');

    // From the middle of the history too, where the step ahead is dropped.
    await j.press('Control+Meta+ArrowLeft');
    await expect.poll(() => j.text()).toBe(ONE);
    await open(j, 'third.md', long('Third'));
    await j.settle();
    expect((await place(j)).scroll).toBe(0);
  });

  test('Back and Forward put a file far down back where it was left, within 2 px (#2185)', async ({
    start,
    page,
  }) => {
    const j = await start({ tracking: false, view: 'clean' });
    await open(j, 'first.md', ONE);
    await j.caretAfter('paragraph 40 of');
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 260);
    await j.settle();
    const leftFirst = await place(j);
    await open(j, 'second.md', TWO);
    await j.caretAfter('paragraph 3 of');
    await j.settle();
    await page.mouse.wheel(0, 2000);
    await j.settle();
    const leftSecond = await place(j);
    expect(leftSecond.scroll).toBeGreaterThan(1500);

    // Put back from the other file's scroll, CodeMirror reached the line through the estimated
    // heights of lines it hadn't drawn: 176 px off going Back, 448 px going Forward.
    for (let i = 0; i < 3; i++) {
      await j.press('Control+Meta+ArrowLeft');
      await expect.poll(() => j.text()).toBe(ONE);
      await j.settle();
      expect(Math.abs((await place(j)).scroll - leftFirst.scroll), 'Back').toBeLessThanOrEqual(2);
      await j.press('Control+Meta+ArrowRight');
      await expect.poll(() => j.text()).toBe(TWO);
      await j.settle();
      expect(Math.abs((await place(j)).scroll - leftSecond.scroll), 'Forward').toBeLessThanOrEqual(
        2,
      );
    }
  });
});
