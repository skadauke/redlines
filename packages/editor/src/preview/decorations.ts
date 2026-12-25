// The live preview (design §5.1): the document looks finished while you write it, and Markdown
// syntax appears only around the caret. Syntax characters stay in the text. Away from the caret
// they are hidden by replace decorations; inline marks show, in the syntax color, while the
// caret is in their element, and block prefixes while it is on their line. A selection shows them
// only when it is made inside the element, not when it covers or crosses it (`reveal.ts`, #1571).
// Code, URLs and front matter are drawn with spellcheck="false": the platform's spell check
// underlines nothing there, and WebKit, which reads the attribute on the text it checks, corrects
// and replaces nothing there either (tracked/smart-typing.ts).

import { syntaxTree } from '@codemirror/language';
import {
  ChangeSet,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type Line,
  type Range,
  StateField,
  type Transaction,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { openBlock } from '../blocks/open.ts';
import { leafKind } from '../blocks/structure.ts';
import { parsedField, setViewModeEffect, viewModeField } from '../tracked/field.ts';
import { differing, MAX_PAST, mapPast, overlaid, type Past, trimmed } from '../tracked/past.ts';
import { type Callout, CalloutTitleWidget, calloutOf, pendingCallout } from './callout.ts';
import { dialectFacet, imageOfNode } from '../image-size.ts';
import { htmlBreak, htmlChip, htmlElement, htmlHeading, htmlWbr } from './html-draw.ts';
import { htmlBlock, htmlBlocks, nearSplitTable, openedField } from './html-block.ts';
import { splitTableFrom } from './split-table.ts';
import { imageDecoration, refreshImagesEffect, selectionInside } from './image.ts';
import { revealsSource, showsSource } from './reveal.ts';
import { cellMarks } from './table-cell.ts';
import { quartoCalloutBoxes, quartoCallouts } from './quarto-callout.ts';
import { attrsOpen, drawnFrom, pictureOf } from './quarto-figure.ts';
import { ChipWidget } from './quarto-heading-attrs.ts';
import { readTree, spacings } from './spacing.ts';
import { QUOTE_DEPTHS } from './theme.ts';
import {
  inWindow,
  replaceIn,
  selectionMoved,
  selectionPlaces,
  windowsOf,
  type Window,
} from '../restyle.ts';
import { emojiDecoration, emojiLookup } from './emoji.ts';
import { entityDecoration, pendingBox, roomDecoration, TaskBoxWidget } from './task.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

const HIDDEN = Decoration.replace({});
const SYNTAX = Decoration.mark({ class: 'rl-syntax' });
/** A heading's `#` marks, shown: the hang before a replaced heading's new text reads them (#2193). */
const HEADING_MARKS = Decoration.mark({ class: 'rl-syntax rl-heading-marks' });

/**
 * A hard line break's syntax (a backslash, or two or more spaces, in front of the line break),
 * hidden, and stepped over: the break is one character for the caret and for Backspace.
 */
const HARD_BREAK = Decoration.replace({ hardBreak: true });

/** Text the spell check leaves alone. */
const UNCHECKED = { spellcheck: 'false' };
const UNCHECKED_TEXT = Decoration.mark({ attributes: UNCHECKED });

/** Bullets by how deep their list is nested, as browsers draw them: a disc, a ring, a square. */
export const BULLETS = ['•', '◦', '▪'] as const;

/** Whether a node is in a table. */
function inTable(node: SyntaxNode): boolean {
  for (let up = node.parent; up; up = up.parent) if (up.name === 'Table') return true;
  return false;
}

/** How many quotes hold `node` (alerts too), as `>`s at the start of its lines: 0 outside one. */
function quotesHolding(node: SyntaxNode): number {
  let quotes = 0;
  for (let up = node.parent; up; up = up.parent) if (up.name === 'Blockquote') quotes++;
  return quotes;
}

/** Whether a quote that holds `node` is itself in a list item (`- a` then `  > - b`). */
function quoteInItem(node: SyntaxNode): boolean {
  let quoted = false;
  for (let up = node.parent; up; up = up.parent) {
    if (up.name === 'Blockquote') quoted = true;
    else if (quoted && up.name === 'ListItem') return true;
  }
  return false;
}

/** The start of a line's `>`s, one pattern for each count of quotes. */
const QUOTE_PREFIXES = new Map<number, RegExp>();

/**
 * Where a line of a list item starts after the `>`s (and the one space after each) of the `quotes`
 * quotes that hold the item, which the quotes hide (#2505): the line's start outside a quote, and
 * undefined on a line without them all (a lazy line).
 */
function afterQuotes(line: Line, quotes: number): number | undefined {
  if (quotes <= 0) return line.from;
  let pattern = QUOTE_PREFIXES.get(quotes);
  if (!pattern) {
    pattern = new RegExp(`^(?:[ \\t]{0,3}>[ \\t]?){${quotes}}`);
    QUOTE_PREFIXES.set(quotes, pattern);
  }
  const prefix = pattern.exec(line.text);
  return prefix ? line.from + prefix[0].length : undefined;
}

/** How many lists hold a list item, its own included. */
function listDepth(node: SyntaxNode): number {
  let depth = 0;
  for (let up = node.parent; up; up = up.parent) {
    if (up.name === 'BulletList' || up.name === 'OrderedList') depth++;
  }
  return depth;
}

/**
 * Inline elements: their class, the name of the marks that delimit them, and whether the spell
 * check leaves them alone.
 */
const INLINE: Record<string, { className: string; mark: string; unchecked?: true }> = {
  Emphasis: { className: 'rl-em', mark: 'EmphasisMark' },
  StrongEmphasis: { className: 'rl-strong', mark: 'EmphasisMark' },
  InlineCode: { className: 'rl-code', mark: 'CodeMark', unchecked: true },
  Strikethrough: { className: 'rl-strike', mark: 'StrikethroughMark' },
  // `<sub>` and `<sup>`, whose tags are the marks (script.ts).
  Subscript: { className: 'rl-sub', mark: 'SubscriptMark' },
  Superscript: { className: 'rl-sup', mark: 'SuperscriptMark' },
};

/** Nodes whose URL is part of their own syntax rather than a bare link. */
const URL_OWNERS = new Set(['Link', 'Image', 'Autolink', 'LinkReference']);

/**
 * Whether a caret is at `from`–`to`, ends included. A selection over text is no caret: a list
 * item's marker and box are drawn the same with a selection over them (#668).
 */
function caretTouches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some(
    (range) => range.empty && range.from <= to && range.to >= from,
  );
}

function onLine(state: EditorState, line: Line): boolean {
  return revealsSource(state, line.from, line.to);
}

/** The end of the spaces and tabs at `pos`. */
function spaceAfter(line: Line, pos: number): number {
  let i = pos - line.from;
  while (line.text[i] === ' ' || line.text[i] === '\t') i++;
  return line.from + i;
}

/** The end of the comments (the marks of tracked changes) that start at `pos`, or `pos`. */
function markersAfter(line: Line, pos: number): number {
  const comment = /^(?:<!--[^]*?-->)+/.exec(line.text.slice(pos - line.from));
  return comment ? pos + comment[0].length : pos;
}

