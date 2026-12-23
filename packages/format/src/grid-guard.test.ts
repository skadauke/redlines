// Grid tables with no fitting registered (#2237): what a file opened without the Quarto plugin
// does with an edit in one. The edit is written as it is wherever the table it leaves is a grid
// table (with Track Changes on, a replacement of the whole table, format §9.7), and refused
// otherwise; an edit beside a table keeps the blank line, as with the fitting; and the file
// written is read back (`gridsStand`) whatever fitting is registered.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { gridFitting } from './grid-fit.ts';
import { GRID_BREAK, GRID_NO_PLUGIN, gridCaret, gridTableAt, useGridTables } from './grid-table.ts';
import type { GridFitting } from './grid-table.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, expectEveryOrderAlike } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView, originalView } from './views.ts';

const FRUIT = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Apples  | - red   |',
  '|         | - green |',
  '+---------+---------+',
  '| Pears   | soft    |',
  '+---------+---------+',
].join('\n');

/** Cells that span rows and columns, as pandoc's manual has them. */
const SPANS = [
  '+---------------------+----------+',
  '| Property            | Earth    |',
  '+=============+=======+==========+',
  '|             | min   | -89.2 °C |',
  '| Temperature +-------+----------+',
  '| 1961-1990   | mean  | 14 °C    |',
  '|             +-------+----------+',
  '|             | max   | 56.7 °C  |',
  '+-------------+-------+----------+',
].join('\n');

const SMALL = ['+----+----+', '| a  | b  |', '+----+----+'].join('\n');

const doc = (table: string) => `Before.\n\n${table}\n\nAfter.\n`;
const IDS = ['kmr5', 'd43v', 'ws9s', 'dg8j', 'mps5', 'nf2s', 'mnst', 'gd6d'];
const pandoc = () => context(ada, [...IDS], { dialect: 'pandoc' });
const tracked = (text: string, edits: TextChange[]) =>
  applyChanges(text, trackedEdits(text, edits, pandoc()).changes);
const untracked = (text: string, edit: TextChange) =>
  applyChanges(text, untrackedEdit(text, edit, { dialect: 'pandoc', author: ada }));
const at = (text: string, needle: string, plus = 0) => text.indexOf(needle) + plus;

/** Whether every run of lines that starts with a rule of a grid table, after a blank line, reads
 * as a grid table: no table is left misread. */
function noneBroken(text: string): boolean {
  let from = 0;
  let above = '';
  for (const line of text.split('\n')) {
    const own = line.replace(/^[ >]*/, '');
    if (above.replace(/^[ >]*/, '').trim() === '' && /^\+[-=:]/.test(own)) {
      if (!gridTableAt(text, from)) return false;
    }
    above = line;
    from += line.length + 1;
  }
  return true;
}

/** The grid tables of a text, as the reader finds them. */
function tablesOf(text: string): string[] {
  const found: string[] = [];
  for (let from = 0; from <= text.length;) {
    const end = text.indexOf('\n', from);
    const table = gridTableAt(text, from);
    if (table && table.from >= from) {
      found.push(text.slice(table.from, table.to));
      from = table.to;
    }
    if (end < 0) break;
    from = Math.max(from, end) + 1;
  }
  return found;
}

/** An edit made one way: the file written, or the refusal. */
function made(text: string, edit: TextChange, mode: 'tracked' | 'untracked'): string | EditError {
  try {
    return mode === 'tracked' ? tracked(text, [edit]) : untracked(text, edit);
  } catch (error) {
    if (error instanceof EditError) return error;
    throw error;
  }
}

/**
 * An edit with no fitting registered is refused, or writes what the fitting writes, or writes a
 * file whose tables all read as grid tables, in both views and in the file, and whose original
 * text, with Track Changes on, holds the tables of the file before.
 */
function expectSound(text: string, edit: TextChange, mode: 'tracked' | 'untracked'): string {
  const after = made(text, edit, mode);
  if (after instanceof EditError) return 'refused';
  useGridTables(gridFitting);
  let fitted: string | EditError;
  try {
    fitted = made(text, edit, mode);
  } finally {
    useGridTables(null);
  }
  if (after === fitted) return 'same';
  const label = `${mode} ${JSON.stringify(edit)}`;
  expect(noneBroken(newestView(after).text), `${label}: newest`).toBe(true);
  expect(noneBroken(originalView(after).text), `${label}: original`).toBe(true);
  expect(noneBroken(bodyOf(after)), `${label}: the file`).toBe(true);
  if (mode === 'tracked') {
    expect(tablesOf(originalView(after).text), `${label}: original`).toEqual(tablesOf(text));
  }
  return 'widened';
}

