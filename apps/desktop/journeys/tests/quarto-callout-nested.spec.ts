// A Quarto callout in a nested list item (#1550) is drawn as one in a top-level item (#1538) and
// outside a list: its icon and its `##` title in the header row, and its box under the item's text,
// at any depth. Its fence, which is indented four columns or more, is a fence all the same: pandoc
// counts the indent from the item's text.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Nested callouts',
  '',
  '- An item',
  '  - A nested item that holds a callout:',
  '',
  '    ::: {.callout-note}',
  '    ## Nested',
  '',
  '    Its body is a sentence long enough to wrap inside the box, so that the lines of the body show where the box ends.',
  '    :::',
  '',
  '  - Another nested item:',
  '',
  '    1. A third level:',
  '',
  '       ::: {.callout-warning title="Deep"}',
  '       The callout of the third level.',
  '       :::',
  '',
  'After the list, and a code block that is code, not a callout:',
  '',
  '```',
  '    ::: {.callout-tip}',
  '```',
  '',
].join('\n');

test.describe('a quarto callout in a nested list item @blocks', () => {
  test('stands under its item, titled in its header row', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'nested.qmd', tracking: false, view: 'redlines' });
    await j.caretAfter('After the list');
    await j.shot('quarto-callout-nested');
    const names = await j.page.evaluate(() =>
      [...document.querySelectorAll('.rl-quarto-head .rl-callout-name')].map(
        (name) => name.textContent,
      ),
    );
    expect(names, 'the titles of the callouts').toEqual(['Nested', 'Deep']);
    await expect(
      j.page.locator('.cm-content .rl-h2'),
      'no title is drawn as a heading',
    ).toHaveCount(0);
    const found = await j.page.evaluate(() => {
      const lines = [...document.querySelectorAll<HTMLElement>('.cm-line')];
      const glyph = (needle: string) => {
        const line = lines.find((each) => each.textContent?.includes(needle));
        if (!line) return NaN;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent?.indexOf(needle) ?? -1;
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect().left;
        }
        return NaN;
      };
      const titles = [...document.querySelectorAll<HTMLElement>('.cm-line.rl-callout-first')];
      const right = (el: Element | undefined) => el?.getBoundingClientRect().right ?? NaN;
      return {
        boxes: titles.map((line) => line.getBoundingClientRect().left),
        rights: titles.map((line) => right(line)),
        // Where each item's text starts: its first letter.
        itemText: [glyph('A nested item that holds'), glyph('A third level')],
        icons: titles.map((line) => {
          const icon = line.querySelector('.rl-callout-icon')!.getBoundingClientRect();
          const name = line.querySelector('.rl-callout-name')!.getBoundingClientRect();
          return name.left - icon.right;
        }),
        // Nothing of the source is drawn: no fence, no braces (but in the code block, which is text).
        raw: lines.some((line) => {
          const text = line.textContent ?? '';
          return !text.includes('callout-tip') && /:::|\{\.callout/.test(text);
        }),
        code: lines.some((line) => (line.textContent ?? '').includes('::: {.callout-tip}')),
      };
    });
    expect(found.boxes).toHaveLength(2);
    found.boxes.forEach((left, i) => {
      // Each box starts where its item's text does.
      expect(Math.abs(left - found.itemText[i]!), `the box of callout ${i + 1}`).toBeLessThan(2);
    });
    // The third level is further in than the second.
    expect(found.boxes[1]!).toBeGreaterThan(found.boxes[0]! + 10);
    // Both end at the column's edge.
    expect(Math.abs(found.rights[0]! - found.rights[1]!)).toBeLessThan(1.5);
    // The title follows its icon, as in a top-level item, never over it.
    for (const gap of found.icons) expect(gap).toBeGreaterThan(2);
    expect(found.raw, 'no fence or attribute is drawn as text').toBe(false);
    expect(found.code, 'a fence in code stays text').toBe(true);
  });
});
