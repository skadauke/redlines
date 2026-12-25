// An inline format on whole cells, with Track Changes on, where a cell holds another person's
// pending change: each cell gets its own format mark, their change left as it stands, where that
// reads alike in every order; otherwise the person is asked (#2527). It was written as the
// replacement of the table, whose old text held their change: accepting it accepted theirs, and
// rejecting it lost theirs, and nothing was said.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { trackedFormatRanges } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { THEIRS_FIRST } from './takes-in.ts';
import { ada, bodyOf, context, file, problemsOf } from './test-helpers.ts';

const IDS = ['zbb9', 'zcb9', 'zdb9', 'zfb9', 'zgb9', 'zhb9', 'zjb9', 'zkb9', 'zmb9', 'znb9'];

/** The ranges of the cells' text on line `row` of `text`. */
function cells(text: string, row: number): { from: number; to: number }[] {
  const lines = text.split('\n');
  let at = lines.slice(0, row).reduce((n, line) => n + line.length + 1, 0);
  const parts = lines[row]!.split('|');
  const out: { from: number; to: number }[] = [];
  for (const [i, part] of parts.entries()) {
    if (i > 0 && i < parts.length - 1) {
      const lead = part.length - part.trimStart().length;
      out.push({ from: at + lead, to: at + lead + part.trim().length });
    }
    at += part.length + 1;
  }
  return out;
}

const SHAPES: [string, string, string[]][] = [
  ['an insertion in a cell', '| x <!--ins cq29-->q<!--/cq29--> and | c d |', ['cq29']],
  ['a deletion in a cell', '| x <!--del cq29 q--> and | c d |', ['cq29']],
  ['a substitution in a cell', '| x <!--sub cq29 q-->r<!--/cq29--> and | c d |', ['cq29']],
  ['an insertion that is all of a cell', '| <!--ins cq29-->x q<!--/cq29--> | c d |', ['cq29']],
  ['an insertion at a cell’s start', '| <!--ins cq29-->x<!--/cq29--> q | c d |', ['cq29']],
  [
    'an insertion in each cell',
    '| x <!--ins cq29-->q<!--/cq29--> | c <!--ins cr29-->d<!--/cr29--> |',
    ['cq29', 'cr29'],
  ],
];
const FORMATS: [string, FormatOp][] = [
  ['Bold', { kind: 'inline', format: 'bold', on: true }],
  ['Italic', { kind: 'inline', format: 'italic', on: true }],
  ['Code', { kind: 'inline', format: 'code', on: true }],
];

describe('an inline format on whole cells beside another person’s change (#2527)', () => {
  for (const [what, row, ids] of SHAPES)
    for (const [name, op] of FORMATS)
      it(`${name}, ${what}: each cell's own format, their change standing`, () => {
        const text = file(
          `| a | b |\n| - | - |\n${row}`,
          Object.fromEntries(ids.map((id) => [id, 'bo'])),
        );
        const done = trackedFormatRanges(text, cells(text, 2), op, context(ada, IDS));
        const written = applyChanges(text, done.changes);
        const read = parse(written);
        // Their marks, as many as before, and no replacement of Ada's that holds them.
        for (const id of ids) expect(read.marks.some((mark) => mark.id === id)).toBe(true);
        expect(bodyOf(written)).not.toContain('<!--sub zb');
        expect(
          read.marks
            .filter((mark) => done.markIds.includes(mark.id))
            .every((m) => m.kind === 'fmt'),
        ).toBe(true);
        // No ledger entry of his is lost (#2598).
        expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
        expectEveryOrderRead(what, written);
      });

  // His marks far from the table, in a paragraph before it and one after it: their entries stay
  // (#2598).
  for (const [name, op] of FORMATS)
    it(`${name}, his insertion in a cell and his marks far from the table: their entries stay`, () => {
      const text = file(
        'Alpha <!--ins k3x9-->new<!--/k3x9--> one.\n\n| a | b |\n| - | - |\n| x <!--ins cq29-->q<!--/cq29--> and | c d |\n\nOmega <!--del m7w2 old--> two.',
        { k3x9: 'bo', cq29: 'bo', m7w2: 'bo' },
      );
      const done = trackedFormatRanges(text, cells(text, 4), op, context(ada, IDS));
      const written = applyChanges(text, done.changes);
      const read = parse(written);
      for (const id of ['k3x9', 'cq29', 'm7w2'])
        expect(read.marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
      expect(problemsOf(read)).toEqual(problemsOf(parse(text)));
      expectEveryOrderRead('far', written);
    }, 60_000);

  // Each cell's own format here is sound by the oracle: only the bound asks (#2589).
  it('across two rows, where the table’s every order is more than is read: asked', () => {
    const text = file(
      '| a | b |\n| - | - |\n| x <!--ins cq29-->q<!--/cq29--> and | c d |\n| e | f |',
      {
        cq29: 'bo',
      },
    );
    for (const [, op] of FORMATS) {
      let error: unknown;
      try {
        trackedFormatRanges(text, [...cells(text, 2), ...cells(text, 3)], op, context(ada, IDS));
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(EditError);
      expect((error as Error).message).toBe(THEIRS_FIRST);
    }
  });

  // Two ranges in one cell, in a run of theirs that both reach: no fine write beside theirs plans
  // the run once for both, and the person is asked (#1093).
  it('two ranges in one cell, in a bold run of their substitution: asked', () => {
    const text = file(
      '| a | b |\n| - | - |\n| <!--sub cq29-->**one two three**<!--/cq29--> | c |',
      {
        cq29: 'bo',
      },
    );
    const ranges = ['one', 'three'].map((word) => ({
      from: text.indexOf(word),
      to: text.indexOf(word) + word.length,
    }));
    let error: unknown;
    try {
      trackedFormatRanges(
        text,
        ranges,
        { kind: 'inline', format: 'bold', on: false },
        context(ada, IDS),
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EditError);
  });
});
