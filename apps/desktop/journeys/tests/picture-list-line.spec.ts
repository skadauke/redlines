// A picture on a line of its own in a list item (#2332, build 25's Test Drive): the only content
// of an item, or after a ⇧↩ line break in one. Either takes Align Image Left, Center and Right, as
// a picture alone in a paragraph does, and is drawn on its own line, not under an empty one.

import { expect, test } from '../src/journey.ts';

const SHAPES = {
  'the only content of an item': [
    'The keeper packs for the night:',
    '',
    '- Glass chimneys',
    '- ![A wick](pictures/wick.png)',
    '- Two cans of oil',
    '',
  ].join('\n'),
  'after a line break in an item': [
    'The keeper packs for the night:',
    '',
    '- Glass chimneys',
    '- Cotton wicks\\',
    '  ![A wick](pictures/wick.png)',
    '- Two cans of oil',
    '',
  ].join('\n'),
};

/** Puts a red picture in the page's memory at `pictures/wick.png`, as a file beside the document. */
async function redPicture(page: import('@playwright/test').Page): Promise<void> {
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

for (const [shape, doc] of Object.entries(SHAPES)) {
  for (const tracking of [false, true]) {
    const mode = tracking ? 'tracked' : 'untracked';
    test(`a picture ${shape} takes Align Image Center, ${mode}`, async ({ start }) => {
      const j = await start({ tracking, view: 'redlines' });
      await redPicture(j.page);
      await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
      await j.caretAtStart();
      const image = j.page.locator('.rl-image img').first();
      await expect(image).toHaveCount(1);
      await expect
        .poll(() => image.evaluate((img) => img.getBoundingClientRect().width))
        .toBeGreaterThan(100);
      await j.settle();
      await j.shot(`before-${shape.replaceAll(' ', '-')}-${mode}`);
      // Drawn on its own line, at any text size: beside its bullet (their tops within half a line of
      // text), or right under the line it was broken from, where an empty line between would add a
      // whole line.
      const measure = await j.page.evaluate(
        ({ only }) => {
          const img = document.querySelector('.rl-image img')!.getBoundingClientRect();
          const text = [...document.querySelectorAll('.cm-line')].find((line) =>
            line.textContent!.includes('Cotton wicks'),
          );
          const glyphs = (line: Element) => {
            const range = document.createRange();
            range.selectNodeContents(line);
            const rects = [...range.getClientRects()].filter((rect) => rect.height > 0);
            return {
              top: Math.min(...rects.map((r) => r.top)),
              bottom: Math.max(...rects.map((r) => r.bottom)),
            };
          };
          if (only) {
            const bullet = document
              .querySelector('.rl-image')!
              .closest('.cm-line')!
              .querySelector('.rl-list-mark')!
              .getBoundingClientRect();
            return { apart: Math.abs(bullet.top - img.top), line: bullet.height };
          }
          const above = glyphs(text!);
          return { apart: img.top - above.bottom, line: above.bottom - above.top };
        },
        { only: !shape.startsWith('after') },
      );
      expect(measure.line).toBeGreaterThan(0);
      expect(measure.apart).toBeLessThan(measure.line / 2);
      await image.click({ force: true });
      await j.settle();
      // ⌘E, Align Image Center: not refused ("An image among words stays in its line…").
      await j.press('Meta+e');
      await j.settle();
      await j.shot(`centered-${shape.replaceAll(' ', '-')}-${mode}`);
      const text = await j.text();
      expect(text).toContain('align="center"');
      expect(text).toContain('Two cans of oil');
    });
  }
}
