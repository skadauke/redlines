// @vitest-environment happy-dom
// What followed a pasted list goes after the list as planned (`planRest`); where that step isn't
// made, it falls back to text after the last pasted item's line (#2123). That line is found from
// where the items were written, not from the caret, which the tracked layer can leave on another
// line: with Track Changes on and off the text lands in the same place.
import { describe, expect, it, vi } from 'vitest';
import { newestView } from '@redlines/format';
import { notation, runScript } from './script.ts';

// The planned step not made: the fallback runs.
vi.mock('./paste.ts', async (original) => ({
  ...(await original<typeof import('./paste.ts')>()),
  planRest: () => null,
}));

const text = (notated: string) => notated.replaceAll('⏎', '\n');

describe('the rest of a list paste, falling back to text (#2123)', () => {
  for (const row of [
    { doc: '- one⏎- ‸two⏎', newest: '- one⏎- pqa⏎- pqb⏎⏎pqc⏎- two⏎' },
    { doc: '- one⏎- ‸⏎- three⏎', newest: '- one⏎- pqa⏎- pqb⏎⏎pqc⏎- three⏎' },
    { doc: '- one⏎- two‸⏎', newest: '- one⏎- two⏎- pqa⏎- pqb⏎⏎pqc⏎' },
    { doc: '- one⏎- t‸wo⏎- three⏎', newest: null },
    { doc: '- one⏎- ‸two⏎', newest: '- one⏎- pqa⏎- pqb⏎⏎pqc⏎- two⏎', crlf: true },
    { doc: '> - one⏎> - ‸two⏎', newest: null },
    { doc: '- one⏎- ‸two⏎', paste: '- pqa⏎  - pqb⏎⏎pqc', newest: null },
  ]) {
    it(`lands after the last pasted item with Track Changes on and off: ${row.doc}${row.crlf ? ' (CRLF)' : ''}`, () => {
      const read = (tc: boolean) => {
        const doc = row.crlf ? row.doc.replaceAll('⏎', '\r⏎') : row.doc;
        const result = runScript({
          name: row.doc,
          doc,
          keys: [{ paste: text(row.paste ?? '- pqa⏎- pqb⏎⏎pqc') }],
          tc,
          expect: {},
        });
        return notation(newestView(result.file).text.replace(/\r\n/g, '\n'));
      };
      const off = read(false);
      expect(read(true), 'Track Changes on reads as off').toBe(off);
      // The text comes right under the last pasted item.
      expect(off).toMatch(/- pqb⏎>?⏎(?:> )?pqc⏎/);
      if (row.newest) expect(off).toBe(row.newest);
    });
  }
});