/** The start of the spaces and tabs that end at `pos`. */
function spaceBefore(line: Line, pos: number): number {
  let i = pos - line.from;
  while (i > 0 && (line.text[i - 1] === ' ' || line.text[i - 1] === '\t')) i--;
  return line.from + i;
}

/** Columns from `from` to `to` on a line, with tab stops every 4 columns. */
function columns(line: Line, from: number, to: number): number {
  let cols = 0;
  for (let i = from - line.from; i < to - line.from; i++) {
    cols = line.text[i] === '\t' ? cols + 4 - (cols % 4) : cols + 1;
  }
  return cols;
}

/** A list marker drawn as a bullet, or as its number, in a box as wide as its source. */
class ListMarkWidget extends WidgetType {
  readonly text: string;
  readonly cols: number;

  constructor(text: string, cols: number) {
    super();
    this.text = text;
    this.cols = cols;
  }

  override eq(other: ListMarkWidget): boolean {
    return other.text === this.text && other.cols === this.cols;
  }

  override toDOM(): HTMLElement {
    const mark = document.createElement('span');
    mark.className = 'rl-list-mark';
    mark.style.setProperty('--rl-cols', String(this.cols));
    mark.textContent = this.text;
    return mark;
  }

  /** Clicking the marker puts the caret next to it, which shows its source. */
  override ignoreEvent(): boolean {
    return false;
  }
}

interface LineStyle {
  classes: Set<string>;
  /** Monospace columns at which wrapped lines hang. */
  hang?: number;
  /** The monospace columns the line's leading whitespace is drawn as wide as, if it is indented. */
  indent?: number;
  /** Where that whitespace starts: after the `>`s of the quotes that hold a list item (#2505). */
  indentFrom?: number;
  /** The monospace columns a box in a list item starts at, the item's text's: a callout's, a code
   * block's or a quote's. */
  box?: number;
}

/**
 * How far each level of a list is indented, in monospace columns, whatever its markers are in the
 * source: a bullet, a number and a task at the same level start at the same place, and so does
 * their text (a bullet's marker is two columns of source and a number's three).
 */
export const LEVEL_COLS = 3;

/** Collects decorations; line classes are merged so each line gets one line decoration. */
class Builder {
  readonly state: EditorState;
  private readonly ranges: Range<Decoration>[] = [];
  private readonly lines = new Map<number, LineStyle>();
  /** The first lines of the alerts, whose syntax their title stands for: their quote mark is none. */
  readonly titled = new Set<number>();

  constructor(state: EditorState) {
    this.state = state;
  }

  private style(line: Line | { from: number }): LineStyle {
    let style = this.lines.get(line.from);
    if (!style) this.lines.set(line.from, (style = { classes: new Set() }));
    return style;
  }

  push(range: Range<Decoration>): void {
    this.ranges.push(range);
  }

  lineClass(line: Line | { from: number }, className: string): void {
    this.style(line).classes.add(className);
  }

  /** A line of a quote `depth` deep (#1904): the class of that depth, for the shallower one's. */
  depthClass(line: Line | { from: number }, depth: number): void {
    const { classes } = this.style(line);
    classes.delete(`rl-quote-${depth - 1}`);
    classes.add(`rl-quote-${depth}`);
  }

  /** Code keeps its own indentation, so its lines don't hang like a list item's text. */
  unhang(line: Line | { from: number }): void {
    this.style(line).hang = undefined;
  }

  /** Calls `fn` for each line from the one at `from` to the one at `to`. */
  eachLine(from: number, to: number, fn: (line: Line, first: boolean, last: boolean) => void) {
    const { doc } = this.state;
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let n = first; n <= last; n++) fn(doc.line(n), n === first, n === last);
  }

  /** Calls `fn` with the start of each line from the one at `from` to the one at `to`: the lines
   * `eachLine` gives, read in one pass, where a block of code has thousands of them. */
  eachLineStart(
    from: number,
    to: number,
    fn: (line: { from: number }, first: boolean, last: boolean) => void,
  ): void {
    const { doc } = this.state;
    const first = doc.lineAt(from);
    const last = doc.lineAt(to).number;
    let at = first.from;
    let n = first.number;
    for (const text of doc.iterLines(first.number, last + 1)) {
      fn({ from: at }, n === first.number, n === last);
      at += text.length + 1;
      n++;
    }
  }

  /** Text drawn with `className`, which with `unchecked` the spell check leaves alone. */
  mark(from: number, to: number, className: string, unchecked = false): void {
    if (from >= to) return;
    const spec = unchecked ? { class: className, attributes: UNCHECKED } : { class: className };
    this.push(Decoration.mark(spec).range(from, to));
  }

  /** Text the spell check leaves alone, drawn as it is. */
  unchecked(from: number, to: number): void {
    if (from < to) this.push(UNCHECKED_TEXT.range(from, to));
  }

  /** Shows syntax in the syntax color, or hides it. */
  syntax(from: number, to: number, shown: boolean, mark: Decoration = SYNTAX): void {
    if (from >= to) return;
    this.push(shown ? mark.range(from, to) : HIDDEN.range(from, to));
  }

  /**
   * A line inside a list item: its leading whitespace is set in the monospace font, so nesting
   * shows, and its wrapped lines hang at `hang` monospace columns, where its text starts.
   */
  indent(line: Line, hang: number, indent: number = hang, from: number = line.from): void {
    const style = this.style(line);
    style.hang = hang;
    style.indent = indent;
    if (from !== line.from) style.indentFrom = from;
  }

  /** A line of a block in a quoted list item that keeps no hang of the item's: code, a quote. */
  unindent(line: Line | { from: number }): void {
    const style = this.style(line);
    style.hang = undefined;
    style.indent = undefined;
    style.indentFrom = undefined;
  }

  /**
   * The lines `open` to `close` (1-based) of a Quarto callout: in a list item, their box starts
   * where the item's text does, the opening fence's hang, rather than at the column's edge (#1538).
   */
  boxInItem(open: number, close: number): void {
    const { doc } = this.state;
    const hang = this.lines.get(doc.line(open).from)?.hang;
    if (!hang) return;
    for (let n = open; n <= close; n++) this.boxLine(doc.line(n), hang);
  }

  /** A line of a box in a list item, which starts `columns` monospace columns in (`box`). */
  boxLine(line: Line | { from: number }, columns: number): void {
    this.style(line).box = columns;
  }

  /**
   * The monospace columns at which the text of the list item that holds `node` starts, as drawn,
   * where `node` is a block directly in it, one that starts a line of its own (#1551). Undefined
   * for a block outside a list, and for a block in an item in a quote, whose box stays at the
   * quote's text (the item's paragraphs and pictures hang, #2505).
   */
  itemTextColumn(node: SyntaxNode): number | undefined {
    const item = node.parent;
    if (item?.name !== 'ListItem') return undefined;
    if (quotesHolding(item)) return undefined;
    const { doc } = this.state;
    const line = doc.lineAt(node.from);
    // The item's first line holds its marker, and a block that starts there is drawn with it.
    if (line.number === doc.lineAt(item.from).number) return undefined;
    if (!/^[ \t]*$/.test(doc.sliceString(line.from, node.from))) return undefined;
    return this.lines.get(doc.lineAt(item.from).from)?.hang || undefined;
  }

  /**
   * The leading whitespace of a list line, in the monospace font, drawn `cols` columns wide: its
   * source's width is scaled to it (the font size of a space is its width).
   */
  private drawIndent(line: Line, cols: number, from: number = line.from): void {
    const to = spaceAfter(line, from);
    const source = columns(line, from, to);
    if (to <= from) return;
    const attributes: Record<string, string> =
      source === cols ? {} : { style: `font-size: ${cols / source}em` };
    this.push(Decoration.mark({ class: 'rl-indent', attributes }).range(from, to));
  }

  finish(): DecorationSet {
    for (const [from, { classes, hang, indent, indentFrom, box }] of this.lines) {
      if (hang) classes.add('rl-hang');
      if (box) classes.add('rl-box-in-item');
      if (indent !== undefined) this.drawIndent(this.state.doc.lineAt(from), indent, indentFrom);
      if (!classes.size) continue;
      const spec = { class: [...classes].join(' ') };
      const style = [hang ? `--rl-hang: ${hang}` : '', box ? `--rl-box: ${box}` : ''];
      const declarations = style.filter(Boolean).join('; ');
      const attributes: Record<string, string> = declarations ? { style: declarations } : {};
      // The lines of code and front matter are never spell checked.
      if (classes.has('rl-codeblock') || classes.has('rl-frontmatter')) {
        Object.assign(attributes, UNCHECKED);
      }
      const line = Object.keys(attributes).length ? { ...spec, attributes } : spec;
      this.ranges.push(Decoration.line(line).range(from));
    }
    return Decoration.set(this.ranges, true);
  }
}

