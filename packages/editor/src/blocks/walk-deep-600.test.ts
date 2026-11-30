// @vitest-environment happy-dom
// Walk seeds of the deep run at `REDLINES_FUZZ=600` (#1321, run 44479872847), each as the smallest
// script that shows it. The invariants of the suite are held after every script.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe('walk seed 408: Return before the text of indented code indented past its four columns', () => {
  scriptRows([
    {
      // The code's text starts with spaces of its own: they are no line of the code, and a line
      // break there wrote a line of white space above it, a second blank line in the file.
      name: 'at the start of its first line, after a heading',
      doc: '## alpha alpha ship⏎⏎        ‸beta ship',
      keys: ['Enter'],
      tc: false,
      expect: { file: '## alpha alpha ship⏎⏎        beta ship' },
    },
    {
      name: 'then Shift-Tab, in the empty paragraph above it',
      doc: '## alpha alpha ship⏎⏎        ‸beta ship',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: { file: '## alpha alpha ship⏎⏎        beta ship' },
    },
    {
      name: 'in those spaces',
      doc: '## alpha⏎⏎      ‸  beta ship',
      keys: ['Enter'],
      tc: false,
      expect: { file: '## alpha⏎⏎        beta ship' },
    },
  ]);
});

describe("walk seed 405: an item indented from the margin, its lines' column", () => {
  scriptRows([
    {
      // `  1. ` puts the item's text at the fifth column: the lines under it are in the item from
      // there. Shift-Tab on a line of a fence in it took three spaces, the marker's width, and the
      // line left the item, a fence of its own that took the next item in as code.
      name: 'Shift-Tab on the last line of an unclosed fence in it',
      doc: '  1. code gamma⏎      ```⏎      ```x‸⏎1. ship beta',
      keys: ['Shift-Tab'],
      tc: false,
      expect: { file: '  1. code gamma⏎      ```⏎     ```x⏎1. ship beta' },
    },
    {
      name: 'the walk: ⌥↑ that puts it first, a letter, Shift-Tab',
      doc: '1. ship beta review beta code⏎  1. code gamma code code note⏎      ```⏎      ```‸',
      keys: ['Alt-ArrowUp', { type: 'x' }, 'Shift-Tab'],
      tc: false,
      expect: {},
    },
  ]);
});

describe('walk seed 376: Shift-Return at the end of a paragraph, taken back, then ⌘Z', () => {
  scriptRows([
    {
      // ⌘Z gives the empty line back without the record of the Shift-Return, so the line is taken
      // out of the file by what it holds: the hard break, the no-break space, and the split.
      name: "at the end of another person's insertion",
      doc: 'café <ins>delta éclair x <del x></ins>‸',
      keys: ['Shift-Enter', 'Backspace', 'Mod-z'],
      tc: true,
      others: 'bo',
      expect: { file: 'café <ins>delta éclair x <del x></ins>' },
    },
    {
      // Another insertion on the line, which holds markers of its own: it isn't the one that holds
      // the break, and rejecting it took its text out of the file.
      name: 'with an insertion that holds markers earlier on the line',
      doc: 'café <ins><sub éclair> café</sub> alpha</ins> <ins>delta x <del x></ins>‸',
      keys: ['Shift-Enter', 'Backspace', 'Mod-z'],
      tc: true,
      others: 'bo',
      expect: { file: 'café <ins><sub éclair> café</sub> alpha</ins> <ins>delta x <del x></ins>' },
    },
    {
      // The break goes into the author's own insertion, which ends in another person's deletion:
      // the insertion's closer stands on the empty line, and stays when the line goes.
      name: "inside the author's own insertion",
      doc: `café <!--ins p3mh-->delta x <!--del fk96 x--><!--/p3mh-->‸⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada Lovelace}⏎  bo: {name: Bo Chen}⏎marks:⏎  p3mh: {by: ada, at: 2026-10-13T22:30Z}⏎  fk96: {by: bo, at: 2026-10-13T22:30Z}⏎-->⏎`,
      keys: ['Shift-Enter', 'Backspace', 'Mod-z'],
      tc: true,
      expect: { file: 'café <ins>delta x <del x></ins>' },
    },
    {
      name: 'the walk: inside it, then Shift-Return, and Delete',
      doc: `café <!--ins p3mh-->delta x <!--del fk96 x--><!--/p3mh-->‸⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada Lovelace}⏎  bo: {name: Bo Chen}⏎marks:⏎  p3mh: {by: ada, at: 2026-10-13T22:30Z}⏎  fk96: {by: bo, at: 2026-10-13T22:30Z}⏎-->⏎`,
      keys: ['Shift-Enter', 'Backspace', 'Mod-z', 'Shift-Enter', 'Delete'],
      tc: true,
      expect: {},
    },
    {
      name: 'the walk: then Shift-Return, and Delete',
      doc: 'café <ins><sub éclair> café</sub> alpha</ins> <ins>delta x <del x></ins>‸',
      keys: ['Shift-Enter', 'Backspace', 'Mod-z', 'Shift-Enter', 'Delete'],
      tc: true,
      others: 'bo',
      expect: {},
    },
  ]);
});

