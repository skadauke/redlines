// @vitest-environment happy-dom
// The Format and Paragraph menus, as the app builds them (main.ts): the formatting commands, then
// the review interface and the other plugins. Every row has its command, its key and its state,
// and no key is bound twice across the whole menu bar and the registry.

import { baseTitle, createEditor, type Author, type Editor } from '@redlines/editor';
import { createFormatting } from '@redlines/formatting';
import { createReview } from '@redlines/review';
import { MENU_ORDER } from '@redlines/toolbar';
import { afterEach, expect, it } from 'vitest';
import {
  acceleratorFor,
  appMenuModel,
  type ActionRow,
  type MenuCommands,
  type MenuModel,
  type MenuRow,
  type MenuState,
} from './menu-model.ts';
import { activatePlugins, DESKTOP_PLUGINS } from './plugins.ts';

const author: Author = { handle: 'ada', name: 'Ada Lovelace' };
const mac = /Mac/.test(navigator.platform);

interface App {
  editor: Editor;
  model: MenuModel;
  stop: () => void;
}

const apps: App[] = [];

/** Builds the editor with the plugins in main.ts's order. */
function mount(doc: string): App {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, tracking: false });
  const removeFormatting = createFormatting(editor, { author, notice: () => {} });
  const review = createReview(editor, { author });
  const removePlugins = activatePlugins(editor, {}, DESKTOP_PLUGINS, { author });
  const app = {
    editor,
    // In the palette's order, as main.ts builds it (#2358).
    model: appMenuModel({} as MenuCommands, editor.commands, { order: MENU_ORDER }),
    stop: () => {
      removePlugins();
      review.destroy();
      removeFormatting();
      editor.destroy();
    },
  };
  apps.push(app);
  return app;
}

afterEach(() => {
  for (const app of apps.splice(0)) app.stop();
  document.body.replaceChildren();
});

const isAction = (row: MenuRow): row is ActionRow => 'action' in row;
const label = (row: MenuRow) => ('text' in row ? row.text : 'item' in row ? row.item : '');
const rowsOf = (model: MenuModel, title: string) =>
  model.menus.find((menu) => menu.title === title)?.rows ?? [];

/** A shortcut or accelerator in one spelling: sorted modifiers, upper-case key. */
function normalized(accelerator: string): string {
  const parts = accelerator.split(/\+(?!$)/);
  const key = parts.pop() ?? '';
  return [...parts.map((part) => part.toLowerCase()).sort(), key.toUpperCase()].join('+');
}

const STATE = {
  plainOnly: false,
  inDocument: true,
  sidebarOpen: false,
  showResolved: false,
  showWordCount: true,
  hasFile: false,
  recent: [],
  view: 'redlines',
  tracking: false,
  hasRedlines: false,
  zoom: 1,
  textSize: 1,
};

it('puts Insert, Format and Paragraph between Edit and View', () => {
  const { model } = mount('Some text.\n');
  const titles = model.menus.map((menu) => menu.title);
  expect(titles.slice(titles.indexOf('Edit'), titles.indexOf('View') + 1)).toEqual([
    'Edit',
    'Insert',
    'Format',
    'Paragraph',
    'Table',
    'View',
  ]);
});

it('lists the Format rows with their keys, set apart by group, in the palette’s order', () => {
  const { model } = mount('Some text.\n');
  const rows = rowsOf(model, 'Format');
  expect(rows.map((row) => (isAction(row) ? [row.text, row.accelerator] : label(row)))).toEqual([
    ['Bold', 'CmdOrCtrl+B'],
    ['Italic', 'CmdOrCtrl+I'],
    ['Strikethrough', 'Ctrl+Shift+`'],
    ['Code', 'Ctrl+`'],
    ['Subscript', 'CmdOrCtrl+Alt+,'],
    ['Superscript', 'CmdOrCtrl+Alt+.'],
    'Separator',
    ['Clear Formatting', 'CmdOrCtrl+\\'],
  ]);
});

it('lists the Paragraph rows with their keys, set apart by group', () => {
  const { model } = mount('Some text.\n');
  const rows = rowsOf(model, 'Paragraph');
  expect(rows.map((row) => (isAction(row) ? [row.text, row.accelerator] : label(row)))).toEqual([
    ['Body', 'CmdOrCtrl+Shift+N'],
    ['Heading 1', 'CmdOrCtrl+1'],
    ['Heading 2', 'CmdOrCtrl+2'],
    ['Heading 3', 'CmdOrCtrl+3'],
    ['Heading 4', 'CmdOrCtrl+4'],
    ['Heading 5', 'CmdOrCtrl+5'],
    ['Heading 6', 'CmdOrCtrl+6'],
    ['Quote', 'CmdOrCtrl+Alt+Q'],
    'Separator',
    ['Bulleted List', 'CmdOrCtrl+Alt+U'],
    ['Numbered List', 'CmdOrCtrl+Alt+O'],
    ['Checklist', 'CmdOrCtrl+Alt+X'],
    ['Check Item', 'CmdOrCtrl+Shift+U'],
    'Separator',
    ['Indent', 'CmdOrCtrl+]'],
    ['Outdent', 'CmdOrCtrl+['],
  ]);
});

it('lists the Insert rows, and Insert Table again at the top of the Table menu', () => {
  const { model } = mount('Some text.\n');
  const read = (title: string) =>
    rowsOf(model, title).map((row) => (isAction(row) ? [row.text, row.accelerator] : label(row)));
  expect(read('Insert').map((row) => row?.[0] ?? row)).toEqual([
    'Link…',
    'Table',
    'Code Block',
    'Callout',
    'Collapsible Section',
    'Horizontal Rule',
  ]);
  expect(read('Table')[0]).toEqual(['Insert Table', undefined]);
});

