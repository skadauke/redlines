// A quote level put around blocks, or taken off them (format §2.6, "Quote levels"): the lines of
// the blocks get a `> ` in front, or lose the `>` of the quote they are in, and stay the blocks they
// were (a heading a heading, a list a list). This file says which lines, as changes of a text; the
// writers of formatting.ts write them, tracked or not.

import { bodyStart, lineEnd, lineStart, nextLineStart } from './blocks.ts';
import { ALERT_LINE } from './callout.ts';
import { eolOf, plainPayload } from './changes.ts';
import type { MarkRange, Parsed, Range, TextChange } from './types.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { unitsOf } from './widen-units.ts';
import type { Unit } from './widen-units.ts';
import { pushAll } from './many.ts';

/** A quote's marker at the start of what its container holds of a line: up to three spaces, `>`. */
const MARKER = /^ {0,3}>/;
/** The most quotes a block is held by that a deeper level is made for: the levels the theme draws. */
export const QUOTE_LEVELS = 6;
/** The line that opens a fenced code block. */
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
/** The changes that put blocks in a quote or take one off them, and the lines they are made in. */
export interface QuoteLevel {
  /** The changes of the text, in its order, none touching another. */
  changes: TextChange[];
  /** What the changes are a change of: from the start of the blocks put in a quote, or of the quote
   * the blocks leave (after what its own containers take of its first line), to their end, and the
   * line right before or after them where a blank line is written between. */
  lines: Range;
  /** One level deeper: from the start of the first block's text, after what the quote and its
   * containers take of its line, to the end of the blocks. The quote around them is no part of
   * the change, and a replacement of these alone leaves its other blocks out. */
  inner?: Range;
}

/** One line of the text: where it starts and ends (before its line break), and what it holds. */
interface Line {
  from: number;
  to: number;
  text: string;
}

/** The lines of `text` that start from the line of `from` up to `to`. */
function linesIn(text: string, from: number, to: number): Line[] {
  const lines: Line[] = [];
  for (let at = lineStart(text, from); at <= to;) {
    const end = lineEnd(text, at);
    lines.push({ from: at, to: end, text: text.slice(at, end) });
    const next = nextLineStart(text, at);
    if (next > text.length) break;
    at = next;
  }
  return lines;
}

/** The line that holds `at`. */
function lineOf(text: string, at: number): Line {
  return linesIn(text, at, at)[0]!;
}

/** How many columns the white space `space` takes from column `column`, tabs to stops of four. */
function columnsOf(space: string, column: number): number {
  let at = column;
  for (const c of space) at = c === '\t' ? at + 4 - (at % 4) : at + 1;
  return at - column;
}

/** Whether a unit is touched by the range: a caret is in the unit whose lines hold it, and a
 * selection takes the units it holds text of, not one it only ends at the start of. */
function touches(unit: Unit, { from, to }: Range): boolean {
  if (from === to) return unit.lineFrom <= from && from <= unit.to;
  return unit.lineFrom < to && unit.to > from;
}

/** The lines a range takes of `units`, blocks of one container: from the first block it touches to
 * the last, and of a list at either end only the items it touches (an item with the lists under
 * it), so that the list is parted around them, as Word parts one (#754). */
function blocksTouched(units: readonly Unit[], range: Range): Range | undefined {
  const touched = units.filter((unit) => touches(unit, range));
  const first = touched[0];
  const last = touched.at(-1);
  if (!first || !last) return undefined;
  const items = (list: Unit) => list.children.filter((item) => touches(item, range));
  const head = first.kind === 'list' ? items(first)[0] : undefined;
  const tail = last.kind === 'list' ? items(last).at(-1) : undefined;
  return {
    // The first item's lines start where the list's do: the lines of markers before it are its own.
    from: head && head !== first.children[0] ? head.lineFrom : first.lineFrom,
    to: tail && tail !== last.children.at(-1) ? tail.to : last.to,
  };
}

/** How much of the line at `line` the containers `unit` is in take, from the outermost in: the
 * `>` of a quote with its space, the bullet or the indentation of a list item. Undefined for a
 * line that has no `>` of a quote it is in: a lazy line of a paragraph. */
