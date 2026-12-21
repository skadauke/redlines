// The deletion of the whole first block of a list item that has more blocks under it (#1510): the
// item stays, and the block under it becomes its first, as the next item's text does when a
// sibling's text is deleted. The deletion takes the deleted block, the blank line and the item's
// indentation, and its opener stands after the item's marker, alone on the line (format §3.4).
// Before, the item's marker went with the text: the block under it became the item above's, or
// left the list, and the marker's line, an HTML block, parted it from the item above in the file
// alone.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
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

  // The review of #1516 (a random differential against the base): shapes where the form would
  // read otherwise or could not be written. Each is written, and reads alike in every order, as it
  // did before the form: a thematic break that would come up to the marker, a block that no fine
  // form of the new cover writes (the change is written as it was before, or widened), a heading
  // or a range that takes the item's marker.
  const kept: [label: string, body: string, word: string][] = [
    ['a rule under a tight item', '* One\n* Two\n\n  ***', 'Two'],
    ['a rule under a loose item', '- Two\n\n  ---', 'Two'],
    ['a rule of stars in a quote', '> * Two\n>\n>   * * *', 'Two'],
    ['a rule with no blank line', '* Two\n  ***', 'Two'],
    ['a numbered list under the outer item', '- Zero\n\n  1. One\n  2. Two', 'Zero'],
    ['a numbered list under the item', '- Two\n\n  1. Three.', 'Two'],
    ['a numbered list under the item, in a quote', '> - Two\n>\n>   1. Three.', 'Two'],
    ['a numbered list under the item, after a paragraph', 'Intro.\n\n- Two\n\n  1. Three.', 'Two'],
    ['code under a wide marker', '-   Two\n\n        code', 'Two'],
    ['a heading with its #s', '- ## Two\n\n  Three.', '## Two'],
    ['a heading over a rule', '* ## Two\n\n  ***', '## Two'],
    ['a heading over code', '- ## Two\n\n      Three.', '## Two'],
    ['from the start of the line', '-   One\n-   Two\n    more\n\n    Three.', '-   Two\n    more'],
  ];
  for (const [label, body, word] of kept) {
    it(label, () => expectSound(label, deleted(file(body), word)), 60_000);
  }
});

