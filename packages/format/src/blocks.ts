// The lines and blocks of a Markdown file, as far as marker placement needs them (format §3.2 to
// §3.4, §3.8): what a line's container prefix is, whether a position starts a block or only a
// wrapped line, the form of a mark that starts a block (the opener alone on the line before it),
// the break that a `split` stands for, and where front matter ends. This is not a Markdown
// parser: it knows prefixes, bullets, quotes, ATX headings, fences, rules and table rows.

import { definitionAt } from './definitions.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import type { DocView, MarkRange, Range, Segment } from './types.ts';

/** What may come before a marker on its line without the marker starting the line's content:
 * indentation, block quote markers, list bullets and checkboxes (format §3.2). A checkbox is the
 * last: what follows it is the task's text, a bullet as much as a word (#1980). */
export const CONTAINER_PREFIX =
  /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*(?:[ \t]*\[[ xX]\](?=[ \t]))?[ \t]*$/;

/** The container prefix at the start of a line, as long as it goes. */
const PREFIX_START =
  /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*(?:[ \t]*\[[ xX]\](?=[ \t]))?[ \t]*/;

/** The prefix of a line as a break takes it: the tokens, and one space after the last. */
const BREAK_PREFIX =
  /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*(?:[ \t]*\[[ xX]\](?=[ \t]))?[ \t]?/;

/** A list marker and the spaces after it. */
const LIST_MARKER = /(?:[-*+]|\d{1,9}[.)])[ \t]+/g;
const CHECKBOX = /\[[ xX]\][ \t]+/g;
/** A prefix that ends in a bullet, so that the text after it is a list item's first block. */
const ENDS_IN_BULLET = /(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;
/** A bullet anywhere in a prefix. */
const HAS_BULLET = /(?:^|[\s>])(?:[-*+]|\d{1,9}[.)])[ \t]/;
const ATX_PREFIX = /^#{1,6}[ \t]+/;
/** Lines that start a block, even right after a line of a paragraph. An ordered list item is not
 * here: it interrupts a paragraph only when it starts with 1 (`startsList`). */
const BLOCK_SYNTAX =
  /^(?:[-*+](?:[ \t]|$)|>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/;
/** The first list marker of a line, after its quote markers: a bullet, or the number of an ordered
 * item. */
const FIRST_MARKER = /^(?:[ \t]*>)*[ \t]*(?:([-*+])|(\d{1,9})[.)])(?=[ \t]|$)/;
const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;

/** The opener of a segment with its carrier: all that goes when the opener goes. */
export function openerRange(segment: Segment): Range {
  return { from: segment.open.from, to: segment.carrier?.to ?? segment.open.to };
}

/** Where the marker that starts at `from` ends: after its `-->`. A payload never holds one. */
export function markerEnd(text: string, from: number): number {
  return text.indexOf('-->', from) + 3;
}

/** How far back `lineStart` looks for a line break before it asks an index of them. */
const NEAR = 256;

/**
 * The line breaks of one text, found once, for a reader that asks where a line starts for many
 * positions of a very long line (the old text of a large deletion is one, its line breaks written as
 * escapes): a search back from each costs the line's length.
 */
export class LineIndex {
  private breaks: number[] | null = null;
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  /** Where the line that holds `position` starts. */
  start(position: number): number {
    if (!this.breaks) {
      const breaks: number[] = [];
      const { text } = this;
      for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) breaks.push(at);
      this.breaks = breaks;
    }
    const { breaks } = this;
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (breaks[middle]! < position) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? 0 : breaks[low - 1]! + 1;
  }
}

/** Where the line that holds `position` starts (by `index` when the line is long). */
export function lineStart(text: string, position: number, index?: LineIndex): number {
  if (position === 0) return 0;
  const near = Math.max(0, position - NEAR);
  for (let at = position - 1; at >= near; at--) if (text.charCodeAt(at) === 10) return at + 1;
  if (near === 0) return 0;
  return index ? index.start(position) : text.lastIndexOf('\n', position - 1) + 1;
}

/** What may stand before a marker on its line, as a character (`CONTAINER_PREFIX`'s own). */
const PREFIX_CHAR = /[ \t>\-*+0-9.)[\]xX]/;

/**
 * Whether the text from `start` to `from`, without its markers, can be a container prefix at all:
 * false at the first character outside the markers that no prefix holds, which on a long line
 * of text is the first, so that no marker on it reads the line before it again.
 */
function mayBePrefix(text: string, start: number, from: number): boolean {
  for (let at = start; at < from;) {
    if (text.startsWith('<!--', at)) {
      const close = text.indexOf('-->', at + 4);
      if (close !== -1 && close + 3 <= from) {
        at = close + 3;
        continue;
      }
    }
    if (!PREFIX_CHAR.test(text[at]!)) return false;
    at++;
  }
  return true;
}

/** Where the line after the one that holds `position` starts, past its line break (`\r\n` too), or
 * past the end of the text on the last line. */
export function nextLineStart(text: string, position: number): number {
  const newline = text.indexOf('\n', position);
  return newline === -1 ? text.length + 1 : newline + 1;
}

/** Where the line that holds `position` ends: before its line break. */
export function lineEnd(text: string, position: number): number {
  const newline = text.indexOf('\n', position);
  if (newline === -1) return text.length;
  return newline > 0 && text[newline - 1] === '\r' ? newline - 1 : newline;
}

/** How many characters of the line are its container prefix. */
export function prefixLength(line: string): number {
  return PREFIX_START.exec(line)?.[0].length ?? 0;
}

/**
 * The prefix of the lines that follow the first line of a block: the prefix of that line, with the
 * list marker replaced by spaces, because the next lines of a list item are indented to its content
 * column. A checkbox belongs to the text, not to the indentation.
 */
export function continuationPrefix(prefix: string): string {
  // A marker's width is the columns it spans, where a tab goes on to the next tab stop of four
  // (CommonMark): `-\t` has its content at column 4, not 2.
  const columns = (text: string, from = 0) => {
    let column = from;
    for (const c of text) column = c === '\t' ? column + 4 - (column % 4) : column + 1;
    return column;
  };
  return prefix
    .replace(LIST_MARKER, (marker, offset: number) => {
      const start = columns(prefix.slice(0, offset));
      return ' '.repeat(columns(marker, start) - start);
    })
    .replace(CHECKBOX, '');
}

/**
 * What goes after the opener of a mark that starts a block, between it and the block's text, when
 * the opener stands alone on the line before the block (format §3.3): a line break, a blank line
 * (not after a bullet, where it would make the list loose, nor further down a run of such lines),
 * and the prefix of the block's lines. `prefix` is what comes before the opener on its line.
 */
export function scaffold(prefix: string, eol: string, tight = false): string {
  const next = continuationPrefix(prefix);
  return tight || ENDS_IN_BULLET.test(prefix) ? eol + next : eol + prefix.trimEnd() + eol + next;
}

/** A line that has nothing but its prefix in it. */
function isBlank(line: string): boolean {
  return /^[ \t>]*$/.test(line);
}

/**
 * Where the carrier of an opener ends. An opener that is alone on its line, after the container
 * prefix, stands for a mark that starts the block that follows (format §3.3). The line break, the
 * blank line and the prefix of the block's first line that follow it are part of that form, not
 * text, and go with the marker wherever it goes. `[from, to)` is the marker. Returns `to` when
 * the opener has no carrier: there is text after it on its line, or text before it other than
 * markers, or no block follows.
 */
export function carrierEnd(text: string, from: number, to: number, index?: LineIndex): number {
  const start = lineStart(text, from, index);
  if (!mayBePrefix(text, start, from)) return to;
  // Markers may stand in front of the opener on its line: where the mark of one ends and another
  // starts a block, the closer of the first is in front of the opener of the second.
  const before = text.slice(start, from).replace(/<!--.*?-->/g, '');
  if (!CONTAINER_PREFIX.test(before)) return to;
  const end = lineEnd(text, to);
  if (text.slice(to, end).trim() !== '') return to;
  let position = text.indexOf('\n', to);
  if (position === -1) return to;
  position++;
  const first = position;
  // The blank lines, then the first line of the block.
  for (;;) {
    const next = text.indexOf('\n', position);
    if (next === -1 || !isBlank(text.slice(position, next).replace(/\r$/, ''))) break;
    position = next + 1;
  }
  if (position >= text.length) return to;
  const prefix = continuationPrefix(before);
  let matched = 0;
  while (matched < prefix.length && text[position + matched] === prefix[matched]) matched++;
  // A block is in the container only with its whole prefix. Past a blank line no lazy line goes on
  // a paragraph; and the opener's own line, a marker alone, is an HTML block, which takes no lazy
  // line either. A block outside it (a heading after a list whose last item's text is all deleted,
  // the next item of the list) is no block the opener starts: the opener has no carrier there
  // (#1445, #1508). Not for the first item of a list right under a line of text, with no blank
  // line after it: Markdown has no empty item there (#1509), so the line after it is read as its
  // text, as it was, and a decision that would leave it empty is refused (`movedPhantoms`).
  if (
    !holdsPrefix(text.slice(position, lineEnd(text, position)), prefix) &&
    (position > first ||
      start === 0 ||
      !itemUnderText(text.slice(lineStart(text, start - 1), start).replace(/\r?\n$/, ''), before))
  ) {
    return to;
  }
  return position + matched;
}

/** A line's container prefix: quote markers, list markers and indentation. */
const LINE_PREFIX_START = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/**
 * Whether a line whose prefix is `before`, ending in a list marker, is the first item of its list
 * right under `line`, the line above it, when that is a line of text (a parent item's, or a
 * paragraph's): an item that Markdown can't hold empty, since an empty bullet there is the setext
 * underline of the text and an empty number more of it (#1509). Markers are no text of a line.
 */
