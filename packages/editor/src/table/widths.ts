// Column widths (design: tables, "Column widths and wide tables"). Widths are computed, not left to
// the browser, and laid out fixed: each column's width is found from the newest text of every row,
// those off screen included, measured on a canvas with the fonts the cells use, as a browser's
// automatic table layout would: each column between its longest word and its longest line, the table
// filling the text column when its lines fit, and narrower columns sharing what is left when they
// don't. A view plugin measures (in a `requestMeasure` read) and, after the update, dispatches the
// widths as an effect; the field keeps them, and the plugin writes them as `--w0`, `--w1`… in a style
// rule for each table's `data-table` id.
//
// While the caret is in the table, a change of text finds the widths again after a short pause in
// typing (`WIDTHS_PAUSE`), never on each keystroke: a column that widened with each letter would
// move every other column under the person's eyes. They are found again at once when the caret
// leaves, after a row or a column changes, a paste, a change of the text size or the window's size,
// and when fonts load.

import { syntaxTree } from '@codemirror/language';
import {
  type EditorState,
  Facet,
  StateEffect,
  StateField,
  type Transaction,
} from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { viewModeField } from '../tracked/field.ts';
import { colGhostField, ghostColumnsOf } from './colghosts.ts';
import { type Cell, type Table, shownCells, tablesOf } from './model.ts';
import { maxOf } from '../many.ts';

/** The widths of a text, in pixels: of its longest word, and of its longest line. */
export interface Measured {
  longestWord: number;
  longestLine: number;
}

/**
 * The widths of the columns of a table of cells' text. Each is between its longest word and its
 * longest line; the table fills `available` when the lines fit, and the columns share what is left
 * above their longest words when they don't. Where even the longest words don't fit the widths are
 * the longest words, and the table scrolls.
 */
export function columnWidths(
  cells: readonly (readonly string[])[],
  measure: (text: string, row: number) => Measured,
  available: number,
): number[] {
  const columns = Math.max(0, maxOf(cells.map((row) => row.length)));
  const min: number[] = new Array<number>(columns).fill(0);
  const max: number[] = new Array<number>(columns).fill(0);
  cells.forEach((row, r) => {
    row.forEach((text, c) => {
      const found = measure(text, r);
      min[c] = Math.max(min[c] ?? 0, found.longestWord);
      max[c] = Math.max(max[c] ?? 0, found.longestLine, found.longestWord);
    });
  });
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  const smallest = sum(min);
  const widest = sum(max);
  let widths: number[];
  if (widest <= available) {
    // Everything fits on a line: the table fills the text column, in proportion to the lines.
    widths =
      widest > 0 ? max.map((w) => (w * available) / widest) : max.map(() => available / columns);
  } else if (smallest < available) {
    const share = (available - smallest) / (widest - smallest);
    widths = min.map((w, i) => w + ((max[i] ?? w) - w) * share);
  } else widths = min;
  // Whole pixels, never more than there is room for.
  return widths.map((w) => Math.floor(w * 100) / 100);
}

/** A measure that remembers what it measured, by the text and the kind of row. */
export function cachedMeasure(
  measure: (text: string, row: number) => Measured,
): (text: string, row: number) => Measured {
  const seen = new Map<string, Measured>();
  return (text, row) => {
    const key = `${row === 0 ? 'h' : 'b'}\0${text}`;
    let found = seen.get(key);
    if (!found) {
      found = measure(text, row);
      seen.set(key, found);
    }
    return found;
  };
}

/** What a cell shows: the newest text, with no marker, a pipe unescaped, a `<br>` a line break. */
export function cellShows(text: string): string {
  return text
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\\|/g, '|');
}

interface Span {
  from: number;
  to: number;
}

/** The stretches of `from`..`to` that the preview hides when the caret is elsewhere: the marks of
 * emphasis, code, strikethrough, subscript and superscript, a link's brackets and destination (its text shows), an image's
 * syntax (its alt text stands in for the picture) and an autolink's angle brackets. */
