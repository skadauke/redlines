// The cost of a key in the code of a fence in a container (#2561): the stretch reads the fence and
// its containers' lines, not the file, so a key costs what it costs in a short file and grows with
// the file no faster than the file's own reading. Timed only with REDLINES_COST=check.
import { describe, expect, it } from 'vitest';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const PARAGRAPH = 'Filler paragraph with plain words that pad the file out to its size here.';

/** A file of about `size` bytes, a fence in a quoted item in its middle; `‸` is the caret. */
function fenced(size: number, eol: string): { text: string; at: number } {
  const half = Array.from(
    { length: Math.round(size / 2 / (PARAGRAPH.length + 2)) },
    () => PARAGRAPH,
  ).join('\n\n');
  const fence = '- item\n  > ```js\n  > let a = 1;‸\n  > let b = 2;\n  > ```';
  const marked = file(`${half}\n\n${fence}\n\n${half}`).replace(/\r?\n/g, eol);
  return { text: marked.replace('‸', ''), at: marked.indexOf('‸') };
}

function median(text: string, at: number, back: number, insert: string): number {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    trackedEdits(text, [{ from: at - back, to: at, insert }], context(ada, ['p9q8', 'p9q7']));
    times.push(performance.now() - t0);
  }
  return times.sort((a, b) => a - b)[2]!;
}

describe.runIf(process.env.REDLINES_COST === 'check')(
  'a key in a fence in a quoted item, 20 KB to 500 KB (#2561)',
  () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [name, insert, back] of [
        ['Return', `${eol}  > `, 0],
        ['a letter', 'x', 0],
        ['Backspace', '', 1],
      ] as const) {
        it(`${name}${eol === '\n' ? '' : ' (CRLF)'}: under 300 ms at 500 KB, and linear`, () => {
          const small = fenced(20_000, eol);
          const large = fenced(500_000, eol);
          const short = median(small.text, small.at, back, insert);
          const long = median(large.text, large.at, back, insert);
          console.log(
            `${name} ${eol === '\n' ? 'LF' : 'CRLF'}: 20 KB ${short.toFixed(1)} ms, 500 KB ${long.toFixed(1)} ms`,
          );
          expect(long).toBeLessThan(300);
          // 25 times the size: no more than 25 times the cost, and 20 ms of noise.
          expect(long).toBeLessThan(25 * short + 20);
        }, 120_000);
      }
    }
  },
);
