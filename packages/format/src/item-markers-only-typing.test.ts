// A letter typed with Track Changes on after another person's marks that are all of an item's text
// (`- <!--del cq29 pw-->`, which the parse reads as an HTML block): the opener stays alone on the
// bullet's line, byte for byte, and Ada's insertion goes under it at the content column, §3.3's form
// (#2546). The check that an opener gains
// no carrier refused it, and the item's replacement was written instead, which took Bo's deletion
// into its old text: accepting Ada's change accepted his.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, problemsOf } from './test-helpers.ts';
import { fineEdits, trackedEdits } from './track.ts';
import { untrackedEdit } from './untracked.ts';

const SHAPES: [string, string, string][] = [
  ['a bullet', '- ', ''],
  ['a bullet in the middle of a list', '- one\n- ', '\n- three'],
  ['a task', '- [ ] ', ''],
  ['a numbered item', '1. ', ''],
  ['an item in a quote', '> - ', ''],
];
const MARKS: [string, string][] = [
  ['Bo’s deletion', '<!--del cq29 pw-->'],
  ['Bo’s empty insertion', '<!--ins cq29--><!--/cq29-->'],
];

describe('a letter after another person’s marks that are all of an item’s text (#2546)', () => {
  for (const [what, before, after] of SHAPES)
    for (const [whose, marks] of MARKS)
      for (const nl of ['\n', '\r\n'])
        for (const typed of ['x', 'pq']) {
          // (After a task's box, Bo's empty insertion is given a line of its own, and rejecting Ada's
          // insertion then reads otherwise, as at the Epic: #2566.)
          const known = before.includes('[ ]') && marks.startsWith('<!--ins');
          (known ? it.fails : it)(
            `${what}, ${whose}${nl === '\r\n' ? ', CRLF' : ''}, ${typed}`,
            () => {
              const text = file(`${before}${marks}${after}`, { cq29: 'bo' }).replaceAll('\n', nl);
              const at = text.indexOf(marks) + marks.length;
              const written = applyChanges(
                text,
                fineEdits(text, [{ from: at, to: at, insert: typed }], context(ada, ['zbb9']))
                  .changes,
              );
              // Ada's insertion, and Bo's mark as it was, in no old text of hers.
              const read = parse(written);
              expect(read.marks.map((mark) => [mark.id, mark.kind])).toEqual([
                ['cq29', marks.startsWith('<!--del') ? 'del' : 'ins'],
                ['zbb9', 'ins'],
              ]);
              expect(bodyOf(written)).not.toContain('<!--sub');
              expect(bodyOf(written)).toContain(`${typed}<!--/zbb9-->`);
              // No ledger entry of his is lost (#2598).
              expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
              expectSound(what, written);
            },
          );
        }
});

const type = (text: string, at: number, typed: string) =>
  applyChanges(
    text,
    trackedEdits(text, [{ from: at, to: at, insert: typed }], context(ada, ['zbb9'])).changes,
  );

describe('the form written after the markers (#2546)', () => {
  it('after a task’s box, where the item’s text is a paragraph, the check is not loosened: the same form, which it passed before', () => {
    const text = file('- [ ] <!--del cq29 pw-->', { cq29: 'bo' });
    expect(bodyOf(type(text, 24, 'x')).trimEnd()).toBe(
      '- [ ] <!--del cq29 pw-->\n  <!--ins zbb9-->\n  x<!--/zbb9-->',
    );
  });

  // A markers-only first item of a list nested right under its parent's text reads otherwise before
  // the edit, and this edit doesn't repair it: rejecting Ada's insertion gives those bytes back (#2569).
  for (const body of [
    '- parent\n  * <!--del cq29 two words-->\n\n  * b',
    '- parent\n  1. <!--del cq29 b-->\n\n  2. zeta q',
  ])
    it.fails(
      `a markers-only first item under its parent’s text: ${JSON.stringify(body)} (#2569)`,
      () => {
        const text = file(body, { cq29: 'bo' });
        expectSound(body, type(text, body.indexOf('-->') + 3, 'x'));
      },
    );
});

describe('with Track Changes off (#2546)', () => {
  const off = (text: string, at: number, typed: string) =>
    applyChanges(text, untrackedEdit(text, { from: at, to: at, insert: typed }, context(ada, [])));
  // The plain text under the opener at the content column; Bo's mark untouched.
  const ROWS: [string, string, string][] = [
    ['- <!--del cq29 pw-->', 'x', '- <!--del cq29 pw-->\n  x'],
    ['1. <!--del cq29 pw-->', 'pq', '1. <!--del cq29 pw-->\n   pq'],
    ['> - <!--del cq29 pw-->', 'x', '> - <!--del cq29 pw-->\n>   x'],
    ['- [ ] <!--del cq29 pw-->', 'x', '- [ ] <!--del cq29 pw-->\n  x'],
    ['- one\n- <!--del cq29 pw-->\n- two', 'x', '- one\n- <!--del cq29 pw-->\n  x\n- two'],
  ];
  for (const [body, typed, want] of ROWS)
    for (const nl of ['\n', '\r\n'])
      it(`${JSON.stringify(body)}${nl === '\r\n' ? ', CRLF' : ''}, ${typed}`, () => {
        const text = file(body, { cq29: 'bo' }).replaceAll('\n', nl);
        const at = text.indexOf('pw-->') + 5;
        const written = off(text, at, typed);
        expect(bodyOf(written).trimEnd()).toBe(want.replaceAll('\n', nl));
        expectSound(body, written);
      });
  // Bo's empty insertion is refused instead (#2570).
  it.fails('Bo’s empty insertion that is all of the item’s text (#2570)', () => {
    const body = '- <!--ins cq29--><!--/cq29-->';
    const text = file(body, { cq29: 'bo' });
    expectSound(body, off(text, body.length, 'x'));
  });
});

// His marks far from the edit, in a paragraph before the list and one after it: their entries stay,
// as the marks do (#2598).
describe('his marks far from the edit keep their entries (#2546)', () => {
  for (const tracking of [true, false])
    for (const nl of ['\n', '\r\n'])
      it(`Track Changes ${tracking ? 'on' : 'off'}${nl === '\r\n' ? ', CRLF' : ''}`, () => {
        const text = file(
          'Alpha <!--ins k3x9-->new<!--/k3x9--> one.\n\n- <!--del cq29 pw-->\n\nOmega <!--del m7w2 old--> two.',
          { k3x9: 'bo', cq29: 'bo', m7w2: 'bo' },
        ).replaceAll('\n', nl);
        const at = text.indexOf('pw-->') + 5;
        const edit = [{ from: at, to: at, insert: 'x' }];
        const written = applyChanges(
          text,
          tracking
            ? fineEdits(text, edit, context(ada, ['zbb9'])).changes
            : untrackedEdit(text, edit[0]!, context(ada, [])),
        );
        const read = parse(written);
        for (const id of ['k3x9', 'cq29', 'm7w2'])
          expect(read.marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
        expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
        expectSound('far', written);
      });
});
