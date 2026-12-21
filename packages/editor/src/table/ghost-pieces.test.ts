// @vitest-environment happy-dom
// A deleted row or column that keeps a comment or a highlight (format §3.7, rule 4; #1475): its
// ghost draws the cells without the markers, the commented text in the comment's tint.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { ghostPieces, trimmedPieces } from './ghost-pieces.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const thread = (resolved: boolean) =>
  [
    'comments:',
    '  c9qf:',
    '    by: bo',
    '    at: 2026-11-01T10:00Z',
    ...(resolved ? ['    resolved: bo 2026-11-01T11:00Z'] : []),
    '    text: |-',
    '      A note.',
  ].join('\n');
const ledger = (resolved = false) =>
  `\n<!-- redlines\nversion: 1\nmarks:\n  k3xv: {by: ada, at: 2026-11-01T10:00Z}\n${thread(resolved)}\n-->\n`;
const ROW = [
  '| Fruit | Count |',
  '| ----- | ----- |',
  '| Apples | 3 |',
  '| Plums | 7 |',
  '',
  '<!--del k3xv row=2 \\| <!-\\-cmt c9qf-\\->Pears<!-\\-/c9qf-\\-> \\| 5 \\|-->',
  '',
].join('\n');
const COL = [
  '| Fruit |',
  '| ----- |',
  '| Apples |',
  '| Plums |',
  '',
  '<!--del k3xv col=2  <!-\\-cmt c9qf-\\->Count<!-\\-/c9qf-\\-> \\n -\\-\\-\\-\\- \\n 3 \\n 7 -->',
  '',
].join('\n');

function load(doc: string, resolved = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: `${doc}${ledger(resolved)}`,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    view: 'redlines',
    tracking: false,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  return editor;
}
const dom = (editor: Editor) => editor.view.contentDOM;

describe('the ghost of a deleted row or column that keeps a comment', () => {
  it('draws a row without the markers, the commented text in the tint of the comment', () => {
    const editor = load(ROW);
    const ghost = dom(editor).querySelector<HTMLElement>('.rl-ghost');
    const cells = [...(ghost?.querySelectorAll('.rl-tc') ?? [])];
    expect(cells.map((cell) => cell.textContent)).toEqual(['Pears', '5']);
    const tint = cells[0]?.querySelector(':scope > .rl-cmt');
    expect(tint?.querySelector('.rl-del')?.textContent).toBe('Pears');
    // (struck in the color of who deleted it, as the rest of the row is)
    const deleter = [...(ghost?.classList ?? [])].find((name) => name.startsWith('rl-author-'));
    expect(tint?.querySelector('.rl-del')?.classList.contains(deleter ?? '-')).toBe(true);
    expect(cells[1]?.querySelector('.rl-cmt')).toBeNull();
  });

  it('draws a column the same way, in the cell that holds the comment', () => {
    const editor = load(COL);
    const cells = [...dom(editor).querySelectorAll<HTMLElement>('.rl-ghost-col')];
    expect(cells.map((cell) => cell.textContent)).toEqual(['Count', '3', '7']);
    expect(cells[0]?.querySelector('.rl-cmt .rl-del')?.textContent).toBe('Count');
    expect(cells[1]?.querySelector('.rl-cmt')).toBeNull();
  });

  it('tints nothing for a resolved thread, and still hides the markers', () => {
    const editor = load(ROW, true);
    const ghost = dom(editor).querySelector<HTMLElement>('.rl-ghost');
    expect([...(ghost?.querySelectorAll('.rl-tc') ?? [])].map((cell) => cell.textContent)).toEqual([
      'Pears',
      '5',
    ]);
    expect(ghost?.querySelector('.rl-cmt')).toBeNull();
  });
});

describe('ghostPieces', () => {
  const kept = new Map([['c9qf', 'rl-cmt rl-c1']]);

  it('splits a cell at the kept markers, the text between them tinted', () => {
    expect(ghostPieces(' a <!--cmt c9qf-->b<!--/c9qf--> c ', kept)).toEqual([
      { text: ' a ' },
      { text: 'b', tint: 'rl-cmt rl-c1' },
      { text: ' c ' },
    ]);
  });

  it('leaves every other marker as text, as the file has it', () => {
    expect(ghostPieces('<!--cmt d7wr-->b<!--/d7wr-->', kept)).toEqual([
      { text: '<!--cmt d7wr-->b<!--/d7wr-->' },
    ]);
  });

  it('carries a comment that is open at the end of one cell into the next', () => {
    const openNow: string[] = [];
    expect(ghostPieces(' <!--cmt c9qf-->a ', kept, openNow)).toEqual([
      { text: ' ' },
      { text: 'a ', tint: 'rl-cmt rl-c1' },
    ]);
    expect(ghostPieces(' b<!--/c9qf--> ', kept, openNow)).toEqual([
      { text: ' b', tint: 'rl-cmt rl-c1' },
      { text: ' ' },
    ]);
  });

  it('trims the white space at the ends, as a cell is', () => {
    expect(trimmedPieces([{ text: '  ' }, { text: ' b ', tint: 'x' }, { text: ' ' }])).toEqual([
      { text: 'b', tint: 'x' },
    ]);
  });
});
