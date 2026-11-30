// A Quarto callout in a block quote (#1530) is drawn as one outside a quote: its icon and its `##`
// title in the header row, its box under the quote's text, the quote's bar beside it. The quote's
// marks are the quote's, in a quote of a quote and in a quote in a list item too, and a fence in a
// code block in a quote is code.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Callouts in quotes',
  '',
  '> A quote that holds a callout:',
  '>',
  '> ::: {.callout-caution}',
  '> ## Inside a quote',
  '>',
  '> The callout belongs to the quote, and its body is a sentence long enough to wrap inside the box.',
  '> :::',
  '',
  '> A quote of a quote:',
  '>',
  '> > ::: {.callout-note}',
  '> > Deep in the quote.',
  '> > :::',
  '',
  '- An item',
  '',
  '  > A quote in the item:',
  '  >',
  '  > ::: {.callout-tip title="In an item"}',
  '  > The callout of the quote in the item.',
  '  > :::',
  '',
  'After the list, and a quote whose code block is code, not a callout:',
  '',
  '> ```',
  '> ::: {.callout-warning}',
  '> ```',
  '',
].join('\n');

test.describe('a quarto callout in a block quote @blocks', () => {
  test('stands at its quote’s text, titled in its header row', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'quote.qmd', tracking: false, view: 'redlines' });
    await j.caretAfter('After the list');
    await j.shot('quarto-callout-quote');
    const names = await j.page.evaluate(() =>
      [...document.querySelectorAll('.rl-quarto-head .rl-callout-name')].map(
        (name) => name.textContent,
      ),
    );
    expect(names, 'the titles of the callouts').toEqual(['Inside a quote', 'Note', 'In an item']);
    await expect(j.page.locator('.cm-content .rl-h2'), 'no title is a heading').toHaveCount(0);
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
      // The tint is the line's `::before`, which starts `left` into the line's padding box.
      const tintLeft = (line: HTMLElement) => {
        const before = getComputedStyle(line, '::before');
        return (
          line.getBoundingClientRect().left +
          parseFloat(getComputedStyle(line).borderLeftWidth) +
          parseFloat(before.left)
        );
      };
      const titles = [...document.querySelectorAll<HTMLElement>('.cm-line.rl-callout-first')];
      return {
        boxes: titles.map(tintLeft),
        bars: titles.map((line) => getComputedStyle(line).borderLeftWidth),
        quoteText: [glyph('A quote that holds'), glyph('A quote of a quote'), glyph('A quote in')],
        icons: titles.map((line) => {
          const icon = line.querySelector('.rl-callout-icon')!.getBoundingClientRect();
          const name = line.querySelector('.rl-callout-name')!.getBoundingClientRect();
          return name.left - icon.right;
        }),
        raw: lines.some((line) => {
          const text = line.textContent ?? '';
          return !text.includes('callout-warning') && /:::|\{\.callout/.test(text);
        }),
        code: lines.some((line) => (line.textContent ?? '').includes('::: {.callout-warning}')),
      };
    });
    expect(found.boxes).toHaveLength(3);
    // The first and the third start where their quote's text does; the second is a quote deeper.
    expect(Math.abs(found.boxes[0]! - found.quoteText[0]!), 'the first box').toBeLessThan(2);
    expect(Math.abs(found.boxes[2]! - found.quoteText[2]!), 'the third box').toBeLessThan(2);
    expect(found.boxes[1]!).toBeGreaterThan(found.quoteText[1]! - 2);
    // The quote's bar stays beside each.
    for (const bar of found.bars) expect(bar).toBe('2px');
    for (const gap of found.icons) expect(gap).toBeGreaterThan(2);
    expect(found.raw, 'no fence or attribute is drawn as text').toBe(false);
    expect(found.code, 'a fence in code stays text').toBe(true);
  });
});
