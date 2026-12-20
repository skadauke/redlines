// Blocks deleted inside a quote or a list item, with a block of that quote or list on either side
// (#1519). The opener of a whole-block deletion stands on a line of its own (format §3.4), an HTML
// block to every other reader, which at the left edge ends every quote and list item above it. The
// last paragraph of a loose item, with an item after it, was written that way
// (`- Two⏎⏎<!--del k3x9   Three.\n\n-->⏎⏎- Four`), and the file read as two lists where its newest
// view has one; a paragraph of a quote in front of a heading of the quote made two quotes of it. The
// deletion is now written in the first of three forms that micromark reads as the newest view: as
// before; the break in front of the blocks in place of the one after them, the opener at the end of
// the block in front; or the opener on the blocks' line, inside the container the block after shares.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

/** The file after `who` deletes `word`, the first match in the body. */
function deleted(text: string, word: string, who = ada, id = 'k3x9'): string {
  const at = text.indexOf(word);
  expect(at, word).toBeGreaterThanOrEqual(0);
  const edit = { from: at, to: at + word.length, insert: '' };
  return applyChanges(text, trackedEdits(text, [edit], context(who, [id])).changes);
}

type Row = [label: string, body: string, word: string, written: string, newest: string];

function hold(rows: Row[]): void {
  for (const [label, body, word, written, newest] of rows) {
    it(
      label,
      () => {
        const out = deleted(file(body), word);
        expect(bodyOf(out).trimEnd()).toBe(written);
        expect(newestView(out).text.trimEnd()).toBe(newest);
        expectSound(label, out);
      },
      60_000,
    );
  }
}

describe('blocks deleted with the break in front of them (#1519)', () => {
  hold([
    [
      'the last paragraph of a loose item, an item after it',
      '- One\n\n- Two\n\n  Three.\n\n- Four',
      'Three.',
      '- One\n\n- Two<!--del k3x9 \\n\\n  Three.-->\n\n- Four',
      '- One\n\n- Two\n\n- Four',
    ],
    [
      'in a numbered list',
      '1. One\n\n2. Two\n\n   Three.\n\n3. Four',
      'Three.',
      '1. One\n\n2. Two<!--del k3x9 \\n\\n   Three.-->\n\n3. Four',
      '1. One\n\n2. Two\n\n3. Four',
    ],
    [
      'in a list in a quote',
      '> - Two\n>\n>   Three.\n>\n> - Four',
      'Three.',
      '> - Two<!--del k3x9 \\n>\\n>   Three.-->\n>\n> - Four',
      '> - Two\n>\n> - Four',
    ],
    [
      'a list of the item after it',
      '- Two\n\n  Three.\n\n  - Sub',
      'Three.',
      '- Two<!--del k3x9 \\n\\n  Three.-->\n\n  - Sub',
      '- Two\n\n  - Sub',
    ],
    [
      'the third paragraph of an item',
      '- Two\n\n  Three.\n\n  Four.\n\n- Five',
      'Four.',
      '- Two\n\n  Three.<!--del k3x9 \\n\\n  Four.-->\n\n- Five',
      '- Two\n\n  Three.\n\n- Five',
    ],
    [
      'a paragraph of two lines',
      '- Two\n\n  Three.\n  more\n\n- Four',
      'Three.\n  more',
      '- Two<!--del k3x9 \\n\\n  Three.\\n  more-->\n\n- Four',
      '- Two\n\n- Four',
    ],
    [
      'the end of an item, the item after it and its second paragraph',
      '- One\n\n  Two\n\n- Four\n\n  Five\n\n- Six',
      'Two\n\n- Four\n\n  Five',
      '- One<!--del k3x9 \\n\\n  Two\\n\\n- Four\\n\\n  Five-->\n\n- Six',
      '- One\n\n- Six',
    ],
    [
      'a paragraph of a quote, a heading after it',
      '> One\n>\n> Two\n>\n> ## Four',
      'Two',
      '> One<!--del k3x9 \\n>\\n> Two-->\n>\n> ## Four',
      '> One\n>\n> ## Four',
    ],
    [
      'a heading of a quote, a paragraph after it',
      '> One\n>\n> ## Two\n>\n> Four',
      'Two',
      '> One<!--del k3x9 \\n>\\n> ## Two-->\n>\n> Four',
      '> One\n>\n> Four',
    ],
    [
      'a paragraph of a quote, a list after it',
      '> One\n>\n> Two\n>\n> - Four',
      'Two',
      '> One<!--del k3x9 \\n>\\n> Two-->\n>\n> - Four',
      '> One\n>\n> - Four',
    ],
    [
      'a paragraph of a quote, a quote in it after it',
      '> One\n>\n> Two\n>\n> > Four',
      'Two',
      '> One<!--del k3x9 \\n>\\n> Two-->\n>\n> > Four',
      '> One\n>\n> > Four',
    ],
    [
      'a paragraph of an item, a heading after it',
      '- One\n\n  Two\n\n  ## Four',
      'Two',
      '- One<!--del k3x9 \\n\\n  Two-->\n\n  ## Four',
      '- One\n\n  ## Four',
    ],
    [
      'a quote in an item, a paragraph after it',
      '- One\n\n  > Two\n\n  Four',
      'Two',
      '- One<!--del k3x9 \\n\\n  > Two-->\n\n  Four',
      '- One\n\n  Four',
    ],
    [
      'a paragraph between two lists, which are one without it',
      '- One\n\nTwo\n\n- Four',
      'Two',
      '- One<!--del k3x9 \\n\\nTwo-->\n\n- Four',
      '- One\n\n- Four',
    ],
    [
      'a heading between two lists',
      '- One\n\n## Two\n\n- Four',
      'Two',
      '- One<!--del k3x9 \\n\\n## Two-->\n\n- Four',
      '- One\n\n- Four',
    ],
    [
      'a CRLF file',
      '- One\r\n\r\n- Two\r\n\r\n  Three.\r\n\r\n- Four',
      'Three.',
      '- One\r\n\r\n- Two<!--del k3x9 \\n\\n  Three.-->\r\n\r\n- Four',
      '- One\r\n\r\n- Two\r\n\r\n- Four',
    ],
  ]);
});

