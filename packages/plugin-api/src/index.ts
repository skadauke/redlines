// Provisional: a first sketch of the plugin API. It will change while the first-party plugins are
// written against it, and opens to other plugins once it has carried them without changes. See
// docs/design.md §4.1.

/**
 * Something a plugin needs beyond its own code. The user can see what a plugin needs, and a
 * plugin gets only what its manifest lists.
 *
 * - `document:read`: read the open document, marks and comments included.
 * - `document:edit`: change the open document.
 * - `document:data`: keep a little private data for the open document, on this machine
 *   (`Host.documentData`).
 * - `files`: read and write other files, through the host.
 * - `network`: make network requests.
 * - `clipboard`: read and write the clipboard.
 * - `print`: print, and export to PDF.
 * - `agents`: work with AI agents.
 * - `identity`: know who the user is.
 */
export type Capability =
  | 'document:read'
  | 'document:edit'
  | 'document:data'
  | 'files'
  | 'network'
  | 'clipboard'
  | 'print'
  | 'agents'
  | 'identity';

/** Describes a plugin: what it is, what it needs and what it adds. */
export interface PluginManifest {
  /** A stable, unique id, such as `redlines.tables`. */
  id: string;
  /** The name shown in settings. */
  name: string;
  /** A semver version. */
  version: string;
  /** The capabilities the plugin asks for. */
  needs?: Capability[];
  /** What the plugin adds to the app. */
  contributes?: {
    commands?: CommandContribution[];
    settings?: SettingContribution[];
    views?: ViewContribution[];
  };
}

/** A plugin: its manifest, and the code that puts it into the app. */
export interface Plugin {
  manifest: PluginManifest;
  /** Starts the plugin. Returns a function that takes it out again. */
  activate(context: PluginContext): () => void;
}

/** What a plugin is given when it starts. */
export interface PluginContext {
  /** `@redlines/editor`'s `Editor`; typed loosely because this package has no dependencies. */
  editor: unknown;
  host: Host;
  /** Who is using the app. */
  author: { handle: string; name: string };
  /** Shows a short message that does not interrupt. */
  notice(message: string): void;
  /**
   * Says why a command did nothing, as `notice` does, to a host that keeps its refusals: the desktop
   * app's dev log saves the text around each one (#1561). A host with none leaves it out, and a
   * plugin then says it with `notice`.
   */
  refuse?(message: string): void;
  /**
   * Shows a card that goes by itself and may offer one action, such as Undo. A host with none leaves
   * it out, and a plugin then does without.
   */
  toast?(toast: { text: string; action?: { label: string; run: () => void } }): void;
}

/** A command, for menus, the command palette and keyboard shortcuts. */
export interface CommandContribution {
  /** Unique within the plugin, such as `insert-table`. */
  id: string;
  /** The label in menus and the palette. */
  title: string;
  /** A default shortcut in CodeMirror's notation, such as `Mod-Alt-t`. */
  shortcut?: string;
}

/** A setting on the plugin's settings page. */
export interface SettingContribution {
  /** The page of the settings window it appears on. */
  pane: 'general' | 'appearance' | 'editor' | 'agents';
  id: string;
  title: string;
  description?: string;
  /** The value until the user changes it. Its type is the setting's type. */
  default: boolean | number | string;
}

/** A view the plugin adds around the document. */
export interface ViewContribution {
  id: string;
  title: string;
  location: 'sidebar' | 'panel' | 'status-bar';
}

/**
 * What the app around the editor provides: the desktop app, the React component inside a host
 * such as Syrus, or the VS Code extension. Every capability is optional, so a plugin checks for
 * the ones it uses and degrades without them.
 */
export interface Host {
  files?: HostFiles;
  clipboard?: HostClipboard;
  print?: HostPrint;
  agents?: HostAgents;
  identity?: HostIdentity;
  processes?: HostProcesses;
  relay?: HostRelay;
  /** The plugin's own, given only to a plugin whose manifest asks for `document:data`. */
  documentData?: HostDocumentData;
}

