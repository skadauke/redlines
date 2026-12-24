// The Codex provider (design: Routes to the agents). It starts the person's own `codex exec`,
// hands it the toolbox over MCP and turns its JSON Lines into status lines. The flags and the
// events are in docs/superpowers/plans/2026-11-05-v0.2-spike-findings.md.

import type {
  AgentEvent,
  AgentFailure,
  AgentModel,
  AgentProvider,
  AgentRequest,
  HostProcesses,
  McpEndpoint,
  Plugin,
} from '@redlines/plugin-api';
import { definePlugin } from '@redlines/plugin-api';
import type { FolderOptions, RunReach } from '@redlines/agent-process';
import {
  TOOLBOX_STATUS,
  blockedRead,
  blockedStatus,
  clip,
  detectAgent,
  homeScope,
  isRecord,
  runAgent,
} from '@redlines/agent-process';

/** The oldest Codex tested. `--strict-config` makes an older one fail rather than ignore a key. */
const MIN_VERSION = '0.166.0';

export const SIGNED_OUT_HELP = 'Run `codex login`.';

/** How Codex's own page says to install it. Redlines shows it and never runs it. */
export const INSTALL_COMMAND = 'brew install --cask codex';

/**
 * The failures Codex's words say, in a few plain words, and which of the causes a failure's line
 * acts on each is (#1878): the line's button signs in, chooses a model or tries again, so the words
 * say only what happened.
 */
