// A change on disk made outside the window (#1352): another editor, git, a sync service, or an agent
// writing the file. While the window has unsaved edits, what changed from the text it last saved to
// the file's new text comes in as tracked changes by its writer, and the unsaved edits stay on top
// (docs/research/multiuser.md §4.8). This module makes the first half: the file's new text with its
// plain edits written as suggestions. `rebaseAgentEdit` then places that on the window's text.
//
// The writer's change is read as a diff of the two files, split in two:
// - what touches markup (a marker, an HTML comment, the ledger) is someone's tracked work or their
//   decisions, already in the file in their name: it comes in as it was written;
// - the rest is plain text, which no one tracked: it is written again as a `str_replace` of the
//   newest view, as an agent's is, by the agent the new marks name or, when no one is named, by
//   `unknown` ("Changed on disk", format §2.4).
//
// A plain edit the tracked write refuses (front matter, a construct that takes no marker) comes in
// as it was written. The result must read as the file does (its newest view) and have no more
// problems than it: otherwise the file's text is the change, as written.

import {
  applyChanges,
  EditError,
  newestView,
  parse,
  rejectMarks,
  suggestReplace,
  type MarkdownDialect,
  type Person,
  type TextChange,
  type Time,
} from '@redlines/format';
import { lineChanges } from '../diff.ts';
import { bodyOf, rebaseAgentEdit } from './agent-rebase.ts';

/** The name the plain part of a change on disk is credited to when no one is named. */
export const CHANGED_ON_DISK_NAME = 'Changed on disk';

/** Whoever wrote a change on disk that names no one: format §2.4's `unknown`. */
const ON_DISK: Person = { handle: 'unknown', name: CHANGED_ON_DISK_NAME };

export interface OutsideChangeOptions {
  /** When the change came in, for its marks; now, to the minute, by default. */
  time?: Time;
  dialect?: MarkdownDialect;
  /** Random bytes for new ids; tests give a fixed source. */
  random?: (n: number) => Uint8Array;
}

export interface OutsideChange {
  /** The file's new text, its plain edits written as tracked changes: what to place, from `base`. */
  text: string;
  /**
   * Who the change is by, as people read it: the one person its new marks, comments and replies
   * name, or "Changed on disk".
   */
  writer: string;
  /** How many marks the change brings (suggestions, its own and those it wrote as such). */
  marks: number;
  /** How many of its plain edits come in as they were written, untracked: the write refused them. */
  untracked: number;
}

/** A span of the text that is markup: an HTML comment, which every marker and the ledger is. */
interface Span {
  from: number;
  to: number;
}

function commentSpans(text: string): Span[] {
  const spans: Span[] = [];
  const pattern = /<!--[\s\S]*?(?:-->|$)/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    spans.push({ from: match.index, to: match.index + match[0].length });
  }
  return spans;
}

const hasCommentSyntax = (text: string) => text.includes('<!--') || text.includes('-->');

/** The words, markers and other characters of a text, as a diff of a changed line compares them. */
const TOKEN = /<!--[\s\S]*?(?:-->|$)|[\p{L}\p{N}_]+|[\s\S]/gu;

/** How far apart two changes may be, in characters, to be compared as one stretch. */
const NEAR = 240;

/** Past this many pairs of tokens a changed stretch is kept whole. */
const MAX_PAIRS = 250_000;

/**
 * `change` of `text`, which holds markup, cut into the changes of a token diff: the plain words
 * edited around a marker are changes of their own, and the marker's change is another.
 */
function refined(text: string, change: TextChange): TextChange[] {
  const removed = text.slice(change.from, change.to);
  if (!hasCommentSyntax(removed) && !hasCommentSyntax(change.insert)) return [change];
  const a = removed.match(TOKEN) ?? [];
  const b = change.insert.match(TOKEN) ?? [];
  if (a.length * b.length > MAX_PAIRS) return [change];
  // The heaviest common subsequence, from the ends: a marker weighs more than all the words, so that
  // the markers on both sides are matched first, and the words between them after.
  const weight = (token: string) => (token.startsWith('<!--') ? 1 + a.length + b.length : 1);
  const width = b.length + 1;
  const common = new Float64Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] =
        a[i] === b[j]
          ? common[(i + 1) * width + j + 1]! + weight(a[i]!)
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const out: TextChange[] = [];
  let i = 0;
  let j = 0;
  let at = change.from;
  let pending: TextChange | null = null;
  const flush = () => {
    if (pending) out.push(pending);
    pending = null;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      at += a[i]!.length;
      i++;
      j++;
    } else if (
      j < b.length &&
      (i === a.length || common[i * width + j + 1]! > common[(i + 1) * width + j]!)
    ) {
      pending ??= { from: at, to: at, insert: '' };
      pending.insert += b[j]!;
      j++;
    } else {
      pending ??= { from: at, to: at, insert: '' };
      at += a[i]!.length;
      pending.to = at;
      i++;
    }
  }
  flush();
  return out;
}

