// Blocks in a quote (#1904) are drawn as they are outside one, inside the quote's bar: code is a
// box with no `>` in it, as a code block in a list item is (#1551). The pictures put each kind in a
// quote beside the same kind at the top level.

import type { Page } from '@playwright/test';
import { expect, test, type Journey } from '../src/journey.ts';

/** Saves a flat-colored picture `width` × `height` at `path`, for the page's stand-in for files. */
async function save(page: Page, path: string, width: number, height: number): Promise<void> {
  await page.evaluate(
    async ({ path, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#5b7fa6';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      (
        window as unknown as { __redlinesImages: { replace(path: string, blob: Blob): void } }
      ).__redlinesImages.replace(path, blob);
    },
    { path, width, height },
  );
}

const QUOTED = [
  '# Blocks in a quote',
  '',
  '> In a quote:',
  '>',
  '> ```js',
  '> const quoted = 1;',
  '>   indented();',
  '> ```',
  '>',
  '> > A quote in the quote.',
  '>',
  '> ![A picture](figure.png)',
  '>',
  '> <p align="center">',
  '> Centered in HTML.',
  '> </p>',
  '>',
  '> > [!NOTE]',
  '> > Noted, in a quote in the quote.',
  '',
  'At the top level:',
  '',
  '```js',
  'const outside = 1;',
  '  indented();',
  '```',
  '',
  '> A quote.',
  '',
  '![A picture](figure.png)',
  '',
  '<p align="center">',
  'Centered in HTML.',
  '</p>',
  '',
  '- In a list item:',
  '',
  '  <p align="center">Centered in the item.</p>',
  '',
  'End.',
  '',
].join('\n');

/** The box of the line that holds `text`, and where its text's first character is drawn. */
async function lineAt(page: Page, text: string) {
  return page.evaluate((text) => {
    const line = [...document.querySelectorAll<HTMLElement>('.cm-line')].find((each) =>
      each.textContent?.includes(text),
    );
    if (!line) return null;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let first = NaN;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(text.charAt(0)) ?? -1;
      if (at < 0 || !node.textContent?.slice(at).startsWith(text.slice(0, 3))) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      first = range.getBoundingClientRect().left;
      break;
    }
    const rect = line.getBoundingClientRect();
    return {
      text: line.textContent ?? '',
      classes: [...line.classList],
      left: rect.left,
      right: rect.right,
      first,
    };
  }, text);
}

const NESTED = [
  '# Quotes in quotes',
  '',
  '> ## A heading in a quote',
  '>',
  '> Text under it.',
  '>',
  '> - an item',
  '> - another',
  '>',
  '> > A quote in the quote,',
  '> > its second line.',
  '> >',
  '> > ```',
  '> > code in it',
  '> > ```',
  '> >',
  '> > > Three deep.',
  '>',
  '> The outer quote again.',
  '',
  'After.',
  '',
].join('\n');

/** A quote with blocks of each kind to change, and a quote in it. */
const CHANGED = [
  '# Changes in quotes',
  '',
  '> Text under it.',
  '>',
  '> - an item',
  '> - another',
  '>',
  '> > A quote in the quote,',
  '> > its second line.',
  '> >',
  '> > A paragraph to go.',
  '> >',
  '> > ```',
  '> > code in it',
  '> > ```',
  '> >',
  '> > Under the code.',
  '> >',
  '> > ```',
  '> > code to go',
  '> > ```',
  '> >',
  '> > > Three deep, to go.',
  '>',
  '> The outer quote again.',
  '',
  'After.',
  '',
].join('\n');

/**
 * Tracked changes in a quote, made as a person makes them: text typed and deleted in its blocks,
 * a paragraph, a code block and a quote in the quote deleted whole, and the whole of code and of a
 * paragraph replaced.
 */
