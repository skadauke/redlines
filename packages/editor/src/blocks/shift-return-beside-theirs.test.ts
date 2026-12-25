// @vitest-environment happy-dom
// Shift-Return right next to a hard break, with Track Changes on and another person's mark in the
// paragraph (#2478): the old break and the next line's first letter are replaced, the new break in
// the replacement's new text, and their mark stays outside it, theirs as it was. No question is
// asked where that write reads as the keys do with Track Changes off.
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { accept, applyChanges, newestView, originalView, parse, reject } from '@redlines/format';
import { expectSound } from '../../../format/src/oracle.ts';
import { problemsOf } from '../../../format/src/test-helpers.ts';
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

// I3 of #2510's second review: the new break where Track Changes off puts it, after the break the
// caret is at, and the caret after it: a letter typed next reads as it does off.
describe('a third Shift-Return beside a run of breaks, then a letter: as with Track Changes off', () => {
  for (const doc of [
    'Prev.⏎⏎One‸\\⏎\\⏎t<ins>w</ins>o.⏎',
    'Prev.⏎⏎One\\‸⏎\\⏎t<ins>w</ins>o.⏎',
    'Prev.⏎⏎One\\⏎‸\\⏎t<ins>w</ins>o.⏎',
    'Prev.⏎⏎One\\⏎\\⏎‸t<ins>w</ins>o.⏎',
    '- One‸\\⏎  \\⏎  t<ins>w</ins>o.⏎',
    '> One‸\\⏎> \\⏎> t<ins>w</ins>o.⏎',
    'One‸\\⏎\\⏎t<ins>w</ins>o.',
  ]) {
    for (const crlf of [false, true]) {
      it(`${doc}${crlf ? ' (CRLF)' : ''}`, () => {
        const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
        const run = (tc: boolean) =>
          runScript({
            name: start,
            doc: start,
            keys: ['Shift-Enter', { type: 'x' }],
            tc,
            others: 'bo',
            expect: {},
          });
        const off = run(false);
        const on = run(true);
        expect(newestView(on.file).text.replaceAll('\r\n', '\n')).toBe(
          newestView(off.file).text.replaceAll('\r\n', '\n'),
        );
        if (on.refusals.length === 0) {
          expect(
            parse(on.file)
              .marks.filter(isBo)
              .map((mark) => mark.kind),
          ).toEqual(['ins']);
          checkInvariants(on);
        }
      });
    }
  }
});

// C1 of #2510's second review: Shift-Return in front of a break of two spaces before another block
// (a quote, a heading, an item): no narrow write across the block's end. Each of Ada's new marks,
// decided alone, leaves every line one of the start's or the key's.
describe('Shift-Return in front of a two-space break before another block: no write across it', () => {
  const lines = (text: string) =>
    text.slice(0, text.indexOf('<!-- redlines')).replaceAll('\r\n', '\n').trimEnd().split('\n');
  for (const doc of [
    'Prev <ins>b</ins>‸  ⏎> q⏎',
    'Prev <ins>b</ins>‸  ⏎# Head⏎',
    'Prev <ins>b</ins>‸  ⏎- item⏎',
  ]) {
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
        const on = run(true);
        if (on.refusals.length > 0) {
          expect(on.file).toBe(on.start);
          return;
        }
        const off = run(false);
        expect(read(newestView(on.file).text)).toBe(read(newestView(off.file).text));
        // The next block is out of the change, as it was. (The paragraph's replacement still holds
        // Bo's insertion here, as at the Epic: #2538.)
        expect(lines(on.file).at(-1)).toBe(lines(on.start).at(-1));
        const known = new Set([
          ...lines(newestView(on.start).text),
          ...lines(originalView(on.start).text),
          ...lines(newestView(on.file).text),
        ]);
        for (const mark of parse(on.file).marks.filter((m) => m.entry.by !== 'bo')) {
          for (const decide of [accept, reject]) {
            const after = applyChanges(on.file, decide(on.file, mark.id));
            for (const line of [
              ...lines(newestView(after).text),
              ...lines(originalView(after).text),
            ]) {
              expect(known.has(line), `${decide.name} ${mark.id}: ${JSON.stringify(line)}`).toBe(
                true,
              );
            }
          }
        }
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

// #2583 (m1′ of #2510's third review): in a setext heading, or in a paragraph whose next line is a
// table's header row, the line break's replacement would take Bo's insertion on the next line into
// its old text, and no narrower write reads alike there: the key asks first, as beside a hard break
// in a paragraph (#2432), and the file stays as it was. A letter typed after it goes in as typed.
describe('Return in a setext heading, or Shift-Return before a table row, beside theirs: asked (#2583)', () => {
  const rows: readonly (readonly [string, readonly Step[]])[] = [
    ['Prev.⏎⏎One\\‸⏎t<ins>w</ins>o.⏎==⏎⏎Next.⏎', ['Enter']],
    ['Prev.⏎⏎One\\‸⏎t<ins>w</ins>o.⏎--⏎⏎Next.⏎', ['Enter']],
    ['Prev.⏎⏎One\\‸⏎t<ins>w</ins>o.⏎==⏎⏎Next.⏎', ['Enter', { type: 'x' }]],
    ['Prev.⏎⏎One‸  ⏎t<ins>w</ins>o | b⏎- | -⏎⏎Next.⏎', ['Shift-Enter']],
    ['Prev.⏎⏎One‸  ⏎t<ins>w</ins>o | b⏎| - | - |⏎⏎Next.⏎', ['Shift-Enter']],
    ['Prev.⏎⏎One‸  ⏎t<ins>w</ins>o | b⏎- | -⏎⏎Next.⏎', ['Shift-Enter', { type: 'x' }]],
    // Bo's marks far from the key too, a block before and a block after (#2598).
    ['P<ins>re</ins>v.⏎⏎One\\‸⏎t<ins>w</ins>o.⏎==⏎⏎N<ins>ex</ins>t.⏎', ['Enter', { type: 'x' }]],
    [
      'P<ins>re</ins>v.⏎⏎One‸  ⏎t<ins>w</ins>o | b⏎- | -⏎⏎N<ins>ex</ins>t.⏎',
      ['Shift-Enter', { type: 'x' }],
    ],
  ];
  for (const [doc, keys] of rows) {
    for (const crlf of [false, true]) {
      it(`${doc}, ${JSON.stringify(keys)}${crlf ? ' (CRLF)' : ''}`, () => {
        const start = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
        const first = runScript({
          name: start,
          doc: start,
          keys: [keys[0]!],
          tc: true,
          others: 'bo',
          expect: {},
        });
        expect(first.refusals.length).toBe(1);
        expect(first.file).toBe(first.start);
        const on = runScript({
          name: start,
          doc: start,
          keys: [...keys],
          tc: true,
          others: 'bo',
          expect: {},
        });
        // Bo's insertion is live, and his; nothing is folded into a payload.
        expect(parse(on.file).marks.filter(isBo).length).toBe(doc.split('<ins>').length - 1);
        // No ledger entry of his is dropped (#2598): no new problem in the file.
        const before = new Set(problemsOf(parse(on.start)));
        expect(problemsOf(parse(on.file)).filter((p) => !before.has(p))).toEqual([]);
        expect(on.file).not.toMatch(/<!-\\-/);
        expectSound(start, on.file);
      });
    }
  }
});
