import { describe, expect, it } from 'vitest';
import { suggestReplace } from './agent.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { readTables } from './table.ts';
import { tableEdit } from './table-ops.ts';
import {
  ada,
  blockLeaves,
  bodyOf,
  bo,
  context,
  exactly,
  expectEveryOrderAlike,
  expectInOrder,
  expectNoDecisionRefused,
  file,
} from './test-helpers.ts';
import { fineEdit, trackedEdit, trackedEdits } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { newestView, originalView } from './views.ts';
import type { TextChange } from './types.ts';

const ONE_LINE = 'In a table, write a pipe as \\| and a line break as <br>.';

const FRUIT = '| Fruit  | Count |\n| ------ | ----- |\n| Apples | 3     |\n| Pears  | 5     |';

const track = (text: string, edit: TextChange, ids: string[] = ['k3x9']): string =>
  applyChanges(text, trackedEdit(text, edit, context(ada, ids)));
const plain = (text: string, edit: TextChange): string =>
  applyChanges(text, untrackedEdit(text, edit));
const rowsOf = (text: string) => blockLeaves(text).find((leaf) => leaf.kind === 'table')?.rows;
const at = (text: string, find: string, offset = 0) => text.indexOf(find) + offset;
const type = (from: number, insert: string): TextChange => ({ from, to: from, insert });
const remove = (from: number, to: number): TextChange => ({ from, to, insert: '' });
const replace = (from: number, to: number, insert: string): TextChange => ({ from, to, insert });

