// One rule for how long a message that leaves by itself stays (#1185, #1194, #1863): the time to
// find it and read its words, at about 200 a minute, and never less than a floor its caller gives
// for what it is (`stayMs`). It waits while the pointer or the keyboard is on it, and the time
// starts again when they leave (`leaveWhenRead`, in `leaving.ts`, which needs a page). The passing
// words at the top center, the cards of the notifications and the line of a refused action in a
// review card all come from here, so that they can't drift.

/** The time for each word, at a reading speed of 200 words a minute. */
export const WORD_MS = 300;

/** The time a message is up before its words: the eye finding it, and the hand a moment. */
export const READING_BASE_MS = 2000;

/** How many words `text` has. */
export function wordsIn(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** `baseMs`, and the time to read `text`. */
export function readingMs(text: string, baseMs: number): number {
  return baseMs + wordsIn(text) * WORD_MS;
}

/**
 * How long a message that leaves by itself stays on screen: the time to read its text (a base time
 * and its words at 200 a minute), or `floorMs`, whichever is longer, so that a short one stays as
 * long as its caller asked and a long one is not gone before it is read.
 */
export function stayMs(text: string, floorMs: number): number {
  return Math.max(floorMs, readingMs(text, READING_BASE_MS));
}
