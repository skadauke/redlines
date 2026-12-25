// Formatting commands (spec: Menus): bold, italic, code, strikethrough, subscript, superscript,
// links and clearing for text, and the type of a paragraph, its lists, and the table, rule and code
// block that start one.
// They are commands of the registry, which binds their keys and draws the Format and Paragraph
// menus; none has a button. With Track Changes on a format change is a tracked `fmt` mark, with it
// off the syntax is written directly, and what a block adds is an insertion like typing.

import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { ChangeSet, type EditorState, type Line, Prec, Transaction } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { EditorView, keymap } from '@codemirror/view';
import {
  acceptChoices,
  askAccept,
  askUntrackedEdit,
  type Author,
  boxChange,
  calloutMenuEffect,
  calloutName,
  QUARTO_CALLOUTS,
  calloutOf,
  type CalloutMenuRequest,
  checkBoxEffect,
  commandsSettled,
  type Editor,
  isAskingAhead,
  joinsNewestStep,
  markupViewFacet,
  parsedField,
  pastHidden,
  rectOf,
  selectedCells,
  type EditorCommand,
  type FormatRequest,
  indentItems,
  indentReason,
  inPlain,
  QUOTE_ALERT_TYPE,
  QUOTE_DEEPEST,
  quoteTabAt,
  inFrontMatter,
  selectionInTable,
  dialectFacet,
  setFold,
  setViewModeEffect,
  tablesOf,
  editSourceFacet,
  recordedAs,
  trackedEditAnnotation,
  trackingField,
  type Unnamed,
  untrackedTitle,
  viewModeField,
  writeFormat,
} from '@redlines/editor';
import {
  type BlockType,
  CODE_LINK,
  CODE_PICTURE,
  EditError,
  GITHUB_TYPES,
  type FormatOp,
  idsIn,
  type InlineFormat,
  type MarkRange,
  newId,
  drainAnchorNotices,
  drainWidenings,
  parse,
  pendingInTheWay,
  type Person,
  type Range,
  TAKES_IN,
  type TextChange,
  TYPE_INSIDE,
  TYPE_QUOTE_BLOCKS,
  TYPE_QUOTE_PARAGRAPHS,
  untrackedWhat,
} from '@redlines/format';
import type { Plugin } from '@redlines/plugin-api';
import { calloutMenuTheme, closeCalloutMenu, openCalloutMenu } from './callout-menu.ts';
import { closeLinkPopover, linkTheme, openLinkPopover } from './link-popover.ts';

export interface FormattingOptions {
  /** Who formats. Read at each command, so a change of name in Preferences shows. */
  author: Author;
  /** Shows a one-line message for what can't be done, or for what was done in its place. */
  notice(message: string): void;
  /**
   * Says why a command did nothing, to a host that keeps its refusals with the text around them (the
   * dev log, #1561). Without it `notice` says it; a message of what was done instead (a block put
   * below a selection that can't be wrapped) is no refusal, and is always the `notice`'s.
   */
  refuse?(message: string): void;
}

/** What is said where a command is disabled (design §4.1: the hint says what the thing is, then what to do). */
const FRONT_MATTER_HINT = 'Front matter is YAML, not text to format. Select text in the body.';
const IN_CODE_HINT = "Formatting doesn't apply inside code. Select text outside it.";
const IN_CODE_SPAN_HINT = 'Select the whole code span to format it.';
const DEFINES_HINT = 'This line defines a link. It holds no text to format.';
const NO_CELL_TEXT_HINT = 'There is no text in the selected cells to format.';
const NOT_IN_CELL_HINT =
  'A table cell holds inline text. Put the caret outside the table to change the block.';
const ITEM_NEEDS_TEXT_HINT = "Write the item first. An item with no text can't change type.";
/** Said where the preview draws a pair of subscript or superscript tags that the format doesn't
 * read, as one that crosses emphasis: no change could be made, and none is silent (#310). */
const TAGS_NOT_A_PAIR = 'These <sub> or <sup> tags cross other formatting. Edit them in Plain.';
const ALREADY_CODE = 'This is already a code block.';
const MARKS_IN_CODE =
  'Accept or reject the changes in these lines first, then make them a code block.';
const MARKER_ONLY =
  'The selection is only the marker of a change. Select some of the text to format it.';
const NOT_IN_ITEM = (what: string) =>
  `A list item can't be made into ${what}. Take it out of the list first (Shift-Tab, or Backspace at the start of the item).`;
const WRITE_ITEM = 'Write the item first.';
// The fine writer's words where a paragraph's change can't be written beside pending changes in it.
const IN_PARAGRAPH = 'Accept or reject the changes in this paragraph first.';
// What the list commands say of the items of a level they left as they were (#2378's review).
const ITEMS_LEFT = (whose: string, what: 'change' | 'comment' | 'highlight' | 'mark') =>
  what === 'change'
    ? `Some items of this list keep their type beside ${whose} pending change: accept or reject it, then change them.`
    : `Some items of this list keep their type beside ${whose} ${what}: change them with Track Changes off.`;
// Said with the question about the caret's item alone, where the level can't change, with whose mark
// is beside it (#2378's review).
const ONLY_THIS_ITEM = (whose: string, what: 'change' | 'comment' | 'highlight' | 'mark') =>
  `The change is beside ${whose} ${what === 'change' ? 'pending change' : what}. Only this item changes: the other items of this list keep their type.`;
// What the list commands say where a level of more than six items beside another person's comment or
// highlight changes the caret's item alone: the number of items keeps the rest (#2378's third review).
const ITEMS_MANY = (whose: string, what: 'change' | 'comment' | 'highlight' | 'mark') =>
  `Only this item changed: with Track Changes on, a list of more than six items beside ${whose} ${what} changes one item at a time.`;
// What a task box says when it can't change, for a click and for Check Item alike.
const CHANGE_IN_WAY = 'A pending change in this item is in the way. Accept or reject it first.';
const BOX_STUCK = "This box can't be changed here. Turn off Track Changes to change it.";
const NOT_CHECKED = "The box of this item can't be changed here.";
const NO_BOX = 'Check Item works on a task list item. Put the caret in one, or select some.';
/** The most items one format change takes (format §2.6: "Change up to six items at a time."); a
 * longer stretch of items is checked by sixes, as one change. */
const CHECK_AT_A_TIME = 6;
/** Why Code Block is grayed where it would wrap text in a list or a quote (#1601). */
const NO_CODE_IN_CONTAINER =
  "A code block can't be made inside a list or a quote yet. Put the caret outside the list or quote to add one.";
/** What Alert writes: the type line, and a body whose text is selected, so that typing writes it
 * (a tracked insertion can't end with an empty quote line, which would take the block after it). */
const ALERT = '> [!NOTE]\n> Text';
const ALERT_BODY = 'Text';
/** An empty quote with Track Changes on: its text is selected, to type over. */
const QUOTE = '> Text';
const QUOTE_BODY = 'Text';
/** The commands that wrap a selection, or insert below one that holds a table (#555); Quote puts
 * the table in the quote with the other blocks (#1882). */
const WRAPS = new Set(['block.code', 'block.alert', 'block.quote']);
/** Whether a selection of text reaches out of the one table it is in (or starts outside any). */
const reachesOut = (state: EditorState): boolean => {
  const { from, to, empty } = state.selection.main;
  return !empty && !tablesOf(state).some((table) => from >= table.from && to <= table.to);
};
/** Said where a selection can't be wrapped and the block goes below it instead (not a refusal). */
const NOT_WRAPPED =
  'The selection holds a table, an image or changes that are pending, so the block was put below it.';
/**
 * The text before a caret that is at the very start of a block's first line: nothing, or only the
 * markers of a heading, a quote, a list item and its box, which the caret is in front of the text of.
 */
const AT_BLOCK_START = /^[ \t]*(?:(?:#{1,6}|[-*+]|\d{1,9}[.)])[ \t]+|>[ \t]*|\[[ xX]\][ \t]+)*$/;
const NO_TRACKED_HEADING_CODE =
  "A heading can't become a code block while Track Changes is on. Make it body text first.";

// What the syntax tree calls them.
const INLINE_NODE: Record<InlineFormat, string> = {
  bold: 'StrongEmphasis',
  italic: 'Emphasis',
  strike: 'Strikethrough',
  code: 'InlineCode',
  // The tags `<sub>` and `<sup>`, which the editor's parse reads as nodes (preview/script.ts).
  sub: 'Subscript',
  sup: 'Superscript',
};
/** What a format makes text, for a sentence. */
const INLINE_WORD: Record<InlineFormat, string> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'struck through',
  code: 'code',
  sub: 'subscript',
  sup: 'superscript',
};

/** What a format is called, for a sentence that takes it away. */
const INLINE_NOUN: Record<InlineFormat, string> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strikethrough',
  code: 'code',
  sub: 'subscript',
  sup: 'superscript',
};

/** A pending change's kind, as the question of a quote's level names it (#2423). */
const MARK_NOUN: Partial<Record<string, string>> = {
  ins: 'insertion',
  del: 'deletion',
  sub: 'replacement',
  cmt: 'comment',
  hl: 'highlight',
  fmt: 'format change',
};

/**
 * What the question of accepting asks last, for a format change (#2080): the keys' "Make the
 * edit?" with the format's name, "Make the text bold?".
 */
function askOf(op: FormatOp): string {
  switch (op.kind) {
    case 'inline':
      return op.on
        ? `Make the text ${INLINE_WORD[op.format]}?`
        : `Remove the ${INLINE_NOUN[op.format]}?`;
    case 'clear':
      return 'Clear the formatting?';
    case 'link':
      return op.url === null ? 'Remove the link?' : 'Make the link?';
    case 'check':
      return op.checked ? 'Check the box?' : 'Uncheck the box?';
    case 'quote':
      if (op.deeper === true) return 'Put the text one quote level deeper?';
      return op.on ? 'Put the text in a quote?' : 'Take the text out of its quote?';
    case 'indent':
      return op.by > 0 ? 'Indent the item?' : 'Outdent the item?';
    default:
      return 'Make the edit?';
  }
}

/** Whether the text of a cell is inside one node of `name` from end to end (hidden markers aside). */
function wholeIn(state: EditorState, cell: { textFrom: number; textTo: number }, name: string) {
  const start = around(state, pastHidden(state, cell.textFrom, true), 1).find(
    (n) => n.name === name,
  );
  return !!start && start.to >= pastHidden(state, cell.textTo, false);
}
const HEADING = /^(?:ATX|Setext)Heading([1-6])$/;
/** What the Paragraph menu writes on an empty paragraph for a block type, as typing it would. */
const EMPTY_SYNTAX: Partial<Record<BlockType, string>> = {
  h1: '# ',
  h2: '## ',
  h3: '### ',
  h4: '#### ',
  h5: '##### ',
  h6: '###### ',
  quote: '> ',
  ul: '- ',
  ol: '1. ',
  task: '- [ ] ',
};
/** A line that is the marker of a list item (and its box) or quote and nothing else. */
const EMPTY_MARKER = /^([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(?:\[[ xX]\][ \t]*)?$/;
/** A list item with no text, as Return leaves one. */
const EMPTY_ITEM = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?$/;
const CODE_BLOCK = new Set(['FencedCode', 'CodeBlock']);

/** The nodes around `pos`, innermost first. */
function around(state: EditorState, pos: number, side: -1 | 0 | 1): SyntaxNode[] {
  const nodes: SyntaxNode[] = [];
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side); node;) {
    nodes.push(node);
    node = node.parent;
  }
  return nodes;
}

/**
 * The nodes the main selection is in: around the caret, and for a selection around its start, so
 * that selecting just the bold words of a sentence reads as bold.
 */
function atSelection(state: EditorState): SyntaxNode[] {
  const { empty, head, from } = state.selection.main;
  return empty ? around(state, head, 0) : around(state, from, 1);
}

/** The ids of the block commands that are on where the selection is. */
function activeBlocks(state: EditorState): Set<string> {
  let on = activeBlocksCache.get(state);
  if (!on) activeBlocksCache.set(state, (on = computeActiveBlocks(state)));
  return on;
}

/** Computed once per state: the menu asks for each of its items. */
const activeBlocksCache = new WeakMap<EditorState, Set<string>>();

function computeActiveBlocks(state: EditorState): Set<string> {
  // (One reading of the tree for them all: the menus ask at every change.)
  const tree = syntaxTree(state);
  const { empty, head, from, to } = state.selection.main;
  const chain = (pos: number, side: -1 | 0 | 1) => {
    const found: SyntaxNode[] = [];
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      found.push(node);
    }
    return found;
  };
  const nodes = empty ? chain(head, 0) : chain(from, 1);
  const on = new Set<string>();
  // Quote is on where one quote holds all of the selection, its first and last place too: what it
  // then takes off its blocks (format §2.6, "Quote levels", #1882). A selection that reaches out
  // of a quote is in none: Quote puts its blocks in one.
  const inQuote = (node: SyntaxNode) =>
    node.name === 'Blockquote' && node.from <= from && to <= node.to;
  if (chain(from, 1).some(inQuote) || chain(from, -1).some(inQuote)) on.add('block.quote');
  // Or where every block of the top level that the selection touches is a quote: two paragraphs
  // that Quote with Track Changes on made a quote each, which it then takes off again (#1958).
  if (!empty && !on.has('block.quote')) {
    const touched: SyntaxNode[] = [];
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      if (node.to > from && node.from < to && !/^(?:Comment|CommentBlock)$/.test(node.name)) {
        touched.push(node);
      }
    }
    if (touched.length > 1 && touched.every((node) => node.name === 'Blockquote')) {
      on.add('block.quote');
    }
  }
  let list = false;
  for (const { name } of nodes) {
    const heading = HEADING.exec(name)?.[1];
    if (heading) on.add(`block.h${heading}`);
    else if (CODE_BLOCK.has(name)) on.add('block.code');
    else if (name === 'Task') {
      on.add('block.task');
      list = true;
    } else if (!list && name === 'BulletList') {
      on.add('block.ul');
      list = true;
    } else if (!list && name === 'OrderedList') {
      on.add('block.ol');
      list = true;
    }
  }
  const names = nodes.map(({ name }) => name);
  if (on.size === 0 && names.includes('Paragraph') && !names.includes('Table')) {
    on.add('block.body');
  }
  return on;
}

