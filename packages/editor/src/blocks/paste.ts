// Pasting list items into a list item (issue #510). A paste of Markdown that is only list items
// (bullets, numbers or tasks, nested or not), made at a caret or over a selection inside one list
// item, adds items to the list as Return does: after the item at its end, before it at its start,
// in place of it when it is empty, and between its two halves in the middle. The pasted items take
// the target list's kind (a `1.` pasted into a bullet list is a bullet, a bullet pasted into a
// numbered list is the next number, an item pasted into a list of tasks is a task), a task keeps
// its checkbox, and nested items keep their depth.
//
// The edits are the ones Return makes (`returnInItem`: a line break and the new item's syntax at the
// end of the text, the start of the text, the caret or a line break of the text), with the pasted
// text written after each marker, so that Track Changes writes them as it writes Return and typing,
// and every order of decisions reads alike. Where the paste is not that (no item at the caret, a
// selection across items, a paste that starts with anything but a list) this declines, and the
// paste goes in as text, as before.
//
// A paste that goes in as text into an item leaves its first marker in the item's text, two
// bullets on one line (`- - Example`, #1876). So the shapes a list comes in are all read as items:
// a marker with nothing after it at either end (what a selection that stops at the start of the
// next item's text copies) is left out, indentation the lines share goes, in spaces or in tabs,
// and an item that holds more than text (a second paragraph, code, a quote) keeps its lines; and
// an empty item is one whatever stands behind its marker (white space after the caret, the closer
// of the insertion that a marker typed with Track Changes on is in). What follows the list in the
// paste (the sentence after the bullets, a heading, code) goes right after the last pasted item,
// outside the list, and the items below the caret go on after it as a list (`planRest`, #2342):
// the pasted block stays together, and both lists stay as tight as the list was. Where Track Changes has no fine form for
// the items (an item that holds code), the tracked layer replaces the unit that holds them, with
// the items written as items (`pasteListItems`).

import { GFM, parser } from '@lezer/markdown';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  type Item,
  type KeyEdit,
  blankOf,
  hardBreakAt,
  itemsAround,
  lastInItem,
  splitAt,
  textEnd,
  textStart,
} from './edits.ts';
import { parsedField } from '../tracked/field.ts';
import { trackingField } from '../tracked/typing.ts';
import { EMPTY_ITEM } from './empty-item.ts';
import { openBlock } from './open.ts';
import { blockAt, listItems } from './structure.ts';

const markdown = parser.configure(GFM);

/** A pasted list item: its marker as pasted (nested items keep it), its checkbox, its text, its items. */
interface PastedItem {
  marker: string;
  /** `[ ]` or `[x]`, or null. */
  box: string | null;
  /** The text, its lines after the first without their indentation. */
  text: string;
  kids: PastedItem[];
  /**
   * For an item that holds more than text and nested items (a second paragraph, code, a quote, a
   * table): its lines after the first as they were pasted, without the indentation of its text,
   * a blank line as an empty one. Its nested items are among them, and `text` is its first line.
   */
  more?: string[];
  /**
   * What followed the list in the paste (a paragraph, a heading, code), on the last item only:
   * its lines, without the blank line before them (`planListPaste` writes them after the list).
   */
  trailing?: string[];
}

type Node = ReturnType<typeof markdown.parse>['topNode'];

/** An item as its text and its nested items, or null for one that holds more (or nothing). */
function plainItemOf(text: string, node: Node, mark: Node): PastedItem | null {
  let content: PastedItem | null = null;
  const kids: PastedItem[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'ListMark') continue;
    if (child.name === 'Paragraph' && !content) {
      content = { marker: text.slice(mark.from, mark.to), box: null, text: '', kids };
      content.text = text.slice(child.from, child.to);
    } else if (child.name === 'Task' && !content) {
      const box = child.getChild('TaskMarker');
      if (!box) return null;
      content = {
        marker: text.slice(mark.from, mark.to),
        box: text.slice(box.from, box.to).toLowerCase() === '[ ]' ? '[ ]' : '[x]',
        text: text.slice(box.to, child.to).replace(/^[ \t]+/, ''),
        kids,
      };
    } else if ((child.name === 'BulletList' || child.name === 'OrderedList') && content) {
      for (let li = child.firstChild; li; li = li.nextSibling) {
        const kid = itemOf(text, li);
        // A nested item with more than text makes the whole item one of lines as pasted.
        if (!kid || kid.more) return null;
        kids.push(kid);
      }
    } else {
      // A second paragraph, code, a quote, a table: more than the text of an item.
      return null;
    }
  }
  if (!content || !content.text.trim()) return null;
  content.text = content.text
    .split('\n')
    .map((line, i) => (i === 0 ? line : line.replace(/^[ \t]+/, '')))
    .join('\n');
  return content;
}

