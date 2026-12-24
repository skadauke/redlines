import { readFileSync } from 'node:fs';
import { NETWORK_GRACE_MS, type RunReach } from '@redlines/agent-process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentEvent,
  AgentRequest,
  HostProcesses,
  McpEndpoint,
  ProcessSpec,
} from '@redlines/plugin-api';
import {
  claudeArgs,
  claudeDenies,
  createClaudeProvider,
  INSTALL_COMMAND,
  newClaudeState,
  parseClaudeEvents,
  parseClaudeLine,
  plugin,
} from './index.ts';

const endpoint: McpEndpoint = {
  command: '/Applications/Redlines.app/Contents/MacOS/redlines',
  args: ['mcp', '--relay', '/tmp/rl/s.sock'],
};
const author = { handle: 'claude-bo', name: 'Claude', for: 'bo' };
const folderRequest: AgentRequest = {
  prompt: 'Fix the spelling.',
  systemPrompt: 'Write like a margin comment.',
  thread: 't1',
  documentPath: '/p/doc.md',
  folder: '/p',
  scope: 'folder',
  author,
};
const documentRequest: AgentRequest = { ...folderRequest, scope: 'document' };

function valueOf(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
}

function fixture(name: string): string[] {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return readFileSync(url, 'utf8').split('\n').filter(Boolean);
}

function eventsOf(lines: string[]): AgentEvent[] {
  const state = newClaudeState();
  return lines.flatMap((line) => {
    const event = parseClaudeLine(line, state);
    return event ? [event] : [];
  });
}

function toolUse(name: string, input: unknown): string {
  return JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
  });
}

interface FakeOptions {
  which?: string | null;
  exec?: (program: string, args: string[]) => { code: number | null; stdout: string };
  /** The program's lines; a number is a wait, in milliseconds, before the next. */
  lines?: (string | number)[];
  code?: number | null;
  stderr?: string;
  hang?: boolean;
}

function fakeProcesses(options: FakeOptions = {}) {
  const calls: string[] = [];
  const specs: ProcessSpec[] = [];
  let stopped = 0;
  const processes: HostProcesses = {
    which(program) {
      calls.push(`which ${program}`);
      return Promise.resolve(options.which === undefined ? '/usr/local/bin/claude' : options.which);
    },
    exec(program, args) {
      calls.push(`exec ${program} ${args.join(' ')}`);
      return Promise.resolve((options.exec ?? (() => ({ code: 0, stdout: '' })))(program, args));
    },
    start(spec) {
      calls.push(`start ${spec.program}`);
      specs.push(spec);
      let release: () => void = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      let killed = false;
      // A program ends after its last line: with waits among its lines, not before them.
      const waits = (options.lines ?? []).some((line) => typeof line === 'number');
      let written: () => void = () => {};
      const allWritten = new Promise<void>((resolve) => (written = resolve));
      if (!waits) written();
      return Promise.resolve({
        lines: (async function* () {
          for (const line of options.lines ?? []) {
            if (typeof line === 'number') {
              await new Promise((resolve) => setTimeout(resolve, line));
              if (killed) return;
            } else yield line;
          }
          written();
          if (options.hang) await released;
        })(),
        ended: (async () => {
          await Promise.race([allWritten, released]);
          if (options.hang) await released;
          return { code: killed ? null : (options.code ?? 0), stderr: options.stderr ?? '' };
        })(),
        stop() {
          stopped += 1;
          killed = true;
          release();
        },
        logPath: '/logs/run.jsonl',
      });
    },
  };
  return { processes, calls, specs, stopped: () => stopped };
}

