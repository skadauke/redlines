// @vitest-environment happy-dom
// The walks' findings (`walk.test.ts`, `REDLINES_FUZZ=200`), each as the smallest script that
// shows it. The invariants of the suite are held after every script.
import { describe } from 'vitest';
import { type Script, scriptRows, type Step } from './script.ts';

describe('walk seed 29: an agent’s edit at the very start while the empty paragraph is open', () => {
  scriptRows([
    {
      name: 'prepended, Track Changes off',
      doc: '‸delta *gamma*',
      keys: ['Shift-Enter', { agent: 'The agent wrote this.' }],
      tc: false,
      expect: {
        file: 'The agent wrote this.⏎⏎delta *gamma*',
        caret: 'The agent wrote this.⏎⏎⏎⏎‸delta *gamma*',
      },
    },
    {
      name: 'prepended after taking the first Return back, as the seed has it',
      doc: '‸delta *gamma*',
      keys: [
        'Shift-Enter',
        'Mod-z',
        'Shift-Enter',
        { agent: 'The agent wrote this.' },
        'Shift-ArrowRight',
      ],
      tc: false,
      expect: { file: 'The agent wrote this.⏎⏎delta *gamma*' },
    },
  ]);
});

describe('walk seed 147: a selection that leaves the empty paragraph ends in no hidden text', () => {
  scriptRows([
    {
      name: 'Shift-→ from the empty paragraph after a typed letter, Track Changes on',
      doc: 'alpha‸⏎⏎## text',
      keys: [{ type: 'x' }, 'Shift-Enter', 'Shift-ArrowRight'],
      tc: true,
      expect: { file: 'alpha<ins>x</ins>⏎⏎## text' },
    },
  ]);
});

describe('walk seeds 14 and 170 (lists side by side): the caret ends in no hidden text', () => {
  scriptRows([
    {
      name: 'Backspace after Delete in the first half of a numbered item (seed 14)',
      doc: '2. alpha⏎2. d‸elta plan',
      keys: ['Enter', 'Delete', 'Backspace'],
      tc: true,
      expect: {},
    },
    {
      name: 'Delete at the end of typed text, before the next quoted item (seed 170)',
      doc: '> text⏎> 1) one‸⏎>    more⏎> 1) two',
      keys: [
        { type: 'new words ' },
        'Mod-z',
        'Mod-Shift-z',
        { agent: 'The agent wrote this.' },
        'Delete',
      ],
      tc: true,
      expect: {},
    },
  ]);
});

