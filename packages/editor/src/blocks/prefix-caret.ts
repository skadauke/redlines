// The caret never rests in front of a container's syntax that the view hides (#2309): a quote's `>`
// marks or a list item's marker, on the empty line Return opened or on a block's first line. Up,
// Down, Home and a click there are the layout's (WebKit puts the caret at the line's column 0, the
// marks having no width), and a letter typed in front of them would be written outside the quote,
// or as a replacement of the item that takes in what stands in it. The caret goes to the end of
// that syntax, where the text starts, or, for a step back from the text, on to the end of the text
// above; in Plain, where the syntax shows, it stays where it is put.

import {
  EditorSelection,
  EditorState,
  Transaction,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state';
import { viewModeField } from '../tracked/field.ts';
import { endOf, planArrowLeft } from './motion.ts';
import { openBlock } from './open.ts';
import { blockAt } from './structure.ts';

/**
 * Where the caret at `pos` rests: past the containers' hidden syntax in front of it on the open
 * line, or on a block's first line; `pos` itself anywhere else.
 */
/** A line's leading container syntax, at most: quote marks, white space, bullets and numbers with
 * a task's box. */
const LEAD =
  /^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+(?:\[[ xX]\][ \t]+)?))*[ \t]*/;

export function pastContainerSyntax(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos);
  // The open line: its text is the containers' syntax alone (`> `, an item's indentation).
  const open = openBlock(state);
  if (open && open.empty.from === line.from && pos < open.empty.to) return open.empty.to;
  // Cheap first: the caret must stand inside the line's leading quote marks, white space and
  // bullets, or the whole list would be read for nothing (`blockAt`, #2309's review).
  const lead = LEAD.exec(line.text.slice(0, 200))![0].length;
  if (lead === 0 || pos - line.from >= lead) return pos;
  const block = blockAt(state, pos);
  if (!block || block.lines.from !== line.from) return pos;
  // The syntax of its containers on its first line, not its own (a heading's `#`s, which the caret
  // steps through).
  const end = block.containers.at(-1)?.prefix.to;
  return end !== undefined && end > pos && end <= line.to ? end : pos;
}

/** The end of the text of the nearest block above the line of `pos`, past blank and gap lines. */
function textAbove(state: EditorState, pos: number): number | undefined {
  for (let n = state.doc.lineAt(pos).number - 1; n >= 1; n--) {
    const block = blockAt(state, state.doc.line(n).from);
    if (block && block.lines.to < state.doc.lineAt(pos).from) return endOf(state, block);
  }
  return undefined;
}

/** Moves a caret that a key or a click put in front of hidden container syntax past it. */
export const caretPastContainerSyntax: Extension = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection || !tr.isUserEvent('select')) return tr;
  // The state the syntax is read in. A transaction that changes no text and carries no effect
  // leaves the document, its tree and every field the filter reads (the view mode, the open line)
  // as they were, so the start state reads the same; `tr.state` would build the whole new state
  // (the preview's decorations and all) only to throw it away when the caret is moved (#2309's
  // review: three quarters of a snapped click's time in a long document). With an effect, which may
  // change a field, the new state is read as before.
  const state = tr.effects.length === 0 ? tr.startState : tr.state;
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
    // Where the block keys' ← goes from the text's start, else the end of the text of the block
    // above, past blank and gap lines; on the first block, the text's start, where it was.
    const planned = planArrowLeft(
      tr.startState.update({ selection: EditorSelection.cursor(to) }).state,
    );
    const above = planned?.selection?.main.head ?? textAbove(state, main.head) ?? to;
    return moved(tr, above);
  }
  return moved(tr, to);
});

/** The transaction with its caret at `to` instead: one update, not a second one after it. It
 * changes no text, so its spec is its selection, its effects, its scrolling and its event. */
function moved(tr: Transaction, to: number): TransactionSpec {
  const event = tr.annotation(Transaction.userEvent);
  return {
    selection: EditorSelection.cursor(to),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
    ...(event ? { annotations: Transaction.userEvent.of(event) } : {}),
  };
}
