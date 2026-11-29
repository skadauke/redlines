// The dev log's ways in (#1387), in a dev or test build: the menu of the bug button at the foot of
// the sidebar (Report a Problem…, Write to Log…, Reveal Dev Log), and a note, among the last keys,
// of every command the menus and the palette run. A release build has neither: the button opens the
// report, as it always has.

import { LogicalPosition } from '@tauri-apps/api/dpi';
import { Menu, MenuItem, PredefinedMenuItem } from '@tauri-apps/api/menu';

interface BugMenuActions {
  report: () => void;
  writeToLog: () => void;
  revealDevLog: () => void;
}

/** The rows of the bug button's menu in a dev build, in order; `null` is a separator. */
export function bugMenuRows(
  actions: BugMenuActions,
): ({ text: string; action: () => void } | null)[] {
  return [
    { text: 'Report a Problem…', action: actions.report },
    null,
    { text: 'Write to Log…', action: actions.writeToLog },
    { text: 'Reveal Dev Log', action: actions.revealDevLog },
  ];
}

/** Opens the bug button's menu, under the button, as a menu of the system's own. */
export async function showBugMenu(button: HTMLElement, actions: BugMenuActions): Promise<void> {
  const items = await Promise.all(
    bugMenuRows(actions).map((row) =>
      row === null
        ? PredefinedMenuItem.new({ item: 'Separator' })
        : MenuItem.new({ text: row.text, action: row.action }),
    ),
  );
  const menu = await Menu.new({ items });
  const box = button.getBoundingClientRect();
  await menu.popup(new LogicalPosition(box.left, box.bottom + 4));
}

/**
 * Has each command of `commands` (the menus' table, which the palette's lines run too) say its name
 * to `note` when it runs, before it does what it did.
 */
export function noteCommands<T extends object>(commands: T, note: (name: string) => void): void {
  const table = commands as Record<string, unknown>;
  for (const [name, command] of Object.entries(table)) {
    if (typeof command !== 'function') continue;
    const run = command as (...args: unknown[]) => unknown;
    table[name] = (...args: unknown[]) => {
      note(name);
      return run(...args);
    };
  }
}
