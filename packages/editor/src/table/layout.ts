// A table laid out as a table (design: tables, "Layout"). The table stays its Markdown source, one
// line a row; CodeMirror draws the lines as a table through its block wrappers, line decorations and
// outer marks. A wrapper around the lines is the table, a line is a row, a cell is a mark that
// nothing else splits. Pipes, padding and the delimiter row are hidden (the caret steps over them:
// `stops.ts`), `<br>` is drawn as a line break, and an empty cell has a filler for the caret to
// stand on. A row with fewer cells than the header is drawn with empty cells after its last, as GFM
// reads it (`missing.ts`): a widget for each, at the end of the row. Plain draws none of it.
//
// What the prototype found, and the layout keeps to: nothing but a cell is a direct child of a row
// (the change bar is drawn by the first cell, not the row; the exception is the buffers and the
// line-end break that CodeMirror puts beside the widgets of the cells a row lacks, which the theme
// hides); a wrapper ends at the table's last line, so the blank line after the table, a struck block
// widget or the ledger are in none; a table in a quote or a list item is no table here (`model.ts`),
// and stays source.

import {
  type EditorState,
  type Range,
  RangeSet,
  StateField,
  type Transaction,
} from '@codemirror/state';
import {
  BlockWrapper,
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import { tableMarkerEnd } from '@redlines/format';
import { viewModeField } from '../tracked/field.ts';
import {
  colGhostField,
  ghostColPress,
  ghostColumnsOf,
  GhostColsWidget,
  type InsertedColumn,
  insertedColumnClass,
  insertedColumnsOf,
} from './colghosts.ts';
import { type Dirty, dirtyOf, dirtyOfParse, rowEnd, type Span } from './dirty.ts';
import { type Cell, type Row, type Table, cellAt, tablesField } from './model.ts';
import { type MissingCaret, missingCaret } from './missing.ts';
import { dialectFacet } from '../dialect.ts';
import { cellLists } from './cell-lists.ts';
import { BR } from './stops.ts';
import { maxOf, minOf, pushAll } from '../many.ts';

/** What the layout builds for a state. */
interface Layout {
  /** The wrappers around the lines of each table: the one that scrolls and the one that is the table. */
  wrappers: RangeSet<BlockWrapper>;
  /** Rows, hidden pipes and padding, line breaks and fillers. */
  decorations: DecorationSet;
  /** The cells, which nothing else splits. */
  cells: DecorationSet;
}

/** An empty cell's filler: a zero-width stop that gives the caret a line to stand on. */
class FillerWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof FillerWidget;
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'rl-tc-fill';
    span.textContent = '​';
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

/**
 * A cell its row lacks (`missing.ts`): a cell of the row as any, taking its column's width and look, with
 * a filler to give the caret a line. The cell the caret is in is `rl-tc-active`: it draws the caret
 * itself (a position of the document can't say which of the cells at the end of the row the caret is in,
 * so the page's own caret, which stands at the end of the row, is hidden there).
 */
class MissingCellWidget extends WidgetType {
  readonly col: number;
  readonly vcol: number;
  readonly align: string;
  readonly active: boolean;
  readonly added: InsertedColumn | undefined;

  constructor(
    col: number,
    vcol: number,
    align: string,
    active: boolean,
    added: InsertedColumn | undefined,
  ) {
    super();
    this.col = col;
    this.vcol = vcol;
    this.align = align;
    this.active = active;
    this.added = added;
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof MissingCellWidget &&
      other.col === this.col &&
      other.vcol === this.vcol &&
      other.align === this.align &&
      other.active === this.active &&
      other.added?.id === this.added?.id &&
      other.added?.color === this.added?.color &&
      other.added?.moved === this.added?.moved &&
      other.added?.plain === this.added?.plain
    );
  }

  override toDOM(): HTMLElement {
    const cell = document.createElement('span');
    const { added } = this;
    cell.className = `rl-tc rl-tc-missing${this.active ? ' rl-tc-active' : ''}${
      added ? ` ${insertedColumnClass(added)}` : ''
    }`;
    cell.setAttribute('role', 'cell');
    cell.setAttribute('aria-colindex', String(this.vcol + 1));
    if (added) cell.dataset['mark'] = added.id;
    cell.dataset['col'] = String(this.col);
    cell.dataset['vcol'] = String(this.vcol);
    cell.dataset['align'] = this.align;
    const fill = document.createElement('span');
    fill.className = 'rl-tc-fill';
    fill.textContent = '​';
    cell.append(fill);
    return cell;
  }

  /** The editor sees a press: `missing.ts` puts the caret in the cell it is on. */
  override ignoreEvent(): boolean {
    return false;
  }
}

