// The caret never rests in front of a container's syntax that the view hides (#2309): a quote's `>`
// marks or a list item's marker, on the empty line Return opened or on a block's first line. Up,
// Down, Home and a click there are the layout's (WebKit puts the caret at the line's column 0, the
// marks having no width), and a letter typed in front of them would be written outside the quote,
// or as a replacement of the item that takes in what stands in it. The caret goes to the end of
// that syntax, where the text starts, or, for a step back from the text, on to the end of the text
// above; in Plain, where the syntax shows, it stays where it is put.

import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { viewModeField } from '../tracked/field.ts';
import { planArrowLeft, restingPlace } from './motion.ts';
import { openBlock } from './open.ts';
import { blockAt } from './structure.ts';

/**
 * Where the caret at `pos` rests: past the containers' hidden syntax in front of it on the open
 * line, or on a block's first line; `pos` itself anywhere else.
 */
export function pastContainerSyntax(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos);
  // The open line: its text is the containers' syntax alone (`> `, an item's indentation).
  const open = openBlock(state);
  if (open && open.empty.from === line.from && pos < open.empty.to) return open.empty.to;
  const block = blockAt(state, pos);
  if (!block || block.lines.from !== line.from) return pos;
  // The syntax of its containers on its first line, not its own (a heading's `#`s, which the caret
  // steps through).
  const end = block.containers.at(-1)?.prefix.to;
  return end !== undefined && end > pos && end <= line.to ? end : pos;
}

/** Moves a caret that a key or a click put in front of hidden container syntax past it. */
export const caretPastContainerSyntax: Extension = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection || !tr.isUserEvent('select')) return tr;
  const { state } = tr;
  if (state.field(viewModeField, false) === 'raw') return tr;
  const { ranges, main } = tr.newSelection;
  if (ranges.length > 1 || !main.empty) return tr;
  const to = pastContainerSyntax(state, main.head);
  if (to === main.head) return tr;
  // A step of one character back from the text into the syntax (CodeMirror's ← where the block
  // keys leave it, past a struck block): on to the end of the text above, as ← at a text's start
  // goes. Home, Up and a click land where they land, and come forward.
  const before = tr.startState.selection.main;
  const stepBack =
    !tr.isUserEvent('select.pointer') &&
    before.empty &&
    before.head === main.head + 1 &&
    before.head <= to;
  if (stepBack) {
    const line = state.doc.lineAt(main.head);
    if (line.number === 1) return tr;
    // Where the block keys' ← goes from the text's start, else the end of the line above.
    const planned = planArrowLeft(
      tr.startState.update({ selection: EditorSelection.cursor(to) }).state,
    );
    const above = planned?.selection?.main.head ?? restingPlace(state, line.from - 1);
    return [tr, { selection: EditorSelection.cursor(above), sequential: true }];
  }
  return [tr, { selection: EditorSelection.cursor(to), sequential: true }];
});
