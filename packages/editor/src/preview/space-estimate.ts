// The space between blocks in a line's height before it is drawn (#1502). CodeMirror draws only
// the lines near the window and counts the others by their text, but the space between blocks is
// padding on each block's first line (`spacing.ts`, `rl-space-*`), which a drawn line has and a
// counted one hadn't: every block the scroll reached added its space to the page, 29% over 60
// short paragraphs, and the scrollbar's thumb crept.
//
// Each block's first line gets, just above it, a block widget with no height of its own whose
// `estimatedHeight` is the space above that block, as measured on the lines drawn now of the same
// kind (a paragraph, a heading, an item): CodeMirror counts it while the line isn't drawn, and
// measures it at 0 and the line with its padding once it is, so the page's height is the same
// before and after (as pictures are counted, `image-estimate.ts`). The blocks are found from the
// text, line by line, which costs a few ms for a long document and is done again only when an edit
// changes a line's start or adds or takes away a line.
//
// A line of a list wraps in less room than the column: its text starts after the marker and the
// indentation (`rl-hang`), and CodeMirror counts every line as if it had the whole column. An item
// line of 96 letters filled one row of the column and two of the item, and the page of a document
// of lists grew by a tenth as it was scrolled (#1972). The rows a list line wraps to past what the
// column would give it are counted in the same widget, above the line.

import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { readDelimiterRow, readRowCells } from '@redlines/format';
import { expectedRows } from '../text-size.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';

/**
 * The kinds of space a block keeps above it (`spacing.ts`): a heading's by its level (the space
 * between blocks and the room a heading keeps above itself), the space under a heading, between
 * the items of a tight list, and between any other blocks.
 */
type SpaceKind =
  'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'after-h1' | 'after-heading' | 'item' | 'block';

const KINDS: readonly SpaceKind[] = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'after-h1',
  'after-heading',
  'item',
  'block',
];

/** The space of each kind where none is measured yet, in px at 100% (`SPACE` and the headings'
 * `--rl-above` in theme.ts, at the theme's own sizes). */
const DEFAULT_SPACE: Record<SpaceKind, number> = {
  h1: 26,
  h2: 34,
  h3: 30,
  h4: 24,
  h5: 24,
  h6: 24,
  'after-h1': 18,
  'after-heading': 10,
  item: 6,
  block: 16,
};

/** How long the text holds still before the blocks are found again, in ms. */
const SETTLE_MS = 250;