export function itemUnderText(line: string, before: string): boolean {
  if (!/(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(before)) return false;
  const above = line.replace(/<!--[^]*?-->/g, '').replace(/\r$/, '');
  const prefix = LINE_PREFIX_START.exec(above)![0];
  const rest = above.slice(prefix.length).trim();
  if (rest === '' || /^(?:#{1,6}(?:[ \t]|$)|(?:[-*_=][ \t]*){2,}$|`{3,}|~{3,}|<|\|)/.test(rest)) {
    return false;
  }
  const shape = (prefix: string) => prefix.replace(/\d+/g, '#');
  return shape(prefix) !== shape(before);
}

/** `text` with each tab spread to the next stop of four columns (CommonMark §2.2), from column 0. */
function spreadTabs(text: string): string {
  let out = '';
  for (const c of text) out += c === '\t' ? ' '.repeat(4 - (out.length % 4)) : c;
  return out;
}

/**
 * Whether `line` starts with the whole container prefix `prefix` (`continuationPrefix`), counted in
 * columns as CommonMark counts them, a tab to the next stop of four (§2.2, §5.2): `\tThree.` is in
 * an item whose text starts at column 2.
 */
export function holdsPrefix(line: string, prefix: string): boolean {
  const lead = spreadTabs(/^[ \t>]*/.exec(line)?.[0] ?? '');
  return lead.startsWith(spreadTabs(prefix));
}

/** A setext underline, after the container prefix of its line. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * The line break that ends the setext underline that the line at `position` of `rest` is, when it
 * is one in the container of the line before (`linePrefix`) and a blank line follows it: the break
 * of a split at the end of a setext heading's text holds the underline that the first half of the
 * heading gets (format §3.4). Undefined where the line is no such underline.
 */
function underlineBreak(linePrefix: string, rest: string, position: number): number | undefined {
  const end = rest.indexOf('\n', position);
  if (end === -1) return undefined;
  const line = rest.slice(position, end).replace(/\r$/, '');
  const container = continuationPrefix(linePrefix);
  if (!line.startsWith(container) || !UNDERLINE.test(line.slice(container.length))) {
    return undefined;
  }
  const after = rest.indexOf('\n', end + 1);
  if (after === -1 || !isBlank(rest.slice(end + 1, after).replace(/\r$/, ''))) return undefined;
  return end;
}

/** Past the setext underline that the line at `position` of `rest` is, with its line break, when
 * the break holds it (`underlineBreak`). Otherwise `position`. */
function pastUnderline(linePrefix: string, rest: string, position: number): number {
  const end = underlineBreak(linePrefix, rest, position);
  return end === undefined ? position : end + 1;
}

/**
 * Where the setext underline that the break at `start` holds ends, before its line break, or
 * undefined where the break holds none (`breakLength`). The break is what stands between two
 * blocks, and a block after the heading is deleted with it (format §3.4), but the underline is the
 * heading's own, and no marker may stand behind it (format §3.1): a deletion that took it into the
 * break would make a paragraph of the heading.
 */
export function underlineOfBreak(text: string, start: number): number | undefined {
  const rest = text.slice(start, Math.min(start + 4096, text.length));
  const first = /^[ \t]*\r?\n/.exec(rest);
  if (!first) return undefined;
  const end = underlineBreak(linePrefixAt(text, start), rest, first[0].length);
  return end === undefined ? undefined : start + end - (rest[end - 1] === '\r' ? 1 : 0);
}

/**
 * How much of `rest` a break takes (format §3.4), when `rest` starts with it: the syntax of a hard
 * break (two spaces, or a backslash), one line break, the setext underline of the line it ends and
 * its line break if a blank line follows that (`pastUnderline`), one blank line if there is one,
 * and the prefix of the next line (`- `, `> `, `## `). `linePrefix` is the container prefix of the line the
 * break ends, which tells how far the next line's indentation belongs to the break. 0 when `rest`
 * does not start with a line break. `underline` is false when the line break in front of `rest` is
 * made up, with no line before it (the start of a body): the first line is then no underline.
 * `itemIndent` takes an item's indentation after a quote's markers too (below).
 */
export function breakLength(
  linePrefix: string,
  rest: string,
  underline = true,
  itemIndent = false,
): number {
  const first = /^(?:[ \t]*|\\)\r?\n/.exec(rest);
  if (!first) return 0;
  let position = first[0].length;
  if (underline && !first[0].startsWith('\\')) position = pastUnderline(linePrefix, rest, position);
  const next = rest.indexOf('\n', position);
  if (next !== -1 && isBlank(rest.slice(position, next).replace(/\r$/, ''))) position = next + 1;
  const lineBreak = rest.indexOf('\n', position);
  const line = rest.slice(position, lineBreak === -1 ? rest.length : lineBreak).replace(/\r$/, '');
  // Indentation alone is part of the break only when it is the indentation of a list item's lines;
  // otherwise it is the next block's own.
  const indent = continuationPrefix(linePrefix);
  // The space after a bullet or a `>` is one space; more of them are the text's own.
  const prefix = BREAK_PREFIX.exec(line)?.[0] ?? '';
  let container = prefix;
  // In a list in a quote, a line of an item's text has the quote's markers and the item's
  // indentation after them, as the item's continuation (`>     ` under `>   - `). With `itemIndent`
  // all of it is the break's, not the quote's markers alone, which leave the indentation as the
  // text's own: a typed div's fence is read at its line's start only so (#1300). Everywhere else
  // the markers alone are the break's, as the writers that place a split's marks read it.
  if (
    itemIndent &&
    />/.test(prefix) &&
    !/[-*+\d\]]/.test(prefix) &&
    indent.length > prefix.length &&
    indent.startsWith(prefix) &&
    line.startsWith(indent)
  ) {
    container = indent;
  }
  if (!/[>\-*+\d\]]/.test(prefix)) {
    container = indent !== '' && line.startsWith(indent) ? indent : '';
    // In a quote in a list item, a line of the item without the quote's markers has the item's
    // indentation, which is the indentation of the item's lines: what stands in front of the
    // quote's first marker, a bullet, or the white space of the item's later lines.
    const quote = linePrefix.indexOf('>');
    const items = quote > 0 ? continuationPrefix(linePrefix.slice(0, quote)) : '';
    if (container === '' && /^[ \t]+$/.test(items) && line.startsWith(items)) container = items;
  }
  const heading = ATX_PREFIX.exec(line.slice(container.length))?.[0].length ?? 0;
  return position + container.length + heading;
}

/** The syntax of a hard break: two spaces, or a backslash, at the end of a line. */
export const HARD_BREAK = / {2,}$|\\$/;

/** Where the line break in front of the line that holds `position` starts, with the syntax of a
 * hard break before it. The line must not be the first. */
export function breakStart(text: string, position: number): number {
  const end = lineEnd(text, lineStart(text, position) - 1);
  const hard = HARD_BREAK.exec(text.slice(Math.max(0, end - 64), end));
  return end - (hard ? hard[0].length : 0);
}

/** The container prefix of the line that holds `position`, up to `position`. */
export function linePrefixAt(text: string, position: number): string {
  return PREFIX_START.exec(text.slice(lineStart(text, position), position))?.[0] ?? '';
}

/**
 * Where the break after a `split` marker ends: see `breakLength`. `at` is the end of the marker.
 * Returns `at` when no line break follows. Rejecting the split removes this much. The break does
 * not go on into the ledger, which starts at `limit`.
 */
export function breakEnd(text: string, at: number, limit = text.length): number {
  const end = at + breakLength(linePrefixAt(text, at), text.slice(at, Math.min(at + 4096, limit)));
  return Math.min(end, Math.max(at, limit));
}

/**
 * Where what a `split` inserted ends (format §3.4): its break, or, when someone deleted the break
 * and recorded that as a deletion right after the marker, the end of that deletion. Rejecting the
 * split takes all of it, and the original view has none of it. `open` is the marker, and
 * `deletions` the segments of the deletions of the text.
 */
export function splitEnd(
  text: string,
  open: Range,
  deletions: readonly Segment[],
  limit?: number,
): number {
  const end = breakEnd(text, open.to, limit);
  if (end > open.to) return end;
  const gone = deletedBreakOf(text, open, deletions);
  return gone ? openerRange(gone).to : open.to;
}

/**
 * The deletion of the whole break of a `split`, recorded right after its marker (format §3.4), if
 * the split's break is deleted so: `open` is the split's marker, and `deletions` the segments of the
 * deletions of the text. Rejecting the split takes that deletion with it (`splitEnd`), and accepting
 * that deletion cancels the split, which stands for nothing then (#1811).
 */
export function deletedBreakOf(
  text: string,
  open: Range,
  deletions: readonly Segment[],
): Segment | undefined {
  return deletions.find((segment) => {
    const { payload } = segment;
    return (
      segment.open.from === open.to &&
      payload !== undefined &&
      payload !== '' &&
      breakLength(linePrefixAt(text, open.to), payload) === payload.length
    );
  });
}

/**
 * Where the YAML front matter at the top of the file ends: the end of the line that closes it
 * (`---` or `...`), before its line break. -1 when the file has none. The first line must be `---`
 * and the second must not be blank (format §3.8).
 */
export function frontMatterEnd(text: string): number {
  const open = /^---[ \t]*\r?\n/.exec(text);
  if (!open) return -1;
  let position = open[0].length;
  if (position >= text.length || isBlank(text.slice(position, lineEnd(text, position)))) return -1;
  while (position <= text.length) {
    const end = lineEnd(text, position);
    if (/^(?:---|\.\.\.)[ \t]*$/.test(text.slice(position, end))) return end;
    if (end >= text.length) return -1;
    position = text.indexOf('\n', end) + 1;
    if (position === 0) return -1;
  }
  return -1;
}

/** Where the body starts: the start of the line after the front matter's closing line, or 0 when
 * the file has none (format §3.8). */
export function bodyStart(text: string): number {
  const end = frontMatterEnd(text);
  return end < 0 ? 0 : Math.min(text.length, nextLineStart(text, end));
}

/** Whether the line that starts at `start` is the first of the body: the first line of the file, or
 * the line after the front matter, which is read as the first line of a file (format §3.8). */
export function isBodyStart(text: string, start: number): boolean {
  if (start === 0) return true;
  // Cheap first: the line above closes front matter only if it is `---` or `...`.
  const above = lineStart(text, start - 1);
  if (!/^(?:---|\.\.\.)[ \t]*\r?\n$/.test(text.slice(above, start))) return false;
  return bodyStart(text) === start;
}

