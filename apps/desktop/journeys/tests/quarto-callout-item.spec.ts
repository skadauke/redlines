// A Quarto callout in a list item (#1538) is drawn as one outside a list: its icon and its `##`
// title in the header row inside the box, and the box under the item, where the item's text
// starts, beside a callout at the top level.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Introduction',
  '',
  '::: {.callout-note}',
  '## A note',
  '',
  'A note says something the reader should know.',
  ':::',
  '',
  '- A list item that holds a callout:',
  '',
  '  ::: {.callout-important}',
  '  ## Inside an item',
  '',
  '  The callout belongs to the item above it, in a sentence long enough to wrap in the box.',
  '  :::',
  '',
  '1. A numbered item:',
  '',
  '   ::: {.callout-tip collapse="false"}',
  '   ## In a numbered item',
  '',
  '   Its body.',
  '   :::',
  '',
  'After the list.',
  '',
].join('\n');

test.describe('a quarto callout in a list item @blocks', () => {
  test('stands under its item, titled in its header row', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'item.qmd', tracking: false, view: 'redlines' });
    await j.caretAfter('After the list.');
    await j.shot('quarto-callout-in-item');
    const names = await j.page.evaluate(() =>
      [...document.querySelectorAll('.rl-quarto-head .rl-callout-name')].map(
        (name) => name.textContent,
      ),
    );
    expect(names, 'the titles of the callouts').toEqual([
      'A note',
      'Inside an item',
      'In a numbered item',
    ]);
    await expect(
      j.page.locator('.cm-content .rl-h2'),
      'no title is drawn as a heading',
    ).toHaveCount(0);
    const boxes = await j.page.evaluate(() => {
      const left = (el: Element | null | undefined) => el?.getBoundingClientRect().left ?? NaN;
      const titles = [...document.querySelectorAll('.cm-line.rl-callout-first')];
      const items = [...document.querySelectorAll('.cm-line.rl-li')];
      // Where an item's text starts: after its marker.
      const text = (line: Element | undefined) => left(line?.querySelector('.rl-list-mark'));
      const after = (line: Element | undefined) =>
        text(line) + (line?.querySelector('.rl-list-mark')?.getBoundingClientRect().width ?? 0);
      return {
        top: left(titles[0]),
        inItem: titles.slice(1).map((line) => left(line)),
        itemText: items.map((line) => after(line)),
        icons: titles.map((line) => {
          const icon = line.querySelector('.rl-callout-icon')!.getBoundingClientRect();
          const name = line.querySelector('.rl-callout-name')!.getBoundingClientRect();
          return name.left - icon.right;
        }),
      };
    });
    // Each box starts where its item's text does, not at the column's edge.
    expect(boxes.inItem).toHaveLength(2);
    boxes.inItem.forEach((left, i) => {
      expect(left).toBeGreaterThan(boxes.top + 10);
      expect(Math.abs(left - boxes.itemText[i]!)).toBeLessThan(2);
    });
    // The title follows its icon, as at the top level, never over it.
    for (const gap of boxes.icons) expect(gap).toBeGreaterThan(2);
  });
});
