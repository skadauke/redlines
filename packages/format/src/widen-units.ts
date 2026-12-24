// The units a widened edit replaces (format §3.12): a block, a list item, a list, a code block, a
// table, a quote. This reads the lines of a file into those units, with the markers of other people's
// changes in them: a line that holds only an opener goes with the block after it (§3.3), a line that
// holds only closers with the block before it. It is not a Markdown parser: it knows quotes, list
// items by their indentation, fenced and indented code, raw-text HTML, tables and the rest as
// paragraphs, and the gate of `widen.ts` looks at what a replacement of a unit makes of the file.

import { bodyStart } from './blocks.ts';
import { scan } from './scan.ts';
import { tablesOfText } from './table.ts';
import type { Parsed, Range } from './types.ts';
import { maxOf, spliceAll } from './many.ts';

export type UnitKind = 'block' | 'code' | 'table' | 'item' | 'list' | 'quote';

/** A piece of a file that can be replaced whole. Offsets are in the source. */
export interface Unit {
  kind: UnitKind;
  /** Where the line that the unit starts on starts. */
  lineFrom: number;
  /** Where the unit's own text starts: after the prefix of its container on that line, and after
   * the bullet, for an item. */
  from: number;
  /** The end of its last line, before the line break. */
  to: number;
  /** What stands between `lineFrom` and `from`. */
  prefix: string;
  /** In a list that has no blank line between its items or the blocks of an item. */
  tight: boolean;
  parent: Unit | undefined;
  children: Unit[];
  /** Fenced, display math, raw text and indented code have no marks inside. */
  atomic: boolean;
}

/** A line of the body as a container sees it: `contentFrom` is past the prefixes it holds. */
interface Line {
  lineFrom: number;
  contentFrom: number;
  to: number;
  text: string;
  /** A lazy line of a paragraph in a list item, as the item's list read it with its whole
   * indentation: in the item, with that indentation taken off, it still goes on the paragraph, and
   * starts no block (`  1. a⏎      + b⏎    3. c`: `3. c` goes on `b`, #2445). */
  lazy?: true;
}

const BULLET = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/;
const QUOTE = /^( {0,3})>( ?)/;
// A backtick fence has no backtick in its info string (CommonMark 4.5): else it is text.
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const ATX = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const RULE = /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/;
const MARKER = /<!--.*?-->/g;
/** An HTML block of CommonMark's type 6 (a block tag), which a blank line ends, and which can start
 * in the middle of a paragraph; type 7 (a lone tag) cannot, and ends the same way. */
const HTML_BLOCK = new RegExp(
  '^ {0,3}</?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|' +
    'details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|' +
    'header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|' +
    'search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \\t/>]|$)',
  'i',
);
const HTML_LONE =
  /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t][^<>]*)?\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
const CLOSER_ONLY = /^(?:<!--\/[a-z0-9]{4}-->)+$/;

const blank = (line: Line) => line.text.trim() === '';
const bare = (line: Line) => line.text.replace(MARKER, '').trim();
/** A line with markers and nothing else: its opener goes with the block after it. */
const glueOpen = (line: Line) =>
  !blank(line) && bare(line) === '' && !CLOSER_ONLY.test(line.text.trim());
/** A line with closers and nothing else: it goes with the block before it. */
const glueClose = (line: Line) => !blank(line) && CLOSER_ONLY.test(line.text.trim());

/** Whether a lazy line of an item's paragraph is read as one inside the item, as its list reads it
 * (#2445); not in a write that `asBeforeLazyItemLines` makes. */
let lazyItemLines = true;

/** `run`, with a lazy line of an item's paragraph read as before #2445: where it looks like the
 * start of a block once the item's indentation is taken off, it is one (format §3.12). */
export function asBeforeLazyItemLines<T>(run: () => T): T {
  const was = lazyItemLines;
  lazyItemLines = false;
  try {
    return run();
  } finally {
    lazyItemLines = was;
  }
}

/** A lazy line that looks like the start of a block (a bullet, a number, a `#`, a `>`, a fence, a
 * tag) once its indentation is taken off. */
/** A line that ends no paragraph a lazy line could go on: a table's row, a heading, after its
 * container's bullets. */
const NO_LAZY_AFTER = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:#{1,6}(?:[ \t]|$)|\|)/;

const LOOKS_LIKE_A_START =
  /^[ \t]*(?:\d{1,9}[.)]|[-*+](?:[ \t]|$)|#{1,6}(?:[ \t]|$)|>|`{3}|~{3}|<)/;

