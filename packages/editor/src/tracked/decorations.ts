// Showing tracked changes (design §5.3, §5.5). Markers and the ledger are hidden, and the caret
// steps over them. In Redlines, inserted text is underlined and deleted text struck through, both
// in their author's color, text whose formatting changed has a dotted underline in it, and an
// inserted line break shows a small pilcrow when line break marks are shown; comments and
// highlights are tinted, and a bar left of the column marks each line with a pending change. Clean
// shows the newest text, as if every change were accepted, without markup or ordinary HTML
// comments. Plain shows the source as written, highlighted in grays.

import { syntaxTree } from '@codemirror/language';
import {
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  type Line,
  type Range,
  RangeSet,
  RangeSetBuilder,
  RangeValue,
  StateField,
  type Text,
  Transaction,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import {
  type DeletedBlock,
  type DeletedBlockKind,
  closerRange,
  continuationPrefix,
  deletedBlocks,
  wholeBlocksOf,
  holdsPrefix,
  itemUnderText,
  isAlignMark,
  type MarkRange,
  type Parsed,
  type Segment,
  newestOldText,
  plainPayload,
  pictureOf,
  quoteLevelChange,
} from '@redlines/format';
import {
  blankLines,
  blankLinesIn,
  TAIL_LENGTH,
  commentSpans,
  commentSpansIn,
  keptLine,
} from '../blocks/hidden.ts';
import {
  containersOf,
  foldField,
  headLine,
  hiddenContainerLines,
  isOpen,
} from '../blocks/containers.ts';
import { containerKeys } from '../blocks/container-keys.ts';
import { containerBracket, drawContainers, type ContainerDrawing } from './container-draw.ts';
import { openBlock } from '../blocks/open.ts';
import { resync } from '../restyle.ts';
import { differing, MAX_PAST, mapPast, overlaid, type Past, trimmed } from './past.ts';
import { BULLETS, LEVEL_COLS } from '../preview/decorations.ts';
import { alignedColumns, insertedColumnCells, tableAbove } from '../table/columns.ts';
import {
  GHOST_ROWS,
  ghostColors,
  ghostTableDOM,
  ghostTableHeight,
  ghostTableOf,
  type GhostTable,
} from '../table/ghost-table.ts';
import { QUOTE_DEPTHS, textPx } from '../preview/theme.ts';
import { authorColor, colorClass, colorsOf, colorTheme } from './colors.ts';
import { tintRanges } from './tint-ranges.ts';
import { struckPictureDOM, struckPictureTheme } from './struck-picture.ts';
import {
  markEnd,
  marksOverlapping,
  marksReaching,
  windowEnd,
  windowStart,
  type Zone,
} from './windows.ts';
import {
  authorFacet,
  bodyEnd,
  boxChange,
  isDrawnChange,
  isColDeletion,
  isRowDeletion,
  isColInsertion,
  isTableDeletion,
  lineBreakMarksFacet,
  moveLink,
  parsedField,
  peopleFacet,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from './field.ts';
import { pushAll } from '../many.ts';

/**
 * Deleted text, a point comment's pin or an inserted line break's pilcrow, drawn in place of a
 * marker.
 */
interface Part {
  text: string;
  /**
   * Its classes, or none for a part that draws nothing and only takes a change bar: an inserted
   * line break, or deleted line breaks alone, while line break marks are hidden.
   */
  className: string;
  color: number;
  /** Deleted text, which is a change and takes a change bar. */
  change: boolean;
  /** An inserted line break's pilcrow. */
  split?: boolean;
  /**
   * The deleted text of a substitution of a whole block, which ends its own line: the new text
   * starts on the line below, in the same block (design: Part 3).
   */
  whole?: boolean;
  /**
   * The marks of the heading a whole substitution replaced (`## `), drawn unseen at the start of
   * the new text's row while the heading shows its marks, so that the new text starts under the
   * old (#2153).
   */
  hang?: string;
  /** The quote markers before the heading's marks (`> `), whose room the hang takes while they show. */
  quote?: string;
  /** The id of the change this deleted text belongs to, on its element as `data-mark`. */
  mark?: string;
  /**
   * The id of the split a pilcrow draws, on its element as `data-rl-change`: drawn beside another
   * break's, with its marker on a hidden line (#198), its card is found by it.
   */
  id?: string;
  /**
   * The tint of a comment or highlight around deleted text (#1376): the class of its layer, drawn
   * as a span around the part's own, since a mark's tint doesn't reach into a replaced range.
   */
  tint?: string;
}

/** The parts that draw something. */
const drawn = (parts: readonly Part[]) => parts.filter((part) => part.className);

/** A marker, the ledger, or in Clean an ordinary HTML comment, hidden from view. */
interface Hidden {
  from: number;
  to: number;
  opener: boolean;
  parts: Part[];
  /** An ordinary HTML comment. */
  comment?: boolean;
  /** The marker of an inserted line break, which has no carrier: the line break shows. */
  split?: boolean;
}

/** Text drawn with a class: inserted text, or the range of a comment or a highlight. */
interface Layer {
  from: number;
  to: number;
  className: string;
  color: number;
  change: boolean;
  /** The change the layer draws, which a card is found by (`data-mark`). */
  mark?: string;
}

interface Span {
  from: number;
  to: number;
}

/** What the layer draws for a state, before it becomes decorations. */
interface Model {
  /** Hidden text within lines, in document order. */
  hidden: Hidden[];
  /**
   * Whole lines hidden, in document order: blank lines between blocks, lines that hold only
   * markers, and the ledger.
   */
  blocks: Span[];
  /**
   * Deleted text and pins moved from hidden lines to the start of the block below them (`side`
   * -1), and the pilcrows of line breaks to the end of the line above (1).
   */
  placed: { at: number; side: -1 | 1; parts: Part[] }[];
  layers: Layer[];
  /** The lines of inserted table rows, whose cells the author's tint and underline draw. */
  rows: { at: number; className: string }[];
  /** Ordinary HTML comments, drawn dimmed. */
  comments: Span[];
  /** Whole-block deletions drawn as blocks, in Redlines. */
  struck: Struck[];
  /**
   * Lines of markers alone that the join of a bullet's marker took along, by where each starts,
   * with where the bullet's line starts: what is drawn at such a line is drawn there.
   */
  carriedLines: Map<number, number>;
}

/**
 * A stretch of a struck block's text and the color of whoever deleted it; `moved` when the
 * deletion is the old place of a move (format §3.14), which is struck twice (#2235).
 */
interface StruckRun {
  text: string;
  color: number;
  moved?: boolean;
}

interface StruckBlock {
  kind: DeletedBlockKind;
  runs: StruckRun[];
  /** A paragraph's columns in front of it, which put it in the item above it (#2193). */
  indent?: number;
  /** A deleted table, drawn as a ghost table (`table/ghost-table.ts`), not as runs of its source. */
  table?: GhostTable;
}

/**
 * A whole-block deletion (format §3.4) drawn as the blocks it deleted, struck where they were.
 * `lines` is its marker's own line, which the hidden lines around it hide (the widget replaces
 * them); `before` is the line of the next item of a list, whose bullet the deletion leaves in
 * front of its marker, and the blocks are drawn above it (so are the blocks of a deletion that is
 * all the text, above its marker's own line); `after` is the line above a block deleted at the end
 * of the text, and the blocks are drawn below it.
 */
interface Struck {
  id: string;
  where: 'lines' | 'before' | 'after';
  /** A position on the line the blocks belong to: the marker's. */
  at: number;
  colors: Set<number>;
  blocks: StruckBlock[];
  /** The quotes the blocks were in (#1904): they are drawn in them, inside their bars. */
  quotes: number;
  /** The old place of a move (format §3.14): struck with two lines, as a moved row is (#2235). */
  moved: boolean;
}

/** ` rl-moved` for a deletion that is the old place of a move (format §3.14), struck twice (#2235). */
const movedDel = (mark: MarkRange, marks: readonly MarkRange[]) =>
  mark.kind === 'del' && moveLink(mark, marks) !== undefined ? ' rl-moved' : '';

/** The span in `spans`, in document order and apart, that holds `pos`, ends included. */
function spanAt(spans: readonly Span[], pos: number): Span | undefined {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const span = spans[middle]!;
    if (pos < span.from) high = middle - 1;
    else if (pos > span.to) low = middle + 1;
    else return span;
  }
  return undefined;
}

/** A line break, and the quote markers after it: a quote's, never text (#2193). */
const LINE_BREAK = /(?:\r\n?|\n)(?:[ \t]*>(?:[ \t]*>)*[ \t]?)?/g;
/** Line breaks one after the other, the quote markers after each, and the white space around them. */
const BREAKS = /[ \t]*(?:(?:\r\n?|\n)(?:[ \t]*>)*[ \t]*)+/g;

/**
 * Deleted text as drawn. With line break marks shown, a deleted line break is a pilcrow, struck
 * like the rest. Drawn as a line break, it would look like no change at all, as when someone's
 * inserted break is deleted. With them hidden, line breaks deleted alone, as in a join or a hard
 * break, draw nothing, and in deleted text they are a space, so that its words don't run together
 * or into the text beside it, as a whole paragraph deleted would into the next. The quote markers
 * that start the next line in a quote are the quote's, and are drawn with neither (`> >`, #2193).
 */
const deletedText = (old: string, marks: boolean, inCell = false) => {
  const text = inCell ? cellBreaks(old) : old;
  if (marks) return text.replace(LINE_BREAK, '¶');
  const spaced = text.replace(BREAKS, ' ');
  return /\S/.test(spaced) ? spaced : '';
};

/**
 * The breaks a table's cell writes as tags, in deleted text: a `<br>`, and the tags between two items
 * of a list written as HTML (#1900), each a line break, drawn as one is (above), never as tags.
 */
const CELL_BREAK = /[ \t]*(?:<br\s*\/?>|(?:<\/?(?:li|ul|ol)\b[^<>]*>[ \t]*)+)[ \t]*/gi;
const cellBreaks = (text: string) => text.replace(CELL_BREAK, '\n');

/** Whether `pos` is in a table, whose cells write their line breaks as tags. */
function inTable(state: EditorState, pos: number): boolean {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
    node;
    node = node.parent
  ) {
    if (node.name === 'Table') return true;
  }
  return false;
}

/** A line of whitespace and block quote markers only: blank, also inside a quote. */
const BLANK = /^[ \t>]*$/;
/** A payload that starts with a blank line: the break in front of the blocks it deletes. */
const BREAK_FIRST = /^\r?\n[ \t>]*\r?\n/;
/** What may come before a marker on its line without being text (format §3.2): a box ends it. */
const CONTAINER_PREFIX =
  /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*(?:[ \t]*\[[ xX]\](?=[ \t]))?[ \t]*$/;

/** One quote's marker at the start of a line: up to three spaces, `>` and a space. */
const QUOTE_LEVEL = /^[ \t]{0,3}>[ \t]?/;

/** How many quotes a line stands in: the `>` its prefix starts with. */
function quoteDepth(text: string): number {
  let depth = 0;
  for (let found = QUOTE_LEVEL.exec(text); found; found = QUOTE_LEVEL.exec(text)) {
    text = text.slice(found[0].length);
    depth++;
  }
  return depth;
}

/** How long the markers of `depth` quotes are at the start of `text`, or of as many as it has. */
function quoteMarks(text: string, depth: number): number {
  let length = 0;
  for (let level = 0; level < depth; level++) {
    const found = QUOTE_LEVEL.exec(text.slice(length));
    if (!found) break;
    length += found[0].length;
  }
  return length;
}

/**
 * Text of `depth` quotes as it reads in them (#1904): the markers of those quotes gone from the
 * start of each line after the first (the first starts after its line's prefix). `texts` are the
 * pieces of one text, the payloads of a deletion's segments in order, and each piece is given back
 * without its markers, so that a stretch keeps whose it is.
 */
function unquoted(texts: readonly string[], depth: number): string[] {
  if (depth === 0) return [...texts];
  const all = texts.join('');
  const gone = new Uint8Array(all.length);
  for (let i = all.indexOf('\n'); i !== -1; i = all.indexOf('\n', i + 1)) {
    gone.fill(1, i + 1, i + 1 + quoteMarks(all.slice(i + 1, i + 1 + 5 * depth), depth));
  }
  let at = 0;
  return texts.map((text) => {
    let kept = '';
    for (let k = 0; k < text.length; k++) if (!gone[at + k]) kept += text[k];
    at += text.length;
    return kept;
  });
}

/** The segments of a deletion with their payloads read inside `depth` quotes (`unquoted`). */
function unquotedSegments<T extends { segment: Segment }>(list: readonly T[], depth: number): T[] {
  if (depth === 0) return [...list];
  const texts = unquoted(
    list.map(({ segment }) => plainPayload(segment.payload ?? '')),
    depth,
  );
  return list.map((item, i) => ({ ...item, segment: { ...item.segment, payload: texts[i]! } }));
}

/** How many segments the search for the deletions around whole-block deletions has visited, and
 * how many times the original was read for blocks replaced above their new block, for tests. */
export const struckStats = { visited: 0 };

/** How many times one drawing reads the original, a read being a call of `wholeBlocksOf` whose
 * answer isn't kept yet; the replacements past them stay struck in the line, so that a file of
 * thousands of them costs a keystroke no more than this many reads (#2287's reviews). A list
 * replaced by a list (#2106), and an answer already kept, read nothing and count for nothing. */
const WHOLE_READS = 200;

/** A marker, whose text holds no `-->`. */
const MARKER = /<!--(?:[^-]|-(?!->))*-->/g;

/** A line of the next item of a list, or a list item at all. */
const ITEM_LINE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/;

/** Whether a line starts a block, so the line above it ends one. */
const BLOCK_START = /^[ \t]*(?:[-*+>|]|\d{1,9}[.)]|#{1,6}(?:[ \t]|$)|`{3,}|~{3,})/;

/**
 * Whether a substitution is of the whole text of its block or its table cell (design: Part 3): it
 * starts where the block's text does, after its prefix, and ends where it ends. Its old text is
 * then drawn above the new, on a line of its own, in the same block.
 */
function replacesBlock(doc: Text, segment: Segment, bodyEnd: number): boolean {
  const { close } = segment;
  if (!close || segment.payload === undefined) return false;
  const line = doc.lineAt(segment.open.from);
  const before = doc.sliceString(line.from, segment.open.from).replace(MARKER, '');
  const last = doc.lineAt(close.to);
  const after = doc.sliceString(close.to, last.to).replace(MARKER, '');
  // A cell of a table: between its pipes, which a backslash before the first doesn't make one.
  const cell = /^[ \t]*\|/.test(before) && /(?:^|[^\\])(?:\\\\)*\|[ \t]*$/.test(before);
  if (cell) return /^[ \t]*(?:\||$)/.test(after);
  if (!/^[ \t]*$/.test(after)) return false;
  const heading = headingMarks(before) !== null;
  if (!heading) {
    // The first line of a block: an item or a quote line, or one under a blank line.
    const gap = line.number === 1 || BLANK.test(doc.line(line.number - 1).text.replace(MARKER, ''));
    if (!CONTAINER_PREFIX.test(before) || !(before.trim() !== '' || gap)) return false;
    // And the last: a blank line, the end of the text or another block follows.
    if (last.number < doc.lines && last.to < bodyEnd) {
      const next = doc.line(last.number + 1).text.replace(MARKER, '');
      if (!BLANK.test(next) && !BLOCK_START.test(next)) return false;
    }
  }
  return true;
}

/**
 * The block a substitution of code, display math or raw text replaced whole (format §3.5), drawn
 * as the code it was: its lines apart, in the code font, with no fence. Null for a payload that is
 * anything else, which is drawn as the text it is.
 */