/**
 * Whether a heading or a list item is only its mark, with nothing after it, not even the space:
 * a `#` or a `-` being typed in an empty paragraph, which becomes a block on the space, as in Docs
 * (design: block editing, "Typed syntax"). Until then the line is drawn as body text, so that it
 * does not change kind with each character.
 */
function loneMark(state: Source, node: SyntaxNode, mark: string): boolean {
  const first = node.getChild(mark);
  if (!first) return false;
  const line = state.doc.lineAt(first.from);
  const rest = state.sliceDoc(first.to, line.to).replace(/<!--[^]*?-->/g, '');
  return rest === '' && node.to <= line.to;
}

/** The text that a node is read from: a state, or the reading of one. */
type Source = Pick<EditorState, 'doc' | 'sliceDoc'>;

/** The marker of a list item with nothing after it, which has no block to take the space above. */
function emptyItemMark(state: Source, node: SyntaxNode): SyntaxNode | null {
  const mark = node.getChild('ListMark');
  if (!mark || loneMark(state, node, 'ListMark')) return null;
  const line = state.doc.lineAt(mark.from);
  if (node.to > line.to || node.getChild('Task')) return null;
  return /^[ \t]*$/.test(state.sliceDoc(mark.to, line.to).replace(/<!--[^]*?-->/g, ''))
    ? mark
    : null;
}

function atxHeading(b: Builder, node: SyntaxNode, level: string): void {
  const line = b.state.doc.lineAt(node.from);
  b.lineClass(line, `rl-h${level}`);
  // The `#`s show as source while the caret is in them or at the start of the text, as bold's
  // asterisks do at the start of the bold text (#1579), not whenever it is on the line. A selection
  // shows them while it lies in them and the space after the opening ones, which goes with them
  // (`showsSource`).
  const marks = node.getChildren('HeaderMark');
  const shown = marks.some((mark) => {
    const end = mark.from === node.from ? spaceAfter(line, mark.to) : mark.to;
    // A caret past the hidden marks of tracked changes that follow the space (`## <!--ins k3x9-->`)
    // is before the first visible letter: it shows them as a caret at the start of the text does
    // (#1713). A selection reaches only the space, as before.
    const start = mark.from === node.from ? markersAfter(line, end) : end;
    return b.state.selection.ranges.some((range) =>
      range.empty ? showsSource(range, mark.from, start) : showsSource(range, mark.from, end, end),
    );
  });
  let hiddenTo = node.from;
  for (const mark of marks) {
    if (shown) {
      b.syntax(mark.from, mark.to, true, HEADING_MARKS);
    } else if (mark.from === node.from) {
      hiddenTo = spaceAfter(line, mark.to);
      b.syntax(mark.from, hiddenTo, false);
    } else {
      b.syntax(Math.max(hiddenTo, spaceBefore(line, mark.from)), mark.to, false);
    }
  }
}

/** Whether an entity is the whole text of its paragraph and is `&nbsp;`: a line of room. */
function isRoom(state: EditorState, node: SyntaxNode): boolean {
  const paragraph = node.parent;
  return (
    state.sliceDoc(node.from, node.to) === '&nbsp;' &&
    paragraph?.name === 'Paragraph' &&
    paragraph.parent?.name === 'Document' &&
    state
      .sliceDoc(paragraph.from, paragraph.to)
      .replace(/<!--[^]*?-->/g, '')
      .trim() === '&nbsp;'
  );
}

/** A hard line break: its syntax is hidden (the line break itself is drawn as the break). */
function hardBreak(b: Builder, node: SyntaxNode): void {
  // The node ends with the line break; the syntax is what comes before it.
  const end = node.to - 1;
  if (end > node.from && b.state.sliceDoc(end, node.to) === '\n') {
    b.push(HARD_BREAK.range(node.from, end));
  }
}

function setextHeading(b: Builder, node: SyntaxNode, level: string): void {
  const { doc } = b.state;
  const mark = node.getChild('HeaderMark');
  if (!mark) return;
  const underline = doc.lineAt(mark.from);
  b.eachLine(node.from, underline.from - 1, (line) => b.lineClass(line, `rl-h${level}`));
  if (revealsSource(b.state, node.from, node.to)) b.syntax(mark.from, mark.to, true);
  // The line break before the underline goes too, so the underline takes no space.
  else b.syntax(underline.from - 1, underline.to, false);
}

/**
 * An alert (#311): the lines of its quote are a box, tinted, and its first line a title, with an
 * icon, the type's name and a menu, in the place of `> [!NOTE]`. The source shows while the
 * selection touches that syntax. A title that follows the type in the text stays text, set apart.
 */
function calloutBox(b: Builder, node: SyntaxNode, callout: Callout): void {
  const { state } = b;
  const active = revealsSource(state, node.from, node.to);
  b.eachLine(node.from, node.to, (line, first, last) => {
    b.lineClass(line, 'rl-callout');
    b.lineClass(line, `rl-callout-${callout.type}`);
    if (first) {
      b.lineClass(line, 'rl-callout-first');
      b.lineClass(line, 'rl-callout-title');
      if (active) b.lineClass(line, 'rl-callout-active');
    }
    if (last) b.lineClass(line, 'rl-callout-last');
  });
  b.titled.add(callout.from);
  if (revealsSource(state, callout.from, callout.to)) b.syntax(callout.from, callout.to, true);
  else {
    const widget = new CalloutTitleWidget(callout, pendingCallout(state, callout.from));
    b.push(Decoration.replace({ widget }).range(callout.from, callout.to));
  }
  // The title is the rest of the line, with the markers of changes inside it, which are no text.
  if (callout.title !== '') {
    b.mark(callout.to, b.state.doc.lineAt(callout.from).to, 'rl-callout-text');
  }
}

