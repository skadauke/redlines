// Rejecting an insertion of whole blocks, written as a block's insertion (an opener alone on its line
// with its carrier, the closer at the end of the last block): the block break that came with the
// blocks goes with them, so that the file has the one blank line it had, and the original view
// takes the same text away (format §3.3, #1826).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject, rejectAll } from './decide.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context, expectEveryOrderAlike, file, thread } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { originalView } from './views.ts';

/** A body without the line breaks at its end, which the ledger's blank line adds to. */
const end = (text: string) => text.replace(/(?:\r?\n)+$/, '');
const rejected = (text: string, id: string) => end(bodyOf(applyChanges(text, reject(text, id))));
const accepted = (text: string, id: string) => end(bodyOf(applyChanges(text, accept(text, id))));
const allRejected = (text: string) => end(bodyOf(applyChanges(text, rejectAll(text))));
const original = (text: string) => end(originalView(text).text);

describe('rejecting an insertion of whole blocks takes the break that came with them (#1826)', () => {
  const rows: Array<{ name: string; body: string; want: string; accepted: string }> = [
    {
      name: 'a paragraph between two paragraphs (the issue)',
      body: 'a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb\n',
      want: 'a\n\nb\n',
      accepted: 'a\n\nx\n\nb\n',
    },
    {
      name: 'after a heading',
      body: '# a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb\n',
      want: '# a\n\nb\n',
      accepted: '# a\n\nx\n\nb\n',
    },
    {
      name: 'in a quote, the break with its `>`',
      body: '> a\n>\n> <!--ins k3x9-->\n>\n> x<!--/k3x9-->\n>\n> b\n',
      want: '> a\n>\n> b\n',
      accepted: '> a\n>\n> x\n>\n> b\n',
    },
    {
      name: 'two paragraphs',
      body: 'a\n\n<!--ins k3x9-->\n\nx\n\ny<!--/k3x9-->\n\nb\n',
      want: 'a\n\nb\n',
      accepted: 'a\n\nx\n\ny\n\nb\n',
    },
    {
      name: 'at the end of the body',
      body: 'a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n',
      want: 'a\n',
      accepted: 'a\n\nx\n',
    },
    {
      name: 'at the start of the body, the break below',
      body: '<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb\n',
      want: 'b\n',
      accepted: 'x\n\nb\n',
    },
    {
      name: 'in a quote at the start of the body',
      body: '> <!--ins k3x9-->\n>\n> x<!--/k3x9-->\n>\n> b\n',
      want: '> b\n',
      accepted: '> x\n>\n> b\n',
    },
    {
      name: 'under a fenced code block',
      body: '```\nc\n```\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb\n',
      want: '```\nc\n```\n\nb\n',
      accepted: '```\nc\n```\n\nx\n\nb\n',
    },
    {
      name: 'in a loose list, after the item’s text',
      body: '- a\n\n  <!--ins k3x9-->\n\n  x<!--/k3x9-->\n\n- b\n',
      want: '- a\n\n- b\n',
      accepted: '- a\n\n  x\n\n- b\n',
    },
    {
      name: 'with CRLF line breaks',
      body: 'a\r\n\r\n<!--ins k3x9-->\r\n\r\nx<!--/k3x9-->\r\n\r\nb\r\n',
      want: 'a\r\n\r\nb\r\n',
      accepted: 'a\r\n\r\nx\r\n\r\nb\r\n',
    },
  ];
  for (const row of rows) {
    it(row.name, () => {
      const text = file(row.body, { k3x9: 'ada' });
      expect(rejected(text, 'k3x9')).toBe(end(row.want));
      expect(allRejected(text)).toBe(end(row.want));
      expect(original(text)).toBe(end(row.want));
      expect(accepted(text, 'k3x9')).toBe(end(row.accepted));
    });
  }

  it('two insertions one after the other, in either order', () => {
    const text = file(
      'a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\n<!--ins w2rf-->\n\ny<!--/w2rf-->\n\nb\n',
      { k3x9: 'ada', w2rf: 'bo' },
    );
    const first = applyChanges(text, reject(text, 'k3x9'));
    expect(end(bodyOf(first))).toBe('a\n\n<!--ins w2rf-->\n\ny<!--/w2rf-->\n\nb');
    expect(rejected(first, 'w2rf')).toBe('a\n\nb');
    const second = applyChanges(text, reject(text, 'w2rf'));
    expect(end(bodyOf(second))).toBe('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb');
    expect(rejected(second, 'k3x9')).toBe('a\n\nb');
    expect(allRejected(text)).toBe('a\n\nb');
    expectSound('two insertions', text);
  });

  it('a comment from the text above into the blocks keeps its closer on the text above', () => {
    const text = file(
      'z <!--cmt c4mm-->a\n\n<!--ins k3x9-->\n\nx<!--/c4mm--><!--/k3x9-->\n\nb\n',
      { k3x9: 'ada' },
      thread('c4mm', 'bo', 'Note'),
    );
    expect(rejected(text, 'k3x9')).toBe('z <!--cmt c4mm-->a<!--/c4mm-->\n\nb');
    expectSound('a comment into the blocks', text);
  });

  it('every order reads alike beside another person’s changes', () => {
    for (const body of [
      'a <!--del q7vp old-->\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nc <!--ins w2rf-->b<!--/w2rf-->\n',
      'z <!--ins w2rf-->a<!--/w2rf-->\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb\n',
      'a\n\n<!--ins k3x9-->\n\nx <!--ins w2rf-->more<!--/w2rf--><!--/k3x9-->\n\nb\n',
    ]) {
      const text = file(body, { k3x9: 'ada', w2rf: 'bo', q7vp: 'bo' });
      expectSound(body, text);
      expect(allRejected(text)).toBe(original(text));
    }
  });

  it('leaves the break where the blocks are not whole', () => {
    // The start of a paragraph's text: the paragraph stays, after the break above.
    const start = file('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9--> b\n', { k3x9: 'ada' });
    expect(rejected(start, 'k3x9')).toBe('a\n\n b');
    expectSound('the start of a paragraph', start);
  });

  it('takes the author’s own split after the closer, the break below, and keeps the one above', () => {
    // `x⏎⏎` typed at the start of `b` is written so: rejecting the insertion takes the split.
    const split = file('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9--><!--split w2rf-->\n\nb\n', {
      k3x9: 'ada',
      w2rf: 'ada',
    });
    expect(rejected(split, 'k3x9')).toBe('a\n\nb');
    expect(allRejected(split)).toBe('a\n\nb');
    expectSound('the author’s split after the closer', split);
    // Another person's split is decided on its own: the insertion goes, the break above stays.
    const theirs = file('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9--><!--split w2rf-->\n\nb\n', {
      k3x9: 'ada',
      w2rf: 'bo',
    });
    expect(rejected(theirs, 'k3x9')).toBe('a\n\n<!--split w2rf-->\n\nb');
    expectEveryOrderAlike('another person’s split after the closer', theirs);
  });

  it('takes the pieces of the insertion that follow it right after its closer', () => {
    const text = file(
      'a\n\n<!--ins k3x9-->\n\nx<!--/k3x9--><!--ins k3x9-->y<!--/k3x9--><!--split w2rf-->\n\nb\n',
      { k3x9: 'ada', w2rf: 'ada' },
    );
    expect(rejected(text, 'k3x9')).toBe('a\n\nb');
    const plain = file('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9--><!--ins k3x9-->y<!--/k3x9-->\n\nb\n', {
      k3x9: 'ada',
    });
    expect(rejected(plain, 'k3x9')).toBe('a\n\nb');
    expect(original(plain)).toBe('a\n\nb');
  });

  it('Track Changes writes text typed in the blank lines between two blocks as before', () => {
    // The editor's empty paragraph is two blank lines more in the text it types into: the write
    // is the same, and rejecting it gives the file its one blank line back.
    const typed = file('a\n\n\n\nb\n');
    const once = applyChanges(
      typed,
      trackedEdit(typed, { from: 3, to: 3, insert: 'x' }, context(ada, ['k3x9'])),
    );
    expect(end(bodyOf(once))).toBe('a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\nb');
    expect(rejected(once, 'k3x9')).toBe('a\n\nb');
    // A second paragraph typed under it, in the blank lines Return opened there.
    const opened = once.replace('x<!--/k3x9-->\n\n', 'x<!--/k3x9-->\n\n\n\n');
    const at = opened.indexOf('\n\n\n\nb') + 2;
    const twice = applyChanges(
      opened,
      trackedEdit(opened, { from: at, to: at, insert: 'y' }, context(bo, ['w2rf'])),
    );
    expect(end(bodyOf(twice))).toBe(
      'a\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->\n\n<!--ins w2rf-->\n\ny<!--/w2rf-->\n\nb',
    );
    expect(allRejected(twice)).toBe('a\n\nb');
  });
});
