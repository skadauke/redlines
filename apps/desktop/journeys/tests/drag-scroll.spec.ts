// #1159: a drag selection past the window's top or bottom scrolls the document with it, faster the
// farther past the edge the pointer is, and keeps growing the selection while it scrolls. #1364: one
// edge scroll serves every drag (`edgeScroll` in @redlines/editor): it moves the page on every
// frame, over a table or a picture at the edge too, and for a block or a table dragged to an edge.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const paragraphs = (n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} has some words in it.`).join('\n\n') +
  '\n';

/** The scroll position of whatever scrolls the document, and the selection's size. */
const state = (j: Journey) =>
  j.page.evaluate(() => {
    const { view } = window.__redlines!.editor;
    let scroller: HTMLElement | null = view.contentDOM;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    const { anchor, head } = view.state.selection.main;
    return { top: scroller?.scrollTop ?? 0, anchor, head };
  });

const STARTS: Record<string, string> = {
  paragraph: 'Opening words\n\n',
  list: '- Opening words\n- another item\n\n',
  quote: '> Opening words\n\n',
  heading: '# Opening words\n\n',
  code: '```\nOpening words\n```\n\n',
  'front matter': '---\ntitle: Opening words\n---\n\n',
  picture: '![Opening words](picture.png)\n\n',
  math: '$$\nOpening words\n$$\n\n',
  table: '| A | B |\n| --- | --- |\n| Opening words | two |\n\n',
};

test.describe('dragging a selection past the edge @selection', () => {
  for (const [kind, head] of Object.entries(STARTS)) {
    for (const tracking of [false, true]) {
      test(`a drag that starts in ${kind} scrolls past the bottom, Track Changes ${tracking ? 'on' : 'off'} (#1159)`, async ({
        start,
      }) => {
        const j = await start({ doc: `${head}${paragraphs(300)}`, tracking, view: 'clean' });
        const height = await j.page.evaluate(() => window.innerHeight);
        const at = (await j.cmText()).indexOf('Opening words') + 3;
        const from = await j.pointAt(at);
        await j.page.mouse.move(from.x + 2, from.y);
        await j.page.mouse.down();
        await j.page.mouse.move(from.x + 20, height - 100, { steps: 6 });
        await j.page.mouse.move(from.x + 20, height + 10, { steps: 4 });
        await j.page.waitForTimeout(600);
        const now = await state(j);
        await j.page.mouse.up();
        expect(now.top, `scrolled (${JSON.stringify(now)})`).toBeGreaterThan(100);
        // At 200% a scroll of the same length crosses half the text.
        expect(now.head, 'the selection grew').toBeGreaterThan(
          now.anchor + 500 / j.options.textSize,
        );
      });
    }
  }

  test('a drag from one table that stops over a second table keeps the text selection (#1159)', async ({
    start,
  }) => {
    const table = (word: string) => `| A | B |\n| --- | --- |\n| ${word} | two |\n`;
    const j = await start({
      doc: `${table('first cell')}\nBetween the tables.\n\n${table('second cell')}\nThe end.\n`,
      tracking: false,
      view: 'clean',
    });
    const from = await j.pointOf('first cell');
    const to = await j.pointOf('second cell');
    await j.page.mouse.move(from.x + 2, from.y);
    await j.page.mouse.down();
    await j.page.mouse.move(to.x + 2, to.y, { steps: 10 });
    await j.page.mouse.up();
    const text = await j.cmText();
    const { anchor, head } = await j.caret();
    expect(anchor, 'from the first cell').toBeLessThan(text.indexOf('Between'));
    expect(head, 'to the second table').toBeGreaterThan(text.indexOf('second cell') - 12);
  });

  for (const tracking of [false, true]) {
    test(`past the bottom, then the top, scrolls and selects, Track Changes ${tracking ? 'on' : 'off'} (#1159)`, async ({
      start,
    }) => {
      const j = await start({ doc: paragraphs(300), tracking, view: 'clean' });
      const height = await j.page.evaluate(() => window.innerHeight);
      const from = await j.pointOf('Paragraph 3 ');
      await j.page.mouse.move(from.x + 2, from.y);
      await j.page.mouse.down();
      // A little way past the bottom edge.
      await j.page.mouse.move(from.x + 20, height - 100, { steps: 6 });
      await j.page.mouse.move(from.x + 20, height + 10, { steps: 4 });
      await j.page.waitForTimeout(600);
      const near = await state(j);
      console.log('NEAR', JSON.stringify(near), height);
      expect(near.top, 'the document scrolled').toBeGreaterThan(100);
      expect(near.head, 'the selection grew with it').toBeGreaterThan(
        near.anchor + 500 / j.options.textSize,
      );
      // Farther past the edge goes faster.
      await j.page.mouse.move(from.x + 20, height + 150, { steps: 4 });
      const mark = await state(j);
      await j.page.waitForTimeout(600);
      const far = await state(j);
      const farSpeed = far.top - mark.top;
      await j.page.mouse.move(from.x + 20, height + 10, { steps: 4 });
      const mark2 = await state(j);
      await j.page.waitForTimeout(600);
      const nearSpeed = (await state(j)).top - mark2.top;
      expect(farSpeed, 'farther is faster').toBeGreaterThan(nearSpeed * 1.5);
      // Back past the top: it scrolls up again and the selection shrinks.
      await j.page.mouse.move(from.x + 20, -60, { steps: 8 });
      const before = await state(j);
      await j.page.waitForTimeout(800);
      const up = await state(j);
      expect(up.top, 'scrolled back up').toBeLessThan(before.top - 100);
      await j.page.mouse.up();
      expect(up.head, 'the selection followed it up').toBeLessThan(far.head);
    });
  }
});