// The block in front ends where no marker may stand (code, a rule): the opener stays on the blocks'
// line, after the indentation or the quote markers that the block after has too.
describe('blocks deleted with the opener inside the container (#1519)', () => {
  hold([
    [
      'a paragraph of an item after code, a heading after it',
      '- One\n\n  ```\n  code\n  ```\n\n  Two\n\n  ## Four',
      'Two',
      '- One\n\n  ```\n  code\n  ```\n\n  <!--del k3x9 Two\\n\\n  -->\n\n  ## Four',
      '- One\n\n  ```\n  code\n  ```\n\n  ## Four',
    ],
    [
      'a paragraph of a quote after code, a heading after it',
      '> ```\n> code\n> ```\n>\n> Two\n>\n> ## Four',
      'Two',
      '> ```\n> code\n> ```\n>\n> <!--del k3x9 Two\\n>\\n> -->\n>\n> ## Four',
      '> ```\n> code\n> ```\n>\n> ## Four',
    ],
    [
      'a heading of an item after a rule',
      '- One\n\n  ---\n\n  ## Two\n\n  Four',
      'Two',
      '- One\n\n  ---\n\n  <!--del k3x9 ## Two\\n\\n  -->\n\n  Four',
      '- One\n\n  ---\n\n  Four',
    ],
    [
      'a quote of an item after indented code, a list after it',
      '- One\n\n      code\n\n  > Two\n\n  1. Four',
      'Two',
      '- One\n\n      code\n\n  <!--del k3x9 > Two\\n\\n  -->\n\n  1. Four',
      '- One\n\n      code\n\n  1. Four',
    ],
    [
      'a CRLF file',
      '- One\r\n\r\n  ```\r\n  code\r\n  ```\r\n\r\n  Two\r\n\r\n  ## Four',
      'Two',
      '- One\r\n\r\n  ```\r\n  code\r\n  ```\r\n\r\n  <!--del k3x9 Two\\n\\n  -->\r\n\r\n  ## Four',
      '- One\r\n\r\n  ```\r\n  code\r\n  ```\r\n\r\n  ## Four',
    ],
  ]);

  // Neither form: the last block of an item after code, an item after it. The list is replaced
  // (format §3.12), and reads alike.
  it('the last paragraph of an item after code, an item after it, is widened', () => {
    const out = deleted(file('- One\n\n  ```\n  code\n  ```\n\n  Two\n\n- Four'), 'Two');
    expect(bodyOf(out)).toContain('<!--sub k3x9 ');
    expect(newestView(out).text).not.toContain('Two');
    expectSound('widened', out);
  }, 60_000);
});

