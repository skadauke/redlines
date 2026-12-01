// The decisions of a move of blocks whose copy holds another person's marks (format §3.14, #1463):
// rejecting the move takes the copy itself back to the old place, with the marks in it; accepting a
// change in the copy writes the kept copy again (#475); the marks in the copy stay theirs, and are
// decided on their own; every order of the decisions reads alike.

import { describe, expect, it } from 'vitest';
import { blockRunAt, trackedBlockMove } from './block-move.ts';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { accept, acceptAll, acceptMarks, reject, rejectAll, rejectMarks } from './decide.ts';
import { addHighlight } from './highlights.ts';
import { carriedMoves } from './moved-blocks.ts';
import { payloadMarksOf } from './payload-marks.ts';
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

  // Her typing at the copy's very start or end is a change of her own too, written beside the move's
  // insertion, and the copy's all the same (#1517): rejecting the move from its card takes the block
  // back with it pending; before, it joined the move's insertion, and went with the move.
  for (const [where, at, text, bias, edited] of [
    ['start', 0, 'Hey ', 1, 'Hey Two old words.'],
    ['start', 0, 'Hey ', -1, 'Hey Two old words.'],
    ['end', 14, ' More.', -1, 'Two old words. More.'],
    ['end', 14, ' More.', 1, 'Two old words. More.'],
  ] as const) {
    it(`Ada's typing at the copy's ${where} (${bias}) goes back with the block when the move is rejected`, () => {
      const { before, after } = scenario(P, 'Two old', [
        { by: ada, find: 'Two old words.', at, insert: text, bias },
      ]);
      expectEveryOrderRead(where, after);
      expectEveryOrderAlike(where, after, exactly);
      expect(carriedMoves(after, parse(after)), 'carried').toHaveLength(1);
      const group = parse(after).marks.find((mark) => mark.entry.move)!.entry.group;
      const card = parse(after)
        .marks.filter((mark) => mark.entry.group === group)
        .map((mark) => mark.id);
      const rejected = applyChanges(after, rejectMarks(after, card));
      // The block at its old place, her typing in it, pending, and the file as it was without it.
      expect(newestView(rejected).text.trimEnd()).toBe(
        newestView(before).text.trimEnd().replace('Two old words.', edited),
      );
      expect(parse(rejected).marks.map((mark) => mark.entry.by)).toEqual(['ada']);
      expect(bodyOf(applyChanges(rejected, rejectAll(rejected))).trimEnd()).toBe(
        bodyOf(before).trimEnd(),
      );
      // Her typing accepted first is the copy's text: rejecting the move then takes it back too.
      const own = parse(after).marks.find((mark) => mark.entry.group !== group)!;
      const kept = applyChanges(after, acceptMarks(after, [own.id]));
      expect(carriedMoves(kept, parse(kept)), 'still a move').toHaveLength(0);
      const back = applyChanges(kept, rejectMarks(kept, card));
      expect(newestView(back).text.trimEnd()).toBe(
        newestView(before).text.trimEnd().replace('Two old words.', edited),
      );
    }, 60_000);
  }

  // Bo's typing at the copy's very start or end stands beside the move's insertion, and is the
  // copy's (#1517): rejecting the move takes the block back with it pending, where it was left at the
  // new place before (` More.Last.`).
  const T2 = [
    '## Roadmap',
    '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |',
    'A paragraph.',
    'Last.',
  ];
  const L2 = ['## Notes', '- alpha one\n- beta two\n- gamma three', 'Last.'];
  const edgeCases: [string, string[], string, Step[], string, string][] = [
    [
      'a paragraph’s start',
      P,
      'Two old',
      [{ by: bo, find: 'Two old words.', at: 0, insert: 'Hey ' }],
      'Two old words.',
      'Hey Two old words.',
    ],
    [
      'a paragraph’s end',
      P,
      'Two old',
      [{ by: bo, find: 'Two old words.', at: 14, insert: ' More.', bias: -1 }],
      'Two old words.',
      'Two old words. More.',
    ],
    [
      'a table’s end',
      T2,
      '| A |',
      [{ by: bo, find: 'Q3 | Bo', at: 7, insert: ' Y', bias: -1 }],
      '| Q3 | Bo |',
      '| Q3 | Bo Y |',
    ],
    [
      'an item’s end',
      L2,
      'beta',
      [{ by: bo, find: 'beta two', at: 8, insert: ' Y', bias: -1 }],
      'beta two',
      'beta two Y',
    ],
    [
      'a paragraph’s end, with Cy’s insertion in Bo’s',
      P,
      'Two old',
      [
        { by: bo, find: 'Two old words.', at: 14, insert: ' More.', bias: -1 },
        { by: cy, find: 'words. More.', at: 9, insert: 'vy' },
      ],
      'Two old words.',
      'Two old words. Movyre.',
    ],
  ];
  for (const [label, blocks, target, steps, old, edited] of edgeCases) {
    it(`Bo's typing at ${label} in the copy goes back with the block (#1517)`, () => {
      const { before, after } = scenario(blocks, target, steps);
      expect(parse(after).warnings).toEqual([]);
      expect(carriedMoves(after, parse(after)), 'carried').toHaveLength(1);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      const group = parse(after).marks.find((mark) => mark.entry.move)!.entry.group;
      const card = parse(after)
        .marks.filter((mark) => mark.entry.group === group)
        .map((mark) => mark.id);
      const others = (t: string) =>
        parse(t)
          .marks.filter((mark) => mark.entry.group !== group)
          .map((mark) => mark.id);
      const view = (t: string) => newestView(t).text.trimEnd();
      // Rejected from its card, the block is at its old place with his typing in it, pending.
      const rejected = applyChanges(after, rejectMarks(after, card));
      expect(view(rejected)).toBe(view(before).replace(old, edited));
      expect(others(rejected)).toEqual(others(after));
      // Accepted first, his typing is the copy's text, and goes back with it all the same.
      const accepted = applyChanges(after, acceptMarks(after, others(after)));
      expect(originalView(accepted).text.trimEnd()).toBe(view(before).replace(old, edited));
      expect(view(applyChanges(accepted, rejectMarks(accepted, card)))).toBe(
        view(before).replace(old, edited),
      );
    }, 60_000);
  }

  // Typing at both edges of the copy, in a CRLF file, and at the end of the item that stands above a
  // moved item's copy, which is that item's, not the copy's (the review of #1647).
  const H2 = ['Intro.', '## Roadmap', 'A paragraph.', 'Last.'];
  const L3 = ['## Notes', '- alpha one\n- beta two\n- gamma three', 'Last.'];
  const both = (by: typeof ada, find: string, length: number): Step[] => [
    { by, find, at: 0, insert: 'Hey ', bias: 1 },
    { by, find, at: length + 4, insert: ' More', bias: -1 },
  ];
  const more: [string, string[], string, Step[], boolean, boolean | 'end'][] = [
    [
      'Bo at both edges of a paragraph, CRLF',
      P,
      'Two old',
      both(bo, 'Two old words.', 14),
      true,
      false,
    ],
    [
      'Ada at both edges of a paragraph, CRLF',
      P,
      'Two old',
      both(ada, 'Two old words.', 14),
      true,
      false,
    ],
    ['Bo at both edges of a heading, CRLF', H2, 'Roadmap', both(bo, 'Roadmap', 7), true, false],
    [
      'Bo at the end of the item above the copy',
      L3,
      'beta',
      [{ by: bo, find: 'gamma three', at: 11, insert: ' More', bias: -1 }],
      false,
      false,
    ],
    [
      'Bo at the end of the item that stays above the copy',
      L3,
      'beta',
      [{ by: bo, find: 'beta two', at: 8, insert: ' More', bias: -1 }],
      false,
      true,
    ],
  ];
  for (const [label, blocks, target, steps, crlf, up] of more) {
    it(`${label}: every order alike, and the move's card gives the typing back where it was`, () => {
      const { after } = scenario(blocks, target, steps, up, crlf);
      expect(parse(after).warnings).toEqual([]);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      const group = parse(after).marks.find((mark) => mark.entry.move)!.entry.group;
      const card = parse(after)
        .marks.filter((mark) => mark.entry.group === group)
        .map((mark) => mark.id);
      const others = parse(after)
        .marks.filter((mark) => mark.entry.group !== group)
        .map((mark) => mark.id);
      const view = (t: string) => newestView(t).text.replace(/\r/g, '').trimEnd();
      // The move rejected, before or after the typing is accepted, reads the same.
      const rejected = applyChanges(after, rejectMarks(after, card));
      const accepted = applyChanges(after, acceptMarks(after, others));
      expect(view(applyChanges(accepted, rejectMarks(accepted, card)))).toBe(
        view(applyChanges(rejected, acceptMarks(rejected, others))),
      );
    }, 60_000);
  }

  // Her typing right before or after another person's insertion in the copy is no edge of the copy:
  // it is a change of its own, and the move stays carried (the re-check of #1512, which joined it to
  // a piece of the move's insertion, so that rejecting the move left Bo's text at the new place).
  const T = [
    '## Roadmap',
    '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |',
    'A paragraph.',
    'Last.',
  ];
  const nextTo: [string, string[], string, Step[], string][] = [];
  for (const bias of [1, -1] as const) {
    const bos = { by: bo, find: 'Two old words.', at: 7, insert: ' and new' };
    nextTo.push(
      [
        `before Bo’s insertion (${bias})`,
        P,
        'Two old',
        [bos, { by: ada, find: 'Two old and new', at: 7, insert: 'X', bias }],
        'Two oldX and new words.',
      ],
      [
        `after Bo’s insertion (${bias})`,
        P,
        'Two old',
        [bos, { by: ada, find: 'Two old and new', at: 15, insert: 'X', bias }],
        'Two old and newX words.',
      ],
      [
        `after Bo’s insertion in a cell (${bias})`,
        T,
        '| A |',
        [
          { by: bo, find: 'Bo |', at: 2, insert: ' and Cy' },
          { by: ada, find: 'Bo and Cy |', at: 9, insert: 'X', bias },
        ],
        '| Q3 | Bo and CyX |',
      ],
    );
  }
  for (const [label, blocks, target, steps, back] of nextTo) {
    it(`Ada's typing ${label} in her copy is a change of its own, and the move is carried`, () => {
      const { after } = scenario(blocks, target, steps);
      expect(carriedMoves(after, parse(after)), 'carried').toHaveLength(1);
      expectEveryOrderAlike(label, after, exactly);
      const group = parse(after).marks.find((mark) => mark.entry.move)!.entry.group;
      const card = parse(after)
        .marks.filter((mark) => mark.entry.group === group)
        .map((mark) => mark.id);
      const rejected = applyChanges(after, rejectMarks(after, card));
      expect(newestView(rejected).text).toContain(back);
      expect(
        parse(rejected)
          .marks.map((mark) => mark.entry.by)
          .sort(),
      ).toEqual(['ada', 'bo']);
    });
  }
});

