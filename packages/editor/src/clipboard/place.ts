// Where a converted paste goes (docs/research/paste.md, "Where the caret is"): a paste whose
// Markdown has blocks lands as blocks, whatever is around the caret.
//
// - In a paragraph, a paste that starts with a block other than a paragraph gets a blank line
//   before it when text comes before the caret, and one that ends with such a block a blank line
//   after it when text follows the caret. One paragraph joins the line; of several, the first
//   joins the line and the rest are blocks after it.
// - In a heading or a link, the first paragraph joins the line, flattened; the rest go after it.
// - In a list item or a quote, every line after the first takes the item's indent or the `> `.
// - In a table cell, the paste is one line, with `<br>` between paragraphs and `|` escaped.
//
// Code is the caller's: a paste there is text as it is.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { GFM, parser } from '@lezer/markdown';
import { parseClock, type ParseClock } from '../blocks/paste.ts';

const markdown = parser.configure(GFM);

/** A paste as one text for the caret, or as a part for the caret and a part for the line's end. */
type Placement = { text: string } | { text: string; rest: string; at: number };

/** The blocks of Markdown, each as written and whether it is a paragraph. */
function blocksOf(text: string): { text: string; paragraph: boolean; to: number }[] {
  const blocks: { text: string; paragraph: boolean; to: number }[] = [];
  for (let node = markdown.parse(text).topNode.firstChild; node; node = node.nextSibling) {
    blocks.push({
      text: text.slice(node.from, node.to),
      paragraph: node.name === 'Paragraph',
      to: node.to,
    });
  }
  return blocks;
}

const flat = (text: string) => text.replace(/\\?\n/g, ' ').trim();