/** `text[range]` with every character of `hidden` that falls on it replaced by a NUL. */
function masked(text: string, from: number, to: number, hidden: readonly Range[]): string {
  let line = text.slice(from, to);
  for (const range of hidden) {
    if (range.to <= from || range.from >= to) continue;
    const a = Math.max(range.from, from) - from;
    const b = Math.min(range.to, to) - from;
    line = line.slice(0, a) + '\0'.repeat(b - a) + line.slice(b);
  }
  return line;
}

/**
 * Whether the line that holds `position` follows lines of nothing but markers that start with a
 * bullet (`- <!--ins k3x9-->`, then `  <!--cmt c9qf-->`): the lines of one list item's first block,
 * where a blank line would make the list loose. `hidden` are the ranges of the markers.
 */
export function afterBullet(text: string, position: number, hidden: readonly Range[]): boolean {
  let start = lineStart(text, position);
  for (let lines = 0; lines < 100 && start > 0; lines++) {
    const before = lineStart(text, start - 1);
    const line = masked(text, before, lineEnd(text, before), hidden);
    const bare = line.replaceAll('\0', '');
    if (!line.includes('\0') || !CONTAINER_PREFIX.test(bare)) return false;
    if (ENDS_IN_BULLET.test(bare)) return true;
    start = before;
  }
  return false;
}

/**
 * Whether the line that starts at `first`, and the lines above it up to a blank line, are an item of
 * a list or the lines of one: a line among them starts with a bullet or a number.
 */
function inListFrom(text: string, first: number, hidden: readonly Range[]): boolean {
  let line = first;
  for (let lines = 0; lines < 100; lines++) {
    const bare = masked(text, line, lineEnd(text, line), hidden).replaceAll('\0', '');
    // A bullet with nothing but markers after it is an item, not a blank line: its text is on the
    // next line (format §3.3).
    if (HAS_BULLET.test(bare.slice(0, prefixLength(bare)))) return true;
    if (CONTAINER_PREFIX.test(bare)) return false;
    // Not on up past the start of the body, into front matter (format §3.8).
    if (isBodyStart(text, line)) return false;
    line = lineStart(text, line - 1);
  }
  return false;
}

/** A line's quote markers (each with the one space after it that is its own), how many, and the
 * columns of the rest, a tab to the next multiple of four. */
function quotedColumns(line: string): { depth: number; base: number; rest: string } {
  const quotes = /^(?:[ \t]*>[ \t]?)*/.exec(line)?.[0] ?? '';
  let base = 0;
  for (const c of quotes) base += c === '\t' ? 4 - (base % 4) : 1;
  return { depth: (quotes.match(/>/g) ?? []).length, base, rest: line.slice(quotes.length) };
}

/** The columns of the white space at the start of `rest`, which starts at column `base`. */
function indentOf(rest: string, base: number): number {
  let column = base;
  for (const c of rest) {
    if (c === ' ') column++;
    else if (c === '\t') column += 4 - (column % 4);
    else break;
  }
  return column - base;
}

/** The list items that a line starts, outermost first: where each one's marker is and where its
 * text begins, in columns after the line's quote markers (CommonMark): one to four spaces after
 * its marker, or one when there are more or none. Empty when the line starts no item. Markers count
 * as text, which is where §3.3 writes them. */
function itemsOf(rest: string, base: number): { marker: number; content: number }[] {
  const items: { marker: number; content: number }[] = [];
  let at = 0;
  let column = base;
  for (;;) {
    const item = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]*)/.exec(rest.slice(at));
    if (!item) return items;
    const marker = column + indentOf(item[1] ?? '', column);
    const after = marker + (item[2] ?? '').length;
    const spaces = indentOf(item[3] ?? '', after);
    const end = at + item[0].length >= rest.length;
    if (spaces === 0 && !end) return items;
    if (end || spaces > 4) {
      items.push({ marker: marker - base, content: after + 1 - base });
      return items;
    }
    items.push({ marker: marker - base, content: after + spaces - base });
    at += item[0].length;
    column = after + spaces;
  }
}

/** What the reading of list items remembers in one call of `lineStartKind`: the kind of each line
 * above that looks like an item, and what holds the paragraph above each line. */
interface ListMemo {
  kinds: Map<number, LineStart>;
  holders: Map<number, Holder | null>;
  /** The lines whose reading wasn't sure, and was read as before #139. */
  unsure: Set<number>;
  /** How many lines deeper than the one an entry was read at its reading went, entry by entry. */
  kindHeights: Map<number, number>;
  holderHeights: Map<number, number>;
  /** The deepest the reading under way has gone: `MAX_DEPTH` where the cap cut it short. */
  reached: number;
  /** What earlier calls read of the same text and markers that doesn't depend on the depth. */
  shared: Shared;
}

/** Readings that the cap on the depth did not touch, so that they are what a reading from any depth
 * that leaves them room to be read in full gives: the kind of a line and whether it was unsure, and
 * what holds the paragraph above a line, with how many lines deeper they went. */
interface Shared {
  kinds: Map<number, { kind: LineStart; unsure: boolean; height: number }>;
  holders: Map<number, { holder: Holder | null; height: number }>;
  /** The answers of whole readings, from depth 0: the kind of the line at a position. */
  answers: Map<number, LineStart>;
}

/** What holds a paragraph: the line that starts the item it is in, with that line's items (none at
 * the start of the body), whose containers further out are read only when they are needed
 * (`stackOf`); or, where that can't be told, as after a blank line, the indentation of its first
 * line, which its container's text is no further in than. */
type Holder =
  | { line: number; items: readonly { marker: number; content: number }[]; quotes: number }
  | { first: number };

/** How many lines that look like items the reading looks through, one under the other, before it
 * reads a line as it did before #139. */
const MAX_DEPTH = 8;

/** The kind of the line at `line`, which looks like an item: whether it starts one. */
function kindOf(
  text: string,
  line: number,
  bare: string,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): LineStart | undefined {
  if (isBodyStart(text, line)) return 'block';
  // A bullet or a 1 less than four columns in, with text after it, starts an item.
  if (/^(?:[ \t]*>[ \t]?)*[ \t]{0,3}(?:[-*+]|1[.)])[ \t]+\S/.test(bare)) {
    const items = itemsOf(quotedColumns(bare).rest, 0);
    if ((items[0]?.marker ?? 4) < 4) return 'block';
  }
  if (depth >= MAX_DEPTH) {
    memo.reached = MAX_DEPTH;
    return undefined;
  }
  let kind = memo.kinds.get(line);
  if (kind !== undefined) {
    memo.reached = Math.max(memo.reached, depth + (memo.kindHeights.get(line) ?? 0));
  } else {
    const kept = memo.shared.kinds.get(line);
    if (kept && depth + kept.height < MAX_DEPTH) {
      kind = kept.kind;
      memo.kinds.set(line, kind);
      memo.kindHeights.set(line, kept.height);
      if (kept.unsure) memo.unsure.add(line);
      memo.reached = Math.max(memo.reached, depth + kept.height);
    } else {
      const outer = memo.reached;
      memo.reached = depth;
      kind = lineStartKind(text, line + prefixLength(bare), hidden, depth + 1, memo);
      // A reading that the cap cut short stays cut short wherever its entry is reused.
      const height = memo.reached >= MAX_DEPTH ? MAX_DEPTH : memo.reached - depth;
      memo.kinds.set(line, kind);
      memo.kindHeights.set(line, height);
      // Read in full, with room to spare: it is what a reading from any depth with room gives.
      if (memo.reached < MAX_DEPTH) {
        memo.shared.kinds.set(line, { kind, unsure: memo.unsure.has(line), height });
      }
      memo.reached = Math.max(outer, memo.reached);
    }
  }
  return memo.unsure.has(line) ? undefined : kind;
}

/**
 * What holds the paragraph that the line above `start` is in, as micromark's containers have it:
 * the nearest line above, with no blank line between, that starts an item, and the items it is in
 * (`stackOf`); a line that only looks like an item and is more of the paragraph is passed. With
 * none, at the start of the body, no item; after a blank line or a heading, the indentation of the
 * paragraph's first line. Undefined where the reading isn't sure.
 */
function holderAbove(
  text: string,
  start: number,
  quotes: number,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): Holder | undefined {
  const known = memo.holders.get(start);
  if (known !== undefined) {
    memo.reached = Math.max(memo.reached, depth + (memo.holderHeights.get(start) ?? 0));
    return known ?? undefined;
  }
  const kept = memo.shared.holders.get(start);
  if (kept && depth + kept.height < MAX_DEPTH) {
    memo.holders.set(start, kept.holder);
    memo.holderHeights.set(start, kept.height);
    memo.reached = Math.max(memo.reached, depth + kept.height);
    return kept.holder ?? undefined;
  }
  const outer = memo.reached;
  memo.reached = depth;
  const found = readHolder(text, start, quotes, hidden, depth, memo);
  const height = memo.reached >= MAX_DEPTH ? MAX_DEPTH : memo.reached - depth;
  memo.holders.set(start, found ?? null);
  memo.holderHeights.set(start, height);
  if (memo.reached < MAX_DEPTH) memo.shared.holders.set(start, { holder: found ?? null, height });
  memo.reached = Math.max(outer, memo.reached);
  return found;
}

