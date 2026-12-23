// @vitest-environment happy-dom
// Pasting list items into a list item (#510), with Track Changes off and on. The paste is played
// through the editor's paste handler, as ⌘V sends it, and every script is held to the suite's
// invariants: the file reads as its newest view in micromark, every order of decisions agrees, and
// one Undo takes the whole paste back (the selection's deletion with it).
import { describe, expect, it } from 'vitest';
import {
  checkInvariants,
  invariantProblems,
  notation,
  runScript,
  settle,
  type Script,
  scriptRows,
} from './script.ts';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { GFM } from '@lezer/markdown';
import { fuzzCount, seeded } from '../../../format/src/random-docs.ts';
import { outermostList, parseClock, pastedItems, planRest } from './paste.ts';

interface Row {
  name: string;
  doc: string;
  paste: string;
  off: Script['expect'];
  on: Script['expect'];
}

const both = (rows: Row[]): Script[] =>
  rows.flatMap((row) => [
    {
      name: `${row.name}, Track Changes off`,
      doc: row.doc,
      keys: [{ paste: row.paste.replaceAll('⏎', '\n') }],
      tc: false,
      expect: row.off,
    },
    {
      name: `${row.name}, Track Changes on`,
      doc: row.doc,
      keys: [{ paste: row.paste.replaceAll('⏎', '\n') }],
      tc: true,
      expect: row.on,
    },
  ]);

describe('pasting list items at the end of an item', () => {
  scriptRows(
    both([
      {
        name: 'a bullet: a new item after it',
        doc: '- one⏎- two‸⏎',
        paste: '- pasted',
        off: { file: '- one⏎- two⏎- pasted⏎', caret: '- one⏎- two⏎- pasted‸⏎' },
        on: { newest: '- one⏎- two⏎- pasted⏎', caret: '- one⏎- two<ins><split>⏎- pasted‸</ins>' },
      },
      {
        name: 'two items, one nested: the depth is kept',
        doc: '- one⏎- two‸⏎',
        paste: '- a⏎  - b⏎- c',
        off: { file: '- one⏎- two⏎- a⏎  - b⏎- c⏎' },
        on: { newest: '- one⏎- two⏎- a⏎  - b⏎- c⏎' },
      },
      {
        name: 'nested pasted items under a nested target item',
        doc: '- one⏎  - two‸⏎- three⏎',
        paste: '- a⏎  - b',
        off: { file: '- one⏎  - two⏎  - a⏎    - b⏎- three⏎' },
        on: { newest: '- one⏎  - two⏎  - a⏎    - b⏎- three⏎' },
      },
      {
        name: 'with the item nested items: after them',
        doc: '- one‸⏎  - sub⏎- two⏎',
        paste: '- pasted',
        off: { file: '- one⏎  - sub⏎- pasted⏎- two⏎' },
        on: { newest: '- one⏎  - sub⏎- pasted⏎- two⏎' },
      },
      {
        name: 'a task: the checkbox stays',
        doc: '- one⏎- two‸⏎',
        paste: '- [x] done',
        off: { file: '- one⏎- two⏎- [x] done⏎' },
        on: { newest: '- one⏎- two⏎- [x] done⏎' },
      },
      {
        name: 'in a loose list: with the blank line the list has',
        doc: '- one⏎⏎- two‸⏎',
        paste: '- a⏎- b',
        off: { file: '- one⏎⏎- two⏎⏎- a⏎⏎- b⏎' },
        on: { newest: '- one⏎⏎- two⏎⏎- a⏎⏎- b⏎' },
      },
      {
        name: 'in a quote',
        doc: '> - one‸⏎> - two⏎',
        paste: '- pasted',
        off: { file: '> - one⏎> - pasted⏎> - two⏎' },
        on: { newest: '> - one⏎> - pasted⏎> - two⏎' },
      },
    ]),
  );
});

describe('pasting list items at the start of an item', () => {
  scriptRows(
    both([
      {
        name: 'before the item',
        doc: '- one⏎- ‸two⏎',
        paste: '- pasted',
        off: { file: '- one⏎- pasted⏎- two⏎', caret: '- one⏎- pasted‸⏎- two⏎' },
        on: { newest: '- one⏎- pasted⏎- two⏎' },
      },
      {
        name: 'two items before it',
        doc: '- ‸one⏎- two⏎',
        paste: '- a⏎- b',
        off: { file: '- a⏎- b⏎- one⏎- two⏎' },
        on: { newest: '- a⏎- b⏎- one⏎- two⏎' },
      },
      {
        name: 'before a task item: the item keeps its checkbox',
        doc: '- [ ] one⏎- [x] ‸two⏎',
        paste: '- pasted',
        off: { file: '- [ ] one⏎- [x] pasted⏎- [x] two⏎' },
        on: { newest: '- [ ] one⏎- [x] pasted⏎- [x] two⏎' },
      },
    ]),
  );
});