async function collect(iterable: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

describe('claudeArgs at This folder and my home folder', () => {
  const home = '/Users/ada';
  const roots = [
    '/Users/ada/Documents',
    '/Users/ada/code',
    '/Users/ada/Library/CloudStorage',
    '/Volumes/Backup/Notes',
  ];
  const wide: AgentRequest = {
    ...folderRequest,
    scope: 'everything',
    homeFolder: home,
    homeRoots: roots,
  };
  const args = claudeArgs(wide, endpoint);

  it('passes a listed model on, and leaves an unlisted one to Claude Code (#530)', () => {
    const at = (model?: string) => {
      const line = claudeArgs({ ...wide, ...(model ? { model } : {}) }, endpoint);
      return line.indexOf('--model') < 0 ? null : line[line.indexOf('--model') + 1];
    };
    expect(at('opus')).toBe('opus');
    expect(at('haiku')).toBe('haiku');
    expect(at('--dangerously-skip-permissions')).toBeNull();
    expect(at()).toBeNull();
  });

  it('grants each folder the host lists, after --restricted and before anything else', () => {
    const at = args.indexOf('--restricted');
    expect(args.slice(at, at + 1 + roots.length * 2 + 1)).toEqual([
      '--restricted',
      ...roots.flatMap((root) => ['--add-dir', root]),
      '--disable-slash-commands',
    ]);
    // Nothing else is granted: not the home folder itself, not a hidden one, not Library.
    const granted = args.flatMap((arg, i) => (args[i - 1] === '--add-dir' ? [arg] : []));
    expect(granted).toEqual(roots);
    expect(granted).not.toContain(home);
    expect(args.filter((arg) => arg === '--add-dir')).toHaveLength(roots.length);
  });

  it('keeps every other door shut, as at This folder', () => {
    const folder = claudeArgs(folderRequest, endpoint);
    const without = (line: string[]) =>
      line.filter((arg, i) => arg !== '--add-dir' && line[i - 1] !== '--add-dir');
    // The same line but for the grants, the skills flag and the settings.
    expect(valueOf(args, '--tools')).toBe('Read,Grep,Glob,WebSearch,WebFetch');
    expect(valueOf(args, '--allowedTools')).toBe(valueOf(folder, '--allowedTools'));
    expect(valueOf(args, '--allowedTools')).not.toMatch(/(^|,)(Read|Grep|Glob|Bash)(,|$)/);
    expect(valueOf(args, '--permission-mode')).toBe('dontAsk');
    expect(valueOf(args, '--mcp-config')).toBe(valueOf(folder, '--mcp-config'));
    expect(args).toContain('--strict-mcp-config');
    expect(without(args).filter((arg) => !folder.includes(arg))).toEqual([
      '--disable-slash-commands',
      valueOf(args, '--settings'),
    ]);
    expect(args.at(-2)).toBe('--');
  });

  it('denies .env files anywhere, and hidden files and folders below the home folder', () => {
    const settings = JSON.parse(valueOf(args, '--settings') ?? '') as {
      disableAllHooks: boolean;
      permissions: { deny: string[] };
    };
    expect(settings.disableAllHooks).toBe(true);
    expect(settings.permissions.deny).toEqual(claudeDenies(home, roots));
    expect(claudeDenies(home, roots)).toEqual([
      'Read(//**/.env)',
      'Read(//**/.env.*)',
      'Read(//**/*.env)',
      'Read(//Users/ada/**/.*)',
      'Read(//Users/ada/**/.*/**)',
      // A folder a link leads to outside the home folder: its hidden names are left out too.
      'Read(//Volumes/Backup/Notes/**/.*)',
      'Read(//Volumes/Backup/Notes/**/.*/**)',
    ]);
    // Written as the Rust side writes it, with its keys in this order and no spaces.
    expect(valueOf(args, '--settings')).toBe(
      '{"disableAllHooks":true,"permissions":{"deny":["Read(//**/.env)","Read(//**/.env.*)","Read(//**/*.env)","Read(//Users/ada/**/.*)","Read(//Users/ada/**/.*/**)","Read(//Volumes/Backup/Notes/**/.*)","Read(//Volumes/Backup/Notes/**/.*/**)"]}}',
    );
  });

  it('writes a rule for each base once, and never with a closing slash', () => {
    // A closing slash would make `///Users/ada//**/.*`, which names nothing.
    expect(
      claudeDenies('/Users/ada/', ['/Users/ada/code/', '/Volumes/Backup/', '/Volumes/Backup/x']),
    ).toEqual([
      'Read(//**/.env)',
      'Read(//**/.env.*)',
      'Read(//**/*.env)',
      'Read(//Users/ada/**/.*)',
      'Read(//Users/ada/**/.*/**)',
      'Read(//Volumes/Backup/**/.*)',
      'Read(//Volumes/Backup/**/.*/**)',
    ]);
    expect(claudeDenies('/Users/ada')).toHaveLength(5);
  });

  it('is the folder’s line where the request names no home folder, or none to grant', () => {
    const folder = claudeArgs(folderRequest, endpoint);
    expect(claudeArgs({ ...folderRequest, scope: 'everything' }, endpoint)).toEqual(folder);
    expect(
      claudeArgs(
        { ...folderRequest, scope: 'everything', homeFolder: home, homeRoots: [] },
        endpoint,
      ),
    ).toEqual(folder);
    // And a folder at another scope with the home named is not given it.
    expect(claudeArgs({ ...wide, scope: 'folder' }, endpoint)).toEqual(folder);
    expect(claudeArgs({ ...wide, scope: 'document' }, endpoint)).toEqual(
      claudeArgs(documentRequest, endpoint),
    );
  });
});

describe('claudeArgs', () => {
  it('passes the flags that keep a run safe', () => {
    const args = claudeArgs(folderRequest, endpoint);
    expect(args).toEqual(
      expect.arrayContaining([
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--permission-mode',
        'dontAsk',
        '--strict-mcp-config',
        '--restricted',
      ]),
    );
    expect(valueOf(args, '--output-format')).toBe('stream-json');
    expect(valueOf(args, '--permission-mode')).toBe('dontAsk');
    expect(valueOf(args, '--tools')).toBe('Read,Grep,Glob,WebSearch,WebFetch');
    expect(valueOf(args, '--settings')).toBe('{"disableAllHooks":true}');
    expect(args).not.toContain('--bare');
    expect(args).not.toContain('--setting-sources');
  });

  it('carries the prompt, the voice and the toolbox', () => {
    const args = claudeArgs(folderRequest, endpoint);
    expect(args.at(-2)).toBe('--');
    expect(args.at(-1)).toBe('Fix the spelling.');
    expect(args.filter((arg) => arg === '-p')).toHaveLength(1);
    expect(valueOf(args, '--append-system-prompt')).toBe('Write like a margin comment.');
    expect(JSON.parse(valueOf(args, '--mcp-config') ?? '')).toEqual({
      mcpServers: { redlines: { command: endpoint.command, args: endpoint.args } },
    });
  });

  it('allows the six toolbox tools and the picture of an Alt Text request, and nothing else', () => {
    const allowed = (valueOf(claudeArgs(folderRequest, endpoint), '--allowedTools') ?? '').split(
      ',',
    );
    expect(allowed).toEqual(
      ['view', 'read_thread', 'str_replace', 'comment', 'reply', 'status', 'view_image'].map(
        (tool) => `mcp__redlines__${tool}`,
      ),
    );
  });

  it('never allows a bare Read, which would reach outside the folder', () => {
    expect(valueOf(claudeArgs(folderRequest, endpoint), '--allowedTools')).not.toMatch(
      /(^|,)Read(,|$)/,
    );
  });

  it('gives no read tools at This document, and only the web tools to reach for', () => {
    expect(valueOf(claudeArgs(documentRequest, endpoint), '--tools')).toBe('WebSearch,WebFetch');
  });

  // #529: the web tools are always on the list, so that an agent can reach for one, and they are
  // allowed only when the run may use the web; `dontAsk` refuses them otherwise.
  it('allows the web tools only for a run that may use the web', () => {
    const off = (valueOf(claudeArgs(folderRequest, endpoint), '--allowedTools') ?? '').split(',');
    expect(off).not.toContain('WebSearch');
    expect(off).not.toContain('WebFetch');
    const on = valueOf(claudeArgs({ ...folderRequest, web: true }, endpoint), '--allowedTools');
    expect(on?.split(',')).toEqual([...off, 'WebSearch', 'WebFetch']);
    expect(valueOf(claudeArgs({ ...folderRequest, web: true }, endpoint), '--tools')).toBe(
      'Read,Grep,Glob,WebSearch,WebFetch',
    );
  });
});

describe('the web (#529)', () => {
  const call = (name: string) =>
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'u1', name, input: {} }] },
    });
  const result = JSON.stringify({ type: 'result', subtype: 'success', result: 'Done.' });

  it('says an agent reached for the web when the run may not use it', () => {
    const state = newClaudeState();
    expect(parseClaudeLine(call('WebSearch'), state)).toEqual({
      type: 'web',
      allowed: false,
      text: 'Searching the web',
    });
    expect(parseClaudeLine(call('WebFetch'), state)).toEqual({
      type: 'web',
      allowed: false,
      text: 'Reading a web page',
    });
    expect(parseClaudeLine(result, state)).toEqual({ type: 'done', finalText: 'Done.' });
  });

  it('says the web was used, and marks the answer, when the run may use it', () => {
    const state = newClaudeState(undefined, true);
    expect(parseClaudeLine(call('WebSearch'), state)).toEqual(
      expect.objectContaining({ type: 'web', allowed: true }),
    );
    expect(parseClaudeLine(result, state)).toEqual({ type: 'done', finalText: 'Done.', web: true });
  });
});

