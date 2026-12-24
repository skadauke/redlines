// @vitest-environment happy-dom
// Items pasted a blank line below a list of the same kind join it: Markdown reads one loose list.
// With Track Changes on, the insertion's opener can't stand alone on its line between the two,
// where a reader that doesn't know the markers reads an HTML block that ends the list (#2215):
// the paste is written so that the file reads as its newest view, or refused, never split.
import { describe, expect, it } from 'vitest';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  trackedEdits,
} from '@redlines/format';
import { checkInvariants, runScript, type Step } from './script.ts';

const docs = [
  '- one⏎- two⏎⏎‸⏎⏎para⏎',
  '- one⏎- two⏎⏎‸⏎',
  '1. one⏎2. two⏎⏎‸⏎⏎para⏎',
  '> - one⏎> - two⏎>⏎> ‸⏎>⏎> para⏎',
  '- one⏎  - two⏎⏎‸⏎⏎para⏎',
  '- one⏎- two⏎⏎‸',
  '- one⏎- two⏎⏎‸⏎⏎- three⏎',
  '- one⏎- two⏎⏎⏎‸⏎⏎para⏎',
];
const pastes = [
  '- pqa\n- pqb',
  '1. pqa\n2. pqb',
  '* pqa\n* pqb',
  '- pqa\n\n  pqd',
  'pqa\n\npqb',
  '- pqa\n- pqb\n',
  '- [ ] pqa\n- [x] pqb',
];
// (Blank lines at the end of the body are in no reading.)
// Rows that fail at the Epic in other ways, which this change leaves as they were: two blank lines
// above the paste, or items that end in a line break (#2308).
const older = (doc: string, paste: string) =>
  doc.includes('⏎⏎⏎‸') || (paste.endsWith('\n') && (doc.startsWith('>') || !doc.includes('para')));
const text = (file: string) => newestView(file).text.replace(/\s+$/, '');

describe('items pasted a blank line below a list, Track Changes on (#2215)', () => {
  for (const doc of docs) {
    for (const paste of pastes) {
      (older(doc, paste) ? it.skip : it)(`${doc} ← ${JSON.stringify(paste)}`, () => {
        const off = runScript({ name: doc, doc, keys: [{ paste }], tc: false, expect: {} });
        const on = runScript({ name: doc, doc, keys: [{ paste }], tc: true, expect: {} });
        if (on.refusals.length > 0) {
          // Refused: the file as it was.
          expect(on.file).toBe(on.start);
          return;
        }
        expect(text(on.file), 'reads as off').toBe(text(off.file));
        expect(text(applyChanges(on.file, acceptAll(on.file))), 'accepted, the off file').toBe(
          text(off.file),
        );
        expect(text(applyChanges(on.file, rejectAll(on.file))), 'rejected, the start').toBe(
          text(on.start),
        );
        checkInvariants(on);
      });
    }
  }
});

// Bo's change in the list: the list's replacement would hold it in its old text, so the paste is
// written as at the Epic, his marks as they were. The opener's line there still parts the items
// from the list for another reader: #2320.
describe("items pasted a blank line below a list that holds another person's change", () => {
  for (const doc of [
    '- one <ins>bo</ins>⏎- two⏎⏎‸⏎⏎para⏎',
    // Bo's deletion of "bo" (the notation's `<del x>`).
    '- one⏎- <del bo>two⏎⏎‸⏎',
    '- one <ins>bo</ins>⏎- two⏎⏎‸⏎⏎- three⏎',
  ]) {
    for (const paste of ['- pqa\n- pqb', '- [ ] pqa\n- [x] pqb']) {
      it(`${doc} ← ${JSON.stringify(paste)}`, () => {
        const on = runScript({
          name: doc,
          doc,
          keys: [{ paste }],
          tc: true,
          expect: {},
          others: 'bo',
        });
        const theirs = (file: string) =>
          JSON.stringify(
            parse(file)
              .marks.filter((m) => m.entry.by === 'bo')
              .map((m) => m.id),
          );
        expect(theirs(on.file), 'Bo’s marks as they were').toBe(theirs(on.start));
        if (on.refusals.length > 0) expect(on.file).toBe(on.start);
        else checkInvariants(on);
      });
    }
  }
});

