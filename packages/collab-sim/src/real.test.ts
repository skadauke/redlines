// @vitest-environment happy-dom
// The session harness over the editor's own writers (multiuser §6). Three things:
//
// - on the text an intent was made on, the editor derives what the format library derives, byte for
//   byte: one person's file is the same whichever way it is written;
// - sessions and replays over the editor's writers settle, converge and pass the oracle's every
//   check at the level the earlier simulations did;
// - with `REDLINES_REAL=<sessions per cell>`, the matrix runs over them and prints its tables
//   (`REDLINES_REAL_OUT=<file>` keeps the numbers). Deep runs stay off CI.

import { writeFileSync } from 'node:fs';
import { applyChanges, newestView, parse } from '@redlines/format';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { derive, formatWriters, useWriters } from './intents.ts';
import type { Intent } from './intents.ts';
import { Oracle } from './oracle.ts';
import { replayTable, mainTable, MATRIX } from './matrix.ts';
import type { Results } from './matrix.ts';
import { REAL_CASES } from './real-cases.ts';
import { realWriters } from './real.ts';
import type { RealWriters } from './real.ts';
import { runCell } from './report.ts';
import { runReplay } from './replay.ts';
import { Rng, seedFor } from './rng.ts';
import { runSession } from './session.ts';
import { baseDocument } from './text.ts';
import { makeIntent, WORKLOADS } from './workloads.ts';

/** The text with its marks' ids named by their order, to tell the same marks by other ids. */
function withoutIds(text: string): string {
  let out = text;
  parse(text).marks.forEach((mark, i) => {
    out = out.split(mark.id).join(`#${i}#`);
  });
  return out;
}

const deep = Number(process.env['REDLINES_REAL'] ?? 0);

let real: RealWriters;
beforeAll(() => {
  real = realWriters();
});
afterAll(() => {
  useWriters(formatWriters);
  real.destroy();
});

test(
  'the editor writes what the format library writes, on the text an intent was made on',
  () => {
    // Twelve documents per workload on a deep run (`REDLINES_FUZZ=12`, as elsewhere), three on an
    // ordinary one.
    const fuzz = Number(process.env['REDLINES_FUZZ']);
    const cases = Number.isInteger(fuzz) && fuzz > 0 ? fuzz : 3;
    let compared = 0;
    let widened = 0;
    let renumbered = 0;
    const kinds = new Set<string>();
    for (const workload of WORKLOADS) {
      for (let n = 0; n < cases; n++) {
        const rng = new Rng(seedFor(41, n));
        let text = baseDocument(4, 10);
        const counters = [0, 1, 2].map(() => ({ words: 0, notes: 0, replies: 0, intents: 0 }));
        for (let step = 0; step < 14; step++) {
          const who = step % 3;
          const intent = makeIntent({
            rng,
            workload,
            who,
            local: text,
            confirmed: text,
            counter: counters[who] as (typeof counters)[number],
            at: step * 1000,
            guard: true,
          });
          if (!intent) continue;
          useWriters(formatWriters);
          const expected = derive(text, intent);
          useWriters(real);
          // A decision carries the mark as its writers read it: the editor's signature.
          const mark =
            intent.body.kind === 'decide'
              ? parse(text).marks.find((m) => m.id === (intent.body as { mark: string }).mark)
              : undefined;
          const asSeen =
            mark && intent.body.kind === 'decide'
              ? { ...intent, body: { ...intent.body, seen: real.signature(text, mark) } }
              : intent;
          const actual = derive(text, asSeen);
          useWriters(formatWriters);
          const label = `${workload}/${n}/${step} ${intent.body.kind}`;
          // Where the format library refuses an edit, the editor widens it (policy for edits): it
          // writes more, never less. Where the library writes it, the editor writes the same.
          if (expected.ok) {
            expect(actual.ok, label).toBe(true);
            if (!actual.ok) continue;
            const got = applyChanges(text, actual.changes);
            const want = applyChanges(text, expected.changes);
            // The editor tries the fine form first, and widens when it is refused: ids are drawn
            // from the source in the order it asked, so the same marks can carry other ids.
            if (got !== want) renumbered++;
            expect(withoutIds(got), label).toBe(withoutIds(want));
            compared++;
            kinds.add(intent.body.kind);
            text = applyChanges(text, expected.changes);
          } else if (actual.ok) {
            widened++;
            text = applyChanges(text, actual.changes);
          }
        }
      }
    }
    console.info(
      `REAL-DERIVE cases=${cases} compared=${compared} renumbered=${renumbered} widened=${widened}`,
    );
    // The editor widened some of what the library refuses, and refused none the library wrote.
    // Most of what the editor writes is the library's, ids included.
    expect(renumbered).toBeLessThan(compared / 4);
    expect(compared).toBeGreaterThan(cases * 16);
    // Typing, deleting, formatting, comments, replies and decisions all met the editor.
    expect([...kinds].sort()).toEqual(
      expect.arrayContaining(['type', 'delete', 'sub', 'bold', 'comment', 'reply', 'decide']),
    );
    // 60 s for the default size, and 5 s a document beyond it (300 on a deep run take over a minute).
  },
  Math.max(60_000, (Number(process.env['REDLINES_FUZZ']) || 0) * 5_000),
);

