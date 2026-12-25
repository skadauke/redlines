// The marks that `ordersReadNear` decides, in groups that can't change each other's reading
// (#2589). Deciding every mark in every order costs the product of their states, which the reading
// bounds at four marks; marks in blocks apart can be decided group by group, the sum of the states.
// That they are apart is proven in every state that is read, not assumed: each block between the
// groups' blank lines reads alone as it reads among the others, whatever comes before it and after
// it (`stands`). Where a state can't be shown so, the groups' reading gives up and the caller
// decides every mark together, as before.
import { blankAfter } from './blank-lines.ts';
import { readHtml } from './micromark-read.ts';
import type { MarkRange } from './types.ts';

/** A group: the stretch's text from `from` to `to`, between blank lines, and the marks in it; in a
 * table, `cells` where the group is some of the table's cells: its states keep the table's shape
 * (`sameShape`). */
export interface MarkGroup {
  from: number;
  to: number;
  ids: Set<string>;
  cells?: true;
}

/** A table's delimiter row. */
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*\r?$/;

/** The offsets of the unescaped pipes and of the line breaks of `block`, in order. */
function pipesOf(block: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < block.length; i++) {
    const c = block[i];
    if (c === '\\') i++;
    else if (c === '|' || c === '\n') out.push(i);
  }
  return out;
}

/** The shape of a table: its rows and the unescaped pipes of each. A state of some of its cells
 * that keeps it, and keeps its delimiter row, changes no other cell's reading: GFM parts a row
 * into cells at its pipes before it reads any cell. */
export function shapeOf(block: string): string {
  const lines = block.split('\n');
  return `${lines.length}:${lines[1] ?? ''}:${lines.map((line) => pipesOf(line).length).join(',')}`;
}

/**
 * The cells of a table block that its marks keep apart: each cell (the text between a row's
 * pipes) with the marks in it, a mark that runs over more than one joining them. Undefined where
 * the block is no table, or where its marks are all in one group.
 */
function cellGroups(
  block: string,
  offset: number,
  marks: readonly MarkRange[],
  ids: ReadonlySet<string>,
): MarkGroup[] | undefined {
  const lines = block.split('\n');
  if (lines.length < 3 || !DELIMITER_ROW.test(lines[1]!) || !lines[0]!.includes('|')) return undefined;
  // The cells, in order: from after one pipe or line break to the next.
  const cuts = pipesOf(block);
  const cells: { from: number; to: number; ids: Set<string> }[] = [];
  let at = 0;
  for (const cut of [...cuts, block.length]) {
    cells.push({ from: at, to: cut, ids: new Set() });
    at = cut + 1;
  }
  const cellOf = (k: number) => {
    let found = 0;
    for (let i = 0; i < cells.length; i++) if (cells[i]!.from <= k) found = i;
    return found;
  };
  const groups: { first: number; last: number; ids: Set<string> }[] = [];
  for (const mark of marks) {
    if (!ids.has(mark.id)) continue;
    const from = Math.min(...mark.segments.map((s) => s.open.from)) - offset;
    const to = Math.max(...mark.segments.map((s) => (s.close ?? s.open).to)) - offset;
    if (from < 0 || to > block.length) return undefined;
    let first = cellOf(from);
    let last = cellOf(Math.max(from, to - 1));
    const merged = new Set([mark.id]);
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i]!;
      if (g.last < first || g.first > last) continue;
      first = Math.min(first, g.first);
      last = Math.max(last, g.last);
      for (const id of g.ids) merged.add(id);
      groups.splice(i, 1);
    }
    groups.push({ first, last, ids: merged });
  }
  if (groups.length < 2) return undefined;
  return groups.map((g) => ({ from: offset, to: offset + block.length, ids: g.ids, cells: true }));
}

/**
 * The blocks after which another block could read otherwise: a paragraph, an item of each kind of
 * list, a quote, indented code, a table. A block reads apart from the blocks after it where each
 * of these, after a blank line, reads as it does alone.
 */
const AFTER = ['z', '  z', '    z', '- z', '* z', '+ z', '1. z', '1) z', '> z', '| z |'];
/** The blocks before which another could read otherwise: as `AFTER`, and a table's head. */
const BEFORE = ['z', '- z', '* z', '+ z', '1. z', '1) z', '> z', '    z', '| z |\n| - |'];

