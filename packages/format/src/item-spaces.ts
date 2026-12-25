// Spaces typed at the start of a list item's text (format §3.2, #1565). CommonMark reads one to
// four spaces after a list item's marker as the marker's own, and five or more as one space and an
// item whose text is indented code. A space at the start of an item's text therefore shows in no
// view, and every one typed there moves the column the item's text starts at: past four it turns
// the text into code, and before that it can leave the item's own blocks under it (a nested list
// indented to the old column) too far in, as code. Every writer of an edit (with Track Changes on
// and off, the editor's keys, a paste, an agent) therefore keeps a space it starts with there only
// after a bare marker, which needs one, and keeps one; an edit that is nothing but such spaces
// writes nothing.
//
// White space at the start of an ATX heading's text shows in no view either, and harms nothing
// until a tracked change's marker stands in front of it, which makes it text of the heading
// (#1608): `headingStartSpaces`, for the tracked writers only.

import { HTML_STARTS } from './block-read.ts';
import { frontMatterEnd } from './blocks.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import { markerRanges } from './markers.ts';
import type { MarkerRange } from './markers.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import type { TextChange } from './types.ts';

/** The containers of a line and the list marker that ends them: quote markers, the markers of the
 * items it is nested in, each with the white space after it, then a list marker with nothing after
 * it (as `BARE_MARKER` in `track.ts`). */
const ENDS_IN_MARKER = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))*[ \t]*(?:[-+*]|\d{1,9}[.)])$/;

/** A tag at the start of a line (after its containers), which may start an HTML block. */
const TAG = /^ {0,3}<\/?[A-Za-z]/;

/** Where the line that holds `at` starts: after the last line break before it, CR or LF. */
function startOfLine(text: string, at: number): number {
  return Math.max(text.lastIndexOf('\n', at - 1), text.lastIndexOf('\r', at - 1)) + 1;
}

/** Where the line that holds `at` ends: at the first line break after it, CR or LF. */
function endOfLine(text: string, at: number): number {
  for (let i = at; i < text.length; i++) if (text[i] === '\n' || text[i] === '\r') return i;
  return text.length;
}

/** `text[from, to)` with the markers in it left out. */
function withoutMarkersIn(
  text: string,
  from: number,
  to: number,
  markers: readonly MarkerRange[],
): string {
  let kept = '';
  let at = from;
  for (const marker of markers) {
    if (marker.to <= at || marker.from >= to) continue;
    kept += text.slice(at, Math.max(at, marker.from));
    at = Math.max(at, marker.to);
  }
  return kept + text.slice(at, Math.max(at, to));
}

/** Whether the line that starts at `start` goes on an HTML block: the first line of its run of
 * lines (up to a blank one), without its containers, starts one. */
function inHtmlBlock(text: string, start: number, markers: readonly MarkerRange[]): boolean {
  let top = start;
  for (let lines = 0; lines < 200 && top > 0; lines++) {
    const above = startOfLine(text, top - 1);
    const line = withoutMarkersIn(text, above, endOfLine(text, above), markers);
    if (/^[ \t>]*$/.test(line)) break;
    top = above;
  }
  if (top === start) return false;
  const first = withoutMarkersIn(text, top, endOfLine(text, top), markers).replace(
    /^(?:[ \t]*>)*[ \t]*/,
    '',
  );
  return TAG.test(first) || HTML_STARTS.some(([opens]) => opens.test(first));
}

/** White space as columns (a tab goes to the next multiple of four). */
function columns(white: string): number {
  let width = 0;
  for (const c of white) width = c === '\t' ? width + 4 - (width % 4) : width + 1;
  return width;
}

/** Whether the line that holds `at` starts an indented code block inside the item whose marker
 * and white space (`lead`, with the containers before it) end the line it is joined to: the line
 * above it is blank, and it is indented four columns or more past the item's text. A line in a
 * quote is not measured: its edit takes the spaces (a tracked one that kept them would put its
 * marker in front of code, which is refused). */
function startsCode(text: string, at: number, lead: string): boolean {
  const start = startOfLine(text, at);
  // A deletion that ends inside the indentation leaves a part of it, which is not the code's.
  if (start === 0 || at !== start) return false;
  let end = start - 1;
  if (text[end] === '\n' && text[end - 1] === '\r') end--;
  const above = text.slice(startOfLine(text, end), end);
  if (!/^[ \t]*$/.test(above)) return false;
  const line = text.slice(start, endOfLine(text, at));
  const column = columns(lead);
  return columns(/^[ \t]*/.exec(line)![0]) - column >= 4;
}

/** A list marker and the white space after it, with a task's box after that or none, at the end of
 * what comes before a place on its line. */
