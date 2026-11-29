// A selection across blocks is drawn as whole blocks (#1368): a block the selection covers whole is
// one band across the column, under its text, and nothing inside it has a tint of its own (the
// bullets, the checkbox, inline code, the quote's marker, the lines of code); a picture in it has one
// tint, and no outline and no handles; a block covered in part keeps the text's tint; in a window
// without the focus the bands are gray. And a click on a picture draws no selection over the lines
// of text in it (#1365): the picture takes no pointer, its frame does.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

/** The "Copy out" section of the Test Drive's document, with a picture of the page's own. */
const DOC = [
  '## Before',
  '',
  'A paragraph before the selection starts in it.',
  '',
  '## Copy out',
  '',
  'The **bold** word, some `inline code`, and a plan.',
  '',
  '- First item',
  '  - Nested item',
  '- [ ] A checklist item',
  '',
  '| Left | Centered | Right |',
  '| :--- | :---: | ---: |',
  '| a | b | c |',
  '',
  '> A quote, and a line of code under it.',
  '',
  '```js',
  'const total = items.length;',
  '```',
  '',
  '![A picture](picture.png)',
  '',
  'After the picture, where the selection ends.',
  '',
].join('\n');

async function picture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 220;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#e8d9c4';
    context.fillRect(0, 0, 600, 220);
    context.fillStyle = '#333';
    context.font = '28px sans-serif';
    for (let i = 0; i < 5; i++)
      context.fillText(`A line of text in the picture ${i + 1}`, 20, 40 * (i + 1));
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('picture.png', blob);
  });
}

async function open(j: Journey): Promise<void> {
  await picture(j.page);
  await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
  await expect
    .poll(() =>
      j.page.evaluate(() => document.querySelector<HTMLImageElement>('.rl-image img')?.complete),
    )
    .toBe(true);
  await j.settle();
}

/** Selects from `from` (its start) to `to` (its start), as a drag would leave it. */
async function select(j: Journey, from: string, to: string, offset = 0): Promise<void> {
  const text = await j.cmText();
  await j.place(text.indexOf(from) + offset, text.indexOf(to));
  await j.page.evaluate(() => document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0));
  await j.settle();
}

/** What is tinted inside the blocks the selection covers whole, by the browser's own selection. */
const ownTints = (page: Page) =>
  page.evaluate(() => {
    const tinted: string[] = [];
    for (const line of document.querySelectorAll('.cm-line.rl-sel-whole')) {
      for (const el of [line, ...line.querySelectorAll('*')]) {
        const tint = getComputedStyle(el, '::selection').backgroundColor;
        if (tint !== 'rgba(0, 0, 0, 0)' && tint !== 'transparent') {
          tinted.push(`${el.tagName}.${String(el.className).split(' ')[0]}: ${tint}`);
        }
      }
      for (const el of line.querySelectorAll<HTMLElement>('.rl-code')) {
        const ground = getComputedStyle(el).backgroundColor;
        if (ground !== 'rgba(0, 0, 0, 0)') tinted.push(`inline code: ${ground}`);
      }
    }
    return tinted;
  });

const bandColor = (page: Page) =>
  page.evaluate(() => {
    const band = document.querySelector<HTMLElement>('.rl-sel-band');
    return band && getComputedStyle(band).display !== 'none'
      ? getComputedStyle(band).backgroundColor
      : null;
  });

test.describe('a selection across blocks @selection', () => {
  test('is drawn as whole blocks, a picture in it with one tint (#1368)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    await select(j, '## Copy out', 'After the picture');
    await j.shot('copy-out-selected');
    // A band for each block it covers whole but the table, whose cells are drawn selected.
    const bands = await j.page.locator('.rl-sel-band').count();
    expect(bands, 'heading, paragraph, three items, quote, code, picture').toBe(8);
    expect(await bandColor(j.page), 'the bands are drawn').not.toBeNull();
    expect(await ownTints(j.page), 'nothing inside a whole block has a tint of its own').toEqual(
      [],
    );
    const picture = await j.page.evaluate(() => {
      const frame = document.querySelector('.rl-image-frame')!;
      const img = frame.querySelector('img')!;
      return {
        whole: frame.closest('.cm-line')!.classList.contains('rl-sel-whole'),
        outline: getComputedStyle(img).outlineStyle,
        handles: Array.from(frame.querySelectorAll('.rl-image-handle')).filter(
          (handle) => getComputedStyle(handle).display !== 'none',
        ).length,
        tint: getComputedStyle(frame, '::after').backgroundColor,
        selectable: getComputedStyle(img).webkitUserSelect,
      };
    });
    expect(picture.whole, 'the picture is a whole block').toBe(true);
    expect(picture.outline, 'no outline').toBe('none');
    expect(picture.handles, 'no handles').toBe(0);
    expect(picture.tint, 'one tint over it').not.toBe('rgba(0, 0, 0, 0)');
    expect(picture.selectable, 'and none of the browser’s').toBe('none');
  });

  test('keeps the text’s tint on a block covered in part (#1368)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    await select(j, 'paragraph before the selection', 'After the picture');
    await j.shot('selected-from-mid-paragraph');
    const first = await j.page.evaluate(() =>
      Array.from(document.querySelectorAll('.cm-line'))
        .find((line) => line.textContent?.includes('A paragraph before'))!
        .classList.contains('rl-sel-whole'),
    );
    expect(first, 'the paragraph the selection starts in is not drawn whole').toBe(false);
    expect(await j.page.locator('.rl-sel-band').count()).toBeGreaterThan(0);
  });

  test('is gray in a window without the focus (#1368)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    await select(j, '## Copy out', 'After the picture');
    const active = await bandColor(j.page);
    // Another app comes to the front: the window loses the focus. A test's browser keeps it, so the
    // page is told as the app's web view tells it.
    await j.page.evaluate(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event('blur'));
    });
    await expect.poll(() => bandColor(j.page)).not.toBe(active);
    expect(await bandColor(j.page), 'still drawn').not.toBeNull();
    await j.shot('copy-out-window-inactive');
    await j.page.evaluate(() => {
      document.hasFocus = () => true;
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(() => bandColor(j.page)).toBe(active);
  });

  test('is one tint, with no lines of selection, on a picture a click selects (#1365)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    const img = j.page.locator('.rl-image img');
    await img.scrollIntoViewIfNeeded();
    const box = (await img.boundingBox())!;
    const hit = await j.page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return `${el?.tagName}.${String(el?.className).split(' ')[0]}`;
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(hit, 'the pointer over a picture is its frame’s, never the picture’s').toBe(
      'SPAN.rl-image-frame',
    );
    await j.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(j.page.locator('.rl-image-selected')).toHaveCount(1);
    expect(await j.selectedText()).toBe('![A picture](picture.png)');
    expect(await img.evaluate((el) => getComputedStyle(el).webkitUserSelect)).toBe('none');
    await j.shot('picture-clicked');
  });
});
