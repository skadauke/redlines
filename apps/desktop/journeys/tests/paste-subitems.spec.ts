// #1567, build 23's Test Drive, step 12.2: three list lines copied, then Return and Tab at the end
// of an item and a paste, with Track Changes on. A heading came after the list, and the first
// pasted item lost its bullet and a level: the empty sub-item that Return and Tab open is no line
// the file can hold (under the item's text it reads as a setext underline), and the paste was
// written against it. It is written against the file now, as Return, Tab and the paste together.

import { expect, test } from '../src/journey.ts';

const doc = '### Paste target\n\n- Plan the beta\n- Plan the launch\n\n## Caret\n\nAfter.\n';
const pasted = '- Ship to the pilot teams\n  - Collect their notes\n- Write the release notes\n';
const want =
  '- Plan the launch\n  - Ship to the pilot teams\n    - Collect their notes\n  - Write the release notes\n\n## Caret';

test.describe('pasting list lines as sub-items @lists', () => {
  for (const tracking of [false, true]) {
    test(`Return, Tab and a paste, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.caretAfter('Plan the launch');
      await j.press('Enter', 'Tab');
      await j.paste(pasted);
      await j.shot(`paste-subitems-${tracking ? 'tracked' : 'untracked'}`);
      const newest = (await j.text()).split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');
      expect(newest, 'the structure the untracked paste gives').toContain(want);
      expect((await j.caret()).lineText.replace(/<!--[^]*?-->/g, '')).toBe(
        '  - Write the release notes',
      );
      // One ⌘Z takes the whole paste back.
      await j.press('Meta+z');
      expect(
        (await j.text()).split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, ''),
      ).not.toContain('Ship');
    });
  }

  test('a Return then a word at the top level, for the look beside it', async ({ start }) => {
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('Plan the launch');
    await j.press('Enter');
    await j.type('Ship to the pilot teams', 'fast');
    await j.shot('return-word-tracked');
  });
});
