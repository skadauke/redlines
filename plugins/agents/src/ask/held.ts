// The passages an Ask's agent wants to change beyond the selection, marked in the text while the
// person is asked whether to allow it (#1593): each line they are on is tinted in the agent's color
// and has a dashed bar at its left. The places move with the text as the document changes, and
// nothing is written to the file for them.

import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

interface HeldRange {
  from: number;
  to: number;
}

/** What is marked: the passages, and the author color slot of the agent that wants to change them. */
interface Held {
  ranges: readonly HeldRange[];
  color: number;
}

/** Marks the passages, or takes the marking away with null. */
export const setHeld = StateEffect.define<Held | null>();

export const askHeld = StateField.define<Held | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setHeld)) return effect.value;
    if (!value || !tr.docChanged) return value;
    const ranges = value.ranges.flatMap(({ from, to }): HeldRange[] => {
      const start = tr.changes.mapPos(from, 1);
      const end = Math.max(start, tr.changes.mapPos(to, -1));
      // A passage whose text is all gone leaves nothing to mark.
      return end > start ? [{ from: start, to: end }] : [];
    });
    return ranges.length === 0 ? null : { ...value, ranges };
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => {
      const held = state.field(field);
      if (!held) return Decoration.none;
      const lines = new Set<number>();
      for (const { from, to } of held.ranges) {
        const last = state.doc.lineAt(Math.min(to, state.doc.length)).number;
        for (let n = state.doc.lineAt(Math.min(from, state.doc.length)).number; n <= last; n++) {
          lines.add(n);
        }
      }
      const mark = Decoration.line({ class: `rl-qa-held rl-author-${held.color}` });
      return Decoration.set(
        [...lines].sort((a, b) => a - b).map((n) => mark.range(state.doc.line(n).from)),
      );
    }),
});
