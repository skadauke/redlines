// An item in a quote hangs as any item does (#2505): its text, its later paragraph and a picture of
// its own line start at the same left edge, in each view and at every text size, as they do in the
// same list outside a quote.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const LIST = [
  '- An item in a quote, long enough that it wraps to a second line where the window is narrow and the text is large.',
  '',
  '  Its second paragraph.',
  '',
  '  ![A wick](pictures/wick.png)',
  '',
  '- Another in the quote.',
];
const QUOTED = ['A paragraph above.', '', ...LIST.map((l) => (l ? `> ${l}` : '>')), ''].join('\n');

/** Puts a red picture in the page's memory at `pictures/wick.png`, as a file beside the document. */
async function redPicture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 160, 90);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('pictures/wick.png', blob);
  });
}

/** The left edges of the item's first letter, its wrapped line, its later paragraph, the picture
 * and the next item's first letter, in pixels. */
function edges(page: Page) {
  return page.evaluate(() => {
    const lines = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')];
    const line = (text: string) => lines.find((l) => l.textContent?.includes(text))!;
    /** The left of the first and the last rectangle of the line's text after `text` starts. */
    const at = (text: string) => {
      const el = line(text);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const i = node.textContent!.indexOf(text.slice(0, 3));
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, node.textContent!.length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        return { first: rects[0]!.left, last: rects[rects.length - 1]!.left, rows: rects.length };
      }
      throw new Error(`no text ${text}`);
    };
    const item = at('An item in a quote');
    return {
      item: item.first,
      wrapped: item.last,
      rows: item.rows,
      paragraph: at('Its second paragraph').first,
      picture: document.querySelector('.cm-content .rl-image img')!.getBoundingClientRect().left,
      next: at('Another in the quote').first,
    };
  });
}

for (const view of ['redlines', 'clean', 'simple'] as const) {
  for (const textSize of [0.75, 1, 2]) {
    test(`an item in a quote hangs as one outside it, in ${view} at ${textSize * 100}% (#2505)`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view, textSize });
      await redPicture(j.page);
      await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), QUOTED);
      await j.caretAtStart();
      const image = j.page.locator('.cm-content .rl-image img').first();
      await expect
        .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
        .toBeGreaterThan(50);
      await j.settle();
      const quoted = await edges(j.page);
      // The item's text, its wrapped line, its later paragraph, its picture and the next item's
      // text start at one edge.
      expect(quoted.rows, 'the item wraps').toBeGreaterThan(1);
      for (const key of ['wrapped', 'paragraph', 'picture', 'next'] as const) {
        expect(Math.abs(quoted[key] - quoted.item), key).toBeLessThan(1.5);
      }
      if (textSize === 1 && view === 'redlines') await j.baseline('quote-item-hang');
    });
  }
}

// A quote in an item, and a quote in a quoted item, keep the drawing they had before #2505 (the
// review's two shapes): the inner item draws no hang of its own. Its text is after its quote's bar.
const IN_ITEMS = {
  'a quote in an item':
    '- Alpha\n\n  > - Bravo, an item in a quote in an item.\n  >\n  >   More of it.\n',
  'a quote in a quoted item':
    '> - Alpha\n>\n>   > - Bravo, an item in a quote in a quoted item.\n>   >\n>   >   More of it.\n',
};
for (const [shape, doc] of Object.entries(IN_ITEMS)) {
  for (const textSize of [1, 2]) {
    test(`${shape} draws its item after its bar, at ${textSize * 100}% (#2505)`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view: 'redlines', textSize });
      await j.page.evaluate((text) => window.__redlines!.editor.setDoc(`${text}\nAfter.\n`), doc);
      await j.caretAtEnd();
      await j.settle();
      const { bar, text } = await j.page.evaluate(() => {
        const line = [...document.querySelectorAll<HTMLElement>('.cm-content .cm-line')].find((l) =>
          l.textContent?.includes('Bravo'),
        )!;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && !node.textContent!.includes('Bravo')) node = walker.nextNode();
        const range = document.createRange();
        range.setStart(node!, node!.textContent!.indexOf('Bravo'));
        range.setEnd(node!, node!.textContent!.indexOf('Bravo') + 1);
        return {
          bar:
            line.getBoundingClientRect().left +
            parseFloat(getComputedStyle(line).marginLeft || '0'),
          text: range.getBoundingClientRect().left,
        };
      });
      expect(text, 'the item’s text is after its quote’s bar').toBeGreaterThan(bar + 4);
      await j.shot(`in-items-${shape.replaceAll(' ', '-')}-${textSize * 100}`);
    });
  }
}
