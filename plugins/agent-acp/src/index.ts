// The Agent Client Protocol provider (design: Routes to the agents): any agent that speaks the
// protocol, from a name and a command the person added in Preferences ▸ Agents. The host keeps
// that list and starts an agent by its id, so the page never names a program; this speaks
// JSON-RPC to it over its stdin and stdout, one message a line. `initialize`, then `session/new`
// in the run's folder with the toolbox as its one MCP server, then `session/prompt`; its
// `session/update`s become status lines, `end_turn` ends the run, and Stop says `session/cancel`.
//
// The host checks every message this sends, whole (apps/desktop/src-tauri/src/agents/acp_gate.rs),
// so the messages are built in one place below, and `provider-lines.node.test.ts` in apps/desktop
// holds them, and the permission rule, to the copies the Rust side is tested against.
//
// OpenClaw's bridge (`openclaw acp`) is one agent of this kind that can't be given the toolbox: it
// rejects an MCP server in `session/new`, never calls the client's files or terminal, and the
// Gateway it forwards to may be on another machine. The host recognizes it (`bridge`), and the run
// then has no toolbox: `session/new` names no MCP server and asks for a session of its own for the
// thread (`_meta.sessionKey`), and the prompt carries the thread and the document
// (`replyOnlyRequest` in packages/agent-tools); the agent's last message is the reply.
//
// An agent asks before it acts, as its own settings say (`session/request_permission`). Redlines
// allows the six toolbox tools and reads inside the run's folder, and refuses everything else. An
// agent may still act on its own without asking, as its own settings allow: that is the agent's
// trust, which the person gave it by adding it, and why this provider's reads are the machine's.

import type {
  AgentEvent,
  AgentFailure,
  AgentProvider,
  AgentRequest,
  HostProcesses,
  McpEndpoint,
  Plugin,
} from '@redlines/plugin-api';
import { definePlugin } from '@redlines/plugin-api';
import type { FolderOptions } from '@redlines/agent-process';
import {
  TOOLBOX_STATUS,
  failureSentence,
  isRecord,
  knownFailureOf,
  runAgent,
  type FailureReach,
} from '@redlines/agent-process';

/** What the host knows of an agent that is OpenClaw's bridge: the agent it forwards to. */
interface Bridge {
  /**
   * The OpenClaw agent's id, when the person gave one (`--session agent:<id>:main`). Without it,
   * a session key belongs to the Gateway's default agent.
   */
  agent?: string;
}

/** An agent the person added: what the host's list says of it. */
interface AcpConfig {
  /** What its handles start with, such as `gemini`. */
  id: string;
  /** What people see, such as `Gemini`. */
  name: string;
  /** The program the host starts, for showing. */
  command: string;
  args: string[];
  /** Set for OpenClaw's bridge, which has no toolbox. */
  bridge?: Bridge;
  /**
   * Set for an OpenClaw connection that the host answers from a Gateway: no program stands behind
   * it, and its tools reach it through the node, over the run's relay (`nodeTools`).
   */
  gateway?: true;
}

/** The version of the protocol this speaks. */
const PROTOCOL_VERSION = 1;

/** The ids of this side's requests, one of each per run. */
const INITIALIZE = 0;
const NEW_SESSION = 1;
const PROMPT = 2;

/** JSON-RPC's "Method not found", for what an agent asks that this doesn't do. */
const METHOD_NOT_FOUND = -32601;
/** The protocol's "Authentication required". */
const AUTH_REQUIRED = -32000;

/** No terminal and no files: the agent uses its own, and asks before it does. */
export function initializeMessage(): object {
  return {
    jsonrpc: '2.0',
    id: INITIALIZE,
    method: 'initialize',
    params: {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    },
  };
}

/** A session in `folder`, whose one MCP server is the toolbox. */
export function newSessionMessage(folder: string, tools: McpEndpoint): object {
  return {
    jsonrpc: '2.0',
    id: NEW_SESSION,
    method: 'session/new',
    params: {
      cwd: folder,
      mcpServers: [{ name: 'redlines', command: tools.command, args: tools.args, env: [] }],
    },
  };
}