describe('pasting list items into an empty item', () => {
  scriptRows(
    both([
      {
        name: 'they replace it',
        doc: '- one⏎- ‸⏎',
        paste: '- pasted',
        off: { file: '- one⏎- pasted⏎', caret: '- one⏎- pasted‸⏎' },
        on: { newest: '- one⏎- pasted⏎' },
      },
      {
        name: 'two of them',
        doc: '- one⏎- ‸⏎',
        paste: '- a⏎- b',
        off: { file: '- one⏎- a⏎- b⏎' },
        on: { newest: '- one⏎- a⏎- b⏎' },
      },
      {
        name: 'at the end of the file',
        doc: '- one⏎- ‸',
        paste: '- pasted',
        off: { file: '- one⏎- pasted' },
        on: { newest: '- one⏎- pasted' },
      },
    ]),
  );
});

// #1566, build 23's Test Drive: items cut from a loose list (a blank line between them), pasted
// into an empty nested item, went in as text, `  -   - text`: two markers on one line, an item
// in an item. Items with blank lines between are items as well, and take the target's spacing.
describe('pasting the items of a loose list into an empty item (#1566)', () => {
  scriptRows(
    both([
      {
        name: 'one item, at depth 1',
        doc: '- one⏎- ‸⏎',
        paste: '- pasted⏎⏎',
        off: { file: '- one⏎- pasted⏎', caret: '- one⏎- pasted‸⏎' },
        on: { newest: '- one⏎- pasted⏎' },
      },
      {
        name: 'two items, at depth 1',
        doc: '- one⏎- ‸⏎',
        paste: '- a⏎⏎- b',
        off: { file: '- one⏎- a⏎- b⏎', caret: '- one⏎- a⏎- b‸⏎' },
        on: { newest: '- one⏎- a⏎- b⏎' },
      },
      {
        name: 'one item, at depth 2, cut with its indentation',
        doc: '- one⏎  - two⏎  - ‸⏎',
        paste: '  - pasted⏎⏎',
        off: { file: '- one⏎  - two⏎  - pasted⏎', caret: '- one⏎  - two⏎  - pasted‸⏎' },
        on: { newest: '- one⏎  - two⏎  - pasted⏎' },
      },
      {
        name: 'two items, at depth 2, cut with their indentation',
        doc: '- one⏎  - two⏎  - ‸⏎',
        paste: '  - a⏎⏎- b⏎',
        off: { file: '- one⏎  - two⏎  - a⏎  - b⏎' },
        on: { newest: '- one⏎  - two⏎  - a⏎  - b⏎' },
      },
      {
        name: 'two items, at depth 2 of a loose list: the list’s blank lines',
        doc: '- one⏎⏎  - two⏎⏎  - ‸⏎⏎- three⏎',
        paste: '- a⏎⏎- b',
        off: { file: '- one⏎⏎  - two⏎⏎  - a⏎⏎  - b⏎⏎- three⏎' },
        on: { newest: '- one⏎⏎  - two⏎⏎  - a⏎⏎  - b⏎⏎- three⏎' },
      },
      {
        name: 'an item with a nested one after a blank line, at depth 2',
        doc: '- one⏎  - two⏎  - ‸⏎',
        paste: '- a⏎⏎  - b⏎⏎- c',
        off: { file: '- one⏎  - two⏎  - a⏎    - b⏎  - c⏎' },
        on: { newest: '- one⏎  - two⏎  - a⏎    - b⏎  - c⏎' },
      },
    ]),
  );
});

