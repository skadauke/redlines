// ⌘↩ twice at the end of a file, then Undo, Undo, Redo, Redo: the file after the two Redos is the file
// after the two ⌘↩, byte for byte, and the two Undos give the file back (#2572: with no final line
// break and Track Changes on, the Redos wrote two line breaks more in front of the ledger). Today's
// reviews found it; no spec pressed Undo and Redo after ⌘↩ twice. A paragraph with and without a
// final line break, a list item and a quote; Track Changes on and off.

import { expect, test } from '../src/journey.ts';

const CASES = [
  { name: 'a paragraph, no final line break', doc: '## Head\n\nOne two' },
  { name: 'a paragraph, a final line break', doc: '## Head\n\nOne two\n' },
  { name: 'a list item, no final line break', doc: '## Head\n\n- One two' },
  { name: 'a quote, no final line break', doc: '## Head\n\n> One two' },
];

/** Rows wrong at the Epic's head, held as expected failures until #2572 is fixed. */
const KNOWN = new Set<string>([
  'a paragraph, no final line break, Track Changes on',
  'a paragraph, a final line break, Track Changes on',
]);

/** The file's body, before its ledger. */
const body = (text: string) => text.split('<!-- redlines')[0]!;

test.describe('⌘↩ twice at the end of a file, then Undo and Redo @blocks', () => {
  for (const { name, doc } of CASES) {
    for (const tracking of [false, true]) {
      const row = `${name}, Track Changes ${tracking ? 'on' : 'off'}`;
      test(`${row}: the Redos give the file after the two ⌘↩`, async ({ start }) => {
        test.fail(KNOWN.has(row), '#2572');
        const j = await start({ doc, tracking, view: 'redlines' });
        await j.place(doc.indexOf('One two') + 'One two'.length);
        await j.press('ControlOrMeta+Enter');
        await j.press('ControlOrMeta+Enter');
        const after = body(await j.text());
        await j.press('ControlOrMeta+z');
        await j.press('ControlOrMeta+z');
        expect(body(await j.text())).toBe(body(doc));
        await j.press('ControlOrMeta+Shift+z');
        await j.press('ControlOrMeta+Shift+z');
        expect(body(await j.text())).toBe(after);
      });
    }
  }
});
