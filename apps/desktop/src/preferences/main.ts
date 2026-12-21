// The Preferences window: five panes, reached by icons along the top. Every change is saved at once
// to the settings every window of the app shares (settings.ts), and the app's windows follow it
// through the `storage` event, so there is nothing to save and nothing to close for it to apply.

import { agentsUnavailable } from '../agents-available.ts';
import { createClaudeProvider } from '@redlines/agent-claude';
import { createCodexProvider } from '@redlines/agent-codex';
import {
  renderAgentsPane,
  type GuidedDeps,
  type OpenClawAgent,
  type OpenClawDeps,
} from '@redlines/agents';
import type { AgentProvider, AgentState } from '@redlines/plugin-api';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { announceAgentsChanged, announceSignInStarted } from '../agent-changes.ts';
import { askAgainInAllDocuments } from '../untracked-answers.ts';
import {
  agentSetup,
  agentSkills,
  createDetectionProcesses,
  homeAccess,
  openClawChanges,
  openClawEdits,
  openFilesAndFoldersSettings,
} from '../agent-preferences.ts';
import { openClawConnections, openClawNode } from '../openclaw-commands.ts';
import { copyText } from '../copy-text.ts';
import { reportIconRotation } from '../dock-icon.ts';
import { guessedFrom, guessedIdentity, type AppIdentity, type Guessed } from '../identity.ts';
import { loadSettings, updateSettings, watchSettings, type Settings } from '../settings.ts';
import { ignorePinch } from '../text-size.ts';
import { installContextMenus } from '../ui/context-menu.ts';
import { icon } from '../ui/icons.ts';
import { publishedShortcutEntries } from '../shortcuts-published.ts';
import { installTitleHints } from '../ui/title-hints.ts';
import { setAppearance } from '../appearance-command.ts';
import { followTheme } from '../window-theme.ts';
import { applyZoom, followZoom, initialZoom, tauriZoomLink } from '../zoom.ts';
import { startsFilter } from './filter-key.ts';
import {
  takePaneRequest,
  takeRequestedAction,
  takeRequestedSetting,
  watchPaneRequests,
  type RequestedAction,
} from './pane-request.ts';
import { markSetting } from './mark-setting.ts';
import { runWelcome, type InstallResult } from '../onboarding.ts';
import { noteFinished } from '../onboarding-state.ts';
import { QUICK_LOOK_IN_SETTINGS, quickLookOn, type QuickLookState } from '../quick-look-state.ts';
import { reportWelcome, takeWelcomeRequest, watchWelcomeRequests } from '../welcome-request.ts';
import { devGuided } from './dev-openclaw.ts';
import { createSetupRegistry } from './setup-registry.ts';
import { forgetShortcutsFilter } from './shortcuts-pane.ts';
import {
  PANES,
  buildFilterSections,
  renderFilter,
  type FilterSection,
  renderPane,
  type CommandLineInstall,
  type CommandLineLink,
  type CommandLineStatus,
  type DefaultApp,
  type DefaultAppChange,
  type PaneDeps,
  type PaneId,
  type QuartoQuickLook,
} from './panes.ts';
import '@redlines/themes/fonts.css';
import '@redlines/themes/tokens.css';
import '../zoom.css';
import './preferences.css';
import './openclaw-sheet.css';
import '../ui/welcome-sheet.css';
import '../ui/title-hints.css';

const isTauri = '__TAURI_INTERNALS__' in window;
/** On Windows the app has no agents yet: the Agents pane and the onboarding say so. */
const noAgentsHere = isTauri ? agentsUnavailable() : null;

installTitleHints();

let settings = loadSettings();
/** What the palette asked of the Agents pane besides showing it, until the pane takes it. */
let agentsAction: RequestedAction | null = null;
// The theme, and the window itself in its appearance, as in every window (window-theme.ts). The
// other windows' changes reach it by themselves; this one's are shown as it makes them.
const theme = followTheme(document.documentElement, settings, {
  ...(isTauri ? { setAppearance } : {}),
});
// The system's own right-click menu (Reload, Look Up) never shows in a window of the app: a field
// has Cut, Copy, Paste and Select All, and nothing else a menu (ui/context-menu.ts, #1575).
installContextMenus(document);

