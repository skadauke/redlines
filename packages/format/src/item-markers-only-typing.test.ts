// A letter typed with Track Changes on after another person's marks that are all of an item's text
// (`- <!--del cq29 pw-->`, which the parse reads as an HTML block): the fine write gives the opener
// its own line, §3.3's repair, and Ada's insertion follows it (#2546). The check that an opener gains
// no carrier refused it, and the item's replacement was written instead, which took Bo's deletion
// into its old text: accepting Ada's change accepted his.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { fineEdits } from './track.ts';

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
              expectSound(what, written);
            },
          );
        }
});
