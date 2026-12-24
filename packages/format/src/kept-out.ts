// A key whose write takes another person's pending change into a replacement's old text (format
// §3.12) is written, where it can be, so that their change stays out of it (#2383, #2448): the same
// insertion at another place that gives the same text, or the unit alone. Kept only where it holds
// up as #2411's write of a block command does.

import { blankAfter, blankBefore } from './blank-lines.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { theirsOutRead, widenedAtOnce } from './edits-widen.ts';
import { readHtmlExactly } from './micromark-read.ts';
import { normalizeLedger } from './ledger-order.ts';
import { setLedger } from './ledger-write.ts';
import { maxOf, minOf } from './many.ts';
import { parse } from './parse.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, MarkRange, Parsed, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';
import { accept, reject } from './decide.ts';
import { Untrackable, ordersDifferNear, ordersReadNear } from './widen.ts';

/** Whether `changes` take a mark of another person's out of the file's marks: into the old text of
 * a replacement, where it is decided with it. */
function takesTheirsIn(text: string, changes: readonly TextChange[], author: string): boolean {
  const theirs = parse(text).marks.filter((mark) => mark.entry.by !== author);
  if (theirs.length === 0) return false;
  const after = new Set(parse(applyChanges(text, changes)).marks.map((mark) => mark.id));
  return theirs.some((mark) => !after.has(mark.id));
}

/** Whether the newest views of `a` and `b` read alike to the judge (format §12): the white space
 * that a replacement's closer can leave at a line's end, or a blank line more, reads as nothing.
 * Only the top-level blocks where they differ are read, the same stretch of each: the text around
 * them is the same, and is read alike in both. */
function readAlike(a: string, b: string): boolean {
  const one = newestView(a).text;
  const two = newestView(b).text;
  if (one === two) return true;
  let start = 0;
  while (start < one.length && start < two.length && one[start] === two[start]) start++;
  let end = 0;
  while (
    end < one.length - start &&
    end < two.length - start &&
    one[one.length - 1 - end] === two[two.length - 1 - end]
  ) {
    end++;
  }
  // Back to a blank line before a line at the left edge, and on to one after the stretch.
  const leftEdge = (text: string, at: number) =>
    /\S/.test(text[at] ?? '') && !/[ \t>]/.test(text[at] ?? '');
  const before = (text: string, at: number) => {
    for (let blank = blankBefore(text, at); blank; blank = blankBefore(text, blank.from - 1)) {
      if (blank.from > 0 && leftEdge(text, blank.to)) return blank.to;
      if (blank.from <= 0) break;
    }
    return 0;
  };
  const after = (text: string, at: number) => {
    for (let blank = blankAfter(text, at); blank; blank = blankAfter(text, blank.to - 1)) {
      if (leftEdge(text, blank.to)) return blank.from;
    }
    return text.length;
  };
  const from = Math.min(before(one, start), before(two, start));
  const tail = Math.max(
    after(one, one.length - end) - one.length,
    after(two, two.length - end) - two.length,
  );
  return (
    readHtmlExactly(one.slice(from, one.length + tail)) ===
    readHtmlExactly(two.slice(from, two.length + tail))
  );
}

/**
 * The places an insertion of `insert` at `at` gives the same text at: past each character of the
 * text after it that the insertion starts with, and before each of the text before it that it ends
 * with, nearest first.
 */
export function slides(text: string, at: number, insert: string): TextChange[] {
  const found: TextChange[] = [];
  for (let k = 1; k <= insert.length; k++) {
    if (text[at + k - 1] !== insert[k - 1]) break;
    found.push({ from: at + k, to: at + k, insert: insert.slice(k) + insert.slice(0, k) });
  }
  for (let k = 1; k <= insert.length; k++) {
    if (text[at - k] !== insert[insert.length - k]) break;
    const cut = insert.length - k;
    found.push({ from: at - k, to: at - k, insert: insert.slice(cut) + insert.slice(0, cut) });
  }
  return found;
}

