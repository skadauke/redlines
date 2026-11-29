// @vitest-environment happy-dom
// A dev log entry is enough to make the same question again (#1388): its text around the edit, its
// selection, Track Changes and its view, read into a new editor, ask it again for the same key.

import { createEditor, type Editor, type UntrackedReason } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { textAround, type TextAround } from './dev-log-context.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** An editor whose questions are written down, as the window's are logged, with the text around. */
function load(doc: string, tracking: boolean) {
  const asked: { reason: UntrackedReason; around: TextAround }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor: Editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    tracking,
    askUntracked: {
      ask: (reason) => {
        const { state } = editor.view;
        const { anchor, head } = state.selection.main;
        asked.push({ reason, around: textAround(state.doc.toString(), { anchor, head }) });
        return Promise.resolve('cancel');
      },
      skip: () => false,
    },
  });
  open.push(editor);
  return { editor, asked };
}

const type = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

describe('a dev log entry (#1388)', () => {
  it('holds enough to ask the same question again in a test', async () => {
    const body = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1} of the notes.`);
    const doc = `---\ntitle: Notes\n---\n\n${body.join('\n\n')}\n`;
    const first = load(doc, true);
    first.editor.view.dispatch({ selection: { anchor: '---\ntitle: Notes'.length } });
    type(first.editor, 'X');
    await tick();
    expect(first.asked.map((a) => a.reason)).toEqual(['front-matter']);
    const entry = JSON.parse(JSON.stringify(first.asked[0]!.around)) as TextAround;
    // The entry holds only the text around it, not the whole document.
    expect(entry.text.length).toBeLessThan(doc.length);
    // Replayed from the entry alone: its text, its selection and the same key.
    const again = load(entry.text, true);
    again.editor.view.dispatch({ selection: entry.selection });
    type(again.editor, 'X');
    await tick();
    expect(again.asked.map((a) => a.reason)).toEqual(['front-matter']);
  });
});
