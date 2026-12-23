// @vitest-environment happy-dom
// Backspace at a file's first item, Track Changes on (#291): under front matter, with a blank line
// and right under its fence, and over another person's pending insertion. Each is held to every
// invariant of the suite.
import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows } from './script.ts';

describe('#291: Backspace at a file’s first item, Track Changes on', () => {
  scriptRows([
    {
      name: 'under front matter',
      doc: '---⏎title: T⏎---⏎⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: true,
      expect: { file: '---⏎title: T⏎---⏎⏎<del - >⏎⏎one⏎- three' },
    },
    // Right under the fence, with no blank line (#291's comment of 2026-11-29): the key took the
    // fence's line break with the marker, which the format leaves to the person (front matter takes
    // no change), and the key was held for the "without tracking?" question. The marker goes on
    // its own now, as at the file's first line.
    {
      name: 'right under front matter, with no blank line',
      doc: '---⏎title: T⏎---⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: true,
      expect: { file: '---⏎title: T⏎---⏎<del - >⏎⏎one⏎- three' },
    },
    {
      name: 'right under front matter, with no blank line, Track Changes off',
      doc: '---⏎title: T⏎---⏎- ‸one⏎- three',
      keys: ['Backspace'],
      tc: false,
      expect: { file: '---⏎title: T⏎---⏎one⏎- three' },
    },
    {
      name: 'above another person’s inserted item',
      doc: '- ‸one<ins>⏎- two</ins>⏎- three',
      keys: ['Backspace'],
      tc: true,
      others: 'bo',
      expect: { file: '<del - >⏎⏎one<ins>⏎- two</ins>⏎- three' },
    },
    // The item numbered other than 1 below (or an empty one) needs a blank line between, which the
    // format has no place for beside the marker's removal alone: the item's line and the blank line
    // are one replacement, which the format writes as a replacement of the list (refused before,
    // "Taking this item out of its list can't be tracked.").
    {
      name: 'a numbered first item right under front matter',
      doc: '---⏎title: T⏎---⏎1. ‸one⏎2. two',
      keys: ['Backspace'],
      tc: true,
      expect: {
        caret: '---⏎title: T⏎---⏎<sub 1. one⏎2. two>⏎‸one⏎⏎2. two</sub>',
        newest: '---⏎title: T⏎---⏎one⏎⏎2. two',
        original: '---⏎title: T⏎---⏎1. one⏎2. two',
      },
    },
    {
      name: 'a bullet above an item numbered 2, right under front matter',
      doc: '---⏎title: T⏎---⏎- ‸one⏎2. two',
      keys: ['Backspace'],
      tc: true,
      expect: { newest: '---⏎title: T⏎---⏎one⏎⏎2. two' },
    },
    // Above a line of dashes, a rule under the item, which would underline the text as a heading
    // once the item leaves its list: the blank line keeps it a rule (it refused before).
    ...['- ‸one⏎---', '1. ‸one⏎---', '- ‸one⏎---⏎⏎after', '---⏎title: T⏎---⏎- ‸one⏎---'].map(
      (doc) => ({
        name: `above a line of dashes: ${doc}`,
        doc,
        keys: ['Backspace' as const],
        tc: true,
        expect: { newest: doc.replace(/(?:- |1\. )‸one⏎/, 'one⏎⏎') },
      }),
    ),
    {
      name: 'above a line of dashes, in a quote',
      doc: '> - ‸one⏎> ---',
      keys: ['Backspace'],
      tc: true,
      expect: { newest: '> one⏎>⏎> ---⏎' },
    },
  ]);
});

