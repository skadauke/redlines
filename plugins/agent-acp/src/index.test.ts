import { describe, expect, it } from 'vitest';
import type {
  AcpHandle,
  AcpSpec,
  AgentEvent,
  AgentRequest,
  HostProcesses,
  McpEndpoint,
} from '@redlines/plugin-api';
import {
  answerPermission,
  bridgePromptMessage,
  bridgeSessionMessage,
  createAcpProvider,
  plugin,
  sessionOf,
} from './index.ts';

const tools: McpEndpoint = {
  command: '/Applications/Redlines.app/Contents/MacOS/redlines',
  args: ['mcp', '--relay', '/tmp/rl/s.sock'],
};
const config = {
  id: 'gemini',
  name: 'Gemini',
  command: '/opt/homebrew/bin/gemini',
  args: ['--experimental-acp'],
};
const request: AgentRequest = {
  prompt: 'Fix the spelling.',
  systemPrompt: 'Write like a margin comment.',
  thread: 't1',
  documentPath: '/p/doc.md',
  folder: '/p',
  scope: 'folder',
  author: { handle: 'gemini-bo', name: 'Gemini', for: 'bo' },
};

type Message = Record<string, unknown> & {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
};

/** What a fake agent can do while it answers a message. */
interface Agent {
  say(message: object | string): void;
  end(code?: number | null, stderr?: string): void;
}

