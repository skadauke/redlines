// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportWelcome, watchWelcomeResult, WELCOME_RESULT_KEY } from './welcome-request.ts';

beforeEach(() => localStorage.clear());

/** What another window's `setItem` tells this one. */
function told(key: string, newValue: string | null): void {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
}

describe('how the first run’s screens ended', () => {
  it('is told once to the window that asked, and taken away', () => {
    const ended = vi.fn();
    watchWelcomeResult(ended);
    reportWelcome('finished');
    told(WELCOME_RESULT_KEY, localStorage.getItem(WELCOME_RESULT_KEY));
    told(WELCOME_RESULT_KEY, JSON.stringify({ result: 'skipped', at: Date.now() }));
    expect(ended).toHaveBeenCalledExactlyOnceWith('finished');
    expect(localStorage.getItem(WELCOME_RESULT_KEY)).toBeNull();
  });
});