// Where no quote or list goes on across the deleted blocks, the opener's line parts nothing, and
// the deletion is written as it was.
describe('blocks deleted as before (#1519)', () => {
  hold([
    [
      'the last paragraph of an item, a paragraph after the list',
      '- Two\n\n  Three.\n\nPara',
      'Three.',
      '- Two\n\n<!--del k3x9   Three.\\n\\n-->\n\nPara',
      '- Two\n\nPara',
    ],
    [
      'the last paragraph of an item, a list of another kind after it',
      '- One\n\n  Two\n\n1. Four',
      'Two',
      '- One\n\n<!--del k3x9   Two\\n\\n-->\n\n1. Four',
      '- One\n\n1. Four',
    ],
    [
      'the first block of a quote',
      'Intro\n\n> ## Two\n>\n> Four',
      'Two',
      'Intro\n\n<!--del k3x9 > ## Two\\n>\\n-->\n\n> Four',
      'Intro\n\n> Four',
    ],
    [
      'a heading under a paragraph, a list after it',
      'One\n\n## Two\n\n- Four',
      'Two',
      'One\n\n<!--del k3x9 ## Two\\n\\n-->\n\n- Four',
      'One\n\n- Four',
    ],
  ]);
});

describe('beside another person’s changes (#1519)', () => {
  const bodies: [label: string, body: string, word: string][] = [
    ['the last paragraph of an item', '- One\n\n- Two\n\n  Three.\n\n- Four', 'Three.'],
    ['a paragraph of a quote', '> One\n>\n> Two\n>\n> ## Four', 'Two'],
    ['after code in an item', '- One\n\n  ```\n  code\n  ```\n\n  Two\n\n  ## Four', 'Two'],
  ];
  for (const [label, body, word] of bodies) {
    for (const [find, insert] of [
      ['One', 'One x'],
      ['Four', 'xFour'],
      ['One', ''],
    ] as const) {
      it(`${label}: Bo's ${JSON.stringify(find)} to ${JSON.stringify(insert)} first`, () => {
        const start = file(body);
        const at = start.indexOf(find);
        const edit = { from: at, to: at + find.length, insert };
        const text = applyChanges(
          start,
          trackedEdits(start, [edit], context(bo, ['bbbb'])).changes,
        );
        const out = deleted(text, word);
        expect(newestView(out).text).not.toContain(word);
        expectSound(label, out);
      }, 60_000);
    }
  }

  // #1519's first shape: Bo's deletion of an item's last paragraph, then Ada's of its first, an
  // item after it. Bo's was the opener at the left edge, which no write of Ada's read alike beside.
  it('the item’s first paragraph, after their deletion of its last', () => {
    const bos = deleted(file('- One\n\n- Two\n\n  Three.\n\n- Four'), 'Three.', bo, 'bbbb');
    expect(bodyOf(bos).trimEnd()).toBe('- One\n\n- Two<!--del bbbb \\n\\n  Three.-->\n\n- Four');
    const out = deleted(bos, 'Two');
    expect(newestView(out).text.trimEnd()).toBe('- One\n\n- Four');
    expectSound('both', out);
  }, 60_000);

  it('the item’s last paragraph, after their deletion of its first', () => {
    const bos = deleted(file('- One\n\n- Two\n\n  Three.\n\n- Four'), 'Two', bo, 'bbbb');
    const out = deleted(bos, 'Three.');
    expect(newestView(out).text.trimEnd()).toBe('- One\n\n- Four');
    expectSound('both', out);
  }, 60_000);
});
