// The Agents pane of Preferences (design, Preferences and The log): the agents found on this Mac,
// their state and the next step for each (Update, Sign In, or the command that installs it, and
// Check Again always), what agents may read, the answers remembered per folder, and the logs.
// Where the host keeps a list of other agents (any agent that speaks the Agent Client Protocol, as
// a name and a command), they are listed too; the app keeps that list out of the pane for now.
// The window it draws in is the app's; this knows only the rows, and takes what it needs from
// `deps`.
// Its classes are the Preferences window's (apps/desktop/src/preferences/preferences.css).

import type { AgentAccess, AgentModel, AgentState } from '@redlines/plugin-api';
import { privacyMessage } from './blocked-message.ts';
import { button, el, reasonOf, row, textField, uniqueId } from './pane-dom.ts';
import { defaultAgentRow, type DefaultChoice } from './default-agent-field.ts';
import { ALL_AGENTS } from './reach.ts';
import { forgetting, narrowerAccess, readableAgain, readableAgainText } from './widened.ts';
import { modelField } from './model-field.ts';
import { isNewer } from './versions.ts';
import { handleField } from './handle-field.ts';
import { displayName, handleOf } from './handles.ts';
import { renderOpenClaw, type OpenClawDeps } from './openclaw-pane.ts';
import { skillControls, type PaneSkill } from './skill-controls.ts';

export type { PaneSkill, SkillInstalled, SkillState } from './skill-controls.ts';

/** The part of the app's settings this pane reads and changes. */
export interface AgentsPaneSettings {
  /** What agents may read (#1594): asks the first time, or a level that holds without asking. */
  agentAccess: AgentAccess;
  /**
   * What the person allowed in each folder, keyed `agent|folder`: `*|folder` for every agent that
   * is held to a folder, the agent's own id for one that isn't.
   */
  consent: Record<string, 'document' | 'folder' | 'everything' | 'no'>;
  /** The handle the person gave each agent, by id (#558). */
  agentHandles: Record<string, string>;
  /** The agent an Ask that names none goes to (#528); none chosen means the first ready one. */
  defaultAgent?: string | null;
  /** The model chosen for each agent, by id (#530); an agent with none runs its default. */
  agentModels?: Record<string, string>;
  /** Whether agents may use the web (#529): one switch for every agent. */
  webAccess?: boolean;
}

/** An agent the person added, as the pane shows it. */
export interface OtherAgent {
  id: string;
  name: string;
  /** The program and its arguments, as the person allowed them. */
  command: string;
}

/** What an update or a sign-in said when it ended. */
export interface SetupResult {
  ok: boolean;
  /** One line of what it said last: why it failed, or what an update that changed nothing said. */
  message: string;
  /** It ended at once without signing in, as a login that wants a terminal does. */
  needsTerminal?: boolean;
  /** The person stopped it, or the window that asked for it closed. */
  stopped?: true;
}

/** An update or a sign-in under way, which the pane shows and follows to its end. */
export interface SetupUnderWay {
  doing: 'update' | 'sign-in';
  ended: Promise<SetupResult>;
}

/** An agent of the pane, and what the host can do about it. */
export interface PaneAgent {
  id: string;
  name: string;
  /** The models the agent can be told to run (#530); without any, the card has no Model field. */
  models?: readonly AgentModel[];
  /** Installs the Redlines skill for the agent. Without it, the row says nothing of a skill. */
  skill?: PaneSkill;
  /** `fresh` asks the program again, where the host keeps what it found. */
  detect(fresh?: boolean): Promise<AgentState>;
  /**
   * The newest version of the agent's program, as `x.y.z`, which is what its updater installs, or
   * a rejection when it can't be found (offline). Update shows when it is newer than the one
   * installed (#527). `fresh` skips what the host kept. Without it, Update shows only for a program
   * that is too old.
   */
  latest?(fresh?: boolean): Promise<string>;
  /** Runs the agent's own updater, for the way it was installed, which the host knows. */
  update?(): Promise<SetupResult>;
  /** Runs the agent's own login, which opens the browser; Redlines never sees the credentials. */
  signIn?(): Promise<SetupResult>;
  /** Opens Terminal with the login's command, for a login that needs one. */
  signInInTerminal?(): Promise<void>;
  /** Stops the update or the sign-in under way, which then ends as stopped. */
  stop?(): Promise<void>;
  /**
   * An update or a sign-in already under way for the agent, as the host keeps it: the pane is drawn
   * again when another window changes a setting, and a row drawn then follows what the one before
   * it started, instead of offering to start it again.
   */
  running?(): SetupUnderWay | undefined;
}