function quoteMark(b: Builder, node: SyntaxNode): void {
  if (b.titled.has(node.from)) return;
  const line = b.state.doc.lineAt(node.from);
  // Shown only while the caret is at the marker, as a heading's `#`s.
  const hiddenTo = Math.min(spaceAfter(line, node.to), node.to + 1);
  if (revealsSource(b.state, node.from, node.to, hiddenTo)) b.syntax(node.from, node.to, true);
  else b.syntax(node.from, hiddenTo, false);
}

/**
 * The numbers of a numbered list's items as Markdown counts them, by the start of each item's
 * marker: the first item's number, then one more for each item, each with its own `.` or `)`.
 */
function countedNumbers(
  read: { sliceDoc(from: number, to?: number): string },
  list: SyntaxNode,
  numbers: Map<number, string>,
  back: (pos: number) => number = (pos) => pos,
): void {
  const items = list.getChildren('ListItem');
  const first = items[0]?.getChild('ListMark');
  const start = first ? Number.parseInt(read.sliceDoc(first.from, first.to), 10) : NaN;
  if (!Number.isFinite(start)) return;
  items.forEach((item, i) => {
    const mark = item.getChild('ListMark');
    if (!mark) return;
    const delimiter = read.sliceDoc(mark.to - 1, mark.to);
    numbers.set(back(mark.from), `${start + i}${delimiter}`);
  });
}

function listItem(b: Builder, node: SyntaxNode, numbers: ReadonlyMap<number, string>): void {
  const { state } = b;
  const mark = node.getChild('ListMark');
  if (!mark) return;
  const line = state.doc.lineAt(mark.from);
  const content = spaceAfter(line, mark.to);
  const marker = node.getChild('Task')?.getChild('TaskMarker') ?? null;
  const boxEnd = marker ? spaceAfter(line, marker.to) : content;
  const text = state.sliceDoc(mark.from, mark.to);
  const bullet = BULLETS[Math.min(listDepth(node), BULLETS.length) - 1] ?? BULLETS[0];
  // A number as Markdown counts it; its source shows with the caret on it (below).
  const drawn = /^[-+*]$/.test(text) ? bullet : (numbers.get(mark.from) ?? text);
  // The marker's box is as wide for a bullet as for a number, and the item starts where its
  // level does, whatever its source says: a task's box is wider, a long number a column more.
  const cols = marker ? columns(line, mark.from, boxEnd) : Math.max(LEVEL_COLS, drawn.length + 1);
  const start = (listDepth(node) - 1) * LEVEL_COLS;
  const hang = start + cols;
  // In a quote the item hangs after the quote's `>`s as it does at the margin (#2505). In an alert
  // or a callout, whose lines are a box, and in a quote that is itself in an item (whose lines
  // start with the item's indentation before their `>`s), it draws no hang of its own, as before.
  const quotes = quotesHolding(node);
  const callout = quotes > 0 && quotesAround(state, node).length < quotes;
  const lead = callout || (quotes > 0 && quoteInItem(node)) ? undefined : afterQuotes(line, quotes);
  const textCol = columns(line, lead ?? line.from, content);
  b.lineClass(line, 'rl-li');
  const plain =
    lead !== undefined && /^[ \t]*$/.test(line.text.slice(lead - line.from, mark.from - line.from));
  if (plain) {
    // A task's text starts after its box, so its wrapped lines hang there.
    b.indent(line, hang, start, lead);
  }
  // A task's source shows while the caret is on its marker, as a list marker's does; a selection
  // over it leaves the bullet, the number and the box as they are drawn (#668).
  const shown = caretTouches(state, mark.from, marker ? marker.to : mark.to);
  // A box is drawn, empty or not (an item with no text yet is an empty box at its indent), unless
  // a pending change we can't draw as a box covers its marker: then it stays source. A box with a
  // pending change of its own is drawn in its new state, in its author's color.
  const pending = marker ? pendingBox(state, marker.from, marker.to) : null;
  const box = marker && pending !== 'source' ? marker : null;
  // The drawn marker or box takes in the white space after it, which is the item's syntax, but
  // never a caret: one between those spaces (the text starts with a space where Return split it
  // before one, or a file has it so) ends it there, and the spaces after the caret show. Inside
  // the drawing the browser types after it, while the caret stays in front of the hidden space,
  // and every letter went in at the same place, in front of the one before (#2331).
  const drawnTo = (from: number, to: number) =>
    state.selection.ranges.reduce(
      (end, range) => (range.empty && range.head > from && range.head < end ? range.head : end),
      to,
    );
  if (shown) {
    b.syntax(mark.from, mark.to, true);
    // The box's source is monospace too, so showing it doesn't move the item's text: a marker's
    // source is as wide as its drawn box, which a bullet's two columns are not.
    if (marker) b.mark(mark.from, boxEnd, 'rl-list-source');
    else {
      const style = `display: inline-block; text-indent: 0; width: calc(${cols} * 0.6em)`;
      b.push(
        Decoration.mark({ class: 'rl-list-source', attributes: { style } }).range(
          mark.from,
          content,
        ),
      );
    }
  } else if (box) {
    const checked = /\[[xX]\]/.test(state.sliceDoc(box.from, box.to));
    const widget = new TaskBoxWidget(
      checked,
      columns(line, mark.from, boxEnd),
      pending === null || pending === 'source' ? null : pending,
    );
    b.push(Decoration.replace({ widget }).range(mark.from, drawnTo(box.to, boxEnd)));
  } else {
    const widget = new ListMarkWidget(drawn, cols);
    b.push(Decoration.replace({ widget }).range(mark.from, drawnTo(mark.to, content)));
  }
  // Continuation lines hang at their own indentation; nested items set their own below.
  b.eachLine(node.from, node.to, (next, first) => {
    if (first) return;
    // In a quote, a line's place is counted after the quote's `>`s; a lazy line, without them, and
    // a line of an alert or a callout, from the line's start.
    const from = (plain && quotes > 0 && afterQuotes(next, quotes)) || next.from;
    // A continuation line keeps its place relative to the item's text.
    const at = columns(next, from, spaceAfter(next, from));
    // A lazy one, at the margin, stays there.
    b.indent(next, plain && at > 0 ? Math.max(0, hang + at - textCol) : at, undefined, from);
  });
}

/** The quotes drawn as quotes, not as alerts, that hold `node`, the outermost first. */
function quotesAround(state: EditorState, node: SyntaxNode): SyntaxNode[] {
  const quotes: SyntaxNode[] = [];
  for (let up = node.parent; up; up = up.parent) {
    if (up.name === 'Blockquote' && !calloutOf(state, up)) quotes.unshift(up);
  }
  return quotes;
}

/**
 * A quote drawn as a quote that the pass met (#1904): its range, where the quotes start that hold
 * it and it, the outermost first, and the quote that holds it (its index in `QuoteMap`, or -1).
 */
interface MetQuote {
  from: number;
  to: number;
  chain: number[];
  parent: number;
}

/** The quotes the pass met, in the order it met them, which is their order in the document. */
type QuoteMap = MetQuote[];

/** Where the quotes start that hold `pos`, the outermost first, of those the pass met. */
function quoteStarts(map: QuoteMap, pos: number): readonly number[] {
  // The last quote that starts at or before `pos`, and then the quotes that hold it, to the one
  // that holds `pos` too.
  let low = 0;
  let high = map.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (map[middle]!.from <= pos) low = middle + 1;
    else high = middle;
  }
  for (let at = low - 1; at >= 0; at = map[at]!.parent) {
    if (map[at]!.to >= pos) return map[at]!.chain;
  }
  return [];
}