describe('parseClaudeLine', () => {
  it('says what a read tool is reading', () => {
    const state = newClaudeState();
    expect(parseClaudeLine(toolUse('Read', { file_path: '/p/src/importer.ts' }), state)).toEqual({
      type: 'status',
      text: 'Reading importer.ts',
    });
    expect(parseClaudeLine(toolUse('Grep', { pattern: 'x' }), state)).toEqual({
      type: 'status',
      text: 'Searching',
    });
  });

  it('keeps a status line within 40 characters', () => {
    const event = parseClaudeLine(
      toolUse('Read', { file_path: `/p/${'a'.repeat(80)}.ts` }),
      newClaudeState(),
    );
    expect(event?.type === 'status' && event.text.length).toBeLessThanOrEqual(40);
  });

  it('says Thinking… for a thinking block', () => {
    const line = JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'thinking', thinking: 'hm' }] },
    });
    expect(parseClaudeLine(line, newClaudeState())).toEqual({ type: 'status', text: 'Thinking…' });
  });

  it('leaves the status tool to the relay', () => {
    expect(
      parseClaudeLine(toolUse('mcp__redlines__status', { text: 'Reading' }), newClaudeState()),
    ).toBeNull();
  });

  it('turns the stream of a successful run into statuses and one done', () => {
    const events = eventsOf(fixture('scripted-toolbox-only.jsonl'));
    expect(events.at(-1)).toEqual({ type: 'done', finalText: 'Done.' });
    expect(events.filter((event) => !['status', 'web'].includes(event.type))).toHaveLength(1);
  });

  it('reads a real folder run', () => {
    const events = eventsOf(fixture('scripted-folder-run.jsonl'));
    expect(events.some((event) => event.type === 'status' && /^Reading /.test(event.text))).toBe(
      true,
    );
    expect(events.at(-1)?.type).toBe('done');
  });

  it('is not troubled by a refused read, an unknown event or a line that is not JSON', () => {
    const state = newClaudeState();
    const denied = JSON.stringify({
      type: 'system',
      subtype: 'permission_denied',
      tool_name: 'Read',
      message: 'outside',
    });
    expect(parseClaudeLine(denied, state)).toBeNull();
    expect(parseClaudeLine('{"type":"system","subtype":"ui_invalidate"}', state)).toBeNull();
    expect(parseClaudeLine('{"type":"brand_new"}', state)).toBeNull();
    expect(parseClaudeLine('not json', state)).toBeNull();
    expect(parseClaudeLine('', state)).toBeNull();
    expect(parseClaudeLine('[1]', state)).toBeNull();
    expect(eventsOf(fixture('scripted-dontask-denials.jsonl')).at(-1)?.type).toBe('done');
  });

  it('counts an is_error result as a failure, though its subtype says success', () => {
    const line = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Something broke',
    });
    expect(parseClaudeLine(line, newClaudeState())).toEqual({
      type: 'error',
      // What Claude Code wrote is never the line's words (review of #1929): the log has it.
      message: 'Claude stopped. Show log has what it said.',
    });
  });

  it('turns an expired sign-in into the sign-in line', () => {
    const events = eventsOf(fixture('real-sign-in-expired.jsonl')).filter(
      (event) => event.type !== 'status',
    );
    // What to do about it is the line's button, never a command to type (#1878).
    expect(events).toEqual([
      { type: 'error', message: "Claude isn't signed in.", cause: 'signed-out' },
    ]);
  });

  it.each([
    ['401', 'authentication_failed', "Claude isn't signed in.", 'signed-out'],
    ['429', 'rate_limit', 'Claude has hit its usage limit.', 'limit'],
    ['500', 'server_error', "Claude's service had an error.", 'busy'],
    ['529', 'overloaded', 'Claude is overloaded right now.', 'busy'],
  ])('maps a %s retry (%s) to one line, with its cause', (status, kind, message, cause) => {
    const lines = fixture(`scripted-retry-${status}.jsonl`);
    const retry = lines.find((line) => line.includes('api_retry')) ?? '';
    expect(retry).toContain(kind);
    expect(parseClaudeLine(retry, newClaudeState())).toEqual({ type: 'error', message, cause });
    expect(eventsOf(lines).at(-1)).toEqual({ type: 'error', message, cause });
  });

  it.each([
    'There’s an issue with the selected model (opus). It may not exist or you may not have access to it.',
    'API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-nope"}}',
    'The model claude-nope does not exist.',
  ])(
    'says a model that isn’t offered is the model, which the line can choose again: %s',
    (text) => {
      const line = JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: true,
        result: text,
      });
      expect(parseClaudeLine(line, newClaudeState())).toEqual({
        type: 'error',
        message: "Claude can't use the model that was chosen.",
        cause: 'model',
      });
    },
  );

  it('counts a toolbox that is not connected as a failure', () => {
    const events = eventsOf(fixture('scripted-toolbox-wont-start.jsonl'));
    expect(events[0]).toEqual({
      type: 'error',
      message: "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
      cause: 'tools',
    });
  });

  it('accepts a connected toolbox', () => {
    const [init] = fixture('scripted-toolbox-only.jsonl');
    expect(parseClaudeLine(init ?? '', newClaudeState())).toEqual({
      type: 'status',
      text: 'Thinking…',
    });
  });
});