/** The lines the last `unitsOf` read as lazy lines of a paragraph that look like the start of a
 * block (`LOOKS_LIKE_A_START`), in the source. */
let lazyStarts: Range[] = [];

/** Every lazy line the last `unitsOf` read, in the source. */
let lazyAny: Range[] = [];

/** The lines the last `unitsOf` read as lazy lines only for the flag of #2445 (`Line.lazy`): read
 * with the units before it, they start a block. */
let lazyDecided: Range[] = [];

function noteLazy(line: Line, decided = false): void {
  lazyAny.push({ from: line.lineFrom, to: line.to });
  if (LOOKS_LIKE_A_START.test(line.text)) lazyStarts.push({ from: line.lineFrom, to: line.to });
  if (decided) lazyDecided.push({ from: line.lineFrom, to: line.to });
}

/** Whether the last `unitsOf` read a line between `from` and `to` as a lazy line only for the flag
 * of #2445, where the units before it read a block. */
export function lazyDecidedIn(from: number, to: number): boolean {
  return lazyDecided.some((line) => line.from <= to && from <= line.to);
}

/** Whether the last `unitsOf` read a lazy line of a paragraph between `from` and `to`. */
export function lazyLineIn(from: number, to: number): boolean {
  return lazyAny.some((line) => line.from <= to && from <= line.to);
}

/** Whether `line` looks like the start of a block (`LOOKS_LIKE_A_START`). */
export const looksLikeAStart = (line: string): boolean => LOOKS_LIKE_A_START.test(line);

/** Whether the last `unitsOf` read a lazy line that looks like the start of a block between `from`
 * and `to` (in the source), ends included. */
export function lazyStartIn(from: number, to: number): boolean {
  return lazyStarts.some((line) => line.from <= to && from <= line.to);
}

/** The units of the body of a file: its top-level blocks, with the containers in them. */
export function unitsOf(text: string, parsed: Parsed, region?: Range): Unit[] {
  lazyStarts = [];
  lazyAny = [];
  lazyDecided = [];
  const stop = region?.to ?? parsed.ledgerRange?.from ?? text.length;
  const lines: Line[] = [];
  for (let at = region?.from ?? bodyStart(text); at <= stop;) {
    const newline = text.indexOf('\n', at);
    let to = newline === -1 || newline >= stop ? Math.min(stop, text.length) : newline;
    if (text[to - 1] === '\r' && to > at) to--;
    if (to < at) break;
    lines.push({ lineFrom: at, contentFrom: at, to, text: text.slice(at, to) });
    if (newline === -1 || newline + 1 > stop) break;
    at = newline + 1;
  }
  const verbatim = scan(text).verbatim.filter((v) => v.kind === 'fence' || v.kind === 'raw');
  const read = reader(text, verbatim);
  const units = read(lines, undefined, false);
  // A table is a block that the file's table reader finds, with its deletion lines.
  const tables = tablesOfText(text, parsed).map((table) => ({
    from: table.from,
    to: Math.max(
      table.to,
      maxOf(
        table.deletions.map(({ mark }) => {
          const last = mark.segments.at(-1);
          return (last?.close ?? last?.open)?.to ?? table.to;
        }),
      ),
    ),
  }));
  // The blocks after a deletion line that ends a table, read without it (see `markTables`).
  const after = (from: number, to: number) =>
    read(
      lines.filter((line) => line.lineFrom >= from && line.to <= to),
      undefined,
      false,
    );
  if (tables.length > 0) markTables(text, units, tables, after);
  withPrefixes(text, units);
  return units;
}

function markTables(
  text: string,
  units: Unit[],
  tables: readonly Range[],
  /** The top level's blocks between two offsets of the body, read anew. */
  reread?: (from: number, to: number) => Unit[],
): void {
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const table = tables.find(
      (found) =>
        unit.kind === 'block' &&
        found.from >= unit.from &&
        found.from <= unit.to &&
        text.slice(unit.from, found.from).replace(MARKER, '').trim() === '',
    );
    if (table) {
      unit.kind = 'table';
      unit.atomic = false;
      // The deletion lines under the table are its own: blocks that start inside it go.
      const deletion = (at: number, next: Unit) =>
        /^<!--del [a-z0-9]{4} (?:row|col)=/.test(text.slice(at, next.to));
      // A row's deletion line is markers alone, and is read with the block after it, as an opener's
      // line is (a list's or a quote's starts its line, not its text): the block after a blank line
      // is no part of the table, and a replacement of the table that took it in would replace text nobody
      // changed (#2124). It is read again without the line. (A block right under the line, with no
      // blank line between, stays with it.)
      // Only below rows kept by a deletion or a move: a column's deletion line may be all that is
      // left of the table's original (#891), and is read with the block after it, as before.
      const apart =
        reread !== undefined &&
        /^\r?\n[ \t]*\r?\n/.test(text.slice(table.to)) &&
        !/<!--del [a-z0-9]{4} col=/.test(text.slice(unit.from, table.to));
      const own = (next: Unit) =>
        (next.from < table.to && deletion(next.from, next)) ||
        (apart && next.lineFrom < table.to && deletion(next.lineFrom, next));
      while (units[i + 1] && own(units[i + 1]!)) {
        const next = units[i + 1]!;
        unit.to = Math.max(unit.to, next.to);
        units.splice(i + 1, 1);
        if (reread && apart && next.to > table.to) {
          unit.to = table.to;
          spliceAll(units, i + 1, 0, reread(table.to + 1, next.to));
        }
      }
    }
    markTables(text, unit.children, tables);
  }
}

