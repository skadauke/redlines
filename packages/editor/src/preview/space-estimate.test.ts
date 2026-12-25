// The space between blocks counted before a block is drawn (#1502): which lines start a block that
// keeps a space above it, of what kind, and the rooms a long document shares. Where CodeMirror
// puts them needs a layout: the journey `page-height.spec.ts` scrolls and holds the page's height.
import { EditorState, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  blockStarts,
  kindOf,
  listLines,
  listRows,
  MOST_ROOMS,
  spaceRooms,
} from './space-estimate.ts';
import { expectedRows } from '../text-size.ts';

const starts = (lines: string[]) => {
  const doc = Text.of(lines);
  return blockStarts(doc).map(([at, kind]) => [doc.lineAt(at).text, kind]);
};

describe('the blocks that keep a space above them', () => {
  it('are paragraphs, headings and items, by what is above them; the first keeps none', () => {
    expect(
      starts([
        '# Title',
        '',
        'Under the title.',
        '',
        '## Part',
        '',
        '- An item',
        '- Another',
        '',
        '1. Loose',
        '',
        'A paragraph',
        'and its second line.',
      ]),
    ).toEqual([
      ['Under the title.', 'after-h1'],
      ['## Part', 'h2'],
      ['- An item', 'after-heading'],
      ['- Another', 'item'],
      ['1. Loose', 'block'],
      ['A paragraph', 'block'],
    ]);
  });

  it('are the items of a tight list after an item whose text goes on to lines of its own (#1972)', () => {
    expect(
      starts([
        'Intro.',
        '',
        '- An item whose text',
        '  goes on under it',
        '- The next item',
        'lazily going on',
        '- And the last',
        '',
        'Text',
        '- after a paragraph',
      ]),
    ).toEqual([
      ['- An item whose text', 'block'],
      ['- The next item', 'item'],
      ['- And the last', 'item'],
      ['Text', 'block'],
    ]);
    expect(kindOf('- b', '  more of a', false, true)).toBe('item');
    expect(kindOf('- b', 'Text', false, false)).toBeNull();
  });

  it('are none inside code fences or front matter, nor tables, quotes, pictures, comments or includes', () => {
    expect(
      starts([
        '---',
        'title: A',
        '',
        'tags: b',
        '---',
        '',
        'Text.',
        '',
        '```',
        '',
        'Not a block.',
        '```',
        '',
        '| A |',
        '',
        '> A quote',
        '',
        '![A](a.png)',
        '',
        '<!--del bcdf Struck.-->',
        '',
        // An include is a box of its own: a widget beside it would draw it, and read it, again.
        '{{< include _part.qmd >}}',
        '',
        'Last.',
      ]),
    ).toEqual([
      ['Text.', 'block'],
      ['Last.', 'block'],
    ]);
  });

  it('are no table without pipes at its edges, whose header reads as text (#2045)', () => {
    // A room above the header would be drawn in the table's own wrapper, 6 px over its rows.
    expect(
      starts([
        'Intro.',
        '',
        'Fruit | Count',
        '----- | :---:',
        'Apples | 3',
        '',
        'Fruit | Count<!--fmt k3x9 align=-\\-\\-\\-\\x20\\|\\x20-\\-\\-\\-\\x2d-->   ',
        '----- | :---:',
        '',
        'One | cell, no delimiter under it',
        '',
        'Two | columns',
        '--- | --- | ---',
        '',
        'Last.',
      ]),
    ).toEqual([
      ['One | cell, no delimiter under it', 'block'],
      ['Two | columns', 'block'],
      ['Last.', 'block'],
    ]);
  });

  it('are told apart line by line, as a drawn line is measured', () => {
    expect(kindOf('### Three', 'Text', true)).toBe('h3');
    expect(kindOf('Text', '# One', true)).toBe('after-h1');
    expect(kindOf('- b', '- a', false)).toBe('item');
    expect(kindOf('more', 'Text', false)).toBeNull();
  });
});

// A column of 100 letters, 700 px; a column of indentation 10 px; a row 27 px.
const wrap = { perRow: 100, column: 700, mono: 10, quote: 20, line: 27 };

