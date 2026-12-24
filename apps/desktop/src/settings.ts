// Each person's own settings, kept in this app's local storage, which every window of the app
// shares: what the Preferences window holds (the name on changes, what happens on launch, the
// theme and whether it is light, dark or as the system is (design §6.6), the text size, how typing
// helps, whether line breaks show their marks, what agents may read), and the file sidebar. A
// window that changes a setting tells the others through the `storage` event (`watchSettings`).

import { DEFAULT_HANDLES, isHandle } from '@redlines/agents';
import {
  meetPeople,
  ownColor,
  type Author,
  type MarkupView,
  type MetPerson,
} from '@redlines/editor';
import { THEMES, type Appearance, type ThemeName } from '@redlines/themes';
import { toHandle } from './handle.ts';
import { isDocument } from './file-names.ts';
import { MAX_RECENT } from './recent.ts';
import { TEXT_LEAST, TEXT_MOST, ZOOM_LADDER } from './text-size.ts';
import { SIDEBAR_DEFAULT, sidebarWidthOf } from './ui/sidebar-resize.ts';

/**
 * How much of the surroundings an agent may read (design, Scope): the document, its folder, or its
 * folder and the home folder, which the plugin API calls `everything` (Preferences › Agents says
 * "This folder and my home folder").
 */
type AgentScope = 'document' | 'folder' | 'everything';

/**
 * What agents may read, Preferences › Agents › Agents may read (#1594; `AgentAccess` in the plugin
 * API): the first run in a folder asks, once for every agent, or a level holds without asking: the
 * document alone, its folder, its project (the git repository) or the home folder besides.
 */
export type AgentAccess = 'ask' | 'document' | 'folder' | 'project' | 'everything';

/** Light or dark: as the system is (Match System), or always the one chosen (design §6.6). */
export type AppearanceChoice = 'system' | Appearance;

/** The most characters the name of the folder for images may have. */
const MAX_FOLDER_NAME = 100;

/**
 * What is wrong with the name typed for a folder for images, as a sentence for the person, or null
 * when a folder beside the document can have it: a name, of no more than `MAX_FOLDER_NAME`
 * characters, with no slash and no control character, and not a hidden one, which the preview
 * wouldn't load images from (src-tauri/src/image_files.rs says the same of all but the length).
 */
export function imageFolderNameProblem(typed: string): string | null {
  const name = typed.trim();
  if (name === '') return 'A folder needs a name.';
  // Characters as the person counts them, not the UTF-16 units of a string.
  if ([...name].length > MAX_FOLDER_NAME) {
    return `A folder’s name can’t be longer than ${MAX_FOLDER_NAME} characters.`;
  }
  const control = (char: string) => char < ' ' || (char >= '\u007f' && char <= '\u009f');
  if ([...name].some(control)) return 'A folder’s name can’t have control characters in it.';
  const plain =
    !name.startsWith('.') &&
    ![...name].some((char) => char === '/' || char === '\\' || char === ':');
  return plain ? null : 'A folder’s name has no slash and doesn’t start with a dot.';
}

/** The name of a folder for images as typed, without the spaces around it, or null if it has none. */
export function imageFolderNameOf(typed: string): string | null {
  return imageFolderNameProblem(typed) === null ? typed.trim() : null;
}

