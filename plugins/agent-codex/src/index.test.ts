import { readFileSync } from 'node:fs';
import { NETWORK_GRACE_MS } from '@redlines/agent-process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentEvent,
  AgentRequest,
  HostProcesses,
  McpEndpoint,
  ProcessSpec,
} from '@redlines/plugin-api';
import {
  codexArgs,
  createCodexProvider,
  INSTALL_COMMAND,
  newCodexState,
  parseCodexLine,
  plugin,
} from './index.ts';

const endpoint: McpEndpoint = {
  command: '/Applications/Redlines.app/Contents/MacOS/redlines',
  args: ['mcp', '--relay', '/tmp/rl/s.sock'],
};
const author = { handle: 'codex-bo', name: 'Codex', for: 'bo' };
const folderRequest: AgentRequest = {
  prompt: 'Fix the spelling.',
  systemPrompt: 'Write like a "margin" comment.',
  thread: 't1',
  documentPath: '/p/doc.md',
  folder: '/p',
  scope: 'folder',
  author,
};
const documentRequest: AgentRequest = { ...folderRequest, scope: 'document' };
const homebrew = {
  folder: '/p',
  programFolders: ['/opt/homebrew/bin', '/opt/homebrew/Caskroom/codex/0.166.0/bin'],
};

function valuesOf(args: string[], flag: string): string[] {
  return args.flatMap((arg, at) => (arg === flag ? [args[at + 1] ?? ''] : []));
}

function fixture(name: string): string[] {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return readFileSync(url, 'utf8').split('\n').filter(Boolean);
}

