// A tracked write beside a grid table (format §9.7, #2289): a replacement never takes another
// person's pending change into its old text, beside the table as in its cells, since accepting it
// would decide theirs. It is written around their mark, as in a cell (`widenedAtOnce`'s
// `theirsApart`), with the edit as §9.7 fits it beside the table. Where it can't be, the editor asks
// to make the edit without tracking (`GRID_TRACK`), or, where that would lose their change, whether
// to accept it first (`GRID_THEIRS`). Any other write stands as it is, and so does a write that is
// no replacement, or that has no grid table beside it: the check costs a key nothing there.

import { applyChanges } from './changes.ts';
import { isPandoc } from './dialect.ts';
import { widenedAtOnce } from './edits-widen.ts';
import { EditError } from './errors.ts';
import { GRID_TRACK, gridTableAt } from './grid-read.ts';
import { closedUnder, gridEdits, gridsStand } from './grid-table.ts';
import type { GridEdits } from './grid-table.ts';
import { parse } from './parse.ts';
import { maxOf, minOf } from './many.ts';
import { payloadMarksOf } from './payload-marks.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, MarkRange, Parsed, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

/** Why an edit beside a grid table is refused where its only replacement would take another
 * person's pending change into its old text, and the edit made without tracking would lose it: theirs
 * to accept or reject first. The editor asks whether to accept it (`pendingInTheWay`). */
export const GRID_THEIRS =
  "This edit beside a grid table would take in another person's pending change. Accept or reject it first.";

/**
 * `written`, where it takes no other person's pending change into the old text of a replacement or
 * no grid table is beside it; else the edits `wanted` makes (the edit as typed, or the format change
 * as Track Changes off makes it on the newest view, in the file's offsets) as one replacement of
 * their unit, written around the other person's marks.
 *
 * @throws EditError (`GRID_TRACK`) where no such replacement can be written, for the editor to ask;
 *   `GRID_THEIRS` where `untracked` (the edit made without tracking) would lose their change.
 */
