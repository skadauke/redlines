// @vitest-environment happy-dom
// ⌫ and ⌦ on whole rows, whole columns or the whole table (design: tables, "Selecting cells", the
// table of actions; #1877): they delete them, with the operation Delete Row, Delete Column and Delete
// Table use, the format's refusal shown in the notice. Until #1877 the first key cleared the cells
// and only a second, on empty cells, deleted them (this file's name is from then). Any other
// rectangle of cells is cleared, and stays. Keystroke scripts with Track Changes off and on, each
// read in every decision order, and Undo taking the step back with its selection.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { findInPayload, newestView, parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { type Script, scriptRows, type Step } from '../blocks/script.ts';
import { createEditor, type Editor, redo, undo } from '../index.ts';
import { rectOf, whole } from './cells.ts';
import { isWidenedNotice } from '../tracked/intent.ts';

interface Row {
  name: string;
  doc: string;
  keys: Step[];
  off: Script['expect'];
  on: Script['expect'];
  others?: string;
}

const both = (rows: Row[]): Script[] =>
  rows.flatMap((row) =>
    [false, true].map((tc) => ({
      name: `${row.name}, Track Changes ${tc ? 'on' : 'off'}`,
      doc: row.doc,
      keys: row.keys,
      tc,
      expect: tc ? row.on : row.off,
      ...(row.others ? { others: row.others } : {}),
    })),
  );

const H = '| a | b | c |⏎| - | - | - |⏎';
const R1 = '| 11 | 12 | 13 |';
const R2 = '| 21 | 22 | 23 |';
const R3 = '| 31 | 32 | 33 |';
const BLANK = '|  |  |  |';
/** A table of three columns and three body rows: the first two as given, the last `R3`. */
const G = (r1: string, r2: string, r3 = R3) => `${H}${r1}⏎${r2}⏎${r3}`;
const WITHOUT = (...rows: string[]) => `${H}${rows.join('⏎')}`;

