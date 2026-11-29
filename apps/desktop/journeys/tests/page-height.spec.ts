// The page is as tall at the end of a scroll as at its start (#1502): CodeMirror counts a line it
// hasn't drawn by its text, and the space between blocks is padding on a block's first line, which
// a counted line didn't hold, so the page grew by each block's space as the scroll reached it (29%
// over 60 short paragraphs) and the scrollbar's thumb crept. Each block is counted with its space
// now (`space-estimate.ts`).

import { expect, test, type Journey } from '../src/journey.ts';

const words = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${from + i} has a few words in it.`).join('\n\n');

const DOCS: Record<string, string> = {
  'sixty paragraphs': ['# Words', words(1, 60), ''].join('\n\n'),
  'sections with headings and lists': `# Sections\n\n${Array.from(
    { length: 12 },
    (_, i) =>
      `## Section ${i + 1}\n\n${words(i * 5 + 1, 3)}\n\n- An item\n- Another item\n- A third item\n\n1. A step\n2. Another step\n\n${words(i * 5 + 4, 2)}`,
  ).join('\n\n')}\n`,
};

/** The page's height at first, and after each screenful of a scroll to its end. */
const scrollThrough = (j: Journey) =>
  j.page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const height = scroller.scrollHeight;
    const heights: number[] = [];
    for (let step = 0; step < 400; step++) {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) break;
      scroller.scrollTop += 300;
      for (let i = 0; i < 6; i++) await frame();
      heights.push(scroller.scrollHeight);
    }
    return { height, heights };
  });

test.describe('the page’s height as it is scrolled @views', () => {
  for (const [name, doc] of Object.entries(DOCS)) {
    test(`holds still through ${name}, so the scrollbar doesn’t creep (#1502)`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view: 'redlines' });
      await j.page.evaluate((text) => window.__redlines!.openFile('words.md', text), doc);
      // The blocks are counted a moment after the document opens.
      await j.page.waitForTimeout(400);
      await j.settle();
      const { height, heights } = await scrollThrough(j);
      expect(heights.length, 'the page scrolled').toBeGreaterThan(3);
      const most = Math.max(...heights.map((h) => Math.abs(h - height)));
      expect(most, `as tall as at first (${height}: ${heights.join(',')})`).toBeLessThan(
        height * 0.02,
      );
    });
  }
});
