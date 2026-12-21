// @vitest-environment happy-dom
// A code block and a quote in a list item (#1551) stand where the item's text starts, as a Quarto
// callout does (#1538), not at the column's edge: their lines get the item's text column (`--rl-box`)
// and the class that moves the box there. An alert in an item is a plain quote, as GitHub draws it.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { baseThemeSpec, textPx } from './theme.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const s = textPx;
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorAt(doc: string): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // The caret is in the last line, away from the blocks, so that their syntax is hidden.
  editor.view.dispatch({ selection: { anchor: doc.length } });
  open.push(editor);
  return editor;
}

/** The `--rl-box` of each line of `selector` that has the class of a box in an item, by the line's
 * number (1-based); a line that is not boxed is not in it. */
function boxes(editor: Editor, selector: string): Map<number, string> {
  const found = new Map<number, string>();
  const { view } = editor;
  for (const line of view.contentDOM.querySelectorAll<HTMLElement>(selector)) {
    if (!line.classList.contains('rl-box-in-item')) continue;
    found.set(
      view.state.doc.lineAt(view.posAtDOM(line)).number,
      line.style.getPropertyValue('--rl-box'),
    );
  }
  return found;
}

const CODE = [
  '- Item:', // 1
  '',
  '  ```js', // 3
  '  const a = 1;', // 4
  '    indented();', // 5
  '  ```', // 6
  '',
  '1. Numbered:', // 8
  '',
  '   ```', // 10
  '   npm install', // 11
  '   ```', // 12
  '',
  '   - Nested:', // 14
  '',
  '     ```sh', // 16
  '     echo nested', // 17
  '     ```', // 18
  '',
  'After.', // 20
  '',
  '```js', // 22
  'const outside = 1;', // 23
  '```', // 24
  '',
].join('\n');

describe('a code block in a list item (#1551)', () => {
  it("starts its box where the item's text does, a bullet's, a number's and a nested one's", () => {
    const found = boxes(editorAt(CODE), '.cm-line.rl-codeblock');
    expect([...found]).toEqual([
      // A bullet's text starts three columns in, and a number's.
      [3, '3'],
      [4, '3'],
      [5, '3'],
      [6, '3'],
      [10, '3'],
      [11, '3'],
      [12, '3'],
      // A nested item's, three more.
      [16, '6'],
      [17, '6'],
      [18, '6'],
    ]);
  });

  it('leaves code outside a list at the column’s edge', () => {
    const { contentDOM } = editorAt(CODE).view;
    const lines = [...contentDOM.querySelectorAll('.cm-line.rl-codeblock')];
    expect(lines).toHaveLength(13);
    expect(lines.filter((line) => !line.classList.contains('rl-box-in-item'))).toHaveLength(3);
  });

  it("keeps the code's own lines unhung, whatever the item's text does", () => {
    const { contentDOM } = editorAt(CODE).view;
    for (const line of contentDOM.querySelectorAll('.cm-line.rl-codeblock')) {
      expect(line.classList.contains('rl-hang')).toBe(false);
    }
  });

  it('starts at the text of a task, after its box', () => {
    const doc = '- [ ] A task:\n\n  ```\n  code\n  ```\n\nAfter.\n';
    // A task's box is wider than a bullet, and its text starts after it.
    expect([...boxes(editorAt(doc), '.cm-line.rl-codeblock')]).toEqual([
      [3, '6'],
      [4, '6'],
      [5, '6'],
    ]);
  });

  it('is the same for code that is indented four columns past the item’s text', () => {
    const doc = '- Item:\n\n      indented code\n      more of it\n\nAfter.\n';
    expect([...boxes(editorAt(doc), '.cm-line.rl-codeblock')]).toEqual([
      [3, '3'],
      [4, '3'],
    ]);
  });

  it('is left alone in an item that is in a quote, which the quote draws its own way', () => {
    const doc = '> - Item:\n>\n>   ```\n>   code\n>   ```\n\nAfter.\n';
    expect([...boxes(editorAt(doc), '.cm-line.rl-codeblock')]).toEqual([]);
  });

  it('draws what the theme says: the box at the item’s text, and the item’s indent left out', () => {
    // The item's columns of whitespace are drawn before the code, outside the box's padding: the
    // first line starts that far to the left, and a wrapped one at the padding.
    expect(baseThemeSpec['.rl-codeblock.rl-box-in-item']).toMatchObject({
      textIndent: 'calc(var(--rl-box) * -0.6em)',
    });
    // The box and its padding are the callout's, which code has the same of.
    expect(baseThemeSpec['.rl-box-in-item']).toMatchObject({ paddingLeft: s(16) });
    expect(baseThemeSpec['.rl-codeblock, .rl-frontmatter']).toMatchObject({
      padding: `0 ${s(16)}`,
    });
  });
});

describe('a quote in a list item (#1551)', () => {
  const QUOTE = [
    '- Item:', // 1
    '',
    '  > A quote', // 3
    '  > in an item.', // 4
    '',
    '- > A quote that starts the item.', // 6
    '',
    '> A quote at the top.', // 8
    '',
    'After.',
    '',
  ].join('\n');

  it("starts its bar where the item's text does", () => {
    expect([...boxes(editorAt(QUOTE), '.cm-line.rl-quote')]).toEqual([
      [3, '3'],
      [4, '3'],
    ]);
  });

  it('keeps each line hung at the item’s text, where its words wrap', () => {
    const { contentDOM } = editorAt(QUOTE).view;
    const lines = [...contentDOM.querySelectorAll('.cm-line.rl-quote.rl-box-in-item')];
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.classList.contains('rl-hang')).toBe(true);
  });

  it('is the same for an alert, which GitHub draws as a plain quote there', () => {
    const doc = '- Item:\n\n  > [!NOTE]\n  > Inside an item.\n\nAfter.\n';
    const editor = editorAt(doc);
    expect([...boxes(editor, '.cm-line.rl-quote')]).toEqual([
      [3, '3'],
      [4, '3'],
    ]);
    // No box with an icon and a title: the type stays text.
    expect(editor.view.contentDOM.querySelector('.rl-callout')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.rl-callout-head')).toBeNull();
    expect(editor.view.contentDOM.textContent).toContain('[!NOTE]');
  });

  it('is drawn with its bar at the box and its padding, as a quote is outside a list', () => {
    // The quote's own padding, not the callout box's, and a hanging line's a little more. The
    // quote's padding is `--rl-quote-in`, deeper in a quote in a quote (#1904).
    expect(baseThemeSpec['.rl-quote']).toMatchObject({ '--rl-quote-in': s(18) });
    expect(baseThemeSpec['.rl-quote.rl-box-in-item']).toMatchObject({
      paddingLeft: 'var(--rl-quote-in)',
    });
    expect(baseThemeSpec['.rl-quote.rl-box-in-item.rl-hang']).toMatchObject({
      paddingLeft: `calc(var(--rl-quote-in) + (var(--rl-hang) - var(--rl-box)) * 0.6em)`,
    });
  });
});
