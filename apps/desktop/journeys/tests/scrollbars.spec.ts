// One scrollbar, the page's (#1366): the page scrolls in `.rl-scroller` and nowhere else, at every
// text size, pinch and window width, with a picture as wide as the column in view. The editor's own
// scroller scrolled sideways once, so that a picture or a line a pixel wider than the column gave it
// a scrollbar, and that scrollbar's height a second one beside the page's.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const words = (n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} has a few words in it, and some more.`);

/** A picture wider than the column, between paragraphs, and a table. */
const DOC = [
  '# Pictures',
  '',
  ...words(3).flatMap((line) => [line, '']),
  '![A red picture](red.png)',
  '',
  '| One | Two | Three |',
  '| --- | --- | --- |',
  '| a | b | c |',
  '',
  ...words(30).flatMap((line) => [line, '']),
].join('\n');

/** Gives the page's `red.png` a picture of its own making, 1600 by 800. */
async function picture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 800;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 1600, 800);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('red.png', blob);
  });
}

async function open(j: Journey): Promise<void> {
  await picture(j.page);
  await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), DOC);
  // The picture in view, where it loads.
  await j.page.evaluate(() => {
    const view = window.__redlines!.editor.view as unknown as {
      state: { doc: { toString(): string } };
      documentTop: number;
      lineBlockAt(pos: number): { top: number };
    };
    const top = view.documentTop + view.lineBlockAt(view.state.doc.toString().indexOf('![')).top;
    document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop += top - 100;
  });
  await expect
    .poll(() =>
      j.page.evaluate(() => document.querySelector<HTMLImageElement>('.rl-image img')?.complete),
    )
    .toBe(true);
  await j.settle();
}

/**
 * What can scroll in the window, by its class and the way it scrolls: a box that scrolls (auto or
 * scroll) and has more than it shows, which is a box with a scrollbar.
 */
const scrollers = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const rules = document.querySelector('style[data-rl-widths]')?.textContent ?? '';
    for (const el of document.querySelectorAll<HTMLElement>('.rl-main *')) {
      // A table too wide for the column scrolls in its own box, by design: its rule gives it a width.
      // A table that fits is counted: written as shares of the column, its box must never scroll,
      // not even for the frame of a pinch before its widths are found again.
      const id =
        el.matches('.rl-tbl-scroll') && el.querySelector('.rl-tbl')?.getAttribute('data-table');
      if (id && new RegExp(`data-table="${id}"\\]\\{[^}]*width:`).test(rules)) continue;
      const style = getComputedStyle(el);
      const name = `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`;
      if (/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
        found.push(`${name} up and down`);
      }
      if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth) {
        found.push(`${name} sideways ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    return found;
  });

const ONE = ['div.rl-scroller up and down'];

test.describe('one scrollbar @blocks', () => {
  for (const width of [640, 900, 1300]) {
    test(`a pinch with a picture in view keeps one scrollbar in a window ${width} px wide (#1366)`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view: 'redlines' });
      await j.page.setViewportSize({ width, height: 800 });
      await open(j);
      expect(await scrollers(j.page)).toEqual(ONE);
      const box = (await j.page.locator('.rl-image img').boundingBox())!;
      const at = { x: box.x + box.width / 2, y: box.y + 2 };
      // Every frame of a pinch out to 300% and back to 80%.
      const frames = await j.page.evaluate(async (at) => {
        const send = (type: string, scale: number) => {
          const event = new Event(type, { cancelable: true });
          Object.defineProperties(event, {
            scale: { value: scale },
            clientX: { value: at.x },
            clientY: { value: at.y },
          });
          window.dispatchEvent(event);
        };
        const count = () => {
          const found: string[] = [];
          const rules = document.querySelector('style[data-rl-widths]')?.textContent ?? '';
          for (const el of document.querySelectorAll<HTMLElement>('.rl-main *')) {
            const id =
              el.matches('.rl-tbl-scroll') &&
              el.querySelector('.rl-tbl')?.getAttribute('data-table');
            if (id && new RegExp(`data-table="${id}"\\]\\{[^}]*width:`).test(rules)) continue;
            const style = getComputedStyle(el);
            const y = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
            const x = /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
            if (y || x) {
              const size = x
                ? ` sideways ${el.scrollWidth}>${el.clientWidth}`
                : ` ${el.scrollHeight}>${el.clientHeight}`;
              found.push(`${String(el.className).split(' ')[0]}${size}`);
            }
          }
          return found;
        };
        const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
        const out: { scale: number; found: string[] }[] = [];
        send('gesturestart', 1);
        const scales = [
          ...Array.from({ length: 200 }, (_, i) => 1 + (i + 1) / 100),
          ...Array.from({ length: 220 }, (_, i) => 3 - (i + 1) / 100),
        ];
        for (const scale of scales) {
          send('gesturechange', scale);
          await frame();
          const found = count();
          if (found.length !== 1) out.push({ scale, found });
        }
        send('gestureend', 1);
        return out;
      }, at);
      expect(frames, 'one scrollbar in every frame of the pinch').toEqual([]);
      await j.shot(`after-pinch-${width}`);
    });
  }

  for (const textSize of [1, 2, 4]) {
    for (const width of [520, 900]) {
      test(`one scrollbar at ${textSize * 100}% in a window ${width} px wide, and as it narrows (#1366)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines', textSize });
        await j.page.setViewportSize({ width, height: 800 });
        await open(j);
        await j.page.locator('.rl-image img').scrollIntoViewIfNeeded();
        await j.settle();
        expect(await scrollers(j.page)).toEqual(ONE);
        for (let narrower = width - 7; narrower > width - 120; narrower -= 13) {
          await j.page.setViewportSize({ width: narrower, height: 800 });
          await j.settle();
          expect(await scrollers(j.page), `at ${narrower} px`).toEqual(ONE);
        }
        await j.shot(`one-scrollbar-${textSize * 100}-${width}`);
      });
    }
  }
});