export function besideGrid(
  text: string,
  ctx: EditContext,
  written: TrackedEdits,
  wanted: () => readonly TextChange[] | undefined,
  untracked: () => readonly TextChange[] | undefined,
): TrackedEdits {
  // Only a replacement or a deletion holds old text: any other write is let be at once.
  if (!isPandoc() || !written.changes.some((change) => HOLDS.test(change.insert))) return written;
  if (!besideTable(text, written.changes)) return written;
  const parsed = parse(text);
  const author = ctx.author.handle;
  if (!takesTheirs(parsed, text, written, author)) return written;
  let fitted: GridEdits | undefined;
  let edits: readonly TextChange[] | undefined;
  try {
    edits = wanted();
    // Beside a table, the edit as §9.7 fits it: the blank line between them kept.
    fitted = edits && gridEdits(text, edits);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
  const first = fitted?.edits ?? edits;
  // The same edit with a block it puts after a blank line put at the end of the line above it
  // instead: the unit there may be the one that holds it apart from their mark below.
  for (const each of first ? [first, endOfLineAbove(text, first)] : []) {
    if (!each) continue;
    let around: TrackedEdits | undefined;
    try {
      const made = widenedAtOnce(text, each, ctx, false, false, true);
      around = made && closedUnder(made, text);
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    if (
      around &&
      tablesStand(text, around, fitted, untracked) &&
      !takesTheirs(parsed, text, around, author)
    ) {
      return around;
    }
  }
  const harm = untrackedHarm(parsed, text, untracked, author);
  if (harm && 'decides' in harm) throw new EditError(GRID_THEIRS, 'no-legal-placement');
  if (harm) throw new EditError(`${GRID_TRACK} ${harm.words}`, 'no-legal-placement');
  throw new EditError(GRID_TRACK, 'no-legal-placement');
}

/**
 * `edits`, one insertion of a block and the blank line after it (`x⏎⏎`) at the start of a line after
 * a blank line, as the same text inserted at the end of the line above the blank line (`⏎⏎x`): the
 * file it makes is the same. Undefined for any other edits.
 */
function endOfLineAbove(
  text: string,
  edits: readonly TextChange[],
): readonly TextChange[] | undefined {
  const [edit] = edits;
  if (edits.length !== 1 || !edit || edit.from !== edit.to || !/\n\n$/.test(edit.insert)) {
    return undefined;
  }
  if (!text.endsWith('\n\n', edit.from) || text.endsWith('\n\n\n', edit.from)) return undefined;
  const at = edit.from - 2;
  return [{ from: at, to: at, insert: `\n\n${edit.insert.slice(0, -2)}` }];
}

/** An insert that opens a replacement or a deletion, or holds a marker as old text. */
const HOLDS = /<!--(?:sub|del) |<!-\\-/;

/** A line of white space and quote markers only. */
const BLANK = /^[ \t>]*\r?$/;

/**
 * Whether a grid table is beside the changes: in the blocks they touch, or in the block right before
 * or after them, in the text or in the old text of a pending change there. Read on those lines only.
 */
function besideTable(text: string, changes: readonly TextChange[]): boolean {
  const from = minOf(changes.map((change) => change.from));
  const to = maxOf(changes.map((change) => change.to));
  const start = blockEdge(text, from, -1);
  const end = blockEdge(text, to, 1);
  const near = text.slice(start, end);
  if (!near.includes('+-')) return false;
  for (let at = start; at < end;) {
    if (gridTableAt(text, at)) return true;
    const next = text.indexOf('\n', at);
    if (next === -1) break;
    at = next + 1;
  }
  // A table in the old text of a pending change beside them.
  return near.includes('<!--') && holdsGridTable(originalView(near).text);
}

/** The start (`dir` -1) of the block before the one at `pos`, or the end (1) of the block after it:
 * past the lines of its own block, the blank lines, and the lines of the next block. */
function blockEdge(text: string, pos: number, dir: -1 | 1): number {
  let line = dir < 0 ? text.lastIndexOf('\n', pos - 1) + 1 : pos;
  const lineAt = (from: number) => {
    const end = text.indexOf('\n', from);
    return text.slice(from, end === -1 ? text.length : end);
  };
  const step = (from: number): number | undefined => {
    if (dir < 0) return from === 0 ? undefined : text.lastIndexOf('\n', from - 2) + 1;
    const end = text.indexOf('\n', from);
    return end === -1 ? undefined : end + 1;
  };
  // Its own block, the blank lines after it, the next block.
  for (const blank of [false, true, false]) {
    for (;;) {
      const next = step(line);
      if (next === undefined || BLANK.test(lineAt(next)) !== blank) break;
      line = next;
    }
  }
  if (dir < 0) return line;
  const end = text.indexOf('\n', line);
  return end === -1 ? text.length : end + 1;
}

/** Whether a grid table starts at any line of `text`. */
function holdsGridTable(text: string): boolean {
  for (let at = 0; ;) {
    if (gridTableAt(text, at)) return true;
    const end = text.indexOf('\n', at);
    if (end === -1) return false;
    at = end + 1;
  }
}

/**
 * Whether the tables stand in the file the write makes: each one the fitted edits name, where it was,
 * and in its newest view as many as the edit made without tracking leaves. A key at a rule's end is
 * never written into the rule.
 */
function tablesStand(
  text: string,
  written: TrackedEdits,
  fitted: GridEdits | undefined,
  untracked: () => readonly TextChange[] | undefined,
): boolean {
  const after = applyChanges(text, written.changes);
  if (fitted && !gridsStand(text, after, fitted.tables)) return false;
  let off: string;
  try {
    const edits = untracked();
    if (!edits) return true;
    off = applyChanges(text, edits);
  } catch (error) {
    if (error instanceof EditError) return true;
    throw error;
  }
  return tablesIn(newestView(after).text) === tablesIn(newestView(off).text);
}

/** How many grid tables `text` holds. */
function tablesIn(text: string): number {
  let n = 0;
  for (let at = 0; ;) {
    const table = gridTableAt(text, at);
    if (table) n++;
    const end = text.indexOf('\n', table ? Math.max(at, table.to - 1) : at);
    if (end === -1) return n;
    at = end + 1;
  }
}

/** The ids of other people's pending marks in `parsed`. */
const theirsOf = (parsed: Parsed, author: string) =>
  new Set(parsed.marks.filter((mark) => mark.entry.by !== author).map((mark) => mark.id));

/**
 * Whether a write holds another person's pending mark, outside any payload in `text`, in the old
 * text of a replacement: a change of theirs anywhere there, or a comment or highlight of theirs that
 * the new text no longer holds.
 */
function takesTheirs(parsed: Parsed, text: string, written: TrackedEdits, author: string): boolean {
  const theirs = theirsOf(parsed, author);
  if (theirs.size === 0) return false;
  let after: Parsed;
  try {
    after = parse(applyChanges(text, written.changes));
  } catch {
    return false;
  }
  const outside = new Set(after.marks.map((mark) => mark.id));
  return payloadMarksOf(after).some(
    ({ mark }) =>
      theirs.has(mark.id) && ((mark.kind !== 'cmt' && mark.kind !== 'hl') || !outside.has(mark.id)),
  );
}

/**
 * What the edit made without tracking (`untracked`) does to another person's work, for the question
 * that offers it: `decides` where it would lose a pending change of theirs or part it in two, which
 * is theirs to accept or reject first (`GRID_THEIRS`); the words that name what it does where it
 * removes their highlight or comment, or changes the text of a pending change of theirs; undefined
 * where it leaves their work as it was, or can't be made.
 */
function untrackedHarm(
  parsed: Parsed,
  text: string,
  untracked: () => readonly TextChange[] | undefined,
  author: string,
): { decides: true } | { words: string } | undefined {
  const theirs = parsed.marks.filter((mark) => mark.entry.by !== author);
  if (theirs.length === 0) return undefined;
  let made: string;
  let after: Parsed;
  try {
    const edits = untracked();
    if (!edits) return undefined;
    made = applyChanges(text, edits);
    after = parse(made);
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
  const before = new Set(parsed.marks.map((mark) => mark.id));
  const byId = new Map(after.marks.map((mark) => [mark.id, mark]));
  const isChange = (kind: string) => kind !== 'cmt' && kind !== 'hl';
  // A pending change of theirs gone, or parted into a new mark of theirs: deciding it.
  if (theirs.some((mark) => isChange(mark.kind) && !byId.has(mark.id))) return { decides: true };
  if (after.marks.some((mark) => mark.entry.by !== author && !before.has(mark.id)))
    return { decides: true };
  const name = (handle: string) =>
    parsed.ledger.people.find((person) => person.handle === handle)?.name ?? handle;
  const gone = theirs.find((mark) => !byId.has(mark.id));
  if (gone) {
    const what = gone.kind === 'hl' ? 'highlight' : 'comment';
    return { words: `Making it without tracking also removes ${name(gone.entry.by)}'s ${what}.` };
  }
  const words = (of: string, mark: MarkRange) =>
    mark.segments.map((segment) => of.slice(segment.content.from, segment.content.to)).join('');
  const changed = theirs.find((mark) => {
    const now = byId.get(mark.id)!;
    return (
      isChange(mark.kind) &&
      (words(text, mark) !== words(made, now) || mark.payload !== now.payload)
    );
  });
  if (changed) {
    const what = KIND_WORDS[changed.kind] ?? 'change';
    return {
      words: `Making it without tracking also changes the text of ${name(changed.entry.by)}'s pending ${what}.`,
    };
  }
  return undefined;
}

/** A kind of mark in the question's words. */
const KIND_WORDS: Partial<Record<string, string>> = {
  ins: 'insertion',
  del: 'deletion',
  sub: 'replacement',
  fmt: 'format change',
  split: 'line break',
};
