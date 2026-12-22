// @vitest-environment happy-dom
// Text of more than one line pasted at a caret in a cell of a table in a quote or a list item, which
// the cells' own paste doesn't reach, is one line, its paragraphs joined by `<br>`, as Markdown
// pasted there is (`place`) and as a paste into a table's cell is (#2191). Pasted as plain text (no
// HTML, Redlines' own copy, or Paste as Plain Text), its line breaks broke the table's row. One row
// per place, with Track Changes off and on: on reads as off once accepted, and rejecting it gives
// the file back.
import { describe, expect, it } from 'vitest';
import { acceptAll, applyChanges, rejectAll } from '@redlines/format';
import { checkInvariants, notation, runScript, type Step } from './script.ts';

interface Row {
  name: string;
  doc: string;
  paste: string;
  /** The file with Track Changes off. */
  off: string;
}

const rows: Row[] = [
  {
    // At the top level the cells' own paste places it; Paste as Plain Text there gave `<br><br>`.
    name: 'two paragraphs into a cell of a table at the top level',
    doc: '| a | b |⏎| - | - |⏎| 1‸1 | 2 |⏎',
    paste: 'x⏎⏎y',
    off: '| a | b |⏎| - | - |⏎| 1x<br>y‸1 | 2 |⏎',
  },
  {
    name: 'two paragraphs into a cell of a table in a quote',
    doc: '> | a | b |⏎> | - | - |⏎> | 1‸1 | 2 |⏎',
    paste: 'x⏎⏎y',
    off: '> | a | b |⏎> | - | - |⏎> | 1x<br>y‸1 | 2 |⏎',
  },
  {
    name: 'two paragraphs into a cell of a table in an item',
    doc: '- | a | b |⏎  | - | - |⏎  | 1‸1 | 2 |⏎',
    paste: 'x⏎⏎y',
    off: '- | a | b |⏎  | - | - |⏎  | 1x<br>y‸1 | 2 |⏎',
  },
];

/** The ways a paste comes as plain text. */
const ways: { name: string; step: (text: string) => Step }[] = [
  { name: 'plain text', step: (text) => ({ paste: text }) },
  { name: 'Paste as Plain Text', step: (text) => ({ paste: text, plain: true }) },
  {
    name: 'Redlines’ own copy',
    step: (text) => ({ paste: text, html: '<div data-redlines="1"><p>x</p></div>' }),
  },
];

const plain = (file: string) => notation(file.replace(/\r\n/g, '\n'));

describe('text of more than one line pasted into a cell of a table in a quote or an item (#2191)', () => {
  for (const row of rows) {
    for (const way of ways) {
      for (const eol of ['LF', 'CRLF']) {
        it(`${row.name}, as ${way.name} (${eol})`, () => {
          const crlf = (s: string) => (eol === 'CRLF' ? s.replaceAll('⏎', '\r⏎') : s);
          const keys = [way.step(row.paste.replaceAll('⏎', '\n'))];
          const run = (tc: boolean) =>
            runScript({ name: row.name, doc: crlf(row.doc), keys, tc, expect: {} });
          const off = run(false);
          expect(off.caret.replaceAll('\r', ''), 'Track Changes off').toBe(row.off);
          const on = run(true);
          expect(on.refusals, 'no refusal').toEqual([]);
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
