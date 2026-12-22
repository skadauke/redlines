// @vitest-environment happy-dom
// ⌘↩ at the end of a list item's paragraph, its last too, opens a new paragraph in the item, never a
// new item, which Return makes (#2230, the owner's choice). A picture pasted next is the item's.
// Each row typed with Track Changes off and on: on reads as off once accepted, and rejecting it
// gives the file back, a tight list tight again. ⌘↩ in a paragraph outside a list is unchanged.
import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

/** The document with the caret, and the body after ⌘↩ and `x` with Track Changes off. */
const rows: [name: string, doc: string, off: string][] = [
  [
    'the last paragraph of a numbered item (the Test Drive step)',
    '2. Second, log the hour⏎⏎   Write it in the blue book.‸⏎⏎3. Third, lock the door⏎',
    '2. Second, log the hour⏎⏎   Write it in the blue book.⏎⏎   x‸⏎⏎3. Third, lock the door⏎',
  ],
  ['a bulleted item of a tight list', '- a‸⏎- b⏎', '- a⏎⏎  x‸⏎⏎- b⏎'],
  ['the last item of a tight list', '- a⏎- b‸⏎', '- a⏎- b⏎⏎  x‸⏎'],
  ['a numbered item', '1. a‸⏎2. b⏎', '1. a⏎⏎   x‸⏎⏎2. b⏎'],
  ['a task item', '- [ ] t‸⏎- [x] u⏎', '- [ ] t⏎⏎  x‸⏎⏎- [x] u⏎'],
  ['a nested item', '- a⏎  - b‸⏎- c⏎', '- a⏎  - b⏎⏎    x‸⏎⏎- c⏎'],
  // Over a nested list, a new item, as Return makes and as before.
  ['an item over its nested list: a new item', '- a‸⏎  - b⏎- c⏎', '- a⏎- x‸⏎  - b⏎- c⏎'],
  ['an item in a quote', '> - a‸⏎> - b⏎', '> - a⏎>⏎>   x‸⏎>⏎> - b⏎'],
  ['the last item in a quote', '> - a⏎> - b‸⏎', '> - a⏎> - b⏎>⏎>   x‸⏎'],
  ['an item with text after it', '- a‸⏎- b⏎⏎After.⏎', '- a⏎⏎  x‸⏎⏎- b⏎⏎After.⏎'],
  ['a paragraph, not in a list: unchanged', 'One.‸⏎⏎Two.⏎', 'One.⏎⏎x‸⏎⏎Two.⏎'],
];

const text = (file: string) => newestView(file).text;

afterEach(() => vi.restoreAllMocks());

describe('⌘↩ at the end of a list item’s paragraph: a new paragraph in the item (#2230)', () => {
  for (const [name, doc, off] of rows) {
    it(name, () => {
      const plain = runScript({
        name,
        doc,
        keys: ['Mod-Enter', { type: 'x' }],
        tc: false,
        expect: {},
      });
      expect(plain.refusals).toEqual([]);
      expect(plain.caret).toBe(off.replace(/⏎$/, '') + (off.endsWith('⏎') ? '⏎' : ''));
      checkInvariants(plain);
      const on = runScript({ name, doc, keys: ['Mod-Enter', { type: 'x' }], tc: true, expect: {} });
      expect(on.refusals, 'no refusal').toEqual([]);
      expect(text(on.file), 'reads as off').toBe(text(plain.file));
      expect(text(applyChanges(on.file, acceptAll(on.file))), 'accepted, the off file').toBe(
        text(plain.file),
      );
      expect(text(applyChanges(on.file, rejectAll(on.file))), 'rejected, the start').toBe(
        text(on.start),
      );
      checkInvariants(on);
    });
  }
});

describe('⌘↩ in Plain at the end of a list item’s paragraph: the same paragraph, its indent written (#2230)', () => {
  // Outside a list, and over a nested list, Plain's ⌘↩ is CodeMirror's, as before.
  for (const [name, doc, off] of rows
    .slice(0, -1)
    .filter(([name]) => !name.includes('nested list'))) {
    it(name, () => {
      const plain = runScript({
        name,
        doc,
        keys: ['Mod-Enter', { type: 'x' }],
        tc: false,
        expect: {},
        raw: true,
      });
      expect(plain.refusals).toEqual([]);
      expect(plain.caret).toBe(off);
      checkInvariants(plain);
    });
  }
});

