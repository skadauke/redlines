// Spaces typed at the start of a list item's text (format §3.10, #1565). CommonMark reads one to
// four spaces after a list item's marker as the marker's own, and five or more as one space and an
// item whose text is indented code. A space at the start of an item's text therefore shows in no
// view: where it would make the fifth after the marker, it would turn the item's text into code.
// Every writer of an edit (with Track Changes on and off, the editor's keys, a paste, an agent)
// keeps only the spaces that leave the marker four at most, and an edit that is nothing but such
// spaces writes nothing.

import { lineEnd, lineStart } from './blocks.ts';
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

/**
 * `edit` with the spaces it starts with kept only as far as they leave four spaces after the marker
 * of the list item whose text it starts, when it starts one: nothing but containers, the marker and
 * spaces (and markers of changes) before it on its line. Spaces right after the edit count too. The
 * edit as it was anywhere else: in code, an HTML block or a comment, which take the spaces as typed,
 * and where its spaces leave the marker four at most.
 */
export function itemStartSpaces(text: string, edit: TextChange): TextChange {
  const lead = /^ */.exec(edit.insert)![0].length;
  // An edit outside the text is the writer's to refuse, as it is.
  if (lead === 0 || edit.from < 0 || edit.to < edit.from || edit.to > text.length) return edit;
  const start = lineStart(text, edit.from);
  const end = lineEnd(text, edit.from);
  if (edit.to > end) return edit;
  const markers = markerRanges(parse(text));
  // `[^]`, not `.`: a file with only CR line breaks has them inside what `lineStart` takes as a line.
  const before = /^([^]*?)( *)$/.exec(withoutMarkersIn(text, start, edit.from, markers))!;
  if (!ENDS_IN_MARKER.test(before[1] ?? '')) return edit;
  const after = /^ */.exec(withoutMarkersIn(text, edit.to, end, markers))![0].length;
  const keep = Math.max(0, Math.min(lead, 4 - (before[2] ?? '').length - after));
  if (keep === lead) return edit;
  // Code, raw HTML and comments take every space as typed.
  const inside = (range: { from: number; to: number }) =>
    range.from < edit.from && edit.from <= range.to;
  if (scan(text).verbatim.some(inside)) return edit;
  if (indentedCodeBlocks(text).some(inside)) return edit;
  return { ...edit, insert: edit.insert.slice(lead - keep) };
}

/** `edits` through `itemStartSpaces`, without those that it leaves writing nothing. */
export function itemStartSpacesAll(text: string, edits: readonly TextChange[]): TextChange[] {
  return edits.flatMap((edit) => {
    const spaced = itemStartSpaces(text, edit);
    return spaced !== edit && spaced.from === spaced.to && spaced.insert === '' ? [] : [spaced];
  });
}
