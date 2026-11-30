// #1565, build 23's Test Drive: Return at the end of a nested item whose dash has four spaces after
// it, then a space and a word typed quickly. The space made the fifth after the dash, which
// Markdown reads as an item whose text is indented code, and the letters came out reversed as the
// line turned into code under the caret. A space at the start of an item's text shows in no view,
// so it is left out there (format §3.10), and the word goes in as typed.

import { expect, test } from '../src/journey.ts';

const doc = '-    Parent\n\n     -    one\n     -    two\n          \n\n- next\n';

test.describe('spaces at the start of an item @lists', () => {
  for (const tracking of [false, true]) {
    test(`Return, then a space and a word, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.caretAfter('two');
      await j.after('Enter', ' Again');
      await j.shot(`return-space-word-${tracking ? 'tracked' : 'untracked'}`);
      const text = await j.cmText();
      expect(text, 'no item has five spaces after its dash').not.toMatch(/^ *- {5}/m);
      expect(text.replace(/<!--[^]*?-->/g, ''), 'the word as typed, in the new item').toContain(
        '     -    Again',
      );
      expect((await j.caret()).lineText.replace(/<!--[^]*?-->/g, '')).toBe('     -    Again');
    });
  }
});
