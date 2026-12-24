// A quote's text indented one space at a time with Track Changes on (#2323): the fourth space makes
// it indented code, as Track Changes off makes it, and is written as a paragraph's fourth space is,
// not refused in words that name other changes the quote doesn't hold.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { context, ada, file, problemsOf } from './test-helpers.ts';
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

// Bo's marks far from the edit, a block before the quote and one after it, keep their bytes and
// their ledger entries, in a short file and in a long one written on the blocks around the edit
// (the rule of #2598: the oracle doesn't read the parse's problems).
describe('the fourth space beside Bo’s marks in other blocks (#2323)', () => {
  const BEFORE = 'Intro <!--ins b2b2-->bo<!--/b2b2-->.';
  const AFTER = 'After <!--del b3b3 bo-->.';
  const typeBeside = (body: string, eol: string, ids: readonly string[]) => {
    let text = file(body.replace(/\n/g, eol), { b2b2: 'bo', b3b3: 'bo' });
    let left = ids;
    for (let n = 0; n < 4; n++) {
      const at = text.lastIndexOf('alpha');
      text = applyChanges(
        text,
        trackedEdit(text, { from: at, to: at, insert: ' ' }, context(ada, left)),
      );
      left = left.slice(4);
    }
    return text;
  };
  const filler = Array.from({ length: 1000 }, (_, n) => `Para ${n} of the filler text.`).join(
    '\n\n',
  );
  for (const [name, around] of [
    ['a short file', (quote: string) => `${BEFORE}\n\n${quote}\n\n${AFTER}\n`],
    [
      'a file of 30 KB',
      (quote: string) => `${filler}\n\n${BEFORE}\n\n${quote}\n\n${AFTER}\n\n${filler}\n`,
    ],
  ] as const)
    for (const quote of ['> alpha more', '> Para.\n>\n> alpha more', '> > alpha more'])
      for (const eol of ['\n', '\r\n'])
        it(`${name}, ${JSON.stringify(quote)}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
          const body = around(quote);
          const before = file(body.replace(/\n/g, eol), { b2b2: 'bo', b3b3: 'bo' });
          const text = typeBeside(body, eol, IDS);
          const start = parse(before);
          const now = parse(text);
          // No new problem (a mark without its entry reads as `by: unknown`).
          expect(problemsOf(now)).toEqual(problemsOf(start));
          for (const id of ['b2b2', 'b3b3']) {
            const bytes = (p: typeof start, t: string) =>
              p.marks
                .find((m) => m.id === id)
                ?.segments.map((g) => t.slice(g.open.from, (g.close ?? g.open).to))
                .join('|');
            expect(bytes(now, text)).toBe(bytes(start, before));
            expect(now.ledger.marks[id]).toEqual(start.ledger.marks[id]);
          }
          // Ada's one substitution, the quote's text as indented code.
          expect(now.marks.filter((m) => m.entry.by === 'ada').map((m) => m.kind)).toEqual(['sub']);
          const view = newestView(text).text.split(`${eol}${eol}<!-- redlines`)[0]!;
          expect(readAs(view.replace(/\r\n/g, '\n'))).toBe(
            readAs(around(quote.replace(/alpha more$/, '    alpha more'))),
          );
        });
});
