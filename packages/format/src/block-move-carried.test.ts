// The decisions of a move of blocks whose copy holds another person's marks (format §3.14, #1463):
// rejecting the move takes the copy itself back to the old place, with the marks in it; accepting a
// change in the copy writes the kept copy again (#475); the marks in the copy stay theirs, and are
// decided on their own; every order of the decisions reads alike.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { parse } from './parse.ts';
import {
  ada,
  bo,
  bodyOf,
  context,
  everyOrder,
  exactly,
  expectEveryOrderAlike,
  file,
} from './test-helpers.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView } from './views.ts';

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

const table = (row: string) =>
  `| Quarter | Theme | Lead |\n| --- | --- | --- |\n| Q1 | Review | Ada |\n${row}\n| Q4 | Word | Ada |`;

/** Bo's change in the Q3 row, and the row as it reads with his change rejected. */
const ROWS: Record<string, { live: string; old: string }> = {
  ins: {
    live: '| Q3 | Quarto | Bo<!--ins k3x9--> and Ada<!--/k3x9--> |',
    old: '| Q3 | Quarto | Bo |',
  },
  del: {
    live: '| Q3 | Quarto | Bo<!--del k3x9  and Ada--> |',
    old: '| Q3 | Quarto | Bo and Ada |',
  },
  sub: {
    live: '| Q3 | Quarto | <!--sub k3x9 Ada-->Bo<!--/k3x9--> |',
    old: '| Q3 | Quarto | Ada |',
  },
};

/**
 * A file in which Ada has moved the table down past a paragraph, with Bo's change carried live into
 * the copy: Ada's move of the table as it reads with Bo's change rejected, and Bo's markers put in
 * the copy, his insertion with Ada's insertion split around it (format §3.6).
 */