describe('a read the agent could not make', () => {
  const home = {
    scope: 'everything' as const,
    folder: '/Users/ada/code/redlines',
    homeRoots: ['/Users/ada/Documents', '/Users/ada/code'],
  };

  /** The reading call, and what came of it. */
  function refused(tool: string, input: unknown, words: string, id = 'toolu_9') {
    const ask = JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: tool, input }] },
    });
    const answer = JSON.stringify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: words }],
      },
    });
    return [ask, answer];
  }

  const run = (lines: string[], reach: RunReach = home) => {
    const state = newClaudeState(reach);
    return lines.map((line) => parseClaudeLine(line, state));
  };

  it('says macOS privacy for a refused read in a folder macOS asks about', () => {
    const lines = refused(
      'Read',
      { file_path: '/Users/ada/Documents/plan.md' },
      "EPERM: operation not permitted, open '/Users/ada/Documents/plan.md'",
    );
    expect(run(lines)).toEqual([
      { type: 'status', text: 'Reading plan.md' },
      {
        type: 'status',
        text: 'Couldn’t read plan.md',
        blocked: { path: '/Users/ada/Documents/plan.md', cause: 'privacy', place: 'Documents' },
      },
    ]);
  });

  it('reports every refused read of a message, not the first only', () => {
    const calls = JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'a',
            name: 'Read',
            input: { file_path: '/Users/ada/Documents/one.md' },
          },
          {
            type: 'tool_use',
            id: 'b',
            name: 'Read',
            input: { file_path: '/Users/ada/Documents/two.md' },
          },
        ],
      },
    });
    const results = JSON.stringify({
      type: 'user',
      message: {
        content: ['a', 'b'].map((id) => ({
          type: 'tool_result',
          tool_use_id: id,
          is_error: true,
          content: 'EPERM: operation not permitted',
        })),
      },
    });
    const state = newClaudeState(home);
    parseClaudeEvents(calls, state);
    expect(parseClaudeEvents(results, state)).toMatchObject([
      { blocked: { path: '/Users/ada/Documents/one.md' } },
      { blocked: { path: '/Users/ada/Documents/two.md' } },
    ]);
  });

  it('names a search of a folder by the folder, and the agent’s settings for a denial inside its reach', () => {
    const search = refused(
      'Grep',
      { pattern: 'ship', path: '/Users/ada/code/other' },
      "Permission to use Grep has been denied because Claude Code is running in don't ask mode.",
    );
    expect(run(search)[1]).toMatchObject({
      blocked: { path: '/Users/ada/code/other', cause: 'settings' },
    });
  });

  it('says nothing for a refusal outside what the agent may read, or of a file at the home scope that is left out', () => {
    const outside = refused('Read', { file_path: '/Users/ada/.ssh/id_rsa' }, 'denied', 'toolu_1');
    expect(run(outside)[1]).toBeNull();
    const hidden = refused(
      'Read',
      { file_path: '/Users/ada/code/app/.env' },
      "Permission to use Read has been denied because Claude Code is running in don't ask mode.",
    );
    expect(run(hidden)[1]).toBeNull();
    // At This folder, nothing is left out on purpose: a hidden file refused there is news.
    const atFolder = { scope: 'folder' as const, folder: '/Users/ada/code/app' };
    expect(run(hidden, atFolder)[1]).toMatchObject({ blocked: { cause: 'settings' } });
  });

  it('says nothing for a call that did not fail, a call it never saw, or a run it knows nothing of', () => {
    const [ask, answer] = refused('Read', { file_path: '/Users/ada/Documents/a.md' }, 'EPERM');
    const fine = (answer ?? '').replace('"is_error":true', '"is_error":false');
    expect(run([ask ?? '', fine])[1]).toBeNull();
    expect(run([answer ?? ''])[0]).toBeNull();
    const state = newClaudeState();
    parseClaudeLine(ask ?? '', state);
    expect(parseClaudeLine(answer ?? '', state)).toBeNull();
  });

  it('is told of by the provider, from the request it runs', async () => {
    const [ask, answer] = refused(
      'Read',
      { file_path: '/Users/ada/Documents/plan.md' },
      'EPERM: operation not permitted, open x',
    );
    const done = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'ok',
    });
    const fake = fakeProcesses({ lines: [ask ?? '', answer ?? '', done] });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder: () => Promise.resolve('/tmp/e') }).run(
        {
          ...folderRequest,
          scope: 'everything',
          folder: '/Users/ada/code/redlines',
          homeRoots: ['/Users/ada/Documents'],
        },
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.find((event) => event.type === 'status' && event.blocked)).toMatchObject({
      blocked: { path: '/Users/ada/Documents/plan.md', cause: 'privacy' },
    });
  });
});

