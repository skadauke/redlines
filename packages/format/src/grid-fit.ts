// The fitting of an edit to a grid table of pandoc (format §9.7): the text goes into the cell, the
// cell's padding takes it up, and where there is no room the column is made wider on every line, or
// the cell gets a line more. Every table fitted is read back (`checked`), and `grid-table.ts`
// holds the file written to it (`gridsStand`). This is the Quarto plugin's part of grid tables
// (#2237): the library never imports it, and a host registers it (`useGridTables`), the command
// line at startup and the app when a `.qmd` or `.Rmd` file opens (`@redlines/format/grid-fit`).

import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import {
  GRID_BREAK,
  GRID_RULE,
  apart,
  cellsOf,
  changesNothing,
  colAt,
  columnsOf,
  gridAt,
  indexAt,
  inOrder,
  isRule,
} from './grid-read.ts';
import type { Cell, Grid, GridKept, Made } from './grid-read.ts';
import type { GridFitting } from './grid-table.ts';
import type { TextChange } from './types.ts';
import { maxOf, pushAll, spliceAll } from './many.ts';

/** One edit in the text of `grid`, fitted to it: what `gridEdits` writes for it. */
export function fitIn(text: string, grid: Grid, edit: TextChange): Made {
  const made = checked(grid, fitted(grid, edit));
  const edits = changesOrSame(text, grid, edit, made);
  return {
    edits,
    fitted: edits,
    outside: [],
    inside: true,
    tables: [{ from: grid.from, text: made.rows.map((row) => row.join('')).join(grid.eol) }],
  };
}

/** A fitted table: its rows, which line of the old table each was (none for a new line), and where
 * the caret stands after the edit. */
interface Fitted {
  rows: string[][];
  origin: (number | null)[];
  caret: { row: number; col: number };
}

/** The cell whose text holds the columns `from` to `to` of line `row`. */
function cellOf(grid: Grid, row: number, from: number, to: number): Cell | undefined {
  return grid.cells.find(
    (cell) => cell.top < row && row < cell.bottom && cell.left < from && to <= cell.right,
  );
}

/** Whether a column of a line is text of a cell: not a rule, a bar or a corner. */
function isText(grid: Grid, row: number, col: number): boolean {
  return grid.cells.some(
    (cell) => cell.top < row && row < cell.bottom && cell.left < col && col < cell.right,
  );
}

/** The columns where a line has a bar or a corner. */
function barsOf(grid: Grid, row: number): number[] {
  const bars = new Set<number>();
  for (const cell of grid.cells) {
    if (cell.top <= row && row <= cell.bottom) bars.add(cell.left).add(cell.right);
  }
  return [...bars].sort((a, b) => a - b);
}

/** A row with `by` columns more in front of its first bar at or after column `at`: more of the rule
 * that ends there (before its colon, if it has one), or spaces. */
function wider(row: readonly string[], bars: readonly number[], at: number, by: number): string[] {
  const bar = bars.find((col) => col >= at) ?? row.length - 1;
  let start = bar - 1;
  while (start >= 0 && isRule(row[start])) start--;
  const rule = start < bar - 1 && row[start] === '+' && row[bar] === '+';
  const colon = rule && row[bar - 1] === ':';
  const dash = rule ? row.slice(start + 1, bar).find((char) => char === '-' || char === '=') : ' ';
  const fill = dash ?? '-';
  const where = colon ? bar - 1 : bar;
  return [...row.slice(0, where), ...new Array<string>(by).fill(fill), ...row.slice(where)];
}

const spaces = (n: number) => new Array<string>(Math.max(0, n)).fill(' ');

/** How many columns a cell's line has up to the end of its text. */
const textLength = (line: readonly string[]) => {
  let n = line.length;
  while (n > 0 && line[n - 1] === ' ') n--;
  return n;
};

/**
 * `insert` in place of the columns `from` to `to` of line `row`, which are text of one cell: the
 * cell's line is padded to its width; where the text is too long, the column is made wider on every
 * line of the table; and a line break in `insert` starts the next line of the cell, with the lines
 * under it moved down and, where the cell is full, a line more for its row.
 */
