// @vitest-environment happy-dom
// A list written as HTML in a table's cell (#1900): drawn as a list, its tags hidden and stepped
// over, its items edited in place; Return starts the next item and ⌫ joins one to the one before.

import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { cellLists } from './cell-lists.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const TABLE = [
  '| Fruit | Notes |',
  '| --- | --- |',
  '| Apples | <ul><li>red</li><li>green</li></ul> |',
  '| Plums | Sizes: <ol start="2"><li>small</li> <li>large</li></ol> and more |',
  '',
].join('\n');

function mount(
  doc = TABLE,
  options: { tracking?: boolean; file?: 'gfm' | 'pandoc'; marks?: boolean } = {},
) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: options.tracking ?? false,
    dialect: options.file ?? 'gfm',
    ...(options.marks ? { showLineBreakMarks: true } : {}),
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  return editor;
}

const press = (editor: Editor, key: string) =>
  runScopeHandlers(editor.view, new KeyboardEvent('keydown', { key, bubbles: true }), 'editor');
const caretAt = (editor: Editor, pos: number) =>
  editor.view.dispatch({ selection: { anchor: pos } });
const cells = (editor: Editor) => [
  ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-tc'),
];

describe('reading a list in a cell', () => {
  it('reads the items of a list, its runs of tags and their markers', () => {
    const text = 'Sizes: <ol start="2"><li>small</li> <li>large</li></ol> and more';
    const [list] = cellLists(text);
    expect(list?.ordered).toBe(true);
    expect(list?.items.map((item) => text.slice(item.from, item.to))).toEqual(['small', 'large']);
    expect(list?.runs.map((run) => [text.slice(run.from, run.to), run.marker])).toEqual([
      ['<ol start="2"><li>', '2.'],
      ['</li> <li>', '3.'],
      ['</li></ol> ', null],
    ]);
    expect(list?.runs[0]?.breakBefore).toBe(true);
    expect(list?.runs[2]?.breakAfter).toBe(true);
  });

  it('reads no list inside a list, with text between its items, or with no item', () => {
    expect(cellLists('<ul><li>a<ul><li>b</li></ul></li></ul>')).toEqual([]);
    expect(cellLists('<ul><li>a</li> stray <li>b</li></ul>')).toEqual([]);
    expect(cellLists('<ul></ul>')).toEqual([]);
    expect(cellLists('<ul><li>a</li>')).toEqual([]);
  });

  it('reads an item that holds Redlines’ markers and inline tags', () => {
    const text = '<ul><li><!--ins k3x9-->new<!--/k3x9--></li><li><b>bold</b></li></ul>';
    expect(cellLists(text)[0]?.items.map((item) => text.slice(item.from, item.to))).toEqual([
      '<!--ins k3x9-->new<!--/k3x9-->',
      '<b>bold</b>',
    ]);
  });
});

describe('a list in a cell, drawn', () => {
  it('shows the items with their markers and none of the tags', () => {
    const editor = mount();
    const apples = cells(editor)[3]!;
    expect(apples.textContent).toBe('•red•green');
    expect([...apples.querySelectorAll('.rl-tli-marker')].map((m) => m.textContent)).toEqual([
      '•',
      '•',
    ]);
    // The first item starts the cell, the second its own line.
    expect(apples.querySelectorAll('.rl-tli br')).toHaveLength(1);
    const plums = cells(editor)[5]!;
    expect(plums.textContent).toBe('Sizes: 2.small3.largeand more');
    expect(plums.querySelectorAll('br')).toHaveLength(3);
    expect(editor.view.contentDOM.textContent).not.toContain('<li>');
    expect(editor.view.contentDOM.querySelector('.rl-tli-note')).toBeNull();
  });

  it('says in a Quarto file that Quarto drops the list', () => {
    const editor = mount(TABLE, { file: 'pandoc' });
    const notes = editor.view.contentDOM.querySelectorAll('.rl-tli-note');
    expect(notes).toHaveLength(2);
    expect(notes[0]?.textContent).toBe('Quarto drops a list in a table cell');
  });

  it('steps the caret over the tags', () => {
    const editor = mount();
    caretAt(editor, TABLE.indexOf('red') + 3);
    editor.view.dispatch({ selection: { anchor: TABLE.indexOf('red') + 3 } });
    press(editor, 'ArrowRight');
    expect(editor.view.state.selection.main.head).toBe(TABLE.indexOf('green'));
  });
});

