// The view holds still while the wheel scrolls it (#1875, #1854): through the Test Drive's
// documents, the shape of the document a report came from, and one with pictures, tables, formulas,
// long wrapped lines, code and margin notes, at two window widths, in every look. Every frame of
// the scroll is read (`scroll-record.ts`):
//
// - the text never moves against the wheel, nor further than the wheel turned;
// - the scroll position never moves against the wheel, where nothing above the window is new;
// - the height CodeMirror counts an undrawn line at never changes. It changed when a short
//   paragraph's first line, which holds the space above its block, was taken for a line of text
//   (43 px for 27): every measured height was thrown away, the page's length changed by half in
//   one frame (35,000 px to 52,000 in the long document), and the view leapt 1,240 px forward at
//   one place and 3,330 px back at another.

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';
import {
  type Frame,
  jumps,
  scrollBacks,
  startRecording,
  stopRecording,
} from '../src/scroll-record.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files (`DevImages` in `src/host.ts`). */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const fixture = (name: string) =>
  readFileSync(new URL(`../documents/build-24/${name}`, import.meta.url), 'utf8');

const sentence = (n: number) =>
  `Sentence ${n} of the paragraph says a few plain words about the harbor, its lamps and the fog. `;

/** Text of about `length` letters, cut at a word. */
function prose(length: number, from = 0): string {
  let text = '';
  for (let n = from; text.length < length; n++) text += sentence(n);
  return text.slice(0, text.lastIndexOf(' ', length)).trim();
}

/** `text` in lines of at most `width` letters, as a document wrapped by hand has them. */
function wrapped(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/**
 * The shape of the document #1854's report came from: 46 lines, about 7 KB, the longest line 905
 * letters, no changes, comments, pictures or tables. Its paragraphs are wrapped by hand, so some end
 * in a short line, and some start with one ("In short:"), which holds the space above its block:
 * the two kinds of short line that CodeMirror took its sample from in turn.
 */
const REPORT_SHAPE = (() => {
  const lines = ['# Field notes'];
  for (let i = 0; i < 9; i++) {
    lines.push('');
    if (i === 4) {
      lines.push(
        prose(920).slice(0, 905),
        ...wrapped(prose(470, 2), 240).slice(0, 2),
        'and so on.',
      );
      continue;
    }
    const first = i % 2 === 1 ? ['In short:', 'How it works:'][(i >> 1) % 2]! : null;
    const text = wrapped(`${prose(first ? 440 : 650, i)} So it goes.`, 230).slice(0, first ? 2 : 3);
    lines.push(...(first ? [first] : []), ...text, ['and so on.', 'as before.'][i % 2]!);
  }
  return `${lines.join('\n')}\n`;
})();

/** Mark ids, as the format writes them (no vowels, `y`, `l`, `0` or `1`). */
const id = (n: number) => {
  const letters = 'bcdfghjkmnpqrstvwxz23456789';
  let text = '';
  for (let i = 0, rest = n + 9000; i < 4; i++, rest = Math.floor(rest / letters.length))
    text += letters[rest % letters.length];
  return text;
};

/** Pictures of several shapes, as `[path, width, height, color]`. */
const PICTURES: [string, number, number, string][] = [
  ['wide.png', 1600, 500, '#9db4c0'],
  ['tall.png', 400, 900, '#c2b8a3'],
  ['figure.png', 320, 320, '#a9c5e8'],
];

/**
 * Everything that has a height of its own, section after section: a long paragraph that wraps, with
 * a tracked insertion; a short line that starts a block; a list; a table; a picture; a formula in a
 * line and one of its own; a quote; code; and a paragraph with a comment, which draws a margin note.
 */
const MIXED = (() => {
  const body: string[] = ['# Harbor Lantern field notes', ''];
  const marks: string[] = [];
  const comments: string[] = [];
  for (let n = 0; n < 10; n++) {
    const ins = id(n * 2);
    const cmt = id(n * 2 + 1);
    marks.push(`  ${ins}: {by: teo, at: 2026-11-30T09:${10 + n}Z}`);
    comments.push(
      `  ${cmt}:\n    by: teo\n    at: 2026-11-30T10:${10 + n}Z\n    text: |-\n      Is part ${n + 1} the whole routine?`,
    );
    body.push(
      `## ${n + 1}. The ${['north', 'south', 'east', 'west'][n % 4]} pier`,
      '',
      `${prose(520 + n * 40, n)}<!--ins ${ins}--> Teo adds that the book is kept in a tin box.<!--/${ins}-->`,
      '',
      'How it works:',
      '',
      '- Pier crew',
      '  - Ines, evening shift',
      '  - Joao, morning shift',
      '- Harbor office',
      '',
      '| Item  | Count | Where   |',
      '| ----- | ----- | ------- |',
      '| Oil   | 12    | Shed    |',
      '| Wicks | 40    | Cabinet |',
      `| Glass | ${n + 3}     | ${prose(60 + n * 30, n + 3)} |`,
      '',
      // A table under a table, every other time: the space between them is the second one's.
      ...(n % 2
        ? ['| Shift   | Keeper |', '| ------- | ------ |', '| Evening | Ines   |', '']
        : []),
      n % 3 === 1
        ? '<img src="tall.png" alt="A tall one" width="200">'
        : `![A picture](${n % 3 === 0 ? 'wide.png' : 'figure.png'})`,
      '',
      `A formula $a^2 + b^2 = c^2$ in a line, and one of its own after ${prose(150, n + 5)}`,
      '',
      '$$',
      'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
      '$$',
      '',
      '> The sea keeps no ledger, but the keeper does.',
      '',
      '```js',
      'const lamp = { oil: 12, wicks: 40 };',
      'light(lamp);',
      '```',
      '',
      `The season ends in <!--cmt ${cmt}-->November<!--/${cmt}-->, and the last entry is the same.`,
      '',
      'In short:',
      '',
      prose(260, n + 7),
      '',
    );
  }
  return [
    ...body,
    '<!-- redlines',
    "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
    'version: 1',
    'view: redlines',
    'people:',
    '  mira: {name: Mira Okafor, email: mira@example.org}',
    '  teo: {name: Teo Brandt, email: teo@example.org}',
    'marks:',
    ...marks,
    'comments:',
    ...comments,
    '-->',
    '',
  ].join('\n');
})();

const DOCS: Record<string, () => string> = {
  'the report’s shape': () => REPORT_SHAPE,
  'the Test Drive’s long document': () => fixture('Long document.md'),
  'the Test Drive’s document': () => fixture('Build 24.md'),
  'pictures, tables, formulas and notes': () => MIXED,
};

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
  }, PICTURES);
}