describe('walk seed 23 (lists side by side): Return at the start of a nested first item of a loose list, tracked', () => {
  // The empty item goes in above the first one, at the end of the parent item's text, with the one
  // blank line that a split's break holds above it. With Track Changes off a loose list also gets a
  // blank line below the new item; tracked, that second blank line would follow the first, and two
  // in a row were written as two splits, the second a marker line in column 0, which ended the
  // parent item (micromark read the sublist as a list of its own). The list is as loose as it was.
  scriptRows([
    {
      name: 'a nested list with a blank line between its items, Track Changes on (the seed)',
      doc: '* plan beta⏎  * ‸note note⏎⏎  * review gamma⏎',
      keys: ['Enter'],
      tc: true,
      expect: { file: '* plan beta<split>⏎⏎  * ⏎  * note note⏎⏎  * review gamma' },
    },
    {
      name: 'the same list with no blank line between its items writes the same form',
      doc: '* plan beta⏎  * ‸note note⏎  * review gamma⏎',
      keys: ['Enter'],
      tc: true,
      expect: { file: '* plan beta<split>⏎⏎  * ⏎  * note note⏎  * review gamma' },
    },
    {
      // The seed's other keys, Backspace, Delete and Shift-Return over the selection, are refused in
      // words, which the walk allows.
      name: 'the seed’s own text: a continuation line, and a loose sublist with a numbered list in it',
      doc: '* note delta⏎* gamma gamma⏎* plan beta⏎  * ‸note note⏎    note delta⏎  * review gamma⏎    2. code plan⏎       delta alpha⏎⏎    2. delta ship⏎       code text⏎',
      keys: ['Enter', 'Shift-ArrowLeft'],
      tc: true,
      expect: {},
    },
    {
      name: 'a numbered nested list, a blank line between its items',
      doc: '1. plan beta⏎   1. ‸note note⏎⏎   2. review gamma⏎',
      keys: ['Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'in a quote',
      doc: '> * plan beta⏎>   * ‸note note⏎>⏎>   * review gamma⏎',
      keys: ['Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'taken back with ⌘Z, and done again',
      doc: '* plan beta⏎  * ‸note note⏎⏎  * review gamma⏎',
      keys: ['Enter', 'Mod-z', 'Mod-Shift-z'],
      tc: true,
      expect: {},
    },
    {
      name: 'Track Changes off writes the blank line below the new item as well',
      doc: '* plan beta⏎  * ‸note note⏎⏎  * review gamma⏎',
      keys: ['Enter'],
      tc: false,
      expect: { file: '* plan beta⏎⏎  * ⏎⏎  * note note⏎⏎  * review gamma⏎' },
    },
  ]);
});

describe('walk-248 seed 1027: Return on the empty line Shift-Return opened, in a file with a ledger', () => {
  // Return on the empty line takes the Shift-Return back (a step of its own) and opens an empty
  // paragraph, and the history joins the Return's step to that one. With Track Changes on, the
  // tracked layer writes the file's ledger again at each of these (here a short one: no note, no
  // people), so the Return replaces it, and its inverse puts it back. Leaving the paragraph takes
  // the Return back outside the history, and the joined step must stay exactly what the take-back
  // of the Shift-Return left: mapped through the Return's inverse, which had put the ledger back,
  // its inverse inserted the new ledger beside the old one, not over it, and Undo ended in a file
  // with two. The heading is what lets the harness leave the paragraph (its caret goes to the
  // file's start, which the block the Return was pressed in doesn't reach).
  const doc = '## café⏎⏎beta ship<del a>⏎x delta‸';
  scriptRows([
    {
      name: 'Shift-Return, then Return, Track Changes on (the seed)',
      doc,
      keys: ['Shift-Enter', 'Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'the same, Track Changes off',
      doc,
      keys: ['Shift-Enter', 'Enter'],
      tc: false,
      expect: {},
    },
    {
      // Up out of the block the Return was pressed in takes the Return back, as leaving does; ⌘Z
      // then gives back the Shift-Return, with one ledger, and ⌘Z again the file as it was.
      name: 'left with ↑, then ⌘Z twice',
      doc,
      keys: ['Shift-Enter', 'Enter', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Mod-z', 'Mod-z'],
      tc: true,
      expect: { file: '## café⏎⏎beta ship<del a>⏎x delta' },
    },
  ]);
});

const FM = '---⏎title: Notes⏎---⏎';
const HEAD = '⏎⏎<!-- redlines⏎version: 1⏎';
const mark = (by: string) => `marks:⏎  k6hg: {by: ${by}, at: 2026-11-01T10:00Z}⏎-->⏎`;
const COMMENT =
  'comments:⏎  k6hg:⏎    by: ada⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->⏎';

describe('walk seed 7 (#257): Return over a selection, with a closer between it and the Return', () => {
  // The Return lands after the closer, so the history can't join it to the deletion by adjacency:
  // the record of Returns must not take it for joined, nor Undo for two steps.
  const rows = (front: string, tail: string) =>
    [
      ['a highlight closer, Track Changes off', 'hl', mark('ada'), false],
      ['a comment closer, Track Changes off', 'cmt', COMMENT, false],
      ['another person’s insertion closer, Track Changes off', 'ins', mark('bo'), false],
      ['a highlight closer, Track Changes on', 'hl', mark('ada'), true],
    ].map(([name, kind, ledger, tc]) => ({
      name: `${name}${tail}`,
      doc: `${front}x <!--${kind} k6hg-->abc‸<!--/k6hg-->${HEAD}${ledger}`,
      keys: ['Shift-ArrowLeft', 'Enter'] satisfies Step[],
      tc: tc as boolean,
      expect: {},
    }));
  scriptRows(rows(FM, ''));
  scriptRows(rows('', ', no front matter'));
  scriptRows([
    {
      name: '⌘Z gives the text back exactly (the invariants redo it, too)',
      doc: `${FM}x <!--hl k6hg-->abc‸<!--/k6hg-->${HEAD}${mark('ada')}`,
      keys: ['Shift-ArrowLeft', 'Enter', 'Mod-z'],
      tc: false,
      expect: { file: `${FM}x <!--hl k6hg-->abc<!--/k6hg-->` },
    },
  ]);
});

describe('walk seed 1326 (#292): Return in front of a pending deletion that starts an item’s text, tracked', () => {
  // Delete at the start of an item's text writes the deletion of its first character as the marker
  // alone after the item's marker, the rest of the text on the next line (format §3.3), which the
  // block reading takes for an HTML block that holds only a marker. Return there opened an empty
  // paragraph inside the item, a blank line in front of the marker, which the file reads as a
  // paragraph of the item and the newest view as text after the list: the newest view read
  // `<li></li>` and a paragraph outside, the file `<li><p>…</p></li>`. It is Return at the start of
  // the item's text: an empty item above, the item keeping its pending deletion.
  scriptRows([
    {
      name: 'the walk: Delete, ←, Return at the start of a numbered item (seed 1326)',
      doc: '1) ship⏎2) ‸alpha delta plan',
      keys: ['Delete', 'ArrowLeft', 'Enter'],
      tc: true,
      expect: { file: '1) ship⏎2) <split>⏎3) <del a>⏎   lpha delta plan' },
    },
    {
      name: 'a bullet item',
      doc: '- ship⏎- ‸alpha delta plan',
      keys: ['Delete', 'ArrowLeft', 'Enter'],
      tc: true,
      expect: { file: '- ship⏎- <split>⏎- <del a>⏎  lpha delta plan' },
    },
    {
      name: 'the item is the first of its list, under text',
      doc: 'Text.⏎⏎- ‸alpha delta plan⏎- beta',
      keys: ['Delete', 'ArrowLeft', 'Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'a nested item',
      doc: '- ship⏎  - ‸alpha delta plan',
      keys: ['Delete', 'ArrowLeft', 'Enter'],
      tc: true,
      expect: {},
    },
    {
      name: 'another person’s deletion starts the text',
      doc: '- ship⏎- ‸<del a>lpha delta plan',
      keys: ['Enter'],
      tc: true,
      others: 'bo',
      expect: {},
    },
  ]);
});

describe('walk seed 1141 (#292): Delete over the only character of a paragraph’s first line', () => {
  // The paragraph the Return made starts with `a`, a line of its own, and Delete took the letter and
  // left an empty first line: two blank lines in a row in the file, a stray blank line. The line goes
  // with its break, as the format's own deletion of a whole line does (`<del a⏎>`).
  const rows = (tc: boolean): Script[] => [
    {
      name: `the walk: ←, Return in the word, Delete (seed 1141), Track Changes ${tc ? 'on' : 'off'}`,
      doc: 'note ship⏎===⏎⏎ship ship delta‸⏎ship gamma',
      keys: ['ArrowLeft', 'Enter', 'Delete'],
      tc,
      expect: tc ? {} : { file: 'note ship⏎===⏎⏎ship ship delt⏎⏎ship gamma' },
    },
    {
      name: `Backspace after the letter, Track Changes ${tc ? 'on' : 'off'}`,
      doc: 'one⏎⏎a‸⏎two',
      keys: ['Backspace'],
      tc,
      expect: tc ? { caret: 'one⏎⏎<del a⏎>⏎⏎‸two' } : { file: 'one⏎⏎two', caret: 'one⏎⏎‸two' },
    },
    {
      name: `in an item, and in a quote, Track Changes ${tc ? 'on' : 'off'}`,
      doc: '- ‸a⏎  two⏎⏎> a⏎> three',
      keys: ['Delete'],
      tc,
      expect: tc ? {} : { file: '- two⏎⏎> a⏎> three' },
    },
    {
      name: `a letter that isn’t alone on its line stays the plain edit, Track Changes ${tc ? 'on' : 'off'}`,
      doc: 'one⏎⏎‸ab⏎two',
      keys: ['Delete'],
      tc,
      expect: tc ? {} : { file: 'one⏎⏎b⏎two' },
    },
    {
      name: `⌘Z gives the line back, Track Changes ${tc ? 'on' : 'off'}`,
      doc: 'one⏎⏎‸a⏎two',
      keys: ['Delete', 'Mod-z'],
      tc,
      expect: { file: 'one⏎⏎a⏎two', caret: 'one⏎⏎‸a⏎two' },
    },
  ];
  scriptRows([...rows(false), ...rows(true)]);
});

describe('#439: getDoc() is the document with the open item taken back, as it stands', () => {
  // Return then Tab at the end of an item makes the empty item `- ` an empty nested item under the
  // item's text, which the file can't hold (it is open: out of the file). With Track Changes on the
  // take-back is the rejection of the Return's split with its ledger entry (`itemRemoval`), and
  // there were two faults in it. `getDoc()` moved the live ledger's range through the take-back,
  // which left it in the body, and gave the text twice (`- onePara.- onePara.`), which ⌘S would have
  // saved; and the format read the nested bullet as the underline of the text above it, so that the
  // rejection joined the next paragraph into it (`- onePara.`). Opening an item and leaving it is
  // no edit: each of the rows ends in the file it started from.
  scriptRows([
    {
      name: 'Return, Tab at the end of an item before a paragraph (the issue)',
      doc: '- one‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- one⏎⏎Para.' },
    },
    {
      name: 'the same, Track Changes off',
      doc: '- one‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: false,
      expect: { file: '- one⏎⏎Para.' },
    },
    {
      name: 'at the end of the file',
      doc: '- one‸',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- one' },
    },
    {
      name: 'an item after it, tight',
      doc: '- one‸⏎- two',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- one⏎- two' },
    },
    {
      name: 'a numbered step, a quote after it',
      doc: '1. one‸⏎⏎> quote',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '1. one⏎⏎> quote' },
    },
    {
      name: 'a nested item, a paragraph after the list',
      doc: '- a⏎  - b‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- a⏎  - b⏎⏎Para.' },
    },
    {
      name: 'three levels down',
      doc: '- a⏎  - b⏎    - c‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- a⏎  - b⏎    - c⏎⏎Para.' },
    },
    {
      name: 'a numbered parent of two digits',
      doc: '10. a⏎    1. b‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '10. a⏎    1. b⏎⏎Para.' },
    },
    {
      name: 'a bullet under a numbered step',
      doc: '1. a⏎   - b‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '1. a⏎   - b⏎⏎Para.' },
    },
    {
      name: 'in a quote',
      doc: '> - one‸⏎>⏎> Para.',
      keys: ['Enter', 'Tab'],
      tc: false,
      expect: { file: '> - one⏎>⏎> Para.' },
    },
    {
      name: 'after front matter',
      doc: '---⏎a: b⏎---⏎⏎- one‸⏎⏎Para.',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '---⏎a: b⏎---⏎⏎- one⏎⏎Para.' },
    },
    {
      name: 'a ledger already there: a pending change of another person elsewhere',
      doc: '- one‸⏎⏎Para <del x>',
      others: 'bo',
      keys: ['Enter', 'Tab'],
      tc: true,
      expect: { file: '- one⏎⏎Para <del x>' },
    },
    {
      name: 'Return, Tab, a letter, ⌘Z twice',
      doc: '- one‸⏎⏎Para.',
      keys: ['Enter', 'Tab', { type: 'x' }, 'Mod-z', 'Mod-z'],
      tc: true,
      expect: {},
    },
  ]);

  // The ledger the take-back reads again: a file that had none when Track Changes was off, and got
  // one with the first Return. The take-back from the record gives back the file as it was, with
  // no ledger, and the live ledger's range, moved through it, lay in the body: the text came out
  // twice, for the open item and for the open empty line alike.
  scriptRows([
    {
      name: 'text typed with Track Changes off, then Return and Tab with it on',
      doc: '- one‸⏎⏎Para.',
      keys: [{ type: 'x' }, { tracking: true }, 'Enter', 'Tab'],
      tc: false,
      expect: { file: '- onex⏎⏎Para.' },
    },
    {
      name: 'the open empty line of Shift-Return, at the end of the file',
      doc: 'Para‸',
      keys: [{ type: 'x' }, { tracking: true }, 'Shift-Enter'],
      tc: false,
      expect: { file: 'Parax' },
    },
    {
      name: 'the open empty line of Shift-Return, a paragraph after it',
      doc: 'Para‸⏎⏎Next.',
      keys: [{ type: 'x' }, { tracking: true }, 'Shift-Enter'],
      tc: false,
      expect: { file: 'Parax⏎⏎Next.' },
    },
  ]);
});