function reader(text: string, verbatim: readonly { from: number; to: number }[]) {
  const read = (lines: readonly Line[], parent: Unit | undefined, tight: boolean): Unit[] => {
    const units: Unit[] = [];
    let i = 0;
    while (i < lines.length) {
      const first = lines[i];
      if (!first) break;
      if (blank(first)) {
        i++;
        continue;
      }
      // Lines that hold only closers belong to the block before.
      if (glueClose(first) && units.length > 0) {
        const last = units[units.length - 1];
        if (last) last.to = first.to;
        i++;
        continue;
      }
      // Lines of openers, and the blank lines after them, belong to the block that follows.
      let at = i;
      while (lines[at] && (glueOpen(lines[at]!) || (blank(lines[at]!) && at > i))) at++;
      const head = lines[at];
      const start = lines[i]!;
      if (!head) {
        // Openers and nothing after them: a block of their own.
        units.push(unit('block', start, lines[at - 1] ?? start, parent, tight));
        i = at;
        continue;
      }
      const make = (kind: UnitKind, end: Line, atomic = false, from = start.contentFrom) => {
        const made = unit(kind, start, end, parent, tight, from);
        made.atomic = atomic;
        return made;
      };
      const quote = QUOTE.exec(head.text);
      const bullet = BULLET.exec(head.text);
      const fence = FENCE.exec(head.text);
      const rawEnd = verbatim.find(
        (v) => v.from === head.lineFrom && text.slice(v.from, v.from + 1) !== '`',
      );
      if (fence) {
        const end = closeFence(lines, at, fence[1] ?? '```');
        units.push(make('code', lines[end] ?? head, true));
        i = end + 1;
      } else if (rawEnd && /^ {0,3}<(?:script|pre|style|textarea|title)/i.test(head.text)) {
        let end = at;
        while (lines[end] && lines[end]!.to < rawEnd.to) end++;
        units.push(make('code', lines[Math.min(end, lines.length - 1)] ?? head, true));
        i = end + 1;
      } else if (
        HTML_BLOCK.test(head.text) ||
        (HTML_LONE.test(head.text) && !paragraphAbove(units, start))
      ) {
        // An HTML block runs to a blank line, whatever it holds.
        let end = at;
        while (lines[end + 1] && !blank(lines[end + 1]!)) end++;
        units.push(make('code', lines[end]!, true));
        i = end + 1;
      } else if (quote) {
        let end = at;
        const inner: Line[] = [];
        for (let k = at; k < lines.length; k++) {
          const line = lines[k]!;
          const q = QUOTE.exec(line.text);
          if (q) {
            inner.push({
              ...line,
              contentFrom: line.contentFrom + q[0].length,
              text: line.text.slice(q[0].length),
            });
            end = k;
          } else if (
            !blank(line) &&
            ((lazyItemLines && line.lazy) || !startsBlock(line.text)) &&
            k === end + 1 &&
            !blank(lines[k - 1]!)
          ) {
            // A lazy line: it goes on the paragraph above.
            noteLazy(line, startsBlock(line.text));
            inner.push(line);
            end = k;
          } else break;
        }
        const quoted = unit('quote', start, lines[end]!, parent, tight);
        quoted.children = read(inner, quoted, false);
        units.push(quoted);
        i = end + 1;
      } else if (bullet) {
        const { list, next } = readList(lines, at, i, parent, read);
        units.push(list);
        i = next;
      } else if (/^( {4}|\t)/.test(head.text) && !paragraphAbove(units, start)) {
        let end = at;
        while (
          lines[end + 1] &&
          (/^( {4}|\t)/.test(lines[end + 1]!.text) || blank(lines[end + 1]!))
        )
          end++;
        while (blank(lines[end]!) && end > at) end--;
        units.push(make('code', lines[end]!, true));
        i = end + 1;
      } else {
        // A paragraph, a heading, a rule, an HTML block: lines up to a blank line.
        let end = at;
        if (!ATX.test(head.text) && !RULE.test(head.text.trim())) {
          while (
            lines[end + 1] &&
            !blank(lines[end + 1]!) &&
            !glueClose(lines[end + 1]!) &&
            ((lazyItemLines && lines[end + 1]!.lazy) || !startsBlock(lines[end + 1]!.text))
          ) {
            end++;
            noteLazy(lines[end]!, startsBlock(lines[end]!.text));
          }
          // A line of dashes and nothing else right under the paragraph is its underline, a setext
          // heading, as `===` is, and no rule (`a⏎---`; `- - -` stays a rule): one unit, which a
          // replacement takes whole (#1952). (One dash is the open empty item the editor writes and
          // reads as one, #139.)
          if (lines[end + 1] && /^ {0,3}-{2,}[ \t]*$/.test(lines[end + 1]!.text)) end++;
        }
        while (lines[end + 1] && glueClose(lines[end + 1]!)) end++;
        units.push(make('block', lines[end]!));
        i = end + 1;
      }
    }
    return units;
  };
  return read;
}