/** Opens `doc` as a file, as the app opens one, and waits until it is drawn and counted. */
async function open(j: Journey, doc: string): Promise<void> {
  await pictures(j.page);
  await j.page.evaluate((text) => window.__redlines!.openFile('notes.md', text), doc);
  // The blocks and the pictures are counted a moment after the document opens.
  await j.page.waitForTimeout(600);
  await j.settle();
}

const frame = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

const atEnd = (page: Page, direction: 1 | -1) =>
  page.evaluate((dir) => {
    const s = document.querySelector<HTMLElement>('.rl-scroller')!;
    return dir > 0 ? s.scrollTop + s.clientHeight >= s.scrollHeight - 1 : s.scrollTop <= 0;
  }, direction);

/** A stretch read slowly, a faster one, and a fling of less than the window, so that two frames
 * always share a line to read the text's place from: `[events, px an event]`. */
const HAND: [number, number][] = [
  [24, 40],
  [10, 240],
  [6, 560],
];

/**
 * The wheel as a hand turns it: `bursts` one after another, and again, one event a frame, until
 * the page's end (or `most` events).
 */
async function wheel(page: Page, direction: 1 | -1, most = 1500, bursts = HAND): Promise<void> {
  let sent = 0;
  for (let round = 0; sent < most; round++) {
    const [count, step] = bursts[round % bursts.length]!;
    // The hand shifts on the wheel: the pointer moves a little, over the text, and the editor
    // checks what is under it while the page scrolls on (#1854's error came from that check).
    await page.mouse.move(520 + (round % 5) * 12, 400 + (round % 3) * 20);
    for (let i = 0; i < count && sent < most; i++, sent++) {
      await page.mouse.wheel(0, step * direction);
      await frame(page);
    }
    if (await atEnd(page, direction)) break;
  }
  // What the last events scrolled is drawn, and what follows a scroll has run.
  await page.waitForTimeout(350);
}

