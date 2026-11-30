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

/** Struck blocks, as the struck check draws them (`src/struck-check.ts`): a deleted paragraph, a
 * deleted item, a replaced heading and paragraph, deleted twins. */
const STRUCK = `# Struck blocks

Before the deleted paragraph.

<!--del b2b2 This paragraph was deleted whole.\\n\\n-->

After the deleted paragraph.

- Item one
- <!--del c3c3 Item two, deleted\\n- -->
  Item three
- Item four

## <!--sub d4d4 Old heading text-->New heading text<!--/d4d4-->

Between the heading and the paragraph.

<!--sub f5f5 The old paragraph says that the importer reads every file.-->

The new paragraph says that records are produced by a nightly batch job.<!--/f5f5-->

Between the paragraph and the twins.

<!--del h7h7 Twin words.\\n\\n-->

Between the twins.

<!--del j8j8 Twin words.\\n\\n-->

Last paragraph.

<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
  bo: {name: Bo Chen}
marks:
  b2b2: {by: bo, at: 2026-10-31T09:30Z}
  c3c3: {by: ada, at: 2026-10-31T09:31Z}
  d4d4: {by: ada, at: 2026-10-31T09:32Z}
  f5f5: {by: ada, at: 2026-10-31T09:33Z}
  h7h7: {by: ada, at: 2026-10-31T09:35Z}
  j8j8: {by: bo, at: 2026-10-31T09:36Z}
-->
`;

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

