// @vitest-environment happy-dom
// Two authors on one file, in two windows, their keys interleaved: one presses Return in a block and
// types a letter, the other types a letter beside it, then each one's Undo and Redo (#2461, from the
// review of #2442). After every step: both windows the same, the other's letter there once and where
// it was typed, every mark read back as a mark with its entry, and Undo undoing only one's own.
import { isolateHistory } from '@codemirror/commands';
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { applyChanges, newestView, parse, rejectMarks } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { redoSayingWhy, undoSayingWhy } from './guard.ts';
import { remoteStep, undoDepth } from './history.ts';
import { parsed } from '../test-editors.ts';
import { KNOWN } from './two-authors.known.ts';

/** A ledger with Bo's entries for `ids` (the comment `c8d2` as a thread, the others as marks). */
const ledgerOf = (ids: readonly string[]) => {
  const marks = ids.filter((id) => id !== 'c8d2');
  return (
    '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n' +
    (marks.length
      ? 'marks:\n' + marks.map((id) => `  ${id}: {by: bo, at: 2026-11-01T10:00Z}\n`).join('')
      : '') +
    (ids.includes('c8d2')
      ? 'comments:\n  c8d2:\n    by: bo\n    at: 2026-10-13T22:40Z\n    text: |-\n      A note.\n'
      : '') +
    '-->\n'
  );
};

interface Shape {
  name: string;
  doc: string;
  word: string; // A presses Return at its start
  next?: string; // a word in the next paragraph (B types after it)
  last: string; // the body's last word (B types after it)
  ids?: string[];
}

const withMarks = (body: string, ids: readonly string[]) =>
  body.replace(/\n*$/, '') + ledgerOf(ids);
const crlf = (s: string) => s.replace(/\n/g, '\r\n');

const SHAPES: Shape[] = [
  { name: 'quote', doc: '> apples\n', word: 'apples', last: 'apples' },
  { name: 'quote-2nd-para', doc: '> one\n>\n> apples\n', word: 'apples', last: 'apples' },
  { name: 'nested-quote', doc: '> > apples pears\n', word: 'apples pears', last: 'pears' },
  {
    name: 'lead-quote-next',
    doc: 'Lead.\n\n> apples\n\nNext para.\n',
    word: 'apples',
    next: 'Next',
    last: 'para.',
  },
  { name: 'quote-noeol', doc: '> apples', word: 'apples', last: 'apples' },
  { name: 'lead-quote-noeol', doc: 'Lead.\n\n> apples', word: 'apples', last: 'apples' },
  { name: 'list-item', doc: '- apples\n- pears\n', word: 'apples', next: 'pears', last: 'pears' },
  { name: 'nested-item', doc: '- one\n  - apples\n', word: 'apples', last: 'apples' },
  {
    name: 'callout',
    doc: '> [!NOTE]\n> apples\n\nNext.\n',
    word: 'apples',
    next: 'Next',
    last: 'Next.',
  },
  { name: 'paragraph', doc: 'apples\n\nNext para.\n', word: 'apples', next: 'Next', last: 'para.' },
  {
    name: 'table-cell',
    doc: '| a | b |\n| - | - |\n| apples | c |\n\nNext.\n',
    word: 'apples',
    next: 'Next',
    last: 'Next.',
  },
  {
    name: 'ledger-marks-quote',
    doc: withMarks(
      'Intro <!--ins k3x9-->new <!--/k3x9-->text.\n\n> apples <!--cmt c8d2-->here<!--/c8d2-->\n\nNext <!--del w2rf old-->and <!--hl h4kz-->end<!--/h4kz-->.\n',
      ['k3x9', 'c8d2', 'w2rf', 'h4kz'],
    ),
    word: 'apples',
    next: 'Next',
    last: 'end',
    ids: ['k3x9', 'c8d2', 'w2rf', 'h4kz'],
  },
  {
    name: 'ledger-marks-quote-last',
    doc: withMarks('Intro <!--ins k3x9-->new <!--/k3x9-->text.\n\n> apples pie\n', ['k3x9']),
    word: 'apples',
    last: 'pie',
    ids: ['k3x9'],
  },
  {
    name: 'ledger-marks-list-last',
    doc: withMarks('Intro <!--ins k3x9-->new <!--/k3x9-->text.\n\n- one\n- apples\n', ['k3x9']),
    word: 'apples',
    last: 'apples',
    ids: ['k3x9'],
  },
  { name: 'crlf-quote', doc: crlf('> apples\n'), word: 'apples', last: 'apples' },
  {
    name: 'crlf-lead-quote-next',
    doc: crlf('Lead.\n\n> apples\n\nNext para.\n'),
    word: 'apples',
    next: 'Next',
    last: 'para.',
  },
  {
    name: 'code-with-ledger-text',
    doc: '```\n<!-- redlines\n```\n\n> apples\n',
    word: 'apples',
    last: 'apples',
  },
];

