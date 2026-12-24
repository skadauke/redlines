// The menu bar on macOS, drawn from the table in menu-model.ts: the same commands as the title bar's
// icons, with their shortcuts, the plugins' commands, and the Mac's standard application, Edit and
// Window menus. The application menu also holds About Redlines, the only place that shows the build
// tag (about.ts), and the updates (updates.ts). In a plain browser there is no menu bar, so the same
// shortcuts are handled as key presses instead, except a plugin's, which the editor's keymap has.

import {
  CheckMenuItem,
  Menu,
  MenuItem,
  PredefinedMenuItem,
  Submenu,
  type SubmenuOptions,
} from '@tauri-apps/api/menu';
import type { ActionRow, MenuModel, MenuRow, MenuState, SubmenuRow } from './menu-model.ts';
import type { ShortcutBook } from './shortcut-book.ts';
import { currentSystem, type System } from './system.ts';

type DrawnRow = NonNullable<SubmenuOptions['items']>[number];

export interface NativeMenu {
  /** Brings its checks and labels up to date. */
  update(state: MenuState): void;
  /**
   * Makes it the app's menu bar, with its Window menu the Mac's. macOS has one of each, and each
   * window draws its own, so this happens each time the window comes to the front (`windows.ts`).
   */
  activate(): Promise<void>;
}

/** A row's key as it is now: the person's own, when `book` has them, else the row's. */
const keyOfRow = (row: ActionRow, book?: ShortcutBook) =>
  book ? book.acceleratorOf(row) : row.accelerator;

/**
 * A title as the native menu is to show it. The menu library reads `&` as the mark of a mnemonic
 * and drops it (`&&` is one `&`), on the Mac too, so a file named `Q&A notes.md` read `QA notes.md`
 * in Back to “…” and in Open Recent (#2341). Only the native menu's titles: the palette is the
 * page's own text, and shows the name as it is.
 */
export const menuText = (title: string): string => title.replaceAll('&', '&&');

/**
 * Builds this window's menu bar. With `book`, its rows have the person's own keys, and follow them
 * when they change.
 */
export async function createNativeMenu(model: MenuModel, book?: ShortcutBook): Promise<NativeMenu> {
  let state: MenuState | null = null;
  /** The items that have a key of their own to follow. */
  const keyed: { row: ActionRow; item: MenuItem | CheckMenuItem }[] = [];
  /** One for each thing on the menu that follows the state. */
  const followers: ((next: MenuState) => void)[] = [];

  /** Sends to the menu what `value` says, whenever that differs from what was sent last. */
  const follow = <T>(value: ((state: MenuState) => T) | undefined, send: (value: T) => void) => {
    if (!value) return;
    let sent: T | undefined;
    followers.push((next) => {
      const current = value(next);
      if (current === sent) return;
      sent = current;
      send(current);
    });
  };

  // Tauri takes the actions out of the options it is given, so a row is never handed over itself:
  // the table goes on to serve the key handling.
  const drawAction = async (row: ActionRow): Promise<DrawnRow> => {
    const { action, checked, enabled, textFor } = row;
    const text = menuText(row.text);
    const accelerator = keyOfRow(row, book);
    // Without the shortcuts, a row with nothing to follow is handed over as it is.
    if (!checked && !enabled && !textFor && !book) return { text, accelerator, action };
    const drawCheck = async (isChecked: (state: MenuState) => boolean) => {
      const check: CheckMenuItem = await CheckMenuItem.new({
        text,
        accelerator,
        action: () => {
          action();
          // Clicking a check item flips its check before the command runs; put back what the state
          // says.
          if (state) void check.setChecked(isChecked(state));
        },
      });
      follow(isChecked, (value) => void check.setChecked(value));
      keyed.push({ row, item: check });
      return check;
    };
    const item = checked
      ? await drawCheck(checked)
      : await MenuItem.new({ text, accelerator, action });
    follow(enabled, (value) => void item.setEnabled(value));
    follow(textFor, (value) => void item.setText(menuText(value)));
    if (!checked) keyed.push({ row, item });
    return item;
  };

  /**
   * A submenu whose rows come and go (Open Recent): empty until the first state, then drawn again
   * whenever its key changes. Changes are applied one after the other, so that a second one never
   * meets the half-done first.
   */
  const drawDynamic = async (row: SubmenuRow & Required<Pick<SubmenuRow, 'dynamic'>>) => {
    const submenu = await Submenu.new({ text: menuText(row.text), items: [] });
    let drawn: string | undefined;
    let queue: Promise<void> = Promise.resolve();
    const redraw = async (next: MenuState) => {
      for (const old of await submenu.items()) {
        await submenu.remove(old);
        await old.close();
      }
      // Items made one by one: the options Tauri is given for a submenu's rows can't be appended
      // with their actions.
      for (const entry of row.dynamic.rows(next)) {
        if ('action' in entry) {
          const { action, disabled } = entry;
          const text = menuText(entry.text);
          await submenu.append(await MenuItem.new({ text, action, enabled: !disabled }));
        } else if ('item' in entry && entry.item === 'Separator') {
          await submenu.append(await PredefinedMenuItem.new({ item: 'Separator' }));
        }
      }
    };
    followers.push((next) => {
      const key = row.dynamic.key(next);
      if (key === drawn) return;
      drawn = key;
      queue = queue
        .then(() => redraw(next))
        .catch((error: unknown) => console.error(`Could not draw ${row.text}`, error));
    });
    return submenu;
  };

  const drawRows = (rows: readonly MenuRow[]) => Promise.all(rows.map(drawRow));

  const drawRow = async (row: MenuRow): Promise<DrawnRow> => {
    if ('item' in row) return { ...row };
    if ('rows' in row && row.dynamic) return drawDynamic({ ...row, dynamic: row.dynamic });
    if ('rows' in row) {
      return Submenu.new({ text: menuText(row.text), items: await drawRows(row.rows) });
    }
    return drawAction(row);
  };

  const submenus = await Promise.all(
    model.menus.map(async ({ title, rows }) =>
      Submenu.new({ text: menuText(title), items: await drawRows(rows) }),
    ),
  );
  const windowsMenu = submenus[model.menus.findIndex((entry) => entry.windowsMenu)];
  const helpMenu = submenus[model.menus.findIndex((entry) => entry.helpMenu)];
  const menu = await Menu.new({ items: submenus });
  // A key the person changes shows in the menu bar at once.
  book?.subscribe(() => {
    for (const { row, item } of keyed) {
      item.setAccelerator(keyOfRow(row, book) ?? null).catch((error: unknown) => {
        console.error(`Could not change the key of ${row.text}`, error);
      });
    }
  });

  return {
    update: (next) => {
      state = next;
      for (const follower of followers) follower(next);
    },
    activate: async () => {
      const previous = await menu.setAsAppMenu();
      await windowsMenu?.setAsWindowsMenuForNSApp();
      await helpMenu?.setAsHelpMenuForNSApp();
      // What came back is one more handle on the menu that was the app's, for this page to close.
      await previous?.close();
    },
  };
}

