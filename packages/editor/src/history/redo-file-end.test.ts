// @vitest-environment happy-dom
// Undo and Redo of ⌘↩ and Return give back each step's file byte for byte (#2572). Redo of the
// second ⌘↩ at the end of a file without a final line break put the caret past the ledger the
// step wrote, not in the empty paragraph it opened: that paragraph, which the file doesn't hold
// while it is open, was written into the file, two line breaks more.
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { redoSayingWhy, undoSayingWhy } from './guard.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editor(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const made = parsed(
    createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' }, tracking }),
  );
  open.push(made);
  return made;
}

function press(ed: Editor, mod: boolean): void {
  const mac = /Mac/.test(navigator.platform);
  runScopeHandlers(
    ed.view,
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: mod && mac, ctrlKey: mod && !mac }),
    'editor',
  );
  parsed(ed);
}

// The caret at the end of the text the name says.
const DOCS: [string, string, string][] = [
  ['the end of a file without a final line break', 'Before.\n\nOne two', 'One two'],
  ['the end of a file with one', 'Before.\n\nOne two\n', 'One two'],
  ['a paragraph with one after it', 'One two\n\nAfter.\n', 'One two'],
  ['a list item, the last', '- Zero\n- One two', 'One two'],
  ['a list item with one after it', '- Zero\n- One two\n- Next\n', 'One two'],
  ['a quote', '> Zero\n>\n> One two', 'One two'],
];

describe('Undo and Redo of ⌘↩ and Return give back each step’s file (#2572)', () => {
  for (const [name, doc, at] of DOCS)
    for (const eol of ['\n', '\r\n'])
      for (const tracking of [true, false])
        for (const [keys, mods] of [
          ['⌘↩ ⌘↩', [true, true]],
          ['↩ ↩', [false, false]],
          ['↩ ⌘↩', [false, true]],
        ] as const)
          it(`${keys} at ${name}, ${eol === '\n' ? 'LF' : 'CRLF'}, Track Changes ${tracking ? 'on' : 'off'}`, () => {
            const text = doc.replaceAll('\n', eol);
            const ed = editor(text, tracking);
            const view = ed.view.state.doc.toString();
            ed.view.dispatch({ selection: { anchor: view.indexOf(at) + at.length } });
            const files = [ed.getDoc()];
            for (const mod of mods) {
              press(ed, mod);
              files.push(ed.getDoc());
            }
            for (let i = files.length - 2; i >= 0; i--) {
              expect(() => undoSayingWhy(ed.view)).not.toThrow();
              parsed(ed);
              expect(ed.getDoc()).toBe(files[i]);
            }
            for (let i = 1; i < files.length; i++) {
              expect(() => redoSayingWhy(ed.view)).not.toThrow();
              parsed(ed);
              expect(ed.getDoc()).toBe(files[i]);
            }
          });
});
