// What the menu bar holds, as a table: the design's list of menus and items, in plain data that
// knows nothing of how it's drawn. `native-menu.ts` turns it into the Mac's menu bar and, for a
// browser, into key handling. Add a row here for what the app does itself; a plugin's commands come
// from the registry (`EditorCommand.menu`), and take their place after a menu's own rows.

import { baseTitle, menuViewOf } from '@redlines/editor';
import type { CommandRegistry, EditorCommand, MenuView, ViewMode } from '@redlines/editor';
import { commandEntryId } from './shortcuts.ts';
import { TEXT_LEAST, TEXT_MOST, ZOOM_LEAST, ZOOM_MOST } from './text-size.ts';

export interface MenuCommands {
  /** Opens a new window, with an empty document. */
  create(): void;
  /** Asks for a file; it opens here if this window is untouched, else in a new one. */
  open(): void;
  /** Opens a file from Open Recent, as Open does: here if this window is untouched, else anew. */
  openRecent(path: string): void;
  /** Empties Open Recent. */
  clearRecent(): void;
  /**
   * File › Back and Forward (#1865): the file this window showed before the one it shows, and the
   * one it went back from, as a browser steps through its pages (file-history.ts).
   */
  goBack(): void;
  goForward(): void;
  save(): void;
  saveAs(): void;
  saveCopyWithPictures(): void;
  /** Turns the title bar's file name into a field for the new name (Save As without a file). */
  rename(): void;
  /** Moves the document's file to another folder, which the save panel chooses (#1350). */
  moveTo(): void;
  revealInFinder(): void;
  /** Opens the document in another window, which shows the same text as this one (a session). */
  openAnotherWindow(): void;
  print(): void;
  exportPdf(): void;
  /**
   * File › Render with Quarto… (#1605): asks HTML or PDF, renders the document with Quarto as it
   * reads now, and opens the result. Only the Mac app has it.
   */
  renderWithQuarto?(): void;
  /** Saves the document as a Word file, through a save panel (File › Export to Word…). */
  exportWord(): void;
  /** Opens a Word or Google Docs file as a new, unsaved document (File › Open .docx…). */
  openDocx(): void;
  /** Quits after asking each window about its unsaved edits. */
  quit(): void;
  /** Opens the About Redlines window, or brings it forward. */
  openAbout(): void;
  /**
   * Shows a view of the View menu. Redlines is shown in the look that was shown last, as the full
   * markup when the simple look shows, and does nothing when the full markup shows already
   * (`Editor.showView`).
   */
  setView(view: MenuView): void;
  /**
   * Turns Redlines' simple look on or off, as a click on a change bar does (`Editor.switchLook`);
   * only while Redlines shows.
   */
  switchLook(): void;
  /** Shows the sidebar at what it showed last, Files or Chat, or hides it. */
  toggleSidebar(): void;
  /** Opens the sidebar at the document's chat, or closes it when it is showing the chat. */
  showChat(): void;
  /** Shows the word count in the window's corner, or hides it (Preferences' switch). */
  toggleWordCount(): void;
  toggleTracking(): void;
  /** Shows resolved comments in the rail, or hides them. */
  toggleResolved(): void;
  /**
   * ⌘A: the selection grows by one step, out to the whole document (#2354); in a text field, the
   * field's text.
   */
  selectMore(): void;
  /** ⇧⌘A: the whole document at once; in a text field, the field's text. */
  selectAll(): void;
  /**
   * Undo, which goes to the document's history, or to the text field that has the keys: a comment
   * box, the find bar, a Preferences field (`MenuState.inDocument`).
   */
  undo(): void;
  redo(): void;
  /** Zooms every window one step up the window zoom's ladder (`ZOOM_LADDER`, text-size.ts), also from ⌘+ typed as "+". */
  zoomIn(): void;
  zoomOut(): void;
  /** Takes the zoom back to 100%. */
  actualSize(): void;
  /** Steps the text size up the ladder (text-size.ts), also the pinch's. */
  biggerText(): void;
  smallerText(): void;
  /** Takes the text size back to the theme's own. */
  actualTextSize(): void;
  /** Checks for an update now, and says what it found in a notification. */
  checkForUpdates(): void;
  /** Opens the Preferences window, or brings it forward. */
  openPreferences(): void;
  /** Opens the folder of agent logs in Finder. */
  showAgentLogs(): void;
  /** Help › Report a Problem…: a filled-in issue to review and send. */
  reportProblem(): void;
  /** Help › Reveal Log: the crash log in Finder. */
  revealCrashLog(): void;
  /**
   * Help › Write to Log… and Reveal Dev Log, in dev builds only (#1205): a release build has no dev
   * log, and leaves these out, so that its Help menu has neither row.
   */
  writeToLog?(): void;
  revealDevLog?(): void;
  /**
   * Help › Welcome to Redlines, in every build (#2351): the app's own document to try it in, here
   * when the window holds nothing, and otherwise in a window of its own.
   */
  welcomeDocument(): void;
  /** Help › Replay Onboarding, in dev builds only (#1206): the first-launch sheet and tour again. */
  replayOnboarding?(): void;
  /**
   * Help › Start as a New Install… and Restore My Setup, in dev builds only (#1874): everything a
   * first run wouldn't find is set aside, and put back. Restore can be chosen while a setup is set
   * aside.
   */
  startAsNewInstall?(): void;
  restoreSetup?(): void;
  canRestoreSetup?(): boolean;
}

