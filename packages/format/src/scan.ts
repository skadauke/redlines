// Finding the markers and the ledger in a file (format §2.1, §3.1, §5.1). Code is not scanned:
// text in a fenced code block or an inline code span is the code's, and a marker or a ledger in it
// is only an example. This is not a Markdown parser. It knows fenced blocks, code spans and
// ordinary HTML comments, and nothing else: a marker in an indented code block is read as a
// marker, and no edit writes one there (`indented-code.ts`). Front matter is YAML, not Markdown
// (format §3.8): a line in it that looks like a fence or an HTML block opens none, and the body is
// read from its first line as a file is from its first.

import { bodyStart } from './blocks.ts';
import { isId } from './ids.ts';
import { decodePayload } from './payload.ts';
import type { MarkKind, Range } from './types.ts';
import { maxOf, minOf } from './many.ts';

const KINDS: readonly string[] = ['ins', 'del', 'sub', 'fmt', 'hl', 'cmt', 'split'];

function isKind(s: string): s is MarkKind {
  return KINDS.includes(s);
}

/** `<!--KIND ID-->` or `<!--KIND ID PAYLOAD-->`; the payload is everything after the space that
 * follows the id, up to the first `-->`, on one line (format §2.1). */
const OPENER = /<!--([a-z]+) ([a-z0-9]{4})(?: ([^\r\n]*?))?-->/y;
const CLOSER = /<!--\/([a-z0-9]{4})-->/y;

/** `<!-- redlines` alone on its line (format §5.1). A line that a CR alone ends is a line too, but
 * not one a ledger can be read from: see `LedgerCandidate.crLines`. */
const LEDGER_HEAD = /<!-- redlines[ \t]*(?=[\r\n]|$)/y;

/** The next thing that needs a look: a run of backticks, a comment, or a line break. */
const NEXT = /`+|<!--|\n/g;

/** A line that opens a fenced code block: three or more backticks or tildes, after the `>` of a
 * block quote or the marker of a list item, if there is one, or after a quote that starts a list
 * item (`- > `). The rest of the line is the info string, which can't hold a backtick if the fence
 * is made of them. Any indentation is read as a fence, also four spaces, which CommonMark reads as
 * indented code: the scan reads code either way, and so finds no marker there. */
const FENCE_OPEN =
  /([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*|[ ]{0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ ]{1,4}|[ ]{0,3}\t))+>[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})([^\n]*)/y;

/** The list markers in front of a quote marker at the start of a fence's line (`- > `), and the
 * column where their item's content starts: the quote, and every line of it, stand there. */
const ITEM_BEFORE_QUOTE = /^[ ]{0,3}(?:(?:[-*+]|\d{1,9}[.)])(?:[ ]{1,4}|[ ]{0,3}\t))+(?=>)/;

/** The columns where the content of each list item in `items` starts (`ITEM_BEFORE_QUOTE`'s
 * match), outermost first. */
function itemColumns(items: string): number[] {
  const out: number[] = [];
  const marker = /([ ]*)([-*+]|\d{1,9}[.)])([ \t]+)/y;
  let column = 0;
  for (let found = marker.exec(items); found; found = marker.exec(items)) {
    column += (found[1] ?? '').length + (found[2] ?? '').length;
    column += columns(found[3] ?? '', column);
    out.push(column);
  }
  return out;
}
const FENCE_CLOSE = /^([ \t>]*)(`{3,}|~{3,})[ \t]*\r?$/;

/** What stands in front of a fence on its line: how many quote markers, how far the fence is
 * indented after them in columns (a tab to the next multiple of four), and whether a list marker
 * is there too. `content` is the column after the quote markers where the content of the container
 * the fence is in starts: the fence's own, after a list marker; otherwise that of the list item
 * above that holds the line, or 0. */
interface FenceLead {
  depth: number;
  indent: number;
  marker: boolean;
  content: number;
  /** Where the fence stands in a quote that starts a list item (`- > `): the column the item's
   * content starts at. A line with text left of it is outside the item, and so the quote. */
  item?: number;
  /** With `item`: the columns where the content of each list item on the line starts, outermost
   * first (`item` is the last). */
  within?: number[];
}

/** A line's quote markers and the rest of it, measured in columns after them: at most `most` of
 * them, the rest of the line holding any more. */
function afterQuotes(line: string, most = Infinity): { depth: number; rest: string; base: number } {
  let column = 0;
  let depth = 0;
  let base = 0;
  let at = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if ((c !== '>' && c !== ' ' && c !== '\t') || (c === '>' && depth >= most)) break;
    column += c === '\t' ? 4 - (column % 4) : 1;
    if (c !== '>') continue;
    depth++;
    // One space after a quote marker belongs to it.
    if (line[i + 1] === ' ') {
      i++;
      column++;
    }
    base = column;
    at = i + 1;
  }
  return { depth, rest: line.slice(at), base };
}

/** The columns of the white space at the start of `rest`, which starts at column `base`. */
function columns(rest: string, base: number): number {
  let column = base;
  for (const c of rest) {
    if (c === ' ') column++;
    else if (c === '\t') column += 4 - (column % 4);
    else break;
  }
  return column - base;
}

/** A list item's marker at the start of a line's rest after its quote markers: where its content
 * starts, in columns from there (one to four spaces after the marker; more make indented code, and
 * the content starts one space after it). */
function itemContent(rest: string): number | undefined {
  const item = /^([ ]*)([-*+]|\d{1,9}[.)])( +)(?=\S)/.exec(rest);
  if (!item) return undefined;
  const spaces = (item[3] ?? '').length;
  return (item[1] ?? '').length + (item[2] ?? '').length + (spaces > 4 ? 1 : spaces);
}

function fenceLead(prefix: string): Omit<FenceLead, 'content'> {
  // The list markers before a quote are the item's, which holds the quote: read as the spaces its
  // other lines have there.
  const items = ITEM_BEFORE_QUOTE.exec(prefix)?.[0];
  if (items !== undefined) {
    const within = itemColumns(items);
    const item = within.at(-1) ?? 0;
    // A line that starts at the left edge stands in no container but its own.
    if (/^\S/.test(items)) within.unshift(0);
    return { ...fenceLead(`${' '.repeat(item)}${prefix.slice(items.length)}`), item, within };
  }
  const { depth, rest, base } = afterQuotes(prefix);
  return {
    depth,
    indent: columns(
      rest.replace(/(?:[-*+]|\d{1,9}[.)])(?=[ \t])/g, (m) => ' '.repeat(m.length)),
      base,
    ),
    marker: /(?:[-*+]|\d[.)])[ \t]/.test(rest),
  };
}

