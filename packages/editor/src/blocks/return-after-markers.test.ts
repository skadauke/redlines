// @vitest-environment happy-dom
// Return at the end of an item whose text is only another person's markers (`- <!--del cq29 pw-->`,
// which the parse reads as an HTML block), with Track Changes off: the new item goes after the
// markers, which stay in the item they were in, as Return after any other text writes it (#2539).
// It wrote the new item in front of them, which moved Bo's deletion to the new item: rejecting it
// brought `pw` back there. With Track Changes on the key already wrote the split after them.

import { describe, expect, it } from 'vitest';
import { runScript } from './script.ts';

const AT = 'at: 2026-10-31T09:30Z';
const MARK = `marks:\n  cq29: {by: bo, ${AT}}\n`;
const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\n${MARK}-->\n`;
const bodyOf = (text: string) => text.split(/\r?\n\r?\n<!-- redlines/)[0]!;

function enter(doc: string, tc: boolean) {
  return runScript({ name: 'Return', doc, keys: ['Enter'], tc, expect: {} }, { light: true });
}

// [what, the item, the next item's marker]
const ITEMS: [string, string, string][] = [
  ['a bullet', '- ', '- '],
  ['a numbered item', '1. ', '2. '],
  ['an item in a quote', '> - ', '> - '],
];

describe('Return after another person’s deletion that is all of an item’s text (#2539)', () => {
  for (const [what, item, next] of ITEMS)
    for (const nl of ['\n', '\r\n']) {
      const name = `${what}${nl === '\r\n' ? ', CRLF' : ''}`;
      const doc = `${item}<!--del cq29 pw-->‸${ledger}`.replaceAll('\n', nl);
      it(`${name}, Track Changes off: the new item after the deletion`, () => {
        const run = enter(doc, false);
        expect(bodyOf(run.file)).toBe(`${item}<!--del cq29 pw-->\n${next}`.replaceAll('\n', nl));
      });
      it(`${name}, Track Changes on: the split after the deletion, as before`, () => {
        const run = enter(doc, true);
        expect(bodyOf(run.file)).toBe(
          `${item}<!--del cq29 pw--><!--split zbb9-->\n${next}`.replaceAll('\n', nl),
        );
      });
    }

  it('the caret in front of the deletion: the empty item above, the deletion staying with the item', () => {
    const run = enter(`- ‸<!--del cq29 pw-->${ledger}`, false);
    expect(bodyOf(run.file)).toBe('- \n- <!--del cq29 pw-->');
  });

  it('with the item’s text on the line below the deletion (#292): the start of that text, as before', () => {
    const run = enter(`- <!--del cq29 p-->‸\n  w${ledger}`, false);
    expect(bodyOf(run.file)).toBe('- \n- <!--del cq29 p-->\n  w');
  });
});
