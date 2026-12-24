// What the core reads of a grid table of pandoc (format §9.7), with or without the Quarto plugin's
// fitting (#2237): where a table is and what its cells are (`gridAt`, and `trace`, which follows
// the lines as pandoc does), and how an edit beside a table keeps the blank line between them
// (`apart`). The fitting of an edit in a table is `grid-fit.ts`, and `grid-table.ts` is what the
// rest of the format library calls.

import { lineEnd, lineStart } from './blocks.ts';
import type { Range, TextChange } from './types.ts';

/** The words for text typed in a rule of the grid: no cell is there to take it. */
export const GRID_RULE =
  "The rules of a grid table can't be typed in: the table would be misread. Type in a cell.";

/** The words for a comment or a highlight on a table that has no empty line above or below it. */
export const GRID_MARK =
  "A comment or a highlight can't be anchored in this grid table: its mark needs a line under the table.";

/** The words for an edit that no fit keeps a table: the last check, which nothing is known to reach. */
export const GRID_BREAK = "This edit would leave a grid table that is misread, so it isn't made.";

/** The words for a change in a grid table that is not written as a replacement of the table. */
export const GRID_TRACK = "A change in or beside a grid table can't be tracked here.";

/** A cell: the lines of its top and bottom rules, the columns of its left and right bars. */
export interface Cell {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** A grid table in a text. A row is a line as columns: one entry for each column of the screen. */
export interface Grid {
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
export const CLOSERS = /^(?:<!--\/[a-z0-9]+-->)+\r?$/;

// Pandoc counts columns as a terminal does, a character at a time: an East Asian wide character
// and an emoji drawn as one (Unicode's emoji presentation: 🚀, ✅, ⭐) are two, a combining mark,
// a joiner and the emoji selector none, and any other character one.
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18DFF}\u{1AFF0}-\u{1B2FF}\u{1F200}-\u{1F2FF}\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u;

const NO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** A line as columns: a wide character is followed by an empty entry, and a character with no width
 * goes with the one before it. */
export function columnsOf(line: string): string[] {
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
export function colAt(row: readonly string[], index: number): number {
  let col = 0;
  for (let at = 0; col < row.length && at < index; col++) at += row[col]!.length;
  while (col < row.length && row[col] === '') col++;
  return col;
}

/** The offset in a row's text of a column. */
export const indexAt = (row: readonly string[], col: number) => row.slice(0, col).join('').length;

export const isRule = (char: string | undefined) => char === '-' || char === '=' || char === ':';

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
export function cellsOf(lines: readonly string[], rows: readonly string[][]): Cell[] | undefined {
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
export function gridAt(text: string, at: number): Grid | undefined {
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

export const isSpace = (char: string | undefined) =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r';

export const breaksIn = (text: string) => (text.match(/\n/g) ?? []).length;

/** A table that an edit must leave a grid table: where it starts, and its text after the edit. */
export interface GridKept {
  from: number;
  text: string;
}

export const keptOf = (grid: Grid): GridKept => ({
  from: grid.from,
  text: grid.lines.map((line) => line.text).join(grid.eol),
});

/** `count` line breaks written beside a table in a list item or a quote: each followed by the
 * container's markers alone, a blank line of it, and the last by the whole prefix where text or the
 * table's own line comes after it (`text`). At the top level, line breaks alone. */
export function lines(eol: string, prefix: string, count: number, text: boolean): string {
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
export function apart(text: string, edit: TextChange): { edit: TextChange; tables: GridKept[] } {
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
export interface Made {
  edits: TextChange[];
  fitted: TextChange[];
  outside: TextChange[];
  inside: boolean;
  tables: GridKept[];
}

export const inOrder = (edits: readonly TextChange[]) =>
  edits.toSorted((a, b) => a.from - b.from || a.to - b.to);

/** Whether the edits change no character: what `gridEdits` writes to move the caret alone. */
export function changesNothing(text: string, edits: readonly TextChange[]): boolean {
  return edits.every((edit) => text.slice(edit.from, edit.to) === edit.insert);
}

/** Whether the character at `at` is white space, or a quote's `>` in the prefix of its line: what
 * lies between a table and the text beside it, in a quote as at the top. */
export function gap(text: string, at: number): boolean {
  const char = text[at];
  if (isSpace(char)) return true;
  return char === '>' && /^[ >]*$/.test(text.slice(lineStart(text, at), at));
}