/** The selection, or with none the word under the caret: what a format command acts on. */
function formatTarget(state: EditorState): Range | null {
  const { from, to, empty, head } = state.selection.main;
  if (!empty) return { from, to };
  const word = state.wordAt(head);
  return word ? { from: word.from, to: word.to } : null;
}

/** Whether the caret is on an empty line, as Return leaves one: a line of a list item's or a quote's
 * marker only isn't, since the block would go in front of it. */
function onEmptyLineAt(state: EditorState): boolean {
  const line = state.doc.lineAt(state.selection.main.head);
  return line.text.trim() === '' && !atSelection(state).some((n) => n.parent?.type.isTop);
}

/**
 * What a heading's Markdown becomes under the block type `to`: the heading of another level, or
 * Body (or the same level again, which turns it off) as plain text; null for a quote or a list.
 */
function headingAs(markdown: string, to: BlockType): string | null {
  const found = /^(#{1,6}) (.*)$/.exec(markdown);
  if (!found) return null;
  const [, marks, text] = found as unknown as [string, string, string];
  if (to === 'p') return text;
  if (!/^h[1-6]$/.test(to)) return null;
  const level = Number(to[1]);
  return level === marks.length ? text : `${'#'.repeat(level)} ${text}`;
}

/** The words the format refuses a block type in for what holds the block (#1601). */
const CONTAINER_REASONS: ReadonlySet<string> = new Set([
  TYPE_INSIDE,
  TYPE_QUOTE_BLOCKS,
  TYPE_QUOTE_PARAGRAPHS,
]);

/** What the format is asked about a block type on, where `blockContext` can't say. */
const UNKNOWN = '\u0000';

/** What the format would say, asked ahead of time and not known yet: it is asked when the typing
 * stops (`SETTLE_AFTER`). */
const PENDING = '\u0001';

/**
 * How long after the last question asked ahead of time (`askingAhead`, at every keystroke) the
 * format is asked about the block types: a person who types on pays for none of it. Each type is
 * asked in a task of its own, and a keystroke in between starts the wait again.
 */
const SETTLE_AFTER = 300;

/** How many of the format's answers about block types are kept, by the question. */
const ANSWERS_KEPT = 256;

/**
 * The text the format is asked about a block type on, around the selection: the top-level blocks it
 * touches, a list's items for a list, with one on each side, as far as every mark that stands in
 * them goes, with the ledger; and where the selection is in it. What holds a block, and so whether
 * the format refuses its type for it, is read inside its top-level item or block; the rest of a long
 * document, or of a long list, is left out, so that the menus ask at the cost of a few blocks at
 * every keystroke. Null where that can't be read: in a Quarto document, whose divs are no blocks of
 * this parse, and where the parse doesn't reach the selection yet.
 */
function blockContext(state: EditorState): { text: string; range: Range } | null {
  const { from, to } = state.selection.main;
  if (state.facet(dialectFacet) === 'pandoc') return null;
  const units: SyntaxNode[] = [];
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === 'BulletList' || node.name === 'OrderedList') {
      for (let item = node.firstChild; item; item = item.nextSibling) {
        if (item.name === 'ListItem') units.push(item);
      }
    } else units.push(node);
  }
  const first = units.findIndex((node) => node.to >= from);
  const last = units.findLastIndex((node) => node.from <= to);
  // (White space after the last block, as a selection to the end of the file takes, is no block.)
  const parsedTo = units.at(-1)?.to ?? 0;
  if (parsedTo < to && state.sliceDoc(parsedTo, to).trim() !== '') return null;
  if (first === -1 || last === -1 || last < first) return null;
  const text = state.doc.toString();
  const parsed = state.field(parsedField);
  const ledger = parsed.ledgerRange;
  // The selection is in it whole, the blank lines around the blocks too.
  let a = Math.min(units[Math.max(0, first - 1)]!.from, from);
  let b = Math.max(units[Math.min(units.length - 1, last + 1)]!.to, to);
  if (ledger && to > ledger.from) return null;
  if (ledger && b > ledger.from) b = ledger.from;
  // A mark that the edges cut goes in whole, so that its markers are read as they are.
  for (let moved = true; moved;) {
    moved = false;
    for (const mark of parsed.marks) {
      const start = mark.segments[0]?.open.from;
      const tail = mark.segments.at(-1);
      const end = tail ? (tail.close?.to ?? tail.content.to) : undefined;
      if (start === undefined || end === undefined || end <= a || start >= b) continue;
      if (start < a) [a, moved] = [state.doc.lineAt(start).from, true];
      if (end > b) [b, moved] = [end, true];
    }
  }
  a = state.doc.lineAt(a).from;
  // The ledger goes with it, also where the blocks end where the ledger's lines start (a mark
  // that closes the document's last block, the review of #2179).
  const tail = ledger && b <= ledger.from ? `\n\n${text.slice(ledger.from)}` : '';
  return { text: text.slice(a, b) + tail, range: { from: from - a, to: to - a } };
}

/**
 * Whether every line the selection touches is an item with no text: only then is there nothing to
 * change the type of. A selection that reaches an item with text, or a paragraph, has something
 * (#1601: the command makes the list there, so it is not grayed).
 */
function onlyEmptyItems(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    if (!EMPTY_ITEM.test(state.doc.line(n).text)) return false;
  }
  return true;
}

/**
 * The list type of the items with no text at the selection, read from their markers: an empty
 * `- [ ]` is a task item to a person, whom the editor shows its box, though Markdown reads `[ ]` as
 * its text (C3 of #1899's sweep). Undefined where they differ or a line is no such item.
 */
function emptyItemsType(state: EditorState): BlockType | undefined {
  const { from, to } = state.selection.main;
  let type: BlockType | undefined;
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    const line = state.doc.line(n).text;
    if (!EMPTY_ITEM.test(line)) return undefined;
    const kind: BlockType = /\[[ xX]\][ \t]*$/.test(line)
      ? 'task'
      : /\d[.)][ \t]*(?:\[[ xX]\][ \t]*)?$/.test(line)
        ? 'ol'
        : 'ul';
    if (type !== undefined && type !== kind) return undefined;
    type = kind;
  }
  return type;
}

/**
 * The items of the list level that holds the selection, one caret range at each item's text start,
 * where the selection is in one item's first paragraph and its list has more than one item: a list
 * type change applies to all of them, and not to the lists above or the sublists below (#2339).
 * Null otherwise.
 */
export function levelRanges(state: EditorState, from: number, to: number): Range[] | null {
  return levelOf(state, from, to)?.ranges ?? null;
}

/** The level a list type changes (`levelRanges`): each item's range, the lines of each item with
 * its sublists (`spans`), and the item that holds the level, or the list where none does
 * (`region`). */
export function levelOf(
  state: EditorState,
  from: number,
  to: number,
): { ranges: Range[]; spans: Range[]; region: Range } | null {
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, to + 1), 100);
  if (!tree) return null;
  // The innermost item whose first paragraph holds the selection's start, read on both sides of it
  // (at a line's end the node to the right is the next line's).
  const innermost = (side: -1 | 1) => {
    let node: SyntaxNode | null = tree.resolveInner(from, side);
    while (node && node.name !== 'ListItem') node = node.parent;
    return node;
  };
  const left = innermost(-1);
  const right = innermost(1);
  const item = left && right && right.from > left.from ? right : (left ?? right);
  if (!item || to > item.to) return null;
  // The selection in the item's first paragraph, not in a block nested under it.
  // A task item's text is its Task node (GFM), not a paragraph (#2378's review).
  // An item whose text a marker of a pending change or comment starts is read as an HTML block
  // (`- <!--cmt cq29-->sw`): that is its text too, where it has text besides markers (#2409).
  const textOf = (node: SyntaxNode) => {
    const text = node.getChild('Paragraph') ?? node.getChild('Task');
    if (text) return text;
    const html = node.firstChild?.nextSibling;
    if (!html || (html.name !== 'HTMLBlock' && html.name !== 'CommentBlock')) return null;
    return state
      .sliceDoc(html.from, html.to)
      .replace(/<!--[^]*?-->/g, '')
      .trim()
      ? html
      : null;
  };
  const first = textOf(item);
  if (!first || from < item.from || to > first.to) return null;
  const list = item.parent;
  if (!list || (list.name !== 'BulletList' && list.name !== 'OrderedList')) return null;
  const ranges: Range[] = [];
  const spans: Range[] = [];
  for (let child = list.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'ListItem') continue;
    const text = textOf(child);
    // An item with no text has no type to change, and a range at it would be refused.
    if (!text) return null;
    ranges.push({ from: text.from, to: text.from });
    spans.push({ from: child.from, to: child.to });
  }
  const holder = list.parent?.name === 'ListItem' ? list.parent : list;
  return ranges.length > 1 ? { ranges, spans, region: { from: holder.from, to: holder.to } } : null;
}

/** Why the Paragraph menu's block types can't apply where the caret is, or undefined. `formatSays` asks
 * the format what it says of the block type at the selection. */
function blockReason(
  state: EditorState,
  to: BlockType,
  id: string,
  formatSays: (state: EditorState, to: BlockType, tracking?: boolean) => string | undefined,
): string | undefined {
  const { from, to: end, empty } = state.selection.main;
  // On an empty paragraph the menu writes the block's syntax there; Body does nothing.
  if (empty && onEmptyLineAt(state)) return undefined;
  const toggledOff = to !== 'p' && activeBlocks(state).has(id);
  // An item nested in another is grayed for what holds it (`containerReason`); one at the left edge
  // is taken out of its list where the format can (#1601), and the click says why where it can't.
  // A bulleted or a numbered list is made of them where the format makes it (#1601).
  // On items with no text a list type writes the new marker, the box too (C3 of #1899's sweep).
  if (onlyEmptyItems(state)) {
    const already = emptyItemsType(state);
    if (already === undefined || already === to || (to !== 'ul' && to !== 'ol' && to !== 'task')) {
      return ITEM_NEEDS_TEXT_HINT;
    }
    const said = formatSays(state, to);
    if (said === PENDING) return PENDING;
    if (said === undefined) return undefined;
    if (CONTAINER_REASONS.has(said)) return said;
    // Your own changes the list's replacement would take in: the click asks, to make it without
    // tracking or to accept them first (#2170), so it is not grayed (the review of #2179).
    if (said === TAKES_IN) return undefined;
    // Tracked, a refusal the click asks about is the click's, where the format writes it without
    // tracking: the click asks, and Make Edit writes it so.
    if (state.field(trackingField) && untrackedWhat(said) !== undefined) {
      const off = formatSays(state, to, false);
      if (off === PENDING) return PENDING;
      if (off === undefined) return undefined;
    }
    return ITEM_NEEDS_TEXT_HINT;
  }
  // Grayed only where the format refuses it (#1601), so that a command the click would make is
  // never grayed: for what holds the block, in the format's words where it says them, or in the
  // words of what holds it where the format first says another thing of the same block (the second
  // paragraph of a quote has no blank line under it either). A refusal of another kind is the
  // click's to say, or to ask about.
  // Only a block in a quote or a list item is refused for what holds it.
  const held = (nodes: readonly SyntaxNode[]) =>
    nodes.some(({ name }) => name === 'Blockquote' || name === 'ListItem');
  const sides = [around(state, from, -1), around(state, from, 1), around(state, end, -1)];
  if (!sides.some(held) && !held(around(state, end, 1))) return undefined;
  // A click that would change nothing is grayed for what holds the block too: it would say nothing.
  const said = formatSays(state, toggledOff ? 'p' : to);
  if (said === PENDING) return PENDING;
  if (said === UNKNOWN) return containerReason(state, to);
  if (said === undefined) return undefined;
  if (CONTAINER_REASONS.has(said)) return said;
  return containerReason(state, to);
}

/** A container's own blocks: no quote mark, bullet, task box or change's marker on its line. */
function blocksOf(container: SyntaxNode): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  for (let child = container.firstChild; child; child = child.nextSibling) {
    if (!SYNTAX_NODES.has(child.name)) found.push(child);
  }
  return found;
}

/** What stands on a quote's or an item's line besides its blocks. */
const SYNTAX_NODES = new Set(['QuoteMark', 'ListMark', 'Task', 'Comment', 'CommentBlock']);

/**
 * Why the block at a place (`nodes`, innermost first) can't change type for what holds it, and
 * where that container starts. The format refuses a quote of more than one block, a block inside a
 * list item or a quote that isn't the item's or the quote's own text, and a nested item for any type
 * but another kind of list (`list`); Body (`body`) is refused for what holds a quote and for a
 * nested item, and is Body already in the later blocks of an item (#1601).
 */
function containerAt(
  nodes: readonly SyntaxNode[],
  body: boolean,
  list: boolean,
): { reason: string; at: number } | undefined {
  const quote = nodes.find(({ name }) => name === 'Blockquote');
  // A quote in a list item, or in another quote, is a block of its own in there.
  if (quote && !quote.parent?.type.isTop) return { reason: TYPE_INSIDE, at: quote.from };
  if (quote) {
    const inQuote = blocksOf(quote);
    if (inQuote.length > 1) {
      const reason = inQuote.every(({ name }) => name === 'Paragraph')
        ? TYPE_QUOTE_PARAGRAPHS
        : TYPE_QUOTE_BLOCKS;
      return { reason, at: quote.from };
    }
    if (inQuote[0] && inQuote[0].name !== 'Paragraph')
      return { reason: TYPE_INSIDE, at: quote.from };
  }
  const item = nodes.find(({ name }) => name === 'ListItem');
  // An item in another item is a block of its own in there: it takes another kind of list, not
  // Body, a heading or a quote.
  if (item && !list && item.parent?.parent?.name === 'ListItem') {
    return { reason: TYPE_INSIDE, at: item.from };
  }
  if (body) return undefined;
  // A block after the first of a list item is a block of its own in there. A place on the item's
  // own line (its bullet, its box) is the item's first block.
  const own = item && nodes[nodes.indexOf(item) - 1];
  const first = item && blocksOf(item)[0];
  if (own && first && !SYNTAX_NODES.has(own.name) && own.from !== first.from) {
    return { reason: TYPE_INSIDE, at: own.from };
  }
  return undefined;
}