describe('#440: Return twice at the end of a nested item whose marker is another kind than its parent’s', () => {
  // The second Return moves the empty item up a level: its line takes its parent's syntax. With
  // Track Changes on the item is the author's own pending split's, and the new syntax went over
  // the marker as typed text: the format took the break away with the old marker and wrote the new
  // one at the end of the text above (`1. a⏎   - b<ins>2. </ins>`), one item with the number in
  // its text. Now the edit of the item's line is final, as Tab's is: the split stays, the new
  // syntax is its line.
  const THEIRS =
    "Another person's pending change made this item. Accept or reject it before moving it out of its list.";
  const OFF =
    "This edit can't be made with Track Changes off without changing other text, or the changes and comments the file keeps. Turn on Track Changes, or accept or reject any changes next to it first.";
  const rows = (tc: boolean): Script[] => {
    const mode = `Track Changes ${tc ? 'on' : 'off'}`;
    const brk = tc ? '<split>⏎' : '⏎';
    // A loose list's break holds its blank line.
    const loose = tc ? '<split>⏎⏎' : '⏎⏎';
    return [
      {
        name: `a bullet under a numbered step (the issue), ${mode}`,
        doc: '1. a⏎   - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: {
          file: `1. a⏎   - b${brk}2. `,
          caret: `1. a⏎   - b${brk}2. ‸`,
          newest: '1. a⏎   - b⏎2. ',
          original: tc ? '1. a⏎   - b' : '1. a⏎   - b⏎2. ',
        },
      },
      {
        name: `with an item after it, ${mode}`,
        doc: '1. a⏎   - b‸⏎2. c',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1. a⏎   - b${brk}2. ⏎2. c`, caret: `1. a⏎   - b${brk}2. ‸⏎2. c` },
      },
      {
        name: `a numbered item under a bullet, ${mode}`,
        doc: '- a⏎  1. b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `- a⏎  1. b${brk}- `, caret: `- a⏎  1. b${brk}- ‸` },
      },
      {
        name: `a bullet of another character, ${mode}`,
        doc: '- a⏎  * b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `- a⏎  * b${brk}- `, caret: `- a⏎  * b${brk}- ‸` },
      },
      {
        name: `a task item keeps its box, ${mode}`,
        doc: '1. a⏎   - [ ] b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1. a⏎   - [ ] b${brk}2. [ ] `, caret: `1. a⏎   - [ ] b${brk}2. [ ] ‸` },
      },
      {
        name: `Backspace right after puts the empty item back, ${mode}`,
        doc: '1. a⏎   - b‸',
        keys: ['Enter', 'Enter', 'Backspace'],
        tc,
        expect: { file: `1. a⏎   - b${brk}   - `, caret: `1. a⏎   - b${brk}   - ‸` },
      },
      {
        name: `⌘Z twice leaves nothing of it, ${mode}`,
        doc: '1. a⏎   - b‸',
        keys: ['Enter', 'Enter', 'Mod-z', 'Mod-z'],
        tc,
        expect: { file: '1. a⏎   - b', caret: '1. a⏎   - b‸' },
      },
      {
        name: `a loose nested list, the last item: the break holds the blank line, ${mode}`,
        doc: '1. a⏎   - b⏎⏎   - c‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: {
          file: `1. a⏎   - b⏎⏎   - c${loose}2. `,
          caret: `1. a⏎   - b⏎⏎   - c${loose}2. ‸`,
        },
      },
      {
        name: `a loose nested list, an item after the blank line, ${mode}`,
        doc: '1. a⏎   - b‸⏎⏎   - c',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1. a⏎   - b${loose}2. ⏎⏎   - c` },
      },
      {
        name: `a numbered item under a bullet, loose, ${mode}`,
        doc: '- a⏎  1. b⏎⏎  2. c‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `- a⏎  1. b⏎⏎  2. c${loose}- ` },
      },
      {
        name: `an item of two paragraphs, a tight item after it, ${mode}`,
        doc: '1. S⏎   - a⏎⏎     more⏎   - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1. S⏎   - a⏎⏎     more⏎   - b${loose}2. ` },
      },
      {
        name: `a number that differs from its parent's, ${mode}`,
        doc: '3. a⏎   1. b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `3. a⏎   1. b${brk}4. ` },
      },
      {
        name: `three levels, up one, ${mode}`,
        doc: '1. a⏎   - b⏎     1. c‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1. a⏎   - b⏎     1. c${brk}   - ` },
      },
      {
        name: `in a quote, ${mode}`,
        doc: '> 1. a⏎>    - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `> 1. a⏎>    - b${brk}> 2. ` },
      },
      {
        name: `a parent of two digits, ${mode}`,
        doc: '10. a⏎    - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `10. a⏎    - b${brk}11. ` },
      },
      {
        name: `a parent with a parenthesis, ${mode}`,
        doc: '1) a⏎   - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1) a⏎   - b${brk}2) ` },
      },
      {
        name: `a parent with two spaces after its marker, ${mode}`,
        doc: '1.  a⏎    - b‸',
        keys: ['Enter', 'Enter'],
        tc,
        expect: { file: `1.  a⏎    - b${brk}2.  ` },
      },
      {
        name: `typing in the new item, ${mode}`,
        doc: '1. a⏎   - b‸',
        keys: ['Enter', 'Enter', { type: 'c' }],
        tc,
        expect: tc
          ? { file: '1. a⏎   - b<ins><split>⏎2. c</ins>', newest: '1. a⏎   - b⏎2. c' }
          : { file: '1. a⏎   - b⏎2. c' },
      },
    ];
  };
  scriptRows([
    ...rows(false),
    ...rows(true),
    // The caret anywhere in the item's line (a click puts it there): the line ends the same, the caret
    // at its end.
    ...[
      ['‸   - ', 'at the start of the line'],
      [' ‸  - ', 'in the indentation'],
      ['   ‸- ', 'in front of the marker'],
      ['   -‸ ', 'after the marker'],
    ].map(([line, where]): Script => ({
      name: `the caret ${where} of the empty item: Track Changes on`,
      doc: `1. a⏎   - b<split>⏎${line}`,
      keys: ['Enter'],
      tc: true,
      expect: { file: '1. a⏎   - b<split>⏎2. ', caret: '1. a⏎   - b<split>⏎2. ‸' },
    })),
    {
      name: 'a file reopened with the split pending, the caret in its item: the same, Track Changes on',
      doc: '1. a⏎   - b<split>⏎   - ‸',
      keys: ['Enter'],
      tc: true,
      expect: { file: '1. a⏎   - b<split>⏎2. ', caret: '1. a⏎   - b<split>⏎2. ‸' },
    },
    {
      name: 'a file reopened with the split pending: refused, Track Changes off, in words',
      doc: '1. a⏎   - b<split>⏎   - ‸',
      keys: ['Enter'],
      tc: false,
      expect: { refusal: OFF },
    },
    {
      name: 'the split is another person’s: refused in words, Track Changes on',
      doc: '1. a⏎   - b<split>⏎   - ‸',
      others: 'bo',
      keys: ['Enter'],
      tc: true,
      expect: { refusal: THEIRS },
    },
  ]);
});