describe('a grid table with no fitting registered', () => {
  let was: GridFitting | null = null;
  beforeAll(() => {
    was = useGridTables(null);
  });
  afterAll(() => {
    useGridTables(was);
  });

  it('refuses typing that would leave the table misread, with the words for it', () => {
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    expect(() => trackedEdits(text, [edit], pandoc())).toThrow(GRID_NO_PLUGIN);
    expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_NO_PLUGIN);
    expect(gridCaret(text, edit, text, 'pandoc')).toBeUndefined();
  });

  it('writes an edit that leaves the table a grid table, as a replacement of the whole table', () => {
    const text = doc(FRUIT);
    // A letter typed over the padding: every line stays as long as it was.
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 7), insert: 's' };
    const want = FRUIT.replace('| Apples  |', '| Appless |');
    const plain = untracked(text, edit);
    expect(plain).toBe(doc(want));
    const marked = tracked(text, [edit]);
    expect(newestView(marked).text).toBe(doc(want));
    expect(originalView(marked).text).toBe(text);
    expect(parse(marked).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(noneBroken(bodyOf(marked))).toBe(true);
    expectEveryOrderAlike('tracked', marked);
  });

  it('writes whole rows taken out', () => {
    const text = doc(FRUIT);
    const from = at(text, '| Pears');
    const to = at(text, '\n\nAfter', 1);
    const edit = { from, to, insert: '' };
    const want = FRUIT.split('\n').slice(0, 6).join('\n');
    expect(untracked(text, edit)).toBe(doc(want));
    expect(newestView(tracked(text, [edit])).text).toBe(doc(want));
  });

  it('keeps the blank line beside a table, as with the fitting', () => {
    const text = doc(FRUIT);
    const end = at(text, FRUIT) + FRUIT.length;
    for (const edit of [
      { from: end, to: end, insert: 'x' },
      { from: end, to: end + 2, insert: '' },
      { from: end + 1, to: end + 1, insert: 'Text.' },
    ]) {
      const empty = untracked(text, edit);
      useGridTables(gridFitting);
      try {
        expect(empty).toBe(untracked(text, edit));
      } finally {
        useGridTables(null);
      }
      expect(noneBroken(empty)).toBe(true);
    }
  });

  it('anchors a comment on a cell around the whole table, as with the fitting', () => {
    const text = doc(FRUIT);
    const pears = { from: at(text, 'Pears'), to: at(text, 'Pears', 5) };
    const done = applyChanges(text, addComment(text, pears, 'Which?', pandoc()).changes);
    expect(noneBroken(bodyOf(done))).toBe(true);
    expect(newestView(done).text).toBe(text);
  });

  it('refuses a format change that would make a cell longer than its column', () => {
    const text = doc(FRUIT);
    const bold: FormatOp = { kind: 'inline', format: 'bold', on: true };
    const pears = { from: at(text, 'Pears'), to: at(text, 'Pears', 5) };
    expect(() => trackedFormat(text, pears, bold, pandoc())).toThrow(GRID_NO_PLUGIN);
  });

  it('refuses, writes as the fitting does, or widens soundly every edit in and around a table', () => {
    const count = { same: 0, widened: 0, refused: 0 };
    const docs = [
      doc(FRUIT),
      doc(SPANS),
      `> Before.\n>\n${SMALL.replace(/^/gm, '> ')}\n>\n> After.\n`,
      `- Item.\n\n${SMALL.replace(/^/gm, '  ')}\n\n  More.\n`,
      doc(SMALL).replace(/\n/g, '\r\n'),
    ];
    for (const text of docs) {
      const edits: TextChange[] = [];
      for (let o = 0; o <= text.length; o++) {
        for (const insert of ['x', ' ', '\n']) edits.push({ from: o, to: o, insert });
        if (o < text.length) {
          edits.push({ from: o, to: o + 1, insert: '' });
          edits.push({ from: o, to: o + 1, insert: 'y' });
        }
        for (const d of [5, 23, 61]) {
          if (o % 4 === 0 && o + d <= text.length) edits.push({ from: o, to: o + d, insert: '' });
        }
      }
      for (const edit of edits) {
        for (const mode of ['tracked', 'untracked'] as const) {
          count[expectSound(text, edit, mode) as keyof typeof count]++;
        }
      }
    }
    // All three happen: beside a table as with the fitting; in one, widened where it can be, and
    // refused where it can't.
    expect(count.same).toBeGreaterThan(0);
    expect(count.widened).toBeGreaterThan(0);
    expect(count.refused).toBeGreaterThan(0);
  }, 60_000);

  it('writes a rule character typed in a cell where the table keeps its cells', () => {
    const text = doc(FRUIT);
    for (const [needle, plus, insert] of [
      ['Apples', 1, '|'],
      ['Apples', 6, '+'],
      ['Pears', 5, '-'],
      ['soft', 4, ':'],
      ['Pears', 1, '='],
    ] as const) {
      const edit = { from: at(text, needle, plus), to: at(text, needle, plus + 1), insert };
      const want = text.slice(0, edit.from) + insert + text.slice(edit.to);
      expect(untracked(text, edit)).toBe(want);
      expect(newestView(tracked(text, [edit])).text).toBe(want);
    }
    // In a quote's table: a rule's character over a space.
    const quoted = `> Before.\n>\n${SMALL.replace(/^/gm, '> ')}\n>\n> After.\n`;
    const space = at(quoted, '| a ', 3);
    const edit = { from: space, to: space + 1, insert: '-' };
    expect(untracked(quoted, edit)).toBe(quoted.slice(0, space) + '-' + quoted.slice(space + 1));
  });

  it('refuses a character that moves a cell side, or a rule corner', () => {
    const text = doc(FRUIT);
    const bar = at(text, '| Apples  |', 10);
    const corner = at(text, '+=========+', 10);
    for (const edit of [
      { from: bar, to: bar + 1, insert: 'x' },
      { from: corner, to: corner + 1, insert: '=' },
    ]) {
      expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_NO_PLUGIN);
    }
  });
});