export interface AgentsPaneDeps {
  /** The agents to list. Each is asked when the pane is drawn, never before. */
  agents: readonly PaneAgent[];
  /** Puts text on the clipboard, for the install command's Copy. Without it, there is no Copy. */
  copy?(text: string): Promise<void>;
  /**
   * Shows the General pane, where the command line is installed, which the skill needs. Without
   * it, the pane says where the command line is installed and offers no button.
   */
  showGeneral?(): void;
  /**
   * Lists the folders among what an agent may read at This folder and my home folder that macOS
   * isn't letting Redlines read, from the app, which is also what makes macOS ask the person, once:
   * so it is asked when the person picks that choice, a moment they expect, and never before.
   */
  homeAccess?(): Promise<readonly { name: string; folder: string }[]>;
  /** Opens System Settings at Privacy & Security › Files and Folders. */
  openFilesAndFoldersSettings?(): Promise<void>;
  /**
   * The agents of an OpenClaw Gateway, where the host keeps a list: a section to add one by its
   * name, the Gateway's address and the path of its token file. Without it, there is none.
   */
  openclaw?: OpenClawDeps;
  /**
   * The other agents, where the host keeps a list. Adding and removing ask the person first, in
   * the host's own question, and reject with a line to show when they say no.
   */
  others?: {
    list(): Promise<OtherAgent[]>;
    add(name: string, command: string): Promise<OtherAgent[]>;
    remove(id: string): Promise<OtherAgent[]>;
  };
  settings(): AgentsPaneSettings;
  update(change: Partial<AgentsPaneSettings>): void;
  /** Opens the folder of agent logs. */
  openLogs(): Promise<void>;
}

/** What Agents may read offers, in order: the first time asks, and the others hold without asking. */
const ACCESS: readonly [AgentAccess, string][] = [
  ['ask', 'Ask the first time'],
  ['document', 'Only the document'],
  ['folder', 'Its folder'],
  ['project', 'Its project (the git repository)'],
  ['everything', 'My home folder'],
];

const ANSWERS = {
  folder: 'May read the folder',
  everything: 'May read the folder and the home folder',
  document: 'This document only',
  no: 'Not allowed',
} as const;

/** What a remembered answer of an agent with no toolbox says: it reads nothing, it is sent. */
const ANSWER_SENT = 'May be sent the document and its comment thread';

/**
 * What the home folder choice means, said plainly, as the choice is made: what it opens and leaves
 * out, that writes don't change, the risk of what someone else wrote in a document, and that macOS
 * will ask (Documents, Desktop, Downloads and iCloud Drive are protected folders).
 */
const HOME_NOTE =
  'Agents can read related files anywhere in your home folder, such as a reference document in ' +
  'another project. Hidden files and folders and ~/Library are left out, except the cloud ' +
  'folders in it (iCloud Drive, Dropbox, Google Drive, OneDrive and Box). Agents change only the ' +
  'document. Text in a document that someone else wrote, such as a comment, a reply or deleted ' +
  'text, could try to make an agent read a private file and quote it into a comment or a ' +
  'suggestion, which then travels with the document. macOS may ask whether Redlines can access ' +
  'your Documents, Desktop or Downloads folder or iCloud Drive, because agents read through ' +
  'Redlines: say yes there to let them.';

/**
 * What agents may do besides read, and the risk that comes with reading a document that someone else
 * wrote, said wherever a choice lets an agent read files (#1594, #382).
 */
const READS =
  'Agents change only the document. Text in a document that someone else wrote, such as a comment, ' +
  'a reply or deleted text, could try to make an agent read a private file and quote it into a ' +
  'comment or a suggestion, which then travels with the document.';

/**
 * What each choice lets an agent read, said where it is made (#1594): the files it reaches, what is
 * not left out inside them (the folder levels hold nothing back: hidden files such as .env are in
 * them), and nothing above.
 */
const ACCESS_NOTES: Record<AgentAccess, string> = {
  ask:
    'The first time an agent works in a folder, Redlines asks what it may read there: the document ' +
    'alone, or the folder. Your answer holds for every agent, and you can change it under ' +
    'Remembered answers.',
  document:
    'Agents read only the document they are working on, with its comments and changes, and no ' +
    'other file.',
  folder:
    'Agents can read every file in the folder the document is in, and in the folders inside it, ' +
    'hidden files such as .env included, and nothing above it. ' +
    READS,
  project:
    'Agents can read every file in the git repository the document is in, and in the folders ' +
    'inside it, hidden files such as .env included, and nothing above it. A document that is in ' +
    'no repository has its folder instead. ' +
    READS,
  everything: HOME_NOTE,
};

/**
 * Draws the pane in `container`, after what it holds. Returns a function that stops late answers
 * from being drawn once the pane is gone.
 */
