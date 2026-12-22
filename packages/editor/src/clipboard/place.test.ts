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
    expect(place(state, 'x | y\n\nz', at, at)).toEqual({ text: 'x \\| y<br>z', cell: true });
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
    // GFM needs the header and the delimiter row to have as many cells, or it's a paragraph.
    ['3 header cells, 2 delimiter cells', 'a | b | c\n--|--\nd‸ | e\n', 'x | y\n\nz'],
    ['2 header cells, 3 delimiter cells', '| a | b |\n| - | - | - |\n| d‸ | e |\n', 'x | y\n\nz'],
    ['the header row, cells mismatched', '| a‸ | b | c |\n| - | - |\n', 'x | y\n\nz'],
    ['in a quote, cells mismatched', '> a | b | c\n> --|--\n> d‸ | e\n', 'x | y\n\nz'],
    ['an escaped pipe is no cell', 'a \\| b | c\n--|--\nd‸ | e\n', 'x | y\n\nz'],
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

describe("past the paste's budget, in code or HTML the paste goes in as written (#2133)", () => {
  const spent = { left: () => 0 };
  const rows = 'a | b\n--|--\nc | d‸';
  const targets: [string, string][] = [
    ['table rows in a backtick fence', `\`\`\`\n${rows}\n\`\`\`\n`],
    ['table rows in a tilde fence', `~~~\n${rows}\n~~~\n`],
    ['table rows in an HTML block', `<div>\n${rows}\n</div>\n`],
    ['table rows in a comment', `<!--\n${rows}\n-->\n`],
    ['table rows in indented code', '    a | b\n    --|--\n    c | d‸\n'],
    ['a heading line in a fence', '```\n# not‸ a heading\n```\n'],
    ['a heading line in an HTML block', '<div>\n# not‸ a heading\n</div>\n'],
    ['a heading line in indented code', '    # not‸ heading\n'],
    ['an item line in a fence', '```\n- not‸ item\n```\n'],
    ['an item line in an HTML block', '<div>\n- not‸ item\n</div>\n'],
    ['a quote line in a fence', '```\n> not‸ quote\n```\n'],
    ['a fence holding a shorter fence and a blank line', '````\n```\n\n# not‸\n````\n'],
    ['indented code after a blank line', 'para\n\n    x\n\n    # not‸\n'],
    // Outside code, the line reading still holds.
    ['a heading after a closed fence', '```\nx\n```\n\n## He‸ad\n'],
    ['table rows after an HTML block', `<div>\n\n${rows}\n`],
    ['a heading after a one-line comment', '<!-- c -->\n\n## He‸ad\n'],
    ['a paragraph line indented under a paragraph', 'para\n    # not‸\n'],
    ['a table in a list item, indented', '- one\n\n    a | b\n    --|--\n    c | d‸\n'],
  ];
  const pastes = ['x | y\n\nz', '| p | q |\n| - | - |\n| 1 | 2 |', 'x\n\ny', 'x\n\n- y'];
  for (const [name, target] of targets) {
    it(name, () => {
      const caret = target.indexOf('‸');
      const doc = target.replace('‸', '');
      const long = stateOf(above + doc);
      const at = above.length + caret;
      expect(syntaxTree(long).length).toBeLessThan(at);
      for (const paste of pastes) {
        const short = place(stateOf(doc), paste, caret, caret);
        const placed = place(long, paste, at, at, spent);
        expect(placed).toEqual('at' in short ? { ...short, at: short.at + above.length } : short);
      }
    });
  }

  it("gives the bytes the Epic's head gave", () => {
    const doc = '```\na | b\n--|--\nc | d\n```\n';
    const long = stateOf(above + doc);
    const at = above.length + '```\na | b\n--|--\nc | d'.length;
    expect(place(long, 'x | y\n\nz', at, at, spent)).toEqual({ text: 'x | y\n\nz' });
    expect(place(long, '| p | q |\n| - | - |\n| 1 | 2 |', at, at, spent)).toEqual({
      text: '\n\n| p | q |\n| - | - |\n| 1 | 2 |',
    });
    const heading = stateOf(`${above}\`\`\`\n# not a heading\n\`\`\`\n`);
    const in2 = above.length + '```\n# not'.length;
    expect(place(heading, 'x\n\ny', in2, in2, spent)).toEqual({ text: 'x\n\ny' });
    const mismatched = stateOf(`${above}a | b | c\n--|--\nd | e\n`);
    const in3 = above.length + 'a | b | c\n--|--\nd'.length;
    expect(place(mismatched, 'x | y\n\nz', in3, in3, spent)).toEqual({ text: 'x | y\n\nz' });
  });
});
