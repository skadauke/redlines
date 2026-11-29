// The local images a document shows (#1367): what a host asks the sizes of before it draws them, so
// that each picture takes its box before its first draw and the page doesn't move as it loads.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { IMAGE_NODES, imageOfNode } from './image-size.ts';
import { sourceOf } from './preview/image.ts';

/** How long the parse of a long document may take for it, in ms; past it, what is parsed counts. */
const PARSE_MS = 50;

/** The paths of the local images in `state`'s text, as written and decoded, each once, in order. */
export function localImageSources(state: EditorState): string[] {
  const found = new Set<string>();
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      if (!IMAGE_NODES.has(node.name)) return;
      const image = imageOfNode(state, node.node);
      if (!image) return;
      const source = sourceOf(image.src);
      if (source.kind === 'local') found.add(source.path);
    },
  });
  return [...found];
}
