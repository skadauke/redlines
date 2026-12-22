// @vitest-environment happy-dom
// The caret in front of a list's first marker, at the start of the document (Cmd-↑) or of the
// list's line: Bulleted and Numbered List act on that list as with the caret in its text, Track
// Changes on and off (#2244 review: they did nothing and said nothing).
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { newestView } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function run(doc: string, at: number, command: string, tracking: boolean) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking,
    onNotice: (message) => notices.push(message),
  });
  open.push({
    editor,
    remove: createFormatting(editor, { author: ada, notice: (m) => notices.push(m) }),
  });
  forceParsing(editor.view, doc.length, 5000);
  editor.view.dispatch({ selection: { anchor: at } });
  const ran = editor.commands.run(command);
  return { ran, view: newestView(editor.getDoc()).text, notices };
}

describe('a list command with the caret in front of the list’s first marker', () => {
  for (const tracking of [false, true])
    for (const [doc, command] of [
      ['- alpha\n- beta\n', 'block.ul'],
      ['- alpha\n- beta\n', 'block.ol'],
      ['1. alpha\n2. beta\n', 'block.ol'],
      ['Intro.\n\n- alpha\n- beta\n', 'block.ul'],
      ['Intro.\n\n1. alpha\n2. beta\n', 'block.ol'],
    ] as const) {
      it(`${command} on ${JSON.stringify(doc)}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const marker = doc.search(/^(?:-|1\.) /m);
        const text = doc.indexOf('alpha');
        const front = run(doc, marker, command, tracking);
        const inText = run(doc, text, command, tracking);
        expect(front.ran).toBe(true);
        expect(front.view).toBe(inText.view);
        expect(front.view).not.toBe(doc);
      });
    }
});