/** Bo's pending changes with their text: what ⌘↩ must leave as they were. */
function bos(file: string): string {
  return parse(file)
    .marks.filter((m) => m.entry.by === 'bo')
    .map(
      (m) =>
        `${m.id} ${m.kind} ${m.payload ?? ''} ${m.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
    )
    .join(',');
}

describe('⌘↩ in a list that holds another person’s change: theirs is never taken in (#2230)', () => {
  // Turning the list loose would replace it whole, Bo's change in it, or move his marker: a new
  // item there, as Return makes, with Track Changes on and off.
  const docs = [
    '- a <ins>bo</ins>‸⏎- b⏎',
    '- a‸⏎- <ins>bo b</ins>⏎',
    '- a <sub old>new</sub>‸⏎- b⏎⏎After.⏎',
    '1. a<del em> x</del>‸⏎2. b⏎',
    '- a‸⏎- b <ins>bo</ins>⏎⏎After <ins>bo2</ins>.⏎',
    '> q <ins>bo</ins>⏎> - a‸⏎> - b⏎',
    '> q <ins>bo</ins>⏎> - a⏎> - b‸⏎',
    '- a <ins>bo</ins>‸⏎  - b⏎- c⏎',
    // Bo's insertion of a list right under it, its opener alone on its line: a block of its own.
    // The new item reads apart from Bo's list until his change is decided, as Return's does at the
    // Epic: an older defect, #2306.
    '- a‸⏎<ins>⏎- bo</ins>⏎',
  ];
  const older: Record<string, string> = { '- a‸⏎<ins>⏎- bo</ins>⏎': '#2306' };
  const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
  for (const doc of docs) {
    it(doc, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: ['Mod-Enter', { type: 'x' }],
        tc: true,
        expect: {},
        others: 'bo',
        ...(older[doc] ? { skip: { render: older[doc] } } : {}),
      });
      expect(on.file, 'written').not.toBe(on.start);
      // Track Changes off makes the same new item, Bo's change as it was.
      const off = runScript({
        name: doc,
        doc,
        keys: ['Mod-Enter', { type: 'x' }],
        tc: false,
        expect: {},
        others: 'bo',
      });
      expect(bos(off.file), 'Bo’s as they were, off').toBe(bos(off.start));
      expect(text(applyChanges(on.file, acceptAll(on.file))), 'accepted, the off file').toBe(
        text(off.file),
      );
      expect(bos(on.file), 'Bo’s as they were').toBe(bos(on.start));
      expect(bos(applyChanges(on.file, acceptAll(on.file, mine)))).toBe(bos(on.start));
      const rejected = applyChanges(on.file, rejectAll(on.file, mine));
      expect(bos(rejected)).toBe(bos(on.start));
      expect(text(rejected), 'mine rejected, the start').toBe(text(on.start));
      checkInvariants(on);
    });
  }
});

describe('⌘↩ with the tree stopped short of Bo’s change in the list: his kept (#2230)', () => {
  // CodeMirror's background parse stops short of a long list's end; the key decides from the text,
  // never from a list node that ends where the parse did. Normal and jumping clocks.
  const many = (n: number, at: number) =>
    Array.from({ length: n }, (_, i) => `- item ${i} words here${i === at ? '‸' : ''}`).join('⏎');
  const docs: [string, string][] = [
    ['far sibling', `${many(400, 2)}⏎- last <ins>bo</ins>⏎`],
    ['far sibling, text before', `${'Para words.⏎⏎'.repeat(300)}${many(200, 1)}⏎- last <ins>bo</ins>⏎`],
    ['block below far', `${many(300, 2)}⏎⏎Below <ins>bo</ins>.⏎`],
  ];
  const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
  for (const jump of [false, true]) {
    for (const [name, doc] of docs) {
      it(`${name}, ${jump ? 'a jumping clock' : 'the normal clock'}`, () => {
        if (jump) {
          let clock = Date.now();
          vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
        }
        const on = runScript(
          {
            name,
            doc,
            keys: ['Mod-Enter', { type: 'x' }],
            tc: true,
            expect: {},
            others: 'bo',
            unparsed: true,
          },
          { light: true },
        );
        expect(on.refusals).toEqual([]);
        expect(bos(on.file), 'Bo’s as they were').toBe(bos(on.start));
        expect(bos(applyChanges(on.file, acceptAll(on.file, mine)))).toBe(bos(on.start));
        expect(bos(applyChanges(on.file, rejectAll(on.file, mine)))).toBe(bos(on.start));
      }, 120_000);
    }
  }
});
