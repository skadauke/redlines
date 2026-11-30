// The tint of a comment or a highlight is one band for each line of its text (#1570). A range over
// list items began at each line's start, and drew its tint over what the line draws before its text:
// the indent, and the marker where a bullet is. The comment's own tint and the darker one of its
// selected note were two boxes there, side by side, beside a band of text with none. Each line's
// piece begins where its text does.

import type { Text } from '@codemirror/state';

/** What a line draws before its text: its indent, a quote's marks, a list's marker and a task's box. */
const PREFIX = /^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/**
 * The pieces of `[from, to]` that a tint covers: a piece for each line it reaches, from the start of
 * that line's text (a range that begins inside a line has begun after the line's prefix) to the end
 * of the line or of the range. No line break is in a piece, and a line with nothing after its prefix
 * has none.
 */
export function tintRanges(doc: Text, from: number, to: number): { from: number; to: number }[] {
  const pieces: { from: number; to: number }[] = [];
  let position = from;
  while (position <= to) {
    const line = doc.lineAt(position);
    const end = Math.min(to, line.to);
    const start =
      position === line.from
        ? Math.max(position, line.from + (PREFIX.exec(line.text)?.[0].length ?? 0))
        : position;
    if (start < end) pieces.push({ from: start, to: end });
    position = line.to + 1;
  }
  return pieces;
}
