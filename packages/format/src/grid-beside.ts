// A tracked write in a file with a grid table (format §9.7, #2289): a replacement never takes another
// person's pending change into its old text, beside the table as in its cells, since accepting it
// would decide theirs. It is written around their mark, as in a cell (`widenedAtOnce`'s
// `theirsApart`), and where it can't be, the editor asks to make the edit without tracking
// (`GRID_TRACK`). Any other write stands as it is.

import { applyChanges } from './changes.ts';
import { isPandoc } from './dialect.ts';
import { widenedAtOnce } from './edits-widen.ts';
import { EditError } from './errors.ts';
import { GRID_TRACK, gridTableAt } from './grid-read.ts';
import { closedUnder } from './grid-table.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import type { TrackedEdits } from './track.ts';
import type { EditContext, TextChange } from './types.ts';
import { originalView } from './views.ts';

/**
 * `written`, where it takes no other person's pending change into the old text of a replacement or
 * the file has no grid table; else the edits `wanted` makes (the edit as typed, or the format change
 * as Track Changes off writes it) as one replacement of their unit, written around the other
 * person's marks.
 *
 * @throws EditError (`GRID_TRACK`) where no such replacement can be written, for the editor to ask.
 */
export function besideGrid(
  text: string,
  ctx: EditContext,
  written: TrackedEdits,
  wanted: () => readonly TextChange[] | undefined,
): TrackedEdits {
  if (!isPandoc() || !text.includes('+-')) return written;
  // The table may be in a pending change's old text: the file is the original's too.
  if (!holdsGridTable(text) && !holdsGridTable(originalView(text).text)) return written;
  const author = ctx.author.handle;
  if (!takesTheirs(text, written, author)) return written;
  let around: TrackedEdits | undefined;
  try {
    const edits = wanted();
    const made = edits && widenedAtOnce(text, edits, ctx, false, false, true);
    around = made && closedUnder(made, text);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
  }
  if (around && !takesTheirs(text, around, author)) return around;
  throw new EditError(GRID_TRACK, 'no-legal-placement');
}

/** Whether a grid table starts at any line of `text`. */
function holdsGridTable(text: string): boolean {
  for (let at = 0; ;) {
    if (gridTableAt(text, at)) return true;
    const end = text.indexOf('\n', at);
    if (end === -1) return false;
    at = end + 1;
  }
}

/**
 * Whether a write holds another person's pending mark, outside any payload in `text`, in the old
 * text of a replacement: a change of theirs anywhere there, or a comment or highlight of theirs that
 * the new text no longer holds.
 */
function takesTheirs(text: string, written: TrackedEdits, author: string): boolean {
  const theirs = new Set(
    parse(text)
      .marks.filter((mark) => mark.entry.by !== author)
      .map((mark) => mark.id),
  );
  if (theirs.size === 0) return false;
  let after: ReturnType<typeof parse>;
  try {
    after = parse(applyChanges(text, written.changes));
  } catch {
    return false;
  }
  const outside = new Set(after.marks.map((mark) => mark.id));
  return payloadMarksOf(after).some(
    ({ mark }) =>
      theirs.has(mark.id) && ((mark.kind !== 'cmt' && mark.kind !== 'hl') || !outside.has(mark.id)),
  );
}