/** The `event.code` of each key that isn't a letter or a digit. */
const KEY_CODES: Readonly<Record<string, string>> = {
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '`': 'Backquote',
  '\\': 'Backslash',
  '-': 'Minus',
  '=': 'Equal',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
};

function keyCode(key: string): string {
  if (/^[A-Z]$/.test(key)) return `Key${key}`;
  if (/^\d$/.test(key)) return `Digit${key}`;
  return KEY_CODES[key] ?? key;
}

/**
 * Whether a key press is the one an accelerator asks for. "Cmd or Ctrl" is ⌘ on the Mac and Ctrl
 * everywhere else, as in the menu bar Tauri builds; "Cmd" is the ⌘ key, or the Windows key.
 */
function matcher(accelerator: string, system: System): (event: KeyboardEvent) => boolean {
  const modifiers = accelerator.split('+');
  const code = keyCode(modifiers.pop() ?? '');
  const has = (...names: string[]) => names.some((name) => modifiers.includes(name));
  const primary = has('CmdOrCtrl');
  const meta = has('Cmd') || (primary && system === 'mac');
  const ctrl = has('Ctrl') || (primary && system !== 'mac');
  const alt = has('Alt');
  const shift = has('Shift');
  // ⌘+ is also ⌘= where the plus sign is Shift's, so Shift doesn't matter for it.
  const plus = accelerator.endsWith('+=');
  // Option changes the character a key types, so keys are matched by their position.
  return (event) =>
    event.code === code &&
    event.metaKey === meta &&
    event.ctrlKey === ctrl &&
    event.altKey === alt &&
    (plus || event.shiftKey === shift);
}

/** The rows that a key press stands in for, also those in submenus. */
function rowsWithKeys(rows: readonly MenuRow[], book?: ShortcutBook): ActionRow[] {
  return rows.flatMap((row) => {
    if ('rows' in row) return rowsWithKeys(row.rows, book);
    if (!('action' in row) || !keyOfRow(row, book)) return [];
    // A key in the menu bar alone is the browser's or the editor's keymap's, unless the person
    // gave the row a key of their own, and a registered command's is always the editor's.
    const own = !!row.id && !row.id.startsWith('command:') && !!book && row.id in book.overrides();
    return !row.keyInMenuOnly || own ? [row] : [];
  });
}

/**
 * Handles the menu bar's shortcuts as key presses, for the browser, where there is no menu bar.
 * Returns a function that stops it.
 */