function replacedCode(
  payload: string,
): { kind: DeletedBlockKind; pieces: { text: string; at: number }[] } | null {
  const text = payload.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  // A payload of white space alone is no code to draw.
  if (text.trim() === '') return null;
  const lines = text.split('\n');
  const first = lines[0] ?? '';
  const fenced = /^[ \t>]*(`{3,}|~{3,})/.test(first) && lines.length > 1;
  let code: string[];
  let language = '';
  if (fenced) {
    const fence = /^[ \t>]*(`{3,}|~{3,})(.*)$/.exec(first);
    language = (fence?.[2] ?? '').trim();
    code = lines.slice(1, /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.test(lines.at(-1) ?? '') ? -1 : undefined);
  } else if (lines.every((line) => /^(?: {4}|\t)/.test(line) || /^[ \t]*$/.test(line))) {
    code = lines.map((line) => line.replace(/^(?: {4}|\t)/, ''));
  } else if (/^[ \t]{0,3}(?:\$\$|<(?:script|pre|style|textarea)[\s>])/i.test(first)) {
    code = lines;
  } else return null;
  const body = code.join('\n');
  return { kind: { kind: 'code', language }, pieces: [{ text: body, at: 0 }] };
}

/**
 * The table a substitution replaced whole (format §3.7): a payload that is one table and nothing
 * else, drawn as the ghost table of a table deleted. The new table follows its marker, so the old
 * is read as blocks alone, with no break at either end. Null for any other payload.
 */
function replacedTable(
  segment: Segment,
): { kind: DeletedBlockKind; pieces: { text: string; at: number }[] } | null {
  const blocks = deletedBlocks(segment, { atEnd: true, alone: true, tableRows: GHOST_ROWS });
  const [block] = blocks ?? [];
  return blocks?.length === 1 && block?.kind.kind === 'table' ? block : null;
}

/** A line of a list item with no text: its prefix, bullet and box alone. */
const EMPTY_ITEM = /^([ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?)[ \t]*$/gm;

/**
 * The blocks a substitution replaced whole when its opener stands alone on its line and the line
 * under it is its new text's first: a list replaced whole (#2106), or a block that became another
 * kind of block, as a list item made a heading with its underline (#2187). The writer puts the
 * opener alone only where the new block can't start on the marker's line, so the old text is
 * whole blocks, drawn struck above the new; null for any other. `old` is its old text as it read,
 * inside its quotes, and `raw` as it was written, its later lines with their own quote marks.
 */
function replacedAboveBlock(
  state: EditorState,
  doc: Text,
  segment: Segment,
  old: string,
  raw: string,
  reads: { left: number },
): DeletedBlock[] | null {
  const line = doc.lineAt(segment.open.from);
  if (!segment.close || segment.open.to !== line.to || line.number >= doc.lines) return null;
  const lead = doc.sliceString(line.from, segment.open.from).replace(MARKER, '');
  if (!BLANK.test(lead)) return null;
  const depth = quoteDepth(lead);
  const blankAt = (n: number) => {
    const text = doc.line(n).text;
    return BLANK.test(text.slice(quoteMarks(text, depth)).replace(MARKER, ''));
  };
  // A blank line under the opener: a block rewritten whole, its old text struck above the new in
  // the same block, unless the old text is more blocks than one, as a heading and the paragraph a
  // join made one heading of (#2187), which are drawn as blocks above it. One block has no blank
  // line in it, so it is not read.
  const spaced = blankAt(line.number + 1);
  if (spaced && !/\n[ \t>]*\n/.test(old)) return null;
  // An item with no text, as the item Numbered List was given on writes it (#1601), is a struck
  // item still: a zero-width space is its text, which `deletedBlocks` would read as a join without.
  const read = (text: string) =>
    deletedBlocks(
      { ...segment, payload: text.replace(EMPTY_ITEM, '$1 \u200b') },
      { atEnd: true, alone: true, tableRows: GHOST_ROWS },
    );
  const blocks = read(old);
  if (!blocks?.length || (spaced && blocks.length < 2)) return null;
  // A list written as one replacement, its new first item under the opener, is whole blocks as
  // the writer writes it (#2106), nested in an item or not, and is drawn as it always was.
  const next = doc.line(line.number + 1).text;
  if (ITEM_LINE.test(next.slice(quoteMarks(next, depth)))) return blocks;
  // The old text is whole blocks only where the original (the text with every change rejected)
  // reads it so, by the format's one rule (`wholeBlocks`, #2187): the blocks of the original are
  // the blocks before the old text, then its own, then the blocks after it. An agent's word diff,
  // or a selection that ends inside a hard-wrapped paragraph, ends a replacement inside a block;
  // that is no block, and stays struck in the line (#2201's reviews). The original here is a run
  // of whole lines around the change, from a line that starts a block at the top level: the lines
  // above as written, the opener's lead and the old text as it was written (`raw`, each of its
  // lines with its own quote marks), and the lines after the closer, each without markers.
  const plain = (n: number) => doc.line(n).text.replace(MARKER, '');
  // The window starts where the top-level block that holds the opener's line starts, by the parse
  // (#2287's review: a line at the left edge after a blank line may be inside an HTML block, or be
  // the next item of a loose list); too far up, or not yet parsed, the old text stays in the line.
  // The parse reads a marker as HTML, which may part a block of the original in two: a block that
  // ends on the line above, with no blank line between, is taken in too.
  const tree = syntaxTree(state);
  const blockAt = (pos: number) => {
    let node: SyntaxNode | null = tree.resolveInner(pos, 1);
    while (node?.parent?.parent) node = node.parent;
    return node?.parent && node.to >= pos ? node : null;
  };
  let top = line.number;
  for (let at = line.from; ;) {
    const block = blockAt(at);
    if (!block) return null;
    top = Math.min(top, doc.lineAt(block.from).number);
    if (top === 1 || line.number - top > AROUND || BLANK.test(plain(top - 1))) break;
    at = doc.line(top - 1).from;
  }
  // Old text that starts with an item goes on with a list above it, across blank lines, in the
  // original (a loose list), which the parse parts at the marker: that list is taken in too.
  const firstLine = raw.split('\n', 1)[0] ?? '';
  if (ITEM_LINE.test(firstLine.slice(quoteMarks(firstLine, depth)))) {
    let above = top - 1;
    while (above >= 1 && BLANK.test(plain(above))) above--;
    const list = above >= 1 ? blockAt(doc.line(above).from) : null;
    if (list && /List/.test(list.name)) top = Math.min(top, doc.lineAt(list.from).number);
  }
  if (line.number - top > AROUND) return null;
  let before = '';
  for (let n = top; n < line.number; n++) before += `${plain(n)}\n`;
  const closeLine = doc.lineAt(segment.close.to);
  let after = doc.sliceString(segment.close.to, closeLine.to).replace(MARKER, '');
  // On to a blank line and a line at the top level after it, which nothing above reaches past: an
  // item's later paragraph or code, after a blank line, is still the item's.
  let ended = closeLine.number === doc.lines;
  let blank = false;
  for (let n = closeLine.number + 1; n <= Math.min(doc.lines, closeLine.number + AROUND); n++) {
    const text = plain(n);
    if (blank && /^[^ \t>]/.test(text)) {
      ended = true;
      break;
    }
    after += `\n${text}`;
    blank = BLANK.test(text);
    if (n === doc.lines) ended = true;
  }
  if (!ended) return null;
  const written = raw.replace(EMPTY_ITEM, '$1 \u200b');
  const from = before.length + lead.length;
  const text = before + lead + written + after;
  // A keystroke elsewhere asks again about the same lines: the answer is kept, for lines of a
  // reasonable length (a key the size of a long line would hold its memory, #2201's review).
  const key = text.length <= 4096 ? `${from}\u0000${written.length}\u0000${text}` : undefined;
  let shown = key === undefined ? undefined : wholeRead.get(key);
  if (shown === undefined) {
    if (reads.left <= 0) return null;
    reads.left--;
    const read = wholeBlocksOf(text, from, from + written.length)?.blocks;
    // Drawn inside the opener's quotes, each block must be in them: a block the old text took
    // outside the quote (a paragraph after it) would be drawn with the quote's bar (#2201's third
    // review). One drawn block for each block read, too, so that the two readings agree.
    const leaves = read?.filter((block) => block.kind !== 'quote' && block.kind !== 'item') ?? [];
    const whole =
      leaves.length === blocks.length &&
      leaves.every((block) => (block.path.match(/q/g) ?? []).length === depth);
    // Each item's marker as the page showed it: the second of a list written all `1.` is `2.`.
    shown = whole ? (read ?? []).filter((block) => block.kind === 'item').map((b) => b.text) : null;
    if (key !== undefined) {
      if (wholeRead.size >= 1024) wholeRead.clear();
      wholeRead.set(key, shown);
    }
  }
  if (!shown) return null;
  const markers = shown;
  const items = blocks.filter((block) => block.kind.kind === 'item').length;
  if (items !== markers.length) return blocks;
  let n = 0;
  return blocks.map((block) =>
    block.kind.kind === 'item'
      ? { ...block, kind: { ...block.kind, marker: markers[n++]! } }
      : block,
  );
}

/** How many lines around a replacement the original is read in, at most, on either side. */
const AROUND = 24;

/** Old text read with the original's lines around it, by the lines: null where it is no whole
 * blocks, else its items' markers as shown. */
const wholeRead = new Map<string, string[] | null>();

/**
 * The whole-block deletions to draw as blocks (design: Part 3), by their marks, and the marks of
 * other people that they hold, whose deleted text is part of the blocks. A deletion is whole when
 * `deletedBlocks` reads its payload as whole blocks, and the file is in the form that goes with
 * it: its marker alone on its line before a block, the line of a bullet when the next item's
 * prefix stands in front of it, the end of the text, or the end of the block above with a blank
 * line in its payload and under it (#1519). Anything else live between its segments,
 * as text of another person's insertion, leaves it to be drawn inline.
 */
function struckBlocks(
  state: EditorState,
  parsed: Parsed,
  colors: ReadonlyMap<string, number>,
  marks: boolean,
): { struck: Map<MarkRange, Struck>; absorbed: Set<MarkRange> } {
  const struck = new Map<MarkRange, Struck>();
  const absorbed = new Set<MarkRange>();
  const { doc } = state;
  const end = parsed.ledgerRange?.from ?? doc.length;
  const colorOf = (mark: MarkRange) => colors.get(mark.entry.by) ?? 0;
  // A move's link, read in the whole file's marks (`parsed` may hold a window's).
  const whole = state.field(parsedField).marks;
  const isMoved = (mark: MarkRange) => moveLink(mark, whole) !== undefined;
  // The segments of the deletions in file order, made once and only when a deletion needs them.
  let sorted: { segment: Segment; mark: MarkRange }[] | null = null;
  const deletions = () =>
    (sorted ??= parsed.marks
      .filter((other) => other.kind === 'del')
      .flatMap((other) => other.segments.map((segment) => ({ segment, mark: other })))
      .sort((a, b) => a.segment.open.from - b.segment.open.from));
  /** The index of the first segment that opens at or after `from`. */
  const firstFrom = (list: readonly { segment: Segment }[], from: number) => {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle]!.segment.open.from < from) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const reads = { left: WHOLE_READS };
  for (const mark of parsed.marks) {
    // The quotes the change is in, whose markers its payload's lines carry and its blocks don't.
    const quotes = mark.segments[0] ? quoteDepth(doc.lineAt(mark.segments[0].open.from).text) : 0;
    // A deletion of whole blocks, or a substitution of one block of code (format §3.5).
    const sub = mark.segments[0] && unquotedSegments([{ segment: mark.segments[0] }], quotes)[0];
    // The old text of a substitution, as it read when it was replaced (#1740), as written and
    // inside its quotes.
    const rawText =
      mark.kind === 'sub' && mark.segments.length === 1 && !!sub?.segment.carrier
        ? newestOldText(
            parsed,
            mark,
            mark.segments[0]!,
            state.sliceDoc(
              state.doc.lineAt(mark.segments[0]!.open.from).from,
              mark.segments[0]!.open.from,
            ),
          )
        : null;
    const oldText = rawText === null ? null : (unquoted([rawText], quotes)[0] ?? '');
    const replaced =
      oldText !== null && sub ? (replacedCode(oldText) ?? replacedTable(sub.segment)) : null;
    // A list written as one replacement, its opener alone on its line above the first new item
    // (#2106): its old text is drawn as struck blocks above the list, as blocks deleted whole are.
    // Drawn on the item's line, in front of its bullet, it would push the bullet to the text's
    // column, as if the item were in a sublist.
    const blocksReplaced = replaced
      ? [replaced]
      : oldText !== null && sub && quoteLevelChange(parsed, mark) === null
        ? replacedAboveBlock(state, doc, sub.segment, oldText, rawText!, reads)
        : null;
    if (
      (mark.kind !== 'del' && !blocksReplaced) ||
      !isDrawnChange(mark) ||
      isTableDeletion(mark) ||
      absorbed.has(mark)
    ) {
      continue;
    }
    const first = mark.segments[0];
    const last = mark.segments.at(-1);
    if (!first || !last || first.payload === undefined) continue;
    const line = doc.lineAt(first.open.from);
    const lead = doc.sliceString(line.from, first.open.from).replace(MARKER, '');
    let where: Struck['where'];
    // A deletion that is all the text of the file: no block above holds its marker, none follows it.
    let alone = false;
    let segments: { segment: Segment; mark: MarkRange }[] = mark.segments.map((segment) => ({
      segment,
      mark,
    }));
    const hold = new Set<MarkRange>();
    // A table deleted alone, with text typed after it (#470): its payload has no break of its own, and
    // the break after the marker is the opener's carrier, so the marker is the first line's, and
    // the text below is paragraphs of their own.
    const lone =
      !blocksReplaced &&
      !!first.carrier &&
      mark.segments.length === 1 &&
      line.number === 1 &&
      BLANK.test(lead) &&
      first.open.to === line.to &&
      !/\n[ \t>]*$/.test(plainPayload(first.payload)) &&
      /^\s*\|/.test(plainPayload(first.payload));
    if (first.carrier && !lone) {
      if (!CONTAINER_PREFIX.test(lead)) continue;
      where = BLANK.test(lead) ? 'lines' : 'before';
      const lastLine = doc.lineAt(last.open.to);
      // Nothing live between the segments: every line holds markers and blank lines alone.
      let bare = true;
      for (let n = line.number; n <= lastLine.number && bare; n++) {
        const text = doc.line(n).text.replace(MARKER, '');
        bare = where === 'before' ? n !== line.number || text === lead : BLANK.test(text);
      }
      if (!bare || (where === 'before' && mark.segments.length > 1)) continue;
      if (where === 'lines' && !blocksReplaced) {
        // Other people's deletions in the same lines belong to the blocks: found among the
        // segments of all deletions, in file order, by search (not by a scan of every mark).
        const inside = (segment: Segment) =>
          segment.open.from >= line.from && segment.open.to <= lastLine.to;
        const held = new Set<MarkRange>();
        for (
          let i = firstFrom(deletions(), line.from);
          i < deletions().length && deletions()[i]!.segment.open.from <= lastLine.to;
          i++
        ) {
          const found = deletions()[i]!;
          struckStats.visited++;
          if (inside(found.segment)) held.add(found.mark);
        }
        segments = [...held]
          .flatMap((other) => other.segments.map((segment) => ({ segment, mark: other })))
          .sort((a, b) => a.segment.open.from - b.segment.open.from);
        const outside = segments.some(
          ({ segment, mark: other }) => !inside(segment) || !isDrawnChange(other),
        );
        if (outside || segments[0]?.segment !== first) continue;
        for (const { mark: other } of segments) hold.add(other);
      }
    } else {
      where = 'after';
      // At the end of the text; or the opener at the end of its line with a blank line under it, its
      // payload starting with the blank line in front of the blocks: blocks deleted inside a quote
      // or a list item whose opener, on a line of its own, would end it (format §3.4, #1519).
      if (
        mark.segments.length !== 1 ||
        (!lone &&
          !/^\s*$/.test(doc.sliceString(first.open.to, end)) &&
          !(
            first.open.to === line.to &&
            BREAK_FIRST.test(plainPayload(first.payload)) &&
            line.number < doc.lines &&
            BLANK.test(doc.line(line.number + 1).text)
          ))
      )
        continue;
      // The first line of the file, with no text above it, has no block above to hold the marker:
      // the blocks are drawn above its line, which is hidden like the ledger and leaves the caret
      // a place, as in Clean.
      alone = BLANK.test(lead) && line.number === 1;
      if (alone) where = 'before';
    }
    // Read inside the quotes they are in, with no marker of those quotes (#1904).
    segments = unquotedSegments(segments, quotes);
    const blocks = blocksReplaced
      ? blocksReplaced
      : deletedBlocks(
          segments.map(({ segment }) => segment),
          {
            lead: lead.slice(quoteMarks(lead, quotes)),
            atEnd: where === 'after' || alone,
            alone,
            tableRows: GHOST_ROWS,
          },
        );
    if (!blocks) continue;
    // Of the text that is all the text, only a table is drawn as a block: any other stays as the text
    // on its line that it is, which the caret rests on (`hideMarkerLines`).
    if (alone && !blocks.every((block) => block.kind.kind === 'table')) continue;
    // Each stretch of the blocks' text in the color of the person who deleted it.
    const owners: { to: number; color: number; moved: boolean }[] = [];
    let total = 0;
    for (const { segment, mark: owner } of segments) {
      total += plainPayload(segment.payload ?? '').length;
      owners.push({ to: total, color: colorOf(owner), moved: isMoved(owner) });
    }
    // The last holds the rest: the text of an empty item that a list replaced reads it with (#2106).
    owners.at(-1)!.to = Infinity;
    const drawn = new Set<number>();
    const struckBlock = blocks.map((block): StruckBlock => {
      // A table is drawn as a table, with its cells' text in the colors of whose it is.
      if (block.kind.kind === 'table') {
        const table = ghostTableOf(block.kind, owners, colorOf(mark), marks);
        for (const color of ghostColors(table)) drawn.add(color);
        return { kind: { ...block.kind, rows: [] }, runs: [], table };
      }
      const runs: StruckRun[] = [];
      const add = (text: string, color: number, moved: boolean) => {
        const previous = runs.at(-1);
        if (previous?.color === color && (previous.moved ?? false) === moved) previous.text += text;
        else runs.push(moved ? { text, color, moved } : { text, color });
      };
      const ownMoved = isMoved(mark);
      block.pieces.forEach((piece, index) => {
        if (index > 0)
          add(
            block.kind.kind === 'code' ? '\n' : ' ',
            runs.at(-1)?.color ?? colorOf(mark),
            runs.at(-1)?.moved ?? ownMoved,
          );
        let at = piece.at;
        while (at < piece.at + piece.text.length) {
          const owner = owners.find((candidate) => at < candidate.to) ?? owners.at(-1)!;
          const to = Math.min(piece.at + piece.text.length, owner.to);
          add(piece.text.slice(at - piece.at, to - piece.at), owner.color, owner.moved);
          at = Math.max(to, at + 1);
        }
      });
      if (marks) add('¶', runs.at(-1)?.color ?? colorOf(mark), runs.at(-1)?.moved ?? ownMoved);
      for (const run of runs) drawn.add(run.color);
      const indent = 'indent' in block ? (block as DeletedBlock).indent : undefined;
      return { kind: block.kind, runs, ...(indent ? { indent } : {}) };
    });
    drawn.add(colorOf(mark));
    const item: Struck = {
      id: mark.id,
      where,
      at: where === 'before' ? line.from : where === 'after' ? line.to : first.open.from,
      colors: drawn,
      blocks: struckBlock,
      quotes,
      moved: isMoved(mark),
    };
    struck.set(mark, item);
    for (const other of hold) if (other !== mark) absorbed.add(other);
  }
  return { struck, absorbed };
}