describe('walk seed 331 of the lists side by side (#598): Return at the start of a lazy line the substitution holds', () => {
  scriptRows([
    {
      name: 'Backspace outdents the lazy line of a loose item, Return is written as a replacement, Track Changes on',
      doc: '* a a⏎⏎* a a⏎  ‸review a',
      keys: ['Backspace', 'Enter'],
      tc: true,
      expect: { newest: '* a a⏎⏎* a a⏎⏎* review a' },
    },
    {
      name: 'the same with Track Changes off writes the new item',
      doc: '* a a⏎⏎* a a⏎  ‸review a',
      keys: ['Backspace', 'Enter'],
      tc: false,
      expect: {},
    },
    // The adversarial review's finding: where the break replaces the line break and the indent of
    // the line (the caret at its start, or a key before it took text), the tracked layer writes the
    // split at the end of the line before, which is sound, and no refusal applies.
    ...(
      [
        [
          'a typed change at the end of the item, → and Return',
          '- one‸⏎  more',
          [{ type: 'x' }, 'ArrowRight', 'Enter'],
        ],
        [
          'the same in a numbered list',
          '1. one‸⏎   more⏎2. two',
          [{ type: 'x' }, 'ArrowRight', 'Enter'],
        ],
        [
          'Backspace at the end of the item, → and Return',
          '- one‸⏎  more',
          ['Backspace', 'ArrowRight', 'Enter'],
        ],
        ['Delete after the indent, then Return', '- one⏎  ‸more', ['Delete', 'Enter']],
        ['Delete at a quoted item, then Return', '> - one⏎> ‸- two', ['Delete', 'Enter']],
      ] as const
    ).map(([name, doc, keys]) => ({
      name: `${name}, Track Changes on`,
      doc,
      keys: [...keys] as Step[],
      tc: true,
      expect: {},
    })),
  ]);
});