function paragraphAbove(units: readonly Unit[], start: Line): boolean {
  const last = units.at(-1);
  return last !== undefined && last.kind === 'block' && last.to + 1 === start.lineFrom;
}

/** A line that starts a block even in the middle of a paragraph. */
function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    ATX.test(line) ||
    QUOTE.test(line) ||
    RULE.test(line.trim()) ||
    HTML_BLOCK.test(line) ||
    /^ {0,3}(?:[-*+]|1[.)])(?: |$)/.test(line)
  );
}

function closeFence(lines: readonly Line[], at: number, open: string): number {
  const char = open.charAt(0);
  for (let k = at + 1; k < lines.length; k++) {
    const text = lines[k]!.text.trim();
    if (text.length >= open.length && text.split('').every((c) => c === char)) return k;
  }
  return lines.length - 1;
}

function unit(
  kind: UnitKind,
  first: Line,
  last: Line,
  parent: Unit | undefined,
  tight: boolean,
  from = first.contentFrom,
): Unit {
  return {
    kind,
    lineFrom: first.lineFrom,
    from,
    to: last.to,
    prefix: '',
    tight,
    parent,
    children: [],
    atomic: false,
  };
}

/** The items of the list that starts at `lines[at]`, and where the list ends. */
function readList(
  lines: readonly Line[],
  at: number,
  start: number,
  parent: Unit | undefined,
  read: (lines: readonly Line[], parent: Unit | undefined, tight: boolean) => Unit[],
): { list: Unit; next: number } {
  const head = lines[at]!;
  const first = BULLET.exec(head.text)!;
  const ordered = /\d/.test(first[2] ?? '');
  const delimiter = ordered ? (first[2] ?? '').slice(-1) : (first[2] ?? '');
  const list = unit(
    'list',
    lines[start]!,
    head,
    parent,
    false,
    head.contentFrom + (first[1]?.length ?? 0),
  );
  const items: { first: number; last: number; width: number; marker: string }[] = [];
  /** The lines that go on a paragraph of an item as lazy lines. */
  const lazy = new Set<number>();
  let k = at;
  while (k < lines.length) {
    const line = lines[k]!;
    const m = BULLET.exec(line.text);
    const sameKind =
      m &&
      (ordered
        ? /\d/.test(m[2] ?? '') && (m[2] ?? '').slice(-1) === delimiter
        : m[2] === delimiter);
    if (!sameKind || !m) break;
    const marker = (m[1] ?? '') + (m[2] ?? '');
    const spaces = (m[3] ?? '').length;
    const width = marker.length + (spaces > 4 || spaces === 0 ? 1 : spaces);
    let last = k;
    for (let j = k + 1; j < lines.length; j++) {
      const next = lines[j]!;
      if (blank(next)) {
        // A blank line holds on when an indented line follows.
        let after = j + 1;
        while (lines[after] && blank(lines[after]!)) after++;
        const follow = lines[after];
        if (follow && indentOf(follow.text) >= width) {
          last = after;
          j = after;
          continue;
        }
        break;
      }
      if (indentOf(next.text) >= width) {
        last = j;
        continue;
      }
      // A lazy line goes on the paragraph above, unless it starts a block.
      // (Not after a line of the item's own indented code, which no paragraph goes on from.)
      if (
        (lazyItemLines && next.lazy) ||
        (!startsBlock(next.text) &&
          !blank(lines[j - 1]!) &&
          !BULLET.test(next.text) &&
          !inOwnCode(lines, j - 1, k, width))
      ) {
        // (Only under a paragraph: a table's row or a heading takes no lazy line, and the line is
        // read in the item as before.)
        if (!NO_LAZY_AFTER.test(lines[j - 1]!.text)) {
          lazy.add(j);
          noteLazy(next);
        }
        last = j;
        continue;
      }
      break;
    }
    items.push({ first: k, last, width, marker });
    k = last + 1;
    // Blank lines between items keep the list going when another item follows.
    let after = k;
    while (lines[after] && blank(lines[after]!)) after++;
    if (lines[after] && BULLET.test(lines[after]!.text)) k = after;
    else break;
  }
  list.to = lines[items.at(-1)?.last ?? at]!.to;
  // Which blocks of an item are its own decides how the list reads: a blank line between the
  // blocks of an item loosens the list, one inside a block (a nested list's own) does not.
  const elements: Unit[] = [];
  let loose = false;
  for (const [index, item] of items.entries()) {
    if (index > 0 && blank(lines[item.first - 1]!)) loose = true;
    const itemFirst = lines[item.first]!;
    const m = BULLET.exec(itemFirst.text)!;
    const content =
      (m[1]?.length ?? 0) +
      (m[2]?.length ?? 0) +
      ((m[3] ?? '').length > 4 ? 1 : (m[3] ?? '').length);
    const lastLine = lines[item.last]!;
    const element = unit('item', itemFirst, lastLine, list, false, itemFirst.contentFrom + content);
    const inner: Line[] = [];
    for (let j = item.first; j <= item.last; j++) {
      const line = lines[j]!;
      const strip = j === item.first ? content : Math.min(indentOf(line.text), item.width);
      inner.push({
        ...line,
        contentFrom: line.contentFrom + strip,
        text: line.text.slice(strip),
        ...(lazy.has(j) ? { lazy: true as const } : {}),
      });
    }
    element.children = read(inner, element, false);
    for (let c = 1; c < element.children.length; c++) {
      const above = element.children[c - 1]!;
      const below = element.children[c]!;
      if (
        inner.some(
          (line) => blank(line) && line.lineFrom > above.to && line.lineFrom < below.lineFrom,
        )
      ) {
        loose = true;
      }
    }
    elements.push(element);
  }
  list.tight = !loose;
  for (const element of elements) {
    element.tight = list.tight;
    // (A nested list keeps its own tightness: it is the list's, not its container's.)
    for (const child of element.children) if (child.kind !== 'list') child.tight = list.tight;
    list.children.push(element);
  }
  return { list, next: k };
}

