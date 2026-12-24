// @vitest-environment happy-dom
// A typed Undo is never a silent no-op (the review of #2541, round 3): where another person's edit
// took in all that the step wrote, and nothing below it changes the text, the press says so.
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { undoSayingWhy } from './guard.ts';
import { remoteStep, UNDO_NOTHING_LEFT } from './history.ts';
import { parsed } from '../test-editors.ts';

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
