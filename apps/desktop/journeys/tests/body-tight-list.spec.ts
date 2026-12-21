// #2082: Paragraph › Body (⇧⌘N) with the caret in an item of a tight list was refused ("Only a
// block with a blank line before and after it…"), first, middle and last item, Track Changes on and
// off. The item now leaves its list as a paragraph: with Track Changes off with the blank lines it
// needs, each half of the list tight; tracked as one replacement of the list.

import { expect, test } from '../src/journey.ts';

const DOC =
  '# Notes\n\n- Gulls nest on the roof\n- Tide tables for March\n- Rope in the shed\n\nAfter.\n';

test.describe('Body on an item of a tight list @blocks', () => {
  for (const tracking of [false, true]) {
    test(`takes the middle item out of its list, Track Changes ${tracking ? 'on' : 'off'} (#2082)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.caretAfter('Tide');
      await j.press('Meta+Shift+N');
      await j.settle();
      const text = await j.text();
      if (tracking) {
        expect(text).toMatch(/<!--sub [a-z0-9]{4} /);
      } else {
        expect(text).toBe(
          '# Notes\n\n- Gulls nest on the roof\n\nTide tables for March\n\n- Rope in the shed\n\nAfter.\n',
        );
      }
      await j.shotWithCaret(`body-tight-list-${tracking ? 'on' : 'off'}`);
    });
  }

  for (const word of ['Gulls', 'Rope']) {
    test(`takes the ${word === 'Gulls' ? 'first' : 'last'} item out of its list (#2082)`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
      await j.caretAfter(word);
      await j.press('Meta+Shift+N');
      await j.settle();
      expect(await j.text()).toMatch(new RegExp(`\\n\\n${word} [a-z ]+\\n\\n`));
    });
  }
});
