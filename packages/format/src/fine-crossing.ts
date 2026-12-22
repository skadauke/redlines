// A fine write of a key at an item's marker whose mark reaches back over the line break into the
// block above (#2202). Backspace at the start of an item's text under another block takes the item's
// marker out, and where the item's text then reads as a heading (its own underline, or `#` marks)
// the fine write's replacement starts at the end of the block above and ends in the new heading's
// text: `Intro.<!--sub k3x9 \n\n- Harbor-->⏎⏎Harbor<!--/k3x9--> log`. Every order of decisions reads
// right, but its old text is a break, a marker and a word, not the item, so nothing can draw the
// old item as a struck block above the new one (docs/design.md, "Deleted blocks show as blocks").
// The unit is replaced instead, the whole old item and the whole new block, as the same key writes
// it at the file's first block.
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

/** A line that goes on a list after a blank line: indented, or a list item of its own. */
const LIST_GOES_ON = /^(?:[ \t]|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/;

/**
 * The stretch a replacement of the item's unit may take in: from the start of the block above the
 * item to the end of the item's list. A replacement folds every mark in it into its old text, and
 * another person's mark is never folded (docs/hardening.md): with any marker in it, the fine write
 * stays, as it reads right in every order of decisions.
 */
function stretchAround(text: string, line: number): string {
  const above = text.lastIndexOf('\n\n', Math.max(0, line - 3));
  let end = line;
  for (;;) {
    const gap = text.indexOf('\n\n', end);
    if (gap < 0) return text.slice(above < 0 ? 0 : above, text.length);
    let next = gap + 2;
    while (text[next] === '\n') next++;
    if (!LIST_GOES_ON.test(text.slice(next, next + 12)))
      return text.slice(above < 0 ? 0 : above, gap);
    end = next;
  }
}

/** The opener of a replacement or a deletion, which holds old text in the file. */
const OLD_TEXT_OPENER = /<!--(?:sub|del) /;

/**
 * Whether an edit takes out (or blanks) the list marker of a line, at the start of its text, and the
 * fine write `changes` of it puts a replacement or a deletion that starts before that line, across
 * its line break, into the block above. Each edit is looked at on its own line: an edit that
 * starts a line's text or takes text from its middle is never one.
 */
export function crossesIntoBlockAbove(
  text: string,
  edits: readonly TextChange[],
  changes: readonly TextChange[],
): boolean {
  return edits.some((edit) => {
    if (edit.from === edit.to) return false;
    const line = lineStart(text, edit.from);
    if (line === 0) return false;
    if (!LINE_LEAD.test(text.slice(line, edit.from))) return false;
    if (!MARKER_TEXT.test(text.slice(edit.from, edit.to))) return false;
    // Only white space goes in the marker's place (an item that becomes its parent's paragraph
    // keeps the columns of its text).
    if (!/^[ \t]*$/.test(edit.insert)) return false;
    const crosses = changes.some(
      (change) =>
        change.from < line &&
        change.to > line &&
        OLD_TEXT_OPENER.test(change.insert) &&
        /[\r\n]/.test(text.slice(change.from, line)),
    );
    return crosses && !stretchAround(text, line).includes('<!--');
  });
}