/** A blank line, also inside a quote: no block starts there, and the next one keeps its space. */
const BLANK = /^[ \t>]*$/;
const HEADING = /^#{1,6}[ \t]/;
const ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/;
const FENCE = /^[ \t]{0,3}(?:```|~~~)/;
/**
 * Lines whose block draws its space another way, or is no line of text: a table, a quote, a code
 * fence, HTML or a comment, a picture (counted with its own room), a div, math, a rule, front
 * matter, or a Quarto shortcode such as an include, which is drawn as a box of its own (a widget
 * beside it would draw the box again, and the include read its file again). They are left as they
 * are counted today.
 */
const OTHER = /^[ \t]*(?:\||>|```|~~~|<|!\[|:::|\$\$|---|\*\*\*|___|\{\{<)/;

/**
 * The first line of each block of the text that keeps a space above it, and its kind, as
 * `[line start, kind]`: a heading, an item (in a tight list, or a loose one's), or a paragraph.
 * The first block keeps none, and nothing inside code fences, front matter or the ledger is a block.
 */
export function blockStarts(doc: Text, end = doc.length): [number, SpaceKind][] {
  const starts: [number, SpaceKind][] = [];
  let fenced = false;
  let blank = false;
  let first = true;
  /** The last line of text before this one. */
  let before = '';
  /** Whether that line is a list's: an item's, or one that goes on an item's text with no blank
   * line between (indented under it, or not). */
  let listed = false;
  let pos = 0;
  // Front matter, a `---` line first and the next `---` or `...` closing it, is one box.
  let front = doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text);
  let line = 0;
  for (const text of doc.iterLines()) {
    const at = pos;
    pos += text.length + 1;
    line++;
    if (at >= end) break;
    if (front) {
      if (line > 1 && /^(?:---|\.\.\.)[ \t]*$/.test(text)) front = false;
      first = false;
      continue;
    }
    if (FENCE.test(text)) {
      fenced = !fenced;
      blank = false;
      first = false;
      before = text;
      listed = false;
      continue;
    }
    if (fenced) continue;
    if (BLANK.test(text)) {
      blank = true;
      continue;
    }
    const kind = kindOf(text, before, blank, listed);
    if (kind && !first && !(line < doc.lines && headsTable(text, doc.line(line + 1).text)))
      starts.push([at, kind]);
    listed = ITEM.test(text) || (listed && !blank && !HEADING.test(text) && !OTHER.test(text));
    before = text;
    blank = false;
    first = false;
  }
  return starts;
}

/**
 * Whether `text`, with `next` under it, is the header of a table with no pipe at the start of its
 * rows, which `OTHER` can't tell from a paragraph by its first letter: a table draws its space
 * another way, and a room above its header would be drawn inside its wrapper, over its rows (#2045).
 */
function headsTable(text: string, next: string): boolean {
  if (!next.includes('|') || !next.includes('-')) return false;
  const columns = readRowCells(text, 0, text.length).cells.length;
  return readDelimiterRow(next, 0, next.length, columns) !== null;
}

/**
 * The kind of space above a line of `text`, under the line of text `before` it, with a blank line
 * between them or not; null for a line that starts no block, or one counted as it is. `listed`:
 * `before` is a list's line, an item's or one that goes on an item's text, so that an item under
 * it is the next of a tight list, whose space it keeps as one under an item's first line does
 * (an item whose text wrapped onto lines of its own was counted without it, #1972).
 */
export function kindOf(
  text: string,
  before: string,
  afterBlank: boolean,
  listed = ITEM.test(before),
): SpaceKind | null {
  if (OTHER.test(text)) return null;
  const level = HEADING.exec(text)?.[0].trim().length;
  if (level) return `h${level}` as SpaceKind;
  const item = ITEM.test(text);
  if (!afterBlank && !(item && listed)) return null;
  if (HEADING.test(before)) return before.startsWith('# ') ? 'after-h1' : 'after-heading';
  return item && listed && !afterBlank ? 'item' : 'block';
}

/** A list's marker, with the indentation before it and the spaces after it, and a task's box. */
const MARKER = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
/** Markup that is drawn as nothing: emphasis, code spans' ticks, and a link's address. */
const UNDRAWN = /\*\*|__|`|\]\([^)]*\)|<!--[^]*?-->/g;

/** The columns `text` takes, a tab to the next stop of four. */
function cols(text: string): number {
  let n = 0;
  for (const char of text) n = char === '\t' ? n + 4 - (n % 4) : n + 1;
  return n;
}

/** A quote's markers, `>` at each level, with the spaces around them. */
const QUOTED = /^(?:[ \t]{0,3}>[ \t]?)+/;

/**
 * The lines of the text that start past the column's start, as
 * `[line start, columns in, letters drawn, quotes in]`: the lines of lists (an item's line, its
 * text after the marker, and a line indented under an item, after its indentation) and of quotes
 * (after their `>`, at each level of the quote, an item's text in a quote after its marker too). A
 * list ends at a line that isn't indented after a blank line; nothing in code fences or front
 * matter is a list's, and a callout, drawn as a box of its own, is no quote's.
 */
export function listLines(doc: Text, end = doc.length): [number, number, number, number][] {
  const found: [number, number, number, number][] = [];
  let fenced = false;
  let inList = false;
  let blank = false;
  let callout = false;
  // In a quote, whether its lines are a list's: an indented one is an item's, and hangs (#2505).
  let quotedList = false;
  let pos = 0;
  let front = doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text);
  let line = 0;
  for (const text of doc.iterLines()) {
    const at = pos;
    pos += text.length + 1;
    line++;
    if (at >= end) break;
    if (front) {
      if (line > 1 && /^(?:---|\.\.\.)[ \t]*$/.test(text)) front = false;
      continue;
    }
    if (FENCE.test(text)) fenced = !fenced;
    if (fenced || FENCE.test(text)) continue;
    const quoted = QUOTED.exec(text)?.[0];
    if (!quoted) {
      callout = false;
      quotedList = false;
    }
    if (BLANK.test(text)) {
      blank = true;
      continue;
    }
    if (quoted) {
      if (blank) inList = false;
      const rest = text.slice(quoted.length);
      if (/^\[!/.test(rest)) callout = true;
      const marker = MARKER.exec(rest)?.[0];
      const indent = /^[ \t]*/.exec(rest)![0];
      if (marker) quotedList = true;
      else if (blank && !indent) quotedList = false;
      blank = false;
      if (callout || OTHER.test(rest)) continue;
      const lead = marker ?? (quotedList ? indent : '');
      const quotes = quoted.split('>').length - 1;
      found.push([at, cols(lead), rest.slice(lead.length).replace(UNDRAWN, '').length, quotes]);
      continue;
    }
    const marker = MARKER.exec(text);
    const indent = /^[ \t]*/.exec(text)![0];
    if (marker) inList = true;
    else if (blank && !indent) inList = false;
    blank = false;
    if (!inList || OTHER.test(text.slice(indent.length))) continue;
    const lead = marker ? marker[0] : indent;
    const columns = cols(lead);
    if (columns === 0) continue;
    found.push([at, columns, text.slice(lead.length).replace(UNDRAWN, '').length, 0]);
  }
  return found;
}

/** What the rows of a list line are counted from: the column's letters, and its width in px. */
export interface Wrap {
  /** The letters in a row of the column, as CodeMirror counts them. */
  perRow: number;
  /** The column's width, a column of the monospace indentation's, and a quote's indent, in px. */
  column: number;
  mono: number;
  quote: number;
  /** A row's height. */
  line: number;
}

/** The rows a line of a list or a quote wraps to, in its own room, past those the column gives it. */
export function listRows(columns: number, letters: number, wrap: Wrap, quotes = 0): number {
  const room = wrap.column - columns * wrap.mono - quotes * wrap.quote;
  if (room <= 0 || wrap.column <= 0) return 0;
  const own = (wrap.perRow * room) / wrap.column;
  // As CodeMirror counts the line in the column (`text-size.ts`), and in its own room.
  return Math.max(0, expectedRows(letters, own) - expectedRows(letters, wrap.perRow));
}

/** The space above a block, before its line is drawn: nothing drawn, only counted. */
class SpaceRoom extends WidgetType {
  readonly room: number;
  readonly kind: SpaceKind | null;
  /** The rows the line under it wraps to past what the column gives it (a list's line). */
  readonly rows: number;
  constructor(room: number, kind: SpaceKind | null, rows: number) {
    super();
    this.room = room;
    this.kind = kind;
    this.rows = rows;
  }
  override eq(other: SpaceRoom): boolean {
    return other.room === this.room && other.kind === this.kind && other.rows === this.rows;
  }
  override get estimatedHeight(): number {
    return this.room;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'rl-space-room';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const setRooms = StateEffect.define<DecorationSet>();

const roomsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setRooms)) return effect.value;
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The space of each kind, in whole px, as measured on lines drawn now, else the theme's. */
type Spaces = Record<SpaceKind, number>;

/** A room: the line it stands above, its height, the kind of space in it, and the rows in it. */
type Room = [at: number, room: number, kind: SpaceKind | null, rows: number];

/**
 * The rooms of the blocks in `state`, as `[line start, room, kind, rows]`, with the spaces of
 * `spaces`, and the rows the lines of lists wrap to past the column's with `wrap` (none without).
 */
export function spaceRooms(state: EditorState, spaces: Spaces, wrap?: Wrap): Room[] {
  if (state.field(viewModeField, false) === 'raw') return [];
  const end = state.field(parsedField, false)?.ledgerRange?.from ?? state.doc.length;
  const starts = blockStarts(state.doc, end);
  const lists = wrap ? listLines(state.doc, end) : [];
  // The two lists are in the document's order: merged, a line in both has one room.
  const rooms: Room[] = [];
  let i = 0;
  let j = 0;
  while (i < starts.length || j < lists.length) {
    const start = starts[i];
    const list = lists[j];
    const at = Math.min(start?.[0] ?? Infinity, list?.[0] ?? Infinity);
    const kind = start?.[0] === at ? start[1] : null;
    const rows = list?.[0] === at && wrap ? listRows(list[1], list[2], wrap, list[3]) : 0;
    if (start?.[0] === at) i++;
    if (list?.[0] === at) j++;
    const room = (kind ? spaces[kind] : 0) + rows * (wrap?.line ?? 0);
    if (room > 0) rooms.push([at, room, kind, rows]);
  }
  if (rooms.length <= MOST_ROOMS) return rooms;
  // A long document: the rooms of a few blocks in a row are one, at the first of them. Until the
  // first is drawn they are counted whole; once it is, the others are counted without their space
  // until they are drawn too, a few lines further on (#1502). CodeMirror's height map stays small.
  const size = Math.ceil(rooms.length / MOST_ROOMS);
  const grouped: Room[] = [];
  for (let k = 0; k < rooms.length; k += size) {
    const group = rooms.slice(k, k + size);
    grouped.push([
      group[0]![0],
      group.reduce((sum, [, room]) => sum + room, 0),
      group[0]![2],
      group.reduce((sum, [, , , rows]) => sum + rows, 0),
    ]);
  }
  return grouped;
}

/** The most rooms a document is given: past it, a few blocks share one. */
export const MOST_ROOMS = 2000;

/** The middle value of `values`, or null for none. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * A column of the lists' indentation and a quote's indent in px, read from the lines drawn in
 * `content`, else the theme's for the text's `fontSize` and `scale`. An item's line in a quote
 * (#2505) is neither's: its padding is the quote's and the item's hang together.
 */
export function indentsOf(
  content: HTMLElement,
  fontSize: number,
  scale: number,
): { mono: number; quote: number } {
  // A column of indentation: a drawn line's, which says it in px and in columns, else the theme's
  // (`.rl-hang`, 0.6em of the text).
  let mono = fontSize * 0.6;
  // Not an item's line in a quote, whose padding is the quote's too (#2505).
  const hung = content.querySelector<HTMLElement>(
    ':scope > .cm-line.rl-hang:not(.rl-box-in-item):not(.rl-quote)',
  );
  if (hung) {
    const shown = getComputedStyle(hung);
    const columns = parseFloat(shown.getPropertyValue('--rl-hang'));
    const px = parseFloat(shown.paddingLeft);
    if (columns > 0 && px > 0) mono = px / columns;
  }
  // A quote's indent: a drawn quote's padding and rule, else the theme's (`.rl-quote`: 18px at the
  // text's scale, and a rule of 2), which is the same: a guess that differs from the drawn one
  // would count every line anew each time a quote came into the window or left it (#1972).
  let quote = 18 * scale + 2;
  // Not an item's line in a quote, whose padding is its hang's too (#2505).
  const quoted = content.querySelector<HTMLElement>(
    ':scope > .cm-line.rl-quote:not(.rl-callout):not(.rl-hang)',
  );
  if (quoted) {
    const shown = getComputedStyle(quoted);
    const px = (parseFloat(shown.paddingLeft) || 0) + (parseFloat(shown.borderLeftWidth) || 0);
    if (px > 0) quote = px;
  }
  return { mono, quote };
}

/**
 * What the lines of lists are counted with in `view`, read from the page: the letters CodeMirror
 * counts in a row, the column, a column of indentation and a row's height. Undefined where nothing
 * is laid out.
 */
function wrapOf(view: EditorView): Wrap | undefined {
  const content = view.contentDOM;
  const width = content.getBoundingClientRect().width;
  const style = getComputedStyle(content);
  const column =
    content.clientWidth -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0);
  const letter = view.defaultCharacterWidth;
  if (!(width > 0 && column > 0 && letter > 0)) return undefined;
  const { mono, quote } = indentsOf(
    content,
    parseFloat(style.fontSize) || 16,
    parseFloat(style.getPropertyValue('--rl-text-scale')) || 1,
  );
  return { perRow: Math.max(5, width / letter), column, mono, quote, line: view.defaultLineHeight };
}

const roomsPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private spaces: Spaces | null = null;
    private wrap: Wrap | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(view: EditorView) {
      this.view = view;
      this.measure();
    }

    update(update: ViewUpdate) {
      if (update.geometryChanged) this.measure();
      if (
        update.startState.field(viewModeField, false) !== update.state.field(viewModeField, false)
      ) {
        this.soon(0);
      } else if (update.docChanged && this.changesBlocks(update)) {
        this.soon(SETTLE_MS);
      }
    }

    /** Whether an edit added or took away a line, or changed how one starts. */
    private changesBlocks(update: ViewUpdate): boolean {
      let changes = false;
      update.changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
        if (changes) return;
        if (
          inserted.lines > 1 ||
          update.startState.doc.lineAt(fromA).number !== update.startState.doc.lineAt(toA).number
        ) {
          changes = true;
          return;
        }
        // Within a line's first few letters: its marker may have changed.
        if (fromB - update.state.doc.lineAt(fromB).from < 10) changes = true;
      });
      return changes;
    }

    private measure() {
      this.view.requestMeasure({
        key: this,
        read: (view): Spaces & { scale: number; wrap: Wrap | undefined } => {
          const scale =
            parseFloat(getComputedStyle(view.contentDOM).getPropertyValue('--rl-text-scale')) || 1;
          const found = Object.fromEntries(KINDS.map((kind) => [kind, [] as number[]])) as Record<
            SpaceKind,
            number[]
          >;
          const { doc } = view.state;
          for (const line of Array.from(
            view.contentDOM.querySelectorAll(':scope > .cm-line'),
          ).slice(0, 80)) {
            let at: number;
            try {
              at = view.posAtDOM(line);
            } catch {
              continue;
            }
            const here = doc.lineAt(at);
            // The line of text above, past blank lines.
            let n = here.number - 1;
            while (n > 1 && BLANK.test(doc.line(n).text)) n--;
            if (n < 1) continue;
            // Only the line above is read here, not the list it goes on (`blockStarts` tracks
            // that): an item after a wrapped item isn't sampled, which leaves the median as it is,
            // since every item's space is the same `item` token.
            const kind = kindOf(here.text, doc.line(n).text, n < here.number - 1);
            if (!kind) continue;
            found[kind].push(parseFloat(getComputedStyle(line).paddingTop) || 0);
          }
          const space = (kind: SpaceKind) =>
            Math.round(median(found[kind]) ?? DEFAULT_SPACE[kind] * scale);
          return {
            scale,
            wrap: wrapOf(view),
            ...(Object.fromEntries(KINDS.map((kind) => [kind, space(kind)])) as Spaces),
          };
        },
        write: ({ scale, wrap, ...spaces }) => {
          const was = this.spaces;
          // A column of other letters, or a list's or quote's indentation of another width, wraps
          // every list line anew: all are counted again, as for another text size.
          const rewrapped =
            !!this.wrap !== !!wrap ||
            (!!this.wrap &&
              !!wrap &&
              (Math.abs(this.wrap.perRow - wrap.perRow) >= 0.5 ||
                Math.abs(this.wrap.mono - wrap.mono) >= 0.05 ||
                Math.abs(this.wrap.quote - wrap.quote) >= 0.5 ||
                Math.abs(this.wrap.line - wrap.line) >= 0.3));
          if (rewrapped) {
            this.rescaled = this.wrap !== undefined;
            this.wrap = wrap;
          }
          if (scale !== this.scale) {
            this.rescaled = this.scale > 0;
            this.scale = scale;
          } else if (
            !rewrapped &&
            was &&
            (Object.keys(spaces) as SpaceKind[]).every((kind) => spaces[kind] === was[kind])
          ) {
            return;
          }
          this.spaces = spaces;
          this.soon(was ? SETTLE_MS : 0);
        },
      });
    }

    private soon(ms: number) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.count(), ms);
    }

    private count() {
      if (!this.spaces) return;
      const rooms = spaceRooms(this.view.state, this.spaces, this.wrap);
      const field = this.view.state.field(roomsField);
      // A block that keeps its kind keeps its room as it is, though the space measured since
      // differs a little: a new room for a line CodeMirror measured would be counted beside the
      // space its line holds now, until the line is drawn again. Only the text size changes them.
      // In a long document, whose blocks share rooms (`MOST_ROOMS`), a room is kept by its first
      // block alone: blocks added to or taken from its group after it was set leave its sum stale,
      // a block's space or two too much or too little, until the text size changes or the group's
      // first block does. Its lines are measured as they are drawn, so the error never grows.
      const kept = new Map<number, Decoration>();
      field.between(0, this.view.state.doc.length, (at, _to, deco) => {
        kept.set(at, deco);
      });
      let changed = kept.size !== rooms.length;
      const decorations: Range<Decoration>[] = rooms.map(([at, room, kind, rows]) => {
        const old = kept.get(at);
        const widget = (old?.spec as { widget?: SpaceRoom } | undefined)?.widget;
        if (old && widget && widget.kind === kind && widget.rows === rows && !this.rescaled) {
          return old.range(at);
        }
        changed = true;
        return Decoration.widget({
          widget: new SpaceRoom(room, kind, rows),
          block: true,
          side: -1,
        }).range(at);
      });
      this.rescaled = false;
      if (!changed) return;
      this.view.dispatch({ effects: setRooms.of(Decoration.set(decorations)) });
    }

    /** The text size changed since the rooms were counted: every room is counted anew. */
    private rescaled = false;
    private scale = 0;

    destroy() {
      clearTimeout(this.timer);
    }
  },
);

const theme = EditorView.baseTheme({
  '.rl-space-room': { height: '0', overflow: 'hidden', pointerEvents: 'none' },
});

/** The space between blocks counted before a block is drawn (#1502). */
export function spaceEstimates(): Extension {
  return [roomsField, roomsPlugin, theme];
}