type Placement = 'beforeX' | 'afterX' | 'insideWord' | 'wordEnd' | 'nextPara' | 'lastBody';
const PLACEMENTS: Placement[] = [
  'beforeX',
  'afterX',
  'insideWord',
  'wordEnd',
  'nextPara',
  'lastBody',
];

const open: Editor[] = [];

function window(doc: string, handle: string, tracking: boolean, sent: ChangeSet[]) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle, name: handle === 'ada' ? 'Ada Lovelace' : 'Bo Chen' },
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

function forward(from: ChangeSet[], to: Editor, person: string) {
  for (const changes of from.splice(0)) {
    to.view.dispatch({
      changes,
      annotations: [
        Transaction.addToHistory.of(false),
        remoteStep.of({ person, name: person === 'ada' ? 'Ada Lovelace' : 'Bo Chen' }),
      ],
      filter: false,
    });
  }
  parsed(to);
}

const typeIn = (editor: Editor, at: number, insert: string) => {
  editor.view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: at + insert.length },
    userEvent: 'input.type',
  });
  parsed(editor);
};

/** Index in a body (the text before the ledger). */
const bodyEnd = (text: string) => {
  let at = parse(text).ledgerRange?.from ?? text.length;
  while (at > 0 && /[\r\n]/.test(text[at - 1]!)) at--;
  return at;
};
const count = (text: string, ch: string) => text.split(ch).length - 1;

function soundness(text: string, ids: string[]): string[] {
  const fails: string[] = [];
  let p;
  try {
    p = parse(text);
  } catch (e) {
    return [`parse threw ${String(e)}`];
  }
  if (p.warnings.length) fails.push(`warnings ${JSON.stringify(p.warnings).slice(0, 200)}`);
  if (text.split('<!-- redlines').length - 1 > 1 + (text.startsWith('```') ? 1 : 0))
    fails.push('two ledgers');
  const marks = p.marks.map((m) => m.id).sort();
  const ledger = [...Object.keys(p.ledger.marks), ...p.ledger.comments.map((t) => t.id)].sort();
  if (JSON.stringify(marks) !== JSON.stringify(ledger))
    fails.push(`ledger ${ledger.join(',')} != marks ${marks.join(',')}`);
  for (const id of ids) if (!marks.includes(id)) fails.push(`mark ${id} lost`);
  return fails;
}

const nv = (text: string) => {
  try {
    return newestView(text).text.replace(/\s+$/, '');
  } catch (e) {
    return `!!newestView threw ${String(e)}`;
  }
};

/** The gap between Q and the anchor in the newest view is only A's own letters (x, y). */
function placed(view: string, p: Placement, s: Shape, aLetters: boolean): string | null {
  const qi = view.indexOf('Q');
  if (qi < 0) return 'Q not in newest view';
  const re = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const gap = aLetters ? '[xy]*' : '';
  let ok = false;
  switch (p) {
    case 'beforeX':
    case 'afterX':
    case 'insideWord':
      ok = new RegExp(`${gap}Q${gap}${re(s.word)}`).test(view);
      break;
    case 'wordEnd':
      ok = new RegExp(`${re(s.word.split(' ')[0]!)}Q`).test(view) || view.includes(`${s.word}Q`);
      break;
    case 'nextPara':
      ok = view.includes(`${s.next}Q`);
      break;
    case 'lastBody':
      ok = view.includes(`${s.last}Q`);
      break;
  }
  return ok
    ? null
    : `Q misplaced (${p}): ${JSON.stringify(view.slice(Math.max(0, qi - 30), qi + 30))}`;
}