/** Paragraphs, a table, a picture and a block to drag, with room to scroll above and below. */
const MIXED = [
  paragraphs(40),
  'Above the blocks.',
  '',
  '| One | Two |',
  '| --- | --- |',
  '| Cell | Cell |',
  '| Cell | Cell |',
  '| Cell | Cell |',
  '',
  'Between the table and the picture.',
  '',
  '![A red square](red.png)',
  '',
  'A block to drag, a paragraph.',
  '',
  paragraphs(40),
].join('\n');

/** Gives the page's `red.png` a picture of its own making, 800 by 200, low enough that a held drag passes it at 200%. */
async function picture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 200;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c0392b';
    context.fillRect(0, 0, 800, 400);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    window.__redlinesImages!.replace('red.png', blob);
  });
}

/** Scrolls the page until the top of the line that holds `needle` is at `y`, and holds still there. */
async function bring(j: Journey, needle: string, y: number): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const off = await j.page.evaluate(
      ({ needle, y }) => {
        const view = window.__redlines!.editor.view as unknown as {
          state: { doc: { toString(): string } };
          documentTop: number;
          lineBlockAt(pos: number): { top: number };
        };
        const top =
          view.documentTop + view.lineBlockAt(view.state.doc.toString().indexOf(needle)).top;
        document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop += top - y;
        return top - y;
      },
      { needle, y },
    );
    await j.settle();
    if (Math.abs(off) < 1) return;
  }
}

/** The page's scroll position on each of the next `frames` frames. */
const perFrame = (j: Journey, frames: number) =>
  j.page.evaluate(async (frames) => {
    const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
    const tops: number[] = [];
    for (let i = 0; i < frames; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      tops.push(scroller.scrollTop);
    }
    return tops;
  }, frames);

/** How many of the frames moved the page, of those that could. */
const moved = (tops: number[]) => tops.slice(1).filter((top, i) => top !== tops[i]).length;

/** Nearly every frame: a busy machine may draw a frame twice. CodeMirror's own scroll, on a 50 ms
 * timer, moved the page on one frame in three. */
const most = (tops: number[]) => Math.floor(0.9 * (tops.length - 1));

const pageTop = (j: Journey) =>
  j.page.evaluate(() => document.querySelector<HTMLElement>('.rl-scroller')!.scrollTop);

