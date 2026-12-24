// @vitest-environment happy-dom
// The menu bar and the palette list the same commands, menu by menu (#2358; AGENTS.md,
// Conventions). The palette's menus (`MENUS` of @redlines/toolbar) are the one list: the menu bar
// lists each menu's registered commands in their order (`MENU_ORDER`). A command in one and not in
// the other fails here, unless it is in `EXCEPTIONS` below, with its reason.

import { createEditor, type Author, type Editor } from '@redlines/editor';
import { createFormatting } from '@redlines/formatting';
import { createReview } from '@redlines/review';
import { createTables } from '@redlines/tables';
import { LEADS, MENU_ORDER, MENUS } from '@redlines/toolbar';
import { afterEach, expect, it } from 'vitest';
import { appMenuModel, type MenuCommands, type MenuModel, type MenuRow } from './menu-model.ts';
import { activatePlugins, DESKTOP_PLUGINS } from './plugins.ts';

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
  // The palette's Review Changes is the menu bar's own row of that name, which runs it.
  'review.start': 'the menu bar’s Review › Review Changes is an app row that runs this command',
  // The Mac's own Cut, Copy and Paste are the menu bar's, as system items.
  'edit.cut': 'the menu bar’s Edit › Cut is the Mac’s own item',
  'edit.copy': 'the menu bar’s Edit › Copy is the Mac’s own item',
  'edit.paste': 'the menu bar’s Edit › Paste is the Mac’s own item',
  // A step bigger or smaller is the palette's; the menu bar's sizes wait on #2344.
  'image.size.bigger': 'a step bigger is the palette’s; the menu bar’s sizes wait on #2344',
  'image.size.smaller': 'a step smaller is the palette’s; the menu bar’s sizes wait on #2344',
  // Selections and the default alignment have no button in the palette's Table menu, whose grid is
  // of row and column pairs; the search finds them.
  'table.selectCell': 'a selection, in the menu bar only; the palette’s search finds it',
  'table.selectTable': 'a selection, in the menu bar only; the palette’s search finds it',
  'table.alignDefault': 'the palette’s Align line is Left, Center and Right; the search finds it',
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
  const app: App = {
    editor,
    model: appMenuModel({} as MenuCommands, editor.commands, { order: MENU_ORDER }),
    stop: () => {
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