function heldBy(text: string, unit: Unit, line: Line): number | undefined {
  const parent = unit.parent;
  if (!parent) return 0;
  const before = heldBy(text, parent, line);
  if (before === undefined) return undefined;
  const rest = line.text.slice(before);
  if (parent.kind === 'quote') {
    const marker = /^ {0,3}> ?/.exec(rest);
    return marker ? before + marker[0].length : undefined;
  }
  if (parent.kind === 'item') {
    // On its first line, the item's text starts after its bullet; under it, after its indentation.
    if (line.from === parent.lineFrom) return parent.from - parent.lineFrom;
    const first = lineOf(text, parent.lineFrom);
    const width = parent.from - parent.lineFrom - (heldBy(text, parent, first) ?? 0);
    const indent = /^[ \t]*/.exec(rest)?.[0] ?? '';
    return before + Math.min(indent.length, width);
  }
  return before;
}

/** `text` at the start of a line as one change of it, or none where it is there. */
function lineChange(line: Line, text: string): TextChange[] {
  if (text === line.text) return [];
  let same = 0;
  while (same < text.length && same < line.text.length && text[same] === line.text[same]) same++;
  let end = 0;
  while (
    end < text.length - same &&
    end < line.text.length - same &&
    text[text.length - 1 - end] === line.text[line.text.length - 1 - end]
  ) {
    end++;
  }
  return [
    {
      from: line.from + same,
      to: line.to - end,
      insert: text.slice(same, text.length - end),
    },
  ];
}

/**
 * The changes of `text` that put the blocks `range` touches in a quote (`on`), or take one quote off
 * them. `text` is a file, or a view of one: where it holds markers, a line of markers alone is a
 * line of the block it stands at.
 *
 * - **On.** The blocks are those of the document's top level, and of a list at either end of the
 *   range only the items it touches, which parts the list around the quote. Every line of them gets
 *   `> ` in front (`>` alone on a blank line), tabs that indent a line written as the spaces they
 *   stand for, so that the line reads as it did (the lines of a fenced block keep theirs: they are
 *   code). A quote among the blocks is a quote in the new one.
 * - **Off.** The quote is the innermost one that holds all of the range, and the blocks are its
 *   own that the range touches (of a list, its items), or the blank line of the quote that a caret is
 *   on. Their lines lose that quote's `>` and its space, and so do its blank lines next to them: the
 *   quote is parted around the blocks, or goes where they were all it held. The type line of an
 *   alert, `[!NOTE]`, goes with the alert's quote. A line that has no `>` (a lazy line) stays.
 *
 * - **Deeper** (`on` with `deeper`, Tab in a quote, #2388). The quote is the innermost one that holds
 *   all of the range, and the blocks are its own that the range touches (of a list, its items): they
 *   get one more quote, in that quote, which is parted around them. Undefined where no quote holds
 *   the range, or where it is held by `QUOTE_LEVELS` quotes already.
 *
 * A blank line is kept, or written, between the blocks and what stands right before and after them,
 * so that no reader takes a line of one for a line of the other (pandoc starts a quote only after
 * one). Undefined where there is nothing to do: no block at the range, or no quote around it.
 */
export function quoteLevel(
  text: string,
  parsed: Parsed,
  range: Range,
  on: boolean,
  deeper = false,
): QuoteLevel | undefined {
  const units = unitsOf(text, parsed);
  const start = bodyStart(text);
  const limit = parsed.ledgerRange?.from ?? text.length;
  const eol = eolOf(text, parsed.ledgerRange);
  /** The line before or after `line`, in the body. */
  const beside = (line: Line, by: -1 | 1): Line | undefined => {
    if (by === -1) return line.from > start ? lineOf(text, line.from - 1) : undefined;
    const next = nextLineStart(text, line.from);
    return next < limit && next <= text.length ? lineOf(text, next) : undefined;
  };
  if (on && deeper) return nested(text, units, range, eol, beside);
  return on ? quoted(text, units, range, eol, beside) : unquoted(text, units, range, eol, beside);
}

