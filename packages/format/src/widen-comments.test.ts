// A comment in the old text of a widened replacement (format §3.12, #1313): accepting the
// replacement leaves the comment on the words it was on, where the new text has them unchanged, and
// a point comment at the new text's start where the edit changed them. Rejecting gives the file back
// byte for byte, the comment with it.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { newestView } from './views.ts';
import { widen } from './widen.ts';

const IDS = ['k3x9', 'w8nn', 'p5qm', 'q6rs'];

/** Ada's edit of the body, `find` (from `offset` on, `length` long) replaced by `insert` in the
 * newest view, written as a replacement of the unit that holds it; and the file then accepted. */
function widened(body: string, find: string, offset: number, length: number, insert: string) {
  const crlf = body.includes('\r\n');
  const plain = file(body.replace(/\r\n/g, '\n'), {}, thread('c8d2'));
  const before = crlf ? plain.replace(/\n/g, '\r\n') : plain;
  const at = newestView(before).text.indexOf(find) + offset;
  const done = widen(before, [{ from: at, to: at + length, insert }], context(ada, IDS));
  const after = done.text;
  const accepted = applyChanges(after, accept(after, done.id));
  return { before, after, accepted, id: done.id };
}

describe('a comment in the old text of a widened replacement (#1313)', () => {
  const kept: [string, string, string, number, number, string, string][] = [
    [
      'after the edit',
      'Intro words here. One <!--cmt c8d2-->two<!--/c8d2--> three.\n',
      'Intro',
      6,
      0,
      'new ',
      'Intro new words here. One <!--cmt c8d2-->two<!--/c8d2--> three.',
    ],
    [
      'before the edit',
      'One <!--cmt c8d2-->two<!--/c8d2--> three. Outro words.\n',
      'Outro',
      5,
      0,
      ' new',
      'One <!--cmt c8d2-->two<!--/c8d2--> three. Outro new words.',
    ],
    [
      'on the first words of a paragraph, its opener alone on its line',
      'Intro.\n\n<!--cmt c8d2-->\n\nOne two<!--/c8d2--> three. Outro words.\n',
      'Outro',
      5,
      0,
      ' new',
      'Intro.\n\n<!--cmt c8d2-->\n\nOne two<!--/c8d2--> three. Outro new words.',
    ],
    [
      'a point comment',
      'Intro words here. One <!--cmt c8d2--><!--/c8d2-->two three.\n',
      'Intro',
      6,
      0,
      'new ',
      'Intro new words here. One <!--cmt c8d2--><!--/c8d2-->two three.',
    ],
    [
      'over two lines of a CRLF file',
      'Intro words here.\r\nOne <!--cmt c8d2-->two\r\nfour<!--/c8d2--> three.\r\n',
      'Intro',
      6,
      0,
      'new ',
      'Intro new words here.\r\nOne <!--cmt c8d2-->two\r\nfour<!--/c8d2--> three.',
    ],
    [
      'over two lines of a quote',
      '> Intro words here.\n> One <!--cmt c8d2-->two\n> four<!--/c8d2--> three.\n',
      'Intro',
      6,
      0,
      'new ',
      '> Intro new words here.\n> One <!--cmt c8d2-->two\n> four<!--/c8d2--> three.',
    ],
    [
      // The closer stood after an emphasis, and a `*` typed after it would make the run `**` with
      // the marker in its middle (format §3.1): the closer goes one character further, after the
      // run, and the comment keeps its words (#1995's review).
      'a `*` typed after the emphasis it ends after',
      'One <!--cmt c8d2-->*two*<!--/c8d2--> three.\n',
      '* three',
      1,
      0,
      '*',
      'One <!--cmt c8d2-->*two**<!--/c8d2--> three.',
    ],
    [
      'a `*` typed after an emphasis of two words it ends after',
      'One <!--cmt c8d2-->*two words*<!--/c8d2--> three.\n',
      '* three',
      1,
      0,
      '*',
      'One <!--cmt c8d2-->*two words**<!--/c8d2--> three.',
    ],
  ];
  for (const [label, body, find, offset, length, insert, expected] of kept) {
    it(`${label}: accepting keeps the comment on its words`, () => {
      const { before, after, accepted, id } = widened(body, find, offset, length, insert);
      expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
      expectSound(label, after);
      expect(bodyOf(accepted).trimEnd()).toBe(expected);
      expectEveryOrderRead(`${label}, accepted`, accepted);
      expect(parse(accepted).ledger.comments.map((thread) => thread.id)).toEqual(['c8d2']);
      expect(applyChanges(after, reject(after, id))).toBe(before);
    }, 60_000);
  }

  // Where the edit changes the words the comment is on, or the line its marker stands on, accepting
  // leaves a point comment at the start of the new text, as before.
  const points: [string, string, string, number, number, string][] = [
    [
      'the edit in its words',
      'Intro words here. One <!--cmt c8d2-->two four<!--/c8d2--> three.\n',
      'two',
      3,
      0,
      ' and',
    ],
    [
      'a line break typed in front of it, and its words moved',
      'Intro words here. One <!--cmt c8d2-->two<!--/c8d2--> three. Outro.\n',
      'One ',
      3,
      1,
      '\n',
    ],
    [
      // Its closer stood before the `*` that ends an emphasis: with a letter typed after the `*`, a
      // marker there would keep the `*` from closing, `*two*x` (format §3.1, rule 5; #1995).
      'a letter typed after the emphasis it ends in',
      'Intro words here. One *<!--cmt c8d2-->two<!--/c8d2-->* three.\n',
      '* three',
      1,
      0,
      'x',
    ],
  ];
  for (const [label, body, find, offset, length, insert] of points) {
    it(`${label}: accepting leaves a point comment at the new text's start`, () => {
      const { after, accepted } = widened(body, find, offset, length, insert);
      expectSound(label, after);
      expect(bodyOf(accepted)).toMatch(/^<!--cmt c8d2-->\n/);
      expect(bodyOf(accepted)).not.toContain('<!--/c8d2-->');
    }, 60_000);
  }
});