const ENDS_IN_ITEM_START = /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/;

/** Whether `at` is at the start of an item's text where a mark starts it: between the item's
 * marker, or a task's box, and the mark's opener, which is alone after it with its carrier (format
 * §3.3), or right after the carrier, where the text is. */
export function startsItemAtCarrier(
  text: string,
  markers: readonly MarkerRange[],
  at: number,
): boolean {
  const carries = (marker: MarkerRange) => marker.role === 'open' && !!marker.segment?.carrier;
  // Back over the openers that end here, each with its carrier: to the first of them.
  let start = at;
  for (let m = markers.find((r) => r.to === start && carries(r)); m;) {
    start = m.from;
    const from = start;
    m = markers.find((r) => r.to === from && r.from < from && carries(r));
  }
  // On over the openers that stand one after the other on the line, as a task's do in a loose
  // list (§2.6), to the one with the carrier.
  let opener = markers.find((marker) => marker.from === start && marker.role === 'open');
  while (opener && !carries(opener)) {
    const to = opener.to;
    opener = markers.find((marker) => marker.from === to && marker.role === 'open');
  }
  if (!opener) return false;
  const before = text
    .slice(text.lastIndexOf('\n', start - 1) + 1, start)
    .replace(/<!--.*?-->/g, '');
  return ENDS_IN_ITEM_START.test(before);
}

/**
 * `edit` without the spaces it starts with, where it starts the text of a list item whose marker
 * has white space after it already: nothing but containers, the marker and white space (and markers
 * of changes) before it on its line, or white space right after it. After a bare marker one space
 * is kept. A deletion there takes the spaces right after it too, which would start the text. The edit as it was anywhere else: in front matter, code, an HTML block or a comment,
 * which take the spaces as typed.
 */
export function itemStartSpaces(text: string, edit: TextChange): TextChange {
  const lead = /^ */.exec(edit.insert)![0].length;
  // A deletion (or what is only spaces in its place) leaves the spaces after it at the start of the
  // text, where they would move its column as typed ones do (#1639: the first word deleted).
  const clears =
    edit.from < edit.to && edit.insert.trim() === '' && /\S/.test(text.slice(edit.from, edit.to));
  // An edit outside the text is the writer's to refuse, as it is.
  if (lead === 0 && !clears) return edit;
  if (edit.from < 0 || edit.to < edit.from || edit.to > text.length) return edit;
  const start = startOfLine(text, edit.from);
  const markers = markerRanges(parse(text));
  // Spaces alone, typed where a mark that starts the item's text stands on the line before it
  // (format §3.3): the line the edit is on is the text's, and has no marker in front of it.
  if (edit.from === edit.to && /^[ \t]+$/.test(edit.insert)) {
    if (startsItemAtCarrier(text, markers, edit.from)) return { ...edit, insert: '' };
  }
  const before = /^([^]*?)([ \t]*)$/.exec(withoutMarkersIn(text, start, edit.from, markers));
  if (!before || !ENDS_IN_MARKER.test(before[1] ?? '')) return edit;
  // What stays after the edit, on the line its end is on, comes right after it.
  const after = /^[ \t]*/.exec(
    withoutMarkersIn(text, edit.to, endOfLine(text, edit.to), markers),
  )![0].length;
  const keep = (before[2] ?? '').length + after === 0 ? 1 : 0;
  // The spaces right after a deletion from the start of the text go with it, where the marker has
  // white space of its own: they would stand where the text starts.
  const left = /^[ \t]*/.exec(text.slice(edit.to, endOfLine(text, edit.to)))![0].length;
  // A deletion that reaches a later line leaves that line's indentation where it is when the line
  // starts an indented code block of the item: a blank line before it, and four or more past the
  // text's own column (`- one⏎⏎      code` without `one⏎⏎`). Otherwise it is the item's own white
  // space or a lazy line's, and goes.
  const codeBelow =
    /[\r\n]/.test(text.slice(edit.from, edit.to)) &&
    startsCode(text, edit.to, before[1]! + before[2]!);
  const take = clears && !codeBelow && (before[2] ?? '').length > 0 ? left : 0;
  if (keep >= lead && take === 0) return edit;
  // Front matter, code, raw HTML and comments take every space as typed.
  if (edit.from <= frontMatterEnd(text)) return edit;
  const inside = (range: { from: number; to: number }) =>
    range.from < edit.from && edit.from <= range.to;
  if (scan(text).verbatim.some(inside)) return edit;
  if (indentedCodeBlocks(text).some(inside)) return edit;
  if (inHtmlBlock(text, start, markers)) return edit;
  return { ...edit, to: edit.to + take, insert: edit.insert.slice(Math.max(0, lead - keep)) };
}

