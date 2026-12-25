// @vitest-environment happy-dom
// Two windows: Bo bolds and types in a list Ada's substitution holds, Ada rejects her substitution,
// which Bo's letter had parted in two, then Undo, Bo's Reject, and Ada's Redo (the review of #2541,
// round 2, walk 12): the Undo gives back both parts of the substitution, and the Redo takes nobody's
// text away. The substitution's second part, mapped to the ledger's start, was dropped.
import { forceParsing } from '@codemirror/language';
import { Transaction, type ChangeSet } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { createEditor, redoDepth, remoteStep, type Editor } from '@redlines/editor';
import { newestView, parse } from '@redlines/format';
import { afterEach, expect, it } from 'vitest';
import { redoSayingWhy, undoSayingWhy } from '../../../packages/editor/src/history/guard.ts';
import { createFormatting } from './index.ts';

const NAMES: Record<string, string> = { ada: 'Ada Lovelace', bo: 'Bo Chen' };
const opened: (() => void)[] = [];
afterEach(() => {
  for (const close of opened.splice(0)) close();
});
const parsed = (editor: Editor) => {
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
};
function window(doc: string, handle: string, sent: ChangeSet[]): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const author = { handle, name: NAMES[handle]! };
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    onNotice: () => {},
    extensions: [
      EditorView.updateListener.of((update) => {
        for (const tr of update.transactions)
          if (tr.docChanged && !tr.annotation(remoteStep)) sent.push(tr.changes);
      }),
    ],
  });
  const remove = createFormatting(editor, { author, notice: () => {} });
  opened.push(() => {
    remove();
    editor.destroy();
  });
  return parsed(editor);
}
function forward(from: ChangeSet[], to: Editor, person: string) {
  for (const changes of from.splice(0))
    to.view.dispatch({
      changes,
      annotations: [
        Transaction.addToHistory.of(false),
        Transaction.remote.of(true),
        remoteStep.of({ person, name: NAMES[person]! }),
      ],
      filter: false,
    });
  parsed(to);
}

it('Undo of a Reject of a parted substitution, then Redo, keeps every text', () => {
  // Ids and times as the walk drew them.
  let clock = Date.UTC(2026, 11, 24, 12);
  let seed = 449;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const realNow = Date.now;
  const realRandom = Math.random;
  const realValues = crypto.getRandomValues.bind(crypto);
  Date.now = () => clock;
  Math.random = next;
  (crypto as { getRandomValues: unknown }).getRandomValues = <T extends ArrayBufferView>(a: T) => {
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(next() * 256);
    return a;
  };
  try {
    const doc = '- one\n  - apples pears\n- two\n';
    const sentA: ChangeSet[] = [];
    const sentB: ChangeSet[] = [];
    const A = window(doc, 'ada', sentA);
    const B = window(doc, 'bo', sentB);
    const step = (ms: number, who: Editor, act: (editor: Editor) => void) => {
      clock += ms;
      act(who);
      parsed(who);
      if (who === A) forward(sentA, B, 'ada');
      else forward(sentB, A, 'bo');
    };
    const type = (at: number, insert: string) => (editor: Editor) =>
      editor.view.dispatch({
        changes: { from: at, insert },
        selection: { anchor: at + 1 },
        userEvent: 'input.type',
      });
    const select = (from: number, to: number) => (editor: Editor) => {
      editor.view.dispatch({ selection: { anchor: from, head: to } });
      parsed(editor);
    };
    const bold = (from: number, to: number) => (editor: Editor) => {
      select(from, to)(editor);
      editor.commands.run('format.bold');
    };
    step(150, B, type(1, 'J'));
    step(1500, B, bold(49, 59));
    step(150, A, (editor) => {
      select(66, 72)(editor);
      runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor');
    });
    step(1500, A, type(98, 'Y'));
    const sub = parse(A.getDoc()).marks.find((mark) => mark.kind === 'sub')!;
    expect(sub.segments).toHaveLength(2);
    step(1500, A, (editor) => editor.reject(sub.id));
    step(1500, B, bold(4, 14));
    step(1500, A, (editor) => undoSayingWhy(editor.view));
    const undone = A.getDoc();
    // Both parts of the substitution are back, and no entry is missing.
    expect(parse(undone).marks.find((mark) => mark.id === sub.id)?.segments).toHaveLength(2);
    expect(parse(undone).warnings).toEqual([]);
    const fxjw = parse(undone).marks.find((mark) => mark.kind === 'ins')!;
    step(1500, B, (editor) => editor.reject(fxjw.id));
    step(150, A, (editor) => {
      if (redoDepth(editor.view.state) > 0) redoSayingWhy(editor.view);
    });
    // Nobody's text is lost: the newest view still has the second item and the rest of the first.
    const view = newestView(A.getDoc()).text;
    expect(view).toContain('es pears');
    expect(view).toContain('- two');
    expect(B.getDoc()).toBe(A.getDoc());
  } finally {
    Date.now = realNow;
    Math.random = realRandom;
    (crypto as { getRandomValues: unknown }).getRandomValues = realValues;
  }
});
