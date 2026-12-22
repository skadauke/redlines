// @vitest-environment happy-dom
// A ledger whose YAML holds an alias inside the value it names can't be read (format §5.1, #2224):
// opening such a file, reloading to it and typing in it threw a stack overflow before; now the file
// opens, and a tracked edit is refused with the damaged ledger's words, writing nothing over it.
import { afterEach, describe, expect, it } from 'vitest';
import { UNREADABLE_LEDGER } from '@redlines/format';
import { createEditor, type Editor } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const FILES = [
  'One.\n\n<!-- redlines\nversion: 1\nmarks:\n  bcdf: &x {by: ada, self: *x}\n-->\n',
  'One.\n\n<!-- redlines\nversion: 1\nwobble: &x [*x]\n-->\n',
];

function mount(doc: string, notices: string[]): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    onNotice: (message) => notices.push(message),
  });
  mounted.push(editor);
  return editor;
}

describe('a ledger that holds itself (#2224)', () => {
  it.each(FILES)(
    'opens, and a tracked edit is refused with the damaged ledger’s words: %j',
    (doc) => {
      const notices: string[] = [];
      const editor = mount(doc, notices);
      editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
      expect(editor.view.state.doc.toString()).toBe(doc);
      expect(notices).toContain(UNREADABLE_LEDGER);
    },
  );

  it.each(FILES)('is reloaded to without a throw, and keeps its ledger: %j', (doc) => {
    const notices: string[] = [];
    const editor = mount('One.\n', notices);
    editor.reloadDoc(doc);
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    expect(editor.view.state.doc.toString()).toBe(doc);
  });
});
