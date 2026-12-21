// @vitest-environment happy-dom
// Option B's tables of boundaries, played (#1898, the engine study's section 5): every row of each
// family, at its place, with Track Changes off and on. Off, the file is the row's; on, the newest
// view is the row's file and the original view the file before, so that a key does the same with
// Track Changes on and off; and both are held to every invariant of the script suite. A family
// must have one row for each of its places, so a place with no rule is a red test. A row marked
// `known` is a bug with an issue: it is expected to fail, and fails when it passes.

import { newestView, originalView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { checkInvariants, notation, runScript } from '../script.ts';
import { ARROW_LEFT } from './arrow-left.ts';
import { CONTAINERS, KINDS, documentAt, nameOf } from './places.ts';
import type { Family, Row } from './rows.ts';
import { SHIFT_RETURN } from './shift-return.ts';

const FAMILIES: Family[] = [
  {
    name: '⇧↩ and a letter',
    issues: [1568],
    keys: ['Shift-Enter', { type: 'x' }],
    places: ['start', 'middle', 'end', 'empty'],
    from: 'place',
    rows: SHIFT_RETURN,
  },
  {
    name: '← to the start of the text, and a letter',
    issues: [1579],
    keys: ['ArrowLeft', { type: 'x' }],
    places: ['start'],
    from: 'one-in',
    rows: ARROW_LEFT,
  },
];

/** The document a row starts from. */
function startOf(family: Family, row: Row): string {
  const doc = documentAt(row.kind, row.container, row.place);
  if (!doc) throw new Error(`${nameOf(row)} has no document`);
  return family.from === 'one-in' ? doc.replace('‸a', 'a‸') : doc;
}

/** The text of a file, as a row writes it: the notation, with no ledger. */
const asRow = (text: string) => notation(text.replace(/\n*<!-- redlines[^]*$/, '\n'));

describe.each(FAMILIES)('$name', (family) => {
  it('has one row for each place of every kind, in every container', () => {
    const wanted = KINDS.flatMap((kind) =>
      CONTAINERS.flatMap((container) =>
        family.places
          .filter((place) => documentAt(kind, container, place) !== undefined)
          .map((place) => nameOf({ kind, container, place })),
      ),
    );
    expect(family.rows.map(nameOf).toSorted()).toEqual(wanted.toSorted());
  });

  for (const row of family.rows) {
    for (const tc of [false, true]) {
      const issue = tc ? row.known?.on : row.known?.off;
      const play = issue ? it.fails : it;
      play(
        `${nameOf(row)}, Track Changes ${tc ? 'on' : 'off'}${issue ? ` (#${issue})` : ''}`,
        () => {
          const doc = startOf(family, row);
          const expected = row.refusal ? { refusal: row.refusal } : {};
          const result = runScript({
            name: nameOf(row),
            doc,
            keys: family.keys,
            tc,
            expect: expected,
          });
          expect(result.refusals, 'the refusals').toEqual(row.refusal ? [row.refusal] : []);
          if (tc) {
            expect(asRow(newestView(result.file).text), 'the newest view').toBe(row.file);
            expect(asRow(originalView(result.file).text), 'the original view').toBe(
              doc.replace('‸', ''),
            );
          } else {
            expect(asRow(result.file), 'the file').toBe(row.file);
          }
          checkInvariants(result);
        },
      );
    }
  }
});
