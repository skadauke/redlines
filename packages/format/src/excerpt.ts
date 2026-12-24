// The blocks around a set of changes, with the ledger, as a file of their own: what a check after a
// write reads in place of a long file, so that a key there costs what it costs in a short one. Moved
// out of kept-out.ts (#2483), for the change of kind's reading too (#2252).

import { blankAfter, blankBefore } from './blank-lines.ts';
import { maxOf, minOf } from './many.ts';
import type { Parsed, TextChange } from './types.ts';

/** An excerpt of a file (`excerptOf`): its text, and the offsets each way. */
export interface Excerpt {
  text: string;
  toExcerpt: (at: number) => number;
  toFile: (at: number) => number;
  /** Where the ledger starts in the excerpt. */
  ledgerAt: number;
}

/** How far an excerpt reaches, and from which length of body a file is excerpted at all. */
export interface ExcerptBounds {
  blocks?: number;
  shortest?: number;
  /** A tight bullet list of one-line items on either side is read from its item next to the
   * changes alone, not whole (#2252): a list of a thousand items costs what one does. */
  items?: boolean;
}

/** A line that starts a block at the top level and no list, quote, fence, table or HTML: the text
 * above it ends there for every reader. */
const PLAIN_START = /^(?![ \t>|<[:`~#]|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|$)/;

/**
 * The top-level blocks around `changes` (offsets of `text`, the file's line breaks LF), from the
 * block before the first one they touch to the block after the last, each starting at a plain line
 * after a blank line, with the ledger after them: a file of its own that reads them as the whole
 * file does, where no fence, comment or mark runs across its edges. Undefined where there is none
 * such, or the file is short enough to be read whole (`shortest`). `blocks` is how many starts it
 * goes back and on from the changes: 2 gives a block on each side of the ones they touch.
 */
export function excerptOf(
  text: string,
  parsed: Parsed,
  changes: readonly TextChange[],
  { blocks = 2, shortest = 20_000, items = false }: ExcerptBounds = {},
): Excerpt | undefined {
  const ledger = parsed.ledgerRange;
  if (!ledger || ledger.from < shortest) return undefined;
  // The file's own line breaks; a file that mixes them is read whole.
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (eol === '\r\n' ? /\r(?!\n)|(?<!\r)\n/.test(text) : text.includes('\r')) return undefined;
  const body = changes.filter((change) => change.from < ledger.from);
  if (body.length === 0) return undefined;
  const low = minOf(body.map((change) => change.from));
  const high = maxOf(body.map((change) => change.to));
  const plainAt = (at: number) =>
    PLAIN_START.test(text.slice(at, text.indexOf('\n', at)).replace(/\r$/, ''));
  // A start at or before `at`, `blocks` starts back: the first is the start of the block at `at`.
  const back = (at: number, blocks: number) => {
    let found = 0;
    for (let blank = blankBefore(text, at - 1); blank; blank = blankBefore(text, blank.from - 1)) {
      if (plainAt(blank.to) && ++found === blocks) return blank.to;
      if (blank.from <= 0) break;
    }
    return 0;
  };
  const on = (at: number, blocks: number) => {
    let found = 0;
    for (
      let blank = blankAfter(text, at);
      blank && blank.from < ledger.from;
      blank = blankAfter(text, blank.to - 1)
    ) {
      if (plainAt(blank.to) && ++found === blocks) return blank.from;
    }
    // Fewer blocks than that before the ledger: to the body's end.
    let last = ledger.from;
    while (last > at && /\s/.test(text[last - 1] ?? '')) last--;
    return last;
  };
  let from = back(low, blocks);
  let to = on(high, blocks);
  if (items) {
    // A neighbor that is a tight bullet list of one-line items, at the top level: its item next to
    // the changes stands for it.
    const bullets = (block: string) =>
      block.split(/\r?\n/).every((line) => /^[-*+][ \t]\S/.test(line));
    const firstEnd = blankAfter(text, from)?.from;
    if (firstEnd !== undefined && firstEnd < low && bullets(text.slice(from, firstEnd))) {
      from = text.lastIndexOf('\n', firstEnd - 1) + 1;
    }
    const lastStart = blankBefore(text, to - 1)?.to;
    if (lastStart !== undefined && lastStart > high && bullets(text.slice(lastStart, to))) {
      const line = text.indexOf('\n', lastStart);
      to = line === -1 || line > to ? to : line - (text[line - 1] === '\r' ? 1 : 0);
    }
  }
  if (to === undefined || to - from > ledger.from / 2) return undefined;
  const above = text.slice(0, from);
  if (opens(above) || opens(text.slice(from, to))) return undefined;
  const across = (at: number) =>
    parsed.marks.some((mark) =>
      mark.segments.some((s) => s.open.from < at && (s.close?.to ?? s.open.to) > at),
    );
  if (across(from) || across(to)) return undefined;
  // The blocks, the blank line after them (`to` is where it starts), and the ledger.
  const head = text.slice(from, to);
  const ledgerAt = head.length + 2 * eol.length;
  return {
    text: `${head}${eol}${eol}${text.slice(ledger.from)}`,
    toExcerpt: (at) => (at >= ledger.from ? ledgerAt + (at - ledger.from) : at - from),
    toFile: (at) => (at >= ledgerAt ? ledger.from + (at - ledgerAt) : at + from),
    ledgerAt,
  };
}

/** Whether text can leave a block open below it: an odd number of fences, raw HTML that runs past
 * a blank line, or a comment that isn't closed. */
function opens(above: string): boolean {
  const fences = above.match(/^[ \t>]*(?:`{3,}|~{3,})/gm) ?? [];
  if (fences.length % 2 === 1) return true;
  return (
    /<(?:pre|script|style|textarea)\b|<\?|<![A-Za-z[]/i.test(above) ||
    above.split('<!--').length !== above.split('-->').length
  );
}
