import type {
  AgentEvent,
  AgentProvider,
  AgentRequest,
  HostRelay,
  ToolLines,
} from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { events as only, fakeProvider, fakeRelay, replies } from './fake-provider.ts';
import { createMacAgents, type MacAgentsOptions } from './mac-agents.ts';

const request: AgentRequest = {
  prompt: '@Claude hi',
  systemPrompt: 'Be brief.',
  thread: 'c1',
  scope: 'document',
  author: { handle: 'claude-ada', name: 'Claude', for: 'ada' },
};

/** Answers every line with `{}`, as a stand-in for the toolbox. */
const tools: ToolLines = (line) => {
  const { id } = JSON.parse(line) as { id?: number };
  return Promise.resolve(
    id === undefined ? null : JSON.stringify({ jsonrpc: '2.0', id, result: {} }),
  );
};

async function collect(events: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const all: AgentEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

/** An agent that reaches for the web, and answers once it may use it (#529). */
function webby(relay = fakeRelay()) {
  return fakeProvider({
    relay,
    script: async function* ({ request, tools }) {
      await tools.initialize();
      yield { type: 'web', allowed: request.web === true, text: 'Searching the web' };
      yield { type: 'done', finalText: request.web === true ? 'Looked it up.' : 'Could not.' };
    },
  });
}

describe('web access (#529)', () => {
  const run = (agents: ReturnType<typeof createMacAgents>) =>
    collect(agents.run('claude', request, tools, new AbortController().signal));

  it('runs with the switch as it is now, and says the answer used the web', async () => {
    const relay = fakeRelay();
    const claude = webby(relay);
    const agents = createMacAgents([claude], relay, { web: () => true });
    const all = await run(agents);
    expect(claude.requests.map(({ web }) => web)).toEqual([true]);
    expect(all.at(-1)).toEqual({ type: 'done', finalText: 'Looked it up.', web: true });
  });

  it('asks when an agent reaches for the web with the switch off, and runs again for Allow Once', async () => {
    const relay = fakeRelay();
    const claude = webby(relay);
    const allowWeb = vi.fn();
    const askWeb = vi.fn<NonNullable<MacAgentsOptions['askWeb']>>(() =>
      Promise.resolve('once' as const),
    );
    const agents = createMacAgents([claude], relay, { web: () => false, askWeb, allowWeb });
    const all = await run(agents);
    expect(askWeb).toHaveBeenCalledWith('claude', 'Claude', expect.any(AbortSignal));
    expect(allowWeb).not.toHaveBeenCalled();
    expect(claude.requests.map(({ web }) => web)).toEqual([false, true]);
    expect(all.at(-1)).toEqual({ type: 'done', finalText: 'Looked it up.', web: true });
    // Once is once: the next run starts with the switch off again.
    await run(agents);
    expect(claude.requests.map(({ web }) => web)).toEqual([false, true, false, true]);
  });

  it('turns the switch on for Allow Always', async () => {
    const relay = fakeRelay();
    const claude = webby(relay);
    let on = false;
    const agents = createMacAgents([claude], relay, {
      web: () => on,
      askWeb: () => Promise.resolve('always'),
      allowWeb: () => {
        on = true;
      },
    });
    await run(agents);
    expect(on).toBe(true);
    await run(agents);
    expect(claude.requests.map(({ web }) => web)).toEqual([false, true, true]);
  });

  it('goes on without the web when the person says no, and does not ask again', async () => {
    const relay = fakeRelay();
    const claude = webby(relay);
    const askWeb = vi.fn<NonNullable<MacAgentsOptions['askWeb']>>(() =>
      Promise.resolve('no' as const),
    );
    const agents = createMacAgents([claude], relay, { askWeb });
    const all = await run(agents);
    expect(askWeb).toHaveBeenCalledTimes(1);
    expect(claude.requests.map(({ web }) => web)).toEqual([false, false]);
    expect(all.at(-1)).toEqual({ type: 'done', finalText: 'Could not.' });
  });

  it('does not start a run again that has written, which would write twice', async () => {
    const relay = fakeRelay();
    const claude = fakeProvider({
      relay,
      script: async function* ({ tools }) {
        await tools.initialize();
        await tools.call('reply', { text: 'Working on it.' });
        yield { type: 'web', allowed: false, text: 'Searching the web' };
        yield { type: 'done', finalText: 'Done.' };
      },
    });
    const askWeb = vi.fn<NonNullable<MacAgentsOptions['askWeb']>>(() => Promise.resolve('once'));
    const all = await run(createMacAgents([claude], relay, { askWeb }));
    expect(askWeb).not.toHaveBeenCalled();
    expect(claude.requests).toHaveLength(1);
    expect(all.at(-1)).toEqual({ type: 'done', finalText: 'Done.' });
  });

  it('answers no without anyone to ask', async () => {
    const relay = fakeRelay();
    const claude = webby(relay);
    const all = await run(createMacAgents([claude], relay));
    expect(all.at(-1)).toEqual({ type: 'done', finalText: 'Could not.' });
  });
});

describe('createMacAgents', () => {
  it('lists the models of an agent, and runs the one chosen unless the request names its own (#530)', async () => {
    const relay = fakeRelay();
    const claude = fakeProvider({
      relay,
      script: replies('Hi.'),
      models: [
        { id: 'opus', name: 'Opus' },
        { id: 'sonnet', name: 'Sonnet' },
      ],
    });
    const agents = createMacAgents([claude], relay, { models: () => ({ claude: 'opus' }) });
    expect((await agents.list())[0]?.models?.map(({ id }) => id)).toEqual(['opus', 'sonnet']);
    const signal = new AbortController().signal;
    await collect(agents.run('claude', request, tools, signal));
    await collect(agents.run('claude', { ...request, model: 'sonnet' }, tools, signal));
    expect(claude.requests.map(({ model }) => model)).toEqual(['opus', 'sonnet']);
  });

  it('names an agent by its handle, capitalized, as the handles are now', async () => {
    const relay = fakeRelay();
    let handles: Record<string, string> = {};
    const agents = createMacAgents([fakeProvider({ relay, script: replies('Hi.') })], relay, {
      handles: () => handles,
    });
    expect((await agents.list())[0]).toMatchObject({
      id: 'claude',
      name: 'Claude',
      handle: 'claude',
    });
    // A change of handle needs no new detection.
    handles = { claude: 'ada' };
    expect((await agents.list())[0]).toMatchObject({ id: 'claude', name: 'Ada', handle: 'ada' });
  });

  it('lists each provider with what it detected', async () => {
    const relay = fakeRelay();
    const agents = createMacAgents(
      [
        fakeProvider({ relay, script: replies('Hi.') }),
        fakeProvider({
          relay,
          id: 'codex',
          name: 'Codex',
          script: replies('Hi.'),
          state: { found: false, help: 'Install it.' },
        }),
      ],
      relay,
    );
    expect(await agents.list()).toEqual([
      { id: 'claude', name: 'Claude', readLimit: 'folder', state: { found: true, signedIn: true } },
      {
        id: 'codex',
        name: 'Codex',
        readLimit: 'folder',
        state: { found: false, help: 'Install it.' },
      },
    ]);
  });

  it('lists an agent that answers in text as one with no toolbox', async () => {
    const relay = fakeRelay();
    const agents = createMacAgents(
      [
        fakeProvider({ relay, script: replies('Hi.') }),
        fakeProvider({
          relay,
          id: 'moby',
          name: 'Moby',
          readLimit: 'machine',
          toolbox: false,
          script: only({ type: 'done', finalText: 'Hi.' }),
        }),
      ],
      relay,
    );
    const [claude, moby] = await agents.list();
    expect(claude).not.toHaveProperty('toolbox');
    expect(moby).toEqual({
      id: 'moby',
      name: 'Moby',
      readLimit: 'machine',
      toolbox: false,
      state: { found: true, signedIn: true },
    });
  });

  it('opens no relay for an agent with no toolbox, and does not fail it for tools that never started', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      id: 'moby',
      name: 'Moby',
      readLimit: 'machine',
      toolbox: false,
      script: only(
        { type: 'status', text: 'Thinking…' },
        { type: 'done', finalText: 'Two words shorter.' },
      ),
    });
    const events = await collect(
      createMacAgents([provider], relay).run('moby', request, tools, new AbortController().signal),
    );
    expect(events).toEqual([
      { type: 'status', text: 'Thinking…' },
      { type: 'done', finalText: 'Two words shorter.' },
    ]);
    expect(relay.counts()).toEqual({ opened: 0, closed: 0 });
    // What it was asked is as the run asked it: no endpoint of a toolbox anywhere.
    expect(provider.requests).toHaveLength(1);
  });

  it('opens a relay for an agent with no toolbox whose tools reach it through a node', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      id: 'moby',
      name: 'Moby',
      readLimit: 'machine',
      toolbox: false,
      nodeTools: true,
      script: replies('Done.'),
    });
    const agents = createMacAgents([provider], relay);
    expect((await agents.list())[0]).toMatchObject({ toolbox: false, nodeTools: true });
    const events = await collect(agents.run('moby', request, tools, new AbortController().signal));
    expect(events.at(-1)).toMatchObject({ type: 'done' });
    // The relay is the run's: opened for it, and closed when it is over.
    expect(relay.counts()).toEqual({ opened: 1, closed: 1 });
  });

  it('passes on a failure of an agent with no toolbox, and looks again at the agents', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      id: 'moby',
      name: 'Moby',
      toolbox: false,
      script: only({ type: 'error', message: 'Moby couldn’t be reached.' }),
    });
    const agents = createMacAgents([provider], relay);
    const detect = vi.spyOn(provider, 'detect');
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(1);
    const events = await collect(agents.run('moby', request, tools, new AbortController().signal));
    expect(events).toEqual([{ type: 'error', message: 'Moby couldn’t be reached.' }]);
    // A failed run may have failed for sign-in: the next list asks again.
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it('lists an agent whose detection threw as not found', async () => {
    const relay = fakeRelay();
    const broken: AgentProvider = {
      ...fakeProvider({ relay, script: replies('Hi.') }),
      detect: () => Promise.reject(new Error('no shell')),
    };
    const [info] = await createMacAgents([broken], relay).list();
    expect(info?.state).toEqual({ found: false, help: "Claude couldn't be checked: no shell" });
  });

  it('opens the relay before the program starts, and hands the provider its endpoint', async () => {
    const relay = fakeRelay();
    const seen: { opened: number; args: string[] }[] = [];
    const provider = fakeProvider({ relay, script: replies('Hi.') });
    const run = provider.run.bind(provider);
    provider.run = (asked, endpoint, signal) => {
      seen.push({ opened: relay.counts().opened, args: endpoint.args });
      return run(asked, endpoint, signal);
    };
    const events = await collect(
      createMacAgents([provider], relay).run(
        'claude',
        request,
        tools,
        new AbortController().signal,
      ),
    );
    expect(seen).toEqual([{ opened: 1, args: ['mcp', '--relay', '/fake/relay-1'] }]);
    expect(events).toEqual([{ type: 'done' }]);
    expect(relay.counts()).toEqual({ opened: 1, closed: 1 });
  });

  it('fails a run whose toolbox never saw initialize, though the program ended well', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      id: 'codex',
      name: 'Codex',
      script: only(
        { type: 'status', text: 'Thinking…' },
        { type: 'done', finalText: "Redlines tools aren't available." },
      ),
    });
    const events = await collect(
      createMacAgents([provider], relay).run('codex', request, tools, new AbortController().signal),
    );
    expect(events).toEqual([
      { type: 'status', text: 'Thinking…' },
      {
        type: 'error',
        message: "Codex couldn't start Redlines' tools. If it happens again, restart Redlines.",
        cause: 'tools',
      },
    ]);
    expect(relay.counts().closed).toBe(1);
  });

  it('passes on a failure the provider reports, and closes the relay', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      async *script({ tools: line }) {
        await line.initialize();
        yield { type: 'error', message: 'Claude has hit its usage limit.' };
      },
    });
    const events = await collect(
      createMacAgents([provider], relay).run(
        'claude',
        request,
        tools,
        new AbortController().signal,
      ),
    );
    expect(events).toEqual([{ type: 'error', message: 'Claude has hit its usage limit.' }]);
    expect(relay.counts()).toEqual({ opened: 1, closed: 1 });
  });

  it('closes the relay when the run is left early', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      async *script({ tools: line }) {
        await line.initialize();
        yield { type: 'status', text: 'Reading' };
        yield { type: 'status', text: 'Still reading' };
      },
    });
    const events = createMacAgents([provider], relay).run(
      'claude',
      request,
      tools,
      new AbortController().signal,
    );
    for await (const event of events) {
      expect(event).toEqual({ type: 'status', text: 'Reading' });
      break;
    }
    expect(relay.counts()).toEqual({ opened: 1, closed: 1 });
  });

  it('keeps what it found for a minute, and looks again after that or when told to forget', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({ relay, script: replies('Hi.') });
    const detect = vi.spyOn(provider, 'detect');
    let now = 1_000;
    const agents = createMacAgents([provider], relay, { now: () => now });
    await Promise.all([agents.list(), agents.list()]);
    expect(detect).toHaveBeenCalledTimes(1);
    now += 59_000;
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(1);
    now += 2_000;
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(2);
    agents.forget();
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(3);
  });

  it('looks again after a run that failed, which may have been for sign-in', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      script: only({ type: 'error', message: "Claude isn't signed in. Run `claude auth login`." }),
    });
    const detect = vi.spyOn(provider, 'detect');
    const agents = createMacAgents([provider], relay);
    await agents.list();
    await collect(agents.run('claude', request, tools, new AbortController().signal));
    await agents.list();
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it('passes on where the program writes its log, and goes on', async () => {
    const relay = fakeRelay();
    const provider = fakeProvider({
      relay,
      async *script({ tools: line }) {
        yield { type: 'started', logPath: '/logs/run.jsonl' };
        await line.initialize();
        yield { type: 'done' };
      },
    });
    const events = await collect(
      createMacAgents([provider], relay).run(
        'claude',
        request,
        tools,
        new AbortController().signal,
      ),
    );
    expect(events).toEqual([{ type: 'started', logPath: '/logs/run.jsonl' }, { type: 'done' }]);
  });

  it('says so when this Mac has no such agent', async () => {
    const relay = fakeRelay();
    const events = await collect(
      createMacAgents([], relay).run('gemini', request, tools, new AbortController().signal),
    );
    expect(events).toEqual([
      { type: 'error', message: 'There is no agent named gemini here.', cause: 'no-agent' },
    ]);
    expect(relay.counts().opened).toBe(0);
  });

  it('fails out loud when the relay cannot open', async () => {
    const broken: HostRelay = { open: () => Promise.reject(new Error('no socket')) };
    const provider = fakeProvider({ relay: fakeRelay(), script: replies('Hi.') });
    const events = await collect(
      createMacAgents([provider], broken).run(
        'claude',
        request,
        tools,
        new AbortController().signal,
      ),
    );
    expect(events).toEqual([
      {
        type: 'error',
        message: "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
        cause: 'tools',
      },
    ]);
    expect(provider.requests).toEqual([]);
  });

  it('adds the agents of a list the host keeps, as that list is at each look', async () => {
    const relay = fakeRelay();
    let more = [fakeProvider({ relay, id: 'gemini', name: 'Gemini', script: replies('Hi.') })];
    const agents = createMacAgents([fakeProvider({ relay, script: replies('Hi.') })], relay, {
      more: () => Promise.resolve(more),
    });
    expect((await agents.list()).map(({ id }) => id)).toEqual(['claude', 'gemini']);
    const gemini = await collect(
      agents.run('gemini', request, tools, new AbortController().signal),
    );
    expect(gemini.at(-1)?.type).toBe('done');

    // One added since: it runs without waiting for the next look, and the next look lists it.
    more = [...more, fakeProvider({ relay, id: 'goose', name: 'Goose', script: replies('Hi.') })];
    const goose = await collect(agents.run('goose', request, tools, new AbortController().signal));
    expect(goose.at(-1)?.type).toBe('done');
    agents.forget();
    expect((await agents.list()).map(({ id }) => id)).toEqual(['claude', 'gemini', 'goose']);

    // A list that can't be read leaves the providers the app has.
    const failing = createMacAgents([fakeProvider({ relay, script: replies('Hi.') })], relay, {
      more: () => Promise.reject(new Error('no list')),
    });
    expect((await failing.list()).map(({ id }) => id)).toEqual(['claude']);
  });
});