/** A 64-bit FNV-1a hash as sixteen hex digits: a name that never shows what it is the hash of. */
function hashOf(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * The session of a thread at OpenClaw's Gateway: one key for each thread, from a hash of the
 * document's path and the thread's id (never the path, which a remote Gateway has no use for), so
 * that the agent keeps the thread between prompts and nothing else: a prompt to a session ends the
 * one running in it, so two threads must not share one. A key names an agent when the person gave
 * one (`agent:moby:redlines-0123456789abcdef`), and else belongs to the Gateway's default agent.
 * The host holds it to this shape (acp_gate.rs).
 *
 * It sends no label (`_meta.sessionLabel`). The bridge reads a label as the name of a session that
 * is there already, and looks it up before it looks at the key: a label of a session that doesn't
 * exist yet fails the run.
 */
export function sessionOf(
  bridge: Bridge,
  request: Pick<AgentRequest, 'documentPath' | 'thread'>,
): string {
  const base = `redlines-${hashOf(`${request.documentPath ?? ''}\u0000${request.thread}`)}`;
  return bridge.agent === undefined ? base : `agent:${bridge.agent}:${base}`;
}

/**
 * A session for a bridge: no MCP server, which the bridge rejects, and the key of the thread's
 * session in `_meta`, which it reads (`sessionKey`). A run at a Gateway also names the relay its
 * tool calls are answered on (`tools`, the relay's socket): the host connects to it, and the
 * calls the Gateway forwards from this session go to it for as long as the run is live.
 */
export function bridgeSessionMessage(folder: string, key: string, relay?: string): object {
  return {
    jsonrpc: '2.0',
    id: NEW_SESSION,
    method: 'session/new',
    params: {
      cwd: folder,
      mcpServers: [],
      _meta: relay === undefined ? { sessionKey: key } : { sessionKey: key, tools: relay },
    },
  };
}

/**
 * The prompt to a bridge: as for any agent, and with `prefixCwd` off, which keeps the bridge from
 * putting this Mac's folder at the head of the prompt for an agent that may be elsewhere.
 */
export function bridgePromptMessage(sessionId: string, request: AgentRequest): object {
  return { ...promptMessage(sessionId, request), params: promptParams(sessionId, request, true) };
}

function promptParams(sessionId: string, request: AgentRequest, bridge: boolean): object {
  return {
    sessionId,
    prompt: [
      { type: 'text', text: request.systemPrompt },
      { type: 'text', text: request.prompt },
    ],
    ...(bridge ? { _meta: { prefixCwd: false } } : {}),
  };
}

/** The protocol has no system prompt: it goes first, as text, and the person's words after it. */
export function promptMessage(sessionId: string, request: AgentRequest): object {
  return {
    jsonrpc: '2.0',
    id: PROMPT,
    method: 'session/prompt',
    params: promptParams(sessionId, request, false),
  };
}

export function cancelMessage(sessionId: string): object {
  return { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } };
}

const CANCELLED = { outcome: { outcome: 'cancelled' } } as const;

/** Whether `path` is inside `folder` by its name: absolute, never climbing out, and under it. */
function inside(path: string, folder: string): boolean {
  if (!path.startsWith('/') || path.split('/').includes('..')) return false;
  return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);
}

/**
 * The toolbox tool a permission request is for, by what the agent, not the model, says of it, or
 * undefined. ACP has no field for which server a tool is from, so this knows the agents one by one:
 *
 * - Gemini CLI offers "Always Allow <server>" and "Always Allow <tool>" for an MCP tool, named from
 *   its own registry (its title is the JSON of the arguments, which the model writes).
 *
 * An agent that asks in any other way is refused, which fails its toolbox calls and nothing else.
 * The host holds the same rule (acp_gate.rs).
 */
function toolboxToolAskedFor(options: unknown[]): string | undefined {
  const offered = new Set(
    options.flatMap((option) =>
      isRecord(option) && typeof option['name'] === 'string' ? [option['name']] : [],
    ),
  );
  if (!offered.has('Always Allow redlines')) return undefined;
  return [...TOOLBOX_STATUS.keys()].find((tool) => offered.has(`Always Allow ${tool}`));
}

/** A tool call's kind, `other` when it says none, or null when it isn't a word. */
function kindOf(call: Record<string, unknown>): string | null {
  const kind = call['kind'];
  if (kind === undefined || kind === null) return 'other';
  return typeof kind === 'string' ? kind : null;
}

