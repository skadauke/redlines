// Backspace and Delete at block edges (design: block editing, "Backspace and Delete at block
// edges"): when no Return is there to take back, Backspace at the start of a block's text and
// Delete at its end act on blocks. They join two blocks, the first keeping its kind; take an empty
// block away; take the first block of a quote out of it, and a list's first item up a level or out
// of the list; move the caret to a block that takes no text (code, a table) rather than join into
// it; and delete a thematic break. Each is a pure function of the state, as `edits.ts`'s Return is,
// and null declines, so that CodeMirror's own key runs inside a block's text.
//
// A join's edit covers the break as a reader sees it: from the end of the first block's last line
// to the start of the second's text, the hidden markers at its edges left outside, which makes it
// a join for the format and not a deletion "together with other text".

import { deleteCharBackward } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { deleteMarkupBackward } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import {
  type ChangeSet,
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  findClusterBreak,
  type Line,
  Prec,
  type Transaction,
  StateEffect,
} from '@codemirror/state';
import {
  applyChanges,
  decodePayload,
  EditError,
  newestView,
  parse,
  fineEdits,
  plainPayload,
  TAKES_IN,
  Untrackable,
  widen,
  type FormatOp,
  type Parsed,
  OUTDENT_NUMBERED_CHILD,
  type TextChange,
} from '@redlines/format';
import { onlyHidden } from '../tracked/decorations.ts';
import { authorFacet, parsedField } from '../tracked/field.ts';
import { wasHeld } from '../tracked/ask.ts';
import {
  blockFormat,
  caretKeptInLine,
  contextFor,
  editGroupAnnotation,
  editSourceFacet,
  refusedEditEffect,
  setTrackingEffect,
  trackingField,
  widenFirstAnnotation,
} from '../tracked/typing.ts';
import {
  blankOf,
  continuation,
  hardBreakAt,
  lastCharOfLine,
  type Item,
  itemsAround,
  type KeyEdit,
  moveTo,
  nothing,
  retype,
  textEnd,
  textStart,
} from './edits.ts';
import { EMPTY_ITEM, MARKER, unsoundEmptyItem } from './empty-item.ts';
import { readsWorse } from './read-check.ts';
import { BLANK } from './hidden.ts';
import { openBlock } from './open.ts';
import {
  type Block,
  blockAt,
  holdsMarkersOnly,
  isGapLine,
  neighbours,
  NO_TEXT,
  treeThrough,
} from './structure.ts';
import { maxOf, minOf, pushAll } from '../many.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** Whether a block has no text: an empty heading, item or paragraph. */
const isEmpty = (state: EditorState, block: Block) =>
  !NO_TEXT.has(block.kind) &&
  block.kind !== 'rule' &&
  !state.sliceDoc(block.text.from, block.text.to).trim();

/** A line that is a list marker and nothing else, after its quote markers and the markers of the items it is in. */
const BARE_LINE = /^(?:[ \t]*>)*[ \t]*(?:[-+*]|\d{1,9}[.)])$/;

/** The tree through `to`'s block and the next, with no time budget (`treeThrough`, #2115). */
const tree = treeThrough;

/** The list items and quotes a block is in, as nodes of the syntax tree, outermost first. */
function containerNodes(state: EditorState, block: Block): SyntaxNode[] {
  const empty = block.text.from >= block.text.to;
  let node: SyntaxNode | null = empty
    ? tree(state, block.lines.to).resolveInner(block.lines.to, -1)
    : tree(state, block.text.to).resolveInner(block.text.from, 1);
  const found: SyntaxNode[] = [];
  for (; node; node = node.parent) {
    if (node.name === 'ListItem' || node.name === 'Blockquote') found.push(node);
  }
  return found.reverse();
}

/** Whether `block` is inside the syntax node `node`. */
const within = (block: Block, node: SyntaxNode) =>
  block.text.from >= node.from && block.text.from <= node.to;

/**
 * A plain edit of the text, for Backspace or Delete, the caret at `caret` (a position of the
 * state's text), or in front of `caretAt` however the tracked layer writes the edits.
 */
function edit(
  state: EditorState,
  changes: ChangeSpec[],
  caret: number,
  userEvent: 'delete.backward.block' | 'delete.forward.block',
  caretAt?: number,
): KeyEdit {
  return {
    changes,
    selection: EditorSelection.single(state.changes(changes).mapPos(caret, -1)),
    userEvent,
    ...(caretAt === undefined ? {} : { caretAt }),
  };
}

/**
 * A block change as the format writes it (`trackedFormat` or `untrackedFormat`), final, or null
 * when the format refuses it: the key then writes the plain edit instead. `stands` is a refusal
 * that the plain edit would only get around, by writing what the format won't (a numbered item
 * read into the text above it): it is the key's refusal, in the format's words.
 */
function formatted(
  state: EditorState,
  at: number,
  op: FormatOp,
  userEvent: 'delete.backward.block' | 'delete.forward.block',
  stands?: string,
): KeyEdit | null {
  try {
    const { changes, intent } = blockFormat(state, { from: at, to: at }, op);
    if (!changes.length) return null;
    return { changes, selection: state.selection, userEvent, final: true, intent };
  } catch (error) {
    if (error instanceof EditError) {
      if (stands !== undefined && error.message === stands) {
        return { ...nothing(state), userEvent, refusal: error.message };
      }
      return null;
    }
    throw error;
  }
}

/**
 * Where the caret goes in a block that takes no text, when Backspace below it or a click lands
 * there: the end of its content (the line before a closing fence), or its last line's end.
 */
function endOfNoText(state: EditorState, block: Block): number {
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  if (block.kind === 'code' && /^[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(last.text)) {
    const first = doc.lineAt(block.lines.from);
    if (last.number > first.number + 1) return doc.line(last.number - 1).to;
    return first.to;
  }
  return last.to;
}

/** Why a marker inside another container can't be taken out of the first line of the file, tracked:
 * the key asks whether to take it out without tracking (#1601). */
const DEEP_AT_START =
  "Taking out a bullet or quote mark on the first line of the file can't be tracked.";

/** Whether a line below a paragraph is text of it, or makes a heading of it, once an item above goes. */
const readsAsText = (row: string) =>
  /^[ \t>]*(?:(?:\d{1,9}[.)]|[-+*])[ \t]*|=+[ \t]*|-{2,}[ \t]*)$/.test(row) ||
  (/^[ \t>]*(\d{1,9})[.)](?:[ \t]|$)/.exec(row)?.[1] ?? '1') !== '1';

/**
 * The last line of an item's own paragraph, as CommonMark reads the file: the editor's parse keeps a
 * list marker line that doesn't continue the item (a number other than 1 or an empty marker, less
 * indented than the item's text) as a lazy line of its paragraph, where it is a list item of its
 * own (#446). Lines from that one on are cut off.
 */
function ownLines(state: EditorState, block: Block, item: SyntaxNode): Line {
  const { doc } = state;
  const last = doc.lineAt(block.lines.to);
  const first = doc.lineAt(block.lines.from);
  const offset = textOffset(state, item);
  for (let n = first.number + 1; n <= last.number; n++) {
    const row = doc.line(n).text;
    const quoted = QUOTE_PREFIX.exec(row)![0].length;
    const at = columnAt(row, quoted + /^[ \t]*/.exec(row.slice(quoted))![0].length);
    const base = columnAt(row, quoted);
    if (at - base >= offset) continue;
    if (
      /^[ \t>]*(?:\d{1,9}[.)]|[-+*])[ \t]*$/.test(row) ||
      (/^[ \t>]*(\d{1,9})[.)](?:[ \t]|$)/.exec(row)?.[1] ?? '1') !== '1'
    ) {
      return doc.line(n - 1);
    }
  }
  return last;
}

/**
 * Why an item can't move (up a level, or out of its list, or into the paragraph above it) while a
 * pending change in the line below it would make that line read otherwise: an item that the change
 * leaves empty (a deletion of all its text, an insertion that is all of it) is an item with text in
 * some readings of the file and empty in others, which can't follow text and would turn it into a
 * heading.
 */
const BELOW_CHANGES =
  "A pending change in the line below would make it read differently once this item has moved: an item that the change leaves empty can't follow text, and would turn it into a heading. Accept or reject that change first.";

/** Why an item can't go up a level where the line after it would become part of its text. */
const ABSORBED =
  "This item can't go up a level: the line after it would become part of its text. Put a blank line between them first.";

/**
 * A line as the original view reads it, every change on it rejected (an insertion's text goes, a
 * deletion's comes back); null where that can't be told on one line (a split or a format change).
 */
function originalRow(row: string): string | null {
  const text = row
    .replace(/<!--ins [a-z0-9]+-->[^]*?<!--\/[a-z0-9]+-->/g, '')
    .replace(/<!--sub [a-z0-9]+ ([^]*?)-->[^]*?<!--\/[a-z0-9]+-->/g, (_all, payload: string) =>
      plainPayload(decodePayload(payload)),
    )
    .replace(/<!--del [a-z0-9]+ ([^]*?)-->/g, (_all, payload: string) =>
      plainPayload(decodePayload(payload)),
    )
    .replace(/<!--\/[a-z0-9]+-->|<!--(?:cmt|hl) [a-z0-9]+(?: [^]*?)?-->/g, '');
  return /<!--(?:split|fmt) /.test(text) ? null : text;
}

/**
 * Whether a line under a paragraph is text of it (or its underline) in each of the ways the file
 * reads: as it is, as the newest view reads it and as the original view reads it.
 */
const readingsOf = (row: string): boolean[] => {
  const original = originalRow(row);
  return [row, row.replace(MARKER, ''), ...(original === null ? [] : [original])].map(readsAsText);
};

/**
 * Whether the line after `line` holds a marker and is text of a paragraph above it in some of the
 * ways it reads and not in all: it can't follow text in one reading (an item with no text, a number
 * other than 1, an underline) and can in another.
 */
function readsOtherwiseBelow(state: EditorState, line: Line): boolean {
  if (line.number >= state.doc.lines) return false;
  const row = state.doc.line(line.number + 1).text;
  if (BLANK.test(row) || row.replace(MARKER, '') === row) return false;
  const reads = readingsOf(row);
  return reads.some(Boolean) && !reads.every(Boolean);
}

/** A line's quote markers, each with the space after it. */
const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/;

/** The columns of white space in front of a line's text after its quote markers; null with a tab. */
function indentOf(text: string): number | null {
  const white = /^[ \t]*/.exec(text.slice(QUOTE_PREFIX.exec(text)![0].length))![0];
  return white.includes('\t') ? null : white.length;
}

/**
 * The columns an item's marker and its text start at, after the quote markers: the text is the
 * marker and the spaces after it, one to four, or one where the marker is alone or more follow.
 * Null where a tab is in the way.
 */
function itemColumns(
  state: EditorState,
  item: SyntaxNode,
): { marker: number; text: number } | null {
  const mark = item.getChild('ListMark');
  if (!mark) return null;
  const line = state.doc.lineAt(mark.from);
  const marker = indentOf(line.text);
  const after = /^[ \t]*/.exec(line.text.slice(mark.to - line.from))![0];
  if (marker === null || after.includes('\t')) return null;
  const alone = line.text.slice(mark.to - line.from).trim() === '';
  const spaces = alone || after.length > 4 ? 1 : Math.max(after.length, 1);
  return { marker, text: marker + (mark.to - mark.from) + spaces };
}

/**
 * The item that holds the last paragraph of `item` and its nested items (the paragraph a line right
 * under them follows), or null where they end in anything else. A line that starts with a marker of
 * a change is an HTML block to the parse and a paragraph to the views: it counts as a paragraph.
 */
function lastParagraphItem(state: EditorState, item: SyntaxNode): SyntaxNode | null {
  let node: SyntaxNode = item;
  for (;;) {
    let last: SyntaxNode | null = null;
    for (let child = node.lastChild; child; child = child.prevSibling) {
      if (child.name !== 'ListMark' && child.name !== 'Task') {
        last = child;
        break;
      }
    }
    if (!last) return null;
    if (last.name === 'Paragraph') return node;
    if (last.name === 'CommentBlock' || last.name === 'HTMLBlock') {
      return /<!--(?:\/|(?:split|ins|del|sub|fmt|cmt|hl) )/.test(state.sliceDoc(last.from, last.to))
        ? node
        : null;
    }
    if (last.name !== 'BulletList' && last.name !== 'OrderedList') return null;
    const inner = last.getChildren('ListItem').at(-1);
    if (!inner) return null;
    node = inner;
  }
}

/**
 * Why `items[0]` can't go up a level (to the indentation of `items[1]`, the item it is in): the
 * line right after it and its nested items, which stays where it is, would come to stand under the
 * text of its last paragraph, where a number other than 1, an empty item or an underline can't
 * start a block and is text of it. That is so where the line is indented far enough to continue the
 * item that holds that paragraph once it has moved (its text column, less the columns it moves:
 * the nested items move with it when the format writes the change, `shifted`; the plain edit moves
 * the item's own line only), and was not, where it stood: a line that continued the paragraph
 * before is text of it as it was. The format's own check reads the next item at the item's
 * indentation only, and is not made at all where it refuses first (tabs, a pending break). Null
 * where the line reads as an item in every reading, or lands elsewhere.
 */
function absorbedBelow(state: EditorState, items: Item[], shifted: boolean): string | null {
  const [moved, parent] = items;
  if (!moved || !parent) return null;
  const { doc } = state;
  const last = doc.lineAt(moved.node.to);
  if (last.number >= doc.lines) return null;
  const row = doc.line(last.number + 1).text;
  if (BLANK.test(row)) return null;
  const reads = readingsOf(row);
  if (!reads.some(Boolean)) return null;
  const deepest = lastParagraphItem(state, moved.node);
  if (!deepest) return null;
  const own = itemColumns(state, moved.node);
  const inner = itemColumns(state, deepest);
  const up = itemColumns(state, parent.node);
  const at = indentOf(row);
  // A tab in the way (the format refuses it, and the columns can't be told): keep the line apart.
  if (own && inner && up && at !== null) {
    const shift = own.marker - up.marker;
    const after = shifted || deepest === moved.node ? inner.text - shift : inner.text;
    if (!(at >= after && at < inner.text)) return null;
  }
  if (!reads.every(Boolean)) return BELOW_CHANGES;
  const number = /^[ \t>]*(\d{1,9})[.)](?:[ \t]|$)/.exec(row.replace(MARKER, ''))?.[1];
  return number !== undefined && number !== '1' ? OUTDENT_NUMBERED_CHILD : ABSORBED;
}

/** The column at `to` in `text`, a tab going on to the next multiple of four. */
function columnAt(text: string, to: number): number {
  let column = 0;
  for (let i = 0; i < to; i++) column = text[i] === '\t' ? column + 4 - (column % 4) : column + 1;
  return column;
}

/**
 * The edits that take up to `by` columns of white space from the start of each line, after its
 * quote markers, from `first` to `last`: where a line has less white space it loses what it has,
 * and a blank line is left as it is. A tab is written as the spaces it came to, as far as it is cut.
 */
function takeColumns(state: EditorState, first: number, last: number, by: number): ChangeSpec[] {
  const { doc } = state;
  const changes: ChangeSpec[] = [];
  for (let n = first; n <= last && n <= doc.lines; n++) {
    const line = doc.line(n);
    const quoted = QUOTE_PREFIX.exec(line.text)![0].length;
    const white = /^[ \t]*/.exec(line.text.slice(quoted))![0];
    if (!white || line.text.slice(quoted).trim() === '') continue;
    const start = columnAt(line.text, quoted);
    const columns = columnAt(line.text, quoted + white.length) - start;
    const take = Math.min(columns, by);
    if (take <= 0) continue;
    const from = line.from + quoted;
    changes.push(
      white.includes('\t')
        ? { from, to: from + white.length, insert: ' '.repeat(columns - take) }
        : { from, to: from + take },
    );
  }
  return changes;
}