/**
 * Where the write of an edit takes another person's pending marks into a replacement's old text
 * (format §3.12), a write of the same edit that leaves them out (#2383, #2448), if one exists:
 * - the same insertion at another of its places (`slides`), written as `write` writes an edit;
 * - the unit alone, never the block beside it, as a grid table's is (`widenedAtOnce`'s
 *   `theirsApart`, #2278), which writes a line break that loosens a tight item as a replacement of
 *   the item's lines that leaves their mark below it.
 * Kept only where it folds no mark, reads as the first write's newest view, leaves the original
 * view as it was, and reads alike in every order of decisions (`keepsTheirsOut`, as #2411's does);
 * undefined elsewhere, and the first write stands. `again` draws the ids the first write drew.
 */
export function keptOut(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  written: TrackedEdits,
  write: (text: string, edits: readonly TextChange[], ctx: EditContext) => TrackedEdits,
  again: () => EditContext,
): TrackedEdits | undefined {
  if (!outOn) return undefined;
  // A mark taken into a payload is escaped there, with its id: a write with no escaped marker of
  // theirs folds nothing, and every other key pays only this.
  const parsed = parse(text);
  const theirs = parsed.marks.filter((mark) => mark.entry.by !== ctx.author.handle);
  if (!escapes(written.changes, theirs)) return undefined;
  // Everything else is tried and read on the blocks around the edit alone, with the ledger: a key
  // in a long file costs what it costs in a short one (`excerptOf`).
  const part = excerptOf(text, parsed, [...edits, ...written.changes]);
  if (!part) return keptOutIn(text, edits, ctx, written, write, again);
  const shift = (list: readonly TextChange[]) =>
    list.map((change) => ({
      ...change,
      from: part.toExcerpt(change.from),
      to: part.toExcerpt(change.to),
    }));
  const local = shift(edits);
  try {
    const first = write(part.text, local, again());
    const kept = keptOutIn(part.text, local, ctx, first, write, again);
    if (!kept) return undefined;
    // The ids it drew are new in the whole file too.
    const ids = new Set(parsed.marks.map((mark) => mark.id));
    if (kept.markIds.some((id) => ids.has(id))) return undefined;
    // The body's changes are the excerpt's, in the file's offsets. The ledger is the file's, with
    // the entries the excerpt's write gave its new and changed marks (and its people): the
    // excerpt's own ledger leaves out the marks of the rest of the file.
    const body = kept.changes
      .filter((change) => change.from < part.ledgerAt)
      .map((change) => ({ ...change, from: part.toFile(change.from), to: part.toFile(change.to) }));
    const written = parse(applyChanges(part.text, kept.changes)).ledger;
    const marks = { ...parsed.ledger.marks };
    for (const id of [...kept.markIds, ...kept.extendedIds]) {
      const entry = written.marks[id];
      if (entry) marks[id] = entry;
    }
    const known = new Set(parsed.ledger.people.map((person) => person.handle));
    const people = [
      ...parsed.ledger.people,
      ...written.people.filter((person) => !known.has(person.handle)),
    ];
    const bodyAfter = applyChanges(text, body);
    let delta = 0;
    for (const change of body) delta += change.insert.length - (change.to - change.from);
    const ledgerChanges = setLedger(
      bodyAfter,
      normalizeLedger(bodyAfter, { ...parsed.ledger, people, marks }),
    ).map((change) => ({ ...change, from: change.from - delta, to: change.to - delta }));
    const changes = [...body, ...ledgerChanges];
    // Every mark of the file stands after it, with its entry.
    const after = parse(applyChanges(text, changes));
    const standing = new Set(after.marks.map((mark) => mark.id));
    if (!parsed.marks.every((mark) => standing.has(mark.id))) return undefined;
    if (parsed.marks.some((mark) => !after.ledger.marks[mark.id])) return undefined;
    return { ...kept, changes };
  } catch (error) {
    if (!(error instanceof EditError) && !(error instanceof Untrackable)) throw error;
    return undefined;
  }
}

/** Whether `changes` escape a marker of one of `theirs` into a payload. */
function escapes(changes: readonly TextChange[], theirs: readonly MarkRange[]): boolean {
  return changes.some(
    (change) =>
      change.insert.includes('<!-\\-') && theirs.some((mark) => change.insert.includes(mark.id)),
  );
}