/** The paths a tool call names, or null when they aren't a list of paths. */
function locationsOf(call: Record<string, unknown>): string[] | null {
  const locations = call['locations'];
  if (locations === undefined || locations === null) return [];
  if (!Array.isArray(locations)) return null;
  const paths = locations.map((location) =>
    isRecord(location) && typeof location['path'] === 'string' ? location['path'] : null,
  );
  return paths.every((path) => path !== null) ? paths : null;
}

/** Whether a permission request is for a toolbox tool, or for reads inside `folder`. */
function allows(params: Record<string, unknown>, folder: string): boolean {
  const call = params['toolCall'];
  if (!isRecord(call)) return false;
  const options = Array.isArray(params['options']) ? params['options'] : [];
  const kind = kindOf(call);
  const paths = locationsOf(call);
  if (paths === null) return false;
  const toolbox =
    kind === 'other' && paths.length === 0 && toolboxToolAskedFor(options) !== undefined;
  const read =
    (kind === 'read' || kind === 'search') &&
    paths.length > 0 &&
    paths.every((path) => inside(path, folder));
  return toolbox || read;
}

/**
 * The answer to `session/request_permission`: `allow_once` for a toolbox tool or a read inside
 * `folder`, and otherwise `reject_once`, or cancelled when the agent offers neither. Never
 * `allow_always`, which an agent may keep. The host allows no other answer (acp_gate.rs).
 */
export function answerPermission(params: unknown, folder: string, mayAllow = true): object {
  return decide(params, folder, mayAllow).answer;
}

function decide(
  params: unknown,
  folder: string,
  mayAllow: boolean,
): { allowed: boolean; answer: object } {
  if (!isRecord(params)) return { allowed: false, answer: CANCELLED };
  const options = Array.isArray(params['options']) ? params['options'].filter(isRecord) : [];
  const offered = (kind: string) =>
    options.find((option) => option['kind'] === kind && typeof option['optionId'] === 'string');
  const allowed = mayAllow && allows(params, folder) ? offered('allow_once') : undefined;
  const chosen = allowed ?? offered('reject_once');
  return {
    allowed: allowed !== undefined,
    answer: chosen ? { outcome: { outcome: 'selected', optionId: chosen['optionId'] } } : CANCELLED,
  };
}

/** What the line says of a request it refused, by what kind of thing was asked. */
function refusedStatus(params: unknown): string {
  const call = isRecord(params) && isRecord(params['toolCall']) ? params['toolCall'] : {};
  switch (kindOf(call)) {
    case 'execute':
      return 'Refused to run a command';
    case 'edit':
    case 'delete':
    case 'move':
      return 'Refused to change a file';
    case 'read':
    case 'search':
      return 'Refused a read outside the folder';
    case 'fetch':
      return 'Refused to fetch from the web';
    default:
      return 'Refused a request';
  }
}

/** A status as the live line takes it: one line, at most 40 characters. */
/**
 * An agent's words with what doesn't show as itself taken out: bidi controls, zero-width and other
 * format characters, private-use and unassigned code points, so that a line reads as it is.
 */
function plain(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, '')
    .trim();
}

function statusText(text: string): string {
  const line = plain(text);
  return line.length <= 40 ? line : `${line.slice(0, 39).trimEnd()}…`;
}

const KIND_STATUS: Record<string, string> = {
  read: 'Reading',
  search: 'Searching',
  edit: 'Editing a file',
  delete: 'Deleting a file',
  move: 'Moving a file',
  execute: 'Running a command',
  fetch: 'Fetching from the web',
  think: 'Thinking…',
};

/**
 * What the line says of a tool call: the toolbox's own words for its tools, else the agent's title
 * when it is words rather than JSON, else what kind of thing it does. The status tool says
 * nothing: its text arrives by the relay.
 */