/** What rows can follow: their check marks, whether they can be chosen, and their labels. */
export interface MenuState {
  /**
   * Whether the document is a Plain-only file (text or code): it has Plain alone, and no Track
   * Changes or review (`EditorUiState.kind`).
   */
  plainOnly: boolean;
  view: ViewMode;
  tracking: boolean;
  hasRedlines: boolean;
  /** The editor's `EditorUiState.canAcceptAll`: a change in the selection, or in the document. */
  canAcceptAll: boolean;
  sidebarOpen: boolean;
  /** What the sidebar shows (#1194); the file list when it says nothing. */
  sidebarView?: 'files' | 'chat';
  /** Whether the rail shows resolved comments. */
  showResolved: boolean;
  /** Whether the word count is shown in the window's corner. */
  showWordCount: boolean;
  /** The window zoom (zoom.ts), a rung of its ladder (`ZOOM_LADDER`); none until the page follows the app's. */
  zoom: number | null;
  /** The text size, any whole percent from 25 to 400 as a multiple of the theme's own. */
  textSize: number;
  /** Whether the document is a file, which can be shown in Finder. */
  hasFile: boolean;
  /**
   * Whether File › Render with Quarto… can run (#1605): Quarto is installed where the app looks for
   * it, and the document is a saved `.qmd` or `.Rmd` file.
   */
  quartoRender?: boolean;
  /** The files Open Recent lists, newest first: those that are still there. */
  recent: readonly string[];
  /** Whether this window has shown a file before the one it shows, for File › Back (#1865). */
  canGoBack?: boolean;
  /** Whether Back left a file ahead, for File › Forward. */
  canGoForward?: boolean;
  /** The name of the file Back opens, as its window's title shows it, for the row to say (#2341). */
  backTo?: string | null;
  /** The name of the file Forward opens. */
  forwardTo?: string | null;
  /** The editor's `EditorUiState.activeCommands`. */
  activeCommands: readonly string[];
  /** The editor's `EditorUiState.enabledCommands`. */
  enabledCommands: readonly string[];
  /** The editor's `EditorUiState.disabledReasons`: why each command that can't run can't. */
  disabledReasons: Readonly<Record<string, string>>;
  /** The editor's `EditorUiState.commandTitles`: the titles that count the selection. */
  commandTitles: Readonly<Record<string, string>>;
  /** The editor's `EditorUiState.undo`: what Undo would take back, or null for nothing or no name. */
  undo: string | null;
  /** The editor's `EditorUiState.redo`. */
  redo: string | null;
  /** The editor's `EditorUiState.canUndo`. */
  canUndo: boolean;
  /** The editor's `EditorUiState.canRedo`. */
  canRedo: boolean;
  /**
   * Whether Undo and Redo are the document's: its window has the keys, and no text field of the
   * page or of another window (Preferences) has them. A field keeps its own history, which the
   * app can't see, so its items read plain and are always enabled.
   */
  inDocument: boolean;
}

