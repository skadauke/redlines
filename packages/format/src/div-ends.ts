// A comment or a highlight whose range starts or ends on a `:::` line, the fence of a pandoc div
// (format §3.1, rule 9: pandoc takes a fence only when nothing else is on its line). It is not refused:
// the end is widened. A range that reaches out of the div, or is only on its fences, takes the whole div,
// with its opener alone on the line before the opening fence and its closer alone on the line after
// the closing fence (as for an include, include.ts); a range that is inside the div, with one end
// on a fence, is pulled in to the div's body. Pandoc files only.

import { isPandoc } from './dialect.ts';
import { frontMatterEnd, lineEnd, lineStart } from './blocks.ts';
import { scan } from './scan.ts';
import type { AroundInclude } from './include.ts';
import type { Range, TextChange } from './types.ts';

/** A fenced div: the lines of its fences, as ranges without their line breaks. */
interface Div {
  open: Range;
  close: Range;
}

// A fence after its quote markers, indented by three columns at most past the text of the list item
// it is in (four are code): the editor's reading of a div, which draws it
// (`packages/editor/src/preview/divs.ts`, #1530, #1550).
const OPENING = /^ *:{3,}[ \t]*\S/;
const CLOSING = /^ *:{3,}[ \t]*$/;
/** Pandoc's opening fence: attributes in braces or one word, then colons if any (#2286). */
const PANDOC_OPENING = /^ *:{3,}[ \t]*(?:\{[^}\n]*\}|[^\s{}:<>]+)[ \t]*(?::+[ \t]*)?$/;
const CODE_FENCE = /^[ \t]*(`{3,}|~{3,})/;
const MAY_MATTER = /^[ \t]*[`~:]/;
const FENCE_INDENT = 3;
const ITEM_START = /^( *)([-+*]|\d{1,9}[.)])(?:( +)(?=\S)|[ \t]*$)/;
const QUOTE_FIRST = /^ *>[ ]?/;
const QUOTE_NEXT = /^ {0,3}>[ ]?/;

/** The column at which a line that starts a list item has its text, or null for any other line. */
function itemText(line: string): number | null {
  const found = ITEM_START.exec(line);
  if (!found) return null;
  const spaces = found[3]?.length ?? 0;
  return (
    (found[1] ?? '').length + (found[2] ?? '').length + (spaces === 0 || spaces > 4 ? 1 : spaces)
  );
}

/** How many block quotes a line is in, and where its text starts. */
function quoteOf(line: string, most = Infinity): { depth: number; at: number } {
  let depth = 0;
  let at = 0;
  for (
    let found = QUOTE_FIRST.exec(line);
    found && depth < most;
    found = QUOTE_NEXT.exec(line.slice(at))
  ) {
    depth++;
    at += found[0].length;
  }
  return { depth, at };
}

/** The comments of a text that run over more than one line, in order: markers with their payloads,
 * ledgers and HTML comments that are not markers. */
function commentLines(text: string): Range[] {
  if (!text.includes('<!--')) return [];
  const scanned = scan(text);
  const ranges: Range[] = [
    ...scanned.markers.map(({ from, to }) => ({ from, to })),
    ...scanned.ledgers.map(({ start, end }) => ({ from: start, to: end })),
    ...scanned.verbatim.filter((v) => v.kind === 'comment'),
  ].filter(({ from, to }) => text.indexOf('\n', from) !== -1 && text.indexOf('\n', from) < to);
  return ranges.sort((a, b) => a.from - b.from);
}

/** The closed divs of a text, in the order of their closing fences; code and front matter hold none.
 * A div is in the quotes and the list items its fences are in, at any depth. */
