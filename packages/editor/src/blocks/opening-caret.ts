// Where the caret is when a file opens (#2229): at the start of the first block's text, past its
// Markdown markers, so that the first letters typed go into the heading, the quote or the item the
// file starts with, not in front of its `#`, `>` or `-`, where they would make it another block.

import { ensureSyntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { viewModeField } from '../tracked/field.ts';
import { calloutHead } from '../tracked/typing.ts';
import { continuation, textStart } from './edits.ts';
import { type Block, firstBlock, neighbours, throughNextBlock } from './structure.ts';

/** A fence that opens a code block, after its containers' syntax. */
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
/** A line that is a closing fence alone, after any quote markers and indentation. */
const CLOSER = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;
/** A table row's leading pipe and the spaces after it, up to the first cell's text. */
const ROW_START = /^\|?[ \t]*/;
/** A table's alignment row, alone: no table without a header above it, and no text to type in. */
const ALIGN_ROW = /^\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** A footnote's definition, `[^1]: `, which the parse reads as a paragraph. */
const FOOTNOTE = /^\[\^[^\]]+\]:/;
/** A Quarto div's closing fence. */
const DIV_CLOSER = /^:{3,}[ \t]*$/;
/** A byte-order mark and a heading's `#`s after it, which the parse reads as a paragraph. */
const BOM_HEADING = /^\uFEFF[ ]{0,3}#{1,6}[ \t]+/;
/** A first block's markers, read from its text alone, for a file whose parse would take too long. */
const MARKERS =
  /^[ \t]*(?:(?:>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+)[ \t]*)*(?:#{1,6}[ \t]+|\|[ \t]*)?/;

/** Front matter's opening fence, and the closing one it takes. */
const FRONT_MATTER = /^(---|\+\+\+)[ \t]*$/;

/**
 * How much of a file's start the parse reads when it opens, in characters from its first line with
 * text: the blocks the caret looks at, and the block after each, all end within it. A count of the
 * text, never a time, so that where the caret opens depends on the file alone. At 40,000, the
 * densest first block measured (inline syntax all through) opens in about 80 ms (#2275).
 */
export const OPENING_CHARS = 40_000;
/** How many blocks that take no text the caret passes over, at most, for one that does. */
const PASSED_OVER = 20;

/**
 * The caret for a file that has just opened, in the view it opened in. Plain shows the file as it
 * is, so its start is the file's start. Elsewhere it is where the first block that takes text
 * starts its text, so that typing at once goes into it and never unmakes a block (#2229, #2257):
 *
 * - a paragraph, a heading, a quote, an item, a task: past its markers, where Home puts the caret
 *   (`textStart`): inside an insertion that starts its text, and in front of a comment's anchor;
 * - a callout (a GitHub alert's `> [!NOTE]`, a Quarto div's `:::` fence): the line under its head,
 *   where its text starts; one with no text under its head takes none;
 * - a table: in its first cell; a fenced code block: at the start of its first line of code;
 *   indented code: at its first character;
 * - blocks that take no text are passed over, for the next block: front matter, a rule, HTML,
 *   display math, a link's or a footnote's definition, a code block with no line of code, an
 *   alignment row alone, an item with no text on its marker's line. With no block after them, the
 *   caret is where it would be with none passed over: the line after front matter, the start of
 *   any other.
 *
 * A file that starts with a byte-order mark and a heading opens past the heading's `#`s, which
 * Markdown reads as a heading there and the parse does not. An empty file, and one with nothing
 * but the ledger, opens at 0.
 *
 * The parse reads no more than `OPENING_CHARS` of the file's start, and has no time limit: a block
 * it would have to read past that (a file that starts with a huge table, or a paragraph of
 * thousands of lines, would keep the window from showing) is not parsed at open, and the caret is
 * put by the first line's markers alone (`MARKERS`); the parse goes on in the background. Where the
 * caret opens never depends on how busy the machine is (#2257).
 */
export function openingCaret(state: EditorState): number {
  if (state.field(viewModeField, false) === 'raw') return 0;
  const n = firstLine(state, 1);
  const start = n > state.doc.lines ? state.doc.length : state.doc.line(n).from;
  /** Whether the parse reads past the block at `pos` and the next within `OPENING_CHARS` of
   * `start`, and has read there (with no time limit, so it always has). */
  const parsed = (pos: number) =>
    !tooLong(state, start, pos) &&
    !!ensureSyntaxTree(state, throughNextBlock(state, pos), Infinity);
  if (!parsed(start)) return byMarkers(state);
  const bom = BOM_HEADING.exec(state.doc.lineAt(0).text);
  if (bom) return bom[0].length;
  const first = firstBlock(state);
  if (!first) return 0;
  let block: Block | null = first;
  for (let passed = 0; block && passed <= PASSED_OVER; passed++) {
    const at = caretIn(state, block);
    if (at !== null) return at;
    // The next block is found by parsing it and the block after it: both within the cap, read from
    // the next block's own start (a short block and then a long one would be read whole).
    const after = firstLine(state, state.doc.lineAt(block.lines.to).number + 1);
    if (after > state.doc.lines) break;
    if (!parsed(block.lines.to) || !parsed(state.doc.line(after).from)) break;
    block = neighbours(state, block).next;
  }
  // Nothing after the blocks passed over that takes text: the first's place.
  if (first.kind === 'front-matter') return Math.min(first.lines.to + 1, state.doc.length);
  return first.text.from;
}

/** Where typing at once goes into `block`'s text, or null for a block that takes no text there. */
function caretIn(state: EditorState, block: Block): number | null {
  switch (block.kind) {
    case 'paragraph':
    case 'heading': {
      const head = state.doc.lineAt(block.text.from);
      if (block.kind === 'paragraph') {
        // The head from its quote's `>` on: an alert in an item is `- > [!NOTE]`.
        const quote = block.containers.find((container) => container.kind === 'quote');
        const callout = calloutHead(
          state,
          state.sliceDoc(quote?.prefix.from ?? head.from, head.to),
        );
        if (callout !== null && (callout === '' || block.containers.at(-1)?.kind === 'quote')) {
          return underHead(state, block, head.number);
        }
        const text = state.sliceDoc(block.text.from, block.text.to);
        if (FOOTNOTE.test(text) || (!text.includes('\n') && ALIGN_ROW.test(text))) return null;
      }
      // An item's marker with its text on the next line: the marker's line takes none.
      if (block.text.from === block.text.to && block.containers.length) return null;
      return textStart(state, block);
    }
    case 'table':
      return firstCell(state, block);
    case 'code': {
      const at = firstCodeLine(state, block);
      return at === block.text.from && FENCE.test(state.doc.lineAt(at).text) ? null : at;
    }
    default:
      return null;
  }
}

/** The start of a callout's text, on the line under its head; null for a head with none. */
function underHead(state: EditorState, block: Block, head: number): number | null {
  const { doc } = state;
  if (head >= doc.lines || doc.line(head + 1).from > block.lines.to) return null;
  const next = doc.line(head + 1);
  const syntax = continuation(state, block);
  const lead = next.text.startsWith(syntax) ? syntax.length : 0;
  if (DIV_CLOSER.test(next.text.slice(lead))) return null;
  return next.from + lead;
}

/**
 * Whether the block at `pos` and the block after it end more than `OPENING_CHARS` past `from`, read
 * from the text by its blank lines: the parse finishes a block in one step (a paragraph, a table),
 * so the end of the block it must read is where it stops, and a file whose first blocks reach that
 * far is not parsed at open.
 */
export function tooLong(state: EditorState, from: number, pos: number): boolean {
  const { doc } = state;
  const limit = from + OPENING_CHARS;
  // From the first line that isn't blank: blank lines cost the parse little.
  const start = doc.line(Math.min(doc.lines, firstLine(state, doc.lineAt(pos).number)));
  let runs = 0;
  // The first line opens a block, as a line after a blank one does.
  let blank = true;
  // A fence's or an HTML block's end, which blank lines inside it are not: it is read whole.
  let until: RegExp | null = null;
  for (let n = start.number; n <= doc.lines; n++) {
    const line = doc.line(n);
    const now = /^[ \t]*$/.test(line.text);
    // Blank lines after the blocks cost the parse nothing: a block that ends at the cap is in it.
    if (line.to > limit && (!now || until)) return true;
    if (until) {
      if (until.test(line.text)) until = null;
      blank = false;
      continue;
    }
    if (blank && !now) {
      until = blockEnd(line.text);
      if (until) {
        blank = false;
        continue;
      }
    }
    // Out of the block at `pos`, then out of the next: both read.
    if (now && !blank && ++runs === 2) return false;
    blank = now;
  }
  return false;
}

/** The quote markers a line starts with, each with its space. */
const QUOTES = /^(?:[ \t]*>[ \t]?)*/;
/** The container markers a line starts with, in any nesting and order: quotes', items' (an
 * ordered one's, and a task's box), each with its space. */
const CONTAINERS = /^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX\]][ \t]+)?))*/;
/** A fence's opener, after its containers' markers. */
const OPENER = /^ {0,3}(`{3,}|~{3,})/;
/** A thematic break, after its quotes' markers. */
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/**
 * The end of the block that the line `text` opens, when blank lines don't end it: a fence's
 * closer, or an HTML block's (CommonMark's kinds 1 to 5); null for any other.
 */
function blockEnd(text: string): RegExp | null {
  const rest = text.slice(CONTAINERS.exec(text)![0].length);
  const fence = OPENER.exec(rest)?.[1];
  if (fence) return closerOf(fence);
  const html =
    /^ {0,3}<(?:(pre|script|style|textarea)\b|(!--)|(\?)|(![A-Za-z])|(!\[CDATA\[))/i.exec(rest);
  if (!html) return null;
  const end = html[1]
    ? new RegExp(`</${html[1]}>`, 'i')
    : html[2]
      ? /-->/
      : html[3]
        ? /\?>/
        : html[4]
          ? />/
          : /\]\]>/;
  // Closed on its own line: no more to follow.
  return end.test(rest.slice(html[0].length)) ? null : end;
}

/**
 * The caret by the text alone, for a file whose first blocks are too long to parse at open: past
 * the blank lines and the front matter at the start, the first line's markers (a quote's, an
 * item's, a heading's `#`s, a table row's pipe).
 */
function byMarkers(state: EditorState): number {
  const { doc } = state;
  let n = firstLine(state, 1);
  const fence = n <= doc.lines ? FRONT_MATTER.exec(doc.line(n).text)?.[1] : undefined;
  if (fence && n === 1) {
    let close = n + 1;
    while (close <= doc.lines && doc.line(close).text.trimEnd() !== fence) close++;
    // Left open: no front matter, a rule and what follows it.
    if (close <= doc.lines) n = firstLine(state, close + 1);
    else return 0;
  }
  let passed = false;
  for (;;) {
    if (n > doc.lines) return fence || passed ? doc.length : 0;
    const line = doc.line(n);
    const quotes = QUOTES.exec(line.text)![0];
    // A rule takes no text: none of its characters are markers to pass (`* * *` is no item).
    if (RULE.test(line.text.slice(quotes.length))) return line.from;
    const prefix = CONTAINERS.exec(line.text)![0];
    const opener = OPENER.exec(line.text.slice(prefix.length))?.[1];
    if (!opener || !FENCE.test(line.text.slice(prefix.length))) {
      return line.from + (MARKERS.exec(line.text)?.[0].length ?? 0);
    }
    // A fence: on the code's first line, past that line's own containers (as far as the fence's
    // reach), as the parse would put it.
    if (n === doc.lines) return line.to;
    const next = doc.line(n + 1);
    const inside = /^[ \t>]*/.exec(next.text)![0].slice(0, prefix.length);
    // An empty fence takes no text: the block after it.
    if (closerOf(opener).test(next.text.slice(inside.length))) {
      n = firstLine(state, n + 2);
      passed = true;
      continue;
    }
    return next.from + inside.length;
  }
}

/** The line that closes a fence opened with `opener`, after its containers. */
function closerOf(opener: string): RegExp {
  return new RegExp(`^[ \\t>]*${opener[0] === '`' ? '`' : '~'}{${opener.length},}[ \\t]*$`);
}

/** The number of the first line from line `n` on that isn't blank; past the last line for none. */
function firstLine(state: EditorState, n: number): number {
  const { doc } = state;
  if (n > doc.lines) return n;
  // The text searched a piece at a time: a file can start with a million blank lines.
  for (let from = doc.line(n).from; from < doc.length; from += CHUNK) {
    const at = doc.sliceString(from, from + CHUNK).search(/[^ \t\n]/);
    if (at >= 0) return doc.lineAt(from + at).number;
  }
  return doc.lines + 1;
}

/** How much of the text `firstLine` reads at a time. */
const CHUNK = 65_536;

/** The start of a table's first cell's text: past the row's pipe and the spaces after it. */
function firstCell(state: EditorState, block: Block): number {
  const line = state.doc.lineAt(block.text.from);
  const rest = state.sliceDoc(block.text.from, line.to);
  return block.text.from + (ROW_START.exec(rest)?.[0].length ?? 0);
}

/** The start of a fenced code block's first line of code, past its containers' syntax. */
function firstCodeLine(state: EditorState, block: Block): number {
  const { doc } = state;
  const first = doc.lineAt(block.text.from);
  if (!FENCE.test(state.sliceDoc(block.text.from, first.to))) return block.text.from;
  const last = doc.lineAt(block.lines.to);
  // The last line is code in a block left open, and its closing fence in one that is closed.
  const closed = last.number > first.number && CLOSER.test(last.text);
  if (first.number + (closed ? 1 : 0) >= last.number) return block.text.from;
  const next = doc.line(first.number + 1);
  const syntax = continuation(state, block);
  const text = state.sliceDoc(next.from, next.from + syntax.length);
  return next.from + (syntax && text === syntax ? syntax.length : 0);
}