/**
 * An item that holds more than text and nested items (#1876), as its lines: the first after its
 * marker and its checkbox, the rest without the indentation of its text, which the list it is
 * pasted into gives them again. Null for an item whose first line is empty, or whose lines are
 * indented with tabs (their width depends on where they stand).
 */
function linesItemOf(text: string, node: Node, mark: Node): PastedItem | null {
  const first = mark.nextSibling;
  const lineFrom = text.lastIndexOf('\n', mark.from - 1) + 1;
  const lineEnd = text.indexOf('\n', mark.from);
  if (!first || (lineEnd !== -1 && first.from > lineEnd)) return null;
  const box = first.name === 'Task' ? first.getChild('TaskMarker') : null;
  const textFrom = box ? box.to : first.from;
  const lines = text.slice(textFrom, node.to).split('\n');
  const head = (lines.shift() ?? '').replace(/^[ \t]+/, '');
  if (!head.trim()) return null;
  // The column of the item's text: its later lines stand there, or deeper.
  const column = first.from - lineFrom;
  const more: string[] = [];
  for (const line of lines) {
    const lead = /^[ \t]*/.exec(line)![0];
    if (lead.includes('\t')) return null;
    more.push(line.trim() === '' ? '' : line.slice(Math.min(lead.length, column)));
  }
  return {
    marker: text.slice(mark.from, mark.to),
    box: box ? (text.slice(box.from, box.to).toLowerCase() === '[ ]' ? '[ ]' : '[x]') : null,
    text: head,
    kids: [],
    more,
  };
}

function itemOf(text: string, node: Node): PastedItem | null {
  const mark = node.getChild('ListMark');
  if (!mark) return null;
  return plainItemOf(text, node, mark) ?? linesItemOf(text, node, mark);
}

/** The start of a paste of list items: a marker and text, after any line breaks and up to 3 spaces. */
export const LOOKS_LIKE_ITEMS = /^[\r\n]*[ ]{0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+\S/;

/** A line that holds a list marker, with or without a checkbox, and nothing after it. */
const BARE_ITEM = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/;

/**
 * `text` without the spaces that all its lines with text start with: the indentation a paste of
 * lines from a nested list brings. Tabs that every such line starts with go first, whole (a tab
 * at the start of a line is four columns wherever the line stands); a text with a tab left in
 * that indentation is otherwise as it is.
 */
function withoutSharedIndent(text: string): string {
  let lines = text.split('\n');
  const withText = () => lines.filter((line) => line.trim() !== '');
  while (withText().length > 0 && withText().every((line) => line.startsWith('\t'))) {
    lines = lines.map((line) => (line.startsWith('\t') ? line.slice(1) : line));
  }
  let shared = Infinity;
  for (const line of withText()) {
    const lead = /^[ \t]*/.exec(line)![0];
    if (lead.includes('\t')) return lines.join('\n');
    shared = Math.min(shared, lead.length);
  }
  if (!Number.isFinite(shared) || shared === 0) return lines.join('\n');
  return lines.map((line) => line.slice(Math.min(shared, /^ */.exec(line)![0].length))).join('\n');
}

/**
 * A paste as its list items are read from: line breaks as `\n`, and without the empty items at
 * its two ends, which a selection that starts or ends at the start of an item's text brings (the
 * marker of the item it stops in front of, #1876): they are no items to add, and Markdown reads an
 * empty one right under a line of text as that text's underline. Then without the indentation
 * its lines share.
 */
function listText(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const blankOrBare = (line: string | undefined) =>
    line !== undefined && (line.trim() === '' || BARE_ITEM.test(line));
  while (lines.length > 0 && blankOrBare(lines[0])) lines.shift();
  while (lines.length > 0 && blankOrBare(lines.at(-1))) lines.pop();
  return withoutSharedIndent(lines.join('\n'));
}

/** Whether a paste starts as list items do, once the indentation its lines share is gone: the
 * cheap test before `pastedItems` reads it. */
export function looksLikeItems(raw: string): boolean {
  return LOOKS_LIKE_ITEMS.test(listText(raw));
}

/**
 * The list items a pasted text is, or null when it is anything else: a text that starts with a
 * list. What follows the list (a paragraph, a heading, code, more lists after those) goes with
 * its last item, under it, so that no marker of the paste is ever written into an item's text. The items of a loose list are items as well (#1566): they take the target list's
 * spacing, as every pasted item does, and the blank lines between them go. An item that holds
 * more than text and nested items (a second paragraph, code, a quote) keeps its lines as they are.
 */
export function pastedItems(raw: string): PastedItem[] | null {
  // Items cut from deep in a list come with the indentation their lines share (#1652): it is the
  // list's, not theirs, and goes, as it would in a paste at the top of the document.
  const text = listText(raw);
  // The head first, on the text as it is, so that a long paste that is no list costs nothing.
  if (!LOOKS_LIKE_ITEMS.test(text)) return null;
  const items: PastedItem[] = [];
  for (let list = markdown.parse(text).topNode.firstChild; list; list = list.nextSibling) {
    if (list.name !== 'BulletList' && list.name !== 'OrderedList') {
      // What follows the list goes with its last item. A paste that starts with anything else is
      // text: no marker of its stands at the caret.
      const last = items.pop();
      if (!last) return null;
      const from = text.lastIndexOf('\n', list.from - 1) + 1;
      const lines = text.slice(from).trimEnd().split('\n');
      items.push({ ...last, trailing: lines.map((line) => (line.trim() ? line : '')) });
      break;
    }
    for (let li = list.firstChild; li; li = li.nextSibling) {
      const item = itemOf(text, li);
      if (!item) return null;
      items.push(item);
    }
  }
  return items.length ? items : null;
}

/** The lines of items: each at `indent`, the top ones with `markerAt`, the nested ones as pasted. */
function chunk(
  item: PastedItem,
  indent: string,
  marker: string,
  after: string,
  box: string | null,
): string {
  const lines = item.text.split('\n');
  const width = ' '.repeat(marker.length + after.length);
  const out = [
    `${indent}${marker}${after}${box ? `${box} ` : ''}${lines[0]}`,
    ...lines.slice(1).map((line) => `${indent}${width}${line}`),
    // The lines of an item that holds more than text, at the depth of its text.
    ...(item.more ?? []).map((line) => (line ? `${indent}${width}${line}` : blankOf(indent))),
  ];
  for (const kid of item.kids) {
    out.push(chunk(kid, `${indent}${width}`, kid.marker, ' ', kid.box));
  }
  return out.join('\n');
}

/**
 * Where the caret is right after a bare marker (`-` or `2.` with no space after it) in an empty
 * item, with Track Changes on: a space typed there would be written inside the insertion, right
 * after the marker, which Markdown reads as no item (`-<ins> a</ins>`). The paste writes that
 * space first, as it is, so that the insertion starts after it (`- <ins>a</ins>`).
 */
export function bareMarkerAt(state: EditorState): number | null {
  const { selection } = state;
  if (selection.ranges.length > 1 || !selection.main.empty || !state.field(trackingField, false)) {
    return null;
  }
  const block = blockAt(state, selection.main.head);
  if (!block || block.kind !== 'paragraph' || block.containers.at(-1)?.kind !== 'item') return null;
  if (state.sliceDoc(block.text.from, block.text.to).trim()) return null;
  const line = state.doc.lineAt(block.text.to);
  if (selection.main.head !== line.to || /[ \t]$/.test(line.text)) return null;
  return /(?:[-+*]|\d{1,9}[.)])$/.test(line.text) ? line.to : null;
}