/** The edits that put `by` spaces in at the start of each line, after its quote markers, that has text. */
function putColumns(state: EditorState, first: number, last: number, by: number): ChangeSpec[] {
  const { doc } = state;
  const changes: ChangeSpec[] = [];
  for (let n = first; n <= last && n <= doc.lines; n++) {
    const line = doc.line(n);
    const quoted = QUOTE_PREFIX.exec(line.text)![0].length;
    if (line.text.slice(quoted).trim() === '') continue;
    changes.push({ from: line.from + quoted, insert: ' '.repeat(by) });
  }
  return changes;
}

/**
 * How far an item's text stands in from where its marker line starts after the quote markers: its
 * indentation, its marker and the spaces after it (one to four, or one where the marker is alone
 * or more follow), as CommonMark counts. The lines of what is in the item are indented this far or
 * more (a line of its paragraph's text may be less).
 */
function textOffset(state: EditorState, item: SyntaxNode): number {
  const mark = item.getChild('ListMark')!;
  const line = state.doc.lineAt(mark.from);
  const quoted = QUOTE_PREFIX.exec(line.text)![0].length;
  const end = mark.to - line.from;
  const rest = line.text.slice(end);
  const white = /^[ \t]*/.exec(rest)![0];
  const marked = columnAt(line.text, end);
  const spans = columnAt(line.text, end + white.length) - marked;
  const space = rest.trim() === '' || spans > 4 ? 1 : Math.max(spans, 1);
  return marked + space - columnAt(line.text, quoted);
}

/**
 * What an item takes out of its list with its marker (a paragraph that was its first block, which
 * Backspace leaves where it is, or Delete joins into the text above) does to the blocks that were
 * under it: they stood in the item, a line of them indented at least as far as its text. Taken as
 * they are, a list or a block of text that would stand four columns or more past `into`, the column
 * the text now stands at (`    - a` under `* note`, which is `note` at the start of the line: 0),
 * is text of the paragraph, or code, and no item, in the file as it will be; and one that would
 * stand before `into` has left the item that holds the text. So all the lines under the paragraph
 * move together, by the difference between the item's text offset and `into`, which keeps their
 * depth among themselves; where no block of them would be read otherwise, they stay as they are.
 * `needed` says which.
 */
function leaving(
  state: EditorState,
  item: SyntaxNode,
  after: number,
  into = 0,
): { needed: boolean; changes: ChangeSpec[]; replace: ChangeSpec | null; code: boolean } {
  const { doc } = state;
  const offset = textOffset(state, item);
  let needed = false;
  let code = false;
  for (let child = item.firstChild; child; child = child.nextSibling) {
    if (child.name === 'ListMark' || child.name === 'Task' || child.name === 'QuoteMark') continue;
    const line = doc.lineAt(child.from);
    // The item's own first block, on the marker line, or in the lines of the paragraph.
    if (line.number <= after) continue;
    // Code keeps its content, which is what stands past its four columns: untracked it moves with
    // the rest. Tracked, a substitution can't hold indented code in an item (the tracked layer
    // refuses it), so code alone is left, as it was, with the spaces its content gains.
    if (child.name === 'CodeBlock') {
      code = true;
      if (offset !== into && !state.field(trackingField, false)) needed = true;
      continue;
    }
    const quoted = QUOTE_PREFIX.exec(line.text)![0].length;
    const white = /^[ \t]*/.exec(line.text.slice(quoted))![0];
    const at = columnAt(line.text, quoted + white.length) - columnAt(line.text, quoted);
    if (at < into || at - into >= 4) needed = true;
  }
  // Code anywhere below (in a nested item too) is in the lines a substitution would hold.
  for (let c = item.cursor(); needed && !code && c.next();) {
    if (c.to > item.to) break;
    if ((c.name === 'FencedCode' || c.name === 'CodeBlock') && doc.lineAt(c.from).number > after) {
      code = true;
    }
  }
  if (!needed) return { needed, changes: [], replace: null, code };
  const last = doc.lineAt(item.to).number;
  const by = offset - into;
  const changes =
    by > 0 ? takeColumns(state, after + 1, last, by) : putColumns(state, after + 1, last, -by);
  // The same lines as one replacement, from the end of the paragraph's last line to the end of the
  // item's: the one change a tracked edit can write for them (a substitution that holds the old
  // lines), as indentation alone is no text it can hold.
  const from = doc.line(after).to;
  const to = doc.line(last).to;
  const moved = state.changes(changes);
  const text = state
    .update({ changes })
    .state.doc.sliceString(moved.mapPos(from, -1), moved.mapPos(to, 1));
  return { needed, changes, replace: { from, to, insert: text }, code };
}

/** The edits of `leaving`'s lines as the file is edited: Track Changes on writes the replacement. */
const movedLines = (
  state: EditorState,
  under: { changes: ChangeSpec[]; replace: ChangeSpec | null },
): ChangeSpec[] =>
  state.field(trackingField, false) ? (under.replace ? [under.replace] : []) : under.changes;

/** Why the first item of a numbered list at the start of a file can't leave it, tracked: a line
 * below it (a number other than 1, an empty item or an underline) would read as part of its text.
 * The key asks whether to take it out without tracking (#1601). */
const FIRST_NUMBERED = "Taking this item out of its list can't be tracked.";

/** Words for a join onto a setext heading in a list or a quote with Track Changes on: its underline
 * would have to be written again after the new text, behind a marker, where it would no longer be an
 * underline. The same for a quote's text joined up whose rule ends the file in a quote or an item,
 * where the closer would stand on the rule (#2056), and for a quote's mark taken off above its
 * dashes where the format can't write the lines kept (the second look at #2067). The key asks
 * whether to make it without tracking (#1601). */
const SETEXT_JOIN =
  "This edit can't be tracked: the line of dashes or equals signs under the text would read differently.";

/**
 * The join of `below` onto `above`: the break between them goes, and `above` keeps its kind. A
 * setext heading's underline goes with the text joined to it, so that neither block turns into
 * the other.
 */
function join(
  state: EditorState,
  above: Block,
  below: Block,
  userEvent: 'delete.backward.block' | 'delete.forward.block',
): KeyEdit {
  const { doc } = state;
  // The item that `below` is the first block of goes into the text above: its marker is taken, as
  // when Backspace takes the first item out of its list, and the line after it reads otherwise in
  // some readings if a pending change empties it (#292).
  const taken = itemStartedBy(state, below, containerNodes(state, below));
  if (taken && !itemBefore(taken) && readsOtherwiseBelow(state, doc.lineAt(taken.to))) {
    return { ...nothing(state), refusal: BELOW_CHANGES };
  }
  const changes: ChangeSpec[] = [];
  let from = above.lines.to;
  // Where a setext heading's underline goes under the first line of a quote's text joined up out of
  // its quote (#2127): the end of that line.
  let underQuoteLine: number | null = null;
  // The underline written again after the text joined to it would end in a closer: a reader of the
  // file reads that line as text, and the newest view as a heading. A replacement of the block
  // holds it (format §3.12).
  let widenFirst =
    above.kind === 'heading' && !!above.setext && !!state.field(trackingField, false);
  if (widenFirst && above.containers.length) {
    // The block's replacement is not known to read right inside a container yet.
    return { ...nothing(state), refusal: SETEXT_JOIN };
  }
  if (above.kind === 'heading' && above.setext) {
    // `Head⏎===` takes the text below before its underline.
    from = above.text.to;
    const underline = state.sliceDoc(above.text.to, above.lines.to);
    changes.push({ from, to: below.text.from });
    // A quote's paragraph joined up out of its quote brings its first line alone: the rest stays in
    // the quote, or, lazy, is a paragraph of its own after the heading. The underline goes right
    // under that line, where it stays the heading's (#2127).
    const quotes = (b: Block) =>
      (state.sliceDoc(doc.lineAt(b.text.from).from, b.text.from).match(/>/g) ?? []).length;
    // (A line that holds a split keeps the underline where it was: the split is a line break in
    // some readings and not in others.)
    const first = doc.lineAt(below.text.from);
    if (
      below.kind === 'paragraph' &&
      quotes(below) > quotes(above) &&
      !/<!--split /.test(first.text)
    ) {
      underQuoteLine = first.to;
    }
    changes.push({ from: underQuoteLine ?? below.lines.to, insert: underline });
  } else {
    // An ATX heading's closing run (`# Above. #`) goes with the break: the text joined after it would
    // be the heading's text, `#` and all (#2128).
    from = closingRunFrom(state, above) ?? from;
    changes.push({ from, to: below.text.from });
  }
  if (below.kind === 'heading' && below.setext) {
    // The underline of the heading joined into the block above goes too.
    changes.push({ from: below.text.to, to: below.lines.to });
  }
  const blank = numberedKept(state, above, below);
  // The blank line that keeps the next numbered item from becoming text can't be written beside a
  // closer inside a list or a quote: a replacement of the unit holds both.
  if (blank !== null && state.field(trackingField, false) && above.containers.length) {
    widenFirst = true;
  }
  const first = changes[0] as { from: number; to: number };
  if (
    blank !== null &&
    !(above.kind === 'heading' && above.setext) &&
    !(below.kind === 'heading' && below.setext)
  ) {
    const words = holdsOthersChange(state, first.from, doc.lineAt(below.lines.to).to);
    if (words && !state.field(trackingField, false)) return { ...nothing(state), refusal: words };
    if (words) {
      // Text that holds another person's marks can't be written again behind a marker: the blank
      // line is a change of its own, and the format widens the two where they can't stand together.
      changes.push({ from: doc.lineAt(below.lines.to).to + 1, insert: `${blank}\n` });
    } else {
      changes[0] = withBlankAfter(state, first, doc.lineAt(below.lines.to).to, blank);
    }
  } else if (blank !== null) {
    changes.push({ from: doc.lineAt(below.lines.to).to + 1, insert: `${blank}\n` });
  }
  if (taken) {
    // What stood in the item whose marker goes follows the text into the block above: at that
    // block's own text column, or it would be text of its paragraph, code, or out of its item.
    const holder = containerNodes(state, above).at(-1);
    const under = leaving(
      state,
      taken,
      doc.lineAt(below.lines.to).number,
      holder?.name === 'ListItem' ? textOffset(state, holder) : 0,
    );
    pushAll(changes, movedLines(state, under));
  }
  // Text joined up out of a quote: the lines that went on its paragraph go on the one above, where a
  // lazy `--` or `=` line, or dashes right under them, would underline it as a heading. They are
  // kept as they read, by the rule Backspace at a quote's start keeps them by (#2056, #1979).
  // (A heading's one line is the same: the lines joined after it are a paragraph of their own, which
  // `--` would underline; review of #2085.)
  // (Under a setext heading too: its underline goes right under the joined line, above.)
  const kept =
    above.kind === 'paragraph' ||
    (above.kind === 'heading' && (!above.setext || underQuoteLine !== null))
      ? keptOutOfQuote(state, above, below)
      : null;
  if (kept) pushAll(changes, kept.changes);
  // Under a setext heading, Track Changes on, a mark in the lines the join writes (anyone's) would
  // be taken into the author's replacement as text, and decided with it: the key asks to make the
  // edit without tracking instead (the review of #2156).
  if (underQuoteLine !== null && state.field(trackingField, false)) {
    const end = doc.line(Math.min(doc.lineAt(below.lines.to).number + 2, doc.lines)).to;
    const lines = state.sliceDoc(doc.lineAt(above.text.from).from, end);
    if (lines.replace(MARKER, '') !== lines) {
      return {
        ...nothing(state),
        refusal: SETEXT_JOIN,
        untracked: { ...edit(state, changes, from, userEvent) },
      };
    }
  }
  // Under a setext heading with nothing kept, the format's own write may put its closer on a rule
  // under the underline, which makes the underline text: the same replacements are tried then.
  const widenTo =
    kept?.to ??
    (underQuoteLine !== null &&
    state.field(trackingField, false) &&
    !readsAsWritten(state, changes, userEvent)
      ? underQuoteLine
      : null);
  if (widenTo !== null) {
    if (state.field(trackingField, false)) {
      // A backslash or a blank line beside the break's deletion is written as one replacement of
      // the lines, as the newest view reads them; where the format would write it otherwise, the
      // person is asked to make the edit without tracking.
      const start = minOf(changes.map((change) => (change as { from: number }).from));
      const mapped = state.changes(changes);
      const after = mapped.apply(doc);
      // The replacement ends with the lines it touches, or, where its closer would then stand on a
      // rule in a quote or an item and make it text, with the line or two after them.
      const last = doc.lineAt(widenTo).number;
      const ends = [widenTo];
      for (let n = last + 1; n <= Math.min(doc.lines, last + 2); n++) ends.push(doc.line(n).to);
      for (const end of ends) {
        const text = after
          .sliceString(mapped.mapPos(start, -1), mapped.mapPos(end, 1))
          .replace(MARKER, '');
        const widened = [{ from: start, to: end, insert: text }];
        if (
          trackedAsPlanned(state, widened, userEvent) &&
          readsAsWritten(state, widened, userEvent)
        ) {
          return {
            ...edit(state, widened, from, userEvent),
            widenFirst: true,
            caretAfterText: { from: start, text: state.sliceDoc(start, from) },
          };
        }
      }
      return {
        ...nothing(state),
        refusal: SETEXT_JOIN,
        untracked: { ...edit(state, changes, from, userEvent) },
      };
    }
  }
  return { ...edit(state, changes, from, userEvent), ...(widenFirst ? { widenFirst } : {}) };
}

/** Whether the file the tracked layer writes for `changes` reads, in every reader, no worse than
 * the file did: a closer the format puts after a rule in a quote makes it text (#2056). */
function readsAsWritten(state: EditorState, changes: ChangeSpec[], userEvent: string): boolean {
  return !readsWorse(state.doc.toString(), trackedWrite(state, changes, userEvent));
}

/**
 * Where `below`, joined onto the paragraph `above`, leaves a quote that `above` is not in: the
 * backslashes in front of its lazy `--` and `=` lines and the blank line above dashes right under
 * it (`lazyUnderline`, `DASHES`), which keep them as they read; null where it leaves no quote or
 * none is needed. `to` is the end of the last line they touch.
 */