/** Says a recording's frames around `at`, for a failure's message. */
const around = (frames: readonly Frame[], at: number) =>
  frames
    .slice(Math.max(0, at - 2), at + 2)
    .map((f) => `top ${Math.round(f.scrollTop)} of ${f.scrollHeight}, wheel ${f.wheel}`)
    .join(' | ');

/** Holds one pass of the wheel to what the top of this file says. */
function hold(frames: Frame[], direction: 1 | -1, pass: string, scrollHolds: boolean): void {
  expect(frames.length, `${pass}: frames were read`).toBeGreaterThan(10);
  const travelled = (frames.at(-1)!.scrollTop - frames[0]!.scrollTop) * direction;
  expect(travelled, `${pass}: the page scrolled`).toBeGreaterThan(100);
  expect(
    jumps(frames, direction).map(
      (jump) => `${JSON.stringify(jump)} (${around(frames, jump.frame)})`,
    ),
    `${pass}: the text never moves against the wheel, nor further than it turned`,
  ).toEqual([]);
  if (scrollHolds) {
    expect(
      scrollBacks(frames, direction).map((at) => around(frames, at)),
      `${pass}: the scroll position never moves against the wheel`,
    ).toEqual([]);
  }
  const heights = [...new Set(frames.map((f) => Math.round(f.lineHeight * 10) / 10))];
  expect(heights, `${pass}: a line of text is counted at one height throughout`).toHaveLength(1);
}

/**
 * What CodeMirror says when its measuring gives up before the page is drawn as it counts it
 * ("Measure loop restarted more than 5 times", "Viewport failed to stabilize"): it leaves lines
 * counted and not drawn, which is where #1854's error came from. The list fills as the page says it.
 */
function unsettled(page: Page): string[] {
  const said: string[] = [];
  page.on('console', (message) => {
    if (/Measure loop restarted|Viewport failed to stabilize/.test(message.text()))
      said.push(message.text());
  });
  return said;
}

/**
 * The errors of #1854 as the page says them: CodeMirror's check of what is under the pointer
 * (`posAtCoords`, `scanTile`) reading a line that is counted and not drawn (`tile.length` of null).
 * The fixture fails a journey on any error in the page; this says which one it was.
 */
function hoverErrors(page: Page): string[] {
  const said: string[] = [];
  const read = (text: string) => {
    if (/scanTile|tile\.length|posAtCoords|posAndSideAtCoords/.test(text)) said.push(text);
  };
  page.on('pageerror', (error) => read(`${error.message}\n${error.stack ?? ''}`));
  page.on('console', (message) => {
    if (message.type() === 'error') read(message.text());
  });
  return said;
}

/** The height CodeMirror holds for each block of the document, by the line it starts at. */
const blockHeights = (page: Page) =>
  page.evaluate(() => {
    const { view } = window.__redlines!.editor as unknown as {
      view: {
        state: { doc: { lines: number; line(n: number): { from: number; text: string } } };
        lineBlockAt(pos: number): { from: number; height: number };
      };
    };
    const { doc } = view.state;
    const heights: Record<number, [number, string]> = {};
    let last = -1;
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      const block = view.lineBlockAt(line.from);
      if (block.from === last) continue;
      last = block.from;
      heights[n] = [block.height, line.text.slice(0, 30)];
    }
    return heights;
  });