// A line of non-markup above the item (a comment line, which is not the file's first line or front
// matter): the key refused ("A line break at the end of this text can't be tracked.") where the
// base wrote a heading. The rule's blank line is written there as the numbered item's is, and the
// rule stays a rule in the newest view, with Track Changes on and off, LF and CRLF.
describe('#291: a rule under the first item, below a comment line', () => {
  const rows: string[] = [];
  for (const marker of ['- ', '1. ', '* ', '- [ ] ', '2. ', '1) ', '+ ']) {
    for (const rule of ['---', '---  ', '-----', '---⏎after', '---⏎---']) {
      rows.push(`<!-- c -->⏎${marker}‸one⏎${rule}`);
    }
  }
  for (const tc of [true, false]) {
    for (const eol of ['⏎', '\r\n']) {
      for (const doc of rows) {
        const text = doc.replaceAll('⏎', eol);
        it(`${tc ? 'on' : 'off'} ${JSON.stringify(text)}`, () => {
          const result = runScript({
            name: text,
            doc: text,
            keys: ['Backspace'],
            tc,
            expect: {},
          });
          expect(result.refusals).toEqual([]);
          // The rule stays a rule (an <hr>) and the item's text is no heading.
          const html = micromark(newestView(result.file).text);
          expect(html).not.toContain('<h2');
          expect(html.match(/<hr/g)?.length).toBe(
            text.includes('---⏎---'.replace('⏎', eol)) ? 2 : 1,
          );
        });
      }
    }
  }
});

// Another person's change in the lines the list's replacement would take in: the key keeps the item,
// as before (the review of #1754: their line break inserted between the item and the next, which the
// replacement held in its old text, was written so that the lines read otherwise; LF, CRLF and under
// front matter). Their change in the item's text keeps it too. (The documents with their line break
// read otherwise as they are, so the file is held to stay as it was, not to the invariants.)
describe('#291: beside another person’s change in the list’s lines, the item stays (#1754 review)', () => {
  const BULLET =
    "Taking out this bullet can't be tracked, because the lines under it would join its text.";
  const NUMBERED = "Taking this item out of its list can't be tracked.";
  const rows: [doc: string, refusal: string][] = [
    ['- ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['- ‸a\r\n<ins>\r\n</ins>2. b', BULLET],
    ['---⏎title: T⏎---⏎- ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['1. ‸a⏎<ins>⏎</ins>2. b', BULLET],
    ['1. ‸one⏎2. <ins>two</ins>', NUMBERED],
    ['1. ‸one<ins>x</ins>⏎2. two', NUMBERED],
    // Above a line of dashes: their change in the item's line keeps the item, by the ruling.
    ['- ‸one<ins>x</ins>⏎---', NUMBERED],
    ['- ‸one⏎<ins>⏎</ins>---', BULLET],
  ];
  for (const [doc, refusal] of rows) {
    it(JSON.stringify(doc), () => {
      const result = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: {},
        others: 'bo',
      });
      expect(result.refusals).toEqual([refusal]);
      expect(result.file).toBe(result.start);
    });
  }
});

// The author's own insertion of a line break in the lines the list's replacement would take in: the
// replacement folded it in and lost the break, so that the item below read as text of this one (the
// re-review of #1759). The key keeps the item, as before #1754 and as beside another person's (above).
describe('#291: beside the author’s own insertion in the list’s lines, the item stays', () => {
  const NUMBERED = "Taking this item out of its list can't be tracked.";
  for (const doc of [
    '- ‸a⏎<ins>⏎</ins>2. b',
    '1. ‸a⏎<ins>⏎</ins>2. b',
    '---⏎title: T⏎---⏎- ‸a⏎<ins>⏎</ins>2. b',
    '- ‸a⏎<ins>x⏎</ins>2. b',
    // Under front matter with a blank line after it (the re-review of #1759).
    '---⏎title: T⏎---⏎⏎- ‸a⏎<ins>⏎</ins>2. b',
    '---⏎title: T⏎---⏎⏎- ‸a⏎<ins>x⏎</ins>2. b',
  ]) {
    it(JSON.stringify(doc), () => {
      const result = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      expect(result.refusals).toEqual([NUMBERED]);
      expect(result.file).toBe(result.start);
    });
  }
});

