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
import {
  CLOSERS,
  GRID_BREAK,
  GRID_MARK,
  apart,
  changesNothing,
  cellsOf,
  columnsOf,
  gap,
  gridAt,
  indexAt,
  inOrder,
  isSpace,
  keptOf,
} from './grid-read.ts';
import type { Cell, Grid, GridEdits, GridKept, Made } from './grid-read.ts';
import { encodePayload } from './payload.ts';
import type { AroundInclude } from './include.ts';
import type { Range, TextChange } from './types.ts';

export {
  GRID_BREAK,
  GRID_MARK,
  GRID_RULE,
  GRID_TRACK,
  changesNothing,
  gridTableAt,
} from './grid-read.ts';
export type { GridEdits, GridKept } from './grid-read.ts';

/** The words for an edit in a grid table where no fitting is loaded (the Quarto plugin's, #2237)
 * and the edit as it is would leave the table misread. A draft, until it is seen in place. */
export const GRID_NO_PLUGIN =
  "Grid tables are edited with the Quarto plugin, which isn't loaded here.";

/** The words for the same edit while the host is loading the fitting (`gridTablesLoading`): it
 * comes in a moment, as the app's comes when a pandoc file opens. A draft, as above. */
export const GRID_LOADING = 'Grid tables are still loading. Try again in a moment.';

/**
 * The fitting of an edit to a grid table: the Quarto plugin's part of grid tables (#2237). The
 * core finds tables, keeps the blank line beside them, and reads back every file it writes; the
 * fitting puts what is typed in a table into its cell.
 */
export interface GridFitting {
  /** One edit in the text of `grid`, fitted to it. */
  fit(text: string, grid: Grid, edit: TextChange): Made;
  /** An edit that takes a part of a table with text outside it, or parts of two tables. */
  across(text: string, edit: TextChange, head: Grid | undefined, tail: Grid | undefined): Made;
  /** Several edits in the text of one table, each written as `one` writes an edit alone. */
  several(
    text: string,
    grid: Grid,
    edits: readonly TextChange[],
    one: (text: string, edit: TextChange) => Made,
  ): Made;
  /** Where the caret stands after a fitted edit, in offsets of `after` (`gridCaret`). */
  caret(before: string, edit: TextChange, after: string): number | undefined;
}

// Empty until a host registers it (#2237): the code of the fitting is `grid-fit.ts`, which the
// library never imports, so that a page that never opens a `.qmd` or `.Rmd` file never holds it.
// The command line registers it at startup, the app's editor when a pandoc file opens.
let fitting: GridFitting | null = null;

/**
 * Registers the fitting of edits to grid tables (`gridFitting` of `@redlines/format/grid-fit`), or
 * with `null` takes it away, and gives back the one it replaced. Without one, an edit in a table is
 * written as it is where the table keeps its cells (with Track Changes on, a replacement of the
 * whole table), and refused otherwise.
 *
 * The slot is one for every editor in the process, so a host registers it once and never takes it
 * away: the editor does so the first time a pandoc file opens (`gridTables` in its options).
 */
export function useGridTables(next: GridFitting | null): GridFitting | null {
  const was = fitting;
  fitting = next;
  return was;
}

/** Whether the host is loading the fitting: an edit refused meanwhile says it is coming. */
let loading = false;

/** Says that the host has started loading the fitting (`true`), or that the load has ended. */
export function gridTablesLoading(on: boolean): void {
  loading = on;
}

/** The refusal of an edit in a table where no fitting is registered, in the words for now. */
function noFitting(): EditError {
  return loading
    ? new EditError(GRID_LOADING, 'not-supported')
    : new EditError(GRID_NO_PLUGIN, 'not-supported');
}

/** The lines of `text`, a table's text with `grid`'s line breaks, where they are a grid table. */
const asGrid = (grid: Grid, text: string): boolean => {
  const rows = text.split(grid.eol);
  return cellsOf(rows, rows.map(columnsOf)) !== undefined;
};

/** Whether `edit` changes the text of one line of a table only. */
const inLine = (text: string, edit: TextChange): boolean =>
  !/[\r\n]/.test(text.slice(edit.from, edit.to) + edit.insert);

/** Whether `table`, a table's text with `grid`'s line breaks, is a grid table of the same cells as
 * `grid`: every cell where it was, so that a reader takes each line's text into the same cell. */
