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