/** How many times the quotes of a line were looked up in the tree, for tests (#1904). */
export const quoteStats = { lookups: 0 };

/** The quotes drawn as quotes that hold `line`, the outermost first: what its end is in. */
function quotesAt(state: EditorState, line: Line): SyntaxNode[] {
  quoteStats.lookups++;
  const inner = syntaxTree(state).resolveInner(line.to, -1);
  return inner.name === 'Blockquote' && !calloutOf(state, inner)
    ? [...quotesAround(state, inner), inner]
    : quotesAround(state, inner);
}

/**
 * The next block with text in the direction `dir` from `line`, of `leaves` (in document order),
 * as a place in it: past the line's end for the block below it, before the line's start for the
 * block above. Null where there is none.
 */
function leafBeside(leaves: readonly SyntaxNode[], line: Line, dir: 1 | -1): number | null {
  let low = 0;
  let high = leaves.length;
  // The first block that starts past the line's end, or past its start.
  const edge = dir > 0 ? line.to : line.from - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (leaves[middle]!.from <= edge) low = middle + 1;
    else high = middle;
  }
  const leaf = dir > 0 ? leaves[low] : leaves[low - 1];
  return leaf ? leaf.from : null;
}

/**
 * How many quotes hold both `line` and the block with text next to it in the direction `dir`
 * (lines of quote marks alone are the quote's own blank lines), from the outermost: those whose
 * bars go on through the space between the two; and how many hold `line`.
 */
function sharedQuotes(
  state: EditorState,
  line: Line,
  dir: 1 | -1,
  map: QuoteMap,
  leaves: readonly SyntaxNode[],
): { shared: number; depth: number } {
  const none = { shared: 0, depth: 0 };
  const here = quoteStarts(map, line.to);
  if (!here.length) return none;
  // The block next to it, of those the pass met; past them (the window drawn ends there), the
  // next line with text, and its quotes from the tree.
  const beside = leafBeside(leaves, line, dir);
  let there: readonly number[];
  if (beside !== null) there = quoteStarts(map, beside);
  else {
    const { doc } = state;
    let n = line.number + dir;
    while (n >= 1 && n <= doc.lines && /^[\s>]*$/.test(doc.line(n).text)) n += dir;
    if (n < 1 || n > doc.lines) return none;
    there = quotesAt(state, doc.line(n)).map((quote) => quote.from);
  }
  let shared = 0;
  while (shared < here.length && here[shared] === there[shared]) shared++;
  return { shared, depth: here.length };
}

/**
 * An HTML block, drawn (`htmlBlock`): true when it is. While its source is open in a quote, the
 * quote's marks on its lines are hidden as on the quote's other lines, as in code (#1904); drawn,
 * the drawing stands for them.
 */
function quotedHtmlBlock(b: Builder, node: SyntaxNode): boolean {
  const drawn = htmlBlock(b, node);
  if (drawn === 'source') for (const mark of node.getChildren('QuoteMark')) quoteMark(b, mark);
  return !!drawn;
}

function codeBlock(b: Builder, node: SyntaxNode): void {
  // Runs after any list item around the block, so it can take back that item's hang, and start the
  // box where the item's text does, as a callout's does (#1551).
  const box = b.itemTextColumn(node);
  // In an item in a quote, the code keeps the quote's column, as it did before #2505.
  const inQuotedItem = node.parent?.name === 'ListItem' && quotesHolding(node) > 0;
  b.eachLineStart(node.from, node.to, (line, first, last) => {
    b.lineClass(line, 'rl-codeblock');
    if (first) b.lineClass(line, 'rl-codeblock-first');
    if (last) b.lineClass(line, 'rl-codeblock-last');
    b.unhang(line);
    if (box) b.boxLine(line, box);
    else if (inQuotedItem) b.unindent(line);
  });
  // Fences, with the language, show while the selection is in the block.
  const shown = revealsSource(b.state, node.from, node.to);
  for (const mark of node.getChildren('CodeMark')) {
    b.syntax(mark.from, b.state.doc.lineAt(mark.from).to, shown);
  }
  // In a quote, the `>` that starts each of the code's lines is the quote's, not the code's: it is
  // hidden as it is on the quote's other lines (#1904).
  for (const mark of node.getChildren('QuoteMark')) quoteMark(b, mark);
}

function horizontalRule(b: Builder, node: SyntaxNode): void {
  const line = b.state.doc.lineAt(node.from);
  b.lineClass(line, 'rl-hr');
  b.syntax(node.from, node.to, onLine(b.state, line));
}

function inline(
  b: Builder,
  node: SyntaxNode,
  className: string,
  markName: string,
  unchecked = false,
): void {
  b.mark(node.from, node.to, className, unchecked);
  const shown = revealsSource(b.state, node.from, node.to);
  for (const mark of node.getChildren(markName)) b.syntax(mark.from, mark.to, shown);
}

function link(b: Builder, node: SyntaxNode): void {
  const [open, close] = node.getChildren('LinkMark');
  // A bracketed phrase with no destination or reference, such as "[sic]", stays text.
  if (!open || !close || !(node.getChild('URL') || node.getChild('LinkLabel'))) return;
  const shown = revealsSource(b.state, node.from, node.to);
  b.mark(open.to, close.from, 'rl-link');
  b.syntax(open.from, open.to, shown);
  b.syntax(close.from, node.to, shown);
}

/** What a cell is drawn with that has no node of its own (#1738): see `table-cell.ts`. */
function tableCell(b: Builder, node: SyntaxNode): void {
  const marks = cellMarks(b.state, node);
  for (const at of marks.escapes) b.syntax(at, at + 1, revealsSource(b.state, at, at + 2));
  for (const found of marks.links) {
    const shown = revealsSource(b.state, found.open, found.close[1]);
    b.mark(found.text[0], found.text[1], 'rl-link');
    b.syntax(found.open, found.text[0], shown);
    b.syntax(found.close[0], found.close[1], shown);
  }
}

function autolink(b: Builder, node: SyntaxNode): void {
  const shown = revealsSource(b.state, node.from, node.to);
  for (const mark of node.getChildren('LinkMark')) b.syntax(mark.from, mark.to, shown);
  const url = node.getChild('URL');
  if (url) b.mark(url.from, url.to, 'rl-link', true);
}

/**
 * An image drawn in place of its syntax, while the selection is elsewhere. True where a figure's
 * words are left as text in the line (#1585), which the marks in them are drawn in (#1626).
 */