/**
 * A Return's plan for a paste of the items of `pasted` at the caret of `state`, or null where it
 * declines. What followed the list in the paste is `planRest`'s, made after it. In a tight list a
 * blank line of a pasted item in front of a block that may follow a line of text with none (code,
 * a quote, a heading, a list) goes: the list stays tight, as every pasted item takes the target's
 * spacing (in a loose list, where a mark starts an item's text, a Markdown reader takes it for
 * HTML, #1974).
 */
export function planListPaste(
  state: EditorState,
  pasted: PastedItem[],
  clock: ParseClock = parseClock(),
): KeyEdit | null {
  const list = outermostList(state, state.selection.main.head, clock);
  const tight =
    !!list &&
    !state
      .sliceDoc(state.doc.lineAt(list.from).from, list.to)
      .split('\n')
      .some((line) => /^[ \t>]*$/.test(line));
  return planItems(
    state,
    pasted.map((item) => itemOnly(item, tight)),
  );
}

/** A block that follows a line of text with no blank line between: a fence, a quote, a heading, a list. */
const INTERRUPTS = /^(?:`{3,}|~{3,}|>|#{1,6}(?:[ \t]|$)|[-+*][ \t]|1[.)][ \t])/;

/** `item` without what followed the list, and, in a tight list, without the blank lines that
 * `INTERRUPTS` makes needless. */
function itemOnly(item: PastedItem, tight: boolean): PastedItem {
  const more = tight
    ? item.more?.filter((line, i, all) => line !== '' || !INTERRUPTS.test(all[i + 1] ?? ''))
    : item.more;
  return {
    marker: item.marker,
    box: item.box,
    text: item.text,
    kids: item.kids,
    ...(more ? { more } : {}),
  };
}

/**
 * Where `planRest` puts what followed the list: after the item of the outermost list that holds the
 * last pasted item (`item`), the same on that item's line right after its text (`inside`), or after
 * the whole list (`list`), as before #2342, where Track Changes would have to write another
 * person's change again to split the list.
 */
export type RestPlace = 'item' | 'inside' | 'list';

/**
 * What followed the list in the paste (a paragraph, a heading, code), as an insertion right after
 * the last pasted item, as blocks of their own, outside the list (in its quote, where it is in
 * one), made after the items: the pasted block stays together (#2342, the owner's decision on
 * #1876), and the items that were below the caret go on after it as a list. Under the last pasted
 * item, inside it, it would make the person's whole list loose, and every item of it would take
 * paragraph spacing; so it goes after the item of the outermost list that holds the last pasted
 * item, which is that item itself where the paste is at the list's own level. `at` is the end of
 * the last pasted item. Null where nothing followed.
 */
export function planRest(
  state: EditorState,
  pasted: PastedItem[],
  clock: ParseClock = parseClock(),
  at: number = state.selection.main.head,
  where: RestPlace = 'item',
): KeyEdit | null {
  const trailing = pasted.at(-1)?.trailing;
  if (!trailing) return null;
  // Where no list is found around the pasted items, the text goes after the caret's line: never
  // dropped (#2091).
  const list = outermostList(state, at, clock);
  const around = list ?? afterQuote(state, at);
  const { doc } = state;
  const first = doc.lineAt(around.from);
  // The containers outside the list (quotes) are written in front of every line, as on its first.
  const prefix = state.sliceDoc(first.from, around.from);
  const blank = prefix.trimEnd();
  const end = doc.lineAt(
    list && where !== 'list' ? outerItemEnd(state, list, at, prefix, clock) : around.to,
  );
  const next = end.number < doc.lines ? doc.line(end.number + 1) : null;
  const rest = trailing.map((line) => (line ? prefix + line : blank)).join('\n');
  // A blank line after the rest, where a block follows right under the list.
  const follows = next && next.text.trim() !== '' && next.text.trim() !== blank.trim();
  const insert = `\n${blank}\n${rest}${follows ? `\n${blank}` : ''}`;
  // `inside`: on the last pasted item's own line, right after its text, which with Track Changes
  // on is in the author's own insertion, in front of the markers that end the line.
  const from = where === 'inside' && list && doc.lineAt(at).number === end.number ? at : end.to;
  // The items after the sentence are a list of their own: a numbered one goes on from the last
  // pasted number, as the remainder of an item split in its middle does (#2395).
  const renumber =
    list && where !== 'list' && next ? nextNumber(state, prefix, end.number, next) : null;
  return {
    changes: [{ from, insert }, ...(renumber ? [renumber] : [])],
    // The caret stays after the last pasted item.
    selection: state.selection,
    userEvent: 'input.paste',
  };
}

/**
 * The number of the item on `next`, the first after the sentence, made the number after the last
 * numbered item of the list at `prefix` above it, on or before line `upto`: null where it is no
 * numbered item there, or has that number already.
 */
function nextNumber(
  state: EditorState,
  prefix: string,
  upto: number,
  next: { from: number; text: string },
): { from: number; to: number; insert: string } | null {
  if (!next.text.startsWith(prefix)) return null;
  const numbered = /^(\d{1,9})([.)])(?=[ \t]|$)/;
  const own = numbered.exec(next.text.slice(prefix.length));
  if (!own) return null;
  for (let n = upto; n >= 1; n--) {
    const line = state.doc.line(n);
    if (!line.text.startsWith(prefix)) break;
    const above = numbered.exec(line.text.slice(prefix.length));
    if (!above) continue;
    if (above[2] !== own[2]) return null;
    const number = String(Number(above[1]) + 1);
    if (number === own[1]) return null;
    // The item's whole text with it: a number alone has no tracked form, the item's line has.
    const from = next.from + prefix.length;
    return {
      from,
      to: next.from + next.text.length,
      insert: number + next.text.slice(prefix.length + own[1]!.length),
    };
  }
  return null;
}

/**
 * The end of the item of the outermost `list` that holds `at`, without the blank lines after it: the
 * last line of the last pasted item, or of the item it was pasted into, with what is nested in it.
 * Read from the tree where it can be had in the paste's time, else from the lines: up to the next
 * line with a marker right after the list's containers (`prefix`), an item of the outermost list.
 */
function outerItemEnd(
  state: EditorState,
  list: { from: number; to: number },
  at: number,
  prefix: string,
  clock: ParseClock,
): number {
  const tree = ensureSyntaxTree(state, state.doc.length, clock.left());
  if (tree) {
    let item: Node | null = null;
    for (let node: Node | null = tree.resolveInner(at, -1); node; node = node.parent) {
      if (node.name === 'ListItem' && node.from >= list.from) item = node;
    }
    if (item) return Math.min(list.to, withoutBlankEnd(state, item).to);
  }
  const { doc } = state;
  const last = doc.lineAt(list.to).number;
  let end = doc.lineAt(at);
  for (let n = end.number + 1; n <= last; n++) {
    const line = doc.line(n);
    if (line.text.startsWith(prefix) && markerOf(line.text.slice(prefix.length))?.indent === 0) {
      return end.to;
    }
    if (!/^[ \t>]*$/.test(line.text)) end = line;
  }
  return list.to;
}

/**
 * How long, in milliseconds, the paste's own readings of the list and the caret's line wait for
 * the parser, in all, before they read the lines instead. A paste as a whole has no limit: the
 * plan of its items reads the tree parsed through the caret's block (`blockAt`), as a key does, and
 * takes the time that parse takes (#2109, the owner's "Wait, like a key"; #2115).
 */
export const PARSE_BUDGET = 500;

/** The time left of one paste's budget for parsing: every step of the paste takes from it. */
export interface ParseClock {
  left(): number;
}

/** A budget of `ms` for one paste, from now. */
export function parseClock(
  ms = PARSE_BUDGET,
  now: () => number = () => performance.now(),
): ParseClock {
  const end = now() + ms;
  return { left: () => Math.max(0, end - now()) };
}

/**
 * The outermost list that holds `pos`, or null. The tree is parsed to the end of the document
 * first: the state's own tree covers only what the parser has reached, which in a long document, or
 * right after an edit on a busy machine, can end before the list or inside it (#2091). Where that
 * takes longer than `budget`, the list is read from its lines (`listByLines`), never from a tree that
 * stops short of it. The time is the paste's (`clock`), shared by every step of it: a parse that
 * has used it up is not waited for again.
 */
export function outermostList(
  state: EditorState,
  pos: number,
  clock: ParseClock = parseClock(),
): { from: number; to: number } | null {
  const tree = ensureSyntaxTree(state, state.doc.length, clock.left());
  if (!tree) return listByLines(state, pos);
  let list: { from: number; to: number } | null = null;
  for (let node: Node | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === 'BulletList' || node.name === 'OrderedList') list = node;
  }
  return list && withoutBlankEnd(state, list);
}

/** `list` without the blank lines (in a quote, `>` alone) that the parser counts in it at its end:
 * what follows it goes after its last line of text, and the list's spacing is read without them. */
function withoutBlankEnd(
  state: EditorState,
  list: { from: number; to: number },
): { from: number; to: number } {
  let end = state.doc.lineAt(list.to);
  while (end.from > list.from && /^[ \t>]*$/.test(end.text)) end = state.doc.line(end.number - 1);
  return { from: list.from, to: Math.min(list.to, end.to) };
}

/** The caret's line from after the quote's markers it starts with. */
function afterQuote(state: EditorState, pos: number): { from: number; to: number } {
  const line = state.doc.lineAt(pos);
  return { from: line.from + /^(?:[ \t]{0,3}>[ \t]?)*/.exec(line.text)![0].length, to: line.to };
}

const ITEM_LINE = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
/** A line that no lazy line of a paragraph can be: a heading, a fence, a quote, a rule, an HTML
 * block, a table's row. */
const NO_LAZY_LINE =
  /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|>|(?:[-*_][ \t]*){3,}$|<[A-Za-z/!?]|\|)/;

/** An item line's indent and its kind of marker (`-`, `*`, `+`, `.` or `)`), which a list keeps. */
function markerOf(text: string): { indent: number; kind: string } | null {
  const m = /^([ \t]*)(?:([-+*])|\d{1,9}([.)]))(?:[ \t]|$)/.exec(text);
  return m ? { indent: m[1]!.length, kind: (m[2] ?? m[3])! } : null;
}

/**
 * The list around `pos` as its lines show it, where no parsed tree can be had in time: up from the
 * caret's line and down from it, over the lines of items (a marker, or indented), the blank lines
 * between them, and the lazy lines of their paragraphs, in the quote the caret's line is in. Null
 * where the caret's line is in no item.
 */
function listByLines(state: EditorState, pos: number): { from: number; to: number } | null {
  const { doc } = state;
  const line = doc.lineAt(pos);
  const quote = /^(?:[ \t]{0,3}>[ \t]?)*/.exec(line.text)![0];
  const bare = quote.trimEnd();
  /** Line `n` without the quote's markers, or null where it is outside the quote. */
  const content = (n: number): string | null => {
    const text = doc.line(n).text;
    if (text.startsWith(quote)) return text.slice(quote.length);
    return text.trimEnd() === bare ? '' : null;
  };
  const blank = (text: string) => text.trim() === '';
  const inItem = (text: string) => ITEM_LINE.test(text) || /^[ \t]+\S/.test(text);
  let start = line.number;
  let outer = markerOf(content(start) ?? '');
  for (let n = line.number - 1; n >= 1; n--) {
    const text = content(n);
    if (text === null) break;
    const marker = markerOf(text);
    if (marker) {
      // A marker of another kind at the same indent starts another list.
      if (outer && marker.indent === outer.indent && marker.kind !== outer.kind) break;
      if (!outer || marker.indent <= outer.indent) outer = marker;
      start = n;
    } else if (blank(text) || inItem(text)) continue;
    // A fence, a heading, an HTML block or a table above ends the list there: no lazy line.
    else if (NO_LAZY_LINE.test(text)) break;
    else if (n > 1 && !blank(content(n - 1) ?? '')) continue;
    else break;
  }
  const first = content(start);
  if (first === null || !ITEM_LINE.test(first)) return null;
  let end = line.number;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const text = content(n);
    if (text === null) break;
    if (blank(text)) continue;
    if (NO_LAZY_LINE.test(text) && !inItem(text)) break;
    const marker = markerOf(text);
    if (marker && outer && marker.indent <= outer.indent && marker.kind !== outer.kind) break;
    if (inItem(text) || !blank(content(n - 1) ?? '')) end = n;
    else break;
  }
  return { from: doc.line(start).from + quote.length, to: doc.line(end).to };
}

function planItems(state: EditorState, pasted: PastedItem[]): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1 || !selection.main.empty) return null;
  const head = selection.main.head;
  const open = openBlock(state);
  if (open) return open.item ? openItemPaste(state, pasted, open.empty, head) : null;
  const block = blockAt(state, head);
  if (!block || block.containers.at(-1)?.kind !== 'item') return null;
  // The closers behind an empty item's syntax (of the insertion that holds a typed marker, or a
  // Return's break and the new line, `- <!--/id-->`) are no text of it, as for Return (#464):
  // alone on the line they read as an HTML block, and the item is empty all the same.
  const closers = /(?:<!--\/[a-z0-9]+-->)+[ \t]*$/.exec(
    state.sliceDoc(block.text.from, block.text.to),
  );
  const closersOnly =
    !!closers && !state.sliceDoc(block.text.from, block.text.from + closers.index).trim();
  // A heading in an item takes items after it, at its end; anywhere else in it, and in any other
  // block (code, a table), the paste is text.
  const heading = block.kind === 'heading' && head >= textEnd(state, block);
  if (block.kind !== 'paragraph' && !(block.kind === 'html' && closersOnly) && !heading) {
    return null;
  }
  const item: Item | undefined = itemsAround(state, block)[0];
  if (!item) return null;
  const { doc } = state;
  // The first paragraph of the item, which may start on a later line than its marker where a
  // pending deletion's marker stands between them (format §3.3): nothing but markers and white
  // space comes between the item's marker and its text.
  const markEnd = item.node.getChild('ListMark')?.to ?? item.line.from;
  const first =
    block.text.from >= markEnd &&
    state
      .sliceDoc(markEnd, block.text.from)
      .replace(/<!--[^]*?-->/g, '')
      .replace(/\[[ xX]\]/, '')
      .trim() === '';
  const text = state.sliceDoc(block.text.from, block.text.to);
  const empty = block.text.from >= block.text.to || !text.trim() || closersOnly;
  const start = textStart(state, block);
  const end = textEnd(state, block);

  // The markers: the item's own, and the numbers after it (the same in a list numbered alike).
  const number = /^(\d+)([.)])$/.exec(item.marker);
  const numbers = listItems(state, item.node.parent).map((other) => {
    const mark = other.getChild('ListMark');
    return mark ? Number.parseInt(state.sliceDoc(mark.from, mark.to), 10) : Number.NaN;
  });
  const alike = numbers.length > 1 && numbers.every((m) => m === numbers[0]);
  const markerAt = (k: number) =>
    number
      ? `${alike ? Number.parseInt(number[1]!, 10) : Number.parseInt(number[1]!, 10) + k}${number[2]}`
      : item.marker;
  const sep = `${item.loose ? `\n${blankOf(item.indent)}` : ''}\n`;
  /** The pasted items from the `k`th marker on, as lines of their own. In a list of tasks an item
   * pasted without a checkbox is a task not done, as the item Return makes there is. */
  const items = (k: number, from = 0) =>
    pasted
      .slice(from)
      .map((it, i) =>
        chunk(it, item.indent, markerAt(k + i), item.after, it.box ?? (item.task ? '[ ]' : null)),
      );
  /** The first pasted item written after the item's own marker, which stays where it is. */
  const inPlace = () => {
    const [firstItem] = pasted;
    const text = chunk(
      item.task ? { ...firstItem!, box: null } : firstItem!,
      item.indent,
      item.marker,
      item.after,
      item.task ? null : firstItem!.box,
    );
    return text.slice(`${item.indent}${item.marker}${item.after}`.length);
  };
  const rest = () =>
    items(1, 1)
      .map((c) => sep + c)
      .join('');
  const done = (at: number, insert: string, userEvent: KeyEdit['userEvent'] = 'input.paste') => ({
    changes: [{ from: at, insert }],
    selection: EditorSelection.single(at + insert.length),
    userEvent,
  });
  // A task pasted first into an item that is no task, with Track Changes on: its box would be new
  // text right behind the item's marker, where the change's opener would stand between them and a
  // reader with GFM's task lists draws no checkbox (format §3.3). The item's marker is written
  // again with the pasted items, so that the change holds it and the box stays behind it (#2043).
  const markFrom = item.node.getChild('ListMark')?.from;
  const boxFirst =
    !!state.field(trackingField, false) && !item.task && !!pasted[0]?.box && markFrom !== undefined;
  // Only where the change stays in the item: the previous item's end is where it starts, so a
  // list's first item keeps the plan it had (a change from the list's start is the list's
  // replacement, which would take any pending mark in it: the review of #2522).
  // (Past the quote marks of the item's line, which a list in a quote has between its items.)
  let before = item.node.prevSibling;
  while (before?.name === 'QuoteMark') before = before.prevSibling;
  const prevItem = before?.name === 'ListItem' ? before : null;
  const above = item.line.number > 1 ? doc.line(item.line.number - 1) : null;
  const prevEnd = above?.to ?? -1;
  const tightAfterPrev =
    !!prevItem &&
    !!above &&
    above.to > prevItem.from &&
    above.from <= prevItem.to &&
    !/^[ \t>]*$/.test(above.text) &&
    // Only after a line of the previous item's paragraph: after a fence, code, a table, a quote or
    // a nested list the new items would read otherwise (the review of #2522, round 2).
    prevItem.lastChild?.name === 'Paragraph' &&
    doc.lineAt(prevItem.lastChild.to).number === above.number;
  // A list's first item: the change starts at the list's start, and is the list's replacement,
  // made only where no pending mark or comment is in the list, the author's own neither (rejecting
  // the paste would take her earlier words with it, #2186's kind).
  const list = item.node.parent;
  const listClear =
    !prevItem &&
    !!list &&
    !state
      .field(parsedField, false)
      ?.marks.some((mark) =>
        mark.segments.some(
          ({ open, close }) => open.from < list.to && (close?.to ?? open.to) > list.from,
        ),
      );
  const markerHeld = tightAfterPrev || listClear;
  // Tasks that hold code (a fence or indented code, past the quote marks of each line), in a list
  // that holds a task: no tracked write puts them behind the item's marker with the box after it,
  // so the paste takes the text way, as it did before #2043 there (the review of #2522, round 2;
  // #2545). In a list with no task it keeps the plan it had.
  let listTask = false;
  for (let child = item.node.parent?.firstChild; child; child = child.nextSibling) {
    if (child.name === 'ListItem' && child.getChild('Task')) listTask = true;
  }
  const codeItems =
    boxFirst &&
    /\n[ \t]*(?:```|~~~)|\n(?: {4}|\t)/.test(
      items(0)
        .map((c) => sep + c)
        .join('')
        .replace(/\n(?:[ \t]*>[ \t]?)*/g, '\n'),
    );
  const holdsCode = codeItems && listTask;
  const withMarker = (to: number, after = '') => {
    const insert =
      items(0)
        .map((c, i) => (i === 0 ? c.slice(item.indent.length) : sep + c))
        .join('') + after;
    return {
      changes: [{ from: markFrom!, to, insert }],
      selection: EditorSelection.single(markFrom! + insert.length - after.length),
      userEvent: 'input.paste' as const,
      caretAfterText: { from: markFrom!, text: insert.slice(0, insert.length - after.length) },
    };
  };

  if (empty) {
    // Only on the item's own line (not on a line after it), with the caret behind its marker and
    // its checkbox, in the white space that is all the line holds from there on, or in front of the
    // closers that end it: the text goes in at the end of that white space, where typing writes it.
    // With Track Changes on, only after a space: a bare marker is `bareMarkerAt`'s.
    const line = doc.lineAt(head);
    if (!first || line.number !== item.line.number) return null;
    const at = closers && closersOnly ? block.text.from + closers.index : line.to;
    if (doc.lineAt(at).number !== line.number) return null;
    const box = item.node.getChild('Task')?.getChild('TaskMarker');
    if (head < (box?.to ?? markEnd) || head > at || state.sliceDoc(head, at).trim()) return null;
    const spaced = /[ \t]$/.test(state.sliceDoc(line.from, at));
    if (!spaced && state.field(trackingField, false)) return null;
    if (holdsCode) return null;
    if (boxFirst && markerHeld) return withMarker(at);
    return done(at, (spaced ? '' : ' ') + inPlace() + rest());
  }
  // The start of a later paragraph of the item: no item of its own to put them before, so the
  // text way takes it (a middle split there would leave a line of white space behind).
  if (head <= start && !first) return null;
  if (head <= start && first) {
    // Before the item: the first pasted item takes the item's own marker, and the item's text goes
    // on in a new item after the pasted ones, with a copy of the item's checkbox.
    const box = item.node.getChild('Task');
    const copy = box ? state.sliceDoc(box.from, block.text.from) : '';
    const tail = `${sep}${item.indent}${markerAt(pasted.length)}${item.after}${copy}`;
    // At the start of an item after another, the pasted items go in as new items at the end of the
    // previous one, and the item is left as it is: its marker stays out of the change.
    if (holdsCode) return null;
    if (boxFirst && listClear) return withMarker(start, tail);
    // (Not for code items, which no insertion holds there: the write would widen to the list.)
    if (boxFirst && tightAfterPrev && !codeItems) {
      const insert = items(0)
        .map((c) => sep + c)
        .join('');
      return {
        changes: [{ from: prevEnd, insert }],
        selection: EditorSelection.single(prevEnd + insert.length),
        userEvent: 'input.paste',
        caretAfterText: { from: prevEnd, text: insert },
      };
    }
    const insert = inPlace() + rest();
    return {
      changes: [{ from: start, insert: insert + tail }],
      selection: EditorSelection.single(start + insert.length),
      userEvent: 'input.paste',
      caretAfterText: { from: start, text: insert },
    };
  }
  if (head >= end) {
    // After the item: after its last line, and after the items nested in it.
    const nested = item.node.getChild('BulletList') ?? item.node.getChild('OrderedList');
    const at =
      lastInItem(state, block, item) && !nested
        ? doc.lineAt(block.lines.to).to
        : doc.lineAt(item.node.to).to;
    return done(
      at,
      items(1)
        .map((c) => sep + c)
        .join(''),
    );
  }
  const tail = `${sep}${item.indent}${markerAt(pasted.length + 1)}${item.after}${item.task ? '[ ] ' : ''}`;
  const pastedText = items(1)
    .map((c) => sep + c)
    .join('');
  const line = doc.lineAt(head);
  // At a line break in the item's text, at either end of it: the break becomes the items' own, as
  // it becomes the new item's for Return (a hard one with its syntax, a soft one as it is), with
  // the pasted items between the two lines.
  const lineLead = (l: typeof line) => l.from + (/^[ \t>]*/.exec(l.text)?.[0].length ?? 0);
  const hard = hardBreakAt(state, block, head);
  const over = hard
    ? hard
    : head === line.to && line.to < block.text.to
      ? { from: head, to: lineLead(doc.line(line.number + 1)) }
      : line.from > block.text.from && head <= lineLead(line)
        ? { from: doc.line(line.number - 1).to, to: lineLead(line) }
        : null;
  if (over) {
    return {
      changes: [{ ...over, insert: pastedText + tail }],
      selection: EditorSelection.single(over.from + pastedText.length + tail.length),
      userEvent: 'input.paste',
      caretAfterText: { from: over.from, text: pastedText },
    };
  }
  // In the text: the item parts at the caret, and the pasted items go between the halves.
  const split = splitAt(state, head, pastedText + tail);
  const change = { from: split.from, to: split.to, insert: split.insert };
  return {
    changes: [change],
    selection: EditorSelection.single(change.from + change.insert.length),
    userEvent: 'input.paste',
    caretAfterText: { from: change.from, text: pastedText },
  };
}

