// Return at the end of an item's line whose comment or highlight starts there, with the range's
// opener ending the line, when the items below are nested deeper (#1570, the Test Drive's shape):
// `- OpenClaw<!--cmt c2dk-->⏎  - Connection worked!⏎  - Third item<!--/c2dk-->`. The new item's
// line break goes past the markers (format §3.2: no marker may start the new line), so the new item
// came inside the range. In front of the opener, the opener would stand alone after the new item's
// bullet, which takes the line break after it for its own (format §3.3), and the nested item would
// come up onto the new item's line in the newest view. The opener goes to the first nested item
// instead, alone after its marker, with that item's text on the next line: the new item stays
// outside the range, the range starts where the nested items do, and the views read as before. A
// comment's or a highlight's marker moved is no change to decide: both writers move it, with Track
// Changes on and off alike.

import { applyChanges } from './changes.ts';
import { lineEnd, lineStart } from './blocks.ts';
import type { TextChange } from './types.ts';
import { minOf } from './many.ts';

/** The openers of comments and highlights, then other markers, at the end of a line. A marker ends at
 * its first `-->`, as a reader reads it (a payload never holds `--`, format §2.5): read lazily, a
 * marker could end at any later one, and a line of many markers was tried in every way (#2629). */
const OPENERS_AT_END =
  /((?:<!--(?:cmt|hl) [a-z0-9]+(?: (?:[^-]|-(?!->))*)?-->)+)((?:<!--(?:split|ins|del|sub) [a-z0-9]+(?: (?:[^-]|-(?!->))*)?-->|<!--\/[a-z0-9]+-->)*)[ \t]*$/;
/** An item's line with nothing after its marker (a pending insertion's closer at most). */
const EMPTY_ITEM =
  /^([ \t>]*)(?:[-+*]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?(?:<!--\/[a-z0-9]+-->)*[ \t]*$/;
/** An item's line: its prefix, its marker, the white space after it, and its text. */
const ITEM_TEXT = /^([ \t>]*)([-+*]|\d{1,9}[.)])([ \t]+)(\S.*)$/;
/** An item's line, its prefix captured. */
const ITEM = /^([ \t>]*)(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

/** The text of the line that starts at `at` (without a CR), and where the next line starts. */
function lineAt(text: string, at: number): { line: string; end: number; next: number } {
  const end = lineEnd(text, at);
  const line = text.slice(at, end).replace(/\r$/, '');
  const lf = text.indexOf('\n', end);
  return { line, end: text[end] === '\r' ? end : end, next: lf < 0 ? -1 : lf + 1 };
}

/**
 * `changes` with the opener moved to the first nested item where they put a new empty item, at an
 * item's level, between the line the opener ends and items nested deeper; `changes` as they are
 * otherwise. The result is one change, from where the files part to where they meet again.
 */
export function openerPastNewItem(text: string, changes: readonly TextChange[]): TextChange[] {
  if (!changes.some((change) => change.insert.includes('\n'))) return [...changes];
  const after = applyChanges(text, changes);
  const first = minOf(changes.map((change) => change.from));
  const at = lineStart(after, first);
  const top = lineAt(after, at);
  if (top.next < 0) return [...changes];
  const own = ITEM.exec(top.line);
  if (!own) return [...changes];
  const found = OPENERS_AT_END.exec(top.line);
  if (!found) return [...changes];
  // Only an empty item that the change wrote: where the files meet again after the change, the
  // rest of the text is as it was (an empty item already there is no Return's).
  let shift = 0;
  let end = 0;
  for (const change of [...changes].sort((x, y) => x.from - y.from)) {
    // (The ledger's change is no part of the body's.)
    if (
      !text.startsWith('<!-- redlines', change.from) &&
      !change.insert.startsWith('<!-- redlines')
    ) {
      end = Math.max(end, change.from + shift + change.insert.length);
    }
    shift += change.insert.length - (change.to - change.from);
  }
  if (top.next > end) return [...changes];
  const middle = lineAt(after, top.next);
  const empty = EMPTY_ITEM.exec(middle.line);
  if (!empty || empty[1] !== own[1] || middle.next < 0) return [...changes];
  // Past the blank lines of a loose list.
  let start = middle.next;
  let lower = lineAt(after, start);
  while (/^[ \t>]*$/.test(lower.line) && lower.next >= 0) {
    start = lower.next;
    lower = lineAt(after, start);
  }
  const item = ITEM_TEXT.exec(lower.line);
  if (!item || item[1]!.length <= own[1]!.length || !item[1]!.startsWith(own[1]!)) {
    return [...changes];
  }
  // A nested item with no text of its own (a box and a closer at most) has no text to stand on the
  // next line: the write stays as it was (the re-review of #1783).
  const words = item[4]!.replace(/<!--[^]*?-->/g, '').replace(/^\[[ xX]\]/, '');
  if (words.trim() === '') return [...changes];
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const openers = found[1]!;
  const kept = top.line.slice(0, found.index) + found[2];
  const indent = `${item[1]}${' '.repeat(item[2]!.length + item[3]!.length)}`;
  // A task item's box stays in front of the opener, as at the start of every task item's text
  // (format §3.3): GFM reads a box only right after the marker.
  const box = /^(\[[ xX]\][ \t]+)(\S.*)$/.exec(item[4]!);
  const moved = box
    ? `${item[1]}${item[2]}${item[3]}${box[1]}${openers}${eol}${indent}${box[2]}`
    : `${item[1]}${item[2]}${item[3]}${openers}${eol}${indent}${item[4]}`;
  const fixed =
    after.slice(0, at) +
    kept +
    after.slice(top.end, start) +
    moved +
    after.slice(lineEnd(after, start));
  let from = 0;
  while (from < text.length && from < fixed.length && text[from] === fixed[from]) from++;
  let tail = 0;
  while (
    tail < text.length - from &&
    tail < fixed.length - from &&
    text[text.length - 1 - tail] === fixed[fixed.length - 1 - tail]
  ) {
    tail++;
  }
  return [{ from, to: text.length - tail, insert: fixed.slice(from, fixed.length - tail) }];
}
