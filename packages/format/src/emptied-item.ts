// A list item emptied right under a line of text (#1509). Markdown has no such item: an empty
// bullet there is the setext underline of the text above (`- one⏎  - ` is `<h2>one</h2>`), and an
// empty number is more of its text. A deletion that empties the first item of a list right under
// a line of text takes the item, with the line break in front of it, as the editor's own keys do
// with Track Changes off (`takingEmptiedItem`). A fine write that leaves a decision emptying such an
// item, where the file reads its line as an item and its newest view as no item, is answered with
// the replacement of its unit (`emptiesItemInDecisions`).

import { bodyStart, continuationPrefix, lineEnd, lineStart, nextLineStart } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { readsLikeView } from './emphasis-orders.ts';
import { EditError } from './errors.ts';
import { textLike } from './inline.ts';
import { parse } from './parse.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';
import { maxOf, minOf } from './many.ts';

/** The most marks around the change that are decided, one at a time. */
const MOST_NEAR = 8;

/** A line of a list item with no text: its container prefix and its marker. */
const EMPTY_ITEM = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]*$/;

/** A line that starts a list item, with what may stand in front of its marker. */
const ITEM_LINE = /(?:^|\n)[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]/;

/** The container prefix at the start of a line: quote markers, list markers, indentation. */
const PREFIX = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/** A prefix with its numbers taken out, to tell whether two lines are items of the same list. */
const shape = (prefix: string): string => prefix.replace(/\d+/g, '#');

/** A line without its markers, as the newest view shows it (a deletion's payload is not shown). */
const shown = (line: string): string => line.replace(/<!--[^]*?-->/g, '');

/**
 * Whether `lead`, the prefix of a block's first line, starts the first item of a list right under
 * a line of text, its parent item's or a paragraph's: the break in front of it (`before`) is one
 * line break, and the line above is text (`textLike`) in the container the item's marker stands
 * in, not an item of its list.
 */
