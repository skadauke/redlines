// The link reference definitions of a document (`[pic]: picture.png`), by label: what a reference
// link (`[text][label]`) opens and a reference-style picture (`![alt][label]`) is drawn from (#1849).

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';

/** A definition: its address as written (the angle brackets, escapes and references kept), and
 * where the definition is. */
export interface ReferenceDefinition {
  written: string;
  from: number;
  to: number;
}

/** A reference label as definitions and uses agree on it, as micromark normalizes it: runs of
 * white space are one space, and case doesn't count (`ẞ` matches `ss`). */
export const labelKey = (label: string): string =>
  label
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/^ | $/g, '')
    .toLowerCase()
    .toUpperCase();

/** The definitions of each tree, by label: read once for a tree, then looked up. */
const definitions = new WeakMap<Tree, Map<string, ReferenceDefinition>>();
/** The most time (ms) a look may spend finishing the parse to find a definition. */
const PARSE_BUDGET = 20;

/**
 * The definition of `label`, or null where nothing defines it. With `finish`, the parse is finished
 * first, within a small budget: the tree may cover only the start of a large document right after
 * load, and a definition at its end is found so, and else not yet. Without it, only what is parsed
 * is read, and the next tree reads more.
 */
export function referenceDefinition(
  state: EditorState,
  label: string,
  finish = true,
): ReferenceDefinition | null {
  const tree = finish
    ? (ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET) ?? syntaxTree(state))
    : syntaxTree(state);
  let found = definitions.get(tree);
  if (!found) {
    const map = new Map<string, ReferenceDefinition>();
    tree.iterate({
      enter(node) {
        if (node.name !== 'LinkReference') return true;
        const labelNode = node.node.getChild('LinkLabel');
        const url = node.node.getChild('URL');
        if (labelNode && url) {
          const key = labelKey(state.sliceDoc(labelNode.from + 1, labelNode.to - 1));
          // The first definition of a label is the one that counts.
          if (!map.has(key)) {
            map.set(key, {
              written: state.sliceDoc(url.from, url.to),
              from: node.from,
              to: node.to,
            });
          }
        }
        return false;
      },
    });
    // A partial tree is not remembered: the parse goes on, and the next look reads more of it.
    if (tree.length >= state.doc.length) definitions.set(tree, map);
    found = map;
  }
  return found.get(labelKey(label)) ?? null;
}

/**
 * The label a reference (a `Link` or an `Image` node with no destination of its own) is looked up
 * by: `[label]` after its text, or its text where that is empty (`[text][]`) or where there is none
 * (`[text]`, `![alt]`). Null for a node with a destination, or no brackets.
 */
export function referenceLabel(state: EditorState, node: SyntaxNode): string | null {
  const [open, close] = node.getChildren('LinkMark');
  if (!open || !close) return null;
  // The destination or the label comes after the closing bracket of the text, which may hold an
  // address of its own (`[www.example.org](https://…)`).
  const after = (child: SyntaxNode) => child.from >= close.to;
  if (node.getChildren('URL').some(after)) return null;
  const label = node.getChildren('LinkLabel').find(after);
  const written = label ? state.sliceDoc(label.from + 1, label.to - 1) : '';
  return written.trim() !== '' ? written : state.sliceDoc(open.to, close.from);
}
