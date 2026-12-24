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
import { checkInvariants, runScript } from './script.ts';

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
          ...(doc.includes('<ins>') ? { skip: { render: '#2320' } } : {}),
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