function image(b: Builder, node: SyntaxNode): boolean {
  // A tag that is no image, or a block that holds more than one, stays source.
  const element = imageOfNode(b.state, node);
  if (!element) return false;
  // A picture with attributes has them as a chip after it, and a figure has its caption (#1585,
  // #1586): its words are text, and a caret in them or in the attributes leaves the picture drawn.
  const picture = pictureOf(b.state, node, element);
  // The image stays drawn while it is selected or the caret is beside it (a click selects it, #675);
  // only a selection with an end inside its syntax shows the source.
  if (
    selectionInside(b.state, element.from, element.to, picture ? drawnFrom(picture) : undefined)
  ) {
    // Its source shows, and the spell check leaves the path alone.
    const url = node.getChild('URL');
    if (url) b.unchecked(url.from, url.to);
    return false;
  }
  // The ledger is hidden, and what it holds is never fetched.
  const ledger = b.state.field(parsedField).ledgerRange;
  if (ledger && element.from < ledger.to && element.to > ledger.from) return false;
  const decoration = imageDecoration(b.state, node);
  if (!decoration) return false;
  if (!picture) {
    b.push(decoration.range(element.from, element.to));
    return false;
  }
  // The picture stands for `![`, or for `![alt](src)` where there is no caption; a figure's words
  // stay text, and `](sketch.png)` is hidden. The attributes are a chip, or their source while the
  // caret is in them (quarto-figure.ts draws the label).
  const { figure, attrs } = picture;
  b.push(decoration.range(element.from, figure ? figure.words.from : attrs.from));
  if (figure) {
    b.mark(figure.words.from, figure.words.to, 'rl-figure-words');
    b.push(Decoration.replace({ imageAtom: true }).range(figure.words.to, attrs.from));
  }
  if (attrsOpen(b.state, picture)) b.mark(attrs.from, attrs.to, 'rl-attr-source', true);
  else {
    b.push(
      Decoration.replace({ widget: new ChipWidget(attrs.chip), imageAtom: true }).range(
        attrs.from,
        attrs.to,
      ),
    );
  }
  b.lineClass(b.state.doc.lineAt(element.from), figure ? 'rl-figure' : 'rl-picture-attrs');
  return figure !== null;
}

/**
 * YAML front matter (`FrontMatter`, a node of the parse, #154), a `---` line that opens the
 * document through a closing `---` or `...` line: a dimmed monospace block, its delimiters hidden
 * away from the selection like a code block's fences.
 */
function frontMatter(b: Builder, node: SyntaxNode): void {
  b.eachLine(node.from, node.to, (line, first, last) => {
    b.lineClass(line, 'rl-frontmatter');
    if (first) b.lineClass(line, 'rl-frontmatter-first');
    if (last) b.lineClass(line, 'rl-frontmatter-last');
  });
  const shown = revealsSource(b.state, node.from, node.to);
  for (const mark of node.getChildren('FrontMatterMark')) {
    b.syntax(mark.from, b.state.doc.lineAt(mark.from).to, shown);
  }
}

/**
 * The preview's decorations for a state. Exported for tests; the editor caches them. The Plain view
 * shows the source as written, without them.
 */
export function previewDecorations(state: EditorState, window?: Window): DecorationSet {
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const b = new Builder(state);
  /** The leaf blocks, in document order, for the space between them. */
  const leaves: SyntaxNode[] = [];
  const numbers = new Map<number, string>();
  /** The quotes the pass met, and where each starts among them. */
  const quotes: QuoteMap = [];
  const quoteAt = new Map<number, number>();
  // The blocks for the space between them and the numbers, as the person sees them: with an empty
  // paragraph open, as if it held a character.
  const read = readTree(state);
  const live = read.tree === syntaxTree(state);
  // A window is read from the reading's tree in its own places, while a block is open (#2176).
  const bounds = window ? { from: window.context, to: window.reach } : {};
  if (!live) {
    read.tree.iterate({
      ...(window ? { from: read.forth(window.context), to: read.forth(window.reach) } : {}),
      enter: (ref) => {
        if (leafKind(ref.name)) leaves.push(ref.node);
        else if (ref.name === 'ListItem') {
          // An empty item keeps the space above it while an empty paragraph is open too.
          const mark = emptyItemMark(read.reading, ref.node);
          if (mark) leaves.push(mark);
        } else if (ref.name === 'OrderedList')
          countedNumbers(read.reading, ref.node, numbers, read.back);
      },
    });
  }
  // The end of what a drawn HTML block took: a table of Markdown in cells takes the blocks between its
  // tags (#1902), which nothing else draws.
  let taken = -1;
  syntaxTree(state).iterate({
    ...bounds,
    enter: (ref) => {
      if (ref.from < taken) return false;
      const node = ref.node;
      const name = ref.name;
      if (live && leafKind(name)) leaves.push(node);
      // An empty item has no block of its own: its marker stands for it, so that the space above
      // it is the item's from the first, not from the first letter typed in it (#509).
      else if (live && name === 'ListItem') {
        const mark = emptyItemMark(state, node);
        if (mark) leaves.push(mark);
      }
      const inlineSpec = INLINE[name];
      if (inlineSpec) {
        inline(b, node, inlineSpec.className, inlineSpec.mark, inlineSpec.unchecked);
        return name !== 'InlineCode';
      }
      if (name.startsWith('ATXHeading')) {
        if (!loneMark(state, node, 'HeaderMark')) atxHeading(b, node, name.slice(-1));
      } else if (name.startsWith('SetextHeading')) setextHeading(b, node, name.slice(-1));
      else if (name === 'Blockquote') {
        const callout = calloutOf(state, node);
        if (callout) calloutBox(b, node, callout);
        else {
          // A quote in a list item stands under the item's text, its bar there (#1551): so does the
          // alert that GitHub reads only at the left edge, which is a plain quote anywhere else.
          const box = b.itemTextColumn(node);
          // A quote in a quote has a bar of its own (#1904): its lines take its depth for the
          // depth of the quote around it (the pass meets a quote before what it holds).
          const around = quotesAround(state, node);
          const holder = around.length ? quoteAt.get(around[around.length - 1]!.from) : undefined;
          const chain = [...around.map((quote) => quote.from), node.from];
          quoteAt.set(node.from, quotes.length);
          quotes.push({ from: node.from, to: node.to, chain, parent: holder ?? -1 });
          const depth = Math.min(chain.length, QUOTE_DEPTHS);
          // A quote in an item in a quote keeps the outer quote's column, as before #2505.
          const inQuotedItem = node.parent?.name === 'ListItem' && around.length > 0;
          b.eachLine(node.from, node.to, (line) => {
            b.lineClass(line, 'rl-quote');
            if (box) b.boxLine(line, box);
            else if (inQuotedItem) b.unindent(line);
            if (depth > 1) b.depthClass(line, depth);
          });
        }
      } else if (name === 'QuoteMark') quoteMark(b, node);
      else if (name === 'OrderedList' && live) countedNumbers(state, node, numbers);
      else if (name === 'ListItem') {
        if (!loneMark(state, node, 'ListMark')) listItem(b, node, numbers);
      } else if (name === 'HorizontalRule') horizontalRule(b, node);
      else if (name === 'Link') link(b, node);
      else if (name === 'TableCell') tableCell(b, node);
      else if (name === 'Autolink') autolink(b, node);
      else if (name === 'HardBreak') hardBreak(b, node);
      else if (name === 'HtmlElement') htmlElement(b, node);
      // A `<br>` in a table cell is drawn by the table (table/layout.ts).
      else if (name === 'HtmlBreak' || name === 'HtmlWbr') {
        if (!inTable(node)) {
          const decoration = name === 'HtmlBreak' ? htmlBreak() : htmlWbr();
          b.push(decoration.range(node.from, node.to));
        }
      } else if (name === 'HtmlDropped')
        b.syntax(node.from, node.to, revealsSource(state, node.from, node.to));
      else if (name === 'HtmlChip') htmlChip(b, node);
      else if (name === 'HTMLBlock' && htmlHeading(b, node.node)) return false;
      else if (name === 'HTMLBlock' && quotedHtmlBlock(b, node.node)) {
        // A table of Markdown in cells takes the blocks up to its end (#1902).
        taken = splitTableFrom(state, node.node)?.to ?? taken;
        return false;
      } else if (name === 'Image' || name === 'HTMLTag' || name === 'HTMLBlock') {
        // An image inside a figure's words is text of the caption, as it is written.
        if (name === 'Image' && node.parent?.name === 'Image') return false;
        // An `<img>` tag is an image too (#526: it is what an image with a size is written as).
        if (imageOfNode(state, node.node)) {
          // The words of a figure are text: the marks in them are visited, and drawn as a
          // paragraph's are (#1626).
          return image(b, node.node);
        }
        return true;
      } else if (name === 'URL') {
        // A URL is never spell checked: a bare one is drawn as a link, the one of an autolink is
        // drawn by `autolink`, and the others show only as syntax around the caret.
        const owner = node.parent?.name ?? '';
        if (!URL_OWNERS.has(owner)) b.mark(node.from, node.to, 'rl-link', true);
        else if (owner !== 'Autolink') b.unchecked(node.from, node.to);
      } else if (name === 'Escape')
        b.syntax(node.from, node.from + 1, revealsSource(state, node.from, node.to));
      // Entities in table cells are drawn by the table widget, not here (out of scope for now).
      else if (name === 'Entity') {
        // A paragraph of `&nbsp;` alone is a line of room: an empty line, with the caret in it too.
        if (isRoom(state, node)) {
          b.push(roomDecoration().range(node.from, node.to));
          return true;
        }
        const decoration = revealsSource(state, node.from, node.to)
          ? null
          : entityDecoration(state, node.from, node.to);
        if (decoration) b.push(decoration.range(node.from, node.to));
      } else if (name === 'Emoji') {
        const decoration = revealsSource(state, node.from, node.to)
          ? null
          : emojiDecoration(state, node.from, node.to);
        if (decoration) b.push(decoration.range(node.from, node.to));
      } else if (name === 'TableDelimiter') b.syntax(node.from, node.to, true);
      else if (name === 'FencedCode' || name === 'CodeBlock') {
        codeBlock(b, node);
        return false;
      } else if (name === 'FrontMatter') {
        frontMatter(b, node);
        return false;
      }
      return true;
    },
  });
  const quarto = quartoCalloutBoxes(state);
  for (const box of quarto) b.boxInItem(box.open, box.close);
  for (const { line, spacing, below, apart, clip, spacer } of spacings(
    read.reading,
    leaves,
    quarto,
  )) {
    if (spacer) {
      // A table under a table: the second has no first line to take the space, so its box takes
      // it, above its first row (the theme's `rl-space-*-table`). A block of its own stood between
      // them once, in a box of the table's with no line in it, and CodeMirror left that box out
      // when it measured lines drawn from there on: every height after it went to the block
      // before, and the view moved with them (#1875).
      b.lineClass(state.doc.line(line), `rl-space-${spacing}-table`);
      continue;
    }
    const kind = below ? '-below' : apart ? '-apart' : clip ? '-clip' : '';
    const at = state.doc.line(line);
    b.lineClass(at, `rl-space-${spacing}${kind}`);
    // The quotes that hold the blocks on both sides of the space: their bars go through it (#1904).
    const down = below || !!clip;
    const { shared, depth } = sharedQuotes(state, at, down ? 1 : -1, quotes, leaves);
    const side = down ? 'down' : 'on';
    if (shared) {
      b.lineClass(at, `rl-quote-${side}`);
      // Which of the line's inner bars stop at the space: none when every quote of it goes on.
      if (shared < Math.min(depth, QUOTE_DEPTHS)) {
        b.lineClass(at, `rl-quote-${side}-${Math.min(shared, QUOTE_DEPTHS - 1)}`);
      }
    }
  }
  return b.finish();
}

