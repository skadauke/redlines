// An HTML block in a quote ends at the quote's blank line (#1904), as CommonMark ends it, and as
// GitHub reads it. Lezer ends the HTML blocks that a blank line ends (CommonMark's kinds 6 and 7:
// `<p align="center">`, `<div>`, a tag alone on its line) when a line's whole text is blank, and a
// blank line of a quote is `>`: so an HTML block in a quote went on to the quote's end, and held
// every block after it, a picture, a quote in the quote, drawn as its source. The parser here
// reads the same blocks the same way, in a quote or a list item, but takes a line that is blank
// after its quote's marks for the end. At the top level, Lezer's own parser is left to read them.

import type { BlockContext, Element, Line, MarkdownConfig } from '@lezer/markdown';
import { pushAll } from '../many.ts';

/** The starts of the HTML blocks that a blank line doesn't end (CommonMark's kinds 1 to 5), as
 * Lezer's own parser reads them: those are left to it. */
const OTHER_STARTS = [
  /^<(?:script|pre|style|textarea)(?:\s|>|$)/i,
  /^\s*<!--/,
  /^\s*<\?/,
  /^\s*<![A-Z]/,
  /^\s*<!\[CDATA\[/,
];

/** The starts of the HTML blocks that a blank line ends (kinds 6 and 7), as Lezer reads them. */
const BLANK_ENDED = [
  /^\s*<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i,
  /^\s*(?:<\/[a-z][\w-]*\s*>|<[a-z][\w-]*(\s+[a-z:_][\w-.]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*>)\s*$/i,
];

function quotedHtml(cx: BlockContext, line: Line): boolean {
  // At the top level (no container's marks before the text), Lezer's own parser is right.
  if (line.basePos === 0 || line.next !== 60 /* '<' */) return false;
  const rest = line.text.slice(line.pos);
  if (OTHER_STARTS.some((start) => start.test(rest))) return false;
  if (!BLANK_ENDED.some((start) => start.test(rest))) return false;
  const from = cx.lineStart + line.pos;
  // The marks of the containers on the block's lines after the first, which the block holds.
  const marks: Element[] = [];
  // The first line has text; each line after it is the block's until one the containers don't go
  // on to, or one that is blank after their marks, which ends it and isn't its own.
  while (cx.nextLine()) {
    if ((line as unknown as { depth: number }).depth < cx.depth) break;
    if (line.next < 0) break;
    pushAll(marks, line.markers);
  }
  cx.addElement(cx.elt('HTMLBlock', from, cx.prevLineEnd(), marks));
  return true;
}

/** The parse of an HTML block in a quote, which its quote's blank line ends. */
export const quotedHtmlBlocks: MarkdownConfig = {
  parseBlock: [{ name: 'QuotedHTMLBlock', before: 'HTMLBlock', parse: quotedHtml }],
};