export interface Settings {
  /** The theme of every window, in light and dark alike. */
  theme: ThemeName;
  /** Whether every window is light, dark, or as the system is (Match System, the default). */
  appearance: AppearanceChoice;
  /**
   * Whether the sidebar is open: each window's own, and stored as the window that changed it last
   * left it, which the document a launch reopens shows (`sidebarAtFirstFile`).
   */
  sidebarOpen: boolean;
  /** The sidebar's width in CSS px, between `SIDEBAR_MIN` and `SIDEBAR_MAX` (#680). */
  sidebarWidth: number;
  /** Whether resolved comments show in the rail (Review › Show Resolved Comments). */
  showResolved: boolean;
  /**
   * The look of Redlines chosen last with a click on a change bar or the Simple Look switch, the
   * full markup or Simple (the
   * simple look), which a window shows wherever it picks Redlines for the person, and when the
   * View menu shows Redlines (design: Which look, when). A document that records no view in its
   * ledger, and has redlines, opens in Redlines' simple look when this is `'simple'`. Every window
   * follows it for the documents it opens next and for its own switches, and none changes the view
   * it shows for it.
   */
  markupView: MarkupView;
  /**
   * Whether the running app's icon shows a different mark of the icon family at every launch (the
   * Dock icon, or the window's where there is no Dock). Off keeps the caret, the installed icon.
   */
  rotateIcon: boolean;
  /** Whether the app checks for updates by itself, soon after it starts and every few hours. */
  checkForUpdates: boolean;
  /** The name and handle on the person's changes; null uses git's until they are set. */
  identity: { name: string; handle: string } | null;
  /**
   * The author color the person picked for their own changes, comments and caret, 1 to 8 (design
   * §5.5, #1316): the first, red, until they pick another, at the first run or in Preferences ›
   * General. It is this Mac's, and never written to a file.
   */
  authorColor: number;
  /** What a launch shows: the document that was open last, or a new one. */
  onLaunch: 'reopen' | 'new';
  /** The file the app last had open, for `onLaunch: 'reopen'`. */
  lastDocument: string | null;
  /** The files File › Open Recent lists, newest first (recent.ts). */
  recent: readonly string[];
  /** The text size, as a multiple of the theme's own (see text-size.ts). */
  textSize: number;
  /**
   * The zoom of every window (zoom.ts), a rung of the window zoom's ladder (`ZOOM_LADDER`, text-size.ts). The app keeps the
   * level in its own file and sets it on every window; this is the copy each window asks from.
   */
  zoom: number;
  spellCheck: boolean;
  /** Curly quotes and real dashes as you type. */
  smartPunctuation: boolean;
  /** Closing brackets and Markdown pairs as you type. */
  closePairs: boolean;
  /** A list of matching emoji after a colon and two letters (`:te`), which a choice writes as the
   * character itself. The shortcodes already in a file are drawn as their emoji either way. */
  emojiSuggestions: boolean;
  /** Whether an inserted or a deleted line break shows a small pilcrow (¶) (design §5.5). */
  showLineBreakMarks: boolean;
  /** Whether the word count shows in the window's lower right corner (design §5.1). */
  showWordCount: boolean;
  /**
   * Whether the sidebar lists text and code files (Plain-only documents) beside the Markdown ones;
   * off, it lists only the one that is open.
   */
  showPlainOnlyFiles: boolean;
  /**
   * Whether the sidebar shows when a window's first file opens (Preferences › General › Opening,
   * #1891). Off, a file opens with the page alone.
   */
  showSidebarOnOpen: boolean;
  /** Whether the toolbar is shown at the bottom of the window, not only when it is summoned (#504). */
  toolbarAtBottom: boolean;
  /** What agents may read when nothing says otherwise (#1594). */
  agentAccess: AgentAccess;
  /**
   * What the person allowed in each folder, keyed `agent|folder`: `*|folder` for every agent that
   * Redlines holds to a folder (one answer for the folder), the agent's own id for one it can't.
   */
  consent: Record<string, AgentScope | 'no'>;
  /**
   * The handle the person gave an agent, by its id (Preferences › Agents, #558): what is written
   * after an @, and, capitalized, the name it is shown by. Only the handles that differ from the
   * defaults (claude, codex) are kept.
   */
  agentHandles: Record<string, string>;
  /**
   * The agent an Ask that names none goes to (#528), by id; null leaves it to the first ready one.
   */
  defaultAgent: string | null;
  /**
   * The model the person chose for each agent (#530), by agent id and model id; an agent with none
   * runs its own default.
   */
  agentModels: Record<string, string>;
  /**
   * Whether agents may use the web (#529): one switch for every agent, off by default. Off, an agent
   * that wants the web asks, and Allow Always turns this on.
   */
  webAccess: boolean;
  /**
   * Whether the app keeps the agents' programs and the Redlines skill up to date itself (#1558): on,
   * it runs the updates when no agent is at work, and says what it did; off, it says that there is
   * one, once a day, and the person chooses. Off by default.
   */
  keepAgentsUpdated: boolean;
  /**
   * The people this machine has met, in the order of meeting, each with the author color they were
   * given (design §5.5). Never you, who always have the first color.
   */
  people: readonly MetPerson[];
  /**
   * The folder the Save dialog opens in for a document that has no file yet (Preferences, General,
   * #309), as a full path; null leaves it to macOS, which opens it where it last saved. Save As of
   * a saved document starts in that document's own folder, whatever this says.
   */
  newDocumentFolder: string | null;
  /**
   * The name of the project's one folder for images (#308, #523): in the project folder the sidebar
   * shows (the repository's root, else the document's own folder), where every image dropped or
   * pasted into one of its documents is saved.
   */
  imageFolderName: string;
  /**
   * The person's own shortcuts (Preferences › Shortcuts, shortcuts.ts): a command's id to its key
   * in CodeMirror's notation, or to "" for none. A command that isn't here has its own key.
   */
  shortcuts: Readonly<Record<string, string>>;
}