/** `quoteLevel`'s changes alone: none where there is nothing to do. */
export function quoteLevelEdits(
  text: string,
  parsed: Parsed,
  range: Range,
  on: boolean,
  deeper = false,
): TextChange[] {
  return quoteLevel(text, parsed, range, on, deeper)?.changes ?? [];
}

/** The innermost quote of `units` that holds all of `range`, and how many quotes hold it. */
function innermostQuote(
  units: readonly Unit[],
  range: Range,
): { quote: Unit; depth: number } | undefined {
  let found: { quote: Unit; depth: number } | undefined;
  let depth = 0;
  for (let level = units; ;) {
    const holder = level.find((unit) => unit.lineFrom <= range.from && range.to <= unit.to);
    if (!holder) break;
    if (holder.kind === 'quote') found = { quote: holder, depth: ++depth };
    level = holder.children;
  }
  return found;
}

/**
 * `quoteLevel` deeper: the blocks of the innermost quote that the range touches get one more `>`
 * after what their containers take of each line (`> a` is `> > a`, `- > a` is `- > > a`), and a
 * blank line of the quote is written between them and a line of the quote with text right before or
 * after them, which would otherwise be read as theirs (a lazy line). A lazy line of theirs stays as
 * it is: it goes on the paragraph it went on.
 */
function nested(
  text: string,
  units: readonly Unit[],
  range: Range,
  eol: string,
  beside: (line: Line, by: -1 | 1) => Line | undefined,
): QuoteLevel | undefined {
  const held = innermostQuote(units, range);
  if (!held || held.depth >= QUOTE_LEVELS) return undefined;
  const { quote } = held;
  const child = quote.children[0];
  const blocks = blocksTouched(quote.children, range);
  if (!child || !blocks) return undefined;
  const all = linesIn(text, blocks.from, Math.min(blocks.to, quote.to));
  /** What the quote and its containers take of a line: undefined on a lazy line. */
  const prefix = (line: Line) => {
    const at = heldBy(text, child, line);
    return at === undefined ? undefined : line.text.slice(0, at);
  };
  // An alert's type line stays at its level, and its text goes deeper under it: a nested alert
  // would be no alert, its `[!NOTE]` text (#2423).
  const head = all[0];
  const alert =
    head !== undefined &&
    head.from === quote.lineFrom &&
    /^\[![A-Za-z]+\][ \t]*$/.test(head.text.slice(prefix(head)?.length ?? 0));
  const lines = alert ? all.slice(1) : all;
  const first = lines[0];
  const last = lines.at(-1);
  if (!first || !last) return undefined;
  // The lines under the fence of a fenced block of the quote are code, tabs and all.
  const fenced = quote.children.filter(
    (unit) => unit.kind === 'code' && FENCE.test(text.slice(unit.from, lineEnd(text, unit.from))),
  );
  const code = (line: Line) =>
    fenced.some((unit) => unit.lineFrom < line.from && line.from <= unit.to);
  const changes: TextChange[] = [];
  for (const line of lines) {
    const before = prefix(line);
    if (before === undefined) continue;
    const rest = line.text.slice(before.length);
    if (rest.trim() === '') {
      pushAll(changes, lineChange(line, `${before.trimEnd()} >`));
      continue;
    }
    // A tab that indents the line would reach another column behind one more `> `. Where the
    // marker took no space (`>⇥`), the tab's first column is the quote's optional space: it is
    // written as that space, and the rest as the spaces it stands for, behind the new `> `.
    const indent = /^[ \t]*/.exec(rest)?.[0] ?? '';
    const tabbed = indent.includes('\t') && !code(line);
    const spaceless = tabbed && indent.startsWith('\t') && before.endsWith('>');
    const columns = columnsOf(indent, columnsOf(before, 0));
    const spaces = tabbed ? ' '.repeat(spaceless ? columns - 1 : columns) : indent;
    const at = line.from + before.length;
    changes.push({
      from: at,
      to: at + indent.length,
      insert: `${spaceless ? ' ' : ''}> ${spaces}`,
    });
  }
  if (changes.length === 0) return undefined;
  const inQuote = (line: Line | undefined): line is Line =>
    line !== undefined && line.from >= quote.lineFrom && line.to <= quote.to;
  /** Whether a line of the quote next to the blocks has text: a lazy line has. */
  const hasText = (line: Line) => line.text.slice(prefix(line)?.length ?? 0).trim() !== '';
  const lifted = { from: first.from, to: last.to };
  const inner = { from: first.from + (prefix(first)?.length ?? 0), to: last.to };
  const above = beside(first, -1);
  if (first.from > quote.lineFrom && inQuote(above) && hasText(above)) {
    changes.unshift({
      from: first.from,
      to: first.from,
      insert: (prefix(first) ?? '').trimEnd() + eol,
    });
    lifted.from = above.from;
  }
  const below = beside(last, 1);
  if (inQuote(below) && hasText(below)) {
    changes.push({
      from: last.to,
      to: last.to,
      insert: eol + (prefix(last) ?? prefix(first) ?? '').trimEnd(),
    });
    lifted.to = below.to;
  }
  return { changes: merged(changes), lines: lifted, inner };
}