export function renderAgentsPane(container: HTMLElement, deps: AgentsPaneDeps): () => void {
  let alive = true;
  const names = new Map(deps.agents.map(({ id, name }) => [id, name]));
  /** What an agent is shown as: its handle, capitalized; an agent that isn't listed, as it is. */
  const shownName = (id: string) =>
    id === ALL_AGENTS
      ? 'All agents'
      : names.has(id)
        ? displayName(handleOf(id, deps.settings().agentHandles))
        : id;

  // A login that needed a terminal ends where the person finishes it, outside this window: coming
  // back to it, the pane looks again, once, for each agent that waits on that and has nothing
  // under way. One look that still finds it signed out is the last, until Check Again.
  const waiting = new Set<string>();
  const comeBack = () => {
    for (const look of looks) {
      if (waiting.has(look.id) && !look.busy()) look.check(true, { viaFocus: true });
    }
  };
  const looks: { id: string; check: AgentRow['check']; busy: () => boolean }[] = [];
  window.addEventListener('focus', comeBack);

  /** The handles every agent has now: Redlines' own, and the OpenClaw agents' names. */
  const takenHandles = async (): Promise<Record<string, string>> => {
    const taken: Record<string, string> = {};
    for (const { id } of deps.agents) taken[id] = handleOf(id, deps.settings().agentHandles);
    const others = deps.openclaw ? await deps.openclaw.list().catch(() => []) : [];
    for (const { id, name } of others) taken[id] = name.toLowerCase();
    return taken;
  };

  // The Default agent row comes first and shows once more than one agent is set up: a program that
  // was found, or an OpenClaw agent. Each card reports what it found, and the list is drawn again.
  const found = new Map<string, boolean>();
  let openclawChoices: DefaultChoice[] = [];
  /**
   * The connections of the guided setup that can chat: agents too, which Ask and the chat go to
   * (#1595). They are looked at again every few seconds, and the row is drawn again only when what
   * it lists has changed: a list open in it is not closed by a look that found nothing new.
   */
  let connectionChoices: DefaultChoice[] = [];
  /** The ids of the OpenClaw agents, from the host's list (`deps.openclaw.list`). */
  let openclawIds = new Set<string>();
  const defaultRow = defaultAgentRow({
    chosen: () => deps.settings().defaultAgent,
    save: (id) => deps.update({ defaultAgent: id }),
  });
  const drawDefault = () => {
    if (!alive) return;
    const mine = deps.agents
      .filter(({ id }) => found.get(id) === true)
      .map(({ id }) => ({ id, name: shownName(id) }));
    const listed = new Set([...mine, ...openclawChoices].map(({ id }) => id));
    defaultRow.show([
      ...mine,
      ...openclawChoices,
      ...connectionChoices.filter(({ id }) => !listed.has(id)),
    ]);
  };
  const connectionsChanged = (list: readonly { handle: string; name: string }[]) => {
    const next = list.map(({ handle, name }) => ({ id: handle, name }));
    if (JSON.stringify(next) === JSON.stringify(connectionChoices)) return;
    connectionChoices = next;
    drawDefault();
  };
  container.append(defaultRow.row);

  for (const agent of deps.agents) {
    const drawn = agentRow(
      agent,
      deps,
      () => alive,
      waiting,
      takenHandles,
      (isFound) => {
        found.set(agent.id, isFound);
        drawDefault();
      },
      drawDefault,
    );
    looks.push({
      id: agent.id,
      check: (fresh, options) => drawn.check(fresh, options),
      busy: () => drawn.busy(),
    });
    container.append(drawn.row);
    // Run now that the pane is open: nothing in the app asks at launch. An update or a sign-in
    // that is already under way is followed instead.
    drawn.start();
  }

  if (deps.openclaw) {
    const openclaw = deps.openclaw;
    const listed = (agents: readonly { id: string; name: string }[]) => {
      // The host's own list of OpenClaw agents is what says which agents they are.
      openclawIds = new Set(agents.map(({ id }) => id));
      drawRemembered();
      openclawChoices = agents.map(({ id, name }) => ({
        id,
        name: displayName(name.toLowerCase()),
      }));
      drawDefault();
    };
    void openclaw.list().then(listed, () => {});
    // An agent added or removed here changes the list at once.
    const tracked: OpenClawDeps = {
      ...openclaw,
      add: async (input) => {
        const agents = await openclaw.add(input);
        listed(agents);
        return agents;
      },
      remove: async (id) => {
        const agents = await openclaw.remove(id);
        listed(agents);
        return agents;
      },
    };
    container.append(
      renderOpenClaw(tracked, {
        alive: () => alive,
        // What an agent was allowed isn't what another of its name is: Remove takes the answers.
        forgetAnswers: (agent) => {
          const consent = deps.settings().consent;
          const kept = Object.entries(consent).filter(([key]) => !key.startsWith(`${agent}|`));
          if (kept.length === Object.keys(consent).length) return;
          deps.update({ consent: Object.fromEntries(kept) });
          drawRemembered();
        },
        handles: () => deps.agents.map(({ id }) => handleOf(id, deps.settings().agentHandles)),
        // Only a connection that can chat is an agent Ask goes to (agents/openclaw_nodes.rs).
        connections: (list) =>
          connectionsChanged(
            list.filter(({ operator_token, device_key }) => operator_token && device_key),
          ),
        ...(deps.showGeneral ? { showGeneral: () => deps.showGeneral?.() } : {}),
      }),
    );
  }
  if (deps.others) container.append(otherAgents(deps.others, () => alive));

  const scope = el('select');
  for (const [value, label] of ACCESS) {
    const option = el('option', undefined, label);
    option.value = value;
    scope.append(option);
  }
  scope.value = deps.settings().agentAccess;
  const chosenAccess = (): AgentAccess =>
    ACCESS.find(([value]) => value === scope.value)?.[0] ?? 'ask';
  /**
   * The narrowest level since the pane opened: what a widening brings back is counted from it, so
   * that widening in two steps (document, folder, everything) still counts every answer that stands
   * again, and narrowing back to it counts none.
   */
  let scopeBase = deps.settings().agentAccess;
  // The note says what the choice lets an agent read, where it is made (#1594): the risk, where
  // there is one, with the choice. A screen reader says it with the choice and again when the
  // choice changes it.
  const scopeNote = el('div', 'rl-pref-note');
  scopeNote.id = uniqueId();
  scopeNote.setAttribute('role', 'status');
  scope.setAttribute('aria-describedby', scopeNote.id);
  const showScopeNote = () => {
    scopeNote.textContent = ACCESS_NOTES[chosenAccess()];
  };
  showScopeNote();
  // What macOS holds back from Redlines, found when the choice is made: the folders, and a way to
  // System Settings, where Redlines can be turned on.
  const holdingBack = el('div', 'rl-pref-note rl-pref-failure');
  holdingBack.setAttribute('role', 'status');
  let looking = 0;
  const lookForRefusals = () => {
    const mine = ++looking;
    holdingBack.replaceChildren();
    if (scope.value !== 'everything' || !deps.homeAccess) return;
    let asking: Promise<readonly { name: string; folder: string }[]>;
    try {
      asking = deps.homeAccess();
    } catch (error) {
      asking = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    asking.then(
      (refused) => {
        if (!alive || mine !== looking || refused.length === 0) return;
        const lines = refused.map(({ name, folder }) =>
          el('div', undefined, privacyMessage(folder, name).text),
        );
        const open = button('Open System Settings');
        open.addEventListener('click', () => {
          const failed = () => {
            if (alive) holdingBack.append(el('div', undefined, 'Couldn’t open System Settings.'));
          };
          try {
            void Promise.resolve(deps.openFilesAndFoldersSettings?.()).catch(failed);
          } catch {
            failed();
          }
        });
        holdingBack.replaceChildren(...lines, open);
      },
      () => {},
    );
  };
  scope.addEventListener('change', () => {
    const next = chosenAccess();
    showAgain(next);
    scopeBase = narrowerAccess(scopeBase, next);
    deps.update({ agentAccess: next });
    showScopeNote();
    lookForRefusals();
  });
  // Answers that stand again when the setting is widened (#382): said right under it, with a way to
  // forget them, rather than asking again folder by folder. An answer for the folders (`*`) is held
  // to the level as any agent's is, and so is an agent that was asked for itself, if it is one that
  // is held to it.
  const again = el('div', 'rl-pref-note');
  again.setAttribute('role', 'status');
  const showAgain = (next: AgentAccess) => {
    const standing = () =>
      readableAgain(
        deps.settings().consent,
        scopeBase,
        next,
        (agent) => agent === ALL_AGENTS || names.has(agent),
      );
    const keys = standing();
    again.replaceChildren();
    if (keys.length === 0) return;
    const forget = button('Forget them');
    forget.addEventListener('click', () => {
      deps.update({ consent: forgetting(deps.settings().consent, standing()) });
      again.replaceChildren();
      drawRemembered();
    });
    again.append(el('span', undefined, `${readableAgainText(keys.length)} `), forget);
  };
  const scopeExtras = el('div');
  scopeExtras.append(scopeNote, again, holdingBack);
  container.append(row('Agents may read', scope, scopeExtras));

  // Web access (#529): one switch for every agent, off by default. Off, an agent that wants the web
  // asks, and Allow Always turns this on.
  const web = el('input');
  web.type = 'checkbox';
  web.setAttribute('aria-label', 'Let agents use the web');
  web.checked = deps.settings().webAccess === true;
  web.addEventListener('change', () => deps.update({ webAccess: web.checked }));
  const webLabel = el('label', 'rl-pref-choice');
  webLabel.append(web, ' Let agents use the web');
  container.append(
    row(
      'Web access',
      webLabel,
      el(
        'div',
        'rl-pref-note',
        'Lets Claude Code and Codex look things up and check sources. Off, they ask first: Allow Once, or Allow Always, which turns this on. An agent you added can’t use the web.',
      ),
    ),
  );

  // The remembered answers: a row only while there are any.
  let remembered: HTMLElement | null = null;
  const drawRemembered = () => {
    const entries = Object.entries(deps.settings().consent);
    const next = entries.length ? row('Remembered answers', list(entries)) : null;
    if (remembered && next) remembered.replaceWith(next);
    else if (remembered) remembered.remove();
    else if (next) logs.before(next);
    remembered = next;
    // An answer changed or forgotten here is no longer one that stands again: what the setting says
    // it brought back is counted again, while it says so.
    if (again.firstChild) showAgain(chosenAccess());
  };
  const list = (entries: [string, AgentsPaneSettings['consent'][string]][]): HTMLElement => {
    const items = el('div', 'rl-pref-list');
    for (const [key, answer] of entries) {
      const split = key.indexOf('|');
      const agent = split < 0 ? key : key.slice(0, split);
      const folder = split < 0 ? '' : key.slice(split + 1);
      const item = el('div', 'rl-pref-item');
      item.dataset['key'] = key;
      const what = el('div', 'rl-pref-item-text');
      // An OpenClaw agent has no toolbox: allowing it in a folder is allowing it to be sent the
      // document and the thread, not to read. Another agent that isn't Claude or Codex (Gemini
      // and the others) reads as the others do.
      const sent = openclawIds.has(agent) && answer === 'folder';
      what.append(
        el('span', undefined, `${shownName(agent)} · ${sent ? ANSWER_SENT : ANSWERS[answer]}`),
        el('span', 'rl-pref-note', folder),
      );
      // What was answered for a folder serves every agent held to one: it can be changed here
      // (#1594), as well as forgotten. An agent that answered for itself has nothing to change.
      const change =
        agent === ALL_AGENTS && answer !== 'no' ? [answerChoice(key, folder, answer)] : [];
      const forget = el('button', 'rl-pref-button', 'Forget');
      forget.type = 'button';
      forget.setAttribute('aria-label', `Forget ${shownName(agent)} for ${folder}`);
      forget.addEventListener('click', () => {
        const rest = { ...deps.settings().consent };
        delete rest[key];
        deps.update({ consent: rest });
        drawRemembered();
      });
      item.append(what, ...change, forget);
      items.append(item);
    }
    return items;
  };

  /** The choice of what one folder's answer lets agents read, which changes the answer. */
  const answerChoice = (
    key: string,
    folder: string,
    answer: 'document' | 'folder' | 'everything',
  ): HTMLSelectElement => {
    const choice = el('select');
    choice.setAttribute('aria-label', `What agents may read in ${folder}`);
    for (const value of ['document', 'folder', 'everything'] as const) {
      const option = el('option', undefined, ANSWERS[value]);
      option.value = value;
      choice.append(option);
    }
    choice.value = answer;
    choice.addEventListener('change', () => {
      const next = choice.value;
      if (next !== 'document' && next !== 'folder' && next !== 'everything') return;
      deps.update({ consent: { ...deps.settings().consent, [key]: next } });
      drawRemembered();
    });
    return choice;
  };

  const logsButton = el('button', 'rl-pref-button', 'Show Agent Logs');
  logsButton.type = 'button';
  const problem = el('div', 'rl-pref-note');
  logsButton.addEventListener('click', () => {
    problem.textContent = '';
    deps.openLogs().catch(() => {
      if (alive) problem.textContent = 'Couldn’t open the logs.';
    });
  });
  const logs = row('Agent logs', logsButton, problem);
  container.append(logs);
  drawRemembered();

  return () => {
    alive = false;
    window.removeEventListener('focus', comeBack);
  };
}

/** What the row's first line says of an agent. */
function statusOf(state: AgentState): string {
  if (!state.found) return state.unchecked === true ? 'Couldn’t check' : 'Not installed';
  if (state.signedIn) return 'Signed in';
  if (state.reason === 'signed-out') return 'Signed out';
  // Sign-in is reported once the program has been asked, and only as it said.
  if (state.account === undefined) return 'Needs an update';
  return `Needs an update · ${state.account === 'signed-in' ? 'signed in' : 'signed out'}`;
}

/** What a row says while an update or a sign-in runs. */
const DOING = { update: 'Updating…', 'sign-in': 'Signing in…' } as const;

/** One agent's row, and how the pane drives it. */
interface AgentRow {
  row: HTMLElement;
  /**
   * Asks the program again, `fresh` when the host keeps an answer. `updated` is an update that
   * just ended well, and `viaFocus` a look made because the window came back to the front.
   */
  check(fresh: boolean, options?: { updated?: SetupResult; viaFocus?: boolean }): void;
  /** Draws the row for the first time: looks, or follows what is under way already. */
  start(): void;
  /** Whether an update or a sign-in is under way in this row. */
  busy(): boolean;
}

/**
 * One agent's row: its state, the version and the path of the program found (so that a stale
 * second copy earlier on the PATH shows), and the next step as a button. The host runs the update
 * and the sign-in, each its own fixed command; the pane only asks, can stop them, and looks again
 * when one ends.
 */
function agentRow(
  agent: PaneAgent,
  deps: AgentsPaneDeps,
  alive: () => boolean,
  waiting: Set<string>,
  taken: () => Promise<Record<string, string>>,
  looked: (found: boolean) => void,
  renamed: () => void,
): AgentRow {
  const status = el('div', 'rl-pref-status', 'Checking…');
  status.setAttribute('role', 'status');
  const where = el('div', 'rl-pref-note');
  const help = el('div', 'rl-pref-note');
  const install = el('div', 'rl-pref-inline rl-pref-actions');
  const actions = el('div', 'rl-pref-inline rl-pref-actions');
  const said = el('div', 'rl-pref-note rl-pref-failure');
  said.setAttribute('role', 'status');
  // The Redlines skill, which teaches the agent what a Redlines file is: its state, the button
  // that installs it, and what installing said.
  const skillUi = skillControls({
    agent,
    alive,
    showGeneral: () => deps.showGeneral?.(),
    canGeneral: deps.showGeneral !== undefined,
    fallbackFocus: () => actions.querySelector('button'),
  });
  const rest = el('div');
  rest.append(
    where,
    help,
    install,
    actions,
    said,
    handleField(agent.id, {
      handles: () => deps.settings().agentHandles,
      save: (agentHandles) => {
        deps.update({ agentHandles });
        renamed();
      },
      taken,
      alive,
    }),
    ...(agent.models?.length
      ? [
          modelField(agent.name, {
            models: agent.models,
            chosen: () => deps.settings().agentModels?.[agent.id],
            save: (model) => {
              const rest = { ...deps.settings().agentModels };
              if (model === undefined) delete rest[agent.id];
              else rest[agent.id] = model;
              deps.update({ agentModels: rest });
            },
          }),
        ]
      : []),
    ...skillUi.nodes,
  );
  const root = row(agent.name, status, rest);

  /** The latest question asked, so that an older answer never draws over a newer one. */
  let asked = 0;
  /** An update or a sign-in is under way: nothing else is started meanwhile. */
  let activity: 'update' | 'sign-in' | null = null;
  let last: AgentState | null = null;
  /** A version newer than the one installed, when the host found one (#527). */
  let newer: string | undefined;

  /** A button of the row, which waits while the row says something is happening (`busy`). */
  const make = (text: string, label: string, run: () => void, busy: boolean) => {
    const made = button(text, label);
    made.disabled = busy;
    made.addEventListener('click', () => run());
    return made;
  };

  const draw = (state: AgentState | null, shown?: string) => {
    last = state;
    status.textContent = shown ?? (state === null ? 'Couldn’t check' : statusOf(state));
    where.textContent = state?.found
      ? [state.version, state.path].filter((part) => part !== undefined).join(' · ')
      : '';
    const tooOld = state?.found === true && !state.signedIn && state.reason === 'too-old';
    const signedOut = state?.found === true && !state.signedIn && state.reason === 'signed-out';
    // A newer version is kept through a look, so that the button doesn't come and go.
    const behind = newer !== undefined && (state === null || state.found);
    const canUpdate = (tooOld || behind) && agent.update !== undefined;
    const canSignIn = signedOut && agent.signIn !== undefined;
    // The button says what to do, so help that told the person what to type is left out.
    help.textContent = canSignIn ? '' : (state?.help ?? '');
    // Update is offered for a program that is behind, and says which version is out.
    if (behind && !tooOld && !canSignIn && shown === undefined) {
      help.textContent = `Version ${newer} is available.`;
    }
    if (activity === 'sign-in') help.textContent = 'Finish in your browser.';
    const command = state !== null && !state.found ? state.install : undefined;
    // While the row says something is happening, its buttons wait.
    const busy = shown !== undefined;
    install.replaceChildren();
    if (command !== undefined) {
      const code = el('code', 'rl-pref-code', command);
      install.append(code);
      if (deps.copy) {
        const label = `Copy the command that installs ${agent.name}`;
        install.append(make('Copy', label, () => copy(command), busy));
      }
    }
    actions.replaceChildren();
    if (canUpdate) {
      actions.append(make('Update', `Update ${agent.name}`, () => updateIt(), busy));
    }
    if (canSignIn) {
      actions.append(make('Sign In', `Sign in to ${agent.name}`, () => signInIt(), busy));
    }
    actions.append(make('Check Again', `Check ${agent.name} again`, () => check(true), busy));
    // What is under way can be stopped, which a login the person walked away from needs.
    if (activity !== null && agent.stop) {
      const what = activity === 'update' ? 'update' : 'sign-in';
      actions.append(make('Cancel', `Cancel the ${what} of ${agent.name}`, () => stopIt(), false));
    }
  };

  const check: AgentRow['check'] = (fresh, options) => {
    // An update or a sign-in is what the row is about; it looks again by itself when it ends.
    if (activity !== null) return;
    const mine = ++asked;
    draw(null, 'Checking…');
    void Promise.resolve()
      .then(() => (fresh ? agent.detect(true) : agent.detect()))
      .then(
        (state): AgentState | null => state ?? null,
        (): null => null,
      )
      .then((state) => {
        if (!alive() || mine !== asked || activity !== null) return;
        draw(state);
        lookForNewer(state, mine, fresh);
        looked(state?.found === true && state.signedIn);
        skillUi.look(state?.found === true);
        const ready = state?.found === true && state.signedIn;
        if (ready) {
          waiting.delete(agent.id);
          // What failed before is no longer so.
          said.textContent = '';
        } else if (options?.viaFocus) {
          waiting.delete(agent.id);
        }
        // An update that ran and left the program as old as it was says what it said, as there
        // is nothing else to tell why: a package manager's list may lag the version needed.
        if (options?.updated && state?.found && !state.signedIn && state.reason === 'too-old') {
          const was = state.version === undefined ? agent.name : `${agent.name} ${state.version}`;
          const words = options.updated.message;
          said.textContent = `The update ran, but ${was} is still too old.${words ? ` It said: ${words}` : ''}`;
        }
      });
  };

  /**
   * Asks for the newest version, once the program is found and says its version: Update shows only
   * when it is newer. A look that fails (offline) leaves things as they are, with no word of it.
   */
  const lookForNewer = (state: AgentState | null, mine: number, fresh: boolean) => {
    if (!agent.latest || state?.found !== true || state.version === undefined) {
      newer = undefined;
      return;
    }
    const installed = state.version;
    let asking: Promise<string>;
    try {
      asking = agent.latest(fresh);
    } catch {
      newer = undefined;
      return;
    }
    const settle = (version: string | undefined) => {
      if (!alive() || mine !== asked || activity !== null) return;
      newer = version !== undefined && isNewer(version, installed) ? version : undefined;
      draw(last);
    };
    asking.then(settle, () => settle(undefined));
  };

  const copy = (text: string) => {
    void deps.copy?.(text).then(
      () => {
        if (!alive()) return;
        const made = [...install.querySelectorAll('button')].find((b) => b.textContent === 'Copy');
        if (made) made.textContent = 'Copied';
      },
      () => {
        if (alive()) said.textContent = 'Couldn’t copy the command.';
      },
    );
  };

  /**
   * Follows an update or a sign-in, as the host runs it, to its end: says how it ended, and looks
   * again. A login that failed at once wants a terminal, and gets one; an update that failed at
   * once doesn't. One the person stopped says nothing.
   */
  const follow = async (doing: 'update' | 'sign-in', started: Promise<SetupResult>) => {
    activity = doing;
    said.textContent = '';
    draw(last, DOING[doing]);
    let note = '';
    let finished: SetupResult | undefined;
    try {
      finished = await started;
      if (finished.stopped === true) {
        note = '';
      } else if (!finished.ok) {
        note =
          doing === 'sign-in' && finished.needsTerminal && agent.signInInTerminal
            ? await openTerminal()
            : `${doing === 'update' ? 'The update didn’t finish' : 'Sign-in didn’t finish'}: ${finished.message}`;
      }
    } catch (error) {
      note = reasonOf(error);
    }
    if (!alive()) return;
    activity = null;
    said.textContent = note;
    check(true, finished?.ok === true && doing === 'update' ? { updated: finished } : undefined);
  };

  /** A login that wants a terminal gets one, with its command, and the pane waits for the person. */
  const openTerminal = async (): Promise<string> => {
    await agent.signInInTerminal?.();
    waiting.add(agent.id);
    return 'Sign-in needs a terminal, so Redlines opened one. Finish there, then come back here.';
  };

  const begin = (doing: 'update' | 'sign-in', running: () => Promise<SetupResult>) => {
    if (activity !== null) return;
    // Asked of the host from here, so that it is the host's, and so is still going if the pane is
    // drawn again before it ends.
    let started: Promise<SetupResult>;
    try {
      started = running();
    } catch (error) {
      started = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    void follow(doing, started);
  };
  const updateIt = () => begin('update', () => agent.update!());
  const signInIt = () => begin('sign-in', () => agent.signIn!());
  const stopIt = () => {
    const stopped = (error?: unknown) => {
      if (error !== undefined && alive()) said.textContent = 'Couldn’t stop it.';
    };
    try {
      void Promise.resolve(agent.stop?.()).catch((error: unknown) => stopped(error ?? 'no'));
    } catch (error) {
      stopped(error ?? 'no');
    }
  };

  return {
    row: root,
    check,
    busy: () => activity !== null,
    start() {
      const going = agent.running?.();
      if (going) void follow(going.doing, going.ended);
      else check(false);
    },
  };
}

/**
 * The other agents: one item each, with its command and Remove, then Add Agent…, which opens a
 * name and a command. The host asks the person before anything changes, so a change shows only
 * once it is made; a refusal is one line.
 */
function otherAgents(others: NonNullable<AgentsPaneDeps['others']>, alive: () => boolean) {
  const control = el('div', 'rl-pref-list');
  const items = el('div', 'rl-pref-list');
  const adding = el('div');
  const problem = el('div', 'rl-pref-note rl-pref-failure');
  problem.setAttribute('role', 'status');
  const note = el(
    'div',
    'rl-pref-note',
    'Any agent that speaks the Agent Client Protocol, from the command that starts it. Redlines ' +
      'lets it use Redlines’ tools and read the folder, and says no to anything else it asks. An ' +
      'agent may also act on its own, outside what it asks Redlines, as its own settings allow, ' +
      'and follow settings it finds in the folders it works in, as its own rules allow. Stop ends ' +
      'the agent and what it started; a command the agent detaches on its own may outlive it.',
  );

  const show = (list: OtherAgent[]) => {
    if (!alive()) return;
    items.replaceChildren(
      ...list.map((agent) => {
        const item = el('div', 'rl-pref-item');
        item.dataset['agent'] = agent.id;
        const what = el('div', 'rl-pref-item-text');
        what.append(el('span', undefined, agent.name), el('span', 'rl-pref-note', agent.command));
        const remove = button('Remove', `Remove ${agent.name}`);
        remove.addEventListener('click', () => void change(() => others.remove(agent.id)));
        item.append(what, remove);
        return item;
      }),
    );
  };

  /** Makes a change through the host, which asks the person, and shows the list it then has. */
  const change = (making: () => Promise<OtherAgent[]>): Promise<boolean> => {
    problem.textContent = '';
    return making().then(
      (list) => {
        show(list);
        return true;
      },
      (error: unknown) => {
        if (alive()) problem.textContent = reasonOf(error);
        return false;
      },
    );
  };

  const closed = () => {
    const open = button('Add Agent…');
    open.addEventListener('click', () => adding.replaceChildren(...form()));
    return [open];
  };

  const form = () => {
    const name = textField('Name', 'Name, such as Gemini');
    const command = textField('Command', 'Command, such as gemini --experimental-acp');
    const add = button('Add');
    const cancel = button('Cancel');
    const ready = () => {
      add.disabled = !name.value.trim() || !command.value.trim();
    };
    ready();
    name.addEventListener('input', ready);
    command.addEventListener('input', ready);
    add.addEventListener('click', () => {
      add.disabled = true;
      void change(() => others.add(name.value.trim(), command.value.trim())).then((done) => {
        if (!alive()) return;
        if (done) adding.replaceChildren(...closed());
        else ready();
      });
    });
    cancel.addEventListener('click', () => {
      problem.textContent = '';
      adding.replaceChildren(...closed());
    });
    const fields = el('div', 'rl-pref-pair');
    fields.append(name, command);
    const buttons = el('div', 'rl-pref-inline');
    buttons.append(add, cancel);
    queueMicrotask(() => name.focus());
    return [fields, buttons];
  };

  adding.append(...closed());
  control.append(items, adding, problem, note);
  void others.list().then(show, (error: unknown) => {
    if (alive()) problem.textContent = `Couldn’t list the other agents: ${reasonOf(error)}`;
  });
  return row('Other agents', control);
}
