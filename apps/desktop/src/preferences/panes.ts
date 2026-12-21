// The five panes of the Preferences window (design, Preferences): a few rows each, a label and a
// control, which apply at once. A pane holds only what the table in the design lists, and what the
// installed plugins contribute to it (`SettingContribution`); the Agents pane is filled by the
// agents' own code (`deps.agentsPane`).

import type { SettingContribution } from '@redlines/plugin-api';
import { THEMES, type ThemeName } from '@redlines/themes';
import { iconRotationLabel } from '../dock-icon.ts';
import { isDocument } from '../file-names.ts';
import { deriveHandle, toHandle } from '../handle.ts';
import {
  imageFolderNameOf,
  imageFolderNameProblem,
  type AppearanceChoice,
  type Settings,
} from '../settings.ts';
import {
  QUICK_LOOK_IN_SETTINGS,
  QUICK_LOOK_SWITCHES,
  quickLookOn,
  quickLookTurnedOff,
  quickLookUnknown,
  type QuickLookState,
} from '../quick-look-state.ts';
import type { ShortcutEntry } from '../shortcuts.ts';
import { stepSize } from '../text-size.ts';
import { createColorPicker } from '../ui/color-picker.ts';
import { renderShortcutsPane } from './shortcuts-pane.ts';

export type PaneId = 'general' | 'editor' | 'appearance' | 'agents' | 'shortcuts';

/** The panes, left to right along the top, each with its label under its icon. */
export const PANES: readonly { id: PaneId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'editor', label: 'Editor' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'agents', label: 'Agents' },
  { id: 'shortcuts', label: 'Shortcuts' },
];

/** A group of rows under a small heading: what the filter names beside each result. */
interface Section {
  title: string;
  rows: HTMLElement[];
}

/** A path as a shell takes it: as it is when it holds nothing a shell reads, else in quotes. */
function shellWord(path: string): string {
  return /^[\w/.+-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * Whether the command line is linked, and whose it is (#1890, `Present` in command_line.rs): this
 * copy's, with whether Remove can take it away without an administrator; another copy of
 * Redlines', which Install replaces; somebody else's, which Install leaves; or none.
 */
export type CommandLineStatus =
  | { state: 'this'; linked: string; onPath: boolean; removable: boolean; shared: boolean }
  | { state: 'other'; linked: string; gone: boolean; shared: boolean }
  | { state: 'notOurs'; linked: string; what: string; shared: boolean }
  | { state: 'none' };

/** Where the command line's link is, and whether its folder is on the shell's PATH. */
export interface CommandLineLink {
  linked: string;
  onPath: boolean;
}

/**
 * What installing the command line in /usr/local/bin did: linked it; or not, because macOS got no
 * administrator's password (the person cancelled, or couldn't give one), or for another reason that
 * `why` says. Either way the home folder is offered then.
 */
export type CommandLineInstall =
  | ({ outcome: 'linked' } & CommandLineLink)
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; why: string };

/**
 * Which app opens `.qmd` files, as macOS says (default_app.rs): Redlines (whichever copy), or
 * another app by its name, or none. An app opens a type of file, and the type macOS gives `.qmd`
 * may be another app's, which has other extensions too: `also` lists them, in lower case, and
 * making Redlines the default takes them with it.
 */
export type QmdOpens =
  { status: 'redlines' } | { status: 'other'; app: string | null; also: string[] };

/**
 * Which app opens Markdown files, as macOS says: Redlines (whichever copy), another app by its
 * name, or none; or nobody can tell, on an older macOS, Windows or Linux. Where macOS says what
 * opens `.qmd` files too, `qmd` has it.
 */
export type DefaultApp = (
  { status: 'redlines' } | { status: 'other'; app: string | null } | { status: 'unknown' }
) & { qmd?: QmdOpens };

/**
 * Whether Quick Look previews `.qmd` files with Redlines on this Mac (quick_look.rs): another app's
 * file type may claim them, which Quick Look shows as plain text. `kind` is how macOS describes that
 * type, and `app` the app that opens it, as macOS names them.
 */
export type QuartoQuickLook =
  | { status: 'previewed' }
  | { status: 'claimed'; kind: string | null; app: string | null }
  | { status: 'unknown' };

/**
 * What asking macOS to open files in Redlines did: it does now, or macOS kept the app that opens
 * them (by its name, if any), as when the person said no.
 */
export type Opened = { outcome: 'made' } | { outcome: 'kept'; app: string | null };

/**
 * What asking macOS to open Markdown files in Redlines did, and `.qmd` files too, in `qmd`, where
 * they were asked for: not where Redlines opened them already, or the person said no to Markdown
 * first.
 */
export type DefaultAppChange = Opened & { qmd?: Opened };

export interface PaneDeps {
  /** Takes back every "Don't ask again" of the alert for an edit that can't be tracked. */
  askAgain?: () => void;
  /** The settings as stored now. */
  settings: () => Settings;
  /** Changes some settings, at once. */
  update: (change: Partial<Settings>) => void;
  /** Who git says the person is, shown in the name and handle fields until they are set. */
  gitIdentity?: { name: string; handle: string };
  /**
   * Links the `redlines` command line in /usr/local/bin, where every shell finds it, and macOS asks
   * for an administrator if that folder needs one; rejects with a sentence that says why it
   * couldn't, as when somebody else's `redlines` is there.
   */
  installCommandLine: () => Promise<CommandLineInstall>;
  /** Links it in the home folder instead, which needs no administrator; rejects as above. */
  installCommandLineAtHome: () => Promise<CommandLineLink>;
  /** Whether it is linked, and whose it is, asked when the pane is drawn (#1890). */
  commandLineStatus?: () => Promise<CommandLineStatus>;
  /** Takes away this copy's link, without an administrator; rejects with why it couldn't. */
  removeCommandLine?: () => Promise<void>;
  /** Puts text on the clipboard: the command that removes the command line in Terminal. */
  copyText?: (text: string) => Promise<void>;
  /** Which app opens Markdown files now; rejects where the app can't be asked. */
  defaultApp: () => Promise<DefaultApp>;
  /**
   * Asks macOS to open Markdown files, and `.qmd` files, in Redlines; rejects with a sentence that
   * says why it wasn't asked or couldn't, as for a copy of the app on its disk image.
   */
  makeDefaultApp: () => Promise<DefaultAppChange>;
  /**
   * Opens the Mac's System Settings at the Quick Look extensions, where Redlines' preview of
   * Markdown files can be turned off; rejects with a sentence that says why it couldn't. Given only
   * where there is a Quick Look to turn off: the row is not drawn without it.
   */
  openQuickLookSettings?: () => Promise<void>;
  /**
   * Which type `.qmd` files have on this Mac, for the Quick Look row's second line; given with
   * `openQuickLookSettings`. Rejects where the app can't be asked, and the line says nothing.
   */
  quartoQuickLook?: () => Promise<QuartoQuickLook>;
  /**
   * Whether the preview and Finder's thumbnails are on (#1872), as the app reads them from
   * `pluginkit`; given with `openQuickLookSettings`. Rejects where the app can't be asked.
   */
  quickLookState?: () => Promise<QuickLookState>;
  /** Turns both on, as their switches in System Settings do, and says what they are now. */
  turnOnQuickLook?: () => Promise<QuickLookState>;
  /**
   * Asks for a folder with the system's panel, which opens in `start` when there is one: its full
   * path, or null when the person cancels; rejects with a sentence that says why it couldn't ask,
   * as in a plain browser.
   */
  chooseFolder: (start: string | null) => Promise<string | null>;
  /** Settings that plugins contribute, and where their values are kept. */
  contributions?: readonly SettingContribution[];
  pluginValue?: (id: string) => boolean | number | string | undefined;
  setPluginValue?: (id: string, value: boolean | number | string) => void;
  /** Fills the Agents pane; supplied with the agents. Returns a function that tidies it up. */
  agentsPane?: (container: HTMLElement) => void | (() => void);
  /**
   * Why no agent can run on this system (agents-available.ts): the Agents pane says it, and is not
   * filled.
   */
  agentsUnavailable?: string | null;
  /**
   * The commands that can have keys, as the app's windows published them (shortcuts-published.ts):
   * the Shortcuts pane lists them. None until a document window has run.
   */
  shortcutEntries?: () => readonly ShortcutEntry[];
}

type Control = HTMLElement;

let nextId = 0;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A row: its label on the left, its control on the right, and a quiet line under it if any. */
function row(label: string, control: Control, note?: HTMLElement): HTMLElement {
  const id = `rl-pref-${nextId++}`;
  const root = el('div', 'rl-pref-row');
  root.dataset['row'] = label;
  const text = el('div', 'rl-pref-label', label);
  text.id = id;
  const field = el('div', 'rl-pref-control');
  field.append(control);
  if (note) field.append(note);
  control.setAttribute('aria-labelledby', id);
  root.append(text, field);
  return root;
}

function toggle(checked: boolean, change: (value: boolean) => void): HTMLInputElement {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked));
  return input;
}