describe('the read-back of a write in or beside a grid table', () => {
  it('runs whatever fitting is registered: a fitting that writes a misread table is refused', () => {
    const careless: GridFitting = {
      ...gridFitting,
      // The edit as it is, with no fitting and no check of its own.
      fit: (text, grid, edit) => ({
        edits: [edit],
        fitted: [edit],
        outside: [],
        inside: true,
        tables: [{ from: grid.from, text: text.slice(grid.from, grid.to) }],
      }),
    };
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    const was = useGridTables(careless);
    try {
      expect(() => trackedEdits(text, [edit], pandoc())).toThrow(GRID_BREAK);
      expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_BREAK);
    } finally {
      useGridTables(was);
    }
  });

  it('trusts no list of the fitting: each table at the ends of the edits must stand where it was', () => {
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    const asIs = (made: Partial<ReturnType<GridFitting['fit']>>): GridFitting => ({
      ...gridFitting,
      fit: (_text, _grid, each) => ({
        edits: [each],
        fitted: [each],
        outside: [],
        inside: true,
        tables: [],
        ...made,
      }),
    });
    const fittings = [
      // No table named.
      asIs({}),
      // Said to be beside the table, with none named.
      asIs({ fitted: [], outside: [edit], inside: false }),
      // A table named that isn't the one edited.
      asIs({ tables: [{ from: 0, text: 'Before.' }] }),
      // An edit in neither list.
      asIs({ fitted: [] }),
    ];
    for (const fitting of fittings) {
      const was = useGridTables(fitting);
      try {
        expect(() => trackedEdits(text, [edit], pandoc())).toThrow(GRID_BREAK);
        expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_BREAK);
      } finally {
        useGridTables(was);
      }
    }
  });

  it('refuses a fitted edit outside the table', () => {
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    const away = { from: 0, to: 0, insert: 'Z' };
    const far: GridFitting = {
      ...gridFitting,
      fit: (text, grid) => ({
        edits: [away],
        fitted: [away],
        outside: [],
        inside: true,
        tables: [{ from: grid.from, text: text.slice(grid.from, grid.to) }],
      }),
    };
    const was = useGridTables(far);
    try {
      expect(() => trackedEdits(text, [edit], pandoc())).toThrow(GRID_BREAK);
      expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_BREAK);
    } finally {
      useGridTables(was);
    }
  });

  it('refuses a part of a table taken with text outside it where the fitting names no table', () => {
    const text = doc(FRUIT);
    // From the cell of Pears to the end of the paragraph under the table.
    const edit = { from: at(text, 'Pears'), to: at(text, 'After', 5), insert: '' };
    const silent: GridFitting = {
      ...gridFitting,
      across: (text, edit, head, tail) => ({
        ...gridFitting.across(text, edit, head, tail),
        tables: [],
      }),
    };
    const was = useGridTables(silent);
    try {
      expect(() => untrackedEdit(text, edit, { dialect: 'pandoc' })).toThrow(GRID_BREAK);
      expect(() => trackedEdits(text, [edit], pandoc())).toThrow(GRID_BREAK);
    } finally {
      useGridTables(was);
    }
    // The fitting registered by default names it, and the edit is written.
    expect(() => untracked(text, edit)).not.toThrow();
  });

  it('puts the caret a fitting gives in the text', () => {
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    for (const [caret, want] of [
      [99_999, undefined],
      [-4, undefined],
      [Number.NaN, undefined],
      [12, 12],
    ] as const) {
      const was = useGridTables({ ...gridFitting, caret: () => caret });
      try {
        expect(gridCaret(text, edit, text, 'pandoc')).toBe(want);
      } finally {
        useGridTables(was);
      }
    }
  });

  it('is registered by default: an edit in a cell is fitted', () => {
    const text = doc(FRUIT);
    const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
    expect(untracked(text, edit)).toBe(doc(FRUIT.replace('| Apples  |', '| Applesx |')));
  });
});

