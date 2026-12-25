// A CRLF file and its LF twin are the same document: a key in one writes what it writes in the
// other, but for the line breaks, or both ask alike. The widening found paragraphs with `'\n\n'`,
// which a CRLF file never holds, so in CRLF it read the whole file as the paragraph: past four marks
// in the file the orders were 'unread', and a key beside Bo's mark asked where LF wrote (#2553).
// Each row runs in both line endings, and the two must agree.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { parse } from './parse.ts';
import { ada, context, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const REST = 'bcdfghjkmnpqrstvwxz23456789';
const IDS = ['p9q8', 'p9q7', 'p9q6', 'p9q5', 'p9q4', 'p9q3', 'p9q2', 'p9q9'];

/** What a key writes, with the line breaks as LF, or the words of its refusal. Every row's file
 * holds Bo's marks in the blocks before and after the key's, far from it, and no write drops one
 * of their ledger entries (#2598). */
function written(text: string, from: number, to: number, insert: string, entries = true): string {
  let file: string;
  try {
    file = applyChanges(
      text,
      trackedEdits(text, [{ from, to, insert }], context(ada, IDS)).changes,
    );
  } catch (error) {
    return `refused: ${(error as Error).message}`;
  }
  if (!entries) return file;
  const missing = (source: string) =>
    problemsOf(parse(source)).filter((problem) => problem.startsWith('missing-entry'));
  const before = new Set(missing(text));
  expect(missing(file).filter((problem) => !before.has(problem))).toEqual([]);
  return file.replace(/\r\n/g, '\n');
}

/** The same key in the CRLF twin of an LF `text`: the place moved past the `\r`s in front of it. */
function twins(text: string, from: number, to: number, insert: string): [string, string] {
  const crlf = text.replace(/\n/g, '\r\n');
  const at = (k: number) => k + (text.slice(0, k).match(/\n/g)?.length ?? 0);
  return [
    written(text, from, to, insert),
    written(crlf, at(from), at(to), insert.replace(/\n/g, '\r\n')),
  ];
}

/** A file whose paragraphs each hold an insertion of Bo's, `middle` among them. */
function marked(paragraphs: number, middle: string, more: Record<string, string> = {}): string {
  const ids = Array.from({ length: paragraphs }, (_, n) => {
    const d = (k: number) => REST[Math.floor(n / REST.length ** k) % REST.length];
    return `b${d(2)}${d(1)}${d(0)}`;
  });
  const body = ids.map((id, n) => `Paragraph ${n} <!--ins ${id}-->bo<!--/${id}--> words.`);
  body.splice(paragraphs >> 1, 0, middle);
  const marks = [...ids.map((id) => [id, 'bo']), ...Object.entries(more)];
  return `${body.join('\n\n')}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n${marks.map(([id, by]) => `  ${id}: {by: ${by}, at: 2026-10-30T09:00Z}`).join('\n')}\n-->\n`;
}

describe('a key in a CRLF file writes what it writes in its LF twin (#2553)', () => {
  // #2553's row: a space typed after `1.` in Ada's insertion of a sub-item, beside Bo's insertion
  // in the item above, among 4,000 paragraphs that each hold one of his.
  it('the space after `1.` in a sub-item, 4,000 paragraphs of his marks', () => {
    const middle = '- pw <!--ins bq29-->bo<!--/bq29-->\n  - <!--ins mq29-->\n    1.‸<!--/mq29-->sw';
    const text = marked(4000, middle, { bq29: 'bo', mq29: 'ada' });
    const at = text.indexOf('‸');
    const [lf, crlf] = twins(text.replace('‸', ''), at, at, ' ');
    expect(crlf).toBe(lf);
  }, 60_000);

  // Keys beside Bo's marks in a file past two kilobytes, where the reading is narrowed: a letter, a
  // delimiter, Return and Backspace at each place of the middle block.
  for (const [name, middle] of [
    ['a paragraph with his italic', 'Text <!--fmt kq29 +italic-->*his*<!--/kq29--> and more.'],
    ['an item with his insertion', '- one <!--ins kq29-->bo<!--/kq29-->\n- two'],
    ['a quote with his deletion', '> one <!--del kq29 xx-->two\n> three'],
    ['a loose item', '- one\n\n  later <!--ins kq29-->bo<!--/kq29--> words\n\n- two'],
  ] as const) {
    it(`${name}: every key at every place`, () => {
      const text = marked(40, middle, { kq29: 'bo' });
      const start = text.indexOf(middle);
      let keys = 0;
      for (let at = start; at <= start + middle.length; at++) {
        for (const [insert, back] of [
          ['x', 0],
          ['*', 0],
          ['\n\n', 0],
          ['', 1],
        ] as const) {
          if (text.slice(at - back, at + 4).includes('<!-') && back) continue;
          const [lf, crlf] = twins(text, at - back, at, insert);
          expect(crlf, `${JSON.stringify(insert || 'Backspace')} at ${at - start}`).toBe(lf);
          keys++;
        }
      }
      expect(keys).toBeGreaterThan(40);
    }, 120_000);
  }
});

describe.runIf(process.env.REDLINES_COST === 'check')(
  'the cost of #2553’s key, LF and CRLF (0.6 MB)',
  () => {
    it('CRLF costs what LF does, within half again', () => {
      const middle =
        '- pw <!--ins bq29-->bo<!--/bq29-->\n  - <!--ins mq29-->\n    1.‸<!--/mq29-->sw';
      const marked4000 = marked(4000, middle, { bq29: 'bo', mq29: 'ada' });
      const median = (eol: string) => {
        const text = marked4000.replace(/\n/g, eol);
        const at = text.indexOf('‸');
        const plain = text.replace('‸', '');
        const times: number[] = [];
        for (let i = 0; i < 5; i++) {
          const t0 = performance.now();
          // (the write alone, not the check of the ledger)
          written(plain, at, at, ' ', false);
          times.push(performance.now() - t0);
        }
        return times.sort((a, b) => a - b)[2]!;
      };
      const lf = median('\n');
      expect(median('\r\n')).toBeLessThan(1.5 * lf + 20);
    }, 300_000);
  },
);
