// A write on a blank line below a block, worked out on the text near it (#2320's review, #2434).
// The checks of such a write (the orders of deciding its marks, the newest view read whole) read the
// block above in full, and a tight list is one block however long: a paste below a list of 5,000
// items read it in every order. Here they read the text with what no write at the block's end can
// change the reading of left out, and the changes are placed back in the whole text.
import { blankBefore } from './blank-lines.ts';
import { lineEnd, lineStart } from './blocks.ts';
import { parse } from './parse.ts';
import type { TextChange } from './types.ts';

/** The list's last items kept where the one-line items above them are left out. */
const KEPT_ITEMS = 3;

/** An item's opener at the start of a line, under quote markers or indent. */
const OPENER = /^([ \t>]*)([-*+]|\d{1,9}[.)])[ \t]\S/;

/** A line Markdown reads as blank, quote markers aside. */
const BLANK = /^[ \t>]*\r?$/;

/**
 * Text above or below a blank line that nothing after or before it can read into: no marker, no
 * definition (`]:`), and nothing that could open a block a blank line doesn't end (HTML, a fence,
 * math, a div, indented code).
 */
const HOLDS_NOTHING = (part: string) => !/<|\]:|`|~~~|\$\$|:::|^ {4}|^\t/m.test(part);

/** Whether every write is worked out on the whole text: for the tests that compare the two. */
let readingWhole = false;

/** Work every write out on the whole text (`true`), or near it: the tests compare the two. */
export function readWhole(on: boolean): void {
  readingWhole = on;
}

export interface Cut {
  from: number;
  to: number;
}

/**
 * The parts of `text` that a write of `edit`, on an empty line a blank line or more below a block,
 * can leave out of its reading:
 * - the list's one-line items between its first item and its last few, where the block above is a
 *   list, each item of the same opener under the same quote markers and indent, with no marker and
 *   no definition;
 * - the text above the block, to a blank line, where it holds nothing (`HOLDS_NOTHING`), the block
 *   above it is no list and its first kept line is not indented (which would join an item above);
 * - the text below the edit past the first blank line under a line of its own (no item, quote or
 *   indent), where it holds nothing and its own first line is no item, quote or indent either. The
 *   ledger stays, or, where there is none, the body's last block.
 */
export function cutsFor(text: string, edit: TextChange): Cut[] {
  const ledgerRange = parse(text).ledgerRange;
  // What is left out below ends at the ledger, or, where there is none, at the body's last block:
  // a ledger the write adds is written after it, never before text left out.
  const body = text.replace(/\s+$/, '');
  const ledger = ledgerRange?.from ?? blankBefore(body, body.length - 1)?.to ?? 0;
  // The block's last line: the line above the blank lines over the edit.
  let last = lineStart(text, edit.from);
  do {
    if (last === 0) return [];
    last = lineStart(text, last - 1);
  } while (BLANK.test(text.slice(last, lineEnd(text, last))));
  const cuts: Cut[] = [];
  let top = last;
  const opener = OPENER.exec(text.slice(last, lineEnd(text, last)));
  if (opener) {
    const [, prefix, marker] = opener;
    const escaped = prefix!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const kind = /\d/.test(marker!) ? `\\d{1,9}\\${marker!.slice(-1)}` : `\\${marker!}`;
    const same = new RegExp(`^${escaped}${kind}[ \\t]\\S`);
    // The run of one-line items above it, of the same opener, each with no marker.
    const items = [last];
    while (top > 0) {
      const above = lineStart(text, top - 1);
      const line = text.slice(above, top);
      if (!same.test(line) || /<!--|\]:/.test(line)) break;
      top = above;
      items.unshift(top);
    }
    if (items.length > KEPT_ITEMS + 1) {
      cuts.push({ from: items[1]!, to: items[items.length - KEPT_ITEMS]! });
    }
  }
  // Above: to the last blank line before the kept text.
  const blank = blankBefore(text, top - 1);
  if (blank && blank.from > 0 && !/^[ \t]/.test(text.slice(blank.to, top + 1))) {
    const above = text.slice(0, blank.to);
    const lastBlock = above.slice(blankBefore(above, blank.from - 1)?.to ?? 0);
    if (HOLDS_NOTHING(above) && !/^[ \t>]*([-*+]|\d{1,9}[.)])([ \t]|\r?$)/m.test(lastBlock)) {
      cuts.unshift({ from: 0, to: blank.to });
    }
  }
  // Below: past the first blank line under a line of text that starts a block of its own, and past
  // the last of what the tail holds (a marker, a definition, a fence: `HOLDS_NOTHING`), so that a
  // marker in the paragraph under the edit keeps only the text to the next blank line in.
  const tail = text.slice(edit.to, ledger);
  let past = edit.to;
  for (const held of tail.matchAll(/<|\]:|`|~~~|\$\$|:::|^ {4}|^\t/gm)) {
    past = edit.to + held.index + held[0].length;
  }
  const below = /\n([^\s>\-*+\d][^\n]*)\n(?:[ \t]*\r?\n)+/g;
  below.lastIndex = Math.max(edit.to, lineStart(text, past) - 1);
  for (let next = below.exec(text); next; next = below.exec(text)) {
    const from = next.index + next[0].length;
    if (from >= ledger) break;
    // Its first line no item, quote or indent, which could join a list above it; and nothing held
    // from its line on (only the first try or two, from the line of the last thing held, can fail).
    const first = text.slice(from, lineEnd(text, from));
    // A try that fails goes on from the line break in front of the next line with text.
    below.lastIndex = from - 1;
    if (/^([ \t>]|([-*+]|\d{1,9}[.)])([ \t]|\r?$))/.test(first)) continue;
    if (!HOLDS_NOTHING(text.slice(next.index, ledger))) continue;
    cuts.push({ from, to: ledger });
    break;
  }
  return cuts.filter((cut) => cut.to > cut.from && (cut.to <= edit.from || cut.from >= edit.to));
}

