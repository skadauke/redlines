// @vitest-environment happy-dom
// Quarto's callouts in the preview (decision 2 of docs/research/quarto.md): a div with a class
// `callout-TYPE` wears the alert's box in a pandoc file, and is plain text in a Markdown file.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';
import { allDivsOf, calloutsOf, divsOf } from './divs.ts';
import { quartoCalloutDecorations } from './quarto-callout.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  '# Title',
  '',
  '::: {.callout-warning title="Careful" collapse="true"}',
  'The body.',
  '',
  'Another paragraph.',
  ':::',
  '',
  'After.',
  '',
].join('\n');

function editorAt(doc: string, cursor: number, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: cursor } });
  open.push(editor);
  return editor;
}

function classes(editor: Editor): Map<number, string[]> {
  const lines = new Map<number, string[]>();
  const { state } = editor.view;
  quartoCalloutDecorations(state).between(0, state.doc.length, (from, _to, value) => {
    const spec = value.spec as { class?: string };
    if (spec.class) lines.set(from, [...(lines.get(from) ?? []), ...spec.class.split(' ')]);
  });
  return lines;
}

describe('the divs of a document', () => {
  it('reads fences, nesting, attributes and the title of a callout', () => {
    const editor = editorAt(DOC, DOC.length);
    const doc = editor.view.state.doc;
    const divs = divsOf(doc);
    expect(divs).toHaveLength(1);
    expect(divs[0]).toMatchObject({ open: 3, close: 7, depth: 0 });
    const [callout] = calloutsOf(doc, divs);
    expect(callout).toMatchObject({ type: 'warning', title: 'Careful', collapse: true });
  });

  it('takes the first heading as the title, and ignores fences in code and front matter', () => {
    const text = [
      '---',
      'title: x',
      '---',
      '',
      '```',
      '::: {.callout-note}',
      '```',
      '',
      '::: {.callout-tip}',
      '## From the heading',
      'Body',
      ':::',
    ].join('\n');
    const editor = editorAt(text, 0);
    const found = calloutsOf(editor.view.state.doc, divsOf(editor.view.state.doc));
    expect(found.map((c) => [c.type, c.title])).toEqual([['tip', 'From the heading']]);
  });

  it('reads divs when the front matter is never closed, and skips an indented code fence', () => {
    const open = editorAt('---\ntitle: x\n\n::: {.callout-note}\nBody\n:::\n', 0);
    expect(calloutsOf(open.view.state.doc, divsOf(open.view.state.doc))).toHaveLength(1);
    const listed = editorAt('- item\n\n    ```\n    ::: {.callout-note}\n    ```\n', 0);
    expect(divsOf(listed.view.state.doc)).toHaveLength(0);
  });

  it('closes the innermost div and counts depth', () => {
    const text = '::: {.callout-note}\n::: {.columns}\nx\n:::\ny\n:::\n';
    const editor = editorAt(text, 0);
    const divs = divsOf(editor.view.state.doc);
    expect(divs.map((d) => [d.open, d.close, d.depth])).toEqual([
      [1, 6, 0],
      [2, 4, 1],
    ]);
  });
});