function readHolder(
  text: string,
  start: number,
  quotes: number,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): Holder | undefined {
  let line = start;
  /** The paragraph's top line so far, after its quote markers. */
  let top: string | undefined;
  /** Whether the line read last, below this one, starts inside markers. */
  let carried = false;
  for (let lines = 0; lines < 100 && !isBodyStart(text, line); lines++) {
    line = lineStart(text, line - 1);
    const shown = masked(text, line, lineEnd(text, line), hidden).replace(/\r$/, '');
    const bare = shown.replaceAll('\0', '');
    // A line of nothing but markers, carried from the line above and on into the line below, is a
    // link in a chain of carriers (format §3.3), as a second mark's opener under the first one's
    // stands: the paragraph is in the item whose text the marks start, further up (#2026).
    const carrier = bare === '' && shown.startsWith('\0') && carried;
    carried = shown.startsWith('\0');
    if (carrier) continue;
    const above = quotedColumns(shown.replace(/\0+/g, 'x'));
    if (above.depth !== quotes) return undefined;
    if (HAS_BULLET.test(bare.slice(0, prefixLength(bare)))) {
      const items = itemsOf(above.rest, above.base);
      if (items.length === 0) return undefined;
      const kind = kindOf(text, line, bare, hidden, depth, memo);
      if (kind === 'block') return { line, items, quotes };
      if (kind !== 'continuation') return undefined;
      top = above.rest;
      continue;
    }
    if (CONTAINER_PREFIX.test(bare) || /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/.test(above.rest)) {
      return top === undefined ? undefined : { first: indentOf(top, 0) };
    }
    top = above.rest;
    if (isBodyStart(text, line)) return { line, items: [], quotes };
  }
  return undefined;
}

/** The content columns of the list items whose text the holder's line is in, outermost first:
 * those of the paragraph above it that its first marker stays in, and its own. Undefined where the
 * reading isn't sure, as after a blank line, where its item may be in a loose item or not. */
function stackOf(
  text: string,
  holder: Extract<Holder, { line: number }>,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): number[] | undefined {
  const { line, items, quotes } = holder;
  const own = items.map((item) => item.content);
  const marker = items[0]?.marker ?? 0;
  // No item's text starts less than two columns in, so a marker there is in none further out.
  if (isBodyStart(text, line) || marker < 2) return own;
  const above = masked(text, lineStart(text, line - 1), lineEnd(text, line - 1), hidden);
  if (CONTAINER_PREFIX.test(above.replaceAll('\0', '').replace(/\r$/, ''))) return undefined;
  if (depth >= MAX_DEPTH) {
    memo.reached = MAX_DEPTH;
    return undefined;
  }
  memo.reached = Math.max(memo.reached, depth);
  const outer = holderAbove(text, line, quotes, hidden, depth, memo);
  if (!outer || !('line' in outer)) return undefined;
  const stack = stackOf(text, outer, hidden, depth + 1, memo);
  if (!stack) return undefined;
  return [...stack.filter((content) => content <= marker), ...own];
}

/**
 * Whether the line (`whole`, from the line start `start`) starts a list item, and so a block, right
 * after a line of a paragraph, as micromark reads it (#139). In the item that holds that paragraph
 * (`holderAbove`), as far in as its text or further, a bullet or a 1 does, less than four columns
 * past the text: another number can't interrupt a paragraph, and four columns or more would be
 * indented code, which can't either. Left of that text, the line ends the item, and is in the
 * item further out that it reaches, or at the left edge: less than four columns past where its
 * text starts, it starts an item whatever its number, and further in it is more of the paragraph.
 * Where the reading isn't sure, the line is read as before #139: a bullet or a 1 starts a block,
 * another number only on a list it goes on (`inListFrom`).
 */
function startsList(
  text: string,
  start: number,
  whole: string,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): boolean {
  const marker = FIRST_MARKER.exec(whole);
  if (!marker) return false;
  const interrupts = marker[1] !== undefined || Number(marker[2]) === 1;
  const asBefore = () => {
    memo.unsure.add(start);
    return interrupts || (start > 0 && inListFrom(text, lineStart(text, start - 1), hidden));
  };
  const here = quotedColumns(whole);
  const column = indentOf(here.rest, here.base);
  // Less than four columns in, a bullet or a 1 starts an item whatever holds the paragraph.
  if (interrupts && column < 4) return true;
  const holder = holderAbove(text, start, here.depth, hidden, depth, memo);
  if (!holder) return asBefore();
  if ('first' in holder) return column - holder.first >= 4 ? false : asBefore();
  const inner = holder.items.at(-1)?.content ?? 0;
  if (column >= inner) return interrupts && column - inner < 4;
  const own = holder.items.findLast((item) => item.content <= column);
  if (own) return column - own.content < 4;
  // Left of the line's items: in the container of the line above it, read only now.
  const stack = stackOf(text, holder, hidden, depth + 1, memo);
  if (!stack) return asBefore();
  const outer = stack.findLast((content) => content <= column) ?? 0;
  return column - outer < 4;
}

/** Where a position is in its line (see `lineStartKind`). */
type LineStart =
  /** Not at the start of the line's content: text comes before it. */
  | 'inline'
  /** The first character of a block: a paragraph, a list item, a heading. */
  | 'block'
  /** The start of a wrapped line of a paragraph or an item. */
  | 'continuation'
  /** On a line that is only syntax, such as a setext underline or a table row. */
  | 'syntax';

/** What the readings of one text read of it that the cap on the depth didn't touch, kept for the
 * next reading of the same text with the same markers: a numbered item reads the lines above it,
 * and a list of them is read once, not once for every item (a walk reads the same few texts again
 * and again). A reading only ever takes from it what it would have read itself, from the depth it is
 * at: so the answer is the one a fresh reading gives, whatever the order of the calls. Keyed by the
 * array `markerRanges` gave for a parse and checked against the text and the ranges it holds now,
 * so that an array a caller changed is read afresh. */
const SHARED = new WeakMap<
  readonly Range[],
  { text: string; ranges: readonly number[]; shared: Shared }
>();

/** The `from` and `to` of each range, flat: what a kept reading is checked against, exactly. */
const flatRanges = (hidden: readonly Range[]) => hidden.flatMap(({ from, to }) => [from, to]);

const sameRanges = (kept: readonly number[], hidden: readonly Range[]) =>
  kept.length === hidden.length * 2 &&
  hidden.every(({ from, to }, i) => kept[2 * i] === from && kept[2 * i + 1] === to);

/** A memory for one reading, which takes from what earlier readings of the text kept. */
export function listMemo(text: string, hidden: readonly Range[]): ListMemo {
  let shared: Shared | undefined;
  if (hidden.length > 0) {
    const known = SHARED.get(hidden);
    if (known && known.text === text && sameRanges(known.ranges, hidden)) shared = known.shared;
    else {
      shared = { kinds: new Map(), holders: new Map(), answers: new Map() };
      SHARED.set(hidden, { text, ranges: flatRanges(hidden), shared });
    }
  }
  return {
    kinds: new Map(),
    holders: new Map(),
    unsure: new Set(),
    kindHeights: new Map(),
    holderHeights: new Map(),
    reached: 0,
    shared: shared ?? { kinds: new Map(), holders: new Map(), answers: new Map() },
  };
}

/**
 * Whether `position` is at the start of its line's content, after the container prefix, and if so
 * whether a block starts there (a marker may stand alone on the line before it) or a wrapped line
 * of a paragraph (a marker may not start it). `hidden` are ranges of markers: a line made of
 * nothing else counts as blank, because the block that follows it starts there.
 */
export function lineStartKind(
  text: string,
  position: number,
  hidden: readonly Range[] = [],
  depth = 0,
  memo?: ListMemo,
): LineStart {
  if (memo) return readLineStart(text, position, hidden, depth, memo);
  // A whole reading is a function of the text, the markers and the position: kept.
  const fresh = listMemo(text, hidden);
  const known = fresh.shared.answers.get(position);
  if (known !== undefined) return known;
  const kind = readLineStart(text, position, hidden, depth, fresh);
  if (depth === 0) fresh.shared.answers.set(position, kind);
  return kind;
}