describe('walk seed 586 of the lists side by side (#602): an agent’s edit while an item opened by Return is open', () => {
  // The depth run of #586 found a file that took the open item with the agent's edit and wrote the
  // closer at the start of a quote line, which turned the next item into code. It holds on main
  // now (seed 586 and its reduction pass at `REDLINES_FUZZ=600`); these rows keep it so, with the
  // typed text of the seed and without it. A second Return in the open item is #599's shape.
  const doc = '>   * a a⏎>     + a ship‸⏎>⏎>     + a a';
  const agent = { agent: 'The agent wrote this.' };
  scriptRows([
    { name: 'Return, then the agent’s edit', doc, keys: ['Enter', agent], tc: true, expect: {} },
    {
      name: 'text typed, Return, then the agent’s edit',
      doc,
      keys: [{ type: 'x' }, { type: 'new words ' }, 'Enter', agent],
      tc: true,
      expect: {},
    },
    {
      name: 'Return, the agent’s edit, then Backspace takes the open item back',
      doc,
      keys: ['Enter', agent, 'Backspace'],
      tc: true,
      expect: {},
    },
  ]);
});

describe('walk seed 201 (#1117): Undo of an agent’s edit that took the open empty paragraph back', () => {
  // An agent's edit that comes down on the open empty paragraph takes it back in its own step, which
  // Undo gives back whole: the empty paragraph is open again, the caret in the block Return was
  // pressed in. It came back as two blank lines in the file, with nothing open, and the caret at the
  // start of the document (where the agent's text changed).
  const agent = { agent: 'The agent wrote this.' };
  scriptRows([
    {
      name: 'Return at the start of a paragraph, the agent’s edit, Undo',
      doc: 'alpha⏎⏎‸beta',
      keys: ['Enter', agent, 'Mod-z'],
      tc: true,
      expect: {},
    },
    {
      name: 'the same, Track Changes off',
      doc: 'alpha⏎⏎‸beta',
      keys: ['Enter', agent, 'Mod-z'],
      tc: false,
      expect: {},
    },
    {
      name: 'the same, Undo and Redo',
      doc: 'alpha⏎⏎‸beta',
      keys: ['Enter', agent, 'Mod-z', 'Mod-Shift-z'],
      tc: true,
      expect: {},
    },
    {
      name: 'in the second paragraph of an item, whose text starts with a space (the seed)',
      doc: '+ ship note delta alpha⏎⏎   ‸gamma code note',
      keys: ['Enter', { decide: 'reject' }, agent, 'Mod-Shift-z', 'Shift-ArrowLeft'],
      tc: true,
      expect: {},
    },
  ]);
});

