// A fine write of a key at an item's marker whose mark reaches back over the line break into the
// block above (#2202). Backspace at the start of the text of a list's first item, under another
// block, takes the item's marker out, and where the item's text then reads as a heading (its own
// underline, or `#` marks) the fine write's replacement starts at the end of the block above and
// ends in the new heading's text: `Intro.<!--sub k3x9 \n\n- Harbor-->⏎⏎Harbor<!--/k3x9--> log`.
// Every order of decisions reads right, but its old text is a break, a marker and a word, not the
// item, so nothing can draw the old item as a struck block above the new one (docs/design.md,
// "Deleted blocks show as blocks"). The unit is replaced instead, the whole old item and the whole
// new block, as the same key writes it at the file's first block.
//
// Only where the replacement is small and folds nothing: the item is its list's first, outside a
// quote, and the stretch from the block above to the end of the list holds no marker and at most
// `MOST_STRETCH` characters. Anywhere else the fine write stays, as it reads right in every order.
import { blankAfter, blankBefore } from './blank-lines.ts';
import type { TextChange } from './types.ts';
import { lineStart } from './blocks.ts';

/** What may stand in front of a list marker on its line: white space, quote markers and the
 * markers of marks. */
const LINE_LEAD = /^(?:[ \t>]|<!--[^]*?-->)*$/;

/** A list marker, or a part of one, with the white space after it: what Backspace takes out. A task
 * item's box is not one: its text, out of the item, keeps the columns of the box, so its underline
 * is code's indent and no heading, and the replacement the ladder finds for it takes in the block
 * above as well. Its fine write stays, as before. */
const MARKER_TEXT = /^(?:[-+*]|\d{1,9}[.)]|[.)])?[ \t]*$/;

/** The same, with a task item's box: where the fine write is refused under a code fence, the
 * replacement the ladder finds starts after the fence and holds the item (#2202). */
const TASK_MARKER_TEXT = /^(?:[-+*]|\d{1,9}[.)]|[.)])?[ \t]*(?:\[[ xX]\][ \t]*)?$/;

