// @vitest-environment happy-dom
// A list type changes for the caret's whole level (#2339), and where the caret's item alone can't
// change but the level can, the command is offered, not grayed (#2370).
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: doc.replace('‸', ''), author, tracking });
  const remove = createFormatting(editor, { author, notice: () => {} });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: doc.indexOf('‸') } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

const ROWS: [doc: string, command: string, off: string][] = [
  ['1. a\n   1. b‸\n   2. c\n2. d\n', 'block.ul', '1. a\n   - b\n   - c\n2. d\n'],
  ['- a‸\n  - b\n- d\n', 'block.ol', '1. a\n   - b\n1. d\n'],
];

describe('a list type for the whole level, offered where only the level can change (#2370)', () => {
  for (const tracking of [false, true]) {
    for (const [doc, command, off] of ROWS) {
      it(`${command} in ${JSON.stringify(doc)}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const editor = mount(doc, tracking);
        expect(editor.getUiState().disabledReasons[command]).toBeUndefined();
        expect(editor.commands.run(command)).toBe(true);
        if (!tracking) expect(editor.getDoc()).toBe(off);
        else expect(editor.getDoc()).toContain('<!--fmt');
      });
    }
  }
});
