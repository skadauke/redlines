// @vitest-environment happy-dom
// One pasted item with a second paragraph (`- pqa⏎⏎  pqd`), pasted on a line of its own with
// Track Changes on, was refused ("These changes can't be tracked together.") where it lands with
// Track Changes off and where two such items land (#2191): the break after the item's first line
// was measured as the break of a line with no list marker, so the item's indentation on the line
// after it, which the file reads as the break's, was left out of the split. With it on, the paste
// lands, reads as it does with it off, and rejecting it gives the file back.
import { describe, expect, it } from 'vitest';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  type MarkRange,
} from '@redlines/format';
import { checkInvariants, notation, runScript } from './script.ts';

const docs = [
  // The empty last line under a list, as the lane of #2141 and #2149 found it.
  '- one⏎- two⏎‸',
  '- one⏎- two⏎‸⏎',
  // A blank line between paragraphs.
  'para⏎⏎‸⏎⏎end⏎',
  // In a quote.
  '> para⏎>⏎> ‸⏎>⏎> end⏎',
];
const pastes = ['- pqa⏎⏎  pqd', '- pqa⏎⏎  pqd⏎⏎pqe', '1. pqa⏎⏎   pqd', '- [ ] pqa⏎⏎  pqd'];

const plain = (file: string) => notation(file.replace(/\r\n/g, '\n'));