/** One of the Mac's standard items, which it draws and handles itself. */
interface StandardRow {
  item:
    | 'Separator'
    | 'Undo'
    | 'Redo'
    | 'Cut'
    | 'Copy'
    | 'Paste'
    | 'Fullscreen'
    | 'CloseWindow'
    | 'Minimize'
    | 'Maximize'
    | 'BringAllToFront'
    | 'Services'
    | 'Hide'
    | 'HideOthers'
    | 'ShowAll';
  text?: string;
}

export interface ActionRow {
  text: string;
  /**
   * Which shortcut is the row's (shortcuts.ts): `command:<id>` for a registered command, else the
   * menu and the text, as in `File/Save`. Set by `appMenuModel`.
   */
  id?: string;
  /** In Tauri's notation, such as 'Shift+CmdOrCtrl+E'. */
  accelerator?: string;
  action: () => void;
  /** Makes it an item with a check mark, which shows what this says. */
  checked?: (state: MenuState) => boolean;
  /** Always greyed out, as an empty Open Recent's Clear Menu is. */
  disabled?: true;
  /** Whether it can be chosen, when that can change. A disabled item takes its shortcut with it. */
  enabled?: (state: MenuState) => boolean;
  /** Its label, when that can change. `text` is the label until the state is known. */
  textFor?: (state: MenuState) => string;
  /**
   * The accelerator is for the menu bar alone, and no key handler stands in for it where there is
   * no menu bar: the editor's keymap has the key, or the browser keeps it.
   */
  keyInMenuOnly?: true;
  /** More words the command palette finds it by, besides its text and its menu's title. */
  synonyms?: readonly string[];
}

export interface SubmenuRow {
  text: string;
  rows: readonly MenuRow[];
  /**
   * For a submenu whose rows come and go, such as Open Recent: `rows` are drawn from the state
   * whenever `key` says something new. Only action rows and separators.
   */
  dynamic?: {
    key: (state: MenuState) => string;
    rows: (state: MenuState) => readonly MenuRow[];
  };
}

export type MenuRow = StandardRow | ActionRow | SubmenuRow;

interface AppMenu {
  title: string;
  rows: readonly MenuRow[];
  /** The Mac's Window menu, to which it adds the open windows. */
  windowsMenu?: true;
  /** The Mac's Help menu, which adds its search field. */
  helpMenu?: true;
}

export interface MenuModel {
  menus: readonly AppMenu[];
}

const MODIFIERS: Readonly<Record<string, string>> = {
  mod: 'CmdOrCtrl',
  cmd: 'Cmd',
  meta: 'Cmd',
  m: 'Cmd',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  c: 'Ctrl',
  alt: 'Alt',
  a: 'Alt',
  shift: 'Shift',
  s: 'Shift',
};

/** Writes a shortcut in CodeMirror's notation in Tauri's: `Mod-b` is `CmdOrCtrl+B`. */
export function acceleratorFor(shortcut: string): string {
  // As CodeMirror splits it: a "-" at the end is the key itself, as in `Mod--`.
  const parts = shortcut.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  const modifiers = parts.map((part) => MODIFIERS[part.toLowerCase()] ?? part);
  return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join('+');
}

/** "Undo Typing": the item's name and what it does, or just the name for no step or no name. */
const stepTitle = (verb: string, step: string | null) => (step ? `${verb} ${step}` : verb);

const acceleratorOf = (shortcut: string | undefined) =>
  shortcut ? acceleratorFor(shortcut) : undefined;

const SEPARATOR: StandardRow = { item: 'Separator' };

/** Paste as Plain Text's command, which the Edit menu shows beside the Mac's Paste. */
const PASTE_PLAIN = 'edit.pastePlain';

/**
 * Commands whose rows the menus place among their own, where those rows were before they were
 * commands (#2358): never moved by becoming one. A menu's other commands follow its own rows.
 */