describe('⌫ and ⌦ on whole rows', () => {
  scriptRows(
    both([
      {
        name: '⌫ deletes a selected row, the caret in the row that is then there',
        doc: G(R1, '| [21 | 22 | 23] |'),
        keys: ['Backspace'],
        off: { file: WITHOUT(R1, R3), caret: `${H}${R1}⏎| ‸31 | 32 | 33 |` },
        on: {
          // The row is kept below the table, as a deleted row (format §3.7).
          file: `${WITHOUT(R1, R3)}⏎⏎<del row=2 | 21 | 22 | 23 |>`,
          newest: WITHOUT(R1, R3),
          original: G(R1, R2),
        },
      },
      {
        name: '⌦ does the same',
        doc: G(R1, '| [21 | 22 | 23] |'),
        keys: ['Delete'],
        off: { file: WITHOUT(R1, R3) },
        on: {
          file: `${WITHOUT(R1, R3)}⏎⏎<del row=2 | 21 | 22 | 23 |>`,
          newest: WITHOUT(R1, R3),
          original: G(R1, R2),
        },
      },
      {
        name: 'a row that is empty goes as one with text does',
        doc: G(R1, '| ‸ |  |  |'),
        keys: ['Ctrl-l', 'Backspace'],
        off: { file: WITHOUT(R1, R3), caret: `${H}${R1}⏎| ‸31 | 32 | 33 |` },
        on: { newest: WITHOUT(R1, R3), original: G(R1, BLANK) },
      },
      {
        name: 'a row with text in one cell goes with it',
        doc: G(R1, '| ‸ | 22 |  |'),
        keys: ['Ctrl-l', 'Backspace'],
        off: { file: WITHOUT(R1, R3) },
        on: { newest: WITHOUT(R1, R3), original: G(R1, '|  | 22 |  |') },
      },
      {
        name: 'two rows go together, the caret in the row after them',
        doc: `${H}${R1}⏎| [21 | 22 | 23 |⏎| 31 | 32 | 33] |⏎| 41 | 42 | 43 |`,
        keys: ['Backspace'],
        off: {
          file: WITHOUT(R1, '| 41 | 42 | 43 |'),
          caret: `${H}${R1}⏎| ‸41 | 42 | 43 |`,
        },
        on: {
          newest: WITHOUT(R1, '| 41 | 42 | 43 |'),
          original: `${H}${R1}⏎${R2}⏎${R3}⏎| 41 | 42 | 43 |`,
        },
      },
      {
        name: 'the last row: the caret goes to the row above',
        doc: G(R1, R2, '| [31 | 32 | 33] |'),
        keys: ['Backspace'],
        off: { file: WITHOUT(R1, R2), caret: `${H}${R1}⏎| ‸21 | 22 | 23 |` },
        on: { newest: WITHOUT(R1, R2), original: G(R1, R2) },
      },
      {
        name: 'the header alone: the first body row is the header',
        doc: `| [a | b | c] |⏎| - | - | - |⏎${R1}⏎${R2}`,
        keys: ['Delete'],
        off: { file: `${R1}⏎| - | - | - |⏎${R2}`, caret: `| ‸11 | 12 | 13 |⏎| - | - | - |⏎${R2}` },
        on: {
          file: `${R1}⏎| - | - | - |⏎${R2}⏎⏎<del row=0 | a | b | c |>`,
          newest: `${R1}⏎| - | - | - |⏎${R2}`,
          original: `${H}${R1}⏎${R2}`,
        },
      },
      {
        name: 'the header goes with the row after it: the next row is the header',
        doc: `| [a | b | c |⏎| - | - | - |⏎| 11 | 12 | 13] |⏎${R2}⏎${R3}`,
        keys: ['Backspace'],
        off: {
          file: `${R2}⏎| - | - | - |⏎${R3}`,
          caret: `| ‸21 | 22 | 23 |⏎| - | - | - |⏎${R3}`,
        },
        on: { newest: `${R2}⏎| - | - | - |⏎${R3}`, original: `${H}${R1}⏎${R2}⏎${R3}` },
      },
      {
        name: 'a row shorter than the header is deleted as any row is',
        doc: G(R1, '| [21 | 22] |'),
        keys: ['Backspace'],
        off: { file: WITHOUT(R1, R3) },
        on: { newest: WITHOUT(R1, R3), original: G(R1, '| 21 | 22 |') },
      },
      {
        name: 'a line break in a cell is kept in the row as it was',
        doc: G(R1, '| ‸<br> |  |  |'),
        keys: ['Ctrl-l', 'Backspace'],
        off: { file: WITHOUT(R1, R3) },
        on: { newest: WITHOUT(R1, R3), original: G(R1, '| <br> |  |  |') },
      },
    ]),
  );
});

describe('⌫ and ⌦ on whole columns', () => {
  /** Column b selected, from its header cell to its last cell. */
  const COL = '| a | [b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 | 23 |⏎| 31 | 32] | 33 |';
  const ORIGINAL = '| a | b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 | 23 |⏎| 31 | 32 | 33 |';
  const REMOVED = '| a | c |⏎| - | - |⏎| 11 | 13 |⏎| 21 | 23 |⏎| 31 | 33 |';
  scriptRows(
    both([
      {
        name: '⌫ deletes a selected column, the caret in the column that is then there',
        doc: COL,
        keys: ['Backspace'],
        off: { file: REMOVED, caret: REMOVED.replace('| 33 |', '| ‸33 |') },
        on: { newest: REMOVED, original: ORIGINAL },
      },
      {
        name: '⌦ does the same',
        doc: COL,
        keys: ['Delete'],
        off: { file: REMOVED },
        on: { newest: REMOVED, original: ORIGINAL },
      },
      {
        name: 'two columns go together',
        doc: '| [a | b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 | 23 |⏎| 31 | 32] | 33 |',
        keys: ['Backspace'],
        off: { file: '| c |⏎| - |⏎| 13 |⏎| 23 |⏎| 33 |' },
        on: { newest: '| c |⏎| - |⏎| 13 |⏎| 23 |⏎| 33 |', original: ORIGINAL },
      },
      {
        // The column's cells are the cells the rows have: the row that lacks one has no cell there to
        // clear. Track Changes writes the cell the row lacks first, plain, and then the column's
        // deletion (format §3.7, #1601).
        name: 'a column that one row lacks: deleted from the rows that have it, a deletion of the column when tracked',
        doc: '| a | b | [c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 |⏎| 31 | 32 | 33] |',
        keys: ['Backspace'],
        off: { file: '| a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22 |⏎| 31 | 32 |' },
        on: {
          // The key deletes the column, at the grain of a column: no replacement of the table.
          newest: '| a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22 |⏎| 31 | 32 |',
          // The cell written plain is in both versions, blank, as GFM reads the one the row lacked.
          original: '| a | b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 |  |⏎| 31 | 32 | 33 |',
        },
      },
      {
        name: 'the last columns go: the caret is in the one before',
        doc: '| a | [b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 | 23 |⏎| 31 | 32 | 33] |',
        keys: ['Backspace'],
        off: {
          file: '| a |⏎| - |⏎| 11 |⏎| 21 |⏎| 31 |',
          caret: '| a |⏎| - |⏎| 11 |⏎| 21 |⏎| ‸31 |',
        },
        on: { newest: '| a |⏎| - |⏎| 11 |⏎| 21 |⏎| 31 |', original: ORIGINAL },
      },
    ]),
  );
});

