// Table editing, as commands of the registry (design: tables, "Rows and columns"): the Table menu
// and the keys that go with its items. The table itself, its layout, its keys and its pointer are the
// editor core's (`packages/editor/src/table`), because a table is source text that the caret has to
// step through; this plugin holds what a menu draws. Insert Row Below is the first of them, and the
// others join it as rows and columns can be selected, moved and deleted.

import {
  alignCols,
  alignReason,
  caretAlign,
  colTitles,
  type Editor,
  twinAt,
  type EditorCommand,
  deleteCols,
  deleteColsReason,
  deleteRows,
  deleteRowsReason,
  deleteTable,
  headInTable,
  insertCols,
  insertRows,
  moveCols,
  moveColsReason,
  moveRows,
  moveRowsReason,
  NOT_IN_TABLE,
  rowTitles,
  selectRect,
  type TableScope,
} from '@redlines/editor';
import type { Plugin } from '@redlines/plugin-api';
import { tableGrips } from './grips.ts';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** The alignments a column has, as commands. */
const ALIGNS = [
  { id: 'table.alignLeft', title: 'Align Left', align: 'left', shortcut: 'Mod-l' },
  { id: 'table.alignCenter', title: 'Align Center', align: 'center', shortcut: 'Mod-e' },
  { id: 'table.alignRight', title: 'Align Right', align: 'right', shortcut: 'Mod-r' },
  { id: 'table.alignDefault', title: 'Default Alignment', align: '', shortcut: undefined },
] as const;

/** Why a command of the Table menu is disabled with the caret outside a table. */
const inTable = (state: EditorState): string | undefined =>
  headInTable(state) ? undefined : NOT_IN_TABLE;

/**
 * Registers the Table menu's commands and returns a function that takes them out again. Register
 * before the menu bar is drawn, as every plugin with commands does.
 */
export function createTables(editor: Editor, options: { tooltipMs?: number } = {}): () => void {
  const removeGrips = editor.addExtension(tableGrips(options));
  const select = (
    id: string,
    title: string,
    scope: TableScope,
    shortcut?: string,
  ): EditorCommand => ({
    id,
    title,
    ...(shortcut ? { shortcut, keyFallsThrough: true } : {}),
    menu: 'table',
    group: 'select',
    disabledReason: inTable,
    run: (target) => selectRect(target.view, scope),
  });
  /** A command on the rows the selection touches: its title counts them. Outside a table its key is
   * the editor's own (⌥↑ moves a line, ⌘↩ ends a block). */
  const row = (
    id: string,
    title: (state: EditorState) => string,
    shortcut: string,
    run: (view: EditorView) => boolean,
    group = 'rows',
    disabledReason: (state: EditorState) => string | undefined = inTable,
  ): EditorCommand => ({
    id,
    title,
    shortcut,
    // A command with more reasons than the caret outside a table (a move at the edge, the last row)
    // is disabled there, and in a table its key stays the table's, and says why.
    keyFallsThrough:
      disabledReason === inTable
        ? true
        : (state) =>
            !headInTable(state) && twinAt(state, state.selection.main.head)?.kind !== 'table',
    menu: 'table',
    group,
    structure: ['table'],
    disabledReason,
    run: (target) => run(target.view),
  });
  const commands: EditorCommand[] = [
    row('table.insertRowAbove', rowTitles.insertAbove, 'Alt-Mod-ArrowUp', (view) =>
      insertRows(view, true),
    ),
    // ⌘↩ is the editor's own key for the same, which in a table inserts the rows too.
    row('table.insertRowBelow', rowTitles.insertBelow, 'Alt-Mod-ArrowDown', (view) =>
      insertRows(view, false),
    ),
    row(
      'table.deleteRow',
      rowTitles.delete,
      'Alt-Mod-Backspace',
      deleteRows,
      'rows',
      deleteRowsReason,
    ),
    row(
      'table.moveRowUp',
      rowTitles.moveUp,
      'Alt-ArrowUp',
      (view) => moveRows(view, true),
      'move',
      (state) => moveRowsReason(state, true),
    ),
    row(
      'table.moveRowDown',
      rowTitles.moveDown,
      'Alt-ArrowDown',
      (view) => moveRows(view, false),
      'move',
      (state) => moveRowsReason(state, false),
    ),
    row(
      'table.insertColumnLeft',
      colTitles.insertLeft,
      'Alt-Mod-ArrowLeft',
      (view) => insertCols(view, true),
      'columns',
    ),
    row(
      'table.insertColumnRight',
      colTitles.insertRight,
      'Alt-Mod-ArrowRight',
      (view) => insertCols(view, false),
      'columns',
    ),
    row(
      'table.deleteColumn',
      colTitles.delete,
      'Ctrl-Meta-Backspace',
      deleteCols,
      'columns',
      deleteColsReason,
    ),
    // The whole table has no default key: ⌫ on a table whose cells are empty is its keyboard path.
    {
      id: 'table.deleteTable',
      title: 'Delete Table',
      structure: ['table'],
      menu: 'table',
      group: 'columns',
      disabledReason: inTable,
      run: (target) => deleteTable(target.view),
    },
    // Moving columns has no default key: Alt with the arrows is the word and the row.
    {
      id: 'table.moveColumnLeft',
      title: colTitles.moveLeft,
      structure: ['table'],
      menu: 'table',
      group: 'move',
      disabledReason: (state) => moveColsReason(state, true),
      run: (target) => moveCols(target.view, true),
    },
    {
      id: 'table.moveColumnRight',
      title: colTitles.moveRight,
      structure: ['table'],
      menu: 'table',
      group: 'move',
      disabledReason: (state) => moveColsReason(state, false),
      run: (target) => moveCols(target.view, false),
    },
    // The selected columns' alignment, checked for the caret's column. ⌘L, ⌘E and ⌘R, the keys
    // that align a paragraph in Word and a selected picture here, align the columns (#1884): a
    // table's alignment is its columns'. Outside a table the keys are another's (⌘E is Use Selection
    // for Find).
    ...ALIGNS.map(({ id, title, align, shortcut }): EditorCommand => ({
      id,
      title,
      ...(shortcut ? { shortcut, keyWhere: headInTable } : {}),
      structure: ['table'],
      menu: 'table',
      group: 'align',
      disabledReason: (state) => alignReason(state, align),
      isActive: (state) => caretAlign(state) === align,
      run: (target) => alignCols(target.view, align),
    })),
    select('table.selectCell', 'Select Cell', 'cell'),
    // Select line's key (⌃L on a Mac, Alt+L elsewhere, CodeMirror's) selects the row in a table.
    // Not Ctrl+L away from a Mac: that is ⌘L there, Align Left (#1884).
    select('table.selectRow', 'Select Row', 'row', MAC ? 'Ctrl-l' : 'Alt-l'),
    select('table.selectColumn', 'Select Column', 'column'),
    select('table.selectTable', 'Select Table', 'table'),
  ];
  const removeCommands = editor.commands.register(commands);
  return () => {
    removeCommands();
    removeGrips();
  };
}

