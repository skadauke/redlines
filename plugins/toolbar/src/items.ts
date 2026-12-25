// What the toolbar holds (issues #313, #504, #1374): Ask and Comment, then a row of menus,
// Ask Comment | Insert · Format · [Paragraph] · [Table] · [Image] · Review · Edit, whose items are commands of the registry, by id, so that the
// toolbar, the menu bar and the shortcuts never disagree about names, keys or whether an item is
// there. The menus are the menu bar's, in its order, with its names (#2358, AGENTS.md: the palette
// and the menus agree): `apps/desktop/src/menu-alignment.test.ts` holds the two to each other. An item whose command isn't registered is left out, and appears when its command lands; a
// menu with none left is not drawn. The pure part: `shownBar` says what is in the bar for a state,
// and `index.ts` draws.
//
// Table and Image (#552, #553) are in the bar only where the selection is in a table or holds an
// image. Parts that come later keep their place: Image holds one for Alt Text… (`image.altText`), shown when
// its command is registered.

import type { EditorState } from '@codemirror/state';
import {
  disabledReasonOf,
  imageInSelection,
  rectOf,
  touchedCols,
  touchedRows,
  wholeRect,
  type EditorCommand,
} from '@redlines/editor';
import { holds as selectionHolds, type Holds } from './convert.ts';
import type { ToolbarIcon } from './icons.ts';
import { ariaShortcut, formatShortcut } from './shortcuts.ts';

export type MenuId = 'insert' | 'format' | 'paragraph' | 'table' | 'image' | 'review' | 'edit';

/** What a toolbar item may ask of the registry, besides its own command. */
interface Context {
  /** Whether the command `id` is registered and on where the selection is. */
  isOn(id: string): boolean;
  /** Whether the command `id` is registered and has no reason against it where the selection is. */
  canRun(id: string): boolean;
  /** What the selection holds: paragraphs, list items. */
  holds: Holds;
}

/** An item the toolbar may hold: the command it runs, and how it is drawn. */
interface ItemSpec {
  /** The command's id in the registry. */
  command: string;
  icon: ToolbarIcon;
  /** The name in the menu, where it differs from the command's title (the menu's word). */
  label?: string;
  /**
   * The keys to show when the registry binds none: the system's own, for Cut, Copy and Paste,
   * which the Edit menu's items carry.
   */
  keys?: string;
  /** Why the item makes no sense here, besides the command's own reason. */
  reason?: (state: EditorState, context: Context) => string | undefined;
  /** A line of words over the item's line (on the first item of it): "Align column". */
  caption?: string;
  /** What the item is for, which its accessible name adds where the line's other items share its word. */
  side?: string;
  /** A word drawn beside the item where the selection has it done already ("Added"), or undefined. */
  note?: (state: EditorState) => string | undefined;
  /** Drawn as its label alone, a short button in a line of them (the headings' H1 to H6). */
  compact?: true;
  /** In the menu only where it can run (Check Item in a checklist), not grayed elsewhere. */
  onlyWhenOn?: true;
}

interface MenuSpec {
  id: MenuId;
  label: string;
  /** The items, in lines; the items of a line share it (Accept | Reject). */
  rows: readonly (readonly ItemSpec[])[];
  /** Whether the menu is in the bar for the selection; default: always. */
  shownWhen?: (context: Context) => boolean;
  /** What the menu's header says for the selection; default: the menu's name. */
  heading?: (state: EditorState) => string;
  /** The names of the two sides of a menu whose lines are pairs (Table: Row | Column). */
  sides?: readonly [string, string];
}

/**
 * Ask and Comment have no menu: they are the bar's first buttons, in this order, and a rule follows
 * them (#1374). What a selection is most often for is one press away.
 */
export const LEADS: readonly ItemSpec[] = [
  { command: 'ask.start', icon: 'ask', label: 'Ask' },
  { command: 'comment.add', icon: 'comment', label: 'Comment' },
];

const one = (spec: ItemSpec): readonly ItemSpec[] => [spec];

/** What the selection of a table covers as a whole, when it is a group of cells. */
const coverOf = (state: EditorState) => {
  const rect = rectOf(state);
  return rect ? wholeRect(rect) : null;
};
const PICKED_COLUMNS = 'Columns are selected, so there is no one row to change here.';
const PICKED_ROWS = 'Rows are selected, so there is no one column to change here.';
/** The Row side dims when columns are selected, as the Column side does when rows are. */
const rowSide = (state: EditorState): string | undefined =>
  coverOf(state) === 'column' ? PICKED_COLUMNS : undefined;