function hiddenSyntax(state: EditorState, from: number, to: number): Span[] {
  const hidden: Span[] = [];
  const hide = (a: number, b: number) => {
    if (Math.min(b, to) > Math.max(a, from))
      hidden.push({ from: Math.max(a, from), to: Math.min(b, to) });
  };
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      switch (node.name) {
        case 'EmphasisMark':
        case 'CodeMark':
        case 'StrikethroughMark':
        case 'SubscriptMark':
        case 'SuperscriptMark':
        case 'HtmlTagMark':
        case 'HtmlDropped':
          hide(node.from, node.to);
          break;
        case 'Link':
        case 'Image': {
          const marks = node.node.getChildren('LinkMark');
          const open = marks[0];
          const close = marks[1];
          // A bracketed phrase with no destination or label stays text.
          if (!open || !close || !(node.node.getChild('URL') || node.node.getChild('LinkLabel'))) {
            break;
          }
          hide(node.from, open.to);
          hide(close.from, node.to);
          break;
        }
        case 'Autolink':
          for (const mark of node.node.getChildren('LinkMark')) hide(mark.from, mark.to);
          break;
      }
    },
  });
  return hidden.toSorted((a, b) => a.from - b.from || b.to - a.to);
}

/** Marks that stand in a measured text where bold text starts and ends. Private-use characters, so
 * that nothing a person writes can be taken for them (they are taken out of the text first). */
export const BOLD_ON = '\uE000';
export const BOLD_OFF = '\uE001';
/** Marks that stand where code starts and ends, in the text the rows' lines are counted from. */
export const CODE_ON = '\uE002';
export const CODE_OFF = '\uE003';

/** What a cell shows with the caret elsewhere: its text without the syntax the preview hides, with
 * what `cellShows` reads of the rest. With `bold`, the stretches shown bold stand between
 * `BOLD_ON` and `BOLD_OFF`, for a measure that sets them in the bold weight, and with `code` the
 * stretches of code between `CODE_ON` and `CODE_OFF`, for one that sets them in the code's font. */
export function shownText(state: EditorState, cell: Cell, bold = false, code = false): string {
  const marks: { pos: number; mark: string }[] = [];
  if (bold || code) {
    syntaxTree(state).iterate({
      from: cell.textFrom,
      to: cell.textTo,
      enter: (node) => {
        if (bold && node.name === 'StrongEmphasis') {
          marks.push({ pos: node.from, mark: BOLD_ON }, { pos: node.to, mark: BOLD_OFF });
        } else if (code && node.name === 'InlineCode') {
          marks.push({ pos: node.from, mark: CODE_ON }, { pos: node.to, mark: CODE_OFF });
        }
      },
    });
    marks.sort((x, y) => x.pos - y.pos);
  }
  // The marks' own characters are taken out of the text, so that none in a cell flips a weight.
  const slice = (from: number, to: number) =>
    state.sliceDoc(from, to).replace(/[\uE000-\uE003]/g, '');
  let text = '';
  let at = cell.textFrom;
  let next = 0;
  // The text from `at` to `to`, with the marks that fall in it (and, up to `to`, those before it).
  const emit = (to: number) => {
    for (; next < marks.length; next++) {
      const found = marks[next];
      if (!found || found.pos > to) break;
      if (found.pos > at) text += slice(at, found.pos);
      at = Math.max(at, found.pos);
      text += found.mark;
    }
    if (to > at) text += slice(at, to);
    at = Math.max(at, to);
  };
  for (const range of hiddenSyntax(state, cell.textFrom, cell.textTo)) {
    if (range.to <= at) continue;
    emit(range.from);
    // What is hidden shows nothing, but the marks it holds still count.
    for (; next < marks.length; next++) {
      const found = marks[next];
      if (!found || found.pos > range.to) break;
      text += found.mark;
    }
    at = Math.max(at, range.to);
  }
  emit(cell.textTo);
  return cellShows(text);
}

/** The text of every row of a table, as it reads, a deleted column's cells (drawn in Redlines)
 * among them, in their places, its bold and its code marked (`shownText`): one walk of the syntax
 * tree a cell. The columns are measured without the code's marks (`unmarkCode`). */
