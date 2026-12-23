// @vitest-environment happy-dom
// What is pasted on the empty line a Return key opened (#1886, build 24's Test Drive): a pasted
// picture goes where the caret is. The empty line looks like a blank line between blocks, where a
// link would join the block after it, so the picture went to the gap after the whole top-level
// block instead: after the list, which is the document's end when the list is last. One row per
// place, each played with Track Changes off and on: the picture is on the caret's line, in its
// item or quote at its indent, the caret after it; the no-break space that held Shift-Return's
// line goes with it, as it does with text pasted there; and the line stays when the caret leaves.
import { describe, expect, it } from 'vitest';
import { checkInvariants, notation, runScript, type Step } from './script.ts';

interface Row {
  name: string;
  doc: string;
  /** The keys before the picture. */
  keys: Step[];
  /** What is written there, where it is not the picture. */
  write?: Step;
  /** The file with the caret after the picture, Track Changes off. */
  off: string;
  /** The same with Track Changes on: the tracked change. */
  on: string;
}

const PICTURE: Step = { image: 'picture.png' };

function places(rows: Row[]): void {
  for (const row of rows) {
    for (const tc of [false, true]) {
      it(`${row.name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const script = { name: row.name, doc: row.doc, tc, expect: {} };
        const keys = [...row.keys, row.write ?? PICTURE];
        const result = runScript({ ...script, keys });
        expect(result.caret, 'the file, with the caret').toBe(tc ? row.on : row.off);
        expect(result.file, 'no no-break space in the file').not.toContain('\u00a0');
        checkInvariants(result);
        // The caret leaves the line: it is the document's now, and nothing is taken back.
        const left = runScript({ ...script, keys: [...keys, 'ArrowUp'] });
        expect(left.caret, 'the caret has left the line').not.toBe(result.caret);
        expect(notation(left.file), 'the file once the caret has left').toBe(notation(result.file));
        checkInvariants(left);
      });
    }
  }
}

describe('a picture on the empty line Shift-Return opened', () => {
  places([
    {
      name: 'in a list item',
      doc: '- one‸⏎- two⏎⏎para⏎',
      keys: ['Shift-Enter'],
      off: '- one\\⏎  ![](picture.png)‸⏎- two⏎⏎para⏎',
      on: '- one<ins><split>\\⏎  ![](picture.png)‸</ins>⏎- two⏎⏎para',
    },
    {
      name: 'in the last item of a list that ends the document',
      doc: 'para⏎⏎- one⏎- two‸⏎',
      keys: ['Shift-Enter'],
      off: 'para⏎⏎- one⏎- two\\⏎  ![](picture.png)‸⏎',
      on: 'para⏎⏎- one⏎- two<ins><split>\\⏎  ![](picture.png)‸</ins>',
    },
    {
      name: 'in a nested item',
      doc: '- one⏎  - sub‸⏎- two⏎',
      keys: ['Shift-Enter'],
      off: '- one⏎  - sub\\⏎    ![](picture.png)‸⏎- two⏎',
      on: '- one⏎  - sub<ins><split>\\⏎    ![](picture.png)‸</ins>⏎- two',
    },
    {
      name: 'in a numbered item',
      doc: '1. one‸⏎2. two⏎',
      keys: ['Shift-Enter'],
      off: '1. one\\⏎   ![](picture.png)‸⏎2. two⏎',
      on: '1. one<ins><split>\\⏎   ![](picture.png)‸</ins>⏎2. two',
    },
    {
      name: 'in a task',
      doc: '- [ ] one‸⏎- [x] two⏎',
      keys: ['Shift-Enter'],
      off: '- [ ] one\\⏎  ![](picture.png)‸⏎- [x] two⏎',
      on: '- [ ] one<ins><split>\\⏎  ![](picture.png)‸</ins>⏎- [x] two',
    },
    {
      name: 'in an item of a list in a quote',
      doc: '> - one‸⏎> - two⏎⏎para⏎',
      keys: ['Shift-Enter'],
      off: '> - one\\⏎>   ![](picture.png)‸⏎> - two⏎⏎para⏎',
      on: '> - one<ins><split>\\⏎>   ![](picture.png)‸</ins>⏎> - two⏎⏎para',
    },
    {
      name: 'in a paragraph',
      doc: 'para‸⏎⏎next⏎',
      keys: ['Shift-Enter'],
      off: 'para\\⏎![](picture.png)‸⏎⏎next⏎',
      on: 'para<ins><split>\\⏎![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'in a quote',
      doc: '> quote‸⏎⏎next⏎',
      keys: ['Shift-Enter'],
      off: '> quote\\⏎> ![](picture.png)‸⏎⏎next⏎',
      on: '> quote<ins><split>\\⏎> ![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'between the items of a tight list (⌘↩ twice)',
      doc: '- one‸⏎- two⏎',
      keys: ['Mod-Enter', 'Mod-Enter'],
      off: '- one⏎⏎![](picture.png)‸⏎⏎- two⏎',
      on: '- one<ins><split>⏎⏎![](picture.png)‸⏎</ins>⏎- two',
    },
    {
      name: "at the file's end",
      doc: 'last‸',
      keys: ['Shift-Enter'],
      off: 'last\\⏎![](picture.png)‸',
      on: 'last<ins><split>\\⏎![](picture.png)‸</ins>',
    },
  ]);
});

describe('text pasted on the empty line Shift-Return opened', () => {
  places([
    {
      name: 'in a list item',
      doc: '- one‸⏎- two⏎',
      keys: ['Shift-Enter'],
      write: { paste: 'abc' },
      off: '- one\\⏎  abc‸⏎- two⏎',
      on: '- one<ins><split>\\⏎  abc‸</ins>⏎- two',
    },
    {
      name: 'in a paragraph',
      doc: 'para‸⏎⏎next⏎',
      keys: ['Shift-Enter'],
      write: { paste: 'abc' },
      off: 'para\\⏎abc‸⏎⏎next⏎',
      on: 'para<ins><split>\\⏎abc‸</ins>⏎⏎next',
    },
  ]);
});

describe('a picture in the empty paragraph Return opened', () => {
  places([
    {
      name: 'in a list item, between its paragraphs (⌘↩)',
      doc: '- one⏎⏎  second‸⏎⏎  third⏎- two⏎⏎para⏎',
      keys: ['Mod-Enter'],
      off: '- one⏎⏎  second⏎⏎  ![](picture.png)‸⏎⏎  third⏎- two⏎⏎para⏎',
      on: '- one⏎⏎  second<ins><split>⏎⏎  ![](picture.png)‸</ins>⏎⏎  third⏎- two⏎⏎para',
    },
    {
      name: 'in the last item of the document, between its paragraphs (↩)',
      doc: 'para⏎⏎1. one⏎⏎   second‸⏎⏎   third⏎',
      keys: ['Enter'],
      off: 'para⏎⏎1. one⏎⏎   second⏎⏎   ![](picture.png)‸⏎⏎   third⏎',
      on: 'para⏎⏎1. one⏎⏎   second<ins><split>⏎⏎   ![](picture.png)‸</ins>⏎⏎   third',
    },
    {
      name: 'after a paragraph (⌘↩ from its middle)',
      doc: 'pa‸ra⏎⏎next⏎',
      keys: ['Mod-Enter'],
      off: 'para⏎⏎![](picture.png)‸⏎⏎next⏎',
      on: 'para<ins><split>⏎⏎![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'after a paragraph (↩ at its end)',
      doc: 'para‸⏎⏎next⏎',
      keys: ['Enter'],
      off: 'para⏎⏎![](picture.png)‸⏎⏎next⏎',
      on: 'para<ins><split>⏎⏎![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'after a heading',
      doc: '# head‸⏎⏎next⏎',
      keys: ['Mod-Enter'],
      off: '# head⏎⏎![](picture.png)‸⏎⏎next⏎',
      on: '# head<ins><split>⏎⏎![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'in a quote',
      doc: '> quote‸⏎⏎next⏎',
      keys: ['Mod-Enter'],
      off: '> quote⏎>⏎> ![](picture.png)‸⏎⏎next⏎',
      on: '> quote<ins><split>⏎>⏎> ![](picture.png)‸</ins>⏎⏎next',
    },
    {
      name: 'in a quote, between the items of its list (⌘↩ twice)',
      doc: '> - one‸⏎> - two⏎⏎after⏎',
      keys: ['Mod-Enter', 'Mod-Enter'],
      // The first ⌘↩ opens a paragraph in the item; the second leaves the list, in the quote, as
      // ⌘↩ twice did before; with Track Changes on, one insertion, the caret after the picture
      // (#2230, #2327).
      off: '> - one⏎>⏎> ![](picture.png)‸⏎>⏎> - two⏎⏎after⏎',
      on: '> - one<ins><split>⏎>⏎> ![](picture.png)‸⏎></ins>⏎> - two⏎⏎after',
    },
    {
      name: "at the file's end",
      doc: 'last‸',
      keys: ['Mod-Enter'],
      off: 'last⏎⏎![](picture.png)‸',
      on: 'last<ins><split>⏎⏎![](picture.png)‸</ins>',
    },
  ]);
});

describe('a picture in what a Return key made, which is the file’s own', () => {
  places([
    {
      // ⌘↩ in an item opens a paragraph of the item, which takes the picture (#2230).
      name: 'the new paragraph of the item after ⌘↩',
      doc: '- o‸ne⏎- two⏎⏎para⏎',
      keys: ['Mod-Enter'],
      off: '- one⏎⏎  ![](picture.png)‸⏎- two⏎⏎para⏎',
      on: '- one<ins><split>⏎⏎  ![](picture.png)</ins>‸⏎- two⏎⏎para',
    },
    {
      name: 'the new item after ↩',
      doc: 'para⏎⏎- one⏎- two‸⏎',
      keys: ['Enter'],
      off: 'para⏎⏎- one⏎- two⏎- ![](picture.png)‸⏎',
      on: 'para⏎⏎- one⏎- two<ins><split>⏎- ![](picture.png)‸</ins>',
    },
    {
      name: 'the new row after ⌘↩ in a cell',
      doc: '| a | b |⏎|---|---|⏎| x‸ | y |⏎⏎next⏎',
      keys: ['Mod-Enter'],
      off: '| a | b |⏎|---|---|⏎| x | y |⏎| ![](picture.png)‸  |   |⏎⏎next⏎',
      on: '| a | b |⏎|---|---|⏎| x | y |⏎| <ins> ![](picture.png)‸  |   |⏎⏎next',
    },
  ]);
});
