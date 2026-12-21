// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENTS_CHANGED_KEY,
  SIGNING_IN_KEY,
  announceAgentsChanged,
  announceSignInStarted,
  waitForSignIn,
  watchAgentsChanged,
} from './agent-changes.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('announcing that an agent changed', () => {
  it('is a change every time, so that every other window is told', () => {
    announceAgentsChanged(1000);
    const first = localStorage.getItem(AGENTS_CHANGED_KEY);
    announceAgentsChanged(2000);
    expect(localStorage.getItem(AGENTS_CHANGED_KEY)).not.toBe(first);
  });

  it('is heard by a window that watches, and by no other key', () => {
    const heard: string[] = [];
    const stop = watchAgentsChanged(() => heard.push('changed'));
    window.dispatchEvent(new StorageEvent('storage', { key: AGENTS_CHANGED_KEY, newValue: '1' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'redlines.settings', newValue: '1' }));
    window.dispatchEvent(new StorageEvent('storage', { key: AGENTS_CHANGED_KEY, newValue: null }));
    expect(heard).toEqual(['changed']);
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: AGENTS_CHANGED_KEY, newValue: '2' }));
    expect(heard).toEqual(['changed']);
  });

  it('survives storage that is switched off', () => {
    const broken = () => {
      throw new Error('SecurityError');
    };
    vi.stubGlobal('localStorage', { setItem: broken });
    expect(() => announceAgentsChanged()).not.toThrow();
  });
});

describe('saying that Preferences started a sign-in (#1878)', () => {
  const said = (agent: unknown) =>
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: SIGNING_IN_KEY,
        newValue: JSON.stringify({ agent, at: 1 }),
      }),
    );

  it('writes the agent, and a change every time', () => {
    announceSignInStarted('claude', 1000);
    const first = localStorage.getItem(SIGNING_IN_KEY);
    expect(JSON.parse(first ?? 'null')).toEqual({ agent: 'claude', at: 1000 });
    announceSignInStarted('claude', 2000);
    expect(localStorage.getItem(SIGNING_IN_KEY)).not.toBe(first);
  });

  it('is waited for by the agent it names, and no other', async () => {
    const claude = waitForSignIn('claude', 1000);
    said('codex');
    window.dispatchEvent(new StorageEvent('storage', { key: SIGNING_IN_KEY, newValue: 'junk' }));
    said('claude');
    await expect(claude).resolves.toBe(true);
  });

  it('is no sign-in when none is said in time', async () => {
    vi.useFakeTimers();
    try {
      const codex = waitForSignIn('codex', 1000);
      said('claude');
      vi.advanceTimersByTime(1000);
      await expect(codex).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('survives storage that is switched off', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('SecurityError');
      },
    });
    expect(() => announceSignInStarted('claude')).not.toThrow();
  });
});