function analyze(state: EditorState, kept: number | null, zone?: Zone): Model {
  const model: Model = {
    hidden: [],
    blocks: [],
    carriedLines: new Map(),
    placed: [],
    layers: [],
    rows: [],
    comments: [],
    struck: [],
  };
  const mode = state.field(viewModeField);
  if (mode === 'raw') return model;
  const whole = state.field(parsedField);
  // In a window, the marks that open in it, and those of a block of its own that reach into it
  // from above, whose pieces that start in the window it draws (`windows.ts`).
  const marksHere = zone ? marksReaching(whole, zone.from, zone.to) : whole.marks;
  const parsed = zone ? { ...whole, marks: marksHere } : whole;
  // A move's link is read in the whole file's marks: its partner is often outside the window.
  const fileMarks = whole.marks;
  // Simple is Redlines with the changes' looks mostly off (design: The views and the looks): the same
  // parts and layers, so that the bars land on the same lines, with no deleted text, no underline
  // (an insertion is only in its author's color), no tint and no marks of line breaks.
  // Comments, highlights and pins are drawn as in Redlines.
  const markup = mode === 'redlines' || mode === 'simple';
  const redlines = mode === 'redlines';
  const marks = redlines && state.facet(lineBreakMarksFacet);
  const colors = colorsOf(state);
  const threads = new Map(parsed.ledger.comments.map((thread) => [thread.id, thread]));
  // Blocks deleted whole are drawn as blocks, only in Redlines: Simple and Clean draw none.
  const blocks = redlines
    ? struckBlocks(state, parsed, colors, state.facet(lineBreakMarksFacet))
    : null;
  if (blocks) model.struck = [...blocks.struck.values()];
  for (const mark of parsed.marks) {
    const color = colors.get(mark.entry.by) ?? 0;
    const author = colorClass(color);
    const change = isDrawnChange(mark);
    // Blocks put in a quote, or taken out of one, as a replacement of them (format §2.6, "Quote
    // levels", #1882): the words are the same, so it is drawn as the format change it is, with no
    // text struck and none underlined as new. The bar and the card mark it.
    const quoteLevel = mark.kind === 'sub' && quoteLevelChange(parsed, mark) !== null;
    // A resolved comment is settled, and its text is no longer tinted.
    const tinted = mark.kind === 'hl' || (mark.kind === 'cmt' && !threads.get(mark.id)?.resolved);
    for (const segment of mark.segments) {
      const parts: Part[] = [];
      const { from, to } = segment.content;
      // A format change's payload is its operations, never deleted text.
      // A deleted row is drawn as a ghost row of its table (`table/ghosts.ts`), never as text.
      if (
        markup &&
        change &&
        mark.kind !== 'ins' &&
        mark.kind !== 'fmt' &&
        segment.payload &&
        !isTableDeletion(mark)
      ) {
        // A block drawn as a block takes its own bar, and leaves the lines around it alone.
        const asBlock = blocks?.struck.has(mark) || blocks?.absorbed.has(mark);
        if (!asBlock) {
          // A picture that became another (a resize) is drawn as the new picture, and the bar and the
          // card mark it: its old source is never shown struck through (#1197).
          const picture =
            mark.kind === 'sub' &&
            pictureOf(plainPayload(segment.payload)) !== null &&
            pictureOf(state.sliceDoc(from, to)) !== null;
          // The old text as it read when it was replaced: the marks it holds are drawn as their
          // newest view, never as their markers (#1740).
          const old = newestOldText(
            parsed,
            mark,
            segment,
            state.sliceDoc(state.doc.lineAt(segment.open.from).from, segment.open.from),
          );
          const text =
            redlines && !picture && !quoteLevel
              ? deletedText(old, marks, inTable(state, from))
              : '';
          const whole =
            redlines &&
            text !== '' &&
            mark.kind === 'sub' &&
            replacesBlock(state.doc, segment, parsed.ledgerRange?.from ?? state.doc.length);
          // A heading's marks, which stand before the old text while the caret shows them.
          const before = whole
            ? state.sliceDoc(state.doc.lineAt(segment.open.from).from, segment.open.from)
            : '';
          const hang = whole ? headingMarks(before) : null;
          const quote = hang ? quoteMarkers(before) : '';
          parts.push({
            text,
            className: text ? `rl-del${movedDel(mark, fileMarks)} ${author}` : '',
            color,
            change: true,
            mark: mark.id,
            ...(whole ? { whole } : {}),
            ...(hang ? { hang } : {}),
            ...(quote ? { quote } : {}),
          });
        }
      }
      if (markup && tinted && !segment.close) {
        parts.push({ text: '', className: `rl-cmt-point ${author}`, color, change: false });
      }
      // An inserted table row: a change bar, in Simple too, and in Redlines its line has the author's
      // tint and underline.
      if (markup && mark.kind === 'ins' && mark.payload === 'row') {
        parts.push({ text: '', className: '', color, change: true });
        // Simple draws the text of the row in the author's color, with no tint and no underline.
        if (redlines) {
          const moved = moveLink(mark, fileMarks) === undefined ? '' : ' rl-moved-row';
          model.rows.push({ at: segment.open.from, className: `rl-ins-row${moved} ${author}` });
        } else {
          model.rows.push({ at: segment.open.from, className: `rl-ins-row-plain ${author}` });
        }
      }
      // A deleted table column: a change bar on each row of its table, in Simple too; the ghost cells
      // are drawn by the layout.
      if (markup && isColDeletion(mark)) {
        const table = tableAbove(state, segment.open.from);
        for (const row of table?.rows ?? []) {
          model.layers.push({ from: row.from, to: row.from, className: '', color, change: true });
        }
      }
      // A deleted table row: in Redlines its ghost row carries the bar. Simple draws no ghost, so the
      // bar is on the row that stands where it was, the row below it or else the last row, as the
      // bar of a block deleted whole is on the block below (#1877: a deleted row left no sign). The
      // kept copy of a moved row is no change of its own: the row at its new place has the bar.
      if (mode === 'simple' && isRowDeletion(mark) && moveLink(mark, fileMarks) === undefined) {
        const table = tableAbove(state, segment.open.from);
        const position = Number(/^row=(\d+)/.exec(mark.payload ?? '')?.[1] ?? 0);
        const row = table?.rows[position] ?? table?.rows.at(-1);
        if (row) {
          model.layers.push({ from: row.from, to: row.from, className: '', color, change: true });
        }
      }
      // An inserted table column: a change bar on each row, and in Redlines its cells have the
      // author's tint and underline.
      if (markup && isColInsertion(mark)) {
        // (The cells are tinted and underlined by the layout, which has the cell: `rl-ins-col`.)
        for (const cell of insertedColumnCells(state, mark)) {
          model.layers.push({ from: cell.from, to: cell.from, className: '', color, change: true });
        }
      }
      // A box checked or unchecked: its point mark has no text, and its line has a change bar.
      if (
        markup &&
        change &&
        mark.kind === 'fmt' &&
        !segment.close &&
        boxChange(state.sliceDoc(segment.open.from, segment.open.to)) !== null
      ) {
        parts.push({ text: '', className: '', color, change: true });
      }
      if (markup && mark.kind === 'split') {
        const className = marks ? `rl-split ${author}` : '';
        parts.push({ text: '', className, color, change: true, split: true, id: mark.id });
      }
      // An alignment change of a table (format §3.7): the table is not the text it changed. A bar on the
      // header row, and in Redlines a dotted underline under the header text of each column changed;
      // the new alignment is what the delimiter row says.
      const aligned = markup && mark.kind === 'fmt' && isAlignMark(mark);
      if (aligned) {
        const found = alignedColumns(state, mark);
        const header = found?.table.rows[0];
        if (found && header) {
          model.layers.push({
            from: header.from,
            to: header.from,
            className: '',
            color,
            change: true,
          });
          if (redlines) {
            for (const col of found.cols) {
              const cell = header.cells[col];
              if (!cell || cell.textTo <= cell.textFrom) continue;
              model.layers.push({
                from: cell.textFrom,
                to: cell.textTo,
                className: `rl-fmt ${author}`,
                color,
                change: true,
              });
            }
          }
        }
      }
      // The text of a format change, after the carrier of an opener alone on its line, as a block's
      // is. A box's mark is a point, and draws nothing of its own.
      const start = segment.carrier?.to ?? from;
      if (aligned) {
        // (drawn above)
      } else if (markup && mark.kind === 'fmt' && segment.close && start < to) {
        const className = redlines ? `rl-fmt ${author}` : '';
        model.layers.push({ from: start, to, className, color, change: true });
      } else if (markup && mark.kind !== 'fmt' && segment.close && from < to) {
        if (change && mark.kind !== 'del') {
          // Simple: the author's color, without the underline.
          // The new place of moved blocks (format §3.14): a double underline, as a moved row has.
          const moved =
            mark.kind === 'ins' && moveLink(mark, fileMarks) !== undefined ? ' rl-moved' : '';
          const className = quoteLevel
            ? redlines
              ? `rl-fmt ${author}`
              : ''
            : redlines
              ? `rl-ins${moved} ${author}`
              : `rl-ins-plain ${author}`;
          // A substitution's text starts after the carrier of an opener alone on its line, which
          // its old text is drawn after: struck text is no inserted text.
          const start =
            mark.kind === 'sub' && segment.carrier && segment.carrier.to < to
              ? segment.carrier.to
              : from;
          // Each line's indentation, quote markers and bullet are left out (#1567): they are no
          // text, and an underline there runs under the empty space in front of the bullets.
          for (const piece of withoutLinePrefixes(parsed.text, start, to)) {
            model.layers.push({ ...piece, className, color, change: true });
            // A moved picture's new place: the double underline goes under the picture, which
            // draws no text to underline (#2188).
            const text = state.sliceDoc(piece.from, piece.to);
            if (redlines && moved && pictureOf(text) !== null) {
              const at = piece.from + text.length - text.trimStart().length;
              model.rows.push({ at, className: `rl-moved-picture ${author}` });
            }
          }
        } else if (tinted) {
          model.layers.push({ from, to, className: `rl-cmt ${author}`, color, change: false });
        }
      }
      model.hidden.push({
        ...segment.open,
        opener: true,
        parts,
        ...(mark.kind === 'split' ? { split: true } : {}),
      });
      if (segment.close)
        model.hidden.push({ ...closerRange(parsed.text, segment.close), opener: false, parts: [] });
    }
  }
  model.hidden.sort((a, b) => a.from - b.from);
  const here = zone ? commentSpansIn(state, zone.from, zone.to) : commentSpans(state);
  const comments = ordinaryComments(here, model.hidden, parsed.ledgerRange);
  // Small dimmed notes in Redlines (design §5.5); Clean is the document without them.
  if (redlines) model.comments = comments;
  else {
    const hidden = comments.map((span) => ({ ...span, opener: false, parts: [], comment: true }));
    pushAll(model.hidden, hidden);
    model.hidden.sort((a, b) => a.from - b.from);
  }
  const ledger = parsed.ledgerRange;
  if (!zone || (ledger && ledger.from >= zone.from && ledger.from < zone.to)) {
    hideLedger(state.doc, ledger, model);
  }
  // Blank lines between blocks are structure, never lines (design: block editing).
  // The empty paragraph Return opened is drawn, wherever the caret is, while it is open.
  const blank = openBlock(state)?.empty ?? null;
  pushAll(
    model.blocks,
    zone ? blankLinesIn(state, zone.from, zone.to, kept, blank) : blankLines(state, kept, blank),
  );
  // The tag lines of containers, and what a closed section folds away (blocks/containers.ts).
  pushAll(model.blocks, hiddenContainerLines(state));
  // The empty paragraph that is open is no blank line that a marker's line takes along.
  const open = openBlock(state)?.empty ?? null;
  const drawn = (line: Line) => open !== null && line.from <= open.to && line.to >= open.from;
  hideMarkerLines(state.doc, model, parsed.ledgerRange?.from ?? state.doc.length, drawn, kept);
  tintStruckText(model);
  return zone ? within(model, zone) : sorted(model);
}

