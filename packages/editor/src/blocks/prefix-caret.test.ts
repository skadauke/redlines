// @vitest-environment happy-dom
// A caret that a key or a click puts in front of a quote's marks or an item's marker rests past
// them, on the open line and on a block's first line (#2309). WebKit's Up and Home put it at the
// line's column 0, where the marks have no width; happy-dom has no layout, so the rows dispatch the
// selection those keys make. Elsewhere, in Plain, and for an edit's caret, nothing changes.
import { EditorSelection, StateEffect, StateField } from '@codemirror/state';
import { newestView } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';

const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, view: 'redlines' | 'raw' = 'redlines') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: true,
      view,
    }),
  );
  open.push(editor);
  return editor;
}

/** Where the caret rests after a key or a click (`userEvent`) puts it at `pos`. */
function put(editor: Editor, pos: number, userEvent = 'select') {
  editor.view.dispatch({ selection: EditorSelection.cursor(pos), userEvent });
  const head = editor.view.state.selection.main.head;
  const line = editor.view.state.doc.lineAt(head);
  return { line: line.number, column: head - line.from };
}

/** Return at the start of `word`'s text, as the person presses it. */
function returnAt(editor: Editor, word: string) {
  const at = editor.view.state.doc.toString().indexOf(word);
  editor.view.dispatch({ selection: EditorSelection.cursor(at) });
  editor.view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  );
}

describe('the caret in front of hidden container syntax (#2309)', () => {
  it('on the open line in a quote: past its `> `, and a letter is in the quote', () => {
    const editor = load(`> Intro.\n>\n> apples pears\n\nAfter.${LEDGER}`);
    returnAt(editor, 'apples');
    const empty = editor.view.state.doc.line(3);
    expect(empty.text).toBe('> ');
    for (const event of ['select', 'select.pointer']) {
      expect(put(editor, empty.from, event), event).toEqual({ line: 3, column: 2 });
    }
    // A click between the mark and its space (one step back by a key is ←, below).
    expect(put(editor, empty.from + 1, 'select.pointer')).toEqual({ line: 3, column: 2 });
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    expect(editor.getDoc()).toContain('\n> x');
    expect(editor.getDoc()).not.toMatch(/^x>/m);
  });

  it('on the open line in a list item: past its indentation', () => {
    const editor = load(`- Intro.\n\n  apples pears\n\nAfter.${LEDGER}`);
    returnAt(editor, 'apples');
    const empty = editor.view.state.doc.line(3);
    expect(empty.text).toBe('  ');
    expect(put(editor, empty.from)).toEqual({ line: 3, column: 2 });
  });

  it('on an item line in a quote: past `> - `, so a letter takes in no other person’s mark', () => {
    const doc = `> - In<!--ins k3x9-->tr<!--/k3x9-->o.\n>\n>   apples pears\n\nAfter.${LEDGER}`;
    const editor = load(doc);
    expect(put(editor, 0)).toEqual({ line: 1, column: 4 });
    expect(put(editor, 2)).toEqual({ line: 1, column: 4 });
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    const file = editor.getDoc();
    expect(file).not.toContain('<!--sub');
    expect(file).toContain('<!--ins k3x9-->tr<!--/k3x9-->');
    expect(newestView(file).text).toMatch(/^> - xIntro\.\n/);
  });

  it('on a quote’s first line and a nested item’s: past the marks', () => {
    const editor = load(`> > Deep.\n\n- a\n  - b\n\nAfter.${LEDGER}`);
    expect(put(editor, 0)).toEqual({ line: 1, column: 4 });
    const nested = editor.view.state.doc.line(4).from;
    expect(put(editor, nested)).toEqual({ line: 4, column: 4 });
  });

  it('changes nothing elsewhere: the text, a heading’s marks, a plain line, Plain, an edit', () => {
    const editor = load(`## Title\n\n> Intro.\n\nPlain.${LEDGER}`);
    // A heading's own `#`s are no container's: the caret steps through them.
    expect(put(editor, 1)).toEqual({ line: 1, column: 1 });
    // Inside a quote's text, and at a plain line's start.
    expect(put(editor, editor.view.state.doc.line(3).from + 4)).toEqual({ line: 3, column: 4 });
    expect(put(editor, editor.view.state.doc.line(5).from)).toEqual({ line: 5, column: 0 });
    // A selection that isn't a key's or a click's (an edit's caret, a command's) stays.
    expect(put(editor, editor.view.state.doc.line(3).from, 'other')).toEqual({
      line: 3,
      column: 0,
    });
    // Plain shows the marks: the caret goes where it is put.
    const plain = load(`> Intro.${LEDGER}`, 'raw');
    expect(put(plain, 0)).toEqual({ line: 1, column: 0 });
  });
});

describe('← from a text’s start into hidden container syntax (#2309)', () => {
  it('goes on to the end of the text above, never in front of the marks', () => {
    const editor = load(`> - Intro.\n>\n>   apples pears\n\nAfter.${LEDGER}`);
    const line = editor.view.state.doc.line(3);
    editor.view.dispatch({ selection: EditorSelection.cursor(line.from + 4) });
    expect(put(editor, line.from + 3)).toEqual({ line: 1, column: 10 });
  });

  it('from the open line too, past the blank quote line: a letter keeps the paragraphs apart', () => {
    // The issue's second shape: Return at the start of the item's second paragraph, then ←.
    const editor = load(`> - Intro.\n>\n>   apples pears\n\nAfter.${LEDGER}`);
    returnAt(editor, 'apples');
    // The open line, its markers hidden behind `>   `, the caret at its text's start.
    const head = editor.view.state.selection.main.head;
    expect(editor.view.state.doc.lineAt(head)).toMatchObject({ number: 3 });
    expect(put(editor, head - 1)).toEqual({ line: 1, column: 10 });
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    const newest = newestView(editor.getDoc()).text;
    expect(newest).toMatch(/^> - Intro\.x\n>\n> {3}apples pears\n/);
  });

  it('from in front of a code fence in an item: to the end of the item’s text', () => {
    const editor = load(`- item\n\n  \`\`\`js\n  x\n  \`\`\`\n\nAfter.${LEDGER}`);
    const fence = editor.view.state.doc.line(3);
    editor.view.dispatch({ selection: EditorSelection.cursor(fence.from + 2) });
    expect(put(editor, fence.from + 1)).toEqual({ line: 1, column: 6 });
  });

  it('on the document’s first line: stays at the text’s start, with no text above', () => {
    const editor = load(`> Intro.\n\nAfter.${LEDGER}`);
    editor.view.dispatch({ selection: EditorSelection.cursor(2) });
    expect(put(editor, 1)).toEqual({ line: 1, column: 2 });
  });
});

describe('the cost of a moved caret (#2309’s review)', () => {
  it('builds the new state once: the filter reads the start state of a move', () => {
    const editor = load(`> Intro.\n\n> apples pears${LEDGER}`);
    let updates = 0;
    const counted = StateField.define<number>({
      create: () => 0,
      update: (value) => {
        updates += 1;
        return value;
      },
    });
    editor.view.dispatch({ effects: StateEffect.appendConfig.of(counted) });
    const line = editor.view.state.doc.line(3);
    updates = 0;
    expect(put(editor, line.from)).toEqual({ line: 3, column: 2 });
    // One for the moved caret's transaction; reading `tr.state` in the filter built one more.
    expect(updates).toBe(1);
  });
});