test.describe('the view holds still while it is scrolled @views', () => {
  test.setTimeout(180_000);

  for (const [name, doc] of Object.entries(DOCS)) {
    for (const width of [1280, 860]) {
      test(`the wheel through ${name}, ${width} px wide: down to the end and back up (#1875)`, async ({
        start,
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        const gaveUp = unsettled(page);
        const j = await start();
        await open(j, doc());
        await page.mouse.move(width / 2, 420);
        await startRecording(page);
        await wheel(page, 1);
        const down = await stopRecording(page);
        if (width === 1280) await j.shot(`scrolled-to-the-end-${name.replace(/[^a-z]+/gi, '-')}`);
        await startRecording(page);
        await wheel(page, -1);
        const up = await stopRecording(page);
        hold(down, 1, 'down', true);
        hold(up, -1, 'back up', true);
        expect(gaveUp, 'the editor’s measuring settled in every frame').toEqual([]);
      });
    }
  }

  for (const name of ['the Test Drive’s long document', 'pictures, tables, formulas and notes']) {
    test(`a line keeps the height it was measured at as ${name} is scrolled back over it (#1875)`, async ({
      start,
      page,
    }) => {
      // A table's row was 5 px taller while it was the first or the last row drawn, where
      // CodeMirror's box around the rows near the window was cut: the room around the table was
      // measured into it. The page's length changed as each table was scrolled past.
      const j = await start();
      await open(j, DOCS[name]!());
      await page.mouse.move(640, 420);
      await wheel(page, 1, 1500, [[1, 560]]);
      const measured = await blockHeights(page);
      const changed = new Map<number, string>();
      for (let step = 0; step < 400 && !(await atEnd(page, -1)); step++) {
        await page.mouse.wheel(0, -240);
        await frame(page);
        for (const [line, [height, text]] of Object.entries(await blockHeights(page))) {
          const was = measured[Number(line)]?.[0] ?? height;
          if (Math.abs(height - was) > 1.5)
            changed.set(Number(line), `line ${line} “${text}”: ${was} px, then ${height}`);
        }
      }
      expect([...changed.values()], 'no line changed its height').toEqual([]);
    });
  }

  for (const name of [
    'the Test Drive’s long document',
    'the Test Drive’s document',
    'pictures, tables, formulas and notes',
  ]) {
    for (const width of [1280, 860]) {
      test(`the page of ${name}, ${width} px wide, is as long when it opens as once every line is drawn (#1972)`, async ({
        start,
        page,
      }) => {
        // A line not drawn yet is counted from its letters, the column's width and a plain line's
        // height. A list item has less of the column, and a table's row is drawn as a row of
        // cells: counted as lines of text, they were short, and the page grew by a fifth as it
        // was scrolled. The scrollbar's thumb crept, and a press in its track landed off.
        await page.setViewportSize({ width, height: 800 });
        const j = await start();
        await open(j, DOCS[name]!());
        // Once what is counted from outside the text has arrived: the pictures' sizes (#1367),
        // the widths of the tables' columns, the spaces measured on the lines drawn.
        let opened = 0;
        for (let still = 0, tries = 0; still < 3 && tries < 40; tries++) {
          await page.waitForTimeout(150);
          const now = await page.evaluate(
            () => document.querySelector<HTMLElement>('.rl-scroller')!.scrollHeight,
          );
          still = now === opened ? still + 1 : 0;
          opened = now;
        }
        const counted = await blockHeights(page);
        // Every line drawn once: down a window at a time, each drawn and measured.
        for (let step = 0; step < 400 && !(await atEnd(page, 1)); step++) {
          await page.evaluate(() => {
            const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
            scroller.scrollTop += scroller.clientHeight * 0.8;
          });
          await frame(page);
          await frame(page);
        }
        await page.waitForTimeout(300);
        const drawn = await page.evaluate(
          () => document.querySelector<HTMLElement>('.rl-scroller')!.scrollHeight,
        );
        const measured = await blockHeights(page);
        // Where the count was furthest off, for a failure's message.
        const off = Object.entries(measured)
          .map(([line, [height, text]]) => {
            const was = counted[Number(line)]?.[0] ?? height;
            return { line: Number(line), text, by: Math.round(height - was) };
          })
          .filter(({ by }) => Math.abs(by) >= 8)
          .sort((a, b) => Math.abs(b.by) - Math.abs(a.by))
          .slice(0, 12)
          .map(({ line, text, by }) => `line ${line} “${text}”: ${by > 0 ? '+' : ''}${by} px`);
        expect(
          Math.abs(drawn - opened) / drawn,
          `opened at ${opened} px, ${drawn} px once drawn; furthest off: ${off.join(', ')}`,
        ).toBeLessThan(0.03);
      });
    }
  }

  test('the wheel after a press in the scrollbar took the long document to its middle: up, where no line was drawn yet, then down (#1875)', async ({
    start,
    page,
  }) => {
    // At #1992's base this press and wheel had CodeMirror's measuring give up ("Measure loop
    // restarted more than 5 times") and then the check of what is under the pointer read a line
    // that wasn't drawn: `TypeError: null is not an object (evaluating 'tile.length')` (#1854).
    const gaveUp = unsettled(page);
    const hover = hoverErrors(page);
    const j = await start();
    await open(j, fixture('Long document.md'));
    await page.mouse.move(640, 420);
    // In one step, as a press in the scrollbar's track goes: nothing between is drawn or measured.
    await page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
      scroller.scrollTop = 0.55 * (scroller.scrollHeight - scroller.clientHeight);
    });
    await page.waitForTimeout(400);
    await j.settle();
    await startRecording(page);
    // Up at the paces CodeMirror draws ahead of (250 px a frame). A fling outruns what is drawn:
    // the lines it uncovers are measured under the window's top edge, and what they hold more than
    // they were counted at moves the text below them that much further than the wheel turned (a
    // tenth to a third further, in the wheel's direction, while tables and list items are counted
    // short; #1502 is where the counts are made closer).
    await wheel(page, -1, 120, HAND.slice(0, 2));
    const up = await stopRecording(page);
    await startRecording(page);
    await wheel(page, 1, 120);
    const down = await stopRecording(page);
    // Lines above the window are measured as they are first drawn, and the scroll position is
    // corrected for what they add: the text is what holds still here.
    hold(up, -1, 'up', false);
    hold(down, 1, 'down again', false);
    expect(gaveUp, 'the editor’s measuring settled in every frame').toEqual([]);
    expect(hover, 'the check of what is under the pointer read no line not drawn (#1854)').toEqual(
      [],
    );
  });

  // A fling faster than CodeMirror draws ahead of (560 px an event) moved the text further than
  // the wheel turned in two places of the long document, by 65–95 px: the lines it drew under the
  // window's top edge had been counted short, and the line held still was the one at the window's
  // top, never drawn, so every correction of its counted height moved the lines drawn under it.
  // The counts are closer (`text-size.ts`, `space-estimate.ts`) and the line held still is one
  // drawn in the frame before (`scroll-anchor.ts`, #1972).
  test('a fling up from where a press in the scrollbar took the long document, through lines never drawn (#1875, #1972)', async ({
    start,
    page,
  }, info) => {
    const hover = hoverErrors(page);
    const j = await start();
    await open(j, fixture('Long document.md'));
    await page.mouse.move(640, 420);
    await page.evaluate(() => {
      const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
      scroller.scrollTop = 0.55 * (scroller.scrollHeight - scroller.clientHeight);
    });
    await page.waitForTimeout(400);
    await j.settle();
    const counted = await blockHeights(page);
    await startRecording(page);
    await wheel(page, -1, 60, [[60, 560]]);
    const up = await stopRecording(page);
    // The lines the fling drew that hold more or less than they were counted at, for the issue.
    const off = Object.entries(await blockHeights(page))
      .map(([line, [height, text]]) => ({
        line,
        text,
        by: height - (counted[Number(line)]?.[0] ?? height),
      }))
      .filter(({ by }) => Math.abs(by) >= 8)
      .map(
        ({ line, text, by }) => `line ${line} “${text}”: ${by > 0 ? '+' : ''}${Math.round(by)} px`,
      );
    info.annotations.push({ type: 'counted off', description: off.join('; ') });
    hold(up, -1, 'a fling up', false);
    expect(hover, 'the check of what is under the pointer read no line not drawn (#1854)').toEqual(
      [],
    );
  });
});