function carried(kind: string, where: 'down' | 'up' = 'down'): { before: string; after: string } {
  const { live, old } = ROWS[kind]!;
  const blocks = (row: string) =>
    where === 'down'
      ? ['## Roadmap', table(row), 'A paragraph.', 'Last.']
      : ['## Roadmap', 'A paragraph.', table(row), 'Last.'];
  const plain = file(`${blocks(old).join('\n\n')}\n`, {});
  const view = newestView(plain);
  const at = view.text.indexOf('| Quarter');
  const run = blockRunAt(plain, { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1) })!;
  const index = where === 'down' ? run.last + 2 : run.first - 1;
  const gap = run.gaps.find((g) => g.index === index)!;
  const moved = applyChanges(
    plain,
    trackedBlockMove(plain, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  const insertion = parse(moved).marks.find((mark) => mark.kind === 'ins')!;
  const copyFrom = insertion.segments[0]!.close!.from;
  const rowAt = moved.lastIndexOf(old, copyFrom);
  const ownId = insertion.id;
  const split =
    kind === 'ins'
      ? live
          .replace('<!--ins k3x9-->', `<!--/${ownId}--><!--ins k3x9-->`)
          .replace('<!--/k3x9-->', `<!--/k3x9--><!--ins ${ownId}-->`)
      : live;
  const body = moved.slice(0, rowAt) + split + moved.slice(rowAt + old.length);
  const after = body.replace('marks:\n', 'marks:\n  k3x9: {by: bo, at: 2026-10-31T09:00Z}\n');
  const before = file(`${blocks(live).join('\n\n')}\n`, { k3x9: 'bo' });
  return { before, after };
}

const byAda = (mark: { entry: { by: string } }) => mark.entry.by === 'ada';
const ids = (text: string) => parse(text).marks.map((mark) => mark.id);

describe('a move whose copy holds another person’s change (#1463)', () => {
  for (const kind of Object.keys(ROWS)) {
    for (const where of ['down', 'up'] as const) {
      describe(`Bo's ${kind} in a table moved ${where}`, () => {
        const { before, after } = carried(kind, where);

        it('reads as its newest view, and the original view is the file before the move', () => {
          expectEveryOrderRead(kind, after);
          expect(originalView(after).text).toBe(originalView(before).text);
          expect(parse(after).warnings).toEqual([]);
        });

        it('rejecting Ada’s move gives the body back byte for byte, Bo’s change pending', () => {
          const rejected = applyChanges(after, rejectAll(after, byAda));
          expect(bodyOf(rejected)).toBe(bodyOf(before));
          expect(ids(rejected)).toEqual(['k3x9']);
          // Either half, alone, rejects the move.
          for (const mark of parse(after).marks.filter(byAda)) {
            const one = applyChanges(after, reject(after, mark.id));
            expect(bodyOf(one), mark.kind).toBe(bodyOf(before));
          }
        });

        it('accepting Ada’s move keeps Bo’s change pending at the new place', () => {
          const accepted = applyChanges(after, acceptAll(after, byAda));
          expect(ids(accepted)).toEqual(['k3x9']);
          expect(accepted).toContain(ROWS[kind]!.live);
        });

        it('accepting Bo’s change first writes the kept copy again: rejecting the move keeps it', () => {
          const decided = applyChanges(after, accept(after, 'k3x9'));
          expect(originalView(decided).text).toBe(
            originalView(applyChanges(before, accept(before, 'k3x9'))).text,
          );
          const rejected = applyChanges(decided, rejectAll(decided, byAda));
          expect(bodyOf(rejected)).toBe(bodyOf(applyChanges(before, accept(before, 'k3x9'))));
        });

        it('every order of the decisions reads alike, exactly', () => {
          expectEveryOrderAlike(kind, after, exactly);
          const { outcomes } = everyOrder(after, exactly);
          // Bo's change is decided on its own: rejecting the move and accepting his change is one
          // of the outcomes.
          const sets = [...outcomes.keys()].map((key) => key.split(' '));
          expect(
            sets.some((set) => set.includes('ak3x9') && set.some((d) => d.startsWith('r'))),
          ).toBe(true);
        });
      });
    }
  }
});

/** Ada's move of a paragraph down past another, and then an edit of `by` in the copy: `word`
 * replaced by `insert` (an insertion where `word` is empty, a deletion where `insert` is). */
function editedCopy(by: typeof ada, word: string, insert: string, at = 'Two old words.') {
  const before = file(`${['## Notes', at, 'Next paragraph.', 'Last.'].join('\n\n')}\n`, {});
  const view = newestView(before);
  const from = view.text.indexOf(at);
  const run = blockRunAt(before, {
    from: view.map.toSource(from, 1),
    to: view.map.toSource(from, 1),
  })!;
  const gap = run.gaps.find((g) => g.index === run.last + 2)!;
  const moved = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  const now = newestView(moved);
  const copy = now.text.lastIndexOf(at);
  const offset = copy + (word === '' ? at.indexOf(' words') : at.indexOf(word));
  const edit = {
    from: now.map.toSource(offset, 1),
    to: now.map.toSource(offset + word.length, -1),
    insert,
  };
  const after = applyChanges(
    moved,
    trackedEdit(moved, edit, { ...context(by), random: source(11) }),
  );
  return { before, moved, after };
}

describe('a moved block that another person then edits in its copy (#1463)', () => {
  const cases: [string, string, string][] = [
    ['an insertion', '', ' and new'],
    ['a deletion', 'old ', ''],
    ['a substitution', 'old', 'new'],
  ];
  for (const [label, word, insert] of cases) {
    it(`Bo's ${label} goes back with the block when Ada's move is rejected`, () => {
      const { before, after } = editedCopy(bo, word, insert);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      const rejected = applyChanges(after, rejectAll(after, byAda));
      // The block is at its old place, with Bo's change in it, pending.
      expect(parse(rejected).marks.map((mark) => mark.entry.by)).toEqual(['bo']);
      expect(bodyOf(applyChanges(rejected, rejectAll(rejected))).trimEnd()).toBe(
        bodyOf(before).trimEnd(),
      );
      const edited =
        word === '' ? `Two old${insert} words.` : 'Two old words.'.replace(word, insert);
      expect(newestView(rejected).text.trimEnd()).toBe(
        newestView(before).text.trimEnd().replace('Two old words.', edited),
      );
    });
  }

  it('Bo’s comment in the copy goes back with the block, on the words it was on', () => {
    const { before, moved } = editedCopy(bo, 'old', 'old');
    const now = newestView(moved);
    const at = now.text.lastIndexOf('old');
    const { changes } = addComment(
      moved,
      { from: now.map.toSource(at, 1), to: now.map.toSource(at + 3, -1) },
      'Why old?',
      { ...context(bo), random: source(13) },
    );
    const after = applyChanges(moved, changes);
    expectEveryOrderAlike('comment', after, exactly);
    const rejected = applyChanges(after, rejectAll(after, byAda));
    expect(bodyOf(rejected)).toMatch(
      /^## Notes\n\nTwo <!--cmt \w+-->old<!--\/\w+--> words\.\n\nNext/,
    );
    expect(newestView(rejected).text.trimEnd()).toBe(newestView(before).text.trimEnd());
  });

  // The mover's own edits in her copy are changes of their own, as in a moved row (§3.7): they don't
  // join the move's insertion, so rejecting the move takes the copy back with them pending.
  for (const [label, word, insert] of cases) {
    it(`Ada's own ${label} in her copy is a change of its own, and goes back with the block`, () => {
      const { before, moved, after } = editedCopy(ada, word, insert);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      const group = parse(moved).marks.find((mark) => mark.entry.move)!.entry.group;
      const own = parse(after).marks.filter((mark) => mark.entry.group !== group);
      expect(own.length, 'a mark of its own').toBeGreaterThan(0);
      // The kept copy is untouched by the edit.
      const deletion = (text: string) =>
        parse(text).marks.find((mark) => mark.kind === 'del' && mark.entry.group === group)!
          .payload;
      expect(deletion(after)).toBe(deletion(moved));
      const insertion = parse(after).marks.find((mark) => mark.kind === 'ins' && mark.entry.move)!;
      const rejected = applyChanges(after, reject(after, insertion.id));
      expect(parse(rejected).marks.map((mark) => mark.id)).toEqual(own.map((mark) => mark.id));
      const edited =
        word === '' ? `Two old${insert} words.` : 'Two old words.'.replace(word, insert);
      expect(newestView(rejected).text.trimEnd()).toBe(
        newestView(before).text.trimEnd().replace('Two old words.', edited),
      );
    });
  }
});