/**
 * The changes from `base` to `disk`: the body's, each as the line diff finds it and cut around
 * markup, and the ledger's, as one.
 */
function changesOf(base: string, disk: string): TextChange[] {
  const baseBody = bodyOf(base);
  const diskBody = bodyOf(disk);
  // Changes near one another, one of which holds markup, are one stretch for the token diff: a line
  // diff can cut an edit around a marker into two that each hold some of it.
  const joined: TextChange[] = [];
  const markup = (change: TextChange) =>
    hasCommentSyntax(change.insert) || hasCommentSyntax(baseBody.slice(change.from, change.to));
  for (const change of lineChanges(baseBody, diskBody)) {
    const last = joined.at(-1);
    if (last && change.from - last.to <= NEAR && (markup(last) || markup(change))) {
      last.insert += baseBody.slice(last.to, change.from) + change.insert;
      last.to = change.to;
    } else {
      joined.push({ ...change });
    }
  }
  const out = joined.flatMap((change) => refined(baseBody, change));
  const rest = disk.slice(diskBody.length);
  if (base.slice(baseBody.length) !== rest) {
    out.push({ from: baseBody.length, to: base.length, insert: rest });
  }
  return out;
}

/** Whether a change touches markup: it has some, or reaches into a comment of the text it changes. */
function touchesMarkup(change: TextChange, base: string, spans: readonly Span[]): boolean {
  if (hasCommentSyntax(base.slice(change.from, change.to)) || hasCommentSyntax(change.insert)) {
    return true;
  }
  return spans.some((span) =>
    change.from === change.to
      ? span.from < change.from && change.from < span.to
      : span.from < change.to && change.from < span.to,
  );
}

function occurrences(text: string, needle: string): number {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0 && n < 2; at = text.indexOf(needle, at + 1)) n++;
  return n;
}

/**
 * The plain `changes` of the source, near one another, written as one suggestion by `author` on
 * `text`: a `str_replace` of the lines of the newest view that hold them, as few as make the old
 * string unique, which the format compares word by word, as it does an agent's. Null when the place
 * of one in the view isn't plain text, or the tracked write refuses them.
 */
function suggested(
  text: string,
  changes: readonly TextChange[],
  author: Person,
  options: OutsideChangeOptions,
): string | null {
  const view = newestView(text);
  const shown = view.text;
  const placed: TextChange[] = [];
  for (const change of changes) {
    const from = view.map.fromSource(change.from);
    const to = view.map.fromSource(change.to);
    if (shown.slice(from, to) !== text.slice(change.from, change.to)) return null;
    placed.push({ from, to, insert: change.insert });
  }
  const first = placed[0]!;
  const last = placed.at(-1)!;
  let start = shown.lastIndexOf('\n', first.from - 1) + 1;
  let end = shown.indexOf('\n', last.to);
  if (end < 0) end = shown.length;
  while (occurrences(shown, shown.slice(start, end)) > 1) {
    if (start === 0 && end === shown.length) return null;
    start = start === 0 ? 0 : shown.lastIndexOf('\n', start - 2) + 1;
    const next = shown.indexOf('\n', end + 1);
    end = end === shown.length ? end : next < 0 ? shown.length : next;
  }
  const oldStr = shown.slice(start, end);
  if (!oldStr) return null;
  let newStr = '';
  let at = start;
  for (const change of placed) {
    newStr += shown.slice(at, change.from) + change.insert;
    at = change.to;
  }
  newStr += shown.slice(at, end);
  try {
    const edits = suggestReplace(text, oldStr, newStr, {
      author,
      time: options.time ?? `${new Date().toISOString().slice(0, 16)}Z`,
      ...(options.random ? { random: options.random } : {}),
      ...(options.dialect ? { dialect: options.dialect } : {}),
    });
    return applyChanges(text, edits.changes);
  } catch (error) {
    if (error instanceof EditError) return null;
    throw error;
  }
}

/** Plain changes closer than this, in characters, are written as one suggestion. */
const CLUSTER = 400;

/**
 * The change from `base`, the text the window last saved, to `disk`, the file's new text, with its
 * plain edits written as tracked changes by its writer. See the top of the file.
 */