function cellsOf(state: EditorState, table: Table): string[][] {
  const ghosts = ghostColumnsOf(state, table.id);
  return table.rows.map((row) => {
    const texts = shownCells(table, row).map((cell) => shownText(state, cell, true, true));
    ghosts.forEach((ghost, i) => {
      texts.splice(Math.min(ghost.position + i, texts.length), 0, ghost.cells[row.index] ?? '');
    });
    return texts;
  });
}

/** A cell's text without the code's marks: as the columns are measured, the code in the text's font. */
const unmarkCode = (text: string) => text.replace(/[\uE002\uE003]/g, '');

/** What the plugin asks of the page: how wide a text is, and the room there is. Replaced by tests,
 * which have no layout. */
export interface WidthEnvironment {
  /** A measure for this view, with the cells' fonts: of a header cell or of a body cell. */
  measure(view: EditorView): (text: string, row: number) => Measured;
  /** The width of the text column a table of this view fills, or 0 where nothing is laid out. */
  available(view: EditorView): number;
  /** A signature of what makes widths stale when it changes: the font and the room. */
  signature(view: EditorView): string;
}

/** Longest word and line of a text in a canvas, with the font of the cell it is for. Text between
 * `BOLD_ON` and `BOLD_OFF` is measured in the bold weight, and between `CODE_ON` and `CODE_OFF` in
 * the code's font, with its padding. */
function canvasMeasure(view: EditorView): (text: string, row: number) => Measured {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const body = fontOf(view, false);
  const header = fontOf(view, true);
  // The theme's `.rl-code`: the monospace font at 0.84em, 0.38em of padding at each side.
  const mono =
    getComputedStyle(view.contentDOM).getPropertyValue('--rl-font-mono').trim() || 'monospace';
  const codeOf = (font: CellFont) => {
    const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font.font)?.[1] ?? '16') * 0.84;
    return { font: `400 ${size}px ${mono}`, padding: size * 0.76 };
  };
  const width = (text: string, font: CellFont, bold: boolean, code = false) => {
    if (!context) return text.length * 8;
    context.font = code ? codeOf(font).font : bold ? boldFont(font.font) : font.font;
    const shown = font.upper && !code ? text.toUpperCase() : text;
    return context.measureText(shown).width + (code ? 0 : shown.length * font.spacing);
  };
  return cachedMeasure((written, row) => {
    const font = row === 0 ? header : body;
    // An empty header cell draws its placeholder (the theme's `.rl-th .rl-tc-fill::before`): the
    // column is as wide as it.
    const text = row === 0 && !written.trim() ? 'Header' : written;
    let longestWord = 0;
    let longestLine = 0;
    let bold = false;
    let code = false;
    for (const line of text.split('\n')) {
      let lineWidth = 0;
      let wordWidth = 0;
      let piece = '';
      const flush = () => {
        if (!piece) return;
        const w = width(piece, font, bold, code);
        lineWidth += w;
        wordWidth += w;
        piece = '';
      };
      const endWord = () => {
        flush();
        longestWord = Math.max(longestWord, wordWidth);
        wordWidth = 0;
      };
      for (const char of line) {
        if (char === BOLD_ON || char === BOLD_OFF) {
          flush();
          bold = char === BOLD_ON;
        } else if (char === CODE_ON || char === CODE_OFF) {
          flush();
          code = char === CODE_ON;
          // Half the code's padding at each end.
          lineWidth += codeOf(font).padding / 2;
          wordWidth += codeOf(font).padding / 2;
        } else if (/\s/.test(char)) {
          // A space is set in the weight it stands in, and ends the word.
          endWord();
          lineWidth += width(char, font, bold, code);
        } else piece += char;
      }
      endWord();
      longestLine = Math.max(longestLine, lineWidth);
    }
    return {
      longestWord: longestWord + font.padding,
      longestLine: longestLine + font.padding,
    };
  });
}

/** `font` in the bold weight (a CSS font shorthand: style, weight, size, family). */
function boldFont(font: string): string {
  return font.replace(
    /^(italic )?(\d+|normal|bold) /,
    (_m, italic: string | undefined) => `${italic ?? ''}700 `,
  );
}

interface CellFont {
  font: string;
  upper: boolean;
  spacing: number;
  /** A cell's horizontal padding, which the column's width includes. */
  padding: number;
}