describe('⌫ and ⌦ on the whole table', () => {
  const AROUND = (table: string) => `Intro.⏎⏎${table}⏎⏎After.⏎`;
  const TEXT = '| a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22 |';
  const BLANKED = '|  |  |⏎| - | - |⏎|  |  |⏎|  |  |';
  scriptRows(
    both([
      {
        name: '⌫ deletes the table, the caret where it was',
        doc: AROUND('| [a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22] |'),
        keys: ['Backspace'],
        off: { file: 'Intro.⏎⏎After.⏎', caret: 'Intro.⏎⏎‸After.⏎' },
        on: { newest: 'Intro.⏎⏎After.⏎', original: AROUND(TEXT) },
      },
      {
        name: '⌦ does the same',
        doc: AROUND('| [a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22] |'),
        keys: ['Delete'],
        off: { file: 'Intro.⏎⏎After.⏎' },
        on: { newest: 'Intro.⏎⏎After.⏎', original: AROUND(TEXT) },
      },
      {
        name: 'a table that ends the document: the caret goes to the end of the text before it',
        doc: 'Intro.⏎⏎| [a | b |⏎| - | - |⏎| 11 | 12 |⏎| 21 | 22] |⏎',
        keys: ['Backspace'],
        off: { file: 'Intro.⏎', caret: 'Intro.‸⏎' },
        on: { newest: 'Intro.⏎', original: `Intro.⏎⏎${TEXT}⏎` },
      },
      {
        name: 'a table that is empty goes as one with text does',
        doc: AROUND('| ‸ |  |⏎| - | - |⏎|  |  |⏎|  |  |'),
        keys: ['Mod-a', 'Backspace'],
        off: { file: 'Intro.⏎⏎After.⏎' },
        on: { newest: 'Intro.⏎⏎After.⏎', original: AROUND(BLANKED) },
      },
      {
        name: 'a table with text in one cell goes with it',
        doc: AROUND('| ‸ |  |⏎| - | - |⏎|  | 12 |⏎|  |  |'),
        keys: ['Mod-a', 'Backspace'],
        off: { file: 'Intro.⏎⏎After.⏎' },
        on: {
          newest: 'Intro.⏎⏎After.⏎',
          original: AROUND('|  |  |⏎| - | - |⏎|  | 12 |⏎|  |  |'),
        },
      },
      {
        name: 'a table of a header alone is deleted, the caret where it was',
        doc: AROUND('| [a | b] |⏎| - | - |'),
        keys: ['Backspace'],
        off: { file: 'Intro.⏎⏎After.⏎', caret: 'Intro.⏎⏎‸After.⏎' },
        on: { newest: 'Intro.⏎⏎After.⏎', original: AROUND('| a | b |⏎| - | - |') },
      },
    ]),
  );
});

