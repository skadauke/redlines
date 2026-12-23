// #1573: a selection dragged past pictures, with the pointer held at the window's edge so that the
// page scrolls, keeps every picture drawn, under one steady band. Each frame of the scroll is read:
// a picture is the same element in every frame it is seen in, it has loaded, and once the selection
// has passed it, a band covers it exactly, in the frame the selection passed it in. A page whose
// pictures arrive late (the app reads a file through its asset address) is made of the page's own
// delay, so that a picture drawn again shows blank for several frames, as it did.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

/** The pictures: their paths, and pixel sizes like the Test Drive's (a big one and some smaller). */
const SIZES: [string, number, number][] = [
  ['sketch.png', 2560, 1600],
  ['p1.png', 900, 562],
  ['p2.png', 900, 562],
  ['p3.png', 900, 562],
  ['p4.png', 900, 562],
  ['p5.png', 300, 187],
];

const DOC = [
  '## Start',
  '',
  ...Array.from(
    { length: 6 },
    (_, i) => `Paragraph ${i + 1}, with words in it, so that the selection has text to cross.\n`,
  ),
  '## Picture',
  '',
  '![The sketch](sketch.png)',
  '',
  '## Pictures',
  '',
  '![Picture 1](p1.png)',
  '',
  '![Picture 2](p2.png)',
  '',
  'A paragraph between the pictures, short.',
  '',
  '![Picture 3](p3.png)',
  '',
  '![Picture 4](p4.png)',
  '',
  '![Picture 5, narrow](p5.png)',
  '',
  'The end.',
  '',
].join('\n');

/** Draws each picture to a PNG, in the page, and gives it to the page's stand-in for the files. */
async function makePictures(page: Page): Promise<void> {
  await page.evaluate(async (sizes) => {
    for (const [path, width, height] of sizes) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      const gradient = context.createLinearGradient(0, 0, width, height);
      gradient.addColorStop(0, '#e8d9c4');
      gradient.addColorStop(1, '#8fa3b5');
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      context.font = `${Math.round(height / 12)}px sans-serif`;
      for (let i = 0; i < 40; i++) {
        context.fillStyle = `hsl(${(i * 37) % 360} 40% 50%)`;
        context.fillRect((i * 97) % width, (i * 53) % height, 40 + i * 3, 12 + (i % 5) * 4);
        context.fillStyle = '#222';
        context.fillText(`${path} line ${i}`, 20 + (i % 7) * 30, 30 + i * (height / 45));
      }
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace(path, blob);
    }
  }, SIZES);
}

/** Every picture a page makes arrives `ms` after it is asked for, as a file read through an address does. */
async function slowPictures(page: Page, ms: number): Promise<void> {
  await page.evaluate((delay) => {
    const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...original,
      set(value: string) {
        setTimeout(() => original.set!.call(this, value), delay);
      },
    });
  }, ms);
}

async function open(j: Journey, delay: number): Promise<void> {
  await makePictures(j.page);
  await slowPictures(j.page, delay);
  await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
  await j.settle();
}

/** What a frame shows of one picture. */
interface Seen {
  /** Which element the picture is: the same number in every frame it is the same `<img>`. */
  id: number;
  alt: string;
  whole: boolean;
  /** The picture has loaded: it has pixels to draw. */
  loaded: boolean;
  height: number;
  /** Where its top is, from the top of the window's page, and whether it has been told where to load from. */
  top: number;
  asked: boolean;
  /** The bands that touch it, from their top and bottom to the picture's top. */
  bands: [number, number][];
}