// The shapes #1797 left (#1838), Track Changes on and off: a rule under the second item, a rule
// indented a space, and a line of the item's text that would underline it once the bullet goes
// (`--`, `===`), which is written escaped so that it stays text. Each keeps its reading: no new
// heading, the rule a rule, and every order of decisions as its view.
describe('#1838: Backspace at a file’s first item above `--`, `===` or a rule', () => {
  const rows: [doc: string, newest: string][] = [
    // A rule under the next item, not under this one: the lines under `- two` read as they did.
    ['- ‸one⏎- two⏎---', 'one⏎- two⏎---'],
    ['- ‸one⏎- two⏎===', 'one⏎- two⏎==='],
    ['- ‸one⏎* two⏎--', 'one⏎* two⏎--'],
    // A rule indented one to three spaces, short of the item's text: the blank line keeps it a rule.
    ['- ‸one⏎ ---', 'one⏎⏎ ---'],
    ['1. ‸one⏎ ---', 'one⏎⏎ ---'],
    ['1. ‸one⏎  ---', 'one⏎⏎  ---'],
    ['- ‸one⏎ ---⏎⏎after', 'one⏎⏎ ---⏎⏎after'],
    // A line of the item's text that would underline it: escaped, it stays text.
    ['- ‸one⏎--', 'one⏎\\--'],
    ['- ‸one⏎===', 'one⏎\\==='],
    ['- ‸one⏎=', 'one⏎\\='],
    ['- ‸one⏎two⏎--', 'one⏎two⏎\\--'],
    ['- ‸one⏎--⏎⏎after', 'one⏎\\--⏎⏎after'],
    ['- ‸one⏎--⏎- two', 'one⏎\\--⏎- two'],
    ['> - ‸one⏎> --', '> one⏎> \\--'],
    ['- ‸one⏎--⏎2. two', 'one⏎\\--⏎⏎2. two'],
    ['> 1. ‸one⏎> ===⏎> 2. two', '> one⏎> \\===⏎>⏎> 2. two'],
    ['Above.⏎⏎- ‸one⏎--', 'Above.⏎⏎one⏎\\--'],
    ['<!-- c -->⏎- ‸one⏎===', '<!-- c -->⏎⏎one⏎\\==='],
  ];
  for (const tc of [true, false]) {
    // Every invariant of the suite; the views are compared below, where a replacement of the list
    // may end in a line break of its own.
    scriptRows(
      rows.map(([doc]) => ({
        name: `${doc}, Track Changes ${tc ? 'on' : 'off'}`,
        doc,
        keys: ['Backspace'],
        tc,
        expect: {},
      })),
    );
  }

  // Read by micromark: the item's text is no heading, and a rule stays a rule.
  for (const [doc, newest] of rows) {
    for (const tc of [true, false]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}: reads as before, out of the list`, () => {
        const result = runScript({ name: doc, doc, keys: ['Backspace'], tc, expect: {} });
        expect(result.refusals).toEqual([]);
        expect(newestView(result.file).text.replace(/\n$/, '')).toBe(newest.replaceAll('⏎', '\n'));
        // The caret at the start of the text, in front of the replacement's opener's line.
        expect(result.caret).toContain('‸one');
        const before = micromark(doc.replace('‸', '').replaceAll('⏎', '\n'));
        const after = micromark(newestView(result.file).text);
        const tags = (html: string) => html.match(/<(h\d|hr)/g) ?? [];
        expect(tags(after)).toEqual(tags(before));
      });
    }
  }
});

// Left by #1838, with Track Changes on: a heading item whose underline is its own (indented into
// the item), and a lazy underline under front matter. The format's replacement keeps the marker
// there, as the prefix of the text typed over it, so the key keeps the item, as before. With Track
// Changes off the heading leaves the list a heading, and the line stays text.
// The shapes #1951 left (#1952): a heading item whose underline is its own, a lazy underline under
// front matter, a sublist between the item and a lazy line, a quote's list. With Track Changes on,
// the marker's removal is the list's replacement, written at once: the format reads a dashed
// underline as the heading it is, and tries the list after the item's blocks on the same lines.
// Each reads as it does with Track Changes off.
describe('#1952: Backspace at a file’s first item, the shapes #1951 left', () => {
  const rows: [string, string, string, string][] = [
    ['- ‸one⏎  ---', '<sub - one⏎  ---><nl>‸one⏎  ---⏎</sub>', 'one⏎  ---⏎', 'one⏎  ---'],
    ['- ‸one⏎  ===', '<sub - one⏎  ===><nl>‸one⏎  ===⏎</sub>', 'one⏎  ===⏎', 'one⏎  ==='],
    ['- ‸one⏎  --', '<sub - one⏎  --><nl>‸one⏎  --⏎</sub>', 'one⏎  --⏎', 'one⏎  --'],
    [
      '---⏎title: T⏎---⏎- ‸one⏎--',
      '---⏎title: T⏎---⏎<sub - one⏎--><nl>‸one⏎\\--</sub>',
      '---⏎title: T⏎---⏎one⏎\\--',
      '---⏎title: T⏎---⏎one⏎\\--',
    ],
    [
      '- ‸one⏎  - a⏎--',
      '<sub - one⏎  - a⏎--><nl>‸one⏎  - a⏎--⏎</sub>',
      'one⏎  - a⏎--⏎',
      'one⏎  - a⏎--',
    ],
    ['> - ‸one⏎--', '<sub > - one⏎--><nl>⏎> ‸one⏎--⏎</sub>', '> one⏎--⏎', '> one⏎--'],
  ];
  for (const [doc, caret, newest, off] of rows) {
    const original = doc.replace('‸', '');
    scriptRows([
      {
        name: `${doc}, Track Changes on`,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: { caret: caret.replace('<nl>', '⏎'), newest, original },
      },
      {
        name: `${doc}, Track Changes off`,
        doc,
        keys: ['Backspace'],
        tc: false,
        expect: { file: off },
      },
    ]);
    it(`${doc}: micromark reads the item's text as it read in the item`, () => {
      const on = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      const html = micromark(newestView(on.file).text);
      const before = micromark(original.replaceAll('⏎', '\n'));
      // A heading stays a heading of its level; text stays text.
      for (const tag of ['<h1>', '<h2>', '<hr />']) {
        expect(html.includes(tag), tag).toBe(before.includes(tag));
      }
    });
  }
});

