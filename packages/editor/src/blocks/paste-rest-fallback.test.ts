// @vitest-environment happy-dom
// What followed a pasted list goes after the list as planned (`planRest`); where that step isn't
// made, it falls back to text after the last pasted item's line (#2123). With Track Changes on, that
// line is found in what the items' step wrote, not from the caret, which the tracked layer can leave
// on another line, nor by a search of the text, which can find the same text standing above, below
// or beside the paste: with Track Changes on and off the text lands in the same place.
import { describe, expect, it, vi } from 'vitest';
import { acceptAll, applyChanges, newestView } from '@redlines/format';
import { notation, runScript } from './script.ts';

// The planned step not made: the fallback runs.
vi.mock('./paste.ts', async (original) => ({
  ...(await original<typeof import('./paste.ts')>()),
  planRest: () => null,
}));

const text = (notated: string) => notated.replaceAll('⏎', '\n');
const ITEMS = '- pqa⏎- pqb⏎⏎pqc';

interface Row {
  doc: string;
  paste?: string;
  /** The newest view, where it is pinned down (else on and off only agree). */
  newest?: string;
  /** What the text after the list must read as, right under the last pasted item. */
  under?: RegExp;
  /**
   * Track Changes on writes a blank line after a code block where off writes none, before the next
   * item, which Markdown reads the same.
   */
  codeBlank?: boolean;
}

const rows: Row[] = [
  { doc: '- one⏎- ‸two⏎', newest: '- one⏎- pqa⏎- pqb⏎⏎pqc⏎- two⏎' },
  { doc: '- one⏎- ‸⏎- three⏎', newest: '- one⏎- pqa⏎- pqb⏎⏎pqc⏎- three⏎' },
  { doc: '- one⏎- two‸⏎', newest: '- one⏎- two⏎- pqa⏎- pqb⏎⏎pqc⏎' },
  { doc: '- one⏎- t‸wo⏎- three⏎' },
  { doc: '> - one⏎> - ‸two⏎' },
  { doc: '- one⏎- ‸two⏎', paste: '- pqa⏎  - pqb⏎⏎pqc' },
  // The pasted items' text stands in the document too: below, above and beside the caret.
  {
    doc: '‸- one⏎- two⏎- three⏎',
    paste: '- one⏎- two⏎⏎pqc',
    newest: '- one⏎- two⏎⏎pqc⏎- one⏎- two⏎- three⏎',
  },
  {
    doc: '- one⏎- two⏎- ‸⏎- three⏎',
    paste: '- one⏎- two⏎⏎pqc',
    newest: '- one⏎- two⏎- one⏎- two⏎⏎pqc⏎- three⏎',
  },
  {
    doc: '- one⏎- ‸two⏎- two⏎',
    paste: '- pqa⏎- two⏎⏎pqc',
    newest: '- one⏎- pqa⏎- two⏎⏎pqc⏎- two⏎- two⏎',
  },
  { doc: '1. a⏎2. ‸⏎3. a⏎', paste: '1. a⏎2. a⏎⏎pqc', under: /a⏎⏎pqc⏎3\. a⏎$/ },
  { doc: '> - a⏎> - ‸⏎> - a⏎', paste: '- a⏎⏎pqc', under: /> - a⏎> - a⏎⏎pqc⏎> - a⏎$/ },
  // A code block after the items.
  {
    doc: '- one⏎- ‸two⏎',
    paste: '- pqa⏎- pqb⏎⏎```⏎pqc⏎```',
    under: /- pqb⏎⏎```⏎pqc⏎```⏎- two⏎$/,
    codeBlank: true,
  },
];

describe('the rest of a list paste, falling back to text (#2123)', () => {
  for (const row of rows) {
    for (const eol of ['LF', 'CRLF']) {
      it(`lands after the last pasted item with Track Changes on and off: ${row.doc} ${row.paste ?? ITEMS} (${eol})`, () => {
        const doc = eol === 'CRLF' ? row.doc.replaceAll('⏎', '\r⏎') : row.doc;
        const run = (tc: boolean) => {
          const result = runScript({
            name: row.doc,
            doc,
            keys: [{ paste: text(row.paste ?? ITEMS) }],
            tc,
            expect: {},
          });
          const plain = (file: string) => {
            const read = notation(file.replace(/\r\n/g, '\n'));
            return row.codeBlank ? read.replace(/```⏎⏎/g, '```⏎') : read;
          };
          return {
            newest: plain(newestView(result.file).text),
            accepted: tc ? plain(applyChanges(result.file, acceptAll(result.file))) : '',
          };
        };
        const off = run(false).newest;
        const on = run(true);
        expect(on.newest, 'Track Changes on reads as off').toBe(off);
        expect(on.accepted, 'accepting every change gives the file with Track Changes off').toBe(
          off,
        );
        if (row.newest) expect(off).toBe(row.newest);
        else expect(off).toMatch(row.under ?? /- pqb⏎>?⏎(?:> )?pqc⏎/);
      });
    }
  }
});
