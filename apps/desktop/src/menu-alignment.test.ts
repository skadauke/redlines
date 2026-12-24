// @vitest-environment happy-dom
// The menu bar and the palette list the same commands, menu by menu (#2358; AGENTS.md,
// Conventions). The palette's menus (`MENUS` of @redlines/toolbar) are the one list: the menu bar
// lists each menu's registered commands in their order (`MENU_ORDER`). A command in one and not in
// the other fails here, unless it is in `EXCEPTIONS` below, with its reason. Every line of the
// palette is named as its row in the menu bar, less a final "…" (`paletteName`), and a short label
// in the palette's menus (Accept, H2) is made of its command's name's own words.

import { createEditor, type Author, type Editor } from '@redlines/editor';
import { createFormatting } from '@redlines/formatting';
import { createReview } from '@redlines/review';
import { createTables } from '@redlines/tables';
import {
  entriesOf,
  LEADS,
  MENU_ORDER,
  MENUS,
  paletteName,
  shownBar,
  type AppCommand,
} from '@redlines/toolbar';
import { afterEach, expect, it } from 'vitest';
import { appMenuModel, type MenuCommands, type MenuModel, type MenuRow } from './menu-model.ts';
import {
  HAND_WRITTEN,
  menuPaletteCommands,
  PALETTE_ONLY,
  paneLine,
  placedRows,
  PREFERENCE_PANES,
} from './menu-palette.ts';
import { activatePlugins, DESKTOP_PLUGINS } from './plugins.ts';
import { appCommands } from './app-commands.ts';

const author: Author = { handle: 'ada', name: 'Ada Lovelace' };

/**
 * The commands in only one of the two, each with its reason. Keep it short: a new command goes in
 * both, in the same menu.
 */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  // Registered by the app's own main.ts, or by the agents' plugin, which this test doesn't mount;
  // each registers with the menu its palette's menu names (Insert, Review, Format › Image).
  'image.insert': 'registered by main.ts, with menu: insert',
  'citation.insert': 'registered by main.ts, with menu: insert',
  'ask.start': 'registered by the agents’ plugin, with menu: review',
  'image.altText': 'registered by the agents’ plugin, with menu: image',
  // The Mac's own Cut, Copy and Paste are the menu bar's, as system items.
  'edit.cut': 'the menu bar’s Edit › Cut is the Mac’s own item',
  'edit.copy': 'the menu bar’s Edit › Copy is the Mac’s own item',
  'edit.paste': 'the menu bar’s Edit › Paste is the Mac’s own item',
  // Selections and the default alignment have no button in the palette's Table menu, whose grid is
  // of row and column pairs; the search finds them.
  'table.selectCell': 'a selection, in the menu bar only; the palette’s search finds it',
  'table.selectTable': 'a selection, in the menu bar only; the palette’s search finds it',
  'table.alignDefault': 'the palette’s Align line is Left, Center and Right; the search finds it',
};

/**
 * Rows of the shared menus that are the app's own, not a command's, each with its reason. The
 * palette's search finds each (`menu-palette.ts`), but Undo and Redo, which it leaves out.
 */
const APP_ROWS: Readonly<Record<string, string>> = {
  'Table/Insert Table':
    'Insert › Table’s command (block.table) again, in the Table menu, where people look for it; ' +
    'named for that menu, with its key shown once, in Insert',
  'Edit/Undo': 'the app’s, for the field that has the keys; the palette, typed in, leaves it out',
  'Edit/Redo': 'the app’s, for the field that has the keys; the palette, typed in, leaves it out',
  'Edit/Select More':
    'the app’s, for the field that has the keys or the document’s steps (#2354); search finds it',
  'Edit/Select All':
    'the app’s, for the field that has the keys or the whole document (#2354); search finds it',
};

/** Whole families in the menu bar only, by the start of their ids, each with its reason. */
const FAMILIES: Readonly<Record<string, string>> = {
  // Edit › Find: the palette has no Edit › Find of its own; its search finds each of them.
  'find.':
    'Edit › Find’s rows; the palette’s search finds them, and its Edit menu is the clipboard',
};
const excepted = (id: string) =>
  id in EXCEPTIONS || Object.keys(FAMILIES).some((start) => id.startsWith(start));

/** The menu bar's menu of each of the palette's menus: Image is a submenu of Format. */
const BAR_MENU: Readonly<Record<string, string>> = {
  insert: 'Insert',
  format: 'Format',
  paragraph: 'Paragraph',
  table: 'Table',
  image: 'Format',
  review: 'Review',
  edit: 'Edit',
};

interface App {
  editor: Editor;
  model: MenuModel;
  stop: () => void;
}
const apps: App[] = [];