/** `keptOut` on a text, `written` its first write. */
function keptOutIn(
  text: string,
  edits: readonly TextChange[],
  ctx: EditContext,
  written: TrackedEdits,
  write: (text: string, edits: readonly TextChange[], ctx: EditContext) => TrackedEdits,
  again: () => EditContext,
): TrackedEdits | undefined {
  const theirs = parse(text).marks.filter((mark) => mark.entry.by !== ctx.author.handle);
  if (!escapes(written.changes, theirs)) return undefined;
  if (!takesTheirsIn(text, written.changes, ctx.author.handle)) return undefined;
  const first = applyChanges(text, written.changes);
  const original = originalView(text).text;
  const holds = (done: TrackedEdits | undefined): done is TrackedEdits => {
    if (!done || done.changes.length === 0 || escapes(done.changes, theirs)) return false;
    const file = applyChanges(text, done.changes);
    // A place where the insertion is white space that no view shows may write it untracked.
    if (originalView(file).text !== original) return false;
    if (!readAlike(file, first)) return false;
    if (takesTheirsIn(text, done.changes, ctx.author.handle)) return false;
    // Where the stretch has more marks than are read, other people's plain marks are decided first
    // (#2087); never where it reads otherwise.
    const read = theirsOutRead(text, done.changes);
    if (read === 'otherwise') return false;
    return read === 'alike' || keepsTheirsOutPlain(text, done.changes, ctx.author.handle);
  };
  const tries: (() => TrackedEdits | undefined)[] = [];
  const [edit] = edits;
  if (edits.length === 1 && edit && edit.from === edit.to && edit.insert !== '') {
    // The place past all of the text it repeats first: there it is the same insertion again.
    const placed = slides(text, edit.from, edit.insert).sort(
      (x, y) => Math.abs(y.from - edit.from) - Math.abs(x.from - edit.from),
    );
    // Not a hard break's line break (Shift-Return after a backslash): slid past the backslash, it
    // leaves a split whose next key widens over the block after it, as no question asks (#2338).
    if (!/\\\r?\n/.test(edit.insert)) {
      for (const slid of placed) tries.push(() => write(text, [slid], again()));
    }
    // An emphasis delimiter that no form may write next to a marker (format §3.1, rule 5) is
    // written as a letter would be, and put back: kept only where every order reads alike, below.
    const stand = standIn(edit.insert);
    if (stand && !emphasisNear(text, edit.from)) {
      tries.push(() => stand.back(write(text, [{ ...edit, insert: stand.insert }], again())));
    }
  }
  tries.push(() => widenedAtOnce(text, edits, again(), false, false, true));
  for (const attempt of tries) {
    try {
      const done = attempt();
      if (holds(done)) return done;
    } catch (error) {
      if (!(error instanceof EditError) && !(error instanceof Untrackable)) throw error;
    }
  }
  return undefined;
}

/**
 * `theirsOutRead`'s 'unread', read again with other people's plain marks decided first (#2087):
 * an insertion, deletion or replacement on one line whose texts are letters, digits and spaces,
 * with letters, digits or spaces next to its markers, after a letter on its line, not next to the
 * changes, and on a line with no `<`, `[`, `&`, `@` or `www.` before it. Such a mark reads the same
 * accepted or rejected: no block or span starts or ends at it. The stretch is read with all of them
 * accepted, then with all of them rejected, and the rest in every order each time. False where
 * there are none such, or either reads otherwise.
 */