function firstItemUnderText(
  text: string,
  before: { start: number; end: number },
  lead: string,
): boolean {
  if (!/(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(lead)) return false;
  if (text.slice(before.start, before.end).replace(/\r/g, '').split('\n').length !== 2) {
    return false;
  }
  const above = shown(text.slice(lineStart(text, before.start), before.start));
  // Text that an empty bullet would underline, or an empty number go on: no heading, rule, fence.
  if (!textLike(above)) return false;
  const prefix = PREFIX.exec(above)![0];
  return lead.startsWith(continuationPrefix(prefix)) && shape(prefix) !== shape(lead);
}

/**
 * Whether the item whose line ends at `end` holds more after it, in its own indentation (`own`):
 * more lines of its text, or a block after a blank line, which the item keeps as its first
 * (format §3.4, #1510). A list right under its line is no text of it: it goes up with the item.
 */
function holdsMore(text: string, end: number, own: string): boolean {
  let at = nextLineStart(text, end);
  let blank = false;
  while (at < text.length && BLANK.test(text.slice(at, lineEnd(text, at)))) {
    blank = true;
    at = nextLineStart(text, at);
  }
  if (at >= text.length || own === '') return false;
  const line = text.slice(at, lineEnd(text, at));
  if (!line.startsWith(own) || line.startsWith('<!-- redlines')) return false;
  return blank || !ITEM_LINE.test(`\n${line.slice(own.length)}`);
}

/**
 * A deletion that leaves the first item of a list right under a line of text with no text: the
 * item's line, without its markers, only its prefix and marker, and the lines of the openers that
 * stand alone between it and the text (format §3.3) nothing but their prefix. The deletion is taken
 * to the end of the line above the item and to the end of the line it ends on, so that the item
 * goes with the line break in front of it. Undefined for any other edit.
 */
export function takingEmptiedItem(text: string, edit: TextChange): TextChange | undefined {
  if (edit.insert !== '' || edit.from >= edit.to) return undefined;
  const end = lineEnd(text, edit.to);
  // What is left of the lines from `start` to the end of the edit's last line.
  const left = (start: number) =>
    shown(text.slice(start, edit.from) + text.slice(edit.to, end)).replace(/\r/g, '');
  let start = lineStart(text, edit.from);
  // Up past the lines of openers alone (two at most), to the line of the item's marker.
  for (let n = 0; ; n++) {
    const first = left(start).split('\n')[0]!;
    if (EMPTY_ITEM.test(first)) break;
    const opener =
      /^[ \t>]*$/.test(first) && text.slice(start, lineEnd(text, start)).includes('<!--');
    if (n >= 3 || start === 0 || (n > 0 && !opener)) return undefined;
    start = lineStart(text, start - 1);
  }
  // The first line of the body has no line of text above it: front matter is none.
  if (start <= bodyStart(text)) return undefined;
  const lines = left(start).split('\n');
  if (lines.slice(1).some((line) => !/^[ \t>]*$/.test(line))) return undefined;
  const lead = PREFIX.exec(lines[0]!)![0];
  if (holdsMore(text, end, continuationPrefix(lead))) return undefined;
  const breakStart = text[start - 2] === '\r' ? start - 2 : start - 1;
  if (!firstItemUnderText(text, { start: breakStart, end: start }, lead)) return undefined;
  // Not where the line break is in a change: a split's (another person's split made the item), or
  // in a change whose opener is the last marker on the line above. It is the change's to decide.
  const above = text.slice(lineStart(text, breakStart), breakStart);
  const last = /^<!--(split|ins|sub|fmt) ([a-z0-9]+)/.exec(above.slice(above.lastIndexOf('<!--')));
  if (last && (last[1] === 'split' || !above.includes(`<!--/${last[2]}-->`))) return undefined;
  // Not where the next item of its own list follows right under it: that item would then stand
  // right under the text, where a number other than 1 or an empty item is no item. The deletion
  // joins the two items, as it does anywhere in a list.
  const next = nextLineStart(text, end);
  if (next <= text.length) {
    const below = PREFIX.exec(shown(text.slice(next, lineEnd(text, next))))![0];
    if (ITEM_LINE.test(`\n${below}`) && shape(below) === shape(lead)) return undefined;
  }
  return { from: breakStart, to: end, insert: '' };
}

/**
 * The lines around `[from, to)` of `text`: two lines above (an item's marker can stand alone on
 * its line, above the opener's line and the text), and the line of `to`.
 */
function around(text: string, from: number, to: number): { from: number; to: number } {
  let start = lineStart(text, from);
  for (let n = 0; n < 2 && start > 0; n++) start = lineStart(text, start - 1);
  return { from: start, to: lineEnd(text, Math.min(to, text.length)) };
}

/** The most lines of a block that is read on its own, past which no decision is read. */
const MOST_BLOCK_LINES = 200;

/** A line with nothing on it but white space. */
const BLANK = /^[ \t]*\r?$/;

/** A line that starts a block at the margin: neither indented nor in a quote. */
const AT_MARGIN = /^[^ \t>\r\n]/;

/**
 * The block of `body` around `[from, to]`: from the first line at the margin after a blank line
 * (or the body's start) up to the next such line (or the body's end). A list, a quote or a
 * paragraph with all its lines; what Markdown reads in it doesn't hang on what is outside it.
 * Undefined when it is longer than `MOST_BLOCK_LINES` lines.
 */
function blockAround(
  body: string,
  from: number,
  to: number,
): { from: number; to: number } | undefined {
  let start = lineStart(body, from);
  for (let n = 0; ; n++) {
    if (n > MOST_BLOCK_LINES) return undefined;
    if (start === 0) break;
    const above = lineStart(body, start - 1);
    if (BLANK.test(body.slice(above, start - 1)) && AT_MARGIN.test(body.slice(start, start + 1))) {
      break;
    }
    start = above;
  }
  let end = lineEnd(body, to);
  for (let n = 0; ; n++) {
    if (n > MOST_BLOCK_LINES) return undefined;
    const next = nextLineStart(body, end);
    if (next > body.length) break;
    const nextEnd = lineEnd(body, next);
    const after = nextLineStart(body, nextEnd);
    if (BLANK.test(body.slice(next, nextEnd)) && AT_MARGIN.test(body.slice(after, after + 1))) {
      break;
    }
    end = nextEnd;
  }
  return { from: start, to: end };
}

/** The ids of the markers in `text`, in a quick reading of their text (no ledger, no parse). */
const MARKER_ID = /<!--(?:\/|(?:ins|del|sub|fmt|split) )([a-z0-9]{4})\b/g;

/**
 * Whether a decision of one of the marks of `file`, a block and the ledger, reads otherwise than
 * its newest view, with an empty item in that view. The block is read on its own, so that a
 * keystroke costs the size of its block, not of the file. Every mark of the block must be whole in
 * it (else undefined: it is not read).
 */
function emptiedInDecision(file: string): boolean | undefined {
  const read = parse(file);
  // The ledger's entries for the marks of other blocks have no mark here, which is no warning of
  // the block's.
  const elsewhere = (code: string) => code === 'orphan-entry' || code === 'orphan-thread';
  if (read.warnings.some((warning) => !elsewhere(warning.code))) return undefined;
  const ids = read.marks.filter((mark) => mark.kind !== 'cmt' && mark.kind !== 'hl');
  if (ids.length > MOST_NEAR) return undefined;
  for (const { id } of ids) {
    for (const decide of [accept, reject]) {
      let next: string;
      try {
        next = applyChanges(file, decide(file, id));
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      if (
        !newestView(next)
          .text.split(/\r?\n/)
          .some((line) => EMPTY_ITEM.test(line))
      )
        continue;
      if (!readsLikeView(next)) return true;
    }
  }
  return false;
}

/** `text`'s block around `[from, to]`, with the ledger after it, or undefined (`blockAround`). */
function blockFile(text: string, from: number, to: number): string | undefined {
  const ledger = text.lastIndexOf('<!-- redlines');
  const body = ledger === -1 ? text : text.slice(0, ledger);
  const block = blockAround(body, Math.min(from, body.length), Math.min(to, body.length));
  if (!block) return undefined;
  return `${body.slice(block.from, block.to)}\n\n${ledger === -1 ? '' : text.slice(ledger)}`;
}

/**
 * Whether `changes`, the fine write of a deletion, leave a decision of a mark around them that
 * empties a list item right under a line of text, which the file reads as an item and its newest
 * view as no item (#1509), where the file before the edit left none. Only a deletion beside a
 * list item's line, with two marks or more there once written, is read, and then only the block
 * it is in, so that a keystroke elsewhere costs nothing and one there the size of its block.
 */
export function emptiesItemInDecisions(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0 || !edits.some((edit) => edit.from < edit.to)) return false;
  const first = minOf(edits.map((edit) => edit.from));
  const last = maxOf(edits.map((edit) => edit.to));
  const window = around(text, first, last);
  if (!ITEM_LINE.test(text.slice(window.from, window.to))) return false;
  // The changes on the edit's lines (not the ledger's, nor any past them), and where the window
  // ends once they are written.
  const near = changes.filter((change) => change.from <= window.to && change.to >= window.from);
  if (near.length === 0) return false;
  const from = Math.min(window.from, minOf(near.map((change) => lineStart(text, change.from))));
  // (A change may end inside a CRLF line ending, past what `lineEnd` gives: the window holds it.)
  const to = Math.max(
    window.to,
    maxOf(near.map((change) => Math.max(change.to, lineEnd(text, change.to)))),
  );
  const written = applyChanges(
    text.slice(from, to),
    near.map((change) => ({ ...change, from: change.from - from, to: change.to - from })),
  );
  const ids = new Set([...written.matchAll(MARKER_ID)].map((found) => found[1]));
  if (ids.size < 2) return false;
  const after = applyChanges(text, changes);
  const shift = (list: readonly TextChange[]) =>
    list.reduce((sum, change) => sum + change.insert.length - (change.to - change.from), 0);
  const ahead = shift(changes.filter((change) => change.to < from));
  const now = blockFile(after, from + ahead, to + ahead + shift(near));
  if (now === undefined || emptiedInDecision(now) !== true) return false;
  const then = blockFile(text, from, to);
  return then !== undefined && emptiedInDecision(then) === false;
}
