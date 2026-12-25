// @vitest-environment happy-dom
// Two authors in two windows mixing letters, Return, Backspace and paste before, inside and after
// each other's text, with Undo and Redo by either, Track Changes on or off for each (the review of
// #2490, round 3). Undo and Redo never throw: a step taken back as nothing, or dropped as dead, maps
// the steps below it to the text as it stands. Seeded: the walks the review found throwing are in it.
// Since the review of #2541 the walks also accept and reject the other's marks, have two
// suggestions of one person made in the same minute, one with a note, and end with Undo all and Redo
// all in each window; an Undo never takes away a mark of another person or changes its entry.
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { redoSayingWhy, undoSayingWhy } from './guard.ts';
import { redoDepth, remoteStep, undoDepth } from './history.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const NAMES: Record<string, string> = { ada: 'Ada Lovelace', bo: 'Bo Chen' };

function window(doc: string, handle: string, tracking: boolean, sent: ChangeSet[]) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle, name: NAMES[handle]! },
      tracking,
      extensions: [
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions)
            if (tr.docChanged && !tr.annotation(remoteStep)) sent.push(tr.changes);
        }),
      ],
    }),
  );
  open.push(editor);
  return editor;
}

/** The other window's edits, as the sync plugin applies them. */
function forward(from: ChangeSet[], to: Editor, person: string) {
  for (const changes of from.splice(0)) {
    to.view.dispatch({
      changes,
      annotations: [
        Transaction.addToHistory.of(false),
        Transaction.remote.of(true),
        remoteStep.of({ person, name: NAMES[person]! }),
      ],
      filter: false,
    });
  }
  parsed(to);
}

const typeIn = (editor: Editor, at: number, insert: string, userEvent = 'input.type') => {
  editor.view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: at + insert.length },
    userEvent,
  });
  parsed(editor);
};
const key = (editor: Editor, name: string) => {
  runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key: name }), 'editor');
  parsed(editor);
};

const crlf = (s: string) => s.replace(/\n/g, '\r\n');
const DOCS = [
  '- apples\n- pears\n',
  '> apples pears\n\nNext.\n',
  'apples pears\n\nNext para.\n',
  '| a | b |\n| - | - |\n| apples | c |\n\nNext.\n',
  crlf('Lead.\n\n> apples\n\nNext para.\n'),
  crlf('- apples\n- pears\n'),
  'Intro <!--ins k3x9-->new <!--/k3x9-->text.\n\n- one\n- apples pears\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n',
  '```\n<!-- redlines\n```\n\n> apples\n',
  // Two of Ada's suggestions side by side, made in the same minute, one with a note (#2541's C1).
  'Intro <!--ins k3x9-->new <!--/k3x9--><!--ins h4kz-->words <!--/h4kz-->here.\n\napples pears\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: ada, at: 2026-11-01T10:00Z}\n  h4kz: {by: ada, at: 2026-11-01T10:00Z, note: Second reason}\n-->\n',
  // Bo's deletion and insertion, for the decisions.
  'apples <!--del b5b5 old -->pears <!--ins b6b6-->new<!--/b6b6--> plums\n\nNext.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  b5b5: {by: bo, at: 2026-11-01T10:00Z}\n  b6b6: {by: bo, at: 2026-11-01T10:00Z}\n-->\n',
];

/**
 * What an Undo in `person`'s window took of another person's suggestions: one with a note gone
 * (joined into another, #2541's C1), or the entry of one that stands changed. Other losses in these
 * long walks are older than #2541 and are their own issue (#2461).
 */
/**
 * Whether the mark `id`, gone from `after`, is a part joined back to the part of the same mark
 * before it (the review of #2541, round 2): that part, in both texts, of the same author and kind,
 * before the gone part, holds in `after` the text the two held, and has the gone part's ledger
 * entry, whole. Nothing else is: another author's part, a join that changes the text,
 * a join that drops the entry.
 */
function joinedBack(before: string, after: string, id: string): boolean {
  const was = parse(before);
  const now = parse(after);
  const gone = was.marks.find((mark) => mark.id === id);
  const [part] = gone?.segments ?? [];
  if (!gone || gone.segments.length !== 1 || !part?.close) return false;
  const entry = JSON.stringify(was.ledger.marks[id]);
  const textOf = (t: string, g: { content: { from: number; to: number } }) =>
    t.slice(g.content.from, g.content.to);
  return was.marks.some((prev) => {
    const [seg] = prev.segments;
    if (prev.id === id || prev.segments.length !== 1 || !seg?.close) return false;
    if (prev.kind !== gone.kind || prev.entry.by !== gone.entry.by) return false;
    // The part before the gone one: what stood between them is what the join took out.
    if (seg.close.to > part.open.from) return false;
    const joined = now.marks.find((mark) => mark.id === prev.id);
    const [one] = joined?.segments ?? [];
    if (!joined || joined.segments.length !== 1 || !one) return false;
    return (
      joined.kind === gone.kind &&
      joined.entry.by === gone.entry.by &&
      JSON.stringify(now.ledger.marks[prev.id]) === entry &&
      textOf(after, one) === textOf(before, seg) + textOf(before, part)
    );
  });
}