/**
 * Gives deleted text inside a comment's or a highlight's range that range's tint (#1376): while
 * the deletion is pending, the comment is still on those words. The text is drawn by a widget in
 * place of the deletion's marker, which the comment's mark decoration doesn't reach.
 */
function tintStruckText(model: Model): void {
  const tints = model.layers.filter((layer) => layer.className.startsWith('rl-cmt '));
  if (!tints.length) return;
  for (const hidden of model.hidden) {
    if (!hidden.parts.some((part) => part.change && part.text)) continue;
    // The innermost: the shortest range that holds the marker.
    let tint: Layer | undefined;
    for (const layer of tints) {
      if (layer.from > hidden.from || layer.to < hidden.to || layer.from === layer.to) continue;
      if (!tint || layer.to - layer.from < tint.to - tint.from) tint = layer;
    }
    if (!tint) continue;
    hidden.parts = hidden.parts.map((part) =>
      part.change && part.text ? { ...part, tint: tint.className } : part,
    );
  }
}

/** The model in the order its pieces start, as a window's pieces are put among the others'. */
function sorted(model: Model): Model {
  model.placed.sort((a, b) => a.at - b.at);
  model.layers.sort((a, b) => a.from - b.from);
  model.rows.sort((a, b) => a.at - b.at);
  model.struck.sort((a, b) => a.at - b.at);
  return model;
}

const startsIn = (zone: Zone, pos: number) => pos >= zone.from && pos < zone.to;

/** What a window's model holds of the pieces that start in it. */
function within(model: Model, zone: Zone): Model {
  const keep = <T>(items: T[], at: (item: T) => number) =>
    items.filter((item) => startsIn(zone, at(item)));
  return sorted({
    hidden: keep(model.hidden, (item) => item.from),
    blocks: keep(model.blocks, (item) => item.from),
    placed: keep(model.placed, (item) => item.at),
    layers: keep(model.layers, (item) => item.from),
    rows: keep(model.rows, (item) => item.at),
    comments: keep(model.comments, (item) => item.from),
    struck: keep(model.struck, (item) => item.at),
    carriedLines: new Map([...model.carriedLines].filter(([line]) => startsIn(zone, line))),
  });
}

/**
 * Ordinary HTML comments, such as an author's `<!-- TODO -->`, which are content: each from its
 * `<!--` to its own `-->`. The Markdown parser's comment block runs on to the end of the line
 * with the `-->`, and that line may hold more text and comments. To the parser, markers and the
 * ledger are comments too. A `<!--` that is never closed stays text.
 */
function ordinaryComments(spans: readonly Span[], markers: Span[], ledger: Span | null): Span[] {
  const taken = (ledger ? [...markers, ledger] : markers).toSorted((a, b) => a.from - b.from);
  const comments: Span[] = [];
  let next = 0;
  for (const span of spans) {
    while (next < taken.length && taken[next]!.to <= span.from) next++;
    const overlap = taken[next];
    if (!overlap || overlap.from >= span.to) comments.push(span);
  }
  return comments;
}

/**
 * The ledger never shows (design §5.5). When it ends its line, as it does, it is hidden as whole
 * lines together with the blank line before it, so the caret can't land beside it.
 */
function hideLedger(doc: Text, ledger: Span | null, model: Model): void {
  if (!ledger) return;
  if (doc.lineAt(ledger.to).to !== ledger.to) {
    model.hidden.push({ ...ledger, opener: false, parts: [] });
    model.hidden.sort((a, b) => a.from - b.from);
    return;
  }
  const atLineEnd = doc.lineAt(ledger.from).to === ledger.from;
  model.blocks.push({ from: atLineEnd ? ledger.from + 1 : ledger.from, to: ledger.to });
}

/**
 * Lines `first` to `last` as a hidden block, with the blank line beside them, if there is one:
 * after them for an opener, before them for a closer (format §3.3). A comment takes the blank line
 * after it, or the one before it when it ends the file, so no blank line is left at the end; one
 * with text right below it takes neither, because that blank line keeps the blocks apart.
 */
function linesBlock(
  doc: Text,
  first: number,
  last: number,
  side: 'after' | 'before' | 'either',
  drawn: (line: Line) => boolean = () => false,
) {
  const blank = (n: number) =>
    n >= 1 && n <= doc.lines && BLANK.test(doc.line(n).text) && !drawn(doc.line(n));
  if (side !== 'before' && blank(last + 1)) {
    return { from: doc.line(first).from, to: doc.line(last + 1).to };
  }
  const before = side === 'before' || (side === 'either' && last === doc.lines);
  if (before && blank(first - 1)) {
    return { from: doc.line(first - 1).from, to: doc.line(last).to };
  }
  return { from: doc.line(first).from, to: doc.line(last).to };
}

/**
 * A mark that starts or ends a block has its marker on a line of its own (format §3.3). Such a
 * line is hidden, with the blank line after an opener or before a closer, so it leaves no empty
 * line, and deleted text on it is drawn at the start of the block below, if there is one. An
 * inserted line break's marker on such a line, as the second of Enter three times in a paragraph
 * leaves it, has its pilcrow drawn at the end of the text above instead, where the break shows,
 * beside the pilcrow of a break there ("¶¶"): at the start of the block below, it would stand on
 * the first letter. A marker after a list item's bullet is hidden together with the line break
 * after it, which brings the item's text up to its bullet. In Clean, a line that holds only
 * ordinary comments hides too (see `linesBlock`); a comment is never an opener, so it joins no
 * lines.
 */
function hideMarkerLines(
  doc: Text,
  model: Model,
  bodyEnd: number,
  drawn: (line: Line) => boolean,
  kept: number | null = null,
): void {
  /** Whether a line with text follows line `n`, before the ledger, to draw deleted text on. */
  const textBelow = (n: number) => {
    for (let k = n + 1; k <= doc.lines && doc.line(k).from < bodyEnd; k++) {
      if (!BLANK.test(doc.line(k).text)) return true;
    }
    return false;
  };
  const byLine = new Map<number, Hidden[]>();
  const moved: { line: number; parts: Part[] }[] = [];
  for (const hidden of model.hidden) {
    const line = doc.lineAt(hidden.from);
    if (hidden.to <= line.to) {
      const onLine = byLine.get(line.number);
      if (onLine) onLine.push(hidden);
      else byLine.set(line.number, [hidden]);
      continue;
    }
    // Hidden text over several lines is a comment, or a ledger that doesn't end its line. A
    // comment alone on its lines hides with them.
    const last = doc.lineAt(hidden.to);
    const before = doc.sliceString(line.from, hidden.from);
    if (!hidden.comment || !BLANK.test(before + doc.sliceString(hidden.to, last.to))) continue;
    model.blocks.push(linesBlock(doc, line.number, last.number, 'either', drawn));
  }
  const joined = new Map<Hidden, Hidden | null>();
  /** Lines of markers alone that the join of a bullet's marker took along. */
  const absorbed = new Set<number>();
  /** What a line has besides the markers on it. */
  const markersOutside = (line: Line, markers: Hidden[]) => {
    let rest = '';
    let at = line.from;
    for (const marker of markers) {
      rest += doc.sliceString(at, marker.from);
      at = marker.to;
    }
    return rest + doc.sliceString(at, line.to);
  };
  for (const [n, markers] of byLine) {
    if (absorbed.has(n)) continue;
    const line = doc.line(n);
    const first = markers[0]!;
    const last = markers.at(-1)!;
    let between = '';
    for (let i = 1; i < markers.length; i++) {
      between += doc.sliceString(markers[i - 1]!.to, markers[i]!.from);
    }
    const before = doc.sliceString(line.from, first.from);
    const after = doc.sliceString(last.to, line.to);
    const opener = markers.some((marker) => marker.opener);
    const parts = markers.flatMap((marker) => marker.parts);
    // The line of an inserted line break that a bullet, quote markers or indentation come before
    // is a line of the text, as Enter in front of the first word of an item or a quote's line
    // leaves it (`- ` and the split): the line break after the marker is no carrier, and shows.
    if (before !== '' && markers.some((marker) => marker.split)) continue;
    // A `>` right against a marker is text, typed in front of it, not the marker of a quote: a
    // quote's own are followed by a space (format §3.2).
    if (!before.endsWith('>') && BLANK.test(before + between + after)) {
      // The caret is on it (an empty paragraph the caret just opened inside an insertion): it
      // shows as the empty line the caret is on, its markers hidden where they stand (#670).
      if (kept === line.from) continue;
      // Deleted text with no block below it, as when all the text is deleted, stays on its line.
      if (parts.some((part) => part.text) && !textBelow(n)) continue;
      const comments = markers.every((marker) => marker.comment);
      model.blocks.push(
        linesBlock(doc, n, n, opener ? 'after' : comments ? 'either' : 'before', drawn),
      );
      if (parts.length) moved.push({ line: n, parts });
    } else if (opener && CONTAINER_PREFIX.test(before) && /^[ \t]*$/.test(between + after)) {
      const all = [...markers];
      const carried = [...parts];
      const absorbing: number[] = [];
      // Only a line with the container's whole prefix is in it: no lazy line goes on a paragraph
      // past a blank line, nor on the opener's line, a marker alone (an HTML block). A block outside
      // it, such as a heading after a list whose last item's text is all deleted, or the next item
      // of the list, is no text of the item, and stays a block of its own, as the format reads it
      // (no carrier, #1445, #1508).
      const prefix = continuationPrefix(before);
      let outside = false;
      let next = n + 1;
      // (Not right after the first item of a list under a line of text, as the format reads it.)
      const underText = n > 1 && itemUnderText(doc.line(n - 1).text, before);
      for (;;) {
        const from = next;
        while (next <= doc.lines && BLANK.test(doc.line(next).text)) next++;
        if (next > doc.lines) break;
        if (!holdsPrefix(doc.line(next).text, prefix) && (next > from || !underText)) {
          outside = true;
          break;
        }
        // Another marker alone on the next line, as a change typed at the start of the item's text
        // writes it (`- <!--fmt …-->`, `<!--ins …-->`, the text): the item's text comes up past it
        // too, or the line it is on would stand between the bullet and the text.
        const more = byLine.get(next);
        if (!more || more.some((marker) => marker.split)) break;
        const rest = markersOutside(doc.line(next), more);
        if (!BLANK.test(rest)) break;
        pushAll(all, more);
        pushAll(
          carried,
          more.flatMap((marker) => marker.parts),
        );
        absorbing.push(next);
        next++;
      }
      if (outside) continue;
      for (const taken of absorbing) {
        absorbed.add(taken);
        model.carriedLines.set(doc.line(taken).from, line.from);
      }
      if (next > doc.lines) continue;
      const text = doc.line(next);
      const to = text.from + /^[ \t>]*/.exec(text.text)![0].length;
      for (const marker of all) joined.set(marker, null);
      joined.set(first, { from: first.from, to, opener: true, parts: carried });
    }
  }

  model.blocks.sort((a, b) => a.from - b.from);
  const blocks: Span[] = [];
  for (const block of model.blocks) {
    const previous = blocks.at(-1);
    // Blocks one line break apart hide as one.
    if (previous && block.from <= previous.to + 1) previous.to = Math.max(previous.to, block.to);
    else blocks.push({ ...block });
  }
  model.blocks = blocks;
  model.hidden = model.hidden.flatMap((hidden) => {
    const replaced = joined.get(hidden);
    if (replaced !== undefined) return replaced ? [replaced] : [];
    return spanAt(blocks, hidden.from) ? [] : [hidden];
  });
  /** The nearest line above `pos`, where a hidden block starts, that shows text; null at the top. */
  const lineAbove = (pos: number) => {
    for (let n = doc.lineAt(pos).number - 1; n >= 1; n--) {
      const line = doc.line(n);
      if (!BLANK.test(line.text) && !spanAt(blocks, line.from)) return line;
    }
    return null;
  };
  const placed = new Map<string, Model['placed'][number]>();
  const place = (at: number, side: -1 | 1, parts: Part[]) => {
    const key = `${at} ${side}`;
    const same = placed.get(key);
    if (same) pushAll(same.parts, parts);
    else placed.set(key, { at, side, parts: [...parts] });
  };
  for (const { line, parts } of moved) {
    const block = spanAt(blocks, doc.line(line).from)!;
    const above = parts.some((part) => part.split) ? lineAbove(block.from) : null;
    if (above) {
      const breaks = parts.filter((part) => part.split);
      // Drawn with the pilcrow of a line break at the end of that line, so that they stand side by
      // side.
      const beside = model.hidden.findLast(
        (hidden) =>
          hidden.from >= above.from &&
          hidden.to <= above.to &&
          hidden.parts.some((part) => part.split),
      );
      if (beside) beside.parts = [...beside.parts, ...breaks];
      else place(above.to, 1, breaks);
    }
    const rest = above ? parts.filter((part) => !part.split) : parts;
    if (!rest.length) continue;
    const below = doc.lineAt(block.to).number + 1;
    let at = Math.max(0, block.from - 1);
    if (below <= doc.lines) {
      const text = doc.line(below);
      at = text.from + /^[ \t>]*/.exec(text.text)![0].length;
    }
    place(at, -1, rest);
  }
  model.placed = [...placed.values()];
}

/** The classes of a change bar for changes by these colors: one author's, or gray for several. */
function barClass(colors: Set<number>): string {
  if (!colors.size) return '';
  const [only] = colors;
  // An unknown author's bar is gray too.
  return colors.size === 1 && only ? `rl-bar ${colorClass(only)}` : 'rl-bar rl-bar-mixed';
}

/**
 * Where a change is, for the change bars: the text it is drawn on, from `from` to `to`, or a point
 * (`from` is `to`) where it stands: deleted text, which a view may hide, an inserted line break, a
 * box checked, a table's row. In its author's color.
 */
export interface ChangeSpan {
  from: number;
  to: number;
  color: number;
}

/** The changes of a model, in the order of the parts that hold them. */
function changeSpans(model: Model): ChangeSpan[] {
  const spans: ChangeSpan[] = [];
  for (const { from, to, color, change } of model.layers)
    if (change) spans.push({ from, to, color });
  for (const { from, parts } of model.hidden) {
    for (const part of parts) if (part.change) spans.push({ from, to: from, color: part.color });
  }
  for (const { at, parts } of model.placed) {
    for (const part of parts) if (part.change) spans.push({ from: at, to: at, color: part.color });
  }
  return spans;
}

/** The change bar classes of each line, by line number: which lines hold a change, and whose. */
function bars(
  doc: Text,
  spans: readonly ChangeSpan[],
  hidden: readonly { from: number; to: number }[] = [],
): Map<number, string> {
  const colors = new Map<number, Set<number>>();
  // A line that starts inside a hidden range that began on an earlier line is drawn as one with it
  // (a bullet and its text over hidden marker lines): the one line the view renders is the first,
  // which takes the class (#654).
  const multi = hidden.filter(({ from, to }) => doc.lineAt(from).number !== doc.lineAt(to).number);
  const firsts = new Map<number, number>();
  const first = (n: number): number => {
    const known = firsts.get(n);
    if (known !== undefined) return known;
    // A range that ends where the line starts has taken the break before it too.
    const start = doc.line(n).from;
    const range = multi.find((r) => r.from < start && start <= r.to);
    const found = range ? first(doc.lineAt(range.from).number) : n;
    firsts.set(n, found);
    return found;
  };
  for (const { from, to, color } of spans) {
    for (let n = doc.lineAt(from).number, last = doc.lineAt(to).number; n <= last; n++) {
      const key = multi.length ? first(n) : n;
      const onLine = colors.get(key);
      if (onLine) onLine.add(color);
      else colors.set(key, new Set([color]));
    }
  }
  return new Map([...colors].map(([n, onLine]) => [n, barClass(onLine)]));
}