describe('walk seed 294 (#1117): a decision that ends beside the open empty paragraph’s blank lines', () => {
  // The rejected insertion ends on the line above the blank lines the open paragraph stands among,
  // which it doesn't touch: what it left of them and the open line's own made three blank lines in
  // the file, once the paragraph was taken back. The decision takes the paragraph back too.
  scriptRows([
    {
      name: 'Shift-Return, Return, the insertion rejected (the seed, without its last two keys)',
      doc: '## ship text ship‸⏎⏎',
      keys: ['Shift-Enter', 'Enter', { decide: 'reject' }],
      tc: true,
      expect: { file: '## ship text ship⏎⏎' },
    },
    {
      name: 'then Return and a letter (the seed)',
      doc: '## ship text ship‸⏎⏎',
      keys: ['Shift-Enter', 'Enter', { decide: 'reject' }, 'Enter', { type: 'x' }],
      tc: true,
      expect: {},
    },
  ]);
});

describe('a decision on the line above the open empty paragraph keeps it open (#1117)', () => {
  // A decision that ends at the end of the line above the blank lines, and leaves as many of them
  // as there were, takes nothing back: the paragraph stays open, the caret in it.
  const rows = (
    [
      ['in a paragraph', 'alpha‸⏎⏎beta', 'alphax⏎⏎‸⏎⏎beta', 'alpha⏎⏎‸⏎⏎beta'],
      ['in a quote', '> q‸⏎>⏎> r', '> qx⏎>⏎> ‸⏎>⏎> r', '> q⏎>⏎> ‸⏎>⏎> r'],
      ['after a heading', '## head‸⏎⏎beta', '## headx⏎⏎‸⏎⏎beta', '## head⏎⏎‸⏎⏎beta'],
    ] as const
  ).flatMap(([name, doc, accepted, rejected]) => [
    {
      name: `${name}, accepted`,
      doc,
      keys: [{ type: 'x' }, 'Enter', { decide: 'accept' }] as Step[],
      tc: true,
      expect: { caret: accepted },
    },
    {
      name: `${name}, rejected`,
      doc,
      keys: [{ type: 'x' }, 'Enter', { decide: 'reject' }] as Step[],
      tc: true,
      expect: { caret: rejected },
    },
  ]);
  scriptRows(rows);
});

describe('walk seed 207 (#1117): ⌥↓ in the new text of a substitution that holds the whole quote', () => {
  // The substitution's opener stands before the paragraph in the file, and went with it, out of the
  // quote's text: the list that stayed was left outside the substitution, and the quote ended at the
  // opener, so that micromark read two quotes where the newest view has one.
  scriptRows([
    {
      name: 'Tab, Return, Tab, →, ⌥↓ (the seed)',
      doc: '> ship plan text⏎>⏎> - ‸ship gamma⏎>   - delta review',
      keys: ['Tab', 'Enter', 'Tab', 'ArrowRight', 'Alt-ArrowDown'],
      tc: true,
      // The first Tab is the first item of its list, which nothing can go under.
      expect: {
        refusal: 'The first item has no item above it to go under.',
      },
    },
  ]);
});

describe('walk seed 222 (#1117): Backspace at the first item of a nested list in a quote, in a change of its own', () => {
  // The item's line starts with the quote's marker: the plain edit that takes it up a level put the
  // parent's indentation, `> `, at the start of the line, in front of that marker, which made a
  // quote inside the quote and the item a line of it.
  scriptRows([
    {
      name: 'Tab, Return, ⌥↑, Backspace (the seed)',
      doc: '> 2. delta alpha⏎> 2. gamma gamma⏎>    ‸alpha gamma⏎>    + plan code',
      keys: ['Tab', 'Enter', 'Alt-ArrowUp', 'Backspace', 'Tab'],
      tc: true,
      expect: {},
    },
  ]);
});