function quoted(
  text: string,
  units: readonly Unit[],
  range: Range,
  eol: string,
  beside: (line: Line, by: -1 | 1) => Line | undefined,
): QuoteLevel | undefined {
  const blocks = blocksTouched(units, range);
  if (!blocks) return undefined;
  const lines = linesIn(text, blocks.from, blocks.to);
  const first = lines[0]!;
  const last = lines.at(-1)!;
  // The lines under the fence of a fenced block at the top level are code, tabs and all.
  const fenced = units.filter(
    (unit) =>
      unit.kind === 'code' && FENCE.test(text.slice(unit.lineFrom, lineEnd(text, unit.from))),
  );
  const code = (line: Line) =>
    fenced.some((unit) => unit.lineFrom < line.from && line.from <= unit.to);
  const changes: TextChange[] = [];
  for (const line of lines) {
    if (line.text.trim() === '') {
      pushAll(changes, lineChange(line, '>'));
      continue;
    }
    // A tab that indents the line would reach another column behind `> `: the spaces it stood for.
    const indent = /^[ \t]*/.exec(line.text)?.[0] ?? '';
    const spaces = indent.includes('\t') && !code(line) ? ' '.repeat(columnsOf(indent, 0)) : indent;
    changes.push({ from: line.from, to: line.from + indent.length, insert: `> ${spaces}` });
  }
  const held = { from: first.from, to: last.to };
  const above = beside(first, -1);
  if (above && above.text.trim() !== '') {
    changes[0] = { ...changes[0]!, insert: eol + changes[0]!.insert };
    held.from = above.from;
  }
  const below = beside(last, 1);
  if (below && below.text.trim() !== '') {
    changes.push({ from: last.to, to: last.to, insert: eol });
    held.to = below.to;
  }
  return { changes, lines: held };
}

function unquoted(
  text: string,
  units: readonly Unit[],
  range: Range,
  eol: string,
  beside: (line: Line, by: -1 | 1) => Line | undefined,
): QuoteLevel | undefined {
  // The innermost quote that holds all of the range.
  let quote: Unit | undefined;
  for (let level = units; ;) {
    const holder = level.find((unit) => unit.lineFrom <= range.from && range.to <= unit.to);
    if (!holder) break;
    if (holder.kind === 'quote') quote = holder;
    level = holder.children;
  }
  if (quote) return liftedFrom(text, quote, range, eol, beside);
  return liftedEach(text, units, range, eol, beside);
}

/**
 * `unquoted` where no one quote holds the range but every block of the top level it touches is a
 * quote (two paragraphs that Quote with Track Changes on made a quote each, #1958): each quote is
 * taken off the part of it the range touches, so that Quote pressed again takes back what it did.
 */