// #1652, the review of #1634: at depth 3 and 4. Items cut from that deep in a list come with the
// indentation their lines share, which wasn't read as items: Track Changes off wrote them as text
// after the marker (`    -     - a`), and on refused them. The shared indentation is the list's,
// and goes; the items fill the empty item, loose or tight, in both modes.
describe('pasting list items into an empty item at depth 3 and 4 (#1652)', () => {
  const nest = (rows: Row[]): Script[] =>
    both(rows).map((script) => ({ ...script, keys: ['Enter', 'Tab', ...script.keys] }));
  scriptRows(
    nest([
      {
        name: 'at depth 3, a loose paste',
        doc: '- o⏎  - t‸⏎',
        paste: '- a⏎⏎- b⏎⏎',
        off: { file: '- o⏎  - t⏎    - a⏎    - b⏎' },
        on: { newest: '- o⏎  - t⏎    - a⏎    - b⏎', original: '- o⏎  - t⏎' },
      },
      {
        name: 'at depth 3, tight, cut with its indentation',
        doc: '- o⏎  - t‸⏎',
        paste: '    - a⏎    - b',
        off: { file: '- o⏎  - t⏎    - a⏎    - b⏎' },
        on: { newest: '- o⏎  - t⏎    - a⏎    - b⏎', original: '- o⏎  - t⏎' },
      },
      {
        name: 'at depth 3, loose, cut with its indentation, before a sibling',
        doc: '- o⏎  - t‸⏎- z⏎',
        paste: '    - a⏎⏎    - b⏎',
        off: { file: '- o⏎  - t⏎    - a⏎    - b⏎- z⏎' },
        on: { newest: '- o⏎  - t⏎    - a⏎    - b⏎- z⏎', original: '- o⏎  - t⏎- z⏎' },
      },
      {
        name: 'at depth 3, nested items cut with their indentation',
        doc: '- o⏎  - t‸⏎',
        paste: '      - a⏎        - b⏎      - c',
        off: { file: '- o⏎  - t⏎    - a⏎      - b⏎    - c⏎' },
        on: { newest: '- o⏎  - t⏎    - a⏎      - b⏎    - c⏎', original: '- o⏎  - t⏎' },
      },
      {
        name: 'at depth 4, tight',
        doc: '- o⏎  - t⏎    - u‸⏎',
        paste: '- a⏎- b',
        off: { file: '- o⏎  - t⏎    - u⏎      - a⏎      - b⏎' },
        on: { newest: '- o⏎  - t⏎    - u⏎      - a⏎      - b⏎', original: '- o⏎  - t⏎    - u⏎' },
      },
      {
        name: 'at depth 4, loose, cut with its indentation',
        doc: '- o⏎  - t⏎    - u‸⏎',
        paste: '      - a⏎⏎      - b',
        off: { file: '- o⏎  - t⏎    - u⏎      - a⏎      - b⏎' },
        on: { newest: '- o⏎  - t⏎    - u⏎      - a⏎      - b⏎', original: '- o⏎  - t⏎    - u⏎' },
      },
    ]),
  );
});

describe('pasting list items into the empty sub-item Return and Tab just made (#1371)', () => {
  /** Return and Tab at the caret, then the paste: the keys a person nests items with. */
  const nest = (rows: Row[]): Script[] =>
    both(rows).map((script) => ({ ...script, keys: ['Enter', 'Tab', ...script.keys] }));
  scriptRows(
    nest([
      {
        name: 'bullets become sub-items of the bullet, keeping their own nesting',
        doc: '- one‸⏎- two⏎',
        paste: '- a⏎  - x⏎- b',
        off: {
          file: '- one⏎  - a⏎    - x⏎  - b⏎- two⏎',
          caret: '- one⏎  - a⏎    - x⏎  - b‸⏎- two⏎',
        },
        on: {
          newest: '- one⏎  - a⏎    - x⏎  - b⏎- two⏎',
          caret: '- one<ins><split>⏎  - a<split>⏎    - x<split>⏎  - b‸</ins>⏎- two',
        },
      },
      {
        name: 'numbers become sub-items of the number, numbered on',
        doc: '1. one‸⏎2. two⏎',
        paste: '1. a⏎2. b',
        off: { file: '1. one⏎   1. a⏎   2. b⏎2. two⏎' },
        on: { newest: '1. one⏎   1. a⏎   2. b⏎2. two⏎' },
      },
      {
        name: 'bullets under a number take the number’s kind',
        doc: '1. one‸⏎2. two⏎',
        paste: '- a⏎- b',
        off: { file: '1. one⏎   1. a⏎   2. b⏎2. two⏎' },
        on: { newest: '1. one⏎   1. a⏎   2. b⏎2. two⏎' },
      },
      {
        name: 'at the last item of the file',
        doc: '- one‸',
        paste: '- a⏎- b',
        off: { file: '- one⏎  - a⏎  - b' },
        on: { newest: '- one⏎  - a⏎  - b' },
      },
      {
        name: 'a level deeper, under a sub-item',
        doc: '- one⏎  - sub‸⏎- two⏎',
        paste: '- a⏎- b',
        off: { file: '- one⏎  - sub⏎    - a⏎    - b⏎- two⏎' },
        on: { newest: '- one⏎  - sub⏎    - a⏎    - b⏎- two⏎' },
      },
      {
        name: 'tasks keep their checkboxes',
        doc: '- one‸⏎- two⏎',
        paste: '- [ ] a⏎- [x] b',
        off: { file: '- one⏎  - [ ] a⏎  - [x] b⏎- two⏎' },
        on: { newest: '- one⏎  - [ ] a⏎  - [x] b⏎- two⏎' },
      },
      {
        // The Test Drive's steps: two sub-items copied (with their indentation) and pasted under
        // the item above them, which then has them as its own sub-items.
        name: 'sub-items copied from the next item, pasted under the one above',
        doc: '- Import of .docx files‸⏎- Import through .docx⏎  - Suggestions kept⏎  - Comments kept⏎',
        paste: '  - Suggestions kept⏎  - Comments kept',
        off: {
          file: '- Import of .docx files⏎  - Suggestions kept⏎  - Comments kept⏎- Import through .docx⏎  - Suggestions kept⏎  - Comments kept⏎',
        },
        on: {
          newest:
            '- Import of .docx files⏎  - Suggestions kept⏎  - Comments kept⏎- Import through .docx⏎  - Suggestions kept⏎  - Comments kept⏎',
        },
      },
    ]),
  );
});

