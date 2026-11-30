// @vitest-environment happy-dom
// Where a block starts (#1377): the notes of the review rail are told apart by it, so that the
// cards of a crowded paragraph fold into one badge and the cards of another paragraph do not.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { blockStartAt } from './structure.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor on `doc`, parsed, and the start of the block each of `words` is in. */
function startsOf(doc: string, ...words: string[]): number[] {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  return words.map((word) => blockStartAt(editor.view.state, doc.indexOf(word)));
}

describe('where a block starts', () => {
  it('is the same for every place in a paragraph, and another for the next', () => {
    const doc = 'One two three.\n\nFour five six.\n';
    const [one, three, four, six] = startsOf(doc, 'One', 'three', 'Four', 'six');
    expect(one).toBe(0);
    expect(three).toBe(0);
    expect(four).toBe(doc.indexOf('Four'));
    expect(six).toBe(four);
  });

  it('is the first line of a paragraph that goes on over several lines', () => {
    const doc = 'First line\nsecond line\nthird line.\n\nAfter.\n';
    const [first, second, third, after] = startsOf(doc, 'First', 'second', 'third', 'After');
    expect([first, second, third]).toEqual([0, 0, 0]);
    expect(after).toBe(doc.indexOf('After'));
  });

  it('is the item’s line for each list item, and its own for a heading', () => {
    const doc = '# Title\n\n- alpha\n- beta\n  - gamma\n\nText.\n';
    const [title, alpha, beta, gamma, text] = startsOf(
      doc,
      'Title',
      'alpha',
      'beta',
      'gamma',
      'Text',
    );
    expect(title).toBe(0);
    expect(alpha).toBe(doc.indexOf('- alpha'));
    expect(beta).toBe(doc.indexOf('- beta'));
    expect(gamma).toBe(doc.indexOf('  - gamma'));
    expect(text).toBe(doc.indexOf('Text'));
    expect(new Set([title, alpha, beta, gamma, text]).size).toBe(5);
  });

  it('is the quote’s line for a paragraph in a quote, and the table’s for each of its cells', () => {
    const doc = '> quoted words\n\n| a | b |\n| - | - |\n| c | d |\n';
    const [quoted, a, d] = startsOf(doc, 'quoted', 'a |', 'd |');
    expect(quoted).toBe(0);
    expect(a).toBe(doc.indexOf('| a'));
    expect(d).toBe(a);
  });

  it('is the first line of a document of one', () => {
    expect(startsOf('Words.\n', 'Words')).toEqual([0]);
  });
});
