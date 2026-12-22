// @vitest-environment happy-dom
// One pasted item with a second paragraph (`- pqa⏎⏎  pqd`), pasted on a line of its own with
// Track Changes on, was refused ("These changes can't be tracked together.") where it lands with
// Track Changes off and where two such items land (#2191): the break after the item's first line
// was measured as the break of a line with no list marker, so the item's indentation on the line
// after it, which the file reads as the break's, was left out of the split. With it on, the paste
// lands, reads as it does with it off, and rejecting it gives the file back.
import { describe, expect, it } from 'vitest';
import { acceptAll, applyChanges, rejectAll } from '@redlines/format';
import { checkInvariants, notation, runScript } from './script.ts';

const docs = [
  // The empty last line under a list, as the lane of #2141 and #2149 found it.
  '- one⏎- two⏎‸',
  '- one⏎- two⏎‸⏎',
  // A blank line below the list: the insertion's opener between the list and the new item makes
  // two lists for another reader, as for any list pasted there (#2215).
  '- one⏎- two⏎⏎‸⏎⏎para⏎',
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
              ...(doc.includes('two⏎⏎‸') && paste.startsWith('-')
                ? { skip: { render: 'the opener between the list and the item (#2215)' } }
                : {}),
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
