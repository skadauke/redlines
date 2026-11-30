// @vitest-environment happy-dom
// A table cell is drawn as the table reads it (#1738): an escaped pipe in code is a pipe, and a link
// with brackets in its text or parentheses in its address is a link, as the card of a table
// reference shows them (`quarto-cell-text.ts`).

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const TABLE = '| a | b |\n| - | - |\n| `a\\|b` | [x [y]](u (v)) |\n';

function load(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' } });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  return editor;
}

/** What the cell at this row and column shows: its drawn text, with what is hidden left out. */
function shown(editor: Editor, el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('.rl-hide, [aria-hidden], img')) hidden.remove();
  return clone.textContent ?? '';
}
const cell = (editor: Editor, col: number) =>
  editor.view.dom.querySelectorAll('.rl-trow:not(.rl-th)')[0]!.querySelectorAll('.rl-tc')[col]!;

describe('a table cell', () => {
  it('draws an escaped pipe in code as a pipe', () => {
    const editor = load(TABLE);
    const code = cell(editor, 0).querySelector('.rl-code')!;
    expect(shown(editor, code)).toBe('a|b');
  });

  it('draws a link with brackets in its text and parentheses in its address as a link', () => {
    const editor = load(TABLE);
    const link = cell(editor, 1).querySelector('.rl-link')!;
    expect(link.textContent).toBe('x [y]');
    expect(shown(editor, cell(editor, 1))).toBe('x [y]');
  });

  it('shows the source while the caret is in the cell', () => {
    const editor = load(TABLE);
    editor.view.dispatch({ selection: { anchor: TABLE.indexOf('u (v)') } });
    expect(editor.view.dom.querySelectorAll('.rl-syntax').length).toBeGreaterThan(0);
    expect(cell(editor, 1).textContent).toContain('](u (v))');
  });

  it('leaves a paragraph as it was: the backslash stays, and so does the raw link', () => {
    const editor = load('[x [y]](u (v)) and `a\\|b`\n');
    const text = editor.view.dom.querySelector('.cm-line')!.textContent ?? '';
    expect(text).toContain('[x [y]](u (v))');
    expect(text).toContain('a\\|b');
  });

  it('leaves a bracketed phrase with no address, and an image, as they are', () => {
    const editor = load('| a | b |\n| - | - |\n| [sic] | ![alt [x]](p.png) |\n');
    expect(editor.view.dom.querySelectorAll('.rl-link')).toHaveLength(0);
    expect(cell(editor, 0).textContent).toContain('[sic]');
  });
});
