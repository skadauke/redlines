// The cost of the space after a list marker typed at a sub-item's text start beside another
// person's pending insertion in its parent, in a 0.6 MB file with about 2,000 of their insertions
// (#2439's third review): the sub-item alone is tried before the replacement of the parent item, so
// the key costs about what it does with no mark of theirs beside it. Trying the replacement first,
// as round 3 did, made it 1.8× the Epic's write.

import { describe, expect, it } from 'vitest';
import { trackedEdits } from './track.ts';

const AT = '2026-10-31T09:00Z';
function longFile(crlf: boolean, bo: boolean): { text: string; at: number } {
  const ids: string[] = [];
  const paras: string[] = [];
  for (let k = 0; paras.join('\n\n').length < 300_000; k++) {
    const id = `b${k.toString(36).padStart(3, '0')}`;
    ids.push(id);
    paras.push(
      `Paragraph ${k} has some words, and <!--ins ${id}-->Bo's words<!--/${id}--> follow.`,
    );
  }
  const half = paras.join('\n\n');
  const parent = bo ? '- pw <!--ins bq29-->bo<!--/bq29-->' : '- pw';
  const mid = `${parent}\n  - <!--ins mq29-->\n    1.‸<!--/mq29-->sw`;
  const body = `${half}\n\n${mid}\n\n${half}`;
  const entries = [...ids, 'bq29'].map((id) => `  ${id}: {by: bo, at: ${AT}}\n`).join('');
  const ledger = `\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n${entries}  mq29: {by: ada, at: ${AT}}\n-->\n`;
  let text = body.replace('‸', '') + ledger;
  let at = body.indexOf('‸');
  if (crlf) {
    at += body.slice(0, at).split('\n').length - 1;
    text = text.replaceAll('\n', '\r\n');
  }
  return { text, at };
}

describe.skipIf(!process.env['REDLINES_COST'])(
  'a list marker typed beside their change, its cost',
  () => {
    // In CRLF the widening reads the whole file as the paragraph, and with more than four marks of
    // theirs in it asks where LF writes: #2553. The row fails until that is fixed.
    for (const crlf of [false, true])
      (crlf ? it.fails : it)(
        `costs under twice what it does with no mark of theirs beside it${crlf ? ', CRLF' : ''}`,
        () => {
          const median = (bo: boolean) => {
            const { text, at } = longFile(crlf, bo);
            const times: number[] = [];
            for (let n = 0; n < 7; n++) {
              const start = performance.now();
              trackedEdits(text, [{ from: at, to: at, insert: ' ' }], {
                author: { handle: 'ada', name: 'Ada' },
                time: AT,
              });
              times.push(performance.now() - start);
            }
            return times.sort((a, b) => a - b)[3]!;
          };
          const none = median(false);
          expect(median(true)).toBeLessThan(none * 2 + 5);
        },
        120_000,
      );
  },
);