/** Records `count` frames, each with the pictures in the window. */
function recordFrames(page: Page, count: number): Promise<Seen[][]> {
  return page.evaluate(
    (frames) =>
      new Promise<Seen[][]>((resolve) => {
        const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
        const { view } = window.__redlines!.editor;
        const ids = new WeakMap<Element, number>();
        let next = 0;
        const out: Seen[][] = [];
        const tick = () => {
          const box = scroller.getBoundingClientRect();
          const seen: Seen[] = [];
          for (const line of view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')) {
            const frame = line.querySelector<HTMLElement>('.rl-image-frame');
            const img = frame?.querySelector('img');
            if (!frame || !img) continue;
            const rect = frame.getBoundingClientRect();
            if (rect.bottom < box.top || rect.top > box.bottom) continue;
            if (!ids.has(img)) ids.set(img, ++next);
            const bands = Array.from(document.querySelectorAll('.rl-sel-band'), (band) =>
              band.getBoundingClientRect(),
            )
              .filter((band) => band.bottom > rect.top - 2 && band.top < rect.bottom + 2)
              .map((band): [number, number] => [
                Math.round(band.top - rect.top),
                Math.round(band.bottom - rect.top),
              ]);
            seen.push({
              id: ids.get(img)!,
              alt: img.alt,
              whole: line.classList.contains('rl-sel-whole'),
              loaded: img.complete && img.naturalWidth > 0,
              height: Math.round(rect.height),
              top: Math.round(rect.top - box.top),
              asked: img.hasAttribute('src'),
              bands,
            });
          }
          out.push(seen);
          if (out.length < frames) requestAnimationFrame(tick);
          else resolve(out);
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
}

test.describe('a selection scrolled past pictures @selection', () => {
  test('keeps each picture drawn, under one steady band, frame by frame (#1573)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j, 40);
    // Every picture in the window has arrived before the drag starts.
    await expect
      .poll(() =>
        j.page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLImageElement>('.rl-image-frame img')).every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    await j.page.evaluate(() =>
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0),
    );
    await j.settle();
    // A drag from the first paragraphs, held at the bottom edge of the window.
    const start0 = await j.page.evaluate(() => {
      const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
        el.textContent?.includes('Paragraph 2'),
      )!;
      const box = line.getBoundingClientRect();
      return { x: box.left + 30, y: box.top + box.height / 2 };
    });
    await j.page.mouse.move(start0.x, start0.y);
    await j.page.mouse.down();
    await j.page.mouse.move(start0.x + 20, start0.y + 40, { steps: 4 });
    await j.page.mouse.move(640, 797, { steps: 6 });
    const frames = await recordFrames(j.page, 420);
    await j.shot('dragged-past-pictures');
    await j.page.mouse.up();

    const pictures = new Map<string, Set<number>>();
    const heights = new Map<string, Set<number>>();
    const blank: string[] = [];
    const unbanded: string[] = [];
    const unsteady: string[] = [];
    frames.forEach((seen, n) => {
      for (const picture of seen) {
        (pictures.get(picture.alt) ?? pictures.set(picture.alt, new Set()).get(picture.alt)!).add(
          picture.id,
        );
        (heights.get(picture.alt) ?? heights.set(picture.alt, new Set()).get(picture.alt)!).add(
          picture.height,
        );
        if (!picture.loaded) {
          blank.push(`frame ${n}: ${picture.alt} top=${picture.top} asked=${picture.asked}`);
        }
        if (!picture.whole) continue;
        if (picture.bands.length === 0) unbanded.push(`frame ${n}: ${picture.alt}`);
        else if (
          picture.bands.length !== 1 ||
          picture.bands[0]![0] > 1 ||
          picture.bands[0]![1] < picture.height - 1
        ) {
          unsteady.push(`frame ${n}: ${picture.alt} ${JSON.stringify(picture.bands)}`);
        }
      }
    });
    const passed = [...pictures.entries()].filter(([, ids]) => ids.size > 0);
    expect(passed.length, 'the selection passed pictures').toBeGreaterThan(2);
    expect(
      [...pictures.entries()].filter(([, ids]) => ids.size > 1).map(([alt]) => alt),
      'no picture is drawn again as the selection passes it',
    ).toEqual([]);
    expect(blank, 'a picture is drawn, never blank').toEqual([]);
    expect(
      unbanded,
      'a picture the selection covers has its band in the frame it is covered in',
    ).toEqual([]);
    expect(unsteady, 'one band, as tall as the picture or taller, whole').toEqual([]);
    expect(
      [...heights.entries()].filter(([, sizes]) => sizes.size > 1).map(([alt]) => alt),
      'a picture keeps its height',
    ).toEqual([]);
  });

  test('is a picture under the selection, not an empty box, the moment the selection reaches it (#1573)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j, 400);
    await expect
      .poll(() =>
        j.page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLImageElement>('.rl-image-frame img')).every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    const text = await j.cmText();
    // The selection starts above the picture, and its head is before it.
    await j.place(text.indexOf('Paragraph 2'), text.indexOf('![The sketch]') - 2);
    await j.page.evaluate(() => {
      const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
        el.querySelector('.rl-image-frame'),
      )!;
      line.scrollIntoView({ block: 'center' });
    });
    await j.settle();
    const before = await j.page.evaluate(() => document.querySelector('.rl-image-frame img'));
    expect(before).not.toBeNull();
    // The head passes the picture: its line becomes a whole block of the selection.
    await j.page.evaluate(
      ([from, to]) => {
        const { view } = window.__redlines!.editor;
        (window as unknown as { __img: Element | null }).__img =
          document.querySelector('.rl-image-frame img');
        view.dispatch({ selection: { anchor: from as number, head: to as number } });
      },
      [
        text.indexOf('Paragraph 2'),
        text.indexOf('![The sketch]') + '![The sketch](sketch.png)'.length,
      ],
    );
    // At once: the picture under the band's tint, the same element, with its pixels.
    const now = await j.page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>('.rl-image-frame img')!;
      return {
        same: img === (window as unknown as { __img: Element | null }).__img,
        loaded: img.complete && img.naturalWidth > 0,
        whole: img.closest('.cm-line')!.classList.contains('rl-sel-whole'),
      };
    });
    await j.shot('picture-just-selected');
    expect(now.whole, 'the selection covers the picture').toBe(true);
    expect(now.same, 'the picture is the element it was').toBe(true);
    expect(now.loaded, 'with its pixels').toBe(true);
  });

  test('has its pixels as it first comes into the window, scrolled faster than a drag scrolls (#2330)', async ({
    start,
  }) => {
    // A picture first drawn as the page scrolls was made just outside the window, and showed as an
    // empty box until its file arrived (here 120 ms after it is asked for, a slow read). The
    // pictures near what is drawn are loaded before.
    const j = await start({ tracking: false, view: 'redlines' });
    await open(j, 120);
    await j.page.evaluate(() =>
      document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0),
    );
    await j.settle();
    // The pictures drawn at the start have arrived: what is read is the ones the scroll brings.
    await expect
      .poll(() =>
        j.page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLImageElement>('.rl-image-frame img')).every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    await j.page.mouse.move(640, 400);
    const recording = recordFrames(j.page, 240);
    for (let step = 0; step < 40; step++) {
      await j.page.mouse.wheel(0, 90);
      await j.page.waitForTimeout(16);
    }
    for (let step = 0; step < 40; step++) {
      await j.page.mouse.wheel(0, -90);
      await j.page.waitForTimeout(16);
    }
    const frames = await recording;
    const blank: string[] = [];
    const seen = new Set<string>();
    frames.forEach((pictures, n) => {
      for (const picture of pictures) {
        seen.add(picture.alt);
        if (!picture.loaded) blank.push(`frame ${n}: ${picture.alt} top=${picture.top}`);
      }
    });
    expect(seen.size, 'the scroll passed the pictures').toBeGreaterThan(4);
    expect(blank, 'a picture has its pixels in every frame it is in the window').toEqual([]);
  });
});
