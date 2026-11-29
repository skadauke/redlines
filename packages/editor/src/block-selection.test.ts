// @vitest-environment happy-dom
// A selection across blocks is drawn as whole blocks (#1368): which blocks it covers whole, and the
// lines that lose the browser's tint. Where they are drawn needs a layout: the journey
// `block-selection.spec.ts` looks at it.
import { EditorSelection } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { wholeBlocks } from './block-selection.ts';
import { createEditor, type Editor } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  'A first paragraph.',
  '',
  '- one',
  '- two',
  '',
  '| A | B |',
  '| - | - |',
  '| a | b |',
  '',
  '```',
  'code',
  '```',
  '',
  'A last paragraph.',
  '',
].join('\n');

function mount(from: string, to: string, fromOffset = 0, toEnd = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: DOC, author: ada, tracking: false });
  mounted.push(editor);
  const anchor = DOC.indexOf(from) + fromOffset;
  const head = DOC.indexOf(to) + (toEnd ? to.length : 0);
  editor.view.dispatch({ selection: EditorSelection.range(anchor, head) });
  return editor;
}

const texts = (editor: Editor) =>
  wholeBlocks(editor.view.state).map((block) =>
    editor.view.state.sliceDoc(block.text.from, block.text.to),
  );

describe('the blocks a selection covers whole', () => {
  it('are every block between its ends, but the table, whose cells are drawn selected', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    expect(texts(editor)).toEqual([
      'A first paragraph.',
      'one',
      'two',
      '```\ncode\n```',
      'A last paragraph.',
    ]);
    const whole = editor.view.dom.querySelectorAll('.cm-line.rl-sel-whole');
    expect(Array.from(whole, (line) => line.textContent)).toContain('A first paragraph.');
  });

  it('leave out a block the selection covers in part, which keeps the text’s tint', () => {
    const editor = mount('A first', 'A last paragraph.', 2);
    expect(texts(editor)).toEqual(['one', 'two', '```\ncode\n```']);
  });

  it('are none for a selection inside one block, or of one block alone', () => {
    expect(texts(mount('first', 'paragraph.'))).toEqual([]);
    expect(texts(mount('A first', 'A first paragraph.', 0, true))).toEqual([]);
  });

  it('are none in Raw, where the selection is the browser’s alone', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    editor.setViewMode('raw');
    expect(texts(editor)).toEqual([]);
  });
});
