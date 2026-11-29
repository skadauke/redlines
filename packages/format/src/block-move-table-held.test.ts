// A tracked move of a table that holds another person's pending change (#1373, Test Drive step 6.4):
// the move is written as the blocks it passes moving the other way, so that the table, and Bo's
// change in it, stay where they are. The move is one change of Ada's; Bo's change stays his and is
// decided on its own; every order of decisions reads alike; rejecting Ada's move gives the body back
// byte for byte, and accepting it leaves Bo's marks as they were. Where the blocks the table passes
// hold a pending change too, no sound write is known yet, and the person is asked.

import { describe, expect, it, vi } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { newestView } from './views.ts';
import { Untrackable } from './widen.ts';

vi.setConfig({ testTimeout: 120_000 });

/** A random source that never runs out, for the ids of the move. */
function source(seed: number): (n: number) => Uint8Array {
  let state = seed;
  return (n) => {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      bytes[i] = state >> 16;
    }
    return bytes;
  };
}

/** Bo's change in the table's Q3 row, as Build 22's Roadmap table has Ada's. */
const IN_TABLE: Record<string, string> = {
  ins: '| Q3 | Quarto | Bo<!--ins k3x9--> and Ada<!--/k3x9--> |',
  del: '| Q3 | Quarto | Bo<!--del k3x9  and Ada--> |',
  sub: '| Q3 | Quarto | <!--sub k3x9 Ada-->Bo<!--/k3x9--> |',
};

const table = (row: string) =>
  `| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q1 | Review | Ada |\n${row}\n| Q4 | Word | Ada |`;

/** The table moved by Ada past the blocks `passed`, `down` or `up`, under a heading and above `next`. */
function move(
  row: string,
  where: 'down' | 'up',
  passed: string[],
  next = 'Last paragraph.',
  /** Whose the pending changes in the passed blocks are. */
  passedBy = 'bo',
) {
  const block = table(row);
  const body =
    where === 'down'
      ? ['## Roadmap', block, ...passed, next].join('\n\n')
      : ['## Roadmap', ...passed, block, next].join('\n\n');
  const marks: Record<string, string> = { k3x9: 'bo' };
  for (const id of passed.join('').match(/(?<=<!--(?:ins|del|sub) )[a-z0-9]{4}/g) ?? []) {
    marks[id] = passedBy;
  }
  const text = file(`${body}\n`, marks);
  const view = newestView(text);
  const at = view.text.indexOf('| Quarter');
  const found = blockRunAt(text, { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1) });
  if (!found || found.kind !== 'table') throw new Error('no table');
  const index = where === 'down' ? found.last + 1 + passed.length : found.first - passed.length;
  const gap = found.gaps.find((g) => g.index === index);
  if (!gap) throw new Error('no gap');
  const done = trackedBlockMove(text, found, gap, { ...context(ada), random: source(7) });
  if (!done) throw new Error('no move');
  return { text, after: applyChanges(text, done.changes) };
}

describe('a table that holds another person’s pending change moves tracked (#1373)', () => {
  const plain = ['A paragraph under the table.', 'Another paragraph.'];
  for (const [kind, row] of Object.entries(IN_TABLE)) {
    for (const where of ['down', 'up'] as const) {
      for (const count of [1, 2]) {
        it(`Bo's ${kind} in the table, moved ${where} past ${count} block(s)`, () => {
          const { text, after } = move(row, where, plain.slice(0, count));
          const label = `${kind} ${where} ${count}`;
          // Every order of Ada's move and Bo's change reads alike.
          expectEveryOrderRead(label, after);
          // The move is Ada's alone: Bo's row is as he left it, markers and all.
          expect(after, `${label}: Bo's row`).toContain(row);
          expect(after.match(/k3x9/g)?.length, `${label}: Bo's mark once`).toBe(
            text.match(/k3x9/g)?.length,
          );
          // Rejecting Ada's move gives the body back byte for byte.
          const rejected = applyChanges(
            after,
            rejectAll(after, (mark) => mark.entry.by === 'ada'),
          );
          expect(bodyOf(rejected), `${label}: rejected`).toBe(bodyOf(text));
          // Accepting it puts the table at its new place, with Bo's change still pending.
          const accepted = applyChanges(
            after,
            acceptAll(after, (mark) => mark.entry.by === 'ada'),
          );
          expect(accepted, `${label}: accepted keeps Bo's change`).toContain(row);
          const blocks = bodyOf(accepted).split(/\n\n/);
          const tableAt = blocks.findIndex((b) => b.startsWith('| Quarter'));
          expect(tableAt, `${label}: the table at its new place`).toBe(
            where === 'down' ? 1 + count : 1,
          );
        });
      }
    }
  }

  it('moves down to a heading as well: the blocks it passes go up, under the heading above', () => {
    const { after } = move(IN_TABLE['sub']!, 'down', plain.slice(0, 1), '## Blocks');
    expectEveryOrderRead('down to a heading', after);
  });

  it('moves past blocks that hold the mover’s own pending change, which move with them', () => {
    for (const own of [
      'Two <!--ins m2bd-->new<!--/m2bd--> words.',
      'Two <!--del m2bd old -->words.',
      'Two <!--sub m2bd old-->new<!--/m2bd--> words.',
    ]) {
      for (const where of ['down', 'up'] as const) {
        const { text, after } = move(IN_TABLE['sub']!, where, [own], 'Last paragraph.', 'ada');
        const label = `${own} ${where}`;
        expectEveryOrderRead(label, after);
        expect(after, `${label}: Bo's row`).toContain(IN_TABLE['sub']);
        const rejected = applyChanges(
          after,
          rejectAll(after, (mark) => mark.entry.by === 'ada'),
        );
        expect(newestView(rejected).text, `${label}: rejected`).toBe(
          newestView(
            applyChanges(
              text,
              rejectAll(text, (mark) => mark.entry.by === 'ada'),
            ),
          ).text,
        );
      }
    }
  });

  // What is left (#1373): no sound write is known yet for these, so the person is asked.
  it('asks, where the blocks the table passes hold a pending change too', () => {
    const passed = ['Two <!--ins m2bd-->new<!--/m2bd--> words.'];
    expect(() => move(IN_TABLE['sub']!, 'down', passed)).toThrow(Untrackable);
  });

  it('asks, where it moves up and a heading follows it: the blocks it passes would go after it', () => {
    expect(() => move(IN_TABLE['sub']!, 'up', plain.slice(0, 1), '## Blocks')).toThrow(Untrackable);
  });
});