function liftedEach(
  text: string,
  units: readonly Unit[],
  range: Range,
  eol: string,
  beside: (line: Line, by: -1 | 1) => Line | undefined,
): QuoteLevel | undefined {
  const touched = units.filter((unit) => unit.lineFrom < range.to && unit.to > range.from);
  if (touched.length < 2 || !touched.every((unit) => unit.kind === 'quote')) return undefined;
  const changes: TextChange[] = [];
  let lines: Range | undefined;
  for (const quote of touched) {
    const part = {
      from: Math.max(range.from, quote.lineFrom),
      to: Math.min(range.to, quote.to),
    };
    const level = liftedFrom(text, quote, part, eol, beside);
    if (!level) return undefined;
    // None may touch another: the quotes are apart, with a blank line between.
    const before = changes.at(-1);
    if (before && level.changes[0] && level.changes[0].from <= before.to) return undefined;
    pushAll(changes, level.changes);
    lines = lines ? { from: lines.from, to: level.lines.to } : level.lines;
  }
  return lines ? { changes, lines } : undefined;
}

/** `unquoted`, of the quote `quote`. */
function liftedFrom(
  text: string,
  quote: Unit,
  range: Range,
  eol: string,
  beside: (line: Line, by: -1 | 1) => Line | undefined,
): QuoteLevel | undefined {
  /** A line of the quote as it reads in it: what its containers take, its `>`, and what follows. */
  const read = (line: Line) => {
    const inside = line.from >= quote.lineFrom && line.to <= quote.to;
    const held = inside ? heldBy(text, quote, line) : undefined;
    const marker = held === undefined ? null : MARKER.exec(line.text.slice(held));
    if (held === undefined || !marker) return undefined;
    const after = line.text.slice(held + marker[0].length);
    return { held, marker: marker[0], after, blank: after.trim() === '' };
  };
  const blocks = blocksTouched(quote.children, range) ?? {
    // No block of the quote at the range: the quote's blank line a caret is on, or all of a quote
    // that holds nothing.
    from: quote.children.length ? lineStart(text, range.from) : quote.lineFrom,
    to: quote.children.length ? lineEnd(text, range.to) : quote.to,
  };
  let lines = linesIn(text, blocks.from, Math.min(blocks.to, quote.to));
  // No line of the quote there: a range that a decision moved past the quote's lines, when a
  // change reaches into the line from the one above (#2254). Nothing is lifted.
  if (!lines.length) return undefined;
  // The quote's blank lines next to the blocks go with them: they part the blocks from the quote.
  for (let line = beside(lines[0]!, -1); line && read(line)?.blank; line = beside(line, -1)) {
    lines = [line, ...lines];
  }
  for (let line = beside(lines.at(-1)!, 1); line && read(line)?.blank; line = beside(line, 1)) {
    lines = [...lines, line];
  }
  const first = lines[0]!;
  const last = lines.at(-1)!;
  // An alert's type line is syntax of its quote, and goes with it.
  const typeLine = lineOf(text, quote.from);
  const typed = read(typeLine);
  const alert =
    !quote.parent &&
    first.from <= typeLine.from &&
    typed !== undefined &&
    ALERT_LINE.test(typed.after.trimStart()) &&
    typed.after.trimStart().replace(ALERT_LINE, '').trim() === '';
  const changes: TextChange[] = [];
  for (const line of lines) {
    const found = read(line);
    if (!found) {
      // A lazy line has no `>` to lose. One of only `=` or `-` would underline the line above it
      // once out of the quote, which makes it a heading (`> a⏎===`): its first mark is escaped, as
      // text (review of #1958).
      const lead = quote.parent ? (heldBy(text, quote, line) ?? 0) : 0;
      const underline = /^( {0,3})(?:=+|-+)[ \t]*$/.exec(line.text.slice(lead));
      if (underline) {
        const at = line.from + lead + underline[1]!.length;
        changes.push({ from: at, to: at, insert: '\\' });
      }
      continue;
    }
    if (alert && line.from === typeLine.from) {
      // With its line break, where a line of the blocks follows it; else it leaves a blank line.
      const next = Math.min(text.length, nextLineStart(text, line.from));
      if (line === last) pushAll(changes, lineChange(line, ''));
      else changes.push({ from: line.from, to: next, insert: '' });
      continue;
    }
    const before = line.text.slice(0, found.held);
    let after = found.after;
    if (after.startsWith(' ')) after = after.slice(1);
    else if (after.startsWith('\t')) {
      // A tab after the `>` reached a tab stop from there: the spaces it stood for, less the one
      // that is the quote's own.
      const indent = /^[ \t]*/.exec(after)![0];
      const column = columnsOf(before + found.marker, 0);
      after = ' '.repeat(Math.max(0, columnsOf(indent, column) - 1)) + after.slice(indent.length);
    }
    const written = found.blank ? before.trimEnd() : before + after;
    pushAll(changes, lineChange(line, written));
  }
  if (changes.length === 0) return undefined;
  // The container the quote is in, whose lines the blocks are lines of from now on.
  const holder = quote.parent;
  const inHolder = (line: Line | undefined): line is Line =>
    line !== undefined && (!holder || (line.from >= holder.lineFrom && line.to <= holder.to));
  /** Whether a line next to the blocks has text, as the quote's container reads it. */
  const hasText = (line: Line): boolean => {
    const found = read(line);
    if (found) return !found.blank;
    const held = holder ? (heldBy(text, quote, line) ?? 0) : 0;
    return line.text.slice(held).trim() !== '';
  };
  /** What the quote's containers take of `line`: what a blank line of theirs starts with. */
  const held = (line: Line) => line.text.slice(0, heldBy(text, quote, line) ?? 0);
  const lifted = { from: quote.from, to: quote.to };
  const above = beside(first, -1);
  // Not above the first line of the container itself: an item's own line, after its bullet. Nor
  // where the blocks start with a blank line of the quote, which parts them already.
  if (inHolder(above) && first.from !== holder?.lineFrom && !read(first)?.blank && hasText(above)) {
    // On the quote's first line the blank line is written from the quote's `>` on, after what its
    // containers take of the line, so that the change is one of the quote.
    const inQuote = first.from > quote.lineFrom;
    changes.unshift(
      inQuote
        ? { from: first.from, to: first.from, insert: held(first).trimEnd() + eol }
        : {
            from: first.from + held(first).length,
            to: first.from + held(first).length,
            insert: eol + held(first),
          },
    );
    lifted.from = Math.min(lifted.from, above.from);
  }
  const below = beside(last, 1);
  if (inHolder(below) && !read(last)?.blank && hasText(below)) {
    changes.push({ from: last.to, to: last.to, insert: eol + held(last).trimEnd() });
    lifted.to = Math.max(lifted.to, below.to);
  }
  return { changes: merged(changes), lines: lifted };
}

