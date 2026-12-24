// The words of a refusal that more than one writer gives, in a file of its own that imports
// nothing, so that a writer the block commands themselves import (`edits-widen.ts`) can give it
// without an import cycle through them (#2202).

/** Why an edit that only the replacement of its list or block could track is refused: the
 * replacement would take in a pending change or a comment there. The editor asks to make it
 * without tracking, which keeps them as they are. */
export const TAKES_IN =
  "This change can't be tracked without taking in the pending changes and comments next to it.";

/** Why an edit on a lazy line is refused where every replacement that holds it would take another
 * person's pending change into its old text (#2445): their change is in its way, and the editor
 * asks whether to accept it and make the edit (`pendingInTheWay`). */
export const THEIRS_TAKEN_IN = "This edit would take another person's pending change into yours.";