const P = ['## Notes', 'Two old words.', 'Next paragraph.', 'Last.'];

const cy = { handle: 'cy', name: 'Cy Park', email: 'cy@example.org' };

/** A step in the copy: the newest view's last `find`, from `at` on for `length` characters,
 * replaced by `insert`; or a comment or a highlight over the whole of `find`. */
interface Step {
  by: typeof ada;
  find: string;
  at?: number;
  length?: number;
  insert?: string;
  note?: 'cmt' | 'hl';
  /** For an insertion: which side of the markers at the place it goes, as the caret's side. */
  bias?: 1 | -1;
}

/** Ada moves the block `target` down past the next one, up past the one before, or to the end of
 * the file, then the steps are made in the copy. A CRLF file has CRLF throughout. */
function scenario(
  blocks: string[],
  target: string,
  steps: Step[],
  up: boolean | 'end' = false,
  crlf = false,
) {
  const plain = file(`${blocks.join('\n\n')}\n`, {});
  const before = crlf ? plain.replace(/\r?\n/g, '\r\n') : plain;
  const view = newestView(before);
  const from = view.text.indexOf(target);
  const run = blockRunAt(before, {
    from: view.map.toSource(from, 1),
    to: view.map.toSource(from, 1),
  })!;
  const gap =
    up === 'end'
      ? run.gaps.at(-1)!
      : run.gaps.find((g) => g.index === (up ? run.first - 1 : run.last + 2))!;
  let text = applyChanges(
    before,
    trackedBlockMove(before, run, gap, { ...context(ada), random: source(7) })!.changes,
  );
  steps.forEach((step, i) => {
    const now = newestView(text);
    const at = now.text.lastIndexOf(step.find) + (step.at ?? 0);
    const to = at + (step.note ? step.find.length : (step.length ?? 0));
    const range =
      to === at
        ? { from: now.map.toSource(at, step.bias ?? 1), to: now.map.toSource(at, step.bias ?? 1) }
        : { from: now.map.toSource(at, 1), to: now.map.toSource(to, -1) };
    const ctx = { ...context(step.by), random: source(11 + i) };
    const changes =
      step.note === 'cmt'
        ? addComment(text, range, 'A note.', ctx).changes
        : step.note === 'hl'
          ? addHighlight(text, range, ctx).changes
          : trackedEdit(text, { ...range, insert: step.insert ?? '' }, ctx);
    text = applyChanges(text, changes);
  });
  return { before, after: text };
}