// The window zoom the app handed this page, before anything draws (zoom.ts).
applyZoom(document.documentElement, initialZoom() ?? 1);

const plugins = {
  /** Settings that plugins contribute, kept apart from the app's own. */
  key: 'redlines.plugin-settings',
  read(): Record<string, boolean | number | string> {
    try {
      return JSON.parse(localStorage.getItem(this.key) ?? '{}') as Record<string, never>;
    } catch {
      return {};
    }
  },
};

/**
 * In a plain browser, `?identity-from=<source>` answers as the app does on a Mac where the name and
 * handle come from `git` (its name and email), the `account` (its full and short names), the
 * account's name with git's email (`mixed`), or `none` (#1869), with Ada's made-up names, for a
 * look at the line under the setup's fields. The page's own code makes the line from it.
 */
function devIdentity(): Guessed | null {
  if (!import.meta.env.DEV || isTauri) return null;
  const asked = new URLSearchParams(location.search).get('identity-from');
  const answers: Record<string, AppIdentity> = {
    git: { name: 'Ada Lovelace', email: 'ada@example.org', source: 'git' },
    account: { name: 'Ada Lovelace', email: null, login: 'ada', source: 'account' },
    mixed: { name: 'Ada Lovelace', email: 'ada@example.org', login: 'ada', source: 'account' },
    none: { name: 'Me', email: null, source: 'none' },
  };
  const answer = asked === null ? undefined : answers[asked];
  return answer ? guessedFrom(answer) : null;
}

/** Who the app guesses the person is, before Preferences hold a name, and where that came from. */
const guessed = devIdentity() ?? (await guessedIdentity().catch(() => undefined));
const git = guessed && { name: guessed.author.name, handle: guessed.author.handle };

// The agents are asked about when the Agents pane opens, never at launch (agentsPane below). An
// answer is kept while the pane stays open, so that redrawing it for a changed setting asks nothing
// again; leaving the pane forgets it, and coming back asks anew, as after signing in. Check Again,
// and the look after an update or a sign-in, ask the program afresh.
const processes = createDetectionProcesses();
const providers: AgentProvider[] = [
  createClaudeProvider(processes),
  createCodexProvider(processes),
];
const detections = new Map<string, Promise<AgentState>>();
// The updates and sign-ins asked of the app go on when the pane is drawn again, as it is whenever
// another window changes a setting: a row drawn then follows what is under way. When one ends, what
// was found is stale, and the document windows, which keep it for a minute, are told.
const setups = createSetupRegistry((id) => {
  detections.delete(id);
  announceAgentsChanged();
});

/**
 * Runs one of the app's commands for a row of the General pane; its refusal is the row's line.
 * Outside the app, in a plain browser, `outside` is.
 */
async function appCommand<T>(
  command: string,
  outside: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!isTauri) throw new Error(outside);
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(String(error), { cause: error });
  }
}

const installCommandLine = <T>(command: string) =>
  appCommand<T>(command, 'The command line is installed from the app.');
const defaultAppCommand = <T>(command: string) =>
  appCommand<T>(command, 'The default app is set from the app.');

/**
 * Whether there is a Quick Look preview to turn off: only the app can say (quick_look.rs: it runs
 * from a bundle that holds the extension, on a macOS that loads it), and a plain browser has none.
 */
const hasQuickLook = isTauri && (await invoke<boolean>('quick_look_available').catch(() => false));

/**
 * What the agent cards ask of the app (plugins/agents/src/openclaw/guided.ts). The setup itself
 * is a window of its own, opened by the app (`open_openclaw_setup`), which asks the app for what it
 * needs: nothing of Tailscale, the Gateway probe or adding a connection is asked here.
 */