/**
 * The opening marks of an ATX heading and the space after them (`## `), from the text of its line
 * before a change's opener, with the hidden markers of other changes taken out; null when the text
 * is anything else.
 */
export function headingMarks(before: string): string | null {
  // After a quote's or an item's markers, which the old text's row and the new one share (#2193).
  const shown = before.replace(/<!--[^]*?-->/g, '').replace(HEADING_CONTAINER, '');
  return /^ {0,3}#{1,6}[ \t]+$/.test(shown) ? shown : null;
}

/**
 * The quote markers a heading's line starts with, each with its space (`> > `), when nothing but
 * quotes stands before the heading's marks; otherwise none (an item's marker is drawn apart).
 */
export function quoteMarkers(before: string): string {
  const shown = before.replace(/<!--[^]*?-->/g, '');
  const quotes = /^(?:[ \t]*>[ \t]?)+/.exec(shown)?.[0] ?? '';
  return quotes && /^ {0,3}#{1,6}[ \t]+$/.test(shown.slice(quotes.length)) ? quotes : '';
}

/** The markers of the quotes and items a heading's line starts with, each with its space. */
const HEADING_CONTAINER = /^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+))*/;

/** Deleted text, pins and pilcrows, drawn in place of hidden markers. */
class MarkupWidget extends WidgetType {
  readonly parts: readonly Part[];

  constructor(parts: readonly Part[]) {
    super();
    this.parts = parts;
  }

  override eq(other: MarkupWidget): boolean {
    return (
      other.parts.length === this.parts.length &&
      other.parts.every(
        (part, i) =>
          part.text === this.parts[i]?.text &&
          part.className === this.parts[i]?.className &&
          part.whole === this.parts[i]?.whole &&
          part.hang === this.parts[i]?.hang &&
          part.quote === this.parts[i]?.quote &&
          part.mark === this.parts[i]?.mark &&
          part.id === this.parts[i]?.id &&
          part.tint === this.parts[i]?.tint,
      )
    );
  }

  override toDOM(): HTMLElement {
    const spans: HTMLElement[] = [];
    for (const part of this.parts) {
      const span = document.createElement('span');
      span.className = part.className;
      span.textContent = part.text;
      if (part.split && part.id) span.dataset['rlChange'] = part.id;
      // Deleted text carries its change, which a card finds by it.
      if (part.mark && part.text) span.dataset['mark'] = part.mark;
      // The old text of a block replaced whole ends its own line: the new text starts below it.
      if (part.whole) span.append(document.createElement('br'));
      // The pilcrows of line breaks stand in a box, side by side when there are several ("¶¶").
      const last = spans.at(-1);
      if (part.tint) {
        // In a comment's range: its tint around the struck text, in the comment author's color.
        const tinted = document.createElement('span');
        tinted.className = part.tint;
        tinted.append(span);
        spans.push(tinted);
      } else if (!part.split) spans.push(span);
      else if (last?.className === 'rl-splits') last.append(span);
      else {
        const box = document.createElement('span');
        box.className = 'rl-splits';
        box.append(span);
        spans.push(box);
      }
      if (part.hang) {
        // The heading's marks again, unseen, before the new text: their room only while the
        // heading's own marks show (the theme's `.rl-heading-hang`), so that the new text starts
        // under the old. Drawn by the style, they are no text of the element.
        const hang = document.createElement('span');
        hang.className = 'rl-heading-hang';
        hang.dataset['rlMarks'] = part.hang;
        // A quote's markers show alone with the caret at them, and with the heading's marks.
        hang.dataset['rlQuote'] = part.quote ?? '';
        hang.dataset['rlLead'] = `${part.quote ?? ''}${part.hang}`;
        // An indented heading's spaces before its marks show whether its marks do or not.
        hang.dataset['rlIndent'] = /^[ \t]*/.exec(part.hang)![0];
        hang.setAttribute('aria-hidden', 'true');
        spans.push(hang);
      }
    }
    if (spans.length === 1) return spans[0]!;
    const wrap = document.createElement('span');
    for (const span of spans) wrap.append(span);
    return wrap;
  }

  /** A click on deleted text puts the caret beside it. */
  override ignoreEvent(): boolean {
    return false;
  }
}

/** The blocks of one or more whole-block deletions drawn as blocks, struck where they were. */
class StruckWidget extends WidgetType {
  readonly deleted: readonly Struck[];
  /** Whether a list item stands right above, so that a struck item is the next of its list. */
  readonly afterItem: boolean;
  /** Whether it stands after the last line of the text, below the line it belongs to. */
  readonly after: boolean;

  constructor(deleted: readonly Struck[], afterItem: boolean, after = false) {
    super();
    this.deleted = deleted;
    this.afterItem = afterItem;
    this.after = after;
  }

  override eq(other: StruckWidget): boolean {
    return (
      other.afterItem === this.afterItem &&
      other.after === this.after &&
      other.deleted.length === this.deleted.length &&
      other.deleted.every(
        (item, i) =>
          item.id === this.deleted[i]!.id &&
          item.quotes === this.deleted[i]!.quotes &&
          item.moved === this.deleted[i]!.moved &&
          JSON.stringify(item.blocks) === JSON.stringify(this.deleted[i]!.blocks) &&
          [...item.colors].join() === [...this.deleted[i]!.colors].join(),
      )
    );
  }

  override get estimatedHeight(): number {
    return this.deleted.reduce(
      (sum, item) =>
        item.blocks.reduce(
          (height, block) => height + (block.table ? ghostTableHeight(block.table) : 28),
          sum,
        ),
      0,
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'rl-struck-blocks';
    if (this.after) wrap.dataset['after'] = 'true';
    let item = this.afterItem;
    const indents: number[] = [];
    for (const deleted of this.deleted) {
      const bar = barClass(deleted.colors);
      for (const block of deleted.blocks) {
        // A table is its own element, laid out as a table (`table/ghost-table.ts`), and no item.
        if (block.table) {
          const table = ghostTableDOM(block.table, deleted.id, bar);
          // A moved table's old place is struck twice, as a moved row's is (#2235).
          if (deleted.moved) table.classList.add('rl-ghost-moved');
          wrap.append(table);
          item = false;
          continue;
        }
        const { kind } = block;
        // The items this run drew before a paragraph, which it may be indented under.
        const itemsAbove = [...indents];
        if (kind.kind !== 'item') indents.length = 0;
        const div = document.createElement('div');
        div.dataset['mark'] = deleted.id;
        // In a quote (#1904), the block is drawn in a shell that is the quote's lines: its bars, its
        // padding and the space above the block, as a line of the quote is (below).
        const quoted = deleted.quotes > 0;
        const classes = quoted ? [] : ['rl-struck', bar];
        if (kind.kind === 'heading') classes.push(`rl-h${kind.level}`);
        else if (kind.kind === 'quote') classes.push('rl-quote');
        // Code: its lines apart, in the code font, as the preview draws it, with no fence.
        else if (kind.kind === 'code') {
          classes.push('rl-codeblock', 'rl-codeblock-first', 'rl-codeblock-last');
          div.style.whiteSpace = 'pre-wrap';
        } else if (kind.kind === 'item') classes.push('rl-hang', 'rl-li');
        // A paragraph indented under an item (one deleted above, or the live one this follows) is
        // the item's: it starts at the item's text, as it did (#2193).
        if (kind.kind === 'paragraph' && block.indent && (item || itemsAbove.length)) {
          let level = itemsAbove.filter((at) => at < block.indent!).length;
          if (!level) level = 1;
          classes.push('rl-hang');
          div.style.setProperty('--rl-hang', String(level * LEVEL_COLS));
          div.style.textIndent = '0';
        }
        const space = kind.kind === 'item' && item ? 'rl-space-item' : 'rl-space-block';
        // Code takes the space above it inside its tint, as it does outside a quote.
        const spaced = !quoted || kind.kind === 'code';
        if (spaced) classes.push(space);
        item = kind.kind === 'item';
        div.className = classes.join(' ');
        if (kind.kind === 'item') {
          // The item's level, from the indents of the items before it in this run (the parse's
          // nesting isn't there): one deeper than the nearest item it is indented past.
          while (indents.length && indents[indents.length - 1]! >= kind.indent) indents.pop();
          indents.push(kind.indent);
          const level = indents.length + (indents.length === 1 && kind.indent > 0 ? 1 : 0);
          const depth = Math.min(level, BULLETS.length);
          const mark = document.createElement('span');
          mark.className = 'rl-list-mark';
          const drawn = /^[-*+]$/.test(kind.marker) ? BULLETS[depth - 1]! : kind.marker;
          // As the preview draws an item: a level is as deep for a bullet as for a number.
          const cols = Math.max(LEVEL_COLS, drawn.length + 1);
          const start = (level - 1) * LEVEL_COLS;
          mark.style.setProperty('--rl-cols', String(cols));
          mark.textContent = drawn;
          div.style.setProperty('--rl-hang', String(start + cols));
          if (kind.indent > 0) {
            const indent = document.createElement('span');
            indent.className = 'rl-indent';
            indent.textContent = ' '.repeat(kind.indent);
            if (kind.indent !== start) indent.style.fontSize = `${start / kind.indent}em`;
            div.append(indent);
          }
          div.append(mark);
        }
        // A paragraph, an item or a quote that is a picture alone is drawn as the picture, struck
        // (#2188): a paragraph's as a block of its own, the others' in the line, as live.
        const picture =
          kind.kind === 'paragraph' || kind.kind === 'item' || kind.kind === 'quote'
            ? struckPictureDOM(
                view,
                block.runs.map((run) => run.text).join(''),
                kind.kind === 'paragraph' && !quoted,
                block.runs.some((run) => run.moved),
              )
            : null;
        if (picture) div.append(picture);
        // A block with no text, an empty pair of fences, still stands a line high.
        else if (block.runs.every((run) => run.text === '' || run.text === '¶')) {
          div.append(document.createTextNode('\u200b'));
        }
        for (const run of picture ? [] : block.runs) {
          const span = document.createElement('span');
          span.className = `rl-del${run.moved ? ' rl-moved' : ''} ${colorClass(run.color)}`;
          span.textContent = run.text;
          div.append(span);
        }
        if (quoted) {
          const shell = document.createElement('div');
          shell.dataset['mark'] = deleted.id;
          const depth = Math.min(deleted.quotes, QUOTE_DEPTHS);
          shell.className = ['rl-struck', bar, 'rl-quote', 'rl-quote-shell', `rl-quote-${depth}`]
            .concat(spaced ? [] : [space])
            .join(' ');
          shell.append(div);
          wrap.append(shell);
        } else wrap.append(div);
      }
    }
    return wrap;
  }

  /** A click on a struck block puts the caret beside it: it is atomic. */
  override ignoreEvent(): boolean {
    return false;
  }
}

const HIDDEN = Decoration.replace({});
const HIDDEN_LINES = Decoration.replace({ block: true });
const COMMENT = Decoration.mark({ class: 'rl-comment' });

/**
 * A stretch the caret steps over: hidden text, or hidden lines with the line breaks around them.
 */
class Atom extends RangeValue {
  /**
   * Whether it draws something, deleted text or a move to another line, so that the caret looks
   * different at its two ends. Markers draw nothing.
   */
  readonly visible: boolean;

  constructor(visible: boolean) {
    super();
    this.visible = visible;
  }

  override eq(other: RangeValue): boolean {
    return other instanceof Atom && other.visible === this.visible;
  }
}

const SHOWN = new Atom(true);
const BLANK_ATOM = new Atom(false);

interface Display {
  /** What `trackedText` reads: the hidden text and the layers; the rest of the model is not kept. */
  model: Model;
  /** The changes, where the bars are drawn (`bar-layer.ts`). */
  spans: ChangeSpan[];
  /** The blank line the caret is on, which is drawn (`keptLine`). */
  kept: number | null;
  decorations: DecorationSet;
  /** What the caret steps over: hidden text, and hidden lines with the line breaks around them. */
  atomic: RangeSet<Atom>;
  /** The runs of hidden lines, by where each starts. */
  runs: RangeSet<HiddenRun>;
  /** How many lines they hold. */
  lines: number;
  /**
   * Past the end of a tree cut short, the display drawn before, kept until the parse reaches it, and
   * what drew each stretch of it (#1423, `past.ts`). Null where the display is the state's tree's to
   * the end, or where it never was a whole tree's (a text opened before its parse finished), whose
   * part past the tree is read as it stands (`blankLines`).
   */
  past: readonly Past[] | null;
}

/** The ranges the caret steps over: hidden text, and hidden lines with their line breaks. */
function atomRanges(doc: Text, model: Model, extra: readonly Span[] = []): Range<Atom>[] {
  // Whether the caret looks different at either end: across deleted text, or onto another line.
  const spans = [
    ...model.hidden.map(({ from, to, parts }) => ({
      from,
      to,
      visible: parts.some((part) => part.text),
    })),
    ...extra.map(({ from, to }) => ({ from, to, visible: false })),
    ...model.blocks.map(({ from, to }) => ({
      from: Math.max(0, from - 1),
      to: Math.min(doc.length, to + 1),
      visible: true,
    })),
  ].sort((a, b) => a.from - b.from);
  const merged: typeof spans = [];
  for (const span of spans) {
    const previous = merged.at(-1);
    // Hidden text that touches is stepped over at once, without a stop between, unless both
    // sides show something: then the caret stops where they meet, as after deleted text that
    // ends a line before the hidden ledger.
    const touching = previous && span.from === previous.to;
    if (
      previous &&
      (span.from < previous.to || (touching && !(previous.visible && span.visible)))
    ) {
      previous.to = Math.max(previous.to, span.to);
      previous.visible ||= span.visible;
    } else merged.push(span);
  }
  return merged.map(({ from, to, visible }) => (visible ? SHOWN : BLANK_ATOM).range(from, to));
}

/** What a model draws: its decorations, where the bars are, what the caret steps over. */
interface Drawing {
  ranges: Range<Decoration>[];
  spans: ChangeSpan[];
  atoms: Range<Atom>[];
  runs: Range<HiddenRun>[];
}

function draw(
  doc: Text,
  model: Model,
  zone?: Zone,
  containers?: (spans: ChangeSpan[]) => ContainerDrawing,
): Drawing {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to, parts } of model.hidden) {
    const shown = drawn(parts);
    const widget = shown.length ? new MarkupWidget(shown) : null;
    ranges.push((widget ? Decoration.replace({ widget }) : HIDDEN).range(from, to));
  }
  // Whole blocks deleted, drawn as blocks: in the place of the hidden lines of their markers, above
  // the line of the next item of a list, or below the line above the end of the text.
  const slots = new Map<string, { at: number; to: number; side: -1 | 1 | 0; items: Struck[] }>();
  for (const item of model.struck) {
    const span = item.where === 'lines' ? spanAt(model.blocks, item.at) : undefined;
    const slot = span
      ? { at: span.from, to: span.to, side: 0 as const }
      : item.where === 'after'
        ? { at: item.at, to: item.at, side: 1 as const }
        : (() => {
            // A line the join of a bullet took along has no place of its own: its struck blocks
            // are drawn at the bullet's line, above the join.
            const at = doc.lineAt(item.at).from;
            const place = model.carriedLines.get(at) ?? at;
            return { at: place, to: place, side: -1 as const };
          })();
    const key = `${slot.at} ${slot.side}`;
    const same = slots.get(key);
    if (same) same.items.push(item);
    else slots.set(key, { ...slot, items: [item] });
  }
  const itemAbove = (slot: { at: number; side: -1 | 1 | 0 }) => {
    // The line the blocks follow: the nearest above them that shows text.
    let n = doc.lineAt(slot.at).number - (slot.side === 1 ? 0 : 1);
    while (n >= 1 && BLANK.test(doc.line(n).text)) n--;
    return n >= 1 && ITEM_LINE.test(doc.line(n).text);
  };
  for (const { from, to } of model.blocks) {
    const slot = slots.get(`${from} 0`);
    if (!slot) ranges.push(HIDDEN_LINES.range(from, to));
    else {
      const widget = new StruckWidget(slot.items, itemAbove(slot));
      ranges.push(Decoration.replace({ block: true, widget }).range(from, to));
      slots.delete(`${from} 0`);
    }
  }
  for (const slot of slots.values()) {
    const widget = new StruckWidget(slot.items, itemAbove(slot), slot.side === 1);
    ranges.push(Decoration.widget({ block: true, widget, side: slot.side || -1 }).range(slot.at));
  }
  for (const { at, side, parts } of model.placed) {
    const shown = drawn(parts);
    if (!shown.length) continue;
    ranges.push(Decoration.widget({ widget: new MarkupWidget(shown), side }).range(at));
  }
  for (const { from, to, className, mark } of model.layers) {
    // A layer with no class, a change in Simple, only takes a bar.
    if (!className) continue;
    const attributes = mark === undefined ? undefined : { 'data-mark': mark };
    // A comment's or a highlight's tint is a band over the text of each line (#1570), not over a
    // list item's indent and marker.
    const pieces = className.startsWith('rl-cmt ') ? tintRanges(doc, from, to) : [{ from, to }];
    for (const piece of pieces) {
      ranges.push(Decoration.mark({ class: className, attributes }).range(piece.from, piece.to));
    }
  }
  for (const { from, to } of model.comments) ranges.push(COMMENT.range(from, to));
  for (const { at, className } of model.rows) {
    ranges.push(Decoration.line({ class: className }).range(doc.lineAt(at).from));
  }
  const spans = changeSpans(model).sort((a, b) => a.from - b.from);
  const containerDrawn = containers?.(spans);
  if (containerDrawn) pushAll(ranges, containerDrawn.ranges);
  for (const [n, className] of bars(doc, spans, model.hidden)) {
    const line = doc.line(n);
    const block = spanAt(model.blocks, line.from);
    if (block && line.to <= block.to) continue;
    ranges.push(Decoration.line({ class: className }).range(line.from));
  }
  const runs = model.blocks.map(({ from, to }) =>
    new HiddenRun(doc.lineAt(to).number - doc.lineAt(from).number + 1).range(from, to),
  );
  const atoms = atomRanges(doc, model, containerDrawn?.atoms);
  if (!zone) return { ranges, spans, atoms, runs };
  return {
    ranges: ranges.filter((range) => startsIn(zone, range.from)),
    spans,
    atoms: atoms.filter((range) => startsIn(zone, range.from)),
    runs,
  };
}

