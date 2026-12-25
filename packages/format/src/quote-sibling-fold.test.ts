// A key in one block of a quote, with another person's mark in another block of it (#2576): the
// edit never takes their mark into the old text of a replacement of the whole quote. It is written
// in its own block, or, where nothing there reads right, asked about (made without tracking only
// if the person agrees). Their mark stays where it is, byte for byte.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const IDS = Array.from(
  { length: 60 },
  (_, n) => `w${'bcdfghjkmn'[n % 10]}${'pqrstvwxz2'[Math.floor(n / 10) % 10]}k`,
);

/** Bo's marks, written in a body. */
const BO = {
  ins: '<!--ins b2b2-->bo<!--/b2b2-->',
  del: '<!--del b2b2 bo-->',
  cmt: '<!--cmt b2b2-->bo<!--/b2b2-->',
} as const;

const shapes = (mark: string) => [
  // Bo's mark in the first paragraph, the key in the second.
  [`> Para ${mark}.\n>\n> ‸alpha more`, 'the second paragraph'],
  // The key in the first, Bo's mark in the second.
  [`> ‸alpha more\n>\n> Para ${mark}.`, 'the first paragraph'],
  // A callout's text after its title, Bo's mark in a paragraph after it.
  [`> [!NOTE]\n> ‸alpha more\n>\n> Para ${mark}.`, 'a callout'],
];

const keys: [string, string, number][] = [
  ['four spaces', ' ', 4],
  ['a tab', '\t', 1],
  ['a space, then a tab', ' \t', 1],
];

function typed(text: string, insert: string, times: number, at: () => number): string {
  let now = text;
  let ids = IDS;
  for (let n = 0; n < times; n++) {
    for (const ch of insert) {
      const where = at.call(null) + (now.length - text.length) * 0;
      const pos = now.lastIndexOf('alpha');
      void where;
      now = applyChanges(
        now,
        trackedEdit(now, { from: pos, to: pos, insert: ch }, context(ada, ids)),
      );
      ids = ids.slice(6);
    }
  }
  return now;
}

describe('a key in a quote beside Bo’s mark in another block (#2576)', () => {
  for (const [kind, mark] of Object.entries(BO))
    for (const [shape, where] of shapes(mark))
      for (const eol of ['\n', '\r\n'])
        for (const [name, insert, times] of keys)
          it(`${name} in ${where}, Bo's ${kind}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
            const body = `Intro.\n\n${shape.replace('‸', '')}\n\nAfter.\n`.replace(/\n/g, eol);
            const text = file(body, { b2b2: 'bo' });
            const marker = (t: string) => {
              const p = parse(t);
              const m = p.marks.find((found) => found.id === 'b2b2');
              return m
                ? m.segments.map((g) => t.slice(g.open.from, (g.close ?? g.open).to)).join('|')
                : null;
            };
            let after: string;
            try {
              after = typed(text, insert, times, () => 0);
            } catch (error) {
              // Asked about: the editor offers to make it without tracking.
              expect(error).toBeInstanceOf(EditError);
              expect((error as EditError).code).toBe('no-legal-placement');
              return;
            }
            // Bo's mark where it was, byte for byte, in no payload.
            expect(marker(after)).toBe(marker(text));
            expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).not.toContain(
              'b2b2',
            );
            expect(parse(after).ledger.marks['b2b2']).toEqual(parse(text).ledger.marks['b2b2']);
            expectSound(shape, after);
          });
});