interface Row {
  id: string;
  fails: string[];
  trace: string[];
}

function runRow(
  s: Shape,
  p: Placement,
  bPerson: string,
  bTracked: boolean,
  aTracked: boolean,
): Row {
  const id = `${s.name}|${p}|B=${bPerson}${bTracked ? '+tc' : '-tc'}|A${aTracked ? '+tc' : '-tc'}`;
  const fails: string[] = [];
  const trace: string[] = [];
  const ids = s.ids ?? [];
  const sentA: ChangeSet[] = [];
  const sentB: ChangeSet[] = [];
  try {
    const init = parse(s.doc);
    for (const want of ids)
      if (!init.marks.some((m) => m.id === want)) throw new Error(`input mark ${want} not read`);
    const A = window(s.doc, 'ada', aTracked, sentA);
    const B = window(s.doc, bPerson, bTracked, sentB);
    // The editor's text: CodeMirror reads a CRLF file's line breaks as LF, and offsets are in it.
    const doc0 = A.view.state.doc.toString();
    const nv0 = nv(doc0);
    trace.push(`sentB pending at start: ${sentB.length}`);
    const pressed = (label: string, press: () => unknown) => {
      try {
        press();
      } catch (e) {
        fails.push(`${label}: threw ${String(e).slice(0, 120)}`);
      }
    };
    const check = (label: string, qWant: number, extra?: () => string | null) => {
      const ta = A.view.state.doc.toString();
      const tb = B.view.state.doc.toString();
      trace.push(`${label}: ${JSON.stringify(ta.slice(0, bodyEnd(ta)))}`);
      if (ta !== tb) fails.push(`${label}: windows differ`);
      if (sentA.length || sentB.length)
        fails.push(`${label}: echo A${sentA.length} B${sentB.length}`);
      if (count(ta, 'Q') !== qWant) fails.push(`${label}: Q count ${count(ta, 'Q')} want ${qWant}`);
      for (const f of soundness(ta, ids)) fails.push(`${label}: ${f}`);
      const e = extra?.();
      if (e) fails.push(`${label}: ${e}`);
    };
    // A: Return at the word's start, then x (and y for insideWord).
    const start = doc0.indexOf(s.word);
    A.view.dispatch({ selection: { anchor: start } });
    runScopeHandlers(A.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
    parsed(A);
    forward(sentA, B, 'ada');
    let at = A.view.state.selection.main.head;
    typeIn(A, at, 'x');
    const x = A.view.state.selection.main.head - 1;
    if (A.view.state.sliceDoc(x, x + 1) !== 'x') fails.push('x not before caret');
    if (p === 'insideWord') {
      at = A.view.state.selection.main.head;
      typeIn(A, at, 'y');
    }
    forward(sentA, B, 'ada');
    check('A typed', 0);
    const afterX = nv(A.view.state.doc.toString());
    // B types Q.
    const tb = B.view.state.doc.toString();
    let q: number;
    switch (p) {
      case 'beforeX':
        q = x;
        break;
      case 'afterX':
        q = x + 1;
        break;
      case 'insideWord':
        q = x + 1;
        if (tb[q] !== 'y') fails.push('y not after x');
        break;
      case 'wordEnd':
        q = tb.indexOf(s.word.split(' ')[0]!, x) + s.word.split(' ')[0]!.length;
        break;
      case 'nextPara':
        if (!s.next) return { id, fails: ['skip'], trace };
        q = tb.indexOf(s.next, x) + s.next.length;
        break;
      case 'lastBody':
        q = tb.lastIndexOf(s.last, bodyEnd(tb)) + s.last.length;
        break;
    }
    typeIn(B, q, 'Q');
    forward(sentB, A, bPerson);
    check('B typed', 1, () => placed(nv(A.view.state.doc.toString()), p, s, true));
    // A undoes until nothing is left of its steps (at most three).
    let undos = 0;
    for (let i = 0; i < 3 && undoDepth(A.view.state) > 0; i++) {
      const was = A.view.state.doc.toString();
      // Every press takes something back, and never throws: a key is never a silent no-op.
      pressed(`A undo ${undos + 1}`, () => undoSayingWhy(A.view));
      if (A.view.state.doc.toString() === was) fails.push(`A undo ${undos + 1}: nothing changed`);
      parsed(A);
      forward(sentA, B, 'ada');
      undos++;
      check(`A undo ${undos}`, 1, () => placed(nv(A.view.state.doc.toString()), p, s, true));
    }
    const final = A.view.state.doc.toString();
    const v = nv(final);
    if (v.replace('Q', '') !== nv0)
      fails.push(
        `after undos: newest view less Q ${JSON.stringify(v.replace('Q', ''))} != ${JSON.stringify(nv0)}`,
      );
    const pl = placed(v, p, s, false);
    if (pl) fails.push(`after undos: ${pl}`);
    // A redoes all.
    for (let i = 0; i < undos; i++) {
      const was = A.view.state.doc.toString();
      pressed(`A redo ${i + 1}`, () => redoSayingWhy(A.view));
      if (A.view.state.doc.toString() === was) fails.push(`A redo ${i + 1}: nothing changed`);
      parsed(A);
      forward(sentA, B, 'ada');
      check(`A redo ${i + 1}`, 1, () => placed(nv(A.view.state.doc.toString()), p, s, true));
    }
    const redone = nv(A.view.state.doc.toString());
    if (redone.replace('Q', '') !== afterX)
      fails.push(
        `after redo: newest view less Q ${JSON.stringify(redone.replace('Q', ''))} != ${JSON.stringify(afterX)}`,
      );
    // B undoes its letter.
    undoSayingWhy(B.view);
    parsed(B);
    forward(sentB, A, bPerson);
    check('B undo', 0);
    const bUndone = nv(A.view.state.doc.toString());
    if (bUndone !== afterX)
      fails.push(
        `after B undo: newest view ${JSON.stringify(bUndone)} != ${JSON.stringify(afterX)}`,
      );
  } catch (e) {
    fails.push(
      `threw ${String(e).slice(0, 200)} @${trace.length} ${String((e as Error).stack ?? '')
        .split('\n')
        .slice(1, 6)
        .map((l) =>
          l
            .trim()
            .replace(/^at /, '')
            .replace(/\(.*\/src\//, '('),
        )
        .join(' < ')}`,
    );
  } finally {
    for (const editor of open.splice(0)) editor.destroy();
    document.body.replaceChildren();
  }
  return { id, fails, trace };
}

/** The rows known to end wrong, by why. */
const knownAs = new Map<string, string>();
for (const { why, rows } of KNOWN) for (const id of rows) knownAs.set(id, why);

describe('two authors, Undo and Redo (#2461)', () => {
  for (const s of SHAPES) {
    it(
      s.name,
      () => {
        const wrong: string[] = [];
        const mended: string[] = [];
        for (const p of PLACEMENTS)
          for (const bPerson of ['bo', 'ada'])
            for (const bTracked of [true, false])
              for (const aTracked of [true, false]) {
                if (!aTracked && (bPerson !== 'bo' || !bTracked)) continue;
                const row = runRow(s, p, bPerson, bTracked, aTracked);
                if (row.fails[0] === 'skip') continue;
                const known = knownAs.has(row.id);
                if (row.fails.length && !known) wrong.push(`${row.id}: ${row.fails[0]}`);
                // A known row that ends right: take it out of the list.
                if (!row.fails.length && known) mended.push(row.id);
              }
        expect(wrong).toEqual([]);
        expect(mended).toEqual([]);
      },
      60_000,
    );
  }
});

describe('a step of yours below the Return, Undo after the other author typed (#2490, round 2)', () => {
  it('takes back each step in turn, gives every byte back on Redo, and no press throws', () => {
    // Ada types `z` after `pears`, then Return before `apples` and `x`; Bo, tracked, types `Q`
    // after `pears`. Her first Undo takes the Return and `x`; her second takes `z` away, with Bo's
    // `Q` kept, where it threw (the Return's step, left with nothing, was dropped without mapping
    // the steps below over what it recorded).
    for (const bTracked of [true, false]) {
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const doc = '- apples\n- pears\n';
      const A = window(doc, 'ada', true, sentA);
      const B = window(doc, 'bo', bTracked, sentB);
      typeIn(A, A.view.state.doc.toString().indexOf('pears') + 5, 'z');
      forward(sentA, B, 'ada');
      A.view.dispatch({ selection: { anchor: 2 } });
      runScopeHandlers(A.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
      parsed(A);
      typeIn(A, A.view.state.selection.main.head, 'x');
      forward(sentA, B, 'ada');
      const tb = B.view.state.doc.toString();
      typeIn(B, tb.indexOf('pears') + 5, 'Q');
      forward(sentB, A, 'bo');
      const states = [A.view.state.doc.toString()];
      const views: string[] = [];
      while (undoDepth(A.view.state) > 0) {
        expect(() => undoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        const now = A.view.state.doc.toString();
        expect(now, 'an Undo that changes nothing').not.toBe(states.at(-1));
        expect(B.view.state.doc.toString()).toBe(now);
        expect(parse(now).warnings).toEqual([]);
        states.push(now);
        views.push(newestView(now).text.split('\n\n<!-- redlines')[0]!.trimEnd());
      }
      // Every step of hers taken back, Bo's letter kept.
      // Bo's untracked `Q` beside the open item leaves the Return a step of its own.
      expect(views).toEqual([
        ...(bTracked ? [] : ['- \n- apples\n- pearsQz']),
        '- apples\n- pearsQz',
        '- apples\n- pearsQ',
      ]);
      for (let i = states.length - 2; i >= 0; i--) {
        expect(() => redoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        expect(A.view.state.doc.toString()).toBe(states[i]);
      }
    }
  });
});

describe('a step of yours the other author emptied later (the review of #2490, round 2)', () => {
  it('is dropped once the steps above it are taken back: no press is a no-op', () => {
    // Ada types `z` after `apples`, then Return before `apples` and `x`, `y`; Bo, untracked, types
    // `Q` between `x` and `y` and deletes Ada's `z`. Nothing is left of her `z` step to take back.
    for (const [doc, bTracked] of [
      ['> apples\n', false],
      ['> apples\n', true],
      ['apples\n\nNext para.\n', false],
      ['- apples\n- pears\n', false],
    ] as const) {
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const A = window(doc, 'ada', true, sentA);
      const B = window(doc, 'bo', bTracked, sentB);
      typeIn(A, A.view.state.doc.toString().indexOf('apples') + 6, 'z');
      forward(sentA, B, 'ada');
      A.view.dispatch({ selection: { anchor: A.view.state.doc.toString().indexOf('apples') } });
      runScopeHandlers(A.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
      parsed(A);
      typeIn(A, A.view.state.selection.main.head, 'x');
      typeIn(A, A.view.state.selection.main.head, 'y');
      forward(sentA, B, 'ada');
      const tb = B.view.state.doc.toString();
      typeIn(B, tb.indexOf('xy') + 1, 'Q');
      const z = B.view.state.doc.toString().lastIndexOf('z');
      B.view.dispatch({ changes: { from: z, to: z + 1 }, userEvent: 'delete.backward' });
      parsed(B);
      forward(sentB, A, 'bo');
      const states = [A.view.state.doc.toString()];
      while (undoDepth(A.view.state) > 0) {
        expect(() => undoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        const now = A.view.state.doc.toString();
        expect(now, `Undo ${states.length} changes nothing`).not.toBe(states.at(-1));
        expect(parse(now).warnings).toEqual([]);
        states.push(now);
      }
      expect(newestView(states.at(-1)!).text).not.toContain('z');
      // As many Redos as Undos, each giving its bytes back.
      for (let i = states.length - 2; i >= 0; i--) {
        expect(() => redoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        expect(A.view.state.doc.toString()).toBe(states[i]);
      }
    }
  });
});

describe('a step of yours the other author took out with yours below it (#2490, round 3)', () => {
  // Ada types `x` at the start, then `z` after `pears`; Bo, Track Changes off, takes out `pears`
  // with Ada's `z` (or types `K` over them). Her `z` step is nothing now: Undo goes on to her `x`,
  // which stands where the `z` step's way back would leave the text, and is mapped to the text as
  // it stands. At round 2 that Undo threw.
  for (const [how, put] of [
    ['types K over', 'K'],
    ['deletes', ''],
  ] as const) {
    it(`Bo ${how} pears and Ada's z: her Undo takes back her x`, () => {
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const A = window('apples pears\n', 'ada', true, sentA);
      const B = window('apples pears\n', 'bo', false, sentB);
      typeIn(A, 0, 'x');
      forward(sentA, B, 'ada');
      A.view.dispatch({ selection: { anchor: 3 } });
      // A step of its own, however soon after the `x` (two steps, as a caret moved by hand makes).
      const end = A.view.state.doc.toString().indexOf('pears') + 5;
      A.view.dispatch({
        changes: { from: end, insert: 'z' },
        selection: { anchor: end + 1 },
        userEvent: 'input.type',
        annotations: isolateHistory.of('before'),
      });
      parsed(A);
      expect(undoDepth(A.view.state)).toBe(2);
      forward(sentA, B, 'ada');
      const text = B.view.state.doc.toString();
      const from = text.indexOf('pears');
      // To the end of Ada's insertion of `z` (an id can hold a `z` too).
      const to = text.indexOf('-->', text.indexOf('-->z<!--/', from) + 4) + 3;
      B.view.dispatch({
        changes: { from, to, insert: put },
        selection: { anchor: from + put.length },
        userEvent: put ? 'input.type' : 'delete.backward',
      });
      parsed(B);
      forward(sentB, A, 'bo');
      expect(() => undoSayingWhy(A.view)).not.toThrow();
      parsed(A);
      expect(A.view.state.doc.toString()).toBe(`apples ${put}\n`);
    });
  }
});

describe('Undo of a step another person touched, by its text alone, and nothing else (the review of #2541)', () => {
  const body = (editor: Editor) => {
    const text = editor.view.state.doc.toString();
    return text.slice(0, parse(text).ledgerRange?.from ?? text.length);
  };

  it("Bo's Undo of his paste leaves two of Ada's suggestions side by side apart (C1)", () => {
    const doc =
      'Intro <!--ins k3x9-->new <!--/k3x9--><!--ins h4kz-->words <!--/h4kz-->here.\n\napples pears\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: ada, at: 2026-11-01T10:00Z}\n  h4kz: {by: ada, at: 2026-11-01T10:00Z, note: Second reason}\n-->\n';
    const sentA: ChangeSet[] = [];
    const sentB: ChangeSet[] = [];
    const A = window(doc, 'ada', true, sentA);
    const B = window(doc, 'bo', false, sentB);
    const at = doc.indexOf('apples') + 3;
    B.view.dispatch({
      changes: { from: at, insert: 'QJ K' },
      selection: { anchor: at + 4 },
      userEvent: 'input.paste',
    });
    parsed(B);
    forward(sentB, A, 'bo');
    typeIn(A, at + 1, 'X');
    forward(sentA, B, 'ada');
    for (let round = 0; round < 2; round++) {
      undoSayingWhy(B.view);
      parsed(B);
      forward(sentB, A, 'bo');
      expect(body(B)).toContain('<!--ins k3x9-->new <!--/k3x9--><!--ins h4kz-->words <!--/h4kz-->');
      expect(parse(B.view.state.doc.toString()).ledger.marks.h4kz?.note).toBe('Second reason');
      expect(newestView(B.view.state.doc.toString()).text).toContain('appXles pears');
      if (round === 0) {
        redoSayingWhy(B.view);
        parsed(B);
        forward(sentB, A, 'bo');
      }
    }
  });

  it("Bo's Undo of his Reject of Ada's deletion puts her deletion back, with its entry (C2)", () => {
    const doc = 'apples pears\n\nNext para.\n';
    const sentA: ChangeSet[] = [];
    const sentB: ChangeSet[] = [];
    const A = window(doc, 'ada', true, sentA);
    const B = window(doc, 'bo', false, sentB);
    A.view.dispatch({ selection: { anchor: 7, head: 12 } });
    runScopeHandlers(A.view, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor');
    parsed(A);
    forward(sentA, B, 'ada');
    const deletion = parse(B.view.state.doc.toString()).marks.find((m) => m.kind === 'del')!;
    B.reject(deletion.id);
    parsed(B);
    forward(sentB, A, 'bo');
    typeIn(A, A.view.state.doc.toString().indexOf('pears') + 2, 'X');
    forward(sentA, B, 'ada');
    undoSayingWhy(B.view);
    parsed(B);
    const text = B.view.state.doc.toString();
    // Her deletion stands again, with its entry: no untracked deletion of `pears`.
    const back = parse(text).marks.find((m) => m.id === deletion.id);
    expect(back?.kind).toBe('del');
    expect(parse(text).ledger.marks[deletion.id]?.by).toBe('ada');
    expect(parse(text).warnings).toEqual([]);
    expect(text).toContain('pears');
  });

  it("Bo's Undo of his Accept of Ada's insertion puts her insertion back, with its entry (C2)", () => {
    const doc = 'apples pears\n\nNext para.\n';
    const sentA: ChangeSet[] = [];
    const sentB: ChangeSet[] = [];
    const A = window(doc, 'ada', true, sentA);
    const B = window(doc, 'bo', false, sentB);
    typeIn(A, doc.indexOf('pears'), 'new ');
    forward(sentA, B, 'ada');
    const insertion = parse(B.view.state.doc.toString()).marks.find((m) => m.kind === 'ins')!;
    B.accept(insertion.id);
    parsed(B);
    forward(sentB, A, 'bo');
    typeIn(A, A.view.state.doc.toString().indexOf('new') + 1, 'X');
    forward(sentA, B, 'ada');
    const before = B.view.state.doc.toString();
    undoSayingWhy(B.view);
    parsed(B);
    const text = B.view.state.doc.toString();
    // Not a silent no-op: her insertion stands again.
    expect(text).not.toBe(before);
    expect(parse(text).marks.some((m) => m.id === insertion.id)).toBe(true);
    expect(parse(text).ledger.marks[insertion.id]?.by).toBe('ada');
    expect(parse(text).warnings).toEqual([]);
  });
});

describe('Undo, Undo, Redo, Redo of a Return and a letter beside the other’s letter (the review of #2541, I1)', () => {
  // Ada, Track Changes off, presses Return at the start of `apples` and types `x`; Bo, tracked,
  // types `Q` after it. Ada's Undo leaves his opener on a line of its own (its carrier); the
  // empty paragraph her Return opened is opened again by Redo, and the file has its bytes back.
  for (const [name, doc] of [
    ['quote', '> apples\n'],
    ['item', '- apples\n- pears\n'],
    ['quoted item', '> - apples\n> - pears\n'],
  ] as const) {
    for (const eol of ['\n', '\r\n']) {
      it(`${name}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = doc.replace(/\n/g, eol);
        const sentA: ChangeSet[] = [];
        const sentB: ChangeSet[] = [];
        const A = window(text, 'ada', false, sentA);
        const B = window(text, 'bo', true, sentB);
        A.view.dispatch({ selection: { anchor: text.indexOf('apples') } });
        runScopeHandlers(A.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor');
        parsed(A);
        const caret = A.view.state.selection.main.head;
        typeIn(A, caret, 'x');
        forward(sentA, B, 'ada');
        const x = B.view.state.doc.toString().indexOf('xapples') + 1;
        typeIn(B, x, 'Q');
        forward(sentB, A, 'bo');
        const files = [A.getDoc()];
        for (let i = 0; i < 2; i++) {
          expect(() => undoSayingWhy(A.view)).not.toThrow();
          parsed(A);
          forward(sentA, B, 'ada');
          expect(parse(A.getDoc()).warnings).toEqual([]);
          files.push(A.getDoc());
        }
        expect(newestView(A.getDoc()).text).toContain('Qapples');
        for (let i = 1; i >= 0; i--) {
          expect(() => redoSayingWhy(A.view)).not.toThrow();
          parsed(A);
          forward(sentA, B, 'ada');
          expect(A.getDoc()).toBe(files[i]);
        }
      });
    }
  }

  it('leaves an empty paragraph the file has, above an opener on its own line, as it is', () => {
    const text =
      '> \n>\n> <!--ins b2b2-->\n>\n> Q<!--/b2b2-->apples\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  b2b2: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
    const sentA: ChangeSet[] = [];
    const A = window(text, 'ada', false, sentA);
    const before = A.getDoc();
    typeIn(A, text.indexOf('apples') + 6, 'z');
    undoSayingWhy(A.view);
    parsed(A);
    expect(A.getDoc()).toBe(before);
    redoSayingWhy(A.view);
    parsed(A);
    undoSayingWhy(A.view);
    parsed(A);
    expect(A.getDoc()).toBe(before);
  });
});

describe('⌘↩ twice beside the other’s letters, then Undo and Redo (the review of #2537)', () => {
  const press = (editor: Editor, key: string, mod = false) => {
    const mac = /Mac/.test(navigator.platform);
    runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key, metaKey: mod && mac, ctrlKey: mod && !mac }),
      'editor',
    );
    parsed(editor);
  };
  // At the end of an item, and of a file without a final line break: Ada presses ⌘↩, Bo types
  // `Q`, Ada presses ⌘↩ again, Bo types `K` before his `Q` (the last in the body, in the new
  // text); then Ada's Undo, Undo, Redo, Redo. The review of #2537 found the item's Redo throwing
  // (`RangeError`), and the file's end left with two line breaks more than it had. Her Undo of a
  // replacement whose new text Bo has typed in is its Reject: his letter stays, after her old text.
  for (const [name, doc, q, view, aTracks, bTracks] of [
    // Her second ⌘↩ replaced the list, her first split in it; Bo's `K` in its new text parts it.
    // Undo takes back both, as Reject of her marks does: his letters stay, `K` after her old text.
    [
      'an item, Ada tracked, Bo not',
      '- Zero\n- One two\n- Next\n',
      4,
      '- ZeQro\n- One two\n- NextK\n',
      true,
      false,
    ],
    ['a file’s end, both tracked', 'Before.\n\nOne two', 16, 'Before.\n\nOne twoKQ', true, true],
  ] as const) {
    it(name, () => {
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const A = window(doc, 'ada', aTracks, sentA);
      const B = window(doc, 'bo', bTracks, sentB);
      A.view.dispatch({ selection: { anchor: doc.indexOf('One two') + 7 } });
      for (const letter of ['Q', 'K']) {
        press(A, 'Enter', true);
        forward(sentA, B, 'ada');
        typeIn(
          B,
          letter === 'Q' ? q : B.getDoc().slice(0, bodyEnd(B.getDoc())).lastIndexOf('Q'),
          letter,
        );
        forward(sentB, A, 'bo');
      }
      const done = A.getDoc();
      for (let i = 0; i < 2; i++) {
        expect(() => undoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        expect(parse(A.getDoc()).warnings).toEqual([]);
      }
      // Both of Bo's letters stand, and no line break is left of Ada's: a ledger has the one blank
      // line before it.
      expect(newestView(A.getDoc()).text).toBe(view);
      if (name.startsWith('an item')) {
        const rejected = applyChanges(
          done,
          rejectMarks(
            done,
            parse(done).marks.map((m) => m.id),
          ),
        );
        expect(newestView(rejected).text).toBe(view);
      }
      expect(A.getDoc()).not.toMatch(/\n\n\n<!-- redlines/);
      for (let i = 0; i < 2; i++) {
        expect(() => redoSayingWhy(A.view)).not.toThrow();
        parsed(A);
        forward(sentA, B, 'ada');
        expect(parse(A.getDoc()).warnings).toEqual([]);
      }
      // At the file's end Redo gives two line breaks more before the ledger, with no one else
      // too, at the Epic: #2189 (from #2541). The body up to them is given back.
      const upToBreaks = (t: string) => t.slice(0, bodyEnd(t));
      if (name.startsWith('an item')) expect(A.getDoc()).toBe(done);
      else expect(upToBreaks(A.getDoc())).toBe(upToBreaks(done));
    });
  }
});