/** Where the content of the container of a fence with `lead` on the line at `start` starts: see
 * `FenceLead`. The lines above, back to a list item with no line less indented than its content
 * between, as far as a line of text at the left edge, which no list item holds. */
function containerContent(
  text: string,
  start: number,
  lead: Omit<FenceLead, 'content'>,
  body: number,
): number {
  if (lead.marker) return lead.indent;
  let lowest = Infinity;
  for (let lines = 0, at = start; lines < 200 && at > body; lines++) {
    // The line before the one at `at`.
    const top = at >= 2 ? text.lastIndexOf('\n', at - 2) + 1 : 0;
    const line = text.slice(top, at - 1).replace(/\r$/, '');
    at = top;
    const { depth, rest } = afterQuotes(line);
    if (depth !== lead.depth) break;
    if (rest.trim() === '') continue;
    const content = itemContent(rest);
    if (content !== undefined && content <= lead.indent && lowest >= content) return content;
    const indent = columns(rest, 0);
    lowest = Math.min(lowest, indent);
    if (indent === 0 && content === undefined) break;
  }
  return 0;
}

/** Where a fence in a quote with only spaces before it stands (`quotedItemAbove`): the columns
 * where the content of the items that hold it starts, outermost first, and whether the line is no
 * fence but indented code, four columns or more past the content of the innermost. */
interface QuotedItem {
  within: number[];
  indented: boolean;
}

/**
 * For a fence on the line at `start` in a quote with only spaces before it (`  > ````): the list
 * items that hold it, from a line above that opened a quote in an item (`- > `), every line between
 * standing in a quote. A line between that is left of an item's content has ended that item.
 * Undefined where there is no such line.
 */
function quotedItemAbove(text: string, start: number, body: number): QuotedItem | undefined {
  const own = text.slice(start, lineEndAt(text, start));
  if (!/^ +>/.test(own)) return undefined;
  const ownLead = columns(own, 0);
  let low = ownLead;
  let first = true;
  let emptyAbove = false;
  for (let lines = 0, at = start; lines < 200 && at > body; lines++) {
    const top = at >= 2 ? text.lastIndexOf('\n', at - 2) + 1 : 0;
    const line = text.slice(top, at - 1).replace(/\r$/, '');
    at = top;
    if (first) emptyAbove = /^[ \t]*>[ \t>]*$/.test(line);
    first = false;
    const items = ITEM_BEFORE_QUOTE.exec(line)?.[0];
    if (items !== undefined) {
      // (An ordered item that can't interrupt the paragraph above is that paragraph's text.)
      if (!opensBlock(text, top, items, body)) return undefined;
      const all = itemColumns(items);
      if (/^\S/.test(items)) all.unshift(0);
      const within = all.filter((column) => column <= low);
      const container = within.at(-1);
      if (container === undefined) return undefined;
      if (ownLead < container + 4) return { within, indented: false };
      // Four columns or more in, after an empty quote line (no paragraph open to take it as a lazy
      // line): indented code in the item. After text, a lazy line, read as it was.
      return emptyAbove && lines > 0 ? { within, indented: true } : undefined;
    }
    if (!/^ *>/.test(line)) return undefined;
    low = Math.min(low, columns(line, 0));
  }
  return undefined;
}

/**
 * After a fence in a quote that starts a list item, which ends at `end`: the lines right under it
 * that stand four columns or more past the content of the quote, or of the item they stand in
 * (`within`, or the left edge), are indented code, which no paragraph is open to take them as lazy lines (CommonMark). Where they end.
 */
function indentedAfter(text: string, end: number, opened: FenceLead): number {
  const within = opened.within ?? [];
  const item = opened.item ?? 0;
  let at = end;
  let open = within;
  // Once a line of indented code outside the fence's quote is read, that quote has ended.
  let left = false;
  // Past lines of quote markers alone, which are empty quotes and leave no paragraph open (and
  // close the items whose content starts right of them).
  let next = end;
  while (next < text.length) {
    const lineEnd = lineEndAt(text, next + 1);
    const line = text.slice(next + 1, lineEnd).replace(/\r$/, '');
    if (line.trim() === '') return at;
    next = lineEnd;
    const lead = columns(line, 0);
    if (/^[ \t]*>[ \t>]*$/.test(line)) {
      open = open.filter((column) => column <= lead);
      continue;
    }
    // In a quote, four columns or more past where its content starts: indented code in it. In the
    // fence's own quote its content may start after a list marker; a quote that starts anew in an
    // item that holds the fence's has none.
    const quoted = afterQuotes(line);
    if (quoted.depth > 0 && quoted.rest.trim() !== '') {
      const own = !left && quoted.depth === opened.depth && lead >= item && lead < item + 4;
      const holder = open.filter((column) => column <= lead).at(-1);
      // (Left of every item, a quote that starts anew at the top level.)
      const top = holder === undefined && lead < 4;
      const inside = own || top || (holder !== undefined && lead < holder + 4);
      if (inside && columns(quoted.rest, quoted.base) >= (own ? opened.content : 0) + 4) {
        at = next;
        continue;
      }
    }
    // The container the line stands in: the innermost item whose content starts at or left of it.
    const container = open.filter((column) => column <= lead).at(-1);
    if (container === undefined || lead < container + 4) return at;
    left = true;
    at = next;
  }
  return at;
}

/**
 * Whether a closing fence with `lead` in front of it closes a block opened with `opened`: in the
 * same quote, and in the same container, indented no more than three columns past where its
 * content starts (CommonMark). A fence indented less is outside the container, and a renderer reads
 * it as opening a block of its own.
 */
function closes(opened: FenceLead, lead: Omit<FenceLead, 'content'>): boolean {
  return (
    lead.depth === opened.depth &&
    lead.indent >= opened.content &&
    lead.indent <= opened.content + 3
  );
}

/**
 * Whether the fence on the line at `start`, with `prefix` in front of it, opens a block. An ordered
 * list item numbered other than 1 can't interrupt a paragraph (CommonMark): after a line of text,
 * its line is text, unless that line is an item of the list it goes on, whose content starts to the
 * right of it, or a heading. The first line of the body has no line above it.
 */