/** A reference definition, which blocks elsewhere read: such a stretch is read as one. */
const DEFINITION = /^ {0,3}\[[^\]]+\]:/m;

const readings = new Map<string, string>();
function read(text: string): string {
  let html = readings.get(text);
  if (html === undefined) {
    html = readHtml(text);
    if (readings.size > 2000) readings.clear();
    readings.set(text, html);
  }
  return html;
}

/** Whether `a` then `b`, a blank line between, read as each alone. */
function apart(a: string, b: string): boolean {
  return read(`${a}\n\n${b}`) === `${read(a)}${read(b)}`;
}

/**
 * Whether `block` reads apart from whatever comes before and after it, a blank line between: no
 * fence, comment or HTML block left open, no list or quote that a later block would go on, no
 * line that goes on an earlier one, and no reference definition.
 */
export function stands(block: string): boolean {
  if (DEFINITION.test(block)) return false;
  return AFTER.every((after) => apart(block, after)) && BEFORE.every((before) => apart(before, block));
}

/**
 * The groups of `stretch`: its blocks between blank lines, a block joined to the next where a mark
 * of `ids` (`marks`, at their places in `stretch`) runs from one into the other, and only those
 * that hold a mark of `ids`. Undefined where there are fewer than two, or where a block of the
 * stretch doesn't read apart (`stands`) or the stretch doesn't read as its blocks: the caller then
 * reads every mark together.
 */
export function markGroups(
  stretch: string,
  marks: readonly MarkRange[],
  ids: ReadonlySet<string>,
): MarkGroup[] | undefined {
  // The blocks, between blank lines.
  const blocks: { from: number; to: number }[] = [];
  let at = 0;
  for (let blank = blankAfter(stretch, 0); blank; blank = blankAfter(stretch, blank.to)) {
    if (blank.from > at) blocks.push({ from: at, to: blank.from });
    at = blank.to;
    if (at >= stretch.length) break;
  }
  if (at < stretch.length) blocks.push({ from: at, to: stretch.length });
  // Each mark joins the blocks it runs over.
  const groups: MarkGroup[] = blocks.map((block) => ({ ...block, ids: new Set<string>() }));
  const indexOf = (offset: number) => {
    let found = 0;
    for (let i = 0; i < groups.length; i++) if (groups[i]!.from <= offset) found = i;
    return found;
  };
  // Marks decided together (a move's two halves, a group of the ledger) are one extent.
  const together = new Map<string, string>();
  for (const mark of marks) {
    const key = mark.entry.group ? `g:${mark.entry.group}` : mark.entry.move ? `m:${[mark.id, mark.entry.move].sort().join()}` : undefined;
    if (key) together.set(mark.id, key);
  }
  const extentOf = (mark: MarkRange) => {
    const key = together.get(mark.id);
    const all = key ? marks.filter((other) => together.get(other.id) === key) : [mark];
    const segments = all.flatMap((m) => m.segments);
    return {
      from: Math.min(...segments.map((s) => s.open.from)),
      // (a split's line break and the blank line it may make are the next block's start: a split
      // joins the blocks it parts)
      to: Math.max(...segments.map((s) => (s.close ?? s.open).to)) + (all.some((m) => m.kind === 'split') ? 4 : 0),
    };
  };
  for (const mark of marks) {
    if (!ids.has(mark.id)) continue;
    const { from, to } = extentOf(mark);
    const first = indexOf(from);
    const last = indexOf(Math.max(from, to - 1));
    const joined: MarkGroup = { from: groups[first]!.from, to: groups[last]!.to, ids: new Set() };
    for (let i = first; i <= last; i++) for (const id of groups[i]!.ids) joined.ids.add(id);
    joined.ids.add(mark.id);
    groups.splice(first, last - first + 1, joined);
  }
  // Every block reads apart, and the stretch as its blocks: else it is read as one.
  if (!groups.every((group) => stands(stretch.slice(group.from, group.to)))) return undefined;
  const blocksRead = groups.map((group) => read(stretch.slice(group.from, group.to))).join('');
  if (read(stretch) !== blocksRead) return undefined;
  const marked = groups.filter((group) => group.ids.size > 0);
  // A table's marks, where they keep to cells apart, by cells.
  const out = marked.flatMap(
    (group) =>
      (group.ids.size > 1 &&
        cellGroups(stretch.slice(group.from, group.to), group.from, marks, group.ids)) || [group],
  );
  return out.length < 2 ? undefined : out;
}
