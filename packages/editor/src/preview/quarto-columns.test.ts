// @vitest-environment happy-dom
// Quarto's columns sit side by side (#1357): a `.columns` div holding `.column` divs is drawn as a
// row of reading views, at their widths, while the caret is outside it, and opens to its source
// when the caret is inside; the drawing never changes the file.

import { forceParsing } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';
import { divsOf } from './divs.ts';
import { columnsOfDiv } from './quarto-columns.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'view: redlines',
  'people:',
  '  bo: {name: Bo}',
  'marks:',
  '  t7mn: {by: bo, at: 2026-11-19T14:02Z}',
  '-->',
  '',
].join('\n');

const DOC = [
  '# Intro {#sec-intro}',
  '',
  'Before.',
  '',
  '::: {.columns}',
  '::: {.column width="30%"}',
  'Left holds a <!--ins t7mn-->new <!--/t7mn-->word.',
  '',
  '- one',
  '- two',
  ':::',
  '',
  '::: {.column width="70%"}',
  'Right points to @sec-intro.',
  ':::',
  ':::',
  '',
  'After.',
  '',
  LEDGER,
].join('\n');

function editorOf(doc = DOC, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, which
  // CodeMirror then reads during its own update: the press that reaches it is left unfocused.
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  editor.view.dispatch({ selection: { anchor: doc.indexOf('After.') } });
  open.push(editor);
  return editor;
}

const columns = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>(
    '.rl-columns .rl-columns-row > .rl-column',
  ),
];

/** The columns of the first div of `doc`, as the drawing reads them. */
function read(doc: string) {
  const state = EditorState.create({ doc });
  const divs = divsOf(state.doc);
  return columnsOfDiv(state, divs[0]!, divs);
}

describe('the columns of a `.columns` div', () => {
  it('are its `.column` divs, at their widths, or sharing what is left', () => {
    const at = (doc: string) => read(doc)?.columns.map((column) => [column.text, column.share]);
    expect(
      at('::: {.columns}\n::: {.column width="30%"}\nA\n:::\n::: {.column}\nB\n:::\n:::\n'),
    ).toEqual([
      ['A', 30],
      ['B', 70],
    ]);
    expect(
      at(
        '::: {.columns}\n::: {.column}\nA\n:::\n::: {.column}\nB\n:::\n::: {.column}\nC\n:::\n:::\n',
      ),
    ).toEqual([
      ['A', 100 / 3],
      ['B', 100 / 3],
      ['C', 100 / 3],
    ]);
  });

  it('are none where the div holds anything else, or is not closed', () => {
    expect(read('::: {.columns}\nText.\n::: {.column}\nA\n:::\n:::\n')).toBeNull();
    expect(read('::: {.columns}\n::: {.note}\nA\n:::\n:::\n')).toBeNull();
    expect(read('::: {.columns}\n::: {.column}\nA\n:::\n')).toBeNull();
  });
});

