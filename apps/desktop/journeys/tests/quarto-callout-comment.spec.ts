// A comment at the start of a callout's body, where the callout is in a list item of a `.qmd`
// (#1704): it was refused ("Changes on a ::: line can't be tracked."). Its opener stands on a line of
// the item under the fence, which the page doesn't show: the callout stays a box in the item, and
// the comment's text is marked as at the top level.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Notes',
  '',
  '- An item',
  '',
  '  ::: {.callout-note}',
  '  Its body here.',
  '  :::',
  '',
  '- Another item',
  '',
  '::: {.callout-note}',
  'The same at the top level.',
  ':::',
  '',
  'After.',
  '',
].join('\n');

test.describe("a comment at the start of a callout's body in a list item @blocks", () => {
  test('is placed, and the callout stays a box in the item', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'notes.qmd', tracking: false });
    await j.caretAtEnd();
    await j.shot('callout-item-comment-before');
    for (const [quote, note] of [
      ['Its body here.', 'In the item.'],
      ['The same at the top level.', 'At the top level.'],
    ] as const) {
      await j.selectText(quote);
      await j.press('ControlOrMeta+Alt+m');
      await expect(j.page.getByRole('textbox', { name: 'Comment' })).toBeFocused();
      await j.type(note, 'fast');
      await j.press('ControlOrMeta+Enter');
      await expect(j.page.locator('.rl-note-item', { hasText: note })).toHaveCount(1);
    }
    const text = await j.text();
    expect(text, 'the opener is on a line of the item, under the fence').toMatch(
      /\n {2}::: \{\.callout-note\}\n {2}<!--cmt \w+-->\n {2}Its body here\.<!--\/\w+-->\n {2}:::\n/,
    );
    await j.caretAtEnd();
    await j.settle();
    expect(await j.page.locator('.cm-content').innerText(), 'no marker shows').not.toContain(
      '<!--',
    );
    // Both callouts are boxes still, and the item's is in the item: to the right of the other.
    const lefts = await j.page.evaluate(() =>
      ['Its body', 'The same'].map((needle) => {
        const walker = document.createTreeWalker(
          document.querySelector('.cm-content')!,
          NodeFilter.SHOW_TEXT,
        );
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = (node.textContent ?? '').indexOf(needle);
          if (at === -1) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          return Math.round(range.getBoundingClientRect().left);
        }
        return -1;
      }),
    );
    expect(lefts[1], 'the text of the callout at the top level is on the page').toBeGreaterThan(0);
    expect(lefts[0], "the item's callout is indented").toBeGreaterThan(lefts[1]!);
    await j.shot('callout-item-comment');
  });
});
