// @vitest-environment happy-dom
// Ada's untracked key at the start of a block, Bo's letter typed beside it at the end of the block
// before, then Ada's Undo (the review of #2541, round 2): the Undo takes her key back and keeps Bo's
// letter, never a silent no-op. A Backspace that joined two paragraphs gives the break back.
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { newestView, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { undoSayingWhy } from './guard.ts';
import { remoteStep } from './history.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
});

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

const mac = /Mac|iP(hone|[oa]d)/.test(navigator.platform);
const body = (text: string) => newestView(text).text.replace(/\r\n/g, '\n').trimEnd();

const SHAPES = [
  ['paragraphs', 'apples\n\nNext.\n'],
  ['a quote', '> apples\n>\n> Next.\n'],
  ['an item', '- apples\n\n  Next.\n'],
] as const;
const KEYS = ['Backspace', 'Enter', 'Mod-Enter', 'x'] as const;

describe('Undo of an untracked key beside the other person’s letter (the review of #2541)', () => {
  for (const [name, lf] of SHAPES)
    for (const eol of ['\n', '\r\n'])
      for (const key of KEYS)
        for (const bTracked of [false, true])
          it(`${key} at Next in ${name}, ${eol === '\n' ? 'LF' : 'CRLF'}, Bo ${bTracked ? 'tracked' : 'untracked'}`, () => {
            const doc = lf.replace(/\n/g, eol);
            const sentA: ChangeSet[] = [];
            const sentB: ChangeSet[] = [];
            const A = window(doc, 'ada', false, sentA);
            const B = window(doc, 'bo', bTracked, sentB);
            A.view.dispatch({ selection: { anchor: doc.indexOf('Next') } });
            if (key === 'x') {
              const at = doc.indexOf('Next');
              A.view.dispatch({
                changes: { from: at, insert: 'x' },
                selection: { anchor: at + 1 },
                userEvent: 'input.type',
              });
            } else {
              const event = new KeyboardEvent('keydown', {
                key: key === 'Mod-Enter' ? 'Enter' : key,
                metaKey: key === 'Mod-Enter' && mac,
                ctrlKey: key === 'Mod-Enter' && !mac,
              });
              runScopeHandlers(A.view, event, 'editor');
            }
            parsed(A);
            const keyed = A.view.state.doc.toString();
            expect(keyed, 'the key wrote something').not.toBe(doc);
            forward(sentA, B, 'ada');
            const at = B.view.state.doc.toString().indexOf('apples') + 6;
            B.view.dispatch({
              changes: { from: at, insert: 'Q' },
              selection: { anchor: at + 1 },
              userEvent: 'input.type',
            });
            parsed(B);
            forward(sentB, A, 'bo');
            const before = A.view.state.doc.toString();
            undoSayingWhy(A.view);
            parsed(A);
            const after = A.view.state.doc.toString();
            expect(after, 'Undo wrote nothing').not.toBe(before);
            expect(parse(after).warnings).toEqual([]);
            expect(body(after)).toBe(body(doc.replace('apples', 'applesQ')));
          });
});

// Ada (Track Changes off) types X inside Bo's insertion, which parts it (§2.4); Bo types Q in front
// of her X; then each of them takes everything back (the review of #2541, round 2): Bo's insertion
// is one again, with one ledger entry, and the file is as it was.
describe('Bo’s insertion parted by Ada’s letter, after both take everything back', () => {
  const ledger =
    '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
  for (const eol of ['\n', '\r\n'])
    for (const bTracked of [false, true])
      for (const first of ['ada', 'bo'] as const)
        it(`${eol === '\n' ? 'LF' : 'CRLF'}, Bo ${bTracked ? 'tracked' : 'untracked'}, ${first} first`, () => {
          const doc = `apples <!--ins k3x9-->new <!--/k3x9-->pears${ledger}`.replace(/\n/g, eol);
          const sentA: ChangeSet[] = [];
          const sentB: ChangeSet[] = [];
          const A = window(doc, 'ada', false, sentA);
          const B = window(doc, 'bo', bTracked, sentB);
          const x = doc.indexOf('new') + 1;
          A.view.dispatch({
            changes: { from: x, insert: 'X' },
            selection: { anchor: x + 1 },
            userEvent: 'input.type',
          });
          parsed(A);
          forward(sentA, B, 'ada');
          const q = B.view.state.doc.toString().indexOf('X');
          B.view.dispatch({
            changes: { from: q, insert: 'Q' },
            selection: { anchor: q + 1 },
            userEvent: 'input.type',
          });
          parsed(B);
          forward(sentB, A, 'bo');
          const people = first === 'ada' ? [A, B] : [B, A];
          for (const editor of people) {
            const other = editor === A ? B : A;
            for (let i = 0; i < 4; i++) undoSayingWhy(editor.view);
            parsed(editor);
            forward(editor === A ? sentA : sentB, other, editor === A ? 'ada' : 'bo');
          }
          const end = A.view.state.doc.toString();
          expect(B.view.state.doc.toString()).toBe(end);
          expect(parse(end).marks.map((mark) => mark.id)).toEqual(['k3x9']);
          const bodyOf = (t: string) =>
            t.slice(0, parse(t).ledgerRange?.from).replace(/\r\n/g, '\n');
          expect(bodyOf(end)).toBe(bodyOf(doc));
          expect(Object.keys(parse(end).ledger.marks)).toEqual(['k3x9']);
        });
});

// Undo of a tracked insertion in a file whose ledger Redlines didn't write (no header line), with
// Bo's marks in it: the file comes back byte for byte, its ledger as it was (the review's keys,
// round 3: the join after the way back wrote the ledger again on every Undo).
describe('Undo of a tracked letter leaves a ledger it didn’t touch as it was', () => {
  const start = [
    'apples <!--ins k3x9-->new <!--/k3x9-->pears <!--del w2rf old -->plums',
    '',
    'Next.',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    '  k3x9: {by: bo, at: 2026-11-01T10:00Z}',
    '  w2rf: {by: bo, at: 2026-11-01T10:00Z}',
    '-->',
    '',
  ].join('\n');
  for (const eol of ['\n', '\r\n'])
    for (const at of ['apples', 'pears', 'Next.'])
      it(`in front of ${at}, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = start.replaceAll('\n', eol);
        const ed = window(text, 'ada', true, []);
        const pos = ed.view.state.doc.toString().indexOf(at);
        ed.view.dispatch({
          changes: { from: pos, insert: 'X' },
          selection: { anchor: pos + 1 },
          userEvent: 'input.type',
        });
        parsed(ed);
        expect(ed.getDoc()).not.toBe(text);
        undoSayingWhy(ed.view);
        parsed(ed);
        expect(ed.getDoc()).toBe(text);
      });
});