const FAILURES: readonly { form: RegExp; message: string; cause: AgentFailure }[] = [
  {
    form: /\b401\b|unauthorized|not logged in|bearer/i,
    message: "Codex isn't signed in.",
    cause: 'signed-out',
  },
  {
    form: /usage limit|rate.?limit|\b429\b/i,
    message: 'Codex has hit its usage limit.',
    cause: 'limit',
  },
  // The model chosen isn't one this account or this Codex has: before the network's words, which
  // are loose.
  {
    form: /model_not_found|model[^.\n]{0,80}(?:does not exist|not found|not supported|not available|n[o']t have access)/i,
    message: "Codex can't use the model that was chosen.",
    cause: 'model',
  },
  // A timeout is said as one, before the network's words: it may pass on its own (review of #1929).
  {
    form: /timed? ?out|ETIMEDOUT|deadline exceeded/i,
    message: 'Codex stopped: it took too long.',
    cause: 'timed-out',
  },
  {
    form: /network|dns|connection (?:refused|reset|closed|failed)|could not connect|failed to connect|error sending request|offline/i,
    message: "Codex can't reach the network.",
    cause: 'network',
  },
];

/**
 * What Codex hands the model by default that Redlines turns off: the person's ChatGPT connectors
 * (GitHub commits, deleting files...), plugins, image generation, goals and the browsers, and its
 * hooks, which are on by default and which `--ignore-user-config` doesn't turn off. The list is
 * tested by name, because Codex adds to its defaults without warning.
 */
const DISABLED_FEATURES = [
  'apps',
  'plugins',
  'image_generation',
  'goals',
  'skill_search',
  'tool_suggest',
  'computer_use',
  'browser_use',
  'in_app_browser',
  'hooks',
];

/**
 * What the profile leaves out of a folder it grants whole at the home folder scope: hidden files
 * and folders, and `.env` files, by name, wherever they are below it (a glob can only deny).
 * Tested against Codex 0.166.0 (`codex sandbox`) and held to the rule that lets only this line
 * through (`CODEX_LEFT_OUT` in apps/desktop/src-tauri/src/agents/allowed.rs).
 */
const LEFT_OUT =
  '{"."="read","**/.*"="deny","**/.*/**"="deny","**/.env"="deny","**/.env.*"="deny","**/*.env"="deny"}';

/** Whether `path` is `folder` or inside it, by name. */
function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/**
 * What the profile says of the home folder: the folder granted whole but for what is left out,
 * `~/Library` denied but for its cloud folders (the more specific grant wins), and each folder a
 * link in the home folder leads to outside it granted as the home folder is.
 */
function homeEntries(home: string, roots: readonly string[]): string[] {
  const cloud = ['Library/CloudStorage', 'Library/Mobile Documents']
    .map((folder) => `${home}/${folder}`)
    .filter((folder) => roots.includes(folder));
  return [
    `${JSON.stringify(home)}=${LEFT_OUT}`,
    `${JSON.stringify(`${home}/Library`)}="deny"`,
    ...cloud.map((folder) => `${JSON.stringify(folder)}="read"`),
    ...roots
      .filter((root) => !isUnder(root, home))
      .map((root) => `${JSON.stringify(root)}=${LEFT_OUT}`),
  ];
}

/** Where a run happens and which folders hold Codex's own program. */
interface CodexSetup {
  /** The folder to run in: the one Codex may read, or an empty one at This document. */
  folder: string;
  /** The folder Codex was found in, and the folder of its real path. */
  programFolders: string[];
}

/**
 * The models a run can be told to use (#530). `codex debug models` lists them (Codex 0.166.0); these are
 * the newest of each family, Sol, Astra, Terra and Luna (#1194), and a run with none uses Codex's
 * own default.
 */
const CODEX_MODELS: readonly AgentModel[] = [
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
];

/**
 * The whole command line, in one place, so that a correction is a one-line change, here and in the
 * rule that lets only this line through (apps/desktop/src-tauri/src/agents/allowed.rs).
 * `provider-lines.node.test.ts` in apps/desktop fails when the two differ.
 *
 * Reads are held to the folder by a permission profile, not by `--sandbox read-only`, which
 * reads anywhere. Never pass both. The folders of Codex's own program must be readable, or it
 * fails to load AGENTS.md ("execvp ... Operation not permitted"). The folder itself never goes in
 * the profile, as `":project_roots"={"."="read"}`, so its quotes and spaces can't break it. At
 * This document there is no `:project_roots` and the folder is empty.
 *
 * The prompt comes last, after `--`, so a comment that starts with `-` (a Markdown bullet) is not
 * taken for a flag.
 *
 * A repo's or the person's `AGENTS.md` still reaches the model (`-c project_doc_max_bytes=0`
 * should turn that off, but wasn't tried), and it is only words in the prompt.
 *
 * At This folder and my home folder the profile grants the home folder whole, but for hidden files
 * and folders and `.env` files by name, which a glob denies wherever they are, and denies
 * `~/Library` but for its cloud folders. A grant by folder instead would leave out a `~/Documents`
 * that is a link, which is common: a link is judged by the folder it leads to, and by its own
 * name. A folder a link leads to outside the home folder is granted by its real path.
 */
export function codexArgs(request: AgentRequest, tools: McpEndpoint, setup: CodexSetup): string[] {
  const readable = request.scope === 'document' ? [] : ['":project_roots"={"."="read"}'];
  const programs = setup.programFolders.map((folder) => `${JSON.stringify(folder)}="read"`);
  const wide = homeScope(request);
  const home = wide ? homeEntries(wide.home, wide.roots) : [];
  const filesystem = `{${['":minimal"="read"', ...readable, '":slash_tmp"="deny"', ...home, ...programs].join(',')}}`;
  return [
    'exec',
    '--json',
    '--strict-config',
    '-C',
    setup.folder,
    '--skip-git-repo-check',
    // Only a model the provider lists is passed on; anything else is left to Codex.
    ...(CODEX_MODELS.some(({ id }) => id === request.model) ? ['-m', request.model!] : []),
    '--ignore-user-config',
    '--ignore-rules',
    '-c',
    'approval_policy="never"',
    '-c',
    'default_permissions="redlines"',
    '-c',
    `permissions.redlines.filesystem=${filesystem}`,
    '-c',
    `mcp_servers.redlines.command=${JSON.stringify(tools.command)}`,
    '-c',
    `mcp_servers.redlines.args=${JSON.stringify(tools.args)}`,
    // Without this every toolbox call fails: "requires approval, but approval policy is never".
    '-c',
    'mcp_servers.redlines.default_tools_approval_mode="approve"',
    '-c',
    `developer_instructions=${JSON.stringify(request.systemPrompt)}`,
    ...DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
    '-c',
    // Codex has its own search, which a run may use only when the person allowed the web (#529).
    request.web === true ? 'web_search="live"' : 'web_search="disabled"',
    // Skills, the person's own among them (Redlines' skill, installed from Preferences, is one),
    // are for a Codex run by hand: a run here acts through the toolbox, and a skill's file is
    // outside what it may read. Tested with `codex debug prompt-input`, which then lists none.
    '-c',
    'skills.include_instructions=false',
    '--',
    request.prompt,
  ];
}

/** What a stream remembers between lines. */
interface CodexState {
  /** The last `agent_message` that had words in it. */
  lastMessage?: string;
  /** The last top-level error, for a stream that ends without saying why. */
  lastError?: string;
  /** Whether the line just read was a retry ("Reconnecting... 2/5"), which doesn't end the run. */
  retry?: boolean;
  /** What the run may read, to tell a refused read in it from a limit doing its work. */
  reach?: RunReach;
  /** Whether the run may use the web (#529). */
  web?: boolean;
  /** Whether the agent used the web, for the note of the answer. */
  usedWeb?: boolean;
}

export function newCodexState(reach?: RunReach, web = false): CodexState {
  return { ...(reach === undefined ? {} : { reach }), ...(web ? { web } : {}) };
}

/**
 * A command that reaches for the web by its program's name. The search is off without the switch,
 * so a run that wants the web can only try a command, which the profile holds back: seeing one is
 * how the host knows to ask (#529).
 */
const WEB_COMMAND = /(?:^|[;&|(`'"]\s*)(?:\/[^\s;&|]*\/)?(?:curl|wget)(?=[\s;&|)`'"]|$)/;

/**
 * The files a command's output says it couldn't read: `cat: /path: Operation not permitted`, as the
 * system's tools say it, `rg: /path: Operation not permitted (os error 1)`, as ripgrep does, and
 * `zsh: permission denied: /path`, as the shell does, and a read of a cloud file that isn't
 * downloaded and timed out or was given up on (`Resource deadlock avoided`, `Operation timed out`,
 * #383). This is best effort: it reads what a command
 * printed, so a command that prints such a line is taken for one that was refused, and the newer
 * models run most commands through a tool that makes no `command_execution` event at all, where
 * nothing is seen. The limit holds either way; only the message is missed.
 */
function refusals(output: string): { path: string; words: string }[] {
  const found: { path: string; words: string }[] = [];
  for (const match of output.matchAll(
    /(?:^|\n)(?:[^:\n]+: )?(\/[^\n]*?): (Operation not permitted|Permission denied|Resource deadlock avoided|Operation timed out|Connection timed out|Operation canceled)(?: \(os error \d+\))?[ \t]*(?=\n|$)/g,
  )) {
    const [words, path] = [match[2], match[1]];
    if (path !== undefined && words !== undefined) found.push({ path, words });
  }
  for (const match of output.matchAll(/permission denied: (\/[^\s'"]+)/gi)) {
    if (match[1] !== undefined) found.push({ path: match[1], words: 'Permission denied' });
  }
  return found;
}

/** The cause of a failure said in `FAILURES`' words, or undefined for any other. */
function causeOf(message: string): AgentFailure | undefined {
  return FAILURES.find((known) => known.message === message)?.cause;
}

/** A failure as the run's ending, with its cause where its words are among `FAILURES`'. */
function failed(message: string): AgentEvent {
  const cause = causeOf(message);
  return { type: 'error', message, ...(cause === undefined ? {} : { cause }) };
}

/** One quiet line for a failure message from Codex. */
function failureFrom(message: string): string {
  const known = FAILURES.find(({ form }) => form.test(message));
  if (known) return known.message;
  // What Codex wrote is never the line's words: it can hold a path or an address. The run's log,
  // which Show log opens, has it (#1878).
  return message.trim() === ''
    ? 'Codex ended without an answer.'
    : 'Codex stopped. Show log has what it said.';
}

/**
 * Turns one line of `codex exec --json` into an event, or null for what isn't news. Unknown
 * events and lines that aren't JSON are ignored, and never throw.
 *
 * Don't count on `command_execution` for status lines: the newer models run most commands through
 * a built-in tool that makes no event, so the lines come from toolbox calls and otherwise from
 * "Thinking…".
 */
export function parseCodexLine(line: string, state: CodexState): AgentEvent | null {
  state.retry = false;
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(event)) return null;

  switch (event.type) {
    case 'thread.started':
      // Early news, because the model's first move can be seconds away.
      return { type: 'status', text: 'Thinking…' };
    case 'turn.completed':
      // The last message can be empty (after a successful `reply`): then there is nothing to say.
      return {
        type: 'done',
        ...(state.lastMessage ? { finalText: state.lastMessage } : {}),
        ...(state.usedWeb === true ? { web: true as const } : {}),
      };
    case 'turn.failed': {
      const error = event.error;
      const message = isRecord(error) && typeof error.message === 'string' ? error.message : '';
      return failed(failureFrom(message || state.lastError || ''));
    }
    case 'error':
      // "Reconnecting... 2/5" is a retry, not the end: turn.failed says when it is.
      if (typeof event.message === 'string') state.lastError = event.message;
      state.retry = true;
      return null;
    case 'item.started':
    case 'item.completed': {
      const item = event.item;
      if (!isRecord(item)) return null;
      const started = event.type === 'item.started';
      switch (item.type) {
        case 'agent_message':
          // Only the last message counts, and an empty one means nothing to say: narration such as
          // "I'll check that" must not become the reply.
          if (!started && typeof item.text === 'string') {
            const text = item.text.trim();
            if (text) state.lastMessage = text;
            else delete state.lastMessage;
          }
          return null;
        case 'mcp_tool_call': {
          if (!started || typeof item.tool !== 'string') return null;
          const text = TOOLBOX_STATUS.has(item.tool) ? TOOLBOX_STATUS.get(item.tool) : item.tool;
          return text ? { type: 'status', text: clip(text.replace(/_/g, ' '), 40) } : null;
        }
        case 'collab_tool_call':
          return started ? { type: 'status', text: 'Asking a helper' } : null;
        case 'web_search':
          if (!started) return null;
          state.usedWeb = true;
          return { type: 'web', allowed: true, text: 'Searching the web' };
        case 'command_execution': {
          if (started && state.web !== true && typeof item.command === 'string') {
            if (WEB_COMMAND.test(item.command)) {
              return { type: 'web', allowed: false, text: 'Reaching for the web' };
            }
          }
          if (started) return { type: 'status', text: 'Running a command' };
          // A command that couldn't read a file inside what the agent may read is news, and says
          // why if it can.
          const output = typeof item.aggregated_output === 'string' ? item.aggregated_output : '';
          if (state.reach === undefined || item.exit_code === 0) return null;
          for (const { path, words } of refusals(output)) {
            const blocked = blockedRead(path, words, state.reach);
            if (blocked) return { type: 'status', text: blockedStatus(blocked), blocked };
          }
          return null;
        }
        // An item of type "error" is a warning ("ignoring an unrecognized setting"), not a failure.
        default:
          return null;
      }
    }
    default:
      return null;
  }
}

/** What the request lets the agent read, for the stream to tell a refused read from a limit. */
function reachOf(request: AgentRequest): RunReach {
  const { scope, folder, documentPath, homeRoots, homeLinks } = request;
  return {
    scope,
    ...(folder === undefined ? {} : { folder }),
    ...(documentPath === undefined ? {} : { documentPath }),
    ...(homeRoots === undefined ? {} : { homeRoots }),
    ...(homeLinks === undefined ? {} : { homeLinks }),
  };
}

interface CodexProviderOptions extends FolderOptions {
  /** Resolves symlinks in the program's path. Defaults to `realpath`. */
  realPath?: (path: string) => Promise<string>;
}

function dirName(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
}

export function createCodexProvider(
  processes: HostProcesses,
  options: CodexProviderOptions = {},
): AgentProvider {
  /** What `detect` last found, for the log of a run. */
  let version: string | undefined;

  const realPath =
    options.realPath ??
    (async (path: string) => {
      const found = await processes.exec('/bin/realpath', [path]);
      return found.code === 0 && found.stdout.trim() ? found.stdout.trim() : path;
    });

  return {
    id: 'codex',
    models: CODEX_MODELS,
    name: 'Codex',
    readLimit: 'folder',

    async detect() {
      const state = await detectAgent(processes, {
        name: 'Codex',
        binary: 'codex',
        notFoundHelp: "Codex isn't installed on this Mac.",
        installCommand: INSTALL_COMMAND,
        minVersion: MIN_VERSION,
        signedOutHelp: SIGNED_OUT_HELP,
        // Prints "Logged in using ChatGPT" and exits 0, or "Not logged in" and exits 1, on its
        // standard error, which the app doesn't read: the exit code is the answer.
        statusArgs: ['login', 'status'],
        isSignedIn: (status) => status.code === 0,
      });
      version = state.found ? state.version : undefined;
      return state;
    },

    run(request, tools, signal) {
      return runAgent<CodexState>(
        processes,
        {
          id: 'codex',
          name: 'Codex',
          binary: 'codex',
          ...(version === undefined ? {} : { version }),
          async args({ request: asked, folder, program }) {
            const real = await realPath(program).catch(() => program);
            const programFolders = [...new Set([dirName(program), dirName(real)])];
            return codexArgs(asked, tools, { folder, programFolders });
          },
          newState: () => newCodexState(reachOf(request), request.web === true),
          parse: parseCodexLine,
          // A reconnect for want of the network is given a few seconds, not Codex's own (#2345).
          held: (state) => state.retry === true,
          failure: (state) =>
            state.lastError === undefined ? undefined : failureFrom(state.lastError),
          cause: causeOf,
        },
        options,
        request,
        tools,
        signal,
      );
    },
  };
}

/**
 * Providers are built by the host from its `processes` capability (`createCodexProvider`), so
 * activating the plugin adds nothing to the editor.
 */
export const plugin: Plugin = definePlugin<Plugin>({
  manifest: {
    id: 'redlines.agent-codex',
    name: 'Codex',
    version: '0.0.0',
    needs: ['agents'],
  },
  activate() {
    return () => {};
  },
});
