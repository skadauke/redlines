// @vitest-environment happy-dom
// ⌘↩ at the end of a list item's paragraph, its last too, opens a new paragraph in the item, never a
// new item, which Return makes (#2230, the owner's choice). A picture pasted next is the item's.
// Each row typed with Track Changes off and on: on reads as off once accepted, and rejecting it
// gives the file back, a tight list tight again. ⌘↩ in a paragraph outside a list is unchanged.
import { acceptAll, applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

/** The document with the caret, and the body after ⌘↩ and `x` with Track Changes off. */
const rows: [name: string, doc: string, off: string][] = [
  [
    'the last paragraph of a numbered item (the Test Drive step)',
    '2. Second, log the hour⏎⏎   Write it in the blue book.‸⏎⏎3. Third, lock the door⏎',
    '2. Second, log the hour⏎⏎   Write it in the blue book.⏎⏎   x‸⏎⏎3. Third, lock the door⏎',
  ],
  ['a bulleted item of a tight list', '- a‸⏎- b⏎', '- a⏎⏎  x‸⏎- b⏎'],
  ['the last item of a tight list', '- a⏎- b‸⏎', '- a⏎- b⏎⏎  x‸⏎'],
  ['a numbered item', '1. a‸⏎2. b⏎', '1. a⏎⏎   x‸⏎2. b⏎'],
  ['a task item', '- [ ] t‸⏎- [x] u⏎', '- [ ] t⏎⏎  x‸⏎- [x] u⏎'],
  ['a nested item', '- a⏎  - b‸⏎- c⏎', '- a⏎  - b⏎⏎    x‸⏎- c⏎'],
  // Over a nested list, a new item, as Return makes and as before.
  ['an item over its nested list: a new item', '- a‸⏎  - b⏎- c⏎', '- a⏎- x‸⏎  - b⏎- c⏎'],
  ['an item in a quote', '> - a‸⏎> - b⏎', '> - a⏎>⏎>   x‸⏎> - b⏎'],
  ['an item in a callout', '> [!NOTE]⏎> - a‸⏎> - b⏎', '> [!NOTE]⏎> - a⏎>⏎>   x‸⏎> - b⏎'],
  ['the last item in a quote', '> - a⏎> - b‸⏎', '> - a⏎> - b⏎>⏎>   x‸⏎'],
  ['an item with text after it', '- a‸⏎- b⏎⏎After.⏎', '- a⏎⏎  x‸⏎- b⏎⏎After.⏎'],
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

describe('⌘↩ in an item with Track Changes on: one insertion in the item, never the list replaced (#2230)', () => {
  // In a quote the empty paragraph goes in as it is, and is written with its first letter.
  const cases: [doc: string, file: string][] = [
    ['- one⏎- two‸⏎- three⏎- four⏎', '- one⏎- two<ins><split>⏎⏎  x‸</ins>⏎- three⏎- four'],
    ['> - a‸⏎> - b⏎', '> - a<ins><split>⏎>⏎>   x‸</ins>⏎> - b'],
    ['> [!NOTE]⏎> - a‸⏎> - b⏎', '> [!NOTE]⏎> - a<ins><split>⏎>⏎>   x‸</ins>⏎> - b'],
  ];
  for (const [doc, file] of cases) {
    it(doc, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: ['Mod-Enter', { type: 'x' }],
        tc: true,
        expect: {},
      });
      expect(on.refusals).toEqual([]);
      expect(on.caret).toBe(file);
      checkInvariants(on);
    });
  }
  // A quote's paragraph in an item is no item's paragraph: ⌘↩ there is Return at the end of the
  // quote, as before (in a tight list, a replacement of the list).
  it('a quote in a tight item: as before', () => {
    const doc = '- a⏎  > q‸⏎- b⏎';
    const on = runScript({
      name: doc,
      doc,
      keys: ['Mod-Enter', { type: 'x' }],
      tc: true,
      expect: {},
    });
    expect(on.caret).toBe('<sub - a⏎  > q⏎- b>⏎- a⏎  > q⏎  >⏎  > x‸⏎⏎- b</sub>');
    checkInvariants(on);
  });
});