function eventsOf(lines: string[]): AgentEvent[] {
  const state = newCodexState();
  return lines.flatMap((line) => {
    const event = parseCodexLine(line, state);
    return event ? [event] : [];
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
      return Promise.resolve(
        options.which === undefined ? '/opt/homebrew/bin/codex' : options.which,
      );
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

describe('codexArgs at This folder and my home folder', () => {
  const home = '/Users/ada';
  const roots = [
    '/Users/ada/Documents',
    '/Users/ada/Library/CloudStorage',
    '/Users/ada/Library/Mobile Documents',
    '/Users/ada/code',
    '/Volumes/Backup/Notes',
  ];
  const wide: AgentRequest = {
    ...folderRequest,
    scope: 'everything',
    homeFolder: home,
    homeRoots: roots,
  };
  const leftOut =
    '{"."="read","**/.*"="deny","**/.*/**"="deny","**/.env"="deny","**/.env.*"="deny","**/*.env"="deny"}';
  const profileOf = (request: AgentRequest) =>
    valuesOf(codexArgs(request, endpoint, homebrew), '-c').find((value) =>
      value.startsWith('permissions.redlines.filesystem='),
    );

  it('grants the home folder whole but for what is left out, and Library but for its cloud folders', () => {
    expect(profileOf(wide)).toBe(
      'permissions.redlines.filesystem={' +
        '":minimal"="read",":project_roots"={"."="read"},":slash_tmp"="deny",' +
        `"/Users/ada"=${leftOut},` +
        '"/Users/ada/Library"="deny",' +
        '"/Users/ada/Library/CloudStorage"="read","/Users/ada/Library/Mobile Documents"="read",' +
        `"/Volumes/Backup/Notes"=${leftOut},` +
        '"/opt/homebrew/bin"="read","/opt/homebrew/Caskroom/codex/0.166.0/bin"="read"}',
    );
  });

  it('grants a folder a link leads to outside the home folder, and a cloud folder only where there is one', () => {
    const only = profileOf({ ...wide, homeRoots: ['/Users/ada/Documents'] }) ?? '';
    expect(only).not.toContain('CloudStorage');
    expect(only).not.toContain('Mobile Documents');
    // Still denied, as Library holds mail and messages.
    expect(only).toContain('"/Users/ada/Library"="deny"');
    expect(only).not.toContain('/Volumes');
    // A root inside the home folder needs no entry of its own.
    expect(only.match(/"\/Users\/ada\/Documents"/g)).toBeNull();
  });

  it('passes a listed model on, and leaves an unlisted one to Codex (#530)', () => {
    const at = (model?: string) => {
      const line = codexArgs({ ...wide, ...(model ? { model } : {}) }, endpoint, homebrew);
      return line.indexOf('-m') < 0 ? null : line[line.indexOf('-m') + 1];
    };
    expect(at('gpt-6.2-sol')).toBe('gpt-6.2-sol');
    expect(at('--oss')).toBeNull();
    expect(at()).toBeNull();
  });

  it('keeps every other door shut, as at This folder', () => {
    const line = codexArgs(wide, endpoint, homebrew);
    const folder = codexArgs(folderRequest, endpoint, homebrew);
    const isProfile = (arg: string) => arg.startsWith('permissions.redlines.filesystem=');
    expect(line.filter((arg) => !isProfile(arg))).toEqual(folder.filter((arg) => !isProfile(arg)));
    expect(line).toContain('approval_policy="never"');
    expect(line).toContain('--ignore-user-config');
    // No `sandbox`, which reads anywhere.
    expect(line.join(' ')).not.toMatch(/--sandbox|danger-full-access/);
  });

  it('is the folder’s profile where the request names no home folder, or none to grant, or another scope', () => {
    const folder = profileOf(folderRequest);
    expect(profileOf({ ...folderRequest, scope: 'everything' })).toBe(folder);
    expect(profileOf({ ...wide, homeRoots: [] })).toBe(folder);
    expect(profileOf({ ...wide, scope: 'folder' })).toBe(folder);
    expect(profileOf({ ...wide, scope: 'document' })).toBe(profileOf(documentRequest));
  });
});

describe('codexArgs', () => {
  const args = codexArgs(folderRequest, endpoint, homebrew);
  const settings = valuesOf(args, '-c');
  const profile = settings.find((value) => value.startsWith('permissions.redlines.filesystem='));

  it('is the findings line, exactly', () => {
    expect(args).toEqual([
      'exec',
      '--json',
      '--strict-config',
      '-C',
      '/p',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '-c',
      'approval_policy="never"',
      '-c',
      'default_permissions="redlines"',
      '-c',
      'permissions.redlines.filesystem={":minimal"="read",":project_roots"={"."="read"},":slash_tmp"="deny","/opt/homebrew/bin"="read","/opt/homebrew/Caskroom/codex/0.166.0/bin"="read"}',
      '-c',
      'mcp_servers.redlines.command="/Applications/Redlines.app/Contents/MacOS/redlines"',
      '-c',
      'mcp_servers.redlines.args=["mcp","--relay","/tmp/rl/s.sock"]',
      '-c',
      'mcp_servers.redlines.default_tools_approval_mode="approve"',
      '-c',
      'developer_instructions="Write like a \\"margin\\" comment."',
      '--disable',
      'apps',
      '--disable',
      'plugins',
      '--disable',
      'image_generation',
      '--disable',
      'goals',
      '--disable',
      'skill_search',
      '--disable',
      'tool_suggest',
      '--disable',
      'computer_use',
      '--disable',
      'browser_use',
      '--disable',
      'in_app_browser',
      '--disable',
      'hooks',
      '-c',
      'web_search="disabled"',
      '-c',
      'skills.include_instructions=false',
      '--',
      'Fix the spelling.',
    ]);
  });

  // Codex adds to its defaults without warning, so every part that closes something is named.
  it('names each flag that closes a door', () => {
    expect(args).toContain('--strict-config');
    expect(args).toContain('--ignore-user-config');
    expect(args).toContain('--ignore-rules');
    expect(settings).toContain('mcp_servers.redlines.default_tools_approval_mode="approve"');
    expect(settings).toContain('default_permissions="redlines"');
    expect(valuesOf(args, '--disable')).toEqual([
      'apps',
      'plugins',
      'image_generation',
      'goals',
      'skill_search',
      'tool_suggest',
      'computer_use',
      'browser_use',
      'in_app_browser',
      // Codex's hooks feature is on by default, and would run the person's own hooks.
      'hooks',
    ]);
    expect(settings).toContain('web_search="disabled"');
    expect(codexArgs({ ...folderRequest, web: true }, endpoint, homebrew)).toContain(
      'web_search="live"',
    );
    // The person's skills, and Redlines' own installed from Preferences, are for a Codex run by
    // hand: a run here acts through the toolbox, and can't read a skill's file.
    expect(settings).toContain('skills.include_instructions=false');
  });

  it('passes no --sandbox, which would change the recorded file policy', () => {
    expect(args).not.toContain('--sandbox');
    expect(args).not.toContain('-s');
  });

  it('lets the profile read the folder, and denies /tmp', () => {
    expect(profile).toContain('":project_roots"={"."="read"}');
    expect(profile).toContain('":slash_tmp"="deny"');
  });

  it('names the folders of the program found and of its real path', () => {
    expect(profile).toContain('"/opt/homebrew/bin"="read"');
    expect(profile).toContain('"/opt/homebrew/Caskroom/codex/0.166.0/bin"="read"');
  });

  it('leaves the folder out of the profile at This document', () => {
    const own = codexArgs(documentRequest, endpoint, { ...homebrew, folder: '/tmp/empty-1' });
    const text = valuesOf(own, '-c').find((value) => value.startsWith('permissions.')) ?? '';
    expect(text).not.toContain(':project_roots');
    expect(text).toContain('":minimal"="read"');
    expect(own[own.indexOf('-C') + 1]).toBe('/tmp/empty-1');
  });

  it('never puts the folder in the profile, so its quotes and spaces cannot break it', () => {
    const odd = codexArgs(folderRequest, endpoint, { ...homebrew, folder: '/My "Docs"/a b' });
    expect(odd[odd.indexOf('-C') + 1]).toBe('/My "Docs"/a b');
    expect(odd.join(' ')).not.toContain('Docs"/a b"="read"');
  });

  it('writes a program folder with quotes as a JSON string', () => {
    const odd = codexArgs(folderRequest, endpoint, { ...homebrew, programFolders: ['/a "b"/bin'] });
    expect(valuesOf(odd, '-c').join('\n')).toContain('"/a \\"b\\"/bin"="read"');
  });
});

describe('parseCodexLine', () => {
  const item = (type: string, extra: object, kind = 'item.started') =>
    JSON.stringify({ type: kind, item: { id: 'item_1', type, ...extra } });

  it('says what a toolbox call is doing, except the status tool', () => {
    const state = newCodexState();
    expect(
      parseCodexLine(item('mcp_tool_call', { server: 'redlines', tool: 'view' }), state),
    ).toEqual({
      type: 'status',
      text: 'Reading the document',
    });
    expect(
      parseCodexLine(item('mcp_tool_call', { server: 'redlines', tool: 'str_replace' }), state),
    ).toEqual({ type: 'status', text: 'Editing' });
    expect(
      parseCodexLine(item('mcp_tool_call', { server: 'redlines', tool: 'status' }), state),
    ).toBeNull();
  });

  it('keeps a status line within 40 characters, for any tool', () => {
    const event = parseCodexLine(
      item('mcp_tool_call', { server: 'x', tool: 'a_very_long_tool_name_that_goes_on_and_on' }),
      newCodexState(),
    );
    expect(event?.type === 'status' && event.text.length).toBeLessThanOrEqual(40);
  });

  it('turns a finished run into one done, with the last message that has words', () => {
    const events = eventsOf(fixture('real-tools-folder-profile.jsonl'));
    expect(events.at(-1)).toEqual({
      type: 'done',
      finalText: 'Steps 3–7: 3 worked; 4 did not; 5 did not; 6 did not; 7 did not.',
    });
    expect(events.filter((event) => event.type !== 'status')).toHaveLength(1);
  });

  it('says nothing to say when the last message is empty', () => {
    const events = eventsOf(fixture('real-final-line-signed-app.jsonl'));
    expect(events.at(-1)).toEqual({ type: 'done' });
    const empty = eventsOf(fixture('real-default-model.jsonl'));
    expect(empty.at(-1)).toEqual({ type: 'done' });
  });

  it('lets an empty last message cancel an earlier one, so narration is never the reply', () => {
    const state = newCodexState();
    parseCodexLine(item('agent_message', { text: "I'll check that." }, 'item.completed'), state);
    parseCodexLine(item('agent_message', { text: '  ' }, 'item.completed'), state);
    expect(parseCodexLine('{"type":"turn.completed"}', state)).toEqual({ type: 'done' });
  });

  it('is a failure on turn.failed, and an unrecognized setting is not', () => {
    const events = eventsOf(fixture('real-not-signed-in.jsonl'));
    expect(events.filter((event) => event.type === 'error')).toEqual([
      // What to do about it is the line's button, never a command to type (#1878).
      { type: 'error', message: "Codex isn't signed in.", cause: 'signed-out' },
    ]);
    expect(eventsOf(fixture('real-unrecognized-config.jsonl')).at(-1)).toEqual({
      type: 'done',
      finalText: 'ok',
    });
  });

  it('does not take a reconnecting line or an error item for a failure', () => {
    const state = newCodexState();
    expect(
      parseCodexLine(
        '{"type":"error","message":"Reconnecting... 2/5 (unexpected status 401)"}',
        state,
      ),
    ).toBeNull();
    expect(
      parseCodexLine(item('error', { message: 'Falling back' }, 'item.completed'), state),
    ).toBeNull();
  });

  it.each([
    [
      'stream error: error sending request for url (https://api.openai.com): dns error',
      "Codex can't reach the network.",
      'network',
    ],
    ['unexpected status 401 Unauthorized: Missing bearer', "Codex isn't signed in.", 'signed-out'],
    ["You've hit your usage limit.", 'Codex has hit its usage limit.', 'limit'],
    [
      'The model `gpt-nope` does not exist or you do not have access to it.',
      "Codex can't use the model that was chosen.",
      'model',
    ],
    [
      "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.",
      "Codex can't use the model that was chosen.",
      'model',
    ],
    // A timeout may pass on its own; bare 'connect' in other words is no network failure.
    ['request timed out after 300s', 'Codex stopped: it took too long.', 'timed-out'],
    // What Codex wrote is never shown: it can hold a path or an address (review of #1929).
    [
      'something odd at /Users/someone/secret.txt\nsecond line',
      'Codex stopped. Show log has what it said.',
      undefined,
    ],
    ['could not reconnect the tool', 'Codex stopped. Show log has what it said.', undefined],
  ])('maps the failure %j to one line, with its cause', (message, line, cause) => {
    const failed = JSON.stringify({ type: 'turn.failed', error: { message } });
    expect(parseCodexLine(failed, newCodexState())).toEqual({
      type: 'error',
      message: line,
      ...(cause === undefined ? {} : { cause }),
    });
  });

  // #529: Codex's search is off unless the person allowed the web; a command is the only way a run
  // without it can reach for the web, so one that does is how the host knows to ask.
  it('says a command that reaches for the web wants it, unless the run may', () => {
    const wants = item('command_execution', { command: "/bin/zsh -lc 'curl -s https://x.org'" });
    expect(parseCodexLine(wants, newCodexState())).toEqual({
      type: 'web',
      allowed: false,
      text: 'Reaching for the web',
    });
    expect(parseCodexLine(wants, newCodexState(undefined, true))).toEqual(
      expect.objectContaining({ type: 'status' }),
    );
    for (const command of ['ls curly', 'rg curl src', 'ls /usr/bin/curl', 'cat curl.md']) {
      expect(parseCodexLine(item('command_execution', { command }), newCodexState())).toEqual(
        expect.objectContaining({ type: 'status' }),
      );
    }
    expect(
      parseCodexLine(item('command_execution', { command: '/usr/bin/curl -s x' }), newCodexState()),
    ).toEqual(expect.objectContaining({ type: 'web' }));
  });

  it('says the web was used, and marks the answer', () => {
    const state = newCodexState(undefined, true);
    expect(parseCodexLine(item('web_search', { query: 'q' }), state)).toEqual({
      type: 'web',
      allowed: true,
      text: 'Searching the web',
    });
    state.lastMessage = 'Done.';
    expect(parseCodexLine(JSON.stringify({ type: 'turn.completed' }), state)).toEqual({
      type: 'done',
      finalText: 'Done.',
      web: true,
    });
  });

  it('does not throw on helpers, commands, unknown events or lines that are not JSON', () => {
    const state = newCodexState();
    expect(() => eventsOf(fixture('real-other-tools-blocked.jsonl'))).not.toThrow();
    expect(() => eventsOf(fixture('real-tools-folder-profile.jsonl'))).not.toThrow();
    expect(parseCodexLine(item('collab_tool_call', { tool: 'spawn_agent' }), state)).toEqual(
      expect.objectContaining({ type: 'status' }),
    );
    expect(parseCodexLine(item('command_execution', { command: 'ls' }), state)).toEqual(
      expect.objectContaining({ type: 'status' }),
    );
    expect(parseCodexLine('{"type":"brand_new"}', state)).toBeNull();
    expect(parseCodexLine('Reading additional input from stdin...', state)).toBeNull();
    expect(parseCodexLine('[1]', state)).toBeNull();
    expect(parseCodexLine('', state)).toBeNull();
  });

  it('shows Thinking… as soon as the thread starts', () => {
    expect(parseCodexLine('{"type":"thread.started","thread_id":"x"}', newCodexState())).toEqual({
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

  const command = (output: string, exit = 1) =>
    JSON.stringify({
      type: 'item.completed',
      item: {
        id: 'item_3',
        type: 'command_execution',
        command: "/bin/zsh -lc 'cat x'",
        aggregated_output: output,
        exit_code: exit,
        status: 'completed',
      },
    });

  it('says macOS privacy for a command refused in a folder macOS asks about', () => {
    const event = parseCodexLine(
      command('cat: /Users/ada/Documents/plan.md: Operation not permitted\n'),
      newCodexState(home),
    );
    expect(event).toEqual({
      type: 'status',
      text: 'Couldn’t read plan.md',
      blocked: { path: '/Users/ada/Documents/plan.md', cause: 'privacy', place: 'Documents' },
    });
  });

  it('says a cloud file that timed out may not be downloaded, as Claude’s reads do (#383)', () => {
    const reach = { ...home, homeRoots: ['/Users/ada/Library/CloudStorage'] };
    const path = '/Users/ada/Library/CloudStorage/Dropbox/plan.md';
    for (const words of [
      'Resource deadlock avoided',
      'Operation timed out',
      'Operation canceled',
    ]) {
      const event = parseCodexLine(command(`cat: ${path}: ${words}\n`), newCodexState(reach));
      expect(event).toEqual({
        type: 'status',
        text: 'Couldn’t read plan.md',
        blocked: { path, cause: 'cloud', place: 'Dropbox' },
      });
    }
  });

  it('says the file’s permissions for a permission denied, from the system’s tools and the shell alike', () => {
    for (const output of [
      'ls: /Users/ada/code/shared: Permission denied\n',
      'zsh:1: permission denied: /Users/ada/code/shared\n',
      // ripgrep's own words, with the error's number.
      'rg: /Users/ada/code/shared: Permission denied (os error 13)\n',
    ]) {
      expect(parseCodexLine(command(output), newCodexState(home))).toMatchObject({
        blocked: { path: '/Users/ada/code/shared', cause: 'permission' },
      });
    }
  });

  it('reads ripgrep’s refusal, which carries the error’s number', () => {
    expect(
      parseCodexLine(
        command('rg: /Users/ada/Documents: Operation not permitted (os error 1)\n'),
        newCodexState(home),
      ),
    ).toMatchObject({
      blocked: { path: '/Users/ada/Documents', cause: 'privacy', place: 'Documents' },
    });
  });

  it('says nothing for a refusal outside what the agent may read, a hidden file at the home scope, a command that worked, or a run it knows nothing of', () => {
    const refusedAt = (path: string) => command(`cat: ${path}: Operation not permitted\n`);
    expect(parseCodexLine(refusedAt('/Users/ada/.ssh/id_rsa'), newCodexState(home))).toBeNull();
    expect(parseCodexLine(refusedAt('/Users/ada/code/app/.env'), newCodexState(home))).toBeNull();
    expect(
      parseCodexLine(
        command('cat: /Users/ada/Documents/a.md: Operation not permitted\n', 0),
        newCodexState(home),
      ),
    ).toBeNull();
    expect(parseCodexLine(refusedAt('/Users/ada/Documents/a.md'), newCodexState())).toBeNull();
    // Outside the sandbox's profile at This folder, the profile doing its work.
    const atFolder = { scope: 'folder' as const, folder: '/Users/ada/code/redlines' };
    expect(
      parseCodexLine(refusedAt('/Users/ada/Documents/a.md'), newCodexState(atFolder)),
    ).toBeNull();
  });

  it('is told of by the provider, from the request it runs', async () => {
    const lines = [
      '{"type":"thread.started","thread_id":"x"}',
      command('cat: /Users/ada/Documents/plan.md: Operation not permitted\n'),
      '{"type":"turn.completed"}',
    ];
    const fake = fakeProcesses({ lines });
    const events = await collect(
      createCodexProvider(fake.processes, {
        emptyFolder: () => Promise.resolve('/tmp/e'),
        realPath: () => Promise.resolve('/opt/homebrew/Caskroom/codex/0.166.0/bin/codex'),
      }).run(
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
  const version = { code: 0, stdout: 'codex-cli 0.166.0\n' };

  it('says when Codex is not installed', async () => {
    const { processes } = fakeProcesses({ which: null });
    const state = await createCodexProvider(processes).detect();
    expect(state.found).toBe(false);
    expect(!state.found && state.help).toMatch(/install/i);
  });

  it('is signed in on exit 0', async () => {
    const { processes } = fakeProcesses({
      exec: (_, args) =>
        args[0] === '--version' ? version : { code: 0, stdout: 'Logged in using ChatGPT' },
    });
    expect(await createCodexProvider(processes).detect()).toEqual({
      found: true,
      signedIn: true,
      version: '0.166.0',
      path: '/opt/homebrew/bin/codex',
    });
  });

  it('is signed out on exit 1', async () => {
    const { processes } = fakeProcesses({
      exec: (_, args) => (args[0] === '--version' ? version : { code: 1, stdout: 'Not logged in' }),
    });
    expect(await createCodexProvider(processes).detect()).toEqual({
      found: true,
      signedIn: false,
      reason: 'signed-out',
      version: '0.166.0',
      path: '/opt/homebrew/bin/codex',
      help: 'Run `codex login`.',
    });
  });

  it('says so when the version is older than 0.166.0', async () => {
    const { processes } = fakeProcesses({ exec: () => ({ code: 0, stdout: 'codex-cli 0.150.2' }) });
    const state = await createCodexProvider(processes).detect();
    expect(state).toMatchObject({
      found: true,
      signedIn: false,
      reason: 'too-old',
      version: '0.150.2',
    });
    expect(state.found && state.help).toMatch(/0\.166\.0/);
  });

  it('asks a Codex that is too old whether it is signed in, and says where it is', async () => {
    const ask = (status: { code: number; stdout: string }) =>
      createCodexProvider(
        fakeProcesses({
          exec: (_, args) =>
            args[0] === '--version' ? { code: 0, stdout: 'codex-cli 0.150.2' } : status,
        }).processes,
      ).detect();
    expect(await ask({ code: 0, stdout: '' })).toMatchObject({
      reason: 'too-old',
      path: '/opt/homebrew/bin/codex',
      account: 'signed-in',
    });
    // Exit 1 is "Not logged in", and also a configuration this Codex can't read, which a newer
    // Codex wrote: no claim of signed out for a Codex too old to be trusted with the question.
    expect(await ask({ code: 1, stdout: '' })).not.toHaveProperty('account');
    // An older Codex that doesn't know the question exits 2: no claim either.
    expect(await ask({ code: 2, stdout: '' })).not.toHaveProperty('account');
  });

  it('says how to install Codex when it is not found, apart from the help', async () => {
    const { processes } = fakeProcesses({ which: null });
    const state = await createCodexProvider(processes).detect();
    expect(state).toMatchObject({ found: false, install: INSTALL_COMMAND });
    expect(INSTALL_COMMAND).toBe('brew install --cask codex');
    expect(state.found ? '' : state.help).not.toContain('brew');
  });
});

describe('run', () => {
  const emptyFolder = () => Promise.resolve('/tmp/empty-1');
  const realPath = () => Promise.resolve('/opt/homebrew/Caskroom/codex/0.166.0/bin/codex');
  const options = { emptyFolder, realPath };

  async function run(
    fake: ReturnType<typeof fakeProcesses>,
    request = folderRequest,
    signal?: AbortSignal,
  ) {
    return collect(
      createCodexProvider(fake.processes, options).run(
        request,
        endpoint,
        signal ?? new AbortController().signal,
      ),
    );
  }

  it('writes the version detect found in the log', async () => {
    const fake = fakeProcesses({
      lines: fixture('real-final-line-signed-app.jsonl'),
      exec: (_, args) =>
        args[0] === '--version'
          ? { code: 0, stdout: 'codex-cli 0.166.0\n' }
          : { code: 0, stdout: '' },
    });
    const provider = createCodexProvider(fake.processes, options);
    await provider.detect();
    await collect(provider.run(folderRequest, endpoint, new AbortController().signal));
    expect(fake.specs[0]?.log.version).toBe('0.166.0');
  });

  it('runs in the folder with the profile naming the program and its real path', async () => {
    const fake = fakeProcesses({ lines: fixture('real-final-line-signed-app.jsonl') });
    const events = await run(fake);
    const spec = fake.specs[0];
    expect(spec?.program).toBe('/opt/homebrew/bin/codex');
    expect(spec?.cwd).toBe('/p');
    expect(spec?.log).toEqual({ agent: 'codex', thread: 't1', document: '/p/doc.md' });
    const profile =
      valuesOf(spec?.args ?? [], '-c').find((v) => v.startsWith('permissions.')) ?? '';
    expect(profile).toContain('"/opt/homebrew/bin"="read"');
    expect(profile).toContain('"/opt/homebrew/Caskroom/codex/0.166.0/bin"="read"');
    expect(events.at(-1)).toEqual({ type: 'done' });
  });

  it('runs At This document, and a document with no folder, in an empty temp folder', async () => {
    const lines = fixture('real-document-scope.jsonl');
    const at = fakeProcesses({ lines });
    await run(at, documentRequest);
    expect(at.specs[0]?.cwd).toBe('/tmp/empty-1');
    expect(valuesOf(at.specs[0]?.args ?? [], '-c').join('\n')).not.toContain(':project_roots');

    const none = fakeProcesses({ lines });
    const noFolder: AgentRequest = { ...folderRequest };
    delete noFolder.folder;
    await run(none, noFolder);
    expect(none.specs[0]?.cwd).toBe('/tmp/empty-1');
    expect(valuesOf(none.specs[0]?.args ?? [], '-c').join('\n')).not.toContain(':project_roots');
  });

  it('ends a failed run with one error', async () => {
    const fake = fakeProcesses({ lines: fixture('real-not-signed-in.jsonl'), code: 1 });
    const events = await run(fake);
    expect(events.filter((event) => event.type === 'error')).toHaveLength(1);
    // A failed sign-in says so, and the line's button signs in.
    expect(events.at(-1)).toEqual({
      type: 'error',
      message: "Codex isn't signed in.",
      cause: 'signed-out',
    });
  });

  it('says a usage limit is a limit, which can only be tried again', async () => {
    const lines = [
      '{"type":"thread.started","thread_id":"x"}',
      '{"type":"turn.failed","error":{"message":"You hit your usage limit."}}',
    ];
    const events = await run(fakeProcesses({ lines, code: 1 }));
    expect(events.at(-1)).toEqual({
      type: 'error',
      message: 'Codex has hit its usage limit.',
      cause: 'limit',
    });
  });

  it('gives one error for a truncated stream whose process was killed', async () => {
    const lines = fixture('real-tools-folder-profile.jsonl').slice(0, 4);
    lines.push('{"type":"item.started","item":{"id":"item_');
    const fake = fakeProcesses({ lines, code: null });
    const events = await run(fake);
    expect(events.filter((event) => event.type !== 'status')).toEqual([
      { type: 'started', logPath: '/logs/run.jsonl' },
      { type: 'error', message: 'Codex ended without an answer.' },
    ]);
  });

  it('stops the program on the signal and ends with one error, not a hang', async () => {
    const fake = fakeProcesses({ lines: [], hang: true });
    const controller = new AbortController();
    const running = run(fake, folderRequest, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    expect(await running).toEqual([
      { type: 'started', logPath: '/logs/run.jsonl' },
      { type: 'error', message: 'Stopped.', cause: 'stopped' },
    ]);
    expect(fake.stopped()).toBeGreaterThan(0);
  });

  describe('with the network down (#2345)', () => {
    const reconnect = (n: number) =>
      JSON.stringify({
        type: 'error',
        message: `Reconnecting... ${n}/5 (stream disconnected before completion: error sending request)`,
      });
    const started = '{"type":"thread.started","thread_id":"t"}';
    const thinking =
      '{"type":"item.completed","item":{"id":"r","type":"reasoning","text":"Looking."}}';
    const answer = [
      '{"type":"item.completed","item":{"id":"m","type":"agent_message","text":"Fine."}}',
      '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}',
    ];
    const runTimed = async (lines: (string | number)[], hang = false) => {
      const fake = fakeProcesses({ lines: [started, ...lines], hang });
      const began = Date.now();
      const running = run(fake);
      await vi.runAllTimersAsync();
      const events = await running;
      return { events, took: Date.now() - began, stopped: fake.stopped() };
    };
    afterEach(() => vi.useRealTimers());

    it('says so within seconds while Codex keeps reconnecting, and stops it', async () => {
      vi.useFakeTimers();
      const { events, took, stopped } = await runTimed(
        [reconnect(1), 1000, reconnect(2), 2000, reconnect(3), 4000, reconnect(4)],
        true,
      );
      expect(events.at(-1)).toEqual({
        type: 'error',
        message: "Codex can't reach the network.",
        cause: 'network',
      });
      expect(took).toBeGreaterThanOrEqual(NETWORK_GRACE_MS);
      expect(took).toBeLessThan(NETWORK_GRACE_MS + 3_000);
      expect(stopped).toBeGreaterThan(0);
      // Try Again is a new run, which answers once the network is back.
      expect((await runTimed(answer)).events.at(-1)?.type).toBe('done');
    });

    it('lets a reconnect that worked answer, though its next line is one it doesn’t show', async () => {
      vi.useFakeTimers();
      const { events } = await runTimed([reconnect(1), 1000, thinking, 20_000, ...answer]);
      expect(events.at(-1)?.type).toBe('done');
      expect(events.some((event) => event.type === 'error')).toBe(false);
    });
  });

  it('says so when Codex is gone', async () => {
    const fake = fakeProcesses({ which: null });
    const events = await run(fake);
    expect(events[0]?.type).toBe('error');
    expect(fake.specs).toHaveLength(0);
  });

  it('reads no credential file: only which, the status commands and the run', async () => {
    const fake = fakeProcesses({
      lines: fixture('real-final-line-signed-app.jsonl'),
      exec: (_, args) =>
        args[0] === '--version'
          ? { code: 0, stdout: 'codex-cli 0.166.0' }
          : { code: 0, stdout: 'Logged in' },
    });
    const provider = createCodexProvider(fake.processes, options);
    await provider.detect();
    await collect(provider.run(folderRequest, endpoint, new AbortController().signal));
    expect(fake.calls).toEqual([
      'which codex',
      'exec /opt/homebrew/bin/codex --version',
      'exec /opt/homebrew/bin/codex login status',
      'which codex',
      'start /opt/homebrew/bin/codex',
    ]);
    expect(fake.specs[0]?.args.join(' ')).not.toMatch(/auth\.json|keychain/);
  });
});

describe('hard lines', () => {
  const evil = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];
  const started = (tool: unknown) =>
    JSON.stringify({ type: 'item.started', item: { type: 'mcp_tool_call', server: 'x', tool } });

  it('takes a prompt that starts with a dash for the prompt, after a --', () => {
    for (const prompt of ['- @Codex fix the spelling', '--help', '-c']) {
      const args = codexArgs({ ...folderRequest, prompt }, endpoint, homebrew);
      expect(args.slice(-2)).toEqual(['--', prompt]);
    }
  });

  it('is not troubled by tool names that are also names on every object', () => {
    for (const tool of evil) {
      const event = parseCodexLine(started(tool), newCodexState());
      expect(event).toEqual({ type: 'status', text: tool.replace(/_/g, ' ') });
    }
    expect(parseCodexLine(started(7), newCodexState())).toBeNull();
  });

  it('ends with one error when which rejects or the lines throw', async () => {
    const which = fakeProcesses();
    which.processes.which = () => Promise.reject(new Error('no shell'));
    expect(
      await collect(
        createCodexProvider(which.processes).run(
          folderRequest,
          endpoint,
          new AbortController().signal,
        ),
      ),
    ).toEqual([{ type: 'error', message: "Codex couldn't be started." }]);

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
    expect(
      await collect(
        createCodexProvider(throwing.processes).run(
          folderRequest,
          endpoint,
          new AbortController().signal,
        ),
      ),
    ).toEqual([
      { type: 'started', logPath: '' },
      { type: 'error', message: 'Codex stopped.' },
    ]);
  });

  it.each([
    // Signed out, or its sign-in ran out: Sign In…, never a connection Codex doesn't have (#1929).
    ['401 Unauthorized', { message: "Codex isn't signed in.", cause: 'signed-out' }],
    ['Error: Authentication required', { message: "Codex isn't signed in.", cause: 'signed-out' }],
    // A Gateway's words are no program's.
    ['pairing required', { message: 'Codex stopped. Show log has what it said.' }],
  ])('reads a last line of "%s" as a program on this Mac', async (stderr, said) => {
    const fake = fakeProcesses({ code: 1, stderr: `${stderr}\n` });
    const events = await collect(
      createCodexProvider(fake.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.at(-1)).toEqual({ type: 'error', ...said });
  });

  it('does not wait on stdout that an orphan holds open after the program ended', async () => {
    const fake = fakeProcesses();
    fake.processes.start = () =>
      Promise.resolve({
        lines: (async function* () {
          yield '{"type":"turn.started"}';
          await new Promise(() => {});
        })(),
        ended: Promise.resolve({ code: 1, stderr: '' }),
        stop() {},
        logPath: '',
      });
    const began = Date.now();
    const events = await collect(
      createCodexProvider(fake.processes).run(
        folderRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(Date.now() - began).toBeLessThan(500);
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Codex ended without an answer.' });
  });

  it('survives a detect that throws', async () => {
    const fake = fakeProcesses();
    fake.processes.exec = () => Promise.reject(new Error('spawn failed'));
    expect(await createCodexProvider(fake.processes).detect()).toMatchObject({ found: false });
  });

  it('with its real defaults, calls exactly realpath, mktemp and rmdir besides the run', async () => {
    const fake = fakeProcesses({
      lines: fixture('real-final-line-signed-app.jsonl'),
      exec: (program) =>
        program === '/usr/bin/mktemp'
          ? { code: 0, stdout: '/var/tmp/redlines-run.abc\n' }
          : { code: 0, stdout: '/opt/homebrew/Caskroom/codex/0.166.0/bin/codex\n' },
    });
    const events = await collect(
      createCodexProvider(fake.processes).run(
        documentRequest,
        endpoint,
        new AbortController().signal,
      ),
    );
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(fake.calls).toEqual([
      'which codex',
      'exec /usr/bin/mktemp -d -t redlines-run',
      'exec /bin/realpath /opt/homebrew/bin/codex',
      'start /opt/homebrew/bin/codex',
      'exec /bin/rmdir /var/tmp/redlines-run.abc',
    ]);
    const profile =
      valuesOf(fake.specs[0]?.args ?? [], '-c').find((v) => v.startsWith('permissions.')) ?? '';
    expect(profile).toContain('"/opt/homebrew/Caskroom/codex/0.166.0/bin"="read"');
  });

  it('fails in one line if mktemp does', async () => {
    const fake = fakeProcesses({ exec: () => ({ code: 1, stdout: '' }) });
    expect(
      await collect(
        createCodexProvider(fake.processes).run(
          documentRequest,
          endpoint,
          new AbortController().signal,
        ),
      ),
    ).toEqual([{ type: 'error', message: "Codex couldn't be started." }]);
    expect(fake.specs).toHaveLength(0);
  });
});

describe('the provider', () => {
  it('is Codex, and holds reads to the folder', () => {
    const provider = createCodexProvider(fakeProcesses().processes);
    expect(provider).toMatchObject({ id: 'codex', name: 'Codex', readLimit: 'folder' });
  });

  it('is also a plugin', () => {
    expect(plugin.manifest.id).toBe('redlines.agent-codex');
    expect(plugin.manifest.needs).toContain('agents');
    expect(typeof plugin.activate).toBe('function');
  });
});