function guidedDeps(): GuidedDeps {
  return {
    connections: { ...openClawConnections, ...openClawChanges },
    node: openClawNode,
    openSetup: () => {
      void invoke('open_openclaw_setup').catch((error: unknown) => {
        console.error('Could not open the OpenClaw setup', error);
      });
    },
    chooseFolder: () =>
      appCommand<string | null>('choose_folder', 'Folders are chosen in the app.', {
        start: null,
      }),
  };
}

/** In a plain browser, `?oc=card` shows the agent's card with scripted answers (dev-openclaw.ts). */
function devOpenClaw(): { openclaw?: OpenClawDeps } {
  const query = new URLSearchParams(location.search);
  if (!import.meta.env.DEV || query.get('oc') === null) return {};
  const refuse = () => Promise.reject(new Error('Only the app adds agents.'));
  // `?oc=command` lists one agent added by command, for a look at its row and its sheet.
  let added: OpenClawAgent[] = (query.get('oc') ?? '').split(',').includes('command')
    ? [
        {
          id: 'aria',
          name: 'Aria',
          url: 'wss://gateway.example.org',
          tokenFile: '/Users/ada/gateway-token',
        },
      ]
    : [];
  return {
    openclaw: {
      list: () => Promise.resolve(added),
      add: refuse,
      remove: (id) => {
        added = added.filter((agent) => agent.id !== id);
        return Promise.resolve(added);
      },
      guided: devGuided(query),
    },
  };
}

/**
 * In a plain browser, `?quick-look=<state>` draws the Quick Look rows of the onboarding and of
 * Preferences › General as on a Mac where the two extensions are `on`, `off` (turned off in System
 * Settings), `unset` (never chosen) or `unknown` (pluginkit couldn't be asked), where turning them
 * on `fails`, or in a copy that isn't the installed one (`elsewhere`), which the app refuses with
 * the words of quick_look.rs (#1872). Turn On turns them on but in the last two, and the dev page's
 * System Settings opens nowhere.
 */
function devQuickLook(): {
  state: () => Promise<QuickLookState>;
  turnOn: () => Promise<QuickLookState>;
} | null {
  if (!import.meta.env.DEV || isTauri) return null;
  const asked = new URLSearchParams(location.search).get('quick-look');
  if (asked === null) return null;
  const election = (['on', 'off', 'unset', 'unknown'] as const).find((e) => e === asked) ?? 'unset';
  let state: QuickLookState = { preview: election, thumbnails: election };
  return {
    state: () => Promise.resolve(state),
    turnOn: () => {
      if (asked === 'elsewhere') {
        // NOT_INSTALLED in quick_look.rs, the words of the app's refusal.
        return Promise.reject(
          new Error(
            'Only the Redlines in Applications turns these on, and this copy runs from somewhere ' +
              'else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines ' +
              'Thumbnails in System Settings.',
          ),
        );
      }
      if (asked !== 'fails' && asked !== 'unknown') state = { preview: 'on', thumbnails: 'on' };
      return Promise.resolve(state);
    },
  };
}
const devQuickLookState = devQuickLook();

/**
 * In a plain browser, `?quarto-claimed` draws the Quick Look row as on a Mac where another app's file
 * type claims `.qmd` files (#1359), with made-up names, for a look at its line.
 */
function devQuartoClaimed(): Partial<PaneDeps> {
  if (!import.meta.env.DEV || isTauri || !location.search.includes('quarto-claimed')) return {};
  return {
    openQuickLookSettings: () => Promise.resolve(),
    quartoQuickLook: () =>
      Promise.resolve({ status: 'claimed', kind: 'Example Markdown', app: 'Example Editor' }),
  };
}

/**
 * In a plain browser, `?default-app=<state>` draws the Default app row as on a Mac where another
 * editor opens Markdown and `.qmd` files (#1559), with made-up names, for a look at its lines:
 * `other` (the type is shared with the extensions of one real Mac's), `few` (shared with two), `own`
 * (shared with none), `redlines` (Redlines opens both), `markdown` (macOS says nothing of `.qmd`
 * files: the row as it was before). The button answers as `&answer=made` (the default) or
 * `&answer=kept` (macOS kept the other app for `.qmd` files) says.
 */