function divsOf(text: string, opening = OPENING): Div[] {
  const divs: Div[] = [];
  // The comments that hold lines: a marker's payload, the ledger, an HTML comment. A line that starts
  // in one is no fence, for pandoc as for the editor (#2286).
  const held = commentLines(text);
  let heldAt = 0;
  const open: { line: Range; quote: number }[] = [];
  /** The fence that opened the code block the line is in, and how many quotes it is in. */
  let code: { fence: string; quote: number } | null = null;
  // Where the text of each list item that the line is in starts, the outermost first.
  const items: number[] = [];
  const front = frontMatterEnd(text);
  let next = front === -1 ? 0 : front + 1;
  while (next <= text.length) {
    const at = next;
    const end = lineEnd(text, at);
    next = end >= text.length ? text.length + 1 : text.indexOf('\n', end) + 1;
    while (heldAt < held.length && held[heldAt]!.to <= at) heldAt++;
    if (heldAt < held.length && held[heldAt]!.from < at) continue;
    const line = text.slice(at, end).replace(/\r$/, '');
    const lead = line.length - line.trimStart().length;
    if (code === null && lead < line.length) {
      // A line that is less indented than an item's text is outside the item; a blank line is not.
      while (items.length > 0 && lead < items.at(-1)!) items.pop();
      // An item that starts four columns or more past its container is code, not an item.
      const column = lead - (items.at(-1) ?? 0) <= FENCE_INDENT ? itemText(line) : null;
      if (column !== null) items.push(column);
    }
    const margin = items.at(-1) ?? 0;
    // A quote is the line's marks, indented by three columns at most past the item it is in.
    let quote =
      lead - margin <= FENCE_INDENT && line[lead] === '>' ? quoteOf(line) : { depth: 0, at: 0 };
    if (code !== null && code.quote > 0) {
      // A code block in a quote ends with the quote.
      const inside = quoteOf(line, code.quote);
      if (inside.depth === code.quote) quote = inside;
      else code = null;
    } else if (code !== null) quote = { depth: 0, at: 0 };
    const rest = line.slice(quote.at);
    const fence = MAY_MATTER.test(rest) ? CODE_FENCE.exec(rest) : null;
    if (code !== null) {
      if (
        fence?.[1] &&
        fence[1][0] === code.fence[0] &&
        fence[1].length >= code.fence.length &&
        /^[ \t]*$/.test(rest.slice(fence[0].length))
      ) {
        code = null;
      }
      continue;
    }
    // A line that is not in a quote ends the divs that were in one.
    while (open.length > 0 && open.at(-1)!.quote > quote.depth) open.pop();
    if (!MAY_MATTER.test(rest)) continue;
    if (fence?.[1]) {
      code = { fence: fence[1], quote: quote.depth };
      continue;
    }
    const indent = quote.depth > 0 ? rest.length - rest.trimStart().length : lead - margin;
    if (indent > FENCE_INDENT) continue;
    if (CLOSING.test(rest)) {
      const top = open.at(-1);
      if (top?.quote === quote.depth) {
        open.pop();
        divs.push({ open: top.line, close: { from: at, to: end } });
      }
    } else if (opening.test(rest)) open.push({ line: { from: at, to: end }, quote: quote.depth });
  }
  return divs;
}

/**
 * The fence lines of a text's closed divs, without their line breaks, in no order: what pandoc reads
 * as lines of their own, and the format's judge reads so in a pandoc file (format §12, #2268). An
 * opening fence is of pandoc's shape here: `::: {.x} words` or `:::<!--/id-->beta` is none.
 */
export function divFenceLines(text: string): Range[] {
  if (!/^[ \t>]*:{3,}/m.test(text)) return [];
  return divsOf(text, PANDOC_OPENING).flatMap((div) => [div.open, div.close]);
}

/** Whether the line under an opening fence is a block's start for the write in progress
 * (`withoutFenceStarts`). */
let fenceStarts = true;

/** Whether the write in progress reads fences as pandoc does (`asJudged`): not in a write that
 * `withoutFenceStarts` makes as before #2268, which is judged as it was then too. */
export const fencesJudged = () => fenceStarts;

/** `run`, with the line under an opening fence no block's start: the edit is written as it was
 * before #2268, widened where an opener can't go. */
export function withoutFenceStarts<T>(run: () => T): T {
  const was = fenceStarts;
  fenceStarts = false;
  try {
    return run();
  } finally {
    fenceStarts = was;
  }
}

/**
 * Whether an edit of a pandoc file is on the line right under a div's opening fence but is no plain
 * insertion at that line's start (#2286): it stands inside the line's white space and quote markers,
 * or in front of a bullet or a quote marker of the body's own, or the line is a heading before the
 * edit or after it. Quarto takes a callout's first heading for its title, which a line of its own in
 * front of it would cost (format §9.4).
 */
