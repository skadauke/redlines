// Deletions of whole lines that start or end on the blank line between blocks (#1675): written as
// the same deletion a line break later or earlier, or as the replacement of the blocks on both sides
// of the blank line, never refused where one of them reads alike.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { fineEdit, trackedEdit } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

const IDS = ['k3x9', 'p7qd', 'm2bd'];

/** The deletion of the view's lines from the start of `from`'s line (the `n`th line, from 0) to the
 * start of `to`'s, in the file's offsets. */
function lines(text: string, from: number, to: number): TextChange {
  const view = newestView(text);
  const starts = [0];
  for (let i = 0; i < view.text.length; i++) if (view.text[i] === '\n') starts.push(i + 1);
  return {
    from: view.map.toSource(starts[from]!, 1),
    to: view.map.toSource(starts[to]!, -1),
    insert: '',
  };
}

/** The file after the edit, which reads alike in every order and makes the view the plain edit makes,
 * and whose marks rejected give the file back. */
function deleted(
  text: string,
  edit: TextChange,
  write: typeof trackedEdit = trackedEdit,
  ids = IDS,
): string {
  const after = applyChanges(text, write(text, edit, context(ada, ids)));
  const view = newestView(text);
  const plain = applyChanges(view.text, [
    { from: view.map.fromSource(edit.from), to: view.map.fromSource(edit.to), insert: '' },
  ]);
  expect(newestView(after).text).toBe(plain);
  expectSound(JSON.stringify(bodyOf(text)), after);
  let back = after;
  for (const id of ids) {
    if (parse(back).marks.some((mark) => mark.id === id)) {
      back = applyChanges(back, reject(back, id));
    }
  }
  expect(originalView(back).text).toBe(originalView(text).text);
  expect(newestView(back).text).toBe(newestView(text).text);
  return after;
}

describe('a deletion of whole lines from the blank line above a block (#1675)', () => {
  it('from the blank line above a quote to the blank line below it is the quote and its break', () => {
    const text = file('> a one\n\n> b two\n\n> c three');
    for (const write of [fineEdit, trackedEdit]) {
      const after = deleted(text, lines(text, 1, 3), write);
      expect(bodyOf(after).trimEnd()).toBe(
        '> a one\n\n> <!--del k3x9 b two\\n\\n> -->\n>\n> c three',
      );
    }
  });

  it('from the blank line above a list to the start of the line after it ends at the line before', () => {
    const text = file('1. a one\n\n- b two\n- c three\n- d four');
    for (const write of [fineEdit, trackedEdit]) {
      const after = deleted(text, lines(text, 1, 3), write);
      expect(bodyOf(after).trimEnd()).toBe(
        '1. a one<!--del k3x9 \\n\\n- b two-->\n- c three\n- d four',
      );
    }
  });

  it('keeps the numbers of the list after the deleted lines', () => {
    const text = file('- a one\n\n- b two\n\n3. c three\n\n4. d four');
    const after = deleted(text, lines(text, 3, 5));
    expect(newestView(after).text).toBe('- a one\n\n- b two\n\n4. d four\n');
  });

  it('in a file with CRLF line breaks', () => {
    const text = file('## a one\r\n\r\n## b two\r\n\r\n## c three\r\n## d four');
    const after = deleted(text, lines(text, 1, 3));
    expect(newestView(after).text).toBe('## a one\r\n\r\n## c three\r\n## d four\n');
  });

  it('beside another person’s pending deletion of a word', () => {
    const before = file('> a one\n\n> b two\n\n> c three\n\n> d four');
    const at = before.indexOf('three');
    const text = applyChanges(
      before,
      trackedEdit(before, { from: at, to: at + 5, insert: '' }, context(bo, ['bbbb'])),
    );
    deleted(text, lines(text, 1, 3));
  });

  it('replaces the blocks on both sides of the blank lines where no deletion reads as asked', () => {
    // From the blank line above the bullets to the start of the last: the bullet that is left comes
    // right under the numbered item, with no blank line between them. No line break of the deletion
    // is the same at both ends, and no unit that starts after the blank line holds it: the blocks
    // around the blank lines are replaced (before, it was refused).
    const text = file('1. a one\n\n- b two\n- c three\n- d four\n\n- e five');
    const after = deleted(text, lines(text, 1, 6));
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(after).text).toBe('1. a one\n- e five\n');
  });

  it('replaces no blocks so that the file reads otherwise once another person’s change is decided', () => {
    // Bo deleted the break above `3) hazel jolt`, which is a paragraph's text in the newest view and
    // an item again once his deletion is rejected. The replacement of the blocks under it, its
    // opener on a line of its own, would end that item's list, and `4) hazel iris` would start a
    // list of its own. Not written so: it stays as it was before #1675's widened write (the editor
    // asks, as beside any mark at a unit's edge).
    const before = file('Intro.\n\n3) hazel jolt\n\n4) hazel iris\n\njolt cedar\n\n## delta hazel');
    const at = before.indexOf('\n\n3) ');
    const text = applyChanges(
      before,
      trackedEdit(before, { from: at, to: at + 5, insert: '' }, context(bo, ['bbbb'])),
    );
    let after: string | undefined;
    try {
      after = applyChanges(text, trackedEdit(text, lines(text, 3, 6), context(ada, IDS)));
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    if (after !== undefined) expectSound(JSON.stringify(bodyOf(text)), after);
  });

  it('joins two quotes where the deletion takes the blank line between them', () => {
    // From the blank line above the middle quote to the start of the last: the quotes above and
    // below are one quote in the newest view, as with Track Changes off.
    const text = file('> a one\n\n> b two\n\n> c three');
    const after = deleted(text, lines(text, 1, 4));
    expect(newestView(after).text).toBe('> a one\n> c three\n');
  });
});