function readLineStart(
  text: string,
  position: number,
  hidden: readonly Range[],
  depth: number,
  memo: ListMemo,
): LineStart {
  memo.reached = Math.max(memo.reached, depth);
  const start = lineStart(text, position);
  const before = text.slice(start, position);
  if (!CONTAINER_PREFIX.test(before)) return 'inline';
  const rest = text.slice(position, lineEnd(text, position));
  const previous = isBodyStart(text, start)
    ? null
    : masked(text, lineStart(text, start - 1), lineEnd(text, start - 1), hidden);
  if (/^\|/.test(rest.trimStart())) return 'syntax';
  // A line with nothing but its prefix and markers has no text: the block that follows it starts.
  const blank = previous !== null && CONTAINER_PREFIX.test(previous.replaceAll('\0', ''));
  if (previous !== null && !blank && SETEXT_UNDERLINE.test(rest)) return 'syntax';
  if (previous === null || blank) return 'block';
  // A heading is one line: what follows it starts a block. So does a thematic break, which takes
  // no lazy line either (a setext underline likewise ends its heading).
  if (/^[ \t>]*#{1,6}(?:[ \t]|\0|$)/.test(previous)) return 'block';
  // After its container syntax a thematic break is indented by three columns at most: more is
  // code, or text of the paragraph above (the heading's indent is as it was).
  if (THEMATIC_ABOVE.test(previous)) return 'block';
  if (previous.includes('`') || previous.includes('~')) {
    const above = lineStart(text, start - 1);
    if (closesFenceAt(text, above)) return 'block';
  }
  if (startsList(text, start, before + rest, hidden, depth, memo) || BLOCK_SYNTAX.test(rest)) {
    return 'block';
  }
  const quotes = (line: string) => (line.slice(0, prefixLength(line)).match(/>/g) ?? []).length;
  // The quote markers of the line above as written: the carrier of an opener alone on the line
  // before it takes the prefix of that line, and masks it.
  const above = text.slice(lineStart(text, start - 1), lineEnd(text, start - 1));
  return quotes(before) > quotes(above) ? 'block' : 'continuation';
}

/** A line break between two lines, with the blank line and the prefix of the next line that go
 * with it (format §3.4). */
interface Break {
  /** Where the line break starts: the end of the line before. */
  start: number;
  /** The first character of the next line's content, after its prefix. */
  end: number;
  /** The next line starts a block (after a blank line, or a list item, a quote, a heading), and
   * is not a wrapped line of the same paragraph. */
  block: boolean;
}

/**
 * The breaks that start between the line before the one that holds `from` and the end of `to`'s
 * line, in order. A line break inside a marker (the carrier of an opener) is no break. None starts
 * before `floor`, the start of the text that is read as a file of its own: the body after front
 * matter (format §3.8).
 */
export function breaksBetween(
  text: string,
  from: number,
  to: number,
  hidden: readonly Range[] = [],
  floor = 0,
): Break[] {
  const breaks: Break[] = [];
  // Start at a line with text on it, so that a break is found from its first line break and not
  // from the second of a blank line's.
  let first = Math.max(floor, lineStart(text, Math.max(0, lineStart(text, from) - 1)));
  while (first > floor && isBlank(text.slice(first, lineEnd(text, first)).replace(/\r$/, ''))) {
    first = lineStart(text, first - 1);
  }
  let newline = text.indexOf('\n', first);
  while (newline !== -1) {
    const start = newline > 0 && text[newline - 1] === '\r' ? newline - 1 : newline;
    if (start > to) break;
    if (hidden.some((range) => range.from <= start && start < range.to)) {
      newline = text.indexOf('\n', newline + 1);
      continue;
    }
    const end = breakEnd(text, start);
    const next = lineStart(text, end);
    const content = next + prefixLength(text.slice(next, lineEnd(text, next)));
    const kind = lineStartKind(text, content, hidden);
    // The first row of a table starts a block too: after a blank line, or a heading, which is one.
    const row = /^\|/.test(text.slice(content, lineEnd(text, content)).trimStart());
    const apart =
      (text.slice(start, next).match(/\n/g) ?? []).length >= 2 ||
      /^[ \t>]*#{1,6}(?:[ \t]|$)/.test(text.slice(lineStart(text, start), start));
    breaks.push({ start, end, block: kind === 'block' || (kind === 'syntax' && row && apart) });
    newline = text.indexOf('\n', Math.max(end, newline + 1));
  }
  return breaks;
}

/** The white space that holds `at`: from the end of the text before it to the first character after
 * it, with the lines of text on either side. */
interface WhiteSpace {
  from: number;
  to: number;
  /** How many line breaks it holds. */
  breaks: number;
  /** It starts the body: no text is in front of it, but front matter (format §3.8). */
  first: boolean;
}

function whiteSpaceAt(text: string, at: number): WhiteSpace {
  const floor = bodyStart(text);
  let from = at;
  while (from > floor && /[ \t\r\n]/.test(text[from - 1] ?? '')) from--;
  let to = at;
  while (to < text.length && /[ \t\r\n]/.test(text[to] ?? '')) to++;
  const breaks = (text.slice(from, to).match(/\n/g) ?? []).length;
  return { from, to, breaks, first: from <= floor };
}

/**
 * Whether a blank line written at `at`, between two lines with no blank line between them, would
 * make a list loose, or part an item from a block inside it (format §3.4): the line before is in a
 * list, and the line after is an item or is indented as the content of one. Blank lines that are
 * there already change nothing, and nor do those between a paragraph and a list that follows it,
 * which is not an item of it. `hidden` are the ranges of markers.
 */
export function loosensList(text: string, at: number, hidden: readonly Range[] = []): boolean {
  const space = whiteSpaceAt(text, at);
  if (space.breaks !== 1 || space.first || space.to >= text.length) return false;
  const next = lineStart(text, space.to);
  const line = text.slice(next, lineEnd(text, next));
  const prefix = line.slice(0, prefixLength(line));
  const item = HAS_BULLET.test(prefix) || /^[ \t]/.test(prefix.replace(/^(?:>[ \t]?)+/, ''));
  return item && inListFrom(text, lineStart(text, space.from), hidden);
}

/**
 * Whether `at` is between two lines of indented code, or of the content of a list item that is
 * indented as much: both neighbours of the white space are indented by four spaces or a tab, after
 * the quote markers, and no item starts above them. Blank lines there are code.
 */
export function betweenIndentedCode(
  text: string,
  at: number,
  hidden: readonly Range[] = [],
): boolean {
  const space = whiteSpaceAt(text, at);
  if (space.first || space.to >= text.length) return false;
  const indented = (line: string) => /^(?: {4}|\t)/.test(line.replace(/^(?:[ \t]*>[ \t]?)+/, ''));
  const above = lineStart(text, space.from);
  const below = lineStart(text, space.to);
  return (
    indented(text.slice(above, lineEnd(text, above))) &&
    indented(text.slice(below, lineEnd(text, below))) &&
    !inListFrom(text, above, hidden)
  );
}

/**
 * A block from `top` (the start of its first line) to `end` (in its last line), with its edges: back
 * over the blank lines before it to the end of the block before it, and on over the blank lines
 * after it to the start of the block after it. A line break that a change adds or takes away in
 * that range decides what the block is and where it ends (format §2.6). A line of `>` alone is
 * blank, as a quote's blank lines are, and so, going back, is a line of nothing but markers, as of
 * the deletion of a whole block in front of this one: the break that comes before the deleted
 * block decides as much (`onlyMarkers`).
 */
export function blockEdges(text: string, top: number, end: number): Range {
  const blank = (from: number, to: number) => /^[ \t>]*\r?$/.test(text.slice(from, to));
  let from = top;
  while (from > 0) {
    const start = lineStart(text, from - 1);
    if (!blank(start, from - 1) && !onlyMarkers(text, start)) {
      from = lineEnd(text, start);
      break;
    }
    from = start;
  }
  let to = end;
  for (let newline = text.indexOf('\n', end); newline !== -1; newline = text.indexOf('\n', to)) {
    to = newline + 1;
    if (!blank(to, lineEnd(text, to))) break;
  }
  return { from, to };
}

/**
 * Whether the line that holds `position` has nothing on it but markers (and white space), as the
 * line of the deletion of a whole block, or of an opener that starts a block. A line break that a
 * change on such a line in front of a block holds is the deleted block's own, which goes with it,
 * and decides nothing about the block after it.
 */
export function onlyMarkers(text: string, position: number): boolean {
  const start = lineStart(text, position);
  // A marker's text holds no `-->`, so that a line of many markers is read in one pass.
  return /^[ \t>]*(?:<!--(?:[^-]|-(?!->))*-->[ \t]*)+\r?$/.test(
    text.slice(start, lineEnd(text, start)),
  );
}

/**
 * Where the lines right above `top` start that touch it, with no blank line between: the items of
 * a tight list above an item, a paragraph right above a list. `top` when the line above is blank.
 * A line break in them can decide how the lines down to the block read (`continuesList`).
 */
export function touchingAbove(text: string, top: number): number {
  const full = (start: number) => !/^[ \t>]*\r?$/.test(text.slice(start, lineEnd(text, start)));
  let from = top;
  // Not on up past the start of the body, into front matter (format §3.8).
  while (!isBodyStart(text, from) && full(lineStart(text, from - 1))) {
    from = lineStart(text, from - 1);
  }
  return from;
}

/**
 * The number of a numbered item that doesn't start at 1, and its delimiter, in the syntax of a
 * block (the container prefix of its line, or the old syntax that a block change keeps). Such an
 * item can't interrupt a paragraph: right after one it is text (`continuesList`). Any other block
 * starts a block, or a list, of its own there.
 */
export function numberedFromTwo(syntax: string): string | undefined {
  // Each `>` takes the white space after it with the next one, so that a long quote prefix with no
  // number is read in one pass.
  const number = /^(?:[ \t]*>)*[ \t]*(\d{1,9})([.)])/.exec(syntax);
  return number && Number(number[1]) !== 1 ? number[2] : undefined;
}

/** A line that starts a block of its own where a paragraph is open, so that it is no lazy line:
 * a heading, a fence, a thematic break or an underline, or an HTML block. */
const INTERRUPTS = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:[-*_=][ \t]*){3,}$|=+[ \t]*$|<)/;

/** A list item's start: its indentation, the marker, the spaces after it, and a box. */
const ITEM_START = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(?:\[[ xX]\][ \t]+)?|$)/;

/**
 * Whether `position`, at the start of a line's text, is right after the link reference definitions
 * that its paragraph starts with, where CommonMark starts the paragraph's own text. The reading of
 * the lines (`lineStartKind`) has it as a line of the paragraph; but a marker that starts it can't
 * go to the end of the line above as on a wrapped line, since no marker stands on a definition's
 * line (format §3.2): an opener there stands alone on a line of its own, as at a block's start
 * (#1849).
 */
export function afterDefinitions(
  text: string,
  position: number,
  hidden: readonly Range[] = [],
): boolean {
  const start = lineStart(text, position);
  const before = text.slice(start, position);
  if (!CONTAINER_PREFIX.test(before) || isBodyStart(text, start)) return false;
  return endsDefinitions(text, start, before, hidden);
}

/** The most lines of a paragraph that `endsDefinitions` reads back over. */
const DEFINITION_LINES = 400;

/**
 * Whether the line above the one at `start` ends the link reference definitions that its paragraph
 * starts with (the lines above it are all definitions, back to a blank line, the start of the body,
 * a heading or a thematic break), and the line at `start`, whose prefix is `before`, is in the same
 * container: CommonMark reads it as the start of the paragraph's text. Not after a footnote
 * definition, which takes the line after it as its own text, nor for a lazy line.
 */
function endsDefinitions(
  text: string,
  start: number,
  before: string,
  hidden: readonly Range[],
): boolean {
  const shown = (at: number) => masked(text, at, lineEnd(text, at), hidden).replaceAll('\0', '');
  const above = lineStart(text, start - 1);
  const previous = shown(above);
  // Cheap first: a definition starts on the line above, or on the one above that (its address or
  // its title on the next line).
  const opens = (line: string) => line.slice(prefixLength(line)).trimStart().startsWith('[');
  const higher = isBodyStart(text, above) ? null : lineStart(text, above - 1);
  if (!opens(previous) && (higher === null || !opens(shown(higher)))) return false;
  const lines: string[] = [];
  // The prefix of the paragraph's first line: the line at `start` is in its container when it has
  // as long a one (a lazy line has none).
  let prefix = 0;
  for (let at = above, n = 0; n < DEFINITION_LINES; n++) {
    const line = shown(at);
    const content = line.slice(prefixLength(line));
    if (content.trim() === '' || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(content) || RULE.test(content)) {
      break;
    }
    lines.unshift(content);
    prefix = prefixLength(line);
    if (isBodyStart(text, at)) break;
    at = lineStart(text, at - 1);
    if (n === DEFINITION_LINES - 1) return false;
  }
  const joined = `${lines.join('\n')}\n`;
  let consumed = 0;
  let footnote = false;
  for (let next = definitionAt(joined, 0); next !== undefined; next = definitionAt(joined, next)) {
    footnote = joined.startsWith('[^', consumed);
    consumed = next;
  }
  // (Up to three spaces past the container's prefix are the paragraph's own white space, which
  // CommonMark leaves out: an opener after them still starts an HTML block, #1997.)
  return (
    consumed === joined.length &&
    !footnote &&
    prefix <= before.length &&
    /^ {0,3}$/.test(before.slice(prefix))
  );
}