const PLACED: ReadonlySet<string> = new Set([
  PASTE_PLAIN,
  'review.acceptAllStop',
  'review.start',
  'review.next',
  'review.previous',
]);

/** Rows without a separator next to another, as a menu with no `PLACED` command registered has. */
const tidy = (rows: readonly MenuRow[]): MenuRow[] =>
  rows.filter((row, i) => !(row === SEPARATOR && rows[i - 1] === SEPARATOR));

function commandRow(command: EditorCommand, registry: CommandRegistry): ActionRow {
  const { id } = command;
  return {
    id: commandEntryId(id),
    text: baseTitle(command),
    ...(typeof command.title === 'function'
      ? { textFor: (state: MenuState) => state.commandTitles[id] ?? baseTitle(command) }
      : {}),
    // The key the command came with: the person's own are applied by the shortcuts (shortcuts.ts).
    accelerator: acceleratorOf(
      command.defaultShortcut === undefined ? command.shortcut : command.defaultShortcut,
    ),
    action: () => void registry.run(id),
    checked: command.isActive ? (state) => state.activeCommands.includes(id) : undefined,
    // Every command can be disabled: a Plain-only file disables all but a few (`disabledReasonOf`).
    enabled: (state) => state.enabledCommands.includes(id),
    keyInMenuOnly: true,
  };
}

/**
 * Makes a check for commands registered or taken out after the menu bar was drawn: their keys
 * follow, and the menu bar doesn't. A plugin must register before it. The check says so in the
 * console, once for each change.
 */
export function drawnCommandsCheck(registry: CommandRegistry): () => void {
  // By id: the registry lists a command with the key it has now, a new object when that changes.
  let drawn = registry.list().map(({ id }) => id);
  return () => {
    const current = registry.list().map(({ id }) => id);
    const changed = [
      ...current.filter((id) => !drawn.includes(id)),
      ...drawn.filter((id) => !current.includes(id)),
    ];
    if (!changed.length) return;
    drawn = current;
    console.error(
      `The menu bar was drawn without these changes to the commands: ${changed.join(', ')}`,
    );
  };
}

