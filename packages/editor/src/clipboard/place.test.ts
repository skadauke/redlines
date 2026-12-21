// Where a converted paste goes depends on what the caret is in, which the syntax tree says: read
// parsed to the caret, not as far as the parser has got, which in a long document can end before it
// (#2091).
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { GFM } from '@lezer/markdown';
import { describe, expect, it } from 'vitest';
import { place } from './place.ts';

const above = 'A line of text.\n\n'.repeat(20_000);
const stateOf = (doc: string) =>
  EditorState.create({ doc, extensions: [markdown({ extensions: [GFM] })] });

describe('a paste far down a long document (#2091)', () => {
  it('into a table cell is one line, with <br> between paragraphs and | escaped', () => {
    const state = stateOf(`${above}| a | b |\n| - | - |\n| 11 | 12 |\n`);
    const at = above.length + '| a | b |\n| - | - |\n| 1'.length;
    // The parse the state has doesn't reach the table.
    expect(syntaxTree(state).length).toBeLessThan(at);
    expect(place(state, 'x | y\n\nz', at, at)).toEqual({ text: 'x \\| y<br>z' });
  });

  it('into a heading: the first paragraph joins the line, the rest goes after the heading', () => {
    const state = stateOf(`${above}## Head\n`);
    const at = above.length + '## He'.length;
    expect(syntaxTree(state).length).toBeLessThan(at);
    const placed = place(state, 'x\n\ny', at, at);
    expect(placed).toMatchObject({ text: 'x', at: above.length + '## Head'.length });
  });
});

describe("past the paste's budget, the caret's line is read (#2109)", () => {
  /** A clock with nothing left: the paste's budget spent, by a paste of list items before it. */
  const spent = { left: () => 0 };
  /** Each target: its text, with ‸ at the caret, and the paste. */
  const cases: [string, string, string][] = [
    ['a table body cell', '| a | b |\n| - | - |\n| 11 | 1‸2 |\n', 'x | y\n\nz'],
    ['a table header cell', '| a‸ | b |\n| --- | :-: |\n| 11 | 12 |\n', 'x | y\n\nz'],
    ['a table with no outer pipes', 'a | b\n--|--\n11 | 1‸2\n', 'x | y\n\nz'],
    ['a table in a quote', '> | a | b |\n> | - | - |\n> | 11 | 1‸2 |\n', 'x | y\n\nz'],
    ['a paragraph with a pipe, no table', 'one | t‸wo\n', 'x | y\n\nz'],
    ['under a thematic break, no table', '---\none | t‸wo\n', 'x | y\n\nz'],
    ['a heading', '## He‸ad\n\nafter\n', 'x\n\ny'],
    ['a heading in a list item', '- ## He‸ad\n', 'x\n\ny'],
    ['a heading in a quote', '> # He‸ad\n', 'x\n\ny'],
    ['seven #s, a paragraph', '####### He‸ad\n', 'x\n\ny'],
    ['a list item', '- one‸\n- two\n', 'x\n\ny'],
    ['a numbered item in a quote', '> 1. one‸\n', 'x\n\n- y'],
    ['a paragraph', 'one‸\n', 'x\n\n- y'],
  ];
  for (const [name, target, paste] of cases) {
    it(name, () => {
      const caret = target.indexOf('‸');
      const doc = target.replace('‸', '');
      const long = stateOf(above + doc);
      const at = above.length + caret;
      expect(syntaxTree(long).length).toBeLessThan(at);
      // As on a short document, where the parser reaches the caret: the line read says the same.
      const short = place(stateOf(doc), paste, caret, caret);
      const placed = place(long, paste, at, at, spent);
      expect(placed).toEqual('at' in short ? { ...short, at: short.at + above.length } : short);
    });
  }
});