/**
 * `write(text, edit)`, worked out on `text` with the parts that `cutsFor` finds left out, and its
 * changes placed back in the whole text. Where a change of it runs across a part left out (the
 * replacement of a whole list), the write is worked out on the whole text again. The ids it draws
 * are drawn in each. With `most`, undefined where more than that is left to read, or where the
 * whole text would have to be read again.
 */
export function writtenNear<T extends { changes: TextChange[] }>(
  text: string,
  edit: TextChange,
  write: (text: string, edit: TextChange) => T | undefined,
  most = Infinity,
): T | undefined {
  const cuts = readingWhole ? [] : cutsFor(text, edit);
  // Read whole for the tests that compare, past `most` too.
  if (cuts.length === 0) return !readingWhole && text.length > most ? undefined : write(text, edit);
  let near = '';
  let at = 0;
  // Each cut's place in the shorter text.
  const places: number[] = [];
  for (const cut of cuts) {
    near += text.slice(at, cut.from);
    places.push(near.length);
    at = cut.to;
  }
  near += text.slice(at);
  if (near.length > most) return undefined;
  const toNear = (pos: number) =>
    pos - cuts.reduce((n, cut) => n + (cut.to <= pos ? cut.to - cut.from : 0), 0);
  const toWhole = (pos: number) => {
    let whole = pos;
    for (const cut of cuts) if (whole >= cut.from) whole += cut.to - cut.from;
    return whole;
  };
  const done = write(near, { ...edit, from: toNear(edit.from), to: toNear(edit.to) });
  if (!done) return undefined;
  if (done.changes.some((change) => places.some((p) => change.from < p && p < change.to))) {
    return text.length > most ? undefined : write(text, edit);
  }
  return {
    ...done,
    changes: done.changes.map((change) => ({
      ...change,
      from: toWhole(change.from),
      to: toWhole(change.to),
    })),
  };
}
