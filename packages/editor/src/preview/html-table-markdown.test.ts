// @vitest-environment happy-dom
// An HTML table whose cells hold Markdown between blank lines (#1902), GitHub's way to put a list, a
// quote or code in a cell: a blank line ends an HTML block, so the file is three blocks (HTML, a
// list, HTML), which a browser reads as one table. It is drawn as one table, whole, the Markdown in
// its cell drawn as its blocks, and its source, all of it, opens on demand.

import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { htmlBlockAt } from './html-block.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, caret = 0): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: caret } });
  editors.push(editor);
  return editor;
}

const TABLE = [
  '<table>',
  '<tr><th>Fruit</th><th>Notes</th></tr>',
  '<tr><td>Apples</td><td>',
  '',
  '- red',
  '- **green**',
  '',
  '</td></tr>',
  '</table>',
].join('\n');
const DOC = `Before.\n\n${TABLE}\n\nAfter.\n`;
const from = DOC.indexOf('<table>');
const to = from + TABLE.length;

const blocks = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-html-block'),
];
const press = (editor: Editor, key: string) =>
  runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key }), 'editor');

describe('an HTML table with Markdown in a cell', () => {
  it('is drawn as one table, its list in its cell, and nothing of it as text', () => {
    const editor = load(DOC);
    const drawn = blocks(editor);
    expect(drawn).toHaveLength(1);
    const cell = drawn[0]!.querySelectorAll('td')[1]!;
    expect([...cell.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['red', 'green']);
    expect(cell.querySelector('strong')?.textContent).toBe('green');
    const text = editor.view.contentDOM.textContent ?? '';
    expect(text).not.toContain('</td>');
    expect(text).not.toContain('</table>');
    expect(text).not.toContain('- red');
    expect(text).toContain('Before.');
    expect(text).toContain('After.');
    // The drawn block is the whole table's length in the document.
    expect(drawn[0]!.dataset['rlHtmlLength']).toBe(String(TABLE.length));
  });

  it('is one block from its <table> to its </table>, wherever the caret is in it', () => {
    const editor = load(DOC);
    const { state } = editor.view;
    for (const pos of [from, DOC.indexOf('- red'), DOC.indexOf('</td></tr>'), to]) {
      expect(htmlBlockAt(state, pos)).toEqual({ from, to });
    }
    expect(htmlBlockAt(state, DOC.indexOf('After.'))).toBeNull();
  });

  it('opens its whole source at Return on the selected block, and Escape draws it again', () => {
    const editor = load(DOC);
    editor.view.dispatch({ selection: { anchor: from, head: to } });
    expect(press(editor, 'Enter')).toBe(true);
    expect(blocks(editor)).toHaveLength(0);
    const text = editor.view.contentDOM.textContent ?? '';
    expect(text).toContain('</td></tr>');
    expect(text).toContain('- red');
    // Every line of it, the blank lines between its pieces among them, which are its own.
    expect(editor.view.contentDOM.querySelectorAll('.cm-line.rl-html-source')).toHaveLength(
      TABLE.split('\n').length,
    );
    press(editor, 'Escape');
    expect(blocks(editor)).toHaveLength(1);
  });

  it('is drawn again whole after an edit in its source, and after one elsewhere', () => {
    const editor = load(DOC, DOC.indexOf('- red') + 5);
    editor.view.dispatch(editor.view.state.replaceSelection('dish'));
    // The source is open while the caret is in it; away from it, the table is drawn with the edit.
    editor.view.dispatch({ selection: { anchor: editor.getDoc().indexOf('After.') } });
    expect(blocks(editor)).toHaveLength(1);
    expect(blocks(editor)[0]!.textContent).toContain('reddish');
    editor.view.dispatch(editor.view.state.replaceSelection('Still '));
    expect(blocks(editor)).toHaveLength(1);
    expect(editor.view.contentDOM.textContent).not.toContain('</table>');
  });

  it('stays as written when it never closes, or in Plain', () => {
    // (Its first block is drawn as before, a table of its own, and the rest as written.)
    const open = load(`${TABLE.replace('</table>', '')}\n\nAfter.\n`);
    expect(open.view.contentDOM.textContent).toContain('</td></tr>');
    const plain = createEditor(document.body.appendChild(document.createElement('div')), {
      doc: DOC,
      author: ada,
      view: 'raw',
    });
    editors.push(plain);
    expect(plain.view.contentDOM.querySelectorAll('.rl-html-block')).toHaveLength(0);
  });

  it('is drawn after an edit that makes it, and in pieces again after one that breaks it', () => {
    // (Unclosed, its first block is drawn as a table of its own, as before, and the rest as written.)
    const whole = (editor: Editor) => blocks(editor).some((block) => block.querySelector('li'));
    const editor = load(DOC.replace('</table>', '</tablx>'), 0);
    expect(whole(editor)).toBe(false);
    const at = editor.getDoc().indexOf('</tablx>');
    editor.view.dispatch({ changes: { from: at, to: at + 8, insert: '</table>' } });
    expect(whole(editor)).toBe(true);
    expect(blocks(editor)).toHaveLength(1);
    const back = editor.getDoc().indexOf('</table>');
    editor.view.dispatch({ changes: { from: back + 2, to: back + 7, insert: 'tablx' } });
    expect(whole(editor)).toBe(false);
    expect(editor.view.contentDOM.textContent).toContain('</tablx>');
  });
});
