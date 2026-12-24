// Text typed with Track Changes off at another person's empty insertion that starts a line's text
// (`- <!--ins cq29--><!--/cq29-->`, the caret after it): it goes in front of the opener. The mark has
// no width in any view, so its two sides are the same place, and the newest view is the plain edit's
// bytes; nothing of the mark changes. Written after the closer, the text left a marker at the start of
// the line, the repair gave the opener its own line and left the closer there, and the edit was
// refused (#2570).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, problemsOf } from './test-helpers.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

const EMPTY = '<!--ins cq29--><!--/cq29-->';
// (in front of the markers, after them)
const SHAPES: [string, string, string][] = [
  ['a bullet', '- ', ''],
  ['a bullet in the middle of a list', '- one\n- ', '\n- three'],
  ['a nested bullet', '- one\n  - ', ''],
  ['a numbered item', '1. ', ''],
  ['an item in a quote', '> - ', ''],
  ['a task', '- [ ] ', ''],
  ['a paragraph at the file’s start', '', ''],
  ['a paragraph between two others', 'Before.\n\n', '\n\nAfter.'],
];

describe('text typed at another person’s empty insertion that starts a line’s text, Track Changes off (#2570)', () => {
  for (const [what, before, after] of SHAPES)
    for (const nl of ['\n', '\r\n'])
      for (const typed of ['x', 'pq', 'p\nq']) {
        it(`${what}${nl === '\r\n' ? ', CRLF' : ''}, ${JSON.stringify(typed)}`, () => {
          const text = file(`${before}${EMPTY}${after}`, { cq29: 'bo' }).replaceAll('\n', nl);
          for (const at of [text.indexOf(EMPTY), text.indexOf(EMPTY) + EMPTY.length]) {
            const written = applyChanges(
              text,
              untrackedEdit(text, { from: at, to: at, insert: typed }, context(ada, [])),
            );
            expect(bodyOf(written).trimEnd()).toBe(
              `${before}${typed}${EMPTY}${after}`.replaceAll('\n', nl),
            );
            // The newest view is the plain edit's bytes, and Bo's mark is as it was.
            const plain = `${before}${typed}${after}`.replaceAll('\n', nl);
            expect(newestView(written).text.trimEnd()).toBe(plain);
            expect(parse(written).marks.map((mark) => [mark.id, mark.kind])).toEqual([
              ['cq29', 'ins'],
            ]);
            // No ledger entry of his is lost (#2598).
            expect(problemsOf(parse(written))).toEqual(problemsOf(parse(text)));
            expectSound(what, written);
            for (const decide of [accept, reject])
              expectSound(`${what}, decided`, applyChanges(written, decide(written, 'cq29')));
          }
        });
      }
});

// His marks far from the edit, in a paragraph before the list and one after it: their entries stay
// (#2598).
describe('his marks far from the edit keep their entries (#2570)', () => {
  for (const nl of ['\n', '\r\n'])
    it(`a bullet between his paragraphs${nl === '\r\n' ? ', CRLF' : ''}`, () => {
      const text = file(
        `Alpha <!--ins k3x9-->new<!--/k3x9--> one.\n\n- ${EMPTY}\n\nOmega <!--del m7w2 old--> two.`,
        { k3x9: 'bo', cq29: 'bo', m7w2: 'bo' },
      ).replaceAll('\n', nl);
      const at = text.indexOf(EMPTY) + EMPTY.length;
      const written = applyChanges(
        text,
        untrackedEdit(text, { from: at, to: at, insert: 'x' }, context(ada, [])),
      );
      const read = parse(written);
      for (const id of ['k3x9', 'cq29', 'm7w2'])
        expect(read.marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
      expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
      expectSound('far', written);
    });
});
