// @vitest-environment happy-dom
// A selection across blocks is drawn as whole blocks (#1368): which blocks it covers whole, and the
// lines that lose the browser's tint. Where they are drawn needs a layout: the journey
// `block-selection.spec.ts` looks at it.
import { EditorSelection } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { filled, type Piece, wholeBlocks } from './block-selection.ts';
import { createEditor, type Editor } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DOC = [
  'A first paragraph.',
  '',
  '- one',
  '- two',
  '',
  '| A | B |',
  '| - | - |',
  '| a | b |',
  '',
  '```',
  'code',
  '```',
  '',
  'A last paragraph.',
  '',
].join('\n');

function mount(from: string, to: string, fromOffset = 0, toEnd = false): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: DOC, author: ada, tracking: false });
  mounted.push(editor);
  const anchor = DOC.indexOf(from) + fromOffset;
  const head = DOC.indexOf(to) + (toEnd ? to.length : 0);
  editor.view.dispatch({ selection: EditorSelection.range(anchor, head) });
  return editor;
}

const texts = (editor: Editor) =>
  wholeBlocks(editor.view.state).map((run) => editor.view.state.sliceDoc(run.from, run.to));

describe('the blocks a selection covers whole', () => {
  it('are the same answer, asked again of the same selection', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    expect(wholeBlocks(editor.view.state)).toBe(wholeBlocks(editor.view.state));
  });

  it('are every block between its ends, but the table, whose cells are drawn selected', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    expect(texts(editor)).toEqual([
      'A first paragraph.',
      // Blocks on lines that follow on each other are one run: one band, never one in another.
      '- one\n- two',
      '```\ncode\n```',
      'A last paragraph.',
    ]);
    const whole = editor.view.dom.querySelectorAll('.cm-line.rl-sel-whole');
    expect(Array.from(whole, (line) => line.textContent)).toContain('A first paragraph.');
  });

  it('leave out a block the selection covers in part, which keeps the text’s tint', () => {
    const editor = mount('A first', 'A last paragraph.', 2);
    expect(texts(editor)).toEqual(['- one\n- two', '```\ncode\n```']);
  });

  it('are none for a selection inside one block, or of one block alone', () => {
    expect(texts(mount('first', 'paragraph.'))).toEqual([]);
    expect(texts(mount('A first', 'A first paragraph.', 0, true))).toEqual([]);
  });

  it('are none in Raw, where the selection is the browser’s alone', () => {
    const editor = mount('A first', 'A last paragraph.', 0, true);
    editor.setViewMode('raw');
    expect(texts(editor)).toEqual([]);
  });
});

describe('the blocks of a selection over a struck block', () => {
  it('are runs that never lie in one another', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const doc = [
      '## Head',
      '',
      '- Item one',
      '- <!--del bcdf Item two-->',
      '- Item three',
      '',
      '<!--del cdfg A struck paragraph.-->',
      '',
      'Last.',
      '',
      '<!-- redlines',
      'version: 1',
      'marks:',
      '  bcdf: {by: ada, at: 2026-11-01T10:00Z}',
      '  cdfg: {by: ada, at: 2026-11-01T10:00Z}',
      '-->',
      '',
    ].join('\n');
    const editor = createEditor(parent, { doc, author: ada, tracking: true });
    mounted.push(editor);
    editor.view.dispatch({
      selection: EditorSelection.range(0, doc.indexOf('Last.') + 'Last.'.length),
    });
    const runs = wholeBlocks(editor.view.state);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]!.from, 'after the run before it, past the next line').toBeGreaterThan(
        runs[i - 1]!.to + 1,
      );
    }
  });
});

describe('the space between the blocks of a selection (#1572)', () => {
  const band = (top: number, bottom: number): Piece => ({ top, bottom, band: true });
  const tinted = (top: number, bottom: number): Piece => ({ top, bottom, band: false });
  const spans = (pieces: Piece[]) => filled(pieces).map(({ top, bottom }) => [top, bottom]);

  it('makes bands that follow each other one, whatever lies between them', () => {
    expect(spans([band(10, 30), band(40, 60), band(80, 100)])).toEqual([[10, 100]]);
    // In any order, and with one that lies in another.
    expect(spans([band(80, 100), band(10, 30), band(25, 50)])).toEqual([[10, 100]]);
  });

  it('takes a band on to the table whose cells are drawn selected, on each side of it', () => {
    expect(spans([band(10, 30), tinted(50, 90), band(100, 140)])).toEqual([
      [10, 50],
      [90, 140],
    ]);
    // A table at the start or the end of the selection too.
    expect(spans([tinted(10, 40), band(55, 80)])).toEqual([[40, 80]]);
    expect(spans([band(10, 30), tinted(45, 70)])).toEqual([[10, 45]]);
  });

  it('takes the first and the last band to the text of the blocks the selection starts and ends in', () => {
    expect(spans([tinted(10, 22), band(40, 60), band(70, 90), tinted(110, 125)])).toEqual([
      [22, 110],
    ]);
  });

  it('draws nothing past the first block a selection covers or the last', () => {
    expect(spans([band(40, 60)])).toEqual([[40, 60]]);
    expect(spans([band(10, 30), band(40, 60)])[0]?.[0]).toBe(10);
    expect(spans([band(10, 30), band(40, 60)])[0]?.[1]).toBe(60);
  });

  it('leaves a table away from every piece alone, and draws no band for it', () => {
    expect(spans([tinted(10, 40)])).toEqual([]);
    expect(spans([tinted(10, 40), tinted(40, 90)])).toEqual([]);
  });

  it('fills the space between two pieces tinted on their own, a band of its own', () => {
    // The text of the block the selection starts in, and a table below it.
    expect(spans([tinted(10, 22), tinted(40, 80)])).toEqual([[22, 40]]);
    // Two tables, and the table and the text of the block the selection ends in.
    expect(spans([tinted(10, 40), tinted(60, 90), tinted(110, 122)])).toEqual([
      [40, 60],
      [90, 110],
    ]);
    // With a band after the table, which goes on to the table's edge as well.
    expect(spans([tinted(10, 22), tinted(40, 80), band(100, 140)])).toEqual([
      [22, 40],
      [80, 140],
    ]);
  });
});