describe('one pasted item with a second paragraph, Track Changes on (#2191)', () => {
  for (const doc of docs) {
    for (const paste of pastes) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${doc} ← ${paste} (${eol})`, () => {
          const at = eol === 'CRLF' ? doc.replaceAll('⏎', '\r⏎') : doc;
          const run = (tc: boolean) =>
            runScript({
              name: doc,
              doc: at,
              keys: [{ paste: paste.replaceAll('⏎', '\n') }],
              tc,
              expect: {},
            });
          const off = run(false);
          const on = run(true);
          expect(on.refusals, 'no refusal').toEqual([]);
          expect(plain(on.file), 'the paste is written').not.toBe(plain(on.start));
          expect(plain(applyChanges(on.file, acceptAll(on.file))), 'accepted, as off').toBe(
            plain(off.file),
          );
          expect(plain(applyChanges(on.file, rejectAll(on.file))), 'rejected, the file').toBe(
            plain(on.start),
          );
          checkInvariants(on);
        });
      }
    }
  }
});

// Where the insertion's markers would make the file read otherwise than its newest view, the paste
// is refused with Track Changes on, as before: a blank line of a longer run left stray; the items in
// front of text on their line, or of an item's later lines. (A blank line below a list, where the
// opener alone on its line would part the items from the list, is the list's replacement now,
// `paste-below-list.test.ts`, #2215.)
const refusedDocs = ['- one⏎- two⏎⏎‸para⏎', 'para⏎‸⏎⏎⏎end⏎', 'para⏎⏎⏎‸⏎end⏎', '- a⏎‸⏎  para⏎⏎b⏎'];

describe('one pasted item with a second paragraph where its markers would read otherwise: refused, as before', () => {
  for (const doc of refusedDocs) {
    for (const paste of ['- pqa⏎⏎  pqd', '- [ ] pqa⏎⏎  pqd']) {
      it(`${doc} ← ${paste}`, () => {
        const run = (tc: boolean) =>
          runScript({
            name: doc,
            doc,
            keys: [{ paste: paste.replaceAll('⏎', '\n') }],
            tc,
            expect: {},
          });
        expect(plain(run(false).file), 'written with Track Changes off').not.toBe(
          plain(run(false).start),
        );
        const on = run(true);
        expect(on.refusals.length, 'refused').toBeGreaterThan(0);
        expect(plain(on.file), 'the file as it was').toBe(plain(on.start));
      });
    }
  }
});

// Indented lines pasted on an empty line beside another person's pending change: white space alone
// starts no container, so the break after the first line is the line's as before, and the other
// person's change stays apart, never folded into a replacement of the author's (#2225's review).
const besideDocs = [
  // The review's case: Bo's insertion in the paragraph above.
  'pa <ins>bo</ins> ra⏎⏎‸⏎⏎end⏎',
  // Bo's deletion and replacement above, his insertion below.
  'pa<del ra> ra⏎⏎‸⏎⏎end⏎',
  'pa <sub old>new</sub> ra⏎⏎‸⏎⏎end⏎',
  'para⏎⏎‸⏎⏎end <ins>bo</ins>⏎',
  // In and under his list item, and in his quote.
  '- one <ins>bo</ins>⏎⏎‸⏎⏎end⏎',
  '> pa <ins>bo</ins>⏎⏎‸⏎⏎end⏎',
];
const indented = ['    pqc⏎    pqd', '    pqc⏎⏎    pqd'];
/**
 * Lines indented by a tab or by one to three spaces: refused on an empty line, and beside another
 * person's change written as a replacement that holds theirs, before #2191 as after it (a line of
 * its own to fix, #2191's review). Held to that, so that a fix shows here.
 */
const known = ['\tpqc⏎\tpqd', '\tpqc⏎⏎\tpqd', ' pqc⏎ pqd', '  pqc⏎  pqd', '   pqc⏎⏎   pqd'];
/**
 * Of those, the ones now written (#2320): an insertion of Ada's at the end of the item's line, after
 * Bo's insertion and outside it, kept because every order of deciding his and hers reads alike. The
 * empty paragraph the caret stood in stays under the lines.
 */
const fixed = new Set(['- one <ins>bo</ins>⏎⏎‸⏎⏎end⏎ ←   pqc⏎  pqd']);

describe('indented lines pasted beside another person’s change, Track Changes on (#2191)', () => {
  for (const doc of besideDocs) {
    for (const paste of [...indented, ...known]) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${doc} ← ${JSON.stringify(paste)} (${eol})`, () => {
          const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
          const on = runScript({
            name: doc,
            doc: crlf(doc),
            keys: [{ paste: crlf(paste).replaceAll('⏎', '\n') }],
            tc: true,
            others: 'bo',
            expect: {},
            ...(fixed.has(`${doc} ← ${paste}`)
              ? { skip: { 'empty-paragraph': 'the line the caret stood in, kept under the lines' } }
              : {}),
          });
          const theirs = (file: string) =>
            parse(file)
              .marks.filter((m) => m.entry.by === 'bo')
              .map((m) => `${m.id} ${m.kind}`);
          if (fixed.has(`${doc} ← ${paste}`)) {
            expect(on.refusals, 'written').toEqual([]);
            expect(theirs(on.file), 'his change, never folded').toEqual(theirs(on.start));
            expect(on.file).not.toContain('<!--sub ');
            checkInvariants(on);
            return;
          }
          if (known.includes(paste)) {
            const kept =
              on.refusals.length === 0 && theirs(on.file).join() === theirs(on.start).join();
            expect(kept, 'still refused or folded (a line of its own)').toBe(false);
            return;
          }
          expect(on.refusals, 'no refusal').toEqual([]);
          expect(theirs(on.file), 'the other person’s change, never folded').toEqual(
            theirs(on.start),
          );
          const mine = (m: MarkRange) => m.entry.by !== 'bo';
          const text = (file: string) => newestView(file).text.replace(/\r\n/g, '\n');
          expect(text(applyChanges(on.file, rejectAll(on.file, mine))), 'mine rejected').toBe(
            text(on.start),
          );
        });
      }
    }
  }
});

// The same lines on an empty line between paragraphs and under a list: written, as before.
describe('indented lines pasted on an empty line, Track Changes on (#2191)', () => {
  for (const doc of ['para⏎⏎‸⏎⏎end⏎', '- one⏎- two⏎⏎‸⏎⏎para⏎']) {
    for (const paste of indented) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${doc} ← ${JSON.stringify(paste)} (${eol})`, () => {
          const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
          const on = runScript({
            name: doc,
            doc: crlf(doc),
            keys: [{ paste: crlf(paste).replaceAll('⏎', '\n') }],
            tc: true,
            expect: {},
          });
          expect(on.refusals, 'no refusal').toEqual([]);
          expect(plain(on.file), 'the paste is written').not.toBe(plain(on.start));
          expect(plain(applyChanges(on.file, rejectAll(on.file))), 'rejected, the file').toBe(
            plain(on.start),
          );
        });
      }
    }
  }
});
