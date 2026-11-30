// A tracked move of a table that holds another person's pending change (#1373, #1463, #1569, Test
// Drive steps 6.4 and 8.3): the table moves, its copy carrying Bo's change live (format §3.14), or,
// where that can't be written, the blocks it passes move the other way, so that the table, and Bo's
// change in it, stay where they are. The move is one change of Ada's; Bo's change stays his and is
// decided on its own; every order of decisions reads alike; rejecting Ada's move gives the body back
// byte for byte, and accepting it leaves Bo's marks as they were.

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
          // The move is Ada's alone: Bo's mark is written once, as he left it.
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

  it('carries the table past blocks that hold a pending change, the mover’s own or Bo’s (#1463)', () => {
    // A fine move of the blocks it passes would rewrite their changes (#1052): the table moves
    // instead, with Bo's change carried in its copy, and the blocks it passes are not touched.
    const cases: [string, string][] = [
      ['Two <!--ins m2bd-->new<!--/m2bd--> words.', 'ada'],
      ['Two <!--del m2bd old -->words.', 'ada'],
      ['Two <!--sub m2bd old-->new<!--/m2bd--> words.', 'ada'],
      ['Two <!--ins m2bd-->new<!--/m2bd--> words.', 'bo'],
    ];
    for (const [kind, row] of Object.entries(IN_TABLE)) {
      for (const [passed, by] of cases) {
        for (const where of ['down', 'up'] as const) {
          const label = `${kind}: ${passed} by ${by}, ${where}`;
          const { text, after } = move(row, where, [passed], 'Last paragraph.', by);
          expectCarried(label, text, after, row, [passed]);
        }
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

  // The cases #1463 listed, which asked before the copy carried Bo's change (#1569).
  it('carries the table past a rule or an HTML block, as the first or last block, and up to a heading', () => {
    const t = table(IN_TABLE['sub']!);
    const picture =
      '## Picture\n\n<!--sub x7vz ![A sketch](sketch.png)-->\n\n<img src="sketch.png" alt="A sketch" width="435">\n<!--/x7vz-->\n\n<img src="sketch.png" alt="Resized" width="320">';
    const cases: [string, string, 'down' | 'up', Record<string, string>][] = [
      ['first, down', `${t}\n\nP one.\n\nLast.`, 'down', {}],
      ['last, up', `First.\n\nP one.\n\n${t}`, 'up', {}],
      ['a rule passed', `## H\n\n${t}\n\n---\n\nLast.`, 'down', {}],
      ['up, a heading after it', `## H\n\nP one.\n\n${t}\n\n## Blocks`, 'up', {}],
      // Test Drive step 8.3: past the Picture section, whose replacement is Stephan's.
      [
        'the Picture section',
        `## Roadmap\n\n${t}\n\n${picture}\n\n## Blocks\n\nThird.`,
        'down',
        { x7vz: 'ada' },
      ],
    ];
    for (const [name, body, where, others] of cases) {
      const text = file(`${body}\n`, { k3x9: 'bo', ...others });
      let after: string;
      if (name === 'the Picture section') {
        // One drag, to the gap above "Third.".
        const view = newestView(text);
        const at = view.text.indexOf('| Quarter');
        const run = blockRunAt(text, {
          from: view.map.toSource(at, 1),
          to: view.map.toSource(at, 1),
        })!;
        const gap = run.gaps.find((g) => g.at === text.indexOf('Third.'))!;
        const done = trackedBlockMove(text, run, gap, { ...context(ada), random: source(7) });
        after = applyChanges(text, done!.changes);
      } else after = step(text, where, 7);
      expectCarried(name, text, after, IN_TABLE['sub']!, []);
    }
  });

  it('asks, where a fence is passed: no fine write of a table past a fence is known (#1463)', () => {
    // A table with no marks is widened there too; a widened table move never holds Bo's change.
    const body = `## H\n\n${table(IN_TABLE['sub']!)}\n\n\`\`\`\ncode\n\`\`\`\n\nLast.`;
    expect(() => step(file(`${body}\n`, { k3x9: 'bo' }), 'down', 7)).toThrow(Untrackable);
  });
});

/** The checks of a carried move of the table: every order reads alike, its card rejects it byte for
 * byte, accepting it leaves Bo's row at the new place as he left it, and the blocks `untouched` are
 * as they were. */
function expectCarried(
  label: string,
  text: string,
  after: string,
  row: string,
  untouched: string[],
) {
  expect(parse(after).warnings, label).toEqual([]);
  expectEveryOrderRead(label, after);
  const ids = cardOf(text, after);
  expect(ids.length, `${label}: a card`).toBeGreaterThan(0);
  expect(bodyOf(applyChanges(after, rejectMarks(after, ids))), `${label}: rejected`).toBe(
    bodyOf(text),
  );
  const accepted = applyChanges(after, acceptMarks(after, ids));
  expect(accepted, `${label}: accepted keeps Bo's change`).toContain(row);
  for (const block of untouched) expect(after, `${label}: untouched`).toContain(block);
}
