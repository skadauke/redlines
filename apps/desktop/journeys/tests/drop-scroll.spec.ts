// #1574: a picture dropped into the document leaves the text above the drop where it is. A page
// scrolled to its end is kept at its end by CodeMirror as the document grows, so a picture dropped
// in the last screen scrolled the page, and the text above it moved up. Each frame after the drop
// is read: the paragraph above it stays within a pixel of where it was, and the picture grows down
// from the drop.

import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const PARAGRAPHS = Array.from(
  { length: 40 },
  (_, i) => `Paragraph ${i + 1}, with some words in it, to scroll past and to drop between.`,
);

/** A big picture in the project, as the Test Drive's sketch is, and the sidebar that lists it. */
async function withPicture(j: Journey): Promise<void> {
  await j.page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2560;
    canvas.height = 1600;
    const context = canvas.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 0, 2560, 1600);
    gradient.addColorStop(0, '#e8d9c4');
    gradient.addColorStop(1, '#8fa3b5');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 2560, 1600);
    for (let i = 0; i < 60; i++) {
      context.fillStyle = `hsl(${(i * 37) % 360} 40% 50%)`;
      context.fillRect((i * 97) % 2400, (i * 53) % 1500, 120 + i * 3, 30 + (i % 5) * 8);
    }
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('sketch.png', blob);
  });
  // Saved, so that the document has a folder, which the sidebar shows.
  await j.press('Meta+s');
  await j.press('Control+Meta+s');
  await expect(j.page.locator('.rl-sidebar-image', { hasText: 'sketch.png' })).toBeVisible();
}

/** Where the paragraph that starts with `text` is on the screen, from the top of the window. */
const topOf = (j: Journey, text: string) =>
  j.page.evaluate((needle) => {
    const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
      el.textContent?.startsWith(needle),
    );
    return line ? line.getBoundingClientRect().top : null;
  }, text);

/**
 * The number of the paragraph nearest the middle of the window, which has a paragraph above it on
 * the screen too. Which one that is depends on the text size: fewer paragraphs fit at 200%.
 */
const middleParagraph = (j: Journey) =>
  j.page.evaluate(() => {
    const middle = window.innerHeight / 2;
    const shown = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).flatMap((el) => {
      const number = /^Paragraph (\d+),/.exec(el.textContent ?? '')?.[1];
      return number ? [{ number: Number(number), top: el.getBoundingClientRect().top }] : [];
    });
    shown.sort((a, b) => Math.abs(a.top - middle) - Math.abs(b.top - middle));
    return shown[0]?.number ?? null;
  });

/**
 * Drags the picture from the sidebar to just above the paragraph that starts with `below`, lets go,
 * and reads the paragraph above it in each of the next frames: its top, and the page's scroll.
 */
async function dropAbove(
  j: Journey,
  below: string,
  above: string,
): Promise<{ tops: number[]; scrolls: number[] }> {
  const row = (await j.page.locator('.rl-sidebar-image', { hasText: 'sketch.png' }).boundingBox())!;
  const lower = (await j.page
    .locator('.cm-content .cm-line', { hasText: below })
    .first()
    .boundingBox())!;
  const at = { x: lower.x + 40, y: lower.y - 6 };
  await j.page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
  await j.page.mouse.down();
  await j.page.mouse.move(at.x - 100, at.y + 10, { steps: 6 });
  await j.page.mouse.move(at.x, at.y, { steps: 6 });
  await expect(j.page.locator('.rl-drop-line')).toHaveCount(1);
  const frames = j.page.evaluate(
    (text) =>
      new Promise<{ tops: number[]; scrolls: number[] }>((resolve) => {
        const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
        const tops: number[] = [];
        const scrolls: number[] = [];
        let n = 0;
        // Read after the frame is made: a frame's own callbacks (the editor's measure, a page put
        // back) have all run, and what is read is what was painted.
        const sample = () => {
          const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
            el.textContent?.startsWith(text),
          );
          tops.push(line ? line.getBoundingClientRect().top : NaN);
          scrolls.push(scroller.scrollTop);
          if (++n < 100) requestAnimationFrame(tick);
          else resolve({ tops, scrolls });
        };
        const tick = () => void setTimeout(sample, 0);
        requestAnimationFrame(tick);
      }),
    above,
  );
  await j.page.mouse.up();
  return frames;
}

test.describe('a picture dropped into the document @selection', () => {
  for (const [place, tracking] of [
    ['at the end of the page', false],
    ['in the middle', false],
    ['at the end of the page', true],
  ] as const) {
    test(`leaves the text above the drop where it is, ${place}, Track Changes ${tracking ? 'on' : 'off'} (#1574)`, async ({
      start,
    }) => {
      const j = await start({
        doc: PARAGRAPHS.join('\n\n') + '\n',
        tracking,
        view: tracking ? 'redlines' : 'clean',
      });
      await withPicture(j);
      // The sidebar the save opens draws in the next frames: the scroll below goes on from them.
      await j.settle();
      await j.page.evaluate((end) => {
        const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
        scroller.scrollTop = end ? scroller.scrollHeight : 900;
      }, place === 'at the end of the page');
      await j.settle();
      // The editor has the focus, as it has while the person works in it.
      await j.page.evaluate(() => window.__redlines!.editor.view.focus());
      // In the middle: between the two paragraphs at the middle of the window, which are the 27th
      // and 28th at 100% text size and earlier ones at 200%, where fewer fit above (#1857).
      const lower = place === 'in the middle' ? await middleParagraph(j) : 39;
      expect(lower, 'a paragraph is at the middle of the window').not.toBeNull();
      const above = `Paragraph ${lower! - 1},`;
      const below = `Paragraph ${lower!},`;
      const before = await topOf(j, above);
      expect(before, 'the paragraph above the drop is on the screen').not.toBeNull();
      expect(before!, 'the paragraph above the drop is on the screen').toBeGreaterThan(0);
      await j.shot(
        `before-the-drop-${place === 'in the middle' ? 'middle' : 'end'}${tracking ? '-tracked' : ''}`,
      );
      const { tops, scrolls } = await dropAbove(j, below, above);
      await j.shot(
        `after-the-drop-${place === 'in the middle' ? 'middle' : 'end'}${tracking ? '-tracked' : ''}`,
      );
      expect(await j.text()).toContain('![](sketch.png)');
      const moved = tops.filter((top) => !(Math.abs(top - before!) <= 1));
      expect(
        moved,
        `the paragraph above the drop stays within a pixel of ${before} (the page scrolled ${Math.max(...scrolls) - Math.min(...scrolls)} px)`,
      ).toEqual([]);
    });
  }
});