function keptOutOfQuote(
  state: EditorState,
  above: Block,
  below: Block,
): { changes: ChangeSpec[]; to: number } | null {
  const { doc } = state;
  const quotes = (text: string) => (text.match(/>/g) ?? []).length;
  const aboveLine = doc.lineAt(above.text.from);
  const belowLine = doc.lineAt(below.text.from);
  // (The containers' prefix, without a heading's own `#` marks.)
  const outer = state.sliceDoc(aboveLine.from, above.text.from).replace(/#{1,6}[ \t]*$/, '');
  if (quotes(state.sliceDoc(belowLine.from, below.text.from)) <= quotes(outer)) return null;
  // What the paragraph above writes on its later lines: a list item's marker as spaces.
  const rest = outer.replace(/(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/g, (marker) =>
    ' '.repeat(marker.length),
  );
  const changes: ChangeSpec[] = [];
  let to = -1;
  // Under a heading, which is one line, the lines joined after it underline nothing until a line of
  // text starts a paragraph of their own: dashes right under it stay a rule, or text, as they are
  // (the second look at #2085).
  let paragraph = above.kind !== 'heading';
  for (let n = belowLine.number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.startsWith(rest)) break;
    const after = line.text.slice(rest.length);
    // A blank line ends the paragraph, and a line of the quote's own goes on being the quote's.
    if (/^[ \t]*$/.test(after) || /^ {0,3}>/.test(after)) break;
    if (!paragraph) {
      if (DASHES.test(after) || lazyUnderline(line.text, rest) !== null) break;
      paragraph = true;
      continue;
    }
    const at = lazyUnderline(line.text, rest);
    if (at !== null) {
      changes.push({ from: line.from + at, insert: '\\' });
      to = line.to;
      continue;
    }
    if (DASHES.test(after)) {
      changes.push({ from: line.from, insert: `${blankOf(rest)}\n` });
      to = line.to;
    }
    // Any other line that starts a block ends the paragraph; text goes on being its text.
    if (
      DASHES.test(after) ||
      /^ {0,3}(?:[-+*][ \t]+\S|\d{1,9}[.)][ \t]|#{1,6}(?:[ \t]|$)|`{3}|~{3})/.test(after)
    ) {
      break;
    }
  }
  return changes.length ? { changes, to } : null;
}

/**
 * Words for a join that has to write text again that holds another person's change (the numbered
 * join rewrites the item's text with the line break behind it, and a change can't hold a marker),
 * naming them; null when no mark's marker is in `from`–`to`. Plain edits refuse it too.
 */
function holdsOthersChange(state: EditorState, from: number, to: number): string | null {
  const names = markNames(state, from, to);
  if (!names.length) return null;
  return `This line holds a tracked change by ${names.join(' and ')}, which the join would have to write again. Decide that change first, or edit it in the Plain view.`;
}

/** Whether every mark with a marker in `from`–`to` is the author's own (and there is one). */
function onlyOwnMarks(state: EditorState, from: number, to: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (!parsed || !me) return false;
  const marks = parsed.marks.filter((mark) =>
    mark.segments.some(
      ({ open, close }) =>
        (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
    ),
  );
  return marks.length > 0 && marks.every((mark) => mark.entry.by === me);
}

/** Whether a mark of someone other than the author has a marker in `from`–`to`. */
function othersMarkIn(state: EditorState, from: number, to: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (!parsed) return false;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(
        ({ open, close }) =>
          (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
      ),
  );
}

/** The names of the people whose marks have a marker in `from`–`to`. */
function markNames(state: EditorState, from: number, to: number): string[] {
  const parsed = state.field(parsedField, false);
  if (!parsed) return [];
  const names = new Set<string>();
  for (const mark of parsed.marks) {
    for (const { open, close } of mark.segments) {
      if ((open.from < to && open.to > from) || (close && close.from < to && close.to > from)) {
        const by = mark.entry.by;
        names.add(parsed.ledger.people.find((person) => person.handle === by)?.name ?? by);
      }
    }
  }
  return [...names];
}

/**
 * `edit` written as one replacement of the author's that runs from `from` (the block above, or the
 * container) to the first mark of another person's after the edit, and starts after the last one of
 * theirs before it, so that their marks stay outside it, live and theirs (#2413): where the format
 * writes that at its own grain (it reads alike in every order of decisions) and the newest view
 * reads as the key's edit. Null where it doesn't.
 */
function theirsOutside(
  state: EditorState,
  edit: KeyEdit,
  from: number,
  block: Block,
): KeyEdit | null {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (!parsed || !me) return null;
  const set = state.changes(edit.changes);
  let lo = Infinity;
  let hi = -Infinity;
  set.iterChangedRanges((a, b) => {
    lo = Math.min(lo, a);
    hi = Math.max(hi, b);
  });
  if (!Number.isFinite(lo)) return null;
  // Their markers, in the file.
  const markers = parsed.marks
    .filter((mark) => mark.entry.by !== me)
    .flatMap((mark) =>
      mark.segments.flatMap(({ open, close }) => (close ? [open, close] : [open])),
    );
  if (markers.some((m) => m.from < hi && m.to > lo)) return null;
  const start = maxOf([from, ...markers.filter((m) => m.to <= lo).map((m) => m.to)]);
  const after = markers.filter((m) => m.from >= hi).map((m) => m.from);
  const first = after.length ? minOf(after) : Infinity;
  // The block's own line end where their first mark is further on (in the next item, #2451), else
  // their mark.
  const lineEnd = state.doc.lineAt(block.lines.to).to;
  const ends = [...new Set([Math.min(first, lineEnd), first])].filter(
    (end) => Number.isFinite(end) && end >= hi,
  );
  if (start > lo) return null;
  for (const end of ends) {
    const written = writtenOutside(state, set, parsed.marks, me, start, end);
    if (written) return written;
  }
  return null;
}

/** The key's plan written as one replacement from `start` to `end`, where that keeps every mark of
 * another person's live and the newest view reads as the plan. */
function writtenOutside(
  state: EditorState,
  set: ChangeSet,
  marks: Parsed['marks'],
  me: string,
  start: number,
  end: number,
): KeyEdit | null {
  const text = state.doc.toString();
  const planned = set.apply(state.doc).toString();
  const insert = planned.slice(start, set.mapPos(end, 1));
  try {
    const ctx = contextFor(state);
    const { changes } = fineEdits(text, [{ from: start, to: end, insert }], ctx);
    const written = applyChanges(text, changes);
    const live = new Set(parse(written).marks.map((mark) => mark.id));
    if (marks.some((mark) => mark.entry.by !== me && !live.has(mark.id))) return null;
    const read = (file: string) => newestView(file).text.replace(/\n+$/, '');
    if (read(written) !== read(planned)) return null;
    const caret = caretKeptInLine(state, changes, state.selection.main.head);
    return {
      changes,
      selection: EditorSelection.single(caret),
      userEvent: 'delete.backward.block',
      caretExact: caret,
      final: true,
    };
  } catch (error) {
    if (error instanceof EditError || error instanceof Untrackable) return null;
    throw error;
  }
}

/**
 * Whether the tracked layer, writing `edit`, would take a pending mark or comment of another
 * person's into the old text of the author's replacement, where it is no longer theirs to decide
 * (#2405, #2413). Tried only where one of theirs has a marker in `from`–`to`.
 */
function foldsTheirs(state: EditorState, edit: KeyEdit, from: number, to: number): boolean {
  if (!state.field(trackingField, false) || edit.plain || edit.changes.length === 0) return false;
  if (!othersMarkIn(state, from, to)) return false;
  const me = state.facet(authorFacet)?.handle;
  const parsed = state.field(parsedField, false);
  if (!parsed) return false;
  const theirs = parsed.marks.filter((mark) => mark.entry.by !== me).map((mark) => mark.id);
  let written: string;
  if (edit.final)
    written = state.update({ changes: edit.changes, filter: false }).newDoc.toString();
  else {
    // A dry run, with ids of its own: the editor's (a test's fixed ids) are left to the write.
    const { now } = state.facet(editSourceFacet);
    const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
    const aside = state.update({
      effects: StateEffect.appendConfig.of(Prec.highest(editSourceFacet.of({ now, random }))),
    }).state;
    const tr = aside.update({
      changes: edit.changes,
      selection: edit.selection,
      userEvent: edit.userEvent,
      ...(edit.widenFirst ? { annotations: widenFirstAnnotation.of(true) } : {}),
    });
    if (wasHeld(tr) || tr.effects.some((effect) => effect.is(refusedEditEffect))) return false;
    written = tr.newDoc.toString();
  }
  const live = new Set(parse(written).marks.map((mark) => mark.id));
  // A mark of theirs gone from the live marks while its id is still written in the file stands in
  // an old text.
  return theirs.some((id) => !live.has(id) && written.includes(id));
}

/** Words for a join with a block that holds only another person's deleted text. */
function onlyDeletedText(state: EditorState, block: Block): string | null {
  if (block.kind !== 'html' || !holdsMarkersOnly(state, block)) return null;
  // Lines that go on right under it (the parse cuts a paragraph after a comment's line) are its text.
  const last = state.doc.lineAt(block.lines.to);
  if (last.number < state.doc.lines) {
    const after = state.doc.line(last.number + 1).text;
    if (!BLANK.test(after) && !/^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(after)) return null;
  }
  const names = markNames(state, block.text.from, block.text.to);
  if (!names.length) return null;
  return `This block holds only text that ${names.join(' and ')} deleted, so it can't be joined while the change is pending. Decide that change first.`;
}

/** The text from `from` to `to` with a backslash at each of `at` in it. */
/** The file the tracked layer writes for `changes`, written as a replacement of their unit at once. */
function trackedWrite(state: EditorState, changes: ChangeSpec[], userEvent: string): string {
  return state
    .update({ changes, userEvent, annotations: widenFirstAnnotation.of(true) })
    .newDoc.toString();
}

/**
 * Whether the tracked layer takes `changes`, written as a replacement of their unit at once, and
 * the newest view then reads as the plain edit does: a dry run, for the rare plans the format's
 * finer forms can't hold (#1838).
 */
function trackedAsPlanned(state: EditorState, changes: ChangeSpec[], userEvent: string): boolean {
  const tr = state.update({
    changes,
    userEvent,
    annotations: widenFirstAnnotation.of(true),
  });
  if (wasHeld(tr) || tr.effects.some((effect) => effect.is(refusedEditEffect))) return false;
  const planned = state.changes(changes).apply(state.doc).toString();
  // (A replacement that ends the file writes its closer on a line of its own.)
  const read = (text: string) => newestView(text).text.replace(/\n+$/, '');
  return read(tr.newDoc.toString()) === read(planned);
}

/**
 * A blank line right after the text a change leaves (a numbered item other than 1 below it needs
 * one), written as part of that change, as the format's form wants: the change takes the text up
 * to the end of its block too, and writes it again with the line break behind it. Two edits, the
 * deletion and the blank line, are what the format refuses together (format §3.6, review I5).
 */
function withBlankAfter(
  state: EditorState,
  changes: { from: number; to: number; insert?: string },
  lineEnd: number,
  blank: string,
): { from: number; to: number; insert: string } {
  return {
    from: changes.from,
    to: lineEnd,
    insert: `${changes.insert ?? ''}${state.sliceDoc(changes.to, lineEnd)}\n${blank}`,
  };
}

/**
 * A numbered item other than 1 that a join leaves right under text keeps a blank line before it,
 * which would otherwise make it a line of the text above (design: the Call on numbered joins):
 * when the joined block was an item of that list, and the text it joins is not.
 */
function numberedKept(state: EditorState, above: Block, joined: Block): string | null {
  const { doc } = state;
  const last = doc.lineAt(joined.lines.to);
  if (last.number >= doc.lines) return null;
  const next = doc.line(last.number + 1);
  const number = /^([ \t>]*)(\d{1,9})[.)](?:[ \t]|$)/.exec(next.text);
  if (!number || number[2] === '1') return null;
  const items = joined.containers.filter((c) => c.kind === 'item');
  if (!items.length) return null;
  // Joined into an item of the list the next item is in: the list goes on, tight as it was. The
  // list is the next item's own (a nested one, not the list around it: #248, walk seed 887).
  const marker = next.from + (/^[ \t>]*/.exec(next.text)?.[0].length ?? 0);
  let own: SyntaxNode | null = tree(state, marker + 1).resolveInner(marker, 1);
  while (own && own.name !== 'ListItem') own = own.parent;
  const list = own?.parent ?? null;
  for (const node of containerNodes(state, above)) {
    if (node.name === 'ListItem' && node.parent && list && node.parent.from === list.from) {
      return null;
    }
  }
  return blankOf(number[1]!);
}

/** The lines between the last line of `above` and the first line of `below`. */
const blankLines = (state: EditorState, above: Block, below: Block): number =>
  state.doc.lineAt(below.lines.from).number - state.doc.lineAt(above.lines.to).number - 1;

/** The empty block goes, with the break above it (or below, for the first), the caret above. */
function removeEmpty(
  state: EditorState,
  block: Block,
  userEvent: 'delete.backward.block' | 'delete.forward.block',
): KeyEdit {
  const { prev, next } = neighbours(state, block);
  if (userEvent === 'delete.forward.block' && next) {
    // No blank line above the block and one below it: the forward edit takes the one below and
    // keeps the line break above, which leaves the next block right under the text above, as a
    // line of it (`- one⏎- ‸⏎⏎After.`: the paragraph is a lazy line of the item; `- one⏎  - ‸⏎⏎After.`:
    // the same, and an empty bullet is the underline of `one`). The block goes with the break
    // above it, as Backspace takes it, and the blank line stays (#441). With a blank line above,
    // the forward edit keeps one and is sound; front matter above has no break to take, and the
    // caret in a table's hidden pipes is no place for the key to leave it.
    if (
      prev &&
      prev.kind !== 'front-matter' &&
      next.kind !== 'table' &&
      blankLines(state, prev, block) === 0 &&
      blankLines(state, block, next) > 0
    ) {
      return edit(
        state,
        [{ from: prev.lines.to, to: block.lines.to }],
        prev.lines.to,
        userEvent,
        next.text.from,
      );
    }
    // Delete: the next block keeps its kind, the caret at its start.
    const forward = edit(
      state,
      [{ from: block.lines.from, to: next.lines.from }],
      block.lines.from,
      userEvent,
      next.text.from,
    );
    // The format has no place for the marker of that deletion in front of an item nested under
    // another one (`  - ` alone on the line, at the start of it), tracked: the same text goes as
    // the break above it and the item, as Backspace takes it, one edit that is a substitution
    // (#204). Untracked the first form is refused only where a change of someone else's is next to
    // it, which the break above it would decide: that refusal stands.
    if (!prev || !state.field(trackingField, false)) return forward;
    // An empty item that holds the list after it (Return at the end of an item's text leaves one
    // above the item's nested list, #1814): the deletion of its line, written in front of the
    // nested item's indentation, ends the list for a reader of the file. The list is replaced
    // whole (format §3.12), and reads as the empty item gone.
    const item = itemsAround(state, block)[0];
    const holds = !!item && itemsAround(state, next).some((it) => it.node.from === item.node.from);
    return {
      ...forward,
      ...(holds ? { widenFirst: true } : {}),
      fallback: edit(
        state,
        [{ from: prev.lines.to, to: block.lines.to }],
        prev.lines.to,
        userEvent,
        next.text.from,
      ),
    };
  }
  // A bare marker right above (`-` alone on its line, an empty item): the deletion of the break
  // after it would stand right behind the marker (`-<del ⏎->`), which reads as text of a
  // paragraph with a marker's character in it, not as the item the newest view has. The
  // deletion starts at the end of the line before the bare marker instead, as the format
  // writes it where the marker has a space after it (`b<del ⏎  - ⏎- >`), so that the empty item
  // above goes with the break, and the item stays an item in every order of decisions (#581).
  if (
    prev &&
    userEvent === 'delete.backward.block' &&
    state.field(trackingField, false) &&
    isEmpty(state, prev) &&
    BARE_LINE.test(state.doc.lineAt(prev.lines.to).text)
  ) {
    // Up past a run of bare markers, which all go: none may be left with the deletion behind it.
    let top = prev;
    let before = neighbours(state, top).prev;
    while (
      before &&
      isEmpty(state, before) &&
      BARE_LINE.test(state.doc.lineAt(before.lines.to).text) &&
      state.doc.lineAt(before.lines.to).number + 1 === state.doc.lineAt(top.lines.from).number
    ) {
      top = before;
      before = neighbours(state, top).prev;
    }
    const from = before ? before.lines.to : top.lines.from;
    return edit(state, [{ from, to: block.lines.to }], from, userEvent);
  }
  if (prev)
    return edit(state, [{ from: prev.lines.to, to: block.lines.to }], prev.lines.to, userEvent);
  if (next) {
    return edit(
      state,
      [{ from: block.lines.from, to: next.lines.from }],
      block.lines.from,
      userEvent,
    );
  }
  // The only block: its syntax goes, and the document is one empty paragraph.
  return edit(state, [{ from: block.lines.from, to: block.lines.to }], block.lines.from, userEvent);
}

/**
 * Where a line, after its containers' prefix `outer`, is one that Markdown reads as more of the
 * paragraph above it but that would underline that paragraph as a heading once the container
 * around the paragraph goes (`--`, `===`, `=`): the offset in the line of its first dash or `=`,
 * where a backslash keeps it text, as it read. Null for any other line: one dash is an empty item
 * and three or more a rule, never more text (#1838, #1979). `limit`: how far in such a line stands
 * and is still more text, short of a list item's text column.
 */
function lazyUnderline(text: string, outer: string, limit = 4): number | null {
  if (!text.startsWith(outer)) return null;
  const lazy = /^( {0,3})(?:=+|--)[ \t]*$/.exec(text.slice(outer.length));
  return lazy && lazy[1]!.length < limit ? outer.length + lazy[1]!.length : null;
}

/** A line of dashes alone, after its containers' prefix: an empty item (one) or a rule (three or
 * more), which under a paragraph would underline it as a heading. */
const DASHES = /^ {0,3}-+[ \t]*$/;

/** A line that starts a block of its own, which ends a paragraph above it: an item, a heading, a
 * fence, a quote, a rule, or dashes or `=` alone. */
const STARTS_BLOCK =
  /^ {0,3}(?:[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|#{1,6}(?:[ \t]|$)|`{3}|~{3}|>|<|(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$|=+[ \t]*$)/;

/** Whether a line under a paragraph, read after its containers' prefix `rest`, is lazy text of it:
 * not blank and no start of a block. */
function lazyText(text: string, rest: string): boolean {
  const after = text.startsWith(rest) ? text.slice(rest.length) : text;
  return !/^[ \t]*$/.test(after) && !STARTS_BLOCK.test(after);
}

/** Where `block`'s first line of text starts in the text after `changes`, outside every marker. */
function textStartAfter(
  state: EditorState,
  changes: readonly TextChange[],
  block: Block,
): number | null {
  const first = state.doc.lineAt(block.text.from);
  const words = state.sliceDoc(block.text.from, first.to);
  if (!words) return null;
  const after = applyChanges(state.doc.toString(), changes);
  const from = minOf(changes.map((change) => change.from));
  for (let at = after.indexOf(words, from); at >= 0; at = after.indexOf(words, at + 1)) {
    const open = after.lastIndexOf('<!--', at);
    if (open < 0 || after.indexOf('-->', open) < at) return at;
  }
  return null;
}

/** Whether `at` stands in the new text of one of the author's own pending replacements. */
function inOwnChange(state: EditorState, at: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (!parsed || !me) return false;
  return parsed.marks.some(
    (mark) =>
      mark.kind === 'sub' &&
      mark.entry.by === me &&
      mark.segments.some(({ open, close }) => !!close && open.to <= at && close.from >= at),
  );
}

/**
 * Backspace at the start of a quote's text that stands in the author's own pending replacement (the
 * level a press before took off, #2359): the key as Track Changes off makes it on the newest view,
 * written as one replacement of the unit with the author's own folded into it, so that the presses
 * are one change, decided together. Null where the block is in no replacement of the author's, the
 * key does nothing untracked, or the replacement would take in or touch another person's mark or
 * comment.
 */
function levelInOwnChange(state: EditorState, block: Block): KeyEdit | null {
  if (!state.field(trackingField, false)) return null;
  const at = block.text.from;
  if (!inOwnChange(state, at)) return null;
  const text = state.doc.toString();
  const view = newestView(text);
  // The newest view, untracked, with the caret where the block's text starts in it.
  const plain = state.update({
    changes: { from: 0, to: state.doc.length, insert: view.text },
    selection: { anchor: view.map.fromSource(at) },
    effects: setTrackingEffect.of(false),
  }).state;
  const made = planBackspace(plain);
  if (!made || made.refusal !== undefined || made.changes.length === 0) return null;
  const edits: TextChange[] = [];
  plain.changes(made.changes).iterChanges((from, to, _a, _b, inserted) => {
    edits.push({ from, to, insert: inserted.toString() });
  });
  try {
    // A look-ahead's ids are thrown away: it draws them from a source of its own, which leaves the
    // editor's (a test's fixed ids) to the presses that write.
    const ctx = contextFor(state);
    if (lookingAhead > 0) ctx.random = (n) => crypto.getRandomValues(new Uint8Array(n));
    const done = widen(text, edits, ctx, true);
    if (done.held.length > 0 || done.touchingOthers.length > 0) return null;
    const from = minOf(done.changes.map((change) => change.from));
    const to = maxOf(done.changes.map((change) => change.to));
    if (othersMarkIn(state, from, Math.max(to, from + 1))) return null;
    const caret =
      textStartAfter(state, done.changes, block) ?? caretKeptInLine(state, done.changes, at);
    return {
      changes: done.changes,
      selection: EditorSelection.single(caret),
      userEvent: 'delete.backward.block',
      caretExact: caret,
      final: true,
    };
  } catch (error) {
    if (error instanceof Untrackable || error instanceof EditError) return null;
    throw error;
  }
}

/** How many presses ahead `nextPressWorks` is working out, to keep its look-ahead bounded. */
let lookingAhead = 0;

/**
 * Whether Backspace pressed again after `edit`, a level taken off in a replacement, takes the next
 * level off too. Where it then could not (another person's change at the replacement's edge), the
 * key writes the join it did before #2359, which a further press joins on: no press meets a refusal
 * the join would not.
 */
function nextPressWorks(state: EditorState, edit: KeyEdit): boolean {
  if (lookingAhead > 8) return true;
  const next = state.update({
    changes: edit.changes,
    selection: EditorSelection.single(edit.caretExact ?? edit.selection.main.head),
  }).state;
  const head = next.selection.main.head;
  const block = blockAt(next, head);
  if (!block || head !== textStart(next, block)) return true;
  if (!containerNodes(next, block).some((node) => node.name === 'Blockquote')) return true;
  // Outside the author's own replacement the key writes the join, as it always did.
  if (!inOwnChange(next, block.text.from)) return true;
  lookingAhead++;
  try {
    const level = levelInOwnChange(next, block);
    return !!level && nextPressWorks(next, level);
  } finally {
    lookingAhead--;
  }
}

/**
 * The first block of a quote in a quote, with Track Changes on: one level off, as Paragraph › Quote
 * writes it (format §2.6, "Quote levels"), a change of format drawn with nothing struck. The join
 * `unquote` writes began at the line above, and the old `> >` was drawn struck at its end (#2359).
 * Null where the format won't write it, or over another person's mark: the key writes the join,
 * as before.
 */
function innerQuoteLevel(state: EditorState, block: Block, nodes: SyntaxNode[]): KeyEdit | null {
  if (!state.field(trackingField, false)) return null;
  if (nodes.filter((node) => node.name === 'Blockquote').length < 2) return null;
  // On the file's first line the key asks, as it did (#248): the format's change has no place in
  // front of the quote there that a second press could take off again.
  if (state.doc.lineAt(block.lines.from).number === 1) return null;
  // Over another person's mark in the block, the format's change would hold it in its old text, a
  // fold (the same in Paragraph › Quote): the key writes the join, which keeps it.
  if (othersMarkIn(state, block.lines.from, block.lines.to)) return null;
  // The writer Paragraph › Quote uses (`writeFormat`'s own, 'tracked').
  try {
    const at = { from: block.text.from, to: block.text.from };
    const { changes, intent } = blockFormat(state, at, { kind: 'quote', on: false }, true);
    if (!changes.length) return null;
    // What the change replaces is the quote the block leaves, and may be the block above it too
    // (format §2.6): another person's mark or comment anywhere in it would go into its old text, a
    // fold. The key writes the join there, which keeps it live and theirs.
    const from = minOf(changes.map((change) => change.from));
    const to = maxOf(changes.map((change) => change.to));
    if (othersMarkIn(state, from, Math.max(to, from + 1))) return null;
    // The caret stays at the start of the block's text, in the new text: the first place past the
    // change's start where its first line stands outside a marker (the replacement's old text holds
    // it too).
    const caret =
      textStartAfter(state, changes, block) ?? caretKeptInLine(state, changes, block.text.from);
    return {
      changes,
      selection: EditorSelection.single(caret),
      userEvent: 'delete.backward.block',
      caretExact: caret,
      final: true,
      intent,
    };
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

/**
 * The first block of a quote taken out of it, one level: a block alone in its quote as the
 * format's block change, otherwise each of its lines' marker taken out, and the blank line under
 * it, as edits of the break. With `keep` (the default), lines that would underline its text out of
 * the quote are written so that they read as they did.
 */
function unquote(
  state: EditorState,
  block: Block,
  quote: SyntaxNode,
  keep = true,
  tracked = !!state.field(trackingField, false),
): KeyEdit {
  const { doc } = state;
  const userEvent = 'delete.backward.block';
  const blocks = quote.getChildren('Paragraph').length + countOtherBlocks(quote);
  const first = doc.lineAt(block.lines.from);
  let last = doc.lineAt(block.lines.to);
  const markOn = (line: Line): { from: number; to: number } | null => {
    // The quote's own marker on the line: lezer puts those of later lines in the paragraph.
    let found: { from: number; to: number } | null = null;
    tree(state, line.to).iterate({
      from: line.from,
      to: line.to,
      enter: (node) => {
        if (node.name !== 'QuoteMark' || node.from < line.from || node.to > line.to) return;
        let up = node.node.parent;
        while (up && up.name !== 'Blockquote') up = up.parent;
        if (up && up.from === quote.from && up.to === quote.to) {
          found = { from: node.from, to: node.to };
        }
      },
    });
    const mark = found as { from: number; to: number } | null;
    if (!mark) return null;
    const space = /[ \t]/.test(state.sliceDoc(mark.to, mark.to + 1)) ? 1 : 0;
    return { from: mark.from, to: mark.to + space };
  };
  const own = markOn(first);
  const outer = own ? state.sliceDoc(first.from, own.from) : '';
  // What the quote's containers write on its later lines: a list item's marker as spaces.
  const rest = outer.replace(/(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/g, (marker) =>
    ' '.repeat(marker.length),
  );
  // Out of the quote, a line of the block that has no `>` and is more of its text (a lazy `--`,
  // `===`, `=`) would underline its text as a heading, and so would dashes alone right under it (a
  // rule, or an empty item): the lazy line is written with a backslash in front, which keeps it
  // text, and the dashes get a blank line above them, which keeps them what they were, as for a
  // file's first list item (`lazyUnderline`, #1979, #1838).
  // Dashes alone on a line with no `>`, between lines of the quote (`> one⏎-⏎> two`), are an
  // empty item or a rule that ends the quote, which a quote goes on after; lezer reads a lone dash
  // as more of the paragraph (an empty item can't interrupt one) (#2060). The block ends above it,
  // and the dashes are kept as the dashes right under a quote are (below).
  let dashes: Line | null = null;
  for (let n = first.number + 1; n <= last.number; n++) {
    const line = doc.line(n);
    // (Read from the line: lezer may give the outer quote's `>` on it to this one.)
    if (
      lazyUnderline(line.text, rest) === null &&
      line.text.startsWith(rest) &&
      DASHES.test(line.text.slice(rest.length))
    ) {
      dashes = line;
      last = doc.line(n - 1);
      break;
    }
  }
  const underlines: number[] = [];
  let textEnd = first;
  for (let n = first.number + 1; n <= last.number; n++) {
    if (markOn(doc.line(n))) textEnd = doc.line(n);
  }
  if (keep && block.kind === 'paragraph') {
    for (let n = first.number + 1; n <= (dashes ? last.number : doc.lines); n++) {
      const line = doc.line(n);
      if (n <= textEnd.number && markOn(line)) continue;
      const at = lazyUnderline(line.text, rest);
      if (at !== null) underlines.push(line.from + at);
      // Past its own lines, only lazy lines are more of its text: an underline, or text that
      // starts no block, past which its dashes may still be (`> two⏎more⏎--`, review of #2085).
      if (n > textEnd.number) {
        if (at === null && !lazyText(line.text, rest)) break;
        textEnd = line;
      }
    }
  }
  const below = dashes ?? (textEnd.number < doc.lines ? doc.line(textEnd.number + 1) : null);
  const ruleBelow =
    keep &&
    block.kind === 'paragraph' &&
    below !== null &&
    (below === dashes || !markOn(below)) &&
    below.text.startsWith(rest) &&
    DASHES.test(below.text.slice(rest.length))
      ? below
      : null;
  const kept = underlines.length > 0 || ruleBelow !== null;
  if (blocks <= 1 && !kept) {
    const change = formatted(state, block.text.from, { kind: 'block', to: 'p' }, userEvent);
    if (change) return { ...change, caretAt: block.text.from };
  }
  const changes: ChangeSpec[] = [];
  const { prev } = neighbours(state, block);
  let before: string | null = null;
  if (own && prev) {
    // The first line's marker goes as a change of the break in front of it, which the format
    // writes as a join and a split; right under text of the block above, a blank line between.
    const between = isGapLine(state, doc.line(first.number - 1))
      ? state.sliceDoc(prev.lines.to, first.from)
      : `\n${blankOf(outer)}\n`;
    before = `${between}${outer}${state.sliceDoc(own.to, block.text.from)}`;
    changes.push({ from: prev.lines.to, to: block.text.from, insert: before });
  } else if (own) {
    changes.push(own);
  }
  for (let n = first.number + 1; n <= last.number; n++) {
    const change = markOn(doc.line(n));
    if (change) changes.push(change);
  }
  // The blank line under it ends the quote's first block; it stays blank, and the quote goes on
  // after it. With Track Changes on the format keeps its marker, which parts nothing: the quote
  // after it starts there.
  if (last.number < doc.lines && !tracked) {
    const under = doc.line(last.number + 1);
    if (BLANK.test(under.text) && under.from < quote.to) {
      const change = markOn(under);
      if (change) changes.push(change);
    }
  }
  for (const at of underlines) changes.push({ from: at, insert: '\\' });
  if (ruleBelow) changes.push({ from: ruleBelow.from, insert: `${blankOf(rest)}\n` });
  if (kept && tracked) {
    // A backslash alone, or a blank line, is no change the format writes beside the marks' removal:
    // the edit is one replacement of the lines at once, as the newest view reads them (#1838). Where
    // the format would write it otherwise, the key is made as before.
    const from = minOf(changes.map((change) => (change as { from: number }).from));
    const to = Math.max(last.to, (ruleBelow ?? textEnd).to);
    const mapped = state.changes(changes);
    const after = mapped.apply(doc);
    // The replacement ends with the lines it touches, or, where its closer would then stand on the
    // dashes and make them text (a paragraph above the quote, #2060), with the line or two after.
    const ends = [to];
    const lastLine = doc.lineAt(to).number;
    for (let n = lastLine + 1; n <= Math.min(doc.lines, lastLine + 2); n++)
      ends.push(doc.line(n).to);
    for (const end of ends) {
      const text = after
        .sliceString(mapped.mapPos(from, -1), mapped.mapPos(end, 1))
        .replace(MARKER, '');
      const widened = [{ from, to: end, insert: text }];
      if (
        trackedAsPlanned(state, widened, userEvent) &&
        !readsWorse(doc.toString(), trackedWrite(state, widened, userEvent))
      ) {
        return {
          ...edit(state, widened, block.text.from, userEvent),
          widenFirst: true,
          caretAfterText: {
            from,
            text: prev && before !== null && from === prev.lines.to ? before : `\n${outer}`,
          },
        };
      }
    }
    // Where the format would write it otherwise (the quote at the file's first line, which it
    // keeps, or a closer that could only stand on the dashes), the edit is never made without the
    // lines kept, which would make the heading: the person is asked to make it without tracking
    // (#1601), in words that say which.
    const untracked = unquote(state, block, quote, true, false);
    if (first.number === 1) return { ...nothing(state), refusal: DEEP_AT_START, untracked };
    return { ...nothing(state), refusal: SETEXT_JOIN, untracked };
  }
  if (before && prev) {
    return {
      ...edit(state, changes, block.text.from, userEvent),
      caretAfterText: { from: prev.lines.to, text: before },
    };
  }
  return edit(state, changes, block.text.from, userEvent, block.text.from);
}

/** The blocks of a quote other than its paragraphs, at its own level. */
function countOtherBlocks(quote: SyntaxNode): number {
  let n = 0;
  for (let child = quote.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'QuoteMark' && child.name !== 'Paragraph') n++;
  }
  return n;
}

/** The list item a block's first line is the marker line of, if any. */
function itemStartedBy(state: EditorState, block: Block, nodes: SyntaxNode[]): SyntaxNode | null {
  const item = nodes.at(-1);
  if (!item || item.name !== 'ListItem') return null;
  const mark = item.getChild('ListMark');
  if (!mark) return null;
  return state.doc.lineAt(mark.from).number === state.doc.lineAt(block.lines.from).number
    ? item
    : null;
}

/** The list item before `item` in its list. */
function itemBefore(item: SyntaxNode): SyntaxNode | null {
  for (let node = item.prevSibling; node; node = node.prevSibling) {
    if (node.name === 'ListItem') return node;
  }
  return null;
}

/**
 * Backspace at the start of a list item's text: an empty item goes (#204); the first item of a
 * nested list goes up a level, of a list at the top level out of the list; an item after another
 * loses its bullet first (`removeBullet`), and the next press joins it.
 */
function backspaceAtItem(
  state: EditorState,
  block: Block,
  item: SyntaxNode,
  nodes: SyntaxNode[],
  prev: Block | null,
): KeyEdit {
  const userEvent = 'delete.backward.block';
  if (isEmpty(state, block)) return removeEmpty(state, block, userEvent);
  if (!itemBefore(item)) {
    const parent = nodes.at(-2);
    if (parent?.name === 'ListItem') {
      // The items after it would become its children, and a numbered one other than 1 can't start a
      // list under its text: it would be text (#248, walk seed 332; #292): `outdent` keeps the
      // format's refusal and checks the rest itself.
      return outdent(state, block);
    }
    const out = outOfList(state, block, item, prev);
    // Another person's mark in the list: the tracked layer may refuse the plan for it (#1862).
    return othersMarkIn(state, block.lines.from, item.parent?.to ?? item.to)
      ? { ...out, othersNear: true }
      : out;
  }
  return removeBullet(state, block, prev) ?? joinOrMove(state, block, prev, userEvent);
}

/** Whether a mark's marker starts at `pos`. */
function startsWithMarker(state: EditorState, pos: number): boolean {
  const parsed = state.field(parsedField, false);
  return !!parsed?.marks.some((mark) =>
    mark.segments.some(({ open, close }) => open.from === pos || close?.from === pos),
  );
}

/**
 * The ladder's first press (design: block editing, Word's two presses): the bullet goes and the
 * text stays where it is, after the item above (or its last nested item): as a hard line break in
 * a tight list, as a second paragraph of that item in a loose one, at that item's text column in
 * the file's own indentation. The item's nested items become the item above's. Null where the
 * block above takes no line break or no text (a heading joins at once; code, a table: the caret
 * goes there), for the join or the move.
 */
function removeBullet(state: EditorState, block: Block, prev: Block | null): KeyEdit | null {
  if (!prev || prev.kind !== 'paragraph' || isEmpty(state, prev)) return null;
  // Another person's mark starts the text: with Track Changes off, a line break in front of it
  // would put its marker at the start of a line, which another reader takes for HTML. The
  // press joins at once (review I4).
  if (!state.field(trackingField, false) && startsWithMarker(state, block.text.from)) return null;
  const userEvent = 'delete.backward.block';
  const { doc } = state;
  const line = doc.lineAt(block.lines.from);
  const cont = continuation(state, prev);
  if (block.containers.at(-1)?.loose) {
    // A second paragraph of the item above: the marker becomes its indentation.
    const change = retype(line, block.text.from, cont);
    const before = `${state.sliceDoc(prev.lines.to, line.from)}${cont}`;
    return {
      ...edit(state, [change], block.text.from, userEvent),
      caretAfterText: { from: prev.lines.to, text: before },
    };
  }
  // A hard break at the end of the item above, the text on its next line.
  const before = `\\\n${cont}`;
  return {
    ...edit(
      state,
      [{ from: prev.lines.to, to: block.text.from, insert: before }],
      prev.lines.to,
      userEvent,
    ),
    caretAfterText: { from: prev.lines.to, text: before },
  };
}

/** The first item of a nested list, up one level: Shift-Tab's block change, or its plain edit. */
function outdent(state: EditorState, block: Block): KeyEdit {
  const userEvent = 'delete.backward.block';
  const change = formatted(
    state,
    block.text.from,
    { kind: 'indent', by: -1 },
    userEvent,
    OUTDENT_NUMBERED_CHILD,
  );
  if (change?.refusal) return change;
  // The format's own check is not exact, and not made at all where it refuses first (tabs, a
  // pending break), where the plain edit below was written: so the line after is looked at here.
  const words = absorbedBelow(state, itemsAround(state, block), change !== null);
  if (words) return { ...nothing(state), userEvent, refusal: words };
  if (change) return { ...change, caretAt: block.text.from };
  // The block doesn't stand alone for the format: its marker line takes its parent's indentation.
  const items = itemsAround(state, block);
  const own = items[0];
  const parent = items[1];
  if (!own || !parent) return nothing(state);
  const line = own.line;
  const from = line.from;
  // Past what stands before its marker: a quote's markers too, not only the white space.
  const markerAt = line.from + own.indent.length;
  // What is nested in the item moves up with it, as the format writes it: its text column moves
  // left by as many columns as the marker does, and a line left where it was would stand that much
  // further in, four columns or more, as text or code.
  const moved =
    columnAt(line.text, markerAt - line.from) - columnAt(parent.indent, parent.indent.length);
  const first = state.doc.lineAt(block.lines.to).number;
  const into = textOffset(state, own.node) - moved;
  const tracked = leaving(state, own.node, first, into);
  const under =
    moved <= 0
      ? []
      : state.field(trackingField, false)
        ? movedLines(state, tracked)
        : takeColumns(state, line.number + 1, state.doc.lineAt(own.node.to).number, moved);
  return edit(
    state,
    [{ from, to: markerAt, insert: parent.indent }, ...under],
    block.text.from,
    userEvent,
    block.text.from,
  );
}

/** The prefix and number of a numbered item on `line`, or of an empty item (no number): an item
 * that reads as text of a paragraph right above it, unless it is numbered 1. Null for any other
 * line. */
/**
 * `itemNumberedOn`, or a line of three or more dashes and nothing else (a rule under the item
 * now, an underline of the text above it once the item leaves its list), its prefix first: what
 * needs a blank line after the item's text when its marker goes. (Two dashes are text of the item.)
 */
function numberOrRuleOn(line: { text: string }): RegExpExecArray | null {
  return itemNumberedOn(line) ?? /^([ \t>]*)-{3,}[ \t]*$/.exec(line.text);
}

function itemNumberedOn(line: { text: string }): RegExpExecArray | null {
  return (
    /^([ \t>]*)(\d{1,9})[.)](?:[ \t]|$)/.exec(line.text) ??
    /^([ \t>]*)(?:[-+*]|(\d{1,9})[.)])[ \t]*$/.exec(line.text)
  );
}

/**
 * Whether a line right under a paragraph is more of its text as CommonMark reads it, a lazy line
 * after its containers' prefix `outer`: not blank, and nothing that can start a block there. Any
 * line that starts as a list item, a heading, a fence, a quote, HTML, a table or math, or is a
 * rule, is taken for a block, as the editor read it before; so is a line of dashes or `=` as far in
 * as the item's text (`offset`), its underline, and a line that holds a mark, which the key reads as
 * it did (#291).
 */
function continuesText(row: string, outer: string, offset: number): boolean {
  if (row.replace(MARKER, '') !== row || !row.startsWith(outer)) return false;
  if (/^[ \t]*$/.test(row.slice(outer.length))) return false;
  // Its indentation in columns, a tab to the next stop of four, as CommonMark counts it: `\t- b`
  // under `- a` is a sublist, not a lazy line.
  const white = /^[ \t]*/.exec(row.slice(outer.length))![0].length + outer.length;
  const indent = columnAt(row, white) - columnAt(row, outer.length);
  const rest = ' '.repeat(indent) + row.slice(white);
  // A line as far in as the item's text is the item's own, where a block starts after that far.
  const own = /^ */.exec(rest)![0].length >= offset;
  if (own && /^ *(?:=+|-+)[ \t]*$/.test(rest)) return false;
  return !/^ {0,3}(?:(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|[>|<]|\$\$|:::|([*_])[ \t]*(?:\1[ \t]*){2,}$|-[ \t]*-[ \t]*-[-\t ]*$)/.test(
    own ? rest.slice(offset) : rest,
  );
}

/**
 * The edit that brings an item's own setext underline in by the item's text offset, where it stands
 * four columns or more past the containers' prefix `outer`: out of the list, such a line could no
 * longer underline the text. The first line of `=` or of two dashes or more, from the line under
 * `first` to the one under `last`, as far in as the item's text and no more than three columns past
 * it.
 */
function ownUnderlineIn(
  state: EditorState,
  first: number,
  last: number,
  outer: string,
  item: SyntaxNode,
): ChangeSpec[] {
  const { doc } = state;
  const offset = textOffset(state, item);
  // (Right under the text's last line too: the editor's blocks end the text before it where a mark
  // starts the item's text.)
  for (let n = first + 1; n <= Math.min(last + 1, doc.lines); n++) {
    const row = doc.line(n).text;
    if (!row.startsWith(outer)) return [];
    const white = outer.length + /^[ \t]*/.exec(row.slice(outer.length))![0].length;
    if (!/^(?:=+|-{2,})[ \t]*$/.test(row.slice(white))) continue;
    const indent = columnAt(row, white) - columnAt(row, outer.length);
    if (indent < 4 || indent < offset || indent - offset > 3) return [];
    return takeColumns(state, n, n, offset);
  }
  return [];
}

/** An item's paragraph with the lazy lines under it that the editor's blocks leave out. */
function withLazyLines(state: EditorState, block: Block, item: SyntaxNode): Block {
  if (block.kind !== 'paragraph') return block;
  const { doc } = state;
  const first = doc.lineAt(block.lines.from);
  const outer = state.sliceDoc(first.from, block.containers.at(-1)?.prefix.from ?? first.from);
  const offset = textOffset(state, item);
  let end = doc.lineAt(block.lines.to);
  while (end.number < doc.lines && continuesText(doc.line(end.number + 1).text, outer, offset)) {
    end = doc.line(end.number + 1);
  }
  if (end.to === block.lines.to) return block;
  return { ...block, text: { ...block.text, to: end.to }, lines: { ...block.lines, to: end.to } };
}

/**
 * The first item of a list at the top level, out of the list: a paragraph. A one-item list as the
 * format's block change; otherwise the break and the item's marker replaced by a blank line, as a
 * substitution of the break. A blank line goes above it under other text (a lazy line otherwise),
 * and after it where the next item is numbered other than 1.
 */
function outOfList(
  state: EditorState,
  taken: Block,
  item: SyntaxNode,
  above: Block | null,
): KeyEdit {
  const plan = outOfListPlan(state, taken, item, above);
  // With Track Changes on, where the item's later paragraph needs a backslash or a blank line
  // (#2062), the marker's removal and those lines are one decision: the marks the plan's finer form
  // writes share a group, so that no order of decisions takes the marker out and leaves the line
  // that would underline the paragraph (the second look at #2146). The edit is final as the tracked
  // layer writes it with the group, where that reads as planned. In a quote the format writes the
  // finer form otherwise: the marker's removal and those lines are one replacement of the list,
  // written at once, as for the item's first paragraph (#1838). Beside a mark in the item's lines
  // (another person's or the author's own), a replacement that took their markers in would write
  // them as the author's text: the key keeps the item, in its words, as it does elsewhere for this
  // Backspace (the review of #2146).
  if (
    plan.refusal !== undefined ||
    plan.final ||
    !state.field(trackingField, false) ||
    !tailFixes(state, item, taken)
  ) {
    return plan;
  }
  const line = state.doc.lineAt(taken.lines.from);
  const outer = state.sliceDoc(line.from, taken.containers.at(-1)!.prefix.from);
  // (The item's lines and the line under them, where a blank line goes above a rule.)
  const last = state.doc.lineAt(item.to).number;
  const lines = state.sliceDoc(line.from, state.doc.line(Math.min(last + 1, state.doc.lines)).to);
  const marked = lines.replace(MARKER, '') !== lines;
  const userEvent = 'delete.backward.block';
  const tr = state.update({
    changes: plan.changes,
    userEvent,
    annotations: [
      editGroupAnnotation.of(true),
      ...(plan.widenFirst ? [widenFirstAnnotation.of(true)] : []),
    ],
  });
  const planned = state.changes(plan.changes).apply(state.doc).toString();
  const read = (text: string) => newestView(text).text.replace(/\n+$/, '');
  if (
    !wasHeld(tr) &&
    !tr.effects.some((effect) => effect.is(refusedEditEffect)) &&
    read(tr.newDoc.toString()) === read(planned)
  ) {
    const written: TextChange[] = [];
    tr.changes.iterChanges((from, to, _a, _b, insert) => {
      written.push({ from, to, insert: insert.toString() });
    });
    const caret = caretInFront(state, tr.newDoc.toString(), tr.changes, taken, written);
    return {
      changes: written,
      selection: EditorSelection.single(caret),
      userEvent,
      final: true,
      caretExact: caret,
    };
  }
  if (marked) return { ...nothing(state), refusal: FIRST_NUMBERED };
  const ranges = plan.changes.map((c) => c as { from: number; to?: number });
  const from = minOf(ranges.map((c) => c.from));
  const to = maxOf(ranges.map((c) => c.to ?? c.from));
  const mapped = state.changes(plan.changes);
  const text = mapped
    .apply(state.doc)
    .sliceString(mapped.mapPos(from, -1), mapped.mapPos(to, 1))
    .replace(MARKER, '');
  const widened = [{ from, to, insert: text }];
  if (!trackedAsPlanned(state, widened, userEvent)) return plan;
  // The caret at the start of the text, after the opener's line where the replacement starts on
  // the item's line, or after the break written in front of it under a block.
  const after = mapped
    .apply(state.doc)
    .sliceString(mapped.mapPos(from, -1), mapped.mapPos(taken.text.from, 1));
  return {
    ...edit(state, widened, taken.text.from, userEvent),
    widenFirst: true,
    caretAfterText: { from, text: from >= line.from ? `\n${outer}${after}` : after },
  };
}

/**
 * Where the caret goes in front of the item's text in the file a final write makes: on its line of
 * the newest text, or, where that can't be told (under front matter), at the first place after the
 * item's line where its first line's text stands outside every marker.
 */
function caretInFront(
  state: EditorState,
  after: string,
  changes: ChangeSet,
  taken: Block,
  written: TextChange[],
): number {
  const line = state.doc.lineAt(taken.lines.from);
  const want = state.sliceDoc(taken.text.from, line.to);
  const kept = caretKeptInLine(state, written, taken.text.from);
  if (after.startsWith(want, kept)) return kept;
  const markers = [...after.matchAll(MARKER)].map((m) => [m.index, m.index + m[0].length]);
  let at = changes.mapPos(line.from, -1);
  for (;;) {
    const found = after.indexOf(want, at);
    if (found === -1) return kept;
    const inside = markers.find(([from, to]) => found >= from! && found < to!);
    if (!inside) return found;
    at = inside[1]!;
  }
}

function outOfListPlan(
  state: EditorState,
  taken: Block,
  item: SyntaxNode,
  above: Block | null,
): KeyEdit {
  const userEvent = 'delete.backward.block';
  const { doc } = state;
  // The item's text as CommonMark reads it, with its lazy lines: the editor's blocks end a task
  // item's text at its first line (the parse's `Task` is no block of theirs), and a paragraph whose
  // first line starts with a mark's marker at that line (it reads as an HTML line). Out of the list,
  // a lazy line there that would underline the text once the marker goes is written to stay text,
  // as in an item read whole (#1952's review: the key wrote a heading the person didn't make).
  const block = withLazyLines(state, taken, item);
  // Front matter is no block of the body: the line right under its closing `---` is the body's
  // first, as the file's first line is, and no blank line goes between (#291). Under it with no
  // blank line, the edit took the front matter's closing line break, which the format leaves to
  // the person.
  // (Closed by `...`, the line under it reads on from the front matter's text in a reader that
  // knows no front matter: it keeps the blank line, and the question, as before.)
  const matter =
    above?.kind === 'front-matter' && /^---[ \t]*$/.test(doc.lineAt(above.lines.to).text);
  const prev = matter ? null : above;
  const ownEnd = ownLines(state, block, item);
  // A line below that a pending change empties would follow the text as an underline (#292).
  if (readsOtherwiseBelow(state, ownEnd)) {
    return { ...nothing(state), refusal: BELOW_CHANGES };
  }
  const list = item.parent;
  // A one-item list is the format's block change, which writes nothing for the line below: a number
  // other than 1 there is text of the paragraph once the item is one (the key writes the blank line
  // that keeps it apart), so it takes the way of a longer list.
  const underItem = ownEnd;
  const below = underItem.number < doc.lines ? doc.line(underItem.number + 1).text : '';
  const alone =
    (list?.getChildren('ListItem').length ?? 0) <= 1 &&
    (BLANK.test(below) || !readingsOf(below).some(Boolean));
  // The item's own setext underline four columns in or more (`- a⏎    --`, `- a⏎\t===`) would be
  // text of the paragraph out of the list, and the heading gone: it comes in by the item's offset,
  // as what stood in the item does (#2054's review). The format's block change writes it as it is,
  // so the key writes it here.
  const firstLine = doc.lineAt(block.lines.from);
  const underlineAt = ownUnderlineIn(
    state,
    firstLine.number,
    ownEnd.number,
    state.sliceDoc(firstLine.from, block.containers.at(-1)!.prefix.from),
    item,
  );
  // Beside another person's mark in the list, Track Changes on, the format writes the list's
  // replacement in its own form, which keeps the underline where it was: the key keeps the item, in
  // its words, as before.
  if (
    underlineAt.length > 0 &&
    state.field(trackingField, false) &&
    othersMarkIn(state, block.lines.from, item.parent?.to ?? item.to)
  ) {
    return { ...nothing(state), refusal: FIRST_NUMBERED };
  }
  if (alone && underlineAt.length === 0) {
    const change = formatted(state, block.text.from, { kind: 'block', to: 'p' }, userEvent);
    if (change) return { ...change, caretAt: block.text.from };
  }
  const line = doc.lineAt(block.lines.from);
  const own = block.containers.at(-1)!;
  // What stood in the item moves out of it with the paragraph, by the item's own offset.
  const under = leaving(state, item, ownEnd.number);
  // The first line of the file, Track Changes on: the format takes the marker out as a change of
  // its own, and the lines below it, up to a blank line, must not turn into text of this one or
  // make a heading of it (an item that can't interrupt a paragraph: numbered other than 1, or
  // empty; an underline), which the format's reading of them would also differ on (#248).
  const bodyFirst =
    line.number === 1 || (matter && doc.lineAt(above.lines.to).number === line.number - 1);
  // (An item numbered other than 1, or an empty one, right under it takes the blank line below, in
  // one replacement of the item's line, which the format writes as a replacement of the list where
  // no finer form reads alike: the lines below are the list's then, #291.)
  // Only an item of its own list, at its own column: a number further in is text of this item's
  // paragraph to CommonMark (it can't interrupt it), which the editor's parse may read as a
  // sublist, and the line keeps the item, as before (`1. a⏎   2. b⏎      - c`).
  // A line of dashes right under it (`---`, a rule under the item, #291) would be the underline of
  // the paragraph the item's text becomes, a heading: the blank line keeps it a rule, as it was.
  // A rule indented one to three spaces, short of the item's text, is one too (#1838): out of the
  // list, it would underline the text as well.
  const outer = state.sliceDoc(line.from, own.prefix.from);
  // The end of the item's text as the newest view reads it: lines right under it that can only be
  // more of its text (`--`, `===`, `=`: lazy, never a rule or an item), which the parse ends the paragraph
  // before where a mark starts the item's text (`- <!--ins-->one⏎--` reads as an HTML line, #1838).
  let textEnd = ownEnd;
  while (block.kind === 'paragraph' && textEnd.number < doc.lines) {
    const row = doc.line(textEnd.number + 1);
    // (A line as far in as the item's text is its own, an underline that makes the item a heading.)
    if (lazyUnderline(row.text, outer, textOffset(state, item)) === null) break;
    textEnd = row;
  }
  const numberBelow =
    textEnd.number < doc.lines ? numberOrRuleOn(doc.line(textEnd.number + 1)) : null;
  const ruleIndent =
    numberBelow !== null && numberBelow[2] === undefined && numberBelow[1]!.startsWith(outer)
      ? numberBelow[1]!.slice(outer.length)
      : null;
  const blankBelow =
    numberBelow !== null &&
    numberBelow[2] !== '1' &&
    (numberBelow[1] === outer ||
      (ruleIndent !== null &&
        /^ {1,3}$/.test(ruleIndent) &&
        ruleIndent.length < textOffset(state, item) &&
        /-{3,}[ \t]*$/.test(doc.line(textEnd.number + 1).text)));
  // Lines of the item's own paragraph that would underline its text once the bullet goes (`--`,
  // `===`, a lazy line of the item that a rule's dashes or an item's marker are not): each is
  // written with a backslash in front, which keeps it text, as it reads in the item (#1838), under
  // front matter too (#1952).
  const underlines: number[] = [];
  if (block.kind === 'paragraph') {
    for (let n = line.number + 1; n <= textEnd.number; n++) {
      const row = doc.line(n);
      const at = lazyUnderline(row.text, outer);
      if (at !== null) underlines.push(row.from + at);
    }
  }
  // A pending change in the lines the replacement takes in is no part of it: the format holds a list
  // with one only as several lists, not a paragraph and a list (the review of #1754), and the key
  // keeps the item, in its own words, as before.
  if (
    blankBelow &&
    !prev &&
    bodyFirst &&
    state.field(trackingField, false) &&
    holdsOthersChange(state, line.from, doc.line(textEnd.number + 1).to)
  ) {
    return { ...nothing(state), refusal: FIRST_NUMBERED };
  }
  let ruleUnder = false;
  // A line under the item that would read as more of its text once the marker goes, as the format's
  // finer form writes it (a heading item's own underline, a sublist's lines, a lazy line in a quote,
  // #1952): the marker's removal is written as the list's replacement at once (below).
  let whole = false;
  if (!prev && !blankBelow && state.field(trackingField, false)) {
    for (let n = line.number + 1; n <= doc.lines; n++) {
      const row = doc.line(n).text;
      if (/^[ \t>]*$/.test(row)) break;
      // Escaped, it stays text (above).
      if (underlines.includes(doc.line(n).from + /^[ \t>]*/.exec(row)![0].length)) continue;
      // The next item that starts a list of its own, at this one's column: the lines under it are
      // its own, and read as they did (a rule under the second item, #1838).
      if (
        n > textEnd.number &&
        row.startsWith(outer) &&
        /^(?:[-+*]|1[.)])[ \t]+\S/.test(row.slice(outer.length))
      ) {
        // A rule or an underline among them is one the format won't take the marker out above
        // alone: the key writes the list's replacement at once (below).
        for (let m = n + 1; m <= doc.lines && !/^[ \t>]*$/.test(doc.line(m).text); m++) {
          if (/^[ \t>]*(?:=+|-{2,}|[*_]{3,})[ \t]*$/.test(doc.line(m).text)) ruleUnder = true;
        }
        break;
      }
      // (Only an item that opens alone on its line: under another item's marker there, `- - a`, the
      // key asks, as before.)
      if (bodyFirst && readsAsText(row)) {
        if (!/^[ \t>]*$/.test(outer)) return { ...nothing(state), refusal: FIRST_NUMBERED };
        whole = true;
      }
      // A line of the author's own pending marks and nothing else (their insertion of a line
      // break, `- a⏎<ins>⏎</ins>2. b`), or with them in front of text that would join this one:
      // the list's replacement would fold it in and lose the break, so that the item below read
      // as text of this one. The key keeps the item, as before, at the file's first line and
      // under front matter, with a blank line after it or not; beside another person's mark the
      // format refuses it in its own words (#1759).
      const plain = row.replace(MARKER, '');
      if (
        plain !== row &&
        (/^[ \t>]*$/.test(plain) || readsAsText(plain)) &&
        onlyOwnMarks(state, doc.line(n).from, doc.line(n).to)
      ) {
        return { ...nothing(state), refusal: FIRST_NUMBERED };
      }
    }
  }
  const changes: ChangeSpec[] = [];
  // Whether the backslashes are in a change that takes in their lines already.
  let folded = false;
  const lineAbove = line.number > 1 ? doc.line(line.number - 1) : null;
  let before: string | null = null;
  if (prev && lineAbove && !isGapLine(state, lineAbove)) {
    // Right under the block above: a blank line between, in the same edit as the marker.
    before = `\n${blankOf(outer)}\n${outer}`;
    changes.push({ from: prev.lines.to, to: block.text.from, insert: before });
  } else {
    // The item's marker goes, which the format writes as a substitution of the break.
    changes.push({ from: own.prefix.from, to: block.text.from });
    if (prev) before = state.sliceDoc(prev.lines.to, own.prefix.from);
  }
  // The underline brought in (above), unless it is among the lines under the item's own, which move
  // by the same offset with them.
  const underlineIn = ownUnderlineIn(state, line.number, textEnd.number, outer, item).filter(
    (c) => !under.needed || doc.lineAt((c as { from: number }).from).number <= ownEnd.number,
  );
  // The next item, numbered other than 1, right under it would be read into the paragraph.
  const last = textEnd;
  if (last.number < doc.lines) {
    const number = numberOrRuleOn(doc.line(last.number + 1));
    if (number && number[2] !== '1') {
      // The first line of the file, Track Changes on: the format takes the marker out as a change
      // of its own, and has no place for the blank line that this item's number needs after it
      // (a line break before a numbered item, which is a line of its list: #248).
      let first = changes[0] as { from: number; to: number; insert?: string };
      // The marker's removal and the blank line are one change with the break above, as the
      // format writes the block's change.
      if (prev && first.insert === undefined) {
        first = {
          from: prev.lines.to,
          to: first.to,
          insert: state.sliceDoc(prev.lines.to, first.from),
        };
      }
      const words = holdsOthersChange(state, first.from, last.to);
      if (words && !state.field(trackingField, false)) return { ...nothing(state), refusal: words };
      if (words) {
        changes.push({ from: last.to + 1, insert: `${blankOf(number[1]!)}\n` });
      } else {
        // The lines it takes in are written with the backslashes (above) in them, and the item's
        // own underline brought in (below).
        const inside = state.changes([
          ...underlines
            .filter((p) => p >= first.to && p < last.to)
            .map((at) => ({ from: at, insert: '\\' })),
          ...underlineIn,
        ]);
        const escaped = {
          ...first,
          to: last.to,
          insert: `${first.insert ?? ''}${inside
            .apply(doc)
            .sliceString(inside.mapPos(first.to, -1), inside.mapPos(last.to, 1))}`,
        };
        changes[0] = withBlankAfter(state, escaped, last.to, blankOf(number[1]!));
        folded = true;
      }
    }
  }
  if (!folded) for (const at of underlines) changes.push({ from: at, insert: '\\' });
  if (!folded) pushAll(changes, underlineIn);
  // The item's last block, a paragraph after its first (#2062), moves out of the list with it: a
  // lazy `--` or `===` in it is written with a backslash, and a rule right under it gets a blank line
  // above, as for the item's first paragraph (#1838): out of the list, either would underline it.
  const tail = tailFixes(state, item, block);
  if (tail) {
    const tracked = state.field(trackingField, false);
    const escapes = tail.escapes.map((at) => ({ from: at, insert: '\\' }));
    const blank =
      tail.blankAt === null ? [] : [{ from: tail.blankAt, insert: `\n${blankOf(outer)}` }];
    if (tracked && under.replace) {
      // The moved lines are one replacement (`leaving`), which takes these in.
      const all = state.changes([...under.changes, ...escapes, ...blank]);
      const { from, to } = under.replace as { from: number; to: number };
      under.replace = {
        from,
        to,
        insert: all.apply(doc).sliceString(all.mapPos(from, -1), all.mapPos(to, 1)),
      };
    } else if (tracked && escapes.length) {
      // A backslash alone on a line of syntax is no change the format writes: the paragraph's text
      // up to the last line it touches is one replacement, with them in (and the blank line).
      // It starts after the last mark's marker in front of those lines (a mark is no text the
      // replacement may write again), where text is left on that line to replace.
      const escLine = doc.lineAt(minOf(tail.escapes)).from;
      let from = tail.textFrom;
      for (const found of state.sliceDoc(from, escLine).matchAll(MARKER)) {
        from = tail.textFrom + found.index + found[0].length;
      }
      if (from >= escLine - 1) from = tail.textFrom;
      const to = Math.max(doc.lineAt(maxOf(tail.escapes)).to, tail.blankAt ?? 0);
      const inner = state.changes([...escapes, ...blank]);
      changes.push({ from, to, insert: inner.apply(doc).sliceString(from, inner.mapPos(to, 1)) });
    } else {
      pushAll(changes, escapes);
      pushAll(changes, blank);
    }
  }
  // With Track Changes on, a backslash alone on a line of syntax is no change the format writes:
  // the marker's removal and the item's own lines are one replacement, which it writes as a
  // replacement of the list at once (`widenFirst`), where its finer form would keep the marker as
  // the prefix of the text typed over it (format §3.4) (#1838).
  const widenFirst =
    state.field(trackingField, false) && (underlines.length > 0 || ruleUnder || whole);
  if (widenFirst && !folded) {
    const mapped = state.changes(changes);
    const from = minOf(changes.map((c) => (c as { from: number }).from));
    const to = textEnd.to;
    // The new text is what the newest view reads there: another person's marks in the lines stay
    // in the replacement's old text, which the format holds them in, never copied as text.
    const text = mapped
      .apply(doc)
      .sliceString(mapped.mapPos(from, -1), mapped.mapPos(to, 1))
      .replace(MARKER, '');
    const widened = [{ from, to, insert: text }];
    // Where the format would still write it otherwise than the newest view of the plan reads (it
    // keeps the marker as the prefix of the text typed over it, format §3.4, under another
    // person's mark in the list, #1952), the key keeps the item, in its words, as before.
    if (!trackedAsPlanned(state, widened, userEvent))
      return { ...nothing(state), refusal: FIRST_NUMBERED };
    changes.length = 0;
    pushAll(changes, widened);
  }
  const moving = movedLines(state, under);
  if (moving.length && prev && state.field(trackingField, false)) {
    // Under a block, the marker's removal is a substitution of the break before it, which a
    // second edit right after can't be written beside: one replacement from the break to the end
    // of the item's lines.
    const all = [...changes, ...moving];
    const starts = all.map((c) => (c as { from: number }).from);
    const from = Math.min(prev.lines.to, minOf(starts));
    const to = (moving[0] as { to: number }).to;
    const after = state.update({ changes: all });
    const mapped = state.changes(all);
    changes.length = 0;
    changes.push({
      from,
      to,
      insert: after.state.doc.sliceString(mapped.mapPos(from, -1), mapped.mapPos(to, 1)),
    });
  } else {
    pushAll(changes, moving);
  }
  // The list's replacement written at once has its opener alone on its line, in front of the new
  // text: the caret goes to the start of that text, after the first line break and the quote's
  // prefix, as for the numbered item below (#291, #1838).
  if (widenFirst && !folded) {
    const from = minOf(changes.map((c) => (c as { from: number }).from));
    // Under a block, after the break the key wrote in front of the text.
    const text = prev && before !== null && from === prev.lines.to ? before : `\n${outer}`;
    return {
      ...edit(state, changes, block.text.from, userEvent),
      widenFirst,
      caretAfterText: { from, text },
    };
  }
  // In front of the text, however the format writes the break: right after the break's line
  // breaks, which a marker's payload never holds as they are.
  if (before && prev) {
    return {
      ...edit(state, changes, block.text.from, userEvent),
      caretAfterText: { from: prev.lines.to, text: before },
      ...(widenFirst ? { widenFirst } : {}),
    };
  }
  const done = {
    ...edit(state, changes, block.text.from, userEvent, block.text.from),
    ...(widenFirst ? { widenFirst } : {}),
  };
  // With no block above, the marker's removal and the blank line after are one replacement of the
  // item's first line to its end, and the text starts where the replacement does: the caret, an
  // interior point of it, would map to its end (review I1).
  const [first] = changes;
  if (!prev && first && typeof first === 'object' && 'to' in first && first.to !== undefined) {
    if (first.to > block.text.from && 'insert' in first) {
      const rest = { ...done };
      delete rest.caretAt;
      // At the body's first line with Track Changes on, the item numbered other than 1 below takes
      // the blank line, and the format writes the replacement of the list, whose opener stands
      // alone on its line in front of the new text: the caret goes to the start of that text,
      // after the first line break and the quote's prefix (#291). (Kept from the replacement's
      // end, it would stand after the text, in front of the new blank line.)
      if (blankBelow && bodyFirst && state.field(trackingField, false)) {
        return {
          ...rest,
          selection: EditorSelection.single(first.from),
          caretAfterText: { from: first.from, text: `\n${outer}` },
        };
      }
      return {
        ...rest,
        selection: EditorSelection.single(first.from),
        caretBefore: block.text.from,
      };
    }
  }
  return done;
}

/** Text at a line's start that reads as a block's marker after a line break. */
const MARKER_LIKE = /^(?:\d{1,9}[.)]|[-+*]|#{1,6}|>)(?:[ \t]|$)/;

/**
 * Delete at the end of a line of a paragraph's text (or a setext heading's), above another line of
 * it, a soft or a hard line break: the line break goes with the next line's container prefix, its
 * quote markers and the indentation in front of its text, which would otherwise stand in the text
 * (`> - one‸⏎>   two` gives `> - onetwo`, as `one‸⏎two` gives `onetwo`, #2079). Null where the next
 * line has no prefix: the plain Delete of the line break is right (`softBreakJoin`).
 */
function deleteSoftBreak(state: EditorState, block: Block, head: number): KeyEdit | null {
  const line = state.doc.lineAt(head);
  if (head !== line.to) return null;
  return softBreakJoin(state, block, line.number, 'delete.forward.block');
}

/**
 * Backspace at the start of a line's text after its prefix, a line of a paragraph's text (or a
 * setext heading's) below another line of it: the mirror of Delete at the end of the line above
 * (`deleteSoftBreak`), which joins the two lines. CodeMirror's Markdown Backspace took the prefix
 * off and left a lazy line that reads the same, a press with nothing to see (the review of #2164).
 * Null on a line with no prefix, where the plain Backspace is right, or on the text's first line.
 */
function backspaceSoftBreak(state: EditorState, block: Block, head: number): KeyEdit | null {
  const line = state.doc.lineAt(head);
  if (line.from <= block.text.from || line.number < 2) return null;
  if (head !== line.from + /^(?:[ \t]*>)*[ \t]*/.exec(line.text)![0].length) return null;
  return softBreakJoin(state, block, line.number - 1, 'delete.backward.block');
}

/**
 * The join of the line `number` of `block`'s text with the line after it, the break and the next
 * line's prefix deleted, the caret where the two meet. Where the next line has no prefix and its
 * text starts as a marker would (`2. more`, a lazy line), the break alone goes: the format reads a
 * break as taking the next line's marker with it (format §3.4), which this text only looks like,
 * so with Track Changes on the deletion is written as a replacement that keeps it (the review of
 * #2164). Null elsewhere where the next line has no prefix, or nothing but its prefix.
 */
function softBreakJoin(
  state: EditorState,
  block: Block,
  number: number,
  userEvent: 'delete.forward.block' | 'delete.backward.block',
): KeyEdit | null {
  if (block.kind !== 'paragraph' && !(block.kind === 'heading' && block.setext)) return null;
  const { doc } = state;
  if (number >= doc.lines) return null;
  const at = doc.line(number).to;
  const below = doc.line(number + 1);
  if (below.from > block.text.to || at < block.text.from) return null;
  const prefix = /^(?:[ \t]*>)*[ \t]*/.exec(below.text)![0].length;
  if (prefix === below.length) return null;
  const tracking = state.field(trackingField, false);
  const marker = prefix > 0 ? '' : MARKER_LIKE.exec(below.text)?.[0];
  if (marker === undefined) return null;
  const change =
    prefix > 0
      ? { from: at, to: below.from + prefix }
      : tracking
        ? { from: at, to: below.from + marker.length, insert: marker }
        : { from: at, to: below.from };
  // The caret is placed after the tracked layer's write (`caretAt`) only where that write can put
  // hidden text beside it: with Track Changes on, or a marker on the two lines. Elsewhere the plain
  // deletion leaves it where the selection maps, and the key costs no second look at the state
  // (the review of #2164: 8 ms more on a 1 MB file with Track Changes off).
  const line = doc.line(number);
  const hidden =
    tracking ||
    state.sliceDoc(line.from, below.to).replace(MARKER, '') !== state.sliceDoc(line.from, below.to);
  return hidden ? edit(state, [change], at, userEvent, at) : edit(state, [change], at, userEvent);
}

/**
 * What a later paragraph of an item, its last block, needs once the item leaves its list with its
 * first paragraph (#2062): the offsets of its lazy `--` or `===` lines, which would underline it,
 * where a backslash keeps them text; and the end of its last line where a rule stands right under
 * it, which would underline it too, and a blank line keeps a rule. Null where the item's last
 * block is anything else, or its first paragraph, `block`.
 */
function tailFixes(
  state: EditorState,
  item: SyntaxNode,
  block: Block,
): { escapes: number[]; blankAt: number | null; textFrom: number } | null {
  let last: SyntaxNode | null = null;
  for (let child = item.lastChild; child; child = child.prevSibling) {
    if (child.name !== 'ListMark' && child.name !== 'Task') {
      last = child;
      break;
    }
  }
  if (last?.name !== 'Paragraph') return null;
  const { doc } = state;
  const first = doc.lineAt(last.from);
  const line = doc.lineAt(block.lines.from);
  if (first.number <= line.number) return null;
  const outer = state.sliceDoc(line.from, block.containers.at(-1)!.prefix.from);
  const offset = textOffset(state, item);
  const escapes: number[] = [];
  const end = doc.lineAt(last.to);
  for (let n = first.number + 1; n <= end.number; n++) {
    const row = doc.line(n);
    const at = lazyUnderline(row.text, outer, offset);
    if (at !== null) escapes.push(row.from + at);
  }
  const next = end.number < doc.lines ? doc.line(end.number + 1).text : '';
  const rule = next.startsWith(outer) && /^ {0,3}-{3,}[ \t]*$/.test(next.slice(outer.length));
  return escapes.length || rule
    ? { escapes, blankAt: rule ? end.to : null, textFrom: last.from }
    : null;
}

/**
 * Where an ATX heading's closing run starts, with the spaces in front of it (`# Above. #`: at the
 * space after `Above.`), or null where the heading has none: no run of `#` after a space ends its
 * line, or nothing of the heading's text stands before it (`# #`, an empty heading).
 */
function closingRunFrom(state: EditorState, block: Block): number | null {
  if (block.kind !== 'heading' || block.setext) return null;
  const line = state.doc.lineAt(block.lines.to);
  if (block.text.from < line.from) return null;
  const run = /[ \t]+#+[ \t]*$/.exec(line.text);
  if (!run) return null;
  const at = line.from + run.index;
  return at > block.text.from ? at : null;
}

/** Joins `block` onto the block above, or moves the caret into a block above that takes no text. */
function joinOrMove(
  state: EditorState,
  block: Block,
  prev: Block | null,
  userEvent: 'delete.backward.block',
): KeyEdit {
  if (!prev) return nothing(state);
  // Front matter, and a block drawn as nothing (an HTML comment): nothing joins into it.
  if (prev.kind === 'front-matter' || onlyHidden(state, prev.lines.from, prev.lines.to)) {
    return nothing(state);
  }
  if (NO_TEXT.has(prev.kind)) return moveTo(endOfNoText(state, prev));
  if (prev.kind === 'rule') {
    // The rule goes, with the break above it (the format deletes a rule only with a break), or
    // under it when it is the first block.
    const { prev: before } = neighbours(state, prev);
    const change = before
      ? { from: before.lines.to, to: prev.lines.to }
      : { from: prev.lines.from, to: block.lines.from };
    return edit(state, [change], block.text.from, userEvent, block.text.from);
  }
  if (isEmpty(state, prev)) {
    // The empty block above goes; this one keeps its kind.
    const { prev: before } = neighbours(state, prev);
    const from = before ? before.lines.to : prev.lines.from;
    const to = before ? prev.lines.to : block.lines.from;
    return edit(state, [{ from, to }], block.text.from, userEvent, block.text.from);
  }
  return join(state, prev, block, userEvent);
}

/** Backspace in the open empty paragraph, without a Return to take back: it goes. */
function backspaceInOpen(state: EditorState): KeyEdit | null {
  const open = openBlock(state)!;
  const line = state.doc.lineAt(open.empty.from);
  for (let n = line.number - 1; n >= 1; n--) {
    const above = state.doc.line(n);
    if (isGapLine(state, above)) continue;
    const block = blockAt(state, above.to);
    if (!block) break;
    return {
      ...moveTo(NO_TEXT.has(block.kind) ? endOfNoText(state, block) : textEnd(state, block)),
      close: true,
    };
  }
  return deleteInOpen(state);
}

/** Delete in the open empty paragraph: it goes, and the caret goes to the next block's start. */
function deleteInOpen(state: EditorState): KeyEdit | null {
  const open = openBlock(state)!;
  const line = state.doc.lineAt(open.empty.from);
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const below = state.doc.line(n);
    if (isGapLine(state, below)) continue;
    const block = blockAt(state, below.from);
    if (!block) break;
    return {
      ...moveTo(NO_TEXT.has(block.kind) ? block.text.from : textStart(state, block)),
      close: true,
    };
  }
  return { ...nothing(state), close: true };
}

/**
 * The start of the text of the first block after the caret's line: where Delete in an empty
 * paragraph puts the caret, once the paragraph is gone.
 */
export function nextTextStart(state: EditorState): number | null {
  const line = state.doc.lineAt(state.selection.main.head);
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const below = state.doc.line(n);
    if (isGapLine(state, below)) continue;
    const block = blockAt(state, below.from);
    if (!block) return null;
    return NO_TEXT.has(block.kind) ? block.text.from : textStart(state, block);
  }
  return null;
}

/** Whether a position is in the open empty paragraph. */
function inOpen(state: EditorState, head: number): boolean {
  const open = openBlock(state);
  return !!open && head >= open.empty.from && head <= open.empty.to;
}

/**
 * The fenced code's content lines, from the line after its opening fence to the line before its
 * closing one; null for code without fences.
 */
function fencedContent(state: EditorState, block: Block): { first: Line; last: Line } | null {
  const { doc } = state;
  const open = doc.lineAt(block.lines.from);
  if (!/^[ \t>]*(?:[-*+] |\d{1,9}[.)] )?[ \t]*(?:`{3,}|~{3,})/.test(open.text)) return null;
  const end = doc.lineAt(block.lines.to);
  const closed = end.number > open.number && /^[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(end.text);
  const lastN = closed ? end.number - 1 : end.number;
  if (lastN <= open.number) return { first: end, last: open };
  return { first: doc.line(open.number + 1), last: doc.line(lastN) };
}

/** The start of the text of a line in a block: past its containers' syntax. */
const contentStart = (line: Line) => line.from + (/^[ \t>]*/.exec(line.text)?.[0].length ?? 0);

/**
 * Whether Backspace or Delete would take a character out of a fence's marker run, or the line break
 * that sets the closing fence on its own line (#1109). The line stops being a fence: the code is no
 * longer closed (or opened), and every fence after it pairs up differently, so that a list below
 * becomes code. A closing fence longer than the opening one may lose characters down to it; for the
 * rest the key does nothing, as at the ends of the code.
 */
function breaksFence(state: EditorState, block: Block, head: number, forward: boolean): boolean {
  const { doc } = state;
  const open = doc.lineAt(block.lines.from);
  const openRun = /^[ \t>]*(?:[-*+] |\d{1,9}[.)] )?[ \t]*(`{3,}|~{3,})/.exec(open.text);
  if (!openRun) return false;
  const end = doc.lineAt(block.lines.to);
  const closeRun = end.number > open.number ? /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.exec(end.text) : null;
  if (closeRun && !forward && head === end.from) return true;
  // The character that goes, by its start.
  const at = forward ? head : head - 1;
  if (at < open.from || at > end.to) return false;
  const marks = (line: Line, run: RegExpExecArray) => {
    const to = line.from + run[0].trimEnd().length;
    return at >= to - run[1]!.length && at < to;
  };
  if (doc.lineAt(at).number === open.number) return marks(open, openRun);
  if (closeRun && doc.lineAt(at).number === end.number) {
    return marks(end, closeRun) && closeRun[1]!.length - 1 < openRun[1]!.length;
  }
  return false;
}

/**
 * Backspace or Delete in a block that takes no text: nothing at the start of code's first line or
 * the end of its last (as at the ends of a file in a code editor); an empty code block goes whole;
 * at the start of the block itself, Backspace moves the caret to the block above and joins
 * nothing. Elsewhere CodeMirror's key edits the code.
 */
function inNoText(
  state: EditorState,
  block: Block,
  head: number,
  forward: boolean,
): KeyEdit | null {
  const userEvent = forward ? 'delete.forward.block' : 'delete.backward.block';
  const content = block.kind === 'code' ? fencedContent(state, block) : null;
  if (content) {
    const { first, last } = content;
    const empty = first.number > last.number || !state.sliceDoc(first.from, last.to).trim();
    const inside = head >= first.from && head <= last.to;
    if (empty && (inside || first.number > last.number))
      return removeEmpty(state, block, userEvent);
    if (!forward && head === first.from) return nothing(state);
    if (forward && head === last.to) return nothing(state);
  } else if (['code', 'math', 'front-matter'].includes(block.kind)) {
    if (!forward && head <= contentStart(state.doc.lineAt(block.text.from))) return nothing(state);
    if (forward && head >= block.text.to) return nothing(state);
  }
  if (content && breaksFence(state, block, head, forward)) return nothing(state);
  if (!forward && head <= block.text.from) {
    // In front of the block: nothing joins into the block above, which the caret goes to.
    const { prev } = neighbours(state, block);
    if (!prev || prev.kind === 'front-matter') return nothing(state);
    return moveTo(NO_TEXT.has(prev.kind) ? endOfNoText(state, prev) : textEnd(state, prev));
  }
  if (forward && head >= state.doc.lineAt(block.lines.to).to) {
    return nothing(state);
  }
  return null;
}

/** Whether the text from `from` to `to` is inside a pending insertion of the author's own. The copy
 * of a move is none: what the mover takes out of it is a change of its own (format §3.14). */
function inOwnInsertion(state: EditorState, from: number, to: number): boolean {
  const me = state.facet(authorFacet)?.handle;
  return !!state
    .field(parsedField, false)
    ?.marks.some(
      (mark) =>
        mark.kind === 'ins' &&
        mark.entry.by === me &&
        mark.entry.move === undefined &&
        mark.segments.some(({ open, close }) => open.to <= from && close && close.from >= to),
    );
}

/**
 * Backspace (or Delete) over the only character of an item's text, where the item left empty is no
 * item in Markdown: an empty bullet under a line of text is the underline of a heading, and an empty
 * numbered item is more of the text (`empty-item.ts`). The file must not hold it (#204: it held the
 * item's marker alone, which read the text above it as a heading, though the editor drew an empty
 * item), so the item does not stay in it:
 *
 * - Track Changes off: the plain key, and `open.ts` opens the empty item after it, as after any
 *   edit that takes the text of such an item (#442): drawn, out of the file, written when text is
 *   typed in it, gone with the next Backspace or when the caret leaves.
 * - Track Changes on, text of the author's own insertion that holds the item's break: the item goes
 *   whole with the character, as the author's own pending text does.
 * - Track Changes on, text that isn't the author's own: the format deletes the whole item itself.
 *
 * Null where the item holds more, where the text is more than one code point, and where the empty
 * item would be sound.
 */
function onlyCharOfItem(
  state: EditorState,
  block: Block,
  head: number,
  forward: boolean,
): KeyEdit | null {
  if (block.kind !== 'paragraph' || block.containers.at(-1)?.kind !== 'item') return null;
  // One character and the closer of the insertion that holds it, at most: the rest is a key inside
  // the text, which costs nothing here.
  if (block.text.to - block.text.from > 64) return null;
  const start = textStart(state, block);
  const end = textEnd(state, block);
  if (forward ? head !== start : head !== end) return null;
  if ([...state.sliceDoc(start, end)].length !== 1) return null;
  const { doc } = state;
  const item = itemsAround(state, block)[0];
  const line = doc.lineAt(block.lines.from);
  if (
    !item ||
    line.number < 2 ||
    item.line.number !== line.number ||
    doc.lineAt(item.node.to).number !== line.number
  ) {
    return null;
  }
  // What the item is once the character is gone.
  const rest = (doc.sliceString(line.from, start) + doc.sliceString(end, line.to)).replace(
    MARKER,
    '',
  );
  const found = EMPTY_ITEM.exec(rest);
  if (!found || !unsoundEmptyItem(doc, line.number, found[1]!, found[2]!.length, found[3]!)) {
    return null;
  }
  const userEvent = forward ? 'delete.forward.block' : 'delete.backward.block';
  const above = doc.line(line.number - 1);
  // Track Changes off is the plain key's: `open.ts` opens the item it leaves.
  if (!state.field(trackingField, false)) return null;
  // Text that isn't the author's own is deleted whole by the format; the author's own goes with
  // the break that it made, and the item.
  if (!inOwnInsertion(state, start, end)) return null;
  return edit(state, [{ from: above.to, to: end }], above.to, userEvent);
}

/**
 * Backspace or Delete over the only character of the first line of a paragraph that goes on: the
 * line goes with its break and the next line's prefix, as the format deletes a whole line, so that
 * no empty line is left in front of the paragraph's text (`delt⏎⏎⏎ship`, a stray blank line; walk
 * seed 1141). Null elsewhere: the character is not alone on the line, a marker is on it, or the
 * paragraph has no line after it.
 */
function onlyCharOfFirstLine(
  state: EditorState,
  block: Block,
  head: number,
  forward: boolean,
): KeyEdit | null {
  if (block.kind !== 'paragraph') return null;
  const start = block.text.from;
  const { doc } = state;
  const first = doc.lineAt(block.lines.from);
  // Where the caret is on the line, and how long the line is, decide before anything is read: a key
  // inside the text costs nothing here.
  if (forward ? head !== start : head !== first.to) return null;
  if (first.to - start > 32 || first.number >= doc.lineAt(block.lines.to).number) return null;
  const line = state.sliceDoc(start, first.to);
  if (line.includes('<!--') || line === '' || findClusterBreak(line, 0) !== line.length)
    return null;
  // The next line's text, after its quote markers and indentation. As the first line it is the
  // start of the block: syntax there (a number, a bullet, a `>`, a `#`, an underline) is no longer
  // the text it was as a wrapped line, so only a line of words takes the place.
  const next = doc.line(first.number + 1);
  const to = next.from + (/^[ \t>]*/.exec(next.text)?.[0].length ?? 0);
  const words = next.text.slice(to - next.from);
  if (!/^[\p{L}\p{N}]/u.test(words) || /^\d{1,9}[.)](?:[ \t]|$)/.test(words)) return null;
  return edit(
    state,
    [{ from: start, to }],
    start,
    forward ? 'delete.forward.block' : 'delete.backward.block',
    to,
  );
}