// The moves of #1512 (the mover's own edits in her copy are marks of their own, format §3.14) at
// `REDLINES_FUZZ=300` (#1463). Seeds 186 and 24 set the move's halves and splits apart: the sampler
// now takes them as one decision, as either half decides the whole move. Seed 265: Ada's insertion
// at the start of an item's text in her copy, its opener on the line before, between two pieces of
// the move's insertion: deciding it left the move's closer at the start of the item's text, and
// acceptAll was refused. The move's closer and opener around it go in the same decision now.
describe('walk seeds 186, 24 and 265 (fuzz 300): a moved copy edited by the mover', () => {
  scriptRows([
    {
      name: 'seed 186, Tab and ⌥↑ ⌥↓ with the list keys',
      doc: '> plan code review alpha⏎> ship plan code⏎text alpha⏎> - delta ship⏎>   - text code⏎⏎<div>⏎alpha alpha plan⏎</div>⏎⏎> text note code note‸⏎> delta gamma note⏎code delta⏎> - gamma ship⏎>   - delta review⏎⏎## delta gamma review⏎⏎> beta alpha text note⏎> beta alpha code⏎>⏎> - code delta⏎>   - code code⏎⏎```⏎code plan⏎    alpha text beta⏎```⏎⏎1. delta review review gamma plan note⏎2. plan gamma review gamma code⏎note text⏎  note delta gamma⏎   > beta note gamma beta⏎  + beta alpha beta⏎⏎    ```⏎        plan delta⏎    ```⏎    - gamma text review gamma⏎⏎          plan gamma review⏎          plan ship⏎  - review delta beta alpha⏎    code beta delta⏎        review note note delta note⏎⏎    ```⏎        note plan⏎    ```⏎⏎delta plan plan plan beta⏎      plan review gamma⏎      gamma code alpha alpha⏎',
      // The seed's Tabs after it are refused (the first item of a list), and change nothing.
      keys: ['Alt-ArrowDown', { type: 'x' }],
      tc: true,
      expect: {},
    },
    {
      name: 'seed 24, lists side by side',
      doc: '- beta gamma⏎- review delta⏎  plan review⏎⏎2. review beta⏎   note code⏎⏎2. gamma note⏎⏎note text plan⏎⏎* text note⏎* review beta⏎⏎code note text⏎* code review⏎  1) text beta⏎     * beta ship⏎       text plan⏎  1) alpha review⏎     note beta⏎⏎review gamma note⏎1. gamma review⏎   code ship⏎gamma review gamma⏎⏎1. alpha beta⏎1. review plan⏎⏎1) note gamma⏎   gamma gamma⏎1) review review⏎⏎2. note alpha⏎⏎- text delta⏎  code review⏎- beta gamma⏎  review plan⏎⏎- gamma beta⏎  code beta⏎- text delta⏎1. plan delta⏎1. plan ship⏎   ship plan⏎⏎1. plan ship⏎   code note⏎   - beta gamma⏎     delta ship⏎   - plan beta⏎     note delta⏎⏎alpha ship delta‸⏎',
      keys: ['Alt-ArrowDown', { decide: 'reject' }, 'Alt-ArrowUp', 'Backspace', 'Tab'],
      tc: true,
      expect: {},
    },
    {
      name: 'seed 265, Tab and ⌥↑ ⌥↓ over lists side by side',
      doc: '> 1. text code⏎>    note alpha⏎> 1. beta review⏎> 1. code code⏎> 1. alpha alpha⏎>    review note⏎> 1. ship ship⏎>⏎> 1. gamma text⏎> 1. delta beta⏎>    plan note⏎> code code text⏎⏎note delta text⏎⏎1. delta gamma⏎1. gamma beta⏎   text ship⏎⏎⏎1) text text⏎1) ship note⏎   beta gamma⏎   1) alpha beta⏎⏎⏎code note text⏎⏎code code gamma⏎⏎- alpha text⏎  review delta⏎- gamma delta⏎⏎  * code beta⏎    - plan code⏎      note gamma⏎⏎- gamma plan⏎  alpha delta⏎⏎plan review ship⏎⏎- review alpha⏎- ship beta⏎⏎note plan beta⏎⏎> text delta plan⏎> 2. note delta⏎>    review alpha⏎>⏎> 2. code alpha⏎> 2. beta ship⏎⏎* delta code⏎  delta alpha⏎⏎gamma beta gamma⏎1. text code⏎⏎1. text gamma⏎   alpha text⏎1. alpha gamma⏎⏎   * delta plan⏎1) alpha beta⏎1) alpha review⏎   review plan‸⏎   1. ship plan⏎1) code code⏎   note plan⏎',
      keys: ['Alt-ArrowDown', 'ArrowRight', 'Tab', { type: 'new words ' }, 'Alt-ArrowDown'],
      tc: true,
      // The walk's document has stray blank lines of its own, which the walk holds it to no more than.
      skip: { 'stray-blank-line': 'the start document has them' },
      expect: {
        refusal: 'The first item has no item above it to go under.',
      },
    },
  ]);
});

// #1821 (walk seed 583 of lane W25's selection walks): Undo after Shift-Return over a selection
// gives back the state before the key. The key deletes the selection, then writes the line break,
// one step to undo. Where Track Changes refused the hard break (after another person's comment at
// the end of an item's text) its other form, a new item, was a step of its own; and where the
// tracked layer widened the deletion over the items, the history closed the deletion's step to the
// break. Undo took back the break alone.
const COMMENTED =
  '1. ‸a <!--cmt zb6x-->b<!--/zb6x--> c⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada Lovelace}⏎  bo: {name: Bo Chen}⏎comments:⏎  zb6x:⏎    by: bo⏎    at: 2026-10-13T22:40Z⏎    text: |-⏎      A note.⏎-->⏎';