describe('editing a list in a cell', () => {
  it('starts the next item at Return, and ⌫ at its start joins it to the one before', () => {
    const editor = mount();
    caretAt(editor, TABLE.indexOf('green') + 2);
    press(editor, 'Enter');
    expect(editor.getDoc()).toContain('<ul><li>red</li><li>gr</li><li>een</li></ul>');
    expect(editor.view.state.selection.main.head).toBe(editor.getDoc().indexOf('een'));
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(TABLE);
  });

  it('ends the list at Return in an empty last item, and ⌫ in one takes it away', () => {
    const editor = mount();
    caretAt(editor, TABLE.indexOf('green') + 5);
    press(editor, 'Enter');
    expect(editor.getDoc()).toContain('<li>green</li><li></li></ul>');
    press(editor, 'Enter');
    expect(editor.getDoc()).toBe(TABLE);
    // The caret is after the list, where text typed goes on after it.
    expect(editor.view.state.selection.main.head).toBe(TABLE.indexOf('</ul>') + 5);
    caretAt(editor, TABLE.indexOf('green') + 5);
    press(editor, 'Enter');
    press(editor, 'Backspace');
    expect(editor.getDoc()).toBe(TABLE);
  });

  it('joins the next item at ⌦ at an item’s end, and does nothing past the last', () => {
    const editor = mount();
    caretAt(editor, TABLE.indexOf('red') + 3);
    press(editor, 'Delete');
    expect(editor.getDoc()).toContain('<ul><li>redgreen</li></ul>');
    caretAt(editor, editor.getDoc().indexOf('redgreen') + 8);
    press(editor, 'Delete');
    expect(editor.getDoc()).toContain('<ul><li>redgreen</li></ul> |');
  });

  it('writes a new item as an insertion with Track Changes on, which rejecting takes back', () => {
    const editor = mount(TABLE, { tracking: true });
    caretAt(editor, TABLE.indexOf('green') + 5);
    press(editor, 'Enter');
    editor.view.dispatch(editor.view.state.replaceSelection('blue'));
    const after = editor.getDoc();
    expect(after).toMatch(/green<!--ins \w+--><\/li><li>blue<!--\/\w+--><\/li><\/ul>/);
    // Drawn as three items, the new one with its marker.
    expect(cells(editor)[3]!.querySelectorAll('.rl-tli-marker')).toHaveLength(3);
    const marks = parse(after).marks.filter((mark) => mark.kind === 'ins');
    expect(marks).toHaveLength(1);
    editor.reject(marks[0]!.id);
    expect(editor.getDoc()).toBe(TABLE);
  });

  it('breaks a selection across two items into the two, by Return', () => {
    const editor = mount();
    editor.view.dispatch({
      selection: { anchor: TABLE.indexOf('red') + 1, head: TABLE.indexOf('green') + 2 },
    });
    press(editor, 'Enter');
    expect(editor.getDoc()).toContain('<ul><li>r</li><li>een</li></ul>');
    expect(cells(editor)[3]!.querySelectorAll('.rl-tli-marker')).toHaveLength(2);
  });

  it('draws two items joined with Track Changes on as joined, never their tags', () => {
    for (const key of ['Backspace', 'Delete']) {
      for (const marks of [false, true]) {
        const editor = mount(TABLE, { tracking: true, marks });
        caretAt(
          editor,
          TABLE.indexOf(key === 'Backspace' ? 'green' : 'red') + (key === 'Delete' ? 3 : 0),
        );
        press(editor, key);
        expect(editor.getDoc()).toMatch(/red<!--del \w+ <\/li><li>-->green/);
        const cell = cells(editor)[3]!;
        // One item now, and the deleted break drawn as a deleted line break is: nothing with line
        // break marks hidden (the row's change bar marks it), a struck ¶ with them shown.
        expect(cell.querySelectorAll('.rl-tli-marker')).toHaveLength(1);
        expect(cell.textContent).not.toContain('<');
        expect(cell.querySelector('.rl-del')?.textContent ?? '').toBe(marks ? '¶' : '');
        expect(cell.textContent).toContain(marks ? 'red¶green' : 'redgreen');
        expect(cell.closest('.cm-line')?.classList.contains('rl-bar')).toBe(true);
        const mark = parse(editor.getDoc()).marks.find((m) => m.kind === 'del')!;
        editor.reject(mark.id);
        expect(editor.getDoc()).toBe(TABLE);
        editor.destroy();
      }
    }
  }, 60_000);

  it('draws deleted text across two items with a space for their break, and a deleted <br> as none', () => {
    const editor = mount(TABLE, { tracking: true });
    const from = TABLE.indexOf('red') + 2;
    editor.view.dispatch({ selection: { anchor: from, head: TABLE.indexOf('green') + 2 } });
    press(editor, 'Backspace');
    const cell = cells(editor)[3]!;
    expect(cell.querySelector('.rl-del')?.textContent).toBe('d gr');
    expect(cell.textContent).not.toContain('<');
    const br = mount('| A | B |\n| --- | --- |\n| x | red<br>green |\n', { tracking: true });
    caretAt(br, br.getDoc().indexOf('green'));
    press(br, 'Backspace');
    expect(br.getDoc()).toContain('red<!--del');
    expect(cells(br)[3]!.textContent).toContain('redgreen');
  });
});
