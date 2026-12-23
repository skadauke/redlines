// A write inside a replacement of code that ends the document, whose closer takes the line break in
// front of it as its syntax (format §3.5, #2019): where the write puts a replacement of its own in
// that new text, the two closers stand on lines of their own at the end, and deciding the inner one
// first or last can end the document with a line break more or less. No reading of the file gives
// one result in every order there, so the edit isn't written: it is refused in the words of the
// ladder's last rung (#2310, until #2318 writes it). Track Changes off can't make it there either, so
// the editor asks nothing.

import { closerRange } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import type { MarkRange, TextChange } from './types.ts';

/** The most marks whose orders are read: past that the write is kept as it is. */
const MOST_MARKS = 3;

/**
 * Whether `text` holds a replacement whose closer takes the line break in front of it (`closerRange`):
 * the only place where a write can make the order of decisions matter in this way.
 */
function hasCodeEndCloser(text: string): boolean {
  if (!text.includes('<!--sub ')) return false;
  return parse(text).marks.some((mark) => mark.kind === 'sub' && endsWithBreak(text, mark));
}

/** Only closers alone on their lines, then the ledger or the file's end, after `at`. */
const AT_BODY_END = /^(?:[ \t]*\r?\n<!--\/[a-z0-9]+-->)*[ \t]*(?:\r?\n)*(?:<!-- redlines[\s\S]*)?$/;

/** Whether `mark`'s closer ends the body and takes the line break in front of it (format §3.5,
 * #2019): a closer that takes it anywhere else (after an HTML block, say) reads as on the Epic. */
function endsWithBreak(text: string, mark: MarkRange): boolean {
  return mark.segments.some(
    (segment) =>
      segment.close !== undefined &&
      AT_BODY_END.test(text.slice(segment.close.to)) &&
      closerRange(text, segment.close).from < segment.close.from,
  );
}

/** The final text of each way of deciding `ids` (accept or reject each), by every order: the
 * ways whose orders end in different texts. */
function ordersDiffer(file: string, ids: readonly string[]): boolean {
  const orders = permutations(ids);
  for (let choice = 0; choice < 1 << ids.length; choice++) {
    const ends = new Set<string>();
    for (const order of orders) {
      let now = file;
      try {
        for (const id of order) {
          const accepted = (choice >> ids.indexOf(id)) & 1;
          if (!parse(now).marks.some((mark) => mark.id === id)) continue;
          now = applyChanges(now, accepted ? accept(now, id) : reject(now, id));
        }
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      ends.add(now);
      if (ends.size > 1) return true;
    }
  }
  return false;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

/** Whether `mark` stands inside the range of `outer` (its opener after outer's, its closer before). */
function inside(mark: MarkRange, outer: MarkRange): boolean {
  const first = outer.segments[0];
  const last = outer.segments.at(-1);
  if (!first || !last?.close) return false;
  return mark.segments.every(
    (segment) =>
      segment.open.from > first.open.from && (segment.close ?? segment.open).to <= last.close!.from,
  );
}

/**
 * The refusal of a write `changes` of
 * `text` that puts a replacement inside the new text of a replacement whose closer takes the line
 * break in front of it, where the order of deciding them ends the document otherwise (#2310).
 * Undefined where the write reads alike in every order, or isn't of that shape.
 */
export function codeEndOrdersDiffer(
  text: string,
  changes: readonly TextChange[],
  message: string,
): EditError | undefined {
  if (!hasCodeEndCloser(text)) return undefined;
  const before = new Set(parse(text).marks.map((mark) => mark.id));
  const after = applyChanges(text, changes);
  const marks = parse(after).marks;
  const added = marks.filter((mark) => !before.has(mark.id) && mark.kind === 'sub');
  if (added.length === 0) return undefined;
  for (const outer of marks) {
    if (outer.kind !== 'sub' || !before.has(outer.id) || !endsWithBreak(after, outer)) continue;
    const held = added.filter((mark) => inside(mark, outer));
    if (held.length === 0) continue;
    const within = marks.filter((mark) => mark !== outer && inside(mark, outer));
    const ids = [outer.id, ...within.map((mark) => mark.id)];
    if (ids.length > MOST_MARKS) continue;
    if (ordersDiffer(after, ids)) return new EditError(message, 'no-legal-placement');
  }
  return undefined;
}