// A task item with a lazy line under its text (#1952's review): the editor's blocks read a task's
// text as its first line alone, where CommonMark reads its lazy lines into it too. Out of the list,
// a lazy `--` or `===` gets its backslash and a rule its blank line, as under an item without a box:
// with Track Changes on the key wrote a heading the person didn't make.
describe('#1952: a task item with a lazy line, out of the list (and a sublist after)', () => {
  const MATTER = '---⏎title: T⏎---⏎';
  const rows: [string, string][] = [
    ['- [ ] ‸one⏎lazy⏎--', 'one⏎lazy⏎\\--'],
    ['- [ ] ‸one⏎lazy⏎===', 'one⏎lazy⏎\\==='],
    ['- [ ] ‸one⏎lazy⏎---', 'one⏎lazy⏎⏎---'],
    ['- [ ] ‸one⏎lazy⏎---⏎After.', 'one⏎lazy⏎⏎---⏎After.'],
    [`${MATTER}- [ ] ‸one⏎lazy⏎--`, `${MATTER}one⏎lazy⏎\\--`],
    [`${MATTER}- [ ] ‸one⏎lazy⏎---`, `${MATTER}one⏎lazy⏎⏎---`],
    // A line as far in as the item's text is the item's own: a sublist there stays a list.
    ['- ‸one⏎    - a', 'one⏎  - a'],
    // A tab is four columns, as far in as the text: the sublist too (nested-keep's row).
    ['- ‸one⏎\t- a', 'one⏎  - a'],
    ['- [ ] ‸one⏎\t- a', 'one⏎  - a'],
  ];
  for (const [doc, newest] of rows) {
    const original = doc.replace('‸', '');
    scriptRows([
      {
        name: `${doc}, Track Changes on`,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: { newest, original },
      },
      {
        name: `${doc}, Track Changes off`,
        doc,
        keys: ['Backspace'],
        tc: false,
        expect: { file: newest },
      },
    ]);
    it(`${doc}: micromark reads no heading the item didn't have`, () => {
      const on = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      const body = (text: string) => text.replace(/^---\ntitle: T\n---\n/, '');
      const html = micromark(body(newestView(on.file).text));
      const before = micromark(body(original.replaceAll('⏎', '\n')));
      expect(html).not.toMatch(/<h\d/);
      expect(html.includes('<hr />'), 'a rule stays a rule').toBe(before.includes('<hr />'));
    });
  }
});

