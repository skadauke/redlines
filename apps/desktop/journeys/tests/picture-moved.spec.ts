// #2188: a picture moved with Track Changes on is written as a linked move. Its old place is drawn
// as the picture, faded and struck through, never as its Markdown source, and its new place has the
// move's double underline under the picture, as a moved paragraph's text has it (docs/design.md,
// "Deleted blocks show as blocks"). The page has no files: its development build has a stand-in
// for them (`window.__redlinesImages`, `DevImages` in `src/host.ts`).

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

const DOC = [
  'Before the picture.',
  '',
  '![A pale blue square](square.png)',
  '',
  'A paragraph the picture moves past.',
  '',
  'After the move.',
  '',
].join('\n');

/** Saves a pale blue picture `width` × `height` at `path`, as another app would. */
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

test.describe('a moved picture, drawn @images', () => {
  test('the old place a struck picture, the new place its double underline (#2188)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const scale = j.options.textSize;
    await save(j.page, 'square.png', 160 / scale, 100 / scale);
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), DOC);
    await j.page.evaluate(() => window.__redlines!.editor.setTracking(true, { inFile: false }));
    await j.caretBefore('![A pale');
    await j.press('Alt+ArrowDown');
    await j.settle();
    const text = await j.text();
    expect(text).toMatch(/<!--del [a-z0-9]{4} !\[A pale blue square\]\(square\.png\)\\n\\n-->/);
    expect(text).toMatch(/move: [a-z0-9]{4}/);
    await j.caretAfter('After the');
    await j.settle();
    const struck = j.page.locator('.cm-content .rl-struck');
    await expect(struck.locator('.rl-image-struck img')).toHaveCount(1);
    await expect(struck).not.toContainText('![');
    const moved = j.page.locator('.cm-content > .cm-line.rl-moved-picture');
    await expect(moved.locator('.rl-image-own img')).toHaveCount(1);
    // The old place stands above the paragraph it moved past, and the new place below it.
    const order = await j.page.evaluate(() => {
      const top = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect().top ?? NaN;
      const past = [...document.querySelectorAll('.cm-content > .cm-line')].find((line) =>
        line.textContent?.startsWith('A paragraph'),
      );
      const middle = past?.getBoundingClientRect().top ?? NaN;
      return top('.rl-struck') < middle && middle < top('.rl-moved-picture');
    });
    expect(order).toBe(true);
    await j.baseline('picture-moved');
  });

  test('a picture deleted in a list item and in a quote: struck, in its line (#2188)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const scale = j.options.textSize;
    await save(j.page, 'square.png', 160 / scale, 100 / scale);
    // As a deletion with Track Changes on writes them: the item's picture, and the quote's.
    const doc = [
      'A list:',
      '',
      '- One item.',
      '- <!--del k3x9 ![A pale blue square](square.png)\\n- -->',
      '  Another item.',
      '',
      '> A quote.',
      '>',
      '> <!--del m2b4 ![A pale blue square](square.png)\\n>\\n> -->',
      '>',
      '> The quote goes on.',
      '',
      'The end.',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      'marks:',
      '  k3x9: {by: ada, at: 2026-12-22T09:30Z}',
      '  m2b4: {by: ada, at: 2026-12-22T09:31Z}',
      '-->',
      '',
    ].join('\n');
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
    await j.caretAfter('The end');
    await j.settle();
    const struck = j.page.locator('.cm-content .rl-struck-blocks');
    await expect(struck.locator('.rl-image-struck img')).toHaveCount(2);
    await expect(struck.first()).not.toContainText('![');
    await j.baseline('picture-struck-item-quote');
  });

  test('a moved remote picture: the double underline under its description (#2188)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const doc = DOC.replace('square.png', 'https://example.com/harbor.png');
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), doc);
    await j.page.evaluate(() => window.__redlines!.editor.setTracking(true, { inFile: false }));
    await j.caretBefore('![A pale');
    await j.press('Alt+ArrowDown');
    await j.caretAfter('After the');
    await j.settle();
    const moved = j.page.locator('.cm-content > .cm-line.rl-moved-picture .rl-image-missing');
    await expect(moved).toHaveCount(1);
    const line = await moved.evaluate((el) => {
      const style = getComputedStyle(el);
      return `${style.textDecorationLine} ${style.textDecorationStyle}`;
    });
    expect(line).toBe('underline double');
    await j.baseline('picture-moved-remote');
  });

  test('a click on a struck picture puts the caret where one beside it does (#2188)', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    const scale = j.options.textSize;
    await save(j.page, 'square.png', 160 / scale, 100 / scale);
    await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), DOC);
    await j.page.evaluate(() => window.__redlines!.editor.setTracking(true, { inFile: false }));
    await j.caretBefore('![A pale');
    await j.press('Alt+ArrowDown');
    await j.caretAfter('After the');
    await j.settle();
    const picture = j.page.locator('.cm-content .rl-struck .rl-image-struck img');
    await expect(picture).toHaveCount(1);
    const at = async (x: number, y: number) => {
      await j.caretAfter('After the');
      await j.page.mouse.click(x, y);
      await j.settle();
      return j.page.evaluate(() => window.__redlines!.editor.view.state.selection.main.head);
    };
    const box = (await picture.boundingBox())!;
    const block = (await j.page.locator('.cm-content .rl-struck').boundingBox())!;
    for (const y of [box.y + box.height / 2, box.y + box.height * 0.85]) {
      expect(await at(box.x + box.width / 2, y)).toBe(await at(block.x + block.width - 20, y));
    }
  });
});