function toolStatus(call: Record<string, unknown>): string | null {
  // Gemini's ids are the tool's name and the time: `view-1730000000000`. Only for the words here.
  const id = typeof call['toolCallId'] === 'string' ? call['toolCallId'] : '';
  const tool = /^(?:redlines__)?([a-z_]+)-\d+$/.exec(id)?.[1];
  if (tool !== undefined && TOOLBOX_STATUS.has(tool)) return TOOLBOX_STATUS.get(tool) ?? null;
  const title = typeof call['title'] === 'string' ? statusText(call['title']) : '';
  if (title && !/^[[{]/.test(title)) return title;
  return KIND_STATUS[kindOf(call) ?? ''] ?? 'Working…';
}

/** What a run remembers between lines. */
interface AcpState {
  name: string;
  /** The folder the run is in, which reads are held to. */
  folder: string;
  request: AgentRequest;
  tools: McpEndpoint;
  /** Set for OpenClaw's bridge: its sessions have no toolbox. */
  bridge?: Bridge;
  /** Set for a run at a Gateway: its session names the relay in `tools`. */
  gateway?: true;
  /**
   * Sends a message. If the host refuses it, `instead` goes in its place; a refusal of that, or of
   * a message with nothing in its place, ends the run with `failure`.
   */
  send(message: object, instead?: object): void;
  sessionId?: string;
  /** The agent's words since its last tool call, for an agent that never called reply. */
  message: string;
  /** Why the run is failing, once something has said so. */
  failure?: string;
  /** For a bridge: why the Gateway cut the turn short, as the bridge said it. */
  interruption?: string;
  /** Which of the failures Redlines knows `failure` or `interruption` is, where it is one. */
  cause?: AgentFailure;
}

/**
 * How OpenClaw's bridge begins a message of its own that says why a turn was cut short (the Gateway
 * disconnected, the run failed): it sends it as the agent's words and then ends the turn as it
 * ends one that was answered.
 */
const INTERRUPTION = '[OpenClaw interruption]';

/**
 * Why a request failed, in Redlines' own words (#401). What the agent or its Gateway wrote is never
 * shown, logged as the failure or put in a notification: it can carry an address, a token, a
 * password or a cookie in a shape no list of patterns holds. The text is only read, to tell which of
 * the failures Redlines knows it is; for any other the line says that the agent failed, with the
 * error's code when it gave a number, and nothing it said.
 */
/** The texts of an error that say what it is, which are read and never shown. */
function errorTexts(error: unknown): string[] {
  if (!isRecord(error)) return [];
  const data = error['data'];
  const found: unknown[] = [error['message']];
  if (isRecord(data))
    found.push(
      data['details'],
      data['message'],
      data['kind'],
      data['type'],
      data['code'],
      data['error'],
    );
  else found.push(data);
  return found
    .filter((text): text is string => typeof text === 'string')
    .map((text) => text.slice(0, 2000));
}

/** What a failed request says: the known failure after `lead`, else that it failed, with its code. */
function failureLine(
  name: string,
  lead: string,
  error: unknown,
  reach: FailureReach,
): { text: string; known?: string; cause?: AgentFailure } {
  const known = knownFailureOf(errorTexts(error), reach);
  if (known !== undefined) {
    return {
      text: failureSentence(name, lead, known),
      known: known.words,
      ...(known.cause === undefined ? {} : { cause: known.cause }),
    };
  }
  const code = isRecord(error) && typeof error['code'] === 'number' ? error['code'] : undefined;
  return { text: code === undefined ? `${name} failed.` : `${name} failed (code ${code}).` };
}

/** A failed request as the run's ending: what `failureLine` says, with its cause where it has one. */
function failed(
  name: string,
  lead: string,
  error: unknown,
  reach: FailureReach,
  hint = '',
): AgentEvent {
  const { text, cause } = failureLine(name, lead, error, reach);
  return { type: 'error', message: `${text}${hint}`, ...(cause === undefined ? {} : { cause }) };
}

/** Where the agent is: OpenClaw's bridge is a connection, any other ACP agent a program here. */
function reachOf(state: AcpState): FailureReach {
  return state.bridge === undefined ? 'program' : 'connection';
}

function isAuthRequired(error: unknown): boolean {
  return (
    isRecord(error) &&
    (error['code'] === AUTH_REQUIRED ||
      (typeof error['message'] === 'string' && /auth/i.test(error['message'].slice(0, 2000))))
  );
}

/** An answer to one of this side's requests. */
function fromAnswer(message: Record<string, unknown>, state: AcpState): AgentEvent | null {
  const { name } = state;
  const reach = reachOf(state);
  const error = message['error'];
  const result = isRecord(message['result']) ? message['result'] : {};
  switch (message['id']) {
    case INITIALIZE:
      if (error !== undefined) return failed(name, 'couldn’t start', error, reach);
      if (result['protocolVersion'] !== PROTOCOL_VERSION) {
        return {
          type: 'error',
          message: `${name} speaks a version of the Agent Client Protocol that Redlines doesn’t.`,
          cause: 'unsupported',
        };
      }
      state.send(
        state.bridge
          ? bridgeSessionMessage(
              state.folder,
              sessionOf(state.bridge, state.request),
              state.gateway === true ? state.tools.args.at(-1) : undefined,
            )
          : newSessionMessage(state.folder, state.tools),
      );
      return null;
    case NEW_SESSION: {
      if (isAuthRequired(error)) {
        return {
          type: 'error',
          // The line's Sign In… opens the agent's sheet in Preferences › Agents, which says how it
          // signs in: no command to type is said here (#1878).
          message: `${name} isn’t signed in.`,
          cause: 'signed-out',
        };
      }
      const sessionId = result['sessionId'];
      if (error !== undefined || typeof sessionId !== 'string') {
        const { known } = failureLine(name, 'couldn’t open a session', error, reach);
        // More than one agent at the Gateway, and none named: say where to name one (#401).
        const hint = known?.startsWith('more than one agent')
          ? ' Name the agent when you add it, in Preferences › Agents.'
          : '';
        return failed(name, 'couldn’t open a session', error, reach, hint);
      }
      state.sessionId = sessionId;
      state.send(
        state.bridge
          ? bridgePromptMessage(sessionId, state.request)
          : promptMessage(sessionId, state.request),
      );
      // Early news, because the model's first move can be seconds away.
      return { type: 'status', text: 'Thinking…' };
    }
    case PROMPT: {
      if (error !== undefined) return failed(name, 'stopped', error, reach);
      switch (result['stopReason']) {
        case 'end_turn': {
          // A turn the Gateway cut short is a failure, not an answer to post as the reply.
          if (state.interruption !== undefined) {
            return {
              type: 'error',
              message: state.interruption
                ? `${name} stopped: ${state.interruption}.`
                : `${name} stopped.`,
              ...(state.cause === undefined ? {} : { cause: state.cause }),
            };
          }
          const finalText = state.message.trim();
          return finalText ? { type: 'done', finalText } : { type: 'done' };
        }
        case 'cancelled':
          return { type: 'error', message: 'Stopped.', cause: 'stopped' };
        case 'max_tokens':
          return { type: 'error', message: `${name} stopped: it ran out of room.` };
        case 'max_turn_requests':
          return { type: 'error', message: `${name} stopped: it took too many turns.` };
        case 'refusal':
          return { type: 'error', message: `${name} refused.` };
        default:
          return { type: 'error', message: `${name} stopped.` };
      }
    }
    default:
      return null;
  }
}

/** A request of the agent's: a permission is answered by the rule, anything else is not done. */
function fromRequest(
  id: unknown,
  method: string,
  params: unknown,
  state: AcpState,
): AgentEvent | null {
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  if (method !== 'session/request_permission') {
    state.send({
      jsonrpc: '2.0',
      id,
      error: { code: METHOD_NOT_FOUND, message: 'Method not found' },
    });
    return null;
  }
  const ours = isRecord(params) && params['sessionId'] === state.sessionId;
  const { allowed, answer } = decide(params, state.folder, ours);
  // The host holds a read to the folder as it really is, through links: where it won't allow what
  // this would, the agent is refused rather than left waiting.
  const refusal = decide(params, state.folder, false).answer;
  state.send(
    { jsonrpc: '2.0', id, result: answer },
    allowed ? { jsonrpc: '2.0', id, result: refusal } : undefined,
  );
  return allowed ? null : { type: 'status', text: refusedStatus(params) };
}

/** A `session/update`: tool calls become status lines, and the agent's words are kept. */
function fromUpdate(params: unknown, state: AcpState): AgentEvent | null {
  if (!isRecord(params) || !isRecord(params['update'])) return null;
  const update = params['update'];
  switch (update['sessionUpdate']) {
    case 'agent_message_chunk': {
      const content = update['content'];
      if (isRecord(content) && content['type'] === 'text' && typeof content['text'] === 'string') {
        const text = content['text'];
        if (state.bridge && text.startsWith(INTERRUPTION)) {
          const known = knownFailureOf([text.slice(INTERRUPTION.length, 2000)]);
          state.interruption = known?.words ?? '';
          if (known?.cause !== undefined) state.cause = known.cause;
        } else {
          state.message += text;
        }
      }
      return null;
    }
    case 'tool_call': {
      // Only the words after the last tool call can be the answer.
      state.message = '';
      const text = toolStatus(update);
      return text ? { type: 'status', text } : null;
    }
    default:
      return null;
  }
}

/**
 * Takes one line from the agent: answers what it asks, sends the next message when an answer
 * comes, and gives an event, or null for what isn't news. Lines that aren't JSON-RPC are ignored,
 * and never throw.
 */
function parseAcpLine(line: string, state: AcpState): AgentEvent | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(message)) return null;
  const method = message['method'];
  if (typeof method === 'string') {
    if (!('id' in message)) {
      return method === 'session/update' ? fromUpdate(message['params'], state) : null;
    }
    return fromRequest(message['id'], method, message['params'], state);
  }
  return fromAnswer(message, state);
}