function sameCells(grid: Grid, table: string): boolean {
  const rows = table.split(grid.eol);
  const cells = cellsOf(rows, rows.map(columnsOf));
  const key = (cell: Cell) => `${cell.top},${cell.left},${cell.bottom},${cell.right}`;
  const was = new Set(grid.cells.map(key));
  return cells !== undefined && cells.length === was.size && cells.every((c) => was.has(key(c)));
}

/** Whether `edit` takes whole lines of `grid` out, or puts whole lines in, at a line's start. */
function wholeLines(grid: Grid, edit: TextChange): boolean {
  const starts = new Set(grid.lines.map((line) => line.from));
  return (
    starts.has(edit.from) &&
    starts.has(edit.to) &&
    (edit.insert === '' || edit.insert.endsWith(grid.eol))
  );
}

/**
 * Edits in the text of one table with no fitting registered: written as they are where each
 * changes the text of one line and the table keeps its cells, or where they take or put whole
 * lines and leave a grid table; `gridsStand` checks it again in the file written.
 *
 * @throws EditError (`GRID_NO_PLUGIN`, or `GRID_LOADING` while it loads) where they are not.
 */
function asItIs(text: string, grid: Grid, edits: readonly TextChange[]): Made {
  const sorted = inOrder(edits);
  const lines = sorted.every((edit) => inLine(text, edit));
  const kept = (edit: TextChange) =>
    grid.from <= edit.from && edit.to <= grid.to && (lines || wholeLines(grid, edit));
  if (!sorted.every(kept)) throw noFitting();
  const local = sorted.map((edit) => ({
    ...edit,
    from: edit.from - grid.from,
    to: edit.to - grid.from,
  }));
  const table = applyChanges(text.slice(grid.from, grid.to), local);
  if (!(lines ? sameCells(grid, table) : asGrid(grid, table))) {
    throw noFitting();
  }
  return {
    edits: sorted,
    fitted: sorted,
    outside: [],
    inside: true,
    tables: [{ from: grid.from, text: table }],
  };
}

/**
 * An edit that takes a part of a table with text outside it, with no fitting registered: written
 * as it is where the lines it leaves of each table are a grid table, whole lines of it; the file
 * written is read back (`gridsStand`).
 *
 * @throws EditError (`GRID_NO_PLUGIN`, or `GRID_LOADING` while it loads) where they are not.
 */
function partsLeft(
  text: string,
  edit: TextChange,
  head: Grid | undefined,
  tail: Grid | undefined,
): Made {
  const tables: GridKept[] = [];
  if (head) {
    const left = text.slice(head.from, edit.from);
    const lineBreak = head.eol.trimEnd();
    const table = left.endsWith(head.eol)
      ? left.slice(0, -head.eol.length)
      : left.endsWith(lineBreak)
        ? left.slice(0, -lineBreak.length)
        : undefined;
    if (table === undefined || !asGrid(head, table)) throw noFitting();
    tables.push({ from: head.from, text: table });
  }
  if (tail) {
    const from = edit.to + tail.prefix.length;
    const table = text.slice(from, tail.to);
    const atLine = text[edit.to - 1] === '\n' && text.startsWith(tail.prefix, edit.to);
    if (!atLine || !asGrid(tail, table)) throw noFitting();
    tables.push({ from, text: table });
  }
  return { edits: [edit], fitted: [], outside: [edit], inside: true, tables };
}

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

/** The grid tables at an edit's ends. */
function endsOf(text: string, edit: TextChange): { first?: Grid; last?: Grid } {
  const first = gridAt(text, edit.from);
  return { first, last: edit.to === edit.from ? first : gridAt(text, edit.to) };
}

const same = (a: TextChange, b: TextChange) =>
  a.from === b.from && a.to === b.to && a.insert === b.insert;

/**
 * `made`, a fitting's answer, where what it writes beside a table is one of `parts`, the core's own
 * edits beside it, edit for edit.
 *
 * @throws EditError (`GRID_BREAK`) where it is not.
 */
function keptBeside(made: Made, ...parts: TextChange[][]): Made {
  const ok = parts.some(
    (part) =>
      part.length === made.outside.length && part.every((edit, i) => same(edit, made.outside[i]!)),
  );
  if (!ok) throw new EditError(GRID_BREAK, 'not-supported');
  return made;
}

/** What the core reads back of what was made (`stand`), whatever a fitting says of it. */
interface Seen {
  /** Edits in a table, and what was made of them. */
  inside: { grid: Grid; made: Made }[];
  /** Tables of which an edit takes a part with text outside them: `tables` must name each, at a
   * place from `low` to `high`, which the file written is checked against (`gridsStand`). */
  named: { grid: Grid; low: number; high: number }[];
}

