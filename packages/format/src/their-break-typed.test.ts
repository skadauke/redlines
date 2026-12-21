// Text typed on the blank line of another person's pending paragraph break (#1811). No form at the
// grain of the edit read alike in every order: each deletes their break and types the person's own
// text and break, and "accept my deletion of their break, then reject their split" left their split
// with no break, which then read the next line break written after it as its own. So the edit was
// written as a replacement of the two paragraphs, with a notice. Accepting the deletion of a pending
// split's whole break now cancels that split (format §3.4), and the edit is three small marks: the
// join, the text, and the break typed again.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, reject } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { Person } from './types.ts';
import { newestView } from './views.ts';

const IDS = ['k3x9', 'w8nn', 'p3qz', 'q4gt', 'r5ht', 'h6jm', 'n7cd'];

/** The file after `who` types `insert` at the newest view's offset `at`, or in place of
 * `[at, to)`. */
function type(text: string, at: number, insert: string, who: Person, ids = IDS, to = at): string {
  const view = newestView(text);
  const edit =
    at === to
      ? { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1), insert }
      : { from: view.map.toSource(at, 1), to: view.map.toSource(to, -1), insert };
  return applyChanges(text, trackedEdits(text, [edit], context(who, ids)).changes);
}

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

describe('text typed on the blank line of another person’s paragraph break (#1811)', () => {
  /** A document, where Bo presses Enter twice (`at`, `brk`), and the blank line in the newest view. */
  type Place = [label: string, base: string, at: number, brk: string, blank: number];
  const paragraph: Place = ['a paragraph', 'one two\n', 4, '\n\n', 5];
  const quote: Place = ['a quote', '> one two\n', 6, '\n>\n> ', 8];
  const item: Place = ['a list item', '- one two\n\nAfter\n', 6, '\n\n  ', 7];
  const numbered: Place = ['a numbered item', '1. one two\n\nAfter\n', 7, '\n\n   ', 8];
  const heading: Place = ['a heading', '# one two\n', 6, '\n\n', 7];
  const broken = ([, base, at, brk]: Place, eol = '\n') =>
    type(base.replaceAll('\n', eol), at, brk.replaceAll('\n', eol), bo, ['s3vb']);

  it('is the join, the text, and the break typed again', () => {
    const rows: [Place, string, string][] = [
      [
        paragraph,
        'one <!--split s3vb--><!--del k3x9 \\n\\n--><!--ins w8nn--><!--split p3qz-->\nx<!--/w8nn-->' +
          '<!--split q4gt-->\ntwo',
        'one \nx\ntwo',
      ],
      [
        quote,
        '> one <!--split s3vb--><!--del k3x9 \\n>\\n> --><!--ins w8nn--><!--split p3qz-->\n> x' +
          '<!--/w8nn--><!--split q4gt-->\n> two',
        '> one \n> x\n> two',
      ],
      [
        item,
        '- one <!--split s3vb--><!--del k3x9 \\n\\n  --><!--ins w8nn--><!--split p3qz-->\n  x' +
          '<!--/w8nn--><!--split q4gt-->\n  two\n\nAfter',
        '- one \n  x\n  two\n\nAfter',
      ],
    ];
    for (const [place, written, newest] of rows) {
      const before = broken(place);
      const after = type(before, place[4], 'x', ada);
      expect(body(after), place[0]).toBe(written);
      expect(newestView(after).text.trimEnd(), place[0]).toBe(newest);
      // Rejecting it all gives Bo's break back, as it was.
      expect(body(decided(after, ['reject', 'w8nn'], ['reject', 'q4gt'], ['reject', 'k3x9']))).toBe(
        body(before),
      );
      expectSound(place[0], after);
    }
  }, 60_000);

  // What is typed, in LF and CRLF: every one reads alike in every order.
  const their = "Text typed inside Bo Chen's line break can't be tracked.";
  const TYPED = ['x', ' ', 'new words', 'new\nwords', 'a\n\nb', '- x', '# x', '> x'];
  /** How many of `typed` are the fine form at `place`, and how many are refused. */
  function grid(place: Place, eol: string, typed: readonly string[]) {
    const count = { fine: 0, refused: 0 };
    const before = broken(place, eol);
    for (const insert of typed) {
      const label = `${place[0]}, ${JSON.stringify(insert)}, ${JSON.stringify(eol)}`;
      let after: string;
      try {
        after = type(before, place[4] + (eol.length - 1), insert, ada);
      } catch (error) {
        // Blocks typed in a list item's break, which no form holds yet: refused as before, in the
        // words that name the break.
        expect((error as Error).message, label).toBe(their);
        count.refused++;
        continue;
      }
      expectSound(label, after);
      const isFine = body(after).includes('<!--split s3vb--><!--del k3x9 ');
      if (isFine) count.fine++;
      // One line of words is never the replacement of the two paragraphs.
      if (!/[\n#>-]/.test(insert)) expect(isFine, label).toBe(true);
    }
    return count;
  }
  const grids: [Place, string, readonly string[], { fine: number; refused: number }][] = [
    [paragraph, '\n', TYPED, { fine: 8, refused: 0 }],
    [quote, '\n', TYPED, { fine: 8, refused: 0 }],
    [heading, '\n', TYPED, { fine: 8, refused: 0 }],
    // In a list item, two lines are the replacement of the item, and blocks are refused, as before.
    [item, '\n', TYPED, { fine: 5, refused: 2 }],
    [numbered, '\n', TYPED, { fine: 5, refused: 2 }],
    [paragraph, '\r\n', ['x', ' ', 'new\nwords', '# x'], { fine: 4, refused: 0 }],
    [quote, '\r\n', ['x', ' ', 'new\nwords', '# x'], { fine: 4, refused: 0 }],
    [item, '\r\n', ['x', ' ', 'new\nwords', '# x'], { fine: 3, refused: 1 }],
  ];
  for (const [place, eol, typed, counts] of grids) {
    it(`reads alike in every order in ${place[0]}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
      expect(grid(place, eol, typed)).toEqual(counts);
    }, 240_000);
  }

  it('goes into your own insertion around their break', () => {
    // Bo's paragraph break in Ada's pending words, and Ada's text on its blank line.
    const words = type('one two\n', 4, 'new words ', ada, ['k3x9']);
    const before = type(words, 8, '\n\n', bo, ['s3vb']);
    expect(body(before)).toBe('one <!--ins k3x9-->new <!--split s3vb-->\n\nwords <!--/k3x9-->two');
    const after = type(before, 9, 'x', ada, ['w8nn', 'p3qz', 'q4gt']);
    expect(body(after)).toBe(
      'one <!--ins k3x9-->new <!--split s3vb--><!--del w8nn \\n\\n--><!--split p3qz-->\nx' +
        '<!--split q4gt-->\nwords <!--/k3x9-->two',
    );
    expect(newestView(after).text).toBe('one new \nx\nwords two\n');
    expectSound('in your own insertion', after);
  }, 60_000);

  it('stays a replacement where the break leaves indentation behind it', () => {
    // An item in a quote: the break ends at the quote's marker, and the item's indentation follows
    // it. Given back by rejecting the join, the break would leave the markers of the typed text in
    // front of that indentation, outside the item.
    const before = file('> - one <!--split s3vb-->\n>\n>   two\n>\n> After', { s3vb: 'bo' });
    for (const insert of ['x', ' ']) {
      const after = type(before, 10, insert, ada);
      expect(body(after), insert).toMatch(/^> - <!--sub k3x9 one <!-\\-split s3vb-\\->/);
      expectSound(`an item in a quote, ${JSON.stringify(insert)}`, after);
    }
  }, 60_000);

  it('takes a line break typed behind a join, which the split no longer reads', () => {
    // Ada's paragraph break, which Bo deletes (a join), and then Ada's Enter after the space. Once
    // Bo's deletion was accepted, Ada's first split took the space and the second split's line
    // break for its own break; now accepting it cancels the first split.
    const split = type('one two three\n', 3, '\n\n', ada, ['s3vb']);
    const joined = type(split, 3, '', bo, ['d3x9'], 4);
    expect(body(joined)).toBe('one<!--split s3vb--><!--del d3x9 \\n\\n--> two three');
    const after = type(joined, 4, '\n', ada, ['w8nn']);
    expect(body(after)).toBe(
      'one<!--split s3vb--><!--del d3x9 \\n\\n--> <!--split w8nn-->\ntwo three',
    );
    expectSound('Enter behind a join', after);
  });
});
