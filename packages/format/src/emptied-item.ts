// A list item emptied right under a line of text (#1509). Markdown has no such item: an empty
// bullet there is the setext underline of the text above (`- one⏎  - ` is `<h2>one</h2>`), and an
// empty number is more of its text. A deletion that empties the first item of a list right under
// a line of text takes the item, with the line break in front of it, as the editor's own keys do
// with Track Changes off (`takingEmptiedItem`). A fine write that leaves a decision emptying such an
// item, where the file reads its line as an item and its newest view as no item, is answered with
// the replacement of its unit (`emptiesItemInDecisions`).

import { continuationPrefix, lineEnd, lineStart } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { readsLikeView } from './emphasis-orders.ts';
import { EditError } from './errors.ts';
import { textLike } from './inline.ts';
import { parse } from './parse.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';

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
  if (start === 0) return undefined;
  const lines = left(start).split('\n');
  if (lines.slice(1).some((line) => !/^[ \t>]*$/.test(line))) return undefined;
  const lead = PREFIX.exec(lines[0]!)![0];
  const breakStart = text[start - 2] === '\r' ? start - 2 : start - 1;
  if (!firstItemUnderText(text, { start: breakStart, end: start }, lead)) return undefined;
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

/** Whether a decision of one of `ids` in `file` reads otherwise than its newest view, with an
 * empty item in that view. */
function emptiedInDecision(file: string, ids: readonly string[]): boolean {
  for (const id of ids) {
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

/** The ids of the marks, not comments or highlights, with a segment in `[from, to]` of `file`. */
function marksIn(file: string, from: number, to: number): string[] {
  return parse(file)
    .marks.filter(
      (mark) =>
        mark.kind !== 'cmt' &&
        mark.kind !== 'hl' &&
        mark.segments.some((segment) => segment.open.from <= to && segment.open.to >= from),
    )
    .map((mark) => mark.id);
}

/**
 * Whether `changes`, the fine write of a deletion, leave a decision of a mark around them that
 * empties a list item right under a line of text, which the file reads as an item and its newest
 * view as no item (#1509), where the file before the edit left none. Only a deletion beside a
 * list item's line, with other marks there, is read, so that a keystroke elsewhere costs nothing.
 */
export function emptiesItemInDecisions(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  if (changes.length === 0 || !edits.some((edit) => edit.from < edit.to)) return false;
  const first = Math.min(...edits.map((edit) => edit.from));
  const last = Math.max(...edits.map((edit) => edit.to));
  const before = around(text, first, last);
  if (!ITEM_LINE.test(text.slice(before.from, before.to))) return false;
  const after = applyChanges(text, changes);
  const delta = after.length - text.length;
  const now = around(
    after,
    Math.min(first, ...changes.map((change) => change.from)),
    Math.max(last + delta, ...changes.map((change) => change.from + change.insert.length)),
  );
  const ids = marksIn(after, now.from, now.to);
  if (ids.length < 2 || ids.length > MOST_NEAR) return false;
  if (!emptiedInDecision(after, ids)) return false;
  return !emptiedInDecision(text, marksIn(text, before.from, before.to).slice(0, MOST_NEAR));
}