/**
 * The command line's row in a plain page in development (#1890), for the journeys: `?cli=this`
 * (this copy's link), `root` (one only an administrator may remove), `other` (another copy's),
 * `gone` (a gone copy's, at home), `notOurs` (somebody else's in /usr/local/bin) or `none`. Install
 * and Remove answer as the app would, and the row asks again after each.
 */
function devCommandLine(): Partial<PaneDeps> {
  if (!import.meta.env.DEV || isTauri) return {};
  const state = new URLSearchParams(location.search).get('cli');
  if (state === null) return {};
  const linked = '/usr/local/bin/redlines';
  const home = '/Users/ada/.local/bin/redlines';
  const states: Record<string, CommandLineStatus> = {
    this: { state: 'this', linked, onPath: true, removable: true, shared: true },
    root: { state: 'this', linked, onPath: true, removable: false, shared: true },
    other: { state: 'other', linked, gone: false, shared: true },
    gone: { state: 'other', linked: home, gone: true, shared: false },
    notOurs: {
      state: 'notOurs',
      linked,
      what: 'a link to /opt/node/bin/redlines',
      shared: true,
    },
    none: { state: 'none' },
  };
  let now = states[state] ?? states['none']!;
  return {
    commandLineStatus: () => Promise.resolve(now),
    installCommandLine: () => {
      now = states['this']!;
      return Promise.resolve<CommandLineInstall>({ outcome: 'linked', linked, onPath: true });
    },
    removeCommandLine: () => {
      now = states['none']!;
      return Promise.resolve();
    },
    installCommandLineAtHome: () => {
      now = { state: 'this', linked: home, onPath: true, removable: true, shared: false };
      return Promise.resolve({ linked: home, onPath: true });
    },
  };
}

function devDefaultApp(): Partial<PaneDeps> {
  if (!import.meta.env.DEV || isTauri) return {};
  const query = new URLSearchParams(location.search);
  const state = query.get('default-app');
  if (state === null) return {};
  const shared: Record<string, string[]> = {
    other: ['apib', 'mdown', 'mdtext', 'mdtxt', 'mdwn', 'mdx', 'mkd', 'mmd', 'rmarkdown', 'rmd'],
    few: ['mdx', 'rmd'],
    own: [],
  };
  const also = shared[state];
  const found: DefaultApp =
    state === 'markdown'
      ? { status: 'other', app: 'TextEdit' }
      : also === undefined
        ? { status: 'redlines', qmd: { status: 'redlines' } }
        : {
            status: 'other',
            app: 'TextEdit',
            qmd: { status: 'other', app: 'Example Editor', also },
          };
  const kept = query.get('answer') === 'kept';
  return {
    defaultApp: () => Promise.resolve(found),
    makeDefaultApp: () =>
      Promise.resolve<DefaultAppChange>(
        state === 'markdown'
          ? { outcome: 'made' }
          : kept
            ? { outcome: 'made', qmd: { outcome: 'kept', app: 'Example Editor' } }
            : { outcome: 'made', qmd: { outcome: 'made' } },
      ),
  };
}