/** A thematic break, after the indentation of the block it is in. */
const RULE = /^ {0,3}(?:[-*_][ \t]*){3,}$/;

/** A thematic break line, as the line above one that starts a block. */
const THEMATIC_ABOVE =
  /^(?:[ ]{0,3}>[ ]?)*[ ]{0,3}(?:(?:-[ \t\0]*){3,}|(?:\*[ \t\0]*){3,}|(?:_[ \t\0]*){3,})$/;

/**
 * Whether the line at `start` is the closing fence of a fenced code block at the top level, in the
 * first column, with no fence in a container above it (those pair within their containers): a
 * fence of backticks or tildes alone on its line, with a block of that kind open before it (one
 * opened by a longer or equal fence of the same character). What stands under it is no part of the
 * block, and takes no lazy line (format §2.6). Read from the start of the file, only for a line
 * that is a bare fence.
 */
export function closesFenceAt(text: string, start: number): boolean {
  const closing = /^(`{3,}|~{3,})[ \t]*\r?$/.exec(text.slice(start, lineEnd(text, start)))?.[1];
  if (!closing) return false;
  let open: string | undefined;
  // The next line starts past a `\r\n` as a whole: `lineEnd` stops before the `\r`, and one past it is
  // the `\n`, whose line would end where it began.
  for (let from = bodyStart(text); from < start; from = nextLineStart(text, from)) {
    const found = /^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})(.*)$/.exec(
      text.slice(from, lineEnd(text, from)),
    );
    if (!found) continue;
    // A fence in a container pairs within it, which is not read here: not read at all.
    if (found[1]) return false;
    const fence = found[2] ?? '';
    const info = (found[3] ?? '').replace(/\r$/, '');
    if (open === undefined) {
      if (fence[0] === '`' && info.includes('`')) continue;
      open = fence;
    } else if (fence[0] === open[0] && fence.length >= open.length && !info.trim()) {
      open = undefined;
    }
  }
  return open !== undefined && closing[0] === open[0] && closing.length >= open.length;
}

/** The start of a heading or a fence, at the start of a line's text. */
const HEADING_OR_FENCE = /^(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,})/;

/** The openers of blocks nested in a line's text: a marker with white space after it or at the
 * end of the line, which holds an empty item, and a quote's mark. */
const NESTED_OPENERS = /^(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)|>[ \t]*)*/;

/**
 * Whether the text of a line, after its prefix, opens a paragraph: there is text after the openers
 * nested in it (`- -` holds an empty item, and `>` an empty quote), and it isn't a heading, a fence
 * or a thematic break.
 */
function opensParagraph(rest: string): boolean {
  const content = /^[-*+>\d]/.test(rest) ? rest.replace(NESTED_OPENERS, '') : rest;
  const first = content[0];
  if (first === undefined) return false;
  if (first === '#' || first === '`' || first === '~') return !HEADING_OR_FENCE.test(content);
  if (first === '-' || first === '*' || first === '_') return !RULE.test(content);
  return true;
}

/** How many columns of white space a line starts with: a tab goes to the next stop of four. */
export function indentColumns(line: string): number {
  let column = 0;
  for (const char of /^[ \t]*/.exec(line)?.[0] ?? '') {
    column = char === '\t' ? column + 4 - (column % 4) : column + 1;
  }
  return column;
}

/** How long the prefix of a line of a view is: a list item's indentation, marker, spaces and box,
 * or the line's indentation. */
export function listPrefixLength(line: string): number {
  return ITEM_START.exec(line)?.[0].length ?? /^[ \t]*/.exec(line)?.[0].length ?? 0;
}

/** A stretch of text without its markers, read in one pass: an opener with no `-->` after it, and
 * what follows it, are kept. */
export function withoutMarkers(text: string): string {
  let kept = '';
  let at = 0;
  for (;;) {
    const open = text.indexOf('<!--', at);
    const close = open < 0 ? -1 : text.indexOf('-->', open + 4);
    if (close < 0) return kept + text.slice(at);
    kept += text.slice(at, open);
    at = close + 3;
  }
}

/**
 * What a line of a view is to the reading of a list (`listStep`): its prefix, whether it is a
 * quote's, starts a block that interrupts a paragraph, or a fence, a thematic break at any
 * indentation, and whether its text is empty or opens a paragraph. Words typed or taken out after
 * the start of its text leave it as it is.
 */
export function lineKind(line: string): string {
  const item = ITEM_START.exec(line);
  const rest = item ? line.slice(item[0].length).trim() : line.trim();
  return JSON.stringify([
    item ? [item[1], item[2], item[3]] : /^[ \t]*/.exec(line)?.[0],
    /^[ \t]*>/.test(line),
    INTERRUPTS.test(line),
    RULE.test(line.trim()),
    rest === '',
    opensParagraph(rest),
  ]);
}

/** `text` without up to `columns` columns of the white space it starts with. */
function afterColumns(text: string, columns: number): string {
  let cut = 0;
  for (let column = 0; cut < text.length && column < columns; cut++) {
    const char = text[cut];
    if (char === ' ') column++;
    else if (char === '\t') column += 4 - (column % 4);
    else break;
  }
  return text.slice(cut);
}

/** White space that `trim` takes but no prefix reads: a stray carriage return, a no-break space. */
const ODD_SPACE = /[^\S \t]/;

/**
 * A line read so far, in the reading of a list for a numbered item at indentation `own`, summed up
 * to what `listStep` can read of it once the rest of the line comes: its indentation, as far as the
 * widths that matter; a list marker (the number's width and whether it is 1, not its digits), the
 * white space after it (up to five) and a box, or any of them in the making; a quote's marks; and
 * of the text so far, the openers nested in it, a heading or a fence at its start or in the making,
 * a thematic break or an underline in the making (its marks, up to three, and whether `=` is among
 * them), the `<` of an HTML block, or that there is text. Two lines so far with one sum read the
 * same whatever follows them, so that the states of a reading are as many as the lines can be told
 * apart, not as many as the words they can hold. A line that `trim` reads otherwise than its
 * prefixes is kept as it is.
 */
export function lineSoFar(line: string, own: number): string {
  if (line.endsWith('\r')) return `${lineSoFar(line.slice(0, -1), own)}\r`;
  // The item's content column is at most fourteen past its indentation; four more are code.
  const wide = own + 20;
  const indentation = /^[ \t]*/.exec(line)?.[0] ?? '';
  const indent = indentColumns(indentation);
  if (indentation === line) return indent >= wide ? ' '.repeat(wide) : line;
  const head = indent - own >= 4 ? ' '.repeat(Math.min(indent, wide)) : indentation;
  let rest = line.slice(indentation.length);
  if (rest.startsWith('>')) {
    const marks = /^(?:>[ \t]*)+/.exec(rest)?.[0] ?? '>';
    const words = textSoFar(rest.slice(marks.length), 'quote');
    return words === undefined ? line : `${head}>${words}`;
  }
  const digits = /^\d+/.exec(rest)?.[0];
  if (digits !== undefined) {
    const number = digits === '1' ? '1' : `2${'0'.repeat(Math.min(digits.length, 10) - 1)}`;
    rest = number + rest.slice(digits.length);
    if (rest.length <= 9 && /^\d+$/.test(rest)) return head + rest;
  }
  const marker = /^(?:[-*+]|\d{1,9}[.)])/.exec(rest)?.[0];
  if (marker !== undefined) {
    if (rest === marker) return head + rest;
    const spaces = /^[ \t]+/.exec(rest.slice(marker.length))?.[0];
    if (spaces !== undefined) {
      const start = `${head}${marker}${' '.repeat(Math.min(spaces.length, 5))}`;
      const after = rest.slice(marker.length + spaces.length);
      if (/^\[(?:[ xX]\]?)?$/.test(after)) return start + after;
      const box = /^\[[ xX]\][ \t]+/.exec(after);
      const text = textSoFar(
        box ? after.slice(box[0].length) : after,
        !box && (marker === '-' || marker === '*') ? 'bullet' : 'boxed',
      );
      return text === undefined ? line : `${start}${box ? '[x] ' : ''}${text}`;
    }
  }
  const text = textSoFar(rest, 'plain');
  return text === undefined ? line : head + text;
}

/**
 * The text of a line so far (`lineSoFar`), summed up. The openers nested in it come first: `- ` for
 * each marker that keeps a thematic break going, up to two, or one `+ ` where a marker or a quote's
 * mark ends it; then a marker in the making. Of the text after them: a heading or a fence at its
 * start or in the making, a thematic break or an underline in the making (its marks, up to three,
 * `_` for each but `=`), the `<` of an HTML block, or `a` for any text. `plain` text starts a line,
 * where an underline or an HTML block can stand, `bullet` text follows a `-` or `*` marker, which a
 * thematic break takes in, and `quote` and `boxed` text follow a quote's marks, or a box or another
 * marker, where only the text's own thematic break is read. Undefined for text that starts with
 * white space `trim` takes and the prefixes don't.
 */