// #1567, build 23's Test Drive, step 12.2: with a block after the list, the empty sub-item that
// Return and Tab open reads to the file as the underline of the item's text, and a tracked paste
// into it lost the first item's bullet and level (`  Ship…`), and rejecting it all took the blank
// line before the block (`launchCaret`). It is written against the file now: Return, Tab and the
// text as one insertion, the same structure as the untracked paste, and the text as it was when
// every change is rejected.
describe('Return, Tab and a paste or a word, before another block (#1567)', () => {
  const doc = '### Paste target⏎⏎- Plan the beta⏎- Plan the launch‸⏎⏎## Caret⏎';
  const start = doc.replace('‸', '');
  const three = '- Ship⏎  - Collect⏎- Write';
  const pasted =
    '### Paste target⏎⏎- Plan the beta⏎- Plan the launch⏎  - Ship⏎    - Collect⏎  - Write⏎⏎## Caret⏎';
  const scripts: Script[] = [false, true].flatMap((tc) => {
    const on = tc ? 'on' : 'off';
    const expect = (newest: string): Script['expect'] =>
      tc ? { newest, original: start } : { file: newest };
    return [
      {
        name: `three lines, one nested, Track Changes ${on}`,
        doc,
        keys: ['Enter', 'Tab', { paste: three.replaceAll('⏎', '\n') }],
        tc,
        expect: expect(pasted),
      },
      {
        name: `the same with a paragraph after the list, Track Changes ${on}`,
        doc: '- a‸⏎⏎Text⏎',
        keys: ['Enter', 'Tab', { paste: three.replaceAll('⏎', '\n') }],
        tc,
        expect: tc
          ? { newest: '- a⏎  - Ship⏎    - Collect⏎  - Write⏎⏎Text⏎', original: '- a⏎⏎Text⏎' }
          : { file: '- a⏎  - Ship⏎    - Collect⏎  - Write⏎⏎Text⏎' },
      },
      {
        name: `a word typed, Track Changes ${on}`,
        doc,
        keys: ['Enter', 'Tab', { type: 'x' }, { type: 'y' }],
        tc,
        expect: {
          ...expect('### Paste target⏎⏎- Plan the beta⏎- Plan the launch⏎  - xy⏎⏎## Caret⏎'),
          ...(tc
            ? {}
            : { caret: '### Paste target⏎⏎- Plan the beta⏎- Plan the launch⏎  - xy‸⏎⏎## Caret⏎' }),
        },
      },
    ];
  });
  scriptRows(scripts);
});

describe('pasting list items into the middle of an item', () => {
  scriptRows(
    both([
      {
        name: 'the item splits at the caret',
        doc: '- one⏎- tw‸o⏎',
        paste: '- pasted',
        off: { file: '- one⏎- tw⏎- pasted⏎- o⏎', caret: '- one⏎- tw⏎- pasted‸⏎- o⏎' },
        on: { newest: '- one⏎- tw⏎- pasted⏎- o⏎' },
      },
      {
        name: 'two items between the halves',
        doc: '- one⏎- tw‸o⏎',
        paste: '- a⏎  - b',
        off: { file: '- one⏎- tw⏎- a⏎  - b⏎- o⏎' },
        on: { newest: '- one⏎- tw⏎- a⏎  - b⏎- o⏎' },
      },
      {
        name: 'over a selection: the selection goes, the item splits',
        doc: '- one⏎- t[w]o⏎',
        paste: '- pasted',
        off: { file: '- one⏎- t⏎- pasted⏎- o⏎' },
        on: { newest: '- one⏎- t⏎- pasted⏎- o⏎' },
      },
      {
        name: 'over a selection up to the end of the item: after it',
        doc: '- one⏎- t[wo]⏎',
        paste: '- pasted',
        off: { file: '- one⏎- t⏎- pasted⏎' },
        on: { newest: '- one⏎- t⏎- pasted⏎' },
      },
      {
        name: 'over a selection from the start of the item: before the rest',
        doc: '- one⏎- [tw]o⏎',
        paste: '- pasted',
        off: { file: '- one⏎- pasted⏎- o⏎' },
        on: { newest: '- one⏎- pasted⏎- o⏎' },
      },
      {
        name: 'inside bold text, which closes and opens again',
        doc: '- one⏎- **bo‸ld**⏎',
        paste: '- pasted',
        off: { file: '- one⏎- **bo**⏎- pasted⏎- **ld**⏎' },
        on: { newest: '- one⏎- **bo**⏎- pasted⏎- **ld**⏎' },
      },
    ]),
  );
});