const deps: PaneDeps = {
  settings: () => settings,
  update: (change: Partial<Settings>) => {
    const before = settings;
    settings = updateSettings(change);
    theme.show(settings);
    if (settings.rotateIcon !== before.rotateIcon) reportIconRotation(settings.rotateIcon);
  },
  gitIdentity: git,
  askAgain: askAgainInAllDocuments,
  installCommandLine: () => installCommandLine<CommandLineInstall>('install_command_line'),
  installCommandLineAtHome: () =>
    installCommandLine<CommandLineLink>('install_command_line_at_home'),
  commandLineStatus: () => installCommandLine<CommandLineStatus>('command_line_status'),
  removeCommandLine: () => installCommandLine<void>('remove_command_line'),
  copyText,
  defaultApp: () => defaultAppCommand<DefaultApp>('default_app'),
  makeDefaultApp: () => defaultAppCommand<DefaultAppChange>('make_default_app'),
  // The app's refusal is a string, which the row shows as it is.
  ...(hasQuickLook
    ? {
        openQuickLookSettings: () => invoke<void>('open_quick_look_settings'),
        quartoQuickLook: () => invoke<QuartoQuickLook>('quarto_quick_look'),
        quickLookState: () => invoke<QuickLookState>('quick_look_state'),
        turnOnQuickLook: () => invoke<QuickLookState>('turn_on_quick_look'),
      }
    : {}),
  ...(devQuickLookState
    ? {
        openQuickLookSettings: () => Promise.resolve(),
        quickLookState: devQuickLookState.state,
        turnOnQuickLook: devQuickLookState.turnOn,
      }
    : {}),
  ...devQuartoClaimed(),
  ...devDefaultApp(),
  ...devCommandLine(),
  // The app shows the panel, a sheet of this window, and hands back only the folder's path.
  chooseFolder: (start) =>
    appCommand<string | null>('choose_folder', 'Folders are chosen in the app.', { start }),
  agentsUnavailable: noAgentsHere,
  agentsPane: (container) =>
    renderAgentsPane(container, {
      agents: providers.map((provider) => ({
        id: provider.id,
        // The agent's name, Claude (#1870): what is shown of it in a document is its handle. What
        // is about its program (Advanced, Update, the install command) says the program's.
        name: provider.name,
        ...(provider.id === 'claude' ? { program: 'Claude Code' } : {}),
        ...(provider.models ? { models: provider.models } : {}),
        detect: (fresh?: boolean) => {
          if (fresh) detections.delete(provider.id);
          const kept =
            detections.get(provider.id) ??
            (!isTauri && import.meta.env.DEV
              ? import('./dev-detect.ts').then(({ devDetect }) => devDetect(provider.id))
              : provider.detect());
          detections.set(provider.id, kept);
          // A look the person asked for may have found the agent changed under the documents too.
          if (fresh)
            void kept.then(
              () => announceAgentsChanged(),
              () => {},
            );
          return kept;
        },
        // The app updates and signs in an agent with its own command, for the agent named and
        // nothing more; in a plain browser there is no app to ask.
        ...(isTauri
          ? {
              update: () => setups.track(provider.id, 'update', agentSetup.update(provider.id)),
              signIn: () => {
                // A failed run's Sign In… that asked for it then offers Try Again (#1878).
                announceSignInStarted(provider.id);
                return setups.track(provider.id, 'sign-in', agentSetup.signIn(provider.id));
              },
              signInInTerminal: () => agentSetup.signInInTerminal(provider.id),
              stop: () => agentSetup.stop(provider.id),
              // The newest version, so that Update shows only when there is one (#527).
              latest: (fresh?: boolean) => agentSetup.latest(provider.id, fresh),
              running: () => setups.running(provider.id),
              // The skill that teaches the agent Redlines files, in the folder it reads skills
              // from. OpenClaw reads Codex's folder too.
              skill: {
                status: () => agentSkills.status(provider.id),
                install: () => agentSkills.install(provider.id),
                ...(provider.id === 'codex' ? { alsoReadBy: 'OpenClaw' } : {}),
                // Claude Code lists a plugin's skill beside a personal one: the plugin is
                // installed from its marketplace, never by this app (#927).
                ...(provider.id === 'claude'
                  ? {
                      alsoAPlugin:
                        'If you also installed the Redlines plugin in Claude Code, Claude Code lists the skill twice (redlines and redlines:redlines): keep one, either this copy or the plugin.',
                    }
                  : {}),
              },
            }
          : {}),
        // A plain page in development says a newer Codex is out, so that Update can be seen.
        ...(!isTauri && import.meta.env.DEV
          ? {
              // The page's update takes a moment and brings the agent to the newest (#1889).
              update: () =>
                import('./dev-detect.ts').then(({ devUpdate }) => devUpdate(provider.id)),
              latest: () =>
                import('./dev-detect.ts').then(({ devLatest }) => devLatest(provider.id)),
            }
          : {}),
      })),
      copy: copyText,
      // The command line is installed in General, which the skill needs.
      showGeneral: () => show('general'),
      // What macOS holds back from Redlines, asked when the person picks the home folder.
      ...(isTauri ? { homeAccess, openFilesAndFoldersSettings } : {}),
      // The agents of an OpenClaw Gateway, added here (the Other agents row stays off), and the
      // skill for an OpenClaw on this Mac.
      ...(isTauri
        ? {
            openclaw: {
              ...openClawEdits,
              skill: {
                status: () => agentSkills.status('openclaw'),
                install: () => agentSkills.install('openclaw'),
              },
              guided: guidedDeps(),
            },
          }
        : devOpenClaw()),
      // No `others`: the row of other agents (Agent Client Protocol) stays off until it works.
      settings: () => settings,
      update: (change) => deps.update(change),
      // What the palette asked of the pane in opening it (Add Agent…, Check Agents Again), once.
      takeAction: () => {
        const action = agentsAction;
        agentsAction = null;
        return action;
      },
      openLogs: async () => {
        if (!isTauri) throw new Error('The logs are opened from the app.');
        if (noAgentsHere) throw new Error(noAgentsHere);
        await invoke('agent_logs_open');
      },
    }),
  shortcutEntries: publishedShortcutEntries,
  // No plugin contributes a setting yet; when one does, its values are kept here.
  contributions: [],
  pluginValue: (id) => plugins.read()[id],
  setPluginValue: (id, value) => {
    try {
      localStorage.setItem(plugins.key, JSON.stringify({ ...plugins.read(), [id]: value }));
    } catch {
      // Storage can be full or switched off; the value then lasts until the window closes.
    }
  },
};