function textSoFar(text: string, mode: 'plain' | 'bullet' | 'quote' | 'boxed'): string | undefined {
  const openers = /^(?:(?:[-*+]|\d{1,9}[.)])[ \t]+|>[ \t]*)*/.exec(text)?.[0] ?? '';
  const nested = openers.match(/[-*+>]|\d+[.)]/g) ?? [];
  const chain = nested.some((opener) => !/^[-*]$/.test(opener))
    ? '+ '
    : '- '.repeat(Math.min(nested.length, 2));
  const rest = text.slice(openers.length);
  const first = rest[0];
  if (first === undefined) return chain;
  // Up to the first character that settles the text (one no prefix, break or heading can take in),
  // white space that `trim` takes but `[ \t]` doesn't would read otherwise: a `*` with a no-break
  // space after it is an empty item, and `---` with one a thematic break. Such a line is kept as
  // it is.
  const settled = rest.search(/[^-*_=#`~>+.)0-9 \t]/);
  if (ODD_SPACE.test(settled < 0 ? rest : rest.slice(0, settled + 1))) return undefined;
  // A marker in the making, at the end of the text so far.
  const making = /^(?:[-*+]|(\d{1,9})[.)]?)$/.exec(rest);
  if (making) {
    const digits = making[1];
    return (
      chain +
      (digits === undefined
        ? rest
        : `2${'0'.repeat(digits.length - 1)}${rest.slice(digits.length)}`)
    );
  }
  if (first === '#') {
    const hashes = /^#+/.exec(rest)?.[0].length ?? 0;
    if (hashes > 6) return `${chain}a`;
    if (rest.length === hashes) return chain + rest;
    return chain + (/[ \t]/.test(rest[hashes] ?? '') ? '# ' : 'a');
  }
  if (first === '`' || first === '~') {
    const run = (first === '`' ? /^`+/ : /^~+/).exec(rest)?.[0] ?? first;
    if (run.length >= 3) return chain + first.repeat(3);
    return chain + (rest.length === run.length ? run : 'a');
  }
  const breakAlphabet =
    mode === 'plain' || mode === 'bullet' ? /^[-*_=][-*_= \t]*$/ : /^[-*_][-*_ \t]*$/;
  if (breakAlphabet.test(rest)) {
    const marks = rest.replace(/[ \t]/g, '');
    const count = Math.min(marks.length, 3);
    if (!marks.includes('=')) return chain + '_'.repeat(count);
    if (/[-*_]/.test(marks)) return `${chain}${'_'.repeat(count - 1)}=`;
    // An underline in the making, or not once white space stands between its marks.
    if (!/^=+[ \t]*$/.test(rest)) return chain + Array<string>(count).fill('=').join(' ');
    return chain + '='.repeat(count) + (/[ \t]$/.test(rest) ? ' ' : '');
  }
  return chain + (first === '<' ? '<' : 'a');
}

/**
 * Where a numbered list stands, read line by line down to a numbered item that doesn't start at 1:
 * whether a list of the item's indentation is open, and where the open item's content starts;
 * whether a paragraph of the lines' own is open, which such an item can't interrupt (an empty item
 * has none, and takes no lazy line); and whether one is open in an item of another list, which a
 * lazy line goes on with but any item breaks out of.
 */
export interface ListState {
  list: boolean;
  paragraph: boolean;
  inner: boolean;
  column: number;
  /** The open item started empty, and nothing of it has come yet: a blank line ends it. */
  fresh: boolean;
  /** The last block is code, which blank lines go on with. */
  code: boolean;
}

/** The state at the top of the lines that touch an item, after a blank line. */
export const LIST_START: ListState = {
  list: false,
  paragraph: false,
  inner: false,
  column: 0,
  fresh: false,
  code: false,
};

/**
 * The state after one more line, `text`, read for a numbered item with `delimiter` at indentation
 * `own`. Undefined for a fence or an HTML block outside the item: the item is taken to be text after
 * it.
 */
export function listStep(
  state: ListState,
  text: string,
  own: number,
  delimiter: string,
): ListState | undefined {
  const indent = indentColumns(text);
  // A blank line: the list stays open, with no paragraph. A line indented to the item after it is
  // more of the item, as its next paragraph; an unindented one ends the list.
  if (text.trim() === '') {
    // An item that started empty takes nothing after a blank line; code goes on over it.
    const column = state.fresh ? Number.MAX_SAFE_INTEGER : state.column;
    return { ...state, paragraph: state.code, inner: false, column, fresh: false };
  }
  const item = ITEM_START.exec(text);
  const rest = item ? text.slice(item[0].length).trim() : text.trim();
  const opens = opensParagraph(rest);
  // A line of the open item, and an item under it.
  if (state.list && indent >= state.column) {
    return { ...state, paragraph: opens, inner: false, fresh: false, code: false };
  }
  // Four columns of white space past the item's own: code, or more of an open paragraph, which
  // code can't interrupt.
  const deep = indent - own >= 4;
  // The line without the item's own indentation, as far as it has it.
  const local = afterColumns(text, own);
  if (!deep && local.trimStart().startsWith('>')) {
    // A quote, a block of its own that interrupts a paragraph: a lazy line after it goes on with
    // the paragraph in it, and any item breaks out of it.
    return {
      list: false,
      paragraph: false,
      inner: opensParagraph(local.trimStart()),
      column: state.column,
      fresh: false,
      code: false,
    };
  }
  // An item, unless the line is a thematic break: `- - -` is one, not a bullet.
  const marker = item?.[2] ?? '';
  if (item && !deep && !((marker === '-' || marker === '*') && RULE.test(local))) {
    const spaces = item[3]?.length ?? 1;
    const fromTwo = /\d/.test(marker) && !/^1\D/.test(marker);
    if (indent === own && /\d/.test(marker) && marker.at(-1) === delimiter) {
      // An item of the list, or one that starts it: from 2 or empty, not after a paragraph of the
      // lines' own.
      if (!state.list && state.paragraph && (fromTwo || rest === '')) return state;
      const column = indent + marker.length + (spaces > 4 ? 1 : spaces);
      return {
        list: true,
        paragraph: opens,
        inner: false,
        column,
        fresh: rest === '',
        code: false,
      };
    }
    // An item that can't interrupt a paragraph of the lines' own, an empty one or one numbered from
    // 2, is more of it. Any other item, as one under a paragraph in an item it breaks out of,
    // starts or goes on with another list, and its paragraph is that item's.
    if (!state.list && !state.inner && state.paragraph && (rest === '' || fromTwo)) return state;
    return { ...state, list: false, paragraph: false, inner: opens, fresh: false, code: false };
  }
  // A fence outside the item: what follows it is code, up to a fence that may not come.
  if (!deep && /^ {0,3}(?:`{3,}|~{3,})/.test(local)) return undefined;
  // A lazy line of an open paragraph; not one that starts a block of its own, which interrupts the
  // paragraph and ends the list: a heading, a fence, a thematic break, an HTML block, or a line
  // that would make the paragraph a heading.
  if ((state.paragraph || state.inner) && (deep || !INTERRUPTS.test(local))) {
    return deep || !state.code ? state : { ...state, code: false };
  }
  // An HTML block, which goes on to a blank line: the item is taken to be text after it.
  if (!deep && /^ {0,3}</.test(local)) return undefined;
  // A line at the list's column that nothing holds: a paragraph, or a heading or a thematic break,
  // which are none; or code, after which a numbered item from 2 is text, as after a paragraph.
  return {
    list: false,
    paragraph: deep || opens,
    inner: false,
    column: state.column,
    fresh: false,
    code: deep,
  };
}

/** Whether a numbered item from 2 is read as an item after `state`: it goes on with an open list,
 * or starts one where no paragraph is open. */
export function listGoesOn(state: ListState): boolean {
  return state.list || !state.paragraph;
}

/**
 * Whether a numbered item that doesn't start at 1, with `delimiter`, on the line of `view` that
 * starts at `at`, is read as an item: the lines right above it that touch it are read from the
 * blank line before them (or before an item they are more of), and the item goes on with a
 * numbered list of its indentation open there, or starts one where no paragraph is open. It is text after a paragraph line: one outside a list,
 * one that an empty item can't hold, one after an item of a bulleted list or of a parent list. A
 * quote is taken to be text.
 */
export function continuesList(view: string, at: number, delimiter: string): boolean {
  const lineAt = (start: number) => view.slice(start, lineEnd(view, start));
  const indentAt = (start: number) => indentColumns(lineAt(start));
  const own = indentAt(at);
  // From the blank line before them, or before that where an indented line, more of an item
  // above, follows it, or where code comes before it, which a numbered item from 2 can't follow.
  let first = touchingAbove(view, at);
  for (;;) {
    let gap = first;
    while (gap > 0 && /^[ \t>]*\r?$/.test(lineAt(lineStart(view, gap - 1)))) {
      gap = lineStart(view, gap - 1);
    }
    const above = lineStart(view, gap - 1);
    if (gap === 0 || gap === first || (indentAt(first) <= own && indentAt(above) - own < 4)) break;
    first = touchingAbove(view, above);
  }
  let state: ListState | undefined = LIST_START;
  for (let line = first; line < at; line = nextLineStart(view, line)) {
    state = listStep(state, lineAt(line), own, delimiter);
    if (!state) return false;
  }
  return listGoesOn(state);
}

/**
 * Where a pending change holds a line break as a view reads it, in offsets of `text`: a visible
 * line break of an insertion's or a substitution's new text in the newest view, the opener of a
 * deletion or a substitution whose old text has one, and the break after a split. A line break
 * that only carries a marker is in no view, and is not one. `newest` is `newestView(text)`.
 */
export function viewBreaks(text: string, mark: MarkRange, newest: DocView): number[] {
  const breaks: number[] = [];
  const shown = (at: number) => newest.map.fromSource(at + 1) === newest.map.fromSource(at) + 1;
  for (const segment of mark.segments) {
    if (mark.kind === 'split') breaks.push(segment.open.to);
    if ((mark.kind === 'del' || mark.kind === 'sub') && (segment.payload ?? '').includes('\n')) {
      breaks.push(segment.open.from);
    }
    if ((mark.kind === 'ins' || mark.kind === 'sub') && segment.close) {
      for (let at = segment.open.to; at < segment.close.from; at++) {
        if (text[at] === '\n' && shown(at)) breaks.push(at);
      }
    }
  }
  return breaks;
}