/** The document of lane W26's selection walk 112: the deletion over two items is widened. */
const WIDENED =
  '1. éclair <!--cmt qcwj--> <!--hl jcdn--><!--del qjg4 alpha--> alpha 😀\n   éclair alpha delta<!--/jcdn--> <!--cmt nj5c-->👨‍👩‍👧<!--/nj5c--> <!--ins cmf5-->alpha <!--cmt rbbs-->alpha<!--/cmf5--> a-b<!--/rbbs--> <sup>*beta*</sup>‸\n2. delta <!--ins frjm-->a-b gamma a-b beta <!--cmt c8fd--><!--/frjm--> :smile::tent: <!--ins njnr--><!--del p38h 😀 café line\\nbreak--><!--/njnr--> <!--cmt bcrm-->_42_ <!--hl rpgr--><!--cmt hs6d--><!--del ksf2 x x--> 42 ❤️alpha<!--/hs6d--> <!--cmt vzxj--><!--hl w4vm-->gamma x<!--/w4vm--> <!--cmt wfkt-->\\<sup>a-b</sup><!--/wfkt--><!--/vzxj--> <!--sub z86d gamma éclair {\\{y}}-->a-b alpha delta <!--cmt dfm3-->😀 gamma **<sub>delta</sub>**<!--/dfm3--><!--/z86d--><!--/rpgr--><!--/bcrm--> <sub class="s">gamma</sub> beta\n\n1. delta 😀 a-b\n   café\n2. café <sup>a-b a-b</sup> <!--sub dnmd x-->delta<!--/dnmd--> <!--cmt zz9s-->\\*literal\\* <!--cmt m34p--> gamma café<!--/zz9s-->\n\n<!-- redlines\n# If git shows a merge conflict in this block, keep both sides. The order of entries doesn\'t matter.\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\nmarks:\n  jcdn: {by: claude-ada, at: 2026-10-13T22:30Z}\n  qjg4: {by: claude-ada, at: 2026-10-13T22:30Z}\n  cmf5: {by: bo, at: 2026-10-13T22:30Z}\n  frjm: {by: claude-ada, at: 2026-10-13T22:30Z}\n  njnr: {by: claude-ada, at: 2026-10-13T22:30Z}\n  p38h: {by: bo, at: 2026-10-13T22:30Z}\n  rpgr: {by: bo, at: 2026-10-13T22:30Z}\n  ksf2: {by: bo, at: 2026-10-13T22:30Z}\n  w4vm: {by: ada, at: 2026-10-13T22:30Z}\n  z86d: {by: bo, at: 2026-10-13T22:30Z}\n  dnmd: {by: ada, at: 2026-10-13T22:30Z}\ncomments:\n  qcwj:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      gamma\n    text: |-\n      A note.\n  nj5c:\n    by: bo\n    at: 2026-10-13T22:40Z\n    text: |-\n      Is this back\\slash?\n  rbbs:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    text: |-\n      A note.\n  c8fd:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      éclair éclair\n    text: |-\n      Is this back\\slash?\n  bcrm:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    text: |-\n      Is this q\\|r?\n  hs6d:\n    by: ada\n    at: 2026-10-13T22:40Z\n    text: |-\n      A note.\n  vzxj:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      gamma\n    text: |-\n      A note.\n  wfkt:\n    by: ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      gamma\n    text: |-\n      Is this \\x60c\\x60?\n  dfm3:\n    by: bo\n    at: 2026-10-13T22:40Z\n    quote: |-\n      a-b gamma\n    text: |-\n      A note.\n  zz9s:\n    by: claude-ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      42 😀\n    text: |-\n      A note.\n  m34p:\n    by: ada\n    at: 2026-10-13T22:40Z\n    quote: |-\n      éclair\n    text: |-\n      Is this q\\|r?\n-->\n';
describe('#1821: Undo after Shift-Return over a selection gives the state back', () => {
  scriptRows(
    [true, false].flatMap((tc): Script[] => [
      {
        name: `to the end of an item that ends in another person's comment, Track Changes ${tc ? 'on' : 'off'}`,
        doc: COMMENTED,
        keys: [{ type: 'x' }, 'Shift-ArrowDown', 'Shift-Enter', 'Mod-z'],
        tc,
        expect: {},
      },
      {
        name: `a deletion over two items that the tracked layer widens, Track Changes ${tc ? 'on' : 'off'}`,
        doc: WIDENED,
        keys: ['Shift-ArrowUp', 'Shift-ArrowDown', 'Shift-Enter'],
        tc,
        expect: {},
      },
      {
        name: `across two items, Track Changes ${tc ? 'on' : 'off'}`,
        doc: '1. a <ins>b</ins> c‸⏎2. d <ins>e</ins> f',
        keys: ['Shift-ArrowDown', 'Shift-Enter', 'Mod-z'],
        tc,
        expect: {},
      },
      {
        name: `across two items, from the line above, Track Changes ${tc ? 'on' : 'off'}`,
        doc: '1. a <ins>b</ins> c‸⏎2. d <ins>e</ins> f',
        keys: ['Shift-ArrowUp', 'Shift-ArrowDown', 'Shift-Enter'],
        tc,
        expect: {},
      },
    ]),
    // The widened deletion writes the other people's marks of two items again: seconds.
    180_000,
  );
});