describe('the pasted items take the target list kind', () => {
  scriptRows(
    both([
      {
        name: 'a numbered item into a bullet list is a bullet',
        doc: '- one⏎- two‸⏎',
        paste: '1. pasted⏎2. more',
        off: { file: '- one⏎- two⏎- pasted⏎- more⏎' },
        on: { newest: '- one⏎- two⏎- pasted⏎- more⏎' },
      },
      {
        name: 'a bullet into a numbered list is numbered in sequence',
        doc: '1. one⏎2. two‸⏎',
        paste: '- a⏎- b',
        off: { file: '1. one⏎2. two⏎3. a⏎4. b⏎' },
        on: { newest: '1. one⏎2. two⏎3. a⏎4. b⏎' },
      },
      {
        name: 'a bullet in the middle of a numbered item',
        doc: '1. one⏎2. tw‸o⏎',
        paste: '- a',
        off: { file: '1. one⏎2. tw⏎3. a⏎4. o⏎' },
        on: { newest: '1. one⏎2. tw⏎3. a⏎4. o⏎' },
      },
      {
        name: 'a bullet into a list numbered alike takes the same number',
        doc: '1. one⏎1. two‸⏎',
        paste: '- a',
        off: { file: '1. one⏎1. two⏎1. a⏎' },
        on: { newest: '1. one⏎1. two⏎1. a⏎' },
      },
      {
        name: 'a task into a numbered list keeps its checkbox',
        doc: '1. one⏎2. two‸⏎',
        paste: '- [ ] a',
        off: { file: '1. one⏎2. two⏎3. [ ] a⏎' },
        on: { newest: '1. one⏎2. two⏎3. [ ] a⏎' },
      },
      {
        name: 'a plus-list item into a star list is a star',
        doc: '* one⏎* two‸⏎',
        paste: '+ a',
        off: { file: '* one⏎* two⏎* a⏎' },
        on: { newest: '* one⏎* two⏎* a⏎' },
      },
    ]),
  );
});

describe('pastes that are not list items go in as text', () => {
  scriptRows(
    both([
      {
        name: 'a line of text',
        doc: '- one⏎- two‸⏎',
        paste: 'more',
        off: { file: '- one⏎- twomore⏎' },
        on: { newest: '- one⏎- twomore⏎' },
      },
      {
        // Its marker stood in the item's text (`- two- a`, #1876): the item is an item, and the
        // paragraph after it follows the list.
        name: 'but an item and a paragraph after the list are an item, and a paragraph after the list',
        doc: '- one⏎- two‸⏎',
        paste: '- a⏎⏎more',
        off: { file: '- one⏎- two⏎- a⏎⏎more⏎' },
        on: { newest: '- one⏎- two⏎- a⏎⏎more⏎' },
      },
      {
        // The lines after the first stay in the item, as the same lines pasted as Markdown do
        // (#2191): the items are the item's own list.
        name: 'a paragraph and then items: the first line is text at the caret',
        doc: '- one⏎- two‸⏎',
        paste: 'more⏎⏎- a',
        off: { file: '- one⏎- twomore⏎⏎  - a⏎' },
        on: { newest: '- one⏎- twomore⏎⏎  - a⏎' },
      },
      {
        name: 'list items into a paragraph outside any list (a follow-up, #510)',
        doc: 'Hello ‸world⏎',
        paste: '- a',
        off: { file: 'Hello - aworld⏎' },
        on: { newest: 'Hello - aworld⏎' },
      },
    ]),
  );
});

describe('a selection across two items', () => {
  scriptRows(
    both([
      {
        name: 'goes as typing deletes it, then the items go between the halves',
        doc: '- o[ne⏎- t]wo⏎',
        paste: '- a',
        off: { file: '- o⏎- a⏎- wo⏎' },
        on: { newest: '- o⏎- a⏎- wo⏎' },
      },
    ]),
  );
});

