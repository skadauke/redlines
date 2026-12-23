// @vitest-environment happy-dom
// Return in the code of a fenced block that no fence closes, in a list item (#2284, the review of
// #2292): the format writes it as a replacement of the block whose new text closes it, and the
// caret goes to the new line in the code. Found in the file, it stood after the replacement, where
// two blank lines before the ledger read as an empty paragraph that the editor opened, and taking
// that back took the whole write with it: the key was lost while the notice said it was tracked.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { newestView } from '@redlines/format';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const LEDGER = '<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\n-->\n';

describe('Return in an item’s fenced code that no fence closes (#2284)', () => {
  for (const [name, gap] of [
    ['one blank line before the ledger', '\n'],
    ['two blank lines before the ledger', '\n\n'],
  ] as const) {
    it(`${name}: is written, and the caret is on the new line of the code`, async () => {
      const doc = `- \`\`\`\n  let c = 3;\n${gap}${LEDGER}`;
      const notices: string[] = [];
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc,
        author: { handle: 'ada', name: 'Ada' },
        tracking: true,
        view: 'redlines',
        onNotice: (message) => notices.push(message),
        askUntracked: { ask: () => Promise.resolve('cancel'), skip: () => false },
      });
      open.push(editor);
      const { view } = editor;
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('3;') + 2 } });
      forceParsing(view, view.state.doc.length, 5000);
      runScopeHandlers(
        view,
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        'editor',
      );
      await tick();
      const file = editor.getDoc();
      expect(file).not.toBe(doc);
      expect(newestView(file).text).toContain('- ```\n  let c = 3;\n  \n  ```\n');
      expect(notices).toEqual([
        'Tracked as a replacement of the whole code block, so that the file and the document read alike.',
      ]);
      // The caret stands on the new line, in the code, before the fence the write closed it with.
      const text = view.state.doc.toString();
      const head = view.state.selection.main.head;
      expect(text.slice(head - '3;\n  '.length, head)).toBe('3;\n  ');
      expect(text.slice(head)).toMatch(/^\n {2}```\n/);
      // A letter typed there goes on that line.
      view.dispatch(
        view.state.update({
          changes: { from: head, insert: 'q' },
          selection: { anchor: head + 1 },
          userEvent: 'input.type',
        }),
      );
      await tick();
      expect(newestView(editor.getDoc()).text).toContain('  let c = 3;\n  q\n  ```\n');
    });
  }
});
