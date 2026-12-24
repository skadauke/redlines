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
import type { TextChange } from './types.ts';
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
  // The line break of an opener on a line of its own, and its blank line, are the opener's (§3.3).
  const whole = after.slice(segment.content.from, segment.content.to);
  const carried = segment.carrier ? (/^\r?\n(?:[ \t>]*\r?\n)?/.exec(whole)?.[0] ?? '') : '';
  const now = whole.slice(carried.length);
  if (now.includes('<!--') || old.includes('<!--')) return;
  let same = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  if (same === 0) return;
  const lead = now.slice(0, now.lastIndexOf('\n', same - 1) + 1);
  if (lead === '') return;
  const eol = after.includes('\r\n') ? '\r\n' : '\n';
  const closer = `<!--/${done.id}-->`;
  const standing = new Set(parse(text).marks.map((m) => m.id));
  // The opener on a line of its own under the lines kept, its line break the opener's; or at the
  // end of the last of them, with that line break in the replacement, where the line after it
  // would be a lazy line of the block above once the opener's line is hidden.
  const ways: [kept: string, gap: string][] = [];
  const rest0 = now.slice(lead.length);
  for (const gap of rest0.startsWith('\n') ? ['\n'] : ['', '\n']) ways.push([lead, gap]);
  ways.push([lead.slice(0, lead.endsWith('\r\n') ? -2 : -1), '']);
  for (const [kept, gap] of ways) {
    const rest = now.slice(kept.length);
    const opener = `<!--sub ${done.id} ${encodePayload(old.slice(kept.length), eol)}-->`;
    const file =
      after.slice(0, open.from) + kept + opener + gap + rest + closer + after.slice(close.to);
    const changes = rebase(text, done.changes, after, file);
    if (!changes) continue;
    const written = parse(file);
    if (written.warnings.length > 0) continue;
    const ids = new Set(written.marks.map((m) => m.id));
    if (![...standing].every((id) => ids.has(id))) continue;
    if (originalView(file).text !== originalView(after).text) continue;
    if (readHtmlExactly(newestView(file).text) !== readHtmlExactly(newestView(after).text))
      continue;
    if (readsOtherMicromark(text, changes)) continue;
    const from = Math.max(0, file.lastIndexOf('\n\n', Math.max(0, open.from - 2)));
    const to = open.from + kept.length + opener.length + gap.length + rest.length + closer.length;
    if (ordersReadNear(file, from, to) !== 'alike') continue;
    return { changes, markIds: [done.id], extendedIds: [] };
  }
  return undefined;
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