export function offFenceColumn(text: string, edit: TextChange): boolean {
  if (!isPandoc() || !text.includes(':::')) return false;
  if (besideOpenerRun(text, edit)) return true;
  const start = lineStart(text, edit.from);
  if (start === 0) return false;
  const above = lineStart(text, start - 1);
  if (!/^[ \t>]*:{3,}/.test(text.slice(above, start))) return false;
  if (!divsOf(text).some((div) => div.open.from === above && div.close.from >= start)) return false;
  const line = text.slice(start, lineEnd(text, edit.from));
  const lead = /^[ \t>]*/.exec(line)![0].length;
  if (edit.from < start + lead) return true;
  const typed = `${text.slice(start + lead, edit.from)}${edit.insert}${text.slice(edit.to, lineEnd(text, edit.to))}`;
  const leading = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|\r?$)|^>|^#{1,6}(?:[ \t]|\r?$)/;
  return leading.test(line.slice(lead)) || leading.test(typed);
}

/**
 * Whether an edit of a pandoc file is in the run of an opener alone on the first line of a div's
 * body (`inOpenerRunUnderFence`): written as before #2286 with Track Changes on and off. With Track
 * Changes on, so is one that takes in a line of that div's fences (`onFenceOfOpenerRun`); with it
 * off, that one is judged in pandoc's reading, where it is asked about (`ACCEPT_FIRST`).
 */
export function besideOpenerRun(text: string, edit: TextChange, tracked = true): boolean {
  if (!isPandoc() || !text.includes(':::')) return false;
  return inOpenerRunUnderFence(text, edit.from) || (tracked && onFenceOfOpenerRun(text, edit));
}

/** A line with a marker's opener alone on it, behind its container's white space and quote markers. */
const LONE_OPENER_LINE = /^[ \t>]*<!--[a-z]+ [^>]*-->\r?$/;

/**
 * Whether `position` is in the run of an opener that stands alone on the first line of a div's body
 * (format §9.4): on that line, on the blank lines under it, or in the white space and quote markers
 * in front of the text it opens, up to that text's start. The view hides the run. A plain insertion
 * placed in it would be moved to the text's start, so that the newest text is not the edit, and at
 * the text's start its rejection would leave the other opener starting the line, which can't be
 * written: the edit is written as before #2286, as for any line of a fence (#2286, review round 2).
 */
function inOpenerRunUnderFence(text: string, position: number): boolean {
  const line = lineStart(text, position);
  const own = text.slice(line, lineEnd(text, position));
  const lead = /^[ \t>]*/.exec(own)![0].length;
  if (position > line + lead && !/^[ \t>]*\r?$/.test(own) && !LONE_OPENER_LINE.test(own))
    return false;
  for (let at = line; at > 0;) {
    const above = lineStart(text, at - 1);
    const over = text.slice(above, at - 1).replace(/\r$/, '');
    if (/^[ \t>]*:{3,}/.test(over))
      return (
        LONE_OPENER_LINE.test(text.slice(at, lineEnd(text, at))) &&
        divsOf(text).some((div) => div.open.from === above && div.close.from >= at)
      );
    if (!/^[ \t>]*$/.test(over) && !LONE_OPENER_LINE.test(over)) return false;
    at = above;
  }
  return false;
}

/**
 * Whether an edit takes in a line of the fences of a div whose body starts with an opener alone on
 * its line, or the line break that ends one: such a write is widened over the fences, and the
 * other person's opener would be held in the author's replacement. It is written as before #2286,
 * which asks for it to go untracked (#2286, review round 2).
 */
function onFenceOfOpenerRun(text: string, edit: TextChange): boolean {
  return divsOf(text).some((div) => {
    const first = lineEnd(text, div.open.from) + 1;
    if (first >= div.close.from || !LONE_OPENER_LINE.test(text.slice(first, lineEnd(text, first))))
      return false;
    const touches = (fence: { from: number; to: number }) =>
      edit.from <= lineEnd(text, fence.from) + 1 && edit.to >= fence.from;
    return touches(div.open) || touches(div.close);
  });
}