test(
  'sessions over the editor settle and converge, with an authority and without',
  { timeout: 300_000 },
  () => {
    useWriters(real);
    try {
      for (const workload of WORKLOADS) {
        const config = {
          seed: seedFor(3, 1),
          workload,
          strategy: 'c2' as const,
          clients: 3,
          ops: 8,
          render: false,
        };
        const session = runSession(config);
        expect(session.converged, `${workload} session`).toBe(true);
        expect(session.violations.some((v) => v.code === 'crash' || v.code === 'stuck')).toBe(
          false,
        );
        const replay = runReplay(config);
        expect(replay.converged, `${workload} replay`).toBe(true);
        expect(replay.violations.some((v) => v.code === 'crash' || v.code === 'stuck')).toBe(false);
      }
    } finally {
      useWriters(formatWriters);
    }
  },
);

test.runIf(deep > 0)('the matrix over the editor', { timeout: 24 * 3_600_000 }, () => {
  // `REDLINES_REAL_WRITERS=format` runs the same cells over the format library's writers: the
  // baseline for the same seeds.
  useWriters(process.env['REDLINES_REAL_WRITERS'] === 'format' ? formatWriters : real);
  const results: Results = {};
  try {
    const cells = MATRIX.filter((cell) =>
      /^((hot|typical|spread|review)\/(c1|c2|replay)|solo\/.*|hot\/replay\/5)$/.test(cell.name),
    );
    for (const cell of cells) {
      results[cell.name] = runCell(cell, 0, deep);
      console.log(
        `${cell.name}: ${results[cell.name]?.filter((s) => s.corrupted).length}/${deep} corrupted`,
      );
    }
  } finally {
    useWriters(formatWriters);
  }
  console.log(mainTable(results));
  console.log(replayTable(results));
  const out = process.env['REDLINES_REAL_OUT'];
  if (out) writeFileSync(out, JSON.stringify(results));
});

// Cases the fuzz found (#1094), kept by hand: the editor writes the library's file on each, and
// where the library writes, the editor does not refuse.
test.each(REAL_CASES)('the editor writes what the library writes: $label', ({ text, intent }) => {
  useWriters(formatWriters);
  const expected = derive(text, intent);
  useWriters(real);
  const actual = derive(text, intent);
  useWriters(formatWriters);
  expect(expected.ok).toBe(true);
  if (!expected.ok) return;
  expect(actual.ok).toBe(true);
  if (!actual.ok) return;
  expect(withoutIds(applyChanges(text, actual.changes))).toBe(
    withoutIds(applyChanges(text, expected.changes)),
  );
});