export function outsideChange(
  base: string,
  disk: string,
  given: OutsideChangeOptions = {},
): OutsideChange {
  // One time for all its marks.
  const options = { ...given, time: given.time ?? `${new Date().toISOString().slice(0, 16)}Z` };
  const before = parse(base);
  const after = parse(disk);
  const known = new Set(before.marks.map((mark) => mark.id));
  const fresh = (text: string) =>
    parse(text).marks.filter((mark) => mark.kind !== 'cmt' && !known.has(mark.id)).length;
  // The new marks, comments and replies name their writer when they are all one person's.
  const replies = new Set(
    before.ledger.comments.flatMap((thread) => [
      thread.id,
      ...thread.replies.map((reply) => `${thread.id} ${reply.id}`),
    ]),
  );
  const authors = new Set([
    ...after.marks.filter((mark) => !known.has(mark.id)).map((mark) => mark.entry.by),
    ...after.ledger.comments.flatMap((thread) => [
      ...(replies.has(thread.id) ? [] : [thread.by]),
      ...thread.replies
        .filter((reply) => !replies.has(`${thread.id} ${reply.id}`))
        .map((reply) => reply.by),
    ]),
  ]);
  const named =
    authors.size === 1
      ? after.ledger.people.find((person) => person.handle === [...authors][0])
      : undefined;
  const author: Person = named?.agent ? named : ON_DISK;
  const asWritten: OutsideChange = {
    text: disk,
    writer: named?.name ?? CHANGED_ON_DISK_NAME,
    marks: fresh(disk),
    untracked: 0,
  };
  if (base === disk) return { ...asWritten, marks: 0 };

  const spans = commentSpans(base);
  const changes = changesOf(base, disk);
  const markup = changes.filter((change) => touchesMarkup(change, base, spans));
  const plain = changes.filter((change) => !touchesMarkup(change, base, spans));
  if (plain.length === 0) return asWritten;
  const allAsWritten = { ...asWritten, untracked: plain.length };

  // The file as the writer left it, but for its plain edits: their offsets move by what the markup
  // changes before them added or took away.
  let text = applyChanges(base, markup);
  const shift = (at: number) =>
    markup
      .filter((change) => change.to <= at)
      .reduce((by, change) => by + change.insert.length - (change.to - change.from), 0);
  const moved = plain.map((change) => ({
    from: change.from + shift(change.from),
    to: change.to + shift(change.from),
    insert: change.insert,
  }));
  const clusters: TextChange[][] = [];
  for (const change of moved) {
    const cluster = clusters.at(-1);
    if (cluster && change.from - cluster.at(-1)!.to <= CLUSTER) cluster.push(change);
    else clusters.push([change]);
  }
  let tracked = 0;
  // From the last, so that the ones before keep their offsets. Clusters far apart don't meet: the
  // format's comparison matches the words at the ends of a `str_replace` first.
  for (const cluster of clusters.toReversed()) {
    const written = suggested(text, cluster, author, options);
    if (written !== null) {
      text = written;
      tracked += cluster.length;
      continue;
    }
    // One of them is refused (front matter, say): each on its own, and the refused as written.
    for (const change of cluster.toReversed()) {
      const one = cluster.length > 1 ? suggested(text, [change], author, options) : null;
      if (one === null) {
        text = applyChanges(text, [change]);
      } else {
        text = one;
        tracked++;
      }
    }
  }
  if (tracked === 0) return allAsWritten;
  // It must read as the file does, with no more problems than the file has.
  if (
    newestView(text).text !== newestView(disk).text ||
    parse(text).warnings.length > after.warnings.length
  ) {
    return allAsWritten;
  }
  return { text, writer: author.name, marks: fresh(text), untracked: plain.length - tracked };
}

/** Whether a comment of the body holds the opener of another: a marker written into a payload. */
function nestedComment(text: string): boolean {
  return commentSpans(bodyOf(text)).some((span) =>
    text.slice(span.from + 4, span.to).includes('<!--'),
  );
}

/**
 * Whether `placed`, the change on disk `incoming` (made from `base`) placed on the window's text
 * `current`, holds the change whole and harms nothing (#1620): every new mark of `incoming` is in it,
 * of its kind; no marker stands inside another comment; it has no more problems than either side;
 * and rejecting what came in gives back the window's view, with what came in untracked, if anything
 * did, placed on it too. A rejection the format refuses (a neighbour to decide first) can't be
 * checked, and is no.
 */
export function placedWhole(
  current: string,
  base: string,
  incoming: string,
  placed: string,
): boolean {
  const known = new Set(parse(base).marks.map((mark) => mark.id));
  const fresh = parse(incoming).marks.filter((mark) => !known.has(mark.id));
  const after = parse(placed);
  const kinds = new Map(after.marks.map((mark) => [mark.id, mark.kind]));
  if (fresh.some((mark) => kinds.get(mark.id) !== mark.kind)) return false;
  if (nestedComment(placed)) return false;
  const problems = (text: string) => parse(text).warnings.length;
  if (after.warnings.length > Math.max(problems(current), problems(incoming))) return false;
  const ids = [
    ...new Set(
      fresh.filter((mark) => mark.kind !== 'cmt' && mark.kind !== 'hl').map((mark) => mark.id),
    ),
  ];
  try {
    const rejected = (text: string) =>
      newestView(ids.length ? applyChanges(text, rejectMarks(text, ids)) : text).text;
    const untracked = ids.length ? applyChanges(incoming, rejectMarks(incoming, ids)) : incoming;
    let expected = newestView(current).text;
    if (newestView(untracked).text !== newestView(base).text) {
      // Something came in as it was written: it is in the window's view too.
      const also = rebaseAgentEdit(current, base, untracked);
      if (also.dropped.length > 0) return false;
      expected = newestView(also.text).text;
    }
    return rejected(placed) === expected;
  } catch (error) {
    if (error instanceof EditError) return false;
    throw error;
  }
}
