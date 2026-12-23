// Pictures in list items (build 25's notes, #2333, #2334, #2335): a right-click opens the Image
// menu, the handle at the top left shows, a press and drag on the picture or on its handle always
// moves the line it is in as blocks move (never a selection of the text, never the page's own drag),
// and the size pill of a resize reads as it does outside a list. The page has no files: its
// development build has a stand-in for them (`window.__redlinesImages`).

import type { Locator, Page } from '@playwright/test';
import { expect, test, type Journey, type Scheme, type Start } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
    /** How many times the page's own drag began. */
    __pageDrags?: number;
  }
}

const PICTURE = '![A red square](red.png)';
const SHAPES = {
  'among the words of an item': `Intro line.\n\n- First item.\n- Text ${PICTURE} in an item.\n- Last item.\n\nThe end.\n`,
  'alone in an item': `Intro line.\n\n- First item.\n- ${PICTURE}\n- Last item.\n\nThe end.\n`,
  'on a line of its own in an item': `Intro line.\n\n- First item.\n- Second item.\n\n  ${PICTURE}\n- Last item.\n\nThe end.\n`,
  'in a nested item': `Intro line.\n\n- First item.\n  - Text ${PICTURE} nested.\n- Last item.\n\nThe end.\n`,
} as const;

async function save(page: Page, width: number, height: number) {
  await page.evaluate(
    async ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('red.png', blob);
    },
    { width, height },
  );
}

/** The document with the picture drawn 160 px wide, the caret away from it. */
async function open(start: Start, doc: string, scheme: Scheme = 'light') {
  const j = await start({ tracking: false, view: 'redlines', scheme });
  const scale = j.options.textSize;
  await save(j.page, 160 / scale, 80 / scale);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
  await j.caretAtEnd();
  const image = j.page.locator('.rl-image img');
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
    .toBeGreaterThan(50);
  await j.page.evaluate(() => {
    window.__pageDrags = 0;
    document.addEventListener('dragstart', () => (window.__pageDrags! += 1), true);
  });
  return { j, image };
}

const imageMenu = (j: Journey) => j.page.locator('.rl-toolbar-menu[aria-label="Image"]');

/** The selection's ends in the text. */
const selection = (j: Journey): Promise<number[]> =>
  j.page.evaluate(() => {
    const { main } = window.__redlines!.editor.view.state.selection;
    return [Math.min(main.anchor, main.head), Math.max(main.anchor, main.head)];
  });

/** Presses at the middle of `target`, drags down to the end of the document, and lets go there. */
async function dragDown(j: Journey, target: Locator) {
  const box = (await target.boundingBox())!;
  const end = (await j.page.locator('.cm-content .cm-line', { hasText: 'The end' }).boundingBox())!;
  await j.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await j.page.mouse.down();
  await j.page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2 + 20, { steps: 4 });
  await j.page.mouse.move(end.x + 40, end.y + end.height + 8, { steps: 8 });
  const during = await j.page.evaluate(() => ({
    drop: document.querySelectorAll('.rl-drop-line').length,
    grabbing: getComputedStyle(document.querySelector('.cm-content')!).cursor,
    pageDrags: window.__pageDrags,
  }));
  await j.page.mouse.up();
  return during;
}

for (const [shape, doc] of Object.entries(SHAPES)) {
  const from = doc.indexOf(PICTURE);

  test.describe(`a picture ${shape} @blocks`, () => {
    for (const scheme of ['light', 'dark'] as const) {
      test(`a right-click opens the Image menu, and the handle shows (${scheme})`, async ({
        start,
      }) => {
        const { j, image } = await open(start, doc, scheme);
        await image.hover({ force: true });
        await expect(j.page.locator('.rl-image-move')).toHaveCSS('opacity', '1');
        await image.click({ button: 'right', force: true });
        await expect(imageMenu(j)).toBeVisible();
        expect(await selection(j)).toEqual([from, from + PICTURE.length]);
        expect(await j.text(), 'nothing changed').toBe(doc);
        await j.shot(`list-picture-menu-${scheme}`);
      });
    }

    test('a drag on the picture moves its line, every time, selected or not', async ({ start }) => {
      const { j, image } = await open(start, doc);
      for (let round = 0; round < 4; round++) {
        // Twice from a picture that isn't selected, twice from one a click selected.
        if (round >= 2) await image.click({ force: true });
        const during = await dragDown(j, j.page.locator('.rl-image-frame'));
        expect(during.drop, `round ${round}: a line shows where it goes`).toBe(1);
        expect(during.grabbing, `round ${round}: the closed hand`).toBe('grabbing');
        expect(during.pageDrags, `round ${round}: never the page's own drag`).toBe(0);
        expect(await j.text(), `round ${round}: the block moved`).not.toBe(doc);
        await j.press('Meta+z');
        expect(await j.text(), `round ${round}: Undo puts it back`).toBe(doc);
        await j.caretAtEnd();
      }
      await j.shot('list-picture-dragged-back');
    });

    test('a drag on its handle moves its line, every time', async ({ start }) => {
      const { j, image } = await open(start, doc);
      for (let round = 0; round < 3; round++) {
        await image.hover({ force: true });
        const handle = j.page.locator('.rl-image-move');
        await expect(handle).toHaveCSS('opacity', '1');
        const during = await dragDown(j, handle);
        expect(during.drop, `round ${round}`).toBe(1);
        expect(during.pageDrags, `round ${round}`).toBe(0);
        expect(await j.text(), `round ${round}: the block moved`).not.toBe(doc);
        await j.press('Meta+z');
        expect(await j.text()).toBe(doc);
        await j.caretAtEnd();
      }
    });

    test('the size pill of a resize holds its text, as outside a list', async ({ start }) => {
      const { j, image } = await open(start, doc);
      await image.hover({ force: true });
      const handle = j.page.locator('.rl-image-handle-right');
      const box = (await handle.boundingBox())!;
      await j.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await j.page.mouse.down();
      await j.page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 4 });
      const pill = await j.page.evaluate(() => {
        const badge = document.querySelector<HTMLElement>('.rl-image-badge')!;
        const range = document.createRange();
        range.selectNodeContents(badge);
        const text = range.getBoundingClientRect();
        const box = badge.getBoundingClientRect();
        return { left: box.left, right: box.right, textLeft: text.left, textRight: text.right };
      });
      expect(pill.textLeft, 'the text starts in the pill').toBeGreaterThan(pill.left);
      expect(pill.textRight, 'and ends in it').toBeLessThan(pill.right);
      expect(pill.right - pill.left, 'the pill is as wide as its text and padding').toBeGreaterThan(
        pill.textRight - pill.textLeft + 10,
      );
      await j.shot('list-picture-resize-pill');
      await j.page.mouse.up();
    });
  });
}

test('among a paragraph’s words, a picture has no handle, and a drag selects text as before @blocks', async ({
  start,
}) => {
  const doc = `Intro line.\n\nText ${PICTURE} in a line.\n\nThe end.\n`;
  const { j, image } = await open(start, doc);
  await image.hover({ force: true });
  await expect(j.page.locator('.rl-image-move')).toBeHidden();
  const during = await dragDown(j, j.page.locator('.rl-image-frame'));
  expect(during.drop, 'no block moves').toBe(0);
  expect(await j.text()).toBe(doc);
  // The Image menu opens on a right-click, its alignments off with their reason.
  await image.click({ button: 'right', force: true });
  await expect(imageMenu(j)).toBeVisible();
});
