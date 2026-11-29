// The space between blocks counted before a block is drawn (#1502): which lines start a block that
// keeps a space above it, of what kind, and the rooms a long document shares. Where CodeMirror
// puts them needs a layout: the journey `page-height.spec.ts` scrolls and holds the page's height.
import { EditorState, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { blockStarts, kindOf, MOST_ROOMS, spaceRooms } from './space-estimate.ts';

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

  it('are told apart line by line, as a drawn line is measured', () => {
    expect(kindOf('### Three', 'Text', true)).toBe('h3');
    expect(kindOf('Text', '# One', true)).toBe('after-h1');
    expect(kindOf('- b', '- a', false)).toBe('item');
    expect(kindOf('more', 'Text', false)).toBeNull();
  });
});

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
      [6, 16, 'block'],
      [12, 34, 'h2'],
    ]);
  });

  it('are shared by a few blocks in a long document, the space kept whole', () => {
    const count = MOST_ROOMS * 3;
    const doc = Array.from({ length: count }, (_, i) => `Paragraph ${i}.`).join('\n\n');
    const rooms = spaceRooms(EditorState.create({ doc }), spaces);
    expect(rooms.length).toBeLessThanOrEqual(MOST_ROOMS);
    expect(rooms.reduce((sum, [, room]) => sum + room, 0)).toBe((count - 1) * 16);
  });
});
