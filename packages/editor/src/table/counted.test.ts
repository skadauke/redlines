// @vitest-environment happy-dom
// The rows of a table counted as they will be drawn, before they are (#1972): the lines of text a
// row is expected to fill from the column widths, and what CodeMirror's count of the rows not drawn
// is short by. happy-dom has no layout: the page's measures are stubs here, and the journey
// `scroll-steady.spec.ts` holds a page's length to what is drawn in WebKit.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { expectedRows } from '../text-size.ts';
import { recountLines, rowHeights, rowSize } from './counted.ts';
import { tablesOf } from './model.ts';
import {
  type Measured,
  rowLines,
  widthEnvironment,
  type WidthEnvironment,
  widthsOf,
} from './widths.ts';

/** Ten pixels a letter, and 16 of a cell's padding. */
const measure = (text: string): Measured => ({
  longestWord: Math.max(0, ...text.split(/\s+/).map((word) => word.length * 10)) + 16,
  longestLine: Math.max(0, ...text.split('\n').map((line) => line.length * 10)) + 16,
});

describe('the lines of text a row fills', () => {
  it('are its tallest cell’s, each wrapped at its spaces in its column’s room', () => {
    // Columns of 10 letters and of 30, past the padding.
    const widths = [116, 316];
    const long = 'word '.repeat(10).trim();
    const lines = rowLines(
      [
        ['Head', 'Head'],
        ['short', 'short'],
        [long, 'short'],
        ['two\nlines', 'short'],
      ],
      measure,
      widths,
    );
    expect(lines[0]).toBe(1);
    expect(lines[1]).toBe(1);
    // Two words of four letters and the space between them to a row of 10.
    expect(lines[2]).toBe(5);
    expect(lines[3]).toBe(2);
  });

  it('are the longest cell’s in the widest column too: the row is as tall as its tallest cell', () => {
    const lines = rowLines([['a', 'b '.repeat(40)]], measure, [116, 116]);
    expect(lines[0]).toBe(8);
  });

  it('counts a cell that fills its column, as the widest cell of a column does, at one line', () => {
    // 10 letters in a column of 10: a count from its letters would put it at more.
    expect(expectedRows(10, 10)).toBeGreaterThan(1);
    expect(rowLines([['abcdefghij']], measure, [116])).toEqual([1]);
    // A word wider than the column is broken where it reaches the edge.
    expect(rowLines([['abcdefghijk']], measure, [116])).toEqual([2]);
  });

  it('wraps a line at its spaces, where its letters would fill fewer rows', () => {
    // 13 letters to a row of 10 is two rows by either count; 20 letters fill two rows of 10, but
    // three words of six take a row each.
    expect(rowLines([['aaaaaa bbbbbb']], measure, [116])).toEqual([2]);
    expect(rowLines([['aaaaaa bbbbbb cccccc']], measure, [116])).toEqual([3]);
  });
});

describe('the heights the rows are counted at', () => {
  const open: Editor[] = [];
  afterEach(() => {
    for (const editor of open.splice(0)) editor.destroy();
    document.body.replaceChildren();
  });

  const stub: WidthEnvironment = {
    measure: () => measure,
    available: () => 432,
    signature: () => 'one',
  };

  async function load(doc: string): Promise<Editor> {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      extensions: [widthEnvironment.of(stub)],
    });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    // A frame, in which the view measures, and the microtask that dispatches what it found.
    await new Promise((resolve) => setTimeout(resolve, 40));
    return editor;
  }

  const SIZE = { head: 38, body: 45, line: 24, stacked: 34 };

  it('are each row’s lines at the heights of a header row, a body row and a line', async () => {
    const editor = await load(`Intro.\n\n| a | b |\n| - | - |\n| one | two |\n| three | four |\n`);
    const { state } = editor.view;
    const [table] = tablesOf(state);
    expect(widthsOf(state)[0]?.rows).toEqual([1, 1, 1]);
    expect(rowHeights(state, SIZE)).toEqual(table!.rows.map((row, i) => [row.from, i ? 45 : 38]));
  });

  it('count the room above the first row of a table right under a table', async () => {
    const editor = await load(
      `| a | b |\n| - | - |\n| one | two |\n\n| c | d |\n| - | - |\n| x | y |\n`,
    );
    const { state } = editor.view;
    expect(tablesOf(state)).toHaveLength(2);
    expect(rowHeights(state, SIZE).map(([, height]) => height)).toEqual([38, 45, 38 + 34, 45]);
  });

  it('count a row that wraps by its lines', async () => {
    const cell = 'word '.repeat(60).trim();
    const editor = await load(`| a | b |\n| - | - |\n| one | ${cell} |\n| two | short |\n`);
    const { state } = editor.view;
    const lines = widthsOf(state)[0]!.rows!;
    expect(lines[1]).toBeGreaterThan(1);
    expect(rowHeights(state, SIZE).map(([, height]) => height)).toEqual([
      38,
      45 + (lines[1]! - 1) * 24,
      45,
    ]);
  });

  it('counts a line whose widgets say another height anew', async () => {
    const editor = await load(`| a | b |\n| - | - |\n| one | two |\n`);
    // happy-dom's view has CodeMirror's height map, which this reaches into.
    expect(recountLines(editor.view)).toBe(true);
    expect(recountLines(editor.view)).toBe(true);
  });

  it('has no row heights where nothing is laid out', async () => {
    const editor = await load(`| a | b |\n| - | - |\n| one | two |\n`);
    expect(rowSize(editor.view)).toBeNull();
    // Nothing is counted then.
    expect(editor.view.contentDOM.querySelector('.rl-trow-count')).toBeNull();
  });
});
