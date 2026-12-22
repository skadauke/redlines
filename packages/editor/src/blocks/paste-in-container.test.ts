// @vitest-environment happy-dom
// Lines pasted as plain text at a caret in a quote or a list item stay in it (#2191): the lines after
// the first take the quote's `>` or the item's indent, `>` alone on a blank line of a quote. A line that already starts with a quote mark, in a
// quote, or is indented at all, in an item, is left as it is: a quote copied from elsewhere isn't
// quoted twice (#1964). Before, the later lines went in at the line's start, outside. Each row
// three ways (plain text, Paste as Plain Text, Redlines' own copy), LF and CRLF, Track Changes off
// and on: on is one insertion that reads as off once accepted, and rejecting it gives the file back.
import { describe, expect, it } from 'vitest';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  type MarkRange,
} from '@redlines/format';
import { checkInvariants, notation, runScript, type Step } from './script.ts';

interface Row {
  name: string;
  doc: string;
  paste: string;
  /** The file with Track Changes off. */
  off: string;
  /** Why accepting Track Changes on doesn't yet give the file with it off, which still holds. */
  known?: string;
  /** Track Changes on writes it as a replacement of the quote, as before. */
  widened?: true;
}

const rows: Row[] = [
  {
    name: 'two paragraphs at the end of a quote',
    doc: '> quote‸⏎⏎after⏎',
    paste: 'pqa⏎⏎pqb',
    off: '> quotepqa⏎>⏎> pqb‸⏎⏎after⏎',
  },
  {
    name: 'two lines in the middle of a quote’s line',
    doc: '> quo‸te⏎',
    paste: 'pqa⏎pqb',
    off: '> quopqa⏎> pqb‸te⏎',
  },
  {
    name: 'two paragraphs at the end of an item',
    doc: '- item‸⏎- next⏎',
    paste: 'pqa⏎⏎pqb',
    off: '- itempqa⏎⏎  pqb‸⏎- next⏎',
  },
  {
    name: 'two paragraphs at the end of an item’s second paragraph',
    doc: '- item⏎⏎  para‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '- item⏎⏎  parapqa⏎⏎  pqb‸⏎',
  },
  {
    name: 'two paragraphs at the end of a numbered item',
    doc: '1. one‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '1. onepqa⏎⏎   pqb‸⏎',
  },
  {
    name: 'two paragraphs at the end of a task (the box is the item’s text)',
    doc: '- [ ] task‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '- [ ] taskpqa⏎⏎  pqb‸⏎',
  },
  {
    name: 'two paragraphs in a quote in an item',
    doc: '- > quote‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '- > quotepqa⏎  >⏎  > pqb‸⏎',
  },
  {
    name: 'two paragraphs in an item in a quote',
    doc: '> - item‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '> - itempqa⏎>⏎>   pqb‸⏎',
  },
  {
    name: 'two paragraphs in a callout',
    doc: '> [!NOTE]⏎> text‸⏎',
    paste: 'pqa⏎⏎pqb',
    off: '> [!NOTE]⏎> textpqa⏎>⏎> pqb‸⏎',
  },
  {
    name: 'a quote’s lines, already quoted, into a quote: not quoted twice',
    doc: '> quote‸⏎',
    paste: 'pqa⏎>⏎> pqb',
    off: '> quotepqa⏎>⏎> pqb‸⏎',
  },
  {
    name: 'lines already indented for the item: left as they are (#1964)',
    doc: '- item‸⏎',
    paste: 'pqa⏎⏎  pqb',
    off: '- itempqa⏎⏎  pqb‸⏎',
  },
  {
    name: 'a paragraph and a list of its own into a quote',
    doc: '> quote‸⏎',
    paste: 'pqa⏎⏎- x⏎- y',
    off: '> quotepqa⏎>⏎> - x⏎> - y‸⏎',
  },
  {
    // A fence, a rule or an HTML block among the lines: as it came, as before (#2259).
    name: 'a paragraph and a fence into an item: as it came',
    doc: '- item‸⏎',
    paste: 'pqa⏎⏎```⏎code⏎```',
    off: '- itempqa⏎⏎```⏎code⏎```‸⏎',
    known: 'a paste that ends in a fence gains a blank line with Track Changes on, as before',
  },
  {
    name: 'a list nested in the paste stays nested',
    doc: '- item‸⏎',
    paste: 'pqa⏎⏎- x⏎  - y',
    off: '- itempqa⏎⏎  - x⏎    - y‸⏎',
  },
  {
    name: 'a list nested in the paste, in a numbered item',
    doc: '1. one‸⏎',
    paste: 'pqa⏎⏎- x⏎  - y',
    off: '1. onepqa⏎⏎   - x⏎     - y‸⏎',
  },
  {
    name: 'lines indented to the item’s text are kept as they are',
    doc: '- item‸⏎',
    paste: 'pqa⏎⏎  pqb',
    off: '- itempqa⏎⏎  pqb‸⏎',
  },
  {
    // CommonMark reads `2. y` right under a line of text as that text; the lines go in as they came.
    name: 'a numbered list from 2 under a line: as it came',
    doc: '> q‸uote⏎',
    paste: '1. x⏎2. y',
    off: '> q1. x⏎2. y‸uote⏎',
  },
  {
    name: 'a paste that ends in a line break, at the end of a quote',
    doc: '> quote‸⏎⏎after⏎',
    paste: 'pqa⏎pqb⏎',
    off: '> quotepqa⏎> pqb⏎‸⏎⏎after⏎',
    widened: true,
    known: 'Track Changes off leaves two blank lines under the quote, accepting one, as before',
  },
  {
    name: 'two blank lines between paragraphs are one',
    doc: '- item‸⏎',
    paste: 'pqa⏎⏎⏎pqb',
    off: '- itempqa⏎⏎  pqb‸⏎',
  },
];