/** The containers of a line (quote markers, the markers of the items it is nested in), then the
 * `#`s of an ATX heading and the white space after them: what stands in front of a heading's text. */
const ENDS_IN_HEADING = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))* {0,3}#{1,6}[ \t]+$/;

/**
 * `edit` without the white space that it would leave at the start of the text of an ATX heading
 * (format §3.2, #1608). Markdown shows none of the white space between a heading's `#`s and its
 * text, so a space there is in no view; but the marker of a tracked change, which stands after the
 * `#`s and their space, is the first thing of the heading's text to a reader of the file, and a
 * space after it is text: `## <!--del k3x9 gamma--> 42` reads as ` 42` where its newest view,
 * `##  42`, reads as `42`. So an edit that starts with white space there is written without it, one
 * that is nothing else writes nothing, and a deletion (or what is only white space in its place)
 * takes the white space right after it too. Only for a tracked write, where a marker comes to stand
 * there: without one the spaces show nowhere and stay as typed. The edit as it was anywhere else:
 * past the first text of the heading, across a line break, after `#`s that have no space yet (the
 * one that makes them a heading), in front matter, code, an HTML block or a comment.
 */
export function headingStartSpaces(text: string, edit: TextChange): TextChange {
  if (edit.from < 0 || edit.to < edit.from || edit.to > text.length) return edit;
  const deleted = text.slice(edit.from, edit.to);
  if (/[\r\n]/.test(edit.insert) || /[\r\n]/.test(deleted)) return edit;
  // White space that the edit takes and writes again in front of the rest (an agent's edit, compared
  // word by word, replaces ` gamma ` by two spaces) is no change: the edit starts after it.
  let same = 0;
  while (
    same < deleted.length &&
    deleted[same] === edit.insert[same] &&
    (deleted[same] === ' ' || deleted[same] === '\t')
  ) {
    same++;
  }
  const from = edit.from + same;
  const insert = edit.insert.slice(same);
  const lead = /^[ \t]*/.exec(insert)![0].length;
  const clears = from < edit.to && insert.trim() === '';
  if (lead === 0 && !clears) return edit;
  const start = startOfLine(text, from);
  // Cheap first: a `#` on the line, before the edit.
  if (!text.slice(start, from).includes('#')) return edit;
  const markers = markerRanges(parse(text));
  if (!ENDS_IN_HEADING.test(withoutMarkersIn(text, start, from, markers))) return edit;
  const left = clears
    ? /^[ \t]*/.exec(text.slice(edit.to, endOfLine(text, edit.to)))![0].length
    : 0;
  if (lead === 0 && left === 0) return edit;
  if (!inHeadingText(text, start, from, markers)) return edit;
  return { from, to: edit.to + left, insert: insert.slice(lead) };
}

/** Whether `at`, on the line that starts at `start`, is in an ATX heading's line, not in front
 * matter, code, raw HTML or a comment, which are no heading and take every space as typed. */
function inHeadingText(
  text: string,
  start: number,
  at: number,
  markers: readonly MarkerRange[],
): boolean {
  if (at <= frontMatterEnd(text)) return false;
  const inside = (range: { from: number; to: number }) => range.from < at && at <= range.to;
  if (scan(text).verbatim.some(inside)) return false;
  if (indentedCodeBlocks(text).some(inside)) return false;
  return !inHtmlBlock(text, start, markers);
}

/** A heading's line, up to the white space after its `#`s: its containers, then the `#`s. */
const HEADING_LINE = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]))* {0,3}#{1,6}[ \t]/;

/**
 * `edit` without the white space that it would take from in front of an ATX heading's closing `#`s
 * (format §3.2). The `#`s close the heading only after white space; a marker right in front of them
 * makes them text: `## <!--del k3x9 gamma -->##` reads as a heading whose text is `##`, where its
 * newest view, `## ##`, reads as an empty one. So a deletion (or what is only white space in its
 * place) that ends right in front of a closing run, and whose text ends in white space, leaves that
 * white space where it is: `## <!--del k3x9 gamma--> ##`. Its first word taken with its space
 * (`headingStartSpaces`) and its last word deleted with the space after it are such deletions.
 */