/**
 * Why the block type can't change for what holds the selection, as the format says it: grayed
 * rather than refused after the click (#1601). A place in a line's indentation or quote marks is
 * read at the line's text, and a caret on either side of it. A selection is grayed where both its
 * ends are in the one container that the format refuses, or where it stays in one list item and
 * reaches a block of the item after its first, for any type but another kind of list; a selection
 * of several items, which the format changes as a list, never is.
 */
function containerReason(state: EditorState, type: BlockType): string | undefined {
  const body = type === 'p';
  const list = type === 'ul' || type === 'ol' || type === 'task';
  const { from, to } = state.selection.main;
  // From the first character that isn't space or a quote's mark, as the format reads a range.
  const lineEnd = state.doc.lineAt(from).to;
  let start = from;
  while (start < Math.max(to, lineEnd) && /[ \t>]/.test(state.sliceDoc(start, start + 1))) start++;
  // To the last character that isn't a line break or space: a selection to the end of a line, or
  // of the file, ends in the block it takes.
  let end = to;
  while (end > start && /\s/.test(state.sliceDoc(end - 1, end))) end--;
  if (end <= start) {
    return (
      containerAt(around(state, start, -1), body, list) ??
      containerAt(around(state, start, 1), body, list)
    )?.reason;
  }
  const first = around(state, start, 1);
  const last = around(state, end, -1);
  const head = containerAt(first, body, list);
  const tail = containerAt(last, body, list);
  if (head && tail && head.reason === tail.reason && head.at === tail.at) return head.reason;
  // One item, from its first block into a later one: but for another kind of list, which changes
  // the item with every block under it (format §2.6).
  if (list) return undefined;
  const lastItem = last.find(({ name }) => name === 'ListItem');
  if (tail?.reason === TYPE_INSIDE && lastItem && lastItem.from <= start) return tail.reason;
  const firstItem = first.find(({ name }) => name === 'ListItem');
  if (head?.reason === TYPE_INSIDE && firstItem && firstItem.to >= end) return head.reason;
  return undefined;
}

/**
 * The blocks a selection is wrapped as one in (Quote, Code Block, Alert): the top-level blocks it
 * touches, or null where it holds a table, front matter, an image or a marker, which can't be.
 */
function wrapRangeIn(state: EditorState): Range | null {
  const { from, to, empty } = state.selection.main;
  if (empty) return null;
  const blocks: SyntaxNode[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (node.node.parent?.type.isTop) {
        if (node.to > from && node.from < to) blocks.push(node.node);
        return false;
      }
      return undefined;
    },
  });
  const first = blocks[0];
  const last = blocks.at(-1);
  if (!first || !last) return null;
  const text = state.doc.sliceString(first.from, last.to);
  if (blocks.some(({ name }) => name === 'Table' || name === 'FrontMatter')) return null;
  if (/!\[|<img\b/i.test(text) || text.includes('<!--')) return null;
  // A list the selection starts or ends in is wrapped by the items it touches (#754), which
  // splits the list around the block, as Word does: the items of a list that a selection only
  // starts or ends in stay outside, and an item takes its sublists with it.
  const touched = (list: SyntaxNode): SyntaxNode[] => {
    const items: SyntaxNode[] = [];
    for (let item = list.firstChild; item; item = item.nextSibling) {
      if (item.name === 'ListItem' && item.to > from && item.from < to) items.push(item);
    }
    return items;
  };
  // With Track Changes on, a replacement inside a list can't be written yet (the format keeps the
  // items' markers in front of the inserted text), so the whole list is replaced, as before.
  if (state.field(trackingField)) return { from: first.from, to: last.to };
  const start =
    first.name === 'BulletList' || first.name === 'OrderedList' ? touched(first)[0] : null;
  const end =
    last.name === 'BulletList' || last.name === 'OrderedList' ? touched(last).at(-1) : null;
  return { from: start?.from ?? first.from, to: end?.to ?? last.to };
}

/**
 * What Code Block does where the selection is (#555, #754): `insert` an empty one by the placement
 * rule (a caret in text, or a selection that can't be wrapped), `wrap` the selected blocks, `items`
 * wrap the list items a selection touches, or nothing, with the reason: it is already code, or it
 * would wrap text inside a list or a quote, which a code block can't be made in yet. An empty line,
 * and a line of a marker only, are the empty paragraph's and item's: the fence takes their place.
 */
function codeBlockPlan(
  state: EditorState,
): { kind: 'insert' | 'wrap' } | { kind: 'items'; range: Range } | { reason: string } {
  const nodes = atSelection(state);
  if (nodes.some(({ name }) => CODE_BLOCK.has(name))) return { reason: ALREADY_CODE };
  const { from, empty } = state.selection.main;
  const marker = EMPTY_MARKER.exec(state.doc.lineAt(from).text);
  const markerOnly = marker !== null && /[>*+\-\d]/.test(marker[1] ?? '');
  const inserting = empty ? !onEmptyLineAt(state) && !markerOnly : wrapRangeIn(state) === null;
  if (inserting) return { kind: 'insert' };
  // A selection in list items wraps the items it touches (#754), as Quote and Callout do.
  const itemRange =
    !state.field(trackingField) &&
    !nodes.some(({ name }) => name === 'Blockquote') &&
    nodes.some(({ name }) => name === 'ListItem')
      ? wrapRangeIn(state)
      : null;
  if (itemRange) return { kind: 'items', range: itemRange };
  if (nodes.some(({ name }) => name === 'ListItem' || name === 'Blockquote')) {
    return { reason: NO_CODE_IN_CONTAINER };
  }
  return { kind: 'wrap' };
}

/** Why Bold, Italic and the other inline formats can't apply to the selection, or undefined. */
function inlineReason(state: EditorState): string | undefined {
  if (rectOf(state)) {
    const texts = selectedCells(state).filter((cell) => cell.textFrom < cell.textTo);
    return texts.length === 0 ? NO_CELL_TEXT_HINT : undefined;
  }
  const range = formatTarget(state);
  if (!range) return undefined;
  const nodes = atSelection(state);
  // Only a selection wholly in verbatim text is refused: one that reaches out of it is widened to the
  // text around it by the format library, as it always was.
  if (inFrontMatter(state, true)) return FRONT_MATTER_HINT;
  const verbatim = nodes.find(({ name }) => CODE_BLOCK.has(name) || name === 'HTMLBlock');
  if (verbatim && range.to <= verbatim.to) return IN_CODE_HINT;
  if (inMarker(state, range) && !changeTextOf(state, range)) return MARKER_ONLY;
  const span = nodes.find(({ name }) => name === 'InlineCode');
  if (span && range.to <= span.to && !(range.from <= span.from && range.to >= span.to)) {
    return IN_CODE_SPAN_HINT;
  }
  if (nodes.some(({ name }) => name === 'LinkReference')) return DEFINES_HINT;
  return undefined;
}

/**
 * Why Code is off: the selection is a picture (linked or not) or an autolink and nothing else, whose
 * Markdown Code would show in place of it (#2083). Text beside one takes the code, and the picture
 * or the link is skipped (the format's own rule). Read from the syntax tree alone, in time linear in
 * the selection, and stopped at the first text: the menus ask it on every selection change, where
 * a write of the format would cost seconds on a large file (#2322's review).
 */
function codeReason(state: EditorState): string | undefined {
  const reason = inlineReason(state);
  if (reason !== undefined) return reason;
  const range = formatTarget(state);
  if (!range || range.from >= range.to) return undefined;
  // Code on already: the command takes it off, which shows no Markdown.
  if (atSelection(state).some(({ name }) => name === INLINE_NODE.code)) return undefined;
  const textIn = (from: number, to: number) =>
    from < to && /\S/.test(state.sliceDoc(from, to).replace(/<!--[^]*?-->/g, ''));
  let at = range.from;
  let found: string | undefined;
  let text = false;
  ensureSyntaxTree(state, range.to, 50)?.iterate({
    from: range.from,
    to: range.to,
    enter: (node) => {
      if (text) return false;
      if (node.to <= range.from || range.to <= node.from) return undefined;
      // The text between the nodes is read as the walk goes, once: it stops at the first.
      if (node.from > at) {
        if (textIn(at, node.from)) {
          text = true;
          return false;
        }
        at = node.from;
      }
      const picture =
        node.name === 'Image' || (node.name === 'Link' && !!node.node.getChild('Image'));
      if (!picture && node.name !== 'Autolink') return undefined;
      if (node.from < range.from || range.to < node.to) {
        text = true;
        return false;
      }
      found = picture ? CODE_PICTURE : (found ?? CODE_LINK);
      at = node.to;
      return false;
    },
  });
  return !text && found && !textIn(at, range.to) ? found : undefined;
}

/**
 * The text of the change whose marker holds `range`, which a format command takes in its place
 * (#1601): a selection of a marker is an accident of selecting. Undefined where the change has no
 * text there, as a deletion's marker holds its text in the comment.
 */
function changeTextOf(state: EditorState, range: Range): Range | undefined {
  const text = state.doc.toString();
  for (const mark of parse(text).marks) {
    for (const segment of mark.segments) {
      const markers = [segment.open, ...(segment.close ? [segment.close] : [])];
      if (!markers.some((m) => m.from <= range.from && range.to <= m.to)) continue;
      const { content } = segment;
      if (mark.kind === 'del' || content.from >= content.to) return undefined;
      if (/^\s*$/.test(text.slice(content.from, content.to))) return undefined;
      return { from: content.from, to: content.to };
    }
  }
  return undefined;
}

/**
 * Whether `range` lies inside one marker comment of a change. A line that a marker starts is an HTML
 * block to the editor's parse, the text after the marker with it: there, only the markers the format
 * reads count, so that the text of a paragraph or an item that another person inserted is text
 * (#2080).
 */
function inMarker(state: EditorState, range: Range): boolean {
  return around(state, range.from, 1).some(({ name, from, to }) => {
    if (from > range.from || to < range.to) return false;
    if (name === 'Comment') return true;
    if (name !== 'CommentBlock') return false;
    const markers = state
      .field(parsedField)
      .marks.flatMap((mark) => mark.segments.flatMap((segment) => [segment.open, segment.close]))
      .filter((marker) => marker !== undefined);
    // A comment of the author's own, with no marker in it, is one comment, as before.
    if (!markers.some((marker) => from <= marker.from && marker.to <= to)) return true;
    return markers.some((marker) => marker.from <= range.from && range.to <= marker.to);
  });
}

/** The task item that starts at `pos`, or null where no task box is. */
function taskItemAt(state: EditorState, pos: number): SyntaxNode | null {
  if (!Number.isInteger(pos) || pos < 0 || pos > state.doc.length) return null;
  const item = around(state, pos, 1).find(
    (node) => node.name === 'ListItem' && node.getChild('ListMark')?.from === pos,
  );
  return item?.getChild('Task')?.getChild('TaskMarker') ? item : null;
}

/**
 * The task items Check Item acts on: those whose box is on a line of the selection (a selection
 * that ends at the start of a line leaves that line out), or with none, the item the caret is in,
 * when that is a task item.
 */
function taskItemsIn(state: EditorState, from: number, to: number): SyntaxNode[] {
  const { doc } = state;
  const first = doc.lineAt(from);
  let last = doc.lineAt(to);
  if (to > from && to === last.from && last.number > first.number) last = doc.line(last.number - 1);
  const found: SyntaxNode[] = [];
  syntaxTree(state).iterate({
    from: first.from,
    to: last.to,
    enter: (ref) => {
      if (ref.name !== 'ListItem') return;
      const mark = ref.node.getChild('ListMark');
      if (
        mark &&
        mark.from >= first.from &&
        mark.from <= last.to &&
        ref.node.getChild('Task')?.getChild('TaskMarker')
      ) {
        found.push(ref.node);
      }
    },
  });
  if (found.length > 0) return found;
  const item = around(state, from, 1).find(({ name }) => name === 'ListItem');
  return item?.getChild('Task')?.getChild('TaskMarker') ? [item] : [];
}

/** The text of the address of the link the selection is in, or null outside a link. */
function linkAt(state: EditorState): string | null {
  const link = atSelection(state).find(({ name }) => name === 'Link');
  if (!link) return null;
  const url = link.getChild('URL');
  return url ? state.sliceDoc(url.from, url.to) : '';
}

/** A time as the ledger writes it: UTC, to the minute. */
const ledgerTime = (date: Date) => `${date.toISOString().slice(0, 16)}Z`;

function personOf(author: Author): Person {
  const person: Person = { handle: author.handle, name: author.name };
  if (author.email !== undefined) person.email = author.email;
  if (author.agent !== undefined) person.agent = author.agent;
  if (author.for !== undefined) person.for = author.for;
  return person;
}

/**
 * Adds the formatting commands to an editor: Bold ⌘B, Italic ⌘I, Code ⌃`, Strikethrough ⌃⇧`,
 * Subscript ⌥⌘, Superscript ⌥⌘., Link… ⌘K and Clear Formatting ⌘\ in the Format menu, and in the
 * Paragraph menu Body ⇧⌘N, Headings
 * ⌘1 to ⌘6, Quote, lists, Check Item ⇧⌘U, Code Block, Table, Horizontal Rule, Indent ⌘] and
 * Outdent ⌘[. Returns a function that takes them out again.
 *
 * Register before the review interface, so that Add Comment is the last item of Format.
 */