// A deletion of all the text of a bold takes its delimiters where the text stands whole in the file
// (#584): both writers ask the library's `standsWhole`. A plain HTML comment, which the newest view
// keeps, is whole; another person's pending deletion in it is not (hot/274/11).
test.each([
  [
    'a plain HTML comment in it: the delimiters go',
    'x **a <!-- note --> b** y\n',
    'a <!-- note --> b',
  ],
  [
    'another person’s pending deletion in it: the delimiters stay',
    'x **a<!--del k3x9  c--> b** y\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-11-16T09:00Z}\n-->\n',
    'a<!--del k3x9  c--> b',
  ],
])('both writers take an emptied bold’s delimiters alike: %s', (_label, text, inner) => {
  const from = text.indexOf(inner);
  const edits = [{ from, to: from + inner.length, insert: '' }];
  const ctx = { author: { handle: 'cy', name: 'Cy' }, time: '2026-11-16T09:00Z' };
  const want = applyChanges(text, formatWriters.edits(text, edits, ctx, 'delete'));
  const got = applyChanges(text, real.edits(text, edits, ctx, 'delete'));
  expect(withoutIds(got)).toBe(withoutIds(want));
});

test('an author’s edits and deletions of their comments: the same from both writers, and the oracle holds (#1375)', () => {
  const ada = { handle: 'ada', name: 'Ada' };
  const bo = { handle: 'bo', name: 'Bo' };
  let n = 0;
  const intent = (author: typeof ada, body: Intent['body']): Intent => ({
    id: `i${n}`,
    author,
    time: '2026-11-01T10:00Z',
    seed: 1000 + n++,
    at: n * 1000,
    body,
  });
  const steps: Intent[] = [
    intent(ada, { kind: 'comment', tokens: [], anchors: [], note: 'na000' }),
    intent(bo, { kind: 'reply', note: 'na000', body: 'rb000' }),
    intent(ada, { kind: 'reply', note: 'na000', body: 'ra000' }),
    intent(ada, { kind: 'editComment', note: 'na000', body: 'na001' }),
    intent(ada, { kind: 'editReply', reply: 'ra000', body: 'ra001' }),
    // Bo's reply is not Ada's to edit or delete: skipped.
    intent(ada, { kind: 'deleteReply', reply: 'rb000' }),
    intent(ada, { kind: 'deleteReply', reply: 'ra001' }),
    intent(bo, { kind: 'deleteThread', note: 'na001' }),
    intent(ada, { kind: 'deleteThread', note: 'na001' }),
  ];
  const oracle = new Oracle({ render: true });
  let text = baseDocument(2, 6);
  // The comment is on a word of the first paragraph.
  steps[0] = {
    ...steps[0]!,
    body: { kind: 'comment', tokens: ['u003'], anchors: [], note: 'na000' },
  };
  const skipped: string[] = [];
  steps.forEach((step, version) => {
    useWriters(formatWriters);
    const expected = derive(text, step);
    useWriters(real);
    const actual = derive(text, step);
    useWriters(formatWriters);
    expect(actual.ok, step.body.kind).toBe(expected.ok);
    if (!expected.ok || !actual.ok) {
      skipped.push(step.body.kind);
      return;
    }
    const after = applyChanges(text, expected.changes);
    expect(withoutIds(applyChanges(text, actual.changes)), step.body.kind).toBe(withoutIds(after));
    expect(oracle.step(version, text, after, expected.summary), step.body.kind).toEqual([]);
    expect(oracle.state(version, after), step.body.kind).toEqual([]);
    text = after;
  });
  expect(skipped).toEqual(['deleteReply', 'deleteThread']);
  expect(parse(text).ledger.comments).toEqual([]);
});

test('an attach of a detached thread: the same from both writers, and the oracle holds (#1376)', () => {
  const ledger = [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  bo: {name: Bo}',
    'comments:',
    '  c2dk:',
    '    by: bo',
    '    at: 2026-11-01T09:00Z',
    '    text: |-',
    '      nb000',
    '-->',
  ].join('\n');
  const text = `${baseDocument(2, 6)}\n${ledger}\n`;
  const intent: Intent = {
    id: 'i0',
    author: { handle: 'ada', name: 'Ada' },
    time: '2026-11-01T10:00Z',
    seed: 1000,
    at: 0,
    body: { kind: 'attach', note: 'nb000', tokens: ['u003', 'u004'] },
  };
  useWriters(formatWriters);
  const expected = derive(text, intent);
  useWriters(real);
  const actual = derive(text, intent);
  useWriters(formatWriters);
  expect(expected.ok && actual.ok).toBe(true);
  if (!expected.ok || !actual.ok) return;
  const after = applyChanges(text, expected.changes);
  expect(applyChanges(text, actual.changes)).toBe(after);
  expect(after).toContain('<!--cmt c2dk-->u003 u004<!--/c2dk-->');
  const oracle = new Oracle({ render: true });
  expect(oracle.step(1, text, after, expected.summary)).toEqual([]);
  expect(oracle.state(1, after)).toEqual([]);
  // Attached once, it is not detached: a second attach is skipped.
  useWriters(formatWriters);
  const again = derive(after, { ...intent, id: 'i1' });
  expect(again.ok).toBe(false);
});