// The same shapes with a block after them (#1952): written, every invariant holding, but for two
// whose replacement has no form yet that keeps the blank line before the block, which keep the
// item, as before (#2051). In a quote the lazy line's replacement has that form since #2202: the
// line after the quote is read as a block of its own, so its closer takes the blank line.
describe('#1952: the shapes #1951 left, with a block after them', () => {
  const SHAPES = [
    '- ‸one⏎  ---',
    '- ‸one⏎  ===',
    '- ‸one⏎  --',
    '---⏎title: T⏎---⏎- ‸one⏎--',
    '- ‸one⏎  - a⏎--',
    '> - ‸one⏎--',
  ];
  const KEPT = ['- ‸one⏎  - a⏎--⏎⏎After.', '- ‸one⏎  ---⏎After.'];
  for (const tail of ['⏎⏎After.', '⏎After.', '⏎⏎- b']) {
    for (const shape of SHAPES) {
      const doc = shape + tail;
      if (KEPT.includes(doc)) continue;
      scriptRows([
        { name: `${doc}, Track Changes on`, doc, keys: ['Backspace'], tc: true, expect: {} },
      ]);
    }
  }
  for (const doc of KEPT) {
    it(`${doc}: kept, the file as it was (#2051)`, () => {
      const on = runScript({ name: doc, doc, keys: ['Backspace'], tc: true, expect: {} });
      expect(on.refusals).toHaveLength(1);
      expect(on.file).toBe(on.start);
    });
  }
});

// The review of #1951. With Track Changes on, where the format would write the list's replacement
// otherwise than the key reads (it keeps the marker as the prefix of the new text, beside another
// person's mark in the list's lines), the key keeps the item in the base's words: it never writes a
// change the person didn't make. The replacement's new text is the newest view, never a copy of
// marker text. And a line under the item that a mark at the start of its text made the parse end the
// paragraph before is still the item's text, escaped.
describe('#1838, the review of #1951: another person’s mark in the list', () => {
  const NUMBERED = "Taking this item out of its list can't be tracked.";
  for (const doc of [
    // Bo's split ends the next item's line, an underline under it: no pending substitution of Ada's
    // that leaves the item in its list (the first finding).
    '- ‸one⏎- two<split>⏎===',
    // Bo's insertion in the item's text: the base's words, not a paste's (the second).
    '- ‸one<ins> more</ins>⏎===',
    '- ‸one<ins> more</ins>⏎--',
  ]) {
    it(`${doc}, Track Changes on: kept, in the base's words`, () => {
      const result = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: true,
        expect: {},
        others: 'bo',
      });
      expect(result.refusals).toEqual([NUMBERED]);
      expect(result.file).toBe(result.start);
    });
  }

  // The third finding: Bo's insertion starts the item's text, Track Changes off.
  for (const [doc, newest] of [
    ['- ‸<ins>one</ins>⏎--', 'one⏎\\--'],
    ['- ‸<ins>one</ins>⏎===', 'one⏎\\==='],
    ['> - ‸<ins>one</ins>⏎> --', '> one⏎> \\--'],
    // A line as far in as the item's text is its underline: the item, a heading, leaves its list
    // a heading, unescaped.
    ['- ‸<ins>one</ins>⏎  ===', 'one⏎  ==='],
  ] as const) {
    it(`${doc}, Track Changes off: the line stays as it reads`, () => {
      const result = runScript({
        name: doc,
        doc,
        keys: ['Backspace'],
        tc: false,
        expect: {},
        others: 'bo',
      });
      expect(result.refusals).toEqual([]);
      expect(newestView(result.file).text.replace(/\n$/, '')).toBe(newest.replaceAll('⏎', '\n'));
      const tags = (html: string) => html.match(/<(h\d|hr)/g) ?? [];
      const before = micromark(newestView(result.start).text);
      expect(tags(micromark(newestView(result.file).text))).toEqual(tags(before));
    });
  }
});
