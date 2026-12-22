// Where the caret is when a file opens (#2229): at the start of the first block's text, past its
// Markdown markers, so that the first letters typed go into the heading, the quote or the item the
// file starts with, not in front of its `#`, `>` or `-`, where they would make it another block.

import type { EditorState } from '@codemirror/state';
import { viewModeField } from '../tracked/field.ts';
import { continuation, textStart } from './edits.ts';
import { type Block, firstBlock, neighbours } from './structure.ts';

/** A fence that opens a code block, after its containers' syntax. */
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
/** A line that is a closing fence alone, after any quote markers and indentation. */
const CLOSER = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;
/** A table row's leading pipe and the spaces after it, up to the first cell's text. */
const ROW_START = /^\|?[ \t]*/;

/**
 * The caret for a file that has just opened, in the view it opened in. Plain shows the file as it
 * is, so its start is the file's start. Elsewhere it is where the first block's text starts:
 *
 * - a paragraph, a heading, a quote, an item, a task: past its markers, where Home puts the caret
 *   (`textStart`): inside an insertion that starts its text, and in front of a comment's anchor;
 * - front matter: passed over, for the block after it; with none after it, the line after it;
 * - a table: in its first cell; a fenced code block: at the start of its first line of code; one
 *   with no line of code, and indented code: at its first character;
 * - a rule, HTML, display math, a link definition: at its start, as before, since none takes text.
 *
 * An empty file, and one with nothing but the ledger, opens at 0.
 */
export function openingCaret(state: EditorState): number {
  if (state.field(viewModeField, false) === 'raw') return 0;
  let block = firstBlock(state);
  if (block?.kind === 'front-matter') {
    const after = neighbours(state, block).next;
    if (!after) return Math.min(block.lines.to + 1, state.doc.length);
    block = after;
  }
  if (!block) return 0;
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return textStart(state, block);
    case 'table':
      return firstCell(state, block);
    case 'code':
      return firstCodeLine(state, block);
    default:
      return block.text.from;
  }
}

/** The start of a table's first cell's text: past the row's pipe and the spaces after it. */
function firstCell(state: EditorState, block: Block): number {
  const line = state.doc.lineAt(block.text.from);
  const rest = state.sliceDoc(block.text.from, line.to);
  return block.text.from + (ROW_START.exec(rest)?.[0].length ?? 0);
}

/** The start of a fenced code block's first line of code, past its containers' syntax. */
function firstCodeLine(state: EditorState, block: Block): number {
  const { doc } = state;
  const first = doc.lineAt(block.text.from);
  if (!FENCE.test(state.sliceDoc(block.text.from, first.to))) return block.text.from;
  const last = doc.lineAt(block.lines.to);
  // The last line is code in a block left open, and its closing fence in one that is closed.
  const closed = last.number > first.number && CLOSER.test(last.text);
  if (first.number + (closed ? 1 : 0) >= last.number) return block.text.from;
  const next = doc.line(first.number + 1);
  const syntax = continuation(state, block);
  const text = state.sliceDoc(next.from, next.from + syntax.length);
  return next.from + (syntax && text === syntax ? syntax.length : 0);
}
