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

// #1321, Stephan's decision: Shift-Tab on the first or a middle line of indented code does nothing
// (a code block's lines stay code; out of it, the line would start a paragraph that takes the lines
// under it in as text). To outdent the code, select the whole block.
const block = 'Intro.\n\n    first line\n    middle line\n    last line\n\nAfter.\n';

test.describe('Shift-Tab on a line of indented code that is not its last (#1321) @lists', () => {
  for (const tracking of [false, true]) {
    const name = tracking ? 'tracked' : 'untracked';
    test(`on a middle line does nothing, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: block, tracking, view: 'redlines' });
      await j.caretAfter('middle');
      await j.press('Shift+Tab');
      await j.settle();
      await j.shot(`code-outdent-middle-${name}`);
      expect(await j.cmText(), 'the file is as it was').toBe(block);
    });

    test(`over the whole block makes a paragraph, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: block, tracking, view: 'redlines' });
      const from = await j.offsetAfter('Intro.\n\n');
      const to = await j.offsetAfter('last line');
      await j.place(from, to);
      await j.press('Shift+Tab');
      await j.settle();
      await j.shot(`code-outdent-block-${name}`);
      const text = await j.cmText();
      const newest = text.replace(/<!--sub [^]*?-->/g, '').replace(/<!--[^]*?-->/g, '');
      expect(newest, 'the code is a paragraph').toContain('first line\nmiddle line\nlast line');
      expect(newest).not.toMatch(/^ {4}\S/m);
    });
  }
});