describe('typing, deleting and replacing in a cell of a table (format §3.7)', () => {
  const text = file(FRUIT);
  const cases: [string, TextChange, string[][]][] = [
    [
      'typing in the middle of the first cell',
      type(at(text, 'Apples', 3), 'x'),
      [['Appxles', '3']],
    ],
    ['typing at the start of a cell', type(at(text, 'Apples'), 'x'), [['xApples', '3']]],
    ['typing at the end of the last cell', type(at(text, '3') + 1, '4'), [['Apples', '34']]],
    ['typing in the header', type(at(text, 'Count', 2), 'x'), []],
    ['deleting a letter', remove(at(text, 'Apples', 1), at(text, 'Apples', 2)), [['Aples', '3']]],
    ['deleting a whole cell text', remove(at(text, '3'), at(text, '3') + 1), [['Apples', '']]],
    [
      'replacing a word',
      replace(at(text, 'Apples'), at(text, 'Apples', 6), 'Plums'),
      [['Plums', '3']],
    ],
    ['typing in a padding space', type(at(text, '3', 1), 'x'), [['Apples', '3x']]],
  ];
  for (const [name, edit, expected] of cases) {
    it(`${name} reads the same in every decision order, and rejecting gives the bytes back`, () => {
      const after = track(text, edit);
      expectInOrder(name, [], after);
      expectEveryOrderAlike(name, after);
      expect(originalView(after).text).toBe(originalView(text).text);
      expect(rowsOf(originalView(after).text)).toEqual(rowsOf(text));
      const newest = rowsOf(newestView(after).text);
      expect(newest).toBeDefined();
      if (expected[0]) expect(newest?.[1]).toEqual(expected[0]);
      // Every row keeps its cells.
      expect(newest?.map((row) => row.length)).toEqual([2, 2, 2]);
      if (name.includes('header')) expect(newest?.[0]).toEqual(['Fruit', 'Coxunt']);
    });
  }

  it('does the same with the edit plain, as bytes', () => {
    const after = plain(text, type(at(text, 'Apples', 3), 'x'));
    expect(bodyOf(after)).toBe(FRUIT.replace('Apples', 'Appxles'));
    expect(rowsOf(after)?.[1]).toEqual(['Appxles', '3']);
  });

  it('reads the same next to another person’s marks in a cell, and in an empty cell', () => {
    const body = '| a | b |\n| - | - |\n| <!--ins b4rt-->cd<!--/b4rt--> |  |';
    const marked = file(body, { b4rt: 'bo' });
    for (const [name, edit] of [
      ['before it', type(at(marked, 'cd'), 'x')],
      ['inside it', type(at(marked, 'cd', 1), 'x')],
      ['after it', type(at(marked, '<!--/b4rt-->', 12), 'x')],
      ['in the empty cell', type(at(marked, '|  |', 2), 'x')],
    ] as const) {
      const after = track(marked, edit);
      expectInOrder(name, [], after);
      expectEveryOrderAlike(name, after);
      expect(rowsOf(newestView(after).text)?.map((row) => row.length)).toEqual([2, 2]);
    }
    expect(bo.handle).toBe('bo');
  });

  it('writes a typed escaped pipe as one insertion, and deletes one as the text it is', () => {
    const piped = file('| a | b |\n| - | - |\n| x \\| y | z |');
    const typed = track(piped, type(at(piped, 'x'), '\\|'));
    expect(bodyOf(typed)).toContain('<!--ins k3x9-->\\|<!--/k3x9-->x \\| y');
    expectEveryOrderAlike('typed', typed);
    expect(rowsOf(newestView(typed).text)?.[1]).toEqual(['|x | y', 'z']);
    const from = at(piped, '\\|');
    const deleted = track(piped, remove(from, from + 2));
    expectInOrder('deleted', [], deleted);
    expectEveryOrderAlike('deleted', deleted);
    expect(rowsOf(newestView(deleted).text)?.[1]).toEqual(['x y', 'z']);
    expect(rowsOf(originalView(deleted).text)?.[1]).toEqual(['x | y', 'z']);
  });

  it('works in a table of a CRLF file', () => {
    const crlf = file(FRUIT.replaceAll('\n', '\r\n')).replaceAll('\r\r', '\r');
    const after = track(crlf, type(at(crlf, 'Apples', 3), 'x'));
    expect(bodyOf(after).replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    expect(originalView(after).text).toBe(originalView(crlf).text);
    expectEveryOrderAlike('crlf', after);
  });

  it('does not refuse a row whose cells are all dashes, which is no delimiter row', () => {
    const dashes = file('| a | b |\n| - | - |\n| - | - |');
    const edit = type(dashes.lastIndexOf('- | -') + 4, 'x');
    const after = track(dashes, edit);
    expectEveryOrderAlike('dashes', after);
    expect(rowsOf(newestView(after).text)?.[1]).toEqual(['-', 'x-']);
    // The delimiter row itself takes no change.
    expect(() => track(dashes, type(at(dashes, '- | -', 1), '-'))).toThrow(
      "Changes on a line made only of formatting symbols can't be tracked.",
    );
  });
});

describe('a cell is one line (rule 1)', () => {
  const text = file(FRUIT);
  const cell = at(text, 'Apples', 3);

  it('writes a typed pipe as \\| and a typed line break as <br>, tracked and plain (#1601)', () => {
    // As the old refusal asked the person to write them: the cell keeps its line and its pipes.
    for (const [insert, written] of [
      ['|', '\\|'],
      ['x|y', 'x\\|y'],
      ['\n', '<br>'],
      ['a\nb', 'a<br>b'],
      ['\r\n', '<br>'],
      ['a\\|b', 'a\\|b'],
      ['a\\\\|b', 'a\\\\\\|b'],
    ] as const) {
      const tracked = track(text, type(cell, insert));
      expect(bodyOf(tracked), insert).toContain(`| App<!--ins k3x9-->${written}<!--/k3x9-->les |`);
      expectEveryOrderAlike(insert, tracked, exactly);
      expect(rowsOf(newestView(tracked).text), insert).toEqual(
        rowsOf(newestView(plain(text, type(cell, insert))).text),
      );
      expect(bodyOf(plain(text, type(cell, insert))), insert).toContain(`| App${written}les |`);
      expect(
        rowsOf(newestView(tracked).text)?.map((row) => row.length),
        insert,
      ).toEqual([2, 2, 2]);
    }
    // A replacement of text in one cell, in the header too, and after a backslash that escapes it.
    const header = at(text, 'Fruit', 2);
    expect(bodyOf(plain(text, replace(header, header + 1, 'a|b')))).toContain('| Fra\\|bit  |');
    expect(bodyOf(plain(text, replace(cell, cell + 1, '|')))).toContain('| App\\|es |');
    const escaped = file(FRUIT.replace('Apples', 'App\\les'));
    const slash = at(escaped, 'App\\', 4);
    expect(bodyOf(plain(escaped, type(slash, '|')))).toContain('| App\\|les |');
  });

  it('writes a typed pipe as the editor sends it, beside a lone backtick that it would pair (#1791 review)', () => {
    // A code span typed after `d` pairs with the backtick before `e`. The pipe in it is escaped
    // before a form is chosen, so the raw pipe and the editor's `\\|` are written alike (a
    // replacement of the table), and read as the newest view. The fine writer alone refuses it, as
    // it did before the pipe was escaped for it: its fine form would read otherwise.
    const table = file('| h0 | h1 |\n| --- | --- |\n| bb | bb |\n| d`e |  |');
    const after = at(table, 'd`e', 1);
    const ctx = () => context(ada, ['k3x9', 'w8nn']);
    const raw = applyChanges(table, trackedEdit(table, type(after, '`|`'), ctx()));
    const sent = applyChanges(table, trackedEdit(table, type(after, '`\\|`'), ctx()));
    expect(raw).toBe(sent);
    expectEveryOrderRead('tracked', raw);
    expect(() => fineEdit(table, type(after, '`|`'), ctx())).toThrow(EditError);
  });

  it('never writes a pipe in backticks beside a lone backtick of a table without outer pipes wrong (#1791 review)', () => {
    // The backticks of the typed code span pair with a backtick of the cell otherwise in the file
    // than in its newest view, away from the edit's boundary: `` `c` `` and `` `\|` `` side by side
    // read as two spans in the file and as one in the newest view. The tracked writer replaces the
    // table; the fine writer refuses, as before the pipe was escaped for it.
    const bare = (rows: string) => `before\n\nh0 | h1\n--- | ---\n${rows}\n\nafter\n`;
    const bos = (text: string) => {
      const table = readTables(text, parse(text))[0]?.from ?? 0;
      return applyChanges(
        text,
        tableEdit(text, { kind: 'insertRows', table, after: 1, count: 1 }, context(bo, ['b3bb']))
          .changes,
      );
    };
    const cases: [string, string, (text: string) => number][] = [
      ['after a letter in front of a lone backtick', bare('d`e\nbb\nbb'), (t) => at(t, 'd`e', 1)],
      ['the same in a two-row table', bare('d`e\nbb'), (t) => at(t, 'd`e', 1)],
      ['at the end of a one-cell code span', bare('`c`\nbb'), (t) => at(t, '`c`', 3)],
      [
        'at the end of a last row of one code span',
        bare('bb | h\\|i\n`c`'),
        (t) => at(t, '`c`', 3),
      ],
      ["beside Bo's pending row", bos(file(bare('x y\nd`e\nx y'))), (t) => at(t, 'd`e', 1)],
    ];
    for (const [name, body, where] of cases) {
      const text = body.includes('<!-- redlines') ? body : file(body);
      const edit = type(where(text), '`|`');
      const after = applyChanges(text, trackedEdit(text, edit, context(ada, ['w8nn', 'p3qz'])));
      expectEveryOrderRead(`${name}: tracked`, after);
      expect(() => fineEdit(text, edit, context(ada, ['w8nn', 'p3qz'])), name).toThrow(EditError);
    }
  });

  it('refuses a replacement that takes a pipe or a line break away', () => {
    const pipe = at(text, '| Apples');
    for (const edit of [
      remove(pipe, pipe + 1),
      remove(at(text, '\n| Apples') - 1, at(text, '\n| Apples') + 2),
      remove(at(text, '3     |', 6), at(text, '3     |', 7)),
      replace(at(text, 'Apples'), at(text, 'Pears', 5), 'x'),
    ]) {
      expect(() => trackedEdit(text, edit, context(ada, ['k3x9'])), JSON.stringify(edit)).toThrow(
        ONE_LINE,
      );
      expect(() => untrackedEdit(text, edit), JSON.stringify(edit)).toThrow(ONE_LINE);
    }
  });

  it('refuses a typed backslash that would escape the pipe after it', () => {
    const edit = type(at(text, '| 3') + 0, '\\');
    expect(() => untrackedEdit(text, edit)).toThrow(ONE_LINE);
  });

  it('takes an edit over text that has no pipe near it, and a table that is gone as a block', () => {
    const doc = file(`Words here.\n\n${FRUIT}\n\nAfter.`);
    expect(bodyOf(track(doc, type(at(doc, 'Words', 5), 'x')))).toContain('Words<!--ins k3x9-->');
    expect(bodyOf(plain(doc, remove(at(doc, 'Words'), at(doc, 'Words', 5))))).not.toContain(
      'Words',
    );
    // A replacement over all of the table is a substitution of the whole table (§3.7).
    const whole = at(doc, FRUIT);
    const replaced = plain(doc, replace(whole, whole + FRUIT.length, '| z |\n| - |\n| y |'));
    expect(bodyOf(replaced)).toContain('| z |\n| - |\n| y |\n\nAfter.');
    expect(plain(doc, remove(whole, whole + FRUIT.length))).not.toContain('Fruit');
  });

  it('refuses an agent’s edit that adds a cell by adding a pipe, and takes one that changes a cell', () => {
    const ctx = context(ada, ['k3x9', 'w8nn']);
    expect(() => suggestReplace(text, '| Apples | 3 |', '| Apples | 3 | 4 |', ctx)).toThrow(
      EditError,
    );
    expect(() => suggestReplace(text, 'Apples | 3', 'Apples | 3 | 4', ctx)).toThrow(ONE_LINE);
    const done = suggestReplace(text, 'Apples', 'Plums', ctx);
    const after = applyChanges(text, done.changes);
    expectEveryOrderAlike('agent', after);
    expect(rowsOf(newestView(after).text)?.[1]).toEqual(['Plums', '3']);
  });
});

describe('a marker at the start of a row without a leading pipe (rule 7)', () => {
  const body = '| a | b |\n| - | - |\nc | d |\ne | f';
  const text = file(body);
  const start = at(text, 'c | d');

  const cases: [string, TextChange][] = [
    ['typing', type(start, 'x')],
    ['deleting', remove(start, start + 1)],
    ['replacing', replace(start, start + 1, 'x')],
  ];
  for (const [name, edit] of cases) {
    it(`gives the row a plain leading pipe when ${name} at its start, in both views`, () => {
      const after = track(text, edit);
      expectInOrder(name, [], after);
      expect(bodyOf(after)).toContain('\n| <!--');
      expect(bodyOf(after)).toContain(' | d |\ne | f');
      expectEveryOrderAlike(name, after);
      // Nothing else reads differently: the row's cells are the same, and the other row is bare.
      const original = rowsOf(originalView(after).text);
      expect(original).toEqual([
        ['a', 'b'],
        ['c', 'd'],
        ['e', 'f'],
      ]);
      expect(originalView(after).text).toBe('| a | b |\n| - | - |\n| c | d |\ne | f\n');
      expect(parse(after).warnings).toEqual([]);
    });
  }

  describe('a row with no pipe at all, right under the delimiter row', () => {
    for (const [layout, rows] of [
      ['with a row after it', '| a | b |\n| - | - |\ncc\n| d | e |'],
      ['as the last row', '| a | b |\n| - | - |\ncc'],
      ['among pipe-less rows', '| a | b |\n| - | - |\ncc\nff\ngg'],
    ] as const) {
      const bare = file(rows);
      const first = at(bare, 'cc');
      const keys: [string, TextChange][] = [
        ['typing', type(first, 'x')],
        ['deleting', remove(first, first + 1)],
        ['replacing', replace(first, first + 1, 'x')],
      ];
      for (const [name, edit] of keys) {
        it(`${name} at its start works, ${layout}, in every order of decisions`, () => {
          const after = track(bare, edit);
          expectInOrder(name, [], after);
          expectEveryOrderAlike(name, after);
          expect(bodyOf(after)).toContain('\n| <!--');
          expect(originalView(after).text).toBe(`${rows.replace('cc', '| cc')}\n`);
          expect(parse(after).warnings).toEqual([]);
        }, 60_000);
      }
    }

    it('writes a pipe for a pipe-less row and works in a CRLF file', () => {
      const crlf = file('| a | b |\r\n| - | - |\r\ncc');
      const after = track(crlf, type(at(crlf, 'cc'), 'x'));
      expect(after).toContain('\r\n| <!--ins k3x9-->x');
      expectEveryOrderAlike('crlf', after);
    });

    it('leaves a line that no table holds alone', () => {
      const prose = file('Some words\nmore words\n\n| a | b |\n| - | - |');
      expect(bodyOf(track(prose, type(at(prose, 'more'), 'x')))).not.toContain('| <!--');
    });
  });

  it('leaves a row alone when the edit is elsewhere in it, plain, or on a row with a pipe', () => {
    expect(bodyOf(track(text, type(start + 4, 'x')))).toContain('\nc | <!--ins');
    expect(plain(text, type(start, 'x'))).toContain('\nxc | d |');
    expect(bodyOf(track(text, type(at(text, '| a') + 2, 'x')))).toBe(
      body.replace('| a', '| <!--ins k3x9-->x<!--/k3x9-->a'),
    );
  });

  it('writes a pipe for each row at the start of which two edits are made at once', () => {
    const second = at(text, 'e | f');
    const { changes } = trackedEdits(
      text,
      [type(start, 'x'), remove(second, second + 1)],
      context(ada, ['k3x9', 'w8nn']),
    );
    const after = applyChanges(text, changes);
    expectInOrder('both rows', [], after);
    expect(bodyOf(after)).toMatch(
      /\n\| <!--ins k3x9-->x<!--\/k3x9-->c \| d \|\n\| <!--del w8nn e--> \| f/,
    );
    expectEveryOrderAlike('both rows', after);
    expect(originalView(after).text).toBe('| a | b |\n| - | - |\n| c | d |\n| e | f\n');
  });

  it('works in a CRLF file', () => {
    const crlf = file('| a | b |\r\n| - | - |\r\nc | d |'.replace(/\n/g, '\n'));
    const after = track(crlf, type(at(crlf, 'c | d'), 'x'));
    expect(after).toContain('\r\n| <!--ins k3x9-->x');
    expectEveryOrderAlike('crlf', after);
  });
});

describe('random edits in the cells of random tables', () => {
  it('read the same in every decision order, and leave every row its cells', () => {
    const random = seeded(11);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    for (let n = 0; n < fuzzCount(150); n++) {
      const columns = 1 + Math.floor(random() * 3);
      const words = ['alpha', 'b', 'café', '😀', 'x y', ''];
      const row = (cells: string[]) => `| ${cells.join(' | ')} |`.replace(/ {2}/g, ' ');
      const cell = () => pick(words);
      const lines = [
        row(Array.from({ length: columns }, () => pick(words.slice(0, 5)))),
        row(Array.from({ length: columns }, () => '-')),
      ];
      for (let i = 0; i < 1 + Math.floor(random() * 3); i++) {
        lines.push(row(Array.from({ length: columns }, cell)));
      }
      const text = file(lines.join(random() < 0.3 ? '\n' : '\n'));
      const table = readTables(text, parse(text))[0];
      if (!table) continue;
      const rows = table.rows;
      const target = pick(rows.slice(random() < 0.3 ? 0 : 1));
      const cellRead = pick(target.cells);
      const span = cellRead.textTo - cellRead.textFrom;
      const from = cellRead.textFrom + Math.floor(random() * (span + 1));
      const edit = pick([
        type(from, pick(['q', 'é', 'ab', '\\|', ' '])),
        remove(from, Math.min(cellRead.textTo, from + 1 + Math.floor(random() * 2))),
        replace(from, Math.min(cellRead.textTo, from + 1), 'Z'),
      ]);
      const label = `${JSON.stringify(text)} ${JSON.stringify(edit)}`;
      let after: string;
      try {
        after = track(text, edit);
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      if (after === text) continue;
      expectInOrder(label, [], after);
      expectEveryOrderAlike(label, after);
      for (const view of [newestView(after).text, originalView(after).text]) {
        expect(
          rowsOf(view)?.map((r) => r.length),
          label,
        ).toEqual(rows.map(() => columns));
      }
      expect(rowsOf(originalView(after).text), label).toEqual(rowsOf(text));
    }
  });
});

describe('blank lines written around a table', () => {
  it('are no change of its cells', () => {
    const doc = file(`${FRUIT}`);
    const first = at(doc, FRUIT);
    expect(() => untrackedEdit(doc, type(first, '\n\n'))).not.toThrow();
    expect(() => untrackedEdit(doc, type(first + FRUIT.length, '\n\n'))).not.toThrow();
    expect(() => untrackedEdit(doc, type(first + FRUIT.length, '\n'))).toThrow(ONE_LINE);
    expect(() => untrackedEdit(doc, type(first, '\n'))).toThrow(ONE_LINE);
  });
});

describe('typing in an inserted row (format §3.7)', () => {
  const ROW = '| <!--ins k3x9 row--> Plums | 7     |';
  const BODY = `| Fruit  | Count |\n| ------ | ----- |\n${ROW}\n| Pears  | 5     |`;

  it('is part of the row when the row is the author’s: written as it is, with no mark', () => {
    const text = file(BODY, { k3x9: 'ada' });
    const out = applyChanges(
      text,
      trackedEdit(text, type(at(text, 'Plums', 2), 'x'), context(ada, ['z4q8'])),
    );
    expect(bodyOf(out)).toBe(BODY.replace('Plums', 'Plxums'));
    expect(parse(out).marks.map((mark) => mark.id)).toEqual(['k3x9']);
    expectInOrder('typing in own row', [], out);
  });

  it('is part of the row when the cell is empty, after the marker', () => {
    const text = file(BODY.replace('Plums', '     '), { k3x9: 'ada' });
    const out = applyChanges(
      text,
      trackedEdit(text, type(at(text, '--> ', 4), 'x'), context(ada, ['z4q8'])),
    );
    expect(parse(out).marks.map((mark) => mark.id)).toEqual(['k3x9']);
  });

  it('is a tracked insertion of its own in another person’s row', () => {
    const text = file(BODY, { k3x9: 'bo' });
    const out = applyChanges(
      text,
      trackedEdit(text, type(at(text, 'Plums', 2), 'x'), context(ada, ['z4q8'])),
    );
    expect(
      parse(out)
        .marks.map((mark) => mark.id)
        .sort(),
    ).toEqual(['k3x9', 'z4q8']);
  });
});

describe('deleting a whole table (format §3.4, §3.7)', () => {
  const body = 'Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter.';
  const text = file(body);
  const from = body.indexOf('| a');
  const to = body.indexOf('| 1 | 2 |') + '| 1 | 2 |'.length;

  it('is a block deletion from the table’s first row, and reads the same in every order', () => {
    const after = track(text, remove(from, to));
    expect(bodyOf(after)).toMatch(/^Intro\.\n\n<!--del k3x9 [^>]*-->\n\nAfter\.\n*$/);
    expectInOrder('whole table', [], after);
    expect(blockLeaves(newestView(after).text).some((leaf) => leaf.kind === 'table')).toBe(false);
    expect(originalView(after).text.replace(/\n+$/, '')).toBe(body);
  }, 60_000);

  it('is plain with Track Changes off', () => {
    expect(bodyOf(plain(text, remove(from, to)))).toBe('Intro.\n\n\n\nAfter.');
  });

  it('still refuses a deletion of only the table’s header row’s start', () => {
    expect(() => track(text, remove(from, from + 3))).toThrow(EditError);
  });

  it('is the same for a table whose header row has no leading pipe, where no marker stands', () => {
    for (const table of ['a | b\n-- | --\n1 | 2', 'a | b |\n-- | -- |\n1 | 2 |']) {
      const bare = file(`Intro.\n\n${table}\n\nAfter.`);
      expect(readTables(bare, parse(bare)), table).toHaveLength(1);
      const start = bare.indexOf('a | b');
      const after = track(bare, remove(start, start + table.length));
      expect(parse(after).marks[0]?.payload, table).toBe(`${table}\n\n`);
      expectEveryOrderAlike(table, after, exactly);
      expect(blockLeaves(newestView(after).text).some((leaf) => leaf.kind === 'table')).toBe(false);
      expect(originalView(after).text.replace(/\n+$/, '')).toBe(`Intro.\n\n${table}\n\nAfter.`);
    }
  });
});

describe('a key next to a marker at the edge of a cell (format §3.7)', () => {
  // With no space between the text of a cell and its pipe, a delimiter or a backslash typed in front of a
  // marker that ends the cell can only be kept apart from the marker by writing again the character after
  // it, which is the row's pipe. That left the pipe in a change of its own: rejecting the deletion of the
  // pipe, or accepting the insertion that holds it, left a pipe too many or none, and the table was gone.
  // The key is written as a replacement of the table, with the old table (and its comment point) as the
  // old text, so that every order of decisions reads alike (format §3.12).
  const compact = file('|b|b<!--cmt k3x9-->|\n|-|-|\n|c|d|', { k3x9: 'bo' }, [
    '  k3x9:',
    '    by: bo',
    '    at: 2026-10-13T22:40Z',
    '    text: |-',
    '      A note.',
  ]);

  it('writes a backslash, an underscore or a star typed in front of it, as a replacement of the table', () => {
    const at = compact.indexOf('<!--cmt');
    for (const typed of ['\\', '_']) {
      const after = track(compact, type(at, typed), ['c2dd', 'f3gg', 'h4jj']);
      expectEveryOrderAlike(JSON.stringify(typed), after);
      expectNoDecisionRefused(JSON.stringify(typed), after);
      expect(newestView(after).text).toContain(`|b|b${typed}|`);
      expect(originalView(after).text).toContain('|b|b|');
    }
    // A star reads alike without it, and a cell with room after its text takes them all.
    const star = track(compact, type(at, '*'), ['c2dd', 'f3gg', 'h4jj']);
    expectEveryOrderAlike('a star', star);
    const padded = file('| b | b<!--cmt k3x9--> |\n| - | - |\n| c | d |', { k3x9: 'bo' }, [
      '  k3x9:',
      '    by: bo',
      '    at: 2026-10-13T22:40Z',
      '    text: |-',
      '      A note.',
    ]);
    for (const typed of ['\\', '_', '*']) {
      const after = track(padded, type(padded.indexOf('<!--cmt'), typed), ['c2dd', 'f3gg', 'h4jj']);
      expectEveryOrderAlike(typed, after);
      expectInOrder(typed, ['k3x9'], after);
    }
  });
});
