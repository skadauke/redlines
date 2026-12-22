// A grid table of pandoc in a `.qmd` (format §9.7, #1901): an edit in one is fitted to the grid, a
// tracked one is a replacement of the table, and the table is a grid table still in the file, in the
// newest text and in the original text. The judge is the reader of `grid-table.ts`, which follows
// the rules and bars around every cell as pandoc does; pandoc itself reads the cases of
// `apps/desktop/scripts/quarto-check.ts` in CI.

import { describe, expect, it } from 'vitest';
import { suggestReplace } from './agent.ts';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { addComment, deleteThread } from './comments.ts';
import { GRID_MARK, GRID_RULE, GRID_TRACK, gridCaret, gridTableAt } from './grid-table.ts';
import { addHighlight } from './highlights.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { parse } from './parse.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { ada, bo, bodyOf, context, expectEveryOrderAlike, file, reading } from './test-helpers.ts';
import { fineEdits, trackedEdits } from './track.ts';
import type { Person, TextChange } from './types.ts';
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

/** Alignments in the rule under the header, and a wide character, which is two columns. */
const ALIGNED = [
  '+-------+--------+-------+',
  '| Right | Left   | 中    |',
  '+======:+:=======+:=====:+',
  '| 12    | twelve | 十二  |',
  '+-------+--------+-------+',
].join('\n');

const doc = (table: string) => `Before.\n\n${table}\n\nAfter.\n`;
const IDS = ['kmr5', 'd43v', 'ws9s', 'dg8j', 'mps5', 'nf2s', 'mnst', 'gd6d'];
const pandoc = (who: Person = ada, ids = IDS) => context(who, [...ids], { dialect: 'pandoc' });

/** The grid tables of a text, as the reader finds them. */
function tablesOf(text: string): string[] {
  const found: string[] = [];
  for (let at = 0; at <= text.length;) {
    const end = text.indexOf('\n', at);
    const table = text[at] === '+' ? gridTableAt(text, at) : undefined;
    if (table && table.from === at) {
      found.push(text.slice(table.from, table.to));
      at = table.to;
    }
    if (end < 0) break;
    at = Math.max(at, end) + 1;
  }
  return found;
}

const tracked = (text: string, edit: TextChange, who: Person = ada, ids = IDS) =>
  applyChanges(text, trackedEdits(text, [edit], pandoc(who, ids)).changes);
const untracked = (text: string, edit: TextChange, who: Person = ada) =>
  applyChanges(text, untrackedEdit(text, edit, { dialect: 'pandoc', author: who }));
const at = (text: string, needle: string, plus = 0) => {
  const found = text.indexOf(needle);
  if (found < 0) throw new Error(`no ${needle}`);
  return found + plus;
};
const typed = (text: string, needle: string, plus: number, insert: string): TextChange => ({
  from: at(text, needle, plus),
  to: at(text, needle, plus),
  insert,
});

/** Both ways of making the edit: the newest text is `table` in both, and with Track Changes on the
 * original text is the file before, and the table in the file has no marker on a line. */
function expectTable(text: string, edit: TextChange, table: string[]): void {
  const want = table.join('\n');
  const plain = untracked(text, edit);
  expect(tablesOf(plain), 'untracked').toEqual([want]);
  const marked = tracked(text, edit);
  expect(tablesOf(newestView(marked).text), 'tracked, newest').toEqual([want]);
  expect(tablesOf(bodyOf(marked)), 'tracked, the file').toEqual([want]);
  expect(originalView(marked).text.trimEnd(), 'tracked, original').toBe(text.trimEnd());
  expect(parse(marked).marks.map((mark) => mark.kind)).toEqual(['sub']);
  expectEveryOrderAlike('tracked', marked);
}

describe('reading a grid table', () => {
  it('finds the tables of a text, with spans, alignments and wide characters', () => {
    for (const table of [FRUIT, SPANS, ALIGNED]) expect(tablesOf(doc(table))).toEqual([table]);
  });

  it('reads no table whose bars are out of line, or that is not apart from the text', () => {
    const longer = FRUIT.replace('| Apples  |', '| Applesx  |');
    expect(tablesOf(doc(longer))).toEqual([]);
    expect(tablesOf(`Before.\n${FRUIT}\n\nAfter.\n`)).toEqual([]);
    expect(tablesOf(`Before.\n\n${FRUIT}\nAfter.\n`)).toEqual([]);
    expect(tablesOf(doc(FRUIT.replace(/^/gm, '  ')))).toEqual([]);
    // No rule at the end, and two rules with no line between them.
    expect(tablesOf(doc(FRUIT.split('\n').slice(0, 7).join('\n')))).toEqual([]);
    expect(tablesOf(doc(`${FRUIT}\n+---------+---------+`))).toEqual([]);
    // A bar missing over a corner is a cell over two columns: a table.
    const wide = FRUIT.replace('| Pears   | soft    |', '| Pears     soft    |');
    expect(tablesOf(doc(wide))).toEqual([wide]);
    // A marker on a line: the line is longer than the others.
    expect(tablesOf(doc(FRUIT.replace('Pears', 'Pears<!--cmt k3x9-->')))).toEqual([]);
  });
});