describe('walk seed 307: ⌥↑ after Return at a soft line break, with Track Changes on', () => {
  scriptRows([
    {
      // Return there writes two line breaks that read as one after its split: the move put the
      // paragraphs apart by both, a stray blank line in the moved text.
      name: 'the paragraph below the break moves up',
      doc: 'éclair delta‸⏎42 gamma',
      keys: ['Enter', 'Alt-ArrowUp'],
      tc: true,
      expect: { file: '<sub éclair delta⏎42 gamma>⏎⏎42 gamma⏎⏎éclair delta</sub>' },
    },
    {
      name: "the walk: in another person's insertion, twice Return, then ⌥↑",
      doc: 'éclair <ins>delta‸⏎42</ins> gamma',
      keys: ['Enter', 'Enter', 'Alt-ArrowUp'],
      tc: true,
      others: 'bo',
      expect: {},
    },
  ]);
});

describe('walk seed 374: a decision while the empty paragraph Return opened in a quote is open', () => {
  scriptRows([
    {
      // In a quote the Return writes its split on the empty line. The decision ends the record of
      // the Return, and the line, which holds the split, stayed in the file as an empty paragraph.
      name: 'the file is without the empty line and its split',
      doc: '> [!IMPORTANT]⏎> 42 <ins>a</ins>⏎>⏎> ‸x alpha⏎> éclair <ins>beta</ins>',
      keys: ['Enter', { decide: 'accept' }],
      tc: true,
      others: 'bo',
      expect: { file: '> [!IMPORTANT]⏎> 42 a⏎>⏎> x alpha⏎> éclair <ins>beta</ins>' },
    },
    {
      name: 'the walk: then ⌥↑',
      doc: '> [!IMPORTANT]⏎> 42 <ins>a</ins>⏎>⏎> ‸x alpha⏎> éclair <ins>beta</ins>',
      keys: ['Enter', { decide: 'accept' }, 'Alt-ArrowUp'],
      tc: true,
      others: 'bo',
      expect: {},
    },
  ]);
});

describe('walk seed 483: a numbered line that is text, with a deeper numbered line under it', () => {
  scriptRows([
    {
      // `2.` can't interrupt the text of item 1, so it is text, and so is the `1.` under it, which
      // stands five columns past item 1's text, where no item can start. The `1.` read as a list
      // of `2.`'s own kept `2.` from being read as text, and Return wrote `3.` under it, which is
      // text too.
      name: 'Return at the end of the `2.` line, then Shift-Tab',
      doc: '* plan text⏎    1. beta code alpha text⏎        2. text plan beta‸⏎            1. delta delta',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: {},
    },
  ]);
});