function choice<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
  change: (value: T) => void,
): HTMLSelectElement {
  const select = el('select');
  for (const option of options) {
    const item = el('option', undefined, option.label);
    item.value = option.value;
    select.append(item);
  }
  select.value = value;
  select.addEventListener('change', () => change(select.value as T));
  return select;
}

/** Choices side by side, one of them taken: the system's radio buttons, each before its name. */
function choices<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
  change: (value: T) => void,
): HTMLElement {
  const group = el('div', 'rl-pref-choices');
  group.setAttribute('role', 'radiogroup');
  // One name, so that they are one group, which the arrow keys move in.
  const name = `rl-pref-choices-${nextId++}`;
  for (const option of options) {
    const input = el('input');
    input.type = 'radio';
    input.name = name;
    input.value = option.value;
    input.checked = option.value === value;
    input.addEventListener('change', () => change(option.value));
    const label = el('label', 'rl-pref-choice');
    label.append(input, option.label);
    group.append(label);
  }
  return group;
}

function line(text: string, className = 'rl-pref-note'): HTMLElement {
  return el('div', className, text);
}

function general(deps: PaneDeps): Section[] {
  const { settings, update } = deps;
  const current = settings();
  const name = el('input', 'rl-pref-text');
  name.type = 'text';
  name.value = current.identity?.name ?? '';
  name.placeholder = deps.gitIdentity?.name ?? 'Your name';
  name.autocomplete = 'off';
  name.spellcheck = false;
  const handle = el('input', 'rl-pref-text rl-pref-handle');
  handle.type = 'text';
  handle.value = current.identity?.handle ?? '';
  handle.placeholder = deps.gitIdentity?.handle ?? 'handle';
  handle.autocomplete = 'off';
  handle.spellcheck = false;
  handle.setAttribute('aria-label', 'Handle');
  name.setAttribute('aria-label', 'Name');
  // Both fields empty go back to git's. A handle is what the format allows (it is written back to
  // the field when the person leaves it); one that isn't, or none, comes from the name. A handle
  // typed with no name goes with git's name.
  const save = () => {
    const typedName = name.value.trim();
    const typedHandle = handle.value.trim();
    if (!typedName && !typedHandle) return update({ identity: null });
    const who = typedName || deps.gitIdentity?.name || typedHandle;
    update({ identity: { name: who, handle: toHandle(typedHandle) || deriveHandle(who) } });
  };
  name.addEventListener('input', save);
  handle.addEventListener('input', save);
  handle.addEventListener('blur', () => {
    const saved = settings().identity;
    if (saved && handle.value.trim()) handle.value = saved.handle;
  });
  const identity = el('div', 'rl-pref-pair');
  identity.append(name, handle);
  // The color your changes and comments are drawn in, on this Mac (#1316).
  const color = createColorPicker({
    value: current.authorColor,
    onChange: (picked) => update({ authorColor: picked }),
  });

  const onLaunch = choice(
    [
      { value: 'new', label: 'Show a new document' },
      { value: 'reopen', label: 'Reopen the last document' },
    ],
    current.onLaunch,
    (value) => update({ onLaunch: value }),
  );

  // Install links the command line in /usr/local/bin. Where that can't be, other than for somebody
  // else's `redlines` there, a second button offers the home folder.
  const status = el('div', 'rl-pref-note');
  status.setAttribute('role', 'status');
  const install = el('button', 'rl-pref-button', 'Install');
  install.type = 'button';
  const atHome = el('button', 'rl-pref-button', 'Install in Your Home Folder');
  atHome.type = 'button';
  atHome.hidden = true;
  // Remove takes away this copy's link, where that needs no administrator (#1890).
  const remove = el('button', 'rl-pref-button', 'Remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove the command line');
  remove.hidden = true;
  // Where removing needs an administrator, the row says the command, and Copy takes it (#1890).
  const copyRemove = el('button', 'rl-pref-button', 'Copy Command');
  copyRemove.type = 'button';
  copyRemove.setAttribute('aria-label', 'Copy the command that removes the command line');
  copyRemove.hidden = true;
  const say = (text: string, failed: boolean) => {
    status.classList.toggle('rl-pref-failure', failed);
    status.textContent = text;
  };
  const sayLinked = ({ linked, onPath }: CommandLineLink) =>
    say(
      onPath
        ? `Linked at ${linked}, so redlines now works in a new Terminal window.`
        : `Linked at ${linked}. Its folder isn’t on your PATH yet.`,
      false,
    );
  /** Runs one of them with the buttons off. Says a refusal; gives back what it did otherwise. */
  const attempt = async <T>(linking: () => Promise<T>): Promise<T | undefined> => {
    install.disabled = atHome.disabled = remove.disabled = copyRemove.disabled = true;
    say('', false);
    try {
      return await linking();
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
      return undefined;
    } finally {
      install.disabled = atHome.disabled = remove.disabled = copyRemove.disabled = false;
    }
  };
  /** Whether anything was pressed since the row was drawn, whose answer is then the newer. */
  let touched = false;
  /** What the app found last, for what Remove says it removed. */
  let last: CommandLineStatus | null = null;
  /** The command that removes a link only an administrator may, as it is typed. */
  let removing = '';
  /**
   * The row as the app finds it (#1890), each state with its action: this copy's link says where it
   * is, with Remove, or where that needs an administrator, the command that removes it in Terminal
   * and Copy; another copy's is replaced (Replace, in its own folder); somebody else's is named,
   * and where it has the name in /usr/local/bin, the home folder is offered at once. `quiet` keeps
   * what a press just said.
   */
  const show = (found: CommandLineStatus, quiet: boolean) => {
    last = found;
    const here = found.state === 'this';
    // Where only the home folder can take this copy's link: somebody else's has the name in
    // /usr/local/bin, or another copy's link to replace is in the home folder.
    const homeOnly =
      (found.state === 'notOurs' && found.shared) || (found.state === 'other' && !found.shared);
    install.hidden = here || homeOnly;
    install.textContent = found.state === 'other' ? 'Replace' : 'Install';
    install.setAttribute(
      'aria-label',
      found.state === 'other'
        ? 'Replace the other copy’s command line'
        : 'Install the command line',
    );
    if (here) atHome.hidden = true;
    else if (homeOnly) atHome.hidden = false;
    atHome.textContent = found.state === 'other' ? 'Replace' : 'Install in Your Home Folder';
    atHome.setAttribute(
      'aria-label',
      found.state === 'other'
        ? 'Replace the other copy’s command line'
        : 'Install the command line in your home folder',
    );
    remove.hidden = !(here && found.removable && deps.removeCommandLine);
    removing = here && !found.removable ? `sudo rm ${shellWord(found.linked)}` : '';
    copyRemove.hidden = removing === '' || !deps.copyText;
    copyRemove.textContent = 'Copy Command';
    if (quiet) return;
    switch (found.state) {
      case 'this': {
        const where = found.onPath
          ? `Installed at ${found.linked}.`
          : `Installed at ${found.linked}. Its folder isn’t on your PATH yet.`;
        say(removing ? `${where} To remove it, open Terminal and run: ${removing}` : where, false);
        break;
      }
      case 'other':
        say(
          found.gone
            ? `${found.linked} is a link to a copy of Redlines that has moved or gone. Replace links this one.`
            : `Another copy of Redlines is installed at ${found.linked}. Replace links this one.`,
          false,
        );
        break;
      case 'notOurs':
        say(
          found.shared
            ? `Another program called redlines is at ${found.linked} (${found.what}), which Redlines leaves as it is. Install in Your Home Folder puts this one in ~/.local/bin.`
            : `${found.linked} is ${found.what}, which Redlines leaves as it is.`,
          false,
        );
        break;
      case 'none':
        say('', false);
        break;
    }
  };
  /** Asks the app again, after a press: the buttons follow, and the words stay. */
  const lookAgain = () => {
    void deps.commandLineStatus?.().then(
      (found) => show(found, true),
      () => {},
    );
  };
  void deps.commandLineStatus?.().then(
    (found) => {
      if (!touched) show(found, false);
    },
    // Where the app can't be asked, the row offers Install, as it did.
    () => {},
  );
  /**
   * Gives the focus back once a wait is over. A button loses it while it is disabled, as both are
   * while one waits, and when it is hidden. It goes back to the button that was pressed, or to
   * Install once that is gone, and never away from where the person put it meanwhile.
   */
  const refocus = (pressed: HTMLButtonElement) => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== pressed) return;
    (pressed.hidden ? install : pressed).focus();
  };
  install.addEventListener('click', () => {
    touched = true;
    void attempt(deps.installCommandLine).then((result) => {
      atHome.hidden = result?.outcome !== 'cancelled' && result?.outcome !== 'failed';
      switch (result?.outcome) {
        case 'linked':
          sayLinked(result);
          lookAgain();
          break;
        case 'cancelled':
          say(
            'The command line wasn’t installed: /usr/local/bin needs an administrator’s password.',
            true,
          );
          break;
        case 'failed':
          say(result.why, true);
          break;
      }
      refocus(install);
    });
  });
  atHome.addEventListener('click', () => {
    touched = true;
    void attempt(deps.installCommandLineAtHome).then((linked) => {
      if (linked) {
        atHome.hidden = true;
        sayLinked(linked);
        lookAgain();
      }
      refocus(atHome);
    });
  });
  remove.addEventListener('click', () => {
    const removing = deps.removeCommandLine;
    if (!removing) return;
    touched = true;
    void attempt(async () => {
      await removing();
      return true;
    }).then((removed) => {
      if (removed) {
        say(last?.state === 'this' ? `Removed ${last.linked}.` : 'Removed.', false);
        remove.hidden = true;
        install.hidden = false;
        lookAgain();
      }
      refocus(remove);
    });
  });
  copyRemove.addEventListener('click', () => {
    void deps.copyText?.(removing).then(
      () => {
        copyRemove.textContent = 'Copied';
      },
      () => say('Couldn’t copy the command.', true),
    );
  });
  const command = el('div', 'rl-pref-inline');
  command.append(install, atHome, remove, copyRemove);

  return [
    {
      title: 'You',
      rows: [
        row('Name and handle', identity, line('As they appear on your changes.')),
        row(
          'Color',
          color.element,
          line(
            'The color your changes and comments are drawn in, on this Mac. Others have theirs.',
          ),
        ),
      ],
    },
    {
      title: 'Opening',
      rows: [
        row('On launch', onLaunch),
        newDocumentFolderRow(deps),
        // Off at first: a file opens with the page alone (#1891). A launch that reopens the last
        // document shows the sidebar as it was left.
        row(
          'Show the sidebar when a file opens',
          toggle(current.showSidebarOnOpen, (value) => update({ showSidebarOnOpen: value })),
        ),
        row(
          'Show code and text files in the sidebar',
          toggle(current.showPlainOnlyFiles, (value) => update({ showPlainOnlyFiles: value })),
          line(
            'Text and code files open in Plain, with no review. The file that is open always shows.',
          ),
        ),
      ],
    },
    {
      title: 'The app',
      rows: [
        row(
          'Check for updates automatically',
          toggle(current.checkForUpdates, (value) => update({ checkForUpdates: value })),
        ),
        defaultAppRow(deps),
        ...(deps.openQuickLookSettings ? [quickLookRow(deps.openQuickLookSettings, deps)] : []),
        row('Command line', command, status),
        row(
          iconRotationLabel(),
          toggle(current.rotateIcon, (value) => update({ rotateIcon: value })),
        ),
      ],
    },
  ];
}