/** What the display keeps of a model. */
function keptOf(model: Model): Model {
  return {
    hidden: model.hidden,
    blocks: [],
    placed: [],
    layers: model.layers,
    rows: [],
    comments: [],
    struck: [],
    carriedLines: new Map(),
  };
}

function display(state: EditorState): Display {
  const kept = keptLine(state);
  const model = analyze(state, kept);
  const drawing = draw(
    state.doc,
    model,
    undefined,
    state.field(viewModeField) === 'raw' ? undefined : (spans) => containerDrawing(state, spans),
  );
  return {
    model: keptOf(model),
    spans: drawing.spans,
    kept,
    decorations: Decoration.set(drawing.ranges, true),
    atomic: RangeSet.of(drawing.atoms),
    runs: RangeSet.of(drawing.runs),
    lines: drawing.runs.reduce((sum, run) => sum + run.value.lines, 0),
    past: null,
  };
}

/**
 * Where the changes are, for the change bars: the one list, which the layer that draws them and the
 * click on a bar both go by. It is the same array until the display is drawn again.
 */
export function trackedChangeSpans(state: EditorState): readonly ChangeSpan[] {
  return state.field(trackedField).spans;
}

/** The tracked layer's decorations for a state. Exported for tests; the editor caches them. */
export function trackedDecorations(state: EditorState): DecorationSet {
  return display(state).decorations;
}

/** How many times the display was drawn in windows and how many whole, for tests. */
export const trackedStats = { windowed: 0, whole: 0 };

/** More windows than this, or windows this much of the text, and the display is drawn whole. */
const MAX_ZONES = 16;
const MAX_PLACES = 32;
const MAX_SHARE = 0.5;

/**
 * Where the ledger changed what a mark is drawn as: marks whose author or move differ, and the
 * comments whose thread was resolved or reopened (`tinted`), by where they are in the new text.
 */
function ledgerRegions(before: Parsed, parsed: Parsed, map: (pos: number) => number) {
  const regions: [number, number][] = [];
  const entries = new Map(before.marks.map((mark) => [mark.id, mark]));
  const resolved = (of: Parsed) =>
    new Set(of.ledger.comments.filter((thread) => thread.resolved).map((thread) => thread.id));
  const was = resolved(before);
  const now = resolved(parsed);
  const unlike = (mark: MarkRange, other: MarkRange | undefined) =>
    !other ||
    other.kind !== mark.kind ||
    other.entry.by !== mark.entry.by ||
    other.entry.move !== mark.entry.move ||
    (mark.kind === 'cmt' && was.has(mark.id) !== now.has(mark.id));
  const seen = new Set<string>();
  for (const mark of parsed.marks) {
    seen.add(mark.id);
    const was = entries.get(mark.id);
    const [from, to] = [mark.segments[0]!.open.from, markEnd(mark)];
    if (unlike(mark, was)) regions.push([from, to]);
    else if (was) {
      // Not where the edit leaves it: the pairing of its markers changed.
      const [a, b] = [map(was.segments[0]!.open.from), map(markEnd(was))];
      if (a !== from || b !== to) {
        regions.push([from, to], [Math.min(a, b), Math.max(a, b)]);
      }
    }
  }
  for (const mark of before.marks) {
    if (seen.has(mark.id)) continue;
    const [a, b] = [map(mark.segments[0]!.open.from), map(markEnd(mark))];
    regions.push([Math.min(a, b), Math.max(a, b)]);
  }
  return regions;
}

/** The map `items` have after the changes, and those before `from` as they were. */
function mapped<T>(
  items: readonly T[],
  changes: ChangeSet | null,
  move: (item: T, map: (pos: number) => number) => T,
): readonly T[] {
  if (!changes) return items;
  const map = (pos: number) => changes.mapPos(pos, 1);
  return items.map((item) => move(item, map));
}

/**
 * The items with the windows' replaced by the new ones. Both are in the order they start in, and
 * the windows are in order and apart.
 */
function spliced<T>(
  items: readonly T[],
  start: (item: T) => number,
  zones: readonly Zone[],
  fresh: readonly (readonly T[])[],
): T[] {
  const result: T[] = [];
  let at = 0;
  const firstFrom = (from: number, low: number) => {
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (start(items[middle]!) < from) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  zones.forEach((zone, i) => {
    const from = firstFrom(zone.from, at);
    for (let k = at; k < from; k++) result.push(items[k]!);
    at = firstFrom(zone.to, from);
    for (const item of fresh[i]!) result.push(item);
  });
  for (let k = at; k < items.length; k++) result.push(items[k]!);
  return result;
}

/**
 * The display after a transaction, drawn again only in the windows that it can have changed (#744):
 * where the text was edited, the marks the edit touched, what the parse added, the lines the caret
 * left and came to. Everything else is kept and mapped. Null where the whole is drawn again.
 */
function advance(value: Display, tr: Transaction): Display | null {
  const { state, startState } = tr;
  const mode = state.field(viewModeField);
  if (
    mode === 'raw' ||
    mode !== startState.field(viewModeField) ||
    startState.facet(peopleFacet) !== state.facet(peopleFacet) ||
    startState.facet(authorFacet) !== state.facet(authorFacet) ||
    startState.facet(lineBreakMarksFacet) !== state.facet(lineBreakMarksFacet)
  ) {
    return null;
  }
  // Containers draw whole: their folds and brackets reach across the text.
  if (containersOf(state).length || containersOf(startState).length) return null;
  const { doc } = state;
  const parsed = state.field(parsedField);
  const before = startState.field(parsedField);
  const tree = syntaxTree(state);
  const oldTree = syntaxTree(startState);
  const changes = tr.docChanged ? tr.changes : null;
  const regions: [number, number][] = [];
  if (changes) {
    // An edit in very many places (a deletion that marks each of many marks inside it) is drawn whole.
    let places = 0;
    changes.iterChangedRanges(() => places++);
    if (places > MAX_PLACES) return null;
    // What a ledger says of the marks far from the edit: an author, a move, a resolved thread.
    // The marks themselves, too: the scan is textual, so an unclosed `<!--` can swallow a marker far
    // below it, and a mark that stood far from the edit goes, or changes its place.
    pushAll(
      regions,
      ledgerRegions(before, parsed, (pos) => changes.mapPos(pos, 1)),
    );
    const colors = colorsOf(state);
    const old = colorsOf(startState);
    if (
      colors.size !== old.size ||
      [...colors].some(([handle, color]) => old.get(handle) !== color)
    ) {
      return null;
    }
    const back = changes.invertedDesc;
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      regions.push([fromB - 1, Math.max(resync(changes, oldTree, tree, toB, back), toB) + 1]);
      for (const mark of marksOverlapping(before, fromA - 1, toA + 1)) {
        const [a, b] = [
          changes.mapPos(mark.segments[0]!.open.from, 1),
          changes.mapPos(markEnd(mark), -1),
        ];
        regions.push([Math.min(a, b), Math.max(a, b)]);
      }
      for (const mark of marksOverlapping(parsed, fromB - 1, toB + 1)) {
        regions.push([mark.segments[0]!.open.from, markEnd(mark)]);
      }
    });
    if (regions.length > 200) return null;
    const was = before.ledgerRange;
    const now = parsed.ledgerRange;
    if (
      (was === null) !== (now === null) ||
      (was &&
        now &&
        (changes.mapPos(was.from, 1) !== now.from || changes.mapPos(was.to, -1) !== now.to))
    ) {
      const from = Math.min(
        now?.from ?? doc.length,
        was ? changes.mapPos(was.from, 1) : doc.length,
      );
      regions.push([from - 2, doc.length]);
    }
  }
  // Up to where the display is drawn from a current tree, and how it was drawn past it: by the old
  // tree to where it reached, when the new one stops short of that, and after it as before.
  const reach = changes ? changes.mapPos(oldTree.length, -1) : oldTree.length;
  const whole = oldTree.length >= startState.doc.length;
  let past: Past[] | null = null;
  if (whole || value.past) {
    past = value.past ? (changes ? mapPast(value.past, changes) : [...value.past]) : [];
    if (tree.length < reach) {
      past.unshift({
        from: tree.length,
        to: reach,
        tree: oldTree,
        changes: changes ?? ChangeSet.empty(doc.length),
      });
    }
  }
  /** From the block before the one at `pos`, whose end a tree cut short may have read otherwise. */
  const blockBefore = (pos: number) => {
    const block = tree.topNode.childBefore(pos);
    return block?.prevSibling?.from ?? block?.from ?? 0;
  };
  if (!past) {
    // What the parse added, and the stretch below it that is read as it stands (`blankLines`).
    if (tree.length !== reach) {
      regions.push([
        blockBefore(Math.min(tree.length, reach)),
        Math.max(tree.length, reach) + TAIL_LENGTH,
      ]);
    }
  } else if (tree.length > reach) {
    // The parse went past where the display follows the tree: drawn again is where it reads the
    // text otherwise than the trees that drew the display there (an edit that opened a fence), and
    // the old tree's last block, which it may have cut short.
    regions.push([blockBefore(reach), reach + 1]);
    for (const [from, to] of differing(tree, past, reach, tree.length)) regions.push([from, to]);
  }
  // The lines the caret left and came to, and the empty paragraph that opened and closed.
  const kept = keptLine(state);
  const line = (pos: number) => {
    const at = doc.lineAt(Math.min(Math.max(pos, 0), doc.length));
    regions.push([at.from - 1, at.to + 1]);
  };
  if (kept !== value.kept) {
    if (kept !== null) line(kept);
    if (value.kept !== null) line(changes ? changes.mapPos(value.kept, -1) : value.kept);
  }
  const open = openBlock(state);
  const wasOpen = openBlock(startState);
  if (open !== wasOpen) {
    for (const [block, map] of [
      [open, false],
      [wasOpen, true],
    ] as const) {
      if (!block) continue;
      const [a, b] = [block.empty.from, block.empty.to];
      regions.push(map && changes ? [changes.mapPos(a, 1), changes.mapPos(b, -1)] : [a, b]);
      if (block.pressedIn) regions.push([block.pressedIn.from, block.pressedIn.to]);
    }
  }
  /**
   * The display past the tree's end, after the windows: what they drew past it is read as it stands,
   * and drawn again when the parse reaches it.
   */
  const pastOf = (zones: readonly Zone[]): readonly Past[] | null => {
    if (!past || tree.length >= doc.length) return null;
    let after = past;
    for (const zone of zones) {
      if (zone.to <= tree.length) continue;
      // A window may end past the text's end (`windowEnd`).
      after = overlaid(
        after,
        Math.max(zone.from, tree.length),
        Math.min(zone.to, doc.length),
        changes ?? ChangeSet.empty(doc.length),
      );
    }
    return trimmed(after, tree.length);
  };
  if (!regions.length) {
    // Nothing to draw again, as the text and the tree's reach stand still.
    return !changes && tree.length === reach ? value : { ...value, past: pastOf([]) };
  }
  regions.sort((x, y) => x[0] - y[0]);
  const zones: Zone[] = [];
  let share = 0;
  for (const [a, b] of regions) {
    const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
    const from = windowStart(state, parsed, Math.max(0, Math.min(lo, doc.length)), past ?? []);
    const to = windowEnd(state, parsed, Math.max(0, Math.min(hi, doc.length)), past ?? []);
    const previous = zones.at(-1);
    if (previous && from <= previous.to) {
      previous.from = Math.min(previous.from, from);
      previous.to = Math.max(previous.to, to);
    } else zones.push({ from, to });
  }
  if (zones.length > MAX_ZONES) return null;
  for (const zone of zones) share += Math.min(zone.to, doc.length) - zone.from;
  if (share > Math.max(20_000, doc.length * MAX_SHARE)) return null;
  const after = pastOf(zones);
  if (after && after.length > MAX_PAST) return null;
  let decorations = changes ? value.decorations.map(changes) : value.decorations;
  let atomic = changes ? value.atomic.map(changes) : value.atomic;
  let runs = changes ? value.runs.map(changes) : value.runs;
  let lines = value.lines;
  const hidden: Hidden[][] = [];
  const layers: Layer[][] = [];
  const spans: ChangeSpan[][] = [];
  for (const zone of zones) {
    const model = analyze(state, kept, zone);
    const drawing = draw(doc, model, zone);
    // The runs it held, as they were before the changes (a run deleted whole is gone from the
    // mapped set).
    const back = changes?.invertedDesc;
    const old = {
      from: back ? back.mapPos(zone.from, -1) : zone.from,
      to: !back
        ? zone.to
        : zone.to > doc.length
          ? startState.doc.length + 1
          : back.mapPos(zone.to, 1),
    };
    value.runs.between(old.from, old.to, (from, _to, run) => {
      if (startsIn(old, from)) lines -= run.lines;
    });
    for (const run of drawing.runs) lines += run.value.lines;
    const filter = (from: number) => !startsIn(zone, from);
    const bounds = { filter, filterFrom: zone.from, filterTo: zone.to };
    decorations = decorations.update({ ...bounds, add: drawing.ranges, sort: true });
    atomic = atomic.update({ ...bounds, add: drawing.atoms, sort: true });
    runs = runs.update({ ...bounds, add: drawing.runs, sort: true });
    hidden.push(model.hidden);
    layers.push(model.layers);
    spans.push(drawing.spans);
  }
  const model = value.model;
  return {
    model: {
      ...model,
      hidden: spliced(
        mapped(model.hidden, changes, (item, map) => ({
          ...item,
          from: map(item.from),
          to: map(item.to),
        })),
        (item) => item.from,
        zones,
        hidden,
      ),
      layers: spliced(
        mapped(model.layers, changes, (item, map) => ({
          ...item,
          from: map(item.from),
          to: map(item.to),
        })),
        (item) => item.from,
        zones,
        layers,
      ),
    },
    spans: spliced(
      mapped(value.spans, changes, (item, map) => ({
        ...item,
        from: map(item.from),
        to: map(item.to),
      })),
      (item) => item.from,
      zones,
      spans,
    ),
    kept,
    decorations,
    atomic,
    runs,
    lines,
    past: after,
  };
}