export const SETTINGS_KEY = 'redlines.settings';

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  theme: 'default',
  appearance: 'system',
  sidebarOpen: false,
  sidebarWidth: SIDEBAR_DEFAULT,
  showResolved: false,
  markupView: 'redlines',
  rotateIcon: true,
  checkForUpdates: true,
  identity: null,
  authorColor: 1,
  onLaunch: 'new',
  lastDocument: null,
  recent: [],
  textSize: 1,
  zoom: 1,
  spellCheck: true,
  smartPunctuation: true,
  closePairs: true,
  emojiSuggestions: true,
  showLineBreakMarks: false,
  showWordCount: true,
  showPlainOnlyFiles: true,
  showSidebarOnOpen: false,
  toolbarAtBottom: false,
  agentAccess: 'ask',
  consent: {},
  agentHandles: {},
  defaultAgent: null,
  agentModels: {},
  webAccess: false,
  keepAgentsUpdated: false,
  people: [],
  newDocumentFolder: null,
  imageFolderName: 'images',
  shortcuts: {},
};

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** The stored settings; any value missing or not understood takes its default. */
export function loadSettings(): Settings {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
  } catch {
    stored = null;
  }
  const value = (stored ?? {}) as Record<string, unknown>;
  const access = accessOf(value);
  const flag = (
    key:
      | 'sidebarOpen'
      | 'showResolved'
      | 'rotateIcon'
      | 'checkForUpdates'
      | 'showLineBreakMarks'
      | 'showWordCount'
      | 'showPlainOnlyFiles'
      | 'showSidebarOnOpen'
      | 'toolbarAtBottom',
  ) => (typeof value[key] === 'boolean' ? value[key] : DEFAULT_SETTINGS[key]);
  const typing = (key: 'spellCheck' | 'smartPunctuation' | 'closePairs' | 'emojiSuggestions') =>
    typeof value[key] === 'boolean' ? value[key] : DEFAULT_SETTINGS[key];
  return {
    theme: themeOf(value),
    appearance: isAppearanceChoice(value['appearance'])
      ? value['appearance']
      : DEFAULT_SETTINGS.appearance,
    sidebarOpen: flag('sidebarOpen'),
    sidebarWidth: sidebarWidthOf(value['sidebarWidth']),
    showResolved: flag('showResolved'),
    markupView: value['markupView'] === 'simple' ? 'simple' : DEFAULT_SETTINGS.markupView,
    rotateIcon: flag('rotateIcon'),
    checkForUpdates: flag('checkForUpdates'),
    identity: identityOf(value['identity']),
    authorColor: ownColor(typeof value['authorColor'] === 'number' ? value['authorColor'] : 1),
    onLaunch: value['onLaunch'] === 'reopen' ? 'reopen' : DEFAULT_SETTINGS.onLaunch,
    lastDocument:
      typeof value['lastDocument'] === 'string' && value['lastDocument']
        ? value['lastDocument']
        : null,
    recent: recentOf(value['recent']),
    textSize: isTextSize(value['textSize']) ? value['textSize'] : DEFAULT_SETTINGS.textSize,
    zoom: isRung(value['zoom']) ? value['zoom'] : DEFAULT_SETTINGS.zoom,
    spellCheck: typing('spellCheck'),
    smartPunctuation: typing('smartPunctuation'),
    closePairs: typing('closePairs'),
    emojiSuggestions: typing('emojiSuggestions'),
    showLineBreakMarks: flag('showLineBreakMarks'),
    showWordCount: flag('showWordCount'),
    showPlainOnlyFiles: flag('showPlainOnlyFiles'),
    showSidebarOnOpen: flag('showSidebarOnOpen'),
    toolbarAtBottom: flag('toolbarAtBottom'),
    agentAccess: access.level,
    consent: consentOf(value['consent'], access.held),
    agentHandles: agentHandlesOf(value['agentHandles']),
    defaultAgent:
      typeof value['defaultAgent'] === 'string' && value['defaultAgent']
        ? value['defaultAgent']
        : null,
    agentModels: agentModelsOf(value['agentModels']),
    webAccess: value['webAccess'] === true,
    keepAgentsUpdated: value['keepAgentsUpdated'] === true,
    people: peopleOf(value['people']),
    newDocumentFolder:
      typeof value['newDocumentFolder'] === 'string' && value['newDocumentFolder']
        ? value['newDocumentFolder']
        : null,
    imageFolderName:
      (typeof value['imageFolderName'] === 'string' &&
        imageFolderNameOf(value['imageFolderName'])) ||
      DEFAULT_SETTINGS.imageFolderName,
    shortcuts: shortcutsOf(value['shortcuts']),
  };
}

