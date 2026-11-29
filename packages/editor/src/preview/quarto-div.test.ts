// @vitest-environment happy-dom
// A div that is not a callout (`::: {.columns}`) is drawn as a small chip for its opening fence and
// nothing for its closing one, not as source (#1213); callouts are left to their own box.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  '::: {.columns}',
  '::: {.column width="50%"}',
  'Left.',
  ':::',
  '::: {.column width="50%"}',
  'Right.',
  ':::',
  ':::',
  '',
  '::: {.callout-note}',
  'A note.',
  ':::',
  '',
  'After.',
  '',
].join('\n');

function editorOf(dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: DOC, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, which
  // CodeMirror then reads during its own update: the press that reaches it is left unfocused.
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  editor.view.dispatch({ selection: { anchor: DOC.length } });
  open.push(editor);
  return editor;
}

describe('a div that is not a callout', () => {
  it('is a chip, with no fence drawn, in each look', () => {
    const editor = editorOf();
    // (In the columns, which are drawn side by side while the caret is outside them, #1357.)
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('Left.') } });
    for (const mode of ['redlines', 'simple', 'clean'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
      const chips = [...editor.view.contentDOM.querySelectorAll('.rl-div-chip')].map(
        (chip) => chip.textContent,
      );
      expect(chips, mode).toEqual(['columns', 'column width=50%', 'column width=50%']);
      const shown = editor.view.contentDOM.textContent ?? '';
      expect(shown).not.toContain('{.');
      expect(shown).toContain('Left.');
      // The callout's closing fence and the divs' are all hidden, and `:::` shows nowhere.
      expect(shown).not.toContain(':::');
    }
  });

  it('shows its fence while the caret is on it', () => {
    const editor = editorOf();
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(editor.view.contentDOM.textContent).toContain('::: {.columns}');
    expect(editor.view.contentDOM.querySelectorAll('.rl-div-chip')).toHaveLength(2);
  });

  it('is text in a Markdown file', () => {
    const editor = editorOf('gfm');
    expect(editor.view.contentDOM.querySelector('.rl-div-chip')).toBeNull();
  });
});

describe('a click on a div’s chip (#1356)', () => {
  const press = (el: Element) =>
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
  const chipNamed = (editor: Editor, text: string) =>
    [...editor.view.contentDOM.querySelectorAll('.rl-div-chip')].find(
      (chip) => chip.textContent === text,
    )!;

  for (const tracking of [false, true]) {
    it(`puts the caret at the start of the chip’s text in the fence (tracking ${tracking ? 'on' : 'off'})`, () => {
      const editor = editorOf();
      editor.setTracking(tracking);
      // (In the columns, whose fences are chips while the caret is inside them, #1357.)
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('Left.') } });
      press(chipNamed(editor, 'columns'));
      expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('columns}'));
      // The fence shows as source, and the others stay chips.
      expect(editor.view.contentDOM.textContent).toContain('::: {.columns}');
      expect(editor.view.state.doc.toString()).toBe(DOC);
      editor.view.dispatch({ selection: { anchor: DOC.length } });
      expect(editor.view.contentDOM.textContent).not.toContain('{.columns}');
    });
  }

  it('lands on an id as the chip shows it, with its hash', () => {
    const doc = '::: {#refs}\n:::\n\nAfter.\n';
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author, dialect: 'pandoc' });
    // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, which
    // CodeMirror then reads during its own update: the press that reaches it is left unfocused.
    editor.view.focus = () => {};
    editor.view.contentDOM.focus = () => {};
    open.push(editor);
    editor.view.dispatch({ selection: { anchor: doc.length } });
    press(chipNamed(editor, '#refs'));
    expect(editor.view.state.selection.main.head).toBe(doc.indexOf('#refs'));
  });
});
