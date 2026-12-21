// #1838: Backspace at a file's first item, Track Changes on, above a line of the item's text that
// would underline it once the bullet goes (`--`), above a rule indented a space, and above a rule
// under the next item. It was refused; the item now leaves its list and the text reads as it did.

import { expect, test } from '../src/journey.ts';

test.describe('Backspace at a file’s first item @blocks', () => {
  for (const [name, doc] of [
    ['a line of dashes in its text', '- one\n--\n\nAfter.\n'],
    ['a rule indented a space', '- one\n ---\n\nAfter.\n'],
    ['a rule under the next item', '- one\n- two\n---\n\nAfter.\n'],
  ] as const) {
    test(`takes the item out above ${name} (#1838)`, async ({ start }) => {
      const j = await start({ doc, tracking: true, view: 'redlines' });
      await j.caretBefore('one');
      await j.press('Backspace');
      // Tracked (the unit tests hold the views): the file is no longer as it was, and no line of
      // it is the item's any more.
      const text = await j.text();
      expect(text).not.toBe(doc);
      expect(text).not.toMatch(/^- one/m);
      await j.shotWithCaret(`first-item-${name.replaceAll(' ', '-')}`);
    });
  }
});
