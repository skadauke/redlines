// @vitest-environment happy-dom
// Two authors in two windows mixing letters, Return, Backspace and paste before, inside and after
// each other's text, with Undo and Redo by either, Track Changes on or off for each (the review of
// #2490, round 3). Undo and Redo never throw: a step taken back as nothing, or dropped as dead, maps
// the steps below it to the text as it stands. Seeded: the walks the review found throwing are in it.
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
];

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
      } else if (r < 0.8) {
        act = 'undo';
        if (undoDepth(editor.view.state) > 0) undoSayingWhy(editor.view);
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
