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
