// A replacement that starts where its text starts to change (#2002). A block command written inside
// the new text of another person's replacement takes the unit that holds the edit, a whole quote, and
// with it lines the edit leaves as they are: a heading above the paragraph whose quote is taken off,
// with the other person's words in it, which then read as the author's. The lines that its old text
// and its new text begin with alike stay in front of it, in the other person's text, and the
// replacement starts on the line after them, where it is kept only where it reads right.

import { applyChanges } from './changes.ts';
import { readHtmlExactly } from './micromark-read.ts';
import { parse } from './parse.ts';
import { encodePayload } from './payload.ts';
import type { TrackedEdits } from './track.ts';
import type { Parsed, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';
import { ordersReadNear, readsOtherMicromark } from './widen.ts';

/**
 * `done`, the write of a block command, with its replacement `id` started after the whole lines its
 * old and new text begin with, where it stands in the new text of another person's change (#2002).
 * The new text keeps the line break the opener's line takes (format §3.3). Kept only where every
 * mark of the file stands after it, it leaves the original view and the newest view (as micromark
 * reads it) as `done` does, micromark reads the file as its newest view, and every order of deciding
 * the marks of its paragraphs reads alike. Undefined elsewhere.
 */
export function leadKept(
  text: string,
  done: { changes: readonly TextChange[]; id: string },
  author: string,
): TrackedEdits | undefined {
  if (!leadOn) return undefined;
  const after = applyChanges(text, done.changes);
  const read = parse(after);
  const segment = read.marks.find((m) => m.id === done.id)?.segments[0];
  if (!segment?.close) return;
  const { open, close } = segment;
  // Written and read on the blocks of the other person's change alone, with the ledger: the file's
  // other marks are no part of it, and a long file costs no more than a short one.
  const id = read.marks.find(
    (m) =>
      m.entry.by !== author &&
      (m.kind === 'sub' || m.kind === 'ins') &&
      m.segments.some((s) => s.content.from <= open.from && close.to <= s.content.to),
  )?.id;
  const host = id === undefined ? undefined : parse(text).marks.find((m) => m.id === id);
  if (!host) return;
  const part = excerpt(text, host, done.changes);
  if (!part) return;
  const small = keptIn(part.text, { changes: part.changes, id: done.id }, author);
  if (!small) return;
  // The same changes, the one whose insert holds the replacement written again.
  const sorted = done.changes.toSorted((a, b) => a.from - b.from);
  if (small.length !== sorted.length) return;
  const changes = sorted.map((change, i) => ({ ...change, insert: small[i]!.insert }));
  return { changes, markIds: [done.id], extendedIds: [] };
}

/** `leadKept`'s write in `text`, the blocks of the other person's change: its changes, in the
 * order of `done.changes` sorted, or undefined. */
function keptIn(
  text: string,
  done: { changes: readonly TextChange[]; id: string },
  author: string,
): TextChange[] | undefined {
  const after = applyChanges(text, done.changes);
  const read = parse(after);
  const mark = read.marks.find((m) => m.id === done.id);
  const segment = mark?.segments[0];
  if (!mark || mark.kind !== 'sub' || mark.segments.length !== 1 || !segment?.close) return;
  const open = segment.open;
  const close = segment.close;
  // Only inside another person's new text: their words would read as the author's.
  const host = read.marks.find(
    (m) =>
      m.entry.by !== author &&
      (m.kind === 'sub' || m.kind === 'ins') &&
      m.segments.some((s) => s.content.from <= open.from && close.to <= s.content.to),
  );
  if (!host) return;
  const old = segment.payload ?? mark.payload ?? '';
  const eol = after.includes('\r\n') ? '\r\n' : '\n';
  // The prefix of the opener's line: a container's (`> `, the indent of an item), which every line
  // of the new text has, and the first line of the old text has in front of the opener.
  const prefix = after.slice(after.lastIndexOf('\n', open.from - 1) + 1, open.from);
  if (!/^[ \t>]*$/.test(prefix)) return;
  // The line break of an opener on a line of its own, and its blank line, are the opener's (§3.3).
  const whole = after.slice(segment.content.from, segment.content.to);
  const carried = segment.carrier ? (/^\r?\n(?:[ \t>]*\r?\n)?/.exec(whole)?.[0] ?? '') : '';
  const now = whole.slice(carried.length);
  if (now.includes('<!--') || old.includes('<!--')) return;
  const oldLines = old.split('\n');
  oldLines[0] = prefix + oldLines[0]!;
  const nowLines = now.split(/\r?\n/);
  // The whole lines the two begin with alike: at least one, and not all of either.
  let k = 0;
  while (k < oldLines.length - 1 && k < nowLines.length - 1 && oldLines[k] === nowLines[k]) k++;
  if (k === 0) return;
  const kept = nowLines.slice(0, k).join(eol) + eol;
  const newRest = nowLines.slice(k).join(eol);
  const oldRest = oldLines.slice(k);
  const closer = `<!--/${done.id}-->`;
  const standing = new Set(parse(text).marks.map((m) => m.id));
  const originalBefore = originalView(after).text;
  const newestBefore = newestView(after).text;
  // The opener on a line of its own under the lines kept, after the prefix, its line break the
  // opener's; or at the end of the last of them, with that line break in the replacement, where the
  // line after it would be a lazy line of the block above once the opener's line is hidden.
  const ownLine = oldRest[0]!.startsWith(prefix) ? oldRest[0]!.slice(prefix.length) : undefined;
  const ways: [front: string, payload: string, gap: string, rest: string][] = [];
  if (ownLine !== undefined) {
    const payload = [ownLine, ...oldRest.slice(1)].join(eol);
    for (const gap of newRest.startsWith(eol) || newRest === '' ? [eol] : ['', eol]) {
      ways.push([kept + prefix, payload, gap, newRest]);
    }
  }
  ways.push([kept.slice(0, -eol.length), eol + oldRest.join(eol), '', eol + newRest]);
  for (const [front, payload, gap, rest] of ways) {
    const opener = `<!--sub ${done.id} ${encodePayload(payload, eol)}-->`;
    const start = after.lastIndexOf('\n', open.from - 1) + 1;
    const file =
      after.slice(0, start) + front + opener + gap + rest + closer + after.slice(close.to);
    const changes = rebase(text, done.changes, after, file);
    if (!changes) continue;
    const written = parse(file);
    if (written.warnings.length > 0) continue;
    const ids = new Set(written.marks.map((m) => m.id));
    if (![...standing].every((id) => ids.has(id))) continue;
    if (originalView(file).text !== originalBefore) continue;
    if (!readsAlike(newestView(file).text, newestBefore)) continue;
    if (readsOtherMicromark(text, changes, true)) continue;
    const ledger = written.ledgerRange?.from ?? file.length;
    if (ordersReadNear(file, 0, ledger) !== 'alike') continue;
    return changes.toSorted((a, b) => a.from - b.from);
  }
  return undefined;
}

/** Whether two texts read alike: the same text, or, where they differ, the same to micromark from
 * the blank line before the first difference to the blank line after the last. */
function readsAlike(one: string, two: string): boolean {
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
  const from = Math.max(0, one.lastIndexOf('\n\n', start));
  const tail = (text: string) => {
    const at = text.indexOf('\n\n', text.length - end);
    return at === -1 ? text.length : at;
  };
  return (
    readHtmlExactly(one.slice(from, tail(one)).replace(/\r\n/g, '\n')) ===
    readHtmlExactly(two.slice(from, tail(two)).replace(/\r\n/g, '\n'))
  );
}

/**
 * `text` from the blank line before the other person's change `host` to the blank line after it,
 * with the ledger, and `changes` moved into it; undefined where a change of the body falls outside.
 */
function excerpt(
  text: string,
  host: Parsed['marks'][number],
  changes: readonly TextChange[],
): { text: string; changes: TextChange[] } | undefined {
  const ledger = parse(text).ledgerRange?.from ?? text.length;
  const first = host.segments[0]!.open.from;
  const last = (host.segments.at(-1)!.close ?? host.segments.at(-1)!.open).to;
  const lf = text.lastIndexOf('\n\n', first - 1);
  const crlf = text.lastIndexOf('\n\r\n', first - 1);
  const from = Math.max(lf === -1 ? 0 : lf + 2, crlf === -1 ? 0 : crlf + 3);
  const blankAfter = /\r?\n[ \t]*\r?\n/.exec(text.slice(last, ledger));
  const to = blankAfter ? last + blankAfter.index : ledger;
  const body = changes.filter((change) => change.from < ledger);
  if (body.some((change) => change.from < from || change.to > to)) return undefined;
  const shift = ledger - to;
  return {
    text: text.slice(from, to) + text.slice(ledger),
    changes: changes.map((change) =>
      change.from < ledger
        ? { ...change, from: change.from - from, to: change.to - from }
        : { ...change, from: change.from - from - shift, to: change.to - from - shift },
    ),
  };
}

let leadOn = true;

/** `run` with no lead kept: the whole unit's write, as before #2002. For tests that compare. */
export function withoutLeadKept<T>(run: () => T): T {
  const was = leadOn;
  leadOn = false;
  try {
    return run();
  } finally {
    leadOn = was;
  }
}

/** `changes` of `text`, whose result is `before`, rewritten to give `after`, which differs from it
 * in one stretch inside one of the changes' inserts. Undefined where it doesn't. */
function rebase(
  text: string,
  changes: readonly TextChange[],
  before: string,
  after: string,
): TextChange[] | undefined {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  let shift = 0;
  const sorted = changes.toSorted((a, b) => a.from - b.from);
  for (const [i, change] of sorted.entries()) {
    const at = change.from + shift;
    const stop = at + change.insert.length;
    if (at <= start && before.length - end <= stop) {
      const insert =
        change.insert.slice(0, start - at) +
        after.slice(start, after.length - end) +
        change.insert.slice(change.insert.length - (stop - (before.length - end)));
      const next = sorted.slice();
      next[i] = { ...change, insert };
      return applyChanges(text, next) === after ? next : undefined;
    }
    shift += change.insert.length - (change.to - change.from);
  }
  return undefined;
}
