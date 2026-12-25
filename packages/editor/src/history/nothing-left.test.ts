// @vitest-environment happy-dom
// A typed Undo is never a silent no-op (the review of #2541, round 3): where another person's edit
// took in all that the step wrote, and nothing below it changes the text, the press says so.
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { redoSayingWhy, undoSayingWhy } from './guard.ts';
import { redoDepth, remoteStep, undoDepth, UNDO_NOTHING_LEFT } from './history.ts';
import { parsed } from '../test-editors.ts';
import { parse } from '@redlines/format';
import { problemsOf } from '../../../format/src/test-helpers.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function window(doc: string, handle: string, tracking: boolean, sent: ChangeSet[], said: string[]) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle, name: handle === 'ada' ? 'Ada Lovelace' : 'Bo Chen' },
      tracking,
      onNotice: (message: string) => said.push(message),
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
// The Epic's bytes before #2541 for the first row below: Ada's X taken back.
const EXPECT_1 =
  '> - apples <!--ins k3x9-->new <!--/k3x9-->pears\n> - \n>   <!--del w2rf old -->plums\n\n';
const LEDGER = [
  '',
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

describe('Undo of a step another person took in says so (the review of #2541, round 3)', () => {
  for (const eol of ['\n', '\r\n'])
    it(`⌘↩ at an item's end, Bo's letter in the item it opened, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
      const doc =
        `- apples <!--ins k3x9-->new <!--/k3x9-->pears\n- <!--del w2rf old -->plums${LEDGER}`.replace(
          /\n/g,
          eol,
        );
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const saidA: string[] = [];
      const A = window(doc, 'ada', false, sentA, saidA);
      const B = window(doc, 'bo', true, sentB, []);
      const end = A.view.state.doc.toString().indexOf('plums') + 'plums'.length;
      A.view.dispatch({ selection: { anchor: end } });
      runScopeHandlers(
        A.view,
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: mac, ctrlKey: !mac }),
        'editor',
      );
      parsed(A);
      forward(sentA, B, 'ada');
      const head = A.view.state.selection.main.head;
      B.view.dispatch({
        changes: { from: head, insert: 'Q' },
        selection: { anchor: head + 1 },
        userEvent: 'input.type',
      });
      parsed(B);
      forward(sentB, A, 'bo');
      const before = A.getDoc();
      saidA.length = 0;
      undoSayingWhy(A.view);
      parsed(A);
      // It changes the file, or it says why it doesn't.
      if (A.getDoc() === before) expect(saidA).toEqual([UNDO_NOTHING_LEFT]);
      else expect(saidA).toEqual([]);
      expect(A.getDoc()).toContain('Q');
    });
});

/** The file's body, before its ledger, with LF line breaks. */
const bodyOf = (text: string) => text.split('<!-- redlines')[0]!.replace(/\r\n/g, '\n');
const warningsOf = (text: string) => parse(text).warnings.length;

function press(ed: Editor, key: string) {
  runScopeHandlers(ed.view, new KeyboardEvent('keydown', { key }), 'editor');
  parsed(ed);
}

function undo(ed: Editor, sent: ChangeSet[], to: Editor, person: string, said: string[] = []) {
  const n = said.length;
  undoSayingWhy(ed.view);
  parsed(ed);
  forward(sent, to, person);
  return said.slice(n);
}

function redo(ed: Editor, sent: ChangeSet[], to: Editor, person: string) {
  redoSayingWhy(ed.view);
  parsed(ed);
  forward(sent, to, person);
}

describe('Undo where something of the step is left takes it back (the review of #2541, round 3)', () => {
  for (const eol of ['\n', '\r\n'])
    it(`Ada's letter at the start of a quoted item, Bo's beside it, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
      const doc =
        `> - apples <!--ins k3x9-->new <!--/k3x9-->pears\n> - <!--del w2rf old -->plums${LEDGER}`.replace(
          /\n/g,
          eol,
        );
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const saidA: string[] = [];
      const A = window(doc, 'ada', true, sentA, saidA);
      const B = window(doc, 'bo', true, sentB, []);
      const at = A.view.state.doc.toString().indexOf('\n> - <!--del') + 2;
      A.view.dispatch({
        changes: { from: at, insert: 'X' },
        selection: { anchor: at + 1 },
        userEvent: 'input.type',
      });
      parsed(A);
      forward(sentA, B, 'ada');
      B.view.dispatch({
        changes: { from: at, insert: 'Q' },
        selection: { anchor: at + 1 },
        userEvent: 'input.type',
      });
      parsed(B);
      forward(sentB, A, 'bo');
      undo(A, sentA, B, 'ada');
      redo(A, sentA, B, 'ada');
      for (let i = 0; undoDepth(B.view.state) > 0 && i < 12; i++) undo(B, sentB, A, 'bo');
      const said = undo(A, sentA, B, 'ada', saidA);
      expect(said).toEqual([]);
      expect(bodyOf(A.getDoc())).toBe(EXPECT_1);
      expect(B.getDoc()).toBe(A.getDoc());
    });
});