// There is no text to zoom here: a pinch does nothing, and the page doesn't magnify.
ignorePinch(window);

// Another window changed a setting: this one follows, as its theme does by itself.
watchSettings((next) => {
  settings = next;
  // The main window saves the last document at every change of its file. Redrawing the pane while
  // someone types their name would take the caret away, so what is being edited is left alone, and
  // so is a row that waits for the system's panel to answer, which the redrawn row couldn't hear.
  const active = document.activeElement;
  // The Shortcuts pane's own Filter is drawn again with the text and caret it has (shortcuts-pane.ts),
  // but a key being recorded is left alone: the change would end it.
  const ownFilter =
    active instanceof HTMLInputElement && active.classList.contains('rl-pref-kfilter')
      ? { start: active.selectionStart, end: active.selectionEnd }
      : null;
  const editing =
    (active instanceof HTMLInputElement && !ownFilter) || active instanceof HTMLSelectElement;
  if (!editing && !pane?.querySelector('[data-waiting], .rl-pref-krec, .rl-pref-sheet-backdrop')) {
    if (filter.hidden) show(current);
    else showFilter(true);
    if (ownFilter) {
      const again = pane?.querySelector<HTMLInputElement>('.rl-pref-kfilter');
      again?.focus();
      again?.setSelectionRange(ownFilter.start, ownFilter.end);
    }
  }
});

const tabs = document.querySelector<HTMLElement>('.rl-pref-tabs');
const pane = document.querySelector<HTMLElement>('#pane');
if (!tabs || !pane) throw new Error('preferences.html has no tabs or pane');

const buttons = new Map<PaneId, HTMLButtonElement>();
let current: PaneId = 'general';
let tidy = () => {};

