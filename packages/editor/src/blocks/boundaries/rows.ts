// What a row of option B's tables of boundaries says (#1898, the engine study's section 5): at a
// place (a kind of block, its container, where the caret is), a family's keys give this file. The
// documents are written by `documentAt`, the rows only say what the keys do there, and
// `boundaries.test.ts` plays every row with Track Changes off and on and checks that every place
// of a family has its row. Not part of the package.

import type { Step } from '../script.ts';
import type { Container, Kind, Place } from './places.ts';

export interface Row {
  kind: Kind;
  container: Container;
  place: Place;
  /** The file after the keys, in the script notation, with no caret: with Track Changes off the
   * file, with it on the newest view. A letter typed last shows where the caret went. */
  file: string;
  /** The words of the refusal the keys meet, where one is meant. */
  refusal?: string;
  /** A row that fails today: the issue of the bug, by whether Track Changes is on or off. The test
   * expects it to fail, and fails when it passes, so that the mark is taken off with the fix. */
  known?: { on?: number; off?: number };
}

/** A family of rows: the keys, and the places its table covers. */
export interface Family {
  name: string;
  /** The bugs the family would have caught, met by a person. */
  issues: number[];
  keys: Step[];
  /** The places of each block that the family has rows for. */
  places: readonly Place[];
  /** Where the caret starts: at the place, or one character after it (for a key that moves to it). */
  from: 'place' | 'one-in';
  rows: Row[];
}