describe('columns in the preview', () => {
  it('are drawn side by side, each at its width, with the document drawn in them', () => {
    const editor = editorOf();
    const drawn = columns(editor);
    expect(drawn).toHaveLength(2);
    expect(drawn.map((column) => column.style.flexGrow)).toEqual(['30', '70']);
    const [left, right] = drawn;
    // A reading view each, drawn as the document is: the change, the list, the reference.
    expect(left!.querySelector('.cm-editor')).not.toBeNull();
    expect(left!.textContent).toContain('new');
    expect(left!.textContent).not.toContain('<!--');
    expect(left!.querySelectorAll('.cm-line').length).toBeGreaterThanOrEqual(3);
    expect(right!.querySelector('.rl-xref')?.textContent).toBe('Intro');
    // The fences and the ledger show nowhere.
    const shown = editor.view.contentDOM.textContent ?? '';
    expect(shown).not.toContain(':::');
    expect(shown).not.toContain('redlines');
  });

  it('show no syntax where a column starts, as a heading', () => {
    const doc =
      '::: {.columns}\n::: {.column}\n## Left\n\nText.\n:::\n::: {.column}\nRight.\n:::\n:::\n\nAfter.\n';
    const editor = editorOf(doc);
    const left = columns(editor)[0]!;
    expect(left.textContent).toContain('Left');
    expect(left.textContent).not.toContain('##');
  });

  it('follow a target changed outside them, and a tracked key elsewhere draws nothing again', () => {
    const editor = editorOf();
    const xref = () => columns(editor)[1]!.querySelector('.rl-xref')?.textContent;
    expect(xref()).toBe('Intro');
    const at = DOC.indexOf('# Intro') + '# Intro'.length;
    editor.view.dispatch({ changes: { from: at, insert: ' and aims' } });
    expect(xref()).toBe('Intro and aims');
    // With Track Changes on, a key in the text after the columns keeps the same drawing (the first
    // may meet the author in the ledger's people, which the drawing names).
    editor.setTracking(true);
    const type = (text: string) => {
      const at = editor.view.state.doc.toString().indexOf('After.');
      editor.view.dispatch({ selection: { anchor: at } });
      editor.view.dispatch({ changes: { from: at, insert: text }, userEvent: 'input.type' });
    };
    type('x');
    const drawn = columns(editor)[0];
    type('y');
    expect(editor.view.state.doc.toString()).toContain('<!--ins');
    expect(columns(editor)[0]).toBe(drawn);
  });

  it('never change the file, and are read-only', () => {
    const editor = editorOf();
    const reading = columns(editor)[0]!.querySelector<HTMLElement>('.cm-content')!;
    expect(reading.getAttribute('contenteditable')).toBe('false');
    for (const mode of ['simple', 'clean', 'redlines'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
    }
    expect(editor.getDoc()).toBe(DOC);
  });

  for (const tracking of [false, true]) {
    it(`open to their source when a press is let go, with the caret in a column (tracking ${tracking ? 'on' : 'off'})`, async () => {
      const editor = editorOf();
      editor.setTracking(tracking);
      const right = columns(editor)[1]!;
      right.dispatchEvent(
        new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }),
      );
      // Held while the button is down: nothing moves under the pointer.
      expect(columns(editor)).toHaveLength(2);
      const head = editor.view.state.selection.main.head;
      // (happy-dom lays nothing out: the place is in a column, the WebKit journey says which.)
      expect(head).toBeGreaterThanOrEqual(DOC.indexOf('Left holds'));
      expect(head).toBeLessThanOrEqual(DOC.indexOf('Right points to @sec-intro.') + 27);
      document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
      // (A click waits a moment for a second before it lets go.)
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(columns(editor)).toHaveLength(0);
      expect(editor.view.contentDOM.querySelectorAll('.rl-div-chip')).toHaveLength(3);
      expect(editor.getDoc()).toBe(DOC);
      // Leaving draws them again.
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('After.') } });
      expect(columns(editor)).toHaveLength(2);
    });
  }

  it('stay source where a change reaches a fence, and in Plain and a Markdown file', () => {
    const whole = DOC.replace('::: {.columns}\n', '<!--ins t7mn-->\n::: {.columns}\n').replace(
      ':::\n:::\n\nAfter.',
      ':::\n:::\n<!--/t7mn-->\n\nAfter.',
    );
    expect(columns(editorOf(whole))).toHaveLength(0);
    const plain = editorOf();
    plain.view.dispatch({ effects: setViewModeEffect.of('raw') });
    expect(columns(plain)).toHaveLength(0);
    expect(columns(editorOf(DOC, 'gfm'))).toHaveLength(0);
  });
});

describe('a picture in a column (#1539)', () => {
  const PICTURE = [
    '::: {.columns}',
    '::: {.column width="30%"}',
    '![A narrow sketch](sketch.png)',
    ':::',
    '::: {.column width="30%"}',
    '- one',
    ':::',
    ':::',
    '',
    'After.',
    '',
  ].join('\n');

  it('is drawn once the host can find it, as the pictures outside the columns are', () => {
    // A host knows the document's folder only after the text is drawn: until then, no picture.
    let folder: string | null = null;
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: PICTURE,
      author,
      dialect: 'pandoc',
      resolveImage: (src) => (folder === null ? null : `https://files.test/${folder}/${src}`),
    });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: PICTURE.indexOf('After.') } });
    const picture = () => columns(editor)[0]?.querySelector('.rl-image img');
    expect(picture()).toBeNull();
    folder = 'docs';
    editor.refreshImages();
    expect(picture()?.getAttribute('src')).toBe('https://files.test/docs/sketch.png');
    // In its frame, with the handle the others have: at the left, with no alignment, it has the
    // right edge's alone (#1866).
    const handles = columns(editor)[0]?.querySelectorAll('.rl-image-frame .rl-image-handle');
    expect([...(handles ?? [])].map((handle) => handle.className)).toEqual([
      expect.stringContaining('rl-image-handle-right'),
    ]);
  });
});

describe('columns in a list item (#1550)', () => {
  const inItem = (indent: string, lead: string[]) =>
    [
      ...lead,
      '',
      ...[
        '::: {.columns}',
        '::: {.column width="50%"}',
        'Left.',
        ':::',
        '',
        '::: {.column width="50%"}',
        'Right.',
        ':::',
        ':::',
      ].map((line) => (line === '' ? line : indent + line)),
      '',
      'After.',
      '',
    ].join('\n');

  it('are read, and drawn, in a nested item as in a top-level one, whose fence is indented less', () => {
    const top = editorOf(inItem('  ', ['- An item:']));
    const nested = editorOf(inItem('    ', ['- An item', '  - A nested item:']));
    expect(columns(top)).toHaveLength(2);
    expect(columns(nested)).toHaveLength(2);
    expect(divsOf(nested.view.state.doc).map((div) => [div.depth, div.classes[0]])).toEqual([
      [0, 'columns'],
      [1, 'column'],
      [1, 'column'],
    ]);
  });
});