describe('a callout in the preview', () => {
  it('draws the box on the alert classes, folded as written, until the caret comes', () => {
    const editor = editorAt(DOC, 0);
    const lines = classes(editor);
    const fence = editor.view.state.doc.line(3).from;
    expect(lines.get(fence)).toEqual(
      expect.arrayContaining([
        'rl-callout',
        'rl-callout-warning',
        'rl-callout-first',
        'rl-callout-last',
      ]),
    );
    // Folded: the body's lines have no box of their own.
    expect(lines.has(editor.view.state.doc.line(4).from)).toBe(false);
    const inside = editor.view.state.doc.line(4).from + 2;
    editor.view.dispatch({ selection: { anchor: inside } });
    const open = classes(editor);
    expect(open.get(editor.view.state.doc.line(4).from)).toContain('rl-callout');
    expect(open.get(editor.view.state.doc.line(6).from)).toContain('rl-callout-last');
  });

  it('forgets a fold when its fence is gone', () => {
    const editor = editorAt(DOC, 0);
    const fence = editor.view.state.doc.line(3);
    const press = editor.view.contentDOM.querySelector<HTMLElement>('.rl-callout-fold');
    expect(press).not.toBeNull();
    press?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    // Open now. The whole div goes, and another callout is typed at the same place.
    const end = editor.view.state.doc.line(7).to + 1;
    editor.view.dispatch({ changes: { from: fence.from, to: end, insert: 'plain\n' } });
    editor.view.dispatch({
      changes: { from: fence.from, insert: '::: {.callout-tip collapse="true"}\nx\n:::\n' },
    });
    editor.view.dispatch({ selection: { anchor: 0 } });
    const lines = classes(editor);
    // The new callout is folded as it was written: its body line has no box.
    expect(lines.has(editor.view.state.doc.line(4).from)).toBe(false);
  });

  it('shows the fence as source while the caret is on it', () => {
    const editor = editorAt(DOC, 0);
    const line = editor.view.state.doc.line(3);
    editor.view.dispatch({ selection: { anchor: line.from + 4 } });
    let replacedFence = false;
    quartoCalloutDecorations(editor.view.state).between(line.from, line.to, (from, to) => {
      if (from === line.from && to === line.to) replacedFence = true;
    });
    expect(replacedFence).toBe(false);
  });

  it('draws nothing in a Markdown file', () => {
    const editor = editorAt(DOC, 0, 'gfm');
    expect(classes(editor).size).toBe(0);
  });

  it('draws nothing for a div that is not a callout, or one never closed', () => {
    const editor = editorAt('::: {.columns}\nx\n:::\n\n::: {.callout-note}\nunclosed\n', 0);
    expect(classes(editor).size).toBe(0);
  });
});