/**
 * Backspace at the caret, without a Return to take back (design: block editing, "Backspace and
 * Delete at block edges"). Null declines: inside a block's text, in a prefix that shows as source,
 * on a line that is no block, and over a selection that `planSelectionDelete` leaves to the
 * tracked layer.
 */
export function planBackspace(state: EditorState): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1) return null;
  if (!selection.main.empty) return planSelectionDelete(state, false);
  const head = selection.main.head;
  if (inOpen(state, head)) return backspaceInOpen(state);
  const block = blockAt(state, head);
  if (!block) return null;
  if (NO_TEXT.has(block.kind)) return inNoText(state, block, head, false);
  if (block.kind === 'rule') return null;
  if (head < block.text.from) return inFrontOfText(state, block, head);
  const start = textStart(state, block);
  if (head > start) {
    return (
      onlyCharOfItem(state, block, head, false) ??
      onlyCharOfFirstLine(state, block, head, false) ??
      lastCharOfLine(state, block, head) ??
      afterHardBreak(state, block, head) ??
      backspaceSoftBreak(state, block, head)
    );
  }
  const nodes = containerNodes(state, block);
  const { prev } = neighbours(state, block);
  const deleted = prev && !state.field(trackingField, false) && onlyDeletedText(state, prev);
  if (deleted) return { ...nothing(state), refusal: deleted };
  const item = itemStartedBy(state, block, nodes);
  let edit: KeyEdit;
  const inner = nodes.at(-1);
  if (item) edit = backspaceAtItem(state, block, item, nodes, prev);
  else if (isEmpty(state, block)) edit = removeEmpty(state, block, 'delete.backward.block');
  else if (inner?.name === 'Blockquote' && (!prev || !within(prev, inner))) {
    const level = levelInOwnChange(state, block) ?? innerQuoteLevel(state, block, nodes);
    edit = level && nextPressWorks(state, level) ? level : unquote(state, block, inner);
  } else edit = joinOrMove(state, block, prev, 'delete.backward.block');
  // At an item's start or in a quote, a write that would take another person's mark into the
  // author's old text asks to be made without tracking instead, which keeps the mark theirs (#2405,
  // #2413). Their marks are looked for from the block above to the end of the block after the
  // list or the quote (`reachOf`): the write the tracked layer makes can reach past the outermost
  // container (the paragraph after a quote) or into the next item, and only the write itself says
  // which of their marks it takes in (#2451).
  if (item || nodes.some((node) => node.name === 'Blockquote')) {
    const from = prev ? prev.lines.from : (nodes[0]?.from ?? block.lines.from);
    if (foldsTheirs(state, edit, from, reachOf(state, block))) {
      return theirsOutside(state, edit, from, block) ?? { ...nothing(state), refusal: TAKES_IN };
    }
  }
  // A container inside another (a quote in a quote, a list in a quote) on the first line of the file:
  // the format has no place for the mark in front of its marker; the words say what to do (#248).
  if (
    edit.changes.length &&
    !edit.fallback &&
    !prev &&
    nodes.length > 1 &&
    state.doc.lineAt(block.lines.from).number === 1 &&
    state.field(trackingField, false)
  ) {
    return { ...edit, fallback: { ...nothing(state), refusal: DEEP_AT_START } };
  }
  return edit;
}

