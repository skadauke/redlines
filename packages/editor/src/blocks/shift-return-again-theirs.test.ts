// @vitest-environment happy-dom
// Shift-Return next to a hard break, with Track Changes on, where another person's pending
// insertion stands in the block after the paragraph (#2338): the replacement the tracked layer
// widens to may reach it, which would take it into the replacement's old text. The editor asks
// first, and the scripted answer leaves the file as it was: their insertion stays theirs, a mark of
// its own. The shapes are the ones the differential of #2338 found.
import { describe, expect, it } from 'vitest';
import { parse } from '@redlines/format';
import { runScript, type Step } from './script.ts';

type Tail = 'type' | 'none' | 'ArrowDown' | 'Backspace' | 'undo';
const ROWS: [string, number, Tail][] = [
  ['On‸e two⏎⏎<ins>Bo</ins> text.', 2, 'undo'],
  ['On‸e two⏎⏎<ins>Bo</ins> text.', 3, 'ArrowDown'],
  ['On‸e two⏎⏎<ins>Bo</ins> text.', 3, 'type'],
  ['On‸e two⏎⏎<ins>Bo</ins> text.', 3, 'undo'],
  ['One two‸\\⏎three four⏎⏎<ins>Bo</ins> text.', 2, 'type'],
  ['One two\\‸⏎three four⏎⏎<ins>Bo</ins> text.', 3, 'undo'],
  ['One two\\⏎‸three four\\⏎One two⏎⏎<ins>Bo</ins> text.', 2, 'undo'],
  ['One two\\⏎three four‸\\⏎One two⏎⏎<ins>Bo</ins> text.', 3, 'type'],
  ['> - On‸e two⏎>⏎> <ins>Bo</ins> text.', 3, 'undo'],
  ['> - One two\\‸⏎>   three four⏎>⏎> <ins>Bo</ins> text.', 2, 'type'],
  ['> - One two‸\\⏎>   three four\\⏎>   One two⏎>⏎> <ins>Bo</ins> text.', 1, 'none'],
  ['> - One two\\⏎>   three four‸\\⏎>   One two⏎>⏎> <ins>Bo</ins> text.', 3, 'ArrowDown'],
  ['> On‸e two⏎>⏎> <ins>Bo</ins> text.', 2, 'ArrowDown'],
  ['> On‸e two⏎>⏎> <ins>Bo</ins> text.', 2, 'type'],
  ['> On‸e two⏎>⏎> <ins>Bo</ins> text.', 3, 'Backspace'],
  ['> On‸e two⏎>⏎> <ins>Bo</ins> text.', 3, 'undo'],
  ['> On‸e two\\⏎> three four⏎>⏎> <ins>Bo</ins> text.', 2, 'ArrowDown'],
  ['> One two\\‸⏎> three four⏎>⏎> <ins>Bo</ins> text.', 2, 'undo'],
  ['> One two\\⏎> three four\\‸⏎> One two⏎>⏎> <ins>Bo</ins> text.', 2, 'ArrowDown'],
  ['> One two\\⏎> ‸three four\\⏎> One two⏎>⏎> <ins>Bo</ins> text.', 3, 'undo'],
];

const tails: Record<Tail, Step[]> = {
  type: [{ type: 'x' }],
  none: [],
  ArrowDown: ['ArrowDown'],
  Backspace: ['Backspace'],
  undo: [{ type: 'x' }, 'Mod-z'],
};

describe('another line break, Bo’s insertion in the block after (#2338)', () => {
  for (const [doc, n, tail] of ROWS) {
    it(`${doc} ← ⇧↩×${n} ${tail}`, () => {
      const keys: Step[] = [
        ...Array.from({ length: n }, () => 'Shift-Enter' as const),
        ...tails[tail],
      ];
      const result = runScript({ name: doc, doc, keys, tc: true, expect: {}, others: 'bo' });
      const theirs = (file: string) =>
        parse(file)
          .marks.filter((mark) => mark.entry.by === 'bo')
          .map(
            (mark) =>
              `${mark.kind} ${mark.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
          );
      expect(theirs(result.file)).toEqual(theirs(result.start));
    });
  }
});