/** What the preview field holds: the decorations, and the hard breaks and images among them. */
interface Preview {
  decorations: DecorationSet;
  /** The hard breaks' syntax and the images, as what the caret steps over. */
  breaks: DecorationSet;
  /**
   * Past the end of a tree cut short, the preview drawn before, kept until the parse reaches it, and
   * what drew each stretch of it (#1650, `tracked/past.ts`). Null where the preview is the state's
   * tree's to its end, or was drawn whole from a tree cut short: then the part past the tree is
   * drawn as the parse reaches it.
   */
  past: readonly Past[] | null;
}

/** How often the preview was drawn whole, and in windows, for tests. */
export const previewStats = { whole: 0, windowed: 0 };

const isBreak = (value: Decoration) => {
  const spec = value.spec as { hardBreak?: true; imageAtom?: true };
  return spec.hardBreak === true || spec.imageAtom === true;
};

function previewOf(decorations: DecorationSet, breaks?: DecorationSet): Preview {
  return {
    decorations,
    breaks: breaks ?? decorations.update({ filter: (_from, _to, value) => isBreak(value) }),
    past: null,
  };
}

/** The preview drawn whole. */
function wholePreview(state: EditorState): Preview {
  previewStats.whole++;
  return previewOf(previewDecorations(state));
}

/**
 * The preview's decorations after a transaction. A change of the text, the selection or the parse
 * redraws only the blocks it can touch (`windowsOf`), and keeps and maps the rest; what no window
 * can hold (a switch of view, an open block, the images drawn again) redraws all of it.
 */