describe('⌘↩ where a paragraph in the item can’t be written as it is: what Return does (#2230)', () => {
  // Each with Track Changes off and on: on reads as off, accepted; rejected, the start.
  const cases: [name: string, doc: string, keys: number, off: string][] = [
    // The second ⌘↩, in the empty paragraph the first opened, leaves the list, as ⌘↩ twice did:
    // in a quote, the quote stays.
    ['twice, a tight list', '- one‸⏎- two⏎- three⏎', 2, '- one⏎⏎x‸⏎⏎- two⏎- three⏎'],
    ['twice, a loose list', '- one‸⏎⏎- two⏎', 2, '- one⏎⏎x‸⏎⏎- two⏎'],
    ['twice, in a quote', '> - one‸⏎> - two⏎⏎after⏎', 2, '> - one⏎>⏎> x‸⏎>⏎> - two⏎⏎after⏎'],
    ['twice, a numbered list', '1. a‸⏎2. b⏎', 2, '1. a⏎⏎x‸⏎⏎2. b⏎'],
    ['twice, the last item before text', '- one⏎- two‸⏎⏎after⏎', 2, '- one⏎- two⏎⏎x‸⏎⏎after⏎'],
    // A lazy line in the paragraph: the format can't write the new paragraph after it. A new item.
    ['a lazy line in the paragraph', '- a one⏎lazy two‸⏎- b⏎', 1, '- a one⏎lazy two⏎- x‸⏎- b⏎'],
    // (A task's second line, indented, is the item's: a paragraph in it, as ever.)
    ['a task of two lines', '- [ ] a⏎  two‸⏎- [ ] b⏎', 1, '- [ ] a⏎  two⏎⏎  x‸⏎- [ ] b⏎'],
    // A tab after the marker: the new paragraph's indent would read otherwise. A new item.
    ['a tab after the marker', '-\ta one‸⏎-\tb two⏎', 1, '-\ta one⏎-\tx‸⏎-\tb two⏎'],
  ];
  for (const [name, doc, n, off] of cases) {
    it(name, () => {
      const keys: Step[] = [...Array<Step>(n).fill('Mod-Enter'), { type: 'x' }];
      const plain = runScript({ name, doc, keys, tc: false, expect: {} });
      expect(plain.refusals).toEqual([]);
      expect(plain.caret).toBe(off);
      checkInvariants(plain);
      const on = runScript({ name, doc, keys, tc: true, expect: {} });
      expect(on.refusals).toEqual([]);
      expect(on.file, 'one insertion, never the list replaced').not.toContain('<!--sub ');
      // A space left at a line's end, as Return in an empty item leaves it at the Epic, reads alike.
      const trim = (file: string) => text(file).replace(/[ \t]+$/gm, '');
      expect(trim(applyChanges(on.file, acceptAll(on.file))), 'accepted, the off file').toBe(
        trim(plain.file),
      );
      expect(text(applyChanges(on.file, rejectAll(on.file))), 'rejected, the start').toBe(
        text(on.start),
      );
      checkInvariants(on);
    });
  }
});

