// #2401: typing over, or deleting, all the text of a paragraph, or its first words, where another
// person's pending insertion is inside: the pieces of the old text are written on the paragraph's
// line, and no opener takes a line of its own that would part the paragraph in some order of
// deciding (format §3.3). The new text takes the place of the first piece, or the deletion takes
// the break in front of the paragraph.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { trackedEdit } from './track.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';

const IDS = ['vsbr', 'r2kk', 'm2bd', 'n3be'];

/** The file `body` with `typed` in place of `from` (the start of the text `a`) to the end of `b`. */
function typeOver(body: string, a: string, b: string, typed: string): string {
  const text = file(body, { k3x9: 'bo', k3x8: 'bo' });
  const from = text.indexOf(a);
  const to = text.indexOf(b, from) + b.length;
  return applyChanges(text, trackedEdit(text, { from, to, insert: typed }, context(ada, IDS)));
}

describe('typing over text that holds another person’s insertion (#2401)', () => {
  it('writes the issue’s paragraph on its line: the new text in place of its first words', () => {
    const after = typeOver(
      '# Log\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.',
      'The',
      'burns.',
      'X',
    );
    expect(bodyOf(after)).toBe(
      '# Log\n\n<!--sub vsbr The -->\n\nX<!--/vsbr--><!--ins k3x9--><!--del r2kk new lamp--><!--/k3x9--><!--del r2kk  burns.-->\n\nAfter.',
    );
    expectSound('typed', after);
  });

  it('deletes the paragraph with the break in front of it, on the line of the text above', () => {
    const after = typeOver(
      '# Log\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.',
      'The',
      'burns.',
      '',
    );
    expect(bodyOf(after)).toBe(
      '# Log<!--del vsbr \\n\\nThe --><!--ins k3x9--><!--del vsbr new lamp--><!--/k3x9--><!--del vsbr  burns.-->\n\nAfter.',
    );
    expectSound('deleted', after);
  });

  const bodies: [string, string, string][] = [
    ['Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'burns.'],
    ['Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.', 'The', 'burns.'],
    ['The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'burns.'],
    ['# Log\n\nThe <!--ins k3x9-->new<!--/k3x9--> lamp.\nSecond line.\n\nAfter.', 'The', 'line.'],
    ['- a\n\n- The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'burns.'],
    ['- a\n- The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n- c', 'The', 'burns.'],
    ['> a\n>\n> The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'burns.'],
    ['## The <!--ins k3x9-->new lamp<!--/k3x9--> burns\n\nAfter.', 'The', 'burns'],
    [
      'Before.\n\nThe <!--ins k3x9-->new<!--/k3x9--> lamp.\n\nMore <!--ins k3x8-->x<!--/k3x8--> here.\n\nAfter.',
      'The',
      'here.',
    ],
    ['Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'lamp'],
    ['Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'new'],
    ['Before.\n\nThe <!--sub k3x9 old-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'The', 'burns.'],
    ['Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.', 'he', 'burns.'],
  ];
  // A deletion that leaves the markers of the old text at the start of a line with no text in front
  // to stand on (the first block, or words with text after them) has no form on the line: it is
  // widened to a replacement that holds Bo's change (format §3.12), as before.
  const widened = new Set([
    'The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.|burns.',
    'Before.\n\nThe <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.|lamp',
  ]);
  for (const [body, a, b] of bodies) {
    for (const typed of ['X', 'Two words', '']) {
      const folds = typed === '' && widened.has(`${body}|${b}`);
      it(`${JSON.stringify(typed)} over ${JSON.stringify(a)}…${JSON.stringify(b)} in ${JSON.stringify(body.slice(0, 40))}: sound, ${folds ? 'widened' : "Bo's marks stand"}`, () => {
        const after = typeOver(body, a, b, typed);
        expectSound('', after);
        const bo = parse(after).marks.filter((mark) => mark.entry.by === 'bo');
        if (folds) expect(bo).toEqual([]);
        else expect(bo.length).toBeGreaterThan(0);
      });
    }
  }
});