// Bo's change in the block after the list: the replacement is the list's last item with the blank
// lines, which leaves that block as it was, his change in it his (#2319's review, critical 1).
describe("items pasted a blank line below a list, another person's change in the block after", () => {
  for (const doc of [
    '- one⏎- two⏎⏎‸⏎⏎para <ins>bo</ins> after⏎',
    '- one⏎- two⏎⏎‸⏎⏎# Head <ins>bo</ins>⏎',
    '- one⏎- two⏎⏎‸⏎⏎para <del bo> after⏎',
    '1. one⏎2. two⏎⏎‸⏎⏎para <ins>bo</ins> after⏎',
  ]) {
    const paste = doc.startsWith('1.') ? '3. pqa\n4. pqb' : '- pqa\n- pqb';
    it(`${doc} ← ${JSON.stringify(paste)}`, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: [{ paste }],
        tc: true,
        expect: {},
        others: 'bo',
      });
      const theirs = (file: string) =>
        JSON.stringify(
          parse(file)
            .marks.filter((m) => m.entry.by === 'bo')
            .map(
              (m) =>
                `${m.id} ${m.kind} ${m.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
            ),
        );
      expect(on.refusals).toEqual([]);
      expect(theirs(on.file), 'Bo’s marks as they were').toBe(theirs(on.start));
      expect(on.file, 'the last item replaced, not the list').toMatch(
        /<!--sub [a-z0-9]{4} two\\n\\n-->/,
      );
      checkInvariants(on);
    });
  }
});

// Bo's change in the block after the items, in a quote: the quote's own replacement would fold it
// into its old text (#2329). His change is in the edit's way: the editor asks, and his mark stays.
describe('items pasted below a list in a quote, Bo’s change in the quote’s next block (#2329)', () => {
  const bos = (file: string) =>
    parse(file)
      .marks.filter((mark) => mark.entry.by === 'bo')
      .map(
        (mark) =>
          `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
      );
  for (const doc of [
    '> * item 0 words⏎> * item 1 words⏎> * item 2 words⏎> * item 3 words⏎>⏎> ‸⏎>⏎> para <del bo> after⏎',
    '> - one⏎> - two⏎>⏎> ‸⏎>⏎> para <ins>bo</ins> after⏎',
  ]) {
    it(`${doc} ← items`, () => {
      const paste = doc.includes('* item') ? '* pq0\n> * pq1\n> * pq2' : '- pqa\n- pqb';
      const on = runScript({
        name: doc,
        doc,
        keys: [{ paste }],
        tc: true,
        expect: {},
        others: 'bo',
      });
      expect(bos(on.file), 'Bo’s marks as they were').toEqual(bos(on.start));
    });
  }
});

// Items of another marker pasted below a list in a quote or a callout, Bo's insertion in the
// paragraph after (#2329, #2319's last look): the quote's replacement would fold his insertion, and
// the fine write's refusal didn't name why. They are Ada's insertion at the end of the list's last
// line, his mark outside it, kept where every order of deciding his and hers reads alike.
describe('items of another marker pasted below a list in a quote, Bo’s insertion after (#2329)', () => {
  const bos = (file: string) =>
    parse(file)
      .marks.filter((mark) => mark.entry.by === 'bo')
      .map(
        (mark) =>
          `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
      );
  for (const head of ['', '> [!NOTE]⏎']) {
    for (const eol of ['LF', 'CRLF']) {
      const doc = `${head}> - one⏎> - two⏎>⏎> ‸⏎>⏎> para <ins>bo</ins> after⏎`;
      it(`${doc} ← "* pqa⏎* pqb" (${eol})`, () => {
        const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
        const on = runScript({
          name: doc,
          doc: crlf(doc),
          keys: [{ paste: crlf('* pqa⏎* pqb').replaceAll('⏎', '\n') }],
          tc: true,
          expect: {},
          others: 'bo',
          skip: {
            'empty-paragraph': 'the empty quote line the caret stood in, kept under the items',
          },
        });
        expect(on.refusals, 'written, not refused or asked').toEqual([]);
        expect(bos(on.file), 'Bo’s marks as they were').toEqual(bos(on.start));
        expect(on.file).not.toContain('<!--sub ');
        expect(on.file).toMatch(/> - two<!--ins [a-z0-9]{4}-->/);
        checkInvariants(on);
      });
    }
  }
});

// Bo's insertion in the list, and items or blocks pasted on the blank line below it that the
// items-below rule doesn't take (another marker, a paragraph in the item, a line break at the end):
// the replacement of the list and the paragraph after it would hold his insertion in its old text
// (#2320). They are an insertion of Ada's after the list's last item, his mark outside it: the file
// reads as its newest view, in every order of deciding his change and hers. The empty paragraph the
// caret stood in stays, under the items: no insertion can take its blank lines.
describe('blocks pasted below a list that holds Bo’s insertion (#2320)', () => {
  const bos = (file: string) =>
    parse(file)
      .marks.filter((mark) => mark.entry.by === 'bo')
      .map(
        (mark) =>
          `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
      );
  for (const doc of [
    '- one <ins>other</ins>⏎- two⏎⏎‸⏎⏎para⏎',
    '- one <ins>other</ins>⏎- two⏎⏎‸⏎⏎- three⏎',
  ]) {
    for (const paste of ['* pqa\n* pqb', '- pqa\n\n  pqd', '- pqa\n- pqb\n']) {
      it(`${doc} ← ${JSON.stringify(paste)}`, () => {
        const on = runScript({
          name: doc,
          doc,
          keys: [{ paste }],
          tc: true,
          expect: {},
          others: 'bo',
          skip: {
            'empty-paragraph': 'the empty paragraph the caret stood in, kept under the items',
          },
        });
        expect(bos(on.file), 'Bo’s marks as they were').toEqual(bos(on.start));
        expect(on.refusals, 'written, not asked').toEqual([]);
        // Ada's one insertion, after the list's last item, and nothing of the file replaced.
        expect(on.file).not.toContain('<!--sub ');
        expect(on.file).toContain('- two<!--ins ');
        checkInvariants(on);
      });
    }
  }
});

// Items pasted on the empty line right under a block whose last line ends in Bo's deletion: the
// replacement of the block and the one after would fold his deletion in. They are an insertion of
// Ada's after the block's last line, his deletion outside it (#2320's review). The empty line the
// caret stood in stays under the items.
describe('items pasted right under a block that ends in Bo’s deletion (#2320)', () => {
  const bos = (file: string) =>
    parse(file)
      .marks.filter((mark) => mark.entry.by === 'bo')
      .map(
        (mark) =>
          `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
      );
  for (const doc of [
    '- o ne⏎- t wo<del xx>⏎‸⏎⏎en d⏎',
    '* o ne⏎* t wo<del xx>⏎‸⏎⏎en d⏎',
    '1. o ne⏎2. t wo<del xx>⏎‸⏎⏎en d⏎',
    'o ne t wo<del xx>⏎‸⏎⏎en d⏎',
  ]) {
    it(doc, () => {
      const on = runScript({
        name: doc,
        doc,
        keys: [{ paste: '* pqa\n* pqb' }],
        tc: true,
        expect: {},
        others: 'bo',
        skip: {
          'stray-blank-line': 'the empty line the caret stood in, kept under the items',
        },
      });
      expect(bos(on.file), 'Bo’s marks as they were').toEqual(bos(on.start));
      expect(on.refusals, 'written, not asked').toEqual([]);
      expect(on.file).not.toContain('<!--sub ');
      expect(on.file).toMatch(/wo<!--del \w+ xx--><!--ins /);
      checkInvariants(on);
    });
  }
});

// Lines that don't join the list above (another kind of marker, a quote, numbers below bullets) read
// apart from it, and the insertion is written as typed, as at the Epic; the editor's paste and the
// format library (agents, the command line) write the same file for the same edit (#2319's review,
// round 2).
describe('lines below a list that don’t join it: the insertion as typed, the editor and the library alike', () => {
  /** The file's body, with its ids numbered in order of first appearance. */
  const normal = (file: string) => {
    const ids = new Map<string, string>();
    return file
      .split('\n<!-- redlines')[0]!
      .replace(/\b[b-z][b-z2-9]{3}\b(?=(?:-->| |:))/g, (id) => {
        if (!ids.has(id)) ids.set(id, `id${ids.size}`);
        return ids.get(id)!;
      });
  };
  for (const [doc, paste] of [
    ['- one⏎- two⏎⏎‸⏎⏎para after⏎', '1. pqa\n2. pqb'],
    ['- one⏎- two⏎⏎‸⏎⏎para after⏎', '3. pqa\n4. pqb'],
    ['* one⏎* two⏎⏎‸⏎⏎para after⏎', '- pqa\n- pqb'],
    ['- one⏎- two⏎⏎‸⏎', '> - pqa\n> - pqb'],
    // A blank line out of the quote ends it: the quote pasted below starts another.
    ['> - one⏎> - two⏎⏎‸⏎', '> - pqa\n> - pqb'],
  ] as const) {
    it(`${doc} ← ${JSON.stringify(paste)}`, () => {
      const on = runScript({ name: doc, doc, keys: [{ paste }], tc: true, expect: {} });
      expect(on.refusals).toEqual([]);
      const at = on.start.indexOf('\n\n\n') + 2;
      const library = applyChanges(
        on.start,
        trackedEdits(on.start, [{ from: at, to: at, insert: paste }], {
          author: { handle: 'ada', name: 'Ada' },
          time: '2026-11-01T10:00Z',
        }).changes,
      );
      expect(library, 'no replacement').not.toContain('<!--sub ');
      expect(normal(library), 'the editor’s bytes').toBe(normal(on.file));
    });
  }
});

// One item put on the empty line a blank line below a list (#2434), pasted, typed, or typed and
// followed by Return and another: written as Ada's insertion after the list's last item, as Return
// twice and the item write it, so that every reader reads one list, never the insertion's opener
// alone on its line between the list and the item. The empty line the caret stood in stays under
// the item: no insertion can take its blank lines.
describe('one item put a blank line below a list (#2434)', () => {
  const docs = [
    ['a list', '- one⏎- two⏎⏎‸⏎⏎para⏎', '- two'],
    ['a list at the end', '- one⏎- two⏎⏎‸⏎', '- two'],
    ['a list in a quote', '> - one⏎> - two⏎>⏎> ‸⏎>⏎> para⏎', '> - two'],
    ['a list in a callout', '> [!NOTE]⏎> - one⏎> - two⏎>⏎> ‸⏎', '> - two'],
  ] as const;
  const steps: [string, Step[]][] = [
    ['pasted', [{ paste: '- pqa' }]],
    ['typed', [{ type: '- ' }, { type: 'pqa' }]],
    ['typed, Return and another', [{ type: '- ' }, { type: 'pqa' }, 'Enter', { type: 'pqb' }]],
  ];
  for (const [where, doc, last] of docs) {
    for (const [how, keys] of steps) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${where}: ${how} (${eol})`, () => {
          const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
          const on = runScript({
            name: doc,
            doc: crlf(doc),
            keys,
            tc: true,
            expect: {},
            // At the end of the file no blank line follows the item to hold it.
            skip:
              where === 'a list at the end'
                ? {}
                : { 'empty-paragraph': 'the empty line the caret stood in, kept under the item' },
          });
          expect(on.refusals, 'written, not refused or asked').toEqual([]);
          // One list in the newest view: the item a blank line under the list's last.
          const view = newestView(on.file).text.replaceAll('\r', '');
          const quote = last.startsWith('>') ? '> ' : '';
          expect(view).toContain(`${last}\n${quote.trim()}\n${quote}- pqa`);
          checkInvariants(on);
        });
      }
    }
  }
});