/** The line under the default folder's row, which says what Save does, until something fails. */
const FOLDER_NOTES = {
  unset: 'Save opens where macOS last saved.',
  set: 'Save opens in this folder.',
};

/** A folder's name for the row: the last name in its path, or the whole path for the disk's root. */
function folderName(folder: string): string {
  return (
    folder
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || folder
  );
}

/**
 * Default folder for new documents: where the Save dialog opens for a document that has no file
 * yet (#309). The row shows the folder by its name, with its whole path as the hint; Choose… asks
 * for another with the system's panel, and Clear, there only while one is set, goes back to leaving
 * it to macOS. A folder that is gone by the time Save looks is no problem for the row: Save falls
 * back to what it did before.
 */
function newDocumentFolderRow(deps: PaneDeps): HTMLElement {
  const status = el('div', 'rl-pref-note');
  status.setAttribute('role', 'status');
  const path = el('span', 'rl-pref-path');
  const choose = el('button', 'rl-pref-button', 'Choose…');
  choose.type = 'button';
  const clear = el('button', 'rl-pref-button', 'Clear');
  clear.type = 'button';
  const control = el('div', 'rl-pref-inline');
  // Its buttons are named for the row, as a stepper's are (`stepper`).
  control.setAttribute('role', 'group');
  control.append(path, choose);
  const say = (text: string, failed: boolean) => {
    status.classList.toggle('rl-pref-failure', failed);
    status.textContent = text;
  };
  /**
   * Shows the folder, with the line that says what Save does, and a Clear button only while there
   * is one. Choose… is never moved.
   */
  const show = (folder: string | null) => {
    path.textContent = folder === null ? 'Not set' : folderName(folder);
    path.title = folder ?? '';
    path.classList.toggle('rl-pref-unset', folder === null);
    if (folder === null) clear.remove();
    else if (!clear.isConnected) control.append(clear);
    say(folder === null ? FOLDER_NOTES.unset : FOLDER_NOTES.set, false);
  };
  show(deps.settings().newDocumentFolder);
  /**
   * The wait is over and the button is back: so is the focus, which it lost while it was disabled,
   * unless the person put it somewhere else meanwhile.
   */
  const back = () => {
    choose.disabled = false;
    delete control.dataset['waiting'];
    const active = document.activeElement;
    if (active && active !== document.body && active !== choose) return;
    choose.focus();
  };
  choose.addEventListener('click', () => {
    choose.disabled = true;
    // The panel is a sheet of this window, over the page: another window's change to the settings
    // meanwhile mustn't draw the pane again (`watchSettings`), which would leave this row to
    // answer into a row that is gone.
    control.dataset['waiting'] = '';
    void deps.chooseFolder(deps.settings().newDocumentFolder).then(
      (folder) => {
        if (folder !== null) {
          deps.update({ newDocumentFolder: folder });
          show(folder);
        }
        back();
      },
      (error: unknown) => {
        say(error instanceof Error ? error.message : String(error), true);
        back();
      },
    );
  });
  clear.addEventListener('click', () => {
    deps.update({ newDocumentFolder: null });
    show(null);
    // The button the person pressed is gone: Choose… is the next stop.
    choose.focus();
  });
  return row('Default folder for new documents', control, status);
}

