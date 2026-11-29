import { describe, expect, it } from 'vitest';
import { AGENTS_UNAVAILABLE, agentsUnavailable, noAgents } from './agents-available.ts';

describe('agents on each system', () => {
  it('are there on macOS and Linux, and not yet on Windows', () => {
    expect(agentsUnavailable('mac')).toBeNull();
    expect(agentsUnavailable('linux')).toBeNull();
    expect(agentsUnavailable('windows')).toBe('Agents aren’t available on Windows yet.');
  });

  it('on Windows, none is found, and a run says why rather than calling the app', async () => {
    const agents = noAgents(AGENTS_UNAVAILABLE);
    expect(agents.unavailable).toBe(AGENTS_UNAVAILABLE);
    expect(await agents.list()).toEqual([]);
    const run = agents.run(
      'claude',
      { prompt: 'Hi' } as never,
      {} as never,
      new AbortController().signal,
    );
    await expect(run[Symbol.asyncIterator]().next()).rejects.toThrow(AGENTS_UNAVAILABLE);
  });
});