export function installShortcuts(
  model: MenuModel,
  book?: ShortcutBook,
  system: System = currentSystem(),
): () => void {
  const onKey = (event: KeyboardEvent) => {
    // Something nearer the key has it already, such as the editor's keymap.
    if (event.defaultPrevented) return;
    const key = model.menus
      .flatMap(({ rows }) => rowsWithKeys(rows, book))
      .find((row) => matcher(keyOfRow(row, book) ?? '', system)(event));
    if (!key) return;
    event.preventDefault();
    key.action();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/** The rows with a key of any kind, also those that leave it to the menu bar. */
function keyedRows(rows: readonly MenuRow[], book?: ShortcutBook): ActionRow[] {
  return rows.flatMap((row) => {
    if ('rows' in row) return keyedRows(row.rows, book);
    return 'action' in row && keyOfRow(row, book) ? [row] : [];
  });
}

/**
 * ⌘+ typed as "+": the menu bar's rows hold the equals key (Tauri's menu has no plus key, and
 * drops an accelerator it can't parse), so ⇧⌘= on a US layout, and the + key of a layout that has
 * its own, would reach no row. A key press whose `key` is "+" with ⌘ runs the row whose key is = with
 * ⌘ (Zoom In), and with ⌃⌘ the row whose key is = with those (Larger Text), whatever Shift is
 * and whichever key it is, while the row is enabled. "=" goes on to the menu bar, and so does "+"
 * at a limit, where the Mac beeps as for ⌘=. A key taken here never reaches the menu bar, so
 * nothing runs twice. The page sees the key before the menu bar does, in a comment box or the
 * find bar too. Returns a function that stops it.
 */
export function installPlusKeys(
  model: MenuModel,
  state: () => MenuState | null,
  book?: ShortcutBook,
): () => void {
  const withCtrl = (row: ActionRow) => (keyOfRow(row, book) ?? '').split('+').includes('Ctrl');
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.key !== '+' || !event.metaKey || event.altKey) return;
    const rows = model.menus
      .flatMap(({ rows: menuRows }) => keyedRows(menuRows, book))
      .filter((row) => keyOfRow(row, book)?.endsWith('+='));
    const row = rows.find((candidate) => withCtrl(candidate) === event.ctrlKey);
    if (!row) return;
    const current = state();
    if (current && row.enabled && !row.enabled(current)) return;
    event.preventDefault();
    row.action();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/**
 * The keys with ⌘ that the Mac's text system binds for itself (AppKit's StandardKeyBinding.dict),
 * as modifiers in alphabetical order and the key: ⌃⌘← and ⌃⌘→ set the paragraph's writing
 * direction, ⌘← goes to the line's start. A key the page leaves goes on to the text system as well
 * as to the menu bar: the likeliest cause of the alert sound that Back and Forward (⌃⌘← and ⌃⌘→)
 * played though they ran (#2341), unproven until heard in the built app.
 */
const TEXT_SYSTEM_KEYS: ReadonlySet<string> = new Set(
  [
    ...['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].flatMap((key) => [
      `Cmd+${key}`,
      `Cmd+Shift+${key}`,
    ]),
    ...['ArrowDown', 'ArrowLeft', 'ArrowRight'].flatMap((key) => [
      `Cmd+Ctrl+${key}`,
      `Alt+Cmd+Ctrl+${key}`,
    ]),
    'Cmd+Backspace',
    'Cmd+.',
  ].map((key) => key.toLowerCase()),
);

/** An accelerator on the Mac as `TEXT_SYSTEM_KEYS` writes it. */
function macKey(accelerator: string): string {
  const parts = accelerator.split('+');
  const key = parts.pop() ?? '';
  const modifiers = parts.map((part) => (part === 'CmdOrCtrl' ? 'Cmd' : part)).sort();
  return [...modifiers, key].join('+').toLowerCase();
}

/**
 * The menu bar's rows whose keys the Mac's text system takes first (`TEXT_SYSTEM_KEYS`), run from
 * the page: a key press nothing nearer took (the editor's keymap takes ⌘← for itself) runs its row,
 * while the row is enabled, and goes no further, so that neither the text's direction nor the menu
 * bar hears of it. Only in the app on the Mac. Returns a function that stops it.
 */
export function installTextSystemKeys(
  model: MenuModel,
  state: () => MenuState | null,
  book?: ShortcutBook,
): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !event.metaKey) return;
    const row = model.menus
      .flatMap(({ rows }) => keyedRows(rows, book))
      .find((candidate) => {
        const key = keyOfRow(candidate, book) ?? '';
        return TEXT_SYSTEM_KEYS.has(macKey(key)) && matcher(key, 'mac')(event);
      });
    if (!row) return;
    event.preventDefault();
    const current = state();
    if (current && row.enabled && !row.enabled(current)) return;
    row.action();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
