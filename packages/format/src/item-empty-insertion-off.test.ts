// A letter typed with Track Changes off after another person's empty insertion that is all of an
// item's text (`- <!--ins cq29--><!--/cq29-->`): the markers stay alone on the bullet's line and the
// plain text goes under them at the content column, as after their deletion there (format §3.3,
// #2570). The repair gave the opener its line and left the closer at the start of the next one, in
// front of the text, where a renderer reads the line as raw HTML, and the edit was refused.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { untrackedEdit } from './untracked.ts';

const EMPTY = '<!--ins cq29--><!--/cq29-->';
// (before the markers, after them, the text's column under them)
const SHAPES: [string, string, string, string][] = [
  ['a bullet', '- ', '', '  '],
  ['a bullet in the middle of a list', '- one\n- ', '\n- three', '  '],
  ['a numbered item', '1. ', '', '   '],
  ['an item in a quote', '> - ', '', '>   '],
  ['a task', '- [ ] ', '', '  '],
];

describe('a letter after another person’s empty insertion that is all of an item’s text, Track Changes off (#2570)', () => {
  for (const [what, before, after, column] of SHAPES)
    for (const nl of ['\n', '\r\n'])
      for (const typed of ['x', 'pq']) {
        it(`${what}${nl === '\r\n' ? ', CRLF' : ''}, ${typed}`, () => {
          const text = file(`${before}${EMPTY}${after}`, { cq29: 'bo' }).replaceAll('\n', nl);
          const at = text.indexOf(EMPTY) + EMPTY.length;
          const written = applyChanges(
            text,
            untrackedEdit(text, { from: at, to: at, insert: typed }, context(ada, [])),
          );
          expect(bodyOf(written).trimEnd()).toBe(
            `${before}${EMPTY}\n${column}${typed}${after}`.replaceAll('\n', nl),
          );
          expect(parse(written).marks.map((mark) => [mark.id, mark.kind])).toEqual([
            ['cq29', 'ins'],
          ]);
          expectSound(what, written);
        });
      }
});
