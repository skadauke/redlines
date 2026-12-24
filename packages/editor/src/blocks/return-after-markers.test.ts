// @vitest-environment happy-dom
// Return at the end of an item whose text is only another person's markers (`- <!--del cq29 pw-->`,
// which the parse reads as an HTML block), with Track Changes off: the new item goes after the
// markers, which stay in the item they were in, as Return after any other text writes it (#2539).
// It wrote the new item in front of them, which moved Bo's deletion to the new item: rejecting it
// brought `pw` back there. With Track Changes on the key already wrote the split after them, and
// keeps its writes. A list's first item right under a line of text, and an item with a list under
// it, keep the old path too (#2551's review).

import { describe, expect, it } from 'vitest';
import { runScript } from './script.ts';

const AT = 'at: 2026-10-31T09:30Z';
const MARK = `marks:\n  cq29: {by: bo, ${AT}}\n`;
const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\n${MARK}-->\n`;
const bodyOf = (text: string) => text.split(/\r?\n\r?\n<!-- redlines/)[0]!;

type Key = string | { type: string };
function press(doc: string, tc: boolean, keys: Key[] = ['Enter']) {
  return runScript({ name: 'Return', doc, keys, tc, expect: {} }, { light: true });
}
const enter = (doc: string, tc: boolean) => press(doc, tc);
const both = ['\n', '\r\n'];
const crlf = (nl: string) => (nl === '\r\n' ? ', CRLF' : '');

// [what, the item, the next item's marker]
const ITEMS: [string, string, string][] = [
  ['a bullet', '- ', '- '],
  ['a bullet of `+`', '+ ', '+ '],
  ['a bullet of `*`', '* ', '* '],
  ['a numbered item', '1. ', '2. '],
  ['an item in a quote', '> - ', '> - '],
  ['a task', '- [ ] ', '- [ ] '],
  ['a task of `*`', '* [ ] ', '* [ ] '],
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
      // (A task keeps the start's path with Track Changes on, which the rows below hold.)
      if (item.includes('[ ]')) continue;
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
  // Each of the list's items: one in the middle, Track Changes off, with Bo's deletion or empty
  // insertion, or Ada's own (the write is the same: the item her mark is in stays hers).
  const MIDDLE: [string, string, string, string][] = [
    ['a bullet', '- one\n- ', '\n- three', '- '],
    ['a done task', '- [x] one\n- [x] ', '\n- [x] three', '- [ ] '],
    ['a task of `*`', '* [ ] one\n* [ ] ', '\n* [ ] three', '* [ ] '],
    ['a numbered item', '1. one\n2. ', '\n3. three', '3. '],
  ];
  const MARKS: [string, string, string][] = [
    ['Bo’s deletion', '<!--del cq29 pw-->', MARK],
    ['Bo’s empty insertion', '<!--ins cq29--><!--/cq29-->', MARK],
    ['Ada’s own deletion', '<!--del kd29 pw-->', `marks:\n  kd29: {by: ada, ${AT}}\n`],
    [
      'Ada’s own empty insertion',
      '<!--ins kd29--><!--/kd29-->',
      `marks:\n  kd29: {by: ada, ${AT}}\n`,
    ],
  ];
  for (const [what, before, after, next] of MIDDLE)
    for (const [whose, marks, entry] of MARKS)
      for (const nl of both) {
        const led = ledger.replace(MARK, entry);
        const doc = `${before}${marks}‸${after}${led}`.replaceAll('\n', nl);
        it(`${what} in the middle, ${whose}${crlf(nl)}, Track Changes off: Return, then a letter in the new item`, () => {
          const run = press(doc, false, ['Enter', { type: 'x' }]);
          expect(run.refusals).toEqual([]);
          expect(bodyOf(run.file)).toBe(`${before}${marks}\n${next}x${after}`.replaceAll('\n', nl));
        });
      }

  // With Track Changes on, a done task and a task of `*` keep the writes of the start's path:
  // Return, Return and a letter write splits, and no replacement takes Bo's deletion in (#2551's
  // review, F1).
  for (const [what, list] of [
    ['a done task', '- [x] one\n- [x] <!--del cq29 pw-->‸\n- [x] three'],
    [
      'a done task, Bo’s empty insertion',
      '- [x] one\n- [x] <!--ins cq29--><!--/cq29-->‸\n- [x] three',
    ],
    ['a task of `*`', '* [ ] one\n* [ ] <!--del cq29 pw-->‸\n* [ ] three'],
  ] as const)
    for (const nl of both)
      it(`${what}${crlf(nl)}, Track Changes on: Return, Return, a letter take no mark of Bo’s in`, () => {
        const run = press(`${list}${ledger}`.replaceAll('\n', nl), true, [
          'Enter',
          'Enter',
          { type: 'x' },
        ]);
        expect(run.refusals).toEqual([]);
        expect(run.file).not.toContain('<!--sub');
        expect(run.file).toContain(
          '<!--del cq29 pw-->'.replace(
            'del cq29 pw',
            list.includes('ins cq29') ? 'ins cq29' : 'del cq29 pw',
          ),
        );
      });

  // The first item of a list right under a line of text, and an item with a list under it, keep
  // the start's path, with Track Changes off and on: Return asks nothing where it didn't, and
  // Backspace after it gives the file back (#2551's review, F2).
  const LED2 = ledger.replace(MARK, `${MARK}  cq28: {by: bo, ${AT}}\n`);
  for (const [what, doc] of [
    ['under a paragraph', 'Intro text\n- <!--del cq29 pw-->‸\n- three'],
    [
      'under a paragraph, two deletions',
      'Intro text\n- <!--del cq29 pw--><!--del cq28 xy-->‸\n- three',
    ],
    ['a numbered item under a paragraph', 'Intro text\n1. <!--del cq29 pw-->‸\n2. three'],
    ['under the parent item’s text', '- p0\n  - <!--del cq29 pw-->‸\n  - three'],
    ['in a quote, under its text', '> Intro text\n> - <!--del cq29 pw-->‸\n> - three'],
    ['with a list under the item', '- one\n- <!--del cq29 pw-->‸\n  - child\n- three'],
  ] as const)
    for (const nl of both)
      for (const tc of [false, true]) {
        // (With Track Changes on, the two deletions under a paragraph and the numbered item ask at
        // Return, as at the Epic: not this change's.)
        const asks = tc && (what.includes('two deletions') || what.startsWith('a numbered'));
        it(`${what}${crlf(nl)}, Track Changes ${tc ? 'on' : 'off'}: the new item above, as before`, () => {
          const file = `${doc.replace('‸', '')}${LED2}`.replaceAll('\n', nl);
          const run = press(`${doc}${LED2}`.replaceAll('\n', nl), tc);
          expect(run.refusals.length).toBe(asks ? 1 : 0);
          if (asks) return;
          expect(bodyOf(run.file)).not.toMatch(/(?:pw|xy)-->\r?\n[ >]*(?:-|\d\.) (?:\r?\n|$)/);
          // (no empty item right under the line of text, which reads it as a heading's underline)
          expect(bodyOf(run.file)).not.toMatch(/(?:text|p0)\r?\n[ >]*- (?:\r?\n|$)/);
          // (and a letter typed next goes in the new item, never in front of Bo's deletion)
          const typed = press(`${doc}${LED2}`.replaceAll('\n', nl), tc, ['Enter', { type: 'x' }]);
          expect(typed.file).not.toContain('x<!--del');
          if (!tc || !what.includes('numbered')) {
            const back = press(`${doc}${LED2}`.replaceAll('\n', nl), tc, ['Enter', 'Backspace']);
            expect(back.file).toBe(file);
          }
        });
      }
});
