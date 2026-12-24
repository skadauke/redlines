// A widened write's own check (`readsOtherMicromark`) reads the paragraphs the write changes, not the
// file (`stretchOf`). It read the whole body twice in a CRLF file, which holds no `\n\n`: half a
// megabyte took seconds where an LF file took milliseconds (#2435's review). Blank lines are found
// in both alike now (`blank-lines.ts`): the narrowed reading is the whole file's, LF and CRLF, and
// costs the same in both.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { readsOtherMicromark } from './widen.ts';

const IDS = ['p9q8', 'p9q7', 'p9q6', 'p9q5'];

/** `n` paragraphs, Bo's italic in the middle one, LF or CRLF. */
function long(n: number, eol: string): { text: string; at: number } {
  const paras = Array.from({ length: n }, (_, i) =>
    i === n >> 1
      ? `Middle paragraph with <!--fmt k3x9 +italic-->*his*<!--/k3x9--> words in it.`
      : `Paragraph ${i} with plain words that pad the file.`,
  );
  const text = file(paras.join('\n\n'), { k3x9: 'bo' }).replace(/\n/g, eol);
  return { text, at: text.indexOf('*his*') - 1 };
}

describe('a key beside his italic in a long file, LF and CRLF', () => {
  for (const eol of ['\n', '\r\n'] as const) {
    const name = eol === '\n' ? 'LF' : 'CRLF';
    // `*` and a letter right before his italic: the narrowed reading is the whole file's.
    for (const insert of ['*', 'x', '**'])
      it(`${JSON.stringify(insert)} (${name}): read narrowed as the whole file reads`, () => {
        const { text, at } = long(400, eol);
        let changes;
        try {
          changes = trackedEdits(
            text,
            [{ from: at, to: at, insert }],
            context(ada, [...IDS]),
          ).changes;
        } catch {
          // Refused or asked: there is no write to read.
          return;
        }
        expect(readsOtherMicromark(text, changes)).toBe(readsOtherMicromark(text, changes, true));
        expect(applyChanges(text, changes)).not.toBe(text);
      });
  }
});

describe('a change on a line of spaces between paragraphs, LF and CRLF', () => {
  // (the review of #2596: the blank line found before the change was the line it is on, and the
  // stretch started after the change)
  for (const eol of ['\n', '\r\n'] as const)
    for (const insert of ['x', '*', '> '])
      it(`${JSON.stringify(insert)} (${eol === '\n' ? 'LF' : 'CRLF'}): read narrowed as whole`, () => {
        const paras = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} with plain words.`);
        const body = paras.join('\n\n').replace('\n\nParagraph 40', '\n   \nParagraph 40');
        const text = file(body, {});
        const crlf = text.replace(/\n/g, eol);
        const at = crlf.indexOf('   ') + 1;
        let changes;
        try {
          changes = trackedEdits(crlf, [{ from: at, to: at, insert }], context(ada, [...IDS]))
            .changes;
        } catch {
          return;
        }
        expect(readsOtherMicromark(crlf, changes)).toBe(readsOtherMicromark(crlf, changes, true));
      });
});

describe.runIf(process.env.REDLINES_COST === 'check')(
  'the cost of a widened key in half a megabyte, LF and CRLF',
  () => {
    const median = (eol: string) => {
      const { text, at } = long(10_000, eol);
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const changes = trackedEdits(
          text,
          [{ from: at, to: at, insert: '*' }],
          context(ada, [...IDS]),
        ).changes;
        readsOtherMicromark(text, changes);
        times.push(performance.now() - t0);
      }
      return times.sort((a, b) => a - b)[2]!;
    };
    it('CRLF costs what LF does, within half again', () => {
      const lf = median('\n');
      expect(median('\r\n')).toBeLessThan(1.5 * lf + 20);
    }, 120_000);
  },
);
