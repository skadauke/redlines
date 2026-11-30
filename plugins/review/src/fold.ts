// Which notes fold into a badge (#1377, design §5.7). A card is compact at rest, and still two
// lines and a line of replies high: where many comments crowd a paragraph, even compact cards would
// stand far below their text, in the margin of other paragraphs. A paragraph (a block) whose cards
// can't sit within a third of a screen of their text has them folded into one badge, which opens
// them over the page.
//
// The rule is worked on the page as laid out from its top, each card as near its text as the cards
// above it allow, as `stack` places them. It knows nothing of the view or of the note that is level
// with its anchor, so that the folds do not change as the page scrolls or another note is selected.

/** What the rule needs of a note. */
export interface CrowdNote {
  /** Where its card would sit if nothing were in the way: level with its text. */
  top: number;
  /** Its height as a compact card at rest. */
  height: number;
  /**
   * The block its anchor is in, as any number that is the same for the notes of one block. The notes
   * of a block are neighbors in the list.
   */
  block: number;
  /**
   * A note that can't fold, as one being written in or one the host lays out: it stays a card, and
   * so does every other note of its block. It still takes its place in the stack.
   */
  fixed?: boolean;
}

export interface CrowdOptions {
  /** The least space between two cards. */
  gap: number;
  /** How far a card may sit from its text before its block folds: about a third of a screen. */
  limit: number;
  /** A badge's height. */
  badge: number;
}

/**
 * The blocks that fold, each as the indexes of its notes in `notes`, in order. A block folds when
 * one of its cards would sit more than `limit` below its text, with every card before it in place
 * (a folded block takes the room of its badge, no more). A block of one card folds as well when the
 * blocks before it push it down so far.
 */
export function foldCrowds(
  notes: readonly CrowdNote[],
  { gap, limit, badge }: CrowdOptions,
): number[][] {
  const folds: number[][] = [];
  // The bottom of what is placed so far, with the gap.
  let bottom = -Infinity;
  let start = 0;
  while (start < notes.length) {
    const block = notes[start]?.block;
    let end = start;
    while (end < notes.length && notes[end]?.block === block) end++;
    const run = notes.slice(start, end);
    let reach = bottom;
    let worst = 0;
    for (const note of run) {
      const top = Math.max(note.top, reach);
      worst = Math.max(worst, top - note.top);
      reach = top + note.height + gap;
    }
    if (worst > limit && run.every((note) => !note.fixed)) {
      folds.push(run.map((_, k) => start + k));
      bottom = Math.max(run[0]?.top ?? 0, bottom) + badge + gap;
    } else {
      bottom = reach;
    }
    start = end;
  }
  return folds;
}