function opensBlock(text: string, start: number, prefix: string, body: number): boolean {
  const { depth, rest } = afterQuotes(prefix);
  const ordered = /^([ ]*)(\d{1,9})[.)][ \t]/.exec(rest);
  if (!ordered || Number(ordered[2]) === 1 || start <= body) return true;
  const above = start >= 2 ? text.lastIndexOf('\n', start - 2) + 1 : 0;
  const line = text.slice(above, start - 1).replace(/\r$/, '');
  const before = afterQuotes(line);
  if (before.rest.trim() === '' || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(before.rest)) return true;
  const content = before.depth === depth ? itemContent(before.rest) : undefined;
  return content !== undefined && content > (ordered[1] ?? '').length;
}

/**
 * Whether the line at `start` goes on a paragraph in a quote as a lazy line, and so opens no fence:
 * the line above is text in a quote whose `>` stands at most three columns in, and this line stands
 * four columns or more right of that `>`. The container that holds the quote starts its content at
 * or left of the `>`, so this line is indented code there, or the quote's own text, which can't
 * interrupt the paragraph (CommonMark). `codeEnd` is where the last code block read ends: a line
 * above in it is code, no paragraph.
 */
function lazyAfterQuote(text: string, start: number, codeEnd: number, body: number): boolean {
  // The least indented of this line and the lazy lines above it.
  let own = columns(text.slice(start, lineEndAt(text, start)), 0);
  if (own < 4) return false;
  // Up past the lazy lines that the paragraph has taken already, to its line in the quote.
  for (let lines = 0, at = start; lines < 50 && at > body; lines++) {
    const above = at >= 2 ? text.lastIndexOf('\n', at - 2) + 1 : 0;
    if (above < body || codeEnd >= at - 1) return false;
    const line = text.slice(above, at - 1).replace(/\r$/, '');
    at = above;
    if (line.trim() === '') return false;
    const lead = columns(line, 0);
    if (lead > 3) {
      own = Math.min(own, lead);
      continue;
    }
    if (line[line.search(/\S/)] !== '>' || own < lead + 4) return false;
    const { rest } = afterQuotes(line);
    // (A line of the quote's text four columns or more in is indented code only after a blank
    // line; such a line, or one that starts a block, is left to be read as before.)
    return !(
      rest.trim() === '' ||
      BLOCK_START.test(rest) ||
      /^[ \t]*</.test(rest) ||
      columns(rest, 0) >= 4
    );
  }
  return false;
}

/** The start of an HTML block of raw text (CommonMark's type 1, and `title`): its name is the first
 * group. */
const RAW_BLOCK = /[ \t]{0,3}<(script|pre|style|textarea|title)(?=[\s>]|$)/iy;

/** A heading is a single line: a code span that starts in one ends there. */
const ATX_HEADING = /^[ \t>]*#{1,6}(?:[ \t]|\r?$)/;

