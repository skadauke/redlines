// The deletion of the whole first block of a list item that has more blocks under it (#1510): the
// item stays, and the block under it becomes its first, as the next item's text does when a
// sibling's text is deleted. The deletion takes the deleted block, the blank line and the item's
// indentation, and its opener stands after the item's marker, alone on the line (format §3.4).
// Before, the item's marker went with the text: the block under it became the item above's, or
// left the list, and the marker's line, an HTML block, parted it from the item above in the file
// alone.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

/** The file after Ada deletes `word`, the first match in the body (`nth` for a later one). */
function deleted(text: string, word: string): string {
  const at = text.indexOf(word);
  expect(at, word).toBeGreaterThanOrEqual(0);
  const edit = { from: at, to: at + word.length, insert: '' };
  return applyChanges(text, trackedEdits(text, [edit], context(ada, ['k3x9'])).changes);
}

describe('deleting the first block of an item with more blocks (#1510)', () => {
  const rows: [label: string, body: string, word: string, written: string, newest: string][] = [
    [
      'a loose item',
      '- One\n\n- Two\n\n  Three.',
      'Two',
      '- One\n\n- <!--del k3x9 Two\\n\\n  -->\n  Three.',
      '- One\n\n- Three.',
    ],
    [
      'an item with a sibling after it',
      '- One\n\n- Two\n\n  Three.\n\n- Four',
      'Two',
      '- One\n\n- <!--del k3x9 Two\\n\\n  -->\n  Three.\n\n- Four',
      '- One\n\n- Three.\n\n- Four',
    ],
    [
      'a tight item above',
      '- One\n- Two\n\n  Three.',
      'Two',
      '- One\n- <!--del k3x9 Two\\n\\n  -->\n  Three.',
      '- One\n- Three.',
    ],
    [
      'the first item of the file',
      '- Two\n\n  Three.',
      'Two',
      '- <!--del k3x9 Two\\n\\n  -->\n  Three.',
      '- Three.',
    ],
    [
      'a numbered list',
      '1. One\n\n2. Two\n\n   Three.',
      'Two',
      '1. One\n\n2. <!--del k3x9 Two\\n\\n   -->\n   Three.',
      '1. One\n\n2. Three.',
    ],
    [
      'a nested item',
      '- One\n\n  - Two\n\n    Three.\n\n- Five',
      'Two',
      '- One\n\n  - <!--del k3x9 Two\\n\\n    -->\n    Three.\n\n- Five',
      '- One\n\n  - Three.\n\n- Five',
    ],
    [
      'an item in a quote',
      '> - One\n>\n> - Two\n>\n>   Three.',
      'Two',
      '> - One\n>\n> - <!--del k3x9 Two\\n>\\n>   -->\n>   Three.',
      '> - One\n>\n> - Three.',
    ],
    [
      'a quote under the deleted block',
      '- One\n\n- Two\n\n  > Three.',
      'Two',
      '- One\n\n- <!--del k3x9 Two\\n\\n  -->\n  > Three.',
      '- One\n\n- > Three.',
    ],
    [
      'a list under the deleted block',
      '- One\n\n- Two\n\n  - Three.',
      'Two',
      '- One\n\n- <!--del k3x9 Two\\n\\n  -->\n  - Three.',
      '- One\n\n- - Three.',
    ],
    [
      'a paragraph of two lines deleted',
      '- One\n\n- Two\n  more\n\n  Three.',
      'Two\n  more',
      '- One\n\n- <!--del k3x9 Two\\n  more\\n\\n  -->\n  Three.',
      '- One\n\n- Three.',
    ],
  ];
  for (const [label, body, word, written, newest] of rows) {
    it(label, () => {
      const out = deleted(file(body), word);
      expect(bodyOf(out).trimEnd()).toBe(written);
      expect(newestView(out).text.trimEnd()).toBe(newest);
      expectSound(label, out);
    });
  }

  it('a heading as the first block: widened, the empty heading kept', () => {
    const out = deleted(file('- One\n\n- ## Two\n\n  Three.'), 'Two');
    expect(newestView(out).text.trimEnd()).toBe('- One\n\n- ## \n\n  Three.');
    expectSound('heading', out);
  });

  it('a CRLF file', () => {
    const out = deleted(file('- One\r\n\r\n- Two\r\n\r\n  Three.'), 'Two');
    expect(bodyOf(out).trimEnd()).toBe('- One\r\n\r\n- <!--del k3x9 Two\\n\\n  -->\r\n  Three.');
    expectSound('crlf', out);
  });

  it("another person's changes beside it", () => {
    for (const [find, insert] of [
      ['ree', 'xree'],
      ['One', 'One x'],
    ] as const) {
      let text = file('- One\n\n- Two\n\n  Three.');
      const at = text.indexOf(find);
      const edit = { from: at, to: at + find.length, insert };
      text = applyChanges(text, trackedEdits(text, [edit], context(bo, ['bbbb'])).changes);
      const out = deleted(text, 'Two');
      expect(bodyOf(out)).toContain('- <!--del k3x9 Two\\n\\n  -->\n  ');
      expectSound(find, out);
    }
  });
});
