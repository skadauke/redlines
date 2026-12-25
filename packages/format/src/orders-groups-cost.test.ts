// The cost of the every-order reading by groups (#2589): a key beside ten of Bo's marks in ten
// cells of a table costs no more than one beside none, half again and 20 ms at most, at half a
// megabyte. Timed only with REDLINES_COST=check.
import { describe, expect, it } from 'vitest';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const PARAGRAPH = 'Filler paragraph with plain words that pad the file out to its size here.';
const REST = 'bcdfghjkmnpqrstvwxz23456789';

function table(marked: boolean): { text: string; at: number } {
  const half = Array.from({ length: Math.round(250_000 / (PARAGRAPH.length + 2)) }, () => PARAGRAPH).join('\n\n');
  const ids = Array.from({ length: 10 }, (_, i) => `b${REST[i]}2z`);
  const cell = (i: number) => (marked ? `c${i} <!--ins ${ids[i]}-->bo<!--/${ids[i]}-->` : `c${i} bo`);
  const rows = [0, 5].map((r) => `| ${[0, 1, 2, 3, 4].map((c) => cell(r + c)).join(' | ')} |`);
  const grid = `| a | b | c | d | e |\n| - | - | - | - | - |\n${rows.join('\n')}\n| x‸ | y | z | w | v |`;
  const text = file(`${half}\n\n${grid}\n\n${half}`, marked ? Object.fromEntries(ids.map((id) => [id, 'bo'])) : {});
  return { text: text.replace('‸', ''), at: text.indexOf('‸') };
}

function median({ text, at }: { text: string; at: number }): number {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    trackedEdits(text, [{ from: at, to: at, insert: '*' }], context(ada, ['p9q8', 'p9q7', 'p9q6']));
    times.push(performance.now() - t0);
  }
  return times.sort((a, b) => a - b)[2]!;
}

describe.runIf(process.env.REDLINES_COST === 'check')('a key beside ten marks in ten cells (#2589)', () => {
  it('costs no more than half again a key beside none, at 0.5 MB', () => {
    const none = median(table(false));
    const ten = median(table(true));
    console.log(`beside none ${none.toFixed(1)} ms, beside ten marks ${ten.toFixed(1)} ms`);
    expect(ten).toBeLessThan(1.5 * none + 20);
  }, 300_000);
});