/** Changes in the order of the text, those that touch joined into one. */
function merged(changes: readonly TextChange[]): TextChange[] {
  const sorted = changes.toSorted((a, b) => a.from - b.from || a.to - b.to);
  const out: TextChange[] = [];
  for (const change of sorted) {
    const last = out.at(-1);
    // An insertion at the start of a change that follows it is written in front of it.
    if (last && last.from === last.to && change.from === last.from) {
      out[out.length - 1] = { ...change, insert: last.insert + change.insert };
    } else if (last && last.to === change.from && change.from === change.to) {
      out[out.length - 1] = { ...last, insert: last.insert + change.insert };
    } else out.push(change);
  }
  return out;
}

/** What stands in front of a line's text: the quote marks, bullets and numbers of what holds it. */
const HELD = /^(?:[ \t]*(?:>|[-*+](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))*/;
/** An alert's type line, which is its quote's and goes with it. */
const ALERT_TYPE = /^\[![\w-]+\]$/;

/** The lines of a text that have words: the words, without the quote marks in front of them, how
 * many quotes hold the line, how far its text is indented past them (code, or a line of an item),
 * and whether a blank line comes before it (where two blocks part). */
function quoteDepths(
  text: string,
): { words: string; depth: number; indent: number; gap: boolean }[] {
  const lines: { words: string; depth: number; indent: number; gap: boolean }[] = [];
  let gap = false;
  for (const line of text.split(/\r?\n/)) {
    const held = HELD.exec(line)?.[0] ?? '';
    const words = `${held.replace(/>/g, ' ')}${line.slice(held.length)}`
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (words === '' || /^[ \t>]*$/.test(line)) {
      gap = lines.length > 0;
      continue;
    }
    // What stands in front of the words, without the quote marks and the space after each.
    const lead = `${held}${/^[ \t]*/.exec(line.slice(held.length))![0]}`.replace(/> ?/g, '');
    const indent = lead.replace(/\t/g, '    ').length;
    lines.push({ words, depth: held.split('>').length - 1, indent, gap });
    gap = false;
  }
  return lines;
}

/**
 * Whether a replacement only put lines in a quote (`on`) or took one quote off them (`off`): the
 * same words on the same lines, each held by the quotes it was or by one more (or one fewer), and
 * one line at least changed. Null for any other replacement.
 */
export function quoteLevelOf(old: string, added: string): 'on' | 'off' | null {
  const now = quoteDepths(added);
  let before = quoteDepths(old);
  // An alert's type line goes with its quote.
  if (before.length !== now.length) before = before.filter(({ words }) => !ALERT_TYPE.test(words));
  if (before.length !== now.length || now.length === 0) return null;
  let on = 0;
  let off = 0;
  for (const [n, line] of now.entries()) {
    const was = before[n];
    // The same words, as the same blocks: no two blocks made one or one parted, and no code made
    // text.
    if (was?.words !== line.words || was.indent !== line.indent) return null;
    // A blank line comes or goes only where a quote starts or ends (a list parted around it).
    if (n > 0 && was.gap !== line.gap && now[n - 1]?.depth === line.depth) return null;
    const by = line.depth - was.depth;
    if (by === 1) on++;
    else if (by === -1) off++;
    else if (by !== 0) return null;
  }
  if (on > 0 && off === 0) return 'on';
  return off > 0 && on === 0 ? 'off' : null;
}

/**
 * Whether a pending change is a replacement that only put its blocks in a quote (`on`) or took one
 * quote off them (`off`), as `quoteTracked` writes one (format §2.6, "Quote levels"): what a card
 * names "Quote" or "Removed quote", and the editor draws as a format change, with no text struck.
 * The markers its old text holds of comments, highlights and the author's own changes are left out
 * of the comparison: they change no text of another person's. Null for any other change, and for
 * one whose old text holds another person's pending change, which is drawn.
 */
export function quoteLevelChange(parsed: Parsed, mark: MarkRange): 'on' | 'off' | null {
  const [segment, ...more] = mark.segments;
  if (mark.kind !== 'sub' || !segment || more.length > 0 || segment.payload === undefined) {
    return null;
  }
  const from = segment.carrier?.to ?? segment.content.from;
  const raw = parsed.text.slice(from, segment.content.to);
  // A quote level has a `>` in the old text or in the new: most replacements are read no further.
  if (!segment.payload.includes('>') && !raw.includes('>')) return null;
  let old = plainPayload(segment.payload);
  if (old.includes('<!--')) {
    const held = new Map(payloadMarksOf(parsed).map(({ mark: one }) => [one.id, one]));
    const kept = (id: string) => {
      const one = held.get(id);
      return (
        one !== undefined &&
        (one.kind === 'cmt' || one.kind === 'hl' || one.entry.by === mark.entry.by)
      );
    };
    let other = false;
    old = old.replace(
      /<!--(\/?)(?:(?:ins|del|sub|fmt|cmt|hl|split)\s+)?([a-z0-9]+)[^]*?-->/g,
      (marker, _, id: string) => {
        if (kept(id)) return '';
        other = true;
        return marker;
      },
    );
    if (other) return null;
  }
  // The new text as it reads: the markers in it, and the old text they carry, are none of it.
  return quoteLevelOf(old, raw.replace(/<!--[^]*?-->/g, ''));
}