describe('an edit in a grid table of a pandoc file', () => {
  const text = doc(FRUIT);

  it('typing takes up the padding of the cell', () => {
    expectTable(text, typed(text, 'Apples', 6, 'x'), [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| Applesx | - red   |',
      '|         | - green |',
      '+---------+---------+',
      '| Pears   | soft    |',
      '+---------+---------+',
    ]);
  });

  it('typing in a full cell makes the column wider on every line', () => {
    expectTable(text, typed(text, 'green', 5, 'ish'), [
      '+---------+------------+',
      '| Fruit   | Notes      |',
      '+=========+============+',
      '| Apples  | - red      |',
      '|         | - greenish |',
      '+---------+------------+',
      '| Pears   | soft       |',
      '+---------+------------+',
    ]);
  });

  it('a space typed onto the padding changes no character, and moves the caret', () => {
    const edit = typed(text, 'Apples', 6, ' ');
    for (const changes of [
      trackedEdits(text, [edit], pandoc()).changes,
      untrackedEdit(text, edit, { dialect: 'pandoc' }),
    ]) {
      expect(changes).toEqual([{ from: edit.from, to: edit.from + 1, insert: ' ' }]);
      expect(applyChanges(text, changes)).toBe(text);
    }
    const caret = gridCaret(text, edit, text, 'pandoc');
    expect(caret).toBe(edit.from + 1);
    // The word after the space is typed after it.
    const next = untracked(text, { from: caret!, to: caret!, insert: 'p' });
    expect(tablesOf(next)).toHaveLength(1);
    expect(next).toContain('| Apples p | - red   |');
  });

  it('Return starts a paragraph in the cell, on a line more for the row', () => {
    expectTable(text, typed(text, 'Apples', 3, '\n\n'), [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| App     | - red   |',
      '|         | - green |',
      '| les     |         |',
      '+---------+---------+',
      '| Pears   | soft    |',
      '+---------+---------+',
    ]);
  });

  it('a line break starts the next line of the cell, and the cells beside it stay', () => {
    expectTable(text, typed(text, 'Pears', 2, '\n'), [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| Apples  | - red   |',
      '|         | - green |',
      '+---------+---------+',
      '| Pe      | soft    |',
      '| ars     |         |',
      '+---------+---------+',
    ]);
    // In a cell with an empty line under the caret's, the text goes onto that line.
    expectTable(text, typed(text, 'Apples', 3, '\n'), [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| App     | - red   |',
      '| les     | - green |',
      '+---------+---------+',
      '| Pears   | soft    |',
      '+---------+---------+',
    ]);
  });

  it('pasted lines are the lines of the cell, in a column made wide enough', () => {
    expectTable(text, typed(text, 'soft', 4, ' and\nsweet, very sweet'), [
      '+---------+-------------------+',
      '| Fruit   | Notes             |',
      '+=========+===================+',
      '| Apples  | - red             |',
      '|         | - green           |',
      '+---------+-------------------+',
      '| Pears   | soft and          |',
      '|         | sweet, very sweet |',
      '+---------+-------------------+',
    ]);
  });

  it('a deletion in a cell is padded out', () => {
    expectTable(text, { from: at(text, 'Pears'), to: at(text, 'Pears', 3), insert: '' }, [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| Apples  | - red   |',
      '|         | - green |',
      '+---------+---------+',
      '| rs      | soft    |',
      '+---------+---------+',
    ]);
  });

  it('a deletion across a rule takes the text of the cells, and leaves the grid', () => {
    const across = { from: at(text, 'Apples', 3), to: at(text, 'Pears', 2) };
    expectTable(text, { ...across, insert: '' }, [
      '+---------+---------+',
      '| Fruit   | Notes   |',
      '+=========+=========+',
      '| App     |         |',
      '|         |         |',
      '+---------+---------+',
      '| ars     | soft    |',
      '+---------+---------+',
    ]);
    // (What is left of the last line starts where its text did: indented, it could read as code.)
    // Text typed over such a selection goes where the first of its text was.
    expectTable(text, { ...across, insert: 'ricots' }, [
      '+-----------+---------+',
      '| Fruit     | Notes   |',
      '+===========+=========+',
      '| Appricots |         |',
      '|           |         |',
      '+-----------+---------+',
      '| ars       | soft    |',
      '+-----------+---------+',
    ]);
  });

  it('whole lines that leave a grid table are deleted as they are', () => {
    const row = { from: at(text, '| Pears'), to: text.indexOf('\n\nAfter') };
    expect(text.slice(row.from, row.to)).toBe('| Pears   | soft    |\n+---------+---------+');
    // The rule above the row is then the last line: the row is gone, with its rule.
    const lines = FRUIT.split('\n').slice(0, 6);
    expect(tablesOf(untracked(text, { ...row, from: row.from - 1, insert: '' }))).toEqual([
      lines.join('\n'),
    ]);
    expectTable(text, { ...row, from: row.from - 1, insert: '' }, lines);
    // The row's line without its rule would leave two rules with nothing between: its text goes.
    const line = { from: row.from, to: row.from + 22, insert: '' };
    expectTable(text, line, [...lines, '|         |         |', '+---------+---------+']);
  });

  it('in a cell that spans rows, a line more passes through the cells beside it', () => {
    const spans = doc(SPANS);
    expectTable(spans, typed(spans, 'mean', 4, '\nvalue'), [
      '+---------------------+----------+',
      '| Property            | Earth    |',
      '+=============+=======+==========+',
      '|             | min   | -89.2 °C |',
      '| Temperature +-------+----------+',
      '| 1961-1990   | mean  | 14 °C    |',
      '|             | value |          |',
      '|             +-------+----------+',
      '|             | max   | 56.7 °C  |',
      '+-------------+-------+----------+',
    ]);
    // A cell over two columns grows at its own bar, and the rules under it with it.
    expectTable(spans, typed(spans, 'Property', 8, ' of the planet'), [
      '+------------------------+----------+',
      '| Property of the planet | Earth    |',
      '+=============+==========+==========+',
      '|             | min      | -89.2 °C |',
      '| Temperature +----------+----------+',
      '| 1961-1990   | mean     | 14 °C    |',
      '|             +----------+----------+',
      '|             | max      | 56.7 °C  |',
      '+-------------+----------+----------+',
    ]);
  });

  it('keeps the colons of an alignment at the ends of their rule, and counts a wide character as two', () => {
    const aligned = doc(ALIGNED);
    expectTable(aligned, typed(aligned, 'twelve', 6, ' or so'), [
      '+-------+--------------+-------+',
      '| Right | Left         | 中    |',
      '+======:+:=============+:=====:+',
      '| 12    | twelve or so | 十二  |',
      '+-------+--------------+-------+',
    ]);
    expectTable(aligned, typed(aligned, '十二', 2, '三四'), [
      '+-------+--------+----------+',
      '| Right | Left   | 中       |',
      '+======:+:=======+:========:+',
      '| 12    | twelve | 十二三四 |',
      '+-------+--------+----------+',
    ]);
  });

  it('the next keys of the same person are typed in their replacement, and another person’s replace it again', () => {
    const one = tracked(text, typed(text, 'Apples', 6, 'x'));
    const two = tracked(one, typed(one, 'Applesx ', 7, 'y'), ada, ['zzzz']);
    expect(parse(two).marks.map((mark) => mark.id)).toEqual(['kmr5']);
    expect(tablesOf(bodyOf(two))).toHaveLength(1);
    expect(bodyOf(two)).toContain('| Applesxy | - red   |');
    expect(originalView(two).text.trimEnd()).toBe(text.trimEnd());
    const three = tracked(two, typed(two, 'Applesxy', 8, 'z'), bo, ['d43v']);
    expect(parse(three).marks.map((mark) => [mark.id, mark.entry.by])).toEqual([
      ['kmr5', 'ada'],
      ['d43v', 'bo'],
    ]);
    expect(tablesOf(bodyOf(three))).toHaveLength(1);
    expect(tablesOf(newestView(three).text)[0]).toContain('| Applesxyz |');
    expectEveryOrderAlike('three keys', three);
    // Rejecting Bo's gives Ada's table back, and rejecting both the first.
    expect(bodyOf(applyChanges(three, rejectAll(three))).trimEnd()).toBe(text.trimEnd());
  });

  it('with Track Changes off, a table in a pending change is not edited', () => {
    const one = tracked(text, typed(text, 'Apples', 6, 'x'));
    expect(() => untracked(one, typed(one, 'Applesx ', 7, 'y'), bo)).toThrow(
      /^Text in this grid table can't be edited with Track Changes off: the table is in Ada Lovelace's replacement/,
    );
  });

  it('several edits at once in one table are fitted one after another', () => {
    // The second widens the first column, which moves the place of the first on the line above.
    const edits = [typed(text, 'Notes', 5, 'X'), typed(text, 'Apples', 6, ' and plums')];
    const lines = [
      '+------------------+---------+',
      '| Fruit            | NotesX  |',
      '+==================+=========+',
      '| Apples and plums | - red   |',
      '|                  | - green |',
      '+------------------+---------+',
      '| Pears            | soft    |',
      '+------------------+---------+',
    ];
    const marked = applyChanges(text, trackedEdits(text, edits, pandoc()).changes);
    expect(tablesOf(newestView(marked).text)).toEqual([lines.join('\n')]);
    expect(tablesOf(bodyOf(marked))).toEqual([lines.join('\n')]);
    expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
    expect(parse(marked).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expectEveryOrderAlike('two edits', marked);
  });

  it('an agent’s change of words in a table is the table’s replacement', () => {
    const cases: [string, string, string][] = [
      ['Apples', 'Oranges', '| Oranges | - red   |'],
      ['| Pears   | soft    |', '| Plums   | sweet   |', '| Plums   | sweet   |'],
      ['- green', '- green and yellow', '|         | - green and yellow |'],
    ];
    for (const [old, to, line] of cases) {
      const marked = applyChanges(text, suggestReplace(text, old, to, pandoc()).changes);
      const tables = tablesOf(newestView(marked).text);
      expect(tables, old).toHaveLength(1);
      expect(tables[0], old).toContain(line);
      expect(tablesOf(bodyOf(marked)), old).toEqual(tables);
      expect(originalView(marked).text.trimEnd(), old).toBe(text.trimEnd());
    }
    // In a `.md` file the lines are a paragraph, and the change is of its words, as before.
    const plain = applyChanges(
      text,
      suggestReplace(text, 'Apples', 'Oranges', context(ada, ['b2b2'])).changes,
    );
    expect(bodyOf(plain)).toContain('<!--sub b2b2 Apples-->Oranges<!--/b2b2-->');
  });

  it('with Track Changes on, accepted, is the edit made with it off, byte for byte, edit after edit', () => {
    // The replacement's closer stands in place of the blank line under the table, so accepting it
    // leaves no line more there.
    let plain = text;
    let marked = text;
    for (const letter of 'abcde') {
      plain = untracked(plain, typed(plain, 'Apples', 6, letter));
      const done = tracked(marked, typed(marked, 'Apples', 6, letter));
      expect(tablesOf(bodyOf(done))).toEqual(tablesOf(newestView(done).text));
      expect(bodyOf(applyChanges(done, rejectAll(done, undefined, 'pandoc'))), letter).toBe(
        bodyOf(marked),
      );
      marked = applyChanges(done, acceptAll(done, undefined, 'pandoc'));
      expect(bodyOf(marked), letter).toBe(bodyOf(plain));
    }
    expect(bodyOf(plain)).toContain('+---------+\n\nAfter.');
  });

  it('a comment on a table with a pending replacement of it nests in the replacement', () => {
    const marked = tracked(text, typed(text, 'Apples', 6, 'x'));
    const view = newestView(marked).text;
    const range = { from: at(marked, 'Pears'), to: at(marked, 'Pears', 5) };
    const done = addComment(marked, range, 'note', pandoc(ada, ['ws9s']));
    const both = applyChanges(marked, done.changes);
    expect(tablesOf(bodyOf(both))).toEqual(tablesOf(view));
    expect(newestView(both).text).toBe(view);
    expect(bodyOf(applyChanges(both, deleteThread(both, done.id)))).toBe(bodyOf(marked));
  });

  it('a deletion with an end inside a line is fitted, though what is left reads as a grid', () => {
    // From the middle of the header's rule to the same column of the next line: the text of the
    // cells it covers goes, and every rule stays.
    const from = at(text, '+=====', 4);
    for (const to of [from + 22, at(text, '| Apples', 4)]) {
      for (const made of [
        untracked(text, { from, to, insert: '' }),
        newestView(tracked(text, { from, to, insert: '' })).text,
      ]) {
        const [table] = tablesOf(made);
        const lines = table?.split('\n') ?? [];
        expect(lines, String(to)).toHaveLength(8);
        expect(lines[2]).toBe('+=========+=========+');
        expect(lines[3]).not.toContain('Apples');
      }
    }
  });

  it('refuses only text typed in a rule, where no cell is', () => {
    for (const make of [tracked, untracked]) {
      expect(() => make(text, typed(text, '+====', 3, 'x'))).toThrow(GRID_RULE);
      expect(() => make(text, typed(text, '=+\n', 2, 'x'))).toThrow(GRID_RULE);
      expect(() =>
        make(text, { from: at(text, '+===='), to: at(text, '=+\n', 2), insert: 'x' }),
      ).toThrow(GRID_RULE);
    }
    expect(() => fineEdits(text, [typed(text, 'Apples', 6, 'x')], pandoc())).toThrow(GRID_TRACK);
  });

  it('text typed at the edge of a line goes into the cell there; Backspace there moves the caret', () => {
    const header = (line: string) => FRUIT.replace('| Fruit   | Notes   |', line).split('\n');
    // After the line's last bar: the end of its last cell.
    expectTable(text, typed(text, '| Notes   |', 11, 'x'), header('| Fruit   | Notesx  |'));
    // In front of its first bar: the start of its first cell.
    expectTable(text, typed(text, '| Fruit', 0, 'x'), header('| xFruit  | Notes   |'));
    // Return after the last bar: the cell's next line.
    const lines = FRUIT.split('\n');
    lines.splice(2, 0, '|         |         |');
    expectTable(text, typed(text, '| Notes   |', 11, '\n'), lines);
    // Backspace right after a bar, at a line's start, and over a rule alone: nothing goes.
    for (const edit of [
      { from: at(text, '| Notes'), to: at(text, '| Notes', 1), insert: '' },
      { from: at(text, '| Fruit') - 1, to: at(text, '| Fruit'), insert: '' },
      { from: at(text, '+===='), to: at(text, '=+\n', 2), insert: '' },
    ]) {
      expect(untracked(text, edit)).toBe(text);
      expect(tracked(text, edit)).toBe(text);
    }
  });

  it('a selection from the text into the table deletes the text and empties the cells it covers', () => {
    const into = { from: at(text, 'fore.'), to: at(text, 'Fruit', 2), insert: '' };
    const emptied = FRUIT.replace('| Fruit   |', '| uit     |');
    expect(untracked(text, into)).toBe(`Be\n\n${emptied}\n\nAfter.\n`);
    const typedOver = untracked(text, { ...into, insert: 'X' });
    expect(typedOver).toBe(`BeX\n\n${emptied}\n\nAfter.\n`);
    // Out of the table into the text under it: typed over, the text goes in the first cell it took.
    const out = { from: at(text, 'Pears'), to: at(text, 'After', 2), insert: 'x' };
    const rest = FRUIT.replace('| Pears   | soft    |', '| x       |         |');
    expect(untracked(text, out)).toBe(`Before.\n\n${rest}\n\nter.\n`);
    for (const [edit, want] of [
      [into, `Be\n\n${emptied}\n\nAfter.`],
      [{ ...into, insert: 'X' }, `BeX\n\n${emptied}\n\nAfter.`],
      [out, `Before.\n\n${rest}\n\nter.`],
    ] as const) {
      // With Track Changes on, one replacement of the text and the table.
      const marked = tracked(text, edit);
      expect(
        newestView(marked)
          .text.replace(/\n{3,}/g, '\n\n')
          .trimEnd(),
      ).toBe(want);
      expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
      expect(tablesOf(bodyOf(marked))).toEqual([want.match(/\+-[^]*\+\n(?=\n)/)![0].trimEnd()]);
      expect(parse(marked).marks.map((mark) => mark.kind)).toEqual(['sub']);
      expectEveryOrderAlike('tracked', marked);
    }
  });

  it('a table selected whole is deleted as any block is', () => {
    const whole = { from: at(text, '+---'), to: text.indexOf('\n\nAfter'), insert: '' };
    expect(tablesOf(untracked(text, whole))).toEqual([]);
    const marked = tracked(text, whole);
    expect(tablesOf(newestView(marked).text)).toEqual([]);
    expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
  });

  it('in a .md file, where the lines are a paragraph, an edit is written as before', () => {
    const edit = typed(text, 'Apples', 6, 'x');
    const marked = applyChanges(text, trackedEdits(text, [edit], context(ada, [...IDS])).changes);
    expect(marked).toContain('| Apples<!--ins kmr5-->x<!--/kmr5-->  | - red   |');
    expect(applyChanges(text, untrackedEdit(text, edit))).toContain('| Applesx  | - red   |');
  });
});

describe('emoji in a grid table', () => {
  it('counts an emoji as two columns, as pandoc does, and a symbol drawn as text as one', () => {
    const pears = (cell: string) => FRUIT.replace('| Pears   |', cell);
    // Typed after Pears: each is two columns, so one space is left before the bar.
    for (const emoji of ['🚀', '✅', '⭐', '🫠']) {
      expectTable(
        doc(FRUIT),
        typed(doc(FRUIT), 'Pears', 5, emoji),
        pears(`| Pears${emoji} |`).split('\n'),
      );
    }
    // A table padded for them is read as one.
    for (const cell of ['| Pears🚀 |', '| 🚀✅⭐  |', '| ✔ ok    |']) {
      expect(tablesOf(doc(pears(cell)))).toEqual([pears(cell)]);
    }
  });
});

describe('a comment or a highlight on a grid table', () => {
  const text = doc(FRUIT);
  const pears = { from: at(text, 'Pears'), to: at(text, 'Pears', 5) };

  it('is anchored on the whole table, its markers on lines of their own, and quotes the words', () => {
    const comment = addComment(text, pears, 'Which pears?', pandoc());
    const highlight = addHighlight(text, pears, pandoc());
    for (const [done, kind] of [
      [comment, 'cmt'],
      [highlight, 'hl'],
    ] as const) {
      const marked = applyChanges(text, done.changes);
      // The opener as any mark's that starts a block, with a blank line after it; the closer in
      // place of the blank line under the table, as after a closing fence.
      expect(bodyOf(marked)).toBe(
        `Before.\n\n<!--${kind} ${done.id}-->\n\n${FRUIT}\n<!--/${done.id}-->\nAfter.`,
      );
      expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
      expect(newestView(marked).text, kind).toBe(text);
      expect(originalView(marked).text, kind).toBe(text);
      // Taken away, the mark leaves the file as it was, byte for byte.
      const gone =
        kind === 'cmt'
          ? applyChanges(marked, deleteThread(marked, done.id))
          : applyChanges(marked, accept(marked, done.id, 'pandoc'));
      expect(bodyOf(gone), kind).toBe(bodyOf(text));
    }
    const marked = applyChanges(text, comment.changes);
    expect(parse(marked).ledger?.comments[0]?.quote).toBe('Pears');
    // A point in a cell, and a range from the text into the table, take the table too.
    for (const range of [
      { from: at(text, 'Pears', 2), to: at(text, 'Pears', 2) },
      { from: at(text, 'fore.'), to: at(text, 'Pears', 5) },
      { from: at(text, 'soft'), to: at(text, 'After', 5) },
      // To the start of the line under the table (⇧↓), and from the blank line above it.
      { from: at(text, 'Apples'), to: at(text, '\n\nAfter', 1) },
      { from: at(text, 'Apples'), to: at(text, '\n\nAfter', 2) },
      { from: at(text, '\n+---', 1), to: at(text, 'Pears', 5) },
    ]) {
      const done = addComment(text, range, 'note', pandoc());
      const marked = applyChanges(text, done.changes);
      expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
      expect(newestView(marked).text).toBe(text);
      expect(bodyOf(applyChanges(marked, deleteThread(marked, done.id)))).toBe(bodyOf(text));
    }
  });

  it('is anchored where the table starts the text or ends it, and refused with no line under it', () => {
    for (const edge of [`${FRUIT}\n\nAfter.\n`, `Before.\n\n${FRUIT}\n`]) {
      const range = { from: at(edge, 'Pears'), to: at(edge, 'Pears', 5) };
      const done = addComment(edge, range, 'note', pandoc());
      const marked = applyChanges(edge, done.changes);
      expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
      expect(newestView(marked).text).toBe(edge);
      expect(bodyOf(applyChanges(marked, deleteThread(marked, done.id)))).toBe(bodyOf(edge));
    }
    const last = `Before.\n\n${FRUIT}`;
    const range = { from: at(last, 'Pears'), to: at(last, 'Pears', 5) };
    expect(() => addComment(last, range, 'note', pandoc())).toThrow(GRID_MARK);
    expect(() => addHighlight(last, range, pandoc())).toThrow(GRID_MARK);
  });

  it('over every range of a table and around it, added then removed, leaves the file as it read', () => {
    // About 6.5 s on CI's runner, past vitest's 5 s: its own timeout, with room for a busy machine.
    // The review's enumeration (#1978): every point, and ranges from every place to every third
    // place after it, over a small table between two paragraphs. A comment and a highlight must
    // each be written (none is refused), leave the table one (the reader of the Quarto check's
    // kind, `trace`), leave every view as it was (micromark's reading of the file and the view
    // alike), and give the file back byte for byte when the thread is deleted or the highlight
    // dismissed.
    const table = [
      '+------+-------+',
      '| Kiwi | a     |',
      '+======+=======+',
      '| Kiwi | b c   |',
      '+------+-------+',
    ].join('\n');
    const small = `Top.\n\n${table}\n\nEnd.\n`;
    const wrong: string[] = [];
    let tried = 0;
    for (let from = 0; from <= small.length; from++) {
      for (let to = from; to <= small.length; to += to === from ? 1 : 3) {
        for (const kind of ['cmt', 'hl'] as const) {
          // A highlight needs some text: its refusal for none is its own, table or not.
          if (kind === 'hl' && small.slice(from, to).trim() === '') continue;
          tried++;
          const range = { from, to };
          const where = `${kind} ${from}-${to}`;
          try {
            const done =
              kind === 'cmt'
                ? addComment(small, range, 'n', pandoc())
                : addHighlight(small, range, pandoc());
            const marked = applyChanges(small, done.changes);
            const gone =
              kind === 'cmt'
                ? applyChanges(marked, deleteThread(marked, done.id))
                : applyChanges(marked, accept(marked, done.id, 'pandoc'));
            if (tablesOf(bodyOf(marked)).join() !== table) wrong.push(`${where}: no table`);
            else if (newestView(marked).text !== small) wrong.push(`${where}: newest view`);
            else if (originalView(marked).text !== small) wrong.push(`${where}: original view`);
            else if (reading(marked).join() !== reading(small).join())
              wrong.push(`${where}: micromark`);
            else if (bodyOf(gone) !== bodyOf(small)) wrong.push(`${where}: removed`);
          } catch (error) {
            wrong.push(`${where}: ${String(error)}`);
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(3000);
    expect(wrong.slice(0, 40), `${wrong.length} wrong`).toEqual([]);
  }, 60_000);

  it('in a .md file, where the lines are a paragraph, is anchored as before', () => {
    const done = addComment(text, pears, 'note', context(ada, [...IDS]));
    expect(applyChanges(text, done.changes)).toContain(
      `| <!--cmt ${done.id}-->Pears<!--/${done.id}-->`,
    );
  });
});

describe('a format change in a grid table', () => {
  const text = doc(FRUIT);
  const pears = { from: at(text, 'Pears'), to: at(text, 'Pears', 5) };
  const bold: FormatOp = { kind: 'inline', format: 'bold', on: true };

  it('fits the delimiters to the grid, and with Track Changes on replaces the table', () => {
    const want = [
      '+-----------+---------+',
      '| Fruit     | Notes   |',
      '+===========+=========+',
      '| Apples    | - red   |',
      '|           | - green |',
      '+-----------+---------+',
      '| **Pears** | soft    |',
      '+-----------+---------+',
    ].join('\n');
    const plain = applyChanges(text, untrackedFormat(text, pears, bold, { dialect: 'pandoc' }));
    expect(tablesOf(plain)).toEqual([want]);
    const marked = applyChanges(text, trackedFormat(text, pears, bold, pandoc()).changes);
    expect(tablesOf(newestView(marked).text)).toEqual([want]);
    expect(tablesOf(bodyOf(marked))).toEqual([want]);
    expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
    expect(parse(marked).marks.map((mark) => mark.kind)).toEqual(['sub']);
  });

  it('from the text beside the table into a cell, is made on both', () => {
    const range = { from: at(text, 'fore.'), to: at(text, 'Fruit', 2) };
    const plain = applyChanges(text, untrackedFormat(text, range, bold, { dialect: 'pandoc' }));
    expect(plain).toContain('Be**fore.**\n\n+');
    const [table] = tablesOf(plain);
    expect(table).toContain('| **Fr**uit |');
    const marked = applyChanges(text, trackedFormat(text, range, bold, pandoc()).changes);
    expect(newestView(marked).text).toBe(plain);
    expect(tablesOf(bodyOf(marked))).toEqual([table]);
    expect(originalView(marked).text).toBe(text);
    expect(bodyOf(applyChanges(marked, acceptAll(marked, undefined, 'pandoc')))).toBe(
      bodyOf(plain),
    );
    // And from a cell into the text after the table.
    const after = { from: at(text, 'soft'), to: at(text, 'After', 3) };
    const out = applyChanges(text, untrackedFormat(text, after, bold, { dialect: 'pandoc' }));
    expect(out).toContain('**Aft**er.');
    expect(tablesOf(out)[0]).toContain('| **soft** |');
  });

  it('takes each line of each cell it covers, and leaves the rest of the line', () => {
    const both = { from: at(text, 'Apples'), to: at(text, 'green', 5) };
    const italic: FormatOp = { kind: 'inline', format: 'italic', on: true };
    const plain = applyChanges(text, untrackedFormat(text, both, italic, { dialect: 'pandoc' }));
    expect(tablesOf(plain)[0]).toContain('| *Apples* | - *red*   |');
    expect(tablesOf(plain)[0]).toContain('|          | - *green* |');
  });

  it('in a .md file is written as before', () => {
    const marked = applyChanges(
      text,
      trackedFormat(text, pears, bold, context(ada, [...IDS])).changes,
    );
    expect(marked).toContain('| <!--fmt kmr5 +bold-->**Pears**<!--/kmr5-->   |');
  });
});

describe('an edit beside a grid table', () => {
  const text = doc(FRUIT);
  const end = text.indexOf('\n\nAfter');
  const start = at(text, '+---');

  it('text typed at the end of the table is a paragraph under it, with no marker on the table', () => {
    for (const insert of ['x', '\n\nx']) {
      const edit = { from: end, to: end, insert };
      expect(untracked(text, edit)).toBe(text.replace('\n\nAfter', '\n\nx\n\nAfter'));
      const marked = tracked(text, edit);
      expect(newestView(marked).text).toContain(`${FRUIT}\n\nx\n\nAfter.`);
      expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
      expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
      expectEveryOrderAlike(`typed ${JSON.stringify(insert)}`, marked);
    }
  });

  it('text typed at the start of the table is a paragraph above it', () => {
    const edit = { from: start, to: start, insert: 'x' };
    expect(untracked(text, edit)).toBe(text.replace('Before.\n\n', 'Before.\n\nx\n\n'));
    const marked = tracked(text, edit);
    expect(newestView(marked).text).toContain(`Before.\n\nx\n\n${FRUIT}`);
    expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
    expectEveryOrderAlike('typed above', marked);
  });

  it('text typed on the empty line next to the table keeps a blank line there', () => {
    const under = { from: end + 1, to: end + 1, insert: 'x' };
    expect(untracked(text, under)).toBe(text.replace('\n\nAfter', '\n\nx\nAfter'));
    const above = { from: start - 1, to: start - 1, insert: 'x' };
    expect(untracked(text, above)).toBe(text.replace('Before.\n\n', 'Before.\nx\n\n'));
    for (const edit of [under, above]) {
      const marked = tracked(text, edit);
      expect(newestView(marked).text.trimEnd()).toBe(untracked(text, edit).trimEnd());
      expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
      expect(originalView(marked).text.trimEnd()).toBe(text.trimEnd());
      expectEveryOrderAlike('typed on the empty line', marked);
    }
  });

  it('the blank line next to the table is not deleted', () => {
    // Backspace at the start of the paragraph under it: nothing goes, and the caret moves.
    const join = { from: end, to: end + 2, insert: '' };
    const same = [{ from: end, to: end + 2, insert: '\n\n' }];
    expect(trackedEdits(text, [join], pandoc()).changes).toEqual(same);
    expect(untrackedEdit(text, join, { dialect: 'pandoc' })).toEqual(same);
    // A selection from the table's end into the paragraph: the text goes, the blank line stays.
    const into = { from: end, to: end + 4, insert: '' };
    expect(untracked(text, into)).toBe(text.replace('After.', 'ter.'));
    const marked = tracked(text, into);
    expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
    expect(newestView(marked).text).toContain(`${FRUIT}\n\nter.`);
    // And above it.
    const above = { from: start - 4, to: start, insert: '' };
    expect(untracked(text, above)).toBe(text.replace('Before.', 'Befor'));
    expect(tablesOf(bodyOf(tracked(text, above)))).toEqual([FRUIT]);
  });

  it('a paragraph next to the table is deleted with no marker on the table’s lines', () => {
    const more = `Before.\n\n${FRUIT}\n\nAfter.\n\nLast.\n`;
    const from = more.indexOf('\n\nAfter');
    for (const body of [more, text]) {
      const marked = tracked(body, { from, to: from + 8, insert: '' });
      expect(tablesOf(bodyOf(marked)), body).toEqual([FRUIT]);
      expect(newestView(marked).text).not.toContain('After.');
      expect(originalView(marked).text.trimEnd()).toBe(body.trimEnd());
    }
    const marked = tracked(text, { from: 0, to: start, insert: '' });
    expect(tablesOf(bodyOf(marked))).toEqual([FRUIT]);
    expect(newestView(marked).text).not.toContain('Before.');
  });
});

describe('the caret after an edit in a grid table', () => {
  const text = doc(FRUIT);
  const caretIn = (edit: TextChange, after: string) => {
    const caret = gridCaret(text, edit, after, 'pandoc');
    return caret === undefined ? undefined : after.slice(0, caret) + '‸' + after.slice(caret);
  };

  it('stands after the typed text, in the file with the table replaced and in the plain one', () => {
    const edit = typed(text, 'green', 5, 'ish');
    for (const after of [tracked(text, edit), untracked(text, edit)]) {
      expect(caretIn(edit, after)).toContain('|         | - greenish‸ |');
    }
  });

  it('stands at the start of the text that Return moved down', () => {
    const edit = typed(text, 'Pears', 2, '\n');
    expect(caretIn(edit, untracked(text, edit))).toContain('| Pe      | soft    |\n| ‸ars     |');
  });

  it('is none where the edit was fitted to no table', () => {
    const edit = typed(text, 'After', 2, 'x');
    expect(caretIn(edit, untracked(text, edit))).toBeUndefined();
    const inTable = typed(text, 'green', 5, 'ish');
    expect(gridCaret(text, inTable, untracked(text, inTable), 'gfm')).toBeUndefined();
  });
});

describe('a grid table in a list item or a quote (#1999)', () => {
  const indented = (table: string, prefix: string) =>
    table
      .split('\n')
      .map((line) => prefix + line)
      .join('\n');
  const PLACES = [
    ['a list item', '  ', `- Fruit:\n\n${indented(FRUIT, '  ')}\n\n- Next.\n`],
    ['a numbered item', '   ', `1. Fruit:\n\n${indented(FRUIT, '   ')}\n\n2. Next.\n`],
    ['a quote', '> ', `> Fruit:\n>\n${indented(FRUIT, '> ')}\n>\n> After.\n`],
    ['a list item in a quote', '>   ', `> - Fruit:\n>\n${indented(FRUIT, '>   ')}\n>\n> - Next.\n`],
  ] as const;
  /** The table at `prefix` in `text`, its lines without the prefix, as the reader finds it. */
  const tableIn = (text: string, prefix: string): string | undefined => {
    const start = text.indexOf(`\n${prefix}+`);
    const found = start < 0 ? undefined : gridTableAt(text, start + 1 + prefix.length);
    if (!found) return undefined;
    return text
      .slice(found.from, found.to)
      .split('\n')
      .map((line, i) => (i === 0 ? line : line.slice(prefix.length)))
      .join('\n');
  };
  /** A text with the white space at the end of its blank lines taken out: in a list item, the
   * closer under a table takes the item's indent, which stays on that blank line when the mark goes
   * (§9.7). */
  const loose = (text: string) => text.replace(/^([ \t>]*?)[ \t]+$/gm, '$1');

  it('in a CRLF file, in each place, is read, fitted, marked and tracked, each line keeping its CRLF', () => {
    // The review of #2039: each loop the reader and the writer added walks the lines, and a CRLF's
    // `\r` once held one in place (the editor froze). Every place, and every shape that ends its
    // container (the tests above), in CRLF.
    for (const [where, prefix, lf] of PLACES) {
      const text = lf.replace(/\n/g, '\r\n');
      const crlfOnly = (file: string, say: string) => {
        expect(/\r(?!\n)|(?<!\r)\n/.test(bodyOf(file)), `${say}: a lone \\r or \\n`).toBe(false);
      };
      expect(tableIn(text, prefix)?.replace(/\r/g, ''), where).toBe(FRUIT);
      // Typed past the padding: the column is made wider on every line, which keeps its CRLF.
      const wide = untracked(text, typed(text, 'Apples', 6, ' and plums'));
      crlfOnly(wide, `${where} typed`);
      const lines = tableIn(wide, prefix)!.split('\r\n');
      expect(new Set(lines.map((line) => line.length)).size, where).toBe(1);
      // A comment on a word, then gone: the file as it was, but for white space on a blank line.
      const word = at(text, 'green');
      const done = addComment(text, { from: word, to: word + 5 }, 'n', pandoc());
      const marked = applyChanges(text, done.changes);
      crlfOnly(marked, `${where} comment`);
      expect(tableIn(marked, prefix)?.replace(/\r/g, ''), where).toBe(FRUIT);
      // (In a list item the empty line under the table keeps the item's indent, §9.7.)
      const gone = applyChanges(marked, deleteThread(marked, done.id));
      expect(loose(gone.replace(/\r/g, '')), where).toBe(loose(lf));
      crlfOnly(gone, `${where} removed`);
      // A tracked letter: rejected, the file as it was; accepted, the table as typed.
      const edited = tracked(text, typed(text, 'Pears', 5, 'x'));
      crlfOnly(edited, `${where} tracked`);
      expect(bodyOf(applyChanges(edited, rejectAll(edited, undefined, 'pandoc'))), where).toBe(
        bodyOf(text),
      );
      const kept = applyChanges(edited, acceptAll(edited, undefined, 'pandoc'));
      crlfOnly(kept, `${where} accepted`);
      expect(tableIn(kept, prefix), where).toContain('| Pearsx');
    }
  }, 30_000);

  it('is read at the container’s prefix, and not where no item is above an indented one', () => {
    for (const [where, prefix, text] of PLACES) expect(tableIn(text, prefix), where).toBe(FRUIT);
    expect(tableIn(doc(indented(FRUIT, '  ')), '  ')).toBeUndefined();
    // Indented past the item's text, it is no table of the item.
    expect(tableIn(`- Fruit:\n\n${indented(FRUIT, '    ')}\n`, '    ')).toBeUndefined();
    // A line of it without the prefix.
    const lazy = `> Fruit:\n>\n${indented(FRUIT, '> ').replace('> | Pears', '| Pears')}\n`;
    expect(tableIn(lazy, '> ')).toBeUndefined();
  });

  it('an edit in it is fitted, and keeps the prefix on every line', () => {
    for (const [where, prefix, text] of PLACES) {
      const wide = untracked(text, typed(text, 'Apples', 6, 'xxxxx'));
      const lines = tableIn(wide, prefix)!.split('\n');
      expect(new Set(lines.map((line) => line.length)).size, where).toBe(1);
      expect(tableIn(wide, prefix), where).toContain('| Applesxxxxx |');
      expect(wide, where).toContain(`\n${prefix}| Applesxxxxx |`);
      const down = untracked(text, typed(text, 'Pears', 2, '\n'));
      expect(tableIn(down, prefix), where).toContain(
        '| Pe      | soft    |\n| ars     |         |',
      );
    }
  });

  it('with Track Changes on is the table’s replacement: accepted, the edit made with it off, edit after edit', () => {
    for (const [where, prefix, text] of PLACES) {
      let plain: string = text;
      let marked: string = text;
      for (const letter of 'abc') {
        plain = untracked(plain, typed(plain, 'Apples', 6, letter));
        const done = tracked(marked, typed(marked, 'Apples', 6, letter));
        const say = `${where} ${letter}`;
        expect(tableIn(bodyOf(done), prefix), say).toBe(tableIn(plain, prefix));
        expect(loose(newestView(done).text), say).toBe(loose(plain));
        expect(originalView(done).text, say).toBe(marked.replace(/\n*<!-- redlines[^]*$/, '\n'));
        expect(bodyOf(applyChanges(done, rejectAll(done, undefined, 'pandoc'))), say).toBe(
          bodyOf(marked),
        );
        expect(reading(done).join(), say).toBe(reading(plain).join());
        marked = applyChanges(done, acceptAll(done, undefined, 'pandoc'));
        // No line more under the table at each decision.
        expect(loose(bodyOf(marked)), say).toBe(loose(bodyOf(plain)));
      }
    }
  });

  it('text typed beside it is a paragraph of the container, a blank line of it between', () => {
    for (const [where, prefix, text] of PLACES) {
      const first = text.indexOf(`${prefix}+-`) + prefix.length;
      const last = text.indexOf(`+\n${prefix.trimEnd()}\n`, text.lastIndexOf('| Pears')) + 1;
      const blank = prefix.trimEnd();
      for (const [what, edit, made] of [
        // At the end of the last rule: a paragraph under the table.
        [
          'at its end',
          { from: last, to: last, insert: 'x' },
          `+\n${blank}\n${prefix}x\n${blank}\n`,
        ],
        // At the start of the first line: a paragraph above it.
        [
          'at its start',
          { from: first, to: first, insert: 'x' },
          `\n${blank}\n${prefix}x\n${blank}\n${prefix}+-`,
        ],
        // On the blank line under it, after the line's prefix: a paragraph there.
        [
          'on the blank line under it',
          { from: last + 1 + blank.length, to: last + 1 + blank.length, insert: 'x' },
          `+\n${blank}\n${prefix}x\n`,
        ],
      ] as const) {
        const say = `${where}, ${what}`;
        const plain = untracked(text, edit);
        expect(plain, say).toContain(made);
        expect(tableIn(plain, prefix), say).toBe(FRUIT);
        const marked = tracked(text, edit);
        expect(tableIn(bodyOf(marked), prefix), say).toBe(FRUIT);
        expect(newestView(marked).text, say).toBe(plain);
        expect(originalView(marked).text, say).toBe(text);
      }
    }
  });

  it('a comment on a word of it is anchored on the whole table, and goes as it came', () => {
    for (const [where, prefix, text] of PLACES) {
      const range = { from: at(text, 'Pears'), to: at(text, 'Pears', 5) };
      const done = addComment(text, range, 'Which pears?', pandoc());
      const marked = applyChanges(text, done.changes);
      const body = bodyOf(marked);
      expect(body, where).toContain(
        `${prefix}<!--cmt ${done.id}-->\n${prefix.trimEnd()}\n${prefix}+-`,
      );
      const needed = prefix.endsWith('> ') ? prefix.slice(0, -1) : prefix;
      expect(body, where).toContain(`+\n${needed}<!--/${done.id}-->\n`);
      expect(tableIn(body, prefix), where).toBe(FRUIT);
      expect(loose(newestView(marked).text), where).toBe(loose(text));
      expect(reading(marked).join(), where).toBe(reading(text).join());
      expect(loose(bodyOf(applyChanges(marked, deleteThread(marked, done.id)))), where).toBe(
        loose(text),
      );
    }
  });

  /** The shapes where the container ends under the table (the reviews of #2039), each in LF and
   * CRLF: the empty line under the table is the end of the quote or of the list. */
  const ENDS = [
    ['two quotes', '> ', (t: string) => `> Top.\n\n${t}\n\n> After.\n`],
    ['a quote, then text', '> ', (t: string) => `> Top.\n>\n${t}\n\nAfter.\n`],
    ['a quote at the end of the file', '> ', (t: string) => `> Top.\n>\n${t}\n`],
    ['a quote in a quote, then text', '> > ', (t: string) => `> > Top.\n> >\n${t}\n\nAfter.\n`],
    ['a list, then text', '  ', (t: string) => `- Top.\n\n${t}\n\nAfter.\n`],
    ['a numbered list, then text', '   ', (t: string) => `1. Top.\n\n${t}\n\nAfter.\n`],
    ['a list, then the next item', '  ', (t: string) => `- Top.\n\n${t}\n\n- Next.\n`],
  ] as const;
  const SMALL = [
    '+------+-----+',
    '| Kiwi | a   |',
    '+======+=====+',
    '| Kiwi | b c |',
    '+------+-----+',
  ];
  const shapes = ENDS.flatMap(([where, prefix, around]) => {
    const lf = around(indented(SMALL.join('\n'), prefix));
    return [
      { where, prefix, text: lf },
      { where: `${where}, CRLF`, prefix, text: lf.replace(/\n/g, '\r\n') },
    ];
  });
  /** Where pandoc's lazy lines would take more into the container while a mark is pending: a line
   * of closers at the first column right under a line of the container, or a line of the container
   * that holds only closers with text of no container right under it. */
  const lazy = (text: string, prefix: string): string | undefined => {
    const lines = text.split(/\r?\n/);
    const marker = prefix.trimEnd();
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!;
      const above = lines[i - 1]!;
      if (/^(?:<!--\/[a-z0-9]+-->)+$/.test(line) && above.startsWith(marker) && above.trim() !== '')
        return `closers under the container: ${above} / ${line}`;
      const closersIn = line.startsWith(marker) && /^[ >]*(?:<!--\/[a-z0-9]+-->)+$/.test(line);
      const next = lines[i + 1] ?? '';
      if (closersIn && marker !== '' && next.trim() !== '' && !next.startsWith(marker))
        if (!/^ *(?:[-+*]|\d{1,9}[.)]) /.test(next)) return `text under the closers: ${next}`;
      if (closersIn && marker === '' && /^ /.test(line) && next.trim() !== '' && !/^ /.test(next))
        if (!/^(?:[-+*]|\d{1,9}[.)]) /.test(next)) return `text under the closers: ${next}`;
    }
    return undefined;
  };
  /** The file, or the file with one blank line of the container more under the table, or with the
   * empty line under it given the item's indent: what a mark there may leave when it goes (§9.7). */
  const asItWas = (after: string, before: string, prefix: string): boolean => {
    if (after === before) return true;
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    const end = gridTableAt(before, before.indexOf(`\n${prefix}+`) + 1 + prefix.length)!.to;
    const needed = prefix.endsWith('> ') ? prefix.slice(0, -1) : prefix;
    const under = end + eol.length;
    // Where the container goes on, the closer stood on the empty line, which keeps the indent.
    if (after === before.slice(0, under) + needed + before.slice(under)) return true;
    return after === before.slice(0, end) + eol + needed + before.slice(end);
  };

  it('where the container ends under it, a mark added then removed gives the file back, and nothing is lazy', () => {
    // A closer there stands on a line of the container of its own, above the empty line, which
    // stays: so no `>` joins two quotes, and no line is taken into the container by pandoc's lazy
    // lines while the mark is pending. Removed, it leaves the file, or a blank line of the
    // container more under the table, which reads the same.
    for (const { where, prefix, text: small } of shapes) {
      const table = SMALL.join(small.includes('\r\n') ? '\r\n' : '\n');
      expect(tableIn(small, prefix)?.replace(/\r/g, ''), where).toBe(SMALL.join('\n'));
      const wrong: string[] = [];
      for (let from = 0; from <= small.length; from++) {
        for (let to = from; to <= small.length; to += to === from ? 1 : 3) {
          for (const kind of ['cmt', 'hl'] as const) {
            // A highlight needs some text: a quote's `>`, a list's marker and white space are none.
            if (kind === 'hl' && /^[\s>]*[-+*\d.)]*\s*$/.test(small.slice(from, to))) continue;
            // An end between a CRLF's two characters: no editor puts one there.
            if ([from, to].some((at) => small[at - 1] === '\r')) continue;
            // Only the white space after a table that ends the file: refused at the top level too
            // (its mark would stand right under the table), which is #1978's, not the container's.
            if (small.slice(from).trim() === '' && /\+\r?\n$/.test(small)) continue;
            const name = `${where} ${kind} ${from}-${to}`;
            try {
              const done =
                kind === 'cmt'
                  ? addComment(small, { from, to }, 'n', pandoc())
                  : addHighlight(small, { from, to }, pandoc());
              const marked = applyChanges(small, done.changes);
              const gone =
                kind === 'cmt'
                  ? applyChanges(marked, deleteThread(marked, done.id))
                  : applyChanges(marked, accept(marked, done.id, 'pandoc'));
              const hazard = lazy(bodyOf(marked), prefix);
              if (tableIn(bodyOf(marked), prefix)?.replace(/\r/g, '') !== table.replace(/\r/g, ''))
                wrong.push(`${name}: no table`);
              else if (hazard) wrong.push(`${name}: lazy, ${hazard}`);
              else if (!asItWas(newestView(marked).text, small, prefix))
                wrong.push(`${name}: newest`);
              else if (!asItWas(bodyOf(gone), bodyOf(small), prefix))
                wrong.push(`${name}: removed`);
            } catch (error) {
              wrong.push(`${name}: ${String(error)}`);
            }
          }
        }
      }
      expect(wrong.slice(0, 30), `${where}: ${wrong.length} wrong`).toEqual([]);
    }
  }, 240_000);

  it('where the container ends under it, a tracked edit is rejected byte for byte, and accepting adds at most one blank line', () => {
    // A quote with an empty line above the table, and a quote in a quote: no unit holds the
    // replacement, and the editor asks to make the edit untracked (§9.7).
    const asks = ['two quotes', 'a quote in a quote, then text'];
    for (const { where, prefix, text } of shapes) {
      if (asks.some((shape) => where.startsWith(shape))) {
        const once = () => tracked(text, typed(text, 'Kiwi | a', 4, 'a'));
        expect(once, where).toThrow(GRID_TRACK);
        continue;
      }
      let marked = text;
      const lengths: number[] = [];
      for (const letter of 'abc') {
        const done = tracked(marked, typed(marked, 'Kiwi', 4 + 'abc'.indexOf(letter), letter));
        const say = `${where} ${letter}`;
        expect(bodyOf(applyChanges(done, rejectAll(done, undefined, 'pandoc'))), say).toBe(
          bodyOf(marked),
        );
        expect(lazy(bodyOf(done), prefix), say).toBeUndefined();
        marked = applyChanges(done, acceptAll(done, undefined, 'pandoc'));
        expect(tableIn(marked, prefix)?.replace(/\r/g, ''), say).toContain(
          `| Kiwi${'abc'.slice(0, 'abc'.indexOf(letter) + 1)}`,
        );
        lengths.push(bodyOf(marked).split('\n').length);
      }
      // The line count is the file's, or one more, and the same after every accept.
      expect(lengths[0]! - text.split('\n').length, where).toBeLessThanOrEqual(1);
      expect(new Set(lengths).size, where).toBe(1);
    }
  }, 120_000);

  it('over every range of a small one and around it, a comment added then removed leaves the file as it read', () => {
    // The enumeration of #1978 in each container.
    const table = [
      '+------+-----+',
      '| Kiwi | a   |',
      '+======+=====+',
      '| Kiwi | b c |',
      '+------+-----+',
    ];
    for (const [where, prefix, around] of [
      ['a list item', '  ', (t: string) => `- Top.\n\n${t}\n\n- End.\n`],
      ['a quote', '> ', (t: string) => `> Top.\n>\n${t}\n>\n> End.\n`],
    ] as const) {
      const small = around(indented(table.join('\n'), prefix));
      const wrong: string[] = [];
      for (let from = 0; from <= small.length; from++) {
        for (let to = from; to <= small.length; to += to === from ? 1 : 3) {
          const name = `${where} ${from}-${to}`;
          try {
            const done = addComment(small, { from, to }, 'n', pandoc());
            const marked = applyChanges(small, done.changes);
            const gone = applyChanges(marked, deleteThread(marked, done.id));
            if (tableIn(bodyOf(marked), prefix) !== table.join('\n'))
              wrong.push(`${name}: no table`);
            else if (loose(newestView(marked).text) !== loose(small)) wrong.push(`${name}: newest`);
            else if (reading(marked).join() !== reading(small).join())
              wrong.push(`${name}: micromark`);
            else if (loose(bodyOf(gone)) !== loose(small)) wrong.push(`${name}: removed`);
          } catch (error) {
            wrong.push(`${name}: ${String(error)}`);
          }
        }
      }
      expect(wrong.slice(0, 30), `${where}: ${wrong.length} wrong`).toEqual([]);
    }
  }, 60_000);
});

describe('random edits in and beside grid tables', () => {
  it('leave every table a grid table in the file and in both views', () => {
    const total = fuzzCount(300);
    const bad: string[] = [];
    let fitted = 0;
    let refused = 0;
    for (let seed = 1; seed <= total; seed++) {
      const r = seeded(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
      const ids = Array.from(
        { length: 60 },
        (_, i) => 'bcdfghjkmn'[i % 10]! + String(100 + seed * 7 + i).slice(-3),
      );
      const eol = r() < 0.2 ? '\r\n' : '\n';
      const lf = (s: string) => s.replace(/\n/g, eol);
      const tables =
        r() < 0.3
          ? [pick([FRUIT, SPANS, ALIGNED]), pick([FRUIT, SPANS])]
          : [pick([FRUIT, SPANS, ALIGNED])];
      let text = lf(
        file(
          ['Before one.', ...tables.flatMap((t) => [t, 'Words between.']), 'Last.'].join('\n\n'),
        ),
      );
      const steps = 1 + Math.floor(r() * 5);
      const history: string[] = [];
      for (let step = 0; step < steps && bad.length < 5; step++) {
        const body = bodyOf(text);
        // In or near a table of the file.
        const starts = [...body.matchAll(/^\+[-:+]+\+\r?$/gm)].map((m) => m.index);
        const table = starts
          .map((s) => gridTableAt(body, s))
          .find((t, i, all) => t && r() < 1 / (all.length - i));
        const zone = table
          ? { from: Math.max(0, table.from - 14), to: Math.min(body.length, table.to + 14) }
          : { from: 0, to: body.length };
        const from = zone.from + Math.floor(r() * (zone.to - zone.from + 1));
        const kind = r();
        const edit: TextChange =
          kind < 0.45
            ? {
                from,
                to: from,
                insert: lf(
                  pick(['x', ' ', 'ab c', '\n', '\n\n', '|', '+', '-', 'x\ny z', '漢', '  ', '\t']),
                ),
              }
            : kind < 0.75
              ? { from, to: Math.min(body.length, from + 1 + Math.floor(r() * 6)), insert: '' }
              : kind < 0.9
                ? { from, to: Math.min(body.length, from + 1 + Math.floor(r() * 70)), insert: '' }
                : {
                    from,
                    to: Math.min(body.length, from + 1 + Math.floor(r() * 30)),
                    insert: pick(['Z', 'new text', lf('a\nb')]),
                  };
        // Not through the middle of a marker (the editor takes one whole, or none of it) or of a line
        // break of two characters.
        const inMarker = (at: number) =>
          [...body.matchAll(/<!--[^]*?-->/g)].some(
            (m) => m.index < at && at < m.index + m[0].length,
          );
        if (inMarker(edit.from) || inMarker(edit.to)) continue;
        if (body[edit.from - 1] === '\r' || body[edit.to - 1] === '\r') continue;
        const who = r() < 0.6 ? ada : bo;
        const tracking = r() < 0.7;
        const before = tablesOf(body);
        const covered = before.filter((t) => {
          const s = body.indexOf(t);
          return edit.from <= s && s + t.length <= edit.to;
        }).length;
        const label = `seed ${seed} step ${step} ${tracking ? 'tracked' : 'untracked'} ${who.handle} ${JSON.stringify(edit)}`;
        let after: string;
        try {
          after = applyChanges(
            text,
            tracking
              ? trackedEdits(text, [edit], context(who, ids.splice(0, 8), { dialect: 'pandoc' }))
                  .changes
              : untrackedEdit(text, edit, {
                  dialect: 'pandoc',
                  author: who,
                  random: context(who, ids.splice(0, 8)).random!,
                }),
          );
        } catch (error) {
          if (error instanceof EditError) {
            refused++;
            continue;
          }
          bad.push(`${label}: threw ${String(error)}\n${history.join('\n')}\n${body}`);
          break;
        }
        history.push(label);
        const now = tablesOf(bodyOf(after));
        const problems: string[] = [];
        if (now.length < before.length - covered)
          problems.push(`TABLES ${before.length} -> ${now.length}`);
        const newest = tablesOf(newestView(after).text);
        const original = tablesOf(originalView(after).text);
        // Every table of the newest text stands in the file, with no marker on a line of it.
        for (const each of newest)
          if (!now.includes(each)) problems.push('NEWEST TABLE NOT IN FILE');
        if (newest.length < before.length - covered) problems.push(`NEWEST ${newest.length}`);
        if (tracking) {
          const norm = (s: string) => s.replace(/(?:\r?\n){3,}/g, eol + eol).replace(/\s+$/, '');
          if (norm(originalView(after).text) !== norm(originalView(text).text))
            problems.push('ORIGINAL CHANGED');
        }
        if (original.length < tablesOf(originalView(text).text).length - (tracking ? 0 : covered))
          problems.push('ORIGINAL TABLES');
        if (parse(after).marks.length <= 4) {
          try {
            expectEveryOrderAlike(label, after);
          } catch (error) {
            problems.push(`ORDERS ${String(error).slice(0, 200)}`);
          }
        }
        if (problems.length > 0) {
          bad.push(
            `${label}: ${problems.join(', ')}\n--- before\n${body}\n--- after\n${bodyOf(after)}`,
          );
          break;
        }
        if (table) fitted++;
        text = after;
      }
    }
    expect(bad.slice(0, 3).join('\n\n')).toBe('');
    // The draws reach the tables: most edits are in or beside one, and most are written.
    expect(fitted).toBeGreaterThan(total);
    expect(refused).toBeLessThan(fitted);
  }, 120_000);
});