/** The menu bar. It holds the commands registered by now, so plugins register theirs first. */
export function appMenuModel(
  commands: MenuCommands,
  registry: CommandRegistry,
  options: {
    browser?: boolean;
    /**
     * The order of each menu's registered commands, by menu: the palette's (`MENU_ORDER` of
     * @redlines/toolbar, #2358), so that the menu bar and the palette list them alike. A command it
     * doesn't name follows, in the registry's order.
     */
    order?: Readonly<Record<string, readonly string[]>>;
  } = {},
): MenuModel {
  // In a browser the zoom is the browser's own: its three keys stay with it (design §5.1).
  const zoomKey = options.browser ? { keyInMenuOnly: true as const } : {};
  /** A menu's registered commands, in the palette's order where it gives one. */
  const commandsOf = (menu: NonNullable<EditorCommand['menu']>): EditorCommand[] => {
    const listed = registry.list().filter((command) => command.menu === menu);
    const order = options.order?.[menu];
    if (!order) return listed;
    const rank = (command: EditorCommand) => {
      const at = order.indexOf(command.id);
      return at < 0 ? order.length : at;
    };
    // Stable: those the order doesn't name keep the registry's order, after the others.
    return listed
      .map((command, index) => ({ command, index }))
      .sort((a, b) => rank(a.command) - rank(b.command) || a.index - b.index)
      .map(({ command }) => command);
  };
  /**
   * The rows of the commands `ids` registered with `menu`, in that order, where that menu places
   * them: a command that names no menu, or another, has no row here.
   */
  const placed = (menu: NonNullable<EditorCommand['menu']>, ...ids: string[]): MenuRow[] =>
    ids.flatMap((id) => {
      const command = registry.list().find((one) => one.id === id && one.menu === menu);
      return command ? [commandRow(command, registry)] : [];
    });
  /** The rows of `commands`, with a separator wherever the group changes. */
  const rowsOfCommands = (commands: readonly EditorCommand[]): MenuRow[] =>
    commands.flatMap((command, i) => {
      const row = commandRow(command, registry);
      return i > 0 && commands[i - 1]?.group !== command.group ? [SEPARATOR, row] : [row];
    });
  /**
   * A menu's own rows, then its registered commands in order, set apart from them, with a separator
   * wherever the group changes.
   */
  const withCommands = (
    menu: NonNullable<EditorCommand['menu']>,
    rows: readonly MenuRow[],
    last: readonly MenuRow[] = [],
  ): MenuRow[] => {
    // Paste as Plain Text has its place beside Paste, among the Mac's items, and so on (`PLACED`).
    const commandRows = rowsOfCommands(commandsOf(menu).filter(({ id }) => !PLACED.has(id)));
    const body =
      rows.length && commandRows.length
        ? [...rows, SEPARATOR, ...commandRows]
        : [...rows, ...commandRows];
    // The rows that close the menu, as the Mac's Enter Full Screen closes View, come after them.
    return last.length ? [...body, SEPARATOR, ...last] : body;
  };
  // Redlines is checked in both its looks: Simple is its simple look, no view of its own.
  const viewRow = (view: MenuView, text: string, key: string): ActionRow => ({
    text,
    accelerator: `Alt+CmdOrCtrl+${key}`,
    action: () => commands.setView(view),
    checked: (state) => menuViewOf(state.view) === view,
    // A Plain-only file has Plain alone (the title bar's menu says why, in its hint).
    enabled: view === 'raw' ? undefined : (state) => !state.plainOnly,
  });
  const menus: AppMenu[] = [
    {
      title: 'Redlines',
      rows: [
        { text: 'About Redlines', action: () => commands.openAbout() },
        { text: 'Check for Updates…', action: () => commands.checkForUpdates() },
        SEPARATOR,
        {
          text: 'Preferences…',
          accelerator: 'CmdOrCtrl+,',
          action: () => commands.openPreferences(),
        },
        SEPARATOR,
        { item: 'Services' },
        SEPARATOR,
        { item: 'Hide', text: 'Hide Redlines' },
        { item: 'HideOthers' },
        { item: 'ShowAll' },
        SEPARATOR,
        // Not the predefined Quit, which would end the app without asking about unsaved edits.
        {
          text: 'Quit Redlines',
          accelerator: 'CmdOrCtrl+Q',
          action: () => commands.quit(),
          keyInMenuOnly: true,
        },
      ],
    },
    {
      title: 'File',
      rows: withCommands('file', [
        {
          text: 'New',
          accelerator: 'CmdOrCtrl+N',
          action: () => commands.create(),
          keyInMenuOnly: true,
        },
        { text: 'Open…', accelerator: 'CmdOrCtrl+O', action: () => commands.open() },
        {
          text: 'Open Recent',
          rows: [],
          dynamic: {
            key: (state) => state.recent.join('\n'),
            rows: (state) => [
              ...state.recent.map((path) => ({
                text: path.split(/[\\/]/).pop() || path,
                action: () => commands.openRecent(path),
              })),
              ...(state.recent.length ? [SEPARATOR] : []),
              {
                text: 'Clear Menu',
                action: () => commands.clearRecent(),
                ...(state.recent.length ? {} : { disabled: true as const }),
              },
            ],
          },
        },
        SEPARATOR,
        // Between the files this window has shown (#1865), with no button on screen. ⌃⌘← and ⌃⌘→:
        // ⌥⌘← and ⌥⌘→ are a table's Insert Column Left and Right, and ⌘[ and ⌘] Outdent and Indent.
        // Each names the file it goes to (#2341), and is plain and gray with nowhere to go.
        {
          text: 'Back',
          accelerator: 'Ctrl+Cmd+ArrowLeft',
          action: () => commands.goBack(),
          enabled: (state) => state.canGoBack === true,
          textFor: (state) => goesTo('Back', state.canGoBack ? state.backTo : null),
          synonyms: ['previous file', 'history', 'go back'],
        },
        {
          text: 'Forward',
          accelerator: 'Ctrl+Cmd+ArrowRight',
          action: () => commands.goForward(),
          enabled: (state) => state.canGoForward === true,
          textFor: (state) => goesTo('Forward', state.canGoForward ? state.forwardTo : null),
          synonyms: ['next file', 'history', 'go forward'],
        },
        SEPARATOR,
        { text: 'Save', accelerator: 'CmdOrCtrl+S', action: () => commands.save() },
        { text: 'Save As…', accelerator: 'Shift+CmdOrCtrl+S', action: () => commands.saveAs() },
        // One file for sending, each picture inside it; the document is unchanged (#1604).
        {
          text: 'Save a Copy with Pictures Inside…',
          action: () => commands.saveCopyWithPictures(),
        },
        { text: 'Rename…', action: () => commands.rename() },
        {
          text: 'Move To…',
          action: () => commands.moveTo(),
          enabled: (state) => state.hasFile,
        },
        {
          text: 'Reveal in Finder',
          action: () => commands.revealInFinder(),
          enabled: (state) => state.hasFile,
        },
        SEPARATOR,
        // Closing asks about unsaved edits through the window's close request.
        { item: 'CloseWindow', text: 'Close' },
        SEPARATOR,
        { text: 'Open .docx…', action: () => commands.openDocx() },
        { text: 'Export to Word…', action: () => commands.exportWord() },
        SEPARATOR,
        { text: 'Print…', accelerator: 'CmdOrCtrl+P', action: () => commands.print() },
        { text: 'Export as PDF…', action: () => commands.exportPdf() },
        {
          text: 'Render with Quarto…',
          action: () => commands.renderWithQuarto?.(),
          enabled: (state) => state.quartoRender === true,
        },
      ]),
    },
    {
      title: 'Edit',
      rows: withCommands('edit', [
        // The app's own items, not the Mac's: the window retitles a standard Undo from its own undo
        // manager each time the menu opens, which holds WebKit's typing and not the history.
        {
          text: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          action: () => commands.undo(),
          textFor: (state) => stepTitle('Undo', state.inDocument ? state.undo : null),
          enabled: (state) => !state.inDocument || state.canUndo,
          keyInMenuOnly: true,
        },
        {
          text: 'Redo',
          accelerator: 'Shift+CmdOrCtrl+Z',
          action: () => commands.redo(),
          textFor: (state) => stepTitle('Redo', state.inDocument ? state.redo : null),
          enabled: (state) => !state.inDocument || state.canRedo,
          keyInMenuOnly: true,
        },
        SEPARATOR,
        { item: 'Cut' },
        { item: 'Copy' },
        { item: 'Paste' },
        // Paste as Plain Text, a command (#2358), stays beside the Mac's Paste.
        ...placed('edit', PASTE_PLAIN),
        // The app's own items, not the Mac's Select All: ⌘A grows the selection by steps and ⇧⌘A
        // takes everything (#2354). The editor's keymap has both keys; in a text field the menu's
        // row selects the field's text, as the Mac's item would.
        {
          text: 'Select More',
          accelerator: 'CmdOrCtrl+A',
          action: () => commands.selectMore(),
          keyInMenuOnly: true,
        },
        {
          text: 'Select All',
          accelerator: 'Shift+CmdOrCtrl+A',
          action: () => commands.selectAll(),
          keyInMenuOnly: true,
        },
      ]),
    },
    { title: 'Insert', rows: withCommands('insert', []) },
    {
      title: 'Format',
      // The picture's commands are a submenu of Format (#2358), as the palette's Image menu.
      rows: ((): MenuRow[] => {
        const rows = withCommands('format', []);
        const image = rowsOfCommands(commandsOf('image'));
        if (!image.length) return rows;
        const submenu: SubmenuRow = { text: 'Image', rows: image };
        return rows.length ? [...rows, SEPARATOR, submenu] : [submenu];
      })(),
    },
    { title: 'Paragraph', rows: withCommands('paragraph', []) },
    {
      title: 'Table',
      rows: withCommands(
        'table',
        // The same command as Insert › Table, where Word and Docs have it too; its key is shown
        // there, once. Without that command (an app with no formatting) the row isn't drawn.
        registry.list().some(({ id }) => id === 'block.table')
          ? [
              {
                text: 'Insert Table',
                action: () => void registry.run('block.table'),
                enabled: (state: MenuState) => state.enabledCommands.includes('block.table'),
              },
            ]
          : [],
      ),
    },
    {
      title: 'View',
      rows: withCommands(
        'view',
        [
          // ⌥⌘1 to ⌥⌘4, in the menu's order: Word for Mac uses ⌥⌘1 to ⌥⌘3 for headings, kept unless
          // the clash proves real (design §14, open question 6).
          viewRow('clean', 'Clean', '1'),
          viewRow('redlines', 'Redlines', '2'),
          viewRow('raw', 'Plain', '3'),
          SEPARATOR,
          // The simple look is no view of its own but a switch of Redlines' (#330, design §5.3): on
          // while it shows, off in the full markup, and not there to choose in Clean and Plain, which
          // have no look. It does what a click on a change bar does, for a keyboard and VoiceOver.
          {
            text: 'Simple Look',
            accelerator: 'Alt+CmdOrCtrl+4',
            action: () => commands.switchLook(),
            checked: (state) => state.view === 'simple',
            enabled: (state) => menuViewOf(state.view) === 'redlines',
          },
          SEPARATOR,
          // ⌘+ is written as the equals key it shares: the menu bar's parser has no plus key, and
          // "+" typed reaches the same row through the page (native-menu.ts, installPlusKeys).
          {
            text: 'Actual Size',
            accelerator: 'CmdOrCtrl+0',
            action: () => commands.actualSize(),
            enabled: (state) => state.zoom !== null && state.zoom !== 1,
            ...zoomKey,
          },
          {
            text: 'Zoom In',
            accelerator: 'CmdOrCtrl+=',
            action: () => commands.zoomIn(),
            enabled: (state) => state.zoom !== null && state.zoom < ZOOM_MOST,
            ...zoomKey,
          },
          {
            text: 'Zoom Out',
            accelerator: 'CmdOrCtrl+-',
            action: () => commands.zoomOut(),
            enabled: (state) => state.zoom !== null && state.zoom > ZOOM_LEAST,
            ...zoomKey,
          },
          SEPARATOR,
          // Text Zoom's keys keep the Mac's Ctrl and Cmd off the Mac too, as Show Sidebar's do: a row
          // has one accelerator for every platform, and Windows and Linux get keys of their own
          // when they are supported.
          {
            text: 'Actual Text Size',
            accelerator: 'Ctrl+Cmd+0',
            action: () => commands.actualTextSize(),
            enabled: (state) => state.textSize !== 1,
          },
          {
            text: 'Larger Text',
            accelerator: 'Ctrl+Cmd+=',
            action: () => commands.biggerText(),
            enabled: (state) => state.textSize < TEXT_MOST,
          },
          {
            text: 'Smaller Text',
            accelerator: 'Ctrl+Cmd+-',
            action: () => commands.smallerText(),
            enabled: (state) => state.textSize > TEXT_LEAST,
          },
          SEPARATOR,
          // The sidebar holds the files and the chat (#1892): one name for it, everywhere.
          {
            text: 'Show Sidebar',
            accelerator: 'Ctrl+Cmd+S',
            action: () => commands.toggleSidebar(),
            textFor: (state) => (state.sidebarOpen ? 'Hide Sidebar' : 'Show Sidebar'),
          },
          {
            text: 'Show Chat',
            accelerator: 'Ctrl+Cmd+C',
            action: () => commands.showChat(),
            textFor: (state) =>
              state.sidebarOpen && state.sidebarView === 'chat' ? 'Hide Chat' : 'Show Chat',
          },
          {
            text: 'Show Word Count',
            action: () => commands.toggleWordCount(),
            textFor: (state) => (state.showWordCount ? 'Hide Word Count' : 'Show Word Count'),
          },
          SEPARATOR,
          // Word's name and place for the second window of one document.
          {
            text: 'New Window',
            action: () => commands.openAnotherWindow(),
            enabled: (state) => state.hasFile,
          },
        ],
        [
          // The Mac's own, which says Exit Full Screen while the window is. Always the last row.
          { item: 'Fullscreen', text: 'Enter Full Screen' },
        ],
      ),
    },
    {
      title: 'Review',
      rows: withCommands(
        'review',
        tidy([
          {
            text: 'Track Changes',
            accelerator: 'Shift+CmdOrCtrl+E',
            action: () => commands.toggleTracking(),
            checked: (state) => state.tracking,
            enabled: (state) => !state.plainOnly,
          },
          // After Track Changes, as before it was a command (#2358, design §5.3).
          ...placed('review', 'review.acceptAllStop'),
          SEPARATOR,
          // Review Changes, Next Change and Previous Change: the review's commands, which a document
          // with any redlines enables (`hasRedlines`), comments and highlights included.
          ...placed('review', 'review.start', 'review.next', 'review.previous'),
          SEPARATOR,
          // A rail option, with the other things the Review menu does to the rail. Any document can
          // show them.
          {
            text: 'Show Resolved Comments',
            action: () => commands.toggleResolved(),
            checked: (state) => state.showResolved,
          },
        ]),
      ),
    },
    {
      title: 'Window',
      windowsMenu: true,
      rows: [
        { item: 'Minimize' },
        { item: 'Maximize', text: 'Zoom' },
        SEPARATOR,
        { item: 'BringAllToFront' },
      ],
    },
    {
      title: 'Help',
      helpMenu: true,
      rows: [
        { text: 'Welcome to Redlines', action: () => commands.welcomeDocument() },
        SEPARATOR,
        { text: 'Report a Problem…', action: () => commands.reportProblem() },
        { text: 'Reveal Log', action: () => commands.revealCrashLog() },
        ...(commands.writeToLog && commands.revealDevLog
          ? [
              SEPARATOR,
              {
                text: 'Write to Log…',
                accelerator: 'Alt+Shift+CmdOrCtrl+L',
                action: () => commands.writeToLog?.(),
              },
              { text: 'Reveal Dev Log', action: () => commands.revealDevLog?.() },
            ]
          : []),
        ...(commands.replayOnboarding
          ? [{ text: 'Replay Onboarding', action: () => commands.replayOnboarding?.() }]
          : []),
        ...(commands.startAsNewInstall && commands.restoreSetup
          ? [
              {
                text: 'Start as a New Install…',
                action: () => commands.startAsNewInstall?.(),
              },
              {
                text: 'Restore My Setup',
                action: () => commands.restoreSetup?.(),
                enabled: () => commands.canRestoreSetup?.() === true,
              },
            ]
          : []),
        SEPARATOR,
        { text: 'Show Agent Logs', action: () => commands.showAgentLogs() },
      ],
    },
  ];
  // Format, Paragraph and Table hold only commands, and a menu with nothing in it isn't shown.
  return { menus: menus.filter((menu) => menu.rows.length).map(withIds) };
}

/** The menu with an id on each action row that has none: the menu's title and the row's text. */
function withIds(menu: AppMenu): AppMenu {
  const rows = (list: readonly MenuRow[]): MenuRow[] =>
    list.map((row) => {
      if ('rows' in row) return { ...row, rows: rows(row.rows) };
      if ('action' in row && !row.id) return { ...row, id: `${menu.title}/${row.text}` };
      return row;
    });
  return { ...menu, rows: rows(menu.rows) };
}

/** The most characters of a file's name a Back or Forward row shows; a longer one loses its middle. */
export const GOES_TO_MOST = 40;

/** `Back to “Build 25.md”`, or the plain word when there is no file to name. */
export function goesTo(word: string, name: string | null | undefined): string {
  if (!name) return word;
  // Cut by characters, not UTF-16 units, so that an emoji isn't split in two.
  const chars = Array.from(name);
  const half = Math.floor((GOES_TO_MOST - 1) / 2);
  const shown =
    chars.length <= GOES_TO_MOST
      ? name
      : `${chars.slice(0, GOES_TO_MOST - 1 - half).join('')}…${chars.slice(-half).join('')}`;
  return `${word} to “${shown}”`;
}
