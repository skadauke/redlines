// A comment in the old text of a replacement whose new text starts with a line that holds only a
// split (walk seed 563, #1321): Return over the `[` of a quote's first line, with another person's
// comment in the quote, is a replacement of the quote, and typing on the empty line below writes the
// split on a line of its own at the new text's start. Accepting the replacement made the comment a
// point comment in place of its opener, alone on the first line, and accepting the split then
// emptied the line under it, which the newest view read otherwise: refused in every state. The point
// comment stands before the first line of text instead, as an opener of a block's first character.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { bodyOf, exactly, expectEveryOrderAlike } from './test-helpers.ts';
import { newestView, originalView } from './views.ts';

const LEDGER = `

<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
  bo: {name: Bo Chen}
marks:
  zbb9: {by: ada, at: 2026-11-01T10:00Z}
  zdb9: {by: ada, at: 2026-11-01T10:00Z}
comments:
  xtt5:
    by: bo
    at: 2026-10-13T22:40Z
    text: |-
      A note.
-->
`;

const QUOTE = [
  'Intro.',
  '',
  '> <!--sub zbb9 [!info]\\n> gamma <!-\\-cmt xtt5-\\->-->',
  '>',
  '> <!--split zdb9-->',
  '>',
  '> x!info]',
  '> gamma <!--/zbb9-->',
  '',
  'Last.',
].join('\n');

describe('a point comment of an accepted replacement whose new text starts with a split (#1321)', () => {
  for (const crlf of [false, true]) {
    const file = (QUOTE + LEDGER).replace(/\n/g, crlf ? '\r\n' : '\n');
    it(`stands before the first line of text${crlf ? ', CRLF' : ''}`, () => {
      expect(parse(file).warnings).toEqual([]);
      const accepted = applyChanges(file, accept(file, 'zbb9'));
      const eol = crlf ? '\r\n' : '\n';
      expect(bodyOf(accepted)).toContain(
        ['Intro.', '', '> <!--split zdb9-->', '>', '> <!--cmt xtt5-->', '> x!info]'].join(eol),
      );
      // The split can be decided then, and accepting everything gives the newest view.
      const all = applyChanges(file, acceptAll(file));
      expect(newestView(all).text).toBe(newestView(file).text);
      expect(parse(all).marks.map((mark) => mark.id)).toEqual(['xtt5']);
      expect(originalView(applyChanges(file, rejectAll(file))).text).toBe(originalView(file).text);
      expectEveryOrderRead('seed 563', file);
      expectEveryOrderAlike('seed 563', file, exactly);
      // Once the replacement is accepted, the split is decided either way (it was refused in every
      // state before).
      for (const decide of [accept, reject]) {
        const next = applyChanges(accepted, decide(accepted, 'zdb9'));
        expect(parse(next).warnings).toEqual([]);
      }
    }, 60_000);
  }
});