// #1519: the shapes beside the form that still wrote a file that reads otherwise than its newest
// view in some order of decisions. Each is now written soundly (the unit replaced, format §3.12) or,
// where no unit holds it because another person's change is in it, refused with the words that say
// whose change to decide first: the edit policy's order.
describe('deleting the first block of an item, beside its neighbors (#1519)', () => {
  /** Bo's change made first, through the library: `find` replaced by `insert`. */
  const bos = (text: string, find: string, insert: string) => {
    const at = text.indexOf(find);
    const edit = { from: at, to: at + find.length, insert };
    return applyChanges(text, trackedEdits(text, [edit], context(bo, ['bbbb'])).changes);
  };
  const message = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      return (error as Error).message;
    }
    return 'no error';
  };

  const sound: [label: string, body: string, word: string][] = [
    ['a task item, its text going on', '- [ ] One\n\n- [ ] Two\n\n  Three.', 'Two'],
    [
      'a task item with a sibling after it',
      '- [ ] One\n\n- [ ] Two\n\n  Three.\n\n- [ ] Four',
      'Two',
    ],
    ['a rule under the item', '- One\n\n- Two\n\n  ---', 'Two'],
    ['a rule of spaced dashes under the item', '- One\n\n- Two\n\n  - - -', 'Two'],
    ['a heading as the item’s first block', '- One\n\n- ## Two\n\n  Three.', 'Two'],
  ];
  for (const [label, body, word] of sound) {
    it(
      label,
      () => {
        const out = deleted(file(body), word);
        expect(newestView(out).text).not.toContain('Two');
        expectSound(label, out);
      },
      60_000,
    );
  }

  // Bo's deletion of the block after it, an item after that. It is written with the break in front
  // of the block now (`deleted-blocks-container.test.ts`), and Ada's deletion beside it reads alike
  // in every order: before, Bo's opener stood at the left edge, between the two items, the file read
  // as two lists, and Ada's deletion was refused beside it.
  it("another person's deletion of the next block: written", () => {
    const text = bos(file('- One\n\n- Two\n\n  Three.\n\n- Four'), 'Three.', '');
    const out = deleted(text, 'Two');
    expect(newestView(out).text.trimEnd()).toBe('- One\n\n- Four');
    expectSound('beside', out);
    // Without a sibling after it, the deletion is written, and reads alike.
    const alone = bos(file('- One\n\n- Two\n\n  Three.'), 'Three.', '');
    expectSound('alone', deleted(alone, 'Two'));
  }, 60_000);

  // A file that holds their opener at the left edge already, as it was written before: no write
  // beside it reads alike, and no unit holds it, so their change is decided first.
  it("another person's deletion at the left edge, in a file written before: decided first", () => {
    const text = file('- One\n\n- Two\n\n<!--del bbbb   Three.\\n\\n-->\n\n- Four', {
      bbbb: 'bo',
    });
    expect(message(() => deleted(text, 'Two'))).toBe(
      "This edit can't be tracked beside Bo Chen's change to the block next to it.",
    );
  }, 60_000);

  // Such a file is still decided byte for byte, at the top level and in a quote (the review of
  // #1941): accepting takes the block and its break, and rejecting puts it back in the item.
  it('a file with their opener at the left edge: accepted and rejected byte for byte', () => {
    for (const [body, accepted, rejected] of [
      [
        '- One\n\n- Two\n\n<!--del bbbb   Three.\\n\\n-->\n\n- Four',
        '- One\n\n- Two\n\n- Four\n',
        '- One\n\n- Two\n\n  Three.\n\n- Four\n',
      ],
      [
        '> One\n>\n> - Two\n>\n> <!--del bbbb   Three.\\n>\\n> -->\n>\n> - Four',
        '> One\n>\n> - Two\n>\n> - Four\n',
        '> One\n>\n> - Two\n>\n>   Three.\n>\n> - Four\n',
      ],
    ]) {
      const text = file(body!, { bbbb: 'bo' });
      expect(bodyOf(applyChanges(text, acceptAll(text))), body).toBe(accepted);
      expect(bodyOf(applyChanges(text, rejectAll(text))), body).toBe(rejected);
    }
  });

  // The review of #1687: a task item's text deleted where the next item's text comes up to its box
  // (`- [ ] <!--del k3x9 Two\n- [ ] -->⏎  Three`, the sibling form), tight or loose. The opener
  // stands after the box, alone on its line, as every mark that starts a task item's text does
  // (format §3.3); GFM reads the box, and the text on the next line, as the item's, and the oracle
  // now reads that line break as the space it shows as.
  const tasks: [label: string, body: string, word: string, newest: string][] = [
    ['a tight task item', '- [ ] One\n- [ ] Two\n- [ ] Three', 'Two', '- [ ] One\n- [ ] Three'],
    [
      'a loose task item',
      '- [ ] One\n\n- [ ] Two\n\n- [ ] Three',
      'Two',
      '- [ ] One\n\n- [ ] Three',
    ],
    [
      'the first task item',
      '- [ ] One\n\n- [ ] Two\n\n- [ ] Three',
      'One',
      '- [ ] Two\n\n- [ ] Three',
    ],
    [
      'a numbered task item',
      '1. [ ] One\n2. [ ] Two\n3. [ ] Three',
      'Two',
      '1. [ ] One\n2. [ ] Three',
    ],
    [
      'a task item in a quote',
      '> - [ ] One\n> - [ ] Two\n> - [ ] Three',
      'Two',
      '> - [ ] One\n> - [ ] Three',
    ],
    // #1715's comment, from the review of #1697: indented code under the task item's text, the text
    // and the lines up to the code deleted.
    ['indented code under a task item', '- [ ] one\n\n       code', 'one\n\n       ', '- [ ] code'],
    [
      'indented code under a task item, CRLF',
      '- [ ] one\r\n\r\n       code',
      'one\r\n\r\n       ',
      '- [ ] code',
    ],
  ];
  for (const [label, body, word, newest] of tasks) {
    it(
      label,
      () => {
        const out = deleted(file(body), word);
        expect(newestView(out).text.trimEnd()).toBe(newest);
        expectSound(label, out);
      },
      60_000,
    );
  }

  // Shape 6: the text deleted a character at a time. The last character, beside the author's own
  // pending deletion of the rest, takes it in, and the two are the form of a deletion of the whole
  // text at once (#1510), in the author's mark: before, no fine form was written (the own mark's
  // opener alone after the marker was taken for another person's), and the list was replaced, with
  // `Three.` out of the item in the newest view.
  const own: [label: string, body: string, find: string, newest: string][] = [
    [
      'the last character, Backspace',
      '- One\n\n- T<!--del k3x9 wo-->\n\n  Three.\n\n- Four',
      'T',
      '- One\n\n- Three.\n\n- Four',
    ],
    [
      'the last character, Delete',
      '- One\n\n- <!--del k3x9 Tw-->\n  o\n\n  Three.',
      'o\n',
      '- One\n\n- Three.',
    ],
    ['under a tight item', '- One\n- T<!--del k3x9 wo-->\n\n  Three.', 'T', '- One\n- Three.'],
  ];
  for (const [label, body, find, newest] of own) {
    it(label, () => {
      const text = file(body, { k3x9: 'ada' });
      const at = text.indexOf(find);
      const edit = { from: at, to: at + 1, insert: '' };
      const out = applyChanges(text, trackedEdits(text, [edit], context(ada, ['m2bd'])).changes);
      expect(bodyOf(out)).toContain('<!--del k3x9 Two\\n\\n  -->\n  Three.');
      expect(newestView(out).text.trimEnd()).toBe(newest);
      expectSound(label, out);
    });
  }

  // #1519's fifth shape (#1943): their insertion at the end of the item's first paragraph, and the
  // author's deletion of the rest of it. No fine form reads alike: once theirs is rejected and hers
  // accepted, the item's first line is empty, and the paragraph under it is outside the item. The
  // list is replaced, their insertion carried in its old text, and the new text is what Track
  // Changes off leaves (their text keeps its space, so the paragraph under it leaves the item).
  it("another person's insertion at the end of the text: the list is replaced", () => {
    for (const body of ['- One\n\n- Two\n\n  Three.', '- One\n\n- Two\n\n  Three.\n\n- Four']) {
      const base = file(body);
      const end = base.indexOf('Two') + 'Two'.length;
      const edit = { from: end, to: end, insert: ' more' };
      const text = applyChanges(base, trackedEdits(base, [edit], context(bo, ['bbbb'])).changes);
      const out = deleted(text, 'Two');
      expect(bodyOf(out), body).toMatch(/^<!--sub k3x9 - One/);
      expect(newestView(out).text.trimEnd(), body).toBe(body.replace('Two', ' more'));
      expectSound(body, out);
      expect(
        bodyOf(
          applyChanges(
            out,
            rejectAll(out, (m) => m.id === 'k3x9'),
          ),
        ),
      ).toBe(bodyOf(text));
    }
  }, 60_000);
});

