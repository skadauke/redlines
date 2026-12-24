// @vitest-environment happy-dom
// Return at the end of an item whose text starts with another person's opener in the older form
// (`- <!--cmt cq29-->pw<!--/cq29-->`, an HTML block to CommonMark): the edit is in the list, so the
// opener gets its line, as format.md §3.3 says (#1974), and rejecting Ada's split gives back the
// newest view's reading, not the bytes (#2504). A deletion's marker, with no text after it, stays.

import { applyChanges, parse, reject } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { runScript } from '../blocks/script.ts';

const AT = 'at: 2026-10-31T09:30Z';
const THREAD = `comments:\n  cq29:\n    by: bo\n    ${AT}\n    text: |-\n      Why?\n`;
const MARK = `marks:\n  cq29: {by: bo, ${AT}}\n`;
const ledger = (entry: string) => `\n\n<!-- redlines\nversion: 1\n${entry}-->\n`;
const bodyOf = (text: string) => text.split(/\r?\n\r?\n<!-- redlines/)[0]!;

/** The opener, the text after it, and the ledger's entry for Bo's mark. */
const KINDS: [string, string, string, string][] = [
  ['comment', '<!--cmt cq29-->', 'pw<!--/cq29-->', THREAD],
  ['highlight', '<!--hl cq29-->', 'pw<!--/cq29-->', MARK],
  ['insertion', '<!--ins cq29-->', 'pw<!--/cq29-->', MARK],
  ['format change', '<!--fmt cq29 +bold-->', '**pw**<!--/cq29-->', MARK],
];
const ITEMS: [string, string][] = [
  ['- ', '- '],
  ['1. ', '2. '],
];

function enter(doc: string, tc: boolean) {
  return runScript(
    { name: 'return at the item’s end', doc, keys: ['Enter'], tc, expect: {} },
    {
      light: true,
    },
  );
}

/** Ada's marks rejected, one by one. */
function rejectAda(file: string): string {
  let text = file;
  for (const mark of parse(file).marks.filter((m) => m.id !== 'cq29'))
    text = applyChanges(text, reject(text, mark.id));
  return text;
}

describe('Return at the end of an item that starts with another person’s opener (#2504)', () => {
  for (const [kind, open, rest, entry] of KINDS)
    for (const [item, next] of ITEMS)
      for (const nl of ['\n', '\r\n'])
        for (const tc of [true, false])
          it(`${kind}, \`${item}\`${nl === '\r\n' ? ', CRLF' : ''}, Track Changes ${tc ? 'on' : 'off'}`, () => {
            const run = enter(`${item}${open}${rest}‸${ledger(entry)}`.replaceAll('\n', nl), tc);
            // §3.3: the opener gets its line; the text goes under it at the item's content column.
            const moved = `${item}${open}${nl}${' '.repeat(item.length)}${rest}`;
            const split = tc ? '<!--split zbb9-->' : '';
            expect(bodyOf(run.file)).toBe(`${moved}${split}${nl}${next}`);
            if (!tc) return;
            // Rejecting Ada's split gives back the reading, with the opener on its line.
            expect(bodyOf(rejectAda(run.file))).toBe(moved);
          });

  for (const nl of ['\n', '\r\n']) {
    const doc = `- <!--del cq29 pw-->‸${ledger(MARK)}`.replaceAll('\n', nl);
    const crlf = nl === '\r\n' ? ', CRLF' : '';
    // With Track Changes on, the Epic now moves the marker to the new item (#2580).
    it.fails(`a deletion’s marker stays where it is, Track Changes on${crlf} (#2580)`, () => {
      const on = enter(doc, true);
      expect(bodyOf(on.file)).toBe(`- <!--del cq29 pw--><!--split zbb9-->${nl}- `);
      expect(bodyOf(rejectAda(on.file))).toBe('- <!--del cq29 pw-->');
    });
    // With Track Changes off too (#2539).
    it(`a deletion’s marker stays where it is, Track Changes off${crlf} (#2539)`, () => {
      expect(bodyOf(enter(doc, false).file)).toBe(`- <!--del cq29 pw-->${nl}- `);
    });
  }
});