describe('pasting next to bare markers, other paragraphs, pending changes and other blocks', () => {
  scriptRows(
    both([
      {
        name: 'after a bare bullet marker: the space is written first, as it is',
        doc: '- one⏎-‸⏎',
        paste: '- a',
        off: { file: '- one⏎- a⏎' },
        on: { newest: '- one⏎- a⏎', original: '- one⏎- ⏎' },
      },
      {
        name: 'after a bare number marker',
        doc: '1. one⏎2.‸⏎',
        paste: '- a⏎- b',
        off: { file: '1. one⏎2. a⏎3. b⏎' },
        on: { newest: '1. one⏎2. a⏎3. b⏎' },
      },
      {
        name: 'after a bare star marker at the end of the file',
        doc: '* one⏎*‸',
        paste: '- a',
        off: { file: '* one⏎* a' },
        on: { newest: '* one⏎* a' },
      },
      {
        name: 'after a bare marker with a line after it',
        doc: '- one⏎-‸⏎- three⏎',
        paste: '- a',
        off: { file: '- one⏎- a⏎- three⏎' },
        on: { newest: '- one⏎- a⏎- three⏎' },
      },
      {
        name: 'at the start of a later paragraph of an item: as text',
        doc: '- one⏎⏎  ‸two⏎- three⏎',
        paste: '- a',
        off: { file: '- one⏎⏎  - atwo⏎- three⏎' },
        on: { newest: '- one⏎⏎  - atwo⏎- three⏎' },
      },
      {
        name: 'in the middle of a later paragraph of an item',
        doc: '- one⏎⏎  tw‸o⏎- three⏎',
        paste: '- a',
        off: { file: '- one⏎⏎  tw⏎⏎- a⏎⏎- o⏎- three⏎' },
        on: { newest: '- one⏎⏎  tw⏎⏎- a⏎⏎- o⏎- three⏎' },
      },
      {
        name: 'at the end of a later paragraph of an item',
        doc: '- one⏎⏎  two‸⏎- three⏎',
        paste: '- a',
        off: { file: '- one⏎⏎  two⏎⏎- a⏎- three⏎' },
        on: { newest: '- one⏎⏎  two⏎⏎- a⏎- three⏎' },
      },
      {
        name: 'right after the end of its own pending insertion',
        doc: '- one⏎- two<ins>X</ins>‸⏎',
        paste: '- a',
        off: { file: '- one⏎- two<ins>X</ins>⏎- a' },
        on: { newest: '- one⏎- twoX⏎- a⏎' },
      },
      {
        name: 'inside its own pending insertion',
        doc: '- one⏎- two<ins>X‸Y</ins>⏎',
        paste: '- a',
        off: { file: '- one⏎- two<ins>X</ins>⏎- a⏎- <ins>⏎  Y</ins>' },
        on: { newest: '- one⏎- twoX⏎- a⏎- Y⏎' },
      },
      {
        name: 'in a table cell: text, unchanged',
        doc: '| a | b |⏎|---|---|⏎| x‸ | y |⏎',
        paste: '- a',
        off: { file: '| a | b |⏎|---|---|⏎| x- a | y |⏎' },
        on: { newest: '| a | b |⏎|---|---|⏎| x- a | y |⏎' },
      },
      {
        name: 'in a code block: text, unchanged',
        doc: '```⏎x‸⏎```⏎',
        paste: '- a',
        off: { file: '```⏎x- a⏎```⏎' },
        on: { newest: '```⏎x- a⏎```⏎⏎' },
      },
    ]),
  );

  for (const tc of [false, true]) {
    it(`a paste with CRLF line breaks, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({
        name: 'crlf',
        doc: '- one⏎- two‸⏎',
        keys: [{ paste: '- a\r\n  - b\r\n- c\r\n' }],
        tc,
        expect: tc
          ? { newest: '- one⏎- two⏎- a⏎  - b⏎- c⏎' }
          : { file: '- one⏎- two⏎- a⏎  - b⏎- c⏎' },
      });
      checkInvariants(result);
    });

    it(`paste, Backspace, then Undo leaves the paste, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({
        name: 'history',
        doc: '- one⏎- two‸⏎',
        keys: [{ paste: '- pasted' }, 'Backspace', 'Mod-z'],
        tc,
        expect: tc ? { newest: '- one⏎- two⏎- pasted⏎' } : { file: '- one⏎- two⏎- pasted⏎' },
      });
      checkInvariants(result);
    });
  }
});

describe('what follows a pasted list, where the parse is behind (#2091)', () => {
  // The parser covers only so much of a document when the state is made, or right after an edit on
  // a busy machine: the list the caret is in must be found all the same, or the paragraph that
  // followed the list in the paste would not go in at all.
  const above = 'A line of text.\n\n'.repeat(20_000);
  const stateOf = (doc: string, caret: number) =>
    EditorState.create({
      doc,
      selection: EditorSelection.cursor(caret),
      extensions: [markdown({ extensions: [GFM] })],
    });
  const pasted = pastedItems('- pqa\n\npqc')!;

  it('goes after the last pasted item, far down a long document', () => {
    expect(pasted.at(-1)?.trailing).toEqual(['pqc']);
    const doc = `${above}- one\n- two\n`;
    const rest = planRest(stateOf(doc, doc.indexOf('two') + 3), pasted);
    expect(rest?.changes).toEqual([{ from: doc.length - 1, insert: '\n\npqc' }]);
  });

  it('goes after the item where the tree is not had in time, never dropped', () => {
    for (const [tail, at, insert] of [
      ['- one\n- two\n', '- one\n- two'.length, '\n\npqc'],
      [
        '- one\n- two\n  more\n\n  - deep\n\nAfter.\n',
        '- one\n- two\n  more\n\n  - deep'.length,
        '\n\npqc',
      ],
      // After the item the caret's text ended in, its lazy line with it; the next item after it.
      ['- one\n- two\nlazy\n- three\nAfter.\n', '- one\n- two\nlazy'.length, '\n\npqc\n'],
      ['> - one\n> - two\n>\n> In the quote.\n', '> - one\n> - two'.length, '\n>\n> pqc'],
    ] as const) {
      const doc = above + tail;
      const caret = above.length + tail.indexOf('two') + 3;
      // No time at all to parse: the list's end is read from its lines.
      const rest = planRest(stateOf(doc, caret), pasted, parseClock(0));
      expect(rest?.changes, tail).toEqual([{ from: above.length + at, insert }]);
    }
  });
});