/** The editor with what main.ts registers commands with, the image commands' hosts included. */
function mount(): App {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: 'Some text.\n',
    author,
    tracking: false,
    openImage: () => {},
    cropImage: (src) => Promise.resolve(src),
  });
  const removeFormatting = createFormatting(editor, { author, notice: () => {} });
  const removeTables = createTables(editor);
  const review = createReview(editor, { author });
  const removePlugins = activatePlugins(editor, {}, DESKTOP_PLUGINS, { author });
  // The app's own two, as main.ts registers them.
  const removeApp = editor.commands.register(
    appCommands({ acceptAllAndStopTracking: () => {}, pastePlain: () => {} }),
  );
  const app: App = {
    editor,
    model: appMenuModel({} as MenuCommands, editor.commands, { order: MENU_ORDER }),
    stop: () => {
      removeApp();
      removePlugins();
      review.destroy();
      removeTables();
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

/** The command ids of a menu's rows, its submenus' included. */
function commandIds(rows: readonly MenuRow[]): string[] {
  return rows.flatMap((row) => {
    if ('rows' in row) return commandIds(row.rows);
    const id = 'id' in row ? row.id : undefined;
    return id?.startsWith('command:') ? [id.slice('command:'.length)] : [];
  });
}

/** The palette's commands, by the menu bar's menu they belong in. */
function paletteByBarMenu(): Map<string, Set<string>> {
  const byMenu = new Map<string, Set<string>>();
  const add = (menu: string, id: string) =>
    byMenu.set(menu, (byMenu.get(menu) ?? new Set()).add(id));
  for (const menu of MENUS) {
    const bar = BAR_MENU[menu.id];
    if (!bar) throw new Error(`The palette's ${menu.id} menu has no menu in the menu bar`);
    for (const spec of menu.rows.flat()) add(bar, spec.command);
  }
  for (const spec of LEADS) add('Review', spec.command);
  return byMenu;
}

it('lists in the menu bar every command of the palette, in the same menu', () => {
  const { model } = mount();
  const missing: string[] = [];
  for (const [title, ids] of paletteByBarMenu()) {
    const bar = new Set(commandIds(model.menus.find((menu) => menu.title === title)?.rows ?? []));
    for (const id of ids) if (!bar.has(id) && !excepted(id)) missing.push(`${title}: ${id}`);
  }
  expect(missing).toEqual([]);
});

it('lists in the palette every command of the menu bar, in the same menu', () => {
  const { model } = mount();
  const palette = paletteByBarMenu();
  const missing: string[] = [];
  for (const title of new Set(Object.values(BAR_MENU))) {
    const ids = commandIds(model.menus.find((menu) => menu.title === title)?.rows ?? []);
    for (const id of ids) {
      if (!palette.get(title)?.has(id) && !excepted(id)) missing.push(`${title}: ${id}`);
    }
  }
  expect(missing).toEqual([]);
});

it('keeps the exceptions few, and each one a command that still is', () => {
  const { editor } = mount();
  const known = new Set([
    ...editor.commands.list().map((command) => command.id),
    ...MENUS.flatMap((menu) => menu.rows.flat().map((spec) => spec.command)),
    ...LEADS.map((spec) => spec.command),
  ]);
  expect(Object.keys(EXCEPTIONS).filter((id) => !known.has(id))).toEqual([]);
  expect(Object.keys(EXCEPTIONS).length).toBeLessThanOrEqual(15);
});

it('lists the menu bar’s commands in the palette’s order', () => {
  const { model } = mount();
  for (const [menu, order] of Object.entries(MENU_ORDER)) {
    const title = BAR_MENU[menu];
    const rows = model.menus.find((each) => each.title === title)?.rows ?? [];
    const shown = commandIds(rows).filter((id) => order.includes(id));
    const expected = order.filter((id) => shown.includes(id));
    expect(shown, `${title} (${menu})`).toEqual(expected);
  }
});

/** The command rows of a menu, its submenus' included, with the text the menu bar shows. */
function commandRows(rows: readonly MenuRow[]): { id: string; text: string }[] {
  return rows.flatMap((row) => {
    if ('rows' in row) return commandRows(row.rows);
    const id = 'id' in row ? row.id : undefined;
    return id?.startsWith('command:') && 'text' in row && row.text !== undefined
      ? [{ id: id.slice('command:'.length), text: row.text }]
      : [];
  });
}

/** Every line the app adds to the palette, as main.ts's `toolbarCommands` takes them from tables. */
function appLines(model: MenuModel): AppCommand[] {
  return [
    ...Object.entries(HAND_WRITTEN).map(([key, line]) => ({ ...line, menu: key.split('/')[0] })),
    ...Object.entries(PALETTE_ONLY).map(([id, title]) => ({ id, title })),
    ...PREFERENCE_PANES.map(([pane, label]) => paneLine(pane, label)),
    ...menuPaletteCommands(
      model,
      () => null,
      () => undefined,
    ),
  ];
}

it('names each line of the palette as the menu bar names its row, less a final “…”', () => {
  const { editor, model } = mount();
  const entries = entriesOf(editor.commands.list(), editor.view.state, appLines(model), () => {});
  const named = new Map(entries.map((entry) => [entry.id, entry.name]));
  const differ: string[] = [];
  for (const menu of model.menus) {
    for (const { id, text } of commandRows(menu.rows)) {
      const name = named.get(id);
      if (name !== undefined && name !== paletteName(text)) {
        differ.push(`${menu.title}: ${text} / ${name}`);
      }
    }
  }
  expect(differ).toEqual([]);
  // No line ends in "…" or "...": the app's lines too.
  expect(entries.length).toBeGreaterThan(editor.commands.list().length);
  const dotted = entries.filter(({ name }) => /(?:…|\.\.\.)$/.test(name)).map(({ name }) => name);
  expect(dotted).toEqual([]);
});

it('labels an item of the palette’s menus only with words of its command’s name, in order', () => {
  const { editor } = mount();
  const titles = new Map(
    editor.commands
      .list()
      .map((command) => [
        command.id,
        typeof command.title === 'string' ? command.title : command.title(editor.view.state),
      ]),
  );
  const words = (text: string) => paletteName(text).split(/\s+/);
  const wrong: string[] = [];
  for (const spec of [...LEADS, ...MENUS.flatMap((menu) => menu.rows.flat())]) {
    const title = titles.get(spec.command);
    if (!spec.label || title === undefined) continue;
    // A heading's short label, H1 to H6, stands for Heading 1 to Heading 6.
    const label = spec.label.replace(/^H([1-6])$/, 'Heading $1');
    const of = words(title);
    let at = 0;
    for (const word of words(label)) {
      at = of.indexOf(word, at) + 1;
      if (at === 0) break;
    }
    if (at === 0) wrong.push(`${spec.command}: ${spec.label} / ${title}`);
  }
  expect(wrong).toEqual([]);
});

it('names the hand-written lines as their rows, less a final “…”', () => {
  const { model } = mount();
  const rows = new Map(placedRows(model, null).map(({ key, row }) => [key, row.text]));
  for (const [key, line] of Object.entries(HAND_WRITTEN)) {
    const text = rows.get(key);
    expect(text, `${key} is a row of the menu bar`).toBeDefined();
    expect(line.title, key).toBe(paletteName(text!));
  }
});

it('holds only command rows in the shared menus, but for the app’s rows listed', () => {
  const { model } = mount();
  const shared = new Set(Object.values(BAR_MENU));
  const others = placedRows(model, null)
    .filter(({ menu, row }) => shared.has(menu) && !row.id?.startsWith('command:'))
    .map(({ key }) => key)
    .filter((key) => !(key in APP_ROWS) && !Object.keys(HAND_WRITTEN).includes(key));
  expect(others).toEqual([]);
  const keys = new Set(placedRows(model, null).map(({ key }) => key));
  for (const key of Object.keys(APP_ROWS)) expect(keys.has(key), key).toBe(true);
  expect(Object.keys(APP_ROWS).length).toBeLessThanOrEqual(10);
});

it('enables Indent and Outdent alike in the menu bar and the palette, in a quote (#2423)', () => {
  const { editor } = mount();
  const ids = ['block.indent', 'block.outdent'];
  /** Where the menu bar and the palette have each of the two: enabled, or not. */
  const both = () => {
    const bar = editor.getUiState().enabledCommands;
    const palette = shownBar(editor.commands.list(), editor.view.state)
      .menus.flatMap((menu) => menu.rows.flat())
      .filter((item) => item.enabled)
      .map((item) => item.id);
    return ids.map((id) => [id, bar.includes(id), palette.includes(id)]);
  };
  const at = (doc: string, word: string) => {
    editor.setDoc(doc);
    const pos = doc.indexOf(word);
    editor.view.dispatch({ selection: { anchor: pos } });
  };
  at('> One.\n>\n> Two.\n', 'Two');
  expect(both()).toEqual([
    ['block.indent', true, true],
    ['block.outdent', true, true],
  ]);
  // Six levels: Indent is off in both, and says why in the menu bar.
  at('> > > > > > Six.\n', 'Six');
  expect(both()).toEqual([
    ['block.indent', false, false],
    ['block.outdent', true, true],
  ]);
});
