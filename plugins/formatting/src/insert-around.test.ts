// @vitest-environment happy-dom
// The command palette's ⌥↩ and ⌘↩ (#1580): a new, empty block of any kind above or below the top-level
// block the caret is in, outside its list or quote, with the caret in it.
import { forceParsing } from '@codemirror/language';
import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { createEditor, type Editor, undo } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: { editor: Editor; remove: () => void }[] = [];

function mount(doc: string, tracking: boolean) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const notices: string[] = [];
  const editor = createEditor(parent, { doc, author, tracking, onNotice: (m) => notices.push(m) });
  mounted.push({
    editor,
    remove: createFormatting(editor, { author, notice: (message) => notices.push(message) }),
  });
  return { editor, notices };
}
afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

const select = (editor: Editor, pos: number): void => {
  editor.view.dispatch({ selection: { anchor: pos } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
};
const seen = (editor: Editor) => newestView(editor.getDoc()).text;
const at = (editor: Editor, text: string, plus = 0) => editor.getDoc().indexOf(text) + plus;
const caretPos = (editor: Editor) => editor.view.state.selection.main.head;
/** The caret's line, as the file has it. */
const caretLine = (editor: Editor) => {
  const { state } = editor.view;
  return state.doc.lineAt(state.selection.main.head).text;
};

const LIST = '- one\n- two\n- three\n\nLaunch day\n';

describe.each([false, true])('a block above or below the caret’s (tracking %s)', (tracking) => {
  it('puts a heading above a list at the top of the document, with the caret in it', () => {
    const { editor, notices } = mount(LIST, tracking);
    select(editor, at(editor, 'one'));
    expect(editor.openBlock('above')).toBe(true);
    expect(editor.commands.run('block.h2')).toBe(true);
    expect(seen(editor)).toBe('## \n\n- one\n- two\n- three\n\nLaunch day\n');
    expect(caretLine(editor)).toMatch(/## /);
    expect(notices).toEqual([]);
  });

  it('puts a heading below a list, outside it, not as one more item', () => {
    const { editor } = mount(LIST, tracking);
    select(editor, at(editor, 'two'));
    expect(editor.openBlock('below')).toBe(true);
    expect(editor.commands.run('block.h1')).toBe(true);
    expect(seen(editor)).toBe('- one\n- two\n- three\n\n# \n\nLaunch day\n');
  });

  it('goes outside a quote', () => {
    const { editor } = mount('> quoted\n\nAfter.\n', tracking);
    select(editor, at(editor, 'quoted'));
    expect(editor.openBlock('below')).toBe(true);
    expect(editor.commands.run('block.ul')).toBe(true);
    expect(seen(editor)).toBe('> quoted\n\n- \n\nAfter.\n');
  });

  it('writes any kind of block there', () => {
    for (const [id, text] of [
      ['block.quote', '> '],
      ['block.ol', '1. '],
      ['block.task', '- [ ] '],
      ['block.table', '|  |  |'],
      ['block.alert', '> [!NOTE]'],
      ['block.code', '```'],
      ['block.rule', '---'],
    ] as const) {
      const { editor, notices } = mount('Alpha.\n\nBeta.\n', tracking);
      select(editor, at(editor, 'Alpha', 2));
      expect(editor.openBlock('below'), id).toBe(true);
      expect(editor.commands.run(id), `${id} ${notices.join('|')}`).toBe(true);
      const result = seen(editor);
      expect(result, id).toContain(text);
      expect(result.indexOf(text), id).toBeGreaterThan(result.indexOf('Alpha.'));
      expect(result.indexOf(text), id).toBeLessThan(result.indexOf('Beta.'));
    }
  });

  it('a body paragraph is an empty one, and nothing of the text moves', () => {
    const { editor } = mount('Alpha.\n\nBeta.\n', tracking);
    select(editor, at(editor, 'Beta', 1));
    expect(editor.openBlock('above')).toBe(true);
    expect(editor.commands.run('block.body')).toBe(true);
    expect(seen(editor).replace(/\n+/g, '\n')).toBe('Alpha.\nBeta.\n');
    expect(caretLine(editor)).toBe('');
  });

  it('opens nothing above front matter', () => {
    const { editor } = mount('---\ntitle: x\n---\n\nBody.\n', tracking);
    select(editor, at(editor, 'title'));
    expect(editor.openBlock('above')).toBe(false);
  });

  it('one Undo takes the block and its paragraph away', () => {
    const { editor } = mount(LIST, tracking);
    select(editor, at(editor, 'one'));
    editor.openBlock('above');
    editor.commands.run('block.h2');
    undo(editor.view);
    undo(editor.view);
    expect(seen(editor)).toBe(LIST);
  });
});

describe('every order of decisions', () => {
  it('reject takes the block away and accept keeps it', () => {
    const { editor } = mount(LIST, true);
    select(editor, at(editor, 'one'));
    editor.openBlock('above');
    editor.commands.run('block.h2');
    editor.view.dispatch({ changes: { from: caretPos(editor), insert: 'Plan' } });
    const doc = editor.getDoc();
    expect(
      newestView(applyChanges(doc, rejectAll(doc)))
        .text.replace(/\s+/g, ' ')
        .trim(),
    ).toBe(LIST.replace(/\s+/g, ' ').trim());
    expect(newestView(applyChanges(doc, acceptAll(doc))).text).toContain('## Plan');
  });
});

describe('on a blank line', () => {
  it('opens nothing: the block is written on the line', () => {
    const { editor } = mount('One.\n\n\n\nTwo.\n', false);
    select(editor, 6);
    expect(editor.openBlock('below')).toBe(true);
    expect(editor.getDoc()).toBe('One.\n\n\n\nTwo.\n');
  });
});