describe('the list read from its lines is the one the parser reads (#2091)', () => {
  // Where the parse can't be had in time, the list around the caret is read from its lines: the
  // same list, in every shape here, as the parsed tree has it.
  const above = 'A line of text.\n\n'.repeat(20_000);
  const stateOf = (doc: string) =>
    EditorState.create({ doc, extensions: [markdown({ extensions: [GFM] })] });
  for (const shape of [
    '- one\n- two\n',
    '- one\n- two\n  - nested\n\nAfter.\n',
    '> - one\n> - two\n\nAfter.\n',
    '> - one\n> - two\n>   - nested\n>\n> In the quote.\n',
    '- [ ] one\n- [ ] two\n',
    '```\n- x\n```\n\n- one\n- two\n',
    '- one\n- two\n\n```\n- x\n```\n',
    '- one\n- two\n\n  ```\n  code\n  ```\n',
    '- one\n- two\nlazy\n',
    '- one\n- two\n# Heading\n',
    '- one\n- two\n***\n',
    '- one\n- two\n\n      code\n',
    '- one\n- two\n\n\nAfter.\n',
    '- one\n\n- two\n\n- three\n',
    '* one\n* two\n- three\n',
    '- zero\n1. one\n2. two\n',
    '1. one\n2. two\n- three\n',
    '1. one\n2. two\n\n- three\n',
    '- one\n- two\n1) three\n',
    '- one\n- two\n<div>\nx\n</div>\n',
    '- one\n- two\n\n<div>\nx\n</div>\n',
    '- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n',
    '> - one\n>   - two\n> - three\n',
    '1. one\n   - two\n2. three\n',
  ]) {
    it(JSON.stringify(shape), () => {
      const caret = shape.indexOf('two') + 3;
      const parsed = outermostList(stateOf(shape), caret);
      const read = outermostList(stateOf(above + shape), above.length + caret, parseClock(0));
      expect(parsed).not.toBeNull();
      expect(read && { from: read.from - above.length, to: read.to - above.length }).toEqual({
        from: parsed!.from,
        to: parsed!.to,
      });
    });
  }
});

