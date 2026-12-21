// What a row of option B's tables of boundaries says (#1898, the engine study's section 5): at a
// place (a kind of block, its container, where the caret is), a family's keys give this file. The
// documents are written by `documentAt`, the rows only say what the keys do there, and
// `boundaries.test.ts` plays every row with Track Changes off and on and checks that every place
// of a family has its row. Not part of the package.

import type { Step } from '../script.ts';
import { nameOf } from './places.ts';
import type { At, Odd, Place } from './places.ts';

/** A bug a row holds today: its issue, and what the keys give there now, which the test holds, so
 * that the row goes red when that changes, fixed or broken another way. */
export interface Known {
  issue: number;
  /** The file (Track Changes off) or the newest view (on) that the keys give today. */
  file: string;
  /** The refusal they meet today, if any. */
  refusal?: string;
}

/** Where a row's caret is: a kind of block in a container, or one of the odd places. */
export type Where = At | { odd: Odd };

export type Row = Where & {
  /** The file after the keys, in the script notation, with no caret and shortened markers (as
   * `shorten` writes them): with Track Changes off the file, with it on the newest view of it. A
   * letter typed last shows where the caret went. */
  file: string;
  /** The words of the refusal the keys meet, where one is meant. */
  refusal?: string;
  /** Where the row is a bug today, with Track Changes on or off: the bug and what it gives. */
  known?: { on?: Known; off?: Known };
};

/** A row's place, as a test names it. */
export const whereOf = (row: Where): string => ('odd' in row ? row.odd : nameOf(row));

/** A family of rows: the keys, and the places its table covers. */
export interface Family {
  name: string;
  /** The bugs the family would have caught, met by a person. */
  issues: number[];
  keys: Step[];
  /** The places of each block that the family has rows for. */
  places: readonly Place[];
  /** The odd places it has rows for (`ODD_PLACES`). */
  odd: readonly Odd[];
  /** Where the caret starts: at the place, or one character after it (for a key that moves to it). */
  from: 'place' | 'one-in';
  rows: Row[];
}