/**
 * The containers' drawing, with the changes that a closed section holds put on its summary line:
 * a bar there (a span for each change, added to `spans`), and a count after the summary.
 */
function containerDrawing(state: EditorState, spans: ChangeSpan[]) {
  const parsed = state.field(parsedField);
  const colors = colorsOf(state);
  const drawing = drawContainers(state, (from, to) => {
    let count = 0;
    for (const mark of parsed.marks) {
      if (!isDrawnChange(mark)) continue;
      const at = mark.segments[0]?.open.from ?? -1;
      if (at >= from && at <= to) count++;
    }
    return count;
  });
  for (const container of containersOf(state)) {
    if (isOpen(state, container)) continue;
    const row = headLine(state, container).from;
    for (const mark of parsed.marks) {
      if (!isDrawnChange(mark)) continue;
      const at = mark.segments[0]?.open.from ?? -1;
      if (at >= container.bodyFrom && at <= container.end) {
        spans.push({ from: row, to: row, color: colors.get(mark.entry.by) ?? 0 });
      }
    }
  }
  return drawing;
}

/**
 * The display drawn whole after a transaction. Where its tree is cut short, and the display was a
 * whole tree's, what it draws past the tree's end is read as it stands, and drawn again as the parse
 * reaches it (`past.ts`), rather than by the stretch below the tree (`blankLines`) as the parse goes.
 */
function redrawn(value: Display, tr: Transaction): Display {
  const fresh = display(tr.state);
  const { length } = tr.state.doc;
  const reach = syntaxTree(tr.state).length;
  const followed =
    value.past !== null || syntaxTree(tr.startState).length >= tr.startState.doc.length;
  if (reach >= length || !followed) return fresh;
  return {
    ...fresh,
    past: [{ from: reach, to: length, tree: null, changes: ChangeSet.empty(length) }],
  };
}

const trackedField = StateField.define<Display>({
  create: display,
  update(value, tr) {
    const changed =
      tr.docChanged ||
      tr.startState.facet(peopleFacet) !== tr.state.facet(peopleFacet) ||
      // Your color is the first: a change of author recolors the text, as it does the rail.
      tr.startState.facet(authorFacet) !== tr.state.facet(authorFacet) ||
      tr.startState.facet(lineBreakMarksFacet) !== tr.state.facet(lineBreakMarksFacet) ||
      tr.startState.field(viewModeField) !== tr.state.field(viewModeField) ||
      tr.startState.field(foldField, false) !== tr.state.field(foldField, false) ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      // The caret onto a blank line, or off it, which is hidden again.
      (tr.selection !== undefined && keptLine(tr.state) !== value.kept) ||
      openBlock(tr.state) !== openBlock(tr.startState);
    if (!changed) return value;
    const kept = advance(value, tr);
    if (kept) trackedStats.windowed++;
    else trackedStats.whole++;
    return kept ?? redrawn(value, tr);
  },
  // From a state field rather than a view plugin, because hidden lines and the ledger replace
  // line breaks.
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
  ],
});

/** A run of whole lines hidden from view: blank lines, lines of markers alone, the ledger. */
class HiddenRun extends RangeValue {
  /** How many lines it holds. */
  readonly lines: number;

  constructor(lines: number) {
    super();
    this.lines = lines;
  }

  override eq(other: RangeValue): boolean {
    return other instanceof HiddenRun && other.lines === this.lines;
  }
}

/**
 * The lines Clean and Redlines hide, each run from the start of its first line to the end of its
 * last (the caret steps over it with the line breaks around it); none in Plain.
 */
export function hiddenLines(state: EditorState): RangeSet<HiddenRun> {
  const shown = state.field(trackedField, false);
  if (shown) return shown.runs;
  const { doc } = state;
  const model = analyze(state, keptLine(state));
  return RangeSet.of(
    model.blocks.map(({ from, to }) =>
      new HiddenRun(doc.lineAt(to).number - doc.lineAt(from).number + 1).range(from, to),
    ),
  );
}

/** A stretch of text as the tracked layer draws it. */
interface TrackedPiece {
  /** Where the text is in the document. Deleted text isn't: it is drawn at this position. */
  from: number;
  text: string;
  deleted: boolean;
  /** The classes of the marks around the text, outermost first. */
  layers: string[];
}

/** The tracked layer's view of part of a document, for widgets that draw its text themselves. */
interface TrackedText {
  /** The visible pieces of `from`–`to`, deleted text included, in order. */
  pieces(from: number, to: number): TrackedPiece[];
  /** The classes of the change bar for `from`–`to`, or '' when nothing there changed. */
  bar(from: number, to: number): string;
}

/** How the layer draws `from`–`to`, such as a table's text, or null when it isn't installed. */
export function trackedText(state: EditorState, from: number, to: number): TrackedText | null {
  const model = state.field(trackedField, false)?.model;
  if (!model) return null;
  const hidden = model.hidden.filter((span) => span.from < to && from < span.to);
  const layers = model.layers
    .filter((span) => span.from < to && from < span.to)
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const around = (start: number, end: number) =>
    layers
      .filter((layer) => layer.className && layer.from <= start && end <= layer.to)
      .map((l) => l.className);
  const visible = (start: number, end: number, pieces: TrackedPiece[]) => {
    const cuts = new Set([start, end]);
    for (const layer of layers) {
      for (const pos of [layer.from, layer.to]) if (start < pos && pos < end) cuts.add(pos);
    }
    const points = [...cuts].sort((a, b) => a - b);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      pieces.push({ from: a, text: state.sliceDoc(a, b), deleted: false, layers: around(a, b) });
    }
  };
  return {
    pieces(start, end) {
      const pieces: TrackedPiece[] = [];
      let pos = start;
      for (const span of hidden) {
        if (span.to <= start || end <= span.from) continue;
        if (pos < span.from) visible(pos, span.from, pieces);
        if (start <= span.from) {
          for (const part of span.parts) {
            if (!part.text) continue;
            const outer = around(span.from, span.to);
            pieces.push({
              from: span.to,
              text: part.text,
              deleted: true,
              layers: [...outer, part.className],
            });
          }
        }
        pos = Math.max(pos, span.to);
      }
      if (pos < end) visible(pos, end, pieces);
      return pieces;
    },
    bar(start, end) {
      const colors = new Set<number>();
      for (const layer of layers) {
        if (layer.change && layer.from <= end && start <= layer.to) colors.add(layer.color);
      }
      for (const span of hidden) {
        if (span.from < start || end < span.from) continue;
        for (const part of span.parts) if (part.change) colors.add(part.color);
      }
      return barClass(colors);
    },
  };
}

/**
 * A selection whose ends aren't hidden: moved out of hidden text and hidden lines, a caret off the
 * start of a document whose first lines are hidden or off the end of one whose last lines are, and
 * nothing past the body's end, onto the line after the hidden ledger. A caret in hidden text goes
 * to the nearer end; in hidden lines, with `forward`, to the one after them, as after typing, which
 * only moves on.
 */
export function visibleSelection(
  state: EditorState,
  selection: EditorSelection = state.selection,
  forward = false,
): EditorSelection {
  const { atomic: atoms, runs } = state.field(trackedField);
  if (!atoms.size) return selection;
  const end = bodyEnd(state.field(parsedField)) ?? state.doc.length;
  const length = state.doc.length;
  // Whether the document's last line is hidden, with nothing after it to rest on.
  let lastHidden = false;
  runs.between(length, length, () => {
    lastHidden = true;
    return false;
  });
  const open = openBlock(state);
  const inHiddenLines = (pos: number) => {
    let inside = false;
    runs.between(pos, pos, (from, to) => {
      if (from <= pos && pos <= to) inside = true;
    });
    return inside;
  };
  const outside = (pos: number, side: -1 | 0 | 1) => {
    // The empty paragraph that is open is a place for the caret, wherever it is.
    if (open && pos >= open.empty.from && pos <= open.empty.to) return Math.min(pos, end);
    let moved = pos;
    let start = pos;
    atoms.between(pos, pos, (from, to) => {
      if (side === 0 && pos === 0 && from === 0) moved = to;
      else if (side === 0 && pos === length && lastHidden && to === length) moved = from;
      else if (from < pos && pos < to) {
        const onward = forward && inHiddenLines(pos);
        moved = side < 0 || (side === 0 && !onward && pos - from <= to - pos) ? from : to;
        start = from;
      }
    });
    // Past the body's end, onto the ledger, nothing is drawn to rest on: a selection's end that the
    // hidden text at the end of the body would carry there stays before that text, which the
    // body's end would leave inside it (the closers before the ledger, #2464's walk seed 131).
    if (moved > end && start < pos) return Math.min(start, end);
    return Math.min(moved, end);
  };
  const next = EditorSelection.create(
    selection.ranges.map((range) =>
      range.empty
        ? EditorSelection.cursor(outside(range.head, 0))
        : EditorSelection.range(
            outside(range.anchor, range.anchor < range.head ? -1 : 1),
            outside(range.head, range.head < range.anchor ? -1 : 1),
          ),
    ),
    selection.mainIndex,
  );
  return next.eq(selection) ? selection : next;
}

/** What the caret steps over in a state: hidden text and hidden lines, none in Plain. */
export function atomsOf(state: EditorState): RangeSet<Atom> {
  return state.field(trackedField, false)?.atomic ?? RangeSet.of<Atom>([]);
}

/**
 * Whether all of `from`–`to` is text the caret steps over, and with `blank`, text that draws
 * nothing, so that the caret looks the same at either end.
 */
export function onlyHidden(state: EditorState, from: number, to: number, blank = false): boolean {
  const spans: { from: number; to: number }[] = [];
  atomsOf(state).between(from, to, (start, end, atom) => {
    if (!blank || !atom.visible) spans.push({ from: start, to: end });
  });
  let pos = from;
  for (const span of spans.sort((a, b) => a.from - b.from)) {
    if (span.from > pos) break;
    pos = Math.max(pos, span.to);
  }
  return pos >= to;
}

/** The position past the hidden text that starts at `pos` (`forward`) or ends there. */
export function pastHidden(state: EditorState, pos: number, forward: boolean): number {
  const atoms = atomsOf(state);
  for (let moved = true; moved;) {
    moved = false;
    atoms.between(pos, pos, (from, to) => {
      if (forward ? from === pos && to > pos : to === pos && from < pos) {
        pos = forward ? to : from;
        moved = true;
        return false;
      }
    });
  }
  return pos;
}

/**
 * Leaving Plain, a new version of the file from outside, or an edit the tracked layer dealt with
 * (tracked or plain) or a decision can leave the caret in text that is hidden now: inside markers
 * that an edit brought together, on a blank line under a new own-line marker, or past the hidden
 * ledger. It moves out.
 */
const caretOutOfHiding = EditorState.transactionFilter.of((tr) => {
  const switched = tr.effects.some((effect) => effect.is(setViewModeEffect));
  const moved = tr.annotation(Transaction.remote) || tr.annotation(trackedEditAnnotation);
  if (!switched && !moved) return tr;
  // Text typed or pasted that is hidden where it stands, as a space on a line of markers alone is
  // (#811), leaves the caret after the hidden lines, not back where the edit began.
  const typed = tr.docChanged && tr.isUserEvent('input');
  const selection = visibleSelection(tr.state, tr.state.selection, typed);
  return selection === tr.state.selection ? tr : [tr, { selection, sequential: true }];
});

/**
 * How many lines Clean and Redlines hide, on the content element as `data-rl-hidden-lines`, so
 * that the page can be asked (a check in WebKit by hand, as no runner draws it here).
 */
const hiddenCount = EditorView.contentAttributes.compute([trackedField], (state) => {
  return { 'data-rl-hidden-lines': String(state.field(trackedField).lines) };
});

/** The view's class on the editor: `rl-view-clean`, `-simple`, `-redlines` or `-raw`. */
const viewClass = EditorView.editorAttributes.compute([viewModeField], (state) => ({
  class: `rl-view-${state.field(viewModeField)}`,
}));

/** Markdown's syntax in Plain, drawn in grays: color means a person. */
const rawHighlighter = tagHighlighter([
  { tag: tags.heading, class: 'rl-tok-heading' },
  { tag: tags.strong, class: 'rl-tok-strong' },
  { tag: tags.emphasis, class: 'rl-tok-emphasis' },
  { tag: tags.strikethrough, class: 'rl-tok-strike' },
  { tag: tags.processingInstruction, class: 'rl-tok-mark' },
  { tag: [tags.link, tags.url], class: 'rl-tok-link' },
  { tag: tags.comment, class: 'rl-tok-comment' },
]);

/** The highlighting of the visible text, in Plain only: the other views draw the document. */
function rawDecorations(view: EditorView): DecorationSet {
  if (view.state.field(viewModeField) !== 'raw') return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  const marks = new Map<string, Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    highlightTree(
      tree,
      rawHighlighter,
      (start, end, classes) => {
        let mark = marks.get(classes);
        if (!mark) marks.set(classes, (mark = Decoration.mark({ class: classes })));
        builder.add(start, end, mark);
      },
      from,
      to,
    );
  }
  return builder.finish();
}