async function open(j: Journey, doc = DOC): Promise<void> {
  await picture(j.page);
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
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

/**
 * The colors down the right edge of each band, where no text reaches, as the screen shows them: one
 * color for each band, when nothing inside it has a tint of its own (the browser's tint over a part
 * of a block stacked a darker band over it, #1368).
 */
const bandEdges = async (page: Page) => {
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${data}`)).blob(),
    );
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / window.innerWidth;
    return Array.from(document.querySelectorAll('.rl-sel-band'), (band) => {
      const box = band.getBoundingClientRect();
      const colors = new Set<string>();
      const top = Math.max(box.top, 0) + 2;
      const bottom = Math.min(box.bottom, window.innerHeight) - 2;
      for (let y = top; y < bottom; y += 2) {
        const [r, g, b] = context.getImageData(
          Math.round((box.right - 3) * scale),
          Math.round(y * scale),
          1,
          1,
        ).data;
        colors.add([r, g, b].map((c) => Math.round(c! / 8) * 8).join(','));
      }
      return { top: Math.round(box.top), colors: [...colors] };
    }).filter((band) => band.colors.length > 0);
  }, shot);
};

/** The bands whose edge shows more than one color: something inside them is tinted over them. */
const stacked = async (page: Page) =>
  (await bandEdges(page)).filter((band) => band.colors.length > 1);

const bandColor = (page: Page) =>
  page.evaluate(() => {
    const band = document.querySelector<HTMLElement>('.rl-sel-band');
    return band && getComputedStyle(band).display !== 'none'
      ? getComputedStyle(band).backgroundColor
      : null;
  });

/**
 * The stretches between the first band's top and the last band's bottom that nothing selected
 * covers: no band, and no table, whose cells are drawn selected. Empty when the selection reads as
 * one region (#1572).
 */
const whiteBetween = (page: Page) =>
  page.evaluate(() => {
    const spans: [number, number][] = [];
    for (const band of document.querySelectorAll('.rl-sel-band')) {
      const box = band.getBoundingClientRect();
      spans.push([box.top, box.bottom]);
    }
    const first = spans.length ? Math.min(...spans.map(([top]) => top)) : 0;
    const last = spans.length ? Math.max(...spans.map(([, bottom]) => bottom)) : 0;
    for (const table of document.querySelectorAll('.cm-content > .rl-tbl-scroll')) {
      const box = table.getBoundingClientRect();
      if (box.top >= first && box.bottom <= last) spans.push([box.top, box.bottom]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const found: [number, number][] = [];
    let reach = spans[0]?.[1] ?? 0;
    for (const [top, bottom] of spans.slice(1)) {
      if (top > reach + 0.5) found.push([Math.round(reach), Math.round(top)]);
      reach = Math.max(reach, bottom);
    }
    return found;
  });

/** Where the text of the drawn line that holds `text` ends and starts, without its room around. */
const textEdges = (page: Page, text: string) =>
  page.evaluate((needle) => {
    const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
      el.textContent?.includes(needle),
    )!;
    const box = line.getBoundingClientRect();
    const style = getComputedStyle(line);
    return {
      top: box.top + (parseFloat(style.paddingTop) || 0),
      bottom: box.bottom - (parseFloat(style.paddingBottom) || 0),
    };
  }, text);

/**
 * The stretches from the text of the line that holds \`first\` to the text of the line that holds
 * \`last\` that nothing selected covers: the text of those two lines, a band, or a table (#1572).
 */
const whiteFrom = (page: Page, first: string, last: string) =>
  page.evaluate(
    ([from, to]) => {
      const textOf = (needle: string): [number, number] => {
        const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
          el.textContent?.includes(needle),
        )!;
        const box = line.getBoundingClientRect();
        const style = getComputedStyle(line);
        return [
          box.top + (parseFloat(style.paddingTop) || 0),
          box.bottom - (parseFloat(style.paddingBottom) || 0),
        ];
      };
      const start = textOf(from!);
      const end = textOf(to!);
      const spans: [number, number][] = [start, end];
      for (const el of document.querySelectorAll('.rl-sel-band, .cm-content > .rl-tbl-scroll')) {
        const box = el.getBoundingClientRect();
        spans.push([box.top, box.bottom]);
      }
      spans.sort((a, b) => a[0] - b[0]);
      const found: [number, number][] = [];
      let reach = spans[0]![1];
      for (const [top, bottom] of spans.slice(1)) {
        if (top > start[1] - 1 && top > reach + 0.5 && top < end[0] + 1) {
          found.push([Math.round(reach), Math.round(top)]);
        }
        reach = Math.max(reach, bottom);
      }
      return found;
    },
    [first, last],
  );

/** The first band's top and the last band's bottom. */
const bandEnds = (page: Page) =>
  page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('.rl-sel-band'), (band) =>
      band.getBoundingClientRect(),
    );
    return {
      top: Math.min(...boxes.map((b) => b.top)),
      bottom: Math.max(...boxes.map((b) => b.bottom)),
    };
  });

test.describe('a selection across blocks @selection', () => {
  test('is one region: the bands fill the space between the blocks (#1572)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    // The picture at half its size, so that the whole region is in the window.
    await open(
      j,
      DOC.replace(
        '![A picture](picture.png)',
        '<img src="picture.png" alt="A picture" width="300">',
      ),
    );
    await select(j, '## Copy out', 'After the picture');
    await j.shot('selected-across-blocks');
    expect(await bandColor(j.page), 'the bands are drawn').not.toBeNull();
    expect(await whiteBetween(j.page), 'no white between the bands, or the table’s cells').toEqual(
      [],
    );
    await j.baseline('selection-across-blocks');
  });

  test('reaches the blocks it starts and ends in, which keep the text’s tint (#1572)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    const text = await j.cmText();
    await j.place(
      text.indexOf('paragraph before the selection'),
      text.indexOf('After the picture') + 6,
    );
    await j.page.evaluate(() =>
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0),
    );
    await j.settle();
    await j.shot('selected-from-mid-paragraph-to-mid-paragraph');
    expect(await whiteBetween(j.page), 'no white between the bands, or the table’s cells').toEqual(
      [],
    );
    const above = await textEdges(j.page, 'A paragraph before');
    const below = await textEdges(j.page, 'After the picture, where');
    const ends = await bandEnds(j.page);
    expect(ends.top, 'the band starts where the text of the block above it ends').toBeCloseTo(
      above.bottom,
      0,
    );
    expect(ends.bottom, 'and ends where the text of the block below it starts').toBeCloseTo(
      below.top,
      0,
    );
  });

  test('joins the text it starts in to a table below it, and the table to what follows (#1572)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const doc = [
      'First paragraph, where the selection starts in it.',
      '',
      '| One | Two |',
      '| --- | --- |',
      '| a | b |',
      '',
      'Second paragraph, covered whole.',
      '',
      '| Three | Four |',
      '| --- | --- |',
      '| c | d |',
      '',
      'Last paragraph, where the selection ends in it.',
      '',
    ].join('\n');
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
    await j.settle();
    const text = await j.cmText();
    await j.place(
      text.indexOf('paragraph, where the selection starts'),
      text.indexOf('Last paragraph') + 8,
    );
    await j.page.evaluate(() =>
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0),
    );
    await j.settle();
    await j.shot('selected-through-tables');
    expect(
      await whiteFrom(j.page, 'First paragraph', 'Last paragraph'),
      'no white between the two paragraphs’ text, the bands and the tables',
    ).toEqual([]);
  });

  test('is drawn as whole blocks, a picture in it with one tint (#1368)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    await select(j, '## Copy out', 'After the picture');
    await j.shot('copy-out-selected');
    // One band above the table, whose cells are drawn selected, and one below it: the blocks
    // between are one region, with the space between them (#1572).
    const bands = await j.page.locator('.rl-sel-band').count();
    expect(bands, 'one band above the table and one below it').toBe(2);
    expect(await bandColor(j.page), 'the bands are drawn').not.toBeNull();
    expect(await stacked(j.page), 'nothing inside a whole block has a tint of its own').toEqual([]);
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

  test('is gray in an editor that has lost the focus, as a table’s cells are (#1368, #1470)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    await select(j, '## Copy out', 'After the picture');
    const active = await bandColor(j.page);
    const cells = () =>
      j.page.evaluate(() => {
        const cell = document.querySelector('.rl-tc:has(.rl-sel)');
        return cell ? getComputedStyle(cell).backgroundImage : null;
      });
    // The keyboard goes elsewhere: another field, another window.
    await j.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect.poll(() => bandColor(j.page)).not.toBe(active);
    const inactive = await bandColor(j.page);
    expect(inactive, 'still drawn').not.toBeNull();
    expect(await cells(), 'the gray of the table’s cells').toContain(inactive!);
    await j.shot('copy-out-unfocused');
    await j.page.evaluate(() => window.__redlines!.editor.view.focus());
    await expect.poll(() => bandColor(j.page)).toBe(active);
  });

  test('over struck blocks, is one band for blocks that touch, never one band in another (#1368)', async ({
    start,
  }) => {
    const j = await start({ tracking: true, view: 'redlines' });
    await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), STRUCK);
    await j.settle();
    await select(j, '# Struck blocks', 'Last paragraph.');
    await j.shot('struck-selected');
    const overlaps = await j.page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('.rl-sel-band'), (band) =>
        band.getBoundingClientRect(),
      );
      const found: string[] = [];
      boxes.forEach((a, i) =>
        boxes.slice(i + 1).forEach((b) => {
          if (a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
            found.push(
              `${Math.round(a.top)}-${Math.round(a.bottom)} and ${Math.round(b.top)}-${Math.round(b.bottom)}`,
            );
          }
        }),
      );
      return { count: boxes.length, found };
    });
    expect(overlaps.count, 'bands are drawn').toBeGreaterThan(0);
    expect(overlaps.found, 'no band over another').toEqual([]);
    expect(await stacked(j.page), 'nothing inside has a tint of its own').toEqual([]);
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