test('a quote put around blocks and taken off them: the same from both writers, and the oracle holds (#1882)', () => {
  const [ada, bo, cy] = [
    { handle: 'ada', name: 'Ada' },
    { handle: 'bo', name: 'Bo' },
    { handle: 'cy', name: 'Cy' },
  ] as const;
  let n = 0;
  const intent = (author: { handle: string; name: string }, body: Intent['body']): Intent => ({
    id: `i${n}`,
    author,
    time: '2026-11-01T10:00Z',
    seed: 2000 + n++,
    at: n * 1000,
    body,
  });
  // A heading and three paragraphs: u000 u001; u002–u007; u008–u013; u014–u019.
  const steps: Intent[] = [
    // One paragraph: the mark of a change of type.
    intent(ada, { kind: 'quote', tokens: ['u003'], on: true }),
    // Bo types in the heading.
    intent(bo, { kind: 'type', anchors: [{ token: 'u000', side: 'after' }], words: ['eb000'] }),
    // Two plain paragraphs selected: a change of kind each, and a quote each, which leave Ada's
    // quote beside them as it is (format §2.6, "Quote levels").
    intent(cy, {
      kind: 'quote',
      tokens: ['u009', 'u010', 'u011', 'u012', 'u013', 'u014'],
      on: true,
    }),
    // The heading, right above Ada's quote and Cy's two: a replacement takes in the block next to
    // it where another person's mark starts there, and only that one, so no tracked change holds
    // it, and the editor asks to make it without tracking (format §2.6, §3.12).
    intent(bo, { kind: 'quote', tokens: ['u000'], on: true }),
    // Ada takes her quote off again: her own change of kind, taken back.
    intent(ada, { kind: 'quote', tokens: ['u003'], on: false }),
    // Not in a quote: nothing to take off.
    intent(ada, { kind: 'quote', tokens: ['u003'], on: false }),
    // Cy takes the last paragraph out of its quote again.
    intent(cy, { kind: 'quote', tokens: ['u016'], on: false }),
  ];
  const oracle = new Oracle({ render: true });
  let text = baseDocument(3, 6);
  const done: string[] = [];
  steps.forEach((step, version) => {
    useWriters(formatWriters);
    const expected = derive(text, step);
    useWriters(real);
    const actual = derive(text, step);
    useWriters(formatWriters);
    const label = `step ${version} ${step.body.kind}`;
    expect(actual.ok, label).toBe(expected.ok);
    done.push(expected.ok ? 'written' : expected.reason);
    if (!expected.ok || !actual.ok) return;
    const after = applyChanges(text, expected.changes);
    expect(applyChanges(text, actual.changes), label).toBe(after);
    expect(oracle.step(version, text, after, expected.summary), label).toEqual([]);
    expect(oracle.state(version, after), label).toEqual([]);
    text = after;
  });
  expect(done).toEqual([
    'written',
    'written',
    'written',
    'no-legal-placement',
    'written',
    'no-change',
    'written',
  ]);
  // The heading as it was, Ada's paragraph out of its quote again, and Cy's last one out of its
  // own.
  expect(newestView(text).text).toBe(
    '# u000 eb000 u001\n\nu002 u003 u004 u005 u006 u007\n\n> u008 u009 u010 u011 u012 u013\n\nu014 u015 u016 u017 u018 u019\n',
  );
}, 60_000);