/** The font of a cell of the table: found from a cell on the page, or worked out from the editor's. A
 * cell of a table of the document (`.rl-tbl`): a table deleted whole is drawn above where it was as a
 * table too, of cells of its own, whose padding is another (the only cell of a row has none on its
 * right) and would put the columns of the table below it too narrow. */
function fontOf(view: EditorView, header: boolean): CellFont {
  const cell = view.contentDOM.querySelector<HTMLElement>(
    header ? '.rl-tbl .rl-th .rl-tc' : '.rl-tbl .rl-trow:not(.rl-th) .rl-tc',
  );
  const style = getComputedStyle(cell ?? view.contentDOM);
  const size = Number.parseFloat(style.fontSize) || 16;
  const scaled = cell ? size : size * 0.94;
  return {
    font: `${style.fontStyle === 'italic' ? 'italic ' : ''}${header && !cell ? '700' : style.fontWeight || '400'} ${scaled}px ${style.fontFamily || 'sans-serif'}`,
    upper: style.textTransform === 'uppercase',
    spacing: Number.parseFloat(style.letterSpacing) || 0,
    padding: cell
      ? (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
      : 16,
  };
}

/** The width of the text column: the first table's scrolling box without its padding. */
function roomOf(view: EditorView): number {
  const box = view.contentDOM.querySelector<HTMLElement>('.rl-tbl-scroll');
  const content = view.contentDOM;
  const style = getComputedStyle(box ?? content);
  const room = box
    ? box.clientWidth -
      (Number.parseFloat(style.paddingLeft) || 0) -
      (Number.parseFloat(style.paddingRight) || 0)
    : content.clientWidth -
      (Number.parseFloat(style.paddingLeft) || 0) -
      (Number.parseFloat(style.paddingRight) || 0);
  return Math.max(0, Math.floor(room));
}

const pageEnvironment: WidthEnvironment = {
  measure: canvasMeasure,
  available: roomOf,
  signature(view) {
    const style = getComputedStyle(view.contentDOM);
    return `${roomOf(view)} ${style.fontSize} ${style.fontFamily}`;
  },
};

/** A table's widths, and whether its columns are wider than the room, so that it scrolls. They are
 * for the table with this identity, whatever place it has by the time they arrive. */
interface TableWidths {
  id: number;
  columns: readonly number[];
  scrolls: boolean;
  /**
   * The lines of text each row is expected to be drawn in, its tallest cell's, from the widths
   * (`counted.ts` counts the rows not drawn yet with them, #1972). None where nothing is laid out.
   */
  rows?: readonly number[];
}

/** The lines of text each row of a table fills in these column widths: its tallest cell's, with
 * the cell's words wrapped at its column's width as the page wraps them, in the measure's font.
 * (#1972) */
export function rowLines(
  cells: readonly (readonly string[])[],
  measure: (text: string, row: number) => Measured,
  widths: readonly number[],
): number[] {
  // A cell's padding is the width of an empty cell of its row.
  return cells.map((row, r) => {
    const padding = measure('', r).longestLine;
    let tallest = 1;
    row.forEach((text, c) => {
      const room = (widths[c] ?? 0) - padding;
      if (room <= 0) return;
      let lines = 0;
      for (const line of text.split('\n'))
        lines += wrapped(line, (part) => measure(part, r).longestLine - padding, room);
      tallest = Math.max(tallest, lines);
    });
    return tallest;
  });
}

/** The rows a line of a cell wraps to in `room`, broken at its spaces, a word wider than the room
 * broken where it reaches the edge. A row that starts inside bold text or code starts with its
 * mark, so that its words are measured in the font they are drawn in. */
function wrapped(line: string, width: (text: string) => number, room: number): number {
  const fits = (text: string) => width(text) <= room + 0.5;
  if (fits(line)) return 1;
  let rows = 1;
  let current = '';
  let bold = false;
  let code = false;
  for (const word of line.split(' ')) {
    const tried = current ? `${current} ${word}` : word;
    if (!current || fits(tried)) current = tried;
    else {
      rows++;
      current = (bold ? BOLD_ON : '') + (code ? CODE_ON : '') + word;
    }
    if (!fits(current)) {
      // A word wider than the room: the rows it fills, and the rest of it starts the next.
      rows += Math.max(0, Math.ceil(width(current) / room) - 1);
    }
    for (const letter of word) {
      if (letter === BOLD_ON) bold = true;
      else if (letter === BOLD_OFF) bold = false;
      else if (letter === CODE_ON) code = true;
      else if (letter === CODE_OFF) code = false;
    }
  }
  return rows;
}

/** The environment widths are measured in: the page's, unless a test gives another. */
export const widthEnvironment = Facet.define<WidthEnvironment, WidthEnvironment>({
  combine: (found) => found[0] ?? pageEnvironment,
});

/** The widths of each table, as last measured. */
const setWidths = StateEffect.define<readonly TableWidths[]>();

const widthsField = StateField.define<readonly TableWidths[]>({
  create: () => [],
  update(widths, tr) {
    for (const effect of tr.effects) if (effect.is(setWidths)) return effect.value;
    return widths;
  },
});

/** The widths last measured, by table. */
export function widthsOf(state: EditorState): readonly TableWidths[] {
  return state.field(widthsField);
}

/** The index of the table that holds the caret, or -1. */
function tableOfCaret(state: EditorState): number {
  const head = state.selection.main.head;
  return tablesOf(state).findIndex((table) => table.from <= head && head <= table.to);
}

/** Whether a transaction is what changes widths: a paste, or a drop. */
const isPaste = (tr: Transaction) => tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop');

/** The rule that gives each table its widths. */
function rulesFor(widths: readonly TableWidths[]): string {
  return widths
    .map(({ id, columns, scrolls }) => {
      const sum = columns.reduce((a, b) => a + b, 0);
      // A table that fits fills the column, as shares of it: when the column narrows before the
      // widths are found again (a pinch, a window that narrows), it narrows with it in the same
      // frame and never scrolls for a moment (#1366). A table too wide for the column keeps its px.
      const width = (w: number) =>
        scrolls || sum <= 0 ? `${w}px` : `${Number(((w / sum) * 100).toFixed(4))}%`;
      const vars = columns.map((w, i) => `--w${i}:${width(w)};`).join('');
      // Fills the text column; when the columns can't fit it, as wide as they are, and scrolls.
      const size = scrolls ? `width:${sum}px;` : '';
      const cells = columns
        .map((_w, i) => `.rl-tbl[data-table="${id}"] .rl-tc[data-vcol="${i}"]{width:var(--w${i})}`)
        .join('');
      return `.rl-tbl[data-table="${id}"]{${vars}${size}}${cells}`;
    })
    .join('\n');
}

/** How long typing in a table pauses before its widths are found again, in milliseconds. */
export const WIDTHS_PAUSE = 300;

class WidthPlugin {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private measured = false;
  private destroyed = false;
  private signature = '';
  /** The lines of the rows of each table last measured, by its text, columns and font. */
  private rowsKnown = new Map<string, number[]>();
  private readonly view: EditorView;
  private readonly style: HTMLStyleElement;
  private readonly onResize = () => this.measure();
  private readonly onFonts = () => this.measure();
  /**
   * Watches the text column, which a change of the text size narrows or widens, and its type, which
   * it makes larger or smaller: neither is an update of the editor, nor always a change of its
   * geometry that it hears of (#1389).
   */
  private readonly columnWatch: ResizeObserver | null;
  private seenColumn = '';

  private get environment(): WidthEnvironment {
    return this.view.state.facet(widthEnvironment);
  }

  constructor(view: EditorView) {
    this.view = view;
    this.style = document.createElement('style');
    this.style.dataset['rlWidths'] = '';
    view.dom.append(this.style);
    window.addEventListener('resize', this.onResize);
    document.fonts?.addEventListener?.('loadingdone', this.onFonts);
    this.columnWatch =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width ?? 0;
            const column = `${Math.round(width)} ${getComputedStyle(view.contentDOM).fontSize}`;
            // Its height changes with every line typed: only its width and its type matter.
            if (column === this.seenColumn) return;
            this.seenColumn = column;
            this.checkEnvironment();
          });
    this.columnWatch?.observe(view.contentDOM);
    this.measure();
  }

  update(update: ViewUpdate): void {
    if (update.state.field(widthsField) !== update.startState.field(widthsField)) {
      this.style.textContent = rulesFor(update.state.field(widthsField));
    }
    if (update.state === update.startState) return;
    const was = tablesOf(update.startState);
    const now = tablesOf(update.state);
    const structure =
      now.length !== was.length ||
      now.some((t) => {
        const old = was.find((w) => w.id === t.id);
        return !old || t.rows.length !== old.rows.length || t.columns !== old.columns;
      });
    const ghosts =
      update.state.field(colGhostField, false)?.key !==
      update.startState.field(colGhostField, false)?.key;
    const left = tableOfCaret(update.startState);
    const leaves = left >= 0 && tableOfCaret(update.state) !== left;
    const mode =
      update.startState.field(viewModeField, false) !== update.state.field(viewModeField, false);
    const pasted = update.transactions.some(isPaste);
    // A table with no widths: one the parse found while the tables before it were measured, whose
    // measure the next could take the place of (#1972). It is drawn without them until measured.
    const missing = !update.docChanged && widthsOf(update.state).length < now.length;
    const immediate = !this.measured || structure || ghosts || leaves || mode || pasted || missing;
    if (immediate) this.measure();
    else if (update.geometryChanged) this.checkEnvironment();
    // Typing in a table: after a pause, not on each keystroke. Not when it was just measured.
    if (!immediate && update.docChanged && tableOfCaret(update.state) >= 0 && !this.destroyed) {
      this.cancelPause();
      this.timer = setTimeout(() => {
        this.timer = null;
        this.measure();
      }, WIDTHS_PAUSE);
    }
  }

  private cancelPause(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** A change of the text size or of the room, which geometry changes show. */
  private checkEnvironment(): void {
    if (tablesOf(this.view.state).length === 0) return;
    this.view.requestMeasure({
      key: this,
      read: (view) => this.environment.signature(view),
      write: (signature) => {
        if (signature !== this.signature) this.measure();
      },
    });
  }

  /** Measures every table, after this update, and keeps what it finds. */
  measure(): void {
    if (this.destroyed) return;
    this.cancelPause();
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const tables = tablesOf(view.state);
        // No table, nothing to read from the page.
        if (tables.length === 0) return { signature: this.signature, widths: null, none: true };
        const room = this.environment.available(view);
        const signature = this.environment.signature(view);
        if (room <= 0) return { signature, widths: null, none: false };
        const measure = this.environment.measure(view);
        // The rows' lines of the tables measured now, which take the place of those before.
        const known = new Map<string, number[]>();
        const widths = tables.map((table): TableWidths => {
          const marked = cellsOf(view.state, table);
          const columns = columnWidths(
            marked.map((row) => row.map(unmarkCode)),
            measure,
            room,
          );
          // The lines of the rows, with the code in its own font, which the columns aren't
          // measured in (#1972): kept for a table whose text, columns and font are the same, so
          // that only one whose cells changed is measured again.
          const key = `${signature}\u0001${columns.join(' ')}\u0001${marked.map((row) => row.join('\u0002')).join('\u0003')}`;
          const rows = this.rowsKnown.get(key) ?? rowLines(marked, measure, columns);
          known.set(key, rows);
          return {
            id: table.id,
            columns,
            scrolls: columns.reduce((a, b) => a + b, 0) > room,
            rows,
          };
        });
        this.rowsKnown = known;
        return { signature, none: false, widths };
      },
      write: ({ signature, widths, none }) => {
        this.signature = signature;
        // A document with no table is measured: the next table changes the structure.
        if (none) this.measured = true;
        if (!widths) return;
        this.measured = true;
        // After this update: a dispatch can't be made while one is being written.
        queueMicrotask(() => {
          if (!this.destroyed) this.view.dispatch({ effects: setWidths.of(widths) });
        });
      },
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelPause();
    window.removeEventListener('resize', this.onResize);
    document.fonts?.removeEventListener?.('loadingdone', this.onFonts);
    this.columnWatch?.disconnect();
    this.style.remove();
  }
}

/** Column widths, computed from every row, found again after a pause in typing. */
export function tableWidths() {
  return [widthsField, ViewPlugin.define((view) => new WidthPlugin(view))];
}