/**
 * What the line under the Quick Look button says until it has something to say about the button. It
 * names no menu: where the list is in System Settings changes from one macOS to the next.
 */
const QUICK_LOOK_HINT =
  'Redlines’ preview is one of the Quick Look extensions in System Settings, where it can be turned off.';

/**
 * What the Quick Look row says when another app's file type claims `.qmd` files on this Mac, which
 * Quick Look shows as plain text (#1359). The app and the type are named as macOS names them.
 */
export function quartoClaimed(kind: string | null, app: string | null): string {
  const which = [kind ? `“${kind}”` : '', app ? `from ${app}` : ''].filter(Boolean).join(', ');
  return (
    `On this Mac, .qmd files have another app’s file type${which ? ` (${which})` : ''}, so Quick ` +
    'Look shows them as plain text, not in Redlines’ preview.'
  );
}

/** What the Quick Look row says of the two extensions' state (#1872). */
export function quickLookLine(state: QuickLookState): string {
  if (quickLookOn(state)) {
    return `On: ${QUICK_LOOK_SWITCHES}. System Settings can turn them off.`;
  }
  if (quickLookTurnedOff(state)) {
    return `Turned off in System Settings. Press Turn On to switch on ${QUICK_LOOK_SWITCHES}.`;
  }
  if (quickLookUnknown(state)) {
    return `Couldn’t read the Quick Look settings. Open System Settings and look for ${QUICK_LOOK_SWITCHES}.`;
  }
  return `Press Turn On to switch on ${QUICK_LOOK_SWITCHES}.`;
}

