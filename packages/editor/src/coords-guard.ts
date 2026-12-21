// The place in the text under a point of the window, also when CodeMirror hasn't drawn the lines it
// counts there (#1854).
//
// CodeMirror measures and draws in a loop, and gives the loop up after five rounds ("Measure loop
// restarted more than 5 times"), which it can do after it has moved the range of lines it means to
// draw and before it has drawn them. Until the next scroll, a point over those lines is in a line
// that its count holds and its page doesn't, and `posAtCoords` read the length of a line that
// wasn't there: "null is not an object (evaluating 'e.length')", from the check a hover makes while
// the page scrolls under a still pointer, and it would be the same from a click. The loop ran out
// while the sample of a line's height changed back and forth (`text-size.ts`), which it no longer
// does; this is for whatever else runs it out.
//
// A point CodeMirror can't place is answered from its count of the lines: the start of the line
// at that height, or nothing where the caller asked for a place under the point exactly.

import type { EditorView } from '@codemirror/view';

/** Makes `view` answer for a point over lines that are counted and not drawn, where it threw. */
export function guardCoords(view: EditorView): void {
  const pos = view.posAtCoords.bind(view) as (
    coords: { x: number; y: number },
    precise?: boolean,
  ) => number | null;
  const posAndSide = view.posAndSideAtCoords.bind(view) as (
    coords: { x: number; y: number },
    precise?: boolean,
  ) => { pos: number; assoc: -1 | 1 } | null;
  /** The start of the line counted at the point's height. */
  const counted = (coords: { y: number }) =>
    view.lineBlockAtHeight(coords.y - view.documentTop).from;
  const guarded =
    <T>(
      own: (coords: { x: number; y: number }, precise?: boolean) => T | null,
      of: (at: number) => T,
    ) =>
    (coords: { x: number; y: number }, precise = true): T | null => {
      try {
        return own(coords, precise);
      } catch (error) {
        // Only the read of a line that isn't drawn: anything else is still an error.
        if (!(error instanceof TypeError)) throw error;
        return precise ? null : of(counted(coords));
      }
    };
  view.posAtCoords = guarded(pos, (at) => at) as typeof view.posAtCoords;
  view.posAndSideAtCoords = guarded(posAndSide, (at) => ({
    pos: at,
    assoc: 1 as const,
  })) as typeof view.posAndSideAtCoords;
}
