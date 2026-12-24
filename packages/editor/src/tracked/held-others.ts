import { heldChangesOf, type Handle, type MarkRange, type Parsed } from '@redlines/format';

/**
 * Other people's pending changes that a replacement holds in its old text (format §3.12), which
 * accepting it settles: their words stay as its new text reads them, whatever is decided on them
 * (#2325). The card says so, and Accept asks first.
 */

/** One person's changes held: who, and how many. */
export interface HeldBy {
  handle: Handle;
  name: string;
  count: number;
}

/** The word a person is called by: the first of their name that isn't a title (`Dr.`). */
function calledBy(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return words.find((word) => !word.endsWith('.')) ?? words[0] ?? name;
}

/** A person's name from the ledger, or their handle. */
function nameOf(parsed: Parsed, handle: Handle): string {
  const person = parsed.ledger.people.find((one) => one.handle === handle);
  return person?.name.trim() || (handle === 'unknown' ? 'Unknown' : handle);
}

/**
 * Whose pending changes `marks` hold, in the order they first come: everyone's but `me`'s and the
 * author's of the mark that holds them, and leaving out the changes in `deciding`, which are
 * decided with them.
 */
export function heldByOthers(
  parsed: Parsed,
  marks: readonly MarkRange[],
  me: Handle,
  deciding: ReadonlySet<string> = new Set(),
): HeldBy[] {
  const counts = new Map<Handle, number>();
  for (const mark of marks) {
    for (const held of heldChangesOf(parsed, mark)) {
      const by = held.entry.by;
      if (by === me || by === mark.entry.by || deciding.has(held.id)) continue;
      counts.set(held.entry.by, (counts.get(held.entry.by) ?? 0) + 1);
    }
  }
  return [...counts].map(([handle, count]) => ({ handle, name: nameOf(parsed, handle), count }));
}

/** `2 pending changes by Bo Chen`, `2 pending changes by Bo Chen and 1 by Cy Park`. */
export function heldWords(held: readonly HeldBy[]): string {
  const parts = held.map(({ name, count }, i) =>
    i === 0
      ? `${count} pending ${count === 1 ? 'change' : 'changes'} by ${name}`
      : `${count} by ${name}`,
  );
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** The card's line: `Also holds 2 pending changes by Bo Chen`. */
export function heldLine(held: readonly HeldBy[]): string {
  return held.length ? `Also holds ${heldWords(held)}` : '';
}

/**
 * The question Accept asks: `Claude's change also holds 2 pending changes by Bo Chen. Accepting it
 * keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?`
 */
export function heldQuestion(
  parsed: Parsed,
  marks: readonly MarkRange[],
  held: readonly HeldBy[],
  me: Handle,
): string {
  const one = held.length === 1 ? held[0] : undefined;
  const first = one ? `${calledBy(one.name)}'s` : 'their';
  const keeps = `keeps ${first} words, whatever is decided on ${first} changes.`;
  const authors = [...new Set(marks.map((mark) => mark.entry.by))];
  if (marks.length === 1 && authors[0] !== undefined) {
    const whose = authors[0] === me ? 'Your' : `${nameOf(parsed, authors[0])}'s`;
    const asked = authors[0] === me ? 'your' : whose;
    return `${whose} change also holds ${heldWords(held)}. Accepting it ${keeps} Accept ${asked} change?`;
  }
  return `These changes also hold ${heldWords(held)}. Accepting them ${keeps} Accept the changes?`;
}