/** The quote marks and list marker at the start of a line, with the marker as spaces. */
const LEADING = /^((?:[ \t]*>)*[ \t]*)((?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** A row of a table, its quote marks and indent aside: a line with a pipe that isn't escaped. */
const ROW = /^(?:[ \t]*>)*[ \t]*(?=\S)(?:[^\\|\n]|\\.)*\|/;

/** A table's delimiter row, with at least one pipe (`---` alone is a thematic break). */
const DELIMITER =
  /^(?:[ \t]*>)*[ \t]{0,3}(?=[^\n]*\|)\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** A heading's `#`s, after the line's quote marks and list marker. */
const ATX = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/;

/**
 * Whether line `number` is a row of a table, read from the lines: a row under the table's
 * delimiter row, or the header row above it. Where the parser hasn't reached the caret (#2109).
 */
function inTableByLines(state: EditorState, number: number): boolean {
  const { doc } = state;
  const text = (n: number) => doc.line(n).text;
  if (!ROW.test(text(number)) || DELIMITER.test(text(number))) return false;
  /** Whether the delimiter row `n` has a header row above it with as many cells. */
  const table = (n: number) =>
    n > 1 && ROW.test(text(n - 1)) && cells(text(n - 1)) === cells(text(n));
  if (number < doc.lines && DELIMITER.test(text(number + 1))) return table(number + 1);
  for (let n = number - 1; n >= 1; n--) {
    if (DELIMITER.test(text(n))) return table(n);
    if (!ROW.test(text(n))) return false;
  }
  return false;
}

/** A row's cells: its pipes that aren't escaped, the outer ones optional. */
function cells(row: string): number {
  const inner = row.replace(/^(?:[ \t]*>)*[ \t]*\|?/, '').replace(/(?<!\\)\|[ \t]*$/, '');
  return (inner.match(/(?<!\\)\|/g)?.length ?? 0) + 1;
}

/** The quote marks and list markers at the start of a line, nested in any order, and the space after. */
const CONTAINERS = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/**
 * What a line after the first takes to stay in the containers the caret's line is in, read from
 * the line up to the caret: its quote marks as they are, and each list marker as spaces (an item's
 * text starts after its marker; a task's box is text). In `- > quote` it is `  > `.
 */
function continuation(before: string): string {
  return CONTAINERS.exec(before)![0].replace(/[-+*]|\d{1,9}[.)]/g, (m) => ' '.repeat(m.length));
}

/** The quote marks at the start of a line, each with the one space it may take. */
const QUOTES = /^(?:[ \t]{0,3}>[ \t]?)*/;

/** A list item's marker, after up to 3 spaces. */
const MARKER = /^[ \t]{0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

/** A fence's opener: three or more backticks (with none in the info) or tildes. */
const FENCE = /^(?:(`{3,})(?!.*`)|(~{3,}))/;

/** The HTML blocks that end at a line holding their closer, not at a blank line, and the closer. */
const HTML_TO_CLOSER: [RegExp, RegExp][] = [
  [/^<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
];

/** The HTML blocks that end at a blank line: a known block tag, or (not in a paragraph) any tag. */
const HTML_TO_BLANK =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)/i;
const HTML_TAG_LINE =
  /^(?:<[A-Za-z][\w-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][\w-]*\s*>)\s*$/;

/**
 * Whether line `number` is inside a code fence, an HTML block or indented code, read from the
 * lines from `start`, the start of a block outside any of them (#2133). Where the parser hasn't
 * reached the caret, a paste there goes in as written, as code is the caller's. A list's own
 * indented lines are never taken for code here, nor a one-line comment, which the line reading
 * then reads as it would any line.
 */
function inRawByLines(state: EditorState, start: number, number: number): boolean {
  let fence: { mark: string; length: number } | null = null;
  let closer: RegExp | null = null;
  let toBlank = false;
  let code = false;
  let inList = false;
  let afterBlank = true;
  let inParagraph = false;
  let n = start;
  for (const text of state.doc.iterLines(start, number + 1)) {
    const last = n++ === number;
    // The common lines, quickly: blank, or prose that starts with a letter, outside code and HTML.
    if (!last && !fence && !closer && !toBlank && /^(?:$|[A-Za-z])/.test(text)) {
      if (text) {
        if (afterBlank) inList = false;
        code = false;
      }
      inParagraph = !!text;
      afterBlank = !text;
      continue;
    }
    const body = text.slice(QUOTES.exec(text)![0].length);
    const blank = body.trim() === '';
    const indent = /^[ \t]*/.exec(body)![0].replace(/\t/g, '    ').length;
    const trimmed = body.trimStart().replace(MARKER, '').trimStart();
    let raw = false;
    if (fence) {
      raw = true;
      const close = /^(`+|~+)[ \t]*$/.exec(trimmed);
      if (close && close[1]![0] === fence.mark && close[1]!.length >= fence.length) fence = null;
    } else if (closer) {
      raw = true;
      if (closer.test(body)) closer = null;
    } else if (toBlank && !blank) {
      raw = true;
    } else if (code && (blank || indent >= 4)) {
      raw = !blank;
    } else if (blank) {
      toBlank = false;
      code = false;
    } else if (indent >= 4 && !inList && !inParagraph) {
      raw = code = true;
    } else {
      code = false;
      toBlank = false;
      if (indent === 0 && afterBlank && !MARKER.test(body)) inList = false;
      if (MARKER.test(body)) inList = true;
      const open = FENCE.exec(trimmed);
      const html = indent < 4 ? body.trimStart() : '';
      const toCloser = html && HTML_TO_CLOSER.find(([opener]) => opener.test(html));
      if (open) {
        raw = true;
        const mark = open[1] ?? open[2]!;
        fence = { mark: mark[0]!, length: mark.length };
      } else if (toCloser) {
        // One line, opened and closed: kept to the line reading (a change's marks start lines).
        if (!toCloser[1].test(html.slice(2))) raw = !!(closer = toCloser[1]);
      } else if (html && (HTML_TO_BLANK.test(html) || (!inParagraph && HTML_TAG_LINE.test(html)))) {
        raw = toBlank = true;
      }
    }
    if (last) return raw;
    inParagraph = !raw && !blank && !/^[ \t]{0,3}#{1,6}(?:[ \t]|$)/.test(body);
    afterBlank = blank;
  }
  return false;
}

export function place(
  state: EditorState,
  text: string,
  from: number,
  to: number,
  clock: ParseClock = parseClock(),
): Placement {
  const line = state.doc.lineAt(from);
  const before = state.sliceDoc(line.from, from);
  // What follows the caret on its line, past the markers of changes, which are no text there.
  const after = state.sliceDoc(to, state.doc.lineAt(to).to).replace(/<!--[\s\S]*?-->/g, '');
  let inCell = false;
  let inHeading = false;
  let inLink = false;
  let inContainer = false;
  /** Where the heading or paragraph the caret is in ends. */
  let blockEnd: number | null = null;
  // Parsed to the caret's line first: the state's own tree covers only what the parser has reached,
  // which in a long document can end before the table, the heading or the item the paste is in
  // (#2091). A paste is no keystroke: it waits on the paste's one budget, which a paste of list
  // items before it has taken from. Where the parse still can't reach the line, the line is read
  // (#2109): a table's row by its pipes under a delimiter row, a heading by its `#`s, a list item
  // or a quote by its marker; a link isn't seen there.
  const lineEnd = state.doc.lineAt(to).to;
  const tree = ensureSyntaxTree(state, lineEnd, clock.left()) ?? syntaxTree(state);
  const leading = LEADING.exec(before);
  if (tree.length < lineEnd) {
    // Code and HTML are read first, from the last block the parse began, which is outside them:
    // a paste there is text as it is.
    const start = state.doc.lineAt(tree.topNode.lastChild?.from ?? 0).number;
    if (!inRawByLines(state, start, line.number)) {
      inCell = inTableByLines(state, line.number);
      // After an item's marker, or after the quote marks only: 4 spaces there are no heading.
      const marked = LEADING.exec(line.text)!;
      const head = marked[2] !== undefined ? marked[0] : QUOTES.exec(line.text)![0];
      inHeading = !inCell && ATX.test(line.text.slice(head.length));
      if (inHeading) blockEnd = line.to;
      inContainer = !!leading && (leading[1]!.includes('>') || leading[2] !== undefined);
    }
  } else {
    for (
      let node: { name: string; to: number; parent: unknown } | null = tree.resolveInner(from, -1);
      node;
      node = node.parent as typeof node
    ) {
      if (node.name === 'TableCell' || node.name === 'TableHeader') inCell = true;
      else if (/^(?:ATX|Setext)Heading/.test(node.name)) {
        inHeading = true;
        blockEnd ??= node.to;
      } else if (node.name === 'Link' || node.name === 'Image') inLink = true;
      else if (node.name === 'Paragraph') blockEnd ??= node.to;
      else if (node.name === 'ListItem' || node.name === 'Blockquote') inContainer = true;
    }
  }
  const blocks = blocksOf(text);

  if (inCell) {
    const cell = blocks
      .map((block) => block.text.replace(/\\?\n/g, '<br>'))
      .join('<br>')
      .replace(/(?<!\\)\|/g, '\\|');
    return { text: cell };
  }

  const prefix = inContainer ? continuation(before) : '';
  const quoted = prefix.includes('>');
  /**
   * Whether a row is already set in the container, and is kept as it is: in a quote, a row that
   * starts with a quote mark; in an item, a row indented at all, which its writer indented for some
   * item (#1964).
   */
  const carries = (row: string) => (quoted ? /^[ \t]*>/ : /^[ \t]/).test(row);
  /**
   * Rows after the first stay in the container: its indent or `> `, and `>` alone on a blank row of
   * a quote. A row that already starts with them is left as it is: a quote copied from elsewhere
   * isn't quoted twice, nor lines indented for the item indented again (#1964, #2191).
   */
  const contained = (rows: string[], keepLast: boolean) => {
    if (!prefix) return rows.join('\n');
    const blank = quoted ? prefix.trimEnd() : '';
    return rows
      .map((row, i) =>
        i === 0 || (row.trim() && carries(row))
          ? row
          : row.trim() || (keepLast && i === rows.length - 1)
            ? prefix + row
            : blank,
      )
      .join('\n');
  };

  if (inHeading || inLink) {
    const first = blocks[0]?.paragraph ? blocks[0] : null;
    const rest = text.slice(first ? first.to : 0).trim();
    if (!rest) return { text: flat(text) };
    // The rest goes after the whole heading (past a Setext underline) or paragraph.
    const end = state.doc.lineAt(blockEnd ?? to).to;
    const next =
      state.doc.lines > state.doc.lineAt(end).number
        ? state.doc.line(state.doc.lineAt(end).number + 1)
        : null;
    const nextText = next ? next.text.replace(LEADING, '').trim() : '';
    return {
      text: first ? flat(first.text) : '',
      rest: contained(`\n\n${rest}${nextText ? '\n' : ''}`.split('\n'), false),
      at: end,
    };
  }

  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  const textBefore = before.slice(leading && inContainer ? leading[0].length : 0).trim() !== '';
  let result = text;
  if (first && !first.paragraph && textBefore) result = `\n\n${result}`;
  if (last && !last.paragraph && after.trim() !== '') result = `${result}\n\n`;
  // A last row that is empty is the start of the text that followed the caret.
  result = contained(result.split('\n'), true);
  return { text: result };
}