/** A line that is an include shortcode of Quarto alone, any spacing, either quotes. */
export const INCLUDE_LINE =
  /^[ \t]*\{\{<[ \t]+include[ \t]+(?:"[^"]+"|'[^']+'|[^\s>]+)[ \t]+>\}\}[ \t]*$/;
/** The seventh start of an HTML block: one whole open or closing tag of another name, alone on its line. */
export const HTML_START_7 =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][\w.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;

const FENCE_CLOSE = /^ {0,3}:{3,}[ \t]*\r?$/;

const FENCE_CLOSE_IN = /^[ \t>]*:{3,}[ \t]*\r?$/;
const CLOSER_ALONE_IN = /^[ \t>]*<!--\/\w+-->\r?$/;

const CLOSER_ALONE = /^<!--\/\w+-->\r?$/;

/** Whether the lines under the one that ends at `end` are closers alone, each on its line, down to
 * the closing fence of a div: the closers of the marks that end with the div's body, one under the
 * other (the first is right above the fence). */
function closersLeadToFence(text: string, end: number, closer: RegExp, fence: RegExp): boolean {
  for (let next = text.indexOf('\n', end); next !== -1; next = text.indexOf('\n', next + 1)) {
    const line = text.slice(next + 1, lineEnd(text, next + 1));
    if (fence.test(line)) return true;
    if (!closer.test(line)) return false;
  }
  return false;
}

/**
 * Where the line starts that holds `from`, when what stands in front of `from` on it is white space
 * and quote markers only, one at least, and the line is not the text's first; -1 otherwise. It steps
 * back over those characters only, no further: a closer in a line's text (most are, and a
 * deletion's old text is one long line) costs nothing to tell (#1973's cost, `closerLineRange`).
 */
export function prefixLineStart(text: string, from: number): number {
  let start = from;
  while (start > 0 && /[ \t>]/.test(text[start - 1]!)) start--;
  return start === from || start === 0 || text[start - 1] !== '\n' ? -1 : start;
}

/**
 * The range of a comment's or a highlight's closer that stands on a line of its own beside the
 * closing fence of a div in a quote or a list item, after the white space and the quote markers of
 * the fence's line (div-ends.ts, #1704): the line break in front of it and that prefix are its
 * syntax, as the line break alone is at the left edge (`closerRange`). Any other closer is its own
 * range.
 */
function closerLineRange(text: string, close: Range): Range {
  const start = prefixLineStart(text, close.from);
  if (start === -1) return close;
  const end = lineEnd(text, close.to);
  if (text.slice(close.to, end).trim() !== '') return close;
  const id = /^<!--\/(\w+)-->$/.exec(text.slice(close.from, close.to))?.[1];
  if (id === undefined) return close;
  if (!text.includes(`<!--cmt ${id}-->`) && !text.includes(`<!--hl ${id}-->`)) return close;
  const taken = { from: start - (text[start - 2] === '\r' ? 2 : 1), to: close.to };
  // On the last line of the div's body, above its closing fence.
  if (closersLeadToFence(text, end, CLOSER_ALONE_IN, FENCE_CLOSE_IN)) return taken;
  // Under the closing fence, or under the closers of marks already around the div.
  let at = lineStart(text, start - 1);
  while (at > 0 && CLOSER_ALONE_IN.test(text.slice(at, lineEnd(text, at)))) {
    at = lineStart(text, at - 1);
  }
  return FENCE_CLOSE_IN.test(text.slice(at, lineEnd(text, at))) ? taken : close;
}

/** From `at`, closers alone on their lines, then white space and the ledger or the text's end: the
 * body ends there. */
const BODY_END = /(?:\r?\n<!--\/\w+-->[ \t]*)*\s*(?:<!-- redlines\b|$)/y;
function endsBody(text: string, at: number): boolean {
  BODY_END.lastIndex = at;
  return BODY_END.test(text);
}

/** Whether the old text of the replacement that `close` closes ends with a line break: its payload
 * ends in `\n`, `\x0a` or `\x0d`, after an odd run of backslashes (format-changes §4). */
function oldTextEndsInBreak(text: string, close: Range): boolean {
  const id = /^<!--\/(\w+)-->$/.exec(text.slice(close.from, close.to))?.[1];
  if (id === undefined) return false;
  const head = `<!--sub ${id} `;
  const open = text.lastIndexOf(head, close.from);
  const end = text.indexOf('-->', open + head.length);
  if (open === -1 || end === -1) return false;
  const found = /(\\+)(?:n|x0a|x0d)$/.exec(text.slice(open + head.length, end));
  return found !== null && (found[1] ?? '').length % 2 === 1;
}

/**
 * Whether the line that ends at `at` is the last line of a code block at the top level (a closing
 * fence, or a line of indented code), past closers alone on their lines under it: a closer could
 * not share that line.
 */
function underCodeEnd(text: string, at: number): boolean {
  let start = lineStart(text, at);
  while (start > 0 && CLOSER_ALONE.test(text.slice(start, lineEnd(text, start)))) {
    start = lineStart(text, start - 1);
  }
  const end = lineEnd(text, start);
  if (/^(?:`{3,}|~{3,})[ \t]*$/.test(text.slice(start, end))) return closesFenceAt(text, start);
  if (!/^(?: {4}|\t| {1,3}\t)/.test(text.slice(start, end))) return false;
  return indentedCodeBlocks(text, bodyStart(text), end).some(
    (code) => code.from < end && code.to === end,
  );
}

/** Whether `close` is a substitution's closer: its opener is `<!--sub <id> `. */
function isSubCloser(text: string, close: Range): boolean {
  const id = /^<!--\/(\w+)-->$/.exec(text.slice(close.from, close.to))?.[1];
  return id !== undefined && text.lastIndexOf(`<!--sub ${id} `, close.from) !== -1;
}

/**
 * The range that a closer takes away with it. A closer alone on the line after a whole tag that
 * stands alone on its line (after a blank line, or at the start of the file, with no container
 * prefix) has the line break in front of it as its syntax (format §3.3): the tag is an HTML block
 * that the closer can't share a line with, and no view reads the break as text. Any other closer
 * is its own range.
 */
export function closerRange(text: string, close: Range): Range {
  if (close.from === 0) return close;
  if (text[close.from - 1] !== '\n') return closerLineRange(text, close);
  const next = text.indexOf('\n', close.to);
  if (text.slice(close.to, next === -1 ? text.length : next).trim() !== '') return close;
  const eol = text[close.from - 2] === '\r' ? 2 : 1;
  // A replacement's closer alone on the body's last line, right under the last line of a code
  // block (a closing fence, or indented code), where it could not have shared that line, and whose
  // old text ends with no line break (§3.5, #2019): the line break in front of it is its syntax, as
  // the file has its own final line break after the ledger. Any other closer is read as before.
  if (
    endsBody(text, next === -1 ? text.length : next) &&
    isSubCloser(text, close) &&
    !oldTextEndsInBreak(text, close) &&
    underCodeEnd(text, close.from - eol)
  ) {
    return { from: close.from - eol, to: close.to };
  }
  // A closer of a comment or a highlight alone on the last line of a div's body, right above its
  // closing fence (div-ends.ts).
  const id = /^<!--\/(\w+)-->$/.exec(text.slice(close.from, close.to))?.[1];
  const ofComment =
    id !== undefined && (text.includes(`<!--cmt ${id}-->`) || text.includes(`<!--hl ${id}-->`));
  if (ofComment && closersLeadToFence(text, lineEnd(text, close.to), CLOSER_ALONE, FENCE_CLOSE)) {
    return { from: close.from - eol, to: close.to };
  }
  const lineEndAt = close.from - eol;
  const start = text.lastIndexOf('\n', lineEndAt - 1) + 1;
  const tagLine = text.slice(start, lineEndAt);
  // A Quarto include line, in the opener and the closers of the marks around it, each on a line of
  // its own: the closer takes its line break, so that no view reads them as text (include.ts).
  if (
    /^<!--\/\w+-->$/.test(tagLine.replace(/\r$/, '')) ||
    INCLUDE_LINE.test(tagLine) ||
    (ofComment && FENCE_CLOSE.test(tagLine))
  ) {
    let at = start;
    let line = tagLine;
    while (/^<!--\/\w+-->\r?$/.test(line) && at > 0) {
      const to = at - 1 - (text[at - 2] === '\r' ? 1 : 0);
      at = text.lastIndexOf('\n', to - 1) + 1;
      line = text.slice(at, to);
    }
    const before = at === 0 ? '' : text.slice(text.lastIndexOf('\n', at - 2) + 1, at - 1);
    if (INCLUDE_LINE.test(line.replace(/\r$/, '')) && /^<!--[^/].*-->\r?$/.test(before)) {
      return { from: close.from - eol, to: close.to };
    }
    // The closing fence of a div that a comment or a highlight is around, with its closer on a line
    // of its own under the fence, or under the closers of marks already there.
    if (ofComment && FENCE_CLOSE.test(line)) return { from: close.from - eol, to: close.to };
  }
  if (!HTML_START_7.test(tagLine)) return close;
  const above = start === 0 ? '' : text.slice(text.lastIndexOf('\n', start - 2) + 1, start - 1);
  return start === 0 || above.trim() === '' ? { from: close.from - eol, to: close.to } : close;
}

/** Whether the line that starts at `start` is blank. */
export const blankAt = (text: string, start: number): boolean =>
  /^[ \t]*$/.test(text.slice(start, lineEnd(text, start)));

/**
 * Whether `rest`, the text after a comment's or a highlight's opener, is a line break and then an
 * item at the level of `itemLine`, the new item's line that Enter types (`- `, `> 2. `): the
 * opener ends its line, and the item after it is a sibling of the new one (#1570). Not where the
 * line after is deeper (nested items of the item whose line it ends) or no item.
 */
export function siblingAfter(rest: string, itemLine: string): boolean {
  const item = /^([ \t>]*)(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/.exec(itemLine);
  const next = /^\r?\n(?:[ \t>]*\r?\n)*([ \t>]*)(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.exec(rest);
  return !!item && !!next && item[1] === next[1];
}
