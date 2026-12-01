// @vitest-environment happy-dom
// Return at the end of an item's text with the item's nested list after a blank line (#1814): the
// new item takes the nested list, as it does a list right under the text, and stands right above
// it, the blank line in front of the new item. Written after the text, with the blank line left
// under it, the empty item ended at that blank line (an item starts with at most one): deeper in a
// list the nested items read as indented code, and at the top level as items of the outer list.
// With Track Changes on no mark at the grain of the key reads so, and the list is replaced whole
// (format §3.12). Typing in the new item keeps a list numbered from other than 1 apart from the
// text with a blank line, and Return again leaves the list as it does without the blank line.
import { describe } from 'vitest';
import { type Script, scriptRows } from './script.ts';

/** The deep walk's document (seed 297 of #1806's run): the item's second paragraph, after code. */
const WALK =
  '- beta review ship⏎⏎   1. delta plan⏎⏎   2. review ship⏎⏎          gamma alpha delta⏎      beta alpha‸⏎⏎      1. ship ship review⏎      2. delta delta⏎⏎   3. delta beta delta';
const WALK_AFTER =
  '- beta review ship⏎⏎   1. delta plan⏎⏎   2. review ship⏎⏎          gamma alpha delta⏎      beta alpha⏎⏎   3. ‸⏎      1. ship ship review⏎      2. delta delta⏎⏎   3. delta beta delta';

const shapes: [string, string, string][] = [
  ['the walk of seed 297', WALK, WALK_AFTER],
  [
    'a top-level item, its first paragraph',
    '1. plan⏎⏎2. review‸⏎⏎   1. ship⏎   2. delta⏎⏎3. beta',
    '1. plan⏎⏎2. review⏎⏎3. ‸⏎   1. ship⏎   2. delta⏎⏎3. beta',
  ],
  [
    'a sublist numbered from 2',
    '1. plan⏎⏎2. review‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta',
    '1. plan⏎⏎2. review⏎⏎3. ‸⏎   2. ship⏎   3. delta⏎⏎3. beta',
  ],
  [
    'bullets, the last item',
    '- plan⏎⏎- review‸⏎⏎  - ship⏎  - delta',
    '- plan⏎⏎- review⏎⏎- ‸⏎  - ship⏎  - delta',
  ],
  [
    'in a quote',
    '> 1. plan⏎>⏎> 2. review‸⏎>⏎>    - ship⏎>⏎> 3. beta',
    '> 1. plan⏎>⏎> 2. review⏎>⏎> 3. ‸⏎>    - ship⏎>⏎> 3. beta',
  ],
  ['a task item', '- [ ] plan‸⏎⏎  - ship⏎⏎- [ ] beta', '- [ ] plan⏎⏎- [ ] ‸⏎  - ship⏎⏎- [ ] beta'],
];

describe('Return at the end of an item’s text, above its nested list after a blank line', () => {
  scriptRows(
    shapes.flatMap(([name, doc, after]): Script[] => [
      {
        name: `${name}: Track Changes off`,
        doc,
        keys: ['Enter'],
        tc: false,
        expect: { caret: after },
      },
      {
        name: `${name}: Track Changes on`,
        doc,
        keys: ['Enter'],
        tc: true,
        expect: { newest: after.replace('‸', '') },
      },
    ]),
  );
});

describe('then typing, Backspace and Return again', () => {
  scriptRows([
    {
      // `3. x` and `   2. ship` on two lines would be one paragraph: a blank line between.
      name: 'a letter typed in the new item over a sublist numbered from 2',
      doc: '1. plan⏎⏎2. review‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta',
      keys: ['Enter', { type: 'x' }],
      tc: false,
      expect: { caret: '1. plan⏎⏎2. review⏎⏎3. x‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta' },
    },
    {
      name: 'the same, Track Changes on',
      doc: '1. plan⏎⏎2. review‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { newest: '1. plan⏎⏎2. review⏎⏎3. x⏎⏎   2. ship⏎   3. delta⏎⏎3. beta' },
    },
    {
      // (With Track Changes on, outside new text of the author's own, the two changes would be
      // written apart: the typing stays as it was.)
      name: 'a letter typed in an empty item right over a sublist numbered from 2',
      doc: '1. plan⏎2. ‸⏎   2. ship⏎   3. delta',
      keys: [{ type: 'x' }],
      tc: false,
      expect: { caret: '1. plan⏎2. x‸⏎⏎   2. ship⏎   3. delta' },
    },
    {
      name: 'a letter over a sublist from 1 needs no blank line',
      doc: WALK,
      keys: ['Enter', { type: 'x' }],
      tc: false,
      expect: { caret: WALK_AFTER.replace('‸', 'x‸') },
    },
    {
      name: 'Backspace takes the Return back',
      doc: WALK,
      keys: ['Enter', 'Backspace'],
      tc: true,
      expect: { caret: WALK },
    },
    {
      // The list goes back under the text, with its blank line, and the empty paragraph opens
      // after it.
      name: 'Return again leaves the list, Track Changes off',
      doc: '1. plan⏎⏎2. review‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta',
      keys: ['Enter', 'Enter'],
      tc: false,
      expect: { caret: '1. plan⏎⏎2. review⏎⏎   2. ship⏎   3. delta⏎⏎‸⏎⏎3. beta' },
    },
    {
      // The Return is taken back, and the empty paragraph opens after the list.
      name: 'Return again, Track Changes on',
      doc: '1. plan⏎⏎2. review‸⏎⏎   2. ship⏎   3. delta⏎⏎3. beta',
      keys: ['Enter', 'Enter'],
      tc: true,
      expect: { caret: '1. plan⏎⏎2. review⏎⏎   2. ship⏎   3. delta⏎⏎‸⏎⏎3. beta' },
    },
    {
      // With no blank line, the same, where the two changes were refused.
      name: 'Return again over a list right under the text, Track Changes on',
      doc: '- a‸⏎  - b⏎- c',
      keys: ['Enter', 'Enter'],
      tc: true,
      expect: { caret: '- a⏎  - b⏎⏎‸⏎⏎- c' },
    },
    {
      // Shift-Return in an empty item does what Return does.
      name: 'Shift-Return in the new item, in a quote, Track Changes on',
      doc: '> 1. plan⏎>⏎> 2. review‸⏎>⏎>    - ship⏎>⏎> 3. beta',
      keys: ['Enter', 'Shift-Enter'],
      tc: true,
      expect: { caret: '> 1. plan⏎>⏎> 2. review⏎>⏎>    - ship⏎>⏎>‸⏎>⏎> 3. beta' },
    },
    {
      // Delete in an empty item that holds the list after it, tracked (walk seed 280 of the lists
      // side by side at 300 draws): the deletion of the item's line, in front of the nested item's
      // indentation, ended the list for a reader of the file. The list is replaced whole.
      name: 'Delete in an empty item over its nested list, Track Changes on',
      doc: '1) a⏎⏎1) ‸⏎   * c⏎   * d',
      keys: ['Delete'],
      tc: true,
      expect: { newest: '1) a⏎⏎   * c⏎   * d' },
    },
    {
      name: 'the walk: Return in a quote, the replacement accepted, then Delete',
      doc: '> 1) a‸⏎>⏎>    * c⏎>    * d',
      keys: ['Enter', { decide: 'accept' }, 'Delete'],
      tc: true,
      expect: { newest: '> 1) a⏎>⏎>    * c⏎>    * d' },
    },
    {
      // The format refuses to replace this list ("A line break here can't be tracked."): the key
      // writes the split it wrote before.
      name: 'the only item of a list, Track Changes on',
      doc: '- beta‸⏎⏎   1. delta⏎⏎   2. review',
      keys: ['Enter'],
      tc: true,
      expect: {},
    },
  ]);
});