describe('detect', () => {
  const version = (stdout = '2.1.318 (Claude Code)\n') => ({ code: 0, stdout });

  it('says when Claude Code is not installed', async () => {
    const { processes } = fakeProcesses({ which: null });
    const state = await createClaudeProvider(processes).detect();
    expect(state.found).toBe(false);
    expect(!state.found && state.help).toMatch(/install/i);
  });

  it('is signed in when auth status says so', async () => {
    const { processes } = fakeProcesses({
      exec: (_, args) =>
        args[0] === '--version'
          ? version()
          : { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' },
    });
    expect(await createClaudeProvider(processes).detect()).toEqual({
      found: true,
      signedIn: true,
      version: '2.1.318',
      path: '/usr/local/bin/claude',
    });
  });

  it('is signed out on exit code 1', async () => {
    const { processes } = fakeProcesses({
      exec: (_, args) =>
        args[0] === '--version' ? version() : { code: 1, stdout: '{"loggedIn":false}' },
    });
    expect(await createClaudeProvider(processes).detect()).toEqual({
      found: true,
      signedIn: false,
      reason: 'signed-out',
      version: '2.1.318',
      path: '/usr/local/bin/claude',
      help: 'Run `claude auth login`.',
    });
  });

  it('is signed out on loggedIn false, whatever the exit code', async () => {
    const { processes } = fakeProcesses({
      exec: (_, args) =>
        args[0] === '--version' ? version() : { code: 0, stdout: '{"loggedIn":false}' },
    });
    const state = await createClaudeProvider(processes).detect();
    expect(state).toMatchObject({ found: true, signedIn: false, help: 'Run `claude auth login`.' });
  });

  it('says so when the version is older than 2.1.318', async () => {
    const { processes } = fakeProcesses({ exec: () => version('2.1.201 (Claude Code)') });
    const state = await createClaudeProvider(processes).detect();
    expect(state).toMatchObject({
      found: true,
      signedIn: false,
      reason: 'too-old',
      version: '2.1.201',
    });
    expect(state.found && state.help).toMatch(/2\.1\.318/);
  });

  it('asks a Claude that is too old whether it is signed in, and says where it is', async () => {
    const signedOut = (stdout: string, code = 1) => ({ code, stdout });
    const ask = (status: { code: number; stdout: string }) =>
      createClaudeProvider(
        fakeProcesses({
          exec: (_, args) => (args[0] === '--version' ? version('2.1.201 (Claude Code)') : status),
        }).processes,
      ).detect();
    expect(await ask({ code: 0, stdout: '{"loggedIn":true}' })).toMatchObject({
      reason: 'too-old',
      path: '/usr/local/bin/claude',
      account: 'signed-in',
    });
    expect(await ask(signedOut('{"loggedIn":false}'))).toMatchObject({ account: 'signed-out' });
    // An older Claude that doesn't know `auth` fails the question and prints no JSON: no claim.
    expect(await ask(signedOut(''))).not.toHaveProperty('account');
  });
});

describe('run', () => {
  const emptyFolder = () => Promise.resolve('/tmp/empty-1');

  it('runs in the folder', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-only.jsonl'), code: 0 });
    const provider = createClaudeProvider(fake.processes, { emptyFolder });
    const events = await collect(
      provider.run(folderRequest, endpoint, new AbortController().signal),
    );
    const spec = fake.specs[0];
    expect(spec?.program).toBe('/usr/local/bin/claude');
    expect(spec?.cwd).toBe('/p');
    expect(spec?.log).toEqual({ agent: 'claude', thread: 't1', document: '/p/doc.md' });
    expect(events.at(-1)).toEqual({ type: 'done', finalText: 'Done.' });
  });

  it('writes the version detect found in the log', async () => {
    const fake = fakeProcesses({
      lines: fixture('scripted-toolbox-only.jsonl'),
      exec: (_, args) =>
        args[0] === '--version'
          ? { code: 0, stdout: '2.1.318 (Claude Code)\n' }
          : { code: 0, stdout: '{"loggedIn":true}' },
    });
    const provider = createClaudeProvider(fake.processes, { emptyFolder });
    await provider.detect();
    await collect(provider.run(folderRequest, endpoint, new AbortController().signal));
    expect(fake.specs[0]?.log.version).toBe('2.1.318');
  });

  it('runs At This document in an empty temp folder', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-only.jsonl') });
    const provider = createClaudeProvider(fake.processes, { emptyFolder });
    await collect(provider.run(documentRequest, endpoint, new AbortController().signal));
    expect(fake.specs[0]?.cwd).toBe('/tmp/empty-1');
  });

  it('runs a document with no folder in an empty temp folder', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-only.jsonl') });
    const provider = createClaudeProvider(fake.processes, { emptyFolder });
    const noFolder: AgentRequest = { ...folderRequest };
    delete noFolder.folder;
    await collect(provider.run(noFolder, endpoint, new AbortController().signal));
    expect(fake.specs[0]?.cwd).toBe('/tmp/empty-1');
    const args = fake.specs[0]?.args ?? [];
    expect(args[args.indexOf('--tools') + 1]).toBe('WebSearch,WebFetch');
  });

  it('stops a run whose toolbox did not start, though the program goes on', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-wont-start.jsonl') });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ type: 'started', logPath: '/logs/run.jsonl' });
    expect(events[1]?.type).toBe('error');
    expect(fake.stopped()).toBeGreaterThan(0);
  });

  it('holds a retry back, and reports it only if the run then fails', async () => {
    const recovered = fakeProcesses({
      lines: [
        ...fixture('scripted-retry-429.jsonl').slice(0, 2),
        JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fine.' }),
      ],
    });
    const events = await collect(
      createClaudeProvider(recovered.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.filter((event) => event.type !== 'status').map((event) => event.type)).toEqual([
      'started',
      'done',
    ]);

    const failed = fakeProcesses({ lines: fixture('scripted-retry-429.jsonl'), code: 1 });
    const failure = await collect(
      createClaudeProvider(failed.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(failure.filter((event) => event.type !== 'status')).toEqual([
      { type: 'started', logPath: '/logs/run.jsonl' },
      { type: 'error', message: 'Claude has hit its usage limit.', cause: 'limit' },
    ]);
  });

  describe('with the network down (#2345)', () => {
    // With the network off, Claude Code retries for minutes, each retry a line with no HTTP status,
    // its waits doubling from half a second.
    const offline = (attempt: number) =>
      JSON.stringify({
        type: 'system',
        subtype: 'api_retry',
        attempt,
        max_retries: 10,
        retry_delay_ms: 500 * 2 ** (attempt - 1),
        error_status: null,
        error: 'unknown',
      });
    const overloaded = JSON.stringify({
      type: 'system',
      subtype: 'api_retry',
      attempt: 1,
      max_retries: 10,
      retry_delay_ms: 500,
      error_status: 529,
      error: 'overloaded_error',
    });
    const answer = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'Fine.',
    });
    const start = () => fixture('scripted-retry-500.jsonl')[0] ?? '';
    /** The run's events, with the clock run on to its end, and when each came. */
    const runTimed = async (lines: (string | number)[], hang = false) => {
      const fake = fakeProcesses({ lines: [start(), ...lines], hang });
      const began = Date.now();
      const running = collect(
        createClaudeProvider(fake.processes, { emptyFolder }).run(
          folderRequest,
          endpoint,
          new AbortController().signal,
        ),
      );
      await vi.runAllTimersAsync();
      const events = await running;
      return { events, took: Date.now() - began, stopped: fake.stopped() };
    };
    afterEach(() => vi.useRealTimers());

    it('says so within seconds while the retries keep coming, and stops the program', async () => {
      vi.useFakeTimers();
      // The retries as Claude Code makes them: at 0, 0.5, 1.5, 3.5 and 7.5 seconds.
      const { events, took, stopped } = await runTimed(
        [offline(1), 500, offline(2), 1000, offline(3), 2000, offline(4), 4000, offline(5)],
        true,
      );
      expect(events.at(-1)).toEqual({
        type: 'error',
        message: "Claude can't reach the network.",
        cause: 'network',
      });
      expect(took).toBeGreaterThanOrEqual(NETWORK_GRACE_MS);
      expect(took).toBeLessThan(NETWORK_GRACE_MS + 3_000);
      expect(stopped).toBeGreaterThan(0);
      // Try Again is a new run, which answers once the network is back.
      const again = await runTimed([answer]);
      expect(again.events.at(-1)?.type).toBe('done');
    });

    it('lets a run that recovered after one retry answer, however late', async () => {
      vi.useFakeTimers();
      const { events } = await runTimed([offline(1), 20_000, answer]);
      expect(events.at(-1)?.type).toBe('done');
      expect(events.some((event) => event.type === 'error')).toBe(false);
    });

    it('lets a run that recovered after four retries answer, however late', async () => {
      vi.useFakeTimers();
      const { events } = await runTimed([
        offline(1),
        500,
        offline(2),
        1000,
        offline(3),
        2000,
        offline(4),
        20_000,
        answer,
      ]);
      expect(events.at(-1)?.type).toBe('done');
    });

    it('counts again after a retry for another reason', async () => {
      vi.useFakeTimers();
      const { events } = await runTimed([
        offline(1),
        3000,
        overloaded,
        3000,
        offline(2),
        1000,
        answer,
      ]);
      expect(events.at(-1)?.type).toBe('done');
    });
  });

  it('says which failure a failed run is: a sign-in, a limit', async () => {
    const run = async (name: string) => {
      const fake = fakeProcesses({ lines: fixture(name), code: 1 });
      const events = await collect(
        createClaudeProvider(fake.processes, { emptyFolder }).run(
          folderRequest,
          endpoint,
          new AbortController().signal,
        ),
      );
      return events.at(-1);
    };
    expect(await run('scripted-retry-401.jsonl')).toEqual({
      type: 'error',
      message: "Claude isn't signed in.",
      cause: 'signed-out',
    });
    expect(await run('scripted-retry-429.jsonl')).toEqual({
      type: 'error',
      message: 'Claude has hit its usage limit.',
      cause: 'limit',
    });
  });

  it('gives one error for a truncated stream whose process was killed', async () => {
    const fake = fakeProcesses({
      lines: [fixture('scripted-toolbox-only.jsonl')[0] ?? '', '{"type":"assistant","mess'],
      code: null,
    });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Claude ended without an answer.' });
    expect(events.filter((event) => event.type === 'error')).toHaveLength(1);
  });

  it('puts the end of stderr in a failure with no better reason', async () => {
    const fake = fakeProcesses({ code: 2, stderr: 'error: unknown option --restricted\n' });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events).toEqual([
      { type: 'started', logPath: '/logs/run.jsonl' },
      { type: 'error', message: 'Claude stopped. Show log has what it said.' },
    ]);
  });

  it.each([
    // Signed out, or its sign-in ran out: Sign In…, never a connection Claude doesn't have (#1929).
    ['401 Unauthorized', { message: "Claude isn't signed in.", cause: 'signed-out' }],
    ['Error: Authentication required', { message: "Claude isn't signed in.", cause: 'signed-out' }],
    // A Gateway's words are no program's.
    ['pairing required', { message: 'Claude stopped. Show log has what it said.' }],
    [
      '429 Too Many Requests',
      { message: 'Claude stopped: its quota or rate limit was reached.', cause: 'limit' },
    ],
  ])('reads a last line of "%s" as a program on this Mac', async (stderr, said) => {
    const fake = fakeProcesses({ code: 1, stderr: `${stderr}\n` });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.at(-1)).toEqual({ type: 'error', ...said });
  });

  it('stops the program on the signal and ends with one error, not a hang', async () => {
    const fake = fakeProcesses({ lines: [], hang: true });
    const controller = new AbortController();
    const running = collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        controller.signal,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    expect(await running).toEqual([
      { type: 'started', logPath: '/logs/run.jsonl' },
      { type: 'error', message: 'Stopped.', cause: 'stopped' },
    ]);
    expect(fake.stopped()).toBeGreaterThan(0);
  });

  it('says so when Claude Code is gone', async () => {
    const fake = fakeProcesses({ which: null });
    const events = await collect(
      createClaudeProvider(fake.processes, { emptyFolder }).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events[0]?.type).toBe('error');
    expect(fake.specs).toHaveLength(0);
  });

  it('reads no credential file: only which, the status commands and the run', async () => {
    const fake = fakeProcesses({
      lines: fixture('scripted-toolbox-only.jsonl'),
      exec: (_, args) =>
        args[0] === '--version'
          ? { code: 0, stdout: '2.1.318' }
          : { code: 0, stdout: '{"loggedIn":true}' },
    });
    const provider = createClaudeProvider(fake.processes, { emptyFolder });
    await provider.detect();
    await collect(provider.run(folderRequest, endpoint, new AbortController().signal));
    expect(fake.calls).toEqual([
      'which claude',
      'exec /usr/local/bin/claude --version',
      'exec /usr/local/bin/claude auth status',
      'which claude',
      'start /usr/local/bin/claude',
    ]);
  });
});