/** A `<br>` written in a cell, drawn as the line break it is. */
class BreakWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof BreakWidget;
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'rl-tbr';
    span.append(document.createElement('br'));
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

/** The start of an item of a list written as HTML in a cell (#1900): its marker, on a line of its own. */
class ItemWidget extends WidgetType {
  readonly marker: string;
  readonly breakBefore: boolean;

  constructor(marker: string, breakBefore: boolean) {
    super();
    this.marker = marker;
    this.breakBefore = breakBefore;
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof ItemWidget &&
      other.marker === this.marker &&
      other.breakBefore === this.breakBefore
    );
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'rl-tli';
    if (this.breakBefore) span.append(document.createElement('br'));
    const marker = document.createElement('span');
    marker.className = 'rl-tli-marker';
    marker.textContent = this.marker;
    span.append(marker);
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

/**
 * The end of a list written as HTML in a cell: a line break where the cell's text goes on, and in a
 * Quarto file, a note that Quarto drops the list.
 */
class ListEndWidget extends WidgetType {
  readonly breakAfter: boolean;
  readonly note: boolean;

  constructor(breakAfter: boolean, note: boolean) {
    super();
    this.breakAfter = breakAfter;
    this.note = note;
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof ListEndWidget &&
      other.breakAfter === this.breakAfter &&
      other.note === this.note
    );
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'rl-tli-end';
    if (this.note) {
      span.append(document.createElement('br'));
      const note = document.createElement('span');
      note.className = 'rl-tli-note';
      note.textContent = 'Quarto drops a list in a table cell';
      span.append(note);
    }
    if (this.breakAfter) span.append(document.createElement('br'));
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

const HIDDEN = Decoration.replace({});
/** An empty cell's filler, at its stop, between the padding that is hidden before it and after it. */
const FILLER = Decoration.widget({ widget: new FillerWidget(), side: 1 });
/**
 * The filler of an empty cell whose stop is the end of its own mark. A cell with one space of padding or
 * none (`| |`, `||`) has its only stop where the next cell begins, and a widget on the far side of that
 * position (`FILLER`, side 1) is drawn in the next cell's mark: that cell holds a filler that is not its
 * own, and the empty cell none. On the near side (-1) it is the last thing in the cell it is the filler
 * of.
 */
const FILLER_AT_END = Decoration.widget({ widget: new FillerWidget(), side: -1 });
const BREAK = Decoration.replace({ widget: new BreakWidget() });

/** The data-align attribute of a cell, the delimiter row's alignment of its column. */
function alignOf(table: Table, col: number): string {
  return table.aligns[col] || 'default';
}

/**
 * The marker of an inserted row or column at the start of a cell, as a range, or null: it is hidden
 * by the tracked layer, and the pipe and padding in front of it and the space after it are hidden here,
 * around it, so that no two replacements overlap.
 */
function markerIn(state: EditorState, cell: Cell): { from: number; to: number } | null {
  const text = state.sliceDoc(cell.from, Math.max(cell.from, cell.textFrom));
  const open = text.indexOf('<!--ins ');
  if (open < 0) return null;
  const from = cell.from + open;
  const to = tableMarkerEnd(state.sliceDoc(from, from + 40), 0);
  return to === null ? null : { from, to: from + to };
}

/**
 * The room under a table, as a block of its own after the table's last row, in the table's box.
 * CodeMirror counts the room at the end of a box of lines into the block that follows the box, and
 * only while both are drawn: as padding of the box, the room under a table came and went with the
 * edge of what is drawn, and the page's length with it (#1875). A block has the height it is
 * measured at, drawn or not.
 */
class RoomWidget extends WidgetType {
  override eq(other: WidgetType): boolean {
    return other instanceof RoomWidget;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'rl-tbl-room';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  override get estimatedHeight(): number {
    return 6;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

/** After the rows deleted under the table's last (`ghosts.ts`, which count up from 1). */
const ROOM = Decoration.widget({ widget: new RoomWidget(), block: true, side: 100_000 });

/** The rows built, for tests: the layout builds only the rows a change touches. */
export const layoutStats = { rows: 0 };

/** The caret's cell, when it is one its row lacks: asked at most once for a build, and only when a row
 * lacks cells. */
function caretOnce(state: EditorState): () => MissingCaret | null {
  let found: MissingCaret | null | undefined;
  return () => (found === undefined ? (found = missingCaret(state)) : found);
}

function rowDecorations(
  state: EditorState,
  table: Table,
  row: Row,
  out: Range<Decoration>[],
  cells: Range<Decoration>[],
  caretOf: () => MissingCaret | null,
): void {
  layoutStats.rows++;
  // pandoc drops a list written as HTML in a cell: a Quarto file's says so (#1900).
  const quarto = state.facet(dialectFacet) === 'pandoc';
  // The deleted columns drawn in the table, each in the place of the pipe in front of the cell it comes
  // back before (the cell's own mark starts after it), or of the closing pipe for one that comes
  // back after the last (Redlines only).
  const ghosts = ghostColumnsOf(state, table.id);
  const inserted = insertedColumnsOf(state, table.id);
  const shownCount = Math.min(row.cells.length, table.columns);
  // The cells a row lacks stand at its end, after its last cell's mark: a widget on the side of the text
  // that follows (side 1, and up) is outside an inclusive mark that ends there.
  const lacking = row.header ? 0 : Math.max(0, table.columns - row.cells.length);
  // How the ghosts that come back after the last column are drawn: in the place of the closing pipe;
  // or, in a row that has none (a table without outer pipes), at the end of its text, with the
  // header's delimiter row hidden under it.
  let appended: 'pipe' | 'end' | null = null;
  const lastCell = row.cells[shownCount - 1];
  if (lastCell && ghosts.some((ghost) => ghost.position === shownCount)) {
    const tail = state.sliceDoc(lastCell.textTo, lastCell.to);
    const pipe = tail.lastIndexOf('|');
    const here = ghosts.filter((ghost) => ghost.position === shownCount);
    const visual = shownCount + ghosts.filter((g) => g.position < shownCount).length;
    const widget = new GhostColsWidget(here, row.index, visual, table.aligns);
    if (pipe !== -1 && tail.slice(pipe + 1).trim() === '') {
      out.push(
        Decoration.replace({ widget }).range(
          lastCell.textTo + pipe,
          row.header ? table.delimiter.to : lastCell.to,
        ),
      );
      appended = 'pipe';
    } else if (pipe === -1) {
      out.push(
        row.header
          ? Decoration.replace({ widget }).range(lastCell.to, table.delimiter.to)
          : Decoration.widget({ widget, side: 1 }).range(lastCell.to),
      );
      appended = 'end';
    }
  }
  // The delimiter row: its line break and the row, hidden in one piece with the header's end (or held
  // by the ghost that takes the header's closing pipe).
  if (row.header && !appended) out.push(HIDDEN.range(row.to, table.delimiter.to));
  // The room under the table, with the row it stands under: built and cleared with it.
  if (row === table.rows[table.rows.length - 1]) out.push(ROOM.range(rowEnd(table, row)));
  out.push(
    Decoration.line({
      class: row.header ? 'rl-trow rl-th' : 'rl-trow',
      attributes: { role: 'row', 'aria-rowindex': String(row.index + 1) },
    }).range(row.from),
  );
  const last = row.cells.length - 1;
  // A cell that is its pipe alone (`||`): a ghost in front of it stands before it, outside the mark that ends
  // in front of the ghost.
  const pipeAlone = (at: number) => {
    const cell = row.cells[at];
    return (
      cell !== undefined && cell.to === cell.from + 1 && state.sliceDoc(cell.from, cell.to) === '|'
    );
  };
  row.cells.forEach((cell, i) => {
    const shown = cell.col < table.columns;
    const here = shown ? ghosts.filter((ghost) => ghost.position === i) : [];
    const behind = shown ? ghosts.filter((ghost) => ghost.position <= i).length : 0;
    const added = shown ? inserted.find((column) => column.col === i) : undefined;
    let start = cell.from;
    // The ghosts in front of a first cell that has no pipe of its own to stand in the place of
    // (a row without a leading pipe) stand before the cell, which does not take them in.
    let before = false;
    if (here.length > 0) {
      const widget = new GhostColsWidget(
        here,
        row.index,
        cell.col + behind - here.length,
        table.aligns,
      );
      const piped = state.sliceDoc(cell.from, cell.from + 1) === '|';
      if (piped && !pipeAlone(i)) {
        out.push(Decoration.replace({ widget }).range(cell.from, cell.from + 1));
        start = cell.from + 1;
      } else if (piped || i === 0) {
        // (A cell that is its pipe alone, `||`, would have no mark left if the ghost took the pipe, and
        // its filler would stand in the next cell: the ghost stands before it, and the cell keeps its pipe.)
        out.push(Decoration.widget({ widget, side: -1 }).range(cell.from));
        before = true;
      }
    }
    // The header's last cell holds the delimiter row too, hidden with the line break before it. Where
    // a ghost takes the closing pipe, the ghost holds them and the cell ends before it.
    let end = row.header && i === last && appended !== 'end' ? table.delimiter.to : cell.to;
    if (appended === 'pipe' && i === shownCount - 1) {
      const tail = state.sliceDoc(cell.textTo, cell.to);
      end = cell.textTo + tail.lastIndexOf('|');
    }
    if (end > start) {
      cells.push(
        Decoration.mark({
          class: shown
            ? `rl-tc${added ? ` ${insertedColumnClass(added)}` : ''}`
            : 'rl-tc rl-tc-hidden',
          inclusive: true,
          // (a ghost before or after the cell is not in it)
          inclusiveStart: !before,
          inclusiveEnd:
            !(appended === 'end' && i === shownCount - 1) &&
            !(
              i + 1 < shownCount &&
              pipeAlone(i + 1) &&
              ghosts.some((ghost) => ghost.position === i + 1)
            ),
          attributes: {
            ...(added ? { 'data-mark': added.id } : {}),
            role: row.header ? 'columnheader' : 'cell',
            'aria-colindex': String(cell.col + behind + 1),
            'data-col': String(cell.col),
            'data-vcol': String(cell.col + behind),
            'data-align': alignOf(table, cell.col),
          },
        }).range(start, end),
      );
    }
    if (!shown) return;
    // The pipe and the padding in front of the text, around a marker; the padding after it, and the
    // closing pipe.
    const marker = markerIn(state, cell);
    if (marker) {
      if (marker.from > start) out.push(HIDDEN.range(start, marker.from));
      if (cell.textFrom > marker.to) out.push(HIDDEN.range(marker.to, cell.textFrom));
    } else if (cell.textFrom > start) out.push(HIDDEN.range(start, cell.textFrom));
    if (appended === 'pipe' && i === shownCount - 1) {
      if (end > cell.textTo) out.push(HIDDEN.range(cell.textTo, end));
    } else if (cell.to > cell.textTo) out.push(HIDDEN.range(cell.textTo, cell.to));
    if (cell.textFrom === cell.textTo) {
      // (A cell that has no mark, because a deleted column's ghost took its only character, has no cell
      // to stand at the end of: it is drawn as it was.)
      const atEnd = cell.textFrom >= end && end > start;
      out.push((atEnd ? FILLER_AT_END : FILLER).range(cell.textFrom));
    } else {
      const text = state.sliceDoc(cell.textFrom, cell.textTo);
      for (const found of text.matchAll(BR)) {
        const at = cell.textFrom + found.index;
        out.push(BREAK.range(at, at + found[0].length));
      }
      // A list written as HTML: its tags hidden, an item's start drawn as its marker (#1900).
      for (const list of cellLists(text)) {
        for (const run of list.runs) {
          const from = cell.textFrom + run.from;
          const to = cell.textFrom + run.to;
          if (run.marker !== null) {
            const widget = new ItemWidget(run.marker, run.breakBefore);
            out.push(Decoration.replace({ widget }).range(from, to));
          } else if (run.closes && (run.breakAfter || quarto)) {
            const widget = new ListEndWidget(run.breakAfter, quarto);
            out.push(Decoration.replace({ widget }).range(from, to));
          } else out.push(HIDDEN.range(from, to));
        }
      }
    }
  });
  // The cells the row lacks, after the last, in the order of their columns; the one the caret is in
  // draws it.
  if (lacking > 0) {
    const caret = caretOf();
    const here = caret?.row.from === row.from ? caret.cell.col : -1;
    for (let col = row.cells.length; col <= table.columns; col++) {
      // A deleted column that comes back past the row's last cell stands among the cells the row lacks, in
      // its place: before the missing cell of its column, or after the last.
      const back = col > shownCount ? ghosts.filter((ghost) => ghost.position === col) : [];
      if (back.length > 0) {
        const visual = col + ghosts.filter((ghost) => ghost.position < col).length;
        out.push(
          Decoration.widget({
            widget: new GhostColsWidget(back, row.index, visual, table.aligns),
            side: 0.5 + col - row.cells.length,
          }).range(row.to),
        );
      }
      if (col === table.columns) break;
      const widget = new MissingCellWidget(
        col,
        col + ghosts.filter((ghost) => ghost.position <= col).length,
        alignOf(table, col),
        col === here,
        inserted.find((column) => column.col === col),
      );
      out.push(Decoration.widget({ widget, side: 1 + col - row.cells.length }).range(row.to));
    }
  }
}

/** The two wrappers around the lines of a table: the one that scrolls and the one that is the table. */
function wrappersOf(table: Table): Range<BlockWrapper>[] {
  // A block that starts at the end of the last row's text, as a ghost row after it does, is in the
  // wrapper: its end is inclusive. The next line starts after it.
  const end = table.to;
  const attributes = {
    role: 'table',
    'aria-rowcount': String(table.rows.length),
    'aria-colcount': String(table.columns),
    'data-table': String(table.id),
  };
  return [
    BlockWrapper.create({
      tagName: 'div',
      attributes: { class: 'rl-tbl-scroll' },
      rank: 1,
    }).range(table.from, end),
    BlockWrapper.create({
      tagName: 'div',
      attributes: { class: 'rl-tbl', ...attributes },
      rank: 0,
    }).range(table.from, end),
  ];
}

/** The layout of the tables of a state: none in Plain. */
export function layoutOf(state: EditorState): Layout {
  const none: Layout = {
    wrappers: BlockWrapper.set([]),
    decorations: Decoration.none,
    cells: Decoration.none,
  };
  if (state.field(viewModeField, false) === 'raw') return none;
  const tables = state.field(tablesField, false) ?? [];
  const wrappers: Range<BlockWrapper>[] = [];
  const out: Range<Decoration>[] = [];
  const cells: Range<Decoration>[] = [];
  const caretOf = caretOnce(state);
  for (const table of tables) {
    pushAll(wrappers, wrappersOf(table));
    for (const row of table.rows) rowDecorations(state, table, row, out, cells, caretOf);
  }
  return {
    wrappers: BlockWrapper.set(wrappers, true),
    decorations: Decoration.set(out, true),
    cells: Decoration.set(cells, true),
  };
}

/**
 * The layout after a change that is in the tables' text: the sets mapped through it, the tables it
 * doesn't touch as they were, the rows it touches built again, and a table whose shape it changes
 * (or that is new) built whole.
 */
function patchLayout(value: Layout, tr: Transaction, dirty: Dirty): Layout {
  return rebuild(
    {
      wrappers: value.wrappers.map(tr.changes),
      decorations: value.decorations.map(tr.changes),
      cells: value.cells.map(tr.changes),
    },
    tr.state,
    dirty,
  );
}

/**
 * What a set keeps when the ranges that start in any of `spans` and end by it are taken out, in one
 * pass over the set (a pass costs its chunks, so one for each table would cost the number of tables,
 * and the parse going on builds many).
 */
function withoutAny(spans: readonly Span[]) {
  const from = minOf(spans.map((span) => span.from));
  const to = maxOf(spans.map((span) => span.to));
  return {
    filter: (a: number, b: number) => !spans.some((span) => a >= span.from && b <= span.to),
    filterFrom: from,
    filterTo: to,
  };
}

/** `layout`, a layout of the text `state` has, with what `dirty` names built again in it. */
function rebuild(layout: Layout, state: EditorState, dirty: Dirty): Layout {
  let { wrappers, decorations, cells } = layout;
  // Everything that is to be built again is taken out first: what a change touches can lie where
  // another table's drawing starts, and nothing built may be taken out after.
  const wrapperSpans: Span[] = [];
  const rowSpans: Span[] = [];
  for (const span of dirty.gone) {
    wrapperSpans.push(span);
    rowSpans.push(span);
  }
  for (const { rows, clear } of dirty.tables) {
    wrapperSpans.push(clear);
    if (rows === null) rowSpans.push(clear);
    else for (const { clear: span } of rows) rowSpans.push(span);
  }
  if (wrapperSpans.length) wrappers = wrappers.update(withoutAny(wrapperSpans));
  if (rowSpans.length) {
    decorations = decorations.update(withoutAny(rowSpans));
    cells = cells.update(withoutAny(rowSpans));
  }
  const caretOf = caretOnce(state);
  const added: Range<BlockWrapper>[] = [];
  const out: Range<Decoration>[] = [];
  const inCells: Range<Decoration>[] = [];
  for (const { table, rows } of dirty.tables) {
    const built = rows ? rows.map((r) => r.row) : table.rows;
    for (const row of built) rowDecorations(state, table, row, out, inCells, caretOf);
    pushAll(added, wrappersOf(table));
  }
  if (added.length) wrappers = wrappers.update({ add: added, sort: true });
  if (out.length) decorations = decorations.update({ add: out, sort: true });
  if (inCells.length) cells = cells.update({ add: inCells, sort: true });
  return { wrappers, decorations, cells };
}

/** The caret's cell, when it is one its row lacks, as the row's place and the cell in it. */
const caretKey = (caret: MissingCaret | null): string | null =>
  caret ? `${caret.row.from}:${caret.cell.col}` : null;

/**
 * The layout, with the rows drawn again that the caret has left or entered a cell its row lacks in: the
 * cell it is in draws the caret (`MissingCellWidget`), which no change of the text brings about.
 */
function withCaret(layout: Layout, tr: Transaction): Layout {
  if (!tr.selection && !tr.docChanged && !tr.effects.length) return layout;
  const before = missingCaret(tr.startState);
  const now = missingCaret(tr.state);
  if (!before && !now) return layout;
  if (!tr.docChanged && caretKey(before) === caretKey(now)) return layout;
  // The row the caret left, where the text has put it; the row it is in.
  const rows: { table: Table; row: Row }[] = [];
  const note = (found: { table: Table; row: Row } | null) => {
    if (found && !rows.some((r) => r.row.from === found.row.from)) rows.push(found);
  };
  if (before) note(cellAt(tr.state, tr.changes.mapPos(before.row.from, 1)));
  note(now);
  if (rows.length === 0) return layout;
  const tables = new Map<Table, Row[]>();
  for (const { table, row } of rows) tables.set(table, [...(tables.get(table) ?? []), row]);
  const dirty: Dirty = {
    tables: [...tables].map(([table, list]) => ({
      table,
      rows: list.map((row) => ({ row, clear: { from: row.from, to: rowEnd(table, row) } })),
      clear: { from: table.from, to: table.to },
    })),
    gone: [],
  };
  return rebuild(layout, tr.state, dirty);
}

function updateLayout(value: Layout, tr: Transaction): Layout {
  const tables = tr.state.field(tablesField, false);
  // Deleted columns come and go with the line below the table, with no row touched.
  if (
    tr.startState.field(colGhostField, false)?.key !== tr.state.field(colGhostField, false)?.key
  ) {
    return layoutOf(tr.state);
  }
  const changed =
    tr.startState.field(tablesField, false) !== tables ||
    tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false);
  if (!changed) return value;
  const mode = tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false);
  // A change of view builds them all. So does a change to or from Raw.
  if (mode || tr.state.field(viewModeField, false) === 'raw') return layoutOf(tr.state);
  // A parse that went on, with no change to the text, read more tables, and read those of the stretch
  // it added again (#744): the new are built, and the gone dropped; the others are the same ones.
  if (!tr.docChanged) return patchLayout(value, tr, dirtyOfParse(tr));
  if (!tables?.length && !tr.startState.field(tablesField, false)?.length) return value;
  const dirty = dirtyOf(tr);
  return dirty ? patchLayout(value, tr, dirty) : layoutOf(tr.state);
}

const layoutField = StateField.define<Layout>({
  create: layoutOf,
  update(value, tr) {
    return withCaret(updateLayout(value, tr), tr);
  },
  // From a state field rather than a view plugin, because the delimiter row is hidden with the line
  // break in front of it.
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.outerDecorations.from(field, (value) => value.cells),
    EditorView.blockWrappers.from(field, (value) => value.wrappers),
  ],
});

/** The layout a state has, as the field keeps it up to date. */
export const layoutOfState = (state: EditorState): Layout => state.field(layoutField);

/** Tables laid out as tables, in Clean and Redlines. */
export function tableLayout() {
  return [tablesField, colGhostField, layoutField, ghostColPress];
}