function inCell(
  grid: Grid,
  cell: Cell,
  row: number,
  from: number,
  to: number,
  insert: string,
): Fitted {
  const width = cell.right - cell.left - 1;
  const old = grid.rows[row]!.slice(cell.left + 1, cell.right);
  const before = old.slice(0, from - cell.left - 1);
  let after = old.slice(to - cell.left - 1);
  // A tab's width depends on where it stands: it is written as the four spaces pandoc reads it as.
  const parts = insert.replace(/\t/g, '    ').split(/\r?\n/).map(columnsOf);
  const first = old.findIndex((char) => char !== ' ');
  const indent = spaces(first < 0 ? 1 : first);
  if (parts.length > 1) {
    while (after[0] === ' ') after = after.slice(1);
  }
  const typed = parts.map((part, i) => [
    ...(i === 0 ? before : indent),
    ...part,
    ...(i === parts.length - 1 ? after : []),
  ]);
  const caret = (parts.length === 1 ? before.length : indent.length) + parts.at(-1)!.length;
  // The lines of the cell from this one down: the typed ones, then the ones that were under it,
  // without the empty ones at the end that there is no line of the row for.
  const under = grid.rows
    .slice(row + 1, cell.bottom)
    .map((r) => r.slice(cell.left + 1, cell.right));
  const held = [...typed, ...under];
  const room = cell.bottom - row;
  while (held.length > room && held.length > typed.length && textLength(held.at(-1)!) === 0) {
    held.pop();
  }
  const more = Math.max(0, held.length - room);
  // A space stays in front of the bar, and what was typed stays, its last spaces too.
  const needed = 1 + Math.max(maxOf(typed.map(textLength)), caret);
  const by = Math.max(0, needed - width);
  // A line more for the row, above the cell's bottom rule: the bars that pass there, and spaces.
  const through = (col: number) =>
    grid.cells.some(
      (each) =>
        (each.left === col || each.right === col) &&
        each.top <= cell.bottom - 1 &&
        each.bottom >= cell.bottom,
    );
  const added = grid.rows[0]!.map((_, col) => (through(col) ? '|' : ' '));
  const addedBars = added.flatMap((char, col) => (char === '|' ? [col] : []));
  const rows: string[][] = [];
  const origin: (number | null)[] = [];
  grid.rows.forEach((each, i) => {
    if (i === cell.bottom) {
      for (let n = 0; n < more; n++) {
        rows.push(by > 0 ? wider(added, addedBars, cell.right, by) : [...added]);
        origin.push(null);
      }
    }
    rows.push(by > 0 ? wider(each, barsOf(grid, i), cell.right, by) : [...each]);
    origin.push(i);
  });
  held.forEach((line, i) => {
    const text = line.slice(0, Math.max(textLength(line), i === typed.length - 1 ? caret : 0));
    spliceAll(rows[row + i]!, cell.left + 1, width + by, [
      ...text,
      ...spaces(width + by - text.length),
    ]);
  });
  return {
    rows,
    origin,
    caret: { row: row + typed.length - 1, col: cell.left + 1 + caret },
  };
}

/** The text of the cells between two places of the table made spaces: the rules and bars stay, and
 * what is left of the last line's text moves to where that text began. */
function emptied(
  grid: Grid,
  from: { row: number; col: number },
  to: { row: number; col: number },
): { rows: string[][]; first: { row: number; col: number } | undefined; changed: boolean } {
  const rows = grid.rows.map((row) => [...row]);
  let first: { row: number; col: number } | undefined;
  let changed = false;
  for (let row = from.row; row <= to.row; row++) {
    const start = row === from.row ? from.col : 0;
    const end = row === to.row ? to.col : rows[row]!.length;
    for (let col = start; col < end; col++) {
      if (!isText(grid, row, col)) continue;
      first ??= { row, col };
      if (rows[row]![col] !== ' ') changed = true;
      rows[row]![col] = ' ';
    }
  }
  // What is left of the last line's text starts where that line's text did: left where it stood, it
  // would be indented, which in a cell can make it code.
  const cell = grid.cells.find(
    (each) =>
      each.top < to.row && to.row < each.bottom && each.left < to.col && to.col < each.right,
  );
  if (cell) {
    const was = grid.rows[to.row]!.slice(cell.left + 1, cell.right).findIndex((c) => c !== ' ');
    const line = rows[to.row]!.slice(cell.left + 1, cell.right);
    const now = line.findIndex((c) => c !== ' ');
    if (was >= 0 && now > was) {
      spliceAll(rows[to.row]!, cell.left + 1, line.length, [
        ...line.slice(0, was),
        ...line.slice(now),
        ...spaces(now - was),
      ]);
    }
  }
  return { rows, first, changed };
}