/**
 * Backspace in a block's prefix that shows as source (in front of a heading's `#` in a quote or an
 * item) is CodeMirror's: lang-markdown's `deleteMarkupBackward`, which takes the quote's or the
 * item's marker off. Null, but where that key, tracked, would take another person's mark into the
 * author's old text (the quote or the list replaced, their change in a later block or item, #2451).
 * Then it is written as one replacement that ends at the end of the heading's line, before their
 * mark, where that reads alike in every order (`theirsOutside`); where it doesn't, the editor asks
 * to make the key's edit without tracking, which keeps their mark theirs. (Where their change is
 * further down in the quote or the item, the format writes the heading's line alone, from the
 * line's start, and nothing folds: #2496.)
 */
function inFrontOfText(state: EditorState, block: Block, head: number): KeyEdit | null {
  if (!state.field(trackingField, false) || head === 0) return null;
  const nodes = containerNodes(state, block);
  if (nodes.length === 0) return null;
  const { prev } = neighbours(state, block);
  const from = prev ? prev.lines.from : (nodes[0]?.from ?? block.lines.from);
  // The cheap question first: a mark of another person's in what the write can reach.
  if (!othersMarkIn(state, from, reachOf(state, block))) return null;
  // The key's own edit, as CodeMirror makes it (the keymap's commands in turn), read with Track
  // Changes off.
  const off = state.update({ effects: setTrackingEffect.of(false) }).state;
  let made: Transaction | null = null;
  const target = {
    state: off,
    dispatch: (tr: Transaction) => {
      made = tr;
    },
  };
  // (Where lang-markdown's key does nothing, CodeMirror's own deletes the character before.)
  // (`deleteCharBackward` reads only the state and dispatches, as a state command does.)
  if (!deleteMarkupBackward(target)) deleteCharBackward(target as unknown as EditorView);
  const tr = made as Transaction | null;
  if (!tr || tr.changes.empty) return null;
  const changes: ChangeSpec[] = [];
  tr.changes.iterChanges((a, b, _c, _d, inserted) =>
    changes.push({ from: a, to: b, insert: inserted.toString() }),
  );
  const plain: KeyEdit = {
    changes,
    selection: tr.selection ?? EditorSelection.single(head),
    userEvent: 'delete.backward' as KeyEdit['userEvent'],
  };
  if (!foldsTheirs(state, plain, from, reachOf(state, block))) return null;
  return (
    theirsOutside(state, plain, from, block) ?? {
      ...nothing(state),
      refusal: TAKES_IN,
      untracked: plain,
    }
  );
}

