// Resizing an image (#526): while the pointer is over it, a handle shows on its left and on its right
// edge; a drag on either resizes it, its aspect kept; the size is in the file as an `<img>` tag's
// width, and a document that holds it draws it so again; one Undo takes the size back. With Track
// Changes on the new size is a substitution of the image. The page has no files: its development
// build has a stand-in for them (`window.__redlinesImages`, `DevImages` in `src/host.ts`).

import type { Locator, Page } from '@playwright/test';
import { expect, test, type Journey, type Start } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  'Intro line before the picture.',
  '',
  '![A red square](red.png)',
  '',
  'The end.',
  '',
].join('\n');

/** The same picture, centered: it grows at both edges, and has a handle on each (#1866). */
const CENTERED = DOC.replace(
  '![A red square](red.png)',
  '<img src="red.png" alt="A red square" align="center">',
);

/** Saves a flat-colored image `width` × `height` at `path`, as another app would. */
async function save(page: Page, path: string, color: string, width: number, height: number) {
  await page.evaluate(
    async ({ path, color, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#fff';
      context.font = '28px sans-serif';
      context.fillText(`${width} × ${height}`, 24, height / 2);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace(path, blob);
    },
    { path, color, width, height },
  );
}

/** The drawn image's width on the page, in px. */
const width = (image: Locator) => image.evaluate((img) => img.getBoundingClientRect().width);

/** A document with the picture, the caret away from it so that it is drawn, ready to resize. */
async function open(
  start: Start,
  tracking: boolean,
  doc = DOC,
  scheme: 'light' | 'dark' = 'light',
) {
  const j = await start({ tracking: false, view: 'redlines', scheme });
  // The picture is 400 px wide as it is drawn at any text size (a width is in px at 100%).
  const scale = j.options.textSize;
  await save(j.page, 'red.png', '#c0392b', 400 / scale, 200 / scale);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
  await j.caretAtEnd();
  if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
  const image = j.page.locator('.rl-image img');
  await expect(image).toHaveCount(1);
  await expect.poll(() => width(image)).toBeGreaterThan(100);
  return { j, image, scale };
}

/**
 * The drawn image's width once it holds: two reads a frame apart that agree. Just after an edit the
 * picture's line can be drawn again (its room counted again) and the picture loaded into its new
 * widget, and a width read in between is a width it is about to leave (#1850).
 */
async function settledWidth(j: Journey, image: Locator): Promise<number> {
  let last = -1;
  for (let tries = 0; tries < 40; tries++) {
    await j.settle();
    const now = await width(image);
    if (now > 0 && Math.abs(now - last) < 0.5) return now;
    last = now;
  }
  throw new Error(`the picture's width never held: ${last}`);
}

/** Where the handle on `side` stands now: its box, read again until it is there (#1850). */
async function handleAt(j: Journey, side: 'left' | 'right') {
  const handle = j.page.locator(`.rl-image-handle-${side}`);
  // The handle shows once the pointer is over the picture, where its last layout put it.
  await expect(handle).toBeVisible();
  let box = await handle.boundingBox();
  for (let tries = 0; !box && tries < 20; tries++) {
    await j.settle();
    box = await handle.boundingBox();
  }
  expect(box, `the ${side} handle is on the page`).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/**
 * Drags the handle on `side` of the image by `dx` px, as a person does: down, moves, up. It aims
 * once the picture has settled, and it holds the handle only when the press began a resize: a press
 * that landed as the picture's widget was drawn again is let go and made again once, as a hand that
 * feels nothing move takes hold again, and the report says so (#1850).
 */
async function drag(j: Journey, side: 'left' | 'right', dx: number) {
  const image = j.page.locator('.rl-image img');
  const resizing = j.page.locator('.rl-image-resizing');
  let at: { x: number; y: number };
  for (let tries = 0; ; tries++) {
    await settledWidth(j, image);
    await image.hover({ force: true });
    at = await handleAt(j, side);
    await j.page.mouse.move(at.x, at.y);
    await j.page.mouse.down();
    // The resize may begin a frame after the press: a miss only when it hasn't begun after a while.
    const began = await expect
      .poll(() => resizing.count(), { timeout: 500 })
      .toBe(1)
      .then(
        () => true,
        () => false,
      );
    if (began) break;
    await j.page.mouse.up();
    // One press made again, and said in the report: a lost first press is a fault a person feels,
    // so a run that needed one shows it (a second loss fails).
    expect(tries, `a press on the ${side} handle begins a resize`).toBe(0);
    const note = `a press on the ${side} handle began no resize, and was made again`;
    test.info().annotations.push({ type: 'press-retried', description: note });
    console.log(`[image-resize] ${note}`);
  }
  await j.page.mouse.move(at.x + dx / 2, at.y, { steps: 4 });
  await j.page.mouse.move(at.x + dx, at.y, { steps: 4 });
  // Still held at the end of the moves: the drag wasn't let go of on the way.
  await expect(resizing, `the ${side} handle is still held`).toHaveCount(1);
  // Let go, and the page settles before the next step, as a hand takes a moment before it presses
  // again: a press in the first milliseconds after the new size is written was lost now and then
  // at 200% text size (#1857).
  const release = async () => {
    await j.page.mouse.up();
    await expect(resizing).toHaveCount(0);
    await j.settle();
  };
  return { at, release };
}

test.describe('resizing an image @blocks', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the handles show just outside the two edges while the pointer is over the image (${scheme})`, async ({
      start,
    }) => {
      const { j, image } = await open(start, false, CENTERED, scheme);
      const handles = j.page.locator('.rl-image-handle');
      await expect(handles).toHaveCount(2);
      // Away from the image they are drawn but not shown.
      await j.page.mouse.move(2, 2);
      for (const handle of await handles.all()) await expect(handle).toHaveCSS('opacity', '0');
      await j.shot(`image-resize-at-rest-${scheme}`);
      await image.hover({ force: true });
      for (const handle of await handles.all()) await expect(handle).toHaveCSS('opacity', '1');
      // Beside the image's own left and right edges, and nowhere else: never over the picture (#676).
      const [box, left, right] = await Promise.all([
        image.boundingBox(),
        j.page.locator('.rl-image-handle-left').boundingBox(),
        j.page.locator('.rl-image-handle-right').boundingBox(),
      ]);
      expect(
        Math.abs(left!.x + left!.width - box!.x),
        'the left handle ends at the left edge',
      ).toBeLessThan(2);
      expect(
        Math.abs(right!.x - (box!.x + box!.width)),
        'the right handle starts at the right edge',
      ).toBeLessThan(2);
      expect(left!.width, 'wide enough to grab').toBeGreaterThanOrEqual(12);
      await j.shot(`image-resize-hover-${scheme}`);
    });
  }

  test('an image as wide as the column has its handles in the margin, where they can be grabbed', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await save(j.page, 'red.png', '#c0392b', 1600, 300);
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), CENTERED);
    await j.caretAtEnd();
    const image = j.page.locator('.rl-image img');
    await expect.poll(() => width(image)).toBeGreaterThan(600);
    await image.hover({ force: true });
    for (const side of ['left', 'right'] as const) {
      const box = (await j.page.locator(`.rl-image-handle-${side}`).boundingBox())!;
      const top = await j.page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.className ?? '',
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      );
      expect(top, `the ${side} handle is what is under the pointer on it`).toContain(
        'rl-image-handle',
      );
    }
    await j.shot('image-resize-full-column');
  });

  test('an image in a line of text has its handles beside it, as tall as it', async ({ start }) => {
    const { j, image } = await open(
      start,
      false,
      'Words before ![A red square](red.png) and words after it, in one line.\n',
    );
    await image.hover({ force: true });
    const [box, left, right] = await Promise.all([
      image.boundingBox(),
      j.page.locator('.rl-image-handle-left').boundingBox(),
      j.page.locator('.rl-image-handle-right').boundingBox(),
    ]);
    for (const handle of [left!, right!]) {
      expect(Math.abs(handle.height - box!.height), 'as tall as the image').toBeLessThan(3);
      expect(Math.abs(handle.y - box!.y), 'level with it').toBeLessThan(3);
    }
    expect(Math.abs(left!.x + left!.width - box!.x)).toBeLessThan(2);
    expect(Math.abs(right!.x - (box!.x + box!.width))).toBeLessThan(2);
    await j.shot('image-resize-inline');
  });

  test('a drag resizes the image, the size is in the file, and one Undo takes it back', async ({
    start,
  }) => {
    const { j, image, scale } = await open(start, false);
    const before = await width(image);
    expect(await j.text()).toContain('![A red square](red.png)');

    // An image with no alignment stands at the left and has one handle, at its right edge, which
    // follows the pointer (#1866).
    await image.hover({ force: true });
    await expect(j.page.locator('.rl-image-handle')).toHaveCount(1);
    await expect(j.page.locator('.rl-image-handle')).toHaveClass(/rl-image-handle-right/);
    // Half the width it is drawn at, whatever the text size.
    const less = Math.round(before / 2);
    const held = await drag(j, 'right', -less);
    await j.shot('image-resize-dragging');
    // Live: the image is narrower before anything is written, and the file is as it was.
    await expect.poll(() => width(image)).toBeCloseTo(before - less, -1);
    expect(await j.text()).toContain('![A red square](red.png)');
    await held.release();

    const text = await j.text();
    const written = /<img src="red\.png" alt="A red square" width="(\d+)">/.exec(text);
    expect(written, `the file holds the tag: ${text}`).not.toBeNull();
    const size = Number(written![1]);
    expect(
      Math.abs(size * scale - (before - less)),
      'the width written, at the text size, is the width drawn',
    ).toBeLessThan(4 * scale);
    await expect.poll(() => width(image)).toBeCloseTo(size * scale, -1);
    // The aspect is kept: the picture is twice as wide as high.
    const box = (await image.boundingBox())!;
    expect(Math.abs(box.width / box.height - 2)).toBeLessThan(0.05);
    await j.shot('image-resize-done');

    // One Undo gives the old size back, and one Redo the new one.
    await j.press('ControlOrMeta+z');
    expect(await j.text()).toContain('![A red square](red.png)');
    await expect.poll(() => width(image)).toBeCloseTo(before, -1);
    await j.press('ControlOrMeta+Shift+z');
    expect(await j.text()).toBe(text);

    // A document that holds the tag draws it at that size: a reload keeps it.
    await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), text);
    await j.caretAtEnd();
    await expect.poll(() => width(j.page.locator('.rl-image img'))).toBeCloseTo(size * scale, -1);
    await j.shot('image-resize-reloaded');
  });

  test('the left handle drags the other way, and a drag to the image’s own size gives it back', async ({
    start,
  }) => {
    const { j, image, scale } = await open(
      start,
      false,
      DOC.replace(
        '![A red square](red.png)',
        '<img src="red.png" alt="A red square" width="150" align="center">',
      ),
    );
    await expect.poll(() => width(image)).toBeCloseTo(150 * scale, -1);
    // Dragging the left handle to the left makes it wider.
    let held = await drag(j, 'left', -60);
    await held.release();
    const written = Number(/width="(\d+)"/.exec(await j.text())![1]) * scale;
    expect(written).toBeGreaterThan(250);
    // Its handles stand where the new width puts them before the next drag takes one.
    await expect.poll(() => width(image)).toBeCloseTo(written, -1);
    // Dragged back to 400 px, the size of the picture, it has no width again; centered, it stays a
    // tag. The distance is from the width the picture settled at, as a hand aims from what it sees.
    const wider = await settledWidth(j, image);
    held = await drag(j, 'right', (400 - wider) / 2);
    await held.release();
    expect(await j.text()).toContain('<img src="red.png" alt="A red square" align="center">');
    await j.shot('image-resize-own-size');
  });

  test('a second drag right after the first, held a moment, resizes too (#1857)', async ({
    start,
  }) => {
    const { j, image, scale } = await open(start, false);
    // The first drag writes a width; the pictures' rooms are counted again a moment later, which
    // drew the picture's line again and let go of a handle held by then.
    await drag(j, 'right', -80);
    await j.page.mouse.up();
    const after = await width(image);
    const handle = (await j.page.locator('.rl-image-handle-right').boundingBox())!;
    const at = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await j.page.mouse.move(at.x, at.y);
    await j.page.mouse.down();
    // Held past the moment the rooms are counted (250 ms after the edit).
    await j.page.waitForTimeout(400);
    await j.page.mouse.move(at.x - 20, at.y, { steps: 4 });
    await j.page.mouse.move(at.x - 40, at.y, { steps: 4 });
    expect(await width(image), 'narrower while it is held').toBeLessThan(after - 30);
    await j.page.mouse.up();
    await j.settle();
    const written = Number(/width="(\d+)"/.exec(await j.text())?.[1]);
    expect(written * scale, 'the second width is written').toBeLessThan(after - 30);
  });

  test('with Track Changes on the new size is a substitution of the image', async ({ start }) => {
    const { j, image } = await open(start, true);
    const held = await drag(j, 'right', -160);
    await held.release();
    const text = await j.text();
    expect(text).toMatch(/<!--sub \w{4} !\[A red square\]\(red\.png\)-->/);
    expect(text).toMatch(/<img src="red\.png" alt="A red square" width="\d+">/);
    await expect.poll(() => width(image)).toBeLessThan(300);
    await j.shot('image-resize-tracked');
  });

  // #1197: the old source struck through, as raw Markdown, was drawn above the picture.
  for (const scheme of ['light', 'dark'] as const) {
    test(`a tracked resize draws the picture at its new size with a bar and a card, and no raw source (${scheme})`, async ({
      start,
    }) => {
      const { j, image } = await open(start, true, DOC, scheme);
      const before = await width(image);
      const held = await drag(j, 'right', -80);
      await held.release();
      await expect.poll(() => width(image)).toBeLessThan(before - 40);
      const shown = () => j.page.locator('.cm-content').innerText();
      for (const view of ['redlines', 'simple', 'clean'] as const) {
        await j.page.evaluate((mode) => window.__redlines!.editor.setViewMode(mode), view);
        await j.caretAtEnd();
        await expect(image, `the picture is drawn (${view})`).toHaveCount(1);
        const text = await shown();
        expect(text, `no raw source in ${view}`).not.toContain('![');
        expect(text, `no raw source in ${view}`).not.toContain('red.png');
        expect(text, `no raw source in ${view}`).not.toContain('<!--');
        if (view !== 'clean') {
          await expect(j.page.locator('.rl-bar-seg').first(), `a bar (${view})`).toBeVisible();
        }
        await j.shot(`image-resize-tracked-${view}-${scheme}`);
      }
      await j.page.evaluate(() => window.__redlines!.editor.setViewMode('simple'));
      const bar = (await j.page.locator('.rl-bar-seg').first().boundingBox())!;
      await j.page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
      // #1156: a click on a bar in Simple goes back to Redlines and opens no card; the card of a
      // change comes from the change itself: in Redlines, the pointer over the resized picture.
      await j.settle();
      expect(
        await j.page.evaluate(() => window.__redlines!.editor.getUiState()['view']),
        'the bar in Simple goes back to Redlines',
      ).toBe('redlines');
      await expect(j.page.locator('.rl-card'), 'the bar opens no card').toHaveCount(0);
      await image.hover({ force: true });
      const card = j.page.locator('.rl-card');
      await expect(
        card,
        'the pointer over the resized picture opens the change’s card',
      ).toBeVisible();
      await expect(card).toContainText('Resized picture');
      await j.shot(`image-resize-tracked-card-${scheme}`);
    });
  }
});