describe('Undo leaves a ledger it changes no entry of as it was (the review of #2541, round 3)', () => {
  it('a ledger without its fixed first line, Ada untracked, Bo tracked', () => {
    const doc = `apples <!--ins k3x9-->new <!--/k3x9-->pears <!--del w2rf old -->plums\n\nNext.${LEDGER}`;
    const sentA: ChangeSet[] = [];
    const sentB: ChangeSet[] = [];
    const A = window(doc, 'ada', false, sentA, []);
    const B = window(doc, 'bo', true, sentB, []);
    A.view.dispatch({ selection: { anchor: 0 } });
    press(A, 'Delete');
    forward(sentA, B, 'ada');
    B.view.dispatch({
      changes: { from: 0, insert: 'Q' },
      selection: { anchor: 1 },
      userEvent: 'input.type',
    });
    parsed(B);
    forward(sentB, A, 'bo');
    const top = A.getDoc();
    undo(A, sentA, B, 'ada');
    redo(A, sentA, B, 'ada');
    for (let i = 0; undoDepth(B.view.state) > 0 && i < 12; i++) undo(B, sentB, A, 'bo');
    for (let i = 0; undoDepth(A.view.state) > 0 && i < 12; i++) undo(A, sentA, B, 'ada');
    expect(A.getDoc()).toBe(doc);
    for (let i = 0; redoDepth(A.view.state) > 0 && i < 12; i++) redo(A, sentA, B, 'ada');
    for (let i = 0; redoDepth(B.view.state) > 0 && i < 12; i++) redo(B, sentB, A, 'bo');
    expect(A.getDoc()).toBe(top);
    expect(A.getDoc().match(/^<!-- redlines/gm)).toHaveLength(1);
    expect(problemsOf(parse(A.getDoc()))).toEqual(problemsOf(parse(doc)));
  });
});

describe('Undo joins none of the person’s own suggestions it didn’t part (the review of #2541, round 3)', () => {
  it('Ada’s two insertions side by side, an untracked letter between them', () => {
    const doc = [
      'Intro <!--ins m2kq-->one <!--/m2kq--><!--ins p7wz-->two <!--/p7wz-->end <!--ins k3x9-->far<!--/k3x9-->.',
      '',
      'Next.',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      '  bo: {name: Bo Chen}',
      'marks:',
      '  m2kq: {by: ada, at: 2026-11-01T10:00Z}',
      '  p7wz: {by: ada, at: 2026-11-01T10:00Z}',
      '  k3x9: {by: bo, at: 2026-11-01T10:00Z}',
      '-->',
      '',
    ].join('\n');
    const A = window(doc, 'ada', false, [], []);
    const at = doc.indexOf('<!--/m2kq-->') + '<!--/m2kq-->'.length;
    A.view.dispatch({
      changes: { from: at, insert: 'Y' },
      selection: { anchor: at + 1 },
      userEvent: 'input.type',
    });
    parsed(A);
    undoSayingWhy(A.view);
    parsed(A);
    expect(A.getDoc()).toBe(doc);
  });
});

describe('Undo of a Backspace Bo’s replacement took in says so (the review of #2541, round 3)', () => {
  for (const eol of ['\n', '\r\n'])
    it(`⌫ at plums, Bo's letter at the caret, ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
      const doc =
        `- apples <!--ins k3x9-->new <!--/k3x9-->pears\n- <!--del w2rf old -->plums${LEDGER}`.replace(
          /\n/g,
          eol,
        );
      const sentA: ChangeSet[] = [];
      const sentB: ChangeSet[] = [];
      const saidA: string[] = [];
      const A = window(doc, 'ada', true, sentA, saidA);
      const B = window(doc, 'bo', true, sentB, []);
      A.view.dispatch({ selection: { anchor: A.view.state.doc.toString().indexOf('plums') } });
      press(A, 'Backspace');
      forward(sentA, B, 'ada');
      const head = A.view.state.selection.main.head;
      B.view.dispatch({
        changes: { from: head, insert: 'Q' },
        selection: { anchor: head + 1 },
        userEvent: 'input.type',
      });
      parsed(B);
      forward(sentB, A, 'bo');
      const before = A.getDoc();
      expect(bodyOf(before)).toContain('Qplums');
      const said = undo(A, sentA, B, 'ada', saidA);
      expect(A.getDoc()).toBe(before);
      expect(warningsOf(A.getDoc())).toBe(warningsOf(before));
      expect(said).toEqual([UNDO_NOTHING_LEFT]);
    });
});
