// How deep the parse nests quotes and lists (#2258). Each `> `, `- ` or `1. ` at the start of a line
// opens a block inside the one before, and the parse holds every open block. One line of a million
// characters of `> > > …` opened half a million, and the parse's memory grew past 4 GB; a line of
// `1. 1. 1. …` costs each new item a scan of the line before it, and 333,333 of them parsed for
// minutes. CommonMark sets no depth, and no document a person writes comes near one.
//
// Past `MAX_DEPTH` open blocks, the rest of the line is a paragraph inside the deepest block: its
// markers are its text, drawn as typed. The bound reads the text alone, never a clock, so the same
// file always parses the same way. The text itself is never touched: a file over the bound opens,
// shows and saves byte for byte as it is.

import type { BlockContext, Line, MarkdownConfig } from '@lezer/markdown';

/** The most quotes and lists the parse holds open at once (a list and its item count as two). */
export const MAX_DEPTH = 100;

const space = (code: number) => code === 32 || code === 9 || Number.isNaN(code);
const digit = (code: number) => code >= 48 && code <= 57;

/** Whether the line, where it stands, opens a quote or a list item: `>`, `-`, `+`, `*`, `1.`, `1)`.
 * A thematic break (`- - -`, `***`) opens nothing, and is left to its own parser. */
function opensBlock(line: Line): boolean {
  const { text, pos, next } = line;
  if (next === 62 /* > */) return true;
  if ((next === 45 || next === 43 || next === 42) /* - + * */ && space(text.charCodeAt(pos + 1))) {
    return !/^([-*_])([ \t]*\1){2,}[ \t]*$/.test(text.slice(pos));
  }
  let end = pos;
  while (end < text.length && end - pos < 9 && digit(text.charCodeAt(end))) end++;
  const mark = text.charCodeAt(end);
  return end > pos && (mark === 46 || mark === 41) /* . ) */ && space(text.charCodeAt(end + 1));
}

/** At the bound, a line that would open one more block is a paragraph, to its end. */
function holdDepth(cx: BlockContext, line: Line): boolean {
  // The document itself is the first block on the stack.
  if (cx.depth - 1 < MAX_DEPTH || line.indent - line.baseIndent >= 4 || !opensBlock(line)) {
    return false;
  }
  const from = cx.lineStart + line.pos;
  const rest = line.text.slice(line.pos);
  cx.addElement(cx.elt('Paragraph', from, from + rest.length, cx.parser.parseInline(rest, from)));
  cx.nextLine();
  return true;
}

/** The parse holds at most `MAX_DEPTH` quotes and lists open at once. */
export const boundedNesting: MarkdownConfig = {
  parseBlock: [{ name: 'BoundedNesting', before: 'IndentedCode', parse: holdDepth }],
};