describe('what ⌫ only clears', () => {
  const P = '| a | b | c |⏎| - | - | - |⏎| 11 | [12 | 13 |⏎| 21 | 22] | 23 |⏎| 31 | 32 | 33 |';
  const CLEARED = '| a | b | c |⏎| - | - | - |⏎| 11 |  | 13 |⏎| 21 |  | 23 |⏎| 31 | 32 | 33 |';
  scriptRows(
    both([
      {
        name: 'cells that are no whole rows or columns are cleared, again and again, never deleted',
        doc: P,
        keys: ['Backspace', 'Backspace', 'Delete'],
        off: { file: CLEARED },
        on: { newest: CLEARED },
      },
      {
        name: 'the caret in one cell is the editor’s own ⌫: emptying the row’s last text deletes no row',
        doc: G(R1, '|  | 22‸ |  |'),
        keys: ['Backspace', 'Backspace', 'Backspace'],
        off: { file: G(R1, BLANK) },
        on: { newest: G(R1, BLANK), original: G(R1, '|  | 22 |  |') },
      },
      {
        name: 'text selected inside one cell is the editor’s own ⌫ too: no row goes with it',
        doc: G(R1, '| [21] |  |  |'),
        keys: ['Backspace', 'Backspace'],
        off: { file: G(R1, BLANK) },
        on: { newest: G(R1, BLANK), original: G(R1, '| 21 |  |  |') },
      },
    ]),
  );
});

describe('your own pending changes in what goes', () => {
  scriptRows(
    both([
      {
        name: 'your own insertion in the row is just gone: the deletion keeps the row as it was',
        doc: G(R1, '| [21<ins>x</ins> | 22 | 23] |'),
        keys: ['Backspace'],
        off: { file: WITHOUT(R1, R3) },
        on: { newest: WITHOUT(R1, R3), original: G(R1, R2) },
      },
      {
        name: 'your own new row goes outright: nothing is kept of it',
        doc: '| a | b |⏎| - | - |⏎| 1 | 2‸ |',
        keys: ['Tab', 'Ctrl-l', 'Backspace'],
        off: { file: '| a | b |⏎| - | - |⏎| 1 | 2 |', caret: '| a | b |⏎| - | - |⏎| ‸1 | 2 |' },
        on: {
          file: '| a | b |⏎| - | - |⏎| 1 | 2 |',
          newest: '| a | b |⏎| - | - |⏎| 1 | 2 |',
          original: '| a | b |⏎| - | - |⏎| 1 | 2 |',
        },
      },
    ]),
  );
});

describe('another person’s pending change in what goes (rules 3 and 6)', () => {
  // Their change stays theirs with Track Changes on, in the old text of a replacement of the table
  // (format §3.12); with it off the rows, columns and table go with what is pending in them.
  scriptRows(
    both([
      {
        name: 'a row',
        doc: G(R1, '| ‸<del 21> | <del 22> | <del 23> |'),
        keys: ['Ctrl-l', 'Backspace'],
        others: 'bo',
        off: { newest: WITHOUT(R1, R3) },
        on: {
          // Their change stays theirs, in the old text of a replacement of the table.
          newest: `${WITHOUT(R1, R3)}⏎`,
          original: G(R1, R2),
        },
      },
      {
        name: 'a row, with an insertion of theirs in a cell',
        doc: G(R1, '| ‸<ins>x</ins> |  |  |'),
        keys: ['Ctrl-l', 'Backspace'],
        others: 'bo',
        off: { newest: WITHOUT(R1, R3) },
        // Their insertion is in the old text of a replacement of the table, pending as it was.
        on: { newest: `${WITHOUT(R1, R3)}⏎`, original: G(R1, '|  |  |  |') },
      },
      {
        name: 'a column',
        doc: '| a | [b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | <del 22> | 23 |⏎| 31 | 32] | 33 |',
        keys: ['Backspace'],
        others: 'bo',
        off: { newest: '| a | c |⏎| - | - |⏎| 11 | 13 |⏎| 21 | 23 |⏎| 31 | 33 |' },
        // Their deletion is in the old text of a replacement of the table.
        on: {
          newest: '| a | c |⏎| - | - |⏎| 11 | 13 |⏎| 21 | 23 |⏎| 31 | 33 |⏎',
          original:
            '| a | b | c |⏎| - | - | - |⏎| 11 | 12 | 13 |⏎| 21 | 22 | 23 |⏎| 31 | 32 | 33 |',
        },
      },
      {
        name: 'a table',
        doc: 'Intro.⏎⏎| ‸ |  |⏎| - | - |⏎|  | <del 12> |⏎|  |  |⏎⏎After.⏎',
        keys: ['Mod-a', 'Backspace'],
        others: 'bo',
        off: { newest: 'Intro.⏎⏎After.⏎' },
        on: {
          newest: 'Intro.⏎⏎After.⏎',
          original: 'Intro.⏎⏎|  |  |⏎| - | - |⏎|  | 12 |⏎|  |  |⏎⏎After.⏎',
        },
      },
    ]),
  );
});

