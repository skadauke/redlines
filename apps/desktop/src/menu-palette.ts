// What the menu bar offers the command palette (#1192): every row of the menu model that the app
// does itself (About Redlines, New, Open…, the exports, the views, Track Changes, zoom…) is a line of
// the palette, run as the row is, so that nothing in the menus is out of reach of the search. The
// commands the registry holds (`command:<id>` rows) are the palette's own already, and a few rows are
// left out for a reason (`LEFT_OUT`) or are the palette's hand-written lines (`HAND_WRITTEN`); a test
// holds the three lists to the menu model, so a new menu row is found or must be listed here.

import type { AppCommand } from '@redlines/toolbar';
import type { RequestedPane } from './preferences/pane-request.ts';
import type { MenuModel, MenuRow, MenuState } from './menu-model.ts';

/** A row of a menu, by its path: `View/Simple Look`, `File/Open Recent/Clear Menu`. */
interface PlacedRow {
  key: string;
  row: Exclude<MenuRow, { item: unknown } | { rows: unknown }>;
  menu: string;
}

const isAction = (row: MenuRow): row is PlacedRow['row'] => 'action' in row;
const isSubmenu = (row: MenuRow): row is Extract<MenuRow, { rows: unknown }> => 'rows' in row;

/**
 * The action rows of the menu model, in order, with their paths. A submenu's rows follow its name
 * (`File/Open Recent/…`); a dynamic submenu's are drawn from `state`, as the menu bar draws them.
 */
export function placedRows(model: MenuModel, state: MenuState | null): PlacedRow[] {
  const found: PlacedRow[] = [];
  const walk = (rows: readonly MenuRow[], path: string, menu: string) => {
    for (const row of rows) {
      if (isAction(row)) found.push({ key: `${path}/${row.text}`, row, menu });
      else if (isSubmenu(row)) {
        const inside = row.dynamic && state ? row.dynamic.rows(state) : row.rows;
        walk(inside, `${path}/${row.text}`, menu);
      }
    }
  };
  for (const menu of model.menus) walk(menu.rows, menu.title, menu.title);
  return found;
}

/**
 * Rows the palette's own, hand-written lines stand for (main.ts, `toolbarCommands`, which takes
 * each line's id, name and menu from here), by the row's path. A line is named as its row, less a
 * final "…" (#2358); `menu-alignment.test.ts` holds the names to the menu bar's rows.
 */
export const HAND_WRITTEN: Readonly<Record<string, { id: string; title: string }>> = {
  'Redlines/Preferences…': { id: 'app.preferences', title: 'Preferences' },
  'Redlines/Check for Updates…': { id: 'app.updates', title: 'Check for Updates' },
  'Review/Track Changes': { id: 'app.tracking', title: 'Track Changes' },
  'Review/Show Resolved Comments': { id: 'app.resolved', title: 'Show Resolved Comments' },
  'View/Clean': { id: 'app.clean', title: 'Clean' },
  'View/Redlines': { id: 'app.redlines', title: 'Redlines' },
  'View/Plain': { id: 'app.raw', title: 'Plain' },
  'View/Simple Look': { id: 'app.simple', title: 'Simple Look' },
};

/** A hand-written line's id, name and menu, by its row's path. */
export function handWritten(key: string): {
  id: string;
  title: string;
  menu: string;
} {
  const line = HAND_WRITTEN[key];
  if (!line) throw new Error(`No hand-written line for ${key}`);
  return { ...line, menu: key.slice(0, key.indexOf('/')) };
}

/**
 * The palette's lines that no row of the menu bar has, by id: Preferences' own controls and buttons,
 * which the palette reaches by name (main.ts, `toolbarCommands`, takes each line's id and name from
 * here). `menu-alignment.test.ts` holds their names to the rule, and `palette-lines.node.test.ts`
 * holds main.ts to writing no line's name of its own.
 */
export const PALETTE_ONLY: Readonly<Record<string, string>> = {
  'app.appearance': 'Appearance',
  'app.agents.add': 'Add Agent…',
  'app.agents.settings': 'Agent Settings…',
  'app.agents.check': 'Check Agents Again',
  'app.agents.update-claude': 'Update Claude Code',
  'app.agents.update-codex': 'Update Codex',
  'app.agents.update-skill': 'Update the Redlines Skill',
  'app.agents.web': 'Let Agents Use the Web',
};

/** A line of `PALETTE_ONLY`: its id and name. */
export function paletteOnly(id: string): { id: string; title: string } {
  const title = PALETTE_ONLY[id];
  if (title === undefined) throw new Error(`No palette line ${id}`);
  return { id, title };
}

/** The panes of the Preferences window, by name: a line of the palette each, to go to it. */
export const PREFERENCE_PANES: readonly (readonly [RequestedPane, string])[] = [
  ['general', 'General'],
  ['editor', 'Editor'],
  ['appearance', 'Appearance'],
  ['agents', 'Agents'],
  ['shortcuts', 'Shortcuts'],
];

/** The palette's line for a pane of Preferences: its id and name. */
export function paneLine(pane: RequestedPane, label: string): { id: string; title: string } {
  return { id: `app.preferences.${pane}`, title: `Open ${label} Preferences` };
}

/**
 * Rows that aren't lines of the palette, each with its reason. The Mac's own items (Services, Hide,
 * Close, Select All…) are drawn and handled by the system and have no action here, so they are
 * not action rows at all; these are the action rows left out.
 */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  // Undo and Redo read what they take back, and act on the text field that has the keys.
  'Edit/Undo': 'the palette is typed in: its Undo would be the search field’s',
  'Edit/Redo': 'the palette is typed in: its Redo would be the search field’s',
};

/** The lines the menu bar adds to the palette: what a row does, under its menu's word to search by. */
export function menuPaletteCommands(
  model: MenuModel,
  state: () => MenuState | null,
  keyFor: (row: PlacedRow) => string | undefined,
): AppCommand[] {
  const now = state();
  return placedRows(model, now)
    .filter(
      ({ key, row }) =>
        !(key in HAND_WRITTEN) && !(key in LEFT_OUT) && !row.id?.startsWith('command:'),
    )
    .map((placed): AppCommand => {
      const { row, key, menu } = placed;
      // A row whose label follows the state (Back to “Plan.md”) is named as the menu names it now.
      const text = now && row.textFor ? row.textFor(now) : row.text;
      const title =
        key.startsWith('File/Open Recent/') && row.text !== 'Clear Menu'
          ? `Open Recent: ${text}`
          : text.replace(/…$/, '');
      const keys = keyFor(placed);
      return {
        id: `menu.${key}`,
        title,
        menu,
        synonyms: [menu, ...(row.synonyms ?? [])],
        ...(keys ? { keys } : {}),
        run: row.action,
        // A row that can't be chosen now is left out, as the menu bar greys it.
        available: () => {
          const current = state();
          return !row.disabled && (current === null || (row.enabled?.(current) ?? true));
        },
      };
    });
}