/** The syntax a line of an item with no text is made of: quote markers, indentation, its marker
 * and box. */
const EMPTY_ITEM_LINE = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/;

/**
 * Where the caret goes in the new text of a replacement written as `insert` (its opener
 * `opener` characters long) for an item with no text on line `line`, the replacement starting on
 * line `first`: in the new text's line as many lines down from its start, which must be an item with
 * no text too, after its syntax. An offset in `insert`, counting a line break as one; null where
 * that line is no such item.
 */
function emptyItemIn(insert: string, opener: number, first: Line, line: Line): number | null {
  let lines = insert.slice(opener).split(/\r\n?|\n/);
  let at = opener;
  // An opener alone on its line: the new text starts on the line under it, after the blank line
  // a loose list's replacement keeps there too (the review of #2179).
  while (opener > 0 && lines.length > 1 && lines[0] === '') {
    lines = lines.slice(1);
    at += 1;
  }
  const down = line.number - first.number;
  // (The last line of the new text ends with the replacement's closer.)
  const target = lines[down]?.replace(/<!--\/[a-z0-9]+-->$/, '');
  if (target === undefined || !EMPTY_ITEM_LINE.test(target)) return null;
  for (let n = 0; n < down; n++) at += lines[n]!.length + 1;
  return at + target.length;
}