/** Lines to read one by one, as an async iterable. */
function lineQueue() {
  const waiting: string[] = [];
  let ended = false;
  let wake = () => {};
  return {
    add(line: string) {
      waiting.push(line);
      wake();
    },
    end() {
      ended = true;
      wake();
    },
    lines: (async function* () {
      for (;;) {
        for (let line = waiting.shift(); line !== undefined; line = waiting.shift()) yield line;
        if (ended) return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    })(),
  };
}

const update = (sessionUpdate: string, fields: object = {}) => ({
  jsonrpc: '2.0',
  method: 'session/update',
  params: { sessionId: 's1', update: { sessionUpdate, ...fields } },
});
const answer = (id: number | string | undefined, result: unknown) => ({
  jsonrpc: '2.0',
  id,
  result,
});

/** An agent that opens session `s1` and answers the prompt as `onPrompt` says. */
function agentThat(onPrompt: (message: Message, agent: Agent) => void) {
  return (message: Message, agent: Agent) => {
    if (message.method === 'initialize') agent.say(answer(message.id, { protocolVersion: 1 }));
    else if (message.method === 'session/new') agent.say(answer(message.id, { sessionId: 's1' }));
    else if (message.method === 'session/prompt') onPrompt(message, agent);
  };
}

/** A host whose only agent is the fake one, which answers each message `script` is sent. */
function fakeHost(
  script: (message: Message, agent: Agent) => void,
  refuse?: (m: Message) => boolean,
  reason = 'Redlines won’t send that.',
) {
  const sent: Message[] = [];
  const specs: AcpSpec[] = [];
  const execs: string[] = [];
  let stops = 0;
  const processes: HostProcesses = {
    which: () => Promise.resolve(null),
    exec(program, args) {
      execs.push(`${program} ${args.join(' ')}`);
      return Promise.resolve({ code: 0, stdout: '/var/folders/T/redlines-run.x\n' });
    },
    start: () => Promise.reject(new Error('not by a command line')),
    startAcp(spec): Promise<AcpHandle> {
      specs.push(spec);
      const queue = lineQueue();
      let end: (ending: { code: number | null; stderr: string }) => void = () => {};
      const ended = new Promise<{ code: number | null; stderr: string }>((resolve) => {
        end = resolve;
      });
      let over = false;
      const agent: Agent = {
        say: (message) =>
          queue.add(typeof message === 'string' ? message : JSON.stringify(message)),
        end(code = 0, stderr = '') {
          if (over) return;
          over = true;
          queue.end();
          end({ code, stderr });
        },
      };
      return Promise.resolve({
        lines: queue.lines,
        ended,
        stop() {
          stops++;
          agent.end(null);
        },
        logPath: '/logs/gemini.jsonl',
        send(line: string) {
          const message = JSON.parse(line) as Message;
          if (refuse?.(message)) return Promise.reject(new Error(reason));
          sent.push(message);
          // As a real agent, later: never inside the call that sent it.
          queueMicrotask(() => script(message, agent));
          return Promise.resolve();
        },
      });
    },
  };
  return { processes, sent, specs, execs, stops: () => stops };
}

async function eventsOf(
  processes: HostProcesses,
  options: { request?: AgentRequest; abortOn?: (event: AgentEvent) => boolean } = {},
): Promise<AgentEvent[]> {
  const provider = createAcpProvider(processes, config, {
    emptyFolder: () => Promise.resolve('/var/folders/T/redlines-run.x'),
    removeFolder: () => Promise.resolve(),
  });
  const abort = new AbortController();
  const events: AgentEvent[] = [];
  for await (const event of provider.run(options.request ?? request, tools, abort.signal)) {
    events.push(event);
    if (options.abortOn?.(event)) abort.abort();
  }
  return events;
}

describe('the Agent Client Protocol provider', () => {
  it('shakes hands, opens a session with the toolbox and sends the prompt', async () => {
    const host = fakeHost(
      agentThat((message, agent) => agent.say(answer(message.id, { stopReason: 'end_turn' }))),
    );
    const events = await eventsOf(host.processes);
    expect(host.specs).toEqual([
      { agent: 'gemini', cwd: '/p', log: { agent: 'gemini', thread: 't1', document: '/p/doc.md' } },
    ]);
    expect(host.sent.map((message) => message.method)).toEqual([
      'initialize',
      'session/new',
      'session/prompt',
    ]);
    expect(host.sent[0]).toEqual({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      },
    });
    expect(host.sent[1]?.params).toEqual({
      cwd: '/p',
      mcpServers: [{ name: 'redlines', command: tools.command, args: tools.args, env: [] }],
    });
    expect(host.sent[2]?.params).toEqual({
      sessionId: 's1',
      prompt: [
        { type: 'text', text: 'Write like a margin comment.' },
        { type: 'text', text: 'Fix the spelling.' },
      ],
    });
    expect(events).toEqual([
      { type: 'started', logPath: '/logs/gemini.jsonl' },
      { type: 'status', text: 'Thinking…' },
      { type: 'done' },
    ]);
    // An agent keeps running after its turn: the run stops it.
    expect(host.stops()).toBe(1);
  });

  it('runs at This document in an empty folder of its own', async () => {
    const host = fakeHost(
      agentThat((message, agent) => agent.say(answer(message.id, { stopReason: 'end_turn' }))),
    );
    await eventsOf(host.processes, { request: { ...request, scope: 'document' } });
    expect(host.specs[0]?.cwd).toBe('/var/folders/T/redlines-run.x');
    expect(host.sent[1]?.params?.['cwd']).toBe('/var/folders/T/redlines-run.x');
  });

  it('turns tool calls into status lines, and end_turn into done with the last message', async () => {
    const host = fakeHost(
      agentThat((message, agent) => {
        agent.say(
          update('agent_message_chunk', { content: { type: 'text', text: 'Let me look.' } }),
        );
        agent.say(
          update('tool_call', {
            toolCallId: 'read_thread-1730000000000',
            title: '{"thread":"c1"}',
            kind: 'other',
          }),
        );
        agent.say(
          update('tool_call', {
            toolCallId: 'view-1730000000001',
            title: '{"thread":"c1"}',
            kind: 'other',
          }),
        );
        agent.say(
          update('tool_call', { toolCallId: 'status-1730000000002', title: '{}', kind: 'other' }),
        );
        // A title is the agent's words, but only as they show.
        agent.say(
          update('tool_call', {
            toolCallId: 'e',
            title: 'Reading\u202E notes\u200B.md\u2028\u2066',
            kind: 'read',
          }),
        );
        // Claude's naming is just words to Gemini's provider.
        agent.say(
          update('tool_call', { toolCallId: 'f', title: 'mcp__redlines__view', kind: 'other' }),
        );
        agent.say(
          update('tool_call', {
            toolCallId: 'c',
            title: 'Searching the folder for every mention of the old name',
            kind: 'search',
          }),
        );
        agent.say(update('tool_call', { toolCallId: 'd', title: '{"x":1}', kind: 'execute' }));
        agent.say(update('tool_call_update', { toolCallId: 'd', status: 'completed' }));
        agent.say(update('agent_thought_chunk', { content: { type: 'text', text: 'hmm' } }));
        agent.say(update('agent_message_chunk', { content: { type: 'text', text: 'Fixed ' } }));
        agent.say(update('agent_message_chunk', { content: { type: 'text', text: 'two typos.' } }));
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
    );
    const events = await eventsOf(host.processes);
    expect(events.slice(1)).toEqual([
      { type: 'status', text: 'Thinking…' },
      { type: 'status', text: 'Reading the thread' },
      { type: 'status', text: 'Reading the document' },
      { type: 'status', text: 'Reading notes.md' },
      { type: 'status', text: 'mcp__redlines__view' },
      { type: 'status', text: 'Searching the folder for every mention…' },
      { type: 'status', text: 'Running a command' },
      { type: 'done', finalText: 'Fixed two typos.' },
    ]);
  });

  it('answers a permission: the toolbox and reads in the folder yes, anything else no', async () => {
    const options = [
      { optionId: 'once', name: 'Allow', kind: 'allow_once' },
      { optionId: 'always', name: 'Always Allow', kind: 'allow_always' },
      { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ];
    // As Gemini offers them for a tool of an MCP server.
    const gemini = (server: string, tool: string) => [
      { optionId: 'server', name: `Always Allow ${server}`, kind: 'allow_always' },
      { optionId: 'tool', name: `Always Allow ${tool}`, kind: 'allow_always' },
      ...options,
    ];
    const ask = (id: number, toolCall: object, offered: object[] = options) => ({
      jsonrpc: '2.0',
      id,
      method: 'session/request_permission',
      params: {
        sessionId: 's1',
        toolCall: { toolCallId: `t${id}`, ...toolCall },
        options: offered,
      },
    });
    const host = fakeHost(
      agentThat((message, agent) => {
        agent.say(
          ask(100, { title: '{"text":"x"}', kind: 'other' }, gemini('redlines', 'comment')),
        );
        agent.say(ask(105, { title: '{}', kind: 'other' }, gemini('github', 'comment')));
        agent.say(ask(106, { title: 'mcp__redlines__comment', kind: 'other' }));
        agent.say(ask(101, { title: 'rm -rf ~', kind: 'execute' }));
        agent.say(ask(102, { title: 'Read', kind: 'read', locations: [{ path: '/p/notes.md' }] }));
        agent.say(ask(103, { title: 'Read', kind: 'read', locations: [{ path: '/etc/passwd' }] }));
        agent.say(ask(104, { title: 'Edit', kind: 'edit', locations: [{ path: '/p/notes.md' }] }));
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
    );
    const events = await eventsOf(host.processes);
    const answers: Record<string, unknown> = Object.fromEntries(
      host.sent
        .filter((message) => message.method === undefined)
        .map((message): [string, unknown] => [String(message.id), message.result]),
    );
    const chose = (optionId: string) => ({ outcome: { outcome: 'selected', optionId } });
    expect(answers).toEqual({
      100: chose('once'),
      101: chose('no'),
      102: chose('once'),
      103: chose('no'),
      104: chose('no'),
      105: chose('no'),
      106: chose('no'),
    });
    expect(events.filter((event) => event.type === 'status').map((event) => event.text)).toEqual([
      'Thinking…',
      'Refused a request',
      'Refused a request',
      'Refused to run a command',
      'Refused a read outside the folder',
      'Refused to change a file',
    ]);
  });

  it('refuses what the host won’t let it allow, rather than leave the agent waiting', async () => {
    const options = [
      { optionId: 'once', name: 'Allow', kind: 'allow_once' },
      { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ];
    const host = fakeHost(
      agentThat((message, agent) => {
        agent.say({
          jsonrpc: '2.0',
          id: 9,
          method: 'session/request_permission',
          params: {
            sessionId: 's1',
            toolCall: { toolCallId: 'r', kind: 'read', locations: [{ path: '/p/link.md' }] },
            options,
          },
        });
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
      // As the Rust side does for a link inside the folder that leads out of it.
      (message) => JSON.stringify(message.result ?? null).includes('"once"'),
    );
    const events = await eventsOf(host.processes);
    // The refusal goes once the host has said no, which is after the turn here.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.sent.find((message) => message.id === 9)?.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'no' },
    });
    expect(events.at(-1)).toEqual({ type: 'done' });
  });

  it('refuses with cancelled when there is no option to refuse with, and never allows always', () => {
    const toolbox = { toolCallId: 'view-1', title: '{}', kind: 'other' };
    expect(
      answerPermission(
        {
          sessionId: 's1',
          toolCall: toolbox,
          options: [
            { optionId: 'a', name: 'Always Allow redlines', kind: 'allow_always' },
            { optionId: 'b', name: 'Always Allow view', kind: 'allow_always' },
          ],
        },
        '/p',
      ),
    ).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(answerPermission({ sessionId: 's1', toolCall: toolbox }, '/p')).toEqual({
      outcome: { outcome: 'cancelled' },
    });
    expect(answerPermission('garbage', '/p')).toEqual({ outcome: { outcome: 'cancelled' } });
  });

  it('answers what it does not do with an error, and ignores garbage', async () => {
    const host = fakeHost(
      agentThat((message, agent) => {
        agent.say('not json at all');
        agent.say('[1, 2, 3]');
        agent.say('{"jsonrpc":"2.0","method":"session/update","params":"x"}');
        agent.say(update('plan', { entries: [] }));
        agent.say(update('tool_call', { toolCallId: 'x' }));
        agent.say(answer(77, { stopReason: 'end_turn' }));
        agent.say({
          jsonrpc: '2.0',
          id: 'r1',
          method: 'fs/read_text_file',
          params: { path: '/etc/passwd' },
        });
        agent.say({ jsonrpc: '2.0', id: 'r2', method: 'terminal/create', params: {} });
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
    );
    const events = await eventsOf(host.processes);
    expect(events.at(-1)).toEqual({ type: 'done' });
    const errors = host.sent.filter((message) => message.error !== undefined);
    expect(errors.map((message) => message.id)).toEqual(['r1', 'r2']);
    expect(errors[0]?.error).toEqual({ code: -32601, message: 'Method not found' });
  });

  it('says session/cancel on Stop, then stops the agent', async () => {
    const host = fakeHost(
      agentThat((message, agent) => {
        agent.say(update('tool_call', { toolCallId: 'view-1', title: '{}', kind: 'other' }));
        // The turn goes on until it is cancelled.
        void message;
        void agent;
      }),
    );
    const events = await eventsOf(host.processes, {
      abortOn: (event) => event.type === 'status' && event.text === 'Reading the document',
    });
    expect(host.sent.at(-1)).toEqual({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: 's1' },
    });
    expect(host.stops()).toBeGreaterThan(0);
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Stopped.', cause: 'stopped' });
  });

  it('says in one line why a turn ended without an answer', async () => {
    const endsWith = async (result: unknown, error?: unknown) => {
      const host = fakeHost(
        agentThat((message, agent) =>
          agent.say(
            error === undefined
              ? answer(message.id, result)
              : { jsonrpc: '2.0', id: message.id, error },
          ),
        ),
      );
      return (await eventsOf(host.processes)).at(-1);
    };
    expect(await endsWith({ stopReason: 'max_tokens' })).toEqual({
      type: 'error',
      message: 'Gemini stopped: it ran out of room.',
    });
    expect(await endsWith({ stopReason: 'max_turn_requests' })).toEqual({
      type: 'error',
      message: 'Gemini stopped: it took too many turns.',
    });
    expect(await endsWith({ stopReason: 'refusal' })).toEqual({
      type: 'error',
      message: 'Gemini refused.',
    });
    expect(await endsWith({ stopReason: 'cancelled' })).toEqual({
      type: 'error',
      message: 'Stopped.',
      cause: 'stopped',
    });
    const said = async (message: string, data?: unknown) =>
      (
        (await endsWith(undefined, {
          code: -32603,
          message,
          ...(data === undefined ? {} : { data }),
        })) as { message: string }
      ).message;
    // Each failure Redlines knows reads as its own words, whatever the agent wrote (#401).
    const KNOWN: [string, string][] = [
      ['connect ECONNREFUSED 127.0.0.1:18789', 'the connection was refused'],
      ['Connection refused', 'the connection was refused'],
      ['request ETIMEDOUT', 'it took too long'],
      ['Gateway timeout after 30 seconds', 'it took too long'],
      ['getaddrinfo ENOTFOUND gw.example.net', 'its address couldn’t be found'],
      ['DNS lookup failed', 'its address couldn’t be found'],
      ['unable to verify the first certificate', 'the secure connection couldn’t be made'],
      ['TLS handshake failed', 'the secure connection couldn’t be made'],
      ['socket hang up', 'the connection was lost'],
      ['Quota exceeded', 'its quota or rate limit was reached'],
      ['429 Too Many Requests', 'its quota or rate limit was reached'],
      ['No session found with label: plan-review', 'no session has that name'],
    ];
    for (const [raw, words] of KNOWN) {
      expect(await said(raw), raw).toBe(`Gemini stopped: ${words}.`);
    }
    // Gemini is a program on this Mac: a refused token is its sign-in, and a pairing, the
    // Gateway's connection's, is none of its (#1929). OpenClaw's bridge says them (below).
    for (const raw of ['Unauthorized', 'invalid token', 'authentication failed']) {
      expect(await said(raw), raw).toBe("Gemini isn't signed in.");
    }
    expect(await said('device not paired')).toBe('Gemini failed (code -32603).');
    // The words are found in the error's data too, and its JSON kinds.
    expect(await said('Internal error', { details: 'connect ECONNREFUSED' })).toBe(
      'Gemini stopped: the connection was refused.',
    );
    expect(await said('Internal error', { kind: 'auth_failed' })).toBe(
      'Gemini failed (code -32603).',
    );
    // Anything else says that it failed, with the code, and none of what was said.
    const SECRETS = [
      'wss://gw.example.ts.net/s3cr3t?token=abc123',
      'connect to [::1]:18789 failed',
      '::1 refused',
      'gateway.local:443',
      '192.168.1.20:18789',
      'mini.tail1234.ts.net',
      'Bearer abc123def456',
      'Basic dXNlcjpwYXNz',
      'Authorization: Token x9y8z7',
      '{"token":"sk-abc123"}',
      'sk-proj-abcdefghijklmnopqrstuvwx',
      'token abc123def',
      'password hunter2',
      'pwd=hunter2',
      'Cookie: session=abcdef; theme=dark',
      'ada:pw@gw.example.net',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N',
      'k3J9sdfhwe83hf9283hfsdkjfh23498sdf',
      'abcdefghijklmnopqrstuvwxyz\nabcdefghijklmnopqrstuvwxyz',
      'claude-opus-4-1-20250805 at 0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0',
      'No such file /Users/ada/code/notes-on-the-importer-rollout.md',
    ];
    for (const raw of SECRETS) {
      expect(await said(raw), raw).toBe('Gemini failed (code -32603).');
    }
    const odd = await endsWith(undefined, { message: 'Something went wrong: wss://x/secret' });
    expect(odd).toEqual({ type: 'error', message: 'Gemini failed.' });
  });

  it('says plainly when the agent needs signing in, or speaks another version', async () => {
    const signedOut = fakeHost((message, agent) => {
      if (message.method === 'initialize') agent.say(answer(message.id, { protocolVersion: 1 }));
      else
        agent.say({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32000, message: 'Authentication required' },
        });
    });
    expect((await eventsOf(signedOut.processes)).at(-1)).toEqual({
      type: 'error',
      // Sign In… opens its sheet in Preferences, which says how: no command in the words (#1878).
      message: 'Gemini isn’t signed in.',
      cause: 'signed-out',
    });
    const newer = fakeHost((message, agent) =>
      agent.say(answer(message.id, { protocolVersion: 2 })),
    );
    expect((await eventsOf(newer.processes)).at(-1)).toEqual({
      type: 'error',
      message: 'Gemini speaks a version of the Agent Client Protocol that Redlines doesn’t.',
      cause: 'unsupported',
    });
  });

  it('ends with a line when the host refuses a message, rather than waiting forever', async () => {
    const host = fakeHost(
      agentThat((message, agent) => agent.say(answer(message.id, { stopReason: 'end_turn' }))),
      (message) => message.method === 'session/new',
    );
    const events = await eventsOf(host.processes);
    expect(events.at(-1)).toEqual({
      type: 'error',
      message: 'Gemini couldn’t be reached.',
      cause: 'unreachable',
    });
  });

  it('says only which failure a transport error is, never its words (#401)', async () => {
    const reach = async (reason: string) => {
      const host = fakeHost(
        agentThat((message, agent) => agent.say(answer(message.id, { stopReason: 'end_turn' }))),
        (message) => message.method === 'session/new',
        reason,
      );
      return (await eventsOf(host.processes)).at(-1);
    };
    expect(await reach('connect ECONNREFUSED 10.0.0.5:18789')).toEqual({
      type: 'error',
      message: 'Gemini couldn’t be reached: the connection was refused.',
      cause: 'unreachable',
    });
    expect(await reach('Bearer abc123def456 at [::1]:443')).toEqual({
      type: 'error',
      message: 'Gemini couldn’t be reached.',
      cause: 'unreachable',
    });
  });

  it('fails in one line when the agent ends early', async () => {
    const host = fakeHost((_message, agent) => agent.end(1, 'Error: no such flag\n'));
    expect((await eventsOf(host.processes)).at(-1)).toEqual({
      type: 'error',
      message: 'Gemini stopped.',
    });
    // The process's last line is its own words: never shown, only the failure it is (#401).
    const refused = fakeHost((_message, agent) =>
      agent.end(1, 'Error: connect ECONNREFUSED 10.0.0.5:18789 token=abcd1234\n'),
    );
    expect((await eventsOf(refused.processes)).at(-1)).toEqual({
      type: 'error',
      message: 'Gemini stopped: the connection was refused.',
      cause: 'unreachable',
    });
    const quiet = fakeHost((_message, agent) => agent.end(1, 'wss://gw.example.net/s3cr3t\n'));
    expect((await eventsOf(quiet.processes)).at(-1)).toEqual({
      type: 'error',
      message: 'Gemini stopped.',
    });
  });

  it('is found where the host can start it, and reads the machine', async () => {
    const host = fakeHost(() => {});
    const provider = createAcpProvider(host.processes, config);
    expect(provider.id).toBe('gemini');
    expect(provider.name).toBe('Gemini');
    expect(provider.readLimit).toBe('machine');
    expect(await provider.detect()).toEqual({ found: true, signedIn: true });

    const without: HostProcesses = { ...host.processes, startAcp: undefined };
    const elsewhere = createAcpProvider(without, config);
    expect((await elsewhere.detect()).found).toBe(false);
    const events: AgentEvent[] = [];
    for await (const event of elsewhere.run(request, tools, new AbortController().signal)) {
      events.push(event);
    }
    expect(events.at(-1)?.type).toBe('error');
    expect(plugin.manifest.id).toBe('redlines.agent-acp');
  });
});

describe('OpenClaw’s bridge', () => {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;
  const bridgeConfig = {
    id: 'moby',
    name: 'Moby',
    command: '/opt/homebrew/bin/openclaw',
    args: ['acp', '--url', 'wss://gateway.example.org', '--token-file', '/Users/ada/.moby-token'],
    bridge: { agent: 'moby' },
  };
  const asked: AgentRequest = {
    ...request,
    prompt: 'The request.',
    systemPrompt: 'You have no tools.',
    author: { handle: 'moby-bo', name: 'Moby', for: 'bo' },
  };

  /**
   * A bridge as OpenClaw's: it rejects a session that names an MCP server, with the words only in
   * `data.details`, as the SDK sends them, and otherwise opens a session and answers the prompt in
   * pieces.
   */
  function bridgeThat(
    onPrompt: (message: Message, agent: Agent) => void,
    seen: { meta?: unknown; prompt?: Message } = {},
  ) {
    return (message: Message, agent: Agent) => {
      if (message.method === 'initialize') {
        agent.say(answer(message.id, { protocolVersion: 1, agentInfo: { name: 'openclaw-acp' } }));
      } else if (message.method === 'session/new') {
        const servers = message.params?.['mcpServers'];
        if (Array.isArray(servers) && servers.length > 0) {
          agent.say({
            jsonrpc: '2.0',
            id: message.id,
            error: {
              code: -32603,
              message: 'Internal error',
              data: {
                details:
                  'ACP bridge mode does not support per-session MCP servers. Configure MCP on the OpenClaw gateway or agent instead.',
              },
            },
          });
          return;
        }
        const meta = message.params?.['_meta'];
        // As OpenClaw's bridge reads `_meta.sessionLabel`: the name of a session that is there
        // already (translator.ts, `resolveSessionKeyFromMeta`), looked up before the key is looked
        // at. No session of this fake has a label, so a label ends the run.
        if (isObject(meta) && typeof meta['sessionLabel'] === 'string') {
          agent.say({
            jsonrpc: '2.0',
            id: message.id,
            error: {
              code: -32603,
              message: 'Internal error',
              data: { details: `No session found with label: ${meta['sessionLabel']}` },
            },
          });
          return;
        }
        seen.meta = meta;
        agent.say(answer(message.id, { sessionId: 's1' }));
      } else if (message.method === 'session/prompt') {
        seen.prompt = message;
        onPrompt(message, agent);
      }
    };
  }

  async function run(
    host: ReturnType<typeof fakeHost>,
    options: { request?: AgentRequest; config?: typeof bridgeConfig } = {},
  ) {
    const provider = createAcpProvider(host.processes, options.config ?? bridgeConfig, {
      emptyFolder: () => Promise.resolve('/var/folders/T/redlines-run.x'),
      removeFolder: () => Promise.resolve(),
    });
    const events: AgentEvent[] = [];
    for await (const event of provider.run(
      options.request ?? asked,
      tools,
      new AbortController().signal,
    )) {
      events.push(event);
    }
    return events;
  }

  it.each([
    // The token Redlines holds for the Gateway, or the pairing: Check Connection…, at its sheet.
    ['Unauthorized', 'Moby stopped: it didn’t accept the token.', 'refused'],
    ['invalid or expired token', 'Moby stopped: it didn’t accept the token.', 'refused'],
    ['pairing required', 'Moby stopped: this Mac isn’t paired with it yet.', 'refused'],
    [
      'connect ECONNREFUSED 10.0.0.5:18789',
      'Moby stopped: the connection was refused.',
      'unreachable',
    ],
  ])('reads "%s" as its connection’s (#1929)', async (raw, message, cause) => {
    const host = fakeHost(
      bridgeThat((prompt, agent) =>
        agent.say({ jsonrpc: '2.0', id: prompt.id, error: { code: -32603, message: raw } }),
      ),
    );
    expect((await run(host)).at(-1)).toEqual({ type: 'error', message, cause });
  });

  it('has no toolbox, which an agent of any other kind has', () => {
    const processes = fakeHost(() => {}).processes;
    expect(createAcpProvider(processes, bridgeConfig)).toMatchObject({ toolbox: false });
    expect(createAcpProvider(processes, config)).not.toHaveProperty('toolbox');
    expect(createAcpProvider(processes, bridgeConfig).readLimit).toBe('machine');
  });

  it('names the relay of its tools in the session of a Gateway run, and in no other', () => {
    const processes = fakeHost(() => {}).processes;
    expect(createAcpProvider(processes, { ...bridgeConfig, gateway: true })).toMatchObject({
      toolbox: false,
      nodeTools: true,
    });
    expect(createAcpProvider(processes, bridgeConfig)).not.toHaveProperty('nodeTools');
    expect(bridgeSessionMessage('/p', 'k')).toMatchObject({
      params: { mcpServers: [], _meta: { sessionKey: 'k' } },
    });
    expect(bridgeSessionMessage('/p', 'k', '/tmp/rl-1-0/s')).toMatchObject({
      params: { mcpServers: [], _meta: { sessionKey: 'k', tools: '/tmp/rl-1-0/s' } },
    });
  });

  it('opens a session of its own for the document, with no MCP server, and no folder put in the prompt', async () => {
    const seen: { meta?: unknown; prompt?: Message } = {};
    const host = fakeHost(
      bridgeThat(
        (message, agent) => agent.say(answer(message.id, { stopReason: 'end_turn' })),
        seen,
      ),
    );
    const events = await run(host);
    const key = sessionOf({ agent: 'moby' }, asked);
    // The key only: a label would name a session that has to be there already.
    expect(host.sent[1]?.params).toEqual({
      cwd: '/p',
      mcpServers: [],
      _meta: { sessionKey: key },
    });
    expect(seen.meta).toEqual({ sessionKey: key });
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(key).toMatch(/^agent:moby:redlines-[0-9a-f]{16}$/);
    expect(host.sent[2]?.params).toEqual({
      sessionId: 's1',
      prompt: [
        { type: 'text', text: 'You have no tools.' },
        { type: 'text', text: 'The request.' },
      ],
      _meta: { prefixCwd: false },
    });
    // The messages are the functions that the host's rule is held to.
    expect(host.sent[1]).toEqual(bridgeSessionMessage('/p', sessionOf({ agent: 'moby' }, asked)));
    expect(host.sent[2]).toEqual(bridgePromptMessage('s1', asked));
  });

  it('answers with what the agent said last, which the run posts as the reply', async () => {
    const host = fakeHost(
      bridgeThat((message, agent) => {
        agent.say(update('agent_message_chunk', { content: { type: 'text', text: 'Cut it ' } }));
        agent.say(
          update('agent_message_chunk', { content: { type: 'text', text: 'by 12 words.' } }),
        );
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
    );
    const events = await run(host);
    expect(events.at(-1)).toEqual({ type: 'done', finalText: 'Cut it by 12 words.' });
    // Nothing of a toolbox is in what went to the agent.
    expect(JSON.stringify(host.sent)).not.toContain('--relay');
    expect(JSON.stringify(host.sent)).not.toContain('"redlines"');
  });

  it('says a turn the Gateway cut short is a failure, not a reply', async () => {
    const host = fakeHost(
      bridgeThat((message, agent) => {
        agent.say(update('agent_message_chunk', { content: { type: 'text', text: 'Partly ' } }));
        // How the bridge says it (translator.prompt-stream.ts): a message of the agent's own.
        agent.say(
          update('agent_message_chunk', {
            content: {
              type: 'text',
              text: '[OpenClaw interruption] The Gateway disconnected before OpenClaw could confirm whether this message was accepted, so its final outcome is unknown. Check the session before retrying.',
            },
          }),
        );
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }),
    );
    const events = await run(host);
    expect(events.at(-1)).toEqual({
      type: 'error',
      message:
        'Moby stopped: the Gateway disconnected before it could confirm the message was accepted; check the session before retrying.',
      cause: 'unreachable',
    });
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('takes the bridge’s interruption notice only from the bridge', async () => {
    // Any other agent that writes those words is answering; they are its reply.
    const host = fakeHost((message, agent) => {
      if (message.method === 'initialize') {
        agent.say(answer(message.id, { protocolVersion: 1 }));
      } else if (message.method === 'session/new') {
        agent.say(answer(message.id, { sessionId: 's1' }));
      } else if (message.method === 'session/prompt') {
        agent.say(
          update('agent_message_chunk', {
            content: { type: 'text', text: '[OpenClaw interruption] is what the log said.' },
          }),
        );
        agent.say(answer(message.id, { stopReason: 'end_turn' }));
      }
    });
    const provider = createAcpProvider(host.processes, config, {
      emptyFolder: () => Promise.resolve('/var/folders/T/redlines-run.x'),
      removeFolder: () => Promise.resolve(),
    });
    const events: AgentEvent[] = [];
    for await (const event of provider.run(asked, tools, new AbortController().signal)) {
      events.push(event);
    }
    expect(events.at(-1)).toEqual({
      type: 'done',
      finalText: '[OpenClaw interruption] is what the log said.',
    });
  });

  it('says where to name the agent when the Gateway has more than one (#401)', async () => {
    const inner = bridgeThat(() => {});
    const host = fakeHost((message, agent) => {
      if (message.method !== 'session/new') return inner(message, agent);
      agent.say({
        jsonrpc: '2.0',
        id: message.id,
        error: {
          code: -32603,
          message: 'Internal error',
          data: {
            details: 'Use an agent-prefixed session key or select an agent explicitly',
          },
        },
      });
    });
    const provider = createAcpProvider(host.processes, bridgeConfig, {
      emptyFolder: () => Promise.resolve('/var/folders/T/redlines-run.x'),
      removeFolder: () => Promise.resolve(),
    });
    const events: AgentEvent[] = [];
    for await (const event of provider.run(asked, tools, new AbortController().signal)) {
      events.push(event);
    }
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringContaining(
        'Name the agent when you add it, in Preferences › Agents.',
      ) as string,
    });
  });

  it('says why the bridge failed, from the words it keeps in `data`', async () => {
    // A session that names the toolbox, as the provider of any other agent would write it.
    const host = fakeHost(bridgeThat(() => {}));
    const provider = createAcpProvider(host.processes, { ...bridgeConfig, bridge: undefined });
    const events: AgentEvent[] = [];
    for await (const event of provider.run(asked, tools, new AbortController().signal)) {
      events.push(event);
    }
    expect(events.at(-1)).toEqual({
      type: 'error',
      message:
        'Moby couldn’t open a session: it doesn’t take tools from Redlines for a session; set them up at the Gateway.',
      cause: 'unsupported',
    });
  });

  it('keeps one session for a thread and gives every other thread its own', () => {
    const bridge = { agent: 'moby' };
    const path = '/Users/ada/notes/plan.md';
    const one = sessionOf(bridge, { documentPath: path, thread: 'c1' });
    expect(sessionOf(bridge, { documentPath: path, thread: 'c1' })).toBe(one);
    // Another thread of the same document is another session: a prompt to a session ends the one
    // running in it, so two threads at once must not share one.
    expect(sessionOf(bridge, { documentPath: path, thread: 'c9' })).not.toBe(one);
    expect(
      sessionOf(bridge, { documentPath: '/Users/ada/notes/plan-b.md', thread: 'c1' }),
    ).not.toBe(one);
    // A document that was never saved has no path: its thread is all there is to tell it by.
    const untitled = sessionOf(bridge, { thread: 'c1' });
    expect(sessionOf(bridge, { thread: 'c1' })).toBe(untitled);
    expect(sessionOf(bridge, { thread: 'c2' })).not.toBe(untitled);
    expect(untitled).not.toBe(one);
    // A path and a thread don't run together: 'a' + 'bc' is not 'ab' + 'c'.
    expect(sessionOf(bridge, { documentPath: '/a', thread: 'bc' })).not.toBe(
      sessionOf(bridge, { documentPath: '/ab', thread: 'c' }),
    );
  });

  it('never puts a path, or a character that isn’t plain, in the session’s key', () => {
    const path = '/Users/ada/Secret Plans/Quarterly “plan” 🙂 – final.md';
    const key = sessionOf({}, { documentPath: path, thread: 'c1' });
    expect(key).toMatch(/^redlines-[0-9a-f]{16}$/);
  });

  it('names the agent in the key only when the person gave one', () => {
    const named = sessionOf({ agent: 'main' }, request);
    const unnamed = sessionOf({}, request);
    expect(named).toBe(`agent:main:${unnamed}`);
    expect(unnamed).toMatch(/^redlines-[0-9a-f]{16}$/);
  });
});
