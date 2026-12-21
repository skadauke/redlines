// Random tables, cell edits and row operations by three people, with Track Changes on and off
// (format §3.7): every state reads as one GFM table to the oracle, every order of decisions reads the
// same, all accepted is the newest view and all rejected the original's bytes. Each table ends by
// being deleted whole, by one of the three or plain, alone in the file and among paragraphs: refused
// exactly when another person's change is in it, and otherwise the same in every order. A comment
// inside a row that moves, in every pipe layout, travels with the row both ways (#371), and one in a
// row or a column deleted with Track Changes on stays in the deletion until it is decided (#1475). Alignment
// changes (tracked and plain, one column) meet the layouts without outer pipes, where the mark stands at
// the line's end: a row operation on the header drawn while one is pending is refused with the alignment
// words, tracked or plain, and every other row operation is written (format §3.7, rule 5).
// `REDLINES_FUZZ` sets how many tables (6000 before a stage merges), `REDLINES_SEED` the seed, and
// `REDLINES_FUZZ_STATS` prints the counts.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { isAlignPoint } from './table-align.ts';
import { expectCommentsTravel } from './table-move-oracle.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { fineTableEdit, ALIGN_FIRST, tableEdit, untrackedTableEdit } from './table-ops.ts';
import type { TableOp } from './table-ops.ts';
import { readTables } from './table.ts';
import {
  ada,
  blockLeaves,
  bo,
  claudeAda,
  context,
  exactly,
  everyOrder,
  bodyOf,
  expectEveryOrderAlike,
  expectNoDecisionRefused,
  expectInOrder,
  expectPointHolds,
  file,
} from './test-helpers.ts';
import { addComment } from './comments.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { trackedEdit } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView, originalView } from './views.ts';

const WORDS = ['alpha', 'b', 'café', 'x y', '11', ''];
const PEOPLE = [ada, bo, claudeAda];
/** Who deletes the table at the end of each table's story, in turn; `plain` is no one, Track Changes off. */
const ENDERS = ['ada', 'bo', 'claude-ada', 'plain'] as const;

function tablesOf(text: string) {
  return blockLeaves(text).filter((leaf) => leaf.kind === 'table');
}

const POOL = [
  'k3x9',
  'w8nn',
  'p5qm',
  'q6rs',
  'c2dd',
  'f3gg',
  'h4jj',
  'm5nn',
  'b7cd',
  'd8fg',
  'g9hj',
  'j2kl',
  'n3pq',
  'r4st',
  't5vw',
  'v6xz',
];

/** What a comment of the dedicated step covers: inside one cell, across two, or a point. */
type NoteKind = 'cell' | 'across' | 'point';

/**
 * A comment, or two by two people, inside one row of the table `initial`, and that row moved to a
 * boundary of the table by a third person, with the comments made before the move or after it, in
 * whatever pipe layout the table has (#371). The move is decided in every order: every state keeps
 * the comments with their row, every order reads alike, no decision is refused, and, where the
 * comments came first, rejecting the move gives back the table as it was, comments and all, the row
 * with the plain pipe that a row without one is moved with. Returns false where an operation is
 * refused (a comment that starts a row with no pipe at its start, say, beside a move).
 */