/** A line that ends a paragraph, so a code span can't reach past it. */
const BLANK_LINE = /^[ \t>]*\r?$/;
const BLOCK_START =
  /^[ \t>]*(?:#{1,6}(?:[ \t]|\r?$)|[-*+](?:[ \t]|\r?$)|\d{1,9}[.)](?:[ \t]|\r?$)|`{3,}[^`]*$|~{3,}|([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$)/;

/** One marker found in the text. */
export type Marker =
  | { type: 'open'; id: string; kind: MarkKind; payload?: string; from: number; to: number }
  | { type: 'close'; id: string; from: number; to: number };

/** A `<!-- redlines` comment: where it starts, where its first line ends, and where its `-->` is. */
interface LedgerCandidate {
  start: number;
  headerEnd: number;
  end: number;
  /** A CR alone comes right before it, or ends its first line: it was written with CRs for line
   * breaks, which Redlines doesn't read, so it is a ledger that can't be read (format §5.1). */
  crLines?: true;
}

export interface Scan {
  /** In the order they appear. Nothing is checked beyond the grammar. */
  markers: Marker[];
  /** Every `<!-- redlines` comment outside code, in order. The last one is the ledger. */
  ledgers: LedgerCandidate[];
  /** Where a blank line is content, not the end of a block: fenced code blocks (from the start of
   * the opening fence's line to the end of the closing fence's), HTML comments that are not
   * markers, and `<pre>`, `<script>`, `<style>` and `<textarea>` blocks. */
  verbatim: Verbatim[];
}

/** A range where a blank line is content, and what it is: a fenced code block, a block of raw
 * text (`<pre>`, `<script>`, `<style>`, `<textarea>`) or an HTML comment that is not a marker. */
export interface Verbatim extends Range {
  kind: 'fence' | 'raw' | 'comment';
}

/** What a scan remembers, so that no part of the text is searched again and again. */
interface Memo {
  /** Every position in `[from, to)` is in a paragraph that ends at `to`. */
  paragraph: { from: number; to: number };
  /** The lines in `[from, to)` are one run of lines, made of these blocks (`blocksOf`). */
  run: { from: number; to: number; blocks: Block[] };
  /** There is no `-->` in the rest of the text. */
  noCommentEnd: boolean;
  /** Where the body starts, after front matter. */
  body: number;
}

/**
 * Finds every marker and ledger comment in the text. An HTML comment that isn't a marker is skipped
 * whole, so a marker inside one is not found, as a renderer would not show it either. Fenced code
 * blocks and code spans are skipped, and so is an escaped backtick.
 */
export function scan(text: string): Scan {
  for (const known of recent) if (known.text === text) return known.scanned;
  const scanned = scanText(text).scanned;
  remember(text, scanned);
  return scanned;
}

/** The scan of `text`, whole and not remembered: what an incremental scan must equal. */
export function scanFresh(text: string): Scan {
  return scanText(text).scanned;
}

function remember(text: string, scanned: Scan): void {
  recent.unshift({ text, scanned });
  if (recent.length > RECENT) recent.pop();
}

/**
 * The scan of `after`, which is `before` with `changes`, made from the scan of `before` when that
 * is one of the last few (#700): equal to `scan(after)`, and remembered as it is. An edit that
 * writes a long block or a ledger is read again only where it changed.
 */
export function scanAfter(
  before: string,
  after: string,
  changes: readonly { from: number; to: number }[],
): Scan {
  const known = knownScan(after);
  if (known) return known;
  if (changes.length > 0) {
    const from = minOf(changes.map((change) => change.from));
    const oldTo = maxOf(changes.map((change) => change.to));
    const change = { from, oldTo, newTo: oldTo + after.length - before.length };
    const made = scanChanged(before, after, change);
    if (made) return made;
  }
  return scan(after);
}

/** The scan of `text` if it is among the last few, and none otherwise: it never scans. */
function knownScan(text: string): Scan | undefined {
  for (const known of recent) if (known.text === text) return known.scanned;
  return undefined;
}

/** What an incremental scan needs of an earlier one (#700); kept beside it, so that a scan is what
 * it was. */
interface Trail {
  /** Line starts the scan began a step at, at least `SAMPLE` characters apart, each after a blank
   * line, outside every construct: a scan can start again at one and find what it found. */
  points: number[];
  /** A `<!--` found no `-->` anywhere after it, which a later edit may supply. */
  unclosed: boolean;
}
const trails = new WeakMap<Scan, Trail>();
const SAMPLE = 2000;

/** The lines of look-back that a fence's container takes (`containerContent`). */
const LOOK_BACK = 201;

/** Whether the line before the one that starts at `at` is blank, or there is none. */
function blankBefore(text: string, at: number): boolean {
  if (at === 0) return true;
  if (text[at - 1] !== '\n') return false;
  const top = at >= 2 ? text.lastIndexOf('\n', at - 2) + 1 : 0;
  for (let i = top; i < at - 1; i++) {
    const c = text[i];
    if (c !== ' ' && c !== '\t' && c !== '\r') return false;
  }
  return true;
}

/** An edit: `[from, oldTo)` of the earlier text became `[from, newTo)` of the new one. */
export interface Change {
  from: number;
  oldTo: number;
  newTo: number;
}

/**
 * The scan of `text`, made from the scan of the text before the edit `change` (#700), or undefined
 * when that can't be done and the whole text must be scanned. It scans again from a line start
 * before the edit, which the old scan began a step at after a blank line, with no construct
 * open there, so that nothing before it can change; and it goes on until a line start where the
 * old scan began a step too, more lines past the edit than a fence looks back, so that what
 * follows is what the old scan found, shifted. Equal to `scan(text)`.
 */
export function scanChanged(before: string, text: string, change: Change): Scan | undefined {
  const known = knownScan(text);
  if (known) return known;
  const old = knownScan(before);
  const trail = old && trails.get(old);
  if (!old || !trail || trail.unclosed || trail.points.length === 0) return undefined;
  const { from, oldTo, newTo } = change;
  const delta = newTo - oldTo;
  if (text.length - before.length !== delta || from > oldTo || from > newTo) return undefined;
  // Front matter is read by other rules; an edit in or near it scans the whole text.
  const body = bodyStart(text);
  if (body !== bodyStart(before) || from <= body) return undefined;
  const { points } = trail;
  // The last start before the edit that no raw block, which goes on scanning inside it, covers.
  let index = lastAtMost(points, from);
  while (index >= 0 && old.verbatim.some((v) => v.from < points[index]! && v.to > points[index]!)) {
    index--;
  }
  if (index < 0) return undefined;
  const start = points[index]!;
  let limit = newTo;
  for (let lines = 0; lines < LOOK_BACK && limit < text.length; lines++) {
    const next = text.indexOf('\n', limit);
    limit = next === -1 ? text.length : next + 1;
  }
  const made = scanText(text, true, {
    start,
    stop: (at) => at >= limit && has(points, at - delta),
  });
  if (made.trail.unclosed) return undefined;
  // A scan that reached the end of the text without a line start to stop at has read all the rest.
  const resume = made.stoppedAt === undefined ? Infinity : made.stoppedAt - delta;
  const shift = <T extends { from: number; to: number }>(item: T): T => ({
    ...item,
    from: item.from + delta,
    to: item.to + delta,
  });
  const markers = [
    ...old.markers.filter((m) => m.from < start),
    ...made.scanned.markers,
    ...old.markers.filter((m) => m.from >= resume).map(shift),
  ];
  const ledgers = [
    ...old.ledgers.filter((l) => l.start < start),
    ...made.scanned.ledgers,
    ...old.ledgers
      .filter((l) => l.start >= resume)
      .map((l) => ({
        ...l,
        start: l.start + delta,
        headerEnd: l.headerEnd + delta,
        end: l.end + delta,
      })),
  ];
  const verbatim = [
    ...old.verbatim.filter((v) => v.from < start),
    ...made.scanned.verbatim,
    ...old.verbatim.filter((v) => v.from >= resume).map(shift),
  ];
  const scanned: Scan = { markers, ledgers, verbatim };
  trails.set(scanned, {
    points: [
      ...points.filter((p) => p < start),
      ...made.trail.points,
      ...points.filter((p) => p >= resume).map((p) => p + delta),
    ],
    unclosed: false,
  });
  remember(text, scanned);
  return scanned;
}

/** The index of the last element at most `value`, or -1. */
function lastAtMost(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! <= value) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function has(sorted: readonly number[], value: number): boolean {
  const index = lastAtMost(sorted, value);
  return index >= 0 && sorted[index] === value;
}

/** The scans of the last few texts (up to four whole texts are held, for the life of the process):
 * an edit reads the file before it and after it more than once (the plan, the placement, the
 * ledger, the editor's own parse), and a scan reads every line of a long code block and decodes
 * every payload. A scan is read-only. */
const recent: { text: string; scanned: Scan }[] = [];
const RECENT = 4;

/**
 * Finds the markers in a decoded payload: the old text of a substitution that holds other people's
 * marks (format §3.12). A payload is a piece of the body, so it has no front matter and no ledger
 * of its own: a `---` at its start is a thematic break, and what looks like a ledger is text.
 */
export function scanPayload(text: string): Scan {
  for (const known of recentPayloads) if (known.text === text) return known.scanned;
  const scanned = scanText(text, false).scanned;
  recentPayloads.unshift({ text, scanned });
  if (recentPayloads.length > RECENT) recentPayloads.pop();
  return scanned;
}

const recentPayloads: { text: string; scanned: Scan }[] = [];

/** The kinds of mark whose payload can hold other people's marks (format §3.12): the old text of a
 * substitution, and the text of a deletion (a table's deletion, which holds the table). The line of
 * a deleted row or column holds the comments and highlights that were in it, and no change (format
 * §3.7, rule 4), which the reader of the payload sees to (`readPayloads` in `parse.ts`). */
export function holdsMarks(marker: Extract<Marker, { type: 'open' }>): boolean {
  return (
    (marker.kind === 'sub' || marker.kind === 'del') &&
    marker.payload !== undefined &&
    marker.payload.includes('<!--')
  );
}

/** Scans from `start`, a line start, until the line start where `stop` says so. */
interface Window {
  start: number;
  stop: (at: number) => boolean;
}

function scanText(
  text: string,
  front = true,
  window?: Window,
): { scanned: Scan; trail: Trail; stoppedAt?: number } {
  const markers: Marker[] = [];
  const ledgers: LedgerCandidate[] = [];
  const verbatim: Verbatim[] = [];
  const body = front ? bodyStart(text) : 0;
  const memo: Memo = {
    paragraph: { from: 0, to: 0 },
    run: { from: 0, to: 0, blocks: [] },
    noCommentEnd: false,
    body,
  };
  const points: number[] = [];
  let lastPoint = -SAMPLE;
  let stoppedAt: number | undefined;
  let at = window?.start ?? 0;
  let atLineStart = true;
  while (at < text.length) {
    const from = at;
    // No block starts in front matter.
    if (atLineStart && at < body) atLineStart = false;
    if (atLineStart) {
      if (window && at > window.start && window.stop(at)) {
        stoppedAt = at;
        break;
      }
      if (at - lastPoint >= SAMPLE && blankBefore(text, at)) {
        points.push(at);
        lastPoint = at;
      }
      atLineStart = false;
      FENCE_OPEN.lastIndex = at;
      const fence = FENCE_OPEN.exec(text);
      const run = fence?.[2];
      if (
        fence &&
        run &&
        !(run.startsWith('`') && fence[3]?.includes('`')) &&
        opensBlock(text, at, fence[1] ?? '', body) &&
        !lazyAfterQuote(text, at, verbatim.at(-1)?.to ?? -1, body)
      ) {
        const lead = fenceLead(fence[1] ?? '');
        const above = lead.within ? undefined : quotedItemAbove(text, at, body);
        if (above?.indented) {
          // No fence: a line of indented code in an item, and those under it.
          const lineEnd = lineEndAt(text, at);
          const opened = {
            ...lead,
            content: 0,
            within: above.within,
            item: above.within.at(-1) ?? 0,
          };
          const end = indentedAfter(text, lineEnd, opened);
          verbatim.push({ from: at, to: end, kind: 'fence' });
          at = end;
          continue;
        }
        // A quote at the left edge stands in no container: as an item's quote at column 0 (a fence
        // four columns or more into it is indented code, read as a fence as before). Where its
        // markers stand apart (`>   > `), a list item in the quote may hold the inner one: read as
        // before.
        const edge =
          lead.depth > 0 && lead.indent < 4 && /^>(?: ?>)*[ \t]*$/.test(fence[1] ?? '')
            ? [0]
            : undefined;
        const within = lead.within ?? above?.within ?? edge;
        const item = within?.at(-1);
        const opened = {
          ...lead,
          content: containerContent(text, at, lead, body),
          ...(within && item !== undefined ? { item, within } : {}),
        };
        const closed = fenceEnd(text, run, opened, at + fence[0].length);
        // (A fence in a list item, out of any quote: the lines of indented code in the item under it.)
        const inItem =
          !within && opened.depth === 0 && opened.content > 0
            ? { ...opened, within: [opened.content] }
            : undefined;
        const end = within
          ? indentedAfter(text, closed, opened)
          : inItem
            ? indentedAfter(text, closed, inItem)
            : closed;
        verbatim.push({ from: at, to: end, kind: 'fence' });
        at = end;
        continue;
      }
      // A block of raw text ends at the line that has its closing tag, blank lines or not.
      RAW_BLOCK.lastIndex = at;
      const raw = RAW_BLOCK.exec(text)?.[1];
      if (raw) {
        const closing = new RegExp(`</${raw}>`, 'gi');
        closing.lastIndex = at;
        const found = closing.exec(text);
        // A `title` is an HTML block that a blank line ends (CommonMark's type 6): it is raw text
        // only where its closing tag comes before one.
        const parted =
          raw.toLowerCase() === 'title' &&
          (!found || /\n[ \t]*\r?\n/.test(text.slice(at, found.index)));
        if (!parted)
          verbatim.push({
            from: at,
            to: found ? lineEndAt(text, found.index) : text.length,
            kind: 'raw',
          });
      }
    }
    NEXT.lastIndex = at;
    const next = NEXT.exec(text);
    if (!next) break;
    if (next[0] === '\n') {
      at = next.index + 1;
      atLineStart = true;
    } else if (next[0] === '<!--') {
      at = readComment(text, next.index, markers, ledgers, memo, verbatim);
    } else {
      at = skipCodeSpan(text, next.index, next[0].length, memo);
    }
    // Every step goes on, whatever the text: a file can't keep the scan from ending.
    if (at <= from) at = from + 1;
  }
  const scanned: Scan = { markers, ledgers, verbatim };
  const trail = { points, unclosed: memo.noCommentEnd };
  trails.set(scanned, trail);
  return { scanned, trail, stoppedAt };
}

/** Reads the comment at `at`: a marker, a ledger, or an ordinary comment. Returns where to go on. */
function readComment(
  text: string,
  at: number,
  markers: Marker[],
  ledgers: LedgerCandidate[],
  memo: Memo,
  verbatim: Verbatim[],
): number {
  OPENER.lastIndex = at;
  const open = OPENER.exec(text);
  const [, kind, openId, payload] = open ?? [];
  if (open && kind !== undefined && isKind(kind) && openId !== undefined && isId(openId)) {
    const marker: Marker = { type: 'open', id: openId, kind, from: at, to: at + open[0].length };
    // The operations of a format change are escaped one by one, and a space between them is no
    // space in a value (format §2.6): `parseFormatOps` reads them as they are written.
    if (payload !== undefined) marker.payload = kind === 'fmt' ? payload : decodePayload(payload);
    markers.push(marker);
    return marker.to;
  }
  CLOSER.lastIndex = at;
  const close = CLOSER.exec(text);
  const closeId = close?.[1];
  if (close && closeId !== undefined && isId(closeId)) {
    markers.push({ type: 'close', id: closeId, from: at, to: at + close[0].length });
    return at + close[0].length;
  }
  const end = memo.noCommentEnd ? -1 : text.indexOf('-->', at + 2);
  // Front matter ends at its closing line, whatever it holds: a comment that starts in it and is
  // not closed before the body is not closed (format §3.8).
  if (at < memo.body && end >= memo.body) return at + 4;
  if (end === -1) {
    memo.noCommentEnd = true;
    return at + 4;
  }
  if (at === 0 || text[at - 1] === '\n' || text[at - 1] === '\r') {
    LEDGER_HEAD.lastIndex = at;
    const head = LEDGER_HEAD.exec(text);
    if (head) {
      const headerEnd = at + head[0].length;
      const found: LedgerCandidate = { start: at, headerEnd, end };
      if (text[at - 1] === '\r' || (text[headerEnd] === '\r' && text[headerEnd + 1] !== '\n')) {
        found.crLines = true;
      }
      ledgers.push(found);
      return end + 3;
    }
  }
  verbatim.push({ from: at, to: end + 3, kind: 'comment' });
  return end + 3;
}

function lineEndAt(text: string, from: number): number {
  const newline = text.indexOf('\n', from);
  return newline === -1 ? text.length : newline;
}

/** The end of the fenced code block whose opening line ends at `from`: the end of the closing
 * fence's line; or of the line before the one that ends its container, which ends it too (a line
 * with fewer quote markers, also a blank one, or a line with text left of where the content of its
 * list item starts); or the end of the text when the block is never closed (as in CommonMark). */
function fenceEnd(text: string, run: string, opened: FenceLead, from: number): number {
  let end = lineEndAt(text, from);
  while (end < text.length) {
    const start = end + 1;
    const lineEnd = lineEndAt(text, start);
    const line = text.slice(start, lineEnd).replace(/\r$/, '');
    const { depth, rest, base } = afterQuotes(line);
    if (depth < opened.depth) return end;
    // In a quote that starts a list item, a line with text left of the item's content is outside
    // the item, and one whose `>` stands four columns or more into it is indented code in the item
    // (CommonMark): either way the quote, and the fence in it, end there.
    if (opened.item !== undefined && line.trim() !== '') {
      const lead = columns(line, 0);
      if (lead < opened.item || lead >= opened.item + 4) return end;
    }
    // (Quote markers past the fence's own are text in its code, indented as far as they stand.)
    const own = depth > opened.depth ? afterQuotes(line, opened.depth) : { rest, base };
    if (
      opened.content > 0 &&
      own.rest.trim() !== '' &&
      columns(own.rest, own.base) < opened.content
    )
      return end;
    end = lineEnd;
    const found = FENCE_CLOSE.exec(line);
    const close = found?.[2];
    if (
      close &&
      close.startsWith(run.charAt(0)) &&
      close.length >= run.length &&
      closes(opened, fenceLead(found[1] ?? ''))
    ) {
      return end;
    }
  }
  return text.length;
}

/** Skips the run of backticks at `at`, and the code span it opens, if it opens one. */
function skipCodeSpan(text: string, at: number, length: number, memo: Memo): number {
  let start = at;
  let count = length;
  let backslashes = 0;
  while (text[at - 1 - backslashes] === '\\') backslashes++;
  // An escaped backtick is a backtick, and the others may still open a span.
  if (backslashes % 2 === 1) {
    start++;
    count--;
  }
  if (count === 0) return at + length;
  const end = codeSpanEnd(text, start + count, count, memo);
  return end === -1 ? start + count : end;
}

/** Where the code span opened by `length` backticks, ending at `from`, ends: after the next run of
 * exactly that many, within the paragraph. -1 when there is none. */
function codeSpanEnd(text: string, from: number, length: number, memo: Memo): number {
  let limit = paragraphEnd(text, from, memo);
  // A deeper quote, a line that starts with a comment, or a line under a table outside its
  // container ends the block in the lines of a paragraph (`blocksOf`). An HTML block's lines are
  // raw: a backtick in them opens no span.
  const block = blockAt(text, from, memo);
  if (block.raw) return -1;
  limit = Math.min(limit, block.to - 1);
  // In a row of a table, a code span ends with its cell (GFM): the cells are split at the pipes
  // that no backslash escapes before the spans in them are read (#376).
  if (from >= block.rows) limit = Math.min(limit, cellEnd(text, from));
  // A table's header interrupts the paragraph above it.
  else limit = Math.min(limit, block.rows - 1);
  let position = from;
  for (;;) {
    const run = text.indexOf('`', position);
    if (run === -1 || run >= limit) return -1;
    let end = run + 1;
    while (text[end] === '`') end++;
    if (end - run === length) return end;
    position = end;
  }
}

/** A table's delimiter row: cells of dashes, a colon at either end of each, and a pipe. */
const DELIMITER_ROW = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*\r?$/;

/** A line that starts a bullet item: a `-` and a space with no pipe in front, as `- | -` does. */
const BULLET = /^[ \t>]*-[ \t]/;

/** A line without its HTML comments, markers among them. */
function bare(line: string): string {
  return line.includes('<!--') ? line.replace(/<!--[^]*?-->/g, '') : line;
}

/** Whether a line, without markers, is a delimiter row with a pipe in it. `- | -` is none: micromark
 * reads a list item there, and no table. */
export function delimiterRow(line: string): boolean {
  const row = bare(line);
  return row.includes('|') && DELIMITER_ROW.test(row) && !BULLET.test(row);
}

/** The quote markers in front of a line, and what follows them. */
function quoted(line: string): { depth: number; rest: string } {
  const lead = /^(?:[ \t]*>)*/.exec(line)?.[0] ?? '';
  return { depth: (lead.match(/>/g) ?? []).length, rest: line.slice(lead.length) };
}

/** The quote markers that open a block quote at a line's start: each no more than three spaces
 * after the line's start, or after the one before it and its space. A `>` further in is text, or
 * indented code, and opens none. */
function quoteStarts(line: string): number {
  const lead = /^(?: {0,3}>(?: {0,4}>)*)?/.exec(line)?.[0] ?? '';
  return (lead.match(/>/g) ?? []).length;
}

/** A list item's marker and the white space after it. */
const ITEM_MARKER = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;

/** The container that the first line of a block stands in, which the lines under it stand in too:
 * its quote markers, whether a list item's marker follows them, and how deep it is in quotes, with
 * those in the item. */
interface Container {
  quotes: number;
  item: boolean;
  depth: number;
  /** Where the item's content starts, in columns after the quote markers in front of it. */
  content: number;
}

function containerOf(first: string): Container {
  const outer = quoted(first);
  const item = ITEM_MARKER.exec(outer.rest);
  if (!item) return { quotes: outer.depth, item: false, depth: outer.depth, content: 0 };
  const inner = quoted(outer.rest.slice(item[0].length)).depth;
  // One to four spaces after the marker; more make indented code, and the content starts one space
  // after it.
  const marker = item[0].trimEnd().length;
  const spaces = item[0].length - marker;
  const content = marker + (spaces === 0 || spaces > 4 ? 1 : spaces);
  return { quotes: outer.depth, item: true, depth: outer.depth + inner, content };
}

/**
 * Whether `line`, under the first line of a block, stands in the container that line opens, and is
 * not lazy: it has as many `>`, and under a list item's line it is indented as far as the item's
 * content, after the quote markers in front of the item. A line with more `>` opens a quote in it.
 * A table's header, delimiter row and rows can't be lazy lines (micromark): a lazy line starts no
 * table, and ends one.
 */
function inContainerOf(container: Container, line: string): boolean {
  const { depth } = quoted(line);
  if (depth !== container.depth) return depth > container.depth;
  if (!container.item) return true;
  let rest = line;
  for (let quotes = 0; quotes < container.quotes; quotes++)
    rest = rest.slice(rest.indexOf('>') + 1);
  return columns(rest, 0) >= container.content;
}

/** How many cells a table's row has, as GFM counts them (micromark): it is split at the pipes that
 * no backslash escapes, a pipe at either end of it ends no cell, and white space alone between two
 * pipes is a cell. `row` is the line after its container's markers. */
function cellCount(row: string): number {
  const line = row.endsWith('\r') ? row.slice(0, -1) : row;
  let cells = 0;
  let at = 0;
  while (line[at] === ' ' || line[at] === '\t') at++;
  // A cell starts at the line's start, or after a pipe, when anything follows.
  let open = at < line.length && line[at] !== '|';
  while (at < line.length) {
    const c = line[at];
    if (c === ' ' || c === '\t') {
      at++;
      continue;
    }
    if (open) {
      cells++;
      open = false;
    }
    if (c === '|') {
      open = true;
      at++;
      continue;
    }
    while (at < line.length && line[at] !== '|' && line[at] !== ' ' && line[at] !== '\t') {
      at += line[at] === '\\' && (line[at + 1] === '\\' || line[at + 1] === '|') ? 2 : 1;
    }
  }
  return cells;
}

/** Whether the line at `line` (ending at `end`) is a table's header in a block whose first line
 * opens `container` (`isFirst` when it is that line): it has a pipe, and a delimiter row with as
 * many cells follows it (GFM: else there is no table), both in the container, at its depth. */
function headerAt(
  text: string,
  container: Container,
  first: number,
  line: number,
  end: number,
): boolean {
  const isFirst = line === first;
  const header = text.slice(line, end);
  const delimiter = text.slice(end + 1, lineEndAt(text, end + 1));
  if (!header.includes('|') || !delimiterRow(delimiter)) return false;
  if (quoted(delimiter).depth !== container.depth || !inContainerOf(container, delimiter)) {
    return false;
  }
  if (!isFirst && (quoted(header).depth !== container.depth || !inContainerOf(container, header))) {
    return false;
  }
  // Four columns in, past the block's first line, a header or delimiter row is the paragraph's, and
  // makes no table (format §3.7). A block whose first line is that far in is left as it reads: it
  // may be a list item's paragraph whose item this can't see.
  if (
    !codeIndented(text.slice(first, lineEndAt(text, first)), container) &&
    (codeIndented(delimiter, container) || (!isFirst && codeIndented(header, container)))
  ) {
    return false;
  }
  // The header's cells, after its container's markers (a list item's too, on the item's line), and
  // without the markers that end it, which the format's reader takes as white space (format §3.7).
  let row = quoted(header.replace(TRAILING_MARKERS, '')).rest;
  const item = isFirst ? ITEM_MARKER.exec(row) : null;
  if (item) row = quoted(row.slice(item[0].length)).rest;
  return cellCount(row) === (bare(delimiter).match(/-+/g) ?? []).length;
}

/** The markers of a split or the closer of a mark that end a line (`blankTrailingMarkers` in
 * `table.ts`). */
const TRAILING_MARKERS = /(?:<!--(?:split [a-z0-9]{4}|\/[a-z0-9]{4})-->)+(?=[ \t]*\r?$)/;

/** A block of a run of lines: its lines `[from, to)`, where its table's rows start (`to` when it
 * holds no table), and whether its lines are raw, with no code span in them: an HTML block that a
 * comment starts, or an indented code block. */
interface Block {
  from: number;
  to: number;
  rows: number;
  raw: boolean;
}

/** Whether `line` is indented four columns or more past where the content of `container` starts:
 * indented code where it starts a block, and its next line where the block goes on. */
function codeIndented(line: string, container: Container): boolean {
  const { rest } = quoted(line);
  return rest.trim() !== '' && columns(rest, 0) - contentColumn(container, line) >= 4;
}

/** The column where the content of the container that `line` stands in starts, after the line's
 * quote markers: that of the list item of `container` when the line is in it, or else after the
 * space that follows its last quote marker. A lazy line stands in less than `container`. */
function contentColumn(container: Container, line: string): number {
  const { depth, rest } = quoted(line);
  if (container.item && depth === container.depth && inContainerOf(container, line)) {
    return container.content;
  }
  return depth > 0 && rest[0] === ' ' ? 1 : 0;
}

/** Where the HTML block that the line at `line` starts ends, or -1 when it starts none: a line that
 * starts with a comment that is no marker, after its container's markers and up to three spaces,
 * starts one (CommonMark's second kind), also in a paragraph or under a table's rows, and it ends at
 * the end of the line with the comment's `-->`, or of the text. `container` is that of the block above, under which
 * the line stands, and none for a block's first line, whose own markers are read. */
function htmlEnd(text: string, line: number, container?: Container): number {
  const end = lineEndAt(text, line);
  const own = text.slice(line, end);
  let rest = quoted(own).rest;
  let content: number;
  if (container) content = contentColumn(container, own);
  else {
    const item = ITEM_MARKER.exec(rest);
    if (item) rest = quoted(rest.slice(item[0].length)).rest;
    content = item ? 0 : contentColumn(containerOf(own), own);
  }
  const spaces = /^ */.exec(rest)?.[0].length ?? 0;
  if (spaces - content > 3 || !rest.startsWith('<!--', spaces)) return -1;
  const open = end - rest.length + rest.indexOf('<!--');
  if (isMarkerAt(text, open)) return -1;
  const close = text.indexOf('-->', open + 2);
  return close === -1 ? text.length : lineEndAt(text, close);
}

/** Whether a marker starts at `at`. No line starts with one (format §3.2): where a write would
 * start one, the line is read as it would read without it, as the line of the paragraph it is, so
 * that a marker that a write would put inside a code span that way is read as in code, and the
 * write is refused or placed otherwise. */
function isMarkerAt(text: string, at: number): boolean {
  OPENER.lastIndex = at;
  const open = OPENER.exec(text);
  if (open && open[1] !== undefined && isKind(open[1]) && open[2] !== undefined && isId(open[2])) {
    return true;
  }
  CLOSER.lastIndex = at;
  const close = CLOSER.exec(text);
  return close?.[1] !== undefined && isId(close[1]);
}

/**
 * The blocks of the run of lines that starts at `start`, the line after a blank line or a line that
 * starts a block; the run goes on to the next such line. It is one block, or more: a line that opens
 * a deeper quote ends a paragraph or a table and starts a block, and so does a line under a table's
 * rows that stands outside its container, which a table never takes as a lazy line (micromark). A
 * block's table starts at its header, the first line with a pipe that a delimiter row with as many
 * cells follows, and its rows go on to the end of the block. Not a Markdown parser: the shape of a
 * GFM table, as a code span needs it to know where its cell ends.
 */
function blocksOf(text: string, start: number): { to: number; blocks: Block[] } {
  const blocks: Block[] = [];
  let first = start;
  let container = containerOf(text.slice(start, lineEndAt(text, start)));
  let rows = -1;
  let html = htmlEnd(text, start);
  let code = false;
  let line = start;
  let end = lineEndAt(text, line);
  for (;;) {
    const next = end + 1;
    if (next >= text.length) break;
    const nextEnd = lineEndAt(text, next);
    const after = text.slice(next, nextEnd);
    // A delimiter row is never such a line, so a table's header can't end its run.
    if (BLANK_LINE.test(after) || BLOCK_START.test(after)) break;
    // The lines of a comment that goes on are its HTML block's, and indented lines go on indented
    // code.
    if ((html !== -1 && next <= html) || (code && codeIndented(after, container))) {
      line = next;
      end = nextEnd;
      continue;
    }
    const raw = html !== -1 || code;
    if (!raw && rows === -1 && headerAt(text, container, first, line, end)) rows = line;
    else if (
      raw ||
      quoteStarts(after) > container.depth ||
      (rows !== -1 && !inContainerOf(container, after)) ||
      htmlEnd(text, next, container) !== -1
    ) {
      blocks.push({ from: first, to: next, rows: rows === -1 ? next : rows, raw });
      // A block after an HTML block, or a deeper quote's, or the line that ends a table, opens no
      // paragraph above it: indented, it is indented code.
      const same = quoted(after).depth === container.depth && inContainerOf(container, after);
      if (!same) container = containerOf(after);
      first = next;
      rows = -1;
      html = htmlEnd(text, next, container);
      code = html === -1 && codeIndented(after, container);
    }
    line = next;
    end = nextEnd;
  }
  blocks.push({
    from: first,
    to: end + 1,
    rows: rows === -1 ? end + 1 : rows,
    raw: html !== -1 || code,
  });
  return { to: end + 1, blocks };
}

/** The block that holds `from`, of its run, which is read once. */
function blockAt(text: string, from: number, memo: Memo): Block {
  let run = memo.run;
  if (from < run.from || from >= run.to) {
    // Back to the first line of the run.
    let start = text.lastIndexOf('\n', from - 1) + 1;
    while (start > memo.body) {
      if (BLOCK_START.test(text.slice(start, lineEndAt(text, start)))) break;
      const above = text.lastIndexOf('\n', start - 2) + 1;
      if (BLANK_LINE.test(text.slice(above, start - 1))) break;
      start = above;
    }
    const { to, blocks } = blocksOf(text, start);
    run = memo.run = { from: start, to, blocks };
  }
  for (const block of run.blocks) if (from < block.to) return block;
  return run.blocks[run.blocks.length - 1]!;
}

/** Where the cell that holds `from` ends: at the next pipe that no backslash escapes, or at the end
 * of the line. */
export function cellEnd(text: string, from: number): number {
  const end = lineEndAt(text, from);
  for (let at = text.indexOf('|', from); at !== -1 && at < end; at = text.indexOf('|', at + 1)) {
    let backslashes = 0;
    while (text[at - 1 - backslashes] === '\\') backslashes++;
    if (backslashes % 2 === 0) return at;
  }
  return end;
}

/** The rows of the tables in a text, each from its header to the end of its block (a blank line, a
 * line that starts another block, a deeper quote, a line outside the table's container, or the end
 * of the text), as the scan reads them. */
export function tableRows(text: string): Range[] {
  const found: Range[] = [];
  if (!text.includes('|') || !text.includes('-')) return found;
  for (let line = 0; line < text.length;) {
    const end = lineEndAt(text, line);
    if (BLANK_LINE.test(text.slice(line, end))) {
      line = end + 1;
      continue;
    }
    const run = blocksOf(text, line);
    for (const block of run.blocks) {
      if (block.rows < block.to) {
        found.push({ from: block.rows, to: Math.min(block.to, text.length) });
      }
    }
    line = run.to;
  }
  return found;
}

/** Where the paragraph that holds `from` ends: at its last line's break, or the end of the text.
 * A paragraph goes on until a blank line or a line that starts another block; a heading is one
 * line. All the spans in a paragraph share one answer. */
function paragraphEnd(text: string, from: number, memo: Memo): number {
  const known = memo.paragraph;
  if (from >= known.from && from < known.to) return known.to;
  const lineStart = text.lastIndexOf('\n', from - 1) + 1;
  let end = lineEndAt(text, from);
  // A code span in front matter ends there: the body is no more of its line's paragraph.
  const limit = from < memo.body ? memo.body - 1 : text.length;
  if (!ATX_HEADING.test(text.slice(lineStart, end))) {
    while (end < limit) {
      const nextEnd = lineEndAt(text, end + 1);
      const line = text.slice(end + 1, nextEnd);
      if (BLANK_LINE.test(line) || BLOCK_START.test(line)) break;
      end = nextEnd;
    }
  }
  memo.paragraph = { from: lineStart, to: end };
  return end;
}