describe('the rooms of a document', () => {
  const spaces = {
    h1: 26,
    h2: 34,
    h3: 30,
    h4: 24,
    h5: 24,
    h6: 24,
    'after-h1': 18,
    'after-heading': 10,
    item: 6,
    block: 16,
  };

  it('are each block’s space', () => {
    const state = EditorState.create({ doc: 'One.\n\nTwo.\n\n## Three\n' });
    expect(spaceRooms(state, spaces)).toEqual([
      [6, 16, 'block', 0],
      [12, 34, 'h2', 0],
    ]);
  });

  it('count the rows a list line wraps to in its own room, past the column’s (#1972)', () => {
    // 96 letters: one row of the column, two in an item 3 columns in (100 × 670 / 700 = 95.7).
    const item = `1. ${'a'.repeat(96)}`;
    const state = EditorState.create({ doc: `Text.\n\n${item}\n2. short\n` });
    // The first block keeps no space: the paragraph has no room.
    const [long, short] = spaceRooms(state, spaces, wrap);
    const rows = expectedRows(96, (100 * 670) / 700) - expectedRows(96, 100);
    expect(rows).toBeGreaterThan(0);
    expect(long).toEqual([7, 16 + rows * 27, 'block', rows]);
    expect(short).toEqual([7 + item.length + 1, 6, 'item', 0]);
    // Without what the page says, none: the rooms are the space alone.
    expect(spaceRooms(state, spaces).map(([, room]) => room)).toEqual([16, 6]);
  });

  it('count a line indented under an item, which has a room of its rows alone', () => {
    // Four columns in: 100 × 660 / 700 = 94.3 letters a row.
    const doc = `- First.\n\n    ${'b'.repeat(96)}\n\nAfter.\n`;
    const state = EditorState.create({ doc });
    const rooms = spaceRooms(state, spaces, wrap);
    const under = doc.indexOf('    b');
    const rows = expectedRows(96, (100 * 660) / 700) - expectedRows(96, 100);
    expect(rows).toBeGreaterThan(0);
    // Not a block's start (the blank line above is inside the item): its room is its rows.
    const room = rooms.find(([at]) => at === under);
    expect(room?.[3]).toBeCloseTo(rows, 6);
    // The paragraph after the list is no list's: its room is its space.
    expect(rooms).toContainEqual([doc.indexOf('After.'), 16, 'block', 0]);
  });

  it('are shared by a few blocks in a long document, the space kept whole', () => {
    const count = MOST_ROOMS * 3;
    const doc = Array.from({ length: count }, (_, i) => `Paragraph ${i}.`).join('\n\n');
    const rooms = spaceRooms(EditorState.create({ doc }), spaces);
    expect(rooms.length).toBeLessThanOrEqual(MOST_ROOMS);
    expect(rooms.reduce((sum, [, room]) => sum + room, 0)).toBe((count - 1) * 16);
  });
});

describe('the lines of lists', () => {
  it('start where their text does, and their letters are those drawn', () => {
    const doc = Text.of([
      '- **Bold** and `code` and [a link](https://example.com).',
      '  - [ ] A task.',
      '\tunder a tab',
      '',
      'Not in a list.',
      '```',
      '- in code',
      '```',
    ]);
    const lines = listLines(doc).map(([at, cols, letters]) => [
      doc.lineAt(at).number,
      cols,
      letters,
    ]);
    expect(lines).toEqual([
      [1, 2, 'Bold and code and [a link.'.length],
      [2, 8, 'A task.'.length],
      [3, 4, 'under a tab'.length],
    ]);
  });

  it('are a quote’s lines too, at each level of the quote, but a callout’s', () => {
    const doc = Text.of([
      '> A quoted line.',
      '> > Deeper.',
      '> - An item in a quote.',
      '',
      '> [!NOTE]',
      '> A callout is a box of its own.',
      '',
      'After.',
    ]);
    const lines = listLines(doc).map(([at, cols, letters, quotes]) => [
      doc.lineAt(at).number,
      cols,
      letters,
      quotes,
    ]);
    expect(lines).toEqual([
      [1, 0, 'A quoted line.'.length, 1],
      [2, 0, 'Deeper.'.length, 2],
      [3, 2, 'An item in a quote.'.length, 1],
    ]);
    // A quote's line wraps in the room past its rule, 20 px of the 700.
    expect(listRows(0, 98, wrap, 1)).toBeCloseTo(
      expectedRows(98, (100 * 680) / 700) - expectedRows(98, 100),
      6,
    );
    expect(listRows(0, 98, wrap, 1)).toBeGreaterThan(0);
  });

  it('are a quoted list’s indented lines too, which hang after their item’s marker (#2505)', () => {
    const doc = Text.of([
      '> - An item in a quote.',
      '>',
      '>   Its second paragraph.',
      '>',
      '> Not in the list.',
    ]);
    const lines = listLines(doc).map(([at, cols, letters, quotes]) => [
      doc.lineAt(at).number,
      cols,
      letters,
      quotes,
    ]);
    expect(lines).toEqual([
      [1, 2, 'An item in a quote.'.length, 1],
      [3, 2, 'Its second paragraph.'.length, 1],
      [5, 0, 'Not in the list.'.length, 1],
    ]);
  });

  it('wrap to the rows they are expected to fill in their own room, past the column’s', () => {
    expect(listRows(3, 96, wrap)).toBeCloseTo(expectedRows(96, 95.7) - expectedRows(96, 100), 1);
    expect(listRows(3, 96, wrap)).toBeGreaterThan(0);
    // A short line fills one row in either.
    expect(listRows(3, 40, wrap)).toBe(0);
    // A list as deep as the column has no room of its own counted.
    expect(listRows(70, 96, wrap)).toBe(0);
  });
});
