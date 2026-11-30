// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenClawConnection } from './connection.ts';
import { guidedModel, type GuidedDeps } from './guided.ts';

const moby: OpenClawConnection = {
  handle: 'moby-ada',
  name: 'Moby',
  computer: 'studio-mini',
  url: 'wss://studio-mini.yak-bebop.ts.net',
  level: 'suggest',
  folders: [],
  created: 1,
  node_token: true,
  operator_token: true,
  device_key: true,
};

function deps(list: () => OpenClawConnection[], openSetup: () => void): GuidedDeps {
  return {
    connections: {
      list: () => Promise.resolve(list()),
      change: () => Promise.resolve(list()),
      remove: () => Promise.resolve(list()),
    },
    node: {
      connect: () => Promise.resolve(),
      status: () => Promise.resolve({ state: 'connected', tools: 6 }),
      stop: () => Promise.resolve(),
    },
    chooseFolder: () => Promise.resolve(null),
    openSetup,
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('the OpenClaw agents of Preferences › Agents', () => {
  it('opens the setup in its own window, and draws no setup sheet in the pane', () => {
    const open = vi.fn();
    const model = guidedModel(
      deps(() => [], open),
      { alive: () => true },
    );
    model.openSetup();
    expect(open).toHaveBeenCalledTimes(1);
    expect(model.problem.textContent).toBe('');
    model.stop();
  });

  it('knows what the setup window made as it is made, with no connection before it', async () => {
    vi.useFakeTimers();
    let list: OpenClawConnection[] = [];
    const model = guidedModel(
      deps(() => list, vi.fn()),
      { alive: () => true },
    );
    const heard = vi.fn();
    model.subscribe(heard);
    await vi.advanceTimersByTimeAsync(10);
    expect(model.list()).toEqual([]);
    // Another window adds a connection: the pane looks again by itself, and is told.
    list = [moby];
    await vi.advanceTimersByTimeAsync(3500);
    expect(model.list().map((connection) => connection.handle)).toEqual(['moby-ada']);
    expect(model.status('moby-ada')).toEqual({ state: 'connected', tools: 6 });
    expect(heard).toHaveBeenCalled();
    // A look that finds nothing new says nothing.
    const times = heard.mock.calls.length;
    await vi.advanceTimersByTimeAsync(7000);
    expect(heard).toHaveBeenCalledTimes(times);
    model.stop();
  });

  it('draws a connection’s card, with who it writes as, its level and its folders', async () => {
    vi.useFakeTimers();
    const model = guidedModel(
      deps(() => [moby], vi.fn()),
      { alive: () => true },
    );
    await vi.advanceTimersByTimeAsync(10);
    const card = model.card(moby);
    expect(card.getAttribute('data-agent')).toBe('moby-ada');
    expect(card.textContent).toContain('Moby');
    expect(card.textContent).toContain('moby-ada');
    expect(card.textContent).toContain('Suggest');
    model.stop();
  });

  it('says so when the window can’t be opened', () => {
    const model = guidedModel(
      deps(
        () => [],
        () => {
          throw new Error('The setup window couldn’t open.');
        },
      ),
      { alive: () => true },
    );
    model.openSetup();
    expect(model.problem.textContent).toContain('The setup window couldn’t open.');
    model.stop();
  });
});
