// #1601, the refusal audit's row `code-outdent`: Shift-Tab in indented code with a line right under it
// said "This code can't be outdented any further… Put a blank line under the code first." The key
// now puts that blank line under the code with the move, so the code becomes a paragraph of its own
// and the line under it stays the block it was.

import { expect, test } from '../src/journey.ts';

const doc = 'Intro.\n\n    indented code\nThe paragraph under it.\n';

test.describe('Shift-Tab in indented code with a line under it @lists', () => {
  for (const tracking of [false, true]) {
    test(`makes a paragraph, a blank line apart, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.caretAfter('indented');
      await j.press('Shift+Tab');
      await j.settle();
      await j.shot(`code-outdent-${tracking ? 'tracked' : 'untracked'}`);
      const text = (await j.cmText()).replace(/<!--[^]*?-->/g, '');
      expect(text, 'the code is a paragraph, a blank line above the next').toContain(
        'indented code\n\nThe paragraph under it.',
      );
      expect(text).not.toContain('    indented code');
    });
  }
});