const rawHighlighting = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = rawDecorations(view);
    }

    update(update: ViewUpdate): void {
      const { state, startState } = update;
      const changed =
        update.docChanged ||
        update.viewportChanged ||
        state.field(viewModeField) !== startState.field(viewModeField) ||
        syntaxTree(state) !== syntaxTree(startState);
      if (changed) this.decorations = rawDecorations(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/**
 * The line an HTML element draws (`text-decoration`) around inserted text, in the color of the
 * person who inserted it: one rule per element and author color. A theme's selector can't hold a
 * comma (CodeMirror splits there), so each is a rule of its own.
 */
function authorLines(): Record<string, { textDecorationColor: string }> {
  const rules: Record<string, { textDecorationColor: string }> = {};
  for (const tag of ['ins', 'del', 's', 'strike']) {
    for (let n = 0; n <= 8; n++) {
      // `rl-ins` in Redlines, `rl-ins-plain` in Simple.
      rules[`.rl-h-${tag}:has([class*="rl-ins"].${colorClass(n)})`] = {
        textDecorationColor: authorColor(n),
      };
    }
  }
  return rules;
}

/** The tinted cells whose meetings with the cell before them are drawn over (`trackedThemeSpec`). */
const TINT_SEAMS = [
  '.rl-trow.rl-ghost > .rl-tc',
  '.rl-trow.rl-ins-row > .rl-tc',
  '.rl-tc.rl-ghost-col',
  '.rl-tc.rl-ins-col',
];

export const trackedThemeSpec: Parameters<typeof EditorView.baseTheme>[0] = {
  ...struckPictureTheme,
  // CodeMirror pads hidden markers and deleted text with zero-width buffers, where a line may
  // break. With its `break-spaces`, a space after a hidden marker that didn't fit at the end of a
  // line started the next one. With `pre-wrap`, a space at the end of a line hangs in the margin,
  // and the line breaks after it.
  '.cm-content.cm-lineWrapping': { whiteSpace: 'pre-wrap' },
  // Inserted text: underlined, and the text too in its author's color, as in Word.
  '.rl-ins': {
    color: 'var(--rl-color)',
    textDecoration: 'underline',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1.5px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  // The new place of moved blocks: a double underline, after Word's marks for a move.
  '.rl-ins.rl-moved': { textDecorationStyle: 'double' },
  // The heading's marks before a whole substitution's new text (`Part.hang`): no room unless the
  // heading shows its own marks (the first thing on its line), then their room, unseen, so that the
  // new text starts under the old (#2153).
  // An indented heading's spaces show either way, so they are always the hang's (#2193).
  '.rl-heading-hang': { visibility: 'hidden', whiteSpace: 'pre' },
  '.rl-heading-hang::before': { content: 'attr(data-rl-indent)' },
  // The heading's own marks show as a child of the line ahead of the old text, whatever stands
  // before them: a quote's hidden markers, an item's marker, the editor's widget buffers (#2193).
  // Hidden, they are not drawn at all. A quote's `>` shows alone with the caret at it, and its room
  // is the quote's markers; shown with the heading's marks, the room is both.
  '.cm-line > .rl-syntax:not(.rl-heading-marks) ~ * .rl-heading-hang::before': {
    content: 'attr(data-rl-quote)',
  },
  '.cm-line > .rl-heading-marks ~ * .rl-heading-hang::before': { content: 'attr(data-rl-marks)' },
  '.cm-line > .rl-syntax:not(.rl-heading-marks) ~ .rl-heading-marks ~ * .rl-heading-hang::before': {
    content: 'attr(data-rl-lead)',
  },
  // Inserted text in Simple: the author's color alone, with no underline.
  '.rl-ins-plain': { color: 'var(--rl-color)' },
  // An HTML element that draws a line (<ins>, <del>, <s>, <strike>) around someone's inserted
  // words draws it in that person's color, as their words are: two lines, both theirs (#2028). The
  // element is drawn around the change's span, so the color is the span's author's, by class.
  ...authorLines(),
  // Deleted text: struck through, in its author's color.
  '.rl-del': {
    color: 'var(--rl-color)',
    textDecoration: 'line-through',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1px',
  },
  // The old place of moved blocks: a double strikethrough, after Word's marks for a move, as a
  // moved row's old place has (#2235).
  '.rl-del.rl-moved': { textDecorationStyle: 'double' },
  '.rl-ghost-table.rl-ghost-moved .rl-del': { textDecorationStyle: 'double' },
  // Text whose formatting changed: a quiet dotted underline in its author's color.
  '.rl-fmt': {
    textDecorationLine: 'underline',
    textDecorationStyle: 'dotted',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  // The range of a comment or a highlight: the author's tint behind the text.
  '.rl-cmt': { backgroundColor: 'var(--rl-color-tint)' },
  // A comment on a point: a dot in the author's color above the text, taking no room in the line.
  '.rl-cmt-point': { position: 'relative' },
  '.rl-cmt-point::before': {
    content: '""',
    position: 'absolute',
    left: '-2px',
    bottom: '1.12em',
    width: '4px',
    height: '4px',
    borderRadius: '50%',
    backgroundColor: 'var(--rl-color)',
  },
  // An inserted line break, while line break marks are shown: a small pilcrow on the baseline at the
  // end of the line before it, in the author's color, in a box that takes no room in the line, with
  // the pilcrows of the breaks beside it ("¶¶"). The box would take the negative text indent of a
  // list item's hanging line, and draw them that far left of the break: over the word before it,
  // or over the bullet.
  '.rl-splits': {
    display: 'inline-block',
    width: '0',
    position: 'relative',
    left: '1px',
    textIndent: '0',
    whiteSpace: 'nowrap',
  },
  '.rl-split::before': { content: '"¶"', fontSize: '0.8em', color: 'var(--rl-color)' },
  // A change bar: 2px, 24px left of the column. The bars of the text are drawn in a layer, beside
  // the screen lines that hold a change (bar-layer.ts), and the line says only that it holds one
  // (`rl-bar`). A struck block draws its own bar, as tall as the block.
  '.rl-bar': { position: 'relative' },
  '.rl-bar:not(.cm-line)::before': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: '-24px',
    width: '2px',
    backgroundColor: 'var(--rl-color)',
  },
  '.rl-bar-mixed::before': { backgroundColor: 'var(--rl-mixed)' },
  // Under the pointer, in Simple and Redlines, a bar is wider (3 px instead of 2): a click on it
  // switches the looks (bar-switch.ts). The pointer is a hand over its target.
  '.rl-bar.rl-bar-hot::before': { width: '3px' },
  // A quote's own border would move its bar right.
  '.rl-quote.rl-bar::before': { left: '-26px' },
  // A table row's bar is drawn by its first cell: nothing but a cell may be a child of a row.
  '.rl-trow.rl-bar::before': { display: 'none' },
  '.rl-trow.rl-bar > .rl-tc:nth-child(1 of .rl-tc)': { position: 'relative' },
  '.rl-trow.rl-bar > .rl-tc:nth-child(1 of .rl-tc)::before': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: '-24px',
    width: '2px',
    backgroundColor: 'var(--rl-color)',
  },
  '.rl-trow.rl-bar-mixed > .rl-tc:nth-child(1 of .rl-tc)::before': {
    backgroundColor: 'var(--rl-mixed)',
  },
  // The hovered bar of a row is the row's class; the first cell draws the bar.
  '.rl-trow.rl-bar.rl-bar-hot > .rl-tc:nth-child(1 of .rl-tc)::before': { width: '3px' },
  // An inserted table row: the author's tint behind its cells, and the text underlined and in the
  // author's color as inserted text is.
  '.rl-trow.rl-ins-row > .rl-tc': {
    backgroundColor: 'var(--rl-color-tint)',
    color: 'var(--rl-color)',
    textDecoration: 'underline',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1.5px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  // An inserted table row in Simple: the text in the author's color, with no tint and no underline.
  '.rl-trow.rl-ins-row-plain > .rl-tc': { color: 'var(--rl-color)' },
  // The new place of a moved row: a double underline.
  '.rl-trow.rl-moved-row > .rl-tc': { textDecorationStyle: 'double' },
  // An inserted table column: the author's tint, the text underlined and in the author's color, as
  // an inserted row's. The tint runs between the lines that divide the columns, as a deleted
  // column's does (below), so that both lines show and a deleted column beside it meets it there
  // with no strip of two tints (#2193).
  '.rl-tc.rl-ins-col': {
    background: `linear-gradient(var(--rl-color-tint), var(--rl-color-tint)) left top / calc(100% - ${textPx(8)}) 100% no-repeat`,
    color: 'var(--rl-color)',
    textDecoration: 'underline',
    textDecorationColor: 'var(--rl-color)',
    textDecorationThickness: '1.5px',
    textUnderlineOffset: '3px',
    textDecorationSkipInk: 'none',
  },
  // An inserted table column in Simple: the text in the author's color alone.
  '.rl-tc.rl-ins-col-plain': { color: 'var(--rl-color)' },
  // The new place of a moved column: a double underline.
  '.rl-tc.rl-ins-col.rl-moved-col': { textDecorationStyle: 'double' },
  // A deleted row, a ghost at its place (`table/ghosts.ts`): struck text in the author's color on
  // the author's tint; a moved row's old place has a double strikethrough. Not editable.
  // The tint is the row's, one box across its cells: each cell's own left a lighter seam where two
  // met on a fraction of a pixel (#2193).
  '.rl-trow.rl-ghost': {
    display: 'table-row',
    cursor: 'default',
    userSelect: 'none',
    backgroundColor: 'var(--rl-color-tint)',
  },
  // The deleted headers of a table, drawn first: a table's header group stands above its rows
  // wherever it is (`table/ghosts.ts`, #1946).
  '.rl-ghost-head': { display: 'table-header-group' },
  '.rl-trow.rl-ghost-moved .rl-del': { textDecorationStyle: 'double' },
  // A deleted column, a ghost cell in each row (`table/colghosts.ts`): the same, a cell among cells.
  // Its tint runs between the faint lines that divide the columns, which stand halfway across the
  // gap a cell keeps at its right (#2193): it stops at the next column's line, and reaches back
  // to its own, so that both lines show at its edges.
  '.rl-tc.rl-ghost-col': {
    background: `linear-gradient(var(--rl-color-tint), var(--rl-color-tint)) left top / calc(100% - ${textPx(8)}) 100% no-repeat`,
    cursor: 'default',
    userSelect: 'none',
  },
  '.rl-tc.rl-ghost-col:last-child': { backgroundSize: '100% 100%' },
  '.rl-tc.rl-ghost-col:not(:nth-child(1 of .rl-tc))': {
    boxShadow: `calc(-1 * ${textPx(8)}) 0 0 var(--rl-color-tint)`,
  },
  '.rl-tc.rl-ghost-col.rl-ghost-moved .rl-del': { textDecorationStyle: 'double' },
  '.rl-tc.rl-ins-col:last-child': { backgroundSize: '100% 100%' },
  // Not on a selected cell, whose gap the selection's own block fills (#2453).
  '.rl-tc.rl-ins-col:not(:nth-child(1 of .rl-tc)):not(:has(.rl-sel))': {
    boxShadow: `calc(-1 * ${textPx(8)}) 0 0 var(--rl-color-tint)`,
  },
  // WebKit paints a tint cell by cell, a row's too, and where two cells meet on a fraction of a
  // pixel it leaves that pixel lighter: a faint line beside the column's line (#2193). A strip of
  // the tint over the page, opaque (the tint drawn on the page's color, whatever its alpha), is
  // drawn over each meeting, and the cell's text over the strip.
  [TINT_SEAMS.map((cell) => `${cell}:not(:nth-child(1 of .rl-tc)):not(:has(.rl-sel))::before`).join(
    ', ',
  )]: {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: '-1px',
    width: '2px',
    background: 'linear-gradient(var(--rl-color-tint), var(--rl-color-tint)) var(--rl-page)',
    pointerEvents: 'none',
  },
  [TINT_SEAMS.map((cell) => `${cell} > *`).join(', ')]: { position: 'relative' },
  // Ordinary HTML comments in Redlines: small dimmed notes.
  '.rl-comment': { color: 'var(--rl-ink-2)', fontSize: '0.85em' },

  // Plain: the source in the code font, a little wider and more open than the document's column,
  // markers and the ledger in the second ink.
  '&.rl-view-raw .cm-scroller': { fontFamily: 'var(--rl-font-mono)' },
  '&.rl-view-raw .cm-content': {
    maxWidth: 'calc(760px * var(--rl-text-scale, 1) + 2 * var(--rl-margin, 24px))',
    paddingTop: textPx(40),
    fontSize: 'calc(13.5px * var(--rl-text-scale, 1))',
    lineHeight: '1.75',
  },
  '&.rl-view-raw .rl-tok-heading, &.rl-view-raw .rl-tok-strong': { fontWeight: '700' },
  '&.rl-view-raw .rl-tok-emphasis': { fontStyle: 'italic' },
  '&.rl-view-raw .rl-tok-strike': { textDecoration: 'line-through' },
  '&.rl-view-raw .rl-tok-mark': { color: 'var(--rl-ink-2)' },
  '&.rl-view-raw .rl-tok-link': { color: 'var(--rl-ink-2)' },
  '&.rl-view-raw .rl-tok-comment': { color: 'var(--rl-ink-2)' },
};

const theme = EditorView.baseTheme(trackedThemeSpec);

/** Tracked changes, comments and the three views. Needs the Markdown language. */
export function trackedChanges(): Extension {
  return [
    parsedField,
    viewModeField,
    trackedField,
    caretOutOfHiding,
    hiddenCount,
    viewClass,
    rawHighlighting,
    colorTheme,
    theme,
    foldField,
    containerBracket,
    containerKeys,
  ];
}

/** What a display holds, as text, for tests: the display kept by the field, and one drawn whole. */
function describeDisplay(display: Display): string[] {
  const lines: string[] = [];
  const replacer = (_key: string, value: unknown) =>
    value instanceof Set ? [...value] : value instanceof Map ? [...value] : value;
  for (const cursor = display.decorations.iter(); cursor.value; cursor.next()) {
    const { value } = cursor;
    const spec = value.spec as { class?: string; attributes?: object; widget?: WidgetType };
    const widget = spec.widget;
    const made =
      widget instanceof MarkupWidget
        ? JSON.stringify(widget.parts)
        : widget instanceof StruckWidget
          ? JSON.stringify([widget.deleted, widget.afterItem, widget.after], replacer)
          : '';
    lines.push(
      `deco ${cursor.from} ${cursor.to} ${value.startSide} ${value.endSide} ${spec.class ?? ''} ${JSON.stringify(spec.attributes ?? null)} ${made}`,
    );
  }
  for (const cursor = display.atomic.iter(); cursor.value; cursor.next()) {
    lines.push(`atom ${cursor.from} ${cursor.to} ${cursor.value.visible}`);
  }
  for (const cursor = display.runs.iter(); cursor.value; cursor.next()) {
    lines.push(`run ${cursor.from} ${cursor.to} ${cursor.value.lines}`);
  }
  for (const span of display.spans) lines.push(`span ${JSON.stringify(span)}`);
  for (const item of display.model.hidden) lines.push(`hidden ${JSON.stringify(item)}`);
  for (const item of display.model.layers) lines.push(`layer ${JSON.stringify(item)}`);
  lines.push(`lines ${display.lines} kept ${display.kept}`);
  return lines;
}

/** For tests: the display the field keeps. */
export const keptDisplay = (state: EditorState): string[] =>
  describeDisplay(state.field(trackedField));

/** For tests: the display that drawing the whole text again gives. */
export const freshDisplay = (state: EditorState): string[] => describeDisplay(display(state));

/** A line's container prefix: indentation, quote markers and list markers, each with its space. */
const LINE_PREFIX = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)])(?=[ \t]|$))*[ \t]*/;

/**
 * `text[from, to)` in pieces, without the container prefix of each line that starts inside it: what
 * an insertion that holds line breaks draws its underline under. An empty piece is left out.
 */
export function withoutLinePrefixes(
  text: string,
  from: number,
  to: number,
): { from: number; to: number }[] {
  const pieces: { from: number; to: number }[] = [];
  let at = from;
  for (let newline = text.indexOf('\n', from); newline !== -1 && newline < to;) {
    const next = newline + 1;
    const skip = Math.min(
      to,
      next + LINE_PREFIX.exec(text.slice(next, Math.min(to, next + 256)))![0].length,
    );
    if (skip > next) {
      if (at < next) pieces.push({ from: at, to: next });
      at = skip;
    }
    newline = text.indexOf('\n', next);
  }
  if (at < to) pieces.push({ from: at, to });
  return pieces;
}
