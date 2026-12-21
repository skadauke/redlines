// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PANE_REQUEST_KEY,
  REQUEST_MS,
  requestPane,
  takePaneRequest,
  takeRequestedAction,
  takeRequestedSetting,
  watchPaneRequests,
} from './pane-request.ts';
import { PANES } from './panes.ts';

afterEach(() => localStorage.clear());

/** What another window's `setItem` tells this one. */
function told(newValue: string | null) {
  window.dispatchEvent(new StorageEvent('storage', { key: PANE_REQUEST_KEY, newValue }));
}

describe('a request for a pane', () => {
  it('knows every pane of the window', () => {
    for (const { id } of PANES) {
      requestPane(id);
      expect(takePaneRequest()).toBe(id);
    }
  });

  it('is taken by the window that opens, and only once', () => {
    requestPane('agents', 1000);
    expect(takePaneRequest(1500)).toBe('agents');
    expect(localStorage.getItem(PANE_REQUEST_KEY)).toBeNull();
    expect(takePaneRequest(1500)).toBeNull();
  });

  it('is no request when it waited too long for a window, or comes from the future', () => {
    requestPane('agents', 1000);
    expect(takePaneRequest(1000 + REQUEST_MS + 1)).toBeNull();
    requestPane('agents', 1000 + REQUEST_MS + 1);
    expect(takePaneRequest(1000)).toBeNull();
    // Taken away all the same, so that it is never found later.
    expect(localStorage.getItem(PANE_REQUEST_KEY)).toBeNull();
  });

  it('is no request when it is not one', () => {
    for (const stored of [
      'agents',
      '{',
      'null',
      '[]',
      JSON.stringify({ pane: 'nowhere', at: 1000 }),
      JSON.stringify({ pane: 5, at: 1000 }),
      JSON.stringify({ pane: 'agents' }),
      JSON.stringify({ pane: 'agents', at: 'now' }),
    ]) {
      localStorage.setItem(PANE_REQUEST_KEY, stored);
      expect(takePaneRequest(1000), stored).toBeNull();
    }
    expect(takePaneRequest()).toBeNull();
  });

  it('survives storage that is switched off', () => {
    const broken = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: broken, setItem: broken, removeItem: broken });
    expect(() => requestPane('agents')).not.toThrow();
    expect(takePaneRequest()).toBeNull();
    vi.unstubAllGlobals();
  });

  it('is a change every time, even for the same pane, so that an open window is told', () => {
    requestPane('agents', 1000);
    const first = localStorage.getItem(PANE_REQUEST_KEY);
    requestPane('agents', 2000);
    expect(localStorage.getItem(PANE_REQUEST_KEY)).not.toBe(first);
  });
});

describe('watching for requests', () => {
  it('shows the pane to a window that is open, and takes the request away', () => {
    const shown: string[] = [];
    const stop = watchPaneRequests((pane) => shown.push(pane));
    requestPane('agents');
    told(localStorage.getItem(PANE_REQUEST_KEY));
    expect(shown).toEqual(['agents']);
    expect(localStorage.getItem(PANE_REQUEST_KEY)).toBeNull();
    stop();
    told(JSON.stringify({ pane: 'editor', at: Date.now() }));
    expect(shown).toEqual(['agents']);
  });

  it('hears nothing of other keys, a request taken away, or one that is not one', () => {
    const shown: string[] = [];
    const stop = watchPaneRequests((pane) => shown.push(pane));
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'redlines.settings',
        newValue: JSON.stringify({ pane: 'agents', at: Date.now() }),
      }),
    );
    told(null);
    told('agents');
    told(JSON.stringify({ pane: 'agents', at: Date.now() - REQUEST_MS - 5 }));
    expect(shown).toEqual([]);
    stop();
  });
});