describe('a deletion of whole lines between two items of one list (#1675)', () => {
  // The deleted blocks in the form of §3.3, their opener on a line of its own, are an HTML block
  // that ends the list in the file, where the newest view goes on with it: the item after them
  // started a list of its own, numbered from itself, without a word. Each was written so before.

  it('a paragraph between two numbered items is deleted from the end of the item above', () => {
    const text = file('- a one\n\n- b two\n3) c three\n\nd four\n\n5) e five');
    const after = deleted(text, lines(text, 5, 7));
    expect(bodyOf(after).trimEnd()).toBe(
      '- a one\n\n- b two\n3) c three<!--del k3x9 \\n\\nd four-->\n\n5) e five',
    );
  });

  it('a paragraph between two bullets of one list is replaced with the list', () => {
    const text = file('- a one\n- b two\n\nc three\n- d four');
    const after = deleted(text, lines(text, 3, 4));
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(after).text).toBe('- a one\n- b two\n\n- d four\n');
  });

  it('never parts another person’s change in the lines between deletion pieces', () => {
    // The review of #1808, doc 199: Bo's substitution inside the third item. The same deletion two
    // line breaks earlier was written in pieces around his mark, and the file read otherwise once
    // his mark was rejected first, so the list was replaced, with his mark in its old text. Since
    // a decision takes the blank lines an emptied line would leave (#2487), the pieces read alike
    // in every order: his mark stays his own.
    const text = file(
      'cedar delta\n\n* cedar delta\n\n* ember fjord\n\n* gamma hazel<!--sub bbbb \\n  -->\n  zz <!--/bbbb-->iris jolt\n\n* kilo lumen\n\n* mango nova\n  olive pearl\n\n* alpha bravo\n\nember fjord',
      { bbbb: 'bo' },
    );
    const after = deleted(text, lines(text, 4, 16));
    expect(parse(after).marks.map((mark) => `${mark.id} ${mark.kind}`)).toContain('bbbb sub');
    expect(after).not.toContain('<!-\\-sub bbbb');
    expectSound('pieces around his mark', after);
  });

  it('a numbered item between two bullets', () => {
    const text = file('- a one\n- b two\n\n3. c three\n- d four\n\n- e five');
    deleted(text, lines(text, 3, 4));
    deleted(text, lines(text, 3, 6));
  });

  it('under front matter, is written as in the body alone (format §3.8)', () => {
    // The checks read the body, never the front matter: micromark knows none, and reads front
    // matter closed by `...` and the line under it as one paragraph. The first block deleted in the
    // form of §3.3 (the check of the block form), and a paragraph deleted between a paragraph and
    // a heading, which the blocks on both sides of it hold (the check of the widened write).
    const bodies: [string, number, number][] = [
      ['First words of the text.\n\nLast paragraph.', 0, 2],
      ['ember iris\n\nfjord delta\n\n## fjord gamma\n\niris beta', 1, 4],
    ];
    for (const [body, from, to] of bodies) {
      const alone = file(body);
      const asAlone = deleted(alone, lines(alone, from, to));
      for (const close of ['---', '...']) {
        const front = `---\ntitle: Notes\n${close}\n`;
        const text = front + alone;
        const after = applyChanges(
          text,
          trackedEdit(text, lines(text, from + 3, to + 3), context(ada, IDS)),
        );
        expect(after, `${close} ${body}`).toBe(front + asAlone);
      }
    }
  });
});
