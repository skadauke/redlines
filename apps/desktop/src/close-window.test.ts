import { describe, expect, it, vi } from 'vitest';
import { closeQuietly, QUIET_MS, type ClosingWindow } from './close-window.ts';

/** A window that writes down what is done to it, in order. */
function windowAndLog(hide: () => Promise<void> = () => Promise.resolve()) {
  const log: string[] = [];
  const win: ClosingWindow = {
    hide: async () => {
      log.push('hide');
      await hide();
    },
    destroy: () => {
      log.push('destroy');
      return Promise.resolve();
    },
  };
  const wait = (ms: number) => {
    log.push(`wait ${ms}`);
    return Promise.resolve();
  };
  return { win, wait, log };
}

describe('closing a document window (#1860)', () => {
  it('hides it, lets a few frames pass, then destroys it', async () => {
    const { win, wait, log } = windowAndLog();
    await closeQuietly(win, wait);
    expect(log).toEqual(['hide', `wait ${QUIET_MS}`, 'destroy']);
    // A few frames at 60 Hz, and not long enough to be seen.
    expect(QUIET_MS).toBeGreaterThanOrEqual(34);
    expect(QUIET_MS).toBeLessThanOrEqual(100);
  });

  it('destroys it all the same when it can’t be hidden', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { win, wait, log } = windowAndLog(() => Promise.reject(new Error('no')));
    await closeQuietly(win, wait);
    expect(log).toEqual(['hide', 'destroy']);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it('waits on a real timer by default', async () => {
    vi.useFakeTimers();
    const { win, log } = windowAndLog();
    const closing = closeQuietly(win);
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1);
    expect(log).toEqual(['hide']);
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(log).toEqual(['hide', 'destroy']);
    vi.useRealTimers();
  });
});