/**
 * How far a write at `block` can reach: the end of the block after the top-level block that holds
 * it (the list or the quote it is in, and the paragraph after it). The tracked layer's replacement
 * of a list or a quote takes no more (#2451).
 */
function reachOf(state: EditorState, block: Block): number {
  let node = syntaxTree(state).resolveInner(block.lines.from, 1);
  while (node.parent && node.parent.name !== 'Document') node = node.parent;
  const next = node.nextSibling;
  return Math.min(state.doc.length, Math.max(block.lines.to, (next ?? node).to));
}

/**
 * Backspace at the start of a line after a hard line break: the break goes whole, as one
 * character, its backslash or spaces with it. Null elsewhere.
 */
function afterHardBreak(state: EditorState, block: Block, head: number): KeyEdit | null {
  const line = state.doc.lineAt(head);
  if (line.from <= block.text.from || head !== contentStart(line)) return null;
  const hard = hardBreakAt(state, block, head);
  if (!hard) return null;
  return edit(state, [{ from: hard.from, to: hard.to }], hard.from, 'delete.backward.block');
}

/**
 * Delete at the caret (design: block editing, "Backspace and Delete at block edges"): at the end
 * of a block's text it joins the next block's text into this one, which keeps its kind; an empty
 * block goes. Null declines, inside a block's text.
 */
