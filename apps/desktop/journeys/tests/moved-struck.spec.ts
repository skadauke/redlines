// #2235: the old place of any moved block is struck with two lines, as a moved table row's is, and
// a block deleted with no move keeps its one line. Each kind a move takes, written as a move is
// (format §3.14): a paragraph, a heading, a list item, a whole list, a quote, a table and a
// picture, their old places above and their new places below (a code block's move, which only ⌥↑
// from the end of a file writes, is in packages/editor's moved-struck.test.ts). Simple draws no
// old place.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

/** Escapes a block as a deletion's payload holds it. */
const payload = (text: string) =>
  text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '\\n').replace(/--/g, '-\\-');

const KINDS: [string, string][] = [
  ['A moved paragraph.', 'A moved paragraph.'],
  ['## A moved heading', 'A moved heading'],
  ['- A moved list, its first item\n- and its second', 'A moved list'],
  ['> A moved quote.', 'A moved quote.'],
  ['| A moved | table |\n| --- | --- |\n| one | two |', 'A moved'],
  ['![A pale blue square](square.png)', 'A pale blue square'],
];

const IDS = ['b', 'c', 'd', 'f', 'h', 'j'];

function doc(): string {
  const old: string[] = [];
  const now: string[] = [];
  const marks: string[] = [];
  KINDS.forEach(([block], i) => {
    const k = IDS[i]!;
    old.push(`<!--del ${k}2d2 ${payload(block)}\\n\\n-->`, '', `Between ${i + 1}.`, '');
    now.push(`<!--ins ${k}3n3-->`, '', `${block}<!--/${k}3n3--><!--split ${k}4s4-->`, '');
    marks.push(
      `  ${k}2d2: {by: bo, at: 2026-12-22T09:3${i}Z, group: ${k}5g5, move: ${k}3n3}`,
      `  ${k}3n3: {by: bo, at: 2026-12-22T09:3${i}Z, group: ${k}5g5, move: ${k}2d2}`,
      `  ${k}4s4: {by: bo, at: 2026-12-22T09:3${i}Z, group: ${k}5g5}`,
    );
  });
  return [
    'The old places:',
    '',
    ...old,
    '<!--del z2z2 A deleted paragraph, no move.\\n\\n-->',
    '',
    'The new places:',
    '',
    ...now,
    'The end.',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  bo: {name: Bo Chen}',
    'marks:',
    ...marks,
    '  z2z2: {by: bo, at: 2026-12-22T09:40Z}',
    '-->',
    '',
  ].join('\n');
}

/** Saves a pale blue picture at `path`, as another app would (`DevImages` in `src/host.ts`). */
async function save(page: Page, path: string, width: number, height: number) {
  await page.evaluate(
    async ({ path, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#a9c8ec';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace(path, blob);
    },
    { path, width, height },
  );
}

test.describe('the old place of a moved block @images', () => {
  test('is struck with two lines, every kind; a plain deletion with one (#2235)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const scale = j.options.textSize;
    await save(j.page, 'square.png', 120 / scale, 60 / scale);
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc());
    /** How the old place of mark `id` is struck: its text's line, and the line through a picture. */
    const look = async (id: string, near: string) => {
      await j.caretAfter(near);
      await j.settle();
      // A list is drawn as its items, a block each.
      const blocks = j.content.locator(`.rl-struck[data-mark="${id}"]`);
      await expect(blocks.first()).toBeVisible();
      const each = await blocks.evaluateAll((els) =>
        els.map((el) => {
          const del = el.querySelector('.rl-del');
          const frame = el.querySelector('.rl-image-struck .rl-image-frame');
          return {
            text: el.textContent ?? '',
            style: del ? getComputedStyle(del).textDecorationStyle : null,
            picture: frame ? getComputedStyle(frame, '::after').borderBottomStyle : null,
          };
        }),
      );
      const one = (values: (string | null)[]) => [...new Set(values)].join(' ') || null;
      return {
        text: each.map((e) => e.text).join(' '),
        style: one(each.map((e) => e.style)),
        picture: one(each.map((e) => e.picture)),
      };
    };
    const seen: [string, string | null][] = [];
    for (const [i, [, text]] of KINDS.entries()) {
      const struck = await look(`${IDS[i]}2d2`, `Between ${i + 1}.`);
      // A picture is drawn as the picture, with no text.
      if (text !== 'A pale blue square') expect(struck.text).toContain(text.slice(0, 12));
      seen.push([text, text === 'A pale blue square' ? struck.picture : struck.style]);
      // The ghost table's cells and the picture's box: the shots show them.
      if (i === 0) await j.shot('moved-paragraph-heading-list');
      if (i === 4) await j.shot('moved-quote-table');
      if (i === 5) await j.shot('moved-picture-and-a-plain-deletion');
    }
    // Two lines through each text; the picture's two are a band's borders.
    expect(seen).toEqual(
      KINDS.map(([, text]) => [text, text === 'A pale blue square' ? 'solid' : 'double']),
    );
    expect(await look('z2z2', 'The new places')).toMatchObject({ style: 'solid' });
  });

  test('Simple draws no old place', async ({ start }) => {
    const j = await start({ tracking: false, view: 'simple' });
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc());
    await j.caretAfter('The end');
    await j.settle();
    await expect(j.content.locator('.rl-struck, .rl-del')).toHaveCount(0);
    await j.shot('moved-old-places-simple');
  });
});