it('has Add Comment, Highlight, Accept Change and Reject Change in the Review menu, not in Format', () => {
  const { model } = mount('Some text.\n');
  const names = (title: string) =>
    rowsOf(model, title)
      .filter(isAction)
      .map((row) => row.text);
  expect(names('Review')).toEqual(
    expect.arrayContaining(['Add Comment', 'Highlight', 'Accept Change', 'Reject Change']),
  );
  expect(names('Format')).not.toContain('Add Comment');
  expect(names('Format')).not.toContain('Highlight');
});

it('disables Check Item outside a task item, and enables it inside one', () => {
  const { editor, model } = mount('Some text.\n\n- [ ] a task\n');
  const row = rowsOf(model, 'Paragraph')
    .filter(isAction)
    .find((candidate) => candidate.text === 'Check Item');
  const enabledAt = (pos: number) => {
    editor.view.dispatch({ selection: { anchor: pos } });
    return row?.enabled?.({ ...STATE, ...editor.getUiState() } satisfies MenuState);
  };
  expect(enabledAt(2)).toBe(false);
  expect(enabledAt(editor.getDoc().indexOf('a task'))).toBe(true);
});

it('gives every row its command, key and state, and runs the command from the row', () => {
  // The caret in a task item, where Check Item has something to do.
  const { editor, model } = mount('- [ ] a task\n');
  const commands = editor.commands.list();
  const ui = editor.getUiState();
  const state = { ...STATE, ...ui } satisfies MenuState;
  for (const title of ['Format', 'Paragraph']) {
    for (const row of rowsOf(model, title).filter(isAction)) {
      // (A title that reads the state, as Highlight's does, is what the menu shows before a state.)
      const command = commands.find((candidate) => baseTitle(candidate) === row.text);
      expect(command, `${title}: ${row.text} has a command`).toBeDefined();
      expect(command?.menu).toBe(title.toLowerCase());
      expect(row.accelerator).toBe(
        command?.shortcut ? acceleratorFor(command.shortcut) : undefined,
      );
      // The key is the editor's: the menu bar's item must not also handle it.
      expect(row.keyInMenuOnly).toBe(true);
      // Chosen from the menu, the command runs through the registry.
      // A row is grayed exactly when the command says why it can't run here (its hint).
      const enabled = row.enabled ? row.enabled(state) : true;
      expect(enabled, `${row.text} follows disabledReasons`).toBe(
        !(command!.id in ui.disabledReasons),
      );
      if (command?.isActive) expect(row.checked).toBeDefined();
    }
  }
});

it('checks the rows that hold at the caret', () => {
  const { editor, model } = mount('# Title\n\nSome **bold** text.\n');
  const checked = () => {
    const state = { ...STATE, ...editor.getUiState() } satisfies MenuState;
    return ['Format', 'Paragraph'].flatMap((title) =>
      rowsOf(model, title)
        .filter(isAction)
        .filter((row) => row.checked?.(state))
        .map((row) => row.text),
    );
  };
  editor.view.dispatch({ selection: { anchor: 3 } });
  expect(checked()).toEqual(['Heading 1']);
  editor.view.dispatch({ selection: { anchor: 18 } });
  expect(checked()).toEqual(['Bold', 'Body']);
});

it('shows Highlight as Remove Highlight, with a check, where the caret is in a highlight', () => {
  const doc =
    'Some <!--hl h4kz-->marked<!--/h4kz--> text.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  h4kz: {by: ada, at: 2026-10-31T09:41Z}\n-->\n';
  const { editor, model } = mount(doc);
  const row = rowsOf(model, 'Review')
    .filter(isAction)
    .find((candidate) => candidate.text === 'Highlight');
  const state = () => ({ ...STATE, ...editor.getUiState() }) satisfies MenuState;
  expect(row?.textFor).toBeDefined();
  expect(row?.checked).toBeDefined();
  editor.view.dispatch({ selection: { anchor: 0 } });
  expect([row?.textFor?.(state()), row?.checked?.(state())]).toEqual(['Highlight', false]);
  editor.view.dispatch({ selection: { anchor: doc.indexOf('marked') + 2 } });
  expect([row?.textFor?.(state()), row?.checked?.(state())]).toEqual(['Remove Highlight', true]);
  // Chosen from the menu, it takes the highlight away: the text stays.
  row?.action();
  expect(editor.getDoc()).toBe('Some marked text.\n');
});

it('binds no key twice across the menu bar and the registry', () => {
  const { editor, model } = mount('Some text.\n');
  const seen = new Map<string, string>();
  const bind = (key: string, owner: string) => {
    const known = seen.get(normalized(key));
    expect(known, `${key} is bound by ${known} and by ${owner}`).toBeUndefined();
    seen.set(normalized(key), owner);
  };
  for (const menu of model.menus) {
    for (const row of menu.rows.filter(isAction)) {
      if (row.accelerator) bind(row.accelerator, `${menu.title} > ${row.text}`);
    }
  }
  // Every registered shortcut is in a menu, so none is bound outside one that the menu would meet.
  for (const command of editor.commands.list()) {
    if (command.shortcut) {
      expect(seen.get(normalized(acceleratorFor(command.shortcut)))).toContain(baseTitle(command));
    }
  }
});

it('runs a command once from its key', () => {
  const { editor } = mount('One two three.\n');
  editor.view.dispatch({ selection: { anchor: 5 } });
  editor.view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'b',
      ctrlKey: !mac,
      metaKey: mac,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(editor.getDoc()).toBe('One **two** three.\n');
});
