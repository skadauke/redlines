/**
 * Where a comment's point is written at the end of a cell's text (`at`): in front of an unescaped
 * backslash that ends the text, not after it, where the backslash would escape the marker and the file
 * would read otherwise than its newest view (#476, format §3.7, rule 4). The comment moves by one
 * character and nothing is escaped or added; a backslash that is itself escaped (an even run) stays
 * in front of the point.
 */
export function beforeBackslash(text: string, at: number): number {
  let run = 0;
  while (text[at - 1 - run] === '\\') run++;
  return run % 2 === 1 ? at - 1 : at;
}