/** How much further than the wheel had turned the text moved, in each frame where it did (as
 * `jumps` reads a recording, less its slack). */
function overshoots(frames: readonly Frame[], direction: 1 | -1): number[] {
  const found: number[] = [];
  let owed = (frames[0]?.wheel ?? 0) * direction;
  for (let i = 1; i < frames.length; i++) {
    const was = new Map(frames[i - 1]!.lines);
    owed += frames[i]!.wheel * direction;
    const moves = frames[i]!.lines.filter(([id]) => was.has(id))
      .map(([id, top]) => (was.get(id)! - top) * direction)
      .sort((a, b) => a - b);
    if (moves.length === 0) {
      owed = 0;
      continue;
    }
    const moved = moves[Math.floor(moves.length / 2)]!;
    if (moved > owed + 4) found.push(Math.round(moved - owed));
    owed = Math.max(0, owed - Math.max(0, moved));
  }
  return found;
}

/**
 * The places of the long document where #2324's review measured a fling up at 200% (its R2): the
 * window's top at the top of each line, then 40 wheel events of 560 px up, one a frame. How much
 * further than the wheel the text moved there, jump by jump, on the Epic before #2324 and #2403
 * (e9f4f07e8; this journey, light-200; dark-200 read the same but at line 760, 254 px together):
 * the largest jump and their sum. #2403 holds still the line drawn in the frame before, and is held
 * to be no worse at any of them (#1875).
 */