const columnSide = (state: EditorState): string | undefined =>
  coverOf(state) === 'row' ? PICKED_ROWS : undefined;

const plural = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);

/** The Table menu's header: where the caret is, or what is selected. */
function tableHeading(state: EditorState): string {
  const rect = rectOf(state);
  if (rect) {
    const cover = wholeRect(rect);
    const rows = rect.rows[1] - rect.rows[0] + 1;
    const cols = rect.cols[1] - rect.cols[0] + 1;
    if (cover === 'table') return 'Whole table selected';
    if (cover === 'row') {
      return rows === 1 ? `Row ${rect.rows[0] + 1} selected` : `${rows} rows selected`;
    }
    if (cover === 'column') {
      return cols === 1 ? `Column ${rect.cols[0] + 1} selected` : `${cols} columns selected`;
    }
    return `Table · ${plural(rows * cols, 'cell')} selected`;
  }
  const row = touchedRows(state);
  const col = touchedCols(state);
  return row && col ? `Table · Row ${row.first + 1}, column ${col.first + 1}` : 'Table';
}

/** A line of the Table menu: the same action on a row and on a column. */
const pair = (
  rowCommand: string,
  rowIcon: ToolbarIcon,
  rowLabel: string,
  columnCommand: string,
  columnIcon: ToolbarIcon,
  columnLabel: string,
): readonly ItemSpec[] => [
  { command: rowCommand, icon: rowIcon, label: rowLabel, reason: rowSide, side: 'row' },
  {
    command: columnCommand,
    icon: columnIcon,
    label: columnLabel,
    reason: columnSide,
    side: 'column',
  },
];

/**
 * The menus, in the order the bar shows them. Table and Image (#552, #553) join after List.
 * Cut, Copy and Paste are the toolbar's own commands (`edit.ts`); Accept, Reject and Review Changes
 * are the review interface's (`change.accept`, `change.reject`, `review.start`); the others are the
 * formatting plugin's, the images' and the agents'.
 */
