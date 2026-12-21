// A line of pictures alone (#1848): what ↓ and ↑ go past, and what the tracked layer writes no
// marker after, since the view draws it as its pictures, with no row of text for a caret.

import { syntaxTree } from '@codemirror/language';
import type { EditorState, Line } from '@codemirror/state';
import { prefixLength } from '@redlines/format';
import { MARKER } from './blocks/empty-item.ts';
import { IMAGE_NODES, imageOfNode } from './image-size.ts';

/**
 * The pictures of a line, when it holds nothing else a caret could type in: its containers' syntax
 * (indentation, `>`, a bullet or a number, a task's box), the markers of changes, white space, and
 * one picture or more as the view reads them (`imageOfNode`: Markdown, a reference to a definition,
 * a tag), each alone in a link or not. Null for a line with any other text. The view draws such a
 * line as its pictures, with no row of text a caret can go along.
 */
export function picturesOn(state: EditorState, line: Line): { from: number; to: number }[] | null {
  const start = line.from + prefixLength(line.text);
  const spans: { from: number; to: number }[] = [];
  let other = false;
  syntaxTree(state).iterate({
    from: start,
    to: line.to,
    enter(node) {
      if (other || !IMAGE_NODES.has(node.name)) return !other;
      const image = imageOfNode(state, node.node);
      if (!image) {
        // A tag or an HTML block that is no picture is text to the caret; a picture with no
        // address (a label nothing defines) is drawn as its text.
        other = true;
        return false;
      }
      // A link around the picture alone is drawn as the picture.
      const link = node.node.parent;
      const [open, close] = link?.name === 'Link' ? link.getChildren('LinkMark') : [];
      const linked = link && open && close && open.to === image.from && close.from === image.to;
      spans.push(linked ? { from: link.from, to: link.to } : { from: image.from, to: image.to });
      return false;
    },
  });
  if (other || spans.length === 0) return null;
  let rest = '';
  let at = start;
  for (const span of spans) {
    if (span.from < at || span.to > line.to) return null;
    rest += state.sliceDoc(at, span.from);
    at = span.to;
  }
  rest += state.sliceDoc(at, line.to);
  return rest.replace(MARKER, '').trim() === '' ? spans : null;
}