/**
 * Rows of the menu bar that were renamed, by their old id (a row's id is its menu and its text):
 * a key the person gave the row under its old name stays its key.
 */
const RENAMED_ROWS: Readonly<Record<string, string>> = {
  // The sidebar holds the files and the chat (#1892).
  'View/Show Files': 'View/Show Sidebar',
  // Rows of the app that became the commands they run, which the palette lists too (#2457).
  'Review/Review Changes': 'command:review.start',
  'Review/Next Change': 'command:review.next',
  'Review/Previous Change': 'command:review.previous',
  'Edit/Paste as Plain Text': 'command:edit.pastePlain',
};

/** The shortcuts as stored: ids to a key or "" for none; anything else is dropped. */
function shortcutsOf(value: unknown): Settings['shortcuts'] {
  const shortcuts: Record<string, string> = {};
  if (typeof value !== 'object' || value === null) return shortcuts;
  const entries = Object.entries(value as Record<string, unknown>);
  for (const [id, key] of entries) {
    if (typeof key !== 'string' || key.length >= 40) continue;
    const now = RENAMED_ROWS[id];
    // One given under the new name wins.
    if (now === undefined) shortcuts[id] = key;
    else if (!entries.some(([other]) => other === now)) shortcuts[now] = key;
  }
  return shortcuts;
}

/**
 * The theme. Settings saved before there was one theme, for light and dark alike, kept one for
 * each: the light one is taken, or the dark one when only it was changed from Default, so that
 * nothing the person chose is lost. They saved no appearance: they match the system, as before.
 */
function themeOf(value: Record<string, unknown>): ThemeName {
  if (isTheme(value['theme'])) return value['theme'];
  const light = isTheme(value['lightTheme']) ? value['lightTheme'] : DEFAULT_SETTINGS.theme;
  const dark = isTheme(value['darkTheme']) ? value['darkTheme'] : DEFAULT_SETTINGS.theme;
  return light === DEFAULT_SETTINGS.theme ? dark : light;
}

function identityOf(value: unknown): Settings['identity'] {
  if (typeof value !== 'object' || value === null) return null;
  const { name, handle } = value as Record<string, unknown>;
  if (typeof name !== 'string' || typeof handle !== 'string') return null;
  // A handle that isn't one (format §2.4), such as `No` or `Bo!`, would reach the file as it is.
  return name.trim() && handle && toHandle(handle) === handle
    ? { name: name.trim(), handle }
    : null;
}

/**
 * The handles of the agents: each a handle (lowercase letters, digits, hyphens), none shared with
 * another agent's, whose own handle is its default (claude, codex) until it is given one.
 */
function agentHandlesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};
  const handles: Record<string, string> = {};
  /** What each agent is called now, the defaults included. */
  const effective: Record<string, string> = { ...DEFAULT_HANDLES };
  for (const [id, handle] of Object.entries(value as Record<string, unknown>)) {
    if (typeof handle !== 'string' || !isHandle(handle)) continue;
    // The default is no choice, and isn't kept.
    if (handle === (DEFAULT_HANDLES[id] ?? id)) continue;
    const shared = Object.entries(effective).some(([other, had]) => other !== id && had === handle);
    if (shared) continue;
    effective[id] = handle;
    handles[id] = handle;
  }
  return handles;
}

/** The models chosen, by agent: only text, and nothing empty. */
function agentModelsOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
    ),
  );
}

function recentOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const paths = value.filter((path): path is string => typeof path === 'string' && path !== '');
  return [...new Set(paths)].slice(0, MAX_RECENT);
}

function peopleOf(value: unknown): readonly MetPerson[] {
  if (!Array.isArray(value)) return [];
  const people: MetPerson[] = [];
  const seen = new Set<string>();
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { handle, color } = item as Record<string, unknown>;
    if (typeof handle !== 'string' || handle === 'unknown' || toHandle(handle) !== handle) continue;
    if (!Number.isInteger(color) || (color as number) < 2 || (color as number) > 8) continue;
    if (seen.has(handle)) continue;
    seen.add(handle);
    people.push({ handle, color: color as number });
  }
  return people;
}

/**
 * What agents may read, from what is stored. A build before #1594 kept a scope, the most an answer
 * could give: This document is the level Only the document, which holds the answers to it as the
 * scope did, and they stand again if it is widened. This folder, and This folder and the home
 * folder, asked at the first run as This folder did, which is Ask the first time (an answer for the
 * home folder stands). Ask the first time holds nothing, so the answers of This folder are held to
 * it here, once (`held`), so that nothing reads wider than it did; once the level is stored, the
 * answers are the person's own as they stand.
 */
function accessOf(value: Record<string, unknown>): { level: AgentAccess; held: AgentScope } {
  if (isAgentAccess(value['agentAccess']))
    return { level: value['agentAccess'], held: 'everything' };
  const scope = isAgentScope(value['agentScope']) ? value['agentScope'] : 'folder';
  return scope === 'document'
    ? { level: 'document', held: 'everything' }
    : { level: 'ask', held: scope };
}

/**
 * The scope an earlier build reads of what agents may read, the nearest it has. Its folder is the
 * project: it has none for the document's own, so Its folder is written as the project (the earlier
 * build asks again where it has no answer of its own), and Ask the first time as This folder, which
 * asks at the first run.
 */
function scopeOfAccess(access: AgentAccess): AgentScope {
  return access === 'document' ? 'document' : access === 'everything' ? 'everything' : 'folder';
}

/**
 * What an answer for a folder is kept under, for every agent held to one (`ALL_AGENTS` in the agents
 * plugin, which a test holds this to).
 */
export const ALL_AGENTS = '*';

/** The agents Redlines holds to a folder, which were each asked for themselves before #1594. */
const ASKED_APART = new Set(['claude', 'codex']);

const WIDTH: Record<AgentScope, number> = { document: 0, folder: 1, everything: 2 };

function narrowerOf(one: AgentScope, other: AgentScope): AgentScope {
  return WIDTH[one] <= WIDTH[other] ? one : other;
}

/**
 * The answers as stored, and one for each folder where Claude and Codex were each asked (#1594): the
 * narrower of what they were told, for both, held to `held`, and no wider than the one for every
 * agent that is kept there already. A folder that only one of them was asked about keeps that
 * answer under the agent's own key, held to `held` as every answer is, and not for the other: the
 * other has never been asked and is asked once, so that no agent reads where it was not allowed,
 * while the one that was asked isn't asked again and keeps what it was allowed (the home folder
 * too, where Preferences give it). `decideReach` reads the folder's shared answer first and the
 * agent's own after it. A no, which was never kept as one, is no answer. An agent that isn't held
 * to a folder keeps its own, as it was.
 */