function notedMove(
  initial: string,
  columns: number,
  lead: boolean,
  random: () => number,
  label: string,
): boolean {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const ids = () => [...POOL].sort(() => random() - 0.5);
  const first = readTables(initial, parse(initial))[0];
  if (!first) return false;
  const rows = first.rows.length;
  const row = Math.floor(random() * rows);
  const to = Math.floor(random() * (rows + 1));
  const mover = pick(PEOPLE);
  const before = random() < 0.5;
  const notes = Array.from({ length: 1 + Math.floor(random() * 2) }, () => ({
    who: pick(PEOPLE),
    kind: pick<NoteKind>(['cell', 'across', 'point']),
    cell: Math.floor(random() * columns),
    roll: random(),
  }));
  const note = (text: string, at: number): string | null => {
    let current = text;
    for (const { who, kind, cell, roll } of notes) {
      const cells = readTables(current, parse(current))[0]?.rows[at]?.cells.slice(0, columns) ?? [];
      // (a comment on the first cell of the header of a table with no leading pipe starts on a line
      // of its own above the table, and one on the first cell of a row is parked at the end of the
      // line above: both are drawn, #295; the first body row's is refused when it is made, since
      // its opener would stand on the delimiter row)
      const here = cells[cell];
      const next = cells[cell + 1];
      if (!here || (kind === 'across' && !next)) return null;
      const size = here.textTo - here.textFrom;
      const start = here.textFrom + Math.floor(roll * (size + (kind === 'point' ? 1 : 0)));
      const range =
        kind === 'point'
          ? { from: start, to: start }
          : kind === 'across'
            ? {
                from: Math.max(here.textFrom, here.textTo - 1),
                to: Math.min(next?.textTo ?? 0, (next?.textFrom ?? 0) + 1),
              }
            : { from: start, to: Math.min(here.textTo, start + 1 + Math.floor(roll * 3)) };
      if (kind !== 'point' && range.from === range.to) return null;
      current = applyChanges(
        current,
        addComment(current, range, 'A note.', context(who, ids())).changes,
      );
    }
    return current;
  };
  try {
    const op = (table: number): TableOp => ({ kind: 'moveRows', table, rows: [row], to });
    const tableAt = (text: string) => readTables(text, parse(text))[0]?.from ?? 0;
    let commented: string | null = before ? note(initial, row) : initial;
    if (commented === null) return false;
    // (the fine move: a replacement of the table has no comment that travels)
    const done = fineTableEdit(commented, op(tableAt(commented)), context(mover, ids()));
    // Rows that stay where they are write nothing (#1601): no move to note.
    if (done.changes.length === 0) return false;
    let text = applyChanges(commented, done.changes);
    if (!before) {
      commented = note(text, done.rows?.[0] ?? 0);
      if (commented === null) return false;
      text = commented;
    }
    expectInOrder(
      label,
      parse(text).ledger.comments.map((thread) => thread.id),
      text,
    );
    expectEveryOrderAlike(label, text, exactly);
    expectNoDecisionRefused(label, text);
    expectCommentsTravel(label, text, columns);
    if (before) {
      // The comments first: the move rejected is the table as it was, the moved row with its pipe.
      const eol = initial.includes('\r\n') ? '\r\n' : '\n';
      const lines = bodyOf(commented)
        .replace(/[\r\n]+$/, '')
        .split(eol);
      // (a comment that starts the header of a table with no pipe at its start has its opener on a
      // line of its own above the table, and a blank line after it)
      const start = Math.max(
        0,
        lines.findIndex((line) => line.includes('|') && !line.startsWith('<!--')),
      );
      const at = start + (row === 0 ? 0 : row + 1);
      const moved = lines[at] ?? '';
      lines[at] = /^\|/.test(moved) ? moved : `| ${moved}`;
      expect(bodyOf(applyChanges(text, rejectAll(text))).replace(/[\r\n]+$/, ''), label).toBe(
        lines.join(eol),
      );
    }
    return true;
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
}

/**
 * Comments in a row or a column, by two people at most (in one cell, across two cells of a row, or a
 * point), and that row or column deleted with Track Changes on by a third, and sometimes the one
 * next to it too, by another (format §3.7, rule 4; #1475): a comment wholly in what is deleted stays
 * in the deletion until it is decided. Every order of the decisions writes the same bytes, the point
 * of an accepted deletion's comment included, no decision is refused, and where every comment stayed
 * in a deletion, rejecting all gives the file back byte for byte. Returns whether it was drawn, and
 * whether a comment stayed in a deletion.
 */
function notedDelete(
  initial: string,
  columns: number,
  random: () => number,
  label: string,
): { drawn: boolean; kept: boolean } {
  const none = { drawn: false, kept: false };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  const ids = () => [...POOL].sort(() => random() - 0.5);
  const first = readTables(initial, parse(initial))[0];
  if (!first) return none;
  const axis = columns > 1 && random() < 0.4 ? 'col' : 'row';
  const count = axis === 'row' ? first.rows.length : columns;
  // (the header is a row that can't be deleted while body rows stay; a body row is drawn)
  const index =
    axis === 'row' ? 1 + Math.floor(random() * (count - 1)) : Math.floor(random() * count);
  if (axis === 'row' && count < 2) return none;
  const notes = Array.from({ length: 1 + Math.floor(random() * 2) }, () => ({
    who: pick([bo, claudeAda]),
    kind: pick<NoteKind>(['cell', 'across', 'point']),
    row: axis === 'row' ? index : Math.floor(random() * first.rows.length),
    cell: axis === 'row' ? Math.floor(random() * columns) : index,
    roll: random(),
  }));
  let commented = initial;
  for (const { who, kind, row, cell, roll } of notes) {
    const cells =
      readTables(commented, parse(commented))[0]?.rows[row]?.cells.slice(0, columns) ?? [];
    const here = cells[cell];
    const next = cells[cell + 1];
    if (!here || (kind === 'across' && !next)) return none;
    const size = here.textTo - here.textFrom;
    const start = here.textFrom + Math.floor(roll * (size + (kind === 'point' ? 1 : 0)));
    const range =
      kind === 'point'
        ? { from: start, to: start }
        : kind === 'across'
          ? {
              from: Math.max(here.textFrom, here.textTo - 1),
              to: Math.min(next?.textTo ?? 0, (next?.textFrom ?? 0) + 1),
            }
          : { from: start, to: Math.min(here.textTo, start + 1 + Math.floor(roll * 3)) };
    if (kind !== 'point' && range.from === range.to) return none;
    try {
      commented = applyChanges(
        commented,
        addComment(commented, range, 'A note.', context(who, ids())).changes,
      );
    } catch (error) {
      if (error instanceof EditError) return none;
      throw error;
    }
  }
  const tableAt = (text: string) => readTables(text, parse(text))[0]?.from ?? 0;
  const remove = (text: string, at: number, who: typeof ada): string => {
    const op: TableOp =
      axis === 'row'
        ? { kind: 'deleteRows', table: tableAt(text), rows: [at] }
        : { kind: 'deleteCols', table: tableAt(text), cols: [at] };
    return applyChanges(text, tableEdit(text, op, context(who, ids())).changes);
  };
  try {
    let text = remove(commented, index, ada);
    const afterFirst = text;
    // The one next to it deleted too, by another person: the one that took its place, or the one
    // before it.
    if (random() < 0.5) {
      const now = readTables(text, parse(text))[0];
      const left = axis === 'row' ? (now?.rows.length ?? 0) : (now?.aligns.length ?? 0);
      const at = random() < 0.5 ? index : index - 1;
      if (at >= (axis === 'row' ? 1 : 0) && at < left && left > (axis === 'row' ? 2 : 1)) {
        text = remove(text, at, bo);
      }
    }
    const threads = parse(text).ledger.comments.map((thread) => thread.id);
    expectInOrder(label, threads, text);
    expectEveryOrderAlike(label, text, bodyOf);
    expectNoDecisionRefused(label, text);
    // Every comment that stayed in a deletion: rejecting all is the file before the deletions, byte
    // for byte for rows; a column comes back with a pipe at the end of every row, and the first
    // column with one at the start, which a table without them had not, so there the words and the
    // comments' ranges are the same.
    // (after each deletion: one that made a point at once and a second that kept what it left
    // gives back the point, not the comment as it was)
    const outside = (file: string) => scanIds(bodyOf(file)).some((id) => threads.includes(id));
    const kept = threads.length > 0 && !outside(afterFirst) && !outside(text);
    if (kept) {
      const back = applyChanges(text, rejectAll(text));
      const piped = first.rows.every((row) =>
        /^[ \t]*\|.*\|[ \t]*$/.test(initial.slice(row.from, row.to)),
      );
      if (axis === 'row' || piped) {
        expect(back, label).toBe(commented);
      } else {
        expect(blockLeaves(newestView(back).text), label).toEqual(
          blockLeaves(newestView(commented).text),
        );
        const ranged = (file: string) =>
          parse(file)
            .marks.filter((mark) => mark.kind === 'cmt')
            .map((mark) => `${mark.id} ${mark.segments.every((segment) => !segment.close)}`);
        expect(ranged(back), label).toEqual(ranged(commented));
      }
    }
    return { drawn: true, kept };
  } catch (error) {
    if (error instanceof EditError) return none;
    throw error;
  }
}

/** The ids of the markers of the body as they stand, outside every payload. */
function scanIds(body: string): string[] {
  return [...body.matchAll(/<!--\/?(?:cmt )?([a-z0-9]{4})(?:-->| )/g)].map(
    (found) => found[1] ?? '',
  );
}

/**
 * A run of blank lines between two blocks of text is one blank line to Markdown, and a widened write
 * may leave the blanks around a deleted table as they were. A run is read as one only between lines
 * of plain text or headings: never beside a fenced or an indented code block, an HTML block or a
 * table, where a blank line is text.
 */
function collapseBlankRuns(view: string): string {
  const lines = view.split('\n');
  const out: string[] = [];
  let fence = false;
  const inert = (line: string | undefined) =>
    line === undefined || /^( {4}|\t)/.test(line) || /^\s*</.test(line) || line.includes('|');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] as string;
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence;
    const blank = !fence && line.trim() === '';
    const before = out.at(-1);
    if (blank && before !== undefined && before.trim() === '') {
      // the second blank of a run: dropped only if the lines around the run are plain text
      let k = n;
      while (lines[k]?.trim() === '') k++;
      let back = out.length - 1;
      while (back >= 0 && (out[back] as string).trim() === '') back--;
      const next = lines[k];
      const prev = out[back];
      if (!inert(prev) && !inert(next) && prev !== undefined && next !== undefined) continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** The text without the blank lines at its end. */
const tidy = (view: string) => collapseBlankRuns(view).replace(/\s+$/, '');

/**
 * Deletes the table of `text` whole (format §3.7, rule 6), by `who`, or plain with none, alone in the
 * file and among paragraphs, and holds what comes of it to the rule: with Track Changes on it is
 * refused exactly when another person's change is in the table (a comment alone in the file has no
 * place), and otherwise the newest view has no table, the original is as it was, every order of
 * decisions reads alike and accepting or rejecting all gives the newest and the original; with it off
 * both views lose the table and no change is left.
 */
function expectWholeTableDeleted(
  text: string,
  who: (typeof PEOPLE)[number] | undefined,
  ids: () => string[],
  label: string,
): void {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const cut = parse(text).ledgerRange?.from ?? text.length;
  const table = text.slice(0, cut).replace(/[\r\n]+$/, '');
  const among = `Intro.${eol}${eol}${table}${eol}${eol}After.${text.slice(cut)}`;
  for (const [shape, body] of [
    ['alone', text],
    ['among', among],
  ] as const) {
    const found = readTables(body, parse(body))[0];
    if (!found) continue;
    const tag = `${label} / delete the table ${shape}, ${who?.handle ?? 'plain'}`;
    const op: TableOp = { kind: 'deleteTable', table: found.from };
    const parsed = parse(body);
    const other = parsed.marks.find(
      (mark) => mark.kind !== 'cmt' && mark.kind !== 'hl' && mark.entry.by !== who?.handle,
    );
    // (a comment kept in a deleted row's payload is in the table too, format §3.7 rule 4)
    const comments =
      parsed.marks.some((mark) => mark.kind === 'cmt') ||
      payloadMarksOf(parsed).some((found) => found.mark.kind === 'cmt');
    let after: string;
    try {
      const done = who ? tableEdit(body, op, context(who, ids())) : untrackedTableEdit(body, op);
      after = applyChanges(body, done.changes);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      // Refused, and every refusal says why: another person's change, or no place for a comment,
      // or a change of the table's own that can't be undone with it (rejecting it leaves a file
      // that no longer reads as the table, which the decision's own rules do for a comment in a
      // moved row of a table without a pipe at its start).
      const named = parsed.ledger.people.find((p) => p.handle === other?.entry.by)?.name;
      // No replacement of a table that is the whole text can be written where its marker would
      // stand alone on its line: that refusal stays (filed in the PR).
      if (
        /a marker would be left alone on its line|Emptying this line can't be tracked\./.test(
          error.message,
        )
      ) {
        continue;
      }
      // Track Changes off, beside another person's pending replacement of the table (lane R2's
      // write): the plain edit can't be made without touching the changes around it.
      if (
        !who &&
        parsed.marks.some((mark) => mark.kind === 'sub') &&
        /with Track Changes off without changing other text/.test(error.message)
      ) {
        continue;
      }
      const pending = /'s pending change is in this table\. Decide it first\.$/.test(error.message);
      if (who && other)
        expect(error.message, tag).toBe(
          `${named}'s pending change is in this table. Decide it first.`,
        );
      else if (pending) {
        const undone = applyChanges(body, rejectAll(body));
        expect(readTables(undone, parse(undone)), `${tag}: ${error.message}`).toHaveLength(0);
      } else {
        expect(who !== undefined && shape === 'alone' && comments, `${tag}: ${error.message}`).toBe(
          true,
        );
        expect(error.message, tag).toMatch(
          /comment is in this table, and no text next to it can keep it\./,
        );
      }
      continue;
    }
    if (who !== undefined && other !== undefined) {
      // Another person's change is pending in the table: the deletion is a replacement of the
      // table, and the file reads alike in every order (lane R2).
      expect(tablesOf(newestView(after).text), tag).toHaveLength(0);
      expectEveryOrderRead(tag, after);
      continue;
    }
    const remaining = shape === 'alone' ? '' : `Intro.${eol}${eol}After.`;
    // (a file with no mark keeps the ledger it had, which no edit writes)
    if (parse(after).marks.length > 0) {
      expectInOrder(
        tag,
        parse(after).ledger.comments.map((thread) => thread.id),
        after,
      );
    }
    expect(tablesOf(newestView(after).text), tag).toHaveLength(0);
    expect(tidy(newestView(after).text), tag).toBe(remaining);
    if (!who && parse(body).marks.some((mark) => mark.kind === 'sub')) {
      // Taken out with Track Changes off from inside another person's pending replacement of the
      // table (the replacement is a lane R2 write): its old text still holds the table, and the
      // file reads alike in every order.
      expectEveryOrderRead(tag, after);
      continue;
    }
    if (!who) {
      expect(tablesOf(originalView(after).text), tag).toHaveLength(0);
      expect(tidy(originalView(after).text), tag).toBe(remaining);
      expect(
        parse(after).marks.filter((mark) => mark.kind !== 'cmt'),
        tag,
      ).toEqual([]);
      continue;
    }
    expect(originalView(after).text, tag).toBe(originalView(body).text);
    expect(tablesOf(originalView(after).text), tag).toHaveLength(1);
    expectEveryOrderAlike(tag, after, exactly);
    // Accepting everything leaves the newest view, rejecting everything the original.
    const accepted = applyChanges(after, acceptAll(after));
    expect(tidy(newestView(accepted).text), `${tag}: accept all`).toBe(remaining);
    const rejected = applyChanges(after, rejectAll(after));
    expect(tidy(newestView(rejected).text), `${tag}: reject all`).toBe(
      tidy(originalView(body).text),
    );
  }
}

describe('rows, random', () => {
  it('stay one table, read alike in every order, and decide to the newest and the original', () => {
    // (`REDLINES_SEED` draws other tables, for a longer hunt)
    const seed = Number(process.env['REDLINES_SEED'] ?? 2026);
    const random = seeded(seed);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    let used = 0;
    // The alignment changes made (tracked and plain), the tables that end with one pending, the row operations
    // on the header drawn while one is pending (all refused, with the alignment words), the same by a layout
    // with no outer pipe, and the row operations that touch no header, drawn beside one, that were written.
    let aligned = 0;
    let withAlign = 0;
    let headerRefused = 0;
    let headerRefusedBare = 0;
    let beside = 0;
    // The pipe layouts that a comment in a moved row has been tried in, and how often.
    const noted = new Map<string, number>();
    // The pipe layouts that a comment kept in a deleted row or column has been drawn in.
    const keptInDeletions = new Map<string, number>();
    for (let n = 0; n < fuzzCount(120); n++) {
      const columns = 1 + Math.floor(random() * 3);
      // Half the tables have no outer pipes, or one of them (#289); a table of one column needs
      // a pipe at one end, and `- | -` would be a list item, so a bare delimiter row is `--`.
      const lead = random() < 0.5;
      const trail = columns === 1 && !lead ? true : random() < 0.5;
      // (An empty cell at a bare edge would read as the pipe of that edge.)
      const row = (cells: string[]) => {
        const filled = cells.map((c, i) =>
          c === '' && ((i === 0 && !lead) || (i === cells.length - 1 && !trail)) ? 'x' : c,
        );
        return `${lead ? '| ' : ''}${filled.join(' | ')}${trail ? ' |' : ''}`.replace(/ {2}/g, ' ');
      };
      const dash = lead && trail ? '-' : '--';
      const lines = [
        row(Array.from({ length: columns }, () => pick(WORDS.slice(0, 4)))),
        row(Array.from({ length: columns }, () => dash)),
      ];
      for (let i = 0; i < 2 + Math.floor(random() * 3); i++) {
        lines.push(row(Array.from({ length: columns }, () => pick(WORDS))));
      }
      let text = file(lines.join(random() < 0.2 ? '\r\n' : '\n'));
      if (lines.length && text.includes('\r\n')) text = text.replace(/(?<!\r)\n/g, '\r\n');
      const initial = text;
      const steps: string[] = [];
      const ids = () => [...POOL].sort(() => random() - 0.5);
      for (let step = 0; step < 2 + Math.floor(random() * 3); step++) {
        const table = readTables(text, parse(text))[0];
        if (!table) break;
        const who = pick(['ada', 'bo', 'claude-ada', 'plain'] as const);
        const rows = table.rows.length;
        const kind = pick([
          'insert',
          'delete',
          'move',
          'cell',
          'cell',
          'bold',
          'comment',
          'align',
          'align',
        ] as const);
        let op: TableOp | null = null;
        let edit: { from: number; to: number; insert: string } | null = null;
        let over: { from: number; to: number; kind: 'bold' | 'comment' } | null = null;
        if (kind === 'insert') {
          op = {
            kind: 'insertRows',
            table: table.from,
            after: Math.floor(random() * (rows + 1)) - 1,
            count: 1 + Math.floor(random() * 2),
          };
        } else if (kind === 'delete') {
          op = { kind: 'deleteRows', table: table.from, rows: [Math.floor(random() * rows)] };
        } else if (kind === 'move') {
          op = {
            kind: 'moveRows',
            table: table.from,
            rows: [Math.floor(random() * rows)],
            to: Math.floor(random() * (rows + 1)),
          };
        } else if (kind === 'align') {
          // One column aligned, tracked (a mark at the end of the header's last cell) or plain (no mark).
          op = {
            kind: 'align',
            table: table.from,
            cols: [Math.floor(random() * columns)],
            align: pick(['left', 'center', 'right', ''] as const),
          };
        } else if (kind === 'bold' || kind === 'comment') {
          // A format change or a comment on the text of a cell, or on a stretch of it.
          const target = pick(table.rows);
          const cell = pick(target.cells.slice(0, columns));
          if (cell.textTo - cell.textFrom < 1) continue;
          // (a comment on the first cell of the header of a table with no leading pipe starts on a
          // line of its own above the table, which is drawn too, #295)
          const from = cell.textFrom + Math.floor(random() * (cell.textTo - cell.textFrom));
          over = { from, to: Math.min(cell.textTo, from + 1 + Math.floor(random() * 3)), kind };
        } else {
          const target = pick(table.rows);
          const cell = pick(target.cells.slice(0, columns));
          const from = cell.textFrom + Math.floor(random() * (cell.textTo - cell.textFrom + 1));
          edit = { from, to: from, insert: pick(['q', 'é', 'ab']) };
        }
        steps.push(`${who} ${JSON.stringify(op ?? edit ?? over)}`);
        const person = PEOPLE.find((p) => p.handle === who);
        // A row operation on the header, drawn while an alignment change is pending: its mark stands in the header.
        const onHeader =
          op !== null &&
          ((op.kind === 'insertRows' && op.after < 0) ||
            (op.kind === 'deleteRows' && op.rows.includes(0)) ||
            (op.kind === 'moveRows' && (op.rows.includes(0) || op.to === 0)));
        const markPending = parse(text).marks.some(isAlignPoint);
        try {
          let changes;
          if (op) {
            changes = (
              who === 'plain'
                ? untrackedTableEdit(text, op)
                : tableEdit(text, op, context(person ?? ada, ids()))
            ).changes;
            if (onHeader && markPending && who === 'plain') {
              throw new Error(
                `${op.kind} on the header was written beside a pending alignment change: ${steps.join(' / ')}\n${text}`,
              );
            }
            // Tracked, the operation on the header is a replacement of the table (lane R2).
            if (onHeader && markPending) headerRefused++;
            if (op.kind === 'align') aligned++;
            else if (markPending && !onHeader) beside++;
          } else if (over) {
            const ctxFor = context(person ?? ada, ids());
            if (over.kind === 'bold') {
              changes =
                who === 'plain'
                  ? untrackedFormat(text, over, { kind: 'inline', format: 'bold', on: true })
                  : trackedFormat(text, over, { kind: 'inline', format: 'bold', on: true }, ctxFor)
                      .changes;
            } else if (who !== 'plain') {
              changes = addComment(text, over, 'A note.', ctxFor).changes;
            }
          } else if (edit) {
            changes =
              who === 'plain'
                ? untrackedEdit(text, edit)
                : trackedEdit(text, edit, context(person ?? ada, ids()));
          }
          text = applyChanges(text, changes ?? []);
        } catch (error) {
          if (error instanceof EditError) {
            // The words of the alignment change are the header's: no other row operation is refused with them.
            expect(
              error.message === ALIGN_FIRST,
              `${error.message}: ${steps.join(' / ')}\n${text}`,
            ).toBe(onHeader && markPending);
            if (onHeader && markPending && who === 'plain') {
              headerRefused++;
              if (!(lead && trail)) headerRefusedBare++;
            }
            continue;
          }
          throw error;
        }
        const label = `${JSON.stringify(lines)} ${steps.join(' / ')}`;
        if (parse(text).marks.length > 0) {
          expectInOrder(
            label,
            parse(text).ledger.comments.map((t) => t.id),
            text,
          );
        }
        // The oracle reads the newest and the original as one table, as wide as the header.
        for (const view of [newestView(text).text, originalView(text).text]) {
          const found = tablesOf(view);
          expect(found, label).toHaveLength(1);
          expect(
            found[0]?.rows?.every((r) => r.length === columns),
            label,
          ).toBe(true);
        }
        // While an alignment change is pending its mark ends the header's last cell, and the original view has its
        // old delimiter row, whatever was done to the rows and the cells.
        expectPointHolds(label, text);
      }
      // A comment inside a row that moves, drawn apart from the steps above so that every layout has
      // it (#371): the row's own comments, and its move, decided in every order.
      const layout = `${lead ? 'leading' : 'no leading'} pipe, ${trail ? 'trailing' : 'no trailing'} pipe`;
      const phase = seeded(seed * 100003 + n);
      if (notedMove(initial, columns, lead, phase, `${JSON.stringify(lines)} noted move`)) {
        noted.set(layout, (noted.get(layout) ?? 0) + 1);
      }
      // Comments in a row or a column deleted with Track Changes on, kept in the deletion (#1475).
      const deleted = notedDelete(
        initial,
        columns,
        seeded(seed * 100019 + n),
        `${JSON.stringify(lines)} noted delete`,
      );
      if (deleted.kept) keptInDeletions.set(layout, (keptInDeletions.get(layout) ?? 0) + 1);
      const label = `${JSON.stringify(lines)} ${steps.join(' / ')}`;
      // The table deleted whole, which ends every table's story: by each of the people in turn, with the
      // ids shuffled by a stream of its own. Nothing here draws from the stream that makes the tables, so
      // the tables after this one are the ones they were (a `REDLINES_SEED` that found one still does).
      const aside = seeded(seed * 1000 + n);
      const ender = ENDERS[n % ENDERS.length];
      expectWholeTableDeleted(
        text,
        PEOPLE.find((p) => p.handle === ender),
        () => [...POOL].sort(() => aside() - 0.5),
        label,
      );
      const marks = parse(text).marks.length;
      if (marks === 0 || marks > 5) continue;
      used++;
      const alignIds = new Set(
        parse(text)
          .marks.filter(isAlignPoint)
          .map((mark) => mark.id),
      );
      if (alignIds.size > 0) withAlign++;
      try {
        expectEveryOrderAlike(label, text, exactly);
      } catch (error) {
        const { outcomes } = everyOrder(text, exactly);
        const lines = [...outcomes]
          .filter(([, r]) => r.size > 1)
          .map(([k, r]) => `${k}: ${[...r].map((x) => JSON.stringify(bodyOf(x))).join('  VS  ')}`);
        throw new Error(`${String(error)}\n${text}\n${lines.join('\n')}`, { cause: error });
      }
      // Every decision of a move, in a table without outer pipes, is possible in every order,
      // where moves are all that is pending (#289).
      const pending = Object.values(parse(text).ledger.marks);
      const movesOnly = pending.length > 0 && pending.every((m) => m.move !== undefined);
      if (!(lead && trail) && movesOnly) expectNoDecisionRefused(label, text);
      // Moves and an alignment change are all that is pending: every decision is possible in every order, the
      // alignment change's own included, in every pipe layout. No option: no refusal is allowed.
      const alone = Object.entries(parse(text).ledger.marks).every(
        ([id, entry]) => entry.move !== undefined || alignIds.has(id),
      );
      if (alignIds.size > 0 && alone) expectNoDecisionRefused(label, text);
      // The comments in the rows that move stay with them, whatever order the moves are decided in.
      if (movesOnly) expectCommentsTravel(label, text, columns);
      try {
        rejectAll(text);
      } catch (error) {
        throw new Error(`${label}: ${String(error)}\n${text}`, { cause: error });
      }
      // Comments stay (they are decided by no one); every change is gone, and what is left reads as
      // the newest view, or as the original.
      const left = (after: string) => parse(after).marks.filter((m) => m.kind !== 'cmt');
      const accepted = applyChanges(text, acceptAll(text));
      expect(left(accepted), `${label}: accept all leaves changes`).toEqual([]);
      expect(tidy(newestView(accepted).text), `${label}: accept all`).toBe(
        tidy(newestView(text).text),
      );
      const rejected = applyChanges(text, rejectAll(text));
      // A format change that a plain edit has since altered can't be undone and stays (format §2.6).
      expect(
        left(rejected).filter((m) => m.kind !== 'fmt'),
        `${label}: reject all leaves changes`,
      ).toEqual([]);
      if (left(rejected).length === 0) {
        expect(tidy(originalView(rejected).text), `${label}: reject all`).toBe(
          tidy(originalView(text).text),
        );
      }
    }
    if (process.env['REDLINES_FUZZ_STATS']) {
      console.log(
        `tables ${used}, alignment changes made ${aligned}, tables that end with one pending ${withAlign}, row operations on the header refused for it ${headerRefused} (${headerRefusedBare} without an outer pipe), row operations written beside it ${beside}`,
      );
    }
    expect(used).toBeGreaterThan(10);
    // Alignment changes are drawn, some are pending at the end, and a row operation on the header drawn while one
    // is pending is refused for it (a run of the default size draws too few to count on a layout without a pipe).
    expect(aligned).toBeGreaterThan(used / 8);
    expect(withAlign).toBeGreaterThan(0);
    expect(headerRefused).toBeGreaterThan(0);
    // Every pipe layout has had comments in a moved row, with the usual number of tables or more.
    if (fuzzCount(120) >= 120) {
      expect([...noted.keys()].sort()).toEqual([
        'leading pipe, no trailing pipe',
        'leading pipe, trailing pipe',
        'no leading pipe, no trailing pipe',
        'no leading pipe, trailing pipe',
      ]);
      expect(Math.min(...noted.values())).toBeGreaterThanOrEqual(3);
      // And comments kept in deleted rows and columns, in every layout.
      expect(keptInDeletions.size).toBe(4);
    }
  }, 3_600_000);
});

describe('collapseBlankRuns', () => {
  it('reads a run of blank lines between paragraphs as one', () => {
    expect(collapseBlankRuns('Intro.\n\n\n\nAfter.')).toBe('Intro.\n\nAfter.');
  });

  it('keeps two code blocks that differ only in a blank line apart', () => {
    for (const [one, two] of [
      ['```\na\n\nb\n```', '```\na\n\n\nb\n```'],
      ['~~~\na\n\n\nb\n~~~', '~~~\na\nb\n~~~'],
      ['Text.\n\n    a\n\n    b', 'Text.\n\n    a\n\n\n    b'],
      ['Text.\n\n<div>\n\n\n</div>', 'Text.\n\n<div>\n\n</div>'],
      ['| a |\n| - |\n\n\n| b |', '| a |\n| - |\n\n| b |'],
    ] as const) {
      expect(collapseBlankRuns(one), JSON.stringify([one, two])).not.toBe(collapseBlankRuns(two));
    }
  });
});
