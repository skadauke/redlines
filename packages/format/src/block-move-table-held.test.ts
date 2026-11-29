// A tracked move of a table that holds another person's pending change (#1373, Test Drive step 6.4):
// the move is written as the blocks it passes moving the other way, so that the table, and Bo's
// change in it, stay where they are. The move is one change of Ada's; Bo's change stays his and is
// decided on its own; every order of decisions reads alike; rejecting Ada's move gives the body back
// byte for byte, and accepting it leaves Bo's marks as they were. Where the blocks the table passes
// hold a pending change too, no sound write is known yet, and the person is asked.

import { describe, expect, it, vi } from 'vitest';
import { blockRunAt, neighbourGap, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { parse } from './parse.ts';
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

/** The ids of the move a decision made from `text` to `after` wrote: its card's marks, one group. */
function cardOf(text: string, after: string): string[] {
  const made = parse(after).marks.find((mark) => !parse(text).marks.some((m) => m.id === mark.id));
  const group = made?.entry.group;
  return group
    ? parse(after)
        .marks.filter((m) => m.entry.group === group)
        .map((m) => m.id)
    : [];
}

/** One ⌥↓ or ⌥↑ of the table, tracked by Ada. */
function step(text: string, where: 'down' | 'up', seed: number): string {
  const view = newestView(text);
  const at = view.text.indexOf('| Quarter');
  const run = blockRunAt(text, { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1) });
  const gap = run && neighbourGap(run, where === 'up');
  if (!run || !gap) throw new Error('no gap');
  const done = trackedBlockMove(text, run, gap, { ...context(ada), random: source(seed) });
  if (!done) throw new Error('no move');
  return applyChanges(text, done.changes);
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
          // Rejected from its card, the move gives the body back byte for byte.
          const ids = cardOf(text, after);
          const rejected = applyChanges(after, rejectMarks(after, ids));
          expect(bodyOf(rejected), `${label}: rejected`).toBe(bodyOf(text));
          // Accepted from its card, the table is at its new place, Bo's change still pending.
          const accepted = applyChanges(after, acceptMarks(after, ids));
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

  it('asks, where the blocks it passes hold the mover’s own pending change (#1052)', () => {
    // A fine move of them would rewrite her change: her deletion joined to the move's, her
    // replacement's acceptance refused, her insertion taken into the move's.
    for (const own of [
      'Two <!--ins m2bd-->new<!--/m2bd--> words.',
      'Two <!--del m2bd old -->words.',
      'Two <!--sub m2bd old-->new<!--/m2bd--> words.',
    ]) {
      for (const where of ['down', 'up'] as const) {
        expect(
          () => move(IN_TABLE['sub']!, where, [own], 'Last paragraph.', 'ada'),
          `${own} ${where}`,
        ).toThrow(Untrackable);
      }
    }
  });

  it('two moves in a row: the second is a move of its own, or asks', () => {
    // ⌥↓ twice on a held table: the second move's paragraph was written into the first move's
    // insertion, so that neither card decided its own move (rejecting the first lost "P two.", and
    // rejecting the second joined "P one.P two.", in the review of #1459), and the card guard asked.
    // The first move's copy is no insertion of Ada's to join now (format §3.14, #1463), so the
    // second move is written apart from it where a fine form holds: its card gives the first
    // move's file back, and every order reads alike. Where none holds, the person is asked.
    const body = `## H\n\n${table(IN_TABLE['sub']!)}\n\nP one.\n\nP two.\n\nP three.\n\nLast.\n`;
    const text = file(body, { k3x9: 'bo' });
    const once = step(text, 'down', 7);
    const ids = cardOf(text, once);
    expect(ids.length, 'the first move is written').toBeGreaterThan(0);
    expect(bodyOf(applyChanges(once, rejectMarks(once, ids))), 'its card rejects it').toBe(
      bodyOf(text),
    );
    for (const second of ['down', 'up'] as const) {
      let twice: string;
      try {
        twice = step(once, second, 11);
      } catch (error) {
        if (error instanceof Untrackable) continue;
        throw error;
      }
      const card = cardOf(once, twice);
      expect(card.length, `then ${second}: a card`).toBeGreaterThan(0);
      expect(bodyOf(applyChanges(twice, rejectMarks(twice, card))), `then ${second}`).toBe(
        bodyOf(once),
      );
      // The two cards in either order, rejected and accepted, read alike (every order of the seven
      // marks, one by one, is more than a test can try here).
      const first = cardOf(text, once);
      const decide = (t: string, ids: string[], how: 'a' | 'r') =>
        applyChanges(t, how === 'a' ? acceptMarks(t, ids) : rejectMarks(t, ids));
      for (const how of ['a', 'r'] as const) {
        for (const other of ['a', 'r'] as const) {
          const one = decide(decide(twice, first, how), card, other);
          const two = decide(decide(twice, card, other), first, how);
          expect(newestView(one).text, `then ${second}: ${how}${other}`).toBe(newestView(two).text);
        }
      }
    }
  });

  // What is left (#1373, #1463): no sound write is known yet for these, so the person is asked.
  it('asks, where a fence or a rule is passed, or the table is first and moves down, or last and up', () => {
    const t = table(IN_TABLE['sub']!);
    const cases: [string, string, 'down' | 'up'][] = [
      ['first, down', `${t}\n\nP one.\n\nLast.`, 'down'],
      ['last, up', `First.\n\nP one.\n\n${t}`, 'up'],
      ['a fence passed', `## H\n\n${t}\n\n\`\`\`\ncode\n\`\`\`\n\nLast.`, 'down'],
      ['a rule passed', `## H\n\n${t}\n\n---\n\nLast.`, 'down'],
    ];
    for (const [name, body, where] of cases) {
      expect(() => step(file(`${body}\n`, { k3x9: 'bo' }), where, 7), name).toThrow(Untrackable);
    }
  });

  it('asks, where the blocks the table passes hold a pending change too', () => {
    const passed = ['Two <!--ins m2bd-->new<!--/m2bd--> words.'];
    expect(() => move(IN_TABLE['sub']!, 'down', passed)).toThrow(Untrackable);
  });

  it('asks, where it moves up and a heading follows it: the blocks it passes would go after it', () => {
    expect(() => move(IN_TABLE['sub']!, 'up', plain.slice(0, 1), '## Blocks')).toThrow(Untrackable);
  });
});
