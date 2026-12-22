// A grid table of pandoc in a `.qmd` or `.Rmd` file (format §9.7): lines of `+---+` and `| a |`,
// whose bars stand under the pluses of its rules. Pandoc reads it by following those lines around
// each cell, so with a line that is one character longer than the others, or a marker in a cell, it
// reads another table: the row's cells run together, with its bars as text (the Quarto check shows
// what pandoc makes of each). So a grid table holds no markers, and an edit in one is fitted to the grid before it is written: the text goes into the cell, the cell's
// padding takes it up, and where there is no room the column is made wider on every line, or the
// cell gets a line more. What is written is read back (`trace`, which follows the lines as pandoc
// does, and takes no grid that leaves a part of itself in no cell), and an edit whose result is no
// grid table is not written.
//
// Nothing here draws a table or knows what a cell means: the table stays the text it is in the
// editor (#1901).

import { lineEnd, lineStart } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { isPandoc } from './dialect.ts';
import type { MarkdownDialect } from './dialect.ts';
import { EditError } from './errors.ts';
import { encodePayload } from './payload.ts';
import type { AroundInclude } from './include.ts';
import type { Range, TextChange } from './types.ts';
import { maxOf, pushAll, spliceAll } from './many.ts';

/** The words for text typed in a rule of the grid: no cell is there to take it. */
export const GRID_RULE =
  "The rules of a grid table can't be typed in: the table would be misread. Type in a cell.";
/** The words for a comment or a highlight on a table that has no empty line above or below it. */
export const GRID_MARK =
  "A comment or a highlight can't be anchored in this grid table: its mark needs a line under the table.";
/** The words for an edit that no fit keeps a table: the last check, which nothing is known to reach. */
export const GRID_BREAK = "This edit would leave a grid table that is misread, so it isn't made.";
/** The words for a change in a grid table that is not written as a replacement of the table. */
export const GRID_TRACK = "A change in a grid table can't be tracked here.";

/** A cell: the lines of its top and bottom rules, the columns of its left and right bars. */
interface Cell {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** A grid table in a text. A row is a line as columns: one entry for each column of the screen. */
interface Grid {
  /** Where the first line's text starts, after the container's prefix. */
  from: number;
  to: number;
  /** A line break and the container's prefix, which every line but the first starts with. */
  eol: string;
  /** The container's prefix: a list item's indent, a quote's `> `; empty at the top level. */
  prefix: string;
  /** Where each line starts, and its text without the line break. */
  lines: { from: number; text: string }[];
  rows: string[][];
  cells: Cell[];
}

/** A fitted table: its rows, which line of the old table each was (none for a new line), and where
 * the caret stands after the edit. */
interface Fitted {
  rows: string[][];
  origin: (number | null)[];
  caret: { row: number; col: number };
}

/** What `gridEdits` makes of the edits. */
export interface GridEdits {
  /** The edits as they are written, in offsets of the text. */
  edits: TextChange[];
  /** Those of them that are changes of a table's lines, which hold no markers. */
  fitted: TextChange[];
  /** Those of them that are edits of the text beside a table, for the writer of any text. */
  outside: TextChange[];
  /** Whether an edit is in a grid table: with Track Changes on, the table is replaced whole. */
  inside: boolean;
  /** The tables in or beside the edits, which the file written must hold as grid tables. */
  tables: GridKept[];
}

const TOP = /^\+(?::?-+:?\+)+$/;
const BOTTOM = /^\+(?::?[-=]+:?\+)+$/;
const LINE = /^[+|].*[+|]$/;
const BLANK = /^[ \t]*$/;
// A line of closers alone, which a mark around a table closes on, right under it (format §9.7).
const CLOSERS = /^(?:<!--\/[a-z0-9]+-->)+\r?$/;

// Pandoc counts columns as a terminal does, a character at a time: an East Asian wide character
// and an emoji drawn as one (Unicode's emoji presentation: 🚀, ✅, ⭐) are two, a combining mark,
// a joiner and the emoji selector none, and any other character one.
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18DFF}\u{1AFF0}-\u{1B2FF}\u{1F200}-\u{1F2FF}\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u;
const NO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** A line as columns: a wide character is followed by an empty entry, and a character with no width
 * goes with the one before it. */
function columnsOf(line: string): string[] {
  const out: string[] = [];
  for (const char of line) {
    if (NO_WIDTH.test(char) && out.length > 0) {
      let last = out.length - 1;
      while (last > 0 && out[last] === '') last--;
      out[last] += char;
    } else {
      out.push(char);
      if (WIDE.test(char)) out.push('');
    }
  }
  return out;
}

/** The column at an offset of a row's text. */
function colAt(row: readonly string[], index: number): number {
  let col = 0;
  for (let at = 0; col < row.length && at < index; col++) at += row[col]!.length;
  while (col < row.length && row[col] === '') col++;
  return col;
}

/** The offset in a row's text of a column. */
const indexAt = (row: readonly string[], col: number) => row.slice(0, col).join('').length;

const isRule = (char: string | undefined) => char === '-' || char === '=' || char === ':';
const isBar = (char: string | undefined) => char === '|' || char === '+';

/**
 * The cells of a grid, found as pandoc finds them: from a plus, right along the rule to a plus, down
 * the bars to a plus, left along the rule and up the bars to the start, for every corner in turn.
 * Undefined where the lines close no cell somewhere, or leave a part of the grid in no cell.
 */