export const MENUS: readonly MenuSpec[] = [
  {
    id: 'insert',
    label: 'Insert',
    rows: [
      one({ command: 'format.link', icon: 'link' }),
      one({ command: 'image.insert', icon: 'image' }),
      one({ command: 'block.table', icon: 'table' }),
      one({ command: 'block.code', icon: 'code-block' }),
      one({ command: 'block.alert', icon: 'alert' }),
      one({ command: 'block.details', icon: 'collapsible' }),
      one({ command: 'block.rule', icon: 'rule' }),
      // The app's (main.ts): it says, where the document isn't Quarto's, what it is for.
      one({ command: 'citation.insert', icon: 'citation' }),
    ],
  },
  {
    id: 'format',
    label: 'Format',
    rows: [
      one({ command: 'format.bold', icon: 'bold' }),
      one({ command: 'format.italic', icon: 'italic' }),
      one({ command: 'format.strike', icon: 'strike' }),
      one({ command: 'format.code', icon: 'code' }),
      one({ command: 'format.sub', icon: 'subscript' }),
      one({ command: 'format.sup', icon: 'superscript' }),
      one({ command: 'format.clear', icon: 'clear' }),
    ],
  },
  {
    id: 'paragraph',
    label: 'Paragraph',
    // Where the selection holds a paragraph, a heading or a list item: what these make of a block.
    shownWhen: ({ holds }) => holds.paragraph || holds.item || holds.heading,
    rows: [
      one({ command: 'block.body', icon: 'paragraph' }),
      // The six headings in one line (#2358): each names itself and its key in its hint.
      [1, 2, 3, 4, 5, 6].map((level): ItemSpec => ({
        command: `block.h${level}`,
        icon: 'command',
        label: `H${level}`,
        compact: true,
      })),
      one({ command: 'block.quote', icon: 'quote' }),
      one({ command: 'block.ul', icon: 'bullets', caption: 'List' }),
      one({ command: 'block.ol', icon: 'numbers' }),
      one({ command: 'block.task', icon: 'checkboxes' }),
      // Where they can run: Check on a checklist's item; Indent and Outdent in an item of a list,
      // and in a quote's own block, where they change its level (#2388).
      one({ command: 'block.check', icon: 'check', onlyWhenOn: true }),
      [
        { command: 'block.indent', icon: 'indent', label: 'Indent', onlyWhenOn: true },
        { command: 'block.outdent', icon: 'outdent', label: 'Outdent', onlyWhenOn: true },
      ],
    ],
  },
  {
    id: 'table',
    label: 'Table',
    // Only in a table; the commands say so themselves (`NOT_IN_TABLE`).
    shownWhen: (context) => context.canRun('table.deleteTable'),
    heading: tableHeading,
    sides: ['Row', 'Column'],
    rows: [
      pair(
        'table.insertRowAbove',
        'row-above',
        'Insert Above',
        'table.insertColumnLeft',
        'col-left',
        'Insert Left',
      ),
      pair(
        'table.insertRowBelow',
        'row-below',
        'Insert Below',
        'table.insertColumnRight',
        'col-right',
        'Insert Right',
      ),
      pair(
        'table.moveRowUp',
        'move-up',
        'Move Up',
        'table.moveColumnLeft',
        'move-left',
        'Move Left',
      ),
      pair(
        'table.moveRowDown',
        'move-down',
        'Move Down',
        'table.moveColumnRight',
        'move-right',
        'Move Right',
      ),
      pair('table.selectRow', 'select', 'Select', 'table.selectColumn', 'select', 'Select'),
      pair('table.deleteRow', 'delete', 'Delete', 'table.deleteColumn', 'delete', 'Delete'),
      [
        {
          command: 'table.alignLeft',
          icon: 'align-left',
          label: 'Left',
          caption: 'Align column',
          side: 'align column',
          reason: columnSide,
        },
        {
          command: 'table.alignCenter',
          icon: 'align-center',
          label: 'Center',
          side: 'align column',
          reason: columnSide,
        },
        {
          command: 'table.alignRight',
          icon: 'align-right',
          label: 'Right',
          side: 'align column',
          reason: columnSide,
        },
      ],
      one({ command: 'table.deleteTable', icon: 'delete' }),
    ],
  },
  {
    id: 'image',
    label: 'Image',
    // Only where an image is under the caret or in the selection; its commands say so themselves.
    // A picture among words has the menu too, its alignments disabled with their reason (#2333):
    // a step of its size runs on it.
    shownWhen: (context) =>
      context.canRun('image.align.left') || context.canRun('image.size.bigger'),
    rows: [
      [
        {
          command: 'image.align.left',
          icon: 'align-left',
          label: 'Left',
          caption: 'Align',
          side: 'align image',
        },
        {
          command: 'image.align.center',
          icon: 'align-center',
          label: 'Center',
          side: 'align image',
        },
        { command: 'image.align.right', icon: 'align-right', label: 'Right', side: 'align image' },
      ],
      [
        // A step of about 12% narrower or wider, as ⇧⌘, and ⇧⌘. make it (#2344).
        {
          command: 'image.size.smaller',
          icon: 'size-smaller',
          label: 'Smaller',
          caption: 'Size',
          side: 'image size',
        },
        { command: 'image.size.bigger', icon: 'size-bigger', label: 'Bigger', side: 'image size' },
      ],
      one({ command: 'image.size.original', icon: 'original-size', label: 'Original Size' }),
      // Edit in Preview is the editor's own (#525), where the host can open files. Alt Text… is the
      // agents' plugin's (#553): the item appears when its command, `image.altText`, is registered,
      // and says "Added" when the image has alt text.
      one({ command: 'image.edit', icon: 'preview', label: 'Edit in Preview' }),
      // Crop… is the editor's own (#624), where the host can write a cropped copy.
      one({ command: 'image.crop', icon: 'crop', label: 'Crop…' }),
      one({
        command: 'image.altText',
        icon: 'alt-text',
        label: 'Alt Text…',
        note: (state) => (imageInSelection(state)?.alt ? 'Added' : undefined),
      }),
    ],
  },
  {
    id: 'review',
    label: 'Review',
    rows: [
      // In the menu bar's order (#2358): Accept All Changes and Stop Tracking, then Review Changes,
      // Next and Previous, then the change at the caret. A line's two items drop the noun their
      // line shares: Accept Change is Accept here.
      one({ command: 'review.acceptAllStop', icon: 'acceptAll' }),
      one({ command: 'review.start', icon: 'review' }),
      [
        { command: 'review.next', icon: 'next', label: 'Next' },
        { command: 'review.previous', icon: 'previous', label: 'Previous' },
      ],
      [
        { command: 'change.accept', icon: 'accept', label: 'Accept' },
        { command: 'change.reject', icon: 'reject', label: 'Reject' },
      ],
      one({ command: 'highlight.toggle', icon: 'highlight' }),
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    rows: [
      one({ command: 'edit.cut', icon: 'cut', keys: '⌘X' }),
      one({ command: 'edit.copy', icon: 'copy', keys: '⌘C' }),
      one({ command: 'edit.paste', icon: 'paste', keys: '⌘V' }),
      one({ command: 'edit.pastePlain', icon: 'pastePlain' }),
    ],
  },
];

/**
 * The order of the menu bar's commands, menu by menu, from the palette's menus (#2358): the menu bar
 * lists a menu's registered commands in this order, and those it doesn't name after them. The Table
 * menu keeps its own order: the palette's is a grid of row and column pairs.
 */
export const MENU_ORDER: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  MENUS.filter((menu) => menu.id !== 'table').map((menu) => [
    menu.id,
    menu.rows.flat().map((spec) => spec.command),
  ]),
);