export function createFormatting(editor: Editor, options: FormattingOptions): () => void {
  const { view } = editor;
  /** How many notices have been shown, to know whether a refusal said something. */
  let noticed = 0;
  /**
   * Says why a command did nothing, which is all a notice of this plugin says but one (`NOT_WRAPPED`):
   * to the host that keeps its refusals (`options.refuse`, #1561), or else as the notice it was.
   */
  const notice = (message: string) => {
    noticed++;
    // A refusal: what a write tried and did not make is not told.
    drainAnchorNotices();
    if (options.refuse) options.refuse(message);
    else options.notice(message);
  };
  const removeTheme = editor.addExtension(linkTheme);

  /** The selection, or with none the word under the caret. Null when there is neither. */
  const target = (): Range | null => {
    const { from, to, empty, head } = view.state.selection.main;
    if (!empty) return { from, to };
    const word = view.state.wordAt(head);
    return word ? { from: word.from, to: word.to } : null;
  };

  /**
   * Puts changes into the document as one step to undo. With `final` they are what the format
   * library made, markers and all, and Track Changes must not take them for typing; otherwise they
   * count as typing, which Track Changes records as insertions or writes plainly.
   */
  const put = (
    changes: readonly TextChange[],
    userEvent: string,
    final: boolean,
    intent?: Unnamed,
  ): boolean => {
    if (changes.length === 0) return false;
    const before = view.state.doc;
    const tracked = view.state.field(trackingField);
    const caret = caretInReplacement(changes);
    view.dispatch({
      changes: changes.map(({ from, to, insert }) => ({ from, to, insert })),
      ...(caret === null ? {} : { selection: { anchor: caret } }),
      annotations: [
        isolateHistory.of('full'),
        ...(final ? [trackedEditAnnotation.of(true)] : []),
        ...(intent ? [recordedAs(intent)] : []),
      ],
      userEvent,
      scrollIntoView: true,
    });
    // Code that took another person's highlight or comment out to its edges says so (#2493).
    for (const said of drainAnchorNotices(view.state.doc.toString())) options.notice(said);
    // A tracked change made in Clean shows in the markup view, as typing does.
    if (tracked && view.state.doc !== before && view.state.field(viewModeField) === 'clean') {
      view.dispatch({ effects: setViewModeEffect.of(view.state.facet(markupViewFacet)) });
    }
    return view.state.doc !== before;
  };

  /**
   * Where the caret goes when a change replaces its whole line, as a format change written as the
   * replacement of its unit does (a list, a paragraph, format §3.12): in the same text in the new
   * text, past the line's syntax (a list item's bullet, a quote's `>`), where that text is there
   * once. Null elsewhere, where the caret maps as the change moves it. (Mapped, it would go to the
   * replacement's start, out of the block it was in: Body in a list put it at the heading above,
   * #2082.)
   */
  const caretInReplacement = (changes: readonly TextChange[]): number | null => {
    const { selection, doc } = view.state;
    const { head, empty } = selection.main;
    if (!empty) return null;
    const line = doc.lineAt(head);
    // (Another change may stand beside it: the ledger's entry, at the end of the file.)
    const change = changes.find(({ from, to }) => from <= line.from && to >= line.to);
    if (!change) {
      // Written in the line (with Track Changes off): an item with no text keeps the caret after
      // its new marker and box, where its words go, a bare marker's too (the review of #2179).
      if (!EMPTY_ITEM_LINE.test(line.text) || head !== line.to) return null;
      const set = ChangeSet.of(
        changes.map(({ from, to, insert }) => ({ from, to, insert })),
        doc.length,
      );
      const after = set.apply(doc);
      const at = set.mapPos(line.to, 1);
      const now = after.lineAt(at);
      return at === now.to && EMPTY_ITEM_LINE.test(now.text) ? at : null;
    }
    // (A bare marker, `-` with nothing after it, is an item's syntax too.)
    const syntax =
      /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])(?:[ \t]+(?:\[[ xX]\][ \t]+)?|$)|#{1,6}[ \t]+)?/.exec(
        line.text,
      )![0].length;
    const start = line.from + syntax;
    const text = doc.sliceString(start, line.to);
    // The new text follows the replacement's opener.
    const opener = /^<!--(?:sub|ins) [^]*?-->/.exec(change.insert)?.[0].length ?? 0;
    const moved = () =>
      ChangeSet.of(
        changes.map(({ from, to, insert }) => ({ from, to, insert })),
        doc.length,
      );
    if (text.trim() === '' && syntax > 0 && head >= start) {
      // An item with no text (#2106): its line, counted from the replacement's start, in the new
      // text, which is an item with no text too; the caret after its marker and box.
      const at = emptyItemIn(change.insert, opener, doc.lineAt(change.from), line);
      return at === null ? null : moved().mapPos(change.from, -1) + at;
    }
    if (head < start || text.trim() === '' || text.includes('<!--')) return null;
    // Up to its closer, whose id may hold the same letters as a short text.
    const id = /^<!--(?:sub|ins) ([a-z0-9]+)/.exec(change.insert)?.[1];
    const closer = id === undefined ? -1 : change.insert.lastIndexOf(`<!--/${id}-->`);
    const newText = closer < 0 ? change.insert : change.insert.slice(0, closer);
    const at = newText.indexOf(text, opener);
    if (at < 0 || newText.indexOf(text, at + 1) >= 0) return null;
    return moved().mapPos(change.from, -1) + at + (head - start);
  };

  /** Where ids come from: the editor's source when it has one (a session, a test), else the system's. */
  const sourceOf = () => {
    const { random } = view.state.facet(editSourceFacet);
    return random ? { random } : {};
  };

  /**
   * The pending changes in the quote at `pos` that a level change can't keep apart from it, and
   * whose, in the question's words: "Bo Chen's pending insertion in this quote can't be kept apart
   * from a tracked change of its level." Null where the quote holds none.
   */
  const heldInQuote = (pos: number): string | null => {
    const { state } = view;
    let quote: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
    while (quote && quote.name !== 'Blockquote') quote = quote.parent;
    if (!quote) return null;
    const parsed = state.field(parsedField);
    const said: string[] = [];
    for (const mark of parsed.marks) {
      const inside = mark.segments.some(
        ({ open, close }) => open.from >= quote.from && (close ?? open).to <= quote.to,
      );
      if (!inside) continue;
      const kind = MARK_NOUN[mark.kind] ?? 'change';
      const own = mark.entry.by === options.author.handle;
      const person = parsed.ledger.people.find(({ handle }) => handle === mark.entry.by);
      const words = own
        ? `your pending ${kind}`
        : `${person?.name ?? mark.entry.by}'s pending ${kind}`;
      if (!said.includes(words)) said.push(words);
    }
    if (said.length === 0) return null;
    const list =
      said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`;
    return `${list[0]!.toUpperCase()}${list.slice(1)} in this quote can't be kept apart from a tracked change of its level.`;
  };

  /**
   * A tracked format change that `error` refused, and that no unit holds: where the refusal is one
   * that Track Changes can't hold and the change can be made without tracking, the person is asked
   * whether to make it so ("Formatting beside pending changes can't be tracked. Make the edit
   * without tracking?"), and Make Edit makes it (#1601). False where it isn't asked, and the
   * refusal stands.
   */
  /** "Bo Chen's", "Bo Chen's and Cy Diaz's": whose `ids` are, by the ledger; empty where none is
   * known. */
  const ownersOfMarks = (ids: readonly string[] | undefined): string => {
    if (!ids?.length) return '';
    const read = parse(view.state.doc.toString());
    const names: string[] = [];
    for (const id of ids) {
      const by = read.ledger.marks[id]?.by;
      if (!by) continue;
      const name =
        by === 'unknown'
          ? 'an unknown author'
          : (read.ledger.people.find((person) => person.handle === by)?.name ?? by);
      if (!names.includes(name)) names.push(name);
    }
    const owners = names.map((name) => `${name}'s`);
    return owners.length > 2
      ? `${owners.slice(0, -1).join(', ')} and ${owners.at(-1)}`
      : owners.join(' and ');
  };

  const askedUntracked = (
    error: EditError,
    request: Pick<FormatRequest, 'ranges' | 'op' | 'compose'>,
    userEvent: string,
    detail?: string,
  ): boolean => {
    if (!view.state.field(trackingField)) return false;
    const { op } = request;
    const level = op.kind === 'quote' && (op.deeper === true || !op.on);
    let what = untrackedWhat(error.message);
    if (what === undefined) return false;
    // A quote's level names the pending changes it can't keep apart, and whose (#2423).
    const named = level
      ? heldInQuote(request.ranges[0]?.from ?? view.state.selection.main.from)
      : null;
    // A replacement that would hold another person's change: the question names whose, and that
    // it stays as it is (#2488).
    const whose = !named && error.message === TAKES_IN ? ownersOfMarks(error.marks) : '';
    if (whose) {
      const one = error.marks!.length === 1;
      what = `This change can't be tracked apart from ${whose} ${one ? 'pending change' : `${error.marks!.length} pending changes`} next to it.`;
      detail ??= one ? `${whose} change stays as it is.` : `${whose} changes stay as they are.`;
    }
    let made;
    try {
      made = writeFormat(view.state.doc.toString(), {
        ...request,
        tracking: false,
        author: personOf(options.author),
        time: ledgerTime(new Date()),
        dialect: view.state.facet(dialectFacet),
        ...sourceOf(),
      });
    } catch (untracked) {
      if (untracked instanceof EditError) return false;
      throw untracked;
    }
    if (made.changes.length === 0) return false;
    return askUntrackedEdit(view, {
      title: untrackedTitle(named ?? what),
      ...(detail ? { detail } : {}),
      changes: made.changes,
      userEvent,
      annotations: [
        isolateHistory.of('full'),
        trackedEditAnnotation.of(true),
        recordedAs(made.intent),
      ],
    });
  };

  /**
   * A format change that `error` refused with Track Changes off, where pending changes are in its
   * way (#2080, design §3.4): the smallest set of them whose acceptance lets it be written is
   * offered, in the keys' words with the format's name ("Making this edit accepts Bo Chen's 1
   * pending change in this paragraph. Make the text bold?"), and Make Edit accepts them and makes
   * it. False where no set does, and the refusal stands.
   */
  /** The accept-pending question's words, where the edit it makes is not tracked: said before
   * the question at its end. */
  const untrackedAfterAccepting = (title: string): string =>
    title.replace(/(?<=[.!?]) ?([^.!?]*\?)$/, " The edit won't be tracked. $1");

  const askedAccept = (
    request: Pick<FormatRequest, 'ranges' | 'op' | 'compose' | 'writer'>,
    userEvent: string,
    refusal?: EditError,
  ): boolean => {
    const { state } = view;
    const person = personOf(options.author);
    // With Track Changes on, only a block command that would take in the person's own changes
    // (TAKES_IN), where nothing can be made without tracking either, asks to accept them first, as
    // the block keys do (format §3.13, the review of #2170): then it is made tracked on the text
    // they leave, or, where no tracked write holds there, as Track Changes off makes it. Another
    // person's changes are never accepted for it (#2043).
    const tracking = state.field(trackingField);
    // Except an inline format whose replacement would take in another person's change that nothing
    // made without tracking keeps either (#2488): theirs is in its way, and they are asked whether
    // to accept it, as a key asks (`pendingInTheWay`, #1601).
    const theirs = tracking && !!refusal && pendingInTheWay(refusal);
    if (tracking && !theirs && (refusal?.message !== TAKES_IN || !person)) return false;
    const writeOn = (doc: string, ranges: readonly Range[], tracked: boolean) => {
      try {
        const made = writeFormat(doc, {
          ...request,
          ranges,
          tracking: tracked,
          author: person,
          time: ledgerTime(new Date()),
          dialect: view.state.facet(dialectFacet),
          ...sourceOf(),
        });
        return made.changes.length > 0 ? made : undefined;
      } catch (error) {
        if (error instanceof EditError) return undefined;
        throw error;
      }
    };
    const written = (doc: string, ranges: readonly Range[]) =>
      (tracking ? writeOn(doc, ranges, true) : undefined) ?? writeOn(doc, ranges, false);
    const only =
      tracking && !theirs ? (mark: MarkRange) => mark.entry.by === person.handle : undefined;
    for (const choice of acceptChoices(state, request.ranges, askOf(request.op), only)) {
      const ranges = request.ranges.map((range) => ({
        from: choice.changes.mapPos(range.from, 1),
        to: choice.changes.mapPos(range.to, -1),
      }));
      // A range inside text that accepting takes away has nowhere to go.
      if (ranges.some((range) => range.from > range.to)) continue;
      const accepted = choice.changes.apply(state.doc).toString();
      if (!written(accepted, ranges)) continue;
      // With Track Changes on, the question says so where Make Edit can only write it untracked
      // (#2186).
      const untracked = tracking && !writeOn(accepted, ranges, true);
      return askAccept(view, {
        title: untracked ? untrackedAfterAccepting(choice.words.title) : choice.words.title,
        make: (at) => {
          at.dispatch({
            changes: choice.changes,
            annotations: [isolateHistory.of('before'), trackedEditAnnotation.of(true)],
            userEvent,
          });
          // Written again on the text the acceptance left, with ids drawn now, and one step with it
          // to undo, as a key's is.
          const made = written(at.state.doc.toString(), ranges);
          if (!made) return;
          // The caret stays in its words, as any block command's does: not mapped to the
          // replacement's start, at the top of the list (the second look at #2179).
          const caret = at === view ? caretInReplacement(made.changes) : null;
          at.dispatch({
            changes: made.changes.map(({ from, to, insert }) => ({ from, to, insert })),
            ...(caret === null ? {} : { selection: { anchor: caret } }),
            annotations: [
              joinsNewestStep.of(true),
              trackedEditAnnotation.of(true),
              recordedAs(made.intent),
            ],
            userEvent,
            scrollIntoView: true,
          });
        },
      });
    }
    return false;
  };

  /** Changes the format of `range`: tracked, or written directly with Track Changes off. */
  const format = (
    range: Range,
    op: FormatOp,
    userEvent: string,
    explain: (error: EditError) => string = (error) => error.message,
  ): boolean => {
    const text = view.state.doc.toString();
    const person = personOf(options.author);
    try {
      // What the format library made is final, markers and all: Track Changes must not see it as
      // typing. The intent says what was asked, to derive it again.
      const { changes, intent } = writeFormat(text, {
        tracking: view.state.field(trackingField),
        ranges: [range],
        op,
        author: person,
        time: ledgerTime(new Date()),
        dialect: view.state.facet(dialectFacet),
        ...sourceOf(),
      });
      return put(changes, userEvent, true, intent);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      if (askedUntracked(error, { ranges: [range], op }, userEvent)) return true;
      if (askedAccept({ ranges: [range], op }, userEvent, error)) return true;
      notice(explain(error));
      return false;
    }
  };

  /** The marks of other people in `range`, pending changes, comments and highlights. */
  const othersIn = (range: Range): MarkRange[] =>
    view.state
      .field(parsedField)
      .marks.filter(
        (mark) =>
          mark.entry.by !== options.author.handle &&
          mark.segments.some(
            ({ open, close }) => open.from < range.to && (close?.to ?? open.to) > range.from,
          ),
      );

  /** Whose `marks` are (a person's name, "another person's" where the ledger names no one, or
   * "other people's") and what they are, for words. */
  const whoseMarks = (
    marks: readonly MarkRange[],
  ): [string, 'change' | 'comment' | 'highlight' | 'mark'] => {
    const people = [...new Set(marks.map((mark) => mark.entry.by))];
    const name =
      people.length === 1
        ? view.state.field(parsedField).ledger.people.find(({ handle }) => handle === people[0])
            ?.name
        : undefined;
    const whose =
      people.length > 1 ? "other people's" : name === undefined ? "another person's" : `${name}'s`;
    const kinds = new Set(
      marks.map((mark) =>
        mark.kind === 'cmt' ? 'comment' : mark.kind === 'hl' ? 'highlight' : 'change',
      ),
    );
    if (kinds.has('change')) return [whose, 'change'];
    return [whose, kinds.size === 1 ? [...kinds][0]! : 'mark'];
  };

  /** Why a format change can't be written at `range`, or undefined where it can: asked before a menu
   * offers it, so that an item is disabled with the reason, and no click is refused. It changes
   * nothing and tells no one: no notice, and ids from a source of its own, so that the ids the editor
   * draws are not spent. */
  const whyNot = (range: Range, op: FormatOp): string | undefined => {
    try {
      writeFormat(view.state.doc.toString(), {
        tracking: view.state.field(trackingField),
        ranges: [range],
        op,
        author: personOf(options.author),
        time: ledgerTime(new Date()),
        dialect: view.state.facet(dialectFacet),
        random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      });
      return undefined;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      return error.message;
    }
  };

  /** What the format says of a block type at the selection of `state`: its refusal, '' where it
   * would change nothing, or undefined where it makes it. Asked once a state and type (the menus ask
   * for every command at every change), on the blocks around the selection (`blockContext`), and
   * once a question: the same blocks, selection and type are asked once while the answer is kept.
   * One asked ahead of time (`askingAhead`: at a keystroke, for the host's menu bar or a toolbar
   * left open) that isn't known yet is `PENDING`, and is asked when the typing stops
   * (`settleBlockTypes`): the format's answer can take a second in a list with others' changes,
   * which no keystroke may pay for. */
  /** The block types asked ahead of time whose answers aren't known yet. */
  const unasked = new Map<string, [BlockType, boolean]>();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  /** The plugin was removed: nothing is asked any more. */
  let gone = false;
  const blockRefusals = new WeakMap<EditorState, Map<string, string | undefined>>();
  const contexts = new WeakMap<EditorState, ReturnType<typeof blockContext>>();
  const answers = new Map<string, string | undefined>();
  const blockRefusal = (
    state: EditorState,
    to: BlockType,
    tracking = state.field(trackingField),
  ): string | undefined => {
    let known = blockRefusals.get(state);
    if (!known) blockRefusals.set(state, (known = new Map<string, string | undefined>()));
    const key = `${to}${tracking === state.field(trackingField) ? '' : ' off'}`;
    if (known.has(key)) return known.get(key);
    if (!contexts.has(state)) contexts.set(state, blockContext(state));
    const context = contexts.get(state);
    if (!context) return UNKNOWN;
    const { text, range } = context;
    const author = personOf(options.author);
    const dialect = state.facet(dialectFacet);
    const question = JSON.stringify([to, range.from, range.to, tracking, dialect, author, text]);
    if (answers.has(question)) {
      const kept = answers.get(question);
      known.set(key, kept);
      return kept;
    }
    if (isAskingAhead()) {
      unasked.set(key, [to, tracking]);
      clearTimeout(settleTimer);
      if (!gone) settleTimer = setTimeout(settleBlockTypes, SETTLE_AFTER);
      return PENDING;
    }
    let said: string | undefined;
    try {
      const { changes } = writeFormat(text, {
        tracking,
        ranges: [range],
        op: { kind: 'block', to },
        author,
        time: ledgerTime(new Date()),
        dialect,
        random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      });
      // Nothing to change: the click would do nothing.
      if (changes.length === 0) said = '';
    } catch (error) {
      // A gray never throws: what the format can't be asked about is read as before.
      said = error instanceof EditError ? error.message : UNKNOWN;
    } finally {
      // The question writes nothing: the widenings it queued would be told with the next edit.
      drainWidenings();
      drainAnchorNotices();
    }
    answers.set(question, said);
    if (answers.size > ANSWERS_KEPT) answers.delete(answers.keys().next().value!);
    known.set(key, said);
    return said;
  };

  /**
   * Asks the format about the block types that were asked ahead of time, at the selection as it is
   * now, one type a task, and then says so (`commandsSettled`), at which the menus are asked again
   * and find the answers kept.
   */
  function settleBlockTypes(): void {
    settleTimer = undefined;
    if (gone) return;
    const [next] = unasked;
    if (next === undefined) return;
    unasked.delete(next[0]);
    blockRefusal(view.state, ...next[1]);
    if (unasked.size > 0) {
      settleTimer = setTimeout(settleBlockTypes, 0);
      return;
    }
    try {
      view.dispatch({ effects: commandsSettled.of(null) });
    } catch {
      // The view is gone.
    }
  }
  /** Each block type's reason as it was last given: what is shown while the format is asked. */
  const givenLast = new Map<string, string | undefined>();

  /** Inserts text as typing: an insertion with Track Changes on, plain text with it off. */
  const insert = (changes: readonly TextChange[]): boolean => put(changes, 'input.format', false);

  /** The write of a format change over several ranges, as one change (the changes of several ranges
   * are decided together, format §3.7); throws the format's refusal. */
  const writeRanges = (ranges: readonly Range[], op: FormatOp, keepTheirs = false) => {
    const tracked = view.state.field(trackingField);
    const text = view.state.doc.toString();
    const group = tracked && ranges.length > 1 ? newId(idsIn(text)) : undefined;
    // The formats of text are made at once: the format library reads the text once, and checks
    // each cell of a table against its own marks.
    return writeFormat(text, {
      tracking: tracked,
      ranges,
      op,
      compose: true,
      ...(keepTheirs ? { keepTheirs } : {}),
      writer: tracked && (op.kind === 'inline' || op.kind === 'clear') ? 'ranges' : 'tracked',
      ...(group === undefined ? {} : { group }),
      author: personOf(options.author),
      time: ledgerTime(new Date()),
      dialect: view.state.facet(dialectFacet),
      ...sourceOf(),
    });
  };

  /**
   * Makes `op` on each of `ranges` (in the document's order) as one change and one step to undo:
   * from the last to the first, each on the text the ones after it left, composed into one set.
   */
  const formatRanges = (
    ranges: readonly Range[],
    op: FormatOp,
    userEvent: string,
    explain: (error: EditError) => string = (error) => error.message,
    keepTheirs = false,
  ): boolean => {
    if (ranges.length === 0) return false;
    try {
      const { changes, intent } = writeRanges(ranges, op, keepTheirs);
      return put(changes, userEvent, true, intent);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      if (askedUntracked(error, { ranges, op, compose: true }, userEvent)) return true;
      if (askedAccept({ ranges, op, compose: true }, userEvent, error)) return true;
      notice(explain(error));
      return false;
    }
  };

  /**
   * Changes the format of the text of every selected cell, as one change and one step to undo.
   */
  const formatCells = (op: FormatOp, userEvent: string): boolean =>
    formatRanges(
      selectedCells(view.state)
        .filter((cell) => cell.textFrom < cell.textTo)
        .map((cell) => ({ from: cell.textFrom, to: cell.textTo })),
      op,
      userEvent,
    );

  const inline =
    (format_: InlineFormat): EditorCommand['run'] =>
    () => {
      if (rectOf(view.state)) {
        // Cells selected: on unless the text of every cell has the format already, as for a
        // paragraph selection; with no text in any of them there is nothing to format.
        const texts = selectedCells(view.state).filter((cell) => cell.textFrom < cell.textTo);
        if (texts.length === 0) {
          notice(`There is no text in the selected cells to make ${INLINE_WORD[format_]}.`);
          return false;
        }
        const on = !texts.every((cell) => wholeIn(view.state, cell, INLINE_NODE[format_]));
        return formatCells({ kind: 'inline', format: format_, on }, `format.${format_}`);
      }
      const picked = target();
      if (!picked) return false;
      let range = picked;
      if (inMarker(view.state, picked)) {
        const text = changeTextOf(view.state, picked);
        if (!text) {
          notice(MARKER_ONLY);
          return false;
        }
        range = text;
      }
      // On unless the text it takes has the format: where the selection is only a change's marker,
      // that is the change's text, read at its start as a selection of it would be.
      const nodes = range === picked ? atSelection(view.state) : around(view.state, range.from, 1);
      const on = !nodes.some(({ name }) => name === INLINE_NODE[format_]);
      const saidBefore = noticed;
      const done = format(range, { kind: 'inline', format: format_, on }, `format.${format_}`);
      // The parse says the format is on and the format's reader finds none to take off, as it can
      // pair a tag otherwise (it reads emphasis first): nothing happened, and says why.
      if (!done && !on && noticed === saidBefore && (format_ === 'sub' || format_ === 'sup')) {
        notice(TAGS_NOT_A_PAIR);
      }
      return done;
    };

  const block =
    (to: BlockType, id: string): EditorCommand['run'] =>
    () => {
      const { from, to: end, empty } = view.state.selection.main;
      // On an empty paragraph there is no block to change: the menu writes the block's syntax
      // there, as typing it does (#170). Body does nothing.
      if (empty && onEmptyLine()) {
        const syntax = EMPTY_SYNTAX[to];
        return syntax === undefined ? to === 'p' : putOnEmptyLine(syntax, syntax, syntax.length);
      }
      // On items with no text the type is read from their markers (`emptyItemsType`).
      const already = emptyItemsType(view.state);
      const toggledOff =
        to !== 'p' && (already === undefined ? activeBlocks(view.state).has(id) : already === to);
      const what = /^h[1-6]$/.test(to) ? 'a heading' : to === 'quote' ? 'a quote' : null;
      // A list item is taken out of its list to be a heading or a quote, where the format can write
      // it (#1601); where it can't, the old words say how to do it by hand.
      const inItem =
        what !== null &&
        !toggledOff &&
        atSelection(view.state).some(({ name }) => name === 'ListItem');
      // An item with no text can't change type, and the library's words are about another thing.
      const emptyItem = EMPTY_ITEM.test(view.state.doc.lineAt(from).text);
      // A list type is the type of the list's level: every item of it changes, the lists above it
      // and the sublists below it stay as they are (#2339).
      const found =
        !toggledOff && !emptyItem && (to === 'ul' || to === 'ol' || to === 'task')
          ? levelOf(view.state, from, end)
          : null;
      const level = found?.ranges ?? null;
      // A level of more than six items: the items that stand next to each other, with no lines of
      // their own under their text (a sublist, a paragraph), as one range over their texts, which
      // the format writes once, as one replacement, as it writes a selection over them. Item by
      // item, it checks every order of the marks it adds in one list, which it does for up to six
      // items, and each item is a write over the whole file (#2378's second review).
      // Whether the level's item `i` has no lines of its own under its text (a sublist, a paragraph).
      const alone = (i: number) => {
        const span = found!.spans[i]!;
        return !view.state.sliceDoc(span.from, span.to).trimEnd().includes('\n');
      };
      const runsOf = (ranges: readonly Range[]): Range[] => {
        if (!found || found.ranges.length <= 6) return [...ranges];
        const index = new Map(found.ranges.map((range, i) => [range.from, i]));
        const runs: Range[] = [];
        let last = -2;
        for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
          const i = index.get(range.from) ?? -2;
          const end = runs[runs.length - 1];
          if (end && i === last + 1 && alone(last) && alone(i)) end.to = range.to;
          else runs.push({ ...range });
          last = i;
        }
        return runs;
      };
      // Where the format can't write the whole level (an item whose lines under it a wider marker
      // would leave behind, a numbered sublist it reads as a block in the item), the item the caret
      // is in changes alone, as before (#2370).
      // Where the refusal is one the editor asks about (another person's change in the level that
      // a tracked write would take in), the whole level is asked about, and made without tracking
      // on Make Edit.
      // The level's write is made once: kept where it is made, its refusal read where it isn't.
      // Another person's mark in the level or the item that holds it, with Track Changes on.
      const theirs = found && view.state.field(trackingField) ? othersIn(found.region) : [];
      // An item the format can change beside their marks: none of their marks on its line but
      // comments or highlights inside its text, after its start (#2409); a mark of theirs in a
      // sublist under it is no part of its marker's change. The format is asked only of such
      // items, since each refusal it gives costs a whole check of the file (#2378's second review).
      const fits = (i: number) => {
        const span = found!.spans[i]!;
        const line = view.state.doc.lineAt(span.from);
        return othersIn({ from: line.from, to: line.to }).every(
          (mark) =>
            (mark.kind === 'cmt' || mark.kind === 'hl') &&
            mark.segments.every(({ open }) => open.from > found!.ranges[i]!.from),
        );
      };
      // Runs of items, one or more of them with lines under it: the format refuses to write a run
      // beside another range, whose line breaks the run's replacement takes (`BREAK_PENDING`),
      // after a whole check of the file, seconds in a large one; not asked of it (#2378's third
      // review). The item the caret is in changes alone, as where it refuses.
      const mixed = (runs: readonly Range[]) =>
        runs.length > 1 && runs.some((run) => run.from < run.to);
      let levelSays: string | undefined;
      if (level && theirs.length > 0 && !level.every((_, i) => fits(i))) levelSays = '';
      else if (level && mixed(runsOf(level))) levelSays = '';
      else if (level) {
        try {
          const { changes, intent } = writeRanges(runsOf(level), { kind: 'block', to }, true);
          return put(changes, 'format.block', true, intent);
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          levelSays = error.message;
        }
      }
      // Another person's mark in the level or the item that holds it, with Track Changes on: the
      // items whose lines hold no mark of theirs change with the caret's item, as one group, where
      // the format writes them so (#2378's review); the rest keep their type, and the person is
      // told whose mark they keep it for. Asked of the format a few times, never once an item: each
      // asking writes the whole file (#2378's second review). With the caret's item in their way,
      // it is asked about alone first, and nothing is written before the answer.
      if (found && level && levelSays !== undefined && theirs.length > 0) {
        const op = { kind: 'block', to } as const;
        const mine = level.reduce((at, range, i) => (range.from <= from ? i : at), 0);
        const clean = level.filter((_, i) => i !== mine && fits(i));
        // A write, made where the format makes it, or its refusal.
        const tried = (ranges: readonly Range[]): boolean | string => {
          const runs = runsOf(ranges);
          if (mixed(runs)) return '';
          try {
            const { changes, intent } = writeRanges(runs, op, true);
            return put(changes, 'format.block', true, intent);
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            return error.message;
          }
        };
        // Past six items the group is written as replacements of its runs, which reach the items
        // that hold their marks: not asked of the format (#2378's second review).
        const reaches = level.length > 6 && level.some((_, i) => !fits(i));
        // Where only comments or highlights of theirs are there, past six items it is the number of
        // items that keeps the rest: a replacement of their runs would take the comment in, which
        // the writes item by item, up to six, keep live. The notice says so (#2378's third review).
        const many =
          level.length > 6 && theirs.every((mark) => mark.kind === 'cmt' || mark.kind === 'hl');
        const told = (done: boolean, count: number) => {
          if (done && count < level.length && many) notice(ITEMS_MANY(...whoseMarks(theirs)));
          else if (done && count < level.length) notice(ITEMS_LEFT(...whoseMarks(theirs)));
          return done;
        };
        // The caret's item with every clean one, then the caret's item alone: one write each.
        const group = [level[mine]!, ...clean].sort((a, b) => a.from - b.from);
        if (group.length > 1 && group.length < level.length && fits(mine) && !reaches) {
          const done = tried(group);
          if (typeof done === 'boolean') return told(done, group.length);
        }
        const alone = tried([level[mine]!]);
        if (typeof alone === 'boolean') return told(alone, 1);
        const saysMine = alone;
        // The caret's item, which the tracked write can't hold beside their mark: asked about
        // alone, and made without tracking on Make Edit (#1601), where it can be made so (the fine
        // writer's "accept or reject" is that too, #2378's review); nothing else is written
        // before the answer, and the question says the other items keep their type.
        const caret = view.state.selection.main;
        const asked =
          untrackedWhat(saysMine) !== undefined
            ? saysMine
            : saysMine === IN_PARAGRAPH
              ? TAKES_IN
              : undefined;
        if (
          asked !== undefined &&
          askedUntracked(
            new EditError(asked, 'would-hide-marks'),
            { ranges: [{ from: caret.from, to: caret.to }], op },
            'format.block',
            ONLY_THIS_ITEM(...whoseMarks(theirs)),
          )
        ) {
          return true;
        }
        // Not to be asked: the items clean of their marks change, and the caret's item's words are
        // said; never written as a replacement that would take their mark in (#2409).
        const wrote = clean.length > 0 && tried(clean) === true;
        notice(saysMine);
        return wrote;
      }
      return format(
        { from, to: end },
        { kind: 'block', to: toggledOff ? 'p' : to },
        'format.block',
        emptyItem ? () => WRITE_ITEM : inItem ? () => NOT_IN_ITEM(what) : undefined,
      );
    };

  /**
   * Where `count` characters that a reader sees stand after `from` in the document: the markers of
   * tracked changes in between are not counted, so that a place in a block that was inserted as a
   * tracked change is the one its text asks for.
   */
  const afterVisible = (from: number, count: number): number => {
    const text = view.state.doc.toString();
    let at = from;
    for (let seen = 0; seen < count && at < text.length;) {
      if (text.startsWith('<!--', at)) {
        const end = text.indexOf('-->', at);
        at = end === -1 ? text.length : end + 3;
      } else {
        at++;
        seen++;
      }
    }
    return at;
  };

  /**
   * Whether the caret is on an empty line, as Return leaves one. A line of a list item's or a
   * quote's marker only isn't: the block would go in front of it.
   */
  const onEmptyLine = (): boolean => onEmptyLineAt(view.state);

  /**
   * Writes `text`, a block, on the caret's empty line, keeping a blank line between it and each
   * neighbor it would touch (the line above, if it has text, and the one below), then puts the
   * caret `caret` characters into the block, after `find` has located its start in the document.
   * One rule for every inserted block.
   */
  const putOnEmptyLine = (text: string, find: string, caret: number, selected = 0): boolean => {
    const { doc } = view.state;
    const line = doc.lineAt(view.state.selection.main.head);
    const above = line.number > 1 && doc.line(line.number - 1).text.trim() !== '';
    const below = line.number < doc.lines && doc.line(line.number + 1).text.trim() !== '';
    // With text below, the block goes in at the start of that line, with the blank line after it,
    // in front of the text: the line above already has the caret's empty line between. A tracked
    // insertion can't end with a single line break, and this is one block with its own.
    const at = below ? line.to + 1 : line.to;
    const done = insert([
      { from: at, to: at, insert: below ? `${text}\n\n` : `${above ? '\n' : ''}${text}` },
    ]);
    if (done) {
      const start = view.state.doc.toString().indexOf(find, line.from);
      if (start >= 0) {
        const anchor = afterVisible(start, caret);
        view.dispatch({
          selection: { anchor, head: afterVisible(anchor, selected) },
          annotations: Transaction.addToHistory.of(false),
        });
      }
    }
    return done;
  };

  /** The block of the document's top level that holds `pos`, or null. */
  const topBlockAt = (pos: number, side: -1 | 0 | 1 = 0): SyntaxNode | null =>
    around(view.state, pos, side).find((node) => node.parent?.type.isTop) ?? null;

  /**
   * Where a block inserted for the caret goes (#555): in an empty paragraph, in its place; with the
   * caret at the very start of a block, above it; anywhere else below the block the caret is in, so
   * that no sentence is split. `at` is the place to go by (the caret by default; a selection that
   * can't be wrapped goes by its end). With `placed` the caret is put `caret` characters into the
   * block, `selected` of them selected; the default is where the block has text to select.
   */
  const insertBlock = (
    text: string,
    find: string,
    caret: number,
    selected = 0,
    placed = selected > 0,
    at = view.state.selection.main.head,
  ): boolean => {
    const { doc } = view.state;
    if (view.state.selection.main.empty && onEmptyLine()) {
      return putOnEmptyLine(text, find, caret, selected);
    }
    const line = doc.lineAt(at);
    const { empty: caretOnly, to: selectionEnd } = view.state.selection.main;
    const top = topBlockAt(at, 0) ?? topBlockAt(at, !caretOnly && at === selectionEnd ? -1 : 1);
    let above =
      top !== null &&
      doc.lineAt(top.from).number === line.number &&
      AT_BLOCK_START.test(doc.sliceString(line.from, at));
    // Above a block that is no paragraph, a tracked insertion can't end with its line breaks (they
    // would take the start of the block that follows): it goes at the end of the block before
    // instead, which reads the same, and below this one where there is none.
    let before: SyntaxNode | null = null;
    if (above && top && view.state.field(trackingField) && top.name !== 'Paragraph') {
      before = top.prevSibling;
      if (!before) above = false;
    }
    const place = before
      ? before.to
      : above && top
        ? top.from
        : top
          ? Math.max(top.to, line.to)
          : line.to;
    const done = insert([
      { from: place, to: place, insert: above && !before ? `${text}\n\n` : `\n\n${text}` },
    ]);
    if (done && placed) {
      const start = view.state.doc.toString().indexOf(find, place);
      if (start >= 0) {
        const anchor = afterVisible(start, caret);
        // Not a step of its own: one Undo takes the whole block away.
        view.dispatch({
          selection: { anchor, head: afterVisible(anchor, selected) },
          annotations: Transaction.addToHistory.of(false),
        });
      }
    }
    return done;
  };

  /**
   * The top-level blocks a selection touches, as one range from the start of the first to the end of
   * the last, for Quote, Callout and Code Block to wrap. Null for a caret, and for a selection that
   * holds a table or an image, or the markers of changes: those insert the block below instead,
   * which is no refusal (#555).
   */
  const wrapRange = (): Range | null => wrapRangeIn(view.state);

  /** Quote or Callout: wraps the selected blocks, or inserts an empty one by the placement rule. */
  const wrapped = (head: string): boolean => {
    const range = wrapRange();
    if (!range) return false;
    const text = view.state.doc.sliceString(range.from, range.to);
    const lines = text.split('\n').map((line) => (line.trim() === '' ? '>' : `> ${line}`));
    return insert([
      { from: range.from, to: range.to, insert: [...(head ? [head] : []), ...lines].join('\n') },
    ]);
  };

  /**
   * Quote (#1882): puts the blocks of the selection in a quote, or, where one quote holds the
   * selection, takes that quote off them (format §2.6, "Quote levels"). The blocks stay what they
   * are: a heading a heading, a list a list. On an empty paragraph it writes the quote's `> `
   * there, as typing it does (#170); with Track Changes on, `> Text` with its text selected, as
   * Insert Quote did, since a tracked insertion can't end in a bare `> ` (review of #1958).
   */
  const quoteLevel = (): boolean => {
    const { from, to, empty } = view.state.selection.main;
    if (empty && onEmptyLine()) {
      return view.state.field(trackingField)
        ? putOnEmptyLine(QUOTE, '> ', 2, QUOTE_BODY.length)
        : putOnEmptyLine('> ', '> ', 2);
    }
    const on = !activeBlocks(view.state).has('block.quote');
    return format({ from, to }, { kind: 'quote', on }, 'format.block');
  };

  /**
   * Tab and Shift-Tab, Indent and Outdent in a quote (#2388): the quote one level deeper, or its
   * innermost level taken off, as Quote takes it (format §2.6, "Quote levels"). False where they are
   * a list's or nothing's (`quoteTabAt`), so that the key goes on; Indent and Outdent (`menu`) take
   * a whole list in a quote too. At six levels, and on an alert's type line, Tab keeps the key and
   * says why it does nothing (#2423). With Track Changes off, a selection writes what a caret in its
   * blocks writes: a change of level never asks there (#2423).
   */
  const quoteTab = (outdent: boolean, menu = false): boolean => {
    // Plain is the file's own text (#2356): there Tab is the text's, never a quote's level.
    if (inPlain(view.state)) return false;
    const level = quoteTabAt(view.state, outdent, menu);
    if (level === null) return false;
    // The key does nothing there, and says why, in Indent's gray words (#2423).
    if (level === 'deepest') {
      options.notice(QUOTE_DEEPEST);
      return true;
    }
    if (level === 'alert-type') {
      options.notice(QUOTE_ALERT_TYPE);
      return true;
    }
    const { from, to } = view.state.selection.main;
    const op = outdent
      ? ({ kind: 'quote', on: false } as const)
      : ({ kind: 'quote', on: true, deeper: true } as const);
    format({ from, to }, op, 'format.indent');
    return true;
  };
  // Before the core's Tab, which does nothing in a quote (`tabKey` in its block keys).
  const removeQuoteTab = editor.addExtension(
    Prec.highest(
      keymap.of([
        { key: 'Tab', run: () => quoteTab(false) },
        { key: 'Shift-Tab', run: () => quoteTab(true) },
      ]),
    ),
  );

  /** How many quotes hold the block at the selection's start: the Quote item's level. */
  const quoteDepth = (state: EditorState): number => {
    let depth = 0;
    for (
      let node: SyntaxNode | null = syntaxTree(state).resolveInner(state.selection.main.from, 1);
      node;
      node = node.parent
    ) {
      if (node.name === 'Blockquote') depth++;
    }
    return depth;
  };

  const calloutBlock = (): boolean => {
    if (view.state.selection.main.empty || wrapRange() === null) {
      return insertBlock(
        ALERT,
        '> [!NOTE]',
        ALERT.length - ALERT_BODY.length,
        ALERT_BODY.length,
        true,
        insertAt(true),
      );
    }
    return wrapped('> [!NOTE]');
  };

  /** Where a block that can't wrap the selection goes by: the caret, or the selection's end. */
  const insertAt = (unwrapped = false): number => {
    const { head, from, to, empty } = view.state.selection.main;
    if (empty) return head;
    // The selection is of text that can't be wrapped: say where the block went instead.
    if (unwrapped) {
      noticed++;
      options.notice(NOT_WRAPPED);
    }
    // A selection that ends at the start of a line ends in the block before it.
    return to > from && to === view.state.doc.lineAt(to).from ? to - 1 : to;
  };

  /**
   * Collapsible Section (#688): `<details>` with a `<summary>` and the blocks inside. Over a
   * selection of blocks it goes around them (two insertions: the blocks are not rewritten); at the
   * caret it is a new section after the block, as Table is. It opens, with the summary's text
   * selected, because a section just made is one to write in (nothing is remembered).
   */
  const SUMMARY = 'Summary';
  const collapsibleSection = (): boolean => {
    const { doc } = view.state;
    const { from, to, empty } = view.state.selection.main;
    const head = `<details>\n<summary>${SUMMARY}</summary>\n\n`;
    const open = (at: number) => {
      const anchor = view.state.doc.toString().indexOf(`<summary>${SUMMARY}`, at);
      if (anchor < 0) return;
      const opener = view.state.doc.line(view.state.doc.lineAt(anchor).number - 1).from;
      const start = anchor + '<summary>'.length;
      view.dispatch({
        selection: { anchor: start, head: start + SUMMARY.length },
        effects: setFold.of({ from: opener, open: true }),
      });
    };
    if (empty) {
      const done = insertBlock(`${head}Text\n\n</details>`, '<details>', 0);
      if (done) open(Math.max(0, from - 1));
      return done;
    }
    // The blocks the selection touches, whole: from the start of the first to the end of the last.
    const first = doc.lineAt(from);
    let last = doc.lineAt(to);
    if (to === last.from && last.number > first.number) last = doc.line(last.number - 1);
    let start = first.from;
    let end = last.to;
    const tree = syntaxTree(view.state);
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
      if (node.to < start || node.from > end) continue;
      start = Math.min(start, node.from);
      end = Math.max(end, node.to);
    }
    const done = insert([
      { from: start, to: start, insert: head },
      { from: end, to: end, insert: '\n\n</details>' },
    ]);
    if (done) open(Math.max(0, start - 1));
    return done;
  };

  const codeBlock = (): boolean => {
    // A caret in text inserts an empty code block by the placement rule (#555), and so does a
    // selection that holds a table or an image, which can't be wrapped; a selection of text is
    // wrapped. A caret in a list item or a quote has its block's end to go below, so the command
    // is grayed for wrapping only (`codeBlockPlan`): the registry says the reason of a grayed
    // command, and never runs it.
    const plan = codeBlockPlan(view.state);
    if ('reason' in plan) return false;
    const nodes = atSelection(view.state);
    const { doc } = view.state;
    const { from, to, empty } = view.state.selection.main;
    const inserting = plan.kind === 'insert';
    const itemRange = plan.kind === 'items' ? plan.range : null;
    if (inserting) {
      return insertBlock('```\n\n```', '```\n', 4, 0, true, insertAt(!empty));
    }
    let first = doc.lineAt(from);
    let last = doc.lineAt(to);
    // A selection that ends at the start of a line doesn't take that line.
    if (!empty && to === last.from && last.number > first.number) last = doc.line(last.number - 1);
    if (itemRange) {
      first = doc.lineAt(itemRange.from);
      last = doc.lineAt(itemRange.to);
    }
    if (empty) {
      // The paragraph the caret is in.
      const paragraph = nodes.find(({ name }) => name === 'Paragraph');
      if (paragraph) {
        first = doc.lineAt(paragraph.from);
        last = doc.lineAt(paragraph.to);
      }
    }
    // A tracked change keeps a heading's `#`s in front of the text it changes (format §3.4), and a
    // fence after them would be no fence.
    const lines = doc.sliceString(first.from, last.to).split('\n');
    if (
      view.state.field(trackingField) &&
      lines.some((line) => /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line))
    ) {
      notice(NO_TRACKED_HEADING_CODE);
      return false;
    }
    if (first.number === last.number) {
      if (first.text.trim() === '') return putOnEmptyLine('```\n\n```', '```\n', 4);
      // An empty list item or quote line: its marker stays outside the fence. A quote's fence
      // goes after the marker, on its line; an item's on the lines below, indented to its text.
      const marker = EMPTY_MARKER.exec(first.text);
      const lead = marker?.[1] ?? '';
      if (marker && /[>*+\-\d]/.test(lead)) {
        const quote = lead.includes('>');
        const inside = lead.replace(/[^>\s]/g, ' ') + (quote && !/\s$/.test(lead) ? ' ' : '');
        const start = first.to;
        const done = insert([
          {
            from: start,
            to: start,
            insert: quote
              ? `${first.text.endsWith(' ') ? '' : ' '}\`\`\`\n${inside}\n${inside}\`\`\``
              : `\n${inside}\`\`\`\n${inside}\n${inside}\`\`\``,
          },
        ]);
        if (done) {
          const open = view.state.doc.toString().indexOf('```\n', first.from);
          if (open >= 0) view.dispatch({ selection: { anchor: open + 4 + inside.length } });
        }
        return done;
      }
    }
    const text = doc.sliceString(first.from, last.to);
    // The markers of changes in the lines would be copied into the code as text.
    if (text.includes('<!--')) {
      notice(MARKS_IN_CODE);
      return false;
    }
    // The fence is longer than any run of backticks inside it. It goes in as one edit: each fence
    // by itself leaves a code block open, which no file may have, so each is refused alone.
    const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return insert([{ from: first.from, to: last.to, insert: `${fence}\n${text}\n${fence}` }]);
  };

  const openLink = (): boolean => {
    const range = target();
    if (!range) return false;
    const url = linkAt(view.state) ?? '';
    openLinkPopover(view, {
      at: range.to,
      url,
      apply: (next) => void format(range, { kind: 'link', url: next }, 'format.link'),
    });
    return true;
  };

  // A new table's header cells are empty (GitHub's tables allow it): the table draws a faint
  // placeholder in them that the file doesn't hold (the theme's `.rl-th .rl-tc-fill`), and the caret
  // starts in the first.
  const TABLE = '|  |  |\n| --- | --- |\n|  |  |';

  const command = (
    menu: 'format' | 'paragraph' | 'insert',
    group: string,
    fields: Omit<EditorCommand, 'menu' | 'group'>,
  ): EditorCommand => ({
    menu,
    group,
    ...fields,
    // Run past its gray (a caller that doesn't ask the registry), a block command in a cell still
    // writes nothing: Code Block and Alert would put their block below the table (#1601). Quote
    // puts the table in a quote, or takes the quote off it: a table is one of the blocks it takes.
    run: (...args) => {
      if (
        menu !== 'format' &&
        selectionInTable(view.state) &&
        !(WRAPS.has(fields.id) && reachesOut(view.state)) &&
        fields.id !== 'block.quote'
      ) {
        notice(NOT_IN_CELL_HINT);
        return false;
      }
      return fields.run(...args);
    },
    disabledReason: (state: EditorState) => {
      // A table's cell holds inline text: the Paragraph menu's block commands are not for it.
      if (
        menu !== 'format' &&
        selectionInTable(state) &&
        !(WRAPS.has(fields.id) && reachesOut(state)) &&
        fields.id !== 'block.quote'
      ) {
        return NOT_IN_CELL_HINT;
      }
      return fields.disabledReason?.(state);
    },
  });

  const inlineCommand = (
    id: string,
    title: string,
    shortcut: string,
    format_: InlineFormat,
  ): EditorCommand =>
    command('format', 'text', {
      id,
      title,
      shortcut,
      run: inline(format_),
      disabledReason: format_ === 'code' ? codeReason : inlineReason,
      isActive: (state) => atSelection(state).some(({ name }) => name === INLINE_NODE[format_]),
    });

  const blockCommand = (
    id: string,
    title: string,
    shortcut: string | undefined,
    to: BlockType,
    group: string,
  ): EditorCommand =>
    command('paragraph', group, {
      id,
      title,
      ...(shortcut ? { shortcut } : {}),
      structure: ['heading', 'quote', 'list'],
      twinAs: (twin) => (twin.kind === 'heading' ? headingAs(twin.markdown, to) : null),
      run: block(to, id),
      disabledReason: (state) => {
        const reason = blockReason(state, to, id, blockRefusal);
        if (reason !== PENDING) {
          givenLast.set(id, reason);
          return reason;
        }
        // Asked ahead of time, while the format is asked: the reason given last, until it answers.
        return givenLast.has(id) ? givenLast.get(id) : containerReason(state, to);
      },
      isActive: (state) => activeBlocks(state).has(id),
    });

  /** Who else has a pending change to the box on the line at `pos`: their name, or null. */
  const otherBoxChange = (pos: number): string | null => {
    const { state } = view;
    const line = state.doc.lineAt(pos);
    const parsed = state.field(parsedField);
    for (const mark of parsed.marks) {
      if (mark.kind !== 'fmt' || mark.entry.by === options.author.handle) continue;
      const here = mark.segments.some(
        ({ open }) =>
          open.from >= line.from &&
          open.to <= line.to &&
          boxChange(state.sliceDoc(open.from, open.to)) !== null,
      );
      if (!here) continue;
      const person = parsed.ledger.people.find(({ handle }) => handle === mark.entry.by);
      return person?.name ?? mark.entry.by;
    }
    return null;
  };

  /** Words for why a box can't change, in place of the format library's about blocks. */
  const boxRefusal = (pos: number) => (error: EditError) => {
    const line = view.state.doc.lineAt(pos);
    const rest = line.text.slice(line.text.search(/\[[ xX]\]/) + 3);
    // What the library says about changes pending in the paragraph is accurate for a box too.
    if (/^Accept or reject/.test(error.message)) return error.message;
    const many = /^There are (\d+) pending changes in this (\w+), too many/.exec(error.message);
    const again = error.message.endsWith('would be read again.')
      ? ' The lines below would be read again.'
      : '';
    if (many) {
      return `This box can't be changed while ${many[1]} changes in its ${many[2]} are pending. Accept or reject some of them first.${again}`;
    }
    if (/<!--/.test(rest)) return CHANGE_IN_WAY;
    return rest.trim() === '' ? WRITE_ITEM : BOX_STUCK;
  };

  /** Checks or unchecks the box of the task item at `pos`, if there still is one. */
  const clickBox = (pos: number, checked: boolean) => {
    const item = taskItemAt(view.state, pos);
    if (!item) return;
    const name = otherBoxChange(pos);
    if (name !== null) {
      notice(`Accept or reject ${name}'s change to this box first.`);
      return;
    }
    format({ from: pos, to: pos }, { kind: 'check', checked }, 'format.check', boxRefusal(pos));
  };

  /**
   * Paragraph › Check Item: checks the task items of the selection, or unchecks them when all of
   * them are checked already, as one change (tracked as a click on each box is) and one step to
   * undo. An item with no text has no box to change.
   */
  const checkItems = (): boolean => {
    const { state } = view;
    const { from, to } = state.selection.main;
    const items = taskItemsIn(state, from, to);
    const boxes = items.map((item) => {
      const mark = item.getChild('ListMark');
      const marker = item.getChild('Task')?.getChild('TaskMarker');
      const line = state.doc.lineAt(mark?.from ?? item.from);
      const rest = line.text.slice((marker?.to ?? item.from) - line.from);
      return {
        pos: mark?.from ?? item.from,
        lineTo: line.to,
        checked: /\[[xX]\]/.test(marker ? state.sliceDoc(marker.from, marker.to) : ''),
        written: rest.replace(/<!--[^]*?-->/g, '').trim() !== '',
      };
    });
    if (boxes.length === 0) {
      notice(NO_BOX);
      return false;
    }
    const written = boxes.filter((box) => box.written);
    const [first] = written;
    if (!first) {
      notice(WRITE_ITEM);
      return false;
    }
    for (const box of written) {
      const name = otherBoxChange(box.pos);
      if (name !== null) {
        notice(`Accept or reject ${name}'s change to this box first.`);
        return false;
      }
    }
    const checked = !written.every((box) => box.checked);
    // The items with text in each stretch with no empty item in it: an empty item is not a box to
    // change, and a range over it would be refused. One item is the point a click is at; several
    // are a range from the first box to the end of the last item's first line. All of them are
    // one change.
    const runs: Range[] = [];
    let run: (typeof boxes)[number][] = [];
    const close = () => {
      // A change takes up to six items at a time (format §2.6): longer stretches go by sixes, the
      // last first, as one change still.
      const parts: Range[] = [];
      for (let end = run.length; end > 0; end -= CHECK_AT_A_TIME) {
        const part = run.slice(Math.max(0, end - CHECK_AT_A_TIME), end);
        const [head] = part;
        const tail = part.at(-1);
        if (head && tail) {
          parts.unshift({ from: head.pos, to: part.length === 1 ? head.pos : tail.lineTo });
        }
      }
      runs.push(...parts);
      run = [];
    };
    for (const box of boxes) {
      if (box.written) run.push(box);
      else close();
    }
    close();
    let refused = false;
    const explain = boxRefusal(first.pos);
    const done = formatRanges(runs, { kind: 'check', checked }, 'format.check', (error) => {
      refused = true;
      return explain(error);
    });
    if (!done && !refused) notice(NOT_CHECKED);
    return done;
  };

  /** A click on a task box asks for it to be checked or unchecked; this makes the change. */
  function listenForBoxes(): () => void {
    return editor.addExtension(
      EditorView.updateListener.of(({ transactions, docChanged }) => {
        // A link popover is for the text it was opened on.
        if (docChanged) closeLinkPopover(view);
        for (const tr of transactions) {
          for (const effect of tr.effects) {
            if (!effect.is(checkBoxEffect)) continue;
            const { pos, checked } = effect.value;
            // The position is the transaction's; what is there now is checked before anything.
            if (!Number.isInteger(pos) || pos < 0 || pos > tr.startState.doc.length) continue;
            clickBox(tr.changes.mapPos(pos, 1), checked);
          }
        }
      }),
    );
  }

  /**
   * The menu in an alert's title asks for the types (`calloutMenuEffect`): the menu hangs from the
   * button, and choosing a type is a block format change of the alert, tracked or plain.
   */
  function listenForCalloutMenu(): () => void {
    const ask = ({ pos, type, anchor, quarto }: CalloutMenuRequest) => {
      const { doc } = view.state;
      // The place is the alert's, if it still is: the text may have changed since the press.
      if (!Number.isInteger(pos) || pos < 0 || pos > doc.length) return;
      if (quarto) {
        // A Quarto callout: its five types, and its title. The place is still its opening fence.
        if (!/^:{3,}[ \t]*(?:\{|callout-)/.test(doc.lineAt(pos).text)) return;
        const here = { from: pos, to: pos };
        openCalloutMenu(view, {
          anchor,
          types: QUARTO_CALLOUTS.map((each) => {
            const reason =
              each === type ? undefined : whyNot(here, { kind: 'callout', type: each });
            return { type: each, name: calloutName(each), ...(reason ? { disabled: reason } : {}) };
          }),
          current: type,
          choose: (to) => void format(here, { kind: 'callout', type: to }, 'format.callout'),
          title: {
            current: quarto.title,
            ...(() => {
              // Asked with a title other than the one it has, which would be no change at all.
              const set = whyNot(here, {
                kind: 'callout-title',
                title: quarto.title === null ? 'x' : `${quarto.title}\u200b`,
              });
              const clear =
                quarto.title === null
                  ? undefined
                  : whyNot(here, { kind: 'callout-title', title: null });
              return {
                check: (typed: string | null) =>
                  whyNot(here, { kind: 'callout-title', title: typed }),
                ...(set ? { disabled: set } : {}),
                ...(clear ? { clearDisabled: clear } : {}),
              };
            })(),
            set: (title) =>
              void format(here, { kind: 'callout-title', title }, 'format.callout-title'),
          },
        });
        return;
      }
      if (!/^>[ \t]?\[![A-Za-z]/.test(doc.lineAt(pos).text)) return;
      // GitHub's types, and any other that a file has already: it is the file's to offer.
      const others: string[] = [];
      // An alert is a quote at the left edge, which the editor reads as it draws it: a type in code,
      // or in a later line of a quote, is no alert's.
      ensureSyntaxTree(view.state, doc.length, 100)?.iterate({
        enter: (node) => {
          if (node.name !== 'Blockquote')
            return node.name !== 'FencedCode' && node.name !== 'CodeBlock';
          const found = calloutOf(view.state, node.node);
          if (found && !GITHUB_TYPES.includes(found.type) && !others.includes(found.type)) {
            others.push(found.type);
          }
          return false;
        },
      });
      openCalloutMenu(view, {
        anchor,
        types: [...GITHUB_TYPES, ...others].map((each) => ({
          type: each,
          name: calloutName(each),
        })),
        current: type,
        choose: (to) =>
          void format({ from: pos, to: pos }, { kind: 'callout', type: to }, 'format.callout'),
      });
    };
    return editor.addExtension([
      calloutMenuTheme,
      EditorView.updateListener.of(({ transactions, docChanged }) => {
        // A menu is for the text it was opened on.
        if (docChanged) closeCalloutMenu(view);
        for (const tr of transactions) {
          for (const effect of tr.effects) if (effect.is(calloutMenuEffect)) ask(effect.value);
        }
      }),
    ]);
  }

  const commands: EditorCommand[] = [
    inlineCommand('format.bold', 'Bold', 'Mod-b', 'bold'),
    inlineCommand('format.italic', 'Italic', 'Mod-i', 'italic'),
    inlineCommand('format.code', 'Code', 'Ctrl-`', 'code'),
    inlineCommand('format.strike', 'Strikethrough', 'Ctrl-Shift-`', 'strike'),
    // Word's keys for these, ⌘= and ⇧⌘=, are View's Zoom In. Google Docs' ⌘, and ⌘. are Preferences and
    // Cancel on the Mac, so these take ⌥ too.
    inlineCommand('format.sub', 'Subscript', 'Mod-Alt-,', 'sub'),
    inlineCommand('format.sup', 'Superscript', 'Mod-Alt-.', 'sup'),
    // In Insert, where the palette has it (#2358); still a format command, so it works in a cell.
    {
      ...command('format', 'link', {
        id: 'format.link',
        title: 'Link…',
        shortcut: 'Mod-k',
        // Cells selected have no one range to link.
        disabledReason: (state) =>
          rectOf(state)
            ? 'Cells selected have no one range to link. Select text in one cell.'
            : undefined,
        run: openLink,
        isActive: (state) => linkAt(state) !== null,
      }),
      menu: 'insert',
      group: 'insert',
    },
    command('format', 'clear', {
      id: 'format.clear',
      title: 'Clear Formatting',
      shortcut: 'Mod-\\',
      run: () => {
        if (rectOf(view.state)) return formatCells({ kind: 'clear' }, 'format.clear');
        const range = target();
        return !!range && format(range, { kind: 'clear' }, 'format.clear');
      },
    }),

    blockCommand('block.body', 'Body', 'Mod-Shift-n', 'p', 'type'),
    ...([1, 2, 3, 4, 5, 6] as const).map((level) =>
      blockCommand(`block.h${level}`, `Heading ${level}`, `Mod-${level}`, `h${level}`, 'type'),
    ),
    // One command for a quote (#1882), in the Paragraph menu, the toolbar and its search: checked
    // where a quote holds the selection, which it then takes off its blocks.
    command('paragraph', 'type', {
      id: 'block.quote',
      // From the second level on, the level the selection is at (#2388).
      title: (state) => {
        const depth = quoteDepth(state);
        return depth >= 2 ? `Quote (Level ${depth})` : 'Quote';
      },
      shortcut: 'Mod-Alt-q',
      structure: ['heading', 'quote', 'list'],
      run: quoteLevel,
      isActive: (state) => activeBlocks(state).has('block.quote'),
    }),
    blockCommand('block.ul', 'Bulleted List', 'Mod-Alt-u', 'ul', 'list'),
    blockCommand('block.ol', 'Numbered List', 'Mod-Alt-o', 'ol', 'list'),
    blockCommand('block.task', 'Checklist', 'Mod-Alt-x', 'task', 'list'),
    command('paragraph', 'list', {
      id: 'block.check',
      title: 'Check Item',
      shortcut: 'Mod-Shift-u',
      // Without a task item there is nothing to check: the item is disabled, not a notice.
      disabledReason: (state) => {
        const { from, to } = state.selection.main;
        return taskItemsIn(state, from, to).length > 0 ? undefined : NO_BOX;
      },
      run: checkItems,
    }),
    command('insert', 'insert', {
      id: 'block.code',
      title: 'Code Block',
      shortcut: 'Mod-Alt-c',
      run: codeBlock,
      // Grayed in code, and where it would wrap text in a list or a quote, with the reason (#1601).
      disabledReason: (state) => {
        const plan = codeBlockPlan(state);
        return 'reason' in plan ? plan.reason : undefined;
      },
      isActive: (state) => activeBlocks(state).has('block.code'),
    }),
    command('insert', 'insert', {
      id: 'block.table',
      title: 'Table',
      shortcut: 'Mod-Alt-t',
      // The caret is in the first header cell, which is empty: typing names the column.
      run: () => insertBlock(TABLE, '|  |  |', 2, 0, true),
    }),
    command('insert', 'insert', {
      id: 'block.details',
      title: 'Collapsible Section',
      run: collapsibleSection,
    }),
    command('insert', 'insert', {
      id: 'block.alert',
      title: 'Callout',
      // A new alert by the placement rule (#555), with its body's text selected, where the type is
      // changed from the menu in its title; selected blocks are wrapped in one instead.
      run: calloutBlock,
    }),
    command('insert', 'insert', {
      id: 'block.rule',
      title: 'Horizontal Rule',
      run: () => insertBlock('---', '---', 3),
    }),
    command('paragraph', 'indent', {
      id: 'block.indent',
      title: 'Indent',
      shortcut: 'Mod-]',
      structure: ['list'],
      // In a quote, the quote one level deeper (#2388), as Tab.
      disabledReason: (state) => {
        const level = quoteTabAt(state, false, true);
        if (level === 'deepest') return QUOTE_DEEPEST;
        if (level === 'alert-type') return QUOTE_ALERT_TYPE;
        return level ? undefined : indentReason(state, false);
      },
      run: () => {
        if (quoteTab(false, true)) return true;
        if (indentItems(view, false)) return true;
        const { from, to } = view.state.selection.main;
        return format({ from, to }, { kind: 'indent', by: 1 }, 'format.indent');
      },
    }),
    command('paragraph', 'indent', {
      id: 'block.outdent',
      title: 'Outdent',
      shortcut: 'Mod-[',
      structure: ['list'],
      // In a quote, its innermost level taken off (#2388), as Shift-Tab.
      disabledReason: (state) =>
        quoteTabAt(state, true, true) ? undefined : indentReason(state, true),
      run: () => {
        if (quoteTab(true, true)) return true;
        if (indentItems(view, true)) return true;
        const { from, to } = view.state.selection.main;
        return format({ from, to }, { kind: 'indent', by: -1 }, 'format.indent');
      },
    }),
  ];

  const removeCommands = editor.commands.register(commands);
  const removeBoxes = listenForBoxes();
  const removeCalloutMenu = listenForCalloutMenu();
  return () => {
    gone = true;
    clearTimeout(settleTimer);
    closeLinkPopover(view);
    closeCalloutMenu(view);
    removeCommands();
    removeQuoteTab();
    removeBoxes();
    removeCalloutMenu();
    removeTheme();
  };
}

export const plugin: Plugin = {
  manifest: {
    id: 'redlines.formatting',
    name: 'Formatting',
    version: '0.0.0',
    needs: ['document:read', 'document:edit'],
    contributes: {
      commands: [
        { id: 'format.bold', title: 'Bold', shortcut: 'Mod-b' },
        { id: 'format.italic', title: 'Italic', shortcut: 'Mod-i' },
        { id: 'format.code', title: 'Code', shortcut: 'Ctrl-`' },
        { id: 'format.strike', title: 'Strikethrough', shortcut: 'Ctrl-Shift-`' },
        { id: 'format.sub', title: 'Subscript', shortcut: 'Mod-Alt-,' },
        { id: 'format.sup', title: 'Superscript', shortcut: 'Mod-Alt-.' },
        { id: 'format.link', title: 'Link…', shortcut: 'Mod-k' },
        { id: 'format.clear', title: 'Clear Formatting', shortcut: 'Mod-\\' },
        { id: 'block.body', title: 'Body', shortcut: 'Mod-Shift-n' },
        { id: 'block.h1', title: 'Heading 1', shortcut: 'Mod-1' },
        { id: 'block.h2', title: 'Heading 2', shortcut: 'Mod-2' },
        { id: 'block.h3', title: 'Heading 3', shortcut: 'Mod-3' },
        { id: 'block.h4', title: 'Heading 4', shortcut: 'Mod-4' },
        { id: 'block.h5', title: 'Heading 5', shortcut: 'Mod-5' },
        { id: 'block.h6', title: 'Heading 6', shortcut: 'Mod-6' },
        { id: 'block.quote', title: 'Quote', shortcut: 'Mod-Alt-q' },
        { id: 'block.ul', title: 'Bulleted List', shortcut: 'Mod-Alt-u' },
        { id: 'block.ol', title: 'Numbered List', shortcut: 'Mod-Alt-o' },
        { id: 'block.task', title: 'Checklist', shortcut: 'Mod-Alt-x' },
        { id: 'block.check', title: 'Check Item', shortcut: 'Mod-Shift-u' },
        { id: 'block.code', title: 'Code Block', shortcut: 'Mod-Alt-c' },
        { id: 'block.table', title: 'Table', shortcut: 'Mod-Alt-t' },
        { id: 'block.details', title: 'Collapsible Section' },
        { id: 'block.alert', title: 'Callout' },
        { id: 'block.rule', title: 'Horizontal Rule' },
        { id: 'block.indent', title: 'Indent', shortcut: 'Mod-]' },
        { id: 'block.outdent', title: 'Outdent', shortcut: 'Mod-[' },
      ],
    },
  },
  activate: (context) =>
    createFormatting(context.editor as Editor, {
      author: context.author,
      notice: (message) => context.notice(message),
      ...(context.refuse ? { refuse: (message) => context.refuse?.(message) } : {}),
    }),
};