function trace(rows: readonly (readonly string[])[]): Cell[] | undefined {
  const bottom = rows.length - 1;
  const right = (rows[0]?.length ?? 0) - 1;
  if (bottom < 2 || right < 2 || rows.some((row) => row.length !== right + 1)) return undefined;
  const at = (row: number, col: number) => rows[row]![col];
  const up = (top: number, left: number, low: number) => {
    for (let row = low - 1; row > top; row--) if (!isBar(at(row, left))) return false;
    return true;
  };
  const leftward = (top: number, left: number, low: number, end: number) => {
    for (let col = end - 1; col > left; col--) {
      if (at(low, col) !== '+' && !isRule(at(low, col))) return false;
    }
    return at(low, left) === '+' && up(top, left, low);
  };
  const down = (top: number, left: number, end: number) => {
    for (let row = top + 1; row <= bottom; row++) {
      if (at(row, end) === '+') {
        if (leftward(top, left, row, end)) return row;
      } else if (at(row, end) !== '|') return undefined;
    }
    return undefined;
  };
  const cellAt = (top: number, left: number): Cell | undefined => {
    if (at(top, left) !== '+') return undefined;
    for (let col = left + 1; col <= right; col++) {
      if (at(top, col) === '+') {
        const low = down(top, left, col);
        if (low !== undefined) return { top, left, bottom: low, right: col };
      } else if (!isRule(at(top, col))) return undefined;
    }
    return undefined;
  };
  const done = new Array<number>(right).fill(-1);
  const cells: Cell[] = [];
  const corners: [number, number][] = [[0, 0]];
  while (corners.length > 0) {
    const [top, left] = corners.shift()!;
    if (top === bottom || left === right || top <= done[left]!) continue;
    const cell = cellAt(top, left);
    if (!cell) continue;
    for (let col = left; col < cell.right; col++) {
      if (done[col] !== top - 1) return undefined;
      done[col] = cell.bottom - 1;
    }
    // Two rules with no line between them: a row with no line is not written, and not read.
    if (cell.bottom === top + 1) return undefined;
    cells.push(cell);
    corners.push([top, cell.right], [cell.bottom, left]);
    corners.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  return done.every((row) => row === bottom - 1) ? cells : undefined;
}

/** The cells of lines that are a grid table: a rule first and last, every line as long as the
 * first, and every part of it in a cell. */
function cellsOf(lines: readonly string[], rows: readonly string[][]): Cell[] | undefined {
  if (lines.length < 3 || !TOP.test(lines[0]!) || !BOTTOM.test(lines.at(-1)!)) return undefined;
  if (lines.some((line) => !LINE.test(line) || line.includes('\t'))) return undefined;
  return trace(rows);
}

/** Whether the line at `from` is under the text of a list item whose content starts `indent` past
 * `quote` (the quote markers its lines start with): the first line above it indented less is that
 * item's line, a bullet or a number with its text at that column. */
function inItemAt(text: string, from: number, quote: string, indent: number): boolean {
  for (let at = from; at > 0;) {
    const above = lineStart(text, at - 1);
    at = above;
    let line = text.slice(above, lineEnd(text, above)).replace(/\r$/, '');
    if (line.startsWith(quote)) line = line.slice(quote.length);
    else if (line.startsWith(quote.trimEnd())) line = line.slice(quote.trimEnd().length);
    else return false;
    if (line.trim() === '' || /^ */.exec(line)![0].length >= indent) continue;
    const item = /^( *)([-+*]|\d{1,9}[.)])( {1,4})\S/.exec(line);
    return item !== null && item[1]!.length + item[2]!.length + item[3]!.length === indent;
  }
  return false;
}

/**
 * The grid table that the line at `at` is a line of: the lines between two blank lines, or the ends
 * of the text, that are a grid table whole (the line under it may be a line of closers alone, where
 * a mark around the table ends). In a list item or a quote, every line of it, and the blank lines
 * around it, have the container's prefix: the item's content indent (checked against the item's
 * line above), the quote's `> `, or both. Its lines are then the text after the prefix, and its
 * line break is a line break and the prefix, so that every offset and join below is the table's
 * own. One under a line of text or with a marker on a line of it is not read: an edit in it is
 * written as before.
 */
function gridAt(text: string, at: number): Grid | undefined {
  const lineAt = (from: number) => text.slice(from, lineEnd(text, from));
  let from = lineStart(text, Math.min(at, text.length));
  const prefix = /^[ >]*/.exec(lineAt(from))![0];
  const own = (line: string) => (line.startsWith(prefix) ? line.slice(prefix.length) : undefined);
  const blank = (line: string) =>
    BLANK.test(line.replace(/\r$/, '')) || line.replace(/\r$/, '').trimEnd() === prefix.trimEnd();
  if (!LINE.test(own(lineAt(from)) ?? '')) return undefined;
  while (from > 0) {
    const above = lineStart(text, from - 1);
    const line = lineAt(above);
    if (blank(line)) break;
    if (!LINE.test(own(line) ?? '')) return undefined;
    from = above;
  }
  // The quote markers, each with the one space it may have, and the indent of a list item after them.
  const quote = /^(?:.*>)? ?/.exec(prefix)![0].replace(/^ $/, '');
  const indent = prefix.length - quote.length;
  if (indent > 0 && !inItemAt(text, from, quote, indent)) return undefined;
  const lines: Grid['lines'] = [];
  let to = from;
  for (let start = from; ;) {
    const line = lineAt(start);
    const body = own(line);
    const rest = line.startsWith(prefix.trimEnd()) ? line.slice(prefix.trimEnd().length) : '';
    const closers = CLOSERS.test(body ?? '') || CLOSERS.test(rest) || CLOSERS.test(line);
    if (start > from && (blank(line) || closers)) break;
    if (body === undefined || !LINE.test(body)) return undefined;
    lines.push({ from: start + prefix.length, text: body });
    to = start + line.length;
    const next = text.indexOf('\n', to);
    if (next < 0) break;
    start = next + 1;
  }
  const rows = lines.map((line) => columnsOf(line.text));
  const cells = cellsOf(
    lines.map((line) => line.text),
    rows,
  );
  if (!cells) return undefined;
  const firstEnd = lines[0]!.from + lines[0]!.text.length;
  const eol = (text[firstEnd] === '\r' ? '\r\n' : '\n') + prefix;
  return { from: from + prefix.length, to, eol, lines, rows, cells, prefix };
}

