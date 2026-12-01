// @vitest-environment happy-dom
// A document the person reads and can't edit (#1597): the app's own text, such as its
// acknowledgements. Nothing changes it, the commands that would are off with the reason, and what
// only reads it still works.

import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from './index.ts';
import { READ_ONLY_DOCUMENT } from './read-only.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const TEXT = '# Notices\n\nThe first paragraph.\n\nThe second paragraph.\n';

function load(doc = TEXT): { editor: Editor; notices: string[]; changes: string[] } {
  const notices: string[] = [];
  const changes: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    onNotice: (message) => notices.push(message),
    onChange: (text) => changes.push(text),
  });
  open.push(editor);
  return { editor, notices, changes };
}

describe('a read-only document', () => {
  it('takes no change that is dispatched to it, whoever makes it', () => {
    const { editor, notices, changes } = load();
    editor.setReadOnly(true);
    editor.view.dispatch({ changes: { from: 2, insert: 'X' }, userEvent: 'input.type' });
    editor.view.dispatch({ changes: { from: 0, to: 3 } });
    expect(editor.getDoc()).toBe(TEXT);
    expect(changes).toEqual([]);
    // The editor says nothing of it: no edit is refused, the document is shown so (the host says why).
    expect(notices).toEqual([]);
    expect(editor.view.state.readOnly).toBe(true);
  });

  it('is edited by nothing, with Track Changes on or off', () => {
    for (const tracking of [true, false]) {
      const { editor } = load();
      editor.setTracking(tracking, { inFile: false });
      editor.setReadOnly(true);
      editor.view.dispatch({
        changes: { from: TEXT.length, insert: 'More\n' },
        userEvent: 'input.paste',
      });
      editor.view.dispatch({ changes: { from: 3, to: 9, insert: 'Rewritten' } });
      expect(editor.getDoc(), `tracking ${tracking}`).toBe(TEXT);
    }
  });

  it('still moves the caret and selects, which change nothing of the text', () => {
    const { editor, notices } = load();
    editor.setReadOnly(true);
    editor.view.dispatch({ selection: { anchor: 4, head: 12 } });
    expect(editor.view.state.selection.main.from).toBe(4);
    expect(editor.view.state.selection.main.to).toBe(12);
    expect(notices).toEqual([]);
  });

  it('turns off the commands that would change it, with the reason, and keeps those that read', () => {
    const { editor } = load();
    const changing = ['format.bold', 'find.replace', 'block.table', 'comment.add', 'tracking'];
    const reading = ['find.open', 'find.next', 'find.previous', 'outline.toggle', 'edit.copy'];
    let ran: string[] = [];
    // What the plugins register, by the ids they use, each doing what its id says.
    editor.commands.register(
      [...changing, ...reading].map((id) => ({
        id,
        title: id,
        run: () => {
          ran.push(id);
          return true;
        },
      })),
    );
    expect(editor.getUiState().enabledCommands).toEqual([...changing, ...reading]);
    editor.setReadOnly(true);
    const ui = editor.getUiState();
    expect(ui.enabledCommands).toEqual(reading);
    for (const id of changing) expect(ui.disabledReasons[id], id).toBe(READ_ONLY_DOCUMENT);
    // A menu or a key runs those that read, and not the others.
    ran = [];
    for (const id of [...changing, ...reading]) editor.commands.run(id);
    expect(ran).toEqual(reading);
    // Opened for editing again, they all work.
    editor.setReadOnly(false);
    expect(editor.getUiState().enabledCommands).toEqual([...changing, ...reading]);
  });

  it('is an editable document again when another one is opened', () => {
    const { editor } = load();
    editor.setReadOnly(true);
    editor.setDoc('Another document\n');
    editor.view.dispatch({ changes: { from: 0, insert: 'More. ' } });
    expect(editor.getDoc()).toContain('More. ');
    expect(editor.view.state.readOnly).toBe(false);
  });

  it('can be made editable again by the host', () => {
    const { editor } = load();
    editor.setReadOnly(true);
    editor.setReadOnly(false);
    editor.view.dispatch({ changes: { from: 2, insert: 'X' } });
    expect(editor.getDoc()).toContain('X');
  });
});
