// @vitest-environment happy-dom
// Blocks in a quote (#1904) are drawn as they are outside one: the quote's `> ` on each of their
// lines is the quote's, hidden as on its other lines, and the file is never changed by drawing.

import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { quoteStats } from './decorations.ts';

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

/** The classes of the line that holds `text`. */
function classesOf(editor: Editor, text: string): string[] {
  const line = [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].find((each) =>
    each.textContent?.includes(text),
  );
  return line ? [...line.classList] : [];
}

describe('a quote in a quote (#1904)', () => {
  const doc = [
    '> Outer.',
    '>',
    '> > Inner.',
    '> > More inner.',
    '> >',
    '> > > Deepest.',
    '>',
    '> Outer again.',
    '',
    'After.',
  ].join('\n');

  it('gives each line its depth, which draws a bar for each quote', () => {
    const editor = editorAt(doc);
    expect(classesOf(editor, 'Outer.')).not.toContain('rl-quote-2');
    expect(classesOf(editor, 'Inner.')).toContain('rl-quote-2');
    expect(classesOf(editor, 'More inner.')).toContain('rl-quote-2');
    expect(classesOf(editor, 'Deepest.')).toContain('rl-quote-3');
    expect(classesOf(editor, 'Deepest.')).not.toContain('rl-quote-2');
    expect(classesOf(editor, 'Outer again.')).not.toContain('rl-quote-2');
    expect(classesOf(editor, 'After.')).not.toContain('rl-quote');
    expect(editor.view.state.doc.toString(), 'drawing changes no byte').toBe(doc);
  });

  it('lets the bars of the quotes that go on run through the space above a block', () => {
    const editor = editorAt(doc);
    // The inner quote starts in the outer one: the outer bar goes on, the inner starts below.
    expect(classesOf(editor, 'Inner.')).toEqual(
      expect.arrayContaining(['rl-quote-on', 'rl-quote-on-1']),
    );
    expect(classesOf(editor, 'Deepest.')).toContain('rl-quote-on-2');
    // The quote's first line: no bar goes on from above it.
    expect(classesOf(editor, 'Outer.')).not.toContain('rl-quote-on');
  });

  it('lets the bar go on through the space below text, above code in the same quote', () => {
    const editor = editorAt(
      ['> Text.', '>', '> ```', '> code', '> ```', '', '```', 'out', '```'].join('\n'),
    );
    // The space above code is below the text's line, and the code is in the quote.
    expect(classesOf(editor, 'Text.')).toContain('rl-quote-down');
    // Its one quote goes on: no inner bar stops at the space, and no class says which.
    expect(classesOf(editor, 'Text.')).not.toContain('rl-quote-down-1');
    // Code outside the quote, under it: the quote's bar stops at its last line.
    const outside = editorAt(['> Text.', '>', '> More.', '', '```', 'out', '```'].join('\n'));
    expect(classesOf(outside, 'More.')).toEqual(
      expect.arrayContaining(['rl-quote', 'rl-space-block-below']),
    );
    expect(classesOf(outside, 'More.')).not.toContain('rl-quote-down');
  });

  it('keeps a quote in an alert at the alert’s own depth', () => {
    const editor = editorAt(
      ['> [!NOTE]', '> Noted.', '>', '> > Quoted in it.', '', 'After.'].join('\n'),
    );
    expect(classesOf(editor, 'Quoted in it.')).toContain('rl-quote');
    expect(classesOf(editor, 'Quoted in it.')).not.toContain('rl-quote-2');
  });
});