describe('what refuses ⌫ (rule 2)', () => {
  const LEDGER = (ids: string[]) =>
    `<!-- redlines⏎version: 1⏎marks:⏎${ids.map((id) => `  ${id}: {by: bo, at: 2026-11-01T10:00Z}⏎`).join('')}-->⏎`;
  const COLUMN = `<!--del m2bd col=2 \\| c \\\\n \\| - \\\\n \\| 3 \\\\n \\| 4-->⏎⏎${LEDGER(['m2bd'])}`;
  const ROW = `<!--del g5nb row=2 \\| 3 \\| 4 \\|-->⏎⏎${LEDGER(['g5nb'])}`;
  scriptRows(
    both([
      {
        name: 'a row, while a column is pending deleted',
        doc: `| a | b |⏎| - | - |⏎| 1 | 2 |⏎| ‸ |  |⏎⏎${COLUMN}`,
        keys: ['Ctrl-l', 'Backspace'],
        off: { refusal: 'Accept or reject the column changes in this table first.' },
        on: { refusal: 'Accept or reject the column changes in this table first.' },
      },
      {
        name: 'a column, while a row is pending deleted (plain: refused; tracked: widened)',
        doc: `| a | [b | c |⏎| - | - | - |⏎| 1 | 2 | 3 |⏎| 5 | 6] | 7 |⏎⏎${ROW}`,
        keys: ['Backspace'],
        off: { refusal: 'Accept or reject the row changes in this table first.' },
        // With Track Changes on the key writes a replacement of the table, which keeps the
        // pending row deletion in its old text.
        on: {
          newest: '| a | c |⏎| - | - |⏎| 1 | 3 |⏎| 5 | 7 |⏎⏎',
          original: '| a | b | c |⏎| - | - | - |⏎| 1 | 2 | 3 |⏎| 3 | 4 |⏎| 5 | 6 | 7 |⏎',
        },
      },
    ]),
  );
});