describe('a callout in a list item (#1538)', () => {
  const ITEM = [
    '- A list item that holds a callout:',
    '',
    '  ::: {.callout-important}',
    '  ## Inside an item',
    '',
    '  The callout belongs to the item above it.',
    '  :::',
    '',
    '1. A numbered item:',
    '',
    '   ::: {.callout-tip}',
    '   ## In a numbered item',
    '',
    '   Its body.',
    '   :::',
    '',
    'After.',
    '',
  ].join('\n');

  it("takes the heading as the title, indented with the fence, and not code's", () => {
    const editor = editorAt(ITEM, ITEM.length);
    const { doc } = editor.view.state;
    expect(calloutsOf(doc, divsOf(doc)).map((c) => [c.type, c.title])).toEqual([
      ['important', 'Inside an item'],
      ['tip', 'In a numbered item'],
    ]);
    // Four columns past the fence is code, which titles nothing.
    const code = editorAt('::: {.callout-note}\n    ## Code\n:::\n', 0);
    const [note] = calloutsOf(code.view.state.doc, divsOf(code.view.state.doc));
    expect(note?.title).toBe('');
  });

  it('draws the title in the header row, after the indent, and hides the heading', () => {
    const editor = editorAt(ITEM, ITEM.length);
    const heads = [...editor.view.contentDOM.querySelectorAll('.rl-quarto-head')];
    expect(heads.map((head) => head.querySelector('.rl-callout-name')?.textContent)).toEqual([
      'Inside an item',
      'In a numbered item',
    ]);
    expect(editor.view.contentDOM.querySelector('.rl-h2')).toBeNull();
    // No type menu yet: a format change reads only a fence at the line's start.
    expect(editor.view.contentDOM.querySelector('.rl-callout-menu')).toBeNull();
    // The fence's indent is left to the list, which draws it as the item's.
    const { state } = editor.view;
    const fence = state.doc.line(3);
    const replaced: [number, number][] = [];
    quartoCalloutDecorations(state).between(fence.from, fence.to, (from, to, value) => {
      if ((value.spec as { widget?: unknown }).widget) replaced.push([from, to]);
    });
    expect(replaced).toEqual([[fence.from + 2, fence.to]]);
  });

  it("starts the box where the item's text does", () => {
    const editor = editorAt(ITEM, ITEM.length);
    const boxed = [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-callout')];
    expect(boxed.length).toBeGreaterThan(0);
    for (const line of boxed) {
      expect(line.classList.contains('rl-box-in-item')).toBe(true);
      // A bullet's text and a number's start three columns in.
      expect(line.style.getPropertyValue('--rl-box')).toBe('3');
    }
    // A callout outside a list is not in one.
    const outside = editorAt(DOC, DOC.length);
    expect(outside.view.contentDOM.querySelector('.rl-box-in-item')).toBeNull();
  });
});

describe('a callout in a nested list item (#1550)', () => {
  const NESTED = [
    '- An item',
    '  - A nested item that holds a callout:', // 2
    '',
    '    ::: {.callout-note}', // 4
    '    ## Nested',
    '',
    '    Its body.',
    '    :::', // 8
    '',
    '  - A second nested item:', // 10
    '',
    '    1. A deeper one', // 12
    '',
    '       ::: {.callout-warning title="Deep"}', // 14
    '       Its body.',
    '       :::', // 16
    '',
    'After.',
    '',
  ].join('\n');

  it('reads a fence that is indented four columns or more, as far as its item’s text', () => {
    const editor = editorAt(NESTED, NESTED.length);
    const { doc } = editor.view.state;
    expect(divsOf(doc).map((div) => [div.open, div.close, div.depth])).toEqual([
      [4, 8, 0],
      [14, 16, 0],
    ]);
    expect(calloutsOf(doc, divsOf(doc)).map((c) => [c.type, c.title])).toEqual([
      ['note', 'Nested'],
      ['warning', 'Deep'],
    ]);
  });

  it('draws each as a callout, titled in its header row, and hides the heading', () => {
    const editor = editorAt(NESTED, NESTED.length);
    const heads = [...editor.view.contentDOM.querySelectorAll('.rl-quarto-head')];
    expect(heads.map((head) => head.querySelector('.rl-callout-name')?.textContent)).toEqual([
      'Nested',
      'Deep',
    ]);
    expect(editor.view.contentDOM.querySelector('.rl-h2')).toBeNull();
    // The fences and the heading are no text of the page: nothing of their source is drawn.
    expect(editor.view.contentDOM.textContent).not.toContain(':::');
    expect(editor.view.contentDOM.textContent).not.toContain('## Nested');
  });

  it('starts each box where its item’s text does, as deep as the item is', () => {
    const editor = editorAt(NESTED, NESTED.length);
    const { view } = editor;
    const boxes = new Map<number, string>();
    for (const line of view.contentDOM.querySelectorAll<HTMLElement>('.cm-line.rl-callout')) {
      boxes.set(
        view.state.doc.lineAt(view.posAtDOM(line)).number,
        line.style.getPropertyValue('--rl-box'),
      );
    }
    // A nested bullet's text starts six columns in, and the text of an item inside it, nine. (A
    // line the box hides, the heading and the closing fence, is part of the line before it.)
    const at = (from: number, to: number) => [
      ...new Set([...boxes].filter(([n]) => n >= from && n <= to).map(([, box]) => box)),
    ];
    expect(boxes.size).toBeGreaterThan(3);
    expect(at(4, 8)).toEqual(['6']);
    expect(at(14, 16)).toEqual(['9']);
    expect(at(1, 3)).toEqual([]);
  });

  it('reads no fence four columns past its item’s text, which is code, nor one past a list', () => {
    for (const doc of [
      '- An item\n\n      ::: {.callout-note}\n      Code.\n      :::\n',
      '- An item\n  - A nested one\n\n        ::: {.callout-note}\n        Code.\n        :::\n',
      '- An item\n\nA paragraph\n\n    ::: {.callout-note}\n    Code.\n    :::\n',
      '1. An item\n\n       ::: {.callout-note}\n       Code.\n       :::\n',
    ]) {
      const editor = editorAt(doc, doc.length);
      expect(divsOf(editor.view.state.doc), JSON.stringify(doc)).toHaveLength(0);
    }
  });

  it('keeps a fold that was turned, through an edit elsewhere', () => {
    const doc = [
      '- Item',
      '  - Nested:',
      '',
      '    ::: {.callout-note collapse="true"}', // 4
      '    ## Folded',
      '',
      '    Its body.', // 7
      '    :::',
      '',
      'After.',
      '',
    ].join('\n');
    const editor = editorAt(doc, doc.length);
    const { view } = editor;
    const press = view.contentDOM.querySelector<HTMLElement>('.rl-callout-fold');
    expect(press, 'a folded callout has a chevron').not.toBeNull();
    press?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    // Open now: its body is a line of the box. A letter typed under it leaves it open.
    const bodyDrawn = () => classes(editor).has(view.state.doc.line(7).from);
    expect(bodyDrawn()).toBe(true);
    view.dispatch({ changes: { from: view.state.doc.length - 1, insert: 'x' } });
    expect(bodyDrawn(), 'still open after an edit elsewhere').toBe(true);
  });
});

describe('a tracked change in the title of a callout (#1169)', () => {
  const TRACKED = [
    '# Intro',
    '',
    '::: {.callout-tip}',
    '## A <!--ins zjh9-->useful <!--/zjh9-->tip',
    '',
    'A tip says something that helps.',
    ':::',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  bo: {name: Bo}',
    'marks:',
    '  zjh9: {by: bo, at: 2026-11-18T02:59Z}',
    '-->',
    '',
  ].join('\n');

  const titleOf = (editor: Editor) => {
    const name = editor.view.contentDOM.querySelector('.rl-callout-name');
    return {
      text: name?.textContent ?? null,
      inserted: name?.querySelector('.rl-ins, .rl-ins-plain'),
    };
  };

  for (const mode of ['redlines', 'simple', 'clean'] as const) {
    it(`draws the title without the mark's text in ${mode}`, () => {
      const editor = editorAt(TRACKED, 0);
      editor.view.dispatch({ effects: setViewModeEffect.of(mode), selection: { anchor: 0 } });
      const { text, inserted } = titleOf(editor);
      expect(text).toBe('A useful tip');
      if (mode === 'clean') expect(inserted).toBeNull();
      else expect(inserted?.textContent).toBe('useful ');
    });
  }
});

describe('a callout in a block quote (#1530)', () => {
  const QUOTE = [
    '> A quote that holds a callout:', // 1
    '>',
    '> ::: {.callout-caution}', // 3
    '> ## Inside a quote',
    '>',
    '> The callout belongs to the quote.',
    '> :::', // 7
    '',
    'After.',
    '',
  ].join('\n');

  it('reads the fences behind the quote’s marks, with the title below the first', () => {
    const editor = editorAt(QUOTE, QUOTE.length);
    const { doc } = editor.view.state;
    expect(allDivsOf(doc).map((div) => [div.open, div.close, div.quote])).toEqual([[3, 7, 1]]);
    // The other readers of divs know nothing of a quote's, which only a callout is drawn in.
    expect(divsOf(doc)).toHaveLength(0);
    expect(calloutsOf(doc, allDivsOf(doc)).map((c) => [c.type, c.title])).toEqual([
      ['caution', 'Inside a quote'],
    ]);
  });

  it('draws it as a box in the quote, titled in its header row, with no source', () => {
    const editor = editorAt(QUOTE, QUOTE.length);
    const dom = editor.view.contentDOM;
    expect(dom.querySelector('.rl-quarto-head .rl-callout-name')?.textContent).toBe(
      'Inside a quote',
    );
    expect(dom.querySelector('.rl-h2')).toBeNull();
    expect(dom.textContent).not.toContain(':::');
    expect(dom.textContent).not.toContain('## Inside');
    expect(dom.textContent).not.toContain('{.callout');
    expect(dom.textContent).toContain('The callout belongs to the quote.');
    // The box is lines of the quote: the quote's bar is theirs.
    const boxed = [...dom.querySelectorAll('.cm-line.rl-quarto-callout')];
    expect(boxed.length).toBeGreaterThan(1);
    for (const line of boxed) expect(line.classList.contains('rl-quote')).toBe(true);
    expect(dom.querySelector('.cm-line.rl-quarto-callout.rl-callout-first')).not.toBeNull();
    expect(dom.querySelector('.cm-line.rl-quarto-callout.rl-callout-last')).not.toBeNull();
    // The text before it is the quote's, and no box's.
    const first = dom.querySelector('.cm-line');
    expect(first?.classList.contains('rl-quarto-callout')).toBe(false);
  });

  it('reads a callout in a quote in a quote', () => {
    const doc = ['> > ::: {.callout-note}', '> > Deep.', '> > :::', '', 'After.', ''].join('\n');
    const editor = editorAt(doc, doc.length);
    expect(allDivsOf(editor.view.state.doc).map((d) => [d.open, d.close, d.quote])).toEqual([
      [1, 3, 2],
    ]);
    expect(editor.view.contentDOM.querySelector('.rl-quarto-head')).not.toBeNull();
    expect(editor.view.contentDOM.textContent).not.toContain(':::');
  });

  it('reads a callout in a quote in a list item', () => {
    const doc = [
      '- An item',
      '',
      '  > ::: {.callout-tip title="Tip"}',
      '  > Its body.',
      '  > :::',
      '',
      'After.',
      '',
    ].join('\n');
    const editor = editorAt(doc, doc.length);
    expect(allDivsOf(editor.view.state.doc).map((d) => [d.open, d.close, d.quote])).toEqual([
      [3, 5, 1],
    ]);
    const dom = editor.view.contentDOM;
    expect(dom.querySelector('.rl-quarto-head .rl-callout-name')?.textContent).toBe('Tip');
    expect(dom.textContent).not.toContain(':::');
    // It stands where the item's text does, as a quote in an item does.
    expect(dom.querySelector('.cm-line.rl-quarto-callout.rl-box-in-item')).not.toBeNull();
  });

  it('keeps a fence in a code block in a quote as text', () => {
    const doc = [
      '> ```',
      '> ::: {.callout-note}',
      '> body',
      '> :::',
      '> ```',
      '',
      'After.',
      '',
    ].join('\n');
    const editor = editorAt(doc, doc.length);
    expect(allDivsOf(editor.view.state.doc)).toHaveLength(0);
    expect(editor.view.contentDOM.querySelector('.rl-quarto-head')).toBeNull();
    expect(editor.view.contentDOM.textContent).toContain('::: {.callout-note}');
  });

  it('ends a div with its quote, and is no callout when the quote ends first', () => {
    const doc = ['> ::: {.callout-note}', '> Body.', '', ':::', '', 'After.', ''].join('\n');
    const editor = editorAt(doc, doc.length);
    expect(editor.view.contentDOM.querySelector('.rl-quarto-head')).toBeNull();
    // The fence outside the quote closes nothing of it.
    expect(allDivsOf(editor.view.state.doc).map((d) => d.close)).toEqual([0]);
  });

  it('reads a fence indented four columns inside the quote as code', () => {
    const doc = ['>     ::: {.callout-note}', '>     Code.', '>     :::', '', 'After.', ''].join(
      '\n',
    );
    const editor = editorAt(doc, doc.length);
    expect(allDivsOf(editor.view.state.doc)).toHaveLength(0);
  });

  it('keeps typing in its body, and the caret there, in the box', () => {
    const at = QUOTE.indexOf('belongs');
    const editor = editorAt(QUOTE, at);
    editor.view.dispatch({
      changes: { from: at, insert: 'really ' },
      selection: { anchor: at + 7 },
    });
    const { doc } = editor.view.state;
    expect(doc.line(6).text).toBe('> The callout really belongs to the quote.');
    expect(allDivsOf(doc).map((d) => [d.open, d.close])).toEqual([[3, 7]]);
    expect(editor.view.contentDOM.querySelector('.rl-quarto-head')).not.toBeNull();
    expect(editor.view.contentDOM.textContent).toContain('really belongs');
    // Typing in the closing fence's line keeps the box when the caret leaves.
    expect(editor.view.contentDOM.querySelectorAll('.cm-line.rl-callout-last')).toHaveLength(1);
  });

  it('shows the fences as source while the caret is on them', () => {
    const editor = editorAt(QUOTE, QUOTE.indexOf('::: {.callout-caution}') + 4);
    expect(editor.view.contentDOM.textContent).toContain('::: {.callout-caution}');
  });
});
