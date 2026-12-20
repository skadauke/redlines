// @vitest-environment happy-dom
import { stayMs } from '@redlines/plugin-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorLine, flash, FLASH_MS } from './shared.ts';

describe('the line of a refused action in a card (#1863)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const LONG =
    'The list of changes at the end of this file is damaged, so nothing can be accepted or ' +
    'rejected until it is fixed in Plain.';

  function line() {
    const made = errorLine('rl-card-error');
    document.body.append(made);
    return made;
  }

  it('stays as long as its words take to read, by the one rule', () => {
    const made = line();
    const stay = stayMs(LONG, FLASH_MS);
    expect(stay).toBeGreaterThan(FLASH_MS);
    flash(made, LONG);
    expect(made.hidden).toBe(false);
    expect(made.textContent).toBe(LONG);
    vi.advanceTimersByTime(stay - 1);
    expect(made.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(made.hidden).toBe(true);
  });

  it('stays its floor when it is short', () => {
    const made = line();
    flash(made, 'Not now.');
    vi.advanceTimersByTime(FLASH_MS - 1);
    expect(made.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(made.hidden).toBe(true);
  });

  it('stays while the pointer rests on it', () => {
    const made = line();
    flash(made, 'Not now.');
    made.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(FLASH_MS * 10);
    expect(made.hidden).toBe(false);
    made.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(FLASH_MS);
    expect(made.hidden).toBe(true);
  });

  it('gives the next message its own time', () => {
    const made = line();
    flash(made, LONG);
    vi.advanceTimersByTime(FLASH_MS - 1);
    flash(made, 'Not now.');
    vi.advanceTimersByTime(FLASH_MS - 1);
    expect(made.hidden).toBe(false);
    expect(made.textContent).toBe('Not now.');
    vi.advanceTimersByTime(1);
    expect(made.hidden).toBe(true);
  });
});