/**
 * Quick Look previews of Markdown files: the app comes with a preview and Finder's thumbnails,
 * which macOS registers by itself and lists in System Settings, each with a switch. The row says
 * whether both are on (#1872); while they aren't, Turn On turns them on, as the switches do, and
 * where that doesn't take, opens System Settings and names the two switches. Open System Settings
 * opens that list, where they are turned off. If it can't, the line under it says why, with the
 * hint still, and goes back to the hint alone on the next press. A second line says when another
 * app's file type claims `.qmd` files, which Quick Look then shows as plain text.
 */
function quickLookRow(
  open: () => Promise<void>,
  deps: Pick<PaneDeps, 'quartoQuickLook' | 'quickLookState' | 'turnOnQuickLook'>,
): HTMLElement {
  const status = el('div', 'rl-pref-note', QUICK_LOOK_HINT);
  status.setAttribute('role', 'status');
  const turnOn = el('button', 'rl-pref-button', 'Turn On');
  turnOn.type = 'button';
  turnOn.dataset['action'] = 'turn-on';
  turnOn.hidden = true;
  const button = el('button', 'rl-pref-button', 'Open System Settings');
  button.type = 'button';
  button.dataset['action'] = 'settings';
  const say = (text: string, failed: boolean) => {
    status.classList.toggle('rl-pref-failure', failed);
    status.textContent = text;
  };
  /** The line for the state, and Turn On while they aren't both on. */
  const show = (state: QuickLookState) => {
    say(quickLookLine(state), false);
    // Turn On goes once they are on, and where the app can't read them, since it couldn't tell
    // whether it worked.
    const hide = quickLookOn(state) || quickLookUnknown(state);
    // The keyboard was on Turn On, which goes: it moves to the button beside it.
    if (hide && document.activeElement === turnOn) button.focus();
    turnOn.hidden = hide;
  };
  // One press at a time: a second while the first is under way would put its answer over the
  // other's, in whichever order they come.
  let opening = false;
  button.addEventListener('click', () => {
    if (opening) return;
    opening = true;
    say(QUICK_LOOK_HINT, false);
    open().then(
      () => {
        opening = false;
        // Back from System Settings, the row reads the switches again.
        void deps.quickLookState?.().then(show, () => {});
      },
      (error: unknown) => {
        opening = false;
        say(`${error instanceof Error ? error.message : String(error)} ${QUICK_LOOK_HINT}`, true);
      },
    );
  });
  turnOn.addEventListener('click', () => {
    if (opening || !deps.turnOnQuickLook) return;
    opening = true;
    deps.turnOnQuickLook().then(
      async (state) => {
        if (quickLookOn(state)) {
          opening = false;
          show(state);
          return;
        }
        // Where the app couldn't turn them on, System Settings can: it opens there.
        await open().catch(() => {});
        opening = false;
        say(QUICK_LOOK_IN_SETTINGS, false);
      },
      // The app's refusal (a copy that isn't the installed one) says why and where to go.
      (error: unknown) => {
        opening = false;
        say(error instanceof Error ? error.message : String(error), true);
      },
    );
  });
  const control = el('div', 'rl-pref-inline');
  control.append(turnOn, button);
  const notes = el('div');
  notes.append(status);
  void deps.quickLookState?.().then(show, () => {});
  void deps.quartoQuickLook?.().then(
    (found) => {
      if (found.status !== 'claimed') return;
      const claimed = el('div', 'rl-pref-note', quartoClaimed(found.kind, found.app));
      claimed.dataset['note'] = 'quarto';
      notes.append(claimed);
    },
    // Where the app can't be asked, the row says nothing more.
    () => {},
  );
  return row('Quick Look previews of Markdown files', control, notes);
}