/** The table that an edit inside it makes, or the refusal. */
function fitted(grid: Grid, edit: TextChange): Fitted {
  const place = (offset: number) => {
    let row = grid.lines.findIndex((line) => offset <= line.from + line.text.length);
    if (row < 0) row = grid.lines.length - 1;
    const line = grid.lines[row]!;
    const index = Math.max(0, Math.min(offset - line.from, line.text.length));
    return { row, col: colAt(grid.rows[row]!, index) };
  };
  const from = place(edit.from);
  const to = place(edit.to);
  const origin = grid.rows.map((_, i) => i);
  // In the text of one line of one cell.
  const cell = from.row === to.row ? cellOf(grid, from.row, from.col, to.col) : undefined;
  if (cell) return inCell(grid, cell, from.row, from.col, to.col, edit.insert);
  let kept = grid;
  let at = from;
  if (edit.from < edit.to) {
    // Across cells, lines or rules: the text of the cells it takes goes, and the grid stays. A
    // selection of rules, bars and line ends alone takes nothing, and the caret moves.
    const gone = emptied(grid, from, to);
    if (edit.insert === '') return { rows: gone.rows, origin, caret: gone.first ?? from };
    kept = { ...grid, rows: gone.rows };
    at = gone.first ?? from;
  }
  // What is typed goes where the first of that text was, or into the cell nearest the caret.
  const target = nearest(kept, at);
  if (!target) throw new EditError(GRID_RULE, 'not-supported');
  return inCell(kept, target.cell, at.row, target.col, target.col, edit.insert);
}

/**
 * The cell that takes text typed at a place of a line, and the column it goes to: the cell there;
 * in front of the line's first bar, its first cell, at the start of its text; after its last bar,
 * its last cell, at the end of its text. None in a rule, which has no cell on its line.
 */
function nearest(
  grid: Grid,
  at: { row: number; col: number },
): { cell: Cell; col: number } | undefined {
  const here = cellOf(grid, at.row, at.col, at.col);
  if (here) return { cell: here, col: at.col };
  const row = grid.rows[at.row]!;
  const cells = grid.cells
    .filter((cell) => cell.top < at.row && at.row < cell.bottom)
    .sort((a, b) => a.left - b.left);
  const lineOf = (cell: Cell) => row.slice(cell.left + 1, cell.right);
  const first = cells[0];
  if (first && first.left === 0 && at.col <= 0) {
    const text = lineOf(first).findIndex((char) => char !== ' ');
    return { cell: first, col: 1 + (text < 0 ? Math.min(1, lineOf(first).length) : text) };
  }
  const last = cells.at(-1);
  if (last && last.right === row.length - 1 && at.col > last.right) {
    const end = textLength(lineOf(last));
    return {
      cell: last,
      col: last.left + 1 + (end === 0 ? Math.min(1, lineOf(last).length) : end),
    };
  }
  return undefined;
}

/** The changes that make a table's lines the fitted rows: one for each line that differs, with the
 * new lines under it. */
function changesOf(grid: Grid, fit: Fitted): TextChange[] {
  const changes: TextChange[] = [];
  let i = 0;
  while (i < fit.rows.length) {
    const at = fit.origin[i]!;
    const line = grid.lines[at]!;
    const now = fit.rows[i]!.join('');
    let under = '';
    for (i++; i < fit.rows.length && fit.origin[i] === null; i++) {
      under += grid.eol + fit.rows[i]!.join('');
    }
    let head = 0;
    while (head < now.length && head < line.text.length && now[head] === line.text[head]) head++;
    let tail = 0;
    while (
      under === '' &&
      tail < now.length - head &&
      tail < line.text.length - head &&
      now[now.length - 1 - tail] === line.text[line.text.length - 1 - tail]
    ) {
      tail++;
    }
    if (under === '' && head === now.length && head === line.text.length) continue;
    changes.push({
      from: line.from + head,
      to: line.from + line.text.length - tail,
      insert: now.slice(head, now.length - tail) + under,
    });
  }
  return changes;
}

/** The fitted table, read back: a table that is no grid table is not written. */
function checked(grid: Grid, fit: Fitted): Fitted {
  const lines = fit.rows.map((row) => row.join(''));
  if (!cellsOf(lines, fit.rows)) throw new EditError(GRID_BREAK, 'not-supported');
  return fit;
}

/**
 * An edit that takes a part of a table with text outside it, or parts of two tables: the text of
 * the cells it covers goes and the grid stays, as for a selection across cells, and the rest is an
 * edit of the text beside the table, which keeps its blank line. What is typed over it goes where
 * the selection began: into the cell there, or into the text.
 */