/**
 * Whether `position` is at the start of the first line of a closed div's body, in a pandoc file:
 * the line right under the opening fence, with nothing but its container's white space and quote
 * markers in front of `position`. Pandoc reads the fence as a line of its own, so an opener there
 * takes a line of its own in front of the body's text, as at a block's start (format §3.3, §9.4,
 * #2268): on the fence's line no marker may stand (§3.1, rule 9). Not under a fence indented into
 * a list item right under the item's text, where that line's blank line would loosen the list, and
 * not in a write that `offFenceColumn` turns it off for (#2286).
 */
export function underDivFence(text: string, position: number): boolean {
  if (!isPandoc()) return false;
  if (!fenceStarts) return false;
  const start = lineStart(text, position);
  if (start === 0 || !/^[ \t>]*$/.test(text.slice(start, position))) return false;
  const above = lineStart(text, start - 1);
  // Cheap first: the line above must look like a fence.
  if (!/^[ \t>]*:{3,}/.test(text.slice(above, start))) return false;
  const div = divsOf(text).find((div) => div.open.from === above && div.close.from >= start);
  if (!div) return false;
  // A fence indented into a list item, right under the item's text: the blank line under the
  // opener would make a tight list loose. The edit is widened there, as before (§3.12).
  if (/^(?:[ \t]*>[ ]?)*[ \t]/.test(text.slice(above, start)) && above > 0) {
    const over = lineStart(text, above - 1);
    if (!/^[ \t>]*\r?\n?$/.test(text.slice(over, above))) return false;
  }
  return true;
}

const OPENER_LINE = /^[ \t>]*<!--(?:cmt|hl|fmt) [^>]*-->\r?$/;
const CLOSER_LINE = /^[ \t>]*(?:<!--\/\w+-->)+\r?$/;

/** How many characters the line that starts at `line` has in front of its text: the white space and
 * the quote markers. A marker on a line of its own beside it takes them too, and so is a line of the
 * same quote and the same list item: at the left edge it would end both for other readers. */
const leadOf = (text: string, line: number) =>
  /^[ \t>]*/.exec(text.slice(line, lineEnd(text, line)))![0].length;

/** What a line of a body starts with before its text: white space, quote markers, a bullet or a
 * number with a task box, a heading's `#`s. No marker goes there (format §3.2). */
const LINE_PREFIX =
  /^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+(?:\[[ xX]\][ \t]+)?|#{1,6}[ \t]+))*[ \t]*/;

/**
 * Where a range that ends at `end`, in the prefix of a line of a div's body or right at its start,
 * ends instead: at the end of the text of the last line above it in the body that has text, behind
 * a hard break's spaces or backslash, as a triple-click's line and its line break end at that line's
 * end. A closer at the start of the line's text would start that line, and the rest of the line
 * would be read as HTML (#1704). `bodyStart` is where the body's first line starts; at that line
 * there is none above, and undefined is returned.
 */
function endBack(text: string, end: number, bodyStart: number): number | undefined {
  const line = lineStart(text, end);
  const prefix = LINE_PREFIX.exec(text.slice(line, lineEnd(text, line)))![0].length;
  if (end > line + prefix) return end;
  for (let at = line; at > bodyStart;) {
    const above = lineStart(text, at - 1);
    const content = text.slice(above, lineEnd(text, above)).replace(/\r$/, '');
    if (!/^[ \t>]*$/.test(content)) {
      let back = above + content.length;
      while (back > above && /[ \t]/.test(text[back - 1]!)) back--;
      if (text[back - 1] === '\\') back--;
      return back;
    }
    at = above;
  }
  return undefined;
}

/**
 * Where the closer of a range that ends at the end of `div`'s body goes when the closing fence is a
 * lazy line of the paragraph above it, in a list item or a quote deeper than the fence (a body that
 * is a list or a quote): at the end of that paragraph's text. On a line of its own above the fence,
 * the closer would end that list or quote, and the fence would be read outside it. Undefined where
 * the line above the fence is no such paragraph text: the closer takes a line of its own.
 */
