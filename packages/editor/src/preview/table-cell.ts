// What a table cell is drawn with that the Markdown parser doesn't give a node (#1738), as the card
// of a table reference reads the cell (`quarto-cell-text.ts`): in a code span, `\|` is a pipe, so the
// backslash is not drawn; and a link whose text holds brackets, or whose address holds parentheses
// (`[x [y]](u (v))`), is a link.

import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';

/** What to draw in one cell, as positions in the document. */
export interface CellMarks {
  /** Backslashes that escape a pipe in code: drawn as nothing. */
  escapes: number[];
  /** Links the parser didn't read: the text, and the brackets and address around it. */
  links: { open: number; text: [number, number]; close: [number, number] }[];
}

/** The index of the bracket that closes the one at `open`, counting the ones inside, or -1. */
function closing(text: string, open: number, up: string, down: string): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === up) depth++;
    else if (char === down && --depth === 0) return i;
  }
  return -1;
}

/**
 * The marks to draw in `cell`: the escaped pipes in its code spans, and the links in its text that
 * the parser left as text (brackets inside the text, parentheses inside the address). Code spans,
 * and links the parser did read, are not searched.
 */
export function cellMarks(state: EditorState, cell: SyntaxNode): CellMarks {
  const marks: CellMarks = { escapes: [], links: [] };
  const taken: [number, number][] = [];
  for (let child = cell.firstChild; child; child = child.nextSibling) {
    if (child.name === 'InlineCode') {
      taken.push([child.from, child.to]);
      const fences = child.getChildren('CodeMark');
      const open = fences[0];
      const end = fences.at(-1);
      if (!open || !end || open.to > end.from) continue;
      const code = state.doc.sliceString(open.to, end.from);
      for (const found of code.matchAll(/\\\|/g)) marks.escapes.push(open.to + found.index);
    } else if (child.name === 'Link' && (child.getChild('URL') || child.getChild('LinkLabel'))) {
      taken.push([child.from, child.to]);
    }
  }
  const text = state.doc.sliceString(cell.from, cell.to);
  const inside = (at: number) => taken.some(([from, to]) => at >= from && at < to);
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] !== '[' || text[i - 1] === '!' || inside(cell.from + i)) continue;
    const end = closing(text, i, '[', ']');
    if (end < 0 || end === i + 1 || text[end + 1] !== '(') continue;
    const tail = closing(text, end + 1, '(', ')');
    if (tail < 0) continue;
    marks.links.push({
      open: cell.from + i,
      text: [cell.from + i + 1, cell.from + end],
      close: [cell.from + end, cell.from + tail + 1],
    });
    // What is inside the link is not searched again.
    i = tail;
  }
  return marks;
}