describe('an HTML block in a quote or a list item (#1904)', () => {
  const quoted = [
    '> In a quote:',
    '>',
    '> <p align="center">',
    '> Centered.',
    '> </p>',
    '>',
    '> After it.',
    '',
    'End.',
  ].join('\n');

  it('is drawn in its quote’s line, from its text without the quote’s marks', () => {
    const editor = editorAt(quoted);
    const block = editor.view.contentDOM.querySelector<HTMLElement>('.rl-html-block');
    expect(block, 'drawn').not.toBeNull();
    expect(block!.closest('.cm-line')?.classList.contains('rl-quote')).toBe(true);
    const p = block!.querySelector('.rl-html-body p');
    expect(p?.getAttribute('align')).toBe('center');
    expect(p?.textContent?.trim()).toBe('Centered.');
    expect(block!.textContent).not.toContain('>');
    // What follows is the quote's text, drawn as it is.
    expect(classesOf(editor, 'After it.')).toContain('rl-quote');
    expect(editor.view.state.doc.toString(), 'drawing changes no byte').toBe(quoted);
  });

  it('stands for the block’s own range: the arrow from its start selects it whole', () => {
    const from = quoted.indexOf('<p');
    const to = quoted.indexOf('</p>') + 4;
    const editor = editorAt(quoted, from);
    expect(
      runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key: 'ArrowRight' }), 'editor'),
    ).toBe(true);
    const main = editor.view.state.selection.main;
    expect([main.from, main.to]).toEqual([from, to]);
    expect(editor.view.contentDOM.querySelector('.rl-html-block-selected')).not.toBeNull();
    // Return on it opens the source, the quote's marks on its lines hidden as on the quote's
    // others, and the caret at the end of its first line.
    expect(
      runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor'),
    ).toBe(true);
    expect(editor.view.contentDOM.querySelector('.rl-html-block')).toBeNull();
    expect(drawn(editor, 'rl-html-source')).toEqual(['<p align="center">', 'Centered.', '</p>']);
    expect(editor.view.state.selection.main.head).toBe(quoted.indexOf('\n', from));
    expect(editor.view.state.doc.toString()).toBe(quoted);
  });

  it('is drawn in a quote in a quote, and in a list item', () => {
    const nested = editorAt(
      ['> > <p align="center">', '> > Deep.', '> > </p>', '', 'End.'].join('\n'),
    );
    const deep = nested.view.contentDOM.querySelector('.rl-html-block');
    expect(deep?.closest('.cm-line')?.classList.contains('rl-quote-2')).toBe(true);
    expect(deep?.textContent).not.toContain('>');
    const item = editorAt(
      ['- An item:', '', '  <p align="center">', '  In the item.', '  </p>', '', 'End.'].join('\n'),
    );
    const inItem = item.view.contentDOM.querySelector('.rl-html-block');
    expect(inItem?.querySelector('.rl-html-body p')?.textContent?.trim()).toBe('In the item.');
  });

  it('lets the picture and the quote after it be drawn as they are (the study’s document)', () => {
    const editor = editorAt(
      [
        '> HTML block:',
        '>',
        '> <p align="center">centered</p>',
        '>',
        '> picture:',
        '>',
        '> ![alt](picture.png)',
        '>',
        '> alert:',
        '>',
        '> > [!NOTE]',
        '> > noted',
        '',
        'End.',
      ].join('\n'),
    );
    expect(editor.view.contentDOM.querySelectorAll('.rl-html-block')).toHaveLength(1);
    expect(editor.view.contentDOM.querySelector('.rl-image')).not.toBeNull();
    // GitHub reads a quote in a quote that starts with `[!NOTE]`: its text, in a second bar.
    expect(classesOf(editor, '[!NOTE]')).toContain('rl-quote-2');
    expect(drawn(editor, 'rl-quote-2')).toEqual(['[!NOTE]', 'noted']);
  });
});

describe('a long quote (#1904)', () => {
  it('finds the quotes of its lines in one walk, not one look-up in the tree per line', () => {
    const group = (n: number) =>
      [`> Text ${n}.`, '>', `> - item ${n}`, '>', `> > Quoted ${n},`, '> > its second line.'].join(
        '\n',
      );
    const doc = `${Array.from({ length: 300 }, (_, n) => group(n)).join('\n>\n')}\n`;
    const editor = editorAt(doc);
    const { view } = editor;
    const before = quoteStats.lookups;
    const at = doc.lastIndexOf('line.');
    view.dispatch({ changes: { from: at, insert: 'x' }, userEvent: 'input.type' });
    // A line out of the window drawn may be looked up; the 1800 lines of the quote are not.
    expect(quoteStats.lookups - before).toBeLessThan(20);
    expect(drawn(editor, 'rl-quote-2').length).toBeGreaterThan(0);
  });
});