function lazyEnd(text: string, div: Div): number | undefined {
  const line = lineStart(text, div.close.from - 1);
  const content = text.slice(line, lineEnd(text, line));
  const prefix = LINE_PREFIX.exec(content)![0];
  const rest = content.slice(prefix.length);
  const fenceLead = text.slice(div.close.from, div.close.from + leadOf(text, div.close.from));
  if (prefix === fenceLead || /^\s*$/.test(rest)) return undefined;
  if (/^(?:```|~~~|<|\||(?:[-*_][ \t]*){3,}$)/.test(rest)) return undefined;
  return endBack(text, div.close.from, line);
}

/** The start of the lines above `at` that hold only the openers of marks around the div that starts
 * there (a change of a callout's type has a blank line under its opener, which goes with it). */
function outsideOpeners(text: string, at: number): number {
  let start = at;
  while (start > 0) {
    const above = lineStart(text, start - 1);
    const content = text.slice(above, start - 1).replace(/\r$/, '');
    if (OPENER_LINE.test(content)) {
      start = above;
      continue;
    }
    if (/^[ \t>]*$/.test(content) && above > 0) {
      const over = lineStart(text, above - 1);
      if (/^[ \t>]*<!--fmt [^>]*-->\r?$/.test(text.slice(over, above - 1))) {
        start = over;
        continue;
      }
    }
    break;
  }
  return start;
}

/** The end of the lines under `at` that hold only the closers of the marks around the div. */
function outsideClosers(text: string, at: number): number {
  let end = at;
  for (;;) {
    const below = end + (text[end] === '\r' ? 2 : 1);
    if (end >= text.length || below > text.length) return end;
    const last = lineEnd(text, below);
    if (!CLOSER_LINE.test(text.slice(below, last))) return end;
    end = last;
  }
}

/** What a range comes to once its ends are off the fences. */
interface FencedRange {
  /** The range to place with the usual rules, none of whose ends is on a fence line. */
  inner: Range;
  /** Where both ends go out of divs: the whole div, with no other placing to do. */
  whole?: AroundInclude;
  /** The placed range, with the ends that were out of a div taken to the div's fences. */
  apply(placed: AroundInclude): AroundInclude;
}

const onLine = (line: Range, position: number) => position >= line.from && position <= line.to;

/** The innermost div that has a fence on the line of `position`. */
function fenceAt(divs: readonly Div[], position: number): Div | undefined {
  return divs
    .filter((div) => onLine(div.open, position) || onLine(div.close, position))
    .toSorted((a, b) => b.open.from - a.open.from)[0];
}

/** Whether `position` is in the body of `div`: on a line between its fences. */
const inBody = (div: Div, position: number) => position > div.open.to && position < div.close.from;

/**
 * The range with its ends off the fences: an end on a fence of a div that the other end is inside
 * of is pulled in to the body, and any other goes out to the whole div.
 */
export function aroundFences(text: string, range: Range): FencedRange {
  const same: FencedRange = { inner: range, apply: (placed) => placed };
  if (!isPandoc() || !text.includes(':::')) return same;
  const divs = divsOf(text);
  // A range that ends with the line break of a closing fence ends on the fence.
  if (range.to > range.from && text[range.to - 1] === '\n') {
    const end = range.to - (text[range.to - 2] === '\r' ? 2 : 1);
    if (divs.some((div) => div.close.to === end)) range = { from: range.from, to: end };
  }
  const bodyStart = (div: Div) => div.open.to + (text[div.open.to] === '\r' ? 2 : 1);
  // An end in the prefix of a body's line, or at its start, goes back to the end of the text above.
  const holder = divs
    .filter((div) => inBody(div, range.to) && !onLine(div.close, range.to))
    .toSorted((a, b) => b.open.from - a.open.from)[0];
  if (holder && range.to > range.from && !fenceAt(divs, range.to)) {
    const back = endBack(text, range.to, bodyStart(holder));
    range = { from: range.from, to: Math.max(range.from, back ?? range.from) };
  }
  const first = fenceAt(divs, range.from);
  const last = fenceAt(divs, range.to);
  const bodyEnd = (div: Div) => lineEnd(text, div.close.from - 1);
  // A start at the first column of a body's first line has the fence above it, where its opener
  // would go: it takes a line of its own under the fence. In a quote or a list item the first column
  // is the one after the white space and the quote markers that the line has as the fence has them,
  // which the opener's line takes too, so that it is a line of the same quote or item (#1704).
  const lead = (div: Div) => {
    const body = bodyStart(div);
    let shared = 0;
    while (
      body + shared < div.close.from &&
      /[ \t>]/.test(text[body + shared]!) &&
      text[body + shared] === text[div.open.from + shared]
    ) {
      shared++;
    }
    return shared;
  };
  // (Not a body that starts with a heading: Quarto takes that heading for the callout's title, and
  // the opener's line in front of it would be a block of its own there, which would cost the callout
  // its title. The opener goes in the heading, after its `#`s, by the usual rules.)
  const startsWithHeading = (div: Div) =>
    /^#{1,6}(?:[ \t]|$)/.test(
      text.slice(bodyStart(div) + lead(div), lineEnd(text, bodyStart(div))),
    );
  const under = divs.find(
    (div) =>
      bodyStart(div) < div.close.from &&
      range.from >= bodyStart(div) &&
      range.from <= bodyStart(div) + lead(div) &&
      !startsWithHeading(div),
  );
  // A start in the white space or the quote markers of any other line of a div's body is at that
  // line's text: no marker goes in front of them.
  if (!first && !under && divs.some((div) => inBody(div, range.from))) {
    const line = lineStart(text, range.from);
    const content = line + leadOf(text, line);
    if (range.from < content && content < lineEnd(text, line)) {
      range = { from: content, to: Math.max(content, range.to) };
    }
  }
  if (!first && !last && !under) return { inner: range, apply: (placed) => placed };
  // The ends that are not placed by the usual rules: where each goes, on a line of its own, and
  // what that line starts with. Marks already around the div stand outside it: their openers above
  // its opening fence, and their closers under its closing fence. The new ones go outside them, so
  // that no two cross.
  let startAt: number | undefined;
  let endAt: number | undefined;
  let openerLead = '';
  let closerLead = '';
  if (first && !inBody(first, range.to)) {
    const line = outsideOpeners(text, first.open.from);
    startAt = line + leadOf(text, line);
    openerLead = text.slice(line, startAt);
  } else if (first ?? under) {
    const div = (first ?? under)!;
    startAt = bodyStart(div) + lead(div);
    openerLead = text.slice(bodyStart(div), startAt);
  }
  // A closer at the end of the text above the fence, where the fence is a lazy line of it.
  let inline = false;
  if (last) {
    const lazy = inBody(last, range.from) ? lazyEnd(text, last) : undefined;
    inline = lazy !== undefined;
    endAt =
      lazy ?? (inBody(last, range.from) ? bodyEnd(last) : outsideClosers(text, last.close.to));
    closerLead = text.slice(last.close.from, last.close.from + leadOf(text, last.close.from));
  }
  const apply = (placed: AroundInclude): AroundInclude => {
    const a = startAt ?? placed.from;
    const b = endAt ?? placed.to;
    const around: AroundInclude = {
      from: a,
      to: Math.max(a, b),
      openerLine: startAt !== undefined || placed.openerLine,
      closerLine: (endAt !== undefined && !inline) || placed.closerLine,
    };
    if (startAt !== undefined && openerLead !== '') around.openerLead = openerLead;
    if (endAt !== undefined && !inline && closerLead !== '') around.closerLead = closerLead;
    return around;
  };
  if (startAt !== undefined && endAt !== undefined) {
    return {
      inner: range,
      whole: apply({ from: startAt, to: endAt, openerLine: false, closerLine: false }),
      apply,
    };
  }
  // The other end is placed as a point, by the usual rules, and the end on the fence is set after.
  // (A point at the first column of a body is the opener's alone.)
  if (startAt !== undefined && !first && range.from === range.to) {
    return {
      inner: range,
      whole: apply({ from: startAt, to: startAt, openerLine: false, closerLine: false }),
      apply,
    };
  }
  const other = startAt === undefined ? range.from : range.to;
  return { inner: { from: other, to: other }, apply };
}