describe('a request that asks for something besides the pane (#1382)', () => {
  it('carries Add Agent… or a new look at the agents, which the window takes once', () => {
    for (const action of ['add', 'check'] as const) {
      requestPane('agents', 1000, action);
      expect(takePaneRequest(1500)).toBe('agents');
      expect(takeRequestedAction()).toBe(action);
      expect(takeRequestedAction()).toBeNull();
    }
  });

  it('carries the agent whose sheet a failure’s button opens (#1878)', () => {
    requestPane('agents', 1000, { agent: 'claude' });
    expect(takePaneRequest(1000)).toBe('agents');
    expect(takeRequestedAction()).toEqual({ agent: 'claude' });
    expect(takeRequestedAction()).toBeNull();
    // Sign In… asks for the agent's own sign-in there; anything else but true is no such ask.
    requestPane('agents', 1000, { agent: 'claude', signIn: true });
    expect(takePaneRequest(1000)).toBe('agents');
    expect(takeRequestedAction()).toEqual({ agent: 'claude', signIn: true });
    localStorage.setItem(
      PANE_REQUEST_KEY,
      JSON.stringify({ pane: 'agents', at: 1000, action: { agent: 'claude', signIn: 'yes' } }),
    );
    expect(takePaneRequest(1000)).toBe('agents');
    expect(takeRequestedAction()).toEqual({ agent: 'claude' });
    // An agent that isn't named, or isn't a name, is no action.
    for (const action of [{ agent: '' }, { agent: 4 }, { other: 'claude' }]) {
      localStorage.setItem(PANE_REQUEST_KEY, JSON.stringify({ pane: 'agents', at: 1000, action }));
      expect(takePaneRequest(1000)).toBe('agents');
      expect(takeRequestedAction()).toBeNull();
    }
  });

  it('asks nothing besides the pane when it has no action, and forgets an earlier one', () => {
    requestPane('agents', 1000, 'add');
    expect(takePaneRequest(1000)).toBe('agents');
    // Not taken by the window, and another request comes with none.
    requestPane('agents', 2000);
    expect(takePaneRequest(2000)).toBe('agents');
    expect(takeRequestedAction()).toBeNull();
  });

  it('knows no other action, and none from a request that is no request', () => {
    localStorage.setItem(
      PANE_REQUEST_KEY,
      JSON.stringify({ pane: 'agents', at: 1000, action: 'x' }),
    );
    expect(takePaneRequest(1000)).toBe('agents');
    expect(takeRequestedAction()).toBeNull();
    localStorage.setItem(
      PANE_REQUEST_KEY,
      JSON.stringify({ pane: 'nowhere', at: 1000, action: 'add' }),
    );
    expect(takePaneRequest(1000)).toBeNull();
    expect(takeRequestedAction()).toBeNull();
  });

  it('reaches a window that is open with the pane, and the action to take', () => {
    const heard: (string | null)[] = [];
    const stop = watchPaneRequests((pane) =>
      heard.push(`${pane}:${JSON.stringify(takeRequestedAction())}`),
    );
    requestPane('agents', Date.now(), 'check');
    told(localStorage.getItem(PANE_REQUEST_KEY));
    expect(heard).toEqual(['agents:"check"']);
    stop();
  });

  it('carries the setting a sentence’s link names, which the window takes once (#1879)', () => {
    requestPane('agents', Date.now(), undefined, 'Agents may read');
    expect(takePaneRequest()).toBe('agents');
    expect(takeRequestedSetting()).toBe('Agents may read');
    expect(takeRequestedSetting()).toBeNull();
    // A request with none, or one that is no request, names none.
    requestPane('general');
    expect(takePaneRequest()).toBe('general');
    expect(takeRequestedSetting()).toBeNull();
    for (const setting of [42, '', 'x'.repeat(81)]) {
      localStorage.setItem(
        PANE_REQUEST_KEY,
        JSON.stringify({ pane: 'agents', at: Date.now(), setting }),
      );
      expect(takePaneRequest()).toBe('agents');
      expect(takeRequestedSetting()).toBeNull();
    }
  });
});