/**
 * A little private data that a plugin keeps for the document in the editor, on this machine, such
 * as a comment being written: never written into the document, and never sent anywhere by the host.
 *
 * - **The plugin's own.** The host gives each plugin that asks for `document:data` a store of its
 *   own, which no other plugin reads or writes. It keeps it by the plugin's id, which it gives
 *   one plugin only: a second plugin with that id gets none.
 * - **Bound to the document.** The host names the document by its real path, with every link in it
 *   followed, so that its data is found again when it opens in any window. It moves every plugin's
 *   data with the document when the document is renamed or saved under another name. A document
 *   with no file has none until it is saved.
 * - **Bounded.** The host keeps a bounded amount, dropping first what belongs to documents not
 *   opened for longest, so a plugin keeps here only what it can lose.
 * - **At once.** It answers at once, from the page's storage or memory; a plugin that writes as the
 *   person types should still gather its writes, for a write takes the page's time.
 *
 * Values are plain data, as JSON holds it.
 */
export interface HostDocumentData {
  /**
   * What the plugin keeps under `key` for the document, or undefined: also while the document has
   * no file, and before the host has found it (`onReady`).
   */
  get(key: string): unknown;
  /** Keeps `value` under `key` for the document, or forgets what is kept there, for undefined. */
  set(key: string, value: unknown): void;
  /**
   * Calls `listener` when the document's data can be read and kept: `opened` when a document opens
   * in the editor and the host has found its file, and `saved` when a document that had no file is
   * saved, which has nothing kept yet. Until then, nothing is read or kept. A document renamed or
   * saved under another name takes its data along and calls nothing. Returns a function that stops
   * it.
   */
  onReady(listener: (why: 'opened' | 'saved') => void): () => void;
}