/** An item as it is shown now. */
export interface ShownItem {
  /** The command's id: what the item runs, and what names it in the page. */
  id: string;
  icon: ToolbarIcon;
  /** What the menu says: the menu's word, or the command's title. */
  label: string;
  /** The command's name as a hint says it: "Link", for a title that opens a box, "Link…". */
  name: string;
  /** The shortcut as the Mac writes it, or null for a command with none. */
  keys: string | null;
  /** The shortcut for `aria-keyshortcuts`, when the registry binds one. */
  aria: string | null;
  enabled: boolean;
  /** Why the item can't be used here, which its hint says; null when it can. */
  reason: string | null;
  /** Whether the command can be on or off, as Bold is: it says whether it is active. */
  toggle: boolean;
  /** Whether the command is on where the selection is, as Bold is inside bold text. */
  active: boolean;
  /** Words over the item's line, when it is the first of one that has them. */
  caption: string | null;
  /** What the item is for (row, column), which its accessible name adds; null for most. */
  side: string | null;
  /** A word drawn where the keys are, for what is done already ("Added"); null for most. */
  note: string | null;
  /** Drawn as its label alone, in a line of short buttons. */
  compact: boolean;
}

interface ShownMenu {
  id: MenuId;
  label: string;
  /** The header: the menu's name, or what its selection is. */
  heading: string;
  /** The names of the two sides of a menu of pairs, or null. */
  sides: readonly [string, string] | null;
  rows: ShownItem[][];
}

/** The bar as it is shown: Ask, if the agents are there, Comment, and the menus that have items. */
export interface ShownBar {
  /** The buttons before the menus, in order: those of `LEADS` whose commands are registered. */
  leads: ShownItem[];
  menus: ShownMenu[];
}

function shown(
  spec: ItemSpec,
  command: EditorCommand,
  state: EditorState,
  context: Context,
): ShownItem {
  const title = typeof command.title === 'function' ? command.title(state) : command.title;
  const name = title.replace(/…$/, '');
  const reason = disabledReasonOf(command, state) ?? spec.reason?.(state, context) ?? null;
  return {
    id: command.id,
    icon: spec.icon,
    label: spec.label ?? title,
    name,
    keys: command.shortcut ? formatShortcut(command.shortcut) : (spec.keys ?? null),
    aria: command.shortcut ? ariaShortcut(command.shortcut) : null,
    enabled: reason === null,
    reason,
    toggle: command.isActive !== undefined,
    active: command.isActive?.(state) ?? false,
    caption: spec.caption ?? null,
    side: spec.side ?? null,
    note: spec.note?.(state) ?? null,
    compact: spec.compact === true,
  };
}

/** The toolbar as `commands` and `state` have it: the menus in the bar's order. */
export function shownBar(
  commands: readonly EditorCommand[],
  state: EditorState,
  /** What the selection holds; the Markdown parse's reading of `state` by default. */
  holds: Holds = selectionHolds(state),
): ShownBar {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const context: Context = {
    isOn: (id) => byId.get(id)?.isActive?.(state) ?? false,
    canRun: (id) => {
      const found = byId.get(id);
      return found !== undefined && disabledReasonOf(found, state) === undefined;
    },
    holds,
  };
  const item = (spec: ItemSpec): ShownItem[] => {
    const command = byId.get(spec.command);
    if (!command) return [];
    const found = shown(spec, command, state, context);
    return spec.onlyWhenOn && !found.enabled ? [] : [found];
  };
  const menus = MENUS.flatMap((menu) => {
    if (menu.shownWhen && !menu.shownWhen(context)) return [];
    const rows = menu.rows.map((row) => row.flatMap(item)).filter((row) => row.length > 0);
    return rows.length
      ? [
          {
            id: menu.id,
            label: menu.label,
            heading: menu.heading?.(state) ?? menu.label,
            sides: menu.sides ?? null,
            rows,
          },
        ]
      : [];
  });
  return { leads: LEADS.flatMap(item), menus };
}