export function createAcpProvider(
  processes: HostProcesses,
  config: AcpConfig,
  options: FolderOptions = {},
): AgentProvider {
  const { id, name } = config;
  const cantRunHere = `${name} can’t run here: agents run in the Redlines app.`;
  return {
    id,
    name,
    readLimit: 'machine',
    // OpenClaw's bridge takes no tools of the client's: the host sets none up for it.
    ...(config.bridge === undefined ? {} : { toolbox: false as const }),
    // A Gateway's agent reaches the tools through the node: the host opens a relay for the run.
    ...(config.gateway === true ? { nodeTools: true as const } : {}),

    // The handshake at each run is what shows an agent works; there is no status command to ask.
    detect() {
      return Promise.resolve(
        processes.startAcp ? { found: true, signedIn: true } : { found: false, help: cantRunHere },
      );
    },

    run(request, tools, signal) {
      const startAcp = processes.startAcp?.bind(processes);
      const state: AcpState = {
        name,
        folder: '',
        request,
        tools,
        message: '',
        send: () => {},
        ...(config.bridge === undefined ? {} : { bridge: config.bridge }),
        ...(config.gateway === true ? { gateway: true as const } : {}),
      };
      return runAgent<AcpState>(
        processes,
        {
          id,
          name,
          async start({ request: asked, folder, log }) {
            if (!startAcp) throw new Error('agents run in the Redlines app');
            const handle = await startAcp({ agent: id, cwd: folder, log });
            state.folder = folder;
            state.request = asked;
            state.send = (message, instead) => {
              handle.send(JSON.stringify(message)).catch((error: unknown) => {
                if (instead !== undefined) return state.send(instead);
                // A transport error's words are the system's, and can name the host and port: only the
                // failure they are is said.
                const known = knownFailureOf(
                  [error instanceof Error ? error.message : String(error)],
                  reachOf(state),
                );
                if (state.failure === undefined) {
                  state.failure = known
                    ? failureSentence(name, 'couldn’t be reached', known)
                    : `${name} couldn’t be reached.`;
                  // Whatever the transport said, the agent wasn't reached.
                  state.cause = known?.cause ?? 'unreachable';
                }
                handle.stop();
              });
            };
            state.send(initializeMessage());
            return handle;
          },
          newState: () => state,
          parse: parseAcpLine,
          failure: (state) => state.failure,
          cause: (message) => (message === state.failure ? state.cause : undefined),
          allowlistStderr: true,
          reach: reachOf(state),
          cancel: (state) => {
            if (state.sessionId !== undefined) state.send(cancelMessage(state.sessionId));
          },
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
 * Providers are built by the host, one for each agent in its list (`createAcpProvider`), so
 * activating the plugin adds nothing to the editor.
 */
export const plugin: Plugin = definePlugin<Plugin>({
  manifest: {
    id: 'redlines.agent-acp',
    name: 'Agent Client Protocol',
    version: '0.0.0',
    needs: ['agents'],
  },
  activate() {
    return () => {};
  },
});