function tookOthers(before: string, after: string, person: string): string | null {
  const was = parse(before);
  const now = parse(after);
  for (const mark of was.marks) {
    if (mark.entry.by === person || mark.kind === 'cmt') continue;
    const entry = JSON.stringify(was.ledger.marks[mark.id]);
    if (!now.marks.some((m) => m.id === mark.id)) {
      if (was.ledger.marks[mark.id]?.note !== undefined && !joinedBack(before, after, mark.id))
        return `${mark.id}, with its note, gone`;
    } else if (now.ledger.marks[mark.id] && JSON.stringify(now.ledger.marks[mark.id]) !== entry) {
      return `${mark.id}'s entry changed`;
    }
  }
  return null;
}

/** The places in the body a caret can be: not inside a marker. */
function bodyPositions(text: string): number[] {
  const end = parse(text).ledgerRange?.from ?? text.length;
  const at: number[] = [];
  let i = text.startsWith('```') ? text.indexOf('```', 3) + 3 : 0;
  for (; i <= end; i++) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i);
      if (close < 0) break;
      at.push(i);
      i = close + 2;
      continue;
    }
    at.push(i);
  }
  return at;
}

/** Walk `w` of 30 steps; what threw, or nothing. */
function walk(w: number): string | null {
  let seed = 100003 + w * 7919 + 1;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const doc = pick(DOCS);
  const bPerson = rnd() < 0.75 ? 'bo' : 'ada';
  const aTracked = rnd() < 0.75;
  const bTracked = rnd() < 0.6;
  const sentA: ChangeSet[] = [];
  const sentB: ChangeSet[] = [];
  const A = window(doc, 'ada', aTracked, sentA);
  const B = window(doc, bPerson, bTracked, sentB);
  for (let k = 0; k < 30; k++) {
    const who = rnd() < 0.55 ? 'A' : 'B';
    const editor = who === 'A' ? A : B;
    const r = rnd();
    const at = pick(bodyPositions(editor.view.state.doc.toString()));
    let act = '';
    try {
      if (r < 0.3) {
        act = 'type';
        typeIn(editor, at, who === 'A' ? pick(['x', 'y', 'z']) : pick(['Q', 'J', 'K']));
      } else if (r < 0.4) {
        act = 'return';
        editor.view.dispatch({ selection: { anchor: at } });
        key(editor, 'Enter');
      } else if (r < 0.5) {
        act = 'backspace';
        editor.view.dispatch({ selection: { anchor: at } });
        key(editor, 'Backspace');
      } else if (r < 0.55) {
        act = 'paste';
        typeIn(editor, at, who === 'A' ? 'xy z' : 'QJ K', 'input.paste');
      } else if (r < 0.62) {
        // A decision on a mark of the other window's person.
        const mine = who === 'A' ? 'ada' : bPerson;
        const theirs = parse(editor.view.state.doc.toString()).marks.filter(
          (mark) => mark.kind !== 'cmt' && mark.entry.by !== mine,
        );
        act = rnd() < 0.5 ? 'accept' : 'reject';
        const mark = theirs.length ? pick(theirs) : null;
        if (mark) {
          try {
            if (act === 'accept') editor.accept(mark.id);
            else editor.reject(mark.id);
          } catch (error) {
            // A decision the format refuses is no part of this walk.
            if (!(error instanceof Error) || error.name !== 'EditError') throw error;
          }
        }
      } else if (r < 0.85) {
        act = 'undo';
        const before = editor.view.state.doc.toString();
        if (undoDepth(editor.view.state) > 0) undoSayingWhy(editor.view);
        const took = tookOthers(
          before,
          editor.view.state.doc.toString(),
          who === 'A' ? 'ada' : bPerson,
        );
        if (took) return `w${w} step ${k} ${who} undo took another person's: ${took}`;
      } else {
        act = 'redo';
        if (redoDepth(editor.view.state) > 0) redoSayingWhy(editor.view);
      }
      parsed(editor);
      act += ', sent';
      if (who === 'A') forward(sentA, B, 'ada');
      else forward(sentB, A, bPerson);
    } catch (error) {
      return `w${w} step ${k} ${who} ${act}: ${String(error).slice(0, 160)}`;
    }
  }
  // Undo all, then Redo all, in each window.
  for (const [who, editor, person] of [
    ['A', A, 'ada'],
    ['B', B, bPerson],
  ] as const) {
    try {
      for (let n = 0; n < 80 && undoDepth(editor.view.state) > 0; n++) {
        const before = editor.view.state.doc.toString();
        undoSayingWhy(editor.view);
        parsed(editor);
        const took = tookOthers(before, editor.view.state.doc.toString(), person);
        if (took) return `w${w} ${who} undo all took another person's: ${took}`;
        if (who === 'A') forward(sentA, B, 'ada');
        else forward(sentB, A, bPerson);
      }
      for (let n = 0; n < 80 && redoDepth(editor.view.state) > 0; n++) {
        redoSayingWhy(editor.view);
        parsed(editor);
        if (who === 'A') forward(sentA, B, 'ada');
        else forward(sentB, A, bPerson);
      }
    } catch (error) {
      return `w${w} ${who} undo all, redo all: ${String(error).slice(0, 160)}`;
    }
  }
  expect(A.view.state.doc.toString(), `w${w}: the windows differ`).toBe(
    B.view.state.doc.toString(),
  );
  return null;
}

