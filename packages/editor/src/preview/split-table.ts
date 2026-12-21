// An HTML table whose cells hold Markdown between blank lines (#1902): on GitHub, how a cell holds a
// list, a quote or code. A blank line ends an HTML block, so the file holds the table's HTML in
// pieces with blocks of Markdown between them, which a browser reads as one table. The preview draws
// it as one HTML block (html-block.ts), and its blank lines are its own (blocks/hidden.ts).

import type { SyntaxNode } from '@lezer/common';

/** The most a table of Markdown in cells holds: past it, it stays in pieces. */
export const SPLIT_TABLE_MAX = 20_000;

/** How many `<table>` a text opens, less how many it closes, its comments left out. */
function tableDepth(text: string): number {
  const bare = text.replace(/<!--[^]*?-->/g, '');
  return (bare.match(/<table\b/gi)?.length ?? 0) - (bare.match(/<\/table\s*>/gi)?.length ?? 0);
}

/** What the table is read from: an editor's state, or a text and its parse (the page's renderer). */
export interface SplitSource {
  sliceDoc(from: number, to: number): string;
  doc: { lineAt(pos: number): { from: number; to: number } };
}

/** A text as a `SplitSource`. */
export function textSource(text: string): SplitSource {
  return {
    sliceDoc: (from, to) => text.slice(from, to),
    doc: {
      lineAt: (pos) => {
        const end = text.indexOf('\n', pos);
        return { from: text.lastIndexOf('\n', pos - 1) + 1, to: end < 0 ? text.length : end };
      },
    },
  };
}

type Span = { from: number; to: number } | null;
/** What each parse read, by the node's start: a table is read once per tree, however often it is
 * asked for (the preview asks at each block, and at each position the caret is at). */
const read = new WeakMap<object, Map<number, Span>>();

/**
 * The table that a top-level HTML block opens and a later one closes, with the blocks of Markdown
 * between them: from the start of its first line to the end of its last, or null where `node` opens
 * none, or the table doesn't close within `SPLIT_TABLE_MAX`.
 */
export function splitTableFrom(state: SplitSource, node: SyntaxNode): Span {
  if (node.name !== 'HTMLBlock' || node.parent?.name !== 'Document') return null;
  // The parse a top-level node is in: the document's node's tree, the same for each of its blocks.
  const tree = node.parent.tree;
  let known = tree ? read.get(tree) : undefined;
  if (tree && !known) read.set(tree, (known = new Map<number, Span>()));
  const kept = known?.get(node.from);
  if (kept !== undefined) return kept;
  const found = spanFrom(state, node);
  known?.set(node.from, found);
  return found;
}

function spanFrom(state: SplitSource, node: SyntaxNode): Span {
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

/** The outermost tables of Markdown in cells of each parse, in order: they never overlap. */
const outermost = new WeakMap<object, { from: number; to: number }[]>();

/**
 * The table of Markdown in cells that holds `pos` (its ends too), the outermost, or null. `top` is
 * the document's node. The tables of a parse are read once, in one pass over its top-level blocks
 * (a block is read only if it is HTML that opens a table), and found by halving: never a walk back
 * from `pos` at each call.
 */
export function splitTableAround(state: SplitSource, top: SyntaxNode, pos: number): Span {
  const key = top.tree ?? top;
  let spans = outermost.get(key);
  if (!spans) {
    spans = [];
    const cursor = top.cursor();
    if (cursor.firstChild()) {
      do {
        if (cursor.name !== 'HTMLBlock') continue;
        if (!/^\s*(?:<!--[^]*?-->\s*)*<table\b/i.test(state.sliceDoc(cursor.from, cursor.to))) {
          continue;
        }
        const last = spans[spans.length - 1];
        if (last && cursor.from <= last.to) continue;
        const span = splitTableFrom(state, cursor.node);
        if (span) spans.push(span);
      } while (cursor.nextSibling());
    }
    outermost.set(key, spans);
  }
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const span = spans[middle]!;
    if (pos < span.from) high = middle - 1;
    else if (pos > span.to) low = middle + 1;
    else return span;
  }
  return null;
}
