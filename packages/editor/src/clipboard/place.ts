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
  if (number < doc.lines && DELIMITER.test(text(number + 1))) return true;
  for (let n = number - 1; n >= 1; n--) {
    if (DELIMITER.test(text(n))) return true;
    if (!ROW.test(text(n))) return false;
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
  const after = state.sliceDoc(to, state.doc.lineAt(to).to);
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
    inCell = inTableByLines(state, line.number);
    inHeading = !inCell && ATX.test(line.text.slice(LEADING.exec(line.text)?.[0].length ?? 0));
    if (inHeading) blockEnd = line.to;
    inContainer = !!leading && (leading[1]!.includes('>') || leading[2] !== undefined);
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

  const prefix = inContainer && leading ? leading[1]! + ' '.repeat(leading[2]?.length ?? 0) : '';
  /** Rows after the first stay in the container: its indent or `> `. */
  const contained = (rows: string[], keepLast: boolean) => {
    if (!prefix) return rows.join('\n');
    const blank = prefix.includes('>') ? prefix.trimEnd() : '';
    return rows
      .map((row, i) =>
        i === 0 ? row : row.trim() || (keepLast && i === rows.length - 1) ? prefix + row : blank,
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
