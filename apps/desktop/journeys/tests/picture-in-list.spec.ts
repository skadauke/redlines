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
  'in an item with items under it': `Intro line.\n\n- First item.\n- Text ${PICTURE} in an item.\n  - Sub one.\n  - Sub two.\n- Last item.\n\nThe end.\n`,
} as const;

/** Each document after its picture's block is dropped below the last line. */
const MOVED: Record<keyof typeof SHAPES, string> = {
  // The item goes to the list's last gap: an item moves among its list's items.
  'among the words of an item': `Intro line.\n\n- First item.\n- Last item.\n- Text ${PICTURE} in an item.\n\nThe end.\n`,
  'alone in an item': `Intro line.\n\n- First item.\n- Last item.\n- ${PICTURE}\n\nThe end.\n`,
  'on a line of its own in an item': `Intro line.\n\n- First item.\n- Last item.\n- Second item.\n\n  ${PICTURE}\n\nThe end.\n`,
  // An item alone in its list moves as that list does with ⌥↑ and ⌥↓: its one place is above the
  // item it is in (\`blockRunAt\`).
  'in a nested item': `Intro line.\n\n  - Text ${PICTURE} nested.\n- First item.\n- Last item.\n\nThe end.\n`,
  // The items under it go with it.
  'in an item with items under it': `Intro line.\n\n- First item.\n- Last item.\n- Text ${PICTURE} in an item.\n  - Sub one.\n  - Sub two.\n\nThe end.\n`,
};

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
async function open(start: Start, doc: string, scheme: Scheme = 'light', tracking = false) {
  const j = await start({ tracking, view: 'redlines', scheme });
  const scale = j.options.textSize;
  await save(j.page, 160 / scale, 80 / scale);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
  if (tracking) {
    // Another document is opened with Track Changes as the person left it: on, for this one.
    await j.page.evaluate(() => window.__redlines!.editor.setTracking(true, { inFile: false }));
    expect(await j.page.evaluate(() => window.__redlines!.editor.getUiState()['tracking'])).toBe(
      true,
    );
  }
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

/** An item that holds Bo's pending insertion, with its ledger. */
const BO_DOC =
  `Intro line.\n\n- First item.\n- Text <!--ins b0b0-->new <!--/b0b0-->${PICTURE} in an item.\n- Last item.\n\nThe end.\n\n` +
  '<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  b0b0: {by: bo, at: 2026-10-13T22:30Z}\n-->\n';

const imageMenu = (j: Journey) => j.page.locator('.rl-toolbar-menu[aria-label="Image"]');

/** The selection's ends in the text. */
const selection = (j: Journey): Promise<number[]> =>
  j.page.evaluate(() => {
    const { main } = window.__redlines!.editor.view.state.selection;
    return [Math.min(main.anchor, main.head), Math.max(main.anchor, main.head)];
  });

/** Presses at the middle of `target`, drags below the last line, and lets go there. */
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

for (const [shape, doc] of Object.entries(SHAPES) as [keyof typeof SHAPES, string][]) {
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
        const moved = await j.text();
        if (process.env.SHOW_MOVED)
          console.log('MOVED', JSON.stringify(shape), JSON.stringify(moved));
        expect(moved, `round ${round}: the item moved below the last line`).toBe(MOVED[shape]);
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
        expect(await j.text(), `round ${round}: the item moved below the last line`).toBe(
          MOVED[shape],
        );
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
  // The text from the picture down to where the drag ended is selected.
  const [from, to] = await selection(j);
  expect(from, 'the selection starts at the picture').toBeGreaterThanOrEqual(doc.indexOf('Text'));
  expect(from).toBeLessThanOrEqual(doc.indexOf(PICTURE) + PICTURE.length);
  expect(to, 'and runs down to the last line').toBeGreaterThan(doc.indexOf('The end.'));
  // The Image menu opens on a right-click, its alignments off with their reason.
  await image.click({ button: 'right', force: true });
  await expect(imageMenu(j)).toBeVisible();
});

test('with Track Changes on, a drag moves an item that holds Bo’s insertion as one change of Ada’s, and his stays his @blocks', async ({
  start,
}) => {
  const doc = BO_DOC;
  const { j } = await open(start, doc, 'light', true);
  const during = await dragDown(j, j.page.locator('.rl-image-frame'));
  expect(during.drop).toBe(1);
  const moved = await j.text();
  if (process.env.SHOW_MOVED) console.log('MOVED-BO', JSON.stringify(moved));
  const [body = '', ledger = ''] = moved.split('<!-- redlines');
  // Bo's insertion is live once, at the item's new place, the list's end; the old place holds
  // it only in the old text of Ada's deletion.
  expect(body.match(/<!--ins b0b0-->/g)).toHaveLength(1);
  expect(body.indexOf('<!--ins b0b0-->')).toBeGreaterThan(body.indexOf('Last item.'));
  // His ledger entry: see the next test.
  // Ada's marks are one move: one group.
  const ada = [...ledger.matchAll(/^ {2}(\w{4}): \{by: ada[^}]*\}/gm)].map((m) => m[0]);
  expect(ada.length).toBeGreaterThan(0);
  const groups = new Set(ada.map((line) => /group: (\w+)/.exec(line)?.[1] ?? line));
  expect(groups.size, ada.join('\n')).toBe(1);
  await j.press('Meta+z');
  expect(await j.text(), 'Undo gives the file back byte for byte').toBe(doc);
});

// A tracked move of a block that holds another person's insertion (⌥↓ as much as a drag) leaves
// their marker live in the moved copy but drops their entry from the ledger: the same at the base
// with ⌥↓, reported with this PR. Marked as failing, so that the fix turns this red.
test.fail(
  'with Track Changes on, Bo’s ledger entry stays after the move @blocks',
  async ({ start }) => {
    const { j } = await open(start, BO_DOC, 'light', true);
    await dragDown(j, j.page.locator('.rl-image-frame'));
    const [, ledger = ''] = (await j.text()).split('<!-- redlines');
    expect(ledger).toContain('b0b0: {by: bo, at: 2026-10-13T22:30Z}');
  },
);