function consentOf(value: unknown, held: AgentScope = 'everything'): Settings['consent'] {
  const consent: Settings['consent'] = {};
  if (typeof value !== 'object' || value === null) return consent;
  /** What each of the agents asked apart was told for a folder, held. */
  const told = new Map<string, Map<string, AgentScope>>();
  for (const [key, answer] of Object.entries(value as Record<string, unknown>)) {
    if (!isAgentScope(answer) && answer !== 'no') continue;
    const split = key.indexOf('|');
    const agent = split < 0 ? key : key.slice(0, split);
    // An agent that isn't held to a folder was never held to a scope either: its answer stands.
    if (!ASKED_APART.has(agent)) {
      consent[key] = answer;
      continue;
    }
    if (answer === 'no' || split < 0) continue;
    const folder = key.slice(split + 1);
    const folded = told.get(folder) ?? new Map<string, AgentScope>();
    folded.set(agent, narrowerOf(answer, held));
    told.set(folder, folded);
  }
  for (const [folder, answers] of told) {
    if (answers.size < ASKED_APART.size) {
      // Nobody else was asked, so it stays that agent's alone (never the other's, never wider).
      for (const [agent, answer] of answers) consent[`${agent}|${folder}`] = answer;
      continue;
    }
    const shared = `${ALL_AGENTS}|${folder}`;
    const both = [...answers.values()].reduce(narrowerOf);
    const was = consent[shared];
    consent[shared] = was === undefined || was === 'no' ? both : narrowerOf(was, both);
  }
  return consent;
}

export function saveSettings(settings: Settings): void {
  // For earlier builds, which read a theme for each appearance and nothing of `theme`: they show
  // the one theme in both. These two can go after 0.3.
  const forEarlierBuilds = {
    lightTheme: settings.theme,
    darkTheme: settings.theme,
    // What agents may read, as the scope an earlier build knows (#1594).
    agentScope: scopeOfAccess(settings.agentAccess),
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, ...forEarlierBuilds }));
  } catch {
    // Storage can be full or switched off; the settings then last until the window closes.
  }
}

/**
 * `incoming` (settings as stored, or as a change leaves them) with what is this window's own kept
 * from `own`: its file sidebar and its text size. The stored text size is the Default text size of
 * Preferences, which only Preferences changes; a window opens at it, and neither its own zoom nor
 * a change of the default elsewhere moves the other (#557). `changed` is what this window itself
 * just changed, which it keeps as it is.
 */
export function keepWindowOwn(
  own: Settings,
  incoming: Settings,
  changed: Partial<Settings> = {},
): Settings {
  return {
    ...incoming,
    sidebarOpen: changed.sidebarOpen ?? own.sidebarOpen,
    sidebarWidth: changed.sidebarWidth ?? own.sidebarWidth,
    textSize: changed.textSize ?? own.textSize,
  };
}

/**
 * Changes some settings and saves them, on top of what is stored now rather than what this window
 * last read, so that another window's change isn't lost. Returns the settings as saved.
 */
export function updateSettings(change: Partial<Settings>): Settings {
  const settings = { ...loadSettings(), ...change };
  saveSettings(settings);
  return settings;
}

/**
 * The default agent (`defaultAgent`, an agent's id) as the OpenClaw setup window asks for it
 * (#1595): read as it is stored now, and written on top of the other windows' settings, which follow
 * it by the `storage` event, Preferences among them.
 */
export const defaultAgentSetting = {
  current: (): string | null => loadSettings().defaultAgent,
  set: (id: string): void => {
    updateSettings({ defaultAgent: id });
  },
};

/**
 * Adds people met to the record of the people this machine has met, on top of what is stored now
 * (another window may have met others), each with the next color in order. Saves only when someone
 * is new. `current` is the record this window holds, which fills in what storage lost. Returns
 * the record.
 */
export function meetPeopleInSettings(
  handles: readonly string[],
  current: readonly MetPerson[] = [],
): readonly MetPerson[] {
  const { people } = loadSettings();
  // What this window knows and storage lost (it can't be written) is not forgotten.
  const known = new Set(people.map(({ handle }) => handle));
  const merged = [...people, ...current.filter(({ handle }) => !known.has(handle))];
  const next = meetPeople(merged, handles);
  if (next.length === people.length) return people;
  return updateSettings({ people: next }).people;
}

