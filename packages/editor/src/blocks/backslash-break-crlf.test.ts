// @vitest-environment happy-dom
// A letter typed after a hard break's backslash, another person's insertion in the next line, in a
// file with CRLF line breaks (#2456): written as with LF, no carriage return torn from its line
// feed, and the suite's invariants hold.
import { expect, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

for (const eol of ['⏎', '\r⏎']) {
  it(`Prev.⏎⏎One\\‸⏎t<ins>w</ins>o. ← x (${eol === '⏎' ? 'LF' : 'CRLF'})`, () => {
    const doc = `Prev.${eol}${eol}One\\‸${eol}t<ins>w</ins>o.${eol}`;
    const result = runScript({
      name: doc,
      doc,
      keys: [{ type: 'x' }],
      tc: true,
      others: 'bo',
      expect: {},
    });
    expect(result.refusals).toEqual([]);
    if (eol !== '⏎') expect(result.file).not.toMatch(/\r(?!\n)/);
    checkInvariants(result);
  });
}