/** Files next to the document, such as images and the other files in its folder. */
export interface HostFiles {
  /** Reads a file as UTF-8 text. */
  read(path: string): Promise<string>;
  /** Writes UTF-8 text to a file, replacing it. */
  write(path: string, text: string): Promise<void>;
  /** The entries of a folder. */
  list(folder: string): Promise<FileEntry[]>;
  /** Whether a file or folder exists. */
  exists(path: string): Promise<boolean>;
  /** The folder an agent may work in for a document. */
  projectRoot(documentPath: string): Promise<ProjectRoot>;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface ProjectRoot {
  folder: string;
  isRepo: boolean;
  /** The home folder or the disk's root: an agent gets only the document. */
  tooBroad: boolean;
}

/** The system clipboard, with every format on it. */
export interface HostClipboard {
  /** The clipboard's contents by media type, such as `text/plain` and `text/html`. */
  read(): Promise<Record<string, string>>;
  /** Replaces the clipboard's contents with these formats, keyed by media type. */
  write(formats: Record<string, string>): Promise<void>;
}

/** Printing and PDF export. */
export interface HostPrint {
  /** Opens the print dialog for an HTML document. */
  print(html: string): Promise<void>;
  /** Renders an HTML document to PDF bytes. */
  pdf(html: string): Promise<Uint8Array>;
}

/**
 * What the host found out about an agent's program on this machine. A program that is found but
 * can't run says why: it isn't signed in, or it is older than the provider was tested with. A found
 * program says where it is (`path`), so that a stale second copy earlier on the PATH shows.
 */
export type AgentState =
  | {
      found: false;
      help: string;
      /** The command that installs it, to show and copy; never run by Redlines. */
      install?: string;
      /** It couldn't be checked, which isn't the same as not being there. */
      unchecked?: true;
    }
  | { found: true; signedIn: true; version?: string; path?: string; help?: string }
  | {
      found: true;
      signedIn: false;
      reason: 'signed-out' | 'too-old';
      version?: string;
      path?: string;
      help?: string;
      /**
       * For `too-old`: what the program said when asked whether it is signed in. Absent when it
       * didn't say, as an older program that doesn't know the question wouldn't.
       */
      account?: 'signed-in' | 'signed-out';
    };

/** How much of the machine an agent is told about: the document, its folder, or anything. */
export type AgentScope = 'document' | 'folder' | 'everything';

/**
 * What the person lets agents read, Preferences › Agents › Agents may read (#1594). `ask` asks the
 * first time an agent works in a folder, once for every agent. The others hold without asking: the
 * document alone; `folder`, the folder the document is in; `project`, the git repository it is in
 * (its folder where it is in none); `everything`, the home folder besides.
 */
export type AgentAccess = 'ask' | 'document' | 'folder' | 'project' | 'everything';

/** One request to an agent. */
export interface AgentRequest {
  /** The person's words. */
  prompt: string;
  /** `agentPrompt()` from packages/agent-tools. */
  systemPrompt: string;
  thread: string;
  documentPath?: string;
  folder?: string;
  scope: AgentScope;
  /**
   * At `scope: 'everything'`, the home folder, which the host names, and with it the folders of
   * it the agent may read besides `folder`: the visible folders of the home folder, never a hidden
   * one and never `~/Library` but its cloud folders, each by its name and by where a link leads.
   * The provider holds the agent's reads to them, each in the way the agent can be held, so that
   * nothing else is readable.
   */
  homeFolder?: string;
  homeRoots?: readonly string[];
  /**
   * The links among `homeRoots` and the folder each really is (`~/Documents`, a link into Dropbox,
   * is Dropbox). A refused read is named by the folder macOS asked about, which is the real one.
   * Only a name: nothing is granted by it.
   */
  homeLinks?: readonly { from: string; to: string }[];
  author: { handle: string; name: string; for: string };
  /**
   * The model to run, one of the ids the provider lists (`AgentProvider.models`); without it, or
   * with an id the provider doesn't list, the agent's own default runs (#530).
   */
  model?: string;
  /**
   * Whether the agent may use the web, for this run (#529): the host sets it from Preferences'
   * switch, or from an Allow Once. Off, a provider that can lets the agent reach for the web and
   * says so with `web` (`allowed: false`) instead of letting it through.
   */
  web?: boolean;
}

/** A model an agent can run, as Preferences and Ask's picker list it. */
export interface AgentModel {
  /** What the program is told (`--model <id>`). */
  id: string;
  /** What the person reads (`Opus`). */
  name: string;
}

/**
 * A read an agent couldn't make inside what it may read, with the cause as far as the host can
 * tell, for a message that says which file, why, and what to do (design §8.6, Scope).
 */
export interface BlockedRead {
  /** The file or folder, as the agent named it. */
  path: string;
  /**
   * `privacy`: macOS isn't letting Redlines read the folder (Documents, Desktop, Downloads, iCloud
   * Drive, cloud folders, removable and network volumes). `permission`: the file's own permissions
   * refuse it. `settings`: the agent's own settings, or an organization's, refuse it. `cloud`: a
   * file in a cloud folder that failed as a file that isn't downloaded to the Mac does (it timed
   * out, or the system gave up on it, #383). `other`: none of those, and `words` is the agent's own.
   */
  cause: 'privacy' | 'permission' | 'settings' | 'cloud' | 'other';
  /**
   * For `privacy`: the folder macOS protects, such as `Documents` or `iCloud Drive`. For `cloud`:
   * the cloud folder, as `~/Library/CloudStorage` names it (`Dropbox`, `GoogleDrive-…`) or
   * `iCloud Drive`.
   */
  place?: string;
  /** For `other`: what the agent said, on one line. */
  words?: string;
}

/** What happens during a run. */
export type AgentEvent =
  /** The program started, and its log is at `logPath`, for a failure to point to. */
  | { type: 'started'; logPath: string }
  /**
   * From the event stream; the status tool goes straight to the thread. `blocked` is set when the
   * status tells of a read inside what the agent may read that it couldn't make.
   */
  | { type: 'status'; text: string; blocked?: BlockedRead }
  /** `finalText` is the last message, for an agent that never called reply. */
  | { type: 'done'; finalText?: string; web?: true }
  /**
   * The agent used the web (`allowed: true`), or reached for it with the switch off (`allowed:
   * false`), which the host answers by asking the person (#529). `text` is the status line.
   */
  | { type: 'web'; allowed: boolean; text: string }
  /**
   * The run failed or couldn't start: `message` says what happened in a sentence, and `cause` which
   * of the failures Redlines knows it is, where it is one.
   */
  | { type: 'error'; message: string; cause?: AgentFailure };

/**
 * Why a run failed or couldn't start, where that is known (#1878). The failure's line offers one
 * thing to do next, which follows from the cause (`failureOffer` in `@redlines/agents`): a run with
 * no cause can only be tried again.
 *
 * - `not-installed`: the agent's program isn't on this Mac.
 * - `too-old`: it is older than the provider was tested with.
 * - `signed-out`: it isn't signed in, or its sign-in ran out during the run.
 * - `no-agent`: there is no agent to ask: none is set up, or the one named is gone.
 * - `model`: the model chosen isn't offered to this account or by this program.
 * - `unsupported`: the agent can't work with this Redlines (a protocol neither side shares).
 * - `unreachable`: an agent on another computer, or its Gateway, couldn't be reached.
 * - `refused`: it was reached, and refused what Redlines connects with (a token, a pairing):
 *   its connection, in Preferences, puts that right.
 * - `network`: the agent's program couldn't reach its service.
 * - `limit`: a usage or rate limit was reached.
 * - `busy`: the agent's service is overloaded or had an error of its own.
 * - `timed-out`: it took too long.
 * - `stopped`: the person stopped it.
 * - `changed`: the document changed under the run, or wasn't saved, so nothing could be written.
 * - `tools`: Redlines' tools didn't start for the agent.
 */
export type AgentFailure =
  | 'not-installed'
  | 'too-old'
  | 'signed-out'
  | 'no-agent'
  | 'model'
  | 'unsupported'
  | 'unreachable'
  | 'refused'
  | 'network'
  | 'limit'
  | 'busy'
  | 'timed-out'
  | 'stopped'
  | 'changed'
  | 'tools';

/** How an agent's program reaches Redlines' tools: a command that speaks MCP. */
export interface McpEndpoint {
  command: string;
  args: string[];
}

/** One agent, such as Claude or Codex: how to find it and how to run it. */
export interface AgentProvider {
  /** `claude`, `codex`. */
  id: string;
  /** `Claude`, shown in the thread. */
  name: string;
  /** Whether reads can be held to the folder. */
  readLimit: 'folder' | 'machine';
  /**
   * `false` for an agent that can't use the toolbox, such as an OpenClaw agent through its
   * Gateway, whose bridge takes no MCP server of the client's, and which may run on another machine:
   * it is given the thread and the document in its prompt, and its last message is the reply. It
   * changes nothing in the document. Without it, the agent has the toolbox.
   */
  toolbox?: false;
  /**
   * `true` for a `toolbox: false` agent whose tools reach it anyway: an OpenClaw agent through its
   * Gateway, which calls Redlines' tools as a node. The host opens the run's relay and hands the
   * agent no program to start; the tools work for as long as the run is live, and the agent is
   * told so in its prompt.
   */
  nodeTools?: true;
  /** The models the agent can be told to run, none for an agent that chooses its own (#530). */
  models?: readonly AgentModel[];
  /**
   * `true` for an agent that can look at a picture the toolbox shows it (`view_image`, an MCP image
   * content block): the one that writes an image's alt text. Without it, Alt Text does not ask it.
   */
  seesImages?: true;
  detect(): Promise<AgentState>;
  run(request: AgentRequest, tools: McpEndpoint, signal: AbortSignal): AsyncIterable<AgentEvent>;
}

/** An agent as the host lists it. */
export interface AgentInfo {
  id: string;
  /** What the agent is shown as: its handle, capitalized (`Ada`). */
  name: string;
  /** What is written after an @ to name it (`ada`). Default: the id. */
  handle?: string;
  readLimit: 'folder' | 'machine';
  /** `false` for an agent that answers in text and has no toolbox (`AgentProvider.toolbox`). */
  toolbox?: false;
  /** `true` when its tools reach it through a node (`AgentProvider.nodeTools`). */
  nodeTools?: true;
  /** The models it can run (`AgentProvider.models`); absent when it chooses its own (#530). */
  models?: readonly AgentModel[];
  /** `true` when the agent can look at a picture (`AgentProvider.seesImages`). */
  seesImages?: true;
  state: AgentState;
}

/** What an agent's MCP messages are answered by: a line in, a line out, or null for a notification. */
export type ToolLines = (line: string) => Promise<string | null>;

/** The AI agents the user has set up, such as Claude through Claude Code. */
export interface HostAgents {
  list(): Promise<AgentInfo[]>;
  /**
   * Why no agent can run here, in a sentence, where the host has none on this system (agents
   * aren't available on Windows yet, docs/platforms.md): said in place of "No agent is set up",
   * and `list` finds none.
   */
  unavailable?: string;
  /** For a host that keeps what `list` found for a while: forgets it, so the next looks again. */
  forget?(): void;
  /** Runs an agent and streams what happens until it is done. */
  run(
    agent: string,
    request: AgentRequest,
    tools: ToolLines,
    signal: AbortSignal,
  ): AsyncIterable<AgentEvent>;
}

/** A program to start. */
export interface ProcessSpec {
  /** A path that `which` returned. */
  program: string;
  args: string[];
  cwd?: string;
  /** Written as the first lines of the run's log. */
  log: { agent: string; thread: string; document?: string; version?: string };
}

/** A program that is running. */
export interface ProcessHandle {
  /** Its stdout, line by line. */
  lines: AsyncIterable<string>;
  /** Resolves when the process ends, with its code and the end of its stderr. */
  ended: Promise<{ code: number | null; stderr: string }>;
  /** SIGINT, then SIGTERM, then SIGKILL, to the whole process group. */
  stop(): void;
  /** Where its log is. */
  logPath: string;
}

/** An Agent Client Protocol agent the host keeps, to start by its id. */
export interface AcpSpec {
  /** The agent's id, such as `gemini`. The host knows its program and arguments; the page never does. */
  agent: string;
  /** An absolute folder to run in. */
  cwd: string;
  log: ProcessSpec['log'];
}

/** An Agent Client Protocol agent that is running: a program with a way in. */
export interface AcpHandle extends ProcessHandle {
  /** Sends one JSON-RPC message, which the host may refuse. */
  send(line: string): Promise<void>;
}

/** Programs on the user's machine. */
export interface HostProcesses {
  which(program: string): Promise<string | null>;
  exec(program: string, args: string[]): Promise<{ code: number | null; stdout: string }>;
  start(spec: ProcessSpec): Promise<ProcessHandle>;
  /** Starts an Agent Client Protocol agent the person added, where the host has any. */
  startAcp?(spec: AcpSpec): Promise<AcpHandle>;
}

/** A way for a program that was started to call back into Redlines. */
export interface HostRelay {
  open(answer: ToolLines): Promise<{
    endpoint: McpEndpoint;
    /** Whether the program ever connected. An agent whose toolbox can't start carries on without it. */
    connected(): boolean;
    /** Whether an MCP client ever said `initialize`. A run whose program ended without it failed. */
    initialized(): boolean;
    close(): void;
  }>;
}

/** Who is using the editor, for authorship of changes and comments. */
export interface HostIdentity {
  current(): Promise<{ handle: string; name: string; email?: string }>;
}

/**
 * Declares a plugin. It returns the plugin unchanged; plugins call it so that, once the plugin
 * interface settles, it can check their shape without changing how they are written.
 */
export function definePlugin<T>(plugin: T): T {
  return plugin;
}

export { READING_BASE_MS, readingMs, stayMs, WORD_MS, wordsIn } from './reading.ts';
