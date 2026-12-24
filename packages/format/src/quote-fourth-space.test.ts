// A quote's text indented one space at a time with Track Changes on (#2323): the fourth space makes
// it indented code, as Track Changes off makes it, and is written as a paragraph's fourth space is,
// not refused in words that name other changes the quote doesn't hold.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound, readAs } from './oracle.ts';
import { context, ada, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

const IDS = Array.from({ length: 40 }, (_, n) => `q${String(n).padStart(2, '0')}z`.slice(0, 4));

/** The body with `count` spaces typed one at a time at the caret (‸), Track Changes on. */
function typeSpaces(body: string, count: number, eol: string): string {
  let text = file(body.replace('‸', '').replace(/\n/g, eol), {});
  let ids = IDS;
  for (let n = 0; n < count; n++) {
    // The caret is in front of the text's newest `alpha`: a substitution holds the old one first,
    // in its opener.
    const at = text.lastIndexOf('alpha');
    text = applyChanges(
      text,
      trackedEdit(text, { from: at, to: at, insert: ' ' }, context(ada, ids)),
    );
    ids = ids.slice(4);
  }
  return text;
}

const shapes = [
  'Intro.\n\n> ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> Para.\n>\n> ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> > ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> [!NOTE]\n> ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> - item\n>\n>   ‸alpha more\n\nAfter.\n',
  'Intro.\n\n> Para.\n>\n> ‸alpha more\n>\n> Last.\n\nAfter.\n',
];

describe('a quote indented one space at a time, Track Changes on (#2323)', () => {
  for (const shape of shapes)
    for (const eol of ['\n', '\r\n'])
      for (const count of [1, 2, 3, 4, 5, 6])
        it(`${JSON.stringify(shape)}, ${count} space(s), ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
          const text = typeSpaces(shape, count, eol);
          expectSound(shape, text);
          const plain = shape.replace('‸', ' '.repeat(count));
          // It reads as Track Changes off writes it (a closer's line may leave a blank quote line).
          const body = (t: string) => t.replace(/\r\n/g, '\n').split('\n\n<!-- redlines')[0]!;
          expect(readAs(body(newestView(text).text))).toBe(readAs(plain));
        });
});

// The bytes of the fourth space: one substitution of the quote's line by the code line, with the
// quote's markers in its old text, in LF and CRLF (the review of #2542).
describe('the fourth space’s bytes (#2323)', () => {
  const pins: [string, string][] = [
    [
      'Intro.\n\n> ‸alpha more\n\nAfter.\n',
      'Intro.\n\n<!--sub q2zq > alpha more-->\n\n>     alpha more\n<!--/q2zq-->\n\nAfter.\n',
    ],
    [
      'Intro.\n\n> Para.\n>\n> ‸alpha more\n\nAfter.\n',
      'Intro.\n\n<!--sub q2zq > Para.\\n>\\n> alpha more-->\n\n> Para.\n>\n>     alpha more\n<!--/q2zq-->\n\nAfter.\n',
    ],
    [
      'Intro.\n\n> > ‸alpha more\n\nAfter.\n',
      'Intro.\n\n<!--sub q2zq > > alpha more-->\n\n> >     alpha more\n<!--/q2zq-->\n\nAfter.\n',
    ],
  ];
  // In a long file, written on the blocks around it: the same bytes, and the rest as it was.
  it('in a file of 30 KB, as in a short one', () => {
    const filler = Array.from({ length: 1000 }, (_, n) => `Para ${n} of the filler text.`).join(
      '\n\n',
    );
    for (const [shape, bytes] of pins) {
      const text = typeSpaces(`${filler}\n\n${shape}\n${filler}\n`, 4, '\n');
      expect(text.split('\n\n<!-- redlines')[0]).toBe(`${filler}\n\n${bytes}\n${filler}\n`);
      expect(text.length).toBeGreaterThan(40_000);
    }
  });
  for (const [shape, bytes] of pins)
    for (const eol of ['\n', '\r\n'])
      it(`${JSON.stringify(shape)}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = typeSpaces(shape, 4, eol);
        expect(text.split(`${eol}${eol}<!-- redlines`)[0]).toBe(bytes.replace(/\n/g, eol));
      });
});

// A timing test, run with REDLINES_COST set as the others are: a busy machine can't time it. The
// fourth space in a long file costs what it costs in a short one: it is written on the blocks
// around it (`excerptOf`), not on the whole file (the review of #2542: 1.2 to 3.8 s at 0.5 MB).
describe.skipIf(!process.env['REDLINES_COST'])('the cost of the fourth space (#2323)', () => {
  it('is about the same at 0.5 MB as at 20 KB', () => {
    const long = (size: number) => {
      const paras: string[] = [];
      for (let n = 0, length = 0; length < size; n++) {
        const para = `Para ${n} is a plain paragraph of filler text that runs on for a while.`;
        paras.push(para);
        length += para.length + 2;
      }
      paras.splice(paras.length >> 1, 0, '> ‸alpha more');
      return `Intro.\n\n${paras.join('\n\n')}\n\nAfter.\n`;
    };
    const time = (size: number) => {
      const text = typeSpaces(long(size), 3, '\n');
      const at = text.lastIndexOf('alpha');
      const runs: number[] = [];
      for (let i = 0; i < 6; i++) {
        const start = performance.now();
        trackedEdit(text, { from: at, to: at, insert: ' ' }, context(ada, IDS));
        runs.push(performance.now() - start);
      }
      return runs.slice(1).sort((a, b) => a - b)[2]!;
    };
    const small = time(20_000);
    const large = time(500_000);
    expect(large).toBeLessThan(small * 4 + 50);
  }, 300_000);
});
