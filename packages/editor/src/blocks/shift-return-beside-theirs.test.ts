// @vitest-environment happy-dom
// Shift-Return right next to a hard break, with Track Changes on and another person's mark in the
// paragraph (#2478): the old break and the next line's first letter are replaced, the new break in
// the replacement's new text, and their mark stays outside it, theirs as it was. No question is
// asked where that write reads as the keys do with Track Changes off.
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { newestView, parse } from '@redlines/format';
import { checkInvariants, runScript, type Step } from './script.ts';

const read = (text: string) => micromark(text.replace(/\r\n/g, '\n'));
const isBo = (mark: { entry: { by?: string } }) => mark.entry.by === 'bo';

describe('Shift-Return beside a hard break, another person’s mark in the paragraph (#2478)', () => {
  const docs = [
    'Prev.⏎⏎One‸\\⏎t<ins>w</ins>o.⏎⏎Next.⏎',
    'Prev.⏎⏎One\\⏎‸t<ins>w</ins>o.⏎⏎Next.⏎',
    'Prev.⏎⏎One‸\\⏎t<del w>o.⏎⏎Next.⏎',
    'Prev.⏎⏎One‸\\⏎two <ins>w</ins>ord.⏎⏎Next.⏎',
    '- One‸\\⏎  t<ins>w</ins>o.⏎- Next⏎',
    '> One‸\\⏎> t<ins>w</ins>o.⏎',
    '> - One‸\\⏎>   t<ins>w</ins>o.⏎',
    // The break of two spaces: written again as a backslash, as a second break must be.
    'Prev.⏎⏎One‸  ⏎t<ins>w</ins>o.⏎⏎Next.⏎',
  ];
  const keys: [string, Step[]][] = [
    ['Shift-Return', ['Shift-Enter']],
    ['Shift-Return and a letter', ['Shift-Enter', { type: 'x' }]],
    ['Shift-Return twice and a letter', ['Shift-Enter', 'Shift-Enter', { type: 'x' }]],
  ];
  for (const doc of docs) {
    for (const crlf of [false, true]) {
      for (const [name, steps] of keys) {
        it(`${doc}${crlf ? ' (CRLF)' : ''}: ${name}`, () => {
          const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
          const run = (tc: boolean) =>
            runScript({ name: start, doc: start, keys: steps, tc, others: 'bo', expect: {} });
          const off = run(false);
          const on = run(true);
          expect(on.refusals).toEqual([]);
          // Bo's mark is his as it was, in no change of Ada's.
          const bos = (file: string) => parse(file).marks.filter(isBo);
          expect(bos(on.file).map((mark) => mark.kind)).toEqual(bos(on.start).map((m) => m.kind));
          expect(on.file).not.toMatch(/<!-\\-/);
          expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
          checkInvariants(on);
        });
      }
    }
  }
});

// Where the next line starts with an emphasis delimiter, the letter after it can't be taken alone
// (#2432's guard): the question is asked, as before.
describe('Shift-Return beside a hard break, the next line starting with emphasis (#2478)', () => {
  it('asks', () => {
    const doc = 'Prev.⏎⏎One‸\\⏎*t*<ins>w</ins>o.⏎⏎Next.⏎';
    const on = runScript({
      name: doc,
      doc,
      keys: ['Shift-Enter'],
      tc: true,
      others: 'bo',
      expect: {},
    });
    expect(on.refusals.length).toBe(1);
    expect(
      parse(on.file)
        .marks.filter(isBo)
        .map((mark) => mark.kind),
    ).toEqual(['ins']);
  });
});

// m1 of #2510's review: beside a run of two breaks (a third Shift-Return), the whole run and the
// letter are replaced, their mark outside. LF and CRLF, the bytes pinned.
describe('a third Shift-Return beside a run of breaks, their mark in the paragraph (#2478)', () => {
  for (const [doc, body] of [
    [
      'Prev.⏎⏎One‸\\⏎\\⏎t<ins>w</ins>o.⏎',
      'Prev.⏎⏎One<!--sub znb9 \\\\\\n\\\\\\nt-->\\⏎\\⏎\\⏎t<!--/znb9--><!--ins zbb9-->w<!--/zbb9-->o.',
    ],
    [
      'Prev.⏎⏎One\\⏎\\⏎‸t<ins>w</ins>o.⏎',
      'Prev.⏎⏎One<!--sub zrb9 \\\\\\n\\\\\\nt-->\\⏎\\⏎\\⏎t<!--/zrb9--><!--ins zbb9-->w<!--/zbb9-->o.',
    ],
    [
      '- One‸\\⏎  \\⏎  t<ins>w</ins>o.⏎',
      '- One<!--sub znb9 \\\\\\n  \\\\\\n  t-->\\⏎  \\⏎  \\⏎  t<!--/znb9--><!--ins zbb9-->w<!--/zbb9-->o.',
    ],
  ] as const) {
    for (const crlf of [false, true]) {
      it(`${doc}${crlf ? ' (CRLF)' : ''}`, () => {
        const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
        const run = (tc: boolean) =>
          runScript({
            name: start,
            doc: start,
            keys: ['Shift-Enter'],
            tc,
            others: 'bo',
            expect: {},
          });
        const off = run(false);
        const on = run(true);
        expect(on.refusals).toEqual([]);
        const nl = crlf ? '\r\n' : '\n';
        expect(on.file.slice(0, on.file.indexOf('<!-- redlines')).trimEnd()).toBe(
          body.replaceAll('⏎', nl),
        );
        expect(
          parse(on.file)
            .marks.filter(isBo)
            .map((mark) => mark.kind),
        ).toEqual(['ins']);
        expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
        checkInvariants(on);
      });
    }
  }
});

// m3 of #2510's review: where the next line's letter is in the text of another person's insertion
// or substitution, the narrow write is not tried (rejecting theirs would take the author's break
// with it): the editor asks, as #2432 has it, and the file stays as it was.
describe('Shift-Return beside a hard break inside their insertion or substitution: asked', () => {
  for (const doc of [
    'Prev.⏎⏎One<ins>X‸\\⏎two</ins>.⏎',
    'Prev.⏎⏎One<ins>X\\⏎‸two</ins>.⏎',
    'Prev.⏎⏎One<sub o>X\\⏎‸two</sub>.⏎',
    'Prev.⏎⏎On<ins>e‸\\⏎t</ins>wo <ins>q</ins>.⏎',
  ]) {
    for (const crlf of [false, true]) {
      it(`${doc}${crlf ? ' (CRLF)' : ''}`, () => {
        const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
        const on = runScript({
          name: start,
          doc: start,
          keys: ['Shift-Enter'],
          tc: true,
          others: 'bo',
          expect: {},
        });
        expect(on.refusals.length).toBe(1);
        expect(on.file).toBe(on.start);
      });
    }
  }
});
