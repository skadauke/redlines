// @vitest-environment happy-dom
// A key's plain edit (the open empty paragraph's lines, which go past the tracked layer) records an
// intent, as every other write does (docs/research/multiuser.md §4.2): its changes as they are,
// which derive the same text again. Return at a quote's start (#2003) and at indented code's end.
import { forceParsing } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { expect, it } from 'vitest';
import { createEditor, deriveIntent, intentOf, type Intent } from '../index.ts';

const rows: [doc: string, at: string][] = [
  ['Intro.\n\n> quoted line\n\nNext.\n', '> ‸quoted'],
  ['> quoted line\n', '> ‸quoted'],
  ['A\n\n> [!NOTE]\n> text\n', '> [!NOTE]⏎> ‸text'],
  ['Text\n\n    code\n', 'code‸'],
];

for (const tracking of [true, false]) {
  for (const [doc, at] of rows) {
    for (const shiftKey of [false, true]) {
      it(`${JSON.stringify(doc)} ${at} ${shiftKey ? '⇧↩' : '↩'} tracking ${tracking}`, () => {
        const writes: { before: EditorState; after: string; intent: Intent | undefined }[] = [];
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, {
          doc,
          author: { handle: 'ada', name: 'Ada' },
          tracking,
          extensions: [
            EditorView.updateListener.of((update) => {
              for (const tr of update.transactions) {
                if (!tr.docChanged) continue;
                writes.push({
                  before: tr.startState,
                  after: tr.state.doc.toString(),
                  intent: intentOf(tr),
                });
              }
            }),
          ],
        });
        try {
          forceParsing(editor.view, doc.length, 5000);
          const marked = at.replaceAll('⏎', '\n');
          const pos = doc.indexOf(marked.replace('‸', '')) + marked.indexOf('‸');
          editor.view.dispatch({ selection: { anchor: pos } });
          const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey, cancelable: true });
          runScopeHandlers(editor.view, event, 'editor');
          expect(writes.length).toBeGreaterThan(0);
          for (const { before, after, intent } of writes) {
            expect(intent).toBeDefined();
            // A tracked write's ids are new each time: a plain one derives the same text.
            if (intent?.kind !== 'typing' || intent.tracking) continue;
            expect(deriveIntent(before, intent).apply(before.doc).toString()).toBe(after);
          }
        } finally {
          editor.destroy();
          parent.remove();
        }
      });
    }
  }
}
