// Accepting the deletion of a pending split's whole break (a join) cancels that split (format
// §3.4, #1811): "accept the join, then reject the split" left the split with no break, which then
// read the next line break written after it as its own. Part of #1811; writing text typed in
// another person's break as the join, the text and the break again is a later change.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, reject } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { bodyOf, file } from './test-helpers.ts';

const body = (text: string) => bodyOf(text).trimEnd();
const decided = (text: string, ...steps: ['accept' | 'reject', string][]) =>
  steps.reduce(
    (now, [action, id]) => applyChanges(now, (action === 'accept' ? accept : reject)(now, id)),
    text,
  );

describe('accepting the deletion of a pending break cancels its split (format §3.4, #1811)', () => {
  const joins: [label: string, joined: string, whole: string, broken: string][] = [
    [
      'a paragraph break',
      'one <!--split s3vb--><!--del k3x9 \\n\\n-->two',
      'one two',
      'one <!--split s3vb-->\n\ntwo',
    ],
    [
      'a hard break',
      'one<!--split s3vb--><!--del k3x9 \\\\\\n-->two',
      'onetwo',
      'one<!--split s3vb-->\\\ntwo',
    ],
    [
      'in a quote',
      '> one <!--split s3vb--><!--del k3x9 \\n>\\n> -->two',
      '> one two',
      '> one <!--split s3vb-->\n>\n> two',
    ],
    [
      'in a list item',
      '- one <!--split s3vb--><!--del k3x9 \\n\\n  -->two\n\nAfter',
      '- one two\n\nAfter',
      '- one <!--split s3vb-->\n\n  two\n\nAfter',
    ],
  ];
  for (const [label, joined, whole, broken] of joins) {
    it(label, () => {
      const text = file(joined, { s3vb: 'bo', k3x9: 'ada' });
      // Accepted, the join leaves nothing of the split: no marker, and no entry in the ledger.
      const accepted = decided(text, ['accept', 'k3x9']);
      expect(accepted.trimEnd()).toBe(whole);
      expect(parse(accepted).marks).toEqual([]);
      // Rejected, it gives the split its break back; and rejecting the split takes the join.
      expect(body(decided(text, ['reject', 'k3x9']))).toBe(broken);
      expect(decided(text, ['reject', 's3vb']).trimEnd()).toBe(whole);
      expect(applyChanges(text, acceptAll(text)).trimEnd()).toBe(whole);
      expectSound(label, text);
    });
  }

  it('reads alike when the join is accepted and the split then rejected', () => {
    // The order that no fine form survived: the split, with no break, took Ada's next line break.
    const text = file(
      'one <!--split s3vb--><!--del k3x9 \\n\\n--><!--ins w8nn--><!--split p3qz-->\nx<!--/w8nn-->' +
        '<!--split q4gt-->\ntwo',
      { s3vb: 'bo', k3x9: 'ada', w8nn: 'ada', p3qz: 'ada', q4gt: 'ada' },
    );
    const first = decided(text, ['accept', 'k3x9']);
    expect(parse(first).marks.map((mark) => mark.id)).not.toContain('s3vb');
    expect(body(first)).toBe(
      'one <!--ins w8nn--><!--split p3qz-->\nx<!--/w8nn--><!--split q4gt-->\ntwo',
    );
    // Rejecting the split takes the join with it, and leaves the same.
    const other = decided(text, ['reject', 's3vb']);
    expect(parse(other).marks.map((mark) => mark.id)).not.toContain('k3x9');
    expect(body(other)).toBe(body(first));
    expectSound('the join, then the split', text);
  }, 60_000);

  it('leaves a split whose break stands, and one whose deleted text is not its break', () => {
    // A deletion on the line after the break is no join.
    const after = file('one <!--split s3vb-->\n\n<!--del k3x9 two -->three', {
      s3vb: 'bo',
      k3x9: 'ada',
    });
    expect(body(decided(after, ['accept', 'k3x9']))).toBe('one <!--split s3vb-->\n\nthree');
    // Text deleted right after the marker, in front of the break.
    const before = file('one<!--split s3vb--><!--del k3x9  two-->\n\nthree', {
      s3vb: 'bo',
      k3x9: 'ada',
    });
    expect(body(decided(before, ['accept', 'k3x9']))).toBe('one<!--split s3vb-->\n\nthree');
  });
});