/** The ways a paste comes as plain text. */
const ways: { name: string; step: (text: string) => Step }[] = [
  { name: 'plain text', step: (text) => ({ paste: text }) },
  { name: 'Paste as Plain Text', step: (text) => ({ paste: text, plain: true }) },
  {
    name: 'Redlines’ own copy',
    step: (text) => ({ paste: text, html: '<div data-redlines="1"><p>x</p></div>' }),
  },
];

const plain = (file: string) => notation(file.replace(/\r\n/g, '\n'));

describe('lines pasted as plain text into a quote or a list item stay in it (#2191)', () => {
  for (const row of rows) {
    for (const way of ways) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${row.name}, as ${way.name} (${eol})`, () => {
          const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
          const keys = [way.step(crlf(row.paste).replaceAll('⏎', '\n'))];
          const run = (tc: boolean) =>
            runScript({ name: row.name, doc: crlf(row.doc), keys, tc, expect: {} });
          const off = run(false);
          expect(off.caret.replaceAll('\r', ''), 'Track Changes off').toBe(row.off);
          const on = run(true);
          expect(on.refusals, 'no refusal').toEqual([]);
          // One insertion, its line breaks splits in it.
          const kinds = parse(on.file).marks.map((m) => m.kind);
          expect(
            kinds.filter((k) => k !== 'split'),
            'one insertion',
          ).toEqual([row.widened ? 'sub' : 'ins']);
          const accepted = plain(applyChanges(on.file, acceptAll(on.file)));
          if (row.known) expect(accepted, `still: ${row.known}`).not.toBe(plain(off.file));
          else expect(accepted, 'accepted, as off').toBe(plain(off.file));
          expect(plain(applyChanges(on.file, rejectAll(on.file))), 'rejected, the file').toBe(
            plain(on.start),
          );
          checkInvariants(on);
        });
      }
    }
  }
});

/** Another person's pending changes beside the paste. */
const beside: { name: string; doc: string }[] = [
  { name: 'after another person’s insertion in a quote', doc: '> quote <ins>bo</ins>‸⏎' },
  { name: 'before another person’s insertion in a quote', doc: '> quote ‸<ins>bo</ins>⏎' },
  { name: 'after another person’s insertion in an item', doc: '- item <ins>bo</ins>‸⏎- next⏎' },
  { name: 'in a quote above another person’s line', doc: '> quote‸⏎> a <ins>bo</ins> line⏎' },
  { name: 'in an item above another person’s item', doc: '- item‸⏎- <ins>bo item</ins>⏎' },
];

describe('lines pasted into a quote or an item beside another person’s change (#2191)', () => {
  for (const row of beside) {
    for (const eol of ['LF', 'CRLF']) {
      it(`${row.name} (${eol})`, () => {
        const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
        const on = runScript({
          name: row.name,
          doc: crlf(row.doc),
          keys: [{ paste: crlf('pqa⏎⏎pqb').replaceAll('⏎', '\n') }],
          tc: true,
          others: 'bo',
          expect: {},
        });
        expect(on.refusals, 'no refusal').toEqual([]);
        const bo = (file: string) =>
          parse(file)
            .marks.filter((m) => m.entry.by === 'bo')
            .map((m) => `${m.id} ${m.kind}`);
        expect(bo(on.file), 'the other person’s change, never folded').toEqual(bo(on.start));
        const mine = (m: MarkRange) => m.entry.by !== 'bo';
        const text = (file: string) => newestView(file).text.replace(/\r\n/g, '\n');
        expect(
          text(applyChanges(on.file, rejectAll(on.file, mine))),
          'my paste rejected, the file',
        ).toBe(text(on.start));
        expect(text(applyChanges(on.file, acceptAll(on.file, mine)))).toMatch(/pqa[\s\S]*pqb/);
        checkInvariants(on);
      });
    }
  }
});

describe('a rule or an underline among the lines: as it came, Track Changes off and on (#2259)', () => {
  // `pqa⏎---` at the end of a quote's line: placed, the quote's own heading, which Track Changes
  // writes so that the file reads otherwise. Both modes paste it as it came, as before.
  it('the same with Track Changes off and on', () => {
    const run = (tc: boolean) =>
      runScript({
        name: 'quote, a setext line',
        doc: '> quote one⏎> quote two‸⏎⏎after⏎',
        keys: [{ paste: 'pqa\n---' }],
        tc,
        expect: {},
      });
    const off = run(false);
    expect(off.file).toBe('> quote one\n> quote twopqa\n---\n\nafter\n');
    const on = run(true);
    expect(newestView(on.file).text).toBe(newestView(off.file).text);
  });
});

describe('where the lines go in as they came (#2259)', () => {
  const run = (doc: string, paste: string, tc: boolean) =>
    runScript({ name: doc, doc, keys: [{ paste }], tc, expect: {} });
  it('indented code with two blank lines in it: as it came, every line kept', () => {
    // Two blank lines together can't be written in the quote as they are; Track Changes on takes
    // the paste as it came, as before.
    const off = run('> q‸⏎', 'pqa\n\n    a\n\n\n    b', false);
    expect(off.file).toBe('> qpqa\n\n    a\n\n\n    b\n');
  });
  it('at the start of a table’s row in a quote: as it came, as before', () => {
    const off = run('> ‸| a | b |⏎> | - | - |⏎> | c | d |⏎', 'pqa\n# h', false);
    expect(off.file).toBe('> pqa\n# h| a | b |\n> | - | - |\n> | c | d |\n');
  });
  it('between a quote mark and its space: as it came, as before', () => {
    const off = run('> quote one⏎>‸ quote two⏎', 'pqa⏎⏎    a⏎⏎⏎    b'.replace(/⏎/g, '\n'), false);
    expect(off.file).toBe('> quote one\n>pqa\n\n    a\n\n\n    b quote two\n');
  });
  it('in a table’s cell in a quote: the cell’s own paste, no quote mark in the row', () => {
    const doc = '> | a | b |⏎> | - | - |⏎> | c‸ | d |⏎';
    for (const paste of ['pqa\n    code', '    code\n    more']) {
      for (const tc of [false, true]) {
        const result = run(doc, paste, tc);
        const body = newestView(result.file).text;
        expect(body.split('\n').length, `${paste}, Track Changes ${tc ? 'on' : 'off'}`).toBe(4);
        expect(result.refusals).toEqual([]);
      }
    }
  });
});
