// @vitest-environment happy-dom
// The rows of a table counted as they will be drawn, before they are (#1972): the lines of text a
// row is expected to fill from the column widths, and what CodeMirror's count of the rows not drawn
// is short by. happy-dom has no layout: the page's measures are stubs here, and the journey
// `scroll-steady.spec.ts` holds a page's length to what is drawn in WebKit.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { expectedRows } from '../text-size.ts';
import { rowSize, shortBy } from './counted.ts';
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
  it('are its tallest cell’s, each wrapped in its column’s room', () => {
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
    // 49 letters in a row of 10, as CodeMirror counts a line's rows.
    expect(lines[2]).toBeCloseTo(expectedRows(long.length, 10), 6);
    expect(lines[2]).toBeGreaterThan(4);
    expect(lines[3]).toBe(2);
  });

  it('are the longest cell’s in the widest column too: the row is as tall as its tallest cell', () => {
    const lines = rowLines([['a', 'b '.repeat(40)]], measure, [116, 116]);
    expect(lines[0]).toBeCloseTo(expectedRows(80, 10), 6);
  });
});

describe('what the rows not drawn are short by', () => {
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

  const SIZE = { head: 38, body: 45, line: 24 };

  it('is each row as it will be drawn less what CodeMirror counts it at', async () => {
    const editor = await load(`Intro.\n\n| a | b |\n| - | - |\n| one | two |\n| three | four |\n`);
    const { state } = editor.view;
    const [table] = tablesOf(state);
    expect(widthsOf(state)[0]?.rows).toEqual([1, 1, 1]);
    const short = shortBy(
      state,
      SIZE,
      () => 27,
      () => false,
    );
    expect(short.get(table!.id)).toBe(38 - 27 + 2 * (45 - 27));
  });

  it('counts a row that wraps by its lines, and a drawn row as it is measured', async () => {
    const cell = 'word '.repeat(60).trim();
    const editor = await load(`| a | b |\n| - | - |\n| one | ${cell} |\n| two | short |\n`);
    const { state } = editor.view;
    const [table] = tablesOf(state);
    const lines = widthsOf(state)[0]!.rows!;
    expect(lines[1]).toBeGreaterThan(1);
    const drawn = table!.rows[2]!.from;
    const short = shortBy(
      state,
      SIZE,
      () => 27,
      (at) => at === drawn,
    );
    expect(short.get(table!.id)).toBe(Math.round(38 - 27 + 45 + (lines[1]! - 1) * 24 - 27));
  });

  it('is nothing where the rows are counted as tall as they are drawn, or are all drawn', async () => {
    const editor = await load(`| a | b |\n| - | - |\n| one | two |\n`);
    const { state } = editor.view;
    expect(
      shortBy(
        state,
        SIZE,
        () => 60,
        () => false,
      ).size,
    ).toBe(0);
    expect(
      shortBy(
        state,
        SIZE,
        () => 27,
        () => true,
      ).size,
    ).toBe(0);
  });

  it('has no row heights where nothing is laid out', async () => {
    const editor = await load(`| a | b |\n| - | - |\n| one | two |\n`);
    expect(rowSize(editor.view)).toBeNull();
    // Nothing is counted then, and nothing is drawn in the table.
    expect(editor.view.contentDOM.querySelector('.rl-tbl-count')).toBeNull();
  });
});