/** Whether line `at` of an item that starts at `first` is a line of its indented code: it stands
 * four columns beyond the item's content, and a blank line comes before the run it is in. */
function inOwnCode(lines: readonly Line[], at: number, first: number, width: number): boolean {
  let k = at;
  while (k > first && !blank(lines[k]!) && indentOf(lines[k]!.text) - width >= 4) k--;
  return k < at && k > first - 1 && blank(lines[k]!) && indentOf(lines[at]!.text) - width >= 4;
}

function indentOf(text: string): number {
  let columns = 0;
  for (const c of text) {
    if (c === ' ') columns++;
    else if (c === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** Fills `prefix` of every unit: what stands before its text on its first line. */
function withPrefixes(text: string, units: readonly Unit[]): void {
  for (const unit of units) {
    unit.prefix = text.slice(unit.lineFrom, unit.from);
    withPrefixes(text, unit.children);
  }
}

/**
 * The structure of a file's blocks: the lists (tight or loose), items and quotes, and what each
 * holds, with every other block a leaf. A replacement must leave the structure that the newest view
 * has, as a reader that does not know the markers would read it (a blank line in a tight list
 * loosens it, a closer on a line of its own is a block, a line that was lazy text is a block of its
 * own): the gate of `widen.ts` compares the two.
 */
export function shapeOf(units: readonly Unit[]): string {
  return units
    .map((unit) => {
      if (unit.kind === 'list') return `${unit.tight ? 'T' : 'L'}(${shapeOf(unit.children)})`;
      if (unit.kind === 'item') return `i(${shapeOf(unit.children)})`;
      if (unit.kind === 'quote') return `q(${shapeOf(unit.children)})`;
      return 'b';
    })
    .join(',');
}