export const plugin: Plugin = {
  manifest: {
    id: 'redlines.tables',
    name: 'Tables',
    version: '0.0.0',
    needs: ['document:read', 'document:edit'],
    contributes: {
      commands: [
        { id: 'table.insertRowAbove', title: 'Insert Row Above', shortcut: 'Alt-Mod-ArrowUp' },
        { id: 'table.insertRowBelow', title: 'Insert Row Below', shortcut: 'Alt-Mod-ArrowDown' },
        { id: 'table.deleteRow', title: 'Delete Row', shortcut: 'Alt-Mod-Backspace' },
        { id: 'table.moveRowUp', title: 'Move Row Up', shortcut: 'Alt-ArrowUp' },
        { id: 'table.moveRowDown', title: 'Move Row Down', shortcut: 'Alt-ArrowDown' },
        {
          id: 'table.insertColumnLeft',
          title: 'Insert Column Left',
          shortcut: 'Alt-Mod-ArrowLeft',
        },
        {
          id: 'table.insertColumnRight',
          title: 'Insert Column Right',
          shortcut: 'Alt-Mod-ArrowRight',
        },
        { id: 'table.deleteColumn', title: 'Delete Column', shortcut: 'Ctrl-Meta-Backspace' },
        { id: 'table.deleteTable', title: 'Delete Table' },
        { id: 'table.moveColumnLeft', title: 'Move Column Left' },
        { id: 'table.moveColumnRight', title: 'Move Column Right' },
        { id: 'table.alignLeft', title: 'Align Left', shortcut: 'Mod-l' },
        { id: 'table.alignCenter', title: 'Align Center', shortcut: 'Mod-e' },
        { id: 'table.alignRight', title: 'Align Right', shortcut: 'Mod-r' },
        { id: 'table.alignDefault', title: 'Default Alignment' },
        { id: 'table.selectCell', title: 'Select Cell' },
        { id: 'table.selectRow', title: 'Select Row', shortcut: MAC ? 'Ctrl-l' : 'Alt-l' },
        { id: 'table.selectColumn', title: 'Select Column' },
        { id: 'table.selectTable', title: 'Select Table' },
      ],
    },
  },
  activate: (context) => createTables(context.editor as Editor),
};