/** What one edit is written as. */
function gridEdit(
  text: string,
  edit: TextChange,
  ends = endsOf(text, edit),
  seen: Seen = { inside: [], named: [] },
): Made {
  const { first, last } = ends;
  const within = (grid: Grid | undefined, at: number) =>
    grid !== undefined && grid.from < at && at < grid.to;
  const fit = (grid: Grid): Made => {
    const made = fitting
      ? keptBeside(fitting.fit(text, grid, edit), [])
      : asItIs(text, grid, [edit]);
    seen.inside.push({ grid, made });
    return made;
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
        const made = {
          edits: [edit],
          fitted: [edit],
          outside: [],
          inside: true,
          tables: [{ from: first.from, text: plain }],
        };
        seen.inside.push({ grid: first, made });
        return made;
      }
    }
    return fit(first);
  }
  // A part of a table with text outside it, or parts of two tables.
  const head = within(first, edit.from) && !whole(first) ? first : undefined;
  const tail = within(last, edit.to) && !whole(last) ? last : undefined;
  if (head || tail) {
    if (head) seen.named.push({ grid: head, low: head.from, high: head.from });
    if (tail) seen.named.push({ grid: tail, low: tail.from, high: tail.to });
    if (!fitting) return partsLeft(text, edit, head, tail);
    // The part beside the tables is the core's (`apart`): with what was typed, or without it where
    // a cell took it in.
    const rest = (insert: string) =>
      apart(text, { from: head ? head.to : edit.from, to: tail ? tail.from : edit.to, insert })
        .edit;
    const parts = [rest(edit.insert), rest('')].map((part) =>
      changesNothing(text, [part]) ? [] : [part],
    );
    return keptBeside(fitting.across(text, edit, head, tail), ...parts);
  }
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
  // What the core reads back whatever the fitting says (`stand`). An edit beside a table is the
  // core's own (`apart`).
  const seen: Seen = { inside: [], named: [] };
  const made = alone.map((edit) => gridEdit(text, edit, endsOf(text, edit), seen));
  for (const { grid, edits: group } of groups.values()) {
    if (group.length === 1) made.push(gridEdit(text, group[0]!, endsOf(text, group[0]!), seen));
    else {
      const one = (text: string, edit: TextChange) => gridEdit(text, edit);
      const each = fitting
        ? keptBeside(fitting.several(text, grid, group, one), [])
        : asItIs(text, grid, group);
      seen.inside.push({ grid, made: each });
      made.push(each);
    }
  }
  // A table beside one edit and fitted by another stands as it is fitted.
  const kept = new Map<number, GridKept>();
  for (const each of made.toSorted((a, b) => Number(a.inside) - Number(b.inside))) {
    for (const table of each.tables) kept.set(table.from, table);
  }
  const tables = [...kept.values()];
  if (tables.length === 0 && seen.inside.length === 0 && seen.named.length === 0) return undefined;
  // Two edits that each took a table in, fitted to the table as it was, would not make one table.
  const fittedIn = made.flatMap((each) => (each.inside ? each.tables.map((t) => t.from) : []));
  if (new Set(fittedIn).size < fittedIn.length) throw new EditError(GRID_BREAK, 'not-supported');
  const done = {
    edits: inOrder(made.flatMap((each) => each.edits)),
    fitted: inOrder(made.flatMap((each) => each.fitted)),
    outside: inOrder(made.flatMap((each) => each.outside)),
    inside: made.some((each) => each.inside),
    tables,
  };
  stand(text, done, seen);
  return done;
}

/**
 * The core's own read-back of what a fitting made (#2237), which trusts none of its answer: every
 * edit that changes a character is fitted or beside, every fitted edit is in a table it was made
 * for, each table an edit is in stands as a grid table at its place in the file those edits make
 * (at whichever of its ends no edit is across), and each table an edit takes a part of is named.
 * A table the fitting did not name is added to `done.tables`, which the file written is checked
 * against (`gridsStand`).
 *
 * @throws EditError (`GRID_BREAK`) where they are not.
 */
