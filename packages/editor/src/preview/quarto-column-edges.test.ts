// @vitest-environment happy-dom
// While the caret is in a set of Quarto columns, which opens it to its source, each column's edges
// are outlined faintly, with its width at the top (#1583): "30%", the share it gets in the drawing,
// where the document gives it or where it takes what the others leave.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { columnEdgesOf } from './quarto-column-edges.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const THREE = [
  'Before.',
  '',
  '::: {.columns}',
  '::: {.column width="30%"}',
  'First.',
  ':::',
  '::: {.column width="30%"}',
  'Second.',
  '',
  '- one',
  ':::',
  '::: {.column}',
  'Third.',
  ':::',
  ':::',
  '',
  'After.',
  '',
].join('\n');

function editorOf(doc: string, caret: string, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: doc.indexOf(caret) } });
  open.push(editor);
  return editor;
}

describe('the edges of columns, while the caret is in them', () => {
  it('are each column’s lines, from its fence to its last line, with its width', () => {
    const editor = editorOf(THREE, 'Second.');
    expect(columnEdgesOf(editor.view.state)).toEqual([
      { first: 4, last: 5, label: '30%' },
      { first: 7, last: 10, label: '30%' },
      // The third takes what the others leave: 40%.
      { first: 12, last: 13, label: '40%' },
    ]);
  });

  it('are drawn by a layer under the text, which the editor has (the outlines are measured in WebKit)', () => {
    const editor = editorOf(THREE, 'Second.');
    expect(editor.view.dom.querySelector('.cm-layer.rl-column-edges')).not.toBeNull();
  });

  it('give each column’s fence room above it while the set is open, and nothing when drawn', () => {
    const open = editorOf(THREE, 'Second.');
    expect(open.view.contentDOM.querySelectorAll('.rl-column-start')).toHaveLength(3);
    const drawn = editorOf(THREE, 'After.');
    expect(drawn.view.contentDOM.querySelector('.rl-column-start')).toBeNull();
    // Only the fences' lines: the file is as it was.
    expect(open.getDoc()).toBe(THREE);
  });

  it('are none while the caret is outside the set, which is drawn', () => {
    const editor = editorOf(THREE, 'After.');
    expect(columnEdgesOf(editor.view.state)).toEqual([]);
    expect(editor.view.contentDOM.querySelector('.rl-columns')).not.toBeNull();
  });

  it('share what is left among the columns that give no width, and round a fraction', () => {
    const doc = [
      '::: {.columns}',
      '::: {.column width="20%"}',
      'A',
      ':::',
      '::: {.column}',
      'B',
      ':::',
      '::: {.column}',
      'C',
      ':::',
      ':::',
      '',
      '::: {.columns}',
      '::: {.column width="33.333%"}',
      'D',
      ':::',
      '::: {.column width="66.667%"}',
      'E',
      ':::',
      ':::',
      '',
    ].join('\n');
    const first = editorOf(doc, 'B');
    expect(columnEdgesOf(first.view.state).map((edge) => edge.label)).toEqual([
      '20%',
      '40%',
      '40%',
    ]);
    const second = editorOf(doc, 'E');
    expect(columnEdgesOf(second.view.state).map((edge) => edge.label)).toEqual(['33.3%', '66.7%']);
  });

  it('are those of the set that holds the caret, and an empty column is its fence line', () => {
    const doc = [
      '::: {.columns}',
      '::: {.column width="50%"}',
      ':::',
      '::: {.column width="50%"}',
      'Right.',
      ':::',
      ':::',
      '',
      '::: {.columns}',
      '::: {.column}',
      'Other.',
      ':::',
      ':::',
      '',
    ].join('\n');
    const editor = editorOf(doc, 'Right.');
    expect(columnEdgesOf(editor.view.state)).toEqual([
      { first: 2, last: 2, label: '50%' },
      { first: 4, last: 5, label: '50%' },
    ]);
  });

  it('are none for a set that cannot be drawn as columns, and in a Markdown file', () => {
    const text = THREE.replace(
      ':::\n::: {.column width="30%"}\nSecond.',
      ':::\nStray text.\n::: {.column width="30%"}\nSecond.',
    );
    expect(columnEdgesOf(editorOf(text, 'Second.').view.state)).toEqual([]);
    expect(columnEdgesOf(editorOf(THREE, 'Second.', 'gfm').view.state)).toEqual([]);
  });
});