describe('walk seed 483: Shift-Tab in an empty item with nested items', () => {
  scriptRows([
    {
      // Return at the end of an item with a sublist opens the new item above that sublist, which is
      // then the new item's. Shift-Tab moved the item's marker and left the sublist where it was,
      // four columns or more past the item's new text column: indented code, no list.
      name: 'its nested items go with it',
      doc: '* note⏎    1. text⏎        1. beta⏎        beta‸⏎            1. alpha',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: { file: '* note⏎    1. text⏎        1. beta⏎        beta⏎    2. ⏎        1. alpha' },
    },
    {
      // Tracked, the item's line is the break of the author's own split, and the nested lines are
      // one substitution that holds the old lines, as Backspace writes them.
      name: 'with Track Changes on',
      doc: '* note⏎    1. text⏎        1. beta⏎        beta‸⏎            1. alpha',
      keys: ['Enter', 'Shift-Tab'],
      tc: true,
      expect: {
        file: '* note⏎    1. text⏎        1. beta⏎        beta<split>⏎    2. <sub ⏎            1. alpha><split>⏎        1. alpha</sub>',
      },
    },
    {
      name: 'in a quote',
      doc: '> * note⏎>     - text⏎>         - beta‸⏎>             - alpha',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: { file: '> * note⏎>     - text⏎>         - beta⏎>     - ⏎>         - alpha' },
    },
    {
      name: 'in a quote, with Track Changes on',
      doc: '> * note⏎>     - text⏎>         - beta‸⏎>             - alpha',
      keys: ['Enter', 'Shift-Tab'],
      tc: true,
      expect: {},
    },
    {
      // An empty item of the file, not the author's own: the marker's line and the lines under it
      // are one substitution, so that no decision of one change alone leaves them apart (the
      // marker's change rejected alone read `<li></li><li>alpha</li>` where the newest view had
      // the item under `text`).
      name: 'an empty item of the file, tracked, then one decision',
      doc: '* note⏎    1. text⏎        1. ‸⏎            1. alpha',
      keys: ['Shift-Tab', { decide: 'reject' }],
      tc: true,
      expect: { file: '* note⏎    1. text⏎        1. ⏎            1. alpha' },
    },
    {
      name: 'an empty item of the file, tracked, accepted',
      doc: '* note⏎    1. text⏎        1. ‸⏎            1. alpha',
      keys: ['Shift-Tab', { decide: 'accept' }],
      tc: true,
      expect: {},
    },
    {
      // Code under the item is code already. Tracked, it stays where it is, as Backspace leaves it
      // (no substitution in an item can hold it), and the key writes the marker's line as before,
      // not a refusal; untracked, it moves with the item, which keeps its text.
      name: 'code under it, tracked, stays',
      doc: '- a⏎  - ‸⏎        - c',
      keys: ['Shift-Tab'],
      tc: true,
      expect: { file: '- a⏎- ⏎        - c' },
    },
    {
      name: 'code under it, untracked, moves and keeps its text',
      doc: '- a⏎  - ‸⏎        - c',
      keys: ['Shift-Tab'],
      tc: false,
      expect: { file: '- a⏎- ⏎      - c' },
    },
    {
      // Where the nested items still stand under the item's text, as a list, they stay.
      name: 'nothing moves where the sublist stays a list',
      doc: '- text⏎  - beta‸⏎    - alpha',
      keys: ['Enter', 'Shift-Tab'],
      tc: false,
      expect: { file: '- text⏎  - beta⏎- ⏎    - alpha' },
    },
    {
      name: 'the walk: then →, and Tab',
      doc: '* note⏎    1. text⏎        1. beta⏎        beta‸⏎            1. alpha',
      keys: ['Enter', 'Shift-Tab', 'ArrowRight', 'Tab'],
      tc: false,
      expect: {
        refusal: "The first item of a list can't be indented: there is no item to put it under.",
      },
    },
  ]);
});