test.describe('the edge scroll of every drag @selection', () => {
  // What is at the edge, the line to bring there, how far above the edge its top goes (past the
  // space above it), what the pointer is then over, and the text the drag starts from.
  for (const [what, needle, above, inside, from] of [
    ['a table', '| Cell | Cell |', 60, '.rl-tbl', 'Above the blocks'],
    ['a picture', '![A red square]', 100, '.rl-image', 'Between the table'],
    ['a paragraph', 'Between the table', 20, '.cm-line', 'Above the blocks'],
  ] as const) {
    test(`a selection held at the bottom edge over ${what} scrolls the page on every frame (#1364)`, async ({
      start,
    }) => {
      const j = await start({ tracking: false, view: 'clean' });
      await picture(j.page);
      await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), MIXED);
      const height = await j.page.evaluate(() => window.innerHeight);
      // The block a little above the edge, so that it is under the pointer there; again once the
      // picture has loaded.
      await bring(j, '![A red square]', height / 2);
      await expect
        .poll(() =>
          j.page.evaluate(
            () => document.querySelector<HTMLImageElement>('.rl-image img')?.complete,
          ),
        )
        .toBe(true);
      await bring(j, needle, height - above);
      const press = await j.pointOf(from);
      // The middle of the column, where a picture is too.
      const at = { x: (await center(j, '.cm-content'))[0], y: height - 8 };
      const under = await j.page.evaluate(
        ({ x, y, inside }) => {
          const hit = document.elementFromPoint(x, y);
          return hit?.closest(inside) ? 'yes' : `${hit?.tagName}.${hit?.className}`;
        },
        { ...at, inside },
      );
      expect(under, `the pointer at the edge is over ${what}`).toBe('yes');
      await j.page.mouse.move(press.x + 2, press.y);
      await j.page.mouse.down();
      await j.page.mouse.move(at.x, at.y, { steps: 8 });
      const reached = (await j.caret()).head;
      // Long enough to pass the picture.
      const tops = await perFrame(j, 90);
      const head = (await j.caret()).head;
      await j.shot(`held-over-${what.split(' ')[1]}`);
      await j.page.mouse.up();
      expect(tops.at(-1)! - tops[0]!, 'the page scrolled').toBeGreaterThan(100);
      expect(
        moved(tops),
        `the page moved on every frame (${tops.join(',')})`,
      ).toBeGreaterThanOrEqual(most(tops));
      expect(head, 'the selection grew with it').toBeGreaterThan(reached);
    });
  }

  test('a selected block dragged to the bottom and the top edge scrolls the page, and Escape lets it go (#1364)', async ({
    start,
  }) => {
    const j = await start({ doc: MIXED, tracking: false, view: 'clean' });
    const height = await j.page.evaluate(() => window.innerHeight);
    await bring(j, 'A block to drag', height / 2);
    await j.selectText('A block to drag, a paragraph.');
    const before = await j.cmText();
    const from = await j.pointOf('block to drag');
    await j.page.mouse.move(from.x + 2, from.y);
    await j.page.mouse.down();
    await j.page.mouse.move(from.x + 10, from.y + 30, { steps: 4 });
    await j.page.mouse.move(from.x + 10, height - 6, { steps: 8 });
    const start0 = await pageTop(j);
    const down = await perFrame(j, 30);
    expect(down.at(-1)! - start0, 'the page scrolled down').toBeGreaterThan(100);
    expect(moved(down), `on every frame (${down.join(',')})`).toBeGreaterThanOrEqual(most(down));
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(1);
    await j.shot('block-at-bottom-edge');
    await j.page.mouse.move(from.x + 10, 6, { steps: 8 });
    const start1 = await pageTop(j);
    const up = await perFrame(j, 30);
    expect(up.at(-1)! - start1, 'the page scrolled up').toBeLessThan(-100);
    await j.page.keyboard.press('Escape');
    await j.page.mouse.up();
    expect(await j.cmText(), 'Escape moved nothing').toBe(before);
  });

  test('a table dragged by its handle to the bottom and the top edge scrolls the page (#1364)', async ({
    start,
  }) => {
    const j = await start({ doc: MIXED, tracking: false, view: 'clean' });
    const height = await j.page.evaluate(() => window.innerHeight);
    await bring(j, '| One | Two |', height / 2);
    const before = await j.cmText();
    await j.page.mouse.move(...(await center(j, '.rl-tbl')));
    const handle = (await j.page.locator('.rl-table-select').boundingBox())!;
    await j.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await j.page.mouse.down();
    await j.page.mouse.move(handle.x + 10, handle.y + 40, { steps: 6 });
    await j.page.mouse.move(handle.x + 40, height - 6, { steps: 8 });
    const start0 = await pageTop(j);
    const down = await perFrame(j, 30);
    expect(down.at(-1)! - start0, 'the page scrolled down').toBeGreaterThan(100);
    expect(moved(down), `on every frame (${down.join(',')})`).toBeGreaterThanOrEqual(most(down));
    await j.page.mouse.move(handle.x + 40, 6, { steps: 8 });
    const start1 = await pageTop(j);
    const up = await perFrame(j, 30);
    expect(up.at(-1)! - start1, 'the page scrolled up').toBeLessThan(-100);
    await j.page.keyboard.press('Escape');
    await j.page.mouse.up();
    expect(await j.cmText(), 'Escape moved nothing').toBe(before);
  });
});

/** The middle of the first element `selector` finds, as the mouse's arguments. */
async function center(j: Journey, selector: string): Promise<[number, number]> {
  const box = (await j.page.locator(selector).first().boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}
