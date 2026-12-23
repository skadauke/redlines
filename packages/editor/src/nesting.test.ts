// @vitest-environment happy-dom
// The bound on how deep the parse nests quotes and lists (#2258). The shapes that found it were 1 MB
// lines; each row here is a tenth of that and fails without the bound, by depth, never by a clock.
import { markdown } from '@codemirror/lang-markdown';
import type { Tree } from '@lezer/common';
import { GFM } from '@lezer/markdown';
import { describe, expect, it } from 'vitest';
import { createEditor } from './index.ts';
import { boundedNesting, MAX_DEPTH } from './nesting.ts';

const bounded = markdown({ extensions: [GFM, boundedNesting] }).language.parser;
const plain = markdown({ extensions: [GFM] }).language.parser;

/** How many quotes and lists a tree has open at its deepest point. */
function depthOf(tree: Tree): number {
  let depth = 0;
  let most = 0;
  tree.iterate({
    enter: (node) => {
      if (/^(Blockquote|BulletList|OrderedList|ListItem)$/.test(node.name))
        most = Math.max(most, ++depth);
    },
    leave: (node) => {
      if (/^(Blockquote|BulletList|OrderedList|ListItem)$/.test(node.name)) depth--;
    },
  });
  return most;
}

/** Every node of a tree: its name and where it is. */
function nodesOf(tree: Tree): string[] {
  const nodes: string[] = [];
  tree.iterate({ enter: (node) => void nodes.push(`${node.name} ${node.from}-${node.to}`) });
  return nodes;
}

describe('the parse nests quotes and lists to a bound', () => {
  // A tenth of the shapes that found it: 1 MB of `> `, and 333,333 of `1. `.
  const TENTH: [string, string][] = [
    ['quotes', '> '.repeat(50_000)],
    ['numbered items', '1. '.repeat(33_333)],
    ['bullets', '* '.repeat(50_000)],
    [
      'each a line of its own',
      Array.from({ length: 20_000 }, (_, i) => `${'> '.repeat(i % 300)}x`).join('\n'),
    ],
  ];

  it('holds every shape to the bound', () => {
    for (const [name, text] of TENTH) {
      const tree = bounded.parse(text);
      expect(depthOf(tree), name).toBeLessThanOrEqual(MAX_DEPTH);
      expect(tree.length, name).toBe(text.length);
    }
  });

  it('shows the rest of a line past the bound as its text, in a paragraph in the deepest block', () => {
    const text = `${'> '.repeat(MAX_DEPTH + 5)}deep`;
    const tree = bounded.parse(text);
    expect(depthOf(tree)).toBe(MAX_DEPTH);
    const paragraphs: string[] = [];
    tree.iterate({
      enter: (node) => {
        if (node.name === 'Paragraph') paragraphs.push(text.slice(node.from, node.to));
      },
    });
    expect(paragraphs).toEqual(['> > > > > deep']);
  });

  it('parses everything within the bound as it did', () => {
    const shapes = [
      `${'> '.repeat(MAX_DEPTH)}x`,
      `${'- '.repeat(MAX_DEPTH / 2)}x`,
      `${'1. '.repeat(MAX_DEPTH / 2)}x`,
      '> quote\n> - item\n>   1. nested\n>\n> > more\n\n- [ ] task\n- - -\n\n***\n',
      `${'> '.repeat(MAX_DEPTH)}- - -\n${'> '.repeat(MAX_DEPTH)}    code\n`,
      '# Title\n\nText with *em* and `code`.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
    ];
    for (const text of shapes) {
      expect(nodesOf(bounded.parse(text)), text.slice(0, 40)).toEqual(nodesOf(plain.parse(text)));
    }
  });

  it('opens a file over the bound and gives it back byte for byte, an edit elsewhere and all', () => {
    for (const [name, deep] of TENTH.slice(0, 2)) {
      const doc = `# Over the bound\n\n${deep}\n\nAfter.\n`;
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' } });
      expect(editor.view.state.doc.toString() === doc, name).toBe(true);
      const at = doc.indexOf('After');
      editor.view.dispatch({ changes: { from: at, to: at + 5, insert: 'Then' } });
      const text = editor.view.state.doc.toString();
      expect(text.slice(0, at) === doc.slice(0, at), name).toBe(true);
      expect(text.slice(text.length - (doc.length - at - 5)) === doc.slice(at + 5), name).toBe(
        true,
      );
      editor.destroy();
    }
  }, 60_000);
});