describe('in an editor', () => {
  const open: Editor[] = [];
  const notices: string[] = [];
  afterEach(() => {
    notices.length = 0;
    for (const editor of open.splice(0)) editor.destroy();
    document.body.replaceChildren();
  });

  function mount(doc: string, tracking: boolean): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking,
      onNotice: (message) => {
        if (!isWidenedNotice(message)) notices.push(message);
      },
    });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    return editor;
  }
  const press = (editor: Editor, key: string, init: KeyboardEventInit = {}) => {
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    return runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
      'editor',
    );
  };
  const selection = (editor: Editor) => {
    const { anchor, head } = editor.view.state.selection.main;
    return [anchor, head];
  };

  const DOC = '| a | b |\n| - | - |\n| 11 | 12 |\n| 21 | 22 |\n| 31 | 32 |\n';

  // A held ⌦ (#473): the repeats that follow the deletion of the rows don't eat the next row's text.
  for (const tracking of [false, true]) {
    it(`a held ⌦ stops when it has deleted the rows, and a pressed ⌦ after it is a character's, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = mount(DOC, tracking);
      editor.view.dispatch({
        selection: { anchor: DOC.indexOf('21'), head: DOC.indexOf('22') + 2 },
      });
      const key = (type: 'keydown' | 'keyup', repeat: boolean) => {
        forceParsing(editor.view, editor.view.state.doc.length, 10_000);
        editor.view.contentDOM.dispatchEvent(
          new KeyboardEvent(type, { key: 'Delete', repeat, bubbles: true, cancelable: true }),
        );
      };
      key('keydown', false); // deletes the rows
      const deleted = editor.getDoc();
      expect(newestView(deleted).text).toBe('| a | b |\n| - | - |\n| 11 | 12 |\n| 31 | 32 |\n');
      key('keydown', true); // the key is held: nothing more is deleted
      key('keydown', true);
      expect(editor.getDoc(), 'the repeats leave the next row alone').toBe(deleted);
      key('keyup', false);
      // Pressed again, it is a character's, as in any cell.
      key('keydown', false);
      expect(editor.getDoc(), 'a new press deletes a character').not.toBe(deleted);
    });
  }

  for (const tracking of [false, true]) {
    const mode = `Track Changes ${tracking ? 'on' : 'off'}`;

    it(`Undo takes the deleted rows back with the selection they were deleted with, ${mode}`, () => {
      const editor = mount(DOC, tracking);
      const anchor = DOC.indexOf('21');
      const head = DOC.indexOf('22') + 2;
      editor.view.dispatch({ selection: { anchor, head } });
      press(editor, 'Backspace');
      const deleted = editor.getDoc();
      expect(newestView(deleted).text).toBe('| a | b |\n| - | - |\n| 11 | 12 |\n| 31 | 32 |\n');
      // Tracked, the row is a deleted row, kept below the table (format §3.7).
      expect(parse(deleted).marks.map((mark) => mark.payload)).toEqual(
        tracking ? ['row=2 | 21 | 22 |'] : [],
      );
      expect(editor.getUiState().undo).toBe('Delete Row');
      // One step: a single Undo gives the row back, the rectangle selected as it was.
      expect(undo(editor.view)).toBe(true);
      expect(editor.getDoc()).toBe(DOC);
      expect(selection(editor)).toEqual([anchor, head]);
      const rect = rectOf(editor.view.state);
      expect(rect && whole(rect)).toBe('row');
      expect(redo(editor.view)).toBe(true);
      expect(editor.getDoc()).toBe(deleted);
    });

    it(`Undo takes a deleted column back with the selection it had, ${mode}`, () => {
      const editor = mount(DOC, tracking);
      const anchor = DOC.indexOf('| b') + 2;
      const head = DOC.indexOf('32') + 2;
      editor.view.dispatch({ selection: { anchor, head } });
      const rect = rectOf(editor.view.state);
      expect(rect && whole(rect)).toBe('column');
      press(editor, 'Delete');
      expect(newestView(editor.getDoc()).text).toBe('| a |\n| - |\n| 11 |\n| 21 |\n| 31 |\n');
      expect(parse(editor.getDoc()).marks.map((mark) => mark.payload?.slice(0, 5))).toEqual(
        tracking ? ['col=2'] : [],
      );
      expect(editor.getUiState().undo).toBe('Delete Column');
      undo(editor.view);
      expect(editor.getDoc()).toBe(DOC);
      expect(selection(editor)).toEqual([anchor, head]);
    });

    it(`Undo takes a deleted table back with the selection it had, ${mode}`, () => {
      const doc = `Intro.\n\n${DOC}\nAfter.\n`;
      const editor = mount(doc, tracking);
      editor.view.dispatch({
        selection: { anchor: doc.indexOf('| a') + 2, head: doc.indexOf('32') + 2 },
      });
      const start = selection(editor);
      press(editor, 'Backspace');
      expect(newestView(editor.getDoc()).text).toBe('Intro.\n\nAfter.\n');
      expect(editor.getUiState().undo).toBe('Delete Table');
      undo(editor.view);
      expect(editor.getDoc()).toBe(doc);
      expect(selection(editor)).toEqual(start);
      const rect = rectOf(editor.view.state);
      expect(rect && whole(rect)).toBe('table');
    });
  }

  it('writes nothing when the format refuses, and keeps the rows selected', () => {
    // Rule 2: a column pending deleted keeps its cells, and a row that went would leave it one too many.
    const marker = '<!--del m2bd col=2 \\| c \\\\n \\| - \\\\n \\| 3 \\\\n \\| 4-->';
    const ledger =
      '<!-- redlines\nversion: 1\nmarks:\n  m2bd: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
    const doc = `| a | b |\n| - | - |\n| 1 | 2 |\n|  |  |\n\n${marker}\n\n${ledger}`;
    for (const tracking of [false, true]) {
      notices.length = 0;
      const editor = mount(doc, tracking);
      editor.view.dispatch({ selection: { anchor: doc.indexOf('|  |  |') + 2 } });
      press(editor, 'l', { ctrlKey: true });
      const start = selection(editor);
      expect(rectOf(editor.view.state)).not.toBeNull();
      press(editor, 'Backspace');
      expect(notices).toEqual(['Accept or reject the column changes in this table first.']);
      expect(editor.getDoc()).toBe(doc);
      expect(selection(editor)).toEqual(start);
      expect(editor.getUiState().undo).toBeNull();
    }
  });

  it('keeps a place for a comment in a row that goes', () => {
    const ledger =
      '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  c8d2:\n    by: bo\n    at: 2026-11-01T10:00Z\n    text: |-\n      Why?\n-->\n';
    const doc = `| a | b |\n| - | - |\n| 11 | 12 |\n|  | <!--cmt c8d2--> |\n${ledger}`;
    for (const tracking of [false, true]) {
      const editor = mount(doc, tracking);
      editor.view.dispatch({ selection: { anchor: doc.indexOf('|  |') + 2 } });
      press(editor, 'l', { ctrlKey: true });
      const rect = rectOf(editor.view.state);
      expect(rect && whole(rect)).toBe('row');
      press(editor, 'Backspace');
      expect(notices).toEqual([]);
      expect(newestView(editor.getDoc()).text.startsWith('| a | b |\n| - | - |\n| 11 | 12 |')).toBe(
        true,
      );
      expect(newestView(editor.getDoc()).text).not.toContain('|  |');
      // With Track Changes on the comment stays in the row's deletion until it is decided (format
      // §3.7, rule 4); with it off it is a point where the row was.
      const read = parse(editor.getDoc());
      const kept = tracking ? findInPayload(read, 'c8d2') !== undefined : false;
      expect(read.marks.some((mark) => mark.id === 'c8d2') || kept).toBe(true);
    }
  });

  it('deletes the rows in Clean, Simple and Redlines alike, tracked', () => {
    for (const view of ['clean', 'simple', 'redlines'] as const) {
      const editor = mount(DOC, true);
      editor.setViewMode(view);
      editor.view.dispatch({
        selection: { anchor: DOC.indexOf('21'), head: DOC.indexOf('22') + 2 },
      });
      press(editor, 'Backspace');
      expect(newestView(editor.getDoc()).text, view).toBe(
        '| a | b |\n| - | - |\n| 11 | 12 |\n| 31 | 32 |\n',
      );
      expect(
        parse(editor.getDoc()).marks.map((mark) => mark.payload),
        view,
      ).toEqual(['row=2 | 21 | 22 |']);
    }
  });

  it('writes the file’s own line breaks, and rejecting the deletion gives every byte back', () => {
    const crlf =
      'Intro.\r\n\r\n| a | b |\r\n| - | - |\r\n| 11 | 12 |\r\n| 21 | 22 |\r\n\r\nAfter.\r\n';
    for (const [from, to] of [
      [crlf.indexOf('21'), crlf.indexOf('22') + 2],
      [crlf.indexOf('| a') + 2, crlf.indexOf('22') + 2],
    ] as const) {
      const editor = mount(crlf, true);
      editor.view.dispatch({ selection: { anchor: from, head: to } });
      press(editor, 'Backspace');
      const after = editor.getDoc();
      expect(after).not.toBe(crlf);
      // Every line break the file has is the file's own, a CR and an LF.
      expect(after.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
      for (let step = 0; step < 10; step++) {
        const mark = parse(editor.getDoc()).marks.find((m) => m.kind === 'del');
        if (!mark) break;
        editor.reject(mark.id);
      }
      expect(editor.getDoc()).toBe(crlf);
    }
  });

  it('deletes a long table’s column with one key, with Track Changes off and on', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `| r${i} | s${i} | t${i} |`);
    const doc = `| a | b | c |\n| - | - | - |\n${rows.join('\n')}\n`;
    for (const tracking of [false, true]) {
      const editor = mount(doc, tracking);
      editor.view.dispatch({
        selection: { anchor: doc.indexOf('| b |') + 2, head: doc.indexOf('s299') + 4 },
      });
      const rect = rectOf(editor.view.state);
      expect(rect && whole(rect)).toBe('column');
      press(editor, 'Backspace');
      const lines = newestView(editor.getDoc()).text.split('\n');
      expect(lines[0]).toBe('| a | c |');
      expect(lines[301]).toBe('| r299 | t299 |');
    }
  }, 60_000);
});
