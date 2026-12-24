// A picture takes its box before it is first drawn (#1367): the app reads each local image's size
// from its file before the pictures are drawn (`knowImageSizes` in src/main.ts), so that a picture
// never appears with no height and grows when it loads, which moved the page and the scrollbar. The
// development page reads the sizes from the images it holds, as the app reads a file's header.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
    /** Each picture drawn, as it was when it was put in the page: its width and height, and whether
     * it had loaded already (one loaded ahead of its line, #2330, which knows its own size). */
    __drawnPictures?: {
      src: string;
      width: string | null;
      height: string | null;
      loaded: boolean;
    }[];
  }
}

/** Pictures of several shapes, as `[path, width, height, color]`. */
const PICTURES: [string, number, number, string][] = [
  ['wide.png', 1600, 500, '#c0392b'],
  ['tall.png', 400, 900, '#2471a3'],
  ['images/square.png', 700, 700, '#1e8449'],
];

const words = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${from + i} has a few words in it.`).join('\n\n');

/** Text and pictures, one of them given a width, one inline, so that the page has to scroll. */
const DOC = [
  '# Pictures',
  words(1, 6),
  '![A wide one](wide.png)',
  words(7, 6),
  '<img src="tall.png" alt="A tall one" width="200">',
  words(13, 6),
  'A square ![A square one](images/square.png) in a line.',
  words(19, 6),
  '![The wide one again](wide.png)',
  words(25, 12),
  '',
].join('\n\n');

async function pictures(page: Page): Promise<void> {
  await page.evaluate(async (list) => {
    for (const [path, width, height, color] of list) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace(path, blob);
    }
    // Every picture put in the page, read in the same task, before the page draws it.
    window.__drawnPictures = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          for (const img of [node, ...node.querySelectorAll('img')]) {
            if (!(img instanceof HTMLImageElement) || !img.closest('.rl-image')) continue;
            window.__drawnPictures!.push({
              src: img.alt,
              width: img.getAttribute('width'),
              height: img.getAttribute('height'),
              loaded: img.complete && img.naturalWidth > 0,
            });
          }
        }
      }
    }).observe(document.body, { subtree: true, childList: true });
  }, PICTURES);
}

/** Sixty pictures in a row, of each shape, with a line of text before and after them: more than
 * CodeMirror draws at first. */
const ALBUM = [
  '# Album',
  'Sixty pictures follow.',
  ...Array.from(
    { length: 60 },
    (_, i) =>
      [
        '![A wide one](wide.png)',
        '<img src="tall.png" alt="A tall one" width="200">',
        '![A square one](images/square.png)',
      ][i % 3]!,
  ),
  'The end.',
  '',
].join('\n\n');

/** Opens the document as a file, as the app opens one: its pictures are found in its folder. */
async function open(j: Journey, doc = DOC): Promise<void> {
  await pictures(j.page);
  await j.page.evaluate((text) => window.__redlines!.openFile('pictures.md', text), doc);
  await expect.poll(() => j.page.locator('.rl-image img').count()).toBeGreaterThan(0);
  await j.settle();
}

/** The line at the top of the window, below the title bar, and where its first letter is. */
const topLine = (page: Page) =>
  page.evaluate(() => {
    const view = window.__redlines!.editor.view as unknown as {
      contentDOM: HTMLElement;
      state: { doc: { lineAt(pos: number): { number: number; from: number } } };
      posAtCoords(at: { x: number; y: number }, precise: false): number;
      coordsAtPos(pos: number): { top: number } | null;
    };
    const x = view.contentDOM.getBoundingClientRect().left + 30;
    const line = view.state.doc.lineAt(view.posAtCoords({ x, y: 90 }, false));
    return { line: line.number, top: view.coordsAtPos(line.from)?.top ?? null };
  });

const frames = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((done) => requestAnimationFrame(done));
  }, n);

test.describe('pictures keep their boxes @blocks', () => {
  test('every picture has its box before its first draw, and keeps it as the page scrolls through (#1367)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    const scroller = j.page.locator('.rl-scroller');
    const moves: string[] = [];
    for (let i = 0; i < 60; i++) {
      const done = await scroller.evaluate(
        (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      );
      if (done) break;
      await scroller.evaluate((el) => {
        el.scrollTop += 160;
      });
      await frames(j.page, 1);
      const before = await topLine(j.page);
      // The pictures that came into view load and are drawn.
      await frames(j.page, 12);
      const after = await topLine(j.page);
      if (after.line !== before.line || Math.abs((after.top ?? 0) - (before.top ?? 0)) > 0.5) {
        moves.push(
          `step ${i}: line ${before.line} at ${before.top} went to ${after.line} at ${after.top}`,
        );
      }
      if (i === 6) await j.shot('scrolled-through-pictures');
    }
    const drawn = await j.page.evaluate(() => window.__drawnPictures!);
    expect(drawn.length, 'pictures were drawn').toBeGreaterThan(3);
    // A picture loaded ahead of its line (#2330) is put in the page with its pixels, and has its
    // box from them: the size isn't written on it (`reserveSize` leaves a loaded image as it is).
    expect(
      drawn.filter(
        (picture) => !picture.loaded && (picture.width === null || picture.height === null),
      ),
      'every picture has its width and height, or its pixels, when it is put in the page',
    ).toEqual([]);
    expect(moves, 'the top line stays put as pictures come into view').toEqual([]);
  });

  test('the page is as tall at the end of a scroll through pictures as it was at first, so its scrollbar holds still (#1431)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    // Sixty pictures to scroll through, each drawn: longer than a journey usually takes.
    test.setTimeout(90_000);
    await open(j, ALBUM);
    // Down to the end, a screenful at a time, each drawn and its pictures loaded.
    const { height, heights } = await j.page.evaluate(async () => {
      const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const height = scroller.scrollHeight;
      const heights: number[] = [];
      for (let step = 0; step < 300; step++) {
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) break;
        scroller.scrollTop += 400;
        for (let i = 0; i < 8; i++) await frame();
        heights.push(scroller.scrollHeight);
      }
      return { height, heights };
    });
    // CodeMirror counts a line it hasn't drawn by its text: each picture is counted at its height
    // before it is drawn, so the page doesn't grow as each one comes into view.
    const most = Math.max(...heights.map((h) => Math.abs(h - height)));
    expect(
      most,
      `the page is as tall as it was at first (${height}: ${heights.join(',')})`,
    ).toBeLessThan(height * 0.02);
  });

  test('a picture keeps its shape when the window narrows (#1367)', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j);
    const wide = j.page.locator('.rl-image img[alt="A wide one"]');
    await wide.scrollIntoViewIfNeeded();
    for (const width of [1280, 900, 620]) {
      await j.page.setViewportSize({ width, height: 800 });
      await j.settle();
      const box = (await wide.boundingBox())!;
      expect(box.width / box.height, `1600 by 500 at ${width} px`).toBeCloseTo(3.2, 1);
    }
    await j.shot('narrow-window');
  });
});