/** A line that goes on a list after a blank line: indented, or a list item of its own. */
const LIST_GOES_ON = /^(?:[ \t]|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/;

/** The opener of a replacement or a deletion, which holds old text in the file. */
const OLD_TEXT_OPENER = /<!--(?:sub|del) /;

/** The most characters the stretch a replacement may take in holds (`stretchAround`): a longer
 * list keeps the fine write, so that a key never writes the whole of a long list into its opener.
 * The replacement's cost grows with the list (a key at a list of 50 short items took about eight
 * times the fine write's, at 85 ten times): at 600 it stays within the cost row of
 * `blocks/cost.test.ts`. */
export const MOST_STRETCH = 600;

/**
 * The stretch a replacement of the item on `line`, its list's first, may take in: from the start
 * of the block above to the end of the item's list. A replacement folds every mark in it into its
 * old text, and another person's mark is never folded (docs/hardening.md). Null where the item is
 * not its list's first, where it or the block right above it is in a quote, or where the stretch is
 * longer than `MOST_STRETCH`: there the fine write stays.
 */
export function stretchAround(text: string, line: number): string | null {
  if (/^[ \t]*>/.test(text.slice(line, line + 8))) return null;
  // The line of text above, past blank lines.
  let end = line - 1;
  let above: string | null = null;
  let aboveStart = 0;
  while (end > 0) {
    aboveStart = text.lastIndexOf('\n', end - 1) + 1;
    const found = text.slice(aboveStart, end).replace(/\r$/, '');
    if (!/^[ \t]*$/.test(found)) {
      above = found;
      break;
    }
    end = aboveStart - 1;
  }
  // A list's line or a line indented under one: the item is no list's first. A quote's right
  // above: the item's text would go into the quote's paragraph.
  if (
    above === null ||
    /^(?:[ \t]|[ \t]*(?:[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)))/.test(above) ||
    (/^[ \t]*>/.test(above) && end === line - 1)
  )
    return null;
  // Blank lines in LF and CRLF alike (#2553).
  const from = blankBefore(text, aboveStart - 1)?.from ?? 0;
  let to = line;
  for (;;) {
    const blank = blankAfter(text, to);
    if (!blank) {
      to = text.length;
      break;
    }
    const gap = blank.from;
    let next = blank.to;
    while (text[next] === '\n' || text[next] === '\r') next++;
    if (!LIST_GOES_ON.test(text.slice(next, next + 12)) || next - from > MOST_STRETCH) {
      to = gap;
      break;
    }
    to = next;
  }
  return to - from > MOST_STRETCH ? null : text.slice(from, to);
}

/**
 * Whether the item on `line` may be replaced: its stretch (`stretchAround`) is short enough and
 * holds no marker, of anyone's.
 */
export function replaceable(text: string, line: number): boolean {
  const stretch = stretchAround(text, line);
  return stretch !== null && !stretch.includes('<!--');
}

/**
 * Whether the stretch of the item on `line` holds a marker: a replacement would fold it into its
 * old text.
 */
export function marksAround(text: string, line: number): boolean {
  return stretchAround(text, line)?.includes('<!--') ?? false;
}

/**
 * The line an edit takes the list marker out of, at the start of its text, with only white space
 * going in its place (an item that becomes its parent's paragraph keeps the columns of its text).
 * Null for any other edit, and for an item on the file's first line.
 *
 * `refused`: the fine write of the edit is refused, as on a code fence's closing line, where its
 * marker would stand. Then a task item's box counts as a marker too, and so does the break above
 * the item where the key takes it with the marker (the item right under the fence), in place of a
 * blank line: the replacement of the item is all that writes it.
 */
export function itemMarkerLine(text: string, edit: TextChange, refused = false): number | null {
  if (edit.from === edit.to) return null;
  let from = edit.from;
  let insert = edit.insert;
  const nl = refused ? /^\r?\n/.exec(text.slice(from, edit.to))?.[0] : undefined;
  if (nl) {
    if (!/^\r?\n[ \t>]*(?:\r?\n[ \t>]*)?$/.test(insert)) return null;
    from += nl.length;
    insert = '';
  }
  const line = lineStart(text, from);
  if (line === 0) return null;
  if (!LINE_LEAD.test(text.slice(line, from))) return null;
  if (!(refused ? TASK_MARKER_TEXT : MARKER_TEXT).test(text.slice(from, edit.to))) return null;
  if (!/^[ \t]*$/.test(insert)) return null;
  return line;
}

/** A setext heading's underline. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * Whether the item's text, which starts at `at`, reads as a heading once its marker is out: it
 * starts with `#` marks, or its next line is an underline.
 */
export function becomesHeading(text: string, at: number): boolean {
  const end = text.indexOf('\n', at);
  if (/^#{1,6}(?:[ \t]|$)/.test(text.slice(at, end < 0 ? undefined : end))) return true;
  if (end < 0) return false;
  const next = text.indexOf('\n', end + 1);
  return UNDERLINE.test(text.slice(end + 1, next < 0 ? undefined : next).replace(/\r$/, ''));
}

/**
 * Whether an edit takes out (or blanks) the list marker of a line, at the start of its text
 * (`itemMarkerLine`), the item's text reading as a heading once it is out (`becomesHeading`), with
 * the item replaceable (`replaceable`), and
 * the fine write `changes` of it puts a replacement or a deletion that starts before that line,
 * across its line break, into the block above.
 */
export function crossesIntoBlockAbove(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  return edits.some((edit) => {
    const line = itemMarkerLine(text, edit);
    if (line === null || !becomesHeading(text, edit.to) || !replaceable(text, line)) return false;
    return changes.some(
      (change) =>
        change.from < line &&
        change.to > line &&
        OLD_TEXT_OPENER.test(change.insert) &&
        /[\r\n]/.test(text.slice(change.from, line)),
    );
  });
}
