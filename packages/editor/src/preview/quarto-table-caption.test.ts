// @vitest-environment happy-dom
// A table's caption in a pandoc file is drawn as a caption, with its label and its attributes as a
// chip, and not as source (#1212).

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  'See @tbl-owners.',
  '',
  '| Milestone | Owner |',
  '|-----------|-------|',
  '| Review    | Ada   |',
  '',
  ': Who owns what {#tbl-owners}',
  '',
  ': Not a caption, no table beside it',
  '',
  'Last.',
  '',
].join('\n');

function editorOf(doc: string, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: 0 } });
  open.push(editor);
  return editor;
}

const text = (editor: Editor) => editor.view.contentDOM.textContent ?? '';

describe('the marks in a table’s caption (#1626)', () => {
  const MARKED = [
    'Intro.',
    '',
    '| Milestone | Owner |',
    '|-----------|-------|',
    '| Review    | Ada   |',
    '',
    ': Owners *now*, **bold**, `code`, $y^2$ and a [link](https://example.com) {#tbl-owners}',
    '',
    'End.',
    '',
  ].join('\n');
  const math = () =>
    Promise.resolve({ renderToString: (tex: string) => `<span class="katex">${tex}</span>` });

  function marked(): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: MARKED,
      author,
      dialect: 'pandoc',
      math,
    });
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: MARKED.length } });
    open.push(editor);
    return editor;
  }

  it('are drawn as a paragraph draws them, not shown as marks', async () => {
    const editor = marked();
    await vi.waitFor(() => expect(editor.view.contentDOM.querySelector('.rl-math')).not.toBeNull());
    const caption = editor.view.contentDOM.querySelector('.rl-table-caption');
    expect(caption?.querySelector('.rl-em')?.textContent).toBe('now');
    expect(caption?.querySelector('.rl-strong')?.textContent).toBe('bold');
    expect(caption?.querySelector('.rl-code')?.textContent).toBe('code');
    expect(caption?.querySelector('.rl-link')?.textContent).toBe('link');
    expect(caption?.textContent).toBe(
      'Table 1: Owners now, bold, code, y^2 and a link #tbl-owners',
    );
    expect(caption?.textContent).not.toMatch(/[*`[\]]|https/);
  });

  it('show their marks only where the caret is in the element', () => {
    const editor = marked();
    editor.view.dispatch({ selection: { anchor: MARKED.indexOf('now') + 1 } });
    const text = editor.view.contentDOM.querySelector('.rl-table-caption')?.textContent ?? '';
    expect(text).toContain('*now*');
    expect(text).not.toContain('**bold**');
  });
});

describe('a table caption', () => {
  it('is drawn as a caption, with its label and a chip, in each look', () => {
    const editor = editorOf(DOC);
    for (const mode of ['redlines', 'simple', 'clean'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
      const caption = editor.view.contentDOM.querySelector('.rl-table-caption');
      expect(caption, mode).not.toBeNull();
      expect(caption?.querySelector('.rl-table-caption-label')?.textContent).toBe('Table 1: ');
      expect(caption?.querySelector('.rl-attr-chip')?.textContent).toBe('#tbl-owners');
      expect(caption?.textContent).not.toContain('{#tbl-owners}');
      expect(caption?.textContent).not.toMatch(/^:/);
    }
    // A colon line with no table beside it is text.
    expect(text(editor)).toContain(': Not a caption');
  });

  it('shows its source while the caret is on it', () => {
    const editor = editorOf(DOC);
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('Who owns') + 2 } });
    expect(editor.view.contentDOM.querySelector('.rl-table-caption')?.textContent).toBe(
      ': Who owns what {#tbl-owners}',
    );
  });

  it('opens only its attributes, as source, so that its words keep the caption’s size (#1582)', () => {
    const editor = editorOf(DOC);
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('{#tbl-owners}') + 3 } });
    const caption = editor.view.contentDOM.querySelector('.rl-table-caption');
    expect(caption?.textContent).toBe(': Who owns what {#tbl-owners}');
    expect(caption?.querySelector('.rl-attr-source')?.textContent).toBe('{#tbl-owners}');
  });

  it('is text in a Markdown file', () => {
    const editor = editorOf(DOC, 'gfm');
    expect(editor.view.contentDOM.querySelector('.rl-table-caption')).toBeNull();
  });
});