describe('⌘↩ in an item with no text: Return’s, which leaves the list (#2230)', () => {
  // Byte for byte what Return writes, with Track Changes off and on (as before this change).
  for (const doc of ['- a⏎- ‸', '- a⏎- ‸⏎', '- a⏎- [ ] ‸⏎']) {
    it(doc, () => {
      for (const tc of [false, true]) {
        const key = runScript({
          name: doc,
          doc,
          keys: ['Mod-Enter', { type: 'x' }],
          tc,
          expect: {},
        });
        const ret = runScript({ name: doc, doc, keys: ['Enter', { type: 'x' }], tc, expect: {} });
        expect(key.refusals).toEqual([]);
        expect(key.caret).toBe(ret.caret);
        if (!tc) expect(key.caret).toBe(doc.replace(/- (?:\[ \] )?‸/, '⏎x‸'));
      }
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
    // Bo's deletion of " em" right before the caret.
    '1. a x<del  em>‸⏎2. b⏎',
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
    [
      'far sibling, text before',
      `${'Para words.⏎⏎'.repeat(300)}${many(200, 1)}⏎- last <ins>bo</ins>⏎`,
    ],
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

/** Keys, then the body with the caret with Track Changes off and on (#2315's review, round 2). */
const round2: [name: string, doc: string, keys: Step[], off: string, on: string][] = [
  [
    '⌘↩ twice in a nested item: a new item one level out, as before',
    '- a one⏎  - b two‸⏎- d four⏎',
    ['Mod-Enter', 'Mod-Enter', { type: 'x' }],
    '- a one⏎  - b two⏎- x‸⏎- d four⏎',
    '- a one⏎  - b two<ins><split>⏎- x‸</ins>⏎- d four',
  ],
  [
    '⌘↩ twice in a nested item in a quote',
    '> - a⏎>   - b two‸⏎> - c⏎',
    ['Mod-Enter', 'Mod-Enter', { type: 'x' }],
    '> - a⏎>   - b two⏎> - x‸⏎> - c⏎',
    '> - a⏎>   - b two<ins><split>⏎> - x‸</ins>⏎> - c',
  ],
  [
    'Return in the paragraph ⌘↩ opened at a loose list’s last item: the new item',
    '- a one⏎⏎- b two‸⏎',
    ['Mod-Enter', 'Enter', { type: 'x' }],
    '- a one⏎⏎- b two⏎⏎- x‸⏎',
    '- a one⏎⏎- b two<ins><split>⏎⏎- x‸</ins>',
  ],
  [
    'and at a tight list’s last item',
    '- a one⏎- b two‸⏎',
    ['Mod-Enter', 'Enter', { type: 'x' }],
    '- a one⏎- b two⏎- x‸⏎',
    '- a one⏎- b two<ins><split>⏎- x‸</ins>',
  ],
];

describe('⌘↩ then ⌘↩ or Return: what Return made there before (#2315’s review)', () => {
  for (const [name, doc, keys, off, onCaret] of round2) {
    it(name, () => {
      const plain = runScript({ name, doc, keys, tc: false, expect: {} });
      expect(plain.refusals).toEqual([]);
      expect(plain.caret).toBe(off);
      checkInvariants(plain);
      const on = runScript({ name, doc, keys, tc: true, expect: {} });
      expect(on.refusals, 'no refusal').toEqual([]);
      expect(on.caret).toBe(onCaret);
      expect(text(on.file), 'reads as off').toBe(text(plain.file));
      expect(text(applyChanges(on.file, rejectAll(on.file))), 'rejected, the start').toBe(
        text(on.start),
      );
      checkInvariants(on);
    });
  }
});

// Plain (#2326): ⌘↩ at the end of an item's paragraph opens the same paragraph of the item that
// Redlines' does, written with its indent and held until text comes, and a picture pasted next
// goes in it. Where ⌘↩ makes a new item in Redlines, Plain keeps its own ⌘↩ (a line below). Plain
// is read-only while Track Changes is on, so these are typed with it off.
describe('⌘↩ in Plain at the end of a list item’s paragraph (#2326)', () => {
  const play = (doc: string, keys: Step[], raw: boolean) =>
    runScript({ name: doc, doc, keys, tc: false, ...(raw ? { raw } : {}), expect: {} });

  for (const [name, doc, off] of rows) {
    if (name.includes('new item') || name.includes('not in a list')) continue;
    it(name, () => {
      const plain = play(doc, ['Mod-Enter', { type: 'x' }], true);
      expect(plain.refusals).toEqual([]);
      expect(plain.caret, 'as in Redlines').toBe(
        play(doc, ['Mod-Enter', { type: 'x' }], false).caret,
      );
      expect(plain.caret).toBe(off);
      checkInvariants(plain);
    });
  }

  it('the line goes when the caret leaves it with nothing typed', () => {
    const doc = '- a‸⏎- b⏎';
    const left = play(doc, ['Mod-Enter', 'ArrowUp'], true);
    expect(left.file, 'the file as it was').toBe(left.start);
    checkInvariants(left);
  });

  it('a picture pasted next goes in the item (the Test Drive step)', () => {
    const doc = '2. Second, log the hour⏎⏎   Write it in the blue book.‸⏎⏎3. Third, lock the door⏎';
    const plain = play(doc, ['Mod-Enter', { image: 'p.png' }], true);
    expect(plain.caret, 'as in Redlines').toBe(
      play(doc, ['Mod-Enter', { image: 'p.png' }], false).caret,
    );
    expect(plain.caret).toBe(
      '2. Second, log the hour⏎⏎   Write it in the blue book.⏎⏎   ![](p.png)‸⏎⏎3. Third, lock the door⏎',
    );
    checkInvariants(plain);
  });

  it('elsewhere, Plain’s own ⌘↩: a line below', () => {
    const plain = play('One.‸⏎⏎Two.⏎', ['Mod-Enter', { type: 'x' }], true);
    expect(plain.caret).toBe('One.⏎x‸⏎⏎Two.⏎');
  });
});
