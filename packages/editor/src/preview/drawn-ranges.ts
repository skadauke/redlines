// What the editor draws, for the decorations that are made only for it: the ranges in view, and
// the lines of the main selection. CodeMirror keeps the selection's lines drawn when they are
// scrolled far out of view, but `visibleRanges` leaves them out. A decoration made from
// `visibleRanges` alone draws those lines as their source: a heading's `{#sec-intro}` shown raw,
// above the page, when the caret is in the heading and the page is scrolled to its end (#2512).

import type { EditorState } from '@codemirror/state';

interface Span {
  from: number;
  to: number;
}

/** `visibleRanges`, with the lines of the main selection's ends, sorted and joined. */
export function drawnRanges(view: { state: EditorState; visibleRanges: readonly Span[] }): Span[] {
  const { doc, selection } = view.state;
  const spans: Span[] = view.visibleRanges.map(({ from, to }) => ({ from, to }));
  for (const at of [selection.main.anchor, selection.main.head]) {
    const line = doc.lineAt(at);
    spans.push({ from: line.from, to: line.to });
  }
  spans.sort((a, b) => a.from - b.from);
  const joined: Span[] = [];
  for (const span of spans) {
    const last = joined[joined.length - 1];
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else joined.push({ ...span });
  }
  return joined;
}