/** The range of the grid table that the line at `at` is a line of, if it is one: what the file
 * written is checked by, and the tests. */
export function gridTableAt(text: string, at: number): Range | undefined {
  const grid = gridAt(text, at);
  return grid && { from: grid.from, to: grid.to };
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

const isSpace = (char: string | undefined) =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r';
const breaksIn = (text: string) => (text.match(/\n/g) ?? []).length;

/** A table that an edit must leave a grid table: where it starts, and its text after the edit. */
export interface GridKept {
  from: number;
  text: string;
}

const keptOf = (grid: Grid): GridKept => ({
  from: grid.from,
  text: grid.lines.map((line) => line.text).join(grid.eol),
});

/** `count` line breaks written beside a table in a list item or a quote: each followed by the
 * container's markers alone, a blank line of it, and the last by the whole prefix where text or the
 * table's own line comes after it (`text`). At the top level, line breaks alone. */
function lines(eol: string, prefix: string, count: number, text: boolean): string {
  let out = '';
  for (let i = 0; i < count; i++) {
    out += eol + (i === count - 1 && text ? prefix : prefix.trimEnd());
  }
  return out;
}

/**
 * An edit beside a table, with the blank line that keeps the table apart from the text around it:
 * text typed at its end, or put where the blank line under it was, starts after a blank line, and
 * text above it ends with one. The blank line is no part of the edit: its line breaks are not
 * deleted (a deletion of them alone changes nothing), and an edit that starts at the table's end is
 * made after the blank line where that reads the same, so that its markers stand away from the table.
 */
function apart(text: string, edit: TextChange): { edit: TextChange; tables: GridKept[] } {
  let { from, to, insert } = edit;
  const eol = /\r\n/.test(text.slice(Math.max(0, from - 400), to + 400)) ? '\r\n' : '\n';
  const tables: GridKept[] = [];
  // The table that ends right in front of the edit, with nothing but white space between.
  let end = from;
  while (end > 0 && gap(text, end - 1)) end--;
  const above = end > 0 ? gridAt(text, end) : undefined;
  if (above && above.to === end) {
    tables.push(keptOf(above));
    // In a list item or a quote, the lines written take the container's prefix: a blank line its
    // markers alone (`blankOf`), a line of text all of it.
    const prefix = above.prefix;
    const space = prefix.includes('>') ? '[ \\t>]*' : '[ \\t]*';
    let have = breaksIn(text.slice(end, from));
    const lead = /^\s*/.exec(insert)![0];
    have += breaksIn(lead);
    if (lead.length === insert.length) {
      let next = to;
      while (next < text.length && gap(text, next)) next++;
      have = next === text.length ? 2 : have + breaksIn(text.slice(to, next));
    }
    // The line breaks that the edit would delete there stay; the rest are written.
    let breaks = 0;
    for (; have < 2; have++) {
      const kept = new RegExp(`^${space}\\r?\\n`).exec(text.slice(from, to));
      if (kept) from += kept[0].length;
      else breaks++;
    }
    const added = lines(eol, prefix, breaks, /^[^\s]/.test(insert));
    const empty = new RegExp(`^${space}\\r?\\n`).exec(text.slice(to));
    if (prefix && breaks === 1 && from === to && from > end && empty) {
      // As below, on the blank line of a list item or a quote: the text takes the prefix.
      from = to = to + empty[0].length;
      insert = prefix + insert + eol;
    } else if (breaks > 0 && from === to && from > end && text.startsWith(added, to)) {
      // Text typed on the empty line under the table: typed after the line break that follows it,
      // with that line break after it, which reads the same and keeps its markers off that line.
      from = to = to + added.length;
      insert += added;
    } else insert = added + insert;
    const blank = new RegExp(`^(?:${space}\\r?\\n){2}`).exec(text.slice(end, end + 64))?.[0];
    if (from === end && blank) {
      const size = blank.length;
      const rest = text.slice(to, to + size);
      if (
        end + insert.length <= to &&
        text.startsWith(blank, to) &&
        insert.length < size &&
        blank.startsWith(insert)
      ) {
        // A deletion from the table's end: of the same text after the blank line, with the
        // blank line after it.
        to += size - insert.length;
        from = end + size;
        insert = '';
      } else if (to >= end + size && insert.startsWith(blank)) {
        from = end + size;
        insert = insert.slice(size);
      } else if (to >= end + size && insert === '') {
        from = end + size;
      } else if (to === end && insert.startsWith(blank) && rest.length === size) {
        // Text typed at the table's end: typed after the blank line, with a blank line after it.
        from = to = end + size;
        insert = insert.slice(size) + blank;
      }
    }
  }
  // The table that starts right after it.
  let start = to;
  while (start < text.length && gap(text, start)) start++;
  const below = start < text.length ? gridAt(text, start) : undefined;
  if (below && below.from === start) {
    tables.push(keptOf(below));
    const prefix = below.prefix;
    const space = prefix.includes('>') ? '[ \\t>]*' : '[ \\t]*';
    let have = breaksIn(text.slice(to, start));
    const trail = /\s*$/.exec(insert)![0];
    have += breaksIn(trail);
    if (trail.length === insert.length) {
      let last = from;
      while (last > 0 && gap(text, last - 1)) last--;
      have = last === 0 ? 2 : have + breaksIn(text.slice(last, from));
    }
    let breaks = 0;
    for (; have < 2; have++) {
      const kept = new RegExp(`\\r?\\n${space}$`).exec(text.slice(from, to));
      if (kept) to -= kept[0].length;
      else breaks++;
    }
    // The last line break written is followed by the table's first line, which takes the prefix.
    const added = lines(eol, prefix, breaks, true);
    const line = lineStart(text, from);
    const onBlank = new RegExp(`^${space}$`).test(text.slice(line, from));
    if (prefix && breaks === 1 && from === to && to < start && onBlank && line > 0) {
      // On the blank line of a list item or a quote above the table: as below, with the prefix.
      const before = text[line - 2] === '\r' ? 2 : 1;
      from = to = line - before;
      insert = eol + prefix + insert;
    } else if (breaks > 0 && from === to && to < start && text.endsWith(added, from)) {
      // On the empty line above the table: typed before the line break in front of it.
      from = to = from - added.length;
      insert = added + insert;
    } else insert += added;
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blank = new RegExp(`\\r?\\n${space}\\r?\\n${escaped}$`).exec(
      text.slice(Math.max(0, start - 64), start),
    )?.[0];
    if (to === start && blank) {
      const size = blank.length;
      if (
        from + insert.length <= start &&
        text.endsWith(blank, from) &&
        insert.length < size &&
        blank.endsWith(insert)
      ) {
        from -= size - insert.length;
        to = start - size;
        insert = '';
      } else if (from <= start - size && insert.endsWith(blank)) {
        to = start - size;
        insert = insert.slice(0, insert.length - size);
      } else if (from <= start - size && insert === '') {
        to = start - size;
      } else if (from === start && insert.endsWith(blank) && start >= size) {
        from = to = start - size;
        insert = blank + insert.slice(0, insert.length - size);
      }
    }
  }
  if (from === edit.from && to === edit.to && insert === edit.insert) return { edit, tables };
  // Nothing left of it: the edit's own text where it is, which moves the caret and no character.
  if (from === to && insert === '') {
    return { edit: { ...edit, insert: text.slice(edit.from, edit.to) }, tables };
  }
  return { edit: { from, to, insert }, tables };
}

/** What an edit is written as: the changes of tables' lines, the edits of the text beside them,
 * whether any of it is in a table, and the tables it must keep. */
interface Made {
  edits: TextChange[];
  fitted: TextChange[];
  outside: TextChange[];
  inside: boolean;
  tables: GridKept[];
}

const inOrder = (edits: readonly TextChange[]) =>
  edits.toSorted((a, b) => a.from - b.from || a.to - b.to);

/** Whether `edit` changes the text of one line only, and leaves every bar and corner of it where it
 * was: the cells of the line keep their places, whatever went in them. */
function barsKept(text: string, edit: TextChange): boolean {
  if (/[\r\n]/.test(text.slice(edit.from, edit.to) + edit.insert)) return false;
  const start = lineStart(text, edit.from);
  const end = lineEnd(text, edit.to);
  const bars = (line: string) =>
    columnsOf(line)
      .map((char, col) => (char === '|' || char === '+' ? col : -1))
      .filter((col) => col >= 0)
      .join();
  const line = text.slice(start, end);
  const made = text.slice(start, edit.from) + edit.insert + text.slice(edit.to, end);
  return columnsOf(made).length === columnsOf(line).length && bars(made) === bars(line);
}

/** What one edit is written as. */
function gridEdit(text: string, edit: TextChange): Made {
  const first = gridAt(text, edit.from);
  const last = edit.to === edit.from ? first : gridAt(text, edit.to);
  const within = (grid: Grid | undefined, at: number) =>
    grid !== undefined && grid.from < at && at < grid.to;
  const fit = (grid: Grid): Made => {
    const made = checked(grid, fitted(grid, edit));
    const edits = changesOrSame(text, grid, edit, made);
    return {
      edits,
      fitted: edits,
      outside: [],
      inside: true,
      tables: [{ from: grid.from, text: made.rows.map((row) => row.join('')).join(grid.eol) }],
    };
  };
  if (first && edit.from === edit.to && within(first, edit.from)) return fit(first);
  const whole = (grid: Grid | undefined) =>
    grid === undefined || (edit.from <= grid.from && grid.to <= edit.to);
  const same = first !== undefined && last !== undefined && first.from === last.from;
  const atEdge = (at: number) =>
    at === 0 ||
    at === text.length ||
    text[at - 1] === '\n' ||
    /^\r?\n/.test(text.slice(at, at + 2));
  if (edit.from < edit.to && same && !whole(first)) {
    // Whole lines taken, or text in one line that leaves its bars where they were: written as it is.
    // Other edits are fitted, even where what is left would read as some other grid.
    if ((atEdge(edit.from) && atEdge(edit.to)) || barsKept(text, edit)) {
      const plain = text.slice(first.from, edit.from) + edit.insert + text.slice(edit.to, first.to);
      const lines = plain.split(/\r?\n/);
      if (cellsOf(lines, lines.map(columnsOf))) {
        return {
          edits: [edit],
          fitted: [edit],
          outside: [],
          inside: true,
          tables: [{ from: first.from, text: plain }],
        };
      }
    }
    return fit(first);
  }
  // A part of a table with text outside it, or parts of two tables.
  const head = within(first, edit.from) && !whole(first) ? first : undefined;
  const tail = within(last, edit.to) && !whole(last) ? last : undefined;
  if (head || tail) return across(text, edit, head, tail);
  const beside = apart(text, edit);
  return {
    edits: [beside.edit],
    fitted: [],
    outside: [beside.edit],
    inside: false,
    tables: beside.tables,
  };
}

/**
 * An edit that takes a part of a table with text outside it, or parts of two tables: the text of
 * the cells it covers goes and the grid stays, as for a selection across cells, and the rest is an
 * edit of the text beside the table, which keeps its blank line. What is typed over it goes where
 * the selection began: into the cell there, or into the text.
 */
function across(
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
function several(text: string, grid: Grid, edits: readonly TextChange[]): Made {
  let table = text.slice(grid.from, grid.to);
  const rest = edits
    .map((edit) => ({ from: edit.from - grid.from, to: edit.to - grid.from, insert: edit.insert }))
    .sort((a, b) => b.from - a.from || b.to - a.to);
  rest.forEach((edit, i) => {
    const changes = gridEdit(table, edit).edits;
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

/** Whether the edits change no character: what `gridEdits` writes to move the caret alone. */
export function changesNothing(text: string, edits: readonly TextChange[]): boolean {
  return edits.every((edit) => text.slice(edit.from, edit.to) === edit.insert);
}

/**
 * The edits as a file with grid tables holds them (format §9.7), in a file of the pandoc dialect:
 * an edit in a table is fitted to its grid, and one beside a table keeps the blank line between
 * them. Undefined where no edit is in or beside a grid table, which is every edit of a `.md` file.
 * Offsets are the text's, as `cellEdits` has them.
 *
 * @throws EditError (`not-supported`) for text typed in a rule of the grid.
 */
export function gridEdits(text: string, edits: readonly TextChange[]): GridEdits | undefined {
  if (!isPandoc() || !text.includes('+-')) return undefined;
  if (edits.some((edit) => edit.from < 0 || edit.to < edit.from || edit.to > text.length)) {
    return undefined;
  }
  // Edits in the text of one table are fitted together, and every other edit alone.
  const groups = new Map<number, { grid: Grid; edits: TextChange[] }>();
  const alone: TextChange[] = [];
  for (const edit of edits) {
    const grid = edits.length > 1 ? gridAt(text, edit.from) : undefined;
    if (grid && grid.from < edit.from && edit.to < grid.to) {
      const group = groups.get(grid.from) ?? { grid, edits: [] };
      group.edits.push(edit);
      groups.set(grid.from, group);
    } else alone.push(edit);
  }
  const made = alone.map((edit) => gridEdit(text, edit));
  for (const { grid, edits: group } of groups.values()) {
    made.push(group.length === 1 ? gridEdit(text, group[0]!) : several(text, grid, group));
  }
  // A table beside one edit and fitted by another stands as it is fitted.
  const kept = new Map<number, GridKept>();
  for (const each of made.toSorted((a, b) => Number(a.inside) - Number(b.inside))) {
    for (const table of each.tables) kept.set(table.from, table);
  }
  const tables = [...kept.values()];
  if (tables.length === 0) return undefined;
  // Two edits that each took a table in, fitted to the table as it was, would not make one table.
  const fittedIn = made.flatMap((each) => (each.inside ? each.tables.map((t) => t.from) : []));
  if (new Set(fittedIn).size < fittedIn.length) throw new EditError(GRID_BREAK, 'not-supported');
  return {
    edits: inOrder(made.flatMap((each) => each.edits)),
    fitted: inOrder(made.flatMap((each) => each.fitted)),
    outside: inOrder(made.flatMap((each) => each.outside)),
    inside: made.some((each) => each.inside),
    tables,
  };
}

// The blank line between a table's last rule and a line of closers alone under it.
const UNDER = /(^|\n)(\+[-=:+]*\+\r?\n)[ \t]*\r?\n(?=(?:<!--\/[a-z0-9]+-->)+(?:\r?\n|$))/g;

/** In a list item or a quote: a replacement's closer on the line under the last rule, with the
 * container's prefix, and the blank line that was under the table after it, in the change or in
 * the text after it. */
const UNDER_IN = /\n[ \t>]*\+[-=:+]*\+(\r?\n)([ \t>]+)<!--\/([a-z0-9]+)-->(?=\r?\n|$)/g;

/** A replacement of a whole quote (a table's in it is written so, §9.7) that ends the quote: its
 * closer after the blank line under the quote's last line. */
const UNDER_QUOTE =
  /(\n([ \t]*>[ >\t]*)[^\r\n]*)(\r?\n)[ \t]*\r?\n((?:<!--\/[a-z0-9]+-->)+)(?=\r?\n|$)/g;
const BLANK_AFTER = /^\r?\n([ \t>]*)(?=\r?\n)/;

/**
 * A tracked replacement of a grid table, closed right under the table: alone on the line in place
 * of the blank line there, as after a closing fence (format §9.7). After the blank line, the line
 * the closer stood on would be left blank by every decision, one more under the table each time.
 * In a list item or a quote the closer has the container's prefix, and the replacement's old text
 * takes the blank line in, so that rejecting it gives that line back.
 */
export function closedUnder<T extends { changes: TextChange[] }>(done: T, text: string): T {
  const changes = done.changes.map((change) => ({
    ...change,
    insert: change.insert.replace(UNDER, '$1$2'),
  }));
  /** The old text of `id`'s replacement takes `add` in at its end, in whichever change has it. */
  const lengthen = (id: string, add: string): boolean => {
    for (const change of changes) {
      const opener = change.insert.indexOf(`<!--sub ${id} `);
      const end = opener < 0 ? -1 : change.insert.indexOf('-->', opener);
      if (end < 0) continue;
      change.insert = change.insert.slice(0, end) + add + change.insert.slice(end);
      return true;
    }
    return false;
  };
  /** Whether the old text of `id`'s replacement ends with a line break, which it then loses unless
   * `dry`. */
  const shorten = (id: string, dry: boolean): boolean => {
    for (const change of changes) {
      const opener = change.insert.indexOf(`<!--sub ${id} `);
      const end = opener < 0 ? -1 : change.insert.indexOf('-->', opener);
      if (end < 0) continue;
      if (!change.insert.slice(0, end).endsWith('\\n')) return false;
      if (dry) return true;
      change.insert = change.insert.slice(0, end - 2) + change.insert.slice(end);
      return true;
    }
    return false;
  };
  const shortened: string[] = [];
  for (const change of changes) {
    // In a quote the closer stands on the quote's last line, or on a line of the quote of its own
    // under it, and the blank line that ends the quote stays: right under the quote, pandoc would
    // take it and the text after it into the quote, and after the blank line, its line would be
    // left as one more blank line at each decision. A blank line of the quote that is left is one,
    // and it takes the closer the next time.
    change.insert = change.insert.replace(
      UNDER_QUOTE,
      (
        found: string,
        last: string,
        lead: string,
        eol: string,
        closers: string,
        offset: number,
        whole: string,
      ) => {
        // The replacement's old text ends with the quote's line break, which the closer's own line
        // now stands for: it goes, so that rejecting gives the file back.
        const ids = [...closers.matchAll(/<!--\/([a-z0-9]+)-->/g)].map((match) => match[1]!);
        if (ids.length !== 1) return found;
        // At the end of the file the old text has no line break to lose, and nothing follows.
        const ends =
          offset + found.length === whole.length &&
          /^\s*(?:<!-- redlines[\s\S]*)?$/.test(text.slice(change.to));
        if (ends && !shorten(ids[0]!, true)) return `${last}${eol}${lead.trimEnd()}${closers}`;
        if (!shorten(ids[0]!, true)) return found;
        shortened.push(ids[0]!);
        return last.slice(1).trim() === lead.trim()
          ? `${last}${closers}${eol}`
          : `${last}${eol}${lead.trimEnd()}${closers}${eol}`;
      },
    );
    for (const id of shortened.splice(0)) shorten(id, false);
    const ids = [...change.insert.matchAll(UNDER_IN)].map(
      (match) => [match[3]!, match[1]!, match[2]!] as const,
    );
    for (const [id, eol, prefix] of ids) {
      const closer = `<!--/${id}-->`;
      const after = () => change.insert.indexOf(closer) + closer.length;
      const inside = after() < change.insert.length;
      const rest = inside ? change.insert.slice(after()) : text.slice(change.to);
      const blank = BLANK_AFTER.exec(rest);
      // An empty line that ends the item stays, as it does under a comment's closer (`closed`).
      // An empty line under a quote always ends it.
      if (blank?.[1] === '' && (prefix.includes('>') || containerEnds(rest, 0, prefix))) continue;
      if (!blank || !lengthen(id, encodePayload(eol + blank[1]!, eol === '\r\n' ? '\r\n' : '\n')))
        continue;
      if (!inside) change.to += blank[0].length;
      else change.insert = change.insert.slice(0, after()) + rest.slice(blank[0].length);
    }
    // A closer alone right above a line of closers alone (another person's mark around the table,
    // #2278) joins that line, the line break between them taken into the old text: deciding the
    // replacement then leaves no line of its own behind.
    const own = /\n<!--\/([a-z0-9]+)-->$/.exec(change.insert);
    const below = /^(\r?\n)(?:<!--\/[a-z0-9]+-->)+(?:\r?\n|$)/.exec(text.slice(change.to));
    if (own && below && change.insert.includes(`<!--sub ${own[1]} `)) {
      const eol = below[1]!;
      if (lengthen(own[1]!, encodePayload(eol, eol === '\r\n' ? '\r\n' : '\n'))) {
        change.to += eol.length;
      }
    }
  }
  return { ...done, changes };
}

/**
 * Whether each of the tables that `gridEdits` named stands as a grid table in `after`, the file
 * that the edit made of `before`: its lines whole, with no marker on one, a blank line above it,
 * and a blank line or a line of closers alone below it. A write that puts a marker on a table's
 * line fails this.
 */
export function gridsStand(before: string, after: string, tables: readonly GridKept[]): boolean {
  // What the write changed lies between the text the two files start with and the text they end
  // with: a table has moved back by no more than was taken there, and on by no more than was put.
  let head = 0;
  const most = Math.min(before.length, after.length);
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  const taken = before.length - head - tail;
  const put = after.length - head - tail;
  return tables.every(({ from, text }) => {
    const low = Math.max(0, from - taken);
    const high = from + put;
    for (let at = after.indexOf(text, low); at >= 0 && at <= high;) {
      const grid = gridAt(after, at);
      if (grid && grid.from === at && grid.to === at + text.length) return true;
      at = after.indexOf(text, at + 1);
    }
    return false;
  });
}

/** The text of one line of a cell that a range covers, and the whole of that line of the cell. */
export interface GridPiece extends Range {
  line: Range;
}

/**
 * The text of the cells that `range` covers, one piece for each line of each cell, without the
 * spaces around it: where a format change in a grid table is made, cell by cell (format §9.7).
 * Undefined where the range is not inside one grid table of a pandoc file.
 */
export function gridPieces(text: string, range: Range): GridPiece[] | undefined {
  if (!isPandoc() || !text.includes('+-')) return undefined;
  const grid = gridAt(text, range.from);
  if (!grid || range.from <= grid.from || range.to >= grid.to) return undefined;
  const pieces: GridPiece[] = [];
  grid.lines.forEach((line, row) => {
    if (line.from + line.text.length < range.from || line.from > range.to) return;
    const cells = grid.cells
      .filter((cell) => cell.top < row && row < cell.bottom)
      .sort((a, b) => a.left - b.left);
    for (const cell of cells) {
      const start = line.from + indexAt(grid.rows[row]!, cell.left + 1);
      const end = line.from + indexAt(grid.rows[row]!, cell.right);
      let from = Math.max(start, range.from);
      let to = Math.min(end, range.to);
      while (from < to && isSpace(text[from])) from++;
      while (to > from && isSpace(text[to - 1])) to--;
      if (from < to) pieces.push({ from, to, line: { from: start, to: end } });
    }
  });
  return pieces;
}

/**
 * Where a format change of `range` is made in and beside a grid table (format §9.7): the text of the
 * cells it covers, one piece for each line of each cell, and the part of it outside the table, as
 * text, where one end is in the table and the other in the text beside it. Undefined where no end is
 * in a grid table, or the ends are in two.
 */
export function gridParts(
  text: string,
  range: Range,
): { pieces: GridPiece[]; outside: Range[] } | undefined {
  const pieces = gridPieces(text, range);
  if (pieces) return { pieces, outside: [] };
  if (!isPandoc() || !text.includes('+-')) return undefined;
  const first = gridAt(text, range.from);
  const last = gridAt(text, range.to);
  if (first && last) return undefined;
  if (first) {
    if (range.from >= first.to) return undefined;
    const inner = gridPieces(text, {
      from: Math.max(range.from, first.from + 1),
      to: first.to - 1,
    });
    let from = first.to;
    while (from < range.to && isSpace(text[from])) from++;
    return inner && { pieces: inner, outside: from < range.to ? [{ from, to: range.to }] : [] };
  }
  if (!last || range.to <= last.from) return undefined;
  const inner = gridPieces(text, { from: last.from + 1, to: Math.min(range.to, last.to - 1) });
  let to = last.from;
  while (to > range.from && isSpace(text[to - 1])) to--;
  return inner && { pieces: inner, outside: range.from < to ? [{ from: range.from, to }] : [] };
}

/** A range of a comment or a highlight with its ends out of grid tables. */
export interface GridRange {
  /** The range to place with the usual rules. */
  inner: Range;
  /** Where both ends are in tables: the tables whole, with no other placing to do. */
  whole?: AroundInclude;
  /** The placed range, with the ends that were in a table taken out of it. */
  apply(placed: AroundInclude): AroundInclude;
  /** The tables at its ends, which the file written must hold as grid tables. */
  tables: GridKept[];
}

/** Where a mark's opener stands above a table: at its first line, after the container's prefix,
 * on a line of its own with a blank line under it, which in a list item or a quote take the
 * container's prefix too (`lead`). */
function opened(grid: Grid): { at: number; lead?: string } {
  if (!grid.prefix) return { at: grid.from };
  const eol = grid.eol.slice(0, -grid.prefix.length);
  return { at: grid.from, lead: `${grid.prefix.trimEnd()}${eol}${grid.prefix}` };
}

/** Whether the container of a table with `prefix` has ended at the empty line at `at`: a quote
 * always has, and a list item unless the next line with text is indented as the item's text, or is
 * an item of a list. */
function containerEnds(text: string, at: number, prefix: string): boolean {
  if (prefix.includes('>')) return true;
  // Line by line on the `\n`: `lineEnd` stops at a CRLF's `\r`, and a step past it lands on the `\n`.
  for (let line = text.indexOf('\n', at) + 1; line > 0 && line < text.length;) {
    const next = text.indexOf('\n', line);
    const content = text.slice(line, next < 0 ? text.length : next).replace(/\r$/, '');
    line = next + 1;
    if (content.trim() === '') continue;
    if (/^ */.exec(content)![0].length >= prefix.length) return false;
    return !/^ *(?:[-+*]|\d{1,9}[.)])(?: |$)/.test(content);
  }
  return true;
}

/**
 * Where a mark's closer stands under a table: alone on the blank line under it, in place of that
 * line, as after a closing fence (§9.7). In a list item or a quote it stands after the part of the
 * container's prefix that the line has, with what the line lacks of it (`indent`): a quote's `>`,
 * whose one space may be left out, and a list item's indent, which may not. The line may hold the
 * closers of marks that end there already: this one goes in front of them. With no line under the
 * table, or one with text on it, the mark is refused.
 */
function closed(text: string, grid: Grid): { at: number; indent?: string; lead?: string } {
  const below = text.indexOf('\n', grid.to);
  if (below < 0) throw new EditError(GRID_MARK, 'no-legal-placement');
  const at = below + 1;
  if (!grid.prefix) return { at };
  const blank = text.slice(at, lineEnd(text, at)).replace(/\r$/, '');
  const needed = grid.prefix.endsWith('> ') ? grid.prefix.slice(0, -1) : grid.prefix;
  // An empty line under the table that ends its container (a quote, whose lines need its `>`, or a
  // list item followed by text that isn't the item's): that line stays, so the container ends
  // where it did, and the closer stands on a line of its own above it, in the container, with its
  // prefix. At the first column, under the container's last line, pandoc would take it and the
  // text after it into the container as lazy lines; on the empty line, with the prefix, it would
  // join the two. Gone, it leaves a blank line of the container there, which reads the same.
  if (blank === '' && containerEnds(text, at, grid.prefix)) return { at: grid.to, lead: needed };
  let kept = 0;
  while (kept < blank.length && blank[kept] === grid.prefix[kept]) kept++;
  if (kept < blank.length && !CLOSERS.test(blank.slice(kept))) {
    throw new EditError(GRID_MARK, 'no-legal-placement');
  }
  return kept < needed.length ? { at: at + kept, indent: needed.slice(kept) } : { at: at + kept };
}

/** Whether the character at `at` is white space, or a quote's `>` in the prefix of its line: what
 * lies between a table and the text beside it, in a quote as at the top. */
function gap(text: string, at: number): boolean {
  const char = text[at];
  if (isSpace(char)) return true;
  return char === '>' && /^[ >]*$/.test(text.slice(lineStart(text, at), at));
}

/** The opener of a mark that the usual rules put at the start of a table: it stands as an end in
 * the table does, and the table is one the mark must leave whole (`tables`). */
function edgeOpened(text: string, at: number, tables: GridKept[]) {
  const grid = gridAt(text, at);
  if (grid?.from !== at) return undefined;
  if (!tables.some((table) => table.from === grid.from)) tables.push(keptOf(grid));
  return opened(grid);
}

/** The closer of a mark that the usual rules put at the end of a table, as `edgeOpened`. */
function edgeClosed(text: string, at: number, tables: GridKept[]) {
  const grid = at > 0 ? gridAt(text, at) : undefined;
  if (grid?.to !== at) return undefined;
  if (!tables.some((table) => table.from === grid.from)) tables.push(keptOf(grid));
  return closed(text, grid);
}

/**
 * A range with no end in a table, as the usual rules placed it: an end they put at a table's edge
 * (from a list item's marker after it, say, or a heading's text before it) would stand on the
 * table's line, and stands as an end in the table does instead.
 */
function atEdges(text: string, placed: AroundInclude, tables: GridKept[]): AroundInclude {
  const opener = placed.from === placed.to ? undefined : edgeOpened(text, placed.from, tables);
  const closer = placed.from === placed.to ? undefined : edgeClosed(text, placed.to, tables);
  if (!opener && !closer) return placed;
  const around: AroundInclude = { ...placed };
  if (opener) {
    around.from = opener.at;
    around.openerLine = true;
    around.openerBlank = opener.lead === undefined;
    if (opener.lead !== undefined) around.openerLead = opener.lead;
    else delete around.openerLead;
  }
  if (closer) {
    around.to = closer.at;
    around.closerLine = closer.lead !== undefined;
    if (closer.indent) around.closerIndent = closer.indent;
    if (closer.lead !== undefined) around.closerLead = closer.lead;
  }
  return around;
}

/**
 * A comment's or a highlight's range with an end in a grid table (format §9.7): no marker stands in
 * a cell, so the end goes out to the whole table. The opener stands alone on a line in front of the
 * table, with a blank line after it, as any mark that starts a block does (§3.3); the closer alone on
 * the line under the table, in place of the blank line there, as after a closing fence. So every
 * view reads the file as it was, and deleting the thread gives it back byte for byte. An end in the
 * white space at a table's edge is the table's. Undefined where no end is in a grid table, which is
 * every range of a `.md` file.
 *
 * @throws EditError where the table has no line under it (at the end of the text).
 */
export function aroundGrids(text: string, range: Range): GridRange | undefined {
  if (!isPandoc() || !text.includes('+-')) return undefined;
  const point = range.from === range.to;
  let first = gridAt(text, range.from);
  let last = point ? first : gridAt(text, range.to);
  if (!point && !first) {
    let at = range.from;
    while (at < range.to && gap(text, at)) at++;
    const grid = at < range.to ? gridAt(text, at) : undefined;
    if (grid?.from === at) first = grid;
  }
  if (!point && !last) {
    let at = range.to;
    while (at > range.from && gap(text, at - 1)) at--;
    const grid = at > range.from ? gridAt(text, at) : undefined;
    if (grid?.to === at) last = grid;
  }
  const head = first && (range.from < first.to || point) ? first : undefined;
  const tail = last && (range.to > last.from || point) ? last : undefined;
  const tables = [first, last].flatMap((grid, i, both) =>
    grid && both.indexOf(grid) === i && both.findIndex((g) => g?.from === grid.from) === i
      ? [keptOf(grid)]
      : [],
  );
  if (!head && !tail) {
    // An end at the edge of a table, or in the white space beside it, the rest outside it: the end
    // goes off the table's line, to the text past the white space.
    let back = range.from;
    while (back > 0 && gap(text, back - 1)) back--;
    const above = first ?? (back < range.from ? gridAt(text, back) : undefined);
    let on = range.to;
    while (on < text.length && gap(text, on)) on++;
    const under = last ?? (on > range.to ? gridAt(text, on) : undefined);
    const edges = [above, under].flatMap((grid) =>
      grid && !tables.some((t) => t.from === grid.from) ? [keptOf(grid)] : [],
    );
    let { from, to } = range;
    if (above && from >= above.to) while (from < text.length && gap(text, from)) from++;
    if (under && to <= under.from) while (to > 0 && gap(text, to - 1)) to--;
    if (point) to = from;
    else if (to < from) to = from;
    const kept = [...tables, ...edges];
    return { inner: { from, to }, apply: (placed) => atEdges(text, placed, kept), tables: kept };
  }
  const open = head && opened(head);
  const close = tail && closed(text, tail);
  const startAt = open?.at;
  const endAt = close?.at;
  const apply = (placed: AroundInclude): AroundInclude => {
    // The usual rules may put the other end at the table's edge, from a list item's marker or the
    // white space beside it: there it stands as an end in the table does.
    if (!open && !close) return atEdges(text, placed, tables);
    const opener = open ?? edgeOpened(text, placed.from, tables);
    const closer = close ?? edgeClosed(text, placed.to, tables);
    const from = opener?.at ?? placed.from;
    const around: AroundInclude = {
      ...placed,
      from,
      to: Math.max(from, closer?.at ?? placed.to),
      openerLine: opener !== undefined || placed.openerLine,
      openerBlank: opener ? opener.lead === undefined : placed.openerBlank === true,
      closerLine: closer ? closer.lead !== undefined : placed.closerLine,
    };
    if (opener?.lead !== undefined) around.openerLead = opener.lead;
    else if (opener) delete around.openerLead;
    if (closer?.indent) around.closerIndent = closer.indent;
    if (closer?.lead !== undefined) around.closerLead = closer.lead;
    return around;
  };
  if (startAt !== undefined && endAt !== undefined) {
    return {
      inner: range,
      whole: apply({ from: startAt, to: endAt, openerLine: false, closerLine: false }),
      apply,
      tables,
    };
  }
  // The other end is placed by the usual rules, as an end of a range outside the table.
  const inner = head
    ? { from: Math.min(range.to, head.to), to: range.to }
    : { from: range.from, to: Math.max(range.from, tail!.from) };
  return { inner, apply, tables };
}

/**
 * Where the caret stands after `edit`, an edit in a grid table of `before` that was written as
 * `gridEdits` fits it, in offsets of `after`, the text that holds the fitted table: in the cell,
 * after what was typed, though the lines above it are longer than they were. Undefined where the
 * edit was fitted to no grid table (in a `.md` file, always), or the fitted table is not in `after`.
 */
export function gridCaret(
  before: string,
  edit: TextChange,
  after: string,
  dialect: MarkdownDialect | undefined,
): number | undefined {
  if (dialect !== 'pandoc' || !before.includes('+-')) return undefined;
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
