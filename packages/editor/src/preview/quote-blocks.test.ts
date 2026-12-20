// @vitest-environment happy-dom
// Blocks in a quote (#1904) are drawn as they are outside one: the quote's `> ` on each of their
// lines is the quote's, hidden as on its other lines, and the file is never changed by drawing.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorAt(doc: string, caret = doc.length): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: caret } });
  open.push(editor);
  return editor;
}

/** The drawn text of each line with `className`, in order. */
function drawn(editor: Editor, className: string): string[] {
  return [...editor.view.contentDOM.querySelectorAll<HTMLElement>(`.cm-line.${className}`)].map(
    (line) =>
      [...line.childNodes]
        .filter((node) => !(node instanceof HTMLElement && node.classList.contains('rl-syntax')))
        // A hidden range is drawn as an empty element that isn't editable.
        .map((node) =>
          node instanceof HTMLElement && node.getAttribute('contenteditable') === 'false'
            ? ''
            : node.textContent,
        )
        .join(''),
  );
}

describe('code in a quote (#1904)', () => {
  const doc = [
    '> In a quote:',
    '>',
    '> ```js',
    '> const quoted = 1;',
    '>   indented();',
    '> ```',
    '>',
    '> > ```',
    '> > deeper',
    '> > ```',
    '',
    'After.',
  ].join('\n');

  it('draws the code with no `>` in it, at any depth, and its own indentation kept', () => {
    const editor = editorAt(doc);
    expect(drawn(editor, 'rl-codeblock')).toEqual([
      '',
      'const quoted = 1;',
      '  indented();',
      '',
      '',
      'deeper',
      '',
    ]);
    // The lines are the quote's too, so that its bar goes on beside the code.
    for (const line of editor.view.contentDOM.querySelectorAll('.cm-line.rl-codeblock')) {
      expect(line.classList.contains('rl-quote')).toBe(true);
    }
    expect(editor.view.state.doc.toString(), 'drawing changes no byte').toBe(doc);
  });

  it('shows the marker the caret is at, as on the quote’s other lines', () => {
    const at = doc.indexOf('> const quoted') + 1;
    const editor = editorAt(doc, at);
    const line = [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].find(
      (each) => each.textContent?.includes('const quoted'),
    )!;
    expect(line.querySelector('.rl-syntax')?.textContent).toBe('>');
    // The other lines of the code keep theirs hidden.
    expect(drawn(editor, 'rl-codeblock')).toContain('  indented();');
  });

  it('draws indented code in a quote with no `>` in it too', () => {
    const editor = editorAt(
      ['> Text.', '>', '>     indented code', '>     more', '', 'After.'].join('\n'),
    );
    expect(drawn(editor, 'rl-codeblock')).toEqual(['    indented code', '    more']);
  });
});