export function across(
  text: string,
  edit: TextChange,
  head: Grid | undefined,
  tail: Grid | undefined,
): Made {
  const changes: TextChange[] = [];
  const tables: GridKept[] = [];
  const piece = (grid: Grid, part: TextChange) => {
    const fit = checked(grid, fitted(grid, part));
    pushAll(changes, changesOf(grid, fit));
    tables.push({ from: grid.from, text: fit.rows.map((row) => row.join('')).join(grid.eol) });
  };
  let { insert } = edit;
  if (head) {
    try {
      piece(head, { from: edit.from, to: head.to, insert });
      insert = '';
    } catch (error) {
      // No cell there takes what was typed (the selection began in a rule): the text after does.
      if (!(error instanceof EditError) || error.message !== GRID_RULE) throw error;
      piece(head, { from: edit.from, to: head.to, insert: '' });
    }
  }
  if (tail) piece(tail, { from: tail.from, to: edit.to, insert: '' });
  const rest = apart(text, {
    from: head ? head.to : edit.from,
    to: tail ? tail.from : edit.to,
    insert,
  });
  const fittedAt = new Set(tables.map((table) => table.from));
  pushAll(
    tables,
    rest.tables.filter((table) => !fittedAt.has(table.from)),
  );
  const outside = changesNothing(text, [rest.edit]) ? [] : [rest.edit];
  // Nothing of it is left (rules and line ends alone): the edit's own text, which moves the caret.
  const edits =
    changes.length + outside.length > 0
      ? inOrder([...changes, ...outside])
      : [{ ...edit, insert: text.slice(edit.from, edit.to) }];
  return { edits, fitted: changes, outside, inside: true, tables };
}

/**
 * Several edits in the text of one table (an agent's change of two words of it), fitted one after
 * another, the last first: each to the table as the ones after it left it, with the places of the
 * ones still to make moved as its lines grew. Written as one change of the table's lines.
 */
export function several(
  text: string,
  grid: Grid,
  edits: readonly TextChange[],
  one: (text: string, edit: TextChange) => Made,
): Made {
  let table = text.slice(grid.from, grid.to);
  const rest = edits
    .map((edit) => ({ from: edit.from - grid.from, to: edit.to - grid.from, insert: edit.insert }))
    .sort((a, b) => b.from - a.from || b.to - a.to);
  rest.forEach((edit, i) => {
    const changes = one(table, edit).edits;
    for (const earlier of rest.slice(i + 1)) {
      let by = 0;
      for (const change of changes) {
        if (change.from >= earlier.to) continue;
        // One edit in the text that another takes: no order of them is the one that was meant.
        if (change.to > earlier.from) throw new EditError(GRID_BREAK, 'not-supported');
        by += change.insert.length - (change.to - change.from);
      }
      earlier.from += by;
      earlier.to += by;
    }
    table = applyChanges(table, changes);
  });
  const made = [{ from: grid.from, to: grid.to, insert: table }];
  return {
    edits: made,
    fitted: made,
    outside: [],
    inside: true,
    tables: [{ from: grid.from, text: table }],
  };
}

/** The changes of a fitted edit; where it changes no character (a space typed onto the padding, the
 * padding deleted), the edit's own text put where it is, so that the caret moves as typed. */
function changesOrSame(text: string, grid: Grid, edit: TextChange, fit: Fitted): TextChange[] {
  const changes = changesOf(grid, fit);
  if (changes.length > 0) return changes;
  const line = grid.lines[fit.caret.row]!;
  const at = line.from + indexAt(fit.rows[fit.caret.row]!, fit.caret.col);
  const from = Math.min(edit.from, at);
  const to = Math.max(edit.to, at);
  return from === to ? [] : [{ from, to, insert: text.slice(from, to) }];
}

/**
 * Where the caret stands after `edit`, an edit in a grid table of `before` that was written as
 * `gridEdits` fits it, in offsets of `after`, the text that holds the fitted table: in the cell,
 * after what was typed, though the lines above it are longer than they were. Undefined where the
 * edit was fitted to no grid table, or the fitted table is not in `after`. `gridCaret` asks it in a
 * pandoc file alone.
 */
export function caretIn(before: string, edit: TextChange, after: string): number | undefined {
  const grid = gridAt(before, edit.from);
  if (!grid || edit.from <= grid.from || edit.to >= grid.to) return undefined;
  let fit: Fitted;
  try {
    fit = fitted(grid, edit);
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  const table = fit.rows.map((row) => row.join('')).join(grid.eol);
  const at = after.indexOf(table, grid.from);
  if (at < 0) return undefined;
  const above = fit.rows.slice(0, fit.caret.row).reduce((n, row) => n + row.join('').length, 0);
  return (
    at + above + fit.caret.row * grid.eol.length + indexAt(fit.rows[fit.caret.row]!, fit.caret.col)
  );
}

/** The fitting, as `useGridTables` takes it. */
export const gridFitting: GridFitting = { fit: fitIn, across, several, caret: caretIn };