async function changeInQuotes(j: Journey): Promise<void> {
  await j.caretAfter('Text under it');
  await j.type(' typed', 'fast');
  await j.caretAfter('another');
  await j.type(' more', 'fast');
  await j.selectText('second ');
  await j.press('Backspace');
  // From the start of a paragraph to the start of the block under it.
  let text = await j.cmText();
  let at = text.indexOf('A paragraph to go.');
  await j.place(at, text.indexOf('```', at));
  await j.press('Backspace');
  await j.selectText('code in it');
  await j.type('Z', 'fast');
  await j.selectText('The outer quote again.');
  await j.type('Replaced.', 'fast');
  // From the end of a paragraph to the end of the code under it, and then of the quote under that.
  text = await j.cmText();
  at = text.indexOf('Under the code.') + 'Under the code.'.length;
  await j.place(at, text.indexOf('```', text.indexOf('code to go')) + 3);
  await j.press('Backspace');
  text = await j.cmText();
  at = text.indexOf('\n', text.indexOf('Under the code.'));
  await j.place(at, text.indexOf('to go.', text.indexOf('Three')) + 'to go.'.length);
  await j.press('Backspace');
  await j.caretAfter('After.');
}

test.describe('blocks in a quote @blocks', () => {
  test('a quote in a quote has a bar of its own, and the outer bar goes on', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), NESTED);
    await j.caretAfter('After.');
    await j.shot('quote-nested');
    // The text of each depth starts a bar and its padding further in.
    const one = (await lineAt(j.page, 'The outer quote again.'))!;
    const two = (await lineAt(j.page, 'A quote in the quote,'))!;
    const three = (await lineAt(j.page, 'Three deep.'))!;
    expect(two.first - one.first).toBeGreaterThan(15);
    expect(three.first - two.first).toBeCloseTo(two.first - one.first, 0);
    // The outer bar goes on through the space between the quote's blocks: no line of the quote is
    // clipped at its top but the first.
    const clipped = await j.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.cm-line.rl-quote')].map(
        (line) => getComputedStyle(line).clipPath,
      ),
    );
    expect(clipped.filter((clip) => clip !== 'none' && !/^inset\(0px/.test(clip)).length).toBe(1);
  });

  test('are drawn as outside one, in the quote', async ({ start }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await save(j.page, 'figure.png', 240, 80);
    await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), QUOTED);
    await j.caretAfter('Blocks in a quote');
    await j.shot('quote-blocks');

    // Code: a box with no `>` in it, the code where it is outside a quote, inside the bar.
    const quoted = (await lineAt(j.page, 'const quoted'))!;
    const outside = (await lineAt(j.page, 'const outside'))!;
    expect(quoted.text, 'no > in the code').toBe('const quoted = 1;');
    expect((await lineAt(j.page, 'indented();'))!.text, 'its own indentation, no >').toBe(
      '  indented();',
    );
    expect(quoted.classes).toEqual(expect.arrayContaining(['rl-quote', 'rl-codeblock']));
    expect(quoted.first, 'the code is inside the quote').toBeGreaterThan(outside.first + 10);
    expect(Math.abs(quoted.right - outside.right), 'the same right edge').toBeLessThan(1.5);
    await j.caretAfter('End.');
    await j.shot('quote-blocks-top-level');
  });

  test('changes in a quote are drawn in it, a block deleted whole too', async ({ start }) => {
    const j = await start({
      doc: CHANGED,
      file: 'quote-changes.md',
      tracking: true,
      view: 'redlines',
    });
    await changeInQuotes(j);
    await j.shot('quote-changes');
    const written = await j.cmText();
    expect(written, 'the deletions are tracked').toMatch(/<!--del \w+ A paragraph to go\./);
    expect(written).toMatch(/<!--sub \w+ \\x60\\x60\\x60\\n> > code in it/);
    expect(written).toMatch(/<!--del \w+ \\n> >\\n> > \\x60\\x60\\x60\\n> > code to go/);
    // Each struck block is in the quote: no `>` drawn, the quote's bars beside it, and code in a
    // box that starts where the quote's code does.
    const struck = await j.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.cm-content .rl-struck')].map((block) => ({
        text: block.textContent ?? '',
        classes: [...block.classList],
        code: (() => {
          const box = block.querySelector('.rl-codeblock');
          return box ? box.getBoundingClientRect().left : null;
        })(),
      })),
    );
    expect(struck.map((block) => block.text)).toEqual([
      'A paragraph to go.',
      'code in it',
      'code to go',
      'Three deep, to go.',
    ]);
    for (const block of struck) {
      expect(block.classes, block.text).toEqual(expect.arrayContaining(['rl-quote', 'rl-quote-2']));
    }
    const live = await j.page.evaluate(() => {
      const line = [...document.querySelectorAll<HTMLElement>('.cm-line.rl-codeblock')].find(
        (each) => each.textContent === 'Z',
      )!;
      const rect = line.getBoundingClientRect();
      // The box is the line's `::before`, placed inside the line's border, the quote's bar.
      const border = parseFloat(getComputedStyle(line).borderLeftWidth);
      return rect.left + border + parseFloat(getComputedStyle(line, '::before').left);
    });
    for (const block of struck.filter((each) => each.code !== null)) {
      expect(block.code, `${block.text}: the quote's code box`).toBeCloseTo(live, 0);
    }
  });

  test('changes in a quote, in the simple look', async ({ start }) => {
    const j = await start({
      doc: CHANGED,
      file: 'quote-changes.md',
      tracking: true,
      view: 'simple',
    });
    await changeInQuotes(j);
    await j.shot('quote-changes-simple');
    await expect(j.content.locator('.rl-struck')).toHaveCount(0);
    expect(await lineAt(j.page, 'Replaced.')).toMatchObject({
      classes: expect.arrayContaining(['rl-quote']),
    });
  });

  test('an HTML block in a quote is selected by a click, and opens its source', async ({
    start,
  }) => {
    const doc = [
      '> Quoted:',
      '>',
      '> <p align="center">',
      '> Centered.',
      '> </p>',
      '',
      'After.',
      '',
    ].join('\n');
    const j = await start({ doc, file: 'quote-html.md', tracking: false, view: 'redlines' });
    await j.caretAfter('After.');
    const block = j.page.locator('.rl-html-block');
    await expect(block).toHaveCount(1);
    await expect(block.locator('p[align="center"]')).toHaveText('Centered.');
    await block.click();
    await j.settle();
    const range = await j.page.evaluate(() => {
      const { anchor, head } = window.__redlines!.editor.view.state.selection.main;
      return [Math.min(anchor, head), Math.max(anchor, head)];
    });
    expect(range, 'the block’s own range').toEqual([doc.indexOf('<p'), doc.indexOf('</p>') + 4]);
    await j.shot('quote-html-selected');
    await block.dblclick();
    await j.settle();
    await expect(j.page.locator('.rl-html-source-head')).toHaveCount(1);
    const source = await j.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.cm-line.rl-html-source')].map(
        (line) => line.innerText,
      ),
    );
    expect(source, 'the source, without the quote’s marks').toEqual([
      '<p align="center">',
      'Centered.',
      '</p>',
    ]);
    await j.shot('quote-html-source');
    // The head and the box are inside the quote's bar, which goes on beside them.
    const quoted = (await lineAt(j.page, 'Quoted:'))!;
    const head = await j.page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.rl-html-source-head')!;
      return { left: el.getBoundingClientRect().left, shell: el.parentElement!.className };
    });
    expect(head.shell).toContain('rl-quote-shell');
    expect(head.left, 'the head starts at the quote’s text').toBeCloseTo(quoted.first, 0);
    expect(await j.page.evaluate(() => window.__redlines!.editor.getDoc())).toBe(doc);
  });

  test('a code block in a quote opens and takes the caret where its text is', async ({ start }) => {
    const doc = ['> Quoted:', '>', '> ```', '> code here', '> ```', '', 'After.', ''].join('\n');
    const j = await start({ doc, file: 'quote-code.md', tracking: false, view: 'redlines' });
    await j.caretAfter('After.');
    const closed = (await lineAt(j.page, 'code here'))!;
    // A click on the code's text puts the caret in the code, not in the hidden `> `.
    const box = await j.page.evaluate(() => {
      const line = [...document.querySelectorAll<HTMLElement>('.cm-line')].find((each) =>
        each.textContent?.includes('code here'),
      )!;
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf('here') ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2 };
      }
      return null;
    });
    await j.page.mouse.click(box!.x, box!.y);
    await j.settle();
    const head = await j.page.evaluate(
      () => window.__redlines!.editor.view.state.selection.main.head,
    );
    expect(head, 'the caret before "here"').toBe(doc.indexOf('here'));
    await j.shot('quote-code-open');
    // The box stays where it was while the caret is in it.
    const open = (await lineAt(j.page, 'code here'))!;
    expect(open.left).toBeCloseTo(closed.left, 0);
  });
});
