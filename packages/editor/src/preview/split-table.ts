// An HTML table whose cells hold Markdown between blank lines (#1902): on GitHub, how a cell holds a
// list, a quote or code. A blank line ends an HTML block, so the file holds the table's HTML in
// pieces with blocks of Markdown between them, which a browser reads as one table. The preview draws
// it as one HTML block (html-block.ts), and its blank lines are its own (blocks/hidden.ts).

import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';

/** The most a table of Markdown in cells holds: past it, it stays in pieces. */
export const SPLIT_TABLE_MAX = 20_000;

/** How many `<table>` a text opens, less how many it closes, its comments left out. */
function tableDepth(text: string): number {
  const bare = text.replace(/<!--[^]*?-->/g, '');
  return (bare.match(/<table\b/gi)?.length ?? 0) - (bare.match(/<\/table\s*>/gi)?.length ?? 0);
}

/**
 * The table that a top-level HTML block opens and a later one closes, with the blocks of Markdown
 * between them: from the start of its first line to the end of its last, or null where `node` opens
 * none, or the table doesn't close within `SPLIT_TABLE_MAX`.
 */
export function splitTableFrom(
  state: EditorState,
  node: SyntaxNode,
): { from: number; to: number } | null {
  if (node.name !== 'HTMLBlock' || node.parent?.name !== 'Document') return null;
  const first = state.sliceDoc(node.from, node.to);
  if (!/^\s*(?:<!--[^]*?-->\s*)*<table\b/i.test(first)) return null;
  let depth = tableDepth(first);
  if (depth <= 0) return null;
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.to - node.from > SPLIT_TABLE_MAX) return null;
    if (next.name !== 'HTMLBlock') continue;
    depth += tableDepth(state.sliceDoc(next.from, next.to));
    if (depth <= 0) {
      if (depth < 0) return null;
      return { from: state.doc.lineAt(node.from).from, to: state.doc.lineAt(next.to).to };
    }
  }
  return null;
}