/** What the line under the button says of the app that opens Markdown files. */
function opensMarkdown(app: DefaultApp): string {
  switch (app.status) {
    case 'redlines':
      return 'Markdown files open in Redlines.';
    case 'other':
      return app.app ? `Markdown files open in ${app.app}.` : 'No app opens Markdown files yet.';
    case 'unknown':
      return '';
  }
}

/** Extensions as a list in words: `.a`, `.a and .b`, `.a, .b and .c`. */
function extensionList(extensions: string[]): string {
  const dotted = extensions.map((extension) => `.${extension}`);
  const last = dotted.pop();
  return dotted.length ? `${dotted.join(', ')} and ${last}` : String(last);
}

/**
 * What the second line under the button says of the app that opens `.qmd` files (#1559). Another
 * app's type for them may have other extensions, which that app opens, and which macOS would hand
 * to Redlines once it is the default: the line says which, before the button is pressed, and which
 * of them Redlines opens, since it opens nothing else (`isDocument`).
 */
function opensQmd(qmd: QmdOpens): string {
  if (qmd.status === 'redlines') return '.qmd files open in Redlines.';
  const opens = qmd.app ? `.qmd files open in ${qmd.app}.` : 'No app opens .qmd files yet.';
  if (!qmd.also.length) return opens;
  const documents = qmd.also.filter((extension) => isDocument(`file.${extension}`));
  const though =
    documents.length === qmd.also.length
      ? ''
      : documents.length === 0
        ? ', though it doesn’t open them'
        : `, though it opens only ${extensionList(documents)} of them`;
  return `${opens} Their file type is shared with ${extensionList(qmd.also)} files, which would open in Redlines too${though}.`;
}

/** What the second line says of `.qmd` files once macOS has been asked, and whether it is a failure. */
function madeQmd(change: Opened): { text: string; failed: boolean } {
  if (change.outcome === 'made') return { text: '.qmd files now open in Redlines.', failed: false };
  return {
    text: change.app
      ? `.qmd files still open in ${change.app}.`
      : '.qmd files still don’t open in Redlines.',
    failed: true,
  };
}

/**
 * Default app for Markdown: Make Redlines the Default asks macOS to open Markdown files in
 * Redlines, and `.qmd` files too, which macOS gives a type of its own choosing (#1559). The lines
 * under it say which app opens each, from when the pane opens, and then what became of the
 * request. Once Redlines opens them all, the button has nothing left to do.
 */
function defaultAppRow(deps: PaneDeps): HTMLElement {
  const status = el('div', 'rl-pref-note');
  status.setAttribute('role', 'status');
  // The `.qmd` line is there only while it has something to say.
  const qmdNote = el('div', 'rl-pref-note');
  qmdNote.setAttribute('role', 'status');
  qmdNote.dataset['note'] = 'qmd';
  const notes = el('div');
  notes.append(status);
  const make = el('button', 'rl-pref-button', 'Make Redlines the Default');
  make.type = 'button';
  const say = (text: string, failed: boolean) => {
    status.classList.toggle('rl-pref-failure', failed);
    status.textContent = text;
  };
  /** What the `.qmd` line said when the pane was drawn, for where a press leaves it as it was. */
  let qmdBefore = '';
  /** Whether another app opened `.qmd` files then: if the press left them be, they are still to do. */
  let qmdOther = false;
  const sayQmd = (text: string, failed: boolean) => {
    qmdNote.classList.toggle('rl-pref-failure', failed);
    qmdNote.textContent = text;
    if (text && !qmdNote.isConnected) notes.append(qmdNote);
    if (!text) qmdNote.remove();
  };
  let pressed = false;
  void deps.defaultApp().then(
    (app) => {
      // The button's answer is newer than this one.
      if (pressed) return;
      make.disabled = app.status === 'redlines' && app.qmd?.status !== 'other';
      say(opensMarkdown(app), false);
      qmdBefore = app.qmd ? opensQmd(app.qmd) : '';
      qmdOther = app.qmd?.status === 'other';
      sayQmd(qmdBefore, false);
    },
    // Where the app can't be asked, the line says nothing until the button is pressed.
    () => {},
  );
  /**
   * The wait is over and the button is back, unless everything was made: so is the focus, which it
   * lost while it was disabled, unless the person put it somewhere else meanwhile.
   */
  const back = () => {
    make.disabled = false;
    const active = document.activeElement;
    if (active && active !== document.body && active !== make) return;
    make.focus();
  };
  make.addEventListener('click', () => {
    pressed = true;
    make.disabled = true;
    say('', false);
    sayQmd('', false);
    void deps.makeDefaultApp().then(
      (change) => {
        const markdownKept = change.outcome === 'kept';
        say(
          markdownKept
            ? change.app
              ? `Markdown files still open in ${change.app}.`
              : 'Markdown files still don’t open in Redlines.'
            : 'Markdown files now open in Redlines.',
          markdownKept,
        );
        const qmd = change.qmd && madeQmd(change.qmd);
        // Where `.qmd` files weren't asked for, the line is what it was.
        if (qmd) sayQmd(qmd.text, qmd.failed);
        else sayQmd(qmdBefore, false);
        if (markdownKept || (qmd ? qmd.failed : qmdOther)) back();
      },
      (error: unknown) => {
        say(error instanceof Error ? error.message : String(error), true);
        sayQmd(qmdBefore, false);
        back();
      },
    );
  });
  const control = el('div', 'rl-pref-inline');
  control.append(make);
  return row('Default app for Markdown', control, notes);
}