export function planDelete(state: EditorState): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1) return null;
  if (!selection.main.empty) return planSelectionDelete(state, true);
  const head = selection.main.head;
  const userEvent = 'delete.forward.block';
  if (inOpen(state, head)) return deleteInOpen(state);
  const block = blockAt(state, head);
  if (!block) return null;
  if (NO_TEXT.has(block.kind)) return inNoText(state, block, head, true);
  if (block.kind === 'rule') return null;
  if (isEmpty(state, block) && head >= block.text.from) return removeEmpty(state, block, userEvent);
  const end = textEnd(state, block);
  if (head < end || head < block.text.from) {
    return (
      onlyCharOfItem(state, block, head, true) ??
      onlyCharOfFirstLine(state, block, head, true) ??
      deleteSoftBreak(state, block, head)
    );
  }
  const { next } = neighbours(state, block);
  const deleted = next && !state.field(trackingField, false) && onlyDeletedText(state, next);
  if (deleted) return { ...nothing(state), refusal: deleted };
  if (!next || NO_TEXT.has(next.kind) || onlyHidden(state, next.lines.from, next.lines.to)) {
    return nothing(state);
  }
  if (next.kind === 'rule') {
    // The rule goes, with the break above it.
    return edit(state, [{ from: block.lines.to, to: next.lines.to }], head, userEvent, head);
  }
  if (isEmpty(state, next)) {
    return edit(state, [{ from: block.lines.to, to: next.lines.to }], head, userEvent, head);
  }
  return { ...join(state, block, next, userEvent), caretAt: head };
}

