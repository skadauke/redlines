// @vitest-environment happy-dom
import type { AgentEvent, HostAgents } from '@redlines/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEAT_MS, STALE_MS, trackAgentRuns, WORK_KEY } from './agent-activity.ts';

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

/** Host agents whose runs each wait for the test to let them go on, one event at a time. */
function hostAgents() {
  const runs: {
    push: (event: AgentEvent) => void;
    end: () => void;
    fail: (error: Error) => void;
  }[] = [];
  const agents: HostAgents = {
    list: () => Promise.resolve([]),
    run: () => {
      const queue: AgentEvent[] = [];
      let wake: () => void = () => {};
      const state: { ended: Error | true | null } = { ended: null };
      runs.push({
        push: (event) => (queue.push(event), wake()),
        end: () => ((state.ended = true), wake()),
        fail: (error) => ((state.ended = error), wake()),
      });
      return (async function* () {
        for (;;) {
          while (queue.length > 0) yield queue.shift()!;
          if (state.ended instanceof Error) throw state.ended;
          if (state.ended) return;
          await new Promise<void>((resolve) => (wake = resolve));
        }
      })();
    },
    forget: () => {},
  };
  return { agents, runs };
}

const text = { kind: 'text', text: 'Hello' } as unknown as AgentEvent;

async function drain(run: AsyncIterable<AgentEvent>) {
  for await (const event of run) void event;
}

describe('whether an agent is at work (#1558)', () => {
  it('is not at work before a run, and keeps every other part of the host’s agents', () => {
    const { agents } = hostAgents();
    const tracked = trackAgentRuns(agents);
    expect(tracked.busy()).toBe(false);
    expect(Object.keys(tracked.agents).sort()).toEqual(Object.keys(agents).sort());
  });

  it('is at work from the start of a run to its end, and passes its events on', async () => {
    const { agents, runs } = hostAgents();
    const tracked = trackAgentRuns(agents, { storage: localStorage });
    const seen: AgentEvent[] = [];
    const done = (async () => {
      for await (const event of tracked.agents.run(
        'claude',
        {} as never,
        {} as never,
        new AbortController().signal,
      )) {
        seen.push(event);
      }
    })();
    await Promise.resolve();
    expect(tracked.busy()).toBe(true);
    runs[0]!.push(text);
    await Promise.resolve();
    runs[0]!.end();
    await done;
    expect(seen).toEqual([text]);
    expect(tracked.busy()).toBe(false);
  });

  it('counts every run, and is at work until the last one ends', async () => {
    const { agents, runs } = hostAgents();
    const tracked = trackAgentRuns(agents, { storage: localStorage });
    const one = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    const two = drain(
      tracked.agents.run('codex', {} as never, {} as never, new AbortController().signal),
    );
    await Promise.resolve();
    runs[0]!.end();
    await one;
    expect(tracked.busy()).toBe(true);
    runs[1]!.end();
    await two;
    expect(tracked.busy()).toBe(false);
  });

  it('is not at work once a run failed, or the one reading it stopped early', async () => {
    const { agents, runs } = hostAgents();
    const tracked = trackAgentRuns(agents, { storage: localStorage });
    const failing = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    await Promise.resolve();
    runs[0]!.fail(new Error('It broke.'));
    await expect(failing).rejects.toThrow('It broke.');
    expect(tracked.busy()).toBe(false);

    const stopped = (async () => {
      for await (const event of tracked.agents.run(
        'claude',
        {} as never,
        {} as never,
        new AbortController().signal,
      )) {
        void event;
        break;
      }
    })();
    await Promise.resolve();
    runs[1]!.push(text);
    await stopped;
    expect(tracked.busy()).toBe(false);
  });

  it('says so in the page’s storage while at work, now and then, and takes it back at the end', async () => {
    vi.useFakeTimers();
    const { agents, runs } = hostAgents();
    const tracked = trackAgentRuns(agents, { token: 'a', storage: localStorage });
    const done = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(localStorage.getItem(WORK_KEY)).toMatch(/^a:\d+$/);
    const first = localStorage.getItem(WORK_KEY);
    await vi.advanceTimersByTimeAsync(BEAT_MS + 10);
    expect(localStorage.getItem(WORK_KEY)).not.toBe(first);
    runs[0]!.end();
    await vi.advanceTimersByTimeAsync(0);
    await done;
    expect(localStorage.getItem(WORK_KEY)).toBeNull();
  });

  it('knows that another window is at work while its word is fresh, and not once it is stale or its own', () => {
    const { agents } = hostAgents();
    let time = 100_000;
    const tracked = trackAgentRuns(agents, { token: 'a', now: () => time, storage: localStorage });
    localStorage.setItem(WORK_KEY, `b:${time}`);
    expect(tracked.busy()).toBe(true);
    time += STALE_MS - 1;
    expect(tracked.busy()).toBe(true);
    time += 1;
    expect(tracked.busy()).toBe(false);
    // Its own word never says another is at work.
    localStorage.setItem(WORK_KEY, `a:${time}`);
    expect(tracked.busy()).toBe(false);
    for (const nonsense of ['b', 'b:x', ':', '']) {
      localStorage.setItem(WORK_KEY, nonsense);
      expect(tracked.busy(), nonsense).toBe(false);
    }
  });

  it('takes back only its own word, and counts a run lost after two hours as no run', async () => {
    const { agents, runs } = hostAgents();
    let time = 1_000;
    const tracked = trackAgentRuns(agents, { token: 'a', now: () => time, storage: localStorage });
    const lost = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    await Promise.resolve();
    localStorage.setItem(WORK_KEY, `b:${time}`);
    runs[0]!.end();
    await lost;
    expect(localStorage.getItem(WORK_KEY)).toBe(`b:${time}`);

    const stuck = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    await Promise.resolve();
    expect(tracked.busy()).toBe(true);
    time += 2 * 60 * 60 * 1000 + 1;
    localStorage.removeItem(WORK_KEY);
    expect(tracked.busy()).toBe(false);
    runs[1]!.end();
    await stuck;
  });

  it('works where the storage is switched off', async () => {
    const { agents, runs } = hostAgents();
    const broken = () => {
      throw new Error('SecurityError');
    };
    const tracked = trackAgentRuns(agents, {
      storage: { getItem: broken, setItem: broken, removeItem: broken },
    });
    const done = drain(
      tracked.agents.run('claude', {} as never, {} as never, new AbortController().signal),
    );
    await Promise.resolve();
    expect(tracked.busy()).toBe(true);
    runs[0]!.end();
    await done;
    expect(tracked.busy()).toBe(false);
  });
});
