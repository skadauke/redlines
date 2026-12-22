// Where the markers of a comment or a highlight go (format §3.1 to §3.3, §4): both are anchored on a
// range of the text, which changes no text, so their markers are placed by one set of rules.
//
// In v0.1 a range is written as one segment, even across blocks. Its ends are moved to where
// format §3.1 to §3.3 allow a marker, which changes what the mark covers by whitespace or by a
// whole construct but never by text: out of a link destination or an image, off a delimiter whose
// flanking a marker would change, back over the line break in front of a wrapped line, back from
// the start of the next block to the end of the last, and on from a blank line to the text of the
// block after it. An opener that starts a block gets its own line.

import {
  bodyStart,
  breakStart,
  frontMatterEnd,
  lineEnd,
  lineStart,
  nextLineStart,
  prefixLength,
} from './blocks.ts';
import { micromark } from 'micromark';
import { gfmStrikethrough, gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table';
import { readBlocks } from './block-read.ts';
import { EditError } from './errors.ts';
import { plainPayload, snapOut } from './edit-support.ts';
import type { MarkerRange } from './edit-support.ts';
import { codeSpanAt, hitsIn, inspectPlace, stepLeft, stepRight, visible } from './inline.ts';
import { scan } from './scan.ts';
import type { Parsed, Range } from './types.ts';
import { maxOf, minOf } from './many.ts';

/**
 * The words of the refusals that placing an anchor can end in, which say what is being anchored:
 * "A comment can't be anchored in front matter yet" is no answer to a person who made a highlight.
 */
export interface AnchorWords {
  /** The range is in front matter, where nothing is anchored yet (format §3.8). */
  frontMatter: string;
  /** No place keeps the markers where format §3.1 to §3.3 allow them. */
  noPlace: string;
  /** The markers would be in code, indented or fenced, or in an HTML comment, where they would not
   * be read (format §2.1). */
  inCode: string;
}

/** Throws a RangeError when `range` is out of order or reaches outside `text`. */
export function assertRange(text: string, range: Range): void {
  if (range.from < 0 || range.to < range.from || range.to > text.length) {
    throw new RangeError(
      `The range ${range.from}-${range.to} is out of order or outside the text (${text.length} characters)`,
    );
  }
}

/** Throws when the anchor of a new mark would not be read: its markers are in code or in an HTML
 * comment. A comment anchor that isn't in the ledger yet is not a mark to `parse`, so the scan of
 * the new text is asked. `range` is whether the anchor has a closer. */
export function checkAnchor(after: string, id: string, range: boolean, inCode: string): void {
  const markers = scan(after).markers.filter((marker) => marker.id === id);
  const opens = markers.some((marker) => marker.type === 'open');
  const closes = !range || markers.some((marker) => marker.type === 'close');
  if (!opens || !closes) throw new EditError(inCode, 'inside-code');
  // Where backticks are, the reader of the file has the last word: an anchor taken out of a code
  // span (#1601) by the editor's reading of backtick runs must not be in code to micromark either,
  // which would show its markers as text, and no marker may stand between two backticks, which
  // would part their run and pair the spans otherwise.
  const parts = new RegExp(`\`<!--/?[a-z]* ?${id}[^>]*-->\``);
  if (after.includes('`') && (parts.test(after) || markersAsCode(after, id))) {
    throw new EditError(inCode, 'inside-code');
  }
}

/** Whether micromark, with GFM, shows a marker of the mark `id` in `text` as code: escaped, as text.
 * A marker it doesn't show at all is no code: a closer after a table row's last pipe is a cell past
 * the header's, which GFM drops from the row, and the format reads it there (format §3.7). */
function markersAsCode(text: string, id: string): boolean {
  // The body only: front matter is no Markdown (format §3.8), and a fence line in a block scalar
  // would make micromark read the body after it as code (#151). No position comes out of this
  // check, so there is nothing to offset by the front matter's length.
  const html = micromark(text.slice(bodyStart(text)), {
    allowDangerousHtml: true,
    extensions: [gfmStrikethrough(), gfmTable()],
    htmlExtensions: [gfmStrikethroughHtml(), gfmTableHtml()],
  });
  return new RegExp(`&lt;!--/?[a-z]* ?${id}\\b`).test(html);
}

/** Where the text of the line that holds `position` starts: after the prefix of its block (`- `,
 * `> `) and the `#`s of a heading. */
function lineTextStart(text: string, position: number): number {
  const start = lineStart(text, position);
  const line = text.slice(start, lineEnd(text, start));
  const prefix = prefixLength(line);
  const heading = /^#{1,6}[ \t]+/.exec(line.slice(prefix))?.[0].length ?? 0;
  return start + prefix + heading;
}

/** Whether the line that holds `position` has nothing on it but its container prefix: spaces, tabs
 * and quote markers, which a blank line of a quote or a list item has. */
function onBlankLine(text: string, position: number): boolean {
  return /^[ \t>]*$/.test(text.slice(lineStart(text, position), lineEnd(text, position)));
}

/**
 * Where the text of the block after the blank lines that `position` is on starts, before `end`, or
 * `position` when no block comes. An opener alone on a blank line in front of a block would take
 * the line break after it for its carrier, and the blank line would go from the views (format
 * §3.3): at the start of the body, where no line with text comes before it (§3.8), or under another
 * blank line.
 */
function pastBlankLines(text: string, position: number, end: number): number {
  for (let line = lineStart(text, position); line < end; line = nextLineStart(text, line)) {
    if (!onBlankLine(text, line)) return lineTextStart(text, line);
  }
  return position;
}

/**
 * `range` with an end that falls inside an HTML block moved out to the edge of the whole block: its
 * start back to the block's first character, its end on to the block's last. A comment or a
 * highlight there is anchored to the whole block, not refused, as the block is drawn as one thing and
 * its raw text is hidden (format §4). The blocks are read from the text without its markers, as the
 * views read it; a text the block reader doesn't know (tabs, a lone carriage return) is left as it is.
 */
function widenToHtmlBlocks(
  text: string,
  markers: readonly MarkerRange[],
  body: number,
  range: Range,
  frontEnd: number,
): Range {
  // The blocks are read from the body: front matter is no Markdown, and a line of it that an HTML
  // block would start with must not take in the body after it.
  const begin = frontEnd >= 0 ? frontEnd + 1 : 0;
  if (begin >= body || !text.slice(begin, body).includes('<')) return range;
  const shown = visible(text, markers, begin, body);
  const blocks = readBlocks(shown.text)?.filter((block) => block.kind === 'html');
  if (!blocks?.length) return range;
  const lines = shown.text.split('\n');
  const starts: number[] = [];
  for (let at = 0, n = 0; n < lines.length; n++) {
    starts.push(at);
    at += (lines[n]?.length ?? 0) + 1;
  }
  let { from, to } = range;
  const start = from;
  const end = to;
  for (const { first, last } of blocks) {
    const at = starts[first];
    const after = starts[last];
    if (at === undefined || after === undefined) continue;
    const line = lines[last] ?? '';
    const lineEndAt = after + line.length - (line.endsWith('\r') ? 1 : 0);
    const open = lineTextStart(text, shown.offsets[at] ?? 0);
    const close = shown.offsets[lineEndAt] ?? body;
    if (start > open && start < close) from = Math.min(from, open);
    if (end > open && end < close) to = Math.max(to, close);
  }
  return { from, to };
}

/**
 * Where a marker at `position` may stand when pending deletions and replacements are rejected: out of
 * an entity, a tag or a link's syntax that rejecting them puts together around it (#467), and out of
 * a code span that it puts together (#1757). Old text is read as it was written, and a replacement's
 * new text goes, so `&a` deleted, `m`, then the marker, then `p`, then `;` deleted is the entity
 * `&amp;` with the marker inside it, and `` `x `` replaced, then `y`, then the marker, then `` ` `` is
 * the code span `` `xy` `` with the marker inside it. Two readings are taken: every change rejected,
 * where a change in a replacement's new text goes with that text, and the changes in a replacement's
 * new text rejected with that new text kept, since a change in new text is decided on its own (review
 * of #2014). From an entity, a tag or a link the marker goes to the nearest edge, the left one where
 * the edges are as near; from a code span the start of a range goes to the span's start and its end
 * to the span's end (`side`), so that the range takes the whole span in, as it does for a span of the
 * file's own (format §3.1). The file's own offset of the edge is returned (the outermost of the two
 * readings'), or undefined where the position is in no construct that old text takes part in.
 */
function outOfRejected(
  text: string,
  markers: readonly MarkerRange[],
  position: number,
  end: number,
  side: 'start' | 'end',
): number | undefined {
  const old = (m: MarkerRange) => m.mark?.kind === 'del' || m.mark?.kind === 'sub';
  // Most files have no old text before the position: nothing to read then.
  if (!markers.some((m) => m.from < end && m.role === 'open' && old(m) && m.segment?.payload)) {
    return undefined;
  }
  const edges = [
    inRejected(text, markers, position, end, side, true),
    inRejected(text, markers, position, end, side, false),
  ].filter((edge) => edge !== undefined);
  if (edges.length === 0) return undefined;
  return side === 'start' ? minOf(edges) : maxOf(edges);
}

/** `outOfRejected` in one reading: with `all`, every change rejected; without, every change but a
 * replacement that holds other changes in its new text, which is kept. */
function inRejected(
  text: string,
  markers: readonly MarkerRange[],
  position: number,
  end: number,
  side: 'start' | 'end',
  all: boolean,
): number | undefined {
  const closeOf = (open: MarkerRange) =>
    markers.find((m) => m.role === 'close' && m.segment === open.segment);
  /** A replacement with another change's old text in its new text. */
  const holds = (open: MarkerRange) => {
    const close = closeOf(open);
    return markers.some(
      (m) =>
        m !== open &&
        m.role === 'open' &&
        (m.mark?.kind === 'del' || m.mark?.kind === 'sub') &&
        m.from >= open.to &&
        close !== undefined &&
        m.to <= close.from,
    );
  };
  const old = (m: MarkerRange) =>
    m.mark?.kind === 'del' || (m.mark?.kind === 'sub' && (all || !holds(m)));
  // The text as it reads with those changes rejected: each character with where it stands in the
  // file; the characters of old text stand at its marker, before or after as a whole, and a rejected
  // replacement's new text is gone, with any old text in it.
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let payloads = 0;
  let cursor = 0;
  // Where the new text of the replacement that the reading is in ends.
  let gone = -1;
  const visibleTo = (to: number) => {
    for (; cursor < to; cursor++) {
      if (cursor < gone) continue;
      chars.push(text[cursor] ?? '');
      starts.push(cursor);
      ends.push(cursor + 1);
    }
  };
  for (const marker of markers) {
    if (marker.from >= end) break;
    if (marker.to <= cursor) continue;
    visibleTo(Math.max(marker.from, cursor));
    cursor = Math.max(cursor, marker.to);
    if (marker.role !== 'open' || !old(marker) || marker.from < gone) continue;
    // By UTF-16 units, as the file's own text is read: an emoji is two, as it is in `rest`.
    const payload = plainPayload(marker.segment?.payload ?? '');
    for (let k = 0; k < payload.length; k++) {
      chars.push(payload[k] ?? '');
      starts.push(marker.from);
      ends.push(marker.to);
      payloads++;
    }
    if (marker.mark?.kind === 'sub') {
      const close = closeOf(marker);
      if (close) gone = Math.max(gone, close.from);
    }
  }
  if (payloads === 0) return undefined;
  visibleTo(end);
  const rest = chars.join('');
  // The characters in front of the position: old text is before it when its marker is.
  let q = 0;
  while (q < starts.length && (ends[q] ?? 0) <= position) q++;
  // Only a construct that old text is part of: the others are the newest view's.
  const madeByOld = (from: number, to: number) => {
    for (let i = from; i < to; i++) if ((ends[i] ?? 0) - (starts[i] ?? 0) !== 1) return true;
    return false;
  };
  const { hits, code } = hitsIn(rest, text);
  for (const span of code) {
    if (q <= span.from || q >= span.to || !madeByOld(span.from, span.to)) continue;
    return side === 'start' ? starts[span.from] : ends[span.to - 1];
  }
  for (const hit of hits) {
    if (q < hit.lo || q > hit.hi || hit.refuse !== undefined) continue;
    if (!madeByOld(hit.from, hit.to)) continue;
    const edge = q - hit.from <= hit.to - q ? hit.from : hit.to;
    return edge === hit.from ? starts[edge] : ends[edge - 1];
  }
  return undefined;
}

/** The range of an anchor, moved to where its markers may stand (see the head of this file).
 * `end` is where the body ends. */
function placeAnchor(
  text: string,
  markers: readonly MarkerRange[],
  frontEnd: number,
  range: Range,
  end: number,
  words: AnchorWords,
): Range {
  let { from, to } = range;
  const refuse = (reason: string): never => {
    throw new EditError(reason, 'no-legal-placement');
  };
  // A range of whole blocks starts at the first column of the first and ends at the first column
  // of the block after the last. That is in front of a prefix, where no marker goes: it starts at
  // the text of the block, and ends where the block before the line ends.
  if (from < lineTextStart(text, from)) from = lineTextStart(text, from);
  if (from < to && to < lineTextStart(text, to)) {
    const line = lineStart(text, to);
    to = line === 0 ? from : Math.max(from, breakStart(text, line));
  }
  if (to < from) to = from;
  for (let attempt = 0; attempt < 24; attempt++) {
    const state = `${from} ${to}`;
    // Not inside a code span, where its markers would be code: the anchor takes the whole span in,
    // as the refusal of it told the person to do (#1601); a point goes in front of it. Only a span
    // with no backtick or emphasis delimiter right outside it, whose edges every reader agrees on
    // and where a marker changes no emphasis; elsewhere the place is refused, as before.
    const point = from === to;
    const clean = (span: Range | undefined): span is Range =>
      span !== undefined && !/[`*_~]/.test((text[span.from - 1] ?? '') + (text[span.to] ?? ''));
    const openSpan = codeSpanAt(text, markers, from);
    if (clean(openSpan)) from = openSpan.from;
    if (point) to = from;
    else {
      const closeSpan = codeSpanAt(text, markers, to);
      if (clean(closeSpan)) to = closeSpan.to;
    }
    // Not inside an entity, a tag, a link (#467) or a code span (#1757) that rejecting pending
    // deletions and replacements puts together.
    from = outOfRejected(text, markers, from, end, 'start') ?? from;
    if (point) to = from;
    else if (to > from) to = outOfRejected(text, markers, to, end, 'end') ?? to;
    if (to < from) to = from;
    const open = inspectPlace(text, markers, from);
    if (open.kind === 'refuse') refuse(open.reason);
    else if (open.kind === 'construct') {
      from = open.from;
      to = Math.max(to, from === to ? from : to);
    } else if (open.kind === 'flank') from = stepLeft(text, markers, from);
    else if (open.kind === 'continuation') from = snapOut(markers, breakStart(text, from), false);
    // On a blank line in front of a block, the range starts at the block's text.
    else if (open.kind === 'block' && onBlankLine(text, from)) {
      from = pastBlankLines(text, from, end);
    }
    if (frontEnd >= 0 && from <= frontEnd) {
      throw new EditError(words.frontMatter, 'front-matter');
    }
    if (to < from) to = from;
    if (to > from) {
      const close = inspectPlace(text, markers, to);
      if (close.kind === 'refuse') refuse(close.reason);
      else if (close.kind === 'construct') to = close.to;
      else if (close.kind === 'flank') {
        const next = stepRight(text, markers, to);
        // At the end of the body the step would hop over the ledger, which is a marker to it, and
        // the closer would be written after it, where the editor writes no text (format §5.1): a
        // range that ends at the end of the body, in a closing delimiter, has no place.
        if (next > end) refuse(words.noPlace);
        to = next;
      }
      // The closer must not start the next block or line: the range ends where the last ends.
      else if (close.kind === 'block' || close.kind === 'continuation') {
        // Not inside the opener of a mark that starts the block, or between it and its carrier.
        to = Math.max(from, snapOut(markers, breakStart(text, to), false));
      }
    }
    if (state === `${from} ${to}`) return { from, to };
  }
  return refuse(words.noPlace);
}

/**
 * `range` with its ends no further than where the body ends: a range that reaches into the ledger,
 * as select all does by ending at the end of the file, ends where the body does (format §4). An
 * anchor is never written in the ledger or after it.
 */
export function withinBody(text: string, parsed: Parsed, range: Range): Range {
  const end = parsed.ledgerRange?.from ?? text.length;
  return { from: Math.min(range.from, end), to: Math.min(range.to, end) };
}

/**
 * The range of `text` that an anchor on `range` is written around, with its ends moved out of the
 * markers that they fall in and then to where its markers may stand. An empty range is a point:
 * `from` and `to` are the same place. A range that reaches into the ledger ends where the body does
 * (`withinBody`).
 *
 * @throws EditError when the range is in front matter (`front-matter`), or no place for the markers
 *   keeps the text as it reads (`no-legal-placement`).
 */
export function anchorRange(
  text: string,
  parsed: Parsed,
  markers: readonly MarkerRange[],
  range: Range,
  words: AnchorWords,
): Range {
  const frontEnd = frontMatterEnd(text);
  const bounded = withinBody(text, parsed, range);
  if (frontEnd >= 0 && bounded.from <= frontEnd) {
    throw new EditError(words.frontMatter, 'front-matter');
  }
  const inBody = widenToHtmlBlocks(
    text,
    markers,
    parsed.ledgerRange?.from ?? text.length,
    bounded,
    frontEnd,
  );
  if (frontEnd >= 0 && inBody.from <= frontEnd) {
    throw new EditError(words.frontMatter, 'front-matter');
  }
  const point = inBody.from === inBody.to;
  const start = snapOut(markers, inBody.from, false);
  return placeAnchor(
    text,
    markers,
    frontEnd,
    { from: start, to: point ? start : snapOut(markers, inBody.to, true) },
    parsed.ledgerRange?.from ?? text.length,
    words,
  );
}