function show(id: PaneId): void {
  if (id !== current) detections.clear();
  current = id;
  tidy();
  tidy = renderPane(id, pane!, deps);
  for (const [other, button] of buttons) {
    const selected = other === id;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  pane!.setAttribute('aria-labelledby', `rl-pref-tab-${id}`);
}

const ICONS = {
  general: 'general',
  appearance: 'appearance',
  editor: 'editor',
  agents: 'agents',
  shortcuts: 'shortcuts',
} as const;
for (const { id, label } of PANES) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rl-pref-tab';
  button.id = `rl-pref-tab-${id}`;
  button.setAttribute('role', 'tab');
  button.append(icon(ICONS[id], 20), label);
  button.addEventListener('click', () => {
    clearFilter();
    show(id);
  });
  button.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = (PANES.findIndex((p) => p.id === id) + step + PANES.length) % PANES.length;
    const next = PANES[index]!.id;
    clearFilter();
    show(next);
    buttons.get(next)?.focus();
  });
  buttons.set(id, button);
  tabs.append(button);
}

// The filter: not there until a key is typed with nothing to type in; then it holds that key and
// shows the matching rows of every pane, each under its pane and section. Escape clears it.
const filter = document.createElement('input');
filter.type = 'search';
filter.className = 'rl-pref-filter';
filter.placeholder = 'Filter';
filter.setAttribute('aria-label', 'Filter');
filter.autocomplete = 'off';
filter.spellcheck = false;
filter.hidden = true;
pane.before(filter);
/** The rows of every pane, built once for a filter, so that a keystroke redraws none of them. */
let built: FilterSection[] | null = null;
function showFilter(rebuild = false): void {
  for (const [id, button] of buttons) {
    button.setAttribute('aria-selected', 'false');
    // The tab of the pane the filter was opened from stays in the tab order.
    button.tabIndex = id === current ? 0 : -1;
  }
  tidy();
  tidy = () => {};
  if (rebuild || !built) {
    detections.clear();
    built = buildFilterSections(deps);
  }
  renderFilter(filter.value, pane!, deps, built);
  pane!.removeAttribute('aria-labelledby');
}
function clearFilter(): void {
  built = null;
  forgetShortcutsFilter();
  if (filter.hidden) return;
  filter.value = '';
  filter.hidden = true;
}
/** Back from the filter to the pane it was opened from, with the focus on its tab. */
function leaveFilter(): void {
  clearFilter();
  show(current);
  buttons.get(current)?.focus();
}
filter.addEventListener('input', () => {
  if (filter.value === '') leaveFilter();
  else showFilter();
});
filter.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  leaveFilter();
});
window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  // Escape clears the filter from a result's control too.
  if (event.key === 'Escape' && !filter.hidden) {
    event.preventDefault();
    leaveFilter();
    return;
  }
  // A first letter or digit, from anywhere but a field that takes text (filter-key.ts), and not
  // while the filter is open.
  if (!filter.hidden || !startsFilter(event)) return;
  // In the Shortcuts pane the key goes to that pane's own Filter, which narrows its commands.
  const own =
    current === 'shortcuts' ? pane.querySelector<HTMLInputElement>('.rl-pref-kfilter') : null;
  if (own) {
    event.preventDefault();
    own.focus();
    own.value += event.key;
    own.dispatchEvent(new Event('input'));
    return;
  }
  event.preventDefault();
  filter.hidden = false;
  filter.value = event.key;
  filter.focus();
  showFilter();
});

// In development, `?oc=card` is a look at the OpenClaw agent's card (dev-openclaw.ts), in the Agents pane.
const requested = takePaneRequest();
agentsAction = takeRequestedAction();
/** Takes the mark of the setting asked for last away, for a pane that changes first. */
let unmark = () => {};
/** Shows `id`, and the setting a sentence's link asked for in it, marked (#1879). */
const showRequested = (id: PaneId, setting: string | null) => {
  unmark();
  show(id);
  if (setting) unmark = markSetting(pane, setting);
};
showRequested(
  requested ?? (import.meta.env.DEV && location.search.includes('oc=') ? 'agents' : 'general'),
  takeRequestedSetting(),
);
watchPaneRequests((id) => {
  clearFilter();
  agentsAction = takeRequestedAction();
  showRequested(id, takeRequestedSetting());
});