describe('a long paste that is no list', () => {
  // A timing test: it runs with REDLINES_COST set, as CI's check job does (see blocks/cost.test.ts).
  it.skipIf(!process.env['REDLINES_COST'])('is turned down at its first line, at no cost', () => {
    const long = `${'word '.repeat(2_000_000)}\n- a\n`;
    const started = performance.now();
    expect(pastedItems(long)).toBeNull();
    expect(pastedItems(`\n\n${' '.repeat(100_000)}x`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('Undo takes the whole paste back', () => {
  const docs = [
    '- one⏎- two‸⏎',
    '- one⏎- ‸two⏎',
    '- one⏎- ‸⏎',
    '- one⏎- t[w]o⏎',
    '- one⏎- [tw]o⏎',
    '- o[ne⏎- t]wo⏎',
    '1. one⏎2. tw‸o⏎',
  ];
  for (const tc of [false, true]) {
    for (const doc of docs) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const result = runScript({
          name: 'undo',
          doc,
          keys: [{ paste: '- a\n  - b\n- c' }, 'Mod-z'],
          tc,
          expect: {},
        });
        const start = result.start.replace(/\n+$/, '');
        expect(notation(result.file).replace(/⏎+$/, ''), 'the file as it was').toBe(
          notation(start).replace(/⏎+$/, ''),
        );
        checkInvariants(result);
      });
    }
  }
});

// The caret at every place of lists of different shapes, with pastes of different shapes: whatever
// the paste writes reads as its newest view and agrees in every order of decisions (the suite's
// invariants), with Track Changes on and off.
describe('a paste at every caret of a list', () => {
  const docs = [
    '- one⏎- two⏎- three⏎',
    '1. one⏎2. two⏎',
    '- one⏎  - sub⏎  - sub two⏎- two⏎',
    '- [ ] one⏎- [x] two⏎',
    '- one⏎⏎- two⏎',
    '> - one⏎> - two⏎',
    '- **bo** and `code`⏎- [a link](x.md) end⏎',
    '- one⏎  more of one⏎- two⏎',
    '- one⏎- ⏎- three⏎',
    '- one⏎-⏎- three⏎',
    '1. one⏎2.⏎',
    '* one⏎*',
    '- one⏎⏎  two⏎⏎  three⏎- four⏎',
    '1. one⏎⏎   two⏎2. three⏎',
  ];
  const pastes = ['- a', '1. a⏎2. b', '- a⏎  - b⏎- c', '- [x] a'];
  for (const doc of docs) {
    for (const tc of [false, true]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}`, async () => {
        const failures: string[] = [];
        for (let at = 0; at <= doc.length; at++) {
          if (doc[at - 1] === '⏎' && doc[at] === '⏎') continue;
          // See `settle`: the editors of the scripts before are released only as the loop turns.
          await settle();
          for (const paste of pastes) {
            const name = `${doc.slice(0, at)}‸${doc.slice(at)} <- ${paste} ${tc ? 'on' : 'off'}`;
            const script: Script = {
              name,
              doc: `${doc.slice(0, at)}‸${doc.slice(at)}`,
              keys: [{ paste: paste.replaceAll('⏎', '\n') }],
              tc,
              expect: {},
            };
            const result = runScript(script);
            try {
              checkInvariants(result);
            } catch (error) {
              // A place where the paste goes in as text, as before (inside a code span, at the
              // start of a later line of an item's text), and plain text pasted there is
              // refused too: that refusal is today's, not the list paste's.
              const as = runScript({
                ...script,
                keys: [{ paste: paste.replaceAll('⏎', '\n'), plain: true }],
              });
              // Only where the list paste fell back to the text path: its file is the text's.
              const asText = as.file === result.file;
              if (asText && as.refusals.length > 0) continue;
              if (asText && Object.values(invariantProblems(as)).some((f) => f.length > 0))
                continue;
              failures.push(`${name}: ${(error as Error).message.split('\n')[0]}`);
            }
          }
        }
        expect(failures).toEqual([]);
        // At most 4.4 s on a development Mac: the 13.6 s that #1837 gave three minutes was the block
        // types' grays asked of the format at every paste (#1601), which a keystroke no longer pays.
      }, 60_000);
    }
  }
});

// Every selection of a short list, over one item, across items and over their syntax. The edges
// (selections whose ends both sit at a line start, a line end or a marker's edge) are always
// checked; the rest are a seeded sample, and all of them with REDLINES_FUZZ set (REDLINES_FUZZ=300
// is the depth run). Each list shape is two tests, the edges and the rest, so that none does too
// much: every selection costs the whole suite of invariants, every order of decisions included.
describe('a paste over every selection of a list', () => {
  const docs = ['- one⏎- two⏎', '1. one⏎2. two⏎', '- one⏎  - sub⏎- two⏎'];
  const pastes = ['- a', '- a⏎  - b'];
  const everything = fuzzCount(0) > 0;
  // How much of the rest the default run takes.
  const sampleRate = 0.12;

  /** The offsets where a line starts or ends and where its marker begins or ends. */
  function edgeOffsets(doc: string): Set<number> {
    const edges = new Set<number>();
    let start = 0;
    for (const line of doc.split('⏎')) {
      const marker = /^(\s*)((?:[-+*]|\d{1,9}[.)])(?: |$))?/.exec(line);
      const indent = marker?.[1]?.length ?? 0;
      const mark = marker?.[2] ?? '';
      edges.add(start);
      edges.add(start + line.length);
      edges.add(start + 1 + line.length);
      if (mark) {
        edges.add(start + indent);
        edges.add(start + indent + mark.trimEnd().length);
        edges.add(start + indent + mark.length);
      }
      start += line.length + 1;
    }
    return edges;
  }

  for (const doc of docs) {
    for (const tc of [false, true]) {
      for (const part of ['edges', 'rest'] as const) {
        it(`${doc}, Track Changes ${tc ? 'on' : 'off'}, ${part}`, async () => {
          const edges = edgeOffsets(doc);
          const next = seeded(doc.length * 7 + (tc ? 1 : 0));
          const failures: string[] = [];
          for (let from = 0; from < doc.length; from++) {
            for (let to = from + 1; to <= doc.length; to++) {
              const isEdge = edges.has(from) && edges.has(to);
              if (isEdge !== (part === 'edges')) continue;
              // One draw per selection, so the sample is the same every run.
              const drawn = next();
              if (part === 'rest' && !everything && drawn >= sampleRate) continue;
              // See `settle`: the editors of the scripts before are released only as the loop turns.
              await settle();
              for (const paste of pastes) {
                const marked = `${doc.slice(0, from)}⟦${doc.slice(from, to)}⟧${doc.slice(to)}`;
                const script: Script = {
                  name: `${marked} <- ${paste} ${tc ? 'on' : 'off'}`,
                  doc: marked,
                  keys: [{ paste: paste.replaceAll('⏎', '\n') }],
                  tc,
                  expect: {},
                };
                const result = runScript(script);
                try {
                  checkInvariants(result);
                } catch (error) {
                  // A selection that goes in as text (over a marker): what text does is today's.
                  const as = runScript({
                    ...script,
                    keys: [{ paste: paste.replaceAll('⏎', '\n'), plain: true }],
                  });
                  const asText = as.file === result.file;
                  if (asText && as.refusals.length > 0) continue;
                  if (asText && Object.values(invariantProblems(as)).some((f) => f.length > 0)) {
                    continue;
                  }
                  failures.push(`${script.name}: ${(error as Error).message.split('\n')[0]}`);
                }
              }
            }
          }
          expect(failures).toEqual([]);
        }, 60_000);
      }
    }
  }
});
