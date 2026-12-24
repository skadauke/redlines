// Quote off on a line of a quote that a change reaches into from the line above (#2254): with a
// selection that starts at the line, the check of each decision found no lines of the quote where
// the range lands in the decided file, and threw a TypeError. It now does what a caret on the line
// does: the paragraph leaves the quote, or the edit is refused in words.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, expectEachLineOldOrNew, file } from './test-helpers.ts';
import { newestView } from './views.ts';

const OFF: FormatOp = { kind: 'quote', on: false };
const IDS = ['k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc'];

interface Shape {
  name: string;
  body: string;
  /** Whether Track Changes off takes the paragraph out (or refuses, as a caret on the line does).
   * The callouts were refused until #2423 mapped a range's end through a decision (`commutes`). */
  written: boolean;
}

const SHAPES: (Shape & { who: 'ada' | 'bo' })[] = [];
for (const who of ['ada', 'bo'] as const) {
  const shapes: Shape[] = [
    { name: 'replacement', body: '> w <!--sub g6q2 b-->a\n> x<!--/g6q2-->', written: true },
    { name: 'insertion', body: '> w <!--ins g6q2-->a\n> x<!--/g6q2-->', written: true },
    { name: 'deletion', body: '> w <!--del g6q2-->a\n> x<!--/g6q2--> y', written: true },
    {
      // Rejected, the replacement leaves `beta` in the callout's paragraph, where accepted it
      // leaves two lines: the callout leaves as a whole, alike in both (#2423).
      name: 'replacement in a callout',
      body: '> [!NOTE]\n> w <!--sub g6q2 beta-->alpha\n> x<!--/g6q2-->',
      written: true,
    },
    {
      // Seed 275 of quote-level.test.ts at 300 draws, step 3, the callout alone.
      name: 'seed 275',
      body: '> [!CAUTION]\n> 😀 <!--sub g6q2 beta delta-->alpha\n> x<!--/g6q2--> a-b\n> éclair\n> 42',
      written: true,
    },
  ];
  for (const shape of shapes) SHAPES.push({ ...shape, name: `${who}'s ${shape.name}`, who });
}

/** What Track Changes off does, or the refusal's words. */
function off(doc: string, range: { from: number; to: number }): string {
  try {
    return applyChanges(doc, untrackedFormat(doc, range, OFF, { author: ada }));
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return `refused: ${error.message}`;
  }
}

describe('Quote off on a line a change reaches into (#2254)', () => {
  for (const { name, body, who, written } of SHAPES) {
    for (const eol of ['\n', '\r\n']) {
      const doc = file(body.replaceAll('\n', eol), { g6q2: who });
      const end = bodyOf(doc).trimEnd().length;
      const second = doc.indexOf(`${eol}> x`) + eol.length;
      const x = second + 2;
      const caret = off(doc, { from: x, to: x });
      const ranges = {
        'the line selected': { from: second, to: end },
        'a caret at its start': { from: second, to: second },
        'from its text to the end': { from: x, to: end },
      };
      for (const [where, range] of Object.entries(ranges)) {
        const label = `${name}, ${where}${eol === '\n' ? '' : ', CRLF'}`;
        it(`${label}: Track Changes off does what a caret on the line does`, () => {
          const after = off(doc, range);
          expect(after, label).toBe(caret);
          if (!written) {
            expect(after, label).toMatch(/^refused: /);
            return;
          }
          expect(newestView(after).text, label).not.toMatch(/^> /m);
          expect(parse(after).marks.map((mark) => mark.id)).toEqual(['g6q2']);
          expect(parse(after).warnings).toHaveLength(parse(doc).warnings.length);
          expectSound(label, after);
          expectEveryOrderRead(label, after);
        });
        it(`${label}: Track Changes on writes soundly or refuses in words`, () => {
          let changes;
          try {
            changes = trackedFormat(doc, range, OFF, context(ada, IDS)).changes;
          } catch (error) {
            expect(error, label).toBeInstanceOf(EditError);
            return;
          }
          expectSound(label, applyChanges(doc, changes));
          expectEachLineOldOrNew(label, doc, applyChanges(doc, changes));
        });
      }
    }
  }
});