describe('a comment carried into a widened table replacement beside a deletion (#1995)', () => {
  it('reads alike in every order, the comment a point where its closer would part an emphasis', () => {
    // `table-align-random` at fuzz 6000: Ada's comment over the `b` of `*b*`, then Claude, for Ada,
    // typed `q` after it (widened to the table), then Ada deleted `b*` in the new text. Rejecting the
    // deletion and accepting the replacement put the closer between `b` and `*q`.
    const body = [
      'Intro words.',
      '',
      String.raw`<!--sub k3x9 \| alpha \| x y \| *<!-\-cmt f3gg-\->b<!-\-/f3gg-\->* \n\| -\-\- \| :-\-\-\- \| -\-\- \n\|  \|  \| b \n\|  \| x y \| x y \n-->`,
      '',
      '| alpha | x y | *<!--del d8fg b*-->q ',
      '| --- | :---- | :-- ',
      '|  |  | b ',
      '|  | x y | x y ',
      '<!--/k3x9-->',
      'Outro words.',
    ].join('\n');
    const text = file(body, { k3x9: 'ada', d8fg: 'ada' }, thread('f3gg', 'ada'));
    expect(parse(text).warnings).toEqual([]);
    expectSound('#1995', text);
    const kept = applyChanges(text, reject(text, 'd8fg'));
    const accepted = applyChanges(kept, accept(kept, 'k3x9'));
    expect(bodyOf(accepted)).toContain('*b*q');
    expect(bodyOf(accepted)).not.toContain('<!--/f3gg-->');
    expect(parse(accepted).ledger.comments.map((one) => one.id)).toEqual(['f3gg']);
  }, 60_000);
});