function updatePreview(value: Preview, tr: Transaction): Preview {
  const state = tr.state;
  const everything =
    tr.effects.some((effect) => effect.is(refreshImagesEffect)) ||
    // The HTML blocks whose source is open, or held open by a match of Find.
    state.field(openedField, false) !== tr.startState.field(openedField, false) ||
    state.field(viewModeField, false) !== tr.startState.field(viewModeField, false) ||
    // The names of emoji that a host gave, or took away, after the text was drawn.
    state.facet(emojiLookup) !== tr.startState.facet(emojiLookup) ||
    // A rename to another dialect reads an image's attribute block, or stops reading it.
    state.facet(dialectFacet) !== tr.startState.facet(dialectFacet);
  const tree = syntaxTree(state);
  // A selection set, even to where it was, ends what a paste has just added (`freshlyAdded`).
  const moved = selectionMoved(tr) || tr.selection !== undefined;
  // An open empty paragraph is read as if it held a character, which changes the blocks round it
  // (a list it is in, read loose or tight, or as two lists): where one is open, or was, its blocks
  // are drawn again, in the window round it, which holds the list or quote it is in (#2176).
  const open = openBlock(state);
  const wasOpen = openBlock(tr.startState);
  if (
    !everything &&
    !tr.docChanged &&
    !moved &&
    open === wasOpen &&
    tree === syntaxTree(tr.startState)
  )
    return value;
  // Another tree of the same length (a language set again) has no window to name.
  const replaced =
    !tr.docChanged &&
    tree !== syntaxTree(tr.startState) &&
    tree.length === syntaxTree(tr.startState).length;
  const extra = moved ? selectionPlaces(tr) : [];
  // The ledger is never drawn: where it is, and where it was, may change what is.
  const ledger = state.field(parsedField).ledgerRange;
  const was = tr.startState.field(parsedField).ledgerRange;
  const sameLedger = ledger
    ? !!was &&
      tr.changes.mapPos(was.from, 1) === ledger.from &&
      tr.changes.mapPos(was.to, -1) === ledger.to
    : !was;
  if (!sameLedger) {
    if (ledger) extra.push([ledger.from, ledger.to]);
    // Where the ledger was is a place in the text before the edit, the windows' places are in the
    // text after it: mapped, or an edit that shortens the text names a window past its end, which
    // past a tree cut short is kept as a stretch that the next edit can't map.
    if (was) extra.push([tr.changes.mapPos(was.from, -1), tr.changes.mapPos(was.to, 1)]);
  }
  if (open) extra.push([open.empty.from, open.empty.to]);
  if (wasOpen)
    extra.push([tr.changes.mapPos(wasOpen.empty.from, -1), tr.changes.mapPos(wasOpen.empty.to, 1)]);
  if (everything || replaced) return wholePreview(state);
  // Up to where the preview is drawn from a current tree, and how it was drawn past it: by the old
  // tree to where it reached, when the new one stops short of that, and after it as before (#1650).
  const oldTree = syntaxTree(tr.startState);
  const { length } = state.doc;
  const changes = tr.docChanged ? tr.changes : ChangeSet.empty(length);
  const reach = changes.mapPos(oldTree.length, -1);
  let past: Past[] | null = null;
  if (oldTree.length >= tr.startState.doc.length || value.past) {
    past = value.past ? mapPast(value.past, changes) : [];
    if (tree.length < reach) past.unshift({ from: tree.length, to: reach, tree: oldTree, changes });
    if (tree.length > reach) {
      // The parse went past where the preview follows the tree: drawn again is where it reads the
      // text otherwise than the trees that drew the preview there, and the old tree's last block,
      // which it may have cut short.
      const block = tree.topNode.childBefore(reach);
      extra.push([block?.prevSibling?.from ?? block?.from ?? 0, reach]);
      for (const region of differing(tree, past, reach, tree.length)) extra.push(region);
    }
  }
  const windows = windowsOf(tr, extra, !past);
  if (!windows) return wholePreview(state);
  let decorations = tr.docChanged ? value.decorations.map(tr.changes) : value.decorations;
  // A table of Markdown in cells is drawn only whole, from its first block (#1902).
  if (windows.some((window) => nearSplitTable(state, decorations, window.context, window.reach)))
    return wholePreview(state);
  let breaks = tr.docChanged ? value.breaks.map(tr.changes) : value.breaks;
  let after = past;
  for (const drawn of windows) {
    let window = drawn;
    if (past && window.to > tree.length) {
      // Past the tree's end the window draws nothing: what was drawn there stays, read as the text
      // stands, and is drawn again when the parse reaches it.
      after = overlaid(after ?? [], Math.max(window.from, tree.length), window.to, changes);
      if (window.from >= tree.length) continue;
      window = { ...window, to: Math.max(window.from, tree.length - 1) };
    }
    const fresh = previewDecorations(state, window);
    decorations = replaceIn(decorations, window, inWindow(fresh, window));
    breaks = replaceIn(
      breaks,
      window,
      inWindow(fresh, window).filter((range) => isBreak(range.value)),
    );
  }
  after = after && tree.length < length ? trimmed(after, tree.length) : null;
  if (after && after.length > MAX_PAST) return wholePreview(state);
  previewStats.windowed++;
  return { decorations, breaks, past: after };
}

/** The decorations the preview field holds, for tests: the editor keeps them as edits go. */
export function keptPreviewDecorations(state: EditorState): DecorationSet {
  return state.field(previewField).decorations;
}

/** How far from the ends of a selection the syntax that its keys step over is looked for. */
const NEAR = 64;

/**
 * The syntax the preview hides near the ends of a selection, for the keys that extend it to step
 * over in one press (#1571). A selection shows no mark: an end that walked into hidden characters
 * would select nothing a press at a time, and a deletion there would split the mark. A caret is no
 * selection: it goes in, which shows the syntax.
 */
function hiddenNearSelection(state: EditorState, decorations: DecorationSet): DecorationSet {
  if (state.selection.ranges.every((range) => range.empty)) return Decoration.none;
  const found: Range<Decoration>[] = [];
  const { length } = state.doc;
  for (const { head } of state.selection.ranges) {
    decorations.between(
      Math.max(0, head - NEAR),
      Math.min(length, head + NEAR),
      (from, to, value) => {
        // A replaced range with no widget is hidden syntax; one of a character has no inside.
        if (value.point && !(value.spec as { widget?: unknown }).widget && to - from > 1) {
          found.push(HIDDEN.range(from, to));
        }
      },
    );
  }
  return Decoration.set(found, true);
}

const previewField = StateField.define<Preview>({
  create: (state) => previewOf(previewDecorations(state)),
  update: updatePreview,
  // From a state field rather than a view plugin, because it draws block decorations.
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).breaks),
    EditorView.atomicRanges.of((view) =>
      hiddenNearSelection(view.state, view.state.field(field).decorations),
    ),
  ],
});

/** The hard breaks' hidden spaces and the images in `state`, which the caret steps over (none without a preview). */
export function hardBreakAtoms(state: EditorState): DecorationSet {
  return state.field(previewField, false)?.breaks ?? Decoration.none;
}

/**
 * The caret never rests between the spaces of a hard break (#608): they are one unit that it steps
 * over, hidden. A space typed in front of them makes the run longer, and the caret mapped through
 * the typing lands inside it; it goes to the nearer edge (in front of them when typing at their
 * start), where it can be seen, and a selection's ends go outward.
 */
const hardBreakCaret = Prec.highest(
  EditorState.transactionFilter.of((tr) => {
    // A change, a selection, or a switch of the view (Plain has no atoms: a caret between the spaces
    // that Plain allowed goes out when the spaces hide).
    if (!tr.docChanged && !tr.selection && !tr.effects.some((e) => e.is(setViewModeEffect))) {
      return tr;
    }
    if (tr.state.field(viewModeField, false) === 'raw') return tr;
    const decorations = tr.state.field(previewField).decorations;
    const outside = (pos: number, side: -1 | 0 | 1) => {
      let moved = pos;
      decorations.between(pos, pos, (from, to, value) => {
        if ((value.spec as { hardBreak?: true }).hardBreak === true && from < pos && pos < to) {
          moved = side < 0 || (side === 0 && pos - from <= to - pos) ? from : to;
        }
      });
      return moved;
    };
    const { newSelection } = tr;
    let changed = false;
    const ranges = newSelection.ranges.map((range) => {
      const anchor = outside(range.anchor, range.empty ? 0 : range.anchor < range.head ? -1 : 1);
      const head = outside(range.head, range.empty ? 0 : range.head < range.anchor ? -1 : 1);
      if (anchor === range.anchor && head === range.head) return range;
      changed = true;
      return range.empty ? EditorSelection.cursor(head) : EditorSelection.range(anchor, head);
    });
    if (!changed) return tr;
    return [
      tr,
      { selection: EditorSelection.create(ranges, newSelection.mainIndex), sequential: true },
    ];
  }),
);

/** The live Markdown preview. Needs the Markdown language, with GFM for tables. */
export function markdownPreview(): Extension {
  return [previewField, hardBreakCaret, htmlBlocks(), quartoCallouts()];
}