describe('hard lines', () => {
  const evil = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];

  it('takes a prompt that starts with a dash for the prompt, after a --', () => {
    for (const prompt of ['- @Claude fix the spelling', '--append-system-prompt', '-p']) {
      const args = claudeArgs({ ...folderRequest, prompt }, endpoint);
      expect(args.slice(-2)).toEqual(['--', prompt]);
    }
  });

  it('is not troubled by tool names that are also names on every object', () => {
    for (const name of evil) {
      expect(() =>
        parseClaudeLine(toolUse(`mcp__redlines__${name}`, {}), newClaudeState()),
      ).not.toThrow();
      const event = parseClaudeLine(toolUse(`mcp__redlines__${name}`, {}), newClaudeState());
      expect(event).toEqual({ type: 'status', text: 'Working…' });
      const retry = JSON.stringify({
        type: 'system',
        subtype: 'api_retry',
        error: name,
        error_status: 500,
      });
      expect(parseClaudeLine(retry, newClaudeState())).toBeNull();
    }
  });

  it('keeps a status line text a string, whatever the input holds', () => {
    const event = parseClaudeLine(
      toolUse('Read', { file_path: { toString: 1 } }),
      newClaudeState(),
    );
    expect(event).toEqual({ type: 'status', text: 'Reading' });
  });

  it('counts a result of another subtype, or none, as a failure', () => {
    for (const result of [
      { type: 'result' },
      { type: 'result', subtype: 'error_during_execution', is_error: false },
    ]) {
      expect(parseClaudeLine(JSON.stringify(result), newClaudeState())?.type).toBe('error');
    }
  });

  it('trims the final text', () => {
    const line = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '  Done.\n',
    });
    expect(parseClaudeLine(line, newClaudeState())).toEqual({ type: 'done', finalText: 'Done.' });
  });

  it('forgets a retry once the run is going again', () => {
    const state = newClaudeState();
    const retry = JSON.stringify({
      type: 'system',
      subtype: 'api_retry',
      error: 'rate_limit',
      error_status: 429,
    });
    parseClaudeLine(retry, state);
    parseClaudeLine('{"type":"user","message":{"content":[]}}', state);
    const failed = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Boom',
    });
    expect(parseClaudeLine(failed, state)).toEqual({
      type: 'error',
      message: 'Claude stopped. Show log has what it said.',
    });
  });

  it('says Claude cannot reach the network when a retry never got a response', () => {
    for (const retry of [
      { error: 'no_response', error_status: null },
      { error: 'unknown', error_status: null },
    ]) {
      const line = JSON.stringify({ type: 'system', subtype: 'api_retry', ...retry });
      expect(parseClaudeLine(line, newClaudeState())).toEqual({
        type: 'error',
        message: "Claude can't reach the network.",
        cause: 'network',
      });
    }
  });

  it('ends with one error when which rejects, the lines throw or ended rejects', async () => {
    const which = fakeProcesses();
    which.processes.which = () => Promise.reject(new Error('no shell'));
    const first = await collect(
      createClaudeProvider(which.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(first).toEqual([{ type: 'error', message: "Claude couldn't be started." }]);

    const throwing = fakeProcesses();
    throwing.processes.start = () =>
      Promise.resolve({
        lines: (async function* () {
          await Promise.resolve();
          yield* [];
          throw new Error('pipe broke');
        })(),
        ended: Promise.reject(new Error('lost')),
        stop() {},
        logPath: '',
      });
    const second = await collect(
      createClaudeProvider(throwing.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(second).toEqual([
      { type: 'started', logPath: '' },
      { type: 'error', message: 'Claude stopped.' },
    ]);
  });

  it('does not wait on stdout that an orphan holds open after the program ended', async () => {
    const fake = fakeProcesses();
    fake.processes.start = () =>
      Promise.resolve({
        lines: (async function* () {
          yield fixture('scripted-toolbox-only.jsonl')[0] ?? '';
          await new Promise(() => {});
        })(),
        ended: Promise.resolve({ code: 1, stderr: '' }),
        stop() {},
        logPath: '',
      });
    const began = Date.now();
    const events = await collect(
      createClaudeProvider(fake.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(Date.now() - began).toBeLessThan(500);
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Claude ended without an answer.' });
  });

  it('keeps a final result that a slow consumer takes after the program ended', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-only.jsonl') });
    const events: AgentEvent[] = [];
    for await (const event of createClaudeProvider(fake.processes).run(
      folderRequest,
      endpoint,
      new AbortController().signal,
    )) {
      events.push(event);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    expect(events.at(-1)).toEqual({ type: 'done', finalText: 'Done.' });
  });

  it('yields one ending event when stop throws', async () => {
    const fake = fakeProcesses({ lines: fixture('scripted-toolbox-wont-start.jsonl') });
    const start = fake.processes.start.bind(fake.processes);
    fake.processes.start = async (spec) => ({
      ...(await start(spec)),
      stop() {
        throw new Error('already gone');
      },
    });
    const events = await collect(
      createClaudeProvider(fake.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.filter((event) => event.type === 'error')).toHaveLength(1);
  });

  it('says how to install Claude Code when it is not found', async () => {
    const fake = fakeProcesses({ which: null });
    const state = await createClaudeProvider(fake.processes).detect();
    expect(state).toMatchObject({ found: false, install: INSTALL_COMMAND });
    expect(INSTALL_COMMAND).toBe('curl -fsSL https://claude.ai/install.sh | bash');
    // The command is shown beside the help, with a Copy button: the help doesn't say it twice.
    expect(state.help).toMatch(/isn't installed/);
    expect(state.help).not.toContain('curl');
  });

  it('survives a detect that throws', async () => {
    const fake = fakeProcesses();
    fake.processes.exec = () => Promise.reject(new Error('spawn failed'));
    expect(await createClaudeProvider(fake.processes).detect()).toMatchObject({ found: false });
  });

  it('uses mktemp and rmdir by default, and fails in one line if mktemp does', async () => {
    const good = fakeProcesses({
      lines: fixture('scripted-toolbox-only.jsonl'),
      exec: () => ({ code: 0, stdout: '/var/tmp/redlines-run.abc\n' }),
    });
    await collect(
      createClaudeProvider(good.processes).run(
        documentRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(good.calls).toEqual([
      'which claude',
      'exec /usr/bin/mktemp -d -t redlines-run',
      'start /usr/local/bin/claude',
      'exec /bin/rmdir /var/tmp/redlines-run.abc',
    ]);
    expect(good.specs[0]?.cwd).toBe('/var/tmp/redlines-run.abc');

    const bad = fakeProcesses({ exec: () => ({ code: 1, stdout: '' }) });
    const events = await collect(
      createClaudeProvider(bad.processes).run(
        documentRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events).toEqual([{ type: 'error', message: "Claude couldn't be started." }]);
    expect(bad.specs).toHaveLength(0);
  });
});

describe('the provider', () => {
  it('is Claude, and holds reads to the folder', () => {
    const provider = createClaudeProvider(fakeProcesses().processes);
    expect(provider).toMatchObject({ id: 'claude', name: 'Claude', readLimit: 'folder' });
  });

  it('is also a plugin', () => {
    expect(plugin.manifest.id).toBe('redlines.agent-claude');
    expect(plugin.manifest.needs).toContain('agents');
    expect(typeof plugin.activate).toBe('function');
  });
});