function stand(text: string, done: GridEdits, seen: Seen): void {
  const key = (edit: TextChange) => `${edit.from},${edit.to},${edit.insert}`;
  const listed = new Set([...done.fitted, ...done.outside].map(key));
  // An edit in neither list changes nothing: it moves the caret.
  const each = done.edits.every(
    (edit) => listed.has(key(edit)) || text.slice(edit.from, edit.to) === edit.insert,
  );
  const grids = [...seen.inside, ...seen.named].map((each) => each.grid);
  const near = (edit: TextChange) =>
    grids.some(
      (grid) => lineStart(text, grid.from) <= edit.from && edit.to <= grid.to + grid.eol.length,
    );
  const named = seen.named.every(({ low, high }) =>
    done.tables.some((table) => low <= table.from && table.from <= high),
  );
  // No edit is listed twice, and none overlaps another: `applyChanges` would throw otherwise.
  const apartAll = (edits: readonly TextChange[]) =>
    inOrder(edits).every((edit, i, all) => i === 0 || all[i - 1]!.to <= edit.from);
  const once = !done.fitted.some((edit) => done.outside.some((other) => same(edit, other)));
  const sound = once && apartAll(done.edits) && apartAll([...done.fitted, ...done.outside]);
  if (!sound || !each || !named || !done.fitted.every(near)) {
    throw new EditError(GRID_BREAK, 'not-supported');
  }
  if (seen.inside.length === 0) return;
  // The edits in tables alone: what is written beside a table is the writer's (it may move it).
  const edits = inOrder(seen.inside.flatMap((each) => each.made.edits));
  const after = applyChanges(text, edits);
  // Where `at` of the text is in `after`: before what is put at it (`low`), or after (`high`).
  const moved = (at: number) => {
    let low = at;
    let put = 0;
    for (const edit of edits) {
      const size = edit.insert.length - (edit.to - edit.from);
      if (edit.to < at || (edit.to === at && edit.from < at)) low += size;
      else if (edit.from === at && edit.to === at) put += edit.insert.length;
    }
    return { low, high: low + put };
  };
  const across = (at: number) => edits.some((edit) => edit.from < at && at < edit.to);
  for (const { grid } of seen.inside) {
    const ends: { at: number; side: 'from' | 'to' }[] = [];
    if (!across(grid.from)) ends.push({ at: grid.from, side: 'from' });
    if (!across(grid.to)) ends.push({ at: grid.to, side: 'to' });
    let stood: Grid | undefined;
    for (const { at, side } of ends) {
      const { low, high } = moved(at);
      const fits = (each: Grid | undefined) =>
        each !== undefined && low <= each[side] && each[side] <= high;
      const here =
        stood && fits(stood) ? stood : [low, high].map((p) => gridAt(after, p)).find(fits);
      if (!here || (stood && here.from !== stood.from)) {
        throw new EditError(GRID_BREAK, 'not-supported');
      }
      stood = here;
    }
    if (!stood) continue;
    const table = { from: grid.from, text: after.slice(stood.from, stood.to) };
    if (!done.tables.some((each) => each.from === table.from && each.text === table.text)) {
      done.tables.push(table);
    }
  }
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
  // Compared a stretch at a time, which the engine does at once, then a character at a time: a
  // key in a large file compares the whole of it (#2270).
  const most = Math.min(before.length, after.length);
  let head = 0;
  for (let step = 4096; step >= 1; step = step >> 4) {
    while (
      head + step <= most &&
      before.slice(head, head + step) === after.slice(head, head + step)
    ) {
      head += step;
    }
  }
  let tail = 0;
  const end = (s: string, size: number) => s.slice(s.length - tail - size, s.length - tail);
  for (let step = 4096; step >= 1; step = step >> 4) {
    while (tail + step <= most - head && end(before, step) === end(after, step)) tail += step;
  }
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
 * edit was fitted to no grid table (in a `.md` file, always), the fitted table is not in `after`,
 * or no fitting is registered.
 */
export function gridCaret(
  before: string,
  edit: TextChange,
  after: string,
  dialect: MarkdownDialect | undefined,
): number | undefined {
  if (!fitting || dialect !== 'pandoc' || !before.includes('+-')) return undefined;
  const at = fitting.caret(before, edit, after);
  if (at === undefined || !Number.isFinite(at) || at < 0 || at > after.length) return undefined;
  // An edit in a table leaves the caret in that table, whatever the fitting says: elsewhere, the
  // editor puts it where it would put it for any edit.
  const grid = gridAt(before, edit.from);
  if (grid && grid.from < edit.from && edit.to < grid.to) {
    const to = grid.to + after.length - before.length;
    if (at < grid.from || at > to) return undefined;
  }
  return at;
}
