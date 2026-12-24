// @vitest-environment happy-dom
// A heading's attributes in a pandoc file are a small chip after the text, with the source shown
// while the caret is in them (#1170); in a Markdown file they are text.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { setViewModeEffect } from '../tracked/field.ts';
import { headingAttributes } from './quarto-heading-attrs.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  '# Introduction {#sec-intro}',
  '',
  'Text.',
  '',
  '## Methods {#sec-methods .unnumbered}',
  '',
  'Setext {#sec-setext}',
  '===',
  '',
  '```',
  '# Not a heading {#sec-code}',
  '```',
  '',
].join('\n');

function editorOf(doc: string, dialect: 'gfm' | 'pandoc' = 'pandoc'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, dialect });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, which
  // CodeMirror then reads during its own update: the press that reaches it is left unfocused.
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
  open.push(editor);
  return editor;
}

const chips = (editor: Editor) =>
  [...editor.view.contentDOM.querySelectorAll('.rl-attr-chip')].map((chip) => chip.textContent);

describe('the attributes at the end of a heading', () => {
  it('are read from the braces after a space', () => {
    expect(headingAttributes('# Intro {#sec-intro}')).toEqual({
      from: 8,
      to: 20,
      inner: '#sec-intro',
    });
    expect(headingAttributes('## A {.unnumbered}')?.inner).toBe('.unnumbered');
    expect(headingAttributes('## A {-}')?.inner).toBe('-');
    expect(headingAttributes('## A {key="v"}')?.inner).toBe('key="v"');
    // Markers of changes after them are not part of them.
    expect(headingAttributes('# A {#x}<!--ins k3x9-->')?.inner).toBe('#x');
    expect(headingAttributes('# A {just text}')).toBeNull();
    expect(headingAttributes('# A{#x}')).toBeNull();
  });
});

describe('a heading with attributes in the preview', () => {
  it('draws a chip in each look, and not in the code', () => {
    const editor = editorOf(DOC);
    for (const mode of ['redlines', 'simple', 'clean'] as const) {
      editor.view.dispatch({ effects: setViewModeEffect.of(mode) });
      expect(chips(editor), mode).toEqual([
        '#sec-intro',
        '#sec-methods .unnumbered',
        '#sec-setext',
      ]);
    }
    expect(editor.view.contentDOM.textContent).not.toContain('{#sec-intro}');
  });

  it('shows the source while the caret is in it', () => {
    const editor = editorOf(DOC);
    const at = editor.view.state.doc.line(1).text.indexOf('{#') + 3;
    editor.view.dispatch({ selection: { anchor: at } });
    expect(chips(editor)).toEqual(['#sec-methods .unnumbered', '#sec-setext']);
    expect(editor.view.contentDOM.querySelector('.rl-attr-source')?.textContent).toBe(
      '{#sec-intro}',
    );
  });

  it('draws the chip in the heading of the caret when it is scrolled out of view (#2512)', () => {
    const editor = editorOf(DOC);
    // Scrolled to the end, at a large text size: only the last lines are in view, and CodeMirror
    // still draws the line of the caret, at the top, which is not among them.
    const end = DOC.indexOf('Setext');
    Object.defineProperty(editor.view, 'visibleRanges', {
      get: () => [{ from: end, to: DOC.length }],
    });
    editor.view.dispatch({ selection: { anchor: 2 } });
    expect(chips(editor)).toEqual(['#sec-intro', '#sec-setext']);
    expect(editor.view.contentDOM.textContent).not.toContain('{#sec-intro}');
  });

  it('is text in a Markdown file', () => {
    const editor = editorOf(DOC, 'gfm');
    expect(chips(editor)).toEqual([]);
  });

  it('keeps the chip small, and opens its source at the size of the body (#1582)', () => {
    editorOf(DOC);
    // The sizes the theme gives each: what a chip and an open source are drawn at, in any heading.
    const sizeOf = (className: string) =>
      Array.from(document.styleSheets)
        .flatMap((sheet) => Array.from(sheet.cssRules as ArrayLike<CSSRule>))
        .filter((rule) => new RegExp(`\\.${className}\\b`).test(rule.cssText.split('{')[0] ?? ''))
        .map((rule) => /font-size:\s*([^;}]+)/.exec(rule.cssText)?.[1]?.trim())
        .filter((size) => size !== undefined);
    expect(sizeOf('rl-attr-chip')).toEqual(['var(--rl-size-ui-small)']);
    // The body's size, scaled with the text as the body is: not the heading's, not the chip's.
    expect(sizeOf('rl-attr-source')).toEqual([
      'calc(var(--rl-size-body) * var(--rl-text-scale, 1))',
    ]);
  });
});

describe('a click on the chip (#1356)', () => {
  const press = (el: Element, init: MouseEventInit = {}) =>
    el.dispatchEvent(
      new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true, ...init }),
    );

  for (const tracking of [false, true]) {
    it(`puts the caret at the start of the attributes, which shows them (tracking ${tracking ? 'on' : 'off'})`, () => {
      const editor = editorOf(DOC);
      editor.setTracking(tracking);
      const chip = [...editor.view.contentDOM.querySelectorAll('.rl-attr-chip')].find(
        (el) => el.textContent === '#sec-methods .unnumbered',
      )!;
      press(chip);
      expect(editor.view.state.selection.main.head).toBe(DOC.indexOf('#sec-methods'));
      expect(chips(editor)).toEqual(['#sec-intro', '#sec-setext']);
      expect(editor.view.contentDOM.textContent).toContain('{#sec-methods .unnumbered}');
      // The press changed nothing in the file.
      expect(editor.view.state.doc.toString()).toBe(DOC);
      // Clicking away draws it again.
      editor.view.dispatch({ selection: { anchor: DOC.indexOf('Text.') } });
      expect(chips(editor)).toHaveLength(3);
    });
  }

  it('leaves a Shift-click and a right-click to the editor', () => {
    const editor = editorOf(DOC);
    const chip = editor.view.contentDOM.querySelector('.rl-attr-chip')!;
    // The chip doesn't take them: a right-click is the menu's, and a Shift-click extends the
    // selection from where it was.
    expect(press(chip, { button: 2 })).toBe(true);
    expect(editor.view.state.selection.main.head).toBe(DOC.length);
    press(chip, { shiftKey: true });
    expect(editor.view.state.selection.main.anchor).toBe(DOC.length);
  });
});