// The cases the review of #1495 found: a mark on or in another person's insertion in the copy
// (accepting the insertion left the move's insertion split, and the original view read its words
// twice), a list item (whose kept copy holds the next item's bullet), the file's last block (whose
// deletion holds the break in front), and a CRLF file.
describe('marks on and in another person’s change in the copy, and other shapes (#1463)', () => {
  const P = ['## Notes', 'Two old words.', 'Next paragraph.', 'Last.'];
  const L = ['## Notes', '- alpha one\n- beta two\n- gamma three', 'Last.'];
  const andNew: Step = { by: bo, find: 'Two old words.', at: 7, insert: ' and new' };
  const cases: [string, string[], string, Step[], boolean?, boolean?][] = [
    ['a comment on Bo’s insertion', P, 'Two old', [andNew, { by: bo, find: 'new', note: 'cmt' }]],
    ['a highlight on Bo’s insertion', P, 'Two old', [andNew, { by: bo, find: 'new', note: 'hl' }]],
    [
      'Cy’s deletion in Bo’s insertion',
      P,
      'Two old',
      [andNew, { by: cy, find: 'and ', length: 4 }],
    ],
    [
      'Cy’s comment across Ada’s and Bo’s text',
      P,
      'Two old',
      [andNew, { by: cy, find: 'old and', note: 'cmt' }],
    ],
    [
      'Cy’s insertion in Bo’s insertion',
      P,
      'Two old',
      [andNew, { by: cy, find: 'and new', at: 3, insert: ' very' }],
    ],
    [
      'Bo’s insertion in a list item',
      L,
      'alpha one',
      [{ by: bo, find: 'alpha one', at: 5, insert: ' new' }],
    ],
    [
      'Bo’s substitution in a list item',
      L,
      'alpha one',
      [{ by: bo, find: 'one', length: 3, insert: 'eins' }],
    ],
    [
      'Bo’s insertion in the file’s last block, moved up',
      P,
      'Last.',
      [{ by: bo, find: 'Last.', at: 4, insert: ' word' }],
      true,
    ],
    ['Bo’s insertion in a paragraph of a CRLF file', P, 'Two old', [andNew], false, true],
    [
      'Bo’s insertion in a table of a CRLF file',
      [
        '## Roadmap',
        '| A | B |\n| --- | --- |\n| Q1 | Ada |\n| Q3 | Bo |',
        'A paragraph.',
        'Last.',
      ],
      '| A |',
      [{ by: bo, find: '| Q3 | Bo', at: 9, insert: ' and Cy' }],
      false,
      true,
    ],
  ];
  for (const [label, blocks, target, steps, up, crlf] of cases) {
    it(`${label}: carried, alike in every order, and the move rejected keeps the marks`, () => {
      const { before, after } = scenario(blocks, target, steps, up, crlf);
      expect(parse(after).warnings).toEqual([]);
      expect(carriedMoves(after, parse(after)), 'carried').toHaveLength(1);
      expectEveryOrderRead(label, after);
      expectEveryOrderAlike(label, after, exactly);
      const rejected = applyChanges(after, rejectAll(after, byAda));
      expect(originalView(rejected).text).toBe(originalView(before).text);
      const kept = parse(rejected).marks.map((m) => m.id);
      for (const mark of parse(after).marks.filter((m) => m.entry.by !== 'ada')) {
        expect(kept, `${mark.id} kept`).toContain(mark.id);
      }
    });
  }

  // A third person's edit that is widened over the copy takes the whole move into the old text of a
  // replacement, the kept copy with the copy (#1517): the link stays, and every order reads alike.
  // Before, the old text took the copy alone, and the move's link was dropped.
  it('an edit widened over the copy takes the whole move into its old text, and reads alike in every order', () => {
    // block-move-carried-random seed 63: Cy's deletion of Bo's word is widened over two headings.
    const { after } = scenario(
      [
        '## delta beta',
        '## delta delta',
        '| gamma | beta |\n| --- | --- |\n| alpha | alpha |',
        '## delta kappa',
      ],
      'delta delta',
      [
        { by: bo, find: 'delta delta', length: 5, insert: 'zest' },
        { by: cy, find: 'zest', length: 4 },
      ],
      'end',
    );
    expect(payloadMarksOf(parse(after)).length, 'the copy in an old text').toBeGreaterThan(0);
    expect(parse(after).warnings).toEqual([]);
    expectEveryOrderRead('widened', after);
    expectEveryOrderAlike('widened', after, exactly);
    const all = [...parse(after).marks, ...payloadMarksOf(parse(after)).map((found) => found.mark)];
    const top = new Set(parse(after).marks.map((mark) => mark.id));
    const halves = all.filter((mark) => mark.entry.move !== undefined);
    expect(halves.map((mark) => mark.kind).sort(), 'both halves, linked').toEqual(['del', 'ins']);
    for (const mark of all) {
      const partner = mark.entry.move;
      if (partner === undefined) continue;
      expect(top.has(mark.id), `${mark.id} and its partner where they stand`).toBe(
        top.has(partner),
      );
    }
    // It reads every order of decisions, which takes CI's runners past the 5 s of an ordinary test.
  }, 60_000);
});
