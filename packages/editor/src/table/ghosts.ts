// Deleted rows drawn where they were (design: tables, "How it shows"). A deleted row is kept below
// its table (format §3.7) and hidden there with the line before it; in Redlines it is drawn as a ghost
// row at its position, a block widget inside the table's wrapper laid out as a row of cells: struck
// text in the author's color on the author's tint, not editable, and taking the table's column
// widths as the real rows do. A moved row's old place is a ghost with a double strikethrough, and its
// card is the moved row's. Clean and Simple draw no ghost: a ghost is a look. The caret never rests
// in one (a ghost has no text of the document) and a press on one opens its card and puts no caret.

import { type EditorState, type Extension, StateField, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { plainPayload, readRowCells } from '@redlines/format';
import type { MarkRange } from '@redlines/format';
import { colorClass, colorsOf } from '../tracked/colors.ts';
import { isRowDeletion, parsedField, viewModeField } from '../tracked/field.ts';
import {
  type GhostPiece,
  ghostPieces,
  keptOf,
  piecesText,
  struckPieces,
  tinted,
  trimmedPieces,
} from './ghost-pieces.ts';
import { ghostColumnsOf } from './colghosts.ts';
import { ghostPress, ghostTableLook } from './ghost-table.ts';
import { type Table, tablesField } from './model.ts';

/** A deleted row of a table, as it is drawn. */
interface Ghost {
  /** The deletion's id. */
  id: string;
  /** The card that decides it: its own, or the moved row's, for the old place of a move. */
  change: string;
  table: Table;
  /** The position the row comes back to: the index it takes in the table as written. */
  position: number;
  /** The text of its cells, as many as the table has columns. */
  cells: string[];
  /** The cells' text in pieces, where a comment or a highlight that the deletion keeps tints part
   * of one (format §3.7, rule 4): none for a row that keeps nothing. */
  pieces?: GhostPiece[][];
  /** The column each cell is drawn in, which a deleted column's ghost cells before it move on
   * (`data-vcol`, by which the cells take their column's width, as a real row's do). */
  vcols: number[];
  /** The author's color, an index into the theme's. */
  color: number;
  moved: boolean;
  /** Where its deletion line starts in the document. */
  line: number;
}

const POSITION = /^row=(\d+) ?/;

/** The deleted rows of the tables of a state, in the order of their lines, with nothing for a
 * document that has none (the common case costs one pass over the marks). */
function ghostsOf(state: EditorState): Ghost[] {
  const parsed = state.field(parsedField);
  const marks = parsed.marks.filter(isRowDeletion);
  if (marks.length === 0) return [];
  const tables = state.field(tablesField, false) ?? [];
  const colors = colorsOf(state);
  const byLine = new Map<number, MarkRange>();
  for (const mark of marks) {
    const open = mark.segments[0]?.open;
    if (open) byLine.set(open.from, mark);
  }
  const ghosts: Ghost[] = [];
  const { doc } = state;
  for (const table of tables) {
    const last = doc.lineAt(table.to);
    if (last.number + 2 > doc.lines || doc.line(last.number + 1).text.trim() !== '') continue;
    const columns = ghostColumnsOf(state, table.id);
    const vcols = Array.from(
      { length: table.columns },
      (_, col) => col + columns.filter((column) => column.position <= col).length,
    );
    for (let n = last.number + 2; n <= doc.lines; n++) {
      const line = doc.line(n);
      const mark = byLine.get(line.from);
      if (!mark) break;
      const payload = plainPayload(mark.payload ?? '');
      const found = POSITION.exec(payload);
      const text = payload.slice(found?.[0].length ?? 0);
      const read = readRowCells(text, 0, text.length).cells;
      // The comments and highlights that the deletion keeps: their markers are not drawn.
      const kept = keptOf(state, mark);
      const open: string[] = [];
      const pieces = Array.from({ length: table.columns }, (_, i) => {
        const cell = read[i];
        return trimmedPieces(
          ghostPieces(cell ? text.slice(cell.textFrom, cell.textTo) : '', kept, open),
        );
      });
      ghosts.push({
        id: mark.id,
        change: mark.entry.move ?? mark.id,
        table,
        position: Number(found?.[1] ?? 0),
        cells: pieces.map(piecesText),
        ...(pieces.some(tinted) ? { pieces } : {}),
        vcols,
        color: colors.get(mark.entry.by) ?? 0,
        moved: mark.entry.move !== undefined,
        line: line.from,
      });
    }
  }
  return ghosts;
}

/** Whether two ghosts are drawn alike. */
function sameGhost(a: Ghost, b: Ghost): boolean {
  return (
    a.id === b.id &&
    a.change === b.change &&
    a.color === b.color &&
    a.moved === b.moved &&
    a.table.id === b.table.id &&
    a.cells.join('\u0001') === b.cells.join('\u0001') &&
    a.vcols.join() === b.vcols.join() &&
    JSON.stringify(a.pieces) === JSON.stringify(b.pieces) &&
    a.table.aligns.join() === b.table.aligns.join()
  );
}

/** A ghost's row: its cells, struck, on the author's tint. */
function ghostRow(ghost: Ghost): HTMLElement {
  const row = document.createElement('div');
  row.className = `rl-trow rl-ghost${ghost.moved ? ' rl-ghost-moved' : ''} rl-bar ${colorClass(ghost.color)}`;
  row.setAttribute('role', 'row');
  row.setAttribute('aria-label', ghost.moved ? 'Moved row' : 'Deleted row');
  row.dataset['mark'] = ghost.change;
  row.dataset['ghost'] = ghost.id;
  ghost.cells.forEach((text, col) => {
    const cell = document.createElement('span');
    cell.className = 'rl-tc';
    cell.setAttribute('role', 'cell');
    cell.dataset['col'] = String(col);
    cell.dataset['vcol'] = String(ghost.vcols[col] ?? col);
    cell.dataset['align'] = ghost.table.aligns[col] || 'default';
    // The text is struck as a deleted block's is (`rl-del`), on the author's tint.
    cell.append(...struckPieces(text, ghost.pieces?.[col], colorClass(ghost.color)));
    row.append(cell);
  });
  return row;
}

class GhostWidget extends WidgetType {
  readonly ghost: Ghost;

  constructor(ghost: Ghost) {
    super();
    this.ghost = ghost;
  }

  override eq(other: WidgetType): boolean {
    return other instanceof GhostWidget && sameGhost(this.ghost, other.ghost);
  }

  /** One row, as a table's rows are drawn (`ghostTableHeight` counts the same), so the room is held. */
  override get estimatedHeight(): number {
    return 36;
  }

  override toDOM(): HTMLElement {
    return ghostRow(this.ghost);
  }

  /** The editor sees a press (the card is opened by it), and `ghostPress` puts no caret there. */
  override ignoreEvent(): boolean {
    return false;
  }
}

/**
 * The deleted headers of a table (`row=0`), in the table's head (#1946). A block at the table's first
 * position would be in a wrapper of its own: CodeMirror opens a wrapper again for each block at the
 * wrapper's first position, so the ghost was a table of one row, out of line with the columns and
 * scrolled apart from them. So the head stands after the header, where a ghost of position 1 does, and
 * is the table's header group, which a table draws before its rows wherever it stands. Several
 * deleted headers are one group, in the order of their lines (a table draws only its first group as
 * its head).
 */
class GhostHeadWidget extends WidgetType {
  readonly ghosts: readonly Ghost[];

  constructor(ghosts: readonly Ghost[]) {
    super();
    this.ghosts = ghosts;
  }

  override eq(other: WidgetType): boolean {
    return (
      other instanceof GhostHeadWidget &&
      other.ghosts.length === this.ghosts.length &&
      other.ghosts.every((ghost, i) => {
        const mine = this.ghosts[i];
        return mine !== undefined && sameGhost(mine, ghost);
      })
    );
  }

  override get estimatedHeight(): number {
    return 36 * this.ghosts.length;
  }

  override toDOM(): HTMLElement {
    const head = document.createElement('div');
    head.className = 'rl-ghost-head';
    head.setAttribute('role', 'rowgroup');
    for (const ghost of this.ghosts) head.append(ghostRow(ghost));
    return head;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/** The widgets of every ghost, and the stretches of text they stand for (each table that has one, from
 * its first row to the end of its last deletion line). */
interface Ghosts {
  set: DecorationSet;
  spans: readonly { from: number; to: number }[];
}

const NONE: Ghosts = { set: Decoration.none, spans: [] };

/** The widgets of every ghost of a state: nothing outside Redlines. */
function ghostWidgets(state: EditorState): Ghosts {
  if (state.field(viewModeField, false) !== 'redlines') return NONE;
  const ghosts = ghostsOf(state);
  if (ghosts.length === 0) return NONE;
  const out: Range<Decoration>[] = [];
  const count = new Map<string, number>();
  const spans = new Map<number, { from: number; to: number }>();
  const heads = new Map<number, Ghost[]>();
  for (const ghost of ghosts) {
    const { table } = ghost;
    const span = spans.get(table.id) ?? { from: table.from, to: table.to };
    span.to = Math.max(span.to, state.doc.lineAt(ghost.line).to);
    spans.set(table.id, span);
    if (ghost.position === 0) {
      const head = heads.get(table.id) ?? [];
      head.push(ghost);
      heads.set(table.id, head);
      continue;
    }
    const row = table.rows[ghost.position];
    // Above the row it comes back in front of, or below the last row.
    const at = row ? row.from : table.to;
    const key = `${at} ${row ? 'before' : 'after'}`;
    const k = count.get(key) ?? 0;
    count.set(key, k + 1);
    out.push(
      Decoration.widget({
        widget: new GhostWidget(ghost),
        block: true,
        // Several at one place stand in the order of their lines.
        side: row ? -1000 + k : 2 + k,
      }).range(at),
    );
  }
  for (const head of heads.values()) {
    const table = head[0]?.table;
    if (!table) continue;
    const row = table.rows[1];
    // In the wrapper, after the header (and the delimiter row hidden with it), before every other
    // ghost there.
    out.push(
      Decoration.widget({
        widget: new GhostHeadWidget(head),
        block: true,
        side: row ? -2000 : 1,
      }).range(row ? row.from : table.to),
    );
  }
  return { set: Decoration.set(out, true), spans: [...spans.values()] };
}

const ghostField = StateField.define<Ghosts>({
  create: ghostWidgets,
  update(value, tr) {
    const modeChanged =
      tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false);
    const tablesChanged =
      tr.startState.field(tablesField, false) !== tr.state.field(tablesField, false);
    if (!tr.docChanged) {
      return modeChanged || (tablesChanged && value.spans.length > 0)
        ? ghostWidgets(tr.state)
        : value;
    }
    if (modeChanged) return ghostWidgets(tr.state);
    // Only a change that touches a table with a deleted row, or writes one, looks at the ghosts
    // again; every other keystroke only moves them.
    let touched = false;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      if (touched) return;
      if (inserted.length > 0 && inserted.toString().includes('row=')) touched = true;
      else if (value.spans.some((span) => fromA <= span.to + 1 && toA >= span.from - 1))
        touched = true;
    });
    if (touched) return ghostWidgets(tr.state);
    if (value.spans.length === 0) return value;
    return {
      set: value.set.map(tr.changes),
      spans: value.spans.map((span) => ({
        from: tr.changes.mapPos(span.from, -1),
        to: tr.changes.mapPos(span.to, 1),
      })),
    };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.set),
});

/** Deleted rows drawn as ghost rows, and a table deleted whole as a ghost table. */
export function tableGhosts(): Extension {
  return [ghostField, ghostPress('.rl-ghost'), ghostTableLook()];
}
