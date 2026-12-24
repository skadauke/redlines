// @vitest-environment happy-dom
// The bound on how deep the parse nests quotes and lists (#2258). The shapes that found it were 1 MB
// lines; each row here is a tenth of that and fails without the bound, by depth, never by a clock.
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import type { Tree } from '@lezer/common';
import { GFM } from '@lezer/markdown';
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './blocks/script.ts';
import { createEditor } from './index.ts';
import { boundedNesting, CUT_LINE, cutByBound, LONG_LINE, MAX_DEPTH } from './nesting.ts';
import { originalView } from '@redlines/format';

/** Text that makes a line longer than `LONG_LINE`. */
const TAIL = ' word'.repeat(LONG_LINE / 5 + 1);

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
      'each a long line of its own',
      Array.from({ length: 24 }, (_, i) => `${'> '.repeat(2100 + i)}x`).join('\n'),
    ],
  ];

  // The editor's own parser, as `createEditor` builds it (#2404's review, M2): a shape small enough
  // that it parses at once without the bound too, so that the bound dropped from the editor's
  // extensions fails here by depth, at once.
  it('holds the editor’s own parse to the bound', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    for (const deep of ['> '.repeat(2100), '1. '.repeat(1400), `> ${'- '.repeat(2100)}`]) {
      const doc = `${deep}x\n`;
      const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
      expect(depthOf(syntaxTree(editor.view.state)), deep.slice(0, 6)).toBeLessThanOrEqual(
        MAX_DEPTH,
      );
      expect(cutByBound(editor.view.state, doc.length - 2), 'the line is cut').toBe(true);
      editor.destroy();
    }
  });

  // A list opened at 99 would open two, the list and its item (#2404's review, M1).
  it('holds a list that would open at the bound’s last place', () => {
    for (const text of [
      `${'> '.repeat(99)}- - x${TAIL}`,
      `${'> '.repeat(99)}1. x${TAIL}`,
      `> ${'- '.repeat(60)}x${TAIL}`,
      `${'- '.repeat(49)}> - x${TAIL}`,
    ]) {
      expect(depthOf(bounded.parse(text)), text.slice(-12)).toBeLessThanOrEqual(MAX_DEPTH);
    }
    // An item in a list already open at 99 opens only itself: 100, as without the bound.
    const listed = `${'> '.repeat(98)}- a${TAIL}\n${'> '.repeat(98)}- b${TAIL}`;
    expect(nodesOf(bounded.parse(listed))).toEqual(nodesOf(plain.parse(listed)));
  });

  it('holds every shape to the bound', () => {
    for (const [name, text] of TENTH) {
      const tree = bounded.parse(text);
      expect(depthOf(tree), name).toBeLessThanOrEqual(MAX_DEPTH);
      expect(tree.length, name).toBe(text.length);
    }
  });

  it('shows the rest of a line past the bound as its text, in a paragraph in the deepest block', () => {
    const text = `${'> '.repeat(MAX_DEPTH + 5)}deep${TAIL}`;
    const tree = bounded.parse(text);
    expect(depthOf(tree)).toBe(MAX_DEPTH);
    const paragraphs: string[] = [];
    tree.iterate({
      enter: (node) => {
        if (node.name === 'Paragraph') paragraphs.push(text.slice(node.from, node.to));
      },
    });
    expect(paragraphs).toEqual([`> > > > > deep${TAIL}`]);
  });

  it('parses everything within the bound as it did', () => {
    const shapes = [
      `${'> '.repeat(MAX_DEPTH)}x`,
      // A short line nests as deep as it says.
      `${'> '.repeat(300)}x`,
      `${'- '.repeat(150)}x\n${'  '.repeat(150)}more`,
      `${'> '.repeat(MAX_DEPTH)}x${TAIL}`,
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

// A short line past 100 deep nests as it says, so the block keys write from the blocks the file
// holds (#2404's review, C1: they had written from a tree held at 100).
describe('keys on a short line past 100 deep', () => {
  const docs = [
    ['a callout 101 deep', `Top.⏎⏎${'- '.repeat(50)}> ‸[!NOTE]⏎${'- '.repeat(50)}> body⏎⏎After.⏎`],
    ['bullets 150 deep', `Top.⏎⏎${'- '.repeat(75)}deep text‸⏎⏎After.⏎`],
  ] as const;
  for (const [name, doc] of docs) {
    for (const tc of [false, true]) {
      it(`${name}: Return and a letter, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const result = runScript({ name, doc, keys: ['Enter', { type: 'y' }], tc, expect: {} });
        expect(result.refusals, 'no refusal').toEqual([]);
        checkInvariants(result);
      });
    }
  }
});

// On a long line the bound cut, the editor's tree holds fewer blocks than the file, and no key may
// plan a write from it: CodeMirror's Markdown keys (Return continues the markup, Backspace takes a
// marker out) would write the tree's markup, not the file's (#2258's review, round 2). An edit
// inside the line's text goes through, and the format reads it with the whole line; one that would
// change the line's quotes and lists writes nothing and is told, Track Changes on and off alike.
describe('keys on a long line the bound cut', () => {
  const MIX = '> - 1) * ';
  const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
  // The review's rows, by name: [name, document, steps, what the steps do]
  const rows: [string, string, Step[], 'told' | 'told, then typed' | 'typed'][] = [
    // S1: an untracked line break with Track Changes on.
    [
      'S1: Return at the end',
      `Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎⏎After.⏎`,
      ['Enter'],
      'told',
    ],
    [
      'S1: Return and a letter',
      `Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎⏎After.⏎`,
      ['Enter', { type: 'y' }],
      'told, then typed',
    ],
    [
      'S1: Bo’s insertion on the line',
      `Top.⏎⏎${MIX.repeat(15)}> deep <ins>bo</ins> text${TAIL}‸⏎⏎After.⏎`,
      ['Enter'],
      'told',
    ],
    ['S1: CRLF', crlf(`Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎⏎After.⏎`), ['Enter'], 'told'],
    [
      'S1: CRLF, Return and a letter',
      crlf(`Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎⏎After.⏎`),
      ['Enter', { type: 'y' }],
      'told, then typed',
    ],
    // Decisions that read two ways.
    [
      'decisions: Return and a letter at the start, 200 deep',
      crlf(`Top.⏎⏎${MIX.repeat(29)}> ‸deep text${TAIL}⏎⏎After.⏎`),
      ['Enter', { type: 'y' }],
      'told, then typed',
    ],
    [
      'decisions: Return and a letter at a fence opener',
      `Top.⏎⏎${'- '.repeat(51)}‸\`\`\`${TAIL}⏎⏎After.⏎`,
      ['Enter', { type: 'y' }],
      'told, then typed',
    ],
    // The file read otherwise than its newest view.
    [
      'render: Backspace after the last marker, at a fence opener',
      `Top.⏎⏎${'- '.repeat(50)}- ‸\`\`\`${TAIL}⏎⏎After.⏎`,
      ['Backspace'],
      'told',
    ],
    [
      'render: Backspace at the start of the text',
      `Top.⏎⏎${MIX.repeat(15)}> ‸deep text${TAIL}⏎⏎After.⏎`,
      ['Backspace'],
      'told',
    ],
    [
      'render: Delete at the end of the line, a line under it',
      `Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎After.⏎`,
      ['Delete'],
      'told',
    ],
    [
      'render: lines pasted at the end of a fence line',
      `Top.⏎⏎${'- '.repeat(51)}\`\`\`${TAIL}‸⏎⏎After.⏎`,
      [{ paste: 'one\ntwo' }],
      'told',
    ],
    [
      'render: lines pasted in the text',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      [{ paste: 'one\ntwo' }],
      'told',
    ],
    [
      'render: Shift-Return',
      `Top.⏎⏎${MIX.repeat(15)}> deep text${TAIL}‸⏎⏎After.⏎`,
      ['Shift-Enter'],
      'told',
    ],
    // The blank line under it is hidden in Clean and Redlines, and its backstop would drop the edit
    // unsaid: the guard runs first.
    [
      'render: Delete at the end of the line, a blank line under it',
      `Top.⏎⏎${'- '.repeat(75)}deep text${TAIL}‸⏎⏎After.⏎`,
      ['Delete'],
      'told',
    ],
    [
      'render: Delete at the end of a task, a blank line under it',
      `Top.⏎⏎${MIX.repeat(15)}> - [ ] deep task${TAIL}‸⏎⏎After.⏎`,
      ['Delete'],
      'told',
    ],
    // Tab and Shift-Tab change the line's lists.
    ['Tab', `Top.⏎⏎${'- '.repeat(75)}deep text${TAIL}‸⏎⏎After.⏎`, ['Tab'], 'told'],
    ['Shift-Tab', `Top.⏎⏎${'- '.repeat(75)}deep text${TAIL}‸⏎⏎After.⏎`, ['Shift-Tab'], 'told'],
    // The list and quote commands.
    [
      'the bullet list command',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      [{ command: 'block.ul' }],
      'told',
    ],
    [
      'the quote command',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      [{ command: 'block.quote' }],
      'told',
    ],
    // Typing and deleting inside the text: the format reads them with the whole line.
    [
      'a letter in the text',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      [{ type: 'y' }],
      'typed',
    ],
    [
      'Backspace in the text',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      ['Backspace'],
      'typed',
    ],
    [
      'a word pasted in the text',
      `Top.⏎⏎${MIX.repeat(15)}> deep ‸text${TAIL}⏎⏎After.⏎`,
      [{ paste: 'word ' }],
      'typed',
    ],
  ];
  for (const [name, doc, steps, does] of rows) {
    for (const tc of [false, true]) {
      it(`${name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const others = doc.includes('<ins>') ? { others: 'bo' } : {};
        const expected = does === 'typed' ? {} : { refusal: CUT_LINE };
        const result = runScript({ name, doc, keys: steps, tc, expect: expected, ...others });
        if (does === 'typed') {
          expect(result.refusals, 'nothing told').toEqual([]);
          expect(result.file).not.toBe(result.start);
        } else {
          expect(result.refusals, 'told').toEqual([CUT_LINE]);
          if (does === 'told') expect(result.file, 'nothing written').toBe(result.start);
          // The letter after it goes in the text, as typing it alone writes it.
          else {
            const alone = runScript({ name, doc, keys: steps.slice(1), tc, expect: {}, ...others });
            expect(result.file).toBe(alone.file);
          }
        }
        if (tc) expect(originalView(result.file).text).toBe(originalView(result.start).text);
        checkInvariants(result);
      });
    }
  }
});
