// An image file dragged from the sidebar lands between blocks, linked by its path (#681, #1198: with
// the pointer, since the app's web view sends the page no HTML drag events); a double-click on it
// opens it in Preview (#1393), here the development page's stand-in.

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for Preview (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = ['First paragraph of the plan.', '', 'Second paragraph, after a gap.', ''].join('\n');

test.describe('an image dragged from the sidebar', () => {
  test('shows the line between blocks, and lands there as a block of its own', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, 160, 90);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    });
    // Saved, so that the document has a folder, which the sidebar shows.
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const image = j.page.locator('.rl-sidebar-image', { hasText: 'red.png' });
    await expect(image).toBeVisible();

    // Between the two paragraphs.
    const second = await j.page
      .locator('.cm-content .cm-line', { hasText: 'Second' })
      .boundingBox();
    if (!second) throw new Error('No second paragraph');
    const at = { x: second.x + 40, y: second.y - 4 };
    // A real pointer drag, which is all the app's web view lets the page have: press on the row, move
    // out over the document, and let go (#1198). The HTML drag events never reach the page there.
    const row = (await image.boundingBox())!;
    await j.page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(at.x - 100, at.y + 10, { steps: 6 });
    await j.page.mouse.move(at.x, at.y, { steps: 6 });
    await expect(j.page.locator('.rl-sidebar-drag'), 'its name follows the pointer').toHaveText(
      'red.png',
    );
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(1);
    await j.shot('image-drag-line');
    await j.page.mouse.up();

    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    await expect(j.page.locator('.rl-sidebar-drag')).toHaveCount(0);
    expect(await j.text()).toBe(
      'First paragraph of the plan.\n\n![](red.png)\n\nSecond paragraph, after a gap.\n',
    );
    await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first()).toBeVisible();
    await j.shot('image-dropped');
    // Undo takes it back in one step.
    await j.press('Meta+z');
    expect(await j.text()).toBe(DOC);
  });

  test('in Plain, it goes in as text where it is let go, with no line between blocks (#2193)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'raw' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const image = j.page.locator('.rl-sidebar-image', { hasText: 'red.png' });
    await expect(image).toBeVisible();

    // On the text of the second paragraph, right after "Second".
    const at = await j.page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('.cm-content')!, 4);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const i = node.textContent!.indexOf('Second');
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(node, i + 'Second'.length);
        range.setEnd(node, i + 'Second'.length + 1);
        const box = range.getBoundingClientRect();
        return { x: box.left, y: box.top + box.height / 2 };
      }
      return null;
    });
    expect(at).not.toBeNull();
    const row = (await image.boundingBox())!;
    await j.page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(at!.x - 100, at!.y + 10, { steps: 6 });
    await j.page.mouse.move(at!.x, at!.y, { steps: 6 });
    await expect(j.page.locator('.rl-sidebar-drag')).toHaveText('red.png');
    await j.shot('plain-image-drag');
    await expect(j.page.locator('.rl-drop-line'), 'no line between blocks in Plain').toHaveCount(0);
    await j.page.mouse.up();
    await j.shot('plain-image-dropped');
    expect(await j.text()).toBe(
      'First paragraph of the plan.\n\nSecond![](red.png) paragraph, after a gap.\n',
    );
  });

  test('a drag let go over the sidebar, or given up with Escape, writes nothing', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const image = j.page.locator('.rl-sidebar-image', { hasText: 'red.png' });
    await expect(image).toBeVisible();
    const row = (await image.boundingBox())!;
    const second = (await j.page
      .locator('.cm-content .cm-line', { hasText: 'Second' })
      .boundingBox())!;
    const start0 = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
    // Let go over the sidebar itself.
    await j.page.mouse.move(start0.x, start0.y);
    await j.page.mouse.down();
    await j.page.mouse.move(start0.x + 10, start0.y + 40, { steps: 4 });
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    await j.page.mouse.up();
    expect(await j.text()).toBe(DOC);
    // Escape over the document.
    await j.page.mouse.move(start0.x, start0.y);
    await j.page.mouse.down();
    await j.page.mouse.move(second.x + 40, second.y - 4, { steps: 8 });
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(1);
    await j.page.keyboard.press('Escape');
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    await j.page.mouse.up();
    expect(await j.text()).toBe(DOC);
  });

  test('a double-click on the row opens the picture in Preview, and writes nothing', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const image = j.page.locator('.rl-sidebar-image', { hasText: 'red.png' });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute(
      'title',
      'Drag into the document to insert it, or double-click to edit it in Preview',
    );
    await image.dblclick();
    await expect
      .poll(() => j.page.evaluate(() => window.__redlinesImages!.opened))
      .toEqual(['red.png']);
    await expect(j.page.locator('.rl-sidebar-drag')).toHaveCount(0);
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    expect(await j.text()).toBe(DOC);
    await j.shot('image-double-clicked');
  });

  test('held at the bottom edge of the page, the drag scrolls the document, and over the sidebar it doesn’t (#1364)', async ({
    start,
  }) => {
    const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1} of the plan.`).join(
      '\n\n',
    );
    const j = await start({ doc: `${long}\n`, tracking: false, view: 'clean' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const image = j.page.locator('.rl-sidebar-image', { hasText: 'red.png' });
    await expect(image).toBeVisible();
    // The sidebar's opening is measured in the next frames: the scroll below is read after them.
    await j.settle();
    const row = (await image.boundingBox())!;
    const text = (await j.page.locator('.cm-content').boundingBox())!;
    const height = await j.page.evaluate(() => window.innerHeight);
    const top = () =>
      j.page.evaluate(() => document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop);
    await j.page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await j.page.mouse.down();
    // Over the sidebar at the window's bottom: the document stays where it is.
    await j.page.mouse.move(row.x + row.width / 2, height - 4, { steps: 6 });
    const before = await top();
    await j.page.waitForTimeout(400);
    expect(await top(), 'nothing scrolls over the sidebar').toBe(before);
    // Over the page at its bottom edge: the document scrolls, and the line follows.
    await j.page.mouse.move(text.x + 60, height - 4, { steps: 6 });
    await j.page.waitForTimeout(600);
    expect(await top(), 'the document scrolled').toBeGreaterThan(before + 100);
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(1);
    await j.shot('image-drag-scrolled');
    await j.page.keyboard.press('Escape');
    await j.page.mouse.up();
    expect(await j.text()).toBe(`${long}\n`);
  });
});