const FLING_PLACES: Record<number, { largest: number; sum: number }> = {
  109: { largest: 45, sum: 57 },
  217: { largest: 91, sum: 235 },
  326: { largest: 71, sum: 172 },
  434: { largest: 66, sum: 120 },
  543: { largest: 73, sum: 106 },
  652: { largest: 55, sum: 55 },
  760: { largest: 81, sum: 214 },
  869: { largest: 140, sum: 408 },
  977: { largest: 56, sum: 310 },
};

test.describe('a fling up at the places #2324’s review measured @views', () => {
  test.setTimeout(240_000);
  for (const line of Object.keys(FLING_PLACES).map(Number)) {
    test(`a fling up from line ${line} of the long document (#1875, #2403)`, async ({
      start,
      page,
    }, info) => {
      const j = await start();
      await open(j, fixture('Long document.md'));
      await page.mouse.move(640, 420);
      // The window's top at the line's top, as CodeMirror counts it, and drawn there.
      for (let i = 0; i < 3; i++) {
        await page.evaluate((n) => {
          const { view } = window.__redlines!.editor as unknown as {
            view: {
              state: { doc: { line(n: number): { from: number } } };
              lineBlockAt(pos: number): { top: number };
              documentTop: number;
              scrollDOM: HTMLElement;
            };
          };
          const block = view.lineBlockAt(view.state.doc.line(n).from);
          const scroller = document.querySelector<HTMLElement>('.rl-scroller')!;
          scroller.scrollTop += view.documentTop + block.top - scroller.getBoundingClientRect().top;
        }, line);
        await page.waitForTimeout(250);
      }
      await j.settle();
      await startRecording(page);
      await wheel(page, -1, 40, [[40, 560]]);
      const up = await stopRecording(page);
      // The fling went up: the frames were read, and the text moved most of the wheel's way.
      expect(up.length, `line ${line}: frames were read`).toBeGreaterThan(30);
      const travelled = up[0]!.scrollTop - up.at(-1)!.scrollTop;
      // (From line 109 the top of the page is nearer than the wheel's whole way.)
      expect(travelled, `line ${line}: the page scrolled up`).toBeGreaterThan(
        Math.min(10_000, up[0]!.scrollTop * 0.9),
      );
      const over = overshoots(up, -1);
      const largest = Math.max(0, ...over);
      const sum = over.reduce((a, b) => a + b, 0);
      info.annotations.push({
        type: 'further than the wheel',
        description: `line ${line}: ${over.join(', ') || 'none'} (largest ${largest}, sum ${sum})`,
      });
      if (!info.project.name.endsWith('-200')) return;
      const epic = FLING_PLACES[line]!;
      expect(
        largest,
        `line ${line}: the largest jump, the Epic's ${epic.largest}`,
      ).toBeLessThanOrEqual(epic.largest);
      expect(sum, `line ${line}: the jumps together, the Epic's ${epic.sum}`).toBeLessThanOrEqual(
        epic.sum,
      );
    });
  }
});