export function closingRunSpace(text: string, edit: TextChange): TextChange {
  if (edit.from >= edit.to || edit.insert.trim() !== '') return edit;
  const deleted = text.slice(edit.from, edit.to);
  if (/[\r\n]/.test(deleted) || /[\r\n]/.test(edit.insert)) return edit;
  const end = endOfLine(text, edit.to);
  if (!/^#+[ \t]*$/.test(text.slice(edit.to, end))) return edit;
  const trail = /[ \t]*$/.exec(deleted)![0].length;
  if (trail === 0 || trail === deleted.length) return edit;
  const start = startOfLine(text, edit.from);
  const markers = markerRanges(parse(text));
  if (!HEADING_LINE.test(withoutMarkersIn(text, start, end, markers))) return edit;
  if (!inHeadingText(text, start, edit.from, markers)) return edit;
  return { from: edit.from, to: edit.to - trail, insert: '' };
}

/**
 * `edit` with a space after it, where it is text typed at the start of an ATX heading's text against
 * a deletion that took the white space after the word it deleted (format §3.2, #1608): `## gamma 42`
 * with `gamma` deleted is `## <!--del k3x9 gamma -->42`, and a word typed in its place, `del`, reads
 * `## del 42`, as it does with Track Changes off, not `## del42`. The space is written at the end of
 * the insertion, where the caret, after the typed text, comes before it. Only for text that starts
 * and ends with none, typed where only the line's containers, the `#`s, their white space and the
 * markers of changes that show no text stand before it, and right in front of the heading's text
 * (after such markers, the last deletion among them ending in white space).
 */
export function spaceAfterTyped(text: string, edit: TextChange): TextChange {
  if (edit.from !== edit.to || edit.insert === '' || /[\r\n]/.test(edit.insert)) return edit;
  if (/^[ \t]|[ \t]$/.test(edit.insert)) return edit;
  const start = startOfLine(text, edit.from);
  if (!text.slice(start, edit.from).includes('#')) return edit;
  const markers = markerRanges(parse(text));
  if (!ENDS_IN_HEADING.test(withoutMarkersIn(text, start, edit.from, markers))) return edit;
  // The markers that stand together at the edit, before and after it.
  let from = edit.from;
  let to = edit.from;
  for (let found = true; found;) {
    found = false;
    for (const marker of markers) {
      if (marker.role === 'ledger') continue;
      if (marker.to === from && marker.from < from) [from, found] = [marker.from, true];
      if (marker.from === to && marker.to > to) [to, found] = [marker.to, true];
    }
  }
  if (!/^[^ \t\r\n]/.test(text.slice(to, endOfLine(text, to)))) return edit;
  const last = markers
    .filter((m) => m.role === 'open' && m.mark?.kind === 'del' && from <= m.from && m.to <= to)
    .at(-1);
  if (!/[ \t]$/.test(last?.segment?.payload ?? last?.mark?.payload ?? '')) return edit;
  if (!inHeadingText(text, start, edit.from, markers)) return edit;
  return { ...edit, insert: `${edit.insert} ` };
}

/** `edits` through `headingStartSpaces`, `spaceAfterTyped` and `closingRunSpace`, without those
 * that they leave writing nothing. */
export function headingStartSpacesAll(text: string, edits: readonly TextChange[]): TextChange[] {
  return edits.flatMap((edit) => {
    const spaced = closingRunSpace(text, spaceAfterTyped(text, headingStartSpaces(text, edit)));
    return spaced !== edit && spaced.from === spaced.to && spaced.insert === '' ? [] : [spaced];
  });
}

/** `edits` through `itemStartSpaces`, without those that it leaves writing nothing. */
export function itemStartSpacesAll(text: string, edits: readonly TextChange[]): TextChange[] {
  return edits.flatMap((edit) => {
    const spaced = itemStartSpaces(text, edit);
    return spaced !== edit && spaced.from === spaced.to && spaced.insert === '' ? [] : [spaced];
  });
}

/** A line's text that starts a block of its own, as CommonMark reads it:
 * a list's marker with a space, a tab or the line's end after it, a quote's marker, a heading's
 * `#`s so followed, a thematic break or a setext underline (the whole line), a fence, a tag, a
 * comment or a declaration. Text that only looks like one (`1.5 liters`, `#tag`, `*em*`, `_x_`,
 * `+1`, `<3`, `-word`) starts none, and a space in front of it is read by no one (#2407). */
const BLOCK_START =
  /^(?:(?:[-+*]|\d{1,9}[.)]|#{1,6})(?=[ \t]|$)|>|(?:[-*_][ \t]*){3,}$|=+[ \t]*$|`{3,}|~{3,}|<[A-Za-z/!?])/;

/** The test before #2407: any text that starts with one of those characters. */
const LOOKS_LIKE_BLOCK = /^(?:[-+*_=>#<|`~]|\d{1,9}[.)])/;
let lookalikes = true;

/** `run` with a space in front of text that only looks like a block's start written as typed, as
 * before #2407; for the test that compares the two. */
export function withoutLookalikes<T>(run: () => T): T {
  const was = lookalikes;
  lookalikes = false;
  try {
    return run();
  } finally {
    lookalikes = was;
  }
}

/** Where the line break before the line that starts at `start` (> 0) starts: a CRLF is one. */
function lineBreakBefore(text: string, start: number): number {
  return text[start - 1] === '\n' && text[start - 2] === '\r' ? start - 2 : start - 1;
}

/** A line's containers: quote markers and list markers, each with the white space after it. */
const CONTAINER = /[ \t]*(>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$))[ \t]?/y;

/**
 * Whether a list may stand above the line that starts at `start`, inside its `depth` quotes, so
 * that the line's text, moved to the right, could join one of its items: back over the lines above
 * to a list marker in the same quotes (yes), or to a line with no indent in those quotes that
 * starts a block, under a blank line or at the file's start, or to a line outside those quotes
 * (no). Over-cautious in code, which only leaves the edit as written.
 */
function underList(
  text: string,
  start: number,
  depth: number,
  markers: readonly MarkerRange[],
): boolean {
  let at = start;
  let flush = false;
  while (at > 0) {
    const end = lineBreakBefore(text, at);
    const from = startOfLine(text, end);
    const line = withoutMarkersIn(text, from, end, markers);
    at = from;
    // The text inside the line's `depth` quotes, and whether a list's marker stands there.
    let quotes = 0;
    let inner = depth === 0 ? 0 : -1;
    CONTAINER.lastIndex = 0;
    for (let m = CONTAINER.exec(line); m; m = CONTAINER.exec(line)) {
      if (m[1] === '>') {
        quotes++;
        if (quotes === depth) inner = CONTAINER.lastIndex;
      } else if (quotes === depth) return true;
    }
    if (inner < 0) return false;
    const rest = line.slice(inner);
    if (/^[ \t]*$/.test(rest)) {
      if (flush) return false;
      continue;
    }
    flush = /^[^ \t]/.test(rest);
  }
  return false;
}

/** The line's start up to a block's text: quote markers, a list marker and a task's box, each with
 * the white space after it. */
const TEXT_PREFIX = /^(?:[ \t]*>[ \t]?)*(?:[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/**
 * Where `edit` is spaces typed at the start of a block's text on its first line, where Markdown
 * reads none: after a quote's markers, after a task's box, or at a paragraph's start outside any
 * list, in front of text that starts no other block, and leaving fewer than four columns before
 * the text (so not the way to indented code): the edit without those spaces; else undefined
 * (format §3.2, #2302). The caller writes it so only where the edit as typed would take another
 * person's pending mark into a replacement, or is refused where their mark stands in the block.
 */
export function paragraphStartLead(text: string, edit: TextChange): TextChange | undefined {
  if (edit.from !== edit.to || /[\r\n]/.test(edit.insert)) return undefined;
  const lead = /^[ \t]*/.exec(edit.insert)![0];
  if (lead === '' || lead.includes('\t')) return undefined;
  const { from } = edit;
  const start = startOfLine(text, from);
  const markers = markerRanges(parse(text));
  const before = withoutMarkersIn(text, start, from, markers);
  const prefix = TEXT_PREFIX.exec(before)![0];
  const spaces = before.slice(prefix.length);
  if (!/^ *$/.test(spaces) || spaces.length + lead.length >= 4) return undefined;
  // Text after it on the line, past the markers there: the start of the block's text, and not
  // a marker of another block (a list's, a quote's, a heading's, a fence, a tag, a table's row).
  const after = withoutMarkersIn(text, from, endOfLine(text, from), markers);
  if (!/^[^ \t|]/.test(after) || (lookalikes ? BLOCK_START : LOOKS_LIKE_BLOCK).test(after))
    return undefined;
  // The block's first line: the file's, or under a line with nothing but quote markers, or one with
  // a list marker of its own.
  const item = /(?:[-+*]|\d{1,9}[.)])[ \t]/.test(prefix);
  if (start > 0 && !item) {
    const above = startOfLine(text, lineBreakBefore(text, start));
    const line = withoutMarkersIn(text, above, lineBreakBefore(text, start), markers);
    if (!/^[ \t>]*$/.test(line)) return undefined;
  }
  // Outside any list: the spaces could take a paragraph into a list item above.
  const depth = prefix.split('>').length - 1;
  if (!item && underList(text, start, depth, markers)) return undefined;
  if (!inHeadingText(text, start, from, markers)) return undefined;
  return { from, to: from, insert: edit.insert.slice(lead.length) };
}