if (isTauri) {
  // The app zooms this window (and grows it) as the person's zoom changes anywhere.
  await followZoom(tauriZoomLink(), {
    root: document.documentElement,
    win: window,
    level: initialZoom() ?? 1,
    settings: () => settings.zoom,
    save: (level) => {
      settings = updateSettings({ zoom: level });
    },
  }).catch((error: unknown) => {
    console.error('Could not follow the window zoom', error);
    return null;
  });
  // Shown once its font has loaded too, so that it never flashes another.
  await document.fonts.ready;
  await getCurrentWindow().show();
}

/**
 * The Welcome mode (#1206, design §5.11a): the first three screens of the first-launch onboarding,
 * over this window, asked for by the document window through the page's storage (welcome-request.ts).
 * It is here because this window holds the app's install commands; the document window has none.
 * Its end is left for the document window, which then runs the tour.
 */
let welcoming = false;
async function startWelcome(): Promise<void> {
  if (welcoming) return;
  welcoming = true;
  try {
    const pretend = async (line: string): Promise<InstallResult> => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { ok: true, line };
    };
    const installs = isTauri
      ? (await import('../onboarding-tauri.ts')).tauriInstalls
      : {
          skills: () => pretend('Installed for Claude and Codex.'),
          quickLook: async () => {
            let state: QuickLookState | null;
            try {
              state = await (devQuickLookState?.turnOn() ?? Promise.resolve(null));
            } catch (refusal) {
              return {
                ok: false,
                line: refusal instanceof Error ? refusal.message : String(refusal),
              };
            }
            return state === null || quickLookOn(state)
              ? pretend('On: press Space on a document in Finder.')
              : pretend(QUICK_LOOK_IN_SETTINGS);
          },
          commandLine: () => pretend('Installed: type redlines in Terminal.'),
        };
    const found = async () => {
      const states = await Promise.all(
        providers.map(async (provider) => {
          const state = await (!isTauri && import.meta.env.DEV
            ? import('./dev-detect.ts').then(({ devDetect }) => devDetect(provider.id))
            : provider.detect());
          return { provider, state };
        }),
      );
      return states
        .filter(({ state }) => state.found)
        .map(({ provider }) => ({
          id: provider.id,
          name: provider.name,
        }));
    };
    const ended = await runWelcome({
      container: document.body,
      identity: settings.identity ?? git ?? { name: '', handle: '' },
      // Where the guess came from, only while it is what the fields show (#1869).
      ...(!settings.identity && guessed?.from ? { identityFrom: guessed.from } : {}),
      saveIdentity: (name, handle) => {
        settings = updateSettings({ identity: { name, handle } });
      },
      color: settings.authorColor,
      saveColor: (color) => {
        settings = updateSettings({ authorColor: color });
      },
      agents: noAgentsHere ? () => Promise.resolve([]) : found,
      ...(noAgentsHere ? { agentsUnavailable: noAgentsHere } : {}),
      defaultAgent: settings.defaultAgent,
      saveDefaultAgent: (id) => {
        settings = updateSettings({ defaultAgent: id });
      },
      quickLook: hasQuickLook || !isTauri,
      quickLookOn: isTauri
        ? (await import('../onboarding-tauri.ts')).quickLookAlreadyOn
        : () => (devQuickLookState?.state() ?? Promise.reject(new Error('none'))).then(quickLookOn),
      install: installs,
      restoreFocus: () => {},
    });
    // The onboarding is done with its questions, and the document window runs the tour.
    noteFinished(localStorage);
    reportWelcome(ended);
  } finally {
    welcoming = false;
  }
}
if (takeWelcomeRequest() || (import.meta.env.DEV && location.search.includes('welcome'))) {
  void startWelcome();
}
watchWelcomeRequests(() => void startWelcome());