function appearance(deps: PaneDeps): Section[] {
  const { settings, update } = deps;
  const current = settings();
  // Light or dark for every window, and one theme for both (design §6.6).
  const lightOrDark = choices<AppearanceChoice>(
    [
      { value: 'system', label: 'Match System' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' },
    ],
    current.appearance,
    (value) => update({ appearance: value }),
  );
  const themes = THEMES.map(({ name, label }) => ({ value: name, label }));
  const theme = choice<ThemeName>(themes, current.theme, (value) => update({ theme: value }));

  // It walks the ladder of text-size.ts, to 400%. The window's own zoom is not here: ⌘+ and ⌘−, and
  // the palette's Text Size, are each window's own (#557).
  const text = stepper(current.textSize, (textSize) => update({ textSize }));

  return [
    {
      title: 'Appearance',
      rows: [
        row('Appearance', lightOrDark),
        row('Theme', theme),
        row(
          'Default text size',
          text,
          line('The size windows open at. It does not change a window that is open.'),
        ),
      ],
    },
  ];
}

/**
 * A − 100% + control that steps `start` along the text sizes and calls `change` with each size. The
 * value is a live region, so that VoiceOver reads it as it changes.
 */
function stepper(start: number, change: (size: number) => void): HTMLElement {
  let size = start;
  const value = el('span', 'rl-pref-size');
  value.setAttribute('aria-live', 'polite');
  const smaller = el('button', 'rl-pref-button rl-pref-step', '−');
  const larger = el('button', 'rl-pref-button rl-pref-step', '+');
  smaller.type = larger.type = 'button';
  smaller.setAttribute('aria-label', 'Smaller');
  larger.setAttribute('aria-label', 'Larger');
  const show = () => {
    value.textContent = `${Math.round(size * 100)}%`;
    smaller.disabled = stepSize(size, -1) === size;
    larger.disabled = stepSize(size, 1) === size;
  };
  const move = (by: number) => {
    size = stepSize(size, by);
    show();
    change(size);
  };
  smaller.addEventListener('click', () => move(-1));
  larger.addEventListener('click', () => move(1));
  show();
  const group = el('div', 'rl-pref-inline');
  group.setAttribute('role', 'group');
  group.append(smaller, value, larger);
  return group;
}

/** What the Images row says of where images go, for the settings as they are. */
function whereImagesGo(settings: Settings): string {
  return `Every image goes in “${settings.imageFolderName}” in the project’s folder, the one the sidebar shows; a document that is in no project keeps one beside it. An image dragged in is copied, never moved, and nothing is ever replaced.`;
}

/**
 * Images: the name of the one folder for images of a project (#308, #523), in the project folder the
 * sidebar shows, `images` unless the name is changed. The name is saved as it is typed, as long as a
 * folder can have it; one that it can't is said so under the row, kept in the field while it is
 * typed, and replaced by the saved name when the field is left.
 */
function imagesRow(deps: PaneDeps): HTMLElement {
  const name = el('input', 'rl-pref-text');
  name.type = 'text';
  name.value = deps.settings().imageFolderName;
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.setAttribute('aria-label', 'Folder name');
  const status = el('div', 'rl-pref-note');
  status.setAttribute('role', 'status');
  const stack = el('div', 'rl-pref-stack');
  stack.setAttribute('role', 'group');
  stack.append(name, status);
  /** The line under the field, for the settings as they are. */
  const show = () => {
    status.classList.remove('rl-pref-failure');
    status.textContent = whereImagesGo(deps.settings());
  };
  name.addEventListener('input', () => {
    const typed = imageFolderNameOf(name.value);
    if (typed === null) {
      // What is wrong with it, which is not always a slash.
      status.classList.add('rl-pref-failure');
      status.textContent = imageFolderNameProblem(name.value);
      return;
    }
    deps.update({ imageFolderName: typed });
    show();
  });
  name.addEventListener('blur', () => {
    name.value = deps.settings().imageFolderName;
    show();
  });
  show();
  return row('Images', stack);
}

function editing(deps: PaneDeps): Section[] {
  const { settings, update } = deps;
  const current = settings();
  return [
    {
      title: 'Writing',
      rows: [
        row(
          'Spell check',
          toggle(current.spellCheck, (value) => update({ spellCheck: value })),
        ),
        row(
          'Smart quotes and dashes',
          toggle(current.smartPunctuation, (value) => update({ smartPunctuation: value })),
        ),
        row(
          'Close brackets and Markdown pairs',
          toggle(current.closePairs, (value) => update({ closePairs: value })),
        ),
        row(
          'Suggest emoji after a colon',
          toggle(current.emojiSuggestions, (value) => update({ emojiSuggestions: value })),
          line('Type a colon and two letters, as in :te, to choose an emoji.'),
        ),
      ],
    },
    {
      title: 'Display',
      rows: [
        row(
          'Show line break marks (¶)',
          toggle(current.showLineBreakMarks, (value) => update({ showLineBreakMarks: value })),
        ),
        row(
          'Show word count',
          toggle(current.showWordCount, (value) => update({ showWordCount: value })),
        ),
        row(
          'Show the toolbar at the bottom',
          toggle(current.toolbarAtBottom, (value) => update({ toolbarAtBottom: value })),
          line('Otherwise ⇧⌘P and a right-click show it.'),
        ),
      ],
    },
    { title: 'Images', rows: [imagesRow(deps)] },
    ...(deps.askAgain ? [{ title: 'Alerts', rows: [askAgainRow(deps.askAgain)] }] : []),
  ];
}

/** "Don't ask again" of the alert is kept for each document; this takes them all back. */
function askAgainRow(askAgain: () => void): HTMLElement {
  const button = el('button', 'rl-pref-button', 'Ask Again in All Documents');
  button.type = 'button';
  const status = el('div', 'rl-pref-note');
  status.setAttribute('role', 'status');
  button.addEventListener('click', () => {
    askAgain();
    status.textContent = 'Edits that can’t be tracked will ask first again.';
  });
  const stack = el('div', 'rl-pref-stack');
  stack.append(button, status);
  return row('Edits that can’t be tracked', stack);
}

/** The rows that installed plugins contribute to a pane. */
function contributed(pane: PaneId, deps: PaneDeps): HTMLElement[] {
  const { pluginValue, setPluginValue } = deps;
  if (!pluginValue || !setPluginValue) return [];
  return (deps.contributions ?? [])
    .filter((setting) => setting.pane === pane)
    .map((setting) => {
      const stored = pluginValue(setting.id) ?? setting.default;
      const note = setting.description ? line(setting.description) : undefined;
      if (typeof setting.default === 'boolean') {
        return row(
          setting.title,
          toggle(stored === true, (value) => setPluginValue(setting.id, value)),
          note,
        );
      }
      const input = el('input', 'rl-pref-text');
      const numeric = typeof setting.default === 'number';
      input.type = numeric ? 'number' : 'text';
      input.value = String(stored);
      input.addEventListener('input', () => {
        if (!numeric) return setPluginValue(setting.id, input.value);
        if (input.value !== '' && Number.isFinite(input.valueAsNumber)) {
          setPluginValue(setting.id, input.valueAsNumber);
        }
      });
      return row(setting.title, input, note);
    });
}

/** The sections of a pane that is made of rows: what the rows are drawn from, and what the filter reads. */
function sectionsOf(pane: PaneId, deps: PaneDeps): Section[] {
  if (pane === 'agents' || pane === 'shortcuts') return [];
  const sections = { general, appearance, editor: editing }[pane](deps);
  const more = contributed(pane, deps);
  return more.length ? [...sections, { title: 'More', rows: more }] : sections;
}

/** A group of rows under its heading, which names it. */
function group(title: string, rows: HTMLElement[]): HTMLElement {
  const root = el('section', 'rl-pref-group');
  const head = el('h2', 'rl-pref-section', title);
  head.id = `rl-pref-group-${nextId++}`;
  root.setAttribute('aria-labelledby', head.id);
  root.append(head, ...rows);
  return root;
}

/**
 * Draws a pane in `container`, replacing what it held. Returns a function that tidies up what the
 * pane started, such as the agents' own.
 */
export function renderPane(pane: PaneId, container: HTMLElement, deps: PaneDeps): () => void {
  container.replaceChildren();
  container.dataset['pane'] = pane;
  for (const { title, rows } of sectionsOf(pane, deps)) {
    container.append(group(title, rows));
  }
  if (pane === 'shortcuts') return renderShortcutsPane(container, deps);
  if (pane !== 'agents') return () => {};
  if (deps.agentsUnavailable) {
    container.append(line(deps.agentsUnavailable, 'rl-pref-empty'));
    return () => {};
  }
  if (deps.agentsPane) {
    const tidy = deps.agentsPane(container);
    return typeof tidy === 'function' ? tidy : () => {};
  }
  // Until the agents are found, there is nothing to show.
  container.append(line('No agents found.', 'rl-pref-empty'));
  return () => {};
}

/** What a row says that the filter reads: its label and its notes. */
const textOf = (row: HTMLElement) => (row.textContent ?? '').toLowerCase();

/** A section of a pane, named with its pane: what the filter searches. */
export interface FilterSection extends Section {
  pane: string;
}

/** The rows of every pane that is made of rows, drawn once, for a filter to show some of. */
export function buildFilterSections(deps: PaneDeps): FilterSection[] {
  return PANES.flatMap(({ id, label }) =>
    sectionsOf(id, deps).map((section) => ({ ...section, pane: label })),
  );
}

/**
 * Draws the rows that match `query` from `sections` (those of \`buildFilterSections\`, which a
 * caller keeps between keystrokes, so that a row that is waiting for the system keeps its state),
 * each result under the pane and section it belongs to ("Editor › Writing"); "Nothing matches" when
 * none does. The rows are the panes' own, so a control works as it does there.
 */
export function renderFilter(
  query: string,
  container: HTMLElement,
  deps: PaneDeps,
  sections: FilterSection[] = buildFilterSections(deps),
): void {
  container.replaceChildren();
  container.dataset['pane'] = 'filter';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let found = 0;
  for (const { pane, title, rows } of sections) {
    const matching = rows.filter((row) => words.every((word) => textOf(row).includes(word)));
    if (!matching.length) continue;
    found += matching.length;
    container.append(group(`${pane} › ${title}`, matching));
  }
  if (!found) container.append(line('Nothing matches.', 'rl-pref-empty'));
}

/** The labels of the rows a pane holds, in order. */
export function rowLabels(container: HTMLElement): string[] {
  return [...container.querySelectorAll<HTMLElement>('.rl-pref-row')].map(
    (found) => found.dataset['row'] ?? '',
  );
}