// A task item, or a numbered one, whose nested list is numbered from other than 1: the new item is
// written to the file (a task item's `[ ]` is text), and a list numbered from other than 1 can't
// follow a line of text, so the blank line stays in front of the list (review of #1820).
const fromThree: [string, string][] = [
  ['a checked task item', '- [x] plan‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta'],
  ['an open task item', '- [ ] plan‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta'],
  ['a numbered task item', '1. [ ] plan‸⏎⏎   3. ship⏎   4. delta⏎⏎2. [ ] beta'],
  ['a numbered item', '1. plan‸⏎⏎   3. ship⏎   4. delta⏎⏎2. beta'],
  ['a bullet item', '- plan‸⏎⏎  3. ship⏎  4. delta⏎⏎- beta'],
  ['a numbered task item over bullets', '1. [x] plan‸⏎⏎   - ship⏎   - delta⏎⏎2. [ ] beta'],
  // Return keeps a blank line between the new item and the list in these too: Return again takes
  // the blank above the empty item with it (review of #1820).
  ['a numbered task item over a list from 2', '1. [ ] plan‸⏎⏎   2. ship⏎   3. delta⏎⏎2. [ ] beta'],
  ['a task item over an empty sublist', '- [ ] plan‸⏎⏎  - ⏎⏎- [ ] beta'],
  ['a task item’s second paragraph', '- [ ] plan⏎⏎  more‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta'],
  // The new item's marker is wider (`10.`): the list after the blank line can't be its own.
  ['an item whose next number is wider than its own', '9. a‸⏎⏎   - b⏎⏎10. c'],
  // In a quote, the list's node takes in the `>` line after it: the empty paragraph opens after
  // the list's last line, one blank line under it.
  ['a quote', '> 1. plan⏎>⏎> 2. review‸⏎>⏎>    - ship⏎>⏎> 3. beta'],
];

describe('Return over a nested list numbered from other than 1, a task item’s too', () => {
  scriptRows([
    {
      name: 'a task item: the new item under the text, the blank line kept over the list',
      doc: '- [x] plan‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta',
      keys: ['Enter', { type: 'x' }],
      tc: false,
      expect: { caret: '- [x] plan⏎⏎- [ ] x‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta' },
    },
    {
      name: 'the same, Track Changes on',
      doc: '- [x] plan‸⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta',
      keys: ['Enter', { type: 'x' }],
      tc: true,
      expect: { newest: '- [x] plan⏎⏎- [ ] x⏎⏎  3. ship⏎  4. delta⏎⏎- [ ] beta' },
    },
  ]);
  scriptRows(
    fromThree.flatMap(([name, doc]): Script[] =>
      [false, true].flatMap((tc) =>
        (
          [
            ['Enter'],
            ['Enter', { type: 'x' }],
            ['Enter', 'Enter'],
            ['Enter', 'Enter', { type: 'x' }],
            ['Enter', 'Backspace'],
            // The empty paragraph's take-back gone, then Undo: the file as Return again left it.
            ['Enter', 'Enter', 'Delete', 'Mod-z'],
          ] as const
        ).map((keys): Script => ({
          name: `${name}: ${keys.map((k) => (typeof k === 'string' ? k : 'x')).join(', ')}, Track Changes ${tc ? 'on' : 'off'}`,
          doc,
          keys: [...keys],
          tc,
          expect: {},
        })),
      ),
    ),
  );
});
