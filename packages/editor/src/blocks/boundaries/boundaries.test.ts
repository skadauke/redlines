// @vitest-environment happy-dom
// Option B's tables of boundaries, played (#1898, the engine study's section 5): every row of each
// family, at its place, with Track Changes off and on. Off, the file is the row's; on, the newest
// view is the row's file and the original view the file before, so that a key does the same with
// Track Changes on and off; and both are held to every invariant of the script suite. A family
// must have one row for each of its places, so a place with no rule is a red test. A row that is a
// bug today (`known`) holds what the keys give now, byte for byte, so that it goes red when that
// changes: fixed, or broken another way. When the fix turns it red, take the `known` mark off and
// let the fix close the issue.

import { newestView, originalView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { checkInvariants, notation, runScript, shorten } from '../script.ts';
import type { Step } from '../script.ts';
import { ARROW_LEFT } from './arrow-left.ts';
import { CONTAINERS, KINDS, ODD_PLACES, documentAt, nameOf } from './places.ts';
import type { Odd } from './places.ts';
import { whereOf } from './rows.ts';
import type { Family, Row } from './rows.ts';
import { SHIFT_RETURN } from './shift-return.ts';

const ODD = Object.keys(ODD_PLACES) as Odd[];

const FAMILIES: Family[] = [
  {
    name: '⇧↩ and a letter',
    issues: [1568],
    keys: ['Shift-Enter', { type: 'x' }],
    places: ['start', 'middle', 'end', 'empty'],
    odd: ODD,
    from: 'place',
    rows: SHIFT_RETURN,
  },
  {
    name: '← to the start of the text, and a letter',
    issues: [1579],
    keys: ['ArrowLeft', { type: 'x' }],
    places: ['start'],
    odd: ODD,
    from: 'one-in',
    rows: ARROW_LEFT,
  },
];

/** The document a row starts from, and whose marks the shortened markers in it are. */
function startOf(family: Family, row: Row): { doc: string; others?: string } {
  const place: { doc: string; others?: string } | undefined =
    'odd' in row ? ODD_PLACES[row.odd] : { doc: documentAt(row.kind, row.container, row.place)! };
  if (!place?.doc) throw new Error(`${whereOf(row)} has no document`);
  return family.from === 'one-in' ? { ...place, doc: place.doc.replace('‸a', 'a‸') } : place;
}

/** The text of a file, as a row writes it: the notation, its markers shortened, with no ledger. */
const asRow = (text: string) => shorten(notation(text.replace(/\n*<!-- redlines[^]*$/, '\n')));

/** A row's text with its pending insertions taken in (`newest`) or out: the views of it. A row
 * holds no other mark; one that does needs its kind here. */
function viewOf(text: string, newest: boolean): string {
  if (/<(?:del|sub|fmt) /.test(text)) throw new Error(`a row's view of ${text}`);
  const kept = newest ? text : text.replace(/<ins>[^]*?<\/ins>/g, '');
  return kept.replace(/<\/?ins>|<split>|‸/g, '');
}

/** What the keys give at a row's place, as a row writes it, and the refusals they meet. */
function play(family: Family, row: Row, tc: boolean) {
  const { doc, others } = startOf(family, row);
  const keys: Step[] = family.keys;
  const result = runScript({
    name: whereOf(row),
    doc,
    keys,
    tc,
    expect: row.refusal ? { refusal: row.refusal } : {},
    ...(others ? { others } : {}),
  });
  const file = asRow(tc ? newestView(result.file).text : result.file);
  return { doc, result, file, original: asRow(originalView(result.file).text) };
}

describe.each(FAMILIES)('$name', (family) => {
  it('has one row for each place of every kind, in every container, and each odd place', () => {
    const wanted = [
      ...KINDS.flatMap((kind) =>
        CONTAINERS.flatMap((container) =>
          family.places
            .filter((place) => documentAt(kind, container, place) !== undefined)
            .map((place) => nameOf({ kind, container, place })),
        ),
      ),
      ...family.odd,
    ];
    expect(family.rows.map(whereOf).toSorted()).toEqual(wanted.toSorted());
  });

  for (const row of family.rows) {
    for (const tc of [false, true]) {
      const known = tc ? row.known?.on : row.known?.off;
      const name = `${family.name}: ${whereOf(row)}, Track Changes ${tc ? 'on' : 'off'}`;
      if (known) {
        it(`${name}, bug #${known.issue} as it stands`, () => {
          const { result, file } = play(family, row, tc);
          const now = `${name}: what bug #${known.issue} gives has changed. Fixed? Take its \`known\` mark off this row`;
          expect(result.refusals, now).toEqual(known.refusal ? [known.refusal] : []);
          expect(file, now).toBe(known.file);
        }, 60_000);
        continue;
      }
      it(
        name,
        () => {
          const { doc, result, file, original } = play(family, row, tc);
          expect(result.refusals, `${name}: the refusals`).toEqual(
            row.refusal ? [row.refusal] : [],
          );
          if (tc) {
            expect(file, `${name}: the newest view`).toBe(viewOf(row.file, true));
            expect(original, `${name}: the original view`).toBe(viewOf(doc, false));
          } else {
            expect(file, `${name}: the file`).toBe(row.file);
          }
          checkInvariants(result);
        },
        60_000,
      );
    }
  }
});