// #1715, what #1743 left: a task item's text deleted with Delete a key at a time, a block under it.
// After the first key the author's deletion's opener stands alone after the box (format §3.3), and
// the rest of the text on the next line. The last key was written as the deletion of the whole
// item, its marker and box with it, and the block under it left the list in the newest view. It
// reads as the text deleted at once now, and alike in every order. LF and CRLF.
describe('a task item’s text deleted with Delete a key at a time, a block under it (#1715)', () => {
  const shapes: [label: string, body: string][] = [
    ['a paragraph under it, an item after', '- [x] One\n\n- [ ] Two\n\n  Three.\n\n- [ ] Four'],
    ['a rule under it', '- [ ] One\n\n- [ ] Two\n\n  ---'],
    ['a quote under it', '- [ ] One\n\n- [ ] Two\n\n  > q'],
    ['a numbered task item', '1. [ ] One\n\n2. [ ] Two\n\n   Three.'],
    ['in a quote', '> - [ ] One\n>\n> - [ ] Two\n>\n>   Three.'],
  ];
  /** The file after Delete at the start of `Two`'s first letter that is left, as the editor sends it. */
  const deleteNext = (text: string, ids: string[]): string => {
    const own = /<!--del k3x9 [^]*?-->(?:\r?\n[ \t>]*)?/.exec(text);
    const at = own ? own.index + own[0].length : text.indexOf('Two');
    const edit = { from: at, to: at + 1, insert: '' };
    return applyChanges(text, trackedEdits(text, [edit], context(ada, ids)).changes);
  };
  for (const crlf of [false, true]) {
    for (const [label, raw] of shapes) {
      it(`${label}${crlf ? ', CRLF' : ''}`, () => {
        const body = crlf ? raw.replaceAll('\n', '\r\n') : raw;
        let out = file(body);
        for (const step of [0, 1, 2]) {
          out = deleteNext(out, step === 0 ? ['k3x9'] : ['m2bd']);
          expectSound(`${label}, key ${step + 1}`, out);
        }
        // As the text deleted at once reads.
        expect(newestView(out).text.trimEnd()).toBe(
          newestView(deleted(file(body), 'Two')).text.trimEnd(),
        );
      }, 60_000);
    }
  }
});