/**
 * Deleting a selection with Backspace or Delete. A selection from the start of a block's text to
 * the start of another's deletes the blocks it covers whole, with their breaks, in both modes, and
 * the block where it ends keeps its kind. A selection of the whole document leaves one empty
 * paragraph. Any other selection is the tracked layer's, as typing deletes it (null).
 */
function planSelectionDelete(state: EditorState, forward: boolean): KeyEdit | null {
  const { from, to } = state.selection.main;
  const userEvent = forward ? 'delete.forward.block' : 'delete.backward.block';
  const first = blockAt(state, from);
  const last = blockAt(state, to);
  if (!first || !last || first.lines.from === last.lines.from) return null;
  if (from > textStart(state, first) || to !== textStart(state, last)) return null;
  if (NO_TEXT.has(last.kind)) return null;
  // The covered blocks go whole, from the start of the first one's line to the start of the last
  // one's: the last keeps its own syntax, and so its kind.
  const lineStart = state.doc.lineAt(first.lines.from);
  const sharedTo = sharedPrefix(lineStart, state.doc.lineAt(last.lines.from));
  return edit(
    state,
    [{ from: lineStart.from + sharedTo, to: state.doc.lineAt(last.lines.from).from + sharedTo }],
    lineStart.from + sharedTo,
    userEvent,
    last.text.from,
  );
}

/** How many characters of container syntax (quote markers) two lines share at their start. */
function sharedPrefix(a: Line, b: Line): number {
  const quotes = (text: string) => /^(?:[ \t]*>)*[ \t]?/.exec(text)?.[0] ?? '';
  const qa = quotes(a.text);
  const qb = quotes(b.text);
  let n = 0;
  while (n < qa.length && n < qb.length && qa[n] === qb[n]) n++;
  return n;
}
