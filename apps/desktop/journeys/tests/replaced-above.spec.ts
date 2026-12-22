// #2187: a list item whose text is a heading with its own underline (`- Harbor log` / `  ---`),
// made a heading by Backspace before its text with Track Changes on, is written as one replacement
// of the item by the heading. The old item is drawn struck above the heading, with its bullet, as a
// replaced list is (docs/design.md, "Deleted blocks show as blocks"), not as struck source on the
// heading's own line. With the caret in the heading, its underline shows as the heading's source
// (as any heading's marks do), and the struck item stays above it. The item is the file's first
// block: under another block the key writes a narrower replacement, which can't be drawn so (#2202).

import { expect, test } from '../src/journey.ts';

const DOC = '- Harbor log\n  ---\n\nAfter the log.\n';

test.describe('a block made another kind of block, drawn @lists', () => {
  test('an underlined item made a heading: the struck item above the heading (#2187)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.caretAfter('- ');
    await j.press('Backspace');
    await j.settle();
    expect(await j.text()).toMatch(
      /<!--sub [a-z0-9]{4} - Harbor log\\n {2}-\\-\\-\\n-->\nHarbor log\n {2}---\n<!--\/[a-z0-9]{4}-->/,
    );
    const drawn = () =>
      j.page.evaluate(() => {
        const struck = document.querySelector('.cm-content .rl-struck');
        const heading = document.querySelector('.cm-content > .cm-line.rl-h2');
        return {
          struck: struck?.textContent ?? null,
          item: struck?.classList.contains('rl-li') ?? false,
          above:
            !!struck &&
            !!heading &&
            struck.getBoundingClientRect().bottom <= heading.getBoundingClientRect().top + 1,
          inline: document.querySelectorAll('.cm-content > .cm-line .rl-del').length,
        };
      });
    expect(await drawn(), 'the struck item above the heading, nothing struck on its line').toEqual({
      struck: '•Harbor log',
      item: true,
      above: true,
      inline: 0,
    });
    await j.shotWithCaret('replaced-above-caret-in');
    await j.caretAfter('After the');
    await j.settle();
    expect(await drawn()).toEqual({ struck: '•Harbor log', item: true, above: true, inline: 0 });
    await j.baseline('replaced-above');
  });

  // An agent's rewrite of two paragraphs as one replacement (#2201's review): its old text ends
  // inside the second paragraph, so it is no whole blocks and stays struck in the line, with no
  // paragraph that never was ("Old") struck above.
  test('an agent’s merge of two paragraphs stays struck in the line', async ({ start }) => {
    const doc =
      'Intro.\n\n<!--sub k3x9 Old one.\\n\\nOld-->\n\nNew<!--/k3x9--> two.\n\nAfter.\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-12-22T09:30Z}\n-->\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('After');
    await j.settle();
    await expect(j.page.locator('.cm-content .rl-struck')).toHaveCount(0);
    await expect(j.page.locator('.cm-content > .cm-line .rl-del')).toHaveText('Old one. Old');
    await j.baseline('replaced-above-agent-merge');
  });
});