describe('the read-back against fittings that misbehave (the reviews of #2270)', () => {
  const text = `Before.\n\n${FRUIT}\n\nMiddle.\n\n${SMALL}\n\nAfter.\n`;
  const edit = { from: at(text, 'Apples', 6), to: at(text, 'Apples', 6), insert: 'x' };
  const second = at(text, '| a  |');
  const fit = (t: string, g: Parameters<GridFitting['fit']>[1], e: TextChange) =>
    gridFitting.fit(t, g, e);
  /** The edit fitted as it should be, with `stray` added to it, listed beside. */
  const plus = (stray: TextChange): Partial<GridFitting> => ({
    fit: (t, g, e) => {
      const made = fit(t, g, e);
      return { ...made, edits: [...made.edits, stray], outside: [stray] };
    },
  });
  const refused = (fitting: Partial<GridFitting>, edits: TextChange[] = [edit]) => {
    const was = useGridTables({ ...gridFitting, ...fitting });
    try {
      expect(() => trackedEdits(text, edits, pandoc())).toThrow(GRID_BREAK);
      for (const each of edits) {
        expect(() => untrackedEdit(text, each, { dialect: 'pandoc' })).toThrow(GRID_BREAK);
      }
    } finally {
      useGridTables(was);
    }
  };

  it('refuses an edit listed beside that is not the part of the edit beside a table', () => {
    refused(plus({ from: 0, to: 0, insert: 'Z' }));
    refused(plus({ from: text.length, to: text.length, insert: 'Z' }));
    refused(plus({ from: second + 2, to: second + 3, insert: 'Q' }));
    // The edit as it is, listed beside.
    refused({
      fit: (_t, _g, e) => ({ edits: [e], fitted: [], outside: [e], inside: false, tables: [] }),
    });
    // From a cell to the text under the table: the part beside it dropped, or another in its place.
    const out = { from: at(text, 'Pears'), to: at(text, 'Middle', 3), insert: '' };
    for (const outside of [
      [],
      [{ from: at(text, 'Middle'), to: at(text, 'Middle', 1), insert: '' }],
    ])
      refused(
        {
          across: (t, e, head, tail) => {
            const made = gridFitting.across(t, e, head, tail);
            return { ...made, edits: [...made.fitted, ...outside], outside };
          },
        },
        [out],
      );
    // The fitting registered by default writes it.
    expect(() => untracked(text, out)).not.toThrow();
  });

  it('refuses edits that overlap, or one listed as both fitted and beside, with the words', () => {
    refused({
      fit: (_t, _g, e) => {
        const a = { from: e.from - 3, to: e.from + 2, insert: 'xxxxx' };
        const b = { from: e.from - 1, to: e.from, insert: 'Q' };
        return { edits: [a, b], fitted: [a, b], outside: [], inside: true, tables: [] };
      },
    });
    refused({
      fit: (t, g, e) => {
        const made = fit(t, g, e);
        return { ...made, outside: [...made.fitted] };
      },
    });
  });

  it('refuses a table named elsewhere, an edit in another table, a blank line taken', () => {
    const at2 = at(text, SMALL);
    refused({
      fit: (_t, _g, e) => ({
        edits: [e],
        fitted: [e],
        outside: [],
        inside: true,
        tables: [{ from: at2, text: SMALL }],
      }),
    });
    const other = { from: second + 2, to: second + 3, insert: 'Q' };
    refused({
      fit: () => ({ edits: [other], fitted: [other], outside: [], inside: true, tables: [] }),
    });
    refused({
      fit: (t, g, e) => {
        const made = fit(t, g, e);
        const gap = { from: g.to, to: g.to + 1, insert: '' };
        return { ...made, edits: [...made.edits, gap], fitted: [...made.fitted, gap] };
      },
    });
  });

  it('writes the edits of a fitting in any order', () => {
    const was = useGridTables({
      ...gridFitting,
      fit: (t, g, e) => {
        const made = fit(t, g, e);
        return { ...made, edits: made.edits.toReversed(), fitted: made.fitted.toReversed() };
      },
    });
    try {
      expect(untracked(text, edit)).toBe(text.replace('| Apples  |', '| Applesx |'));
    } finally {
      useGridTables(was);
    }
  });

  it('gives no caret outside the table the edit was in', () => {
    const was = useGridTables({ ...gridFitting, caret: () => second + 3 });
    try {
      expect(gridCaret(text, edit, text, 'pandoc')).toBeUndefined();
    } finally {
      useGridTables(was);
    }
  });
});