/**
 * A paste into the empty item that Return (and Tab) opened where Markdown can't hold an empty item
 * (`empty-item.ts`; under a line of text, as Return and Tab after a bullet make): the pasted items
 * are written at its level, the first after its marker and the rest after it, nested ones as
 * pasted, as typing in it writes a line of text (#1371). Only with the caret at the end of its line.
 */
function openItemPaste(
  state: EditorState,
  pasted: PastedItem[],
  empty: { from: number; to: number },
  head: number,
): KeyEdit | null {
  const line = state.doc.lineAt(empty.from);
  if (head !== line.to || line.from !== empty.from) return null;
  const parts = EMPTY_ITEM.exec(line.text);
  if (!parts) return null;
  const [, quote = '', spaces = '', marker = ''] = parts;
  const after = line.text.slice(quote.length + spaces.length + marker.length) || ' ';
  const number = /^(\d+)([.)])$/.exec(marker);
  const markerAt = (k: number) =>
    number ? `${Number.parseInt(number[1]!, 10) + k}${number[2]}` : marker;
  // The item's line stays as it is, and the text goes in after it, as typing writes it.
  const insert = pasted
    .map((item, k) => chunk(item, `${quote}${spaces}`, markerAt(k), after, item.box))
    .join('\n')
    .slice(line.text.length);
  return {
    changes: [{ from: head, insert }],
    selection: EditorSelection.single(head + insert.length),
    userEvent: 'input.paste',
  };
}