/**
 * Calls `onChange` with the settings when another window of the app changes them (the browser
 * tells a window of every change but its own); returns a function that stops it.
 */
export function watchSettings(onChange: (settings: Settings) => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === SETTINGS_KEY || event.key === null) onChange(loadSettings());
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

/**
 * Who is making changes: the name and handle from Preferences, or else the one given (git's), and
 * the color they picked, when it isn't the first.
 */
export function authorFrom(settings: Settings, fallback: Author): Author {
  const who = settings.identity ? { ...settings.identity } : fallback;
  return settings.authorColor === 1 ? who : { ...who, color: settings.authorColor };
}

/**
 * Opens the document that was open last, when the person asked for that on launch. Resolves to
 * whether it did: a document that is gone, or can't be read, leaves the launch to start empty, and
 * so does a file that isn't a document, which an earlier version could leave as the last, with
 * nothing said. `open` rejects when it can't open the file.
 */
export async function reopenLastDocument(
  settings: Settings,
  open: (path: string) => Promise<void>,
): Promise<boolean> {
  const last = settings.lastDocument;
  if (settings.onLaunch !== 'reopen' || !last || !isDocument(last)) return false;
  try {
    await open(last);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the sidebar shows as a window's first file opens (#1891): as Preferences say, or, for the
 * document a launch reopens (`reopened`), as the sidebar was left; never by itself in a window too
 * narrow for both (`narrow`), where it would cover the page. A sidebar the person opened before the
 * file came (`openNow`, in an Untitled window) stays open.
 */
export function sidebarAtFirstFile(
  settings: Settings,
  reopened: boolean,
  openNow = false,
  narrow = false,
): boolean {
  if (openNow) return true;
  if (narrow) return false;
  return reopened ? settings.sidebarOpen : settings.showSidebarOnOpen;
}

/**
 * What a window shows: the theme, light or dark as the settings say, or under Match System as the
 * page is told (`told`, `currentAppearance`), which is then the system's appearance.
 */
export function shownTheme(
  settings: Settings,
  told: Appearance,
): { theme: ThemeName; appearance: Appearance } {
  const appearance = settings.appearance === 'system' ? told : settings.appearance;
  return { theme: settings.theme, appearance };
}

/**
 * The system's appearance now, as the page is told it. Once the app has taken Light or Dark
 * (window-theme.ts), the page is told that one instead, and `shownTheme` doesn't use it then.
 */
export function currentAppearance(): Appearance {
  return matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

/**
 * Calls `onChange` when the appearance the page is told changes (`currentAppearance`); returns a
 * function that stops it.
 */
export function watchAppearance(onChange: (appearance: Appearance) => void): () => void {
  const query = matchMedia(DARK_QUERY);
  const listener = (event: { matches: boolean }) => onChange(event.matches ? 'dark' : 'light');
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

function isTheme(value: unknown): value is ThemeName {
  return THEMES.some((theme) => theme.name === value);
}

function isAgentAccess(value: unknown): value is AgentAccess {
  return (
    value === 'ask' ||
    value === 'document' ||
    value === 'folder' ||
    value === 'project' ||
    value === 'everything'
  );
}

function isAgentScope(value: unknown): value is AgentScope {
  return value === 'document' || value === 'folder' || value === 'everything';
}

function isAppearanceChoice(value: unknown): value is AppearanceChoice {
  return value === 'system' || value === 'light' || value === 'dark';
}

/** A text size: any whole percent from 25 to 400, where a pinch may leave it (text-size.ts). */
function isTextSize(value: unknown): value is number {
  if (typeof value !== 'number') return false;
  const percent = value * 100;
  return (
    percent >= TEXT_LEAST * 100 - 1e-9 &&
    percent <= TEXT_MOST * 100 + 1e-9 &&
    Math.abs(percent - Math.round(percent)) < 1e-9
  );
}

/** A rung of the window zoom's ladder (text-size.ts): the zoom is always one. */
function isRung(value: unknown): value is number {
  return typeof value === 'number' && ZOOM_LADDER.includes(value);
}
