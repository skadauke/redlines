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
  wholeBlocks(editor.view.state).map((run) => editor.view.state.sliceDoc(run.from, run.to));

describe('the blocks a selection covers whole', () => {
  it('are the same answer, asked again of the same selection', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    expect(wholeBlocks(editor.view.state)).toBe(wholeBlocks(editor.view.state));
  });

  it('are every block between its ends, but the table, whose cells are drawn selected', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    expect(texts(editor)).toEqual([
      'A first paragraph.',
      // Blocks on lines that follow on each other are one run: one band, never one in another.
      '- one\n- two',
      '```\ncode\n```',
      'A last paragraph.',
    ]);
    const whole = editor.view.dom.querySelectorAll('.cm-line.rl-sel-whole');
    expect(Array.from(whole, (line) => line.textContent)).toContain('A first paragraph.');
  });

  it('leave out a block the selection covers in part, which keeps the text’s tint', () => {
    const editor = mount('A first', 'A last paragraph.', 2);
    expect(texts(editor)).toEqual(['- one\n- two', '```\ncode\n```']);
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

describe('the blocks of a selection over a struck block', () => {
  it('are runs that never lie in one another', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const doc = [
      '## Head',
      '',
      '- Item one',
      '- <!--del bcdf Item two-->',
      '- Item three',
      '',
      '<!--del cdfg A struck paragraph.-->',
      '',
      'Last.',
      '',
      '<!-- redlines',
      'version: 1',
      'marks:',
      '  bcdf: {by: ada, at: 2026-11-01T10:00Z}',
      '  cdfg: {by: ada, at: 2026-11-01T10:00Z}',
      '-->',
      '',
    ].join('\n');
    const editor = createEditor(parent, { doc, author: ada, tracking: true });
    mounted.push(editor);
    editor.view.dispatch({
      selection: EditorSelection.range(0, doc.indexOf('Last.') + 'Last.'.length),
    });
    const runs = wholeBlocks(editor.view.state);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]!.from, 'after the run before it, past the next line').toBeGreaterThan(
        runs[i - 1]!.to + 1,
      );
    }
  });
});
