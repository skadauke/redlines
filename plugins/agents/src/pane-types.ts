// What the Agents pane takes from the app and what it knows of an agent (#1382): the types of
// `renderAgentsPane`'s deps, which the pane, the agents' cards and the list share.

import type { AgentAccess, AgentModel, AgentState } from '@redlines/plugin-api';
import type { OpenClawDeps } from './openclaw-pane.ts';
import type { PaneSkill } from './skill-controls.ts';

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
  /**
   * Whether the app keeps the agents' programs and the Redlines skill up to date itself (#1558): one
   * switch for every agent.
   */
  keepAgentsUpdated?: boolean;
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
  /** What it printed is in the agent logs, which Show Log opens (#1889). */
  log?: true;
  /**
   * The program's own last line, where `message` says what failed in plain words (#1889): shown
   * small under it, for a bug report.
   */
  detail?: string;
}

/** An update or a sign-in under way, which the pane shows and follows to its end. */
export interface SetupUnderWay {
  doing: 'update' | 'sign-in';
  ended: Promise<SetupResult>;
}

/** An agent of the pane, and what the host can do about it. */
export interface PaneAgent {
  id: string;
  /** What the agent is called: Claude (#1870). */
  name: string;
  /**
   * The program it runs, where that isn't called as the agent is: Claude Code. What is about the
   * program says it: Advanced's programs and install commands, Copy, and Update. Without it, the
   * agent's name.
   */
  program?: string;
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
  /**
   * What the palette asked of the pane when it opened it, once: to open Add Agent…, or to look at
   * every agent again; or what a failed run's button asked, to open one agent's sheet (#1878), and
   * for Sign In…, to start its sign-in there (`signIn`). Without it, the pane is as it opens.
   */
  takeAction?(): 'add' | 'check' | { agent: string; signIn?: true } | null;
}