function keepsTheirsOutPlain(
  text: string,
  changes: readonly TextChange[],
  author: string,
): boolean {
  const start = applyChanges(text, changes);
  const end = parse(text).ledgerRange?.from ?? Infinity;
  const body = changes.filter((change) => change.from < end);
  if (body.length === 0) return true;
  const at = minOf(body.map((change) => change.from));
  let shift = 0;
  for (const change of body) shift += change.insert.length - (change.to - change.from);
  const to0 = maxOf(body.map((change) => change.to)) + shift;
  const from0 = blankBefore(start, Math.max(0, at - 2))?.from ?? 0;
  const before = new Set(parse(text).marks.map((mark) => mark.id));
  const plain = (mark: MarkRange) => {
    const segment = mark.segments[0];
    if (mark.entry.by === author) return false;
    if (!before.has(mark.id) || mark.segments.length !== 1 || !segment) return false;
    if (mark.kind !== 'ins' && mark.kind !== 'del' && mark.kind !== 'sub') return false;
    const a = segment.open.from;
    const b = (segment.close ?? segment.open).to;
    if (b < from0 || a > to0) return false;
    // Not next to the changes.
    if (b >= at - 1 && a <= to0 + 1) return false;
    // After a letter on its line: digits alone could start a list item (`123456789.`). And not
    // where a tag, a link, an entity, an address or an autolink could take it in.
    const line = start.slice(start.lastIndexOf('\n', a - 1) + 1, a).replace(/<!--[\s\S]*?-->/g, '');
    if (!/\p{L}/u.test(line) || /[<[&@]|www\./i.test(line)) return false;
    const words = `${start.slice(segment.content.from, segment.content.to)}${mark.payload ?? ''}`;
    if (!/^[\p{L}\p{N} ]*$/u.test(words)) return false;
    const sides = `${start[a - 1] ?? ''}${start[b] ?? ''}`;
    return /^[\p{L}\p{N} ]*$/u.test(sides);
  };
  const settled = parse(start).marks.filter(plain);
  if (settled.length === 0) return false;
  for (const decide of [accept, reject]) {
    let file = start;
    let from = from0;
    let to = to0;
    for (const mark of settled) {
      const decided = decide(file, mark.id);
      const markFrom = minOf(decided.map((change) => change.from));
      let moved = 0;
      for (const change of decided) moved += change.insert.length - (change.to - change.from);
      file = applyChanges(file, decided);
      if (markFrom < from) from += moved;
      to += moved;
    }
    if (ordersReadNear(file, from, to) !== 'alike' || ordersDifferNear(file, from, to))
      return false;
  }
  return true;
}

/**
 * Whether a delimiter, or anything that could start a code span, stands in the blocks around `at`:
 * from the block before the one `at` is in to the block after it, markers and payloads included.
 * Where none does, a delimiter written beside a marker there has nothing to pair with in any order
 * of deciding, which the orders read near the edit don't see when a split's break parts them (#2087).
 */
function emphasisNear(text: string, at: number): boolean {
  const end = parse(text).ledgerRange?.from ?? text.length;
  let from = at;
  for (let n = 0; n < 2 && from > 0; n++) from = blankBefore(text, from - 1)?.from ?? 0;
  let to = at;
  for (let n = 0; n < 2 && to < end; n++) {
    const found = blankAfter(text, to + 1)?.from;
    to = found === undefined || found > end ? end : found;
  }
  return /[*_~`]/.test(text.slice(from, to));
}

/**
 * `insert`, one run of one emphasis delimiter (`*`, `_`, `~`), as letters, and `back`, which puts the
 * delimiters back in a write of it: where its text stands once outside the markers of the write,
 * else undefined. Undefined where `insert` holds no delimiter, or the letter.
 */
function standIn(
  insert: string,
): { insert: string; back: (done: TrackedEdits) => TrackedEdits | undefined } | undefined {
  // One run of one delimiter alone: two runs, or text with them, could pair with each other.
  if (!/^(?:\*+|_+|~+)$/.test(insert)) return undefined;
  const stood = insert.replace(/[*_~]/g, 'q');
  const back = (done: TrackedEdits): TrackedEdits | undefined => {
    const found: [number, number][] = [];
    done.changes.forEach((change, i) => {
      const comments = [...change.insert.matchAll(/<!--[\s\S]*?-->/g)].map(
        (m) => [m.index, m.index + m[0].length] as const,
      );
      for (
        let at = change.insert.indexOf(stood);
        at !== -1;
        at = change.insert.indexOf(stood, at + 1)
      ) {
        if (!comments.some(([a, b]) => a < at + stood.length && at < b)) found.push([i, at]);
      }
    });
    const [only, more] = found;
    if (!only || more) return undefined;
    const [i, at] = only;
    const changes = done.changes.map((change, j) =>
      j === i
        ? {
            ...change,
            insert: change.insert.slice(0, at) + insert + change.insert.slice(at + stood.length),
          }
        : change,
    );
    return { ...done, changes };
  };
  return { insert: stood, back };
}

/** A line that starts a block at the top level and no list, quote, fence, table or HTML: the text
 * above it ends there for every reader. */
const PLAIN_START = /^(?![ \t>|<[:`~#]|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|$)/;

/**
 * The top-level blocks around `changes` (offsets of `text`, the file's line breaks LF), from the
 * block before the first one they touch to the block after the last, each starting at a plain line
 * after a blank line, with the ledger after them: a file of its own that reads them as the whole
 * file does, where no fence, comment or mark runs across its edges. Undefined where there is none
 * such, or the file is short enough to be read whole.
 */
function excerptOf(
  text: string,
  parsed: Parsed,
  changes: readonly TextChange[],
):
  | {
      text: string;
      toExcerpt: (at: number) => number;
      toFile: (at: number) => number;
      ledgerAt: number;
    }
  | undefined {
  const ledger = parsed.ledgerRange;
  if (!ledger || ledger.from < 20_000) return undefined;
  // The file's own line breaks; a file that mixes them is read whole.
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (eol === '\r\n' ? /\r(?!\n)|(?<!\r)\n/.test(text) : text.includes('\r')) return undefined;
  const body = changes.filter((change) => change.from < ledger.from);
  if (body.length === 0) return undefined;
  const low = minOf(body.map((change) => change.from));
  const high = maxOf(body.map((change) => change.to));
  const plainAt = (at: number) =>
    PLAIN_START.test(text.slice(at, text.indexOf('\n', at)).replace(/\r$/, ''));
  // A start at or before `at`, `blocks` blocks back.
  const back = (at: number, blocks: number) => {
    let found = 0;
    for (let blank = blankBefore(text, at - 1); blank; blank = blankBefore(text, blank.from - 1)) {
      if (plainAt(blank.to) && ++found === blocks) return blank.to;
      if (blank.from <= 0) break;
    }
    return 0;
  };
  const on = (at: number, blocks: number) => {
    let found = 0;
    for (
      let blank = blankAfter(text, at);
      blank && blank.from < ledger.from;
      blank = blankAfter(text, blank.to - 1)
    ) {
      if (plainAt(blank.to) && ++found === blocks) return blank.from;
    }
    // Fewer blocks than that before the ledger: to the body's end.
    let last = ledger.from;
    while (last > at && /\s/.test(text[last - 1] ?? '')) last--;
    return last;
  };
  const from = back(low, 2);
  const to = on(high, 2);
  if (to === undefined || to - from > ledger.from / 2) return undefined;
  const above = text.slice(0, from);
  if (opens(above) || opens(text.slice(from, to))) return undefined;
  const across = (at: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some((s) => s.open.from < at && (s.close?.to ?? s.open.to) > at),
    );
  if (across(from) || across(to)) return undefined;
  // The blocks, the blank line after them (`to` is where it starts), and the ledger.
  const head = text.slice(from, to);
  const ledgerAt = head.length + 2 * eol.length;
  return {
    text: `${head}${eol}${eol}${text.slice(ledger.from)}`,
    toExcerpt: (at) => (at >= ledger.from ? ledgerAt + (at - ledger.from) : at - from),
    toFile: (at) => (at >= ledgerAt ? ledger.from + (at - ledgerAt) : at + from),
    ledgerAt,
  };
}

/** Whether text can leave a block open below it: an odd number of fences, raw HTML that runs past
 * a blank line, or a comment that isn't closed. */
function opens(above: string): boolean {
  const fences = above.match(/^[ \t>]*(?:`{3,}|~{3,})/gm) ?? [];
  if (fences.length % 2 === 1) return true;
  return (
    /<(?:pre|script|style|textarea)\b|<\?|<![A-Za-z[]/i.test(above) ||
    above.split('<!--').length !== above.split('-->').length
  );
}

/** Whether a key's write that folds another person's marks tries the writes that leave them out
 * (#2383, #2448); off only in a test that compares with the writes before it. */
let outOn = true;

/** `run` as keys were written before #2383 and #2448: for the differential that holds it. */
export function withoutKeptOut<T>(run: () => T): T {
  const was = outOn;
  outOn = false;
  try {
    return run();
  } finally {
    outOn = was;
  }
}