describe('two authors mixing edits, Undo and Redo (the review of #2490, round 3)', () => {
  // The five walks that threw on an Undo at round 2, then the first 40.
  const WALKS = [...new Set([21, 22, 90, 130, 147, ...Array.from({ length: 40 }, (_, i) => i)])];
  for (let part = 0; part < WALKS.length; part += 9) {
    const these = WALKS.slice(part, part + 9);
    it(`walks ${these.join(', ')}: no press throws`, () => {
      const threw = these.map((w) => {
        const got = walk(w);
        for (const editor of open.splice(0)) editor.destroy();
        document.body.replaceChildren();
        return got;
      });
      expect(threw.filter((t) => t !== null)).toEqual([]);
    }, 120_000);
  }
});

// The one exception to "an Undo never takes another person's mark": a part joined back to its own
// neighbouring part (the review of #2541, round 2). Each planted case must still be flagged.
describe('the walk’s check of another person’s marks', () => {
  const ledger = (marks: string) =>
    `\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n${marks}-->\n`;
  const note = 'note: |-\n      Why?';
  const two = ledger(
    `  k3x9:\n    by: bo\n    at: 2026-11-01T10:00Z\n    ${note}\n  m2q4:\n    by: bo\n    at: 2026-11-01T10:00Z\n    ${note}\n`,
  );
  const before = `a <!--ins k3x9-->n<!--/k3x9-->X<!--ins m2q4-->ew<!--/m2q4--> b${two}`;
  const one = ledger(`  k3x9:\n    by: bo\n    at: 2026-11-01T10:00Z\n    ${note}\n`);
  it('lets Bo’s part joined back to his own part pass', () => {
    expect(tookOthers(before, `a <!--ins k3x9-->new<!--/k3x9--> b${one}`, 'ada')).toBeNull();
  });
  it('flags a join that changes his text', () => {
    expect(tookOthers(before, `a <!--ins k3x9-->nEw<!--/k3x9--> b${one}`, 'ada')).toMatch(/gone/);
  });
  it('flags a join that drops his entry', () => {
    const none = ledger('  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n');
    expect(tookOthers(before, `a <!--ins k3x9-->new<!--/k3x9--> b${none}`, 'ada')).not.toBeNull();
  });
  it('flags a joined part of another author', () => {
    const mixed = ledger(
      `  k3x9:\n    by: cy\n    at: 2026-11-01T10:00Z\n    ${note}\n  m2q4:\n    by: bo\n    at: 2026-11-01T10:00Z\n    ${note}\n`,
    ).replace('bo: {name: Bo Chen}', 'bo: {name: Bo Chen}\n  cy: {name: Cy}');
    const from = `a <!--ins k3x9-->n<!--/k3x9-->X<!--ins m2q4-->ew<!--/m2q4--> b${mixed}`;
    const to = `a <!--ins k3x9-->new<!--/k3x9--> b${mixed.replace(/ {2}m2q4:[^]*?Why\?\n/, '')}`;
    expect(tookOthers(from, to, 'ada')).toMatch(/m2q4, with its note, gone/);
  });
});
