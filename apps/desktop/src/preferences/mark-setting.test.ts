// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FADE_MS, MARK_MS, markSetting } from './mark-setting.ts';

/** A row as the panes draw one: its label, and its control. */
function row(label: string): HTMLElement {
  const root = document.createElement('div');
  root.className = 'rl-pref-row';
  root.dataset['row'] = label;
  const control = document.createElement('div');
  control.className = 'rl-pref-control';
  control.append(document.createElement('select'));
  root.append(control);
  return root;
}

describe('the setting a sentence’s link asked for (#1879)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('is scrolled to, given the keyboard and marked for a moment', () => {
    const pane = document.createElement('div');
    const other = row('Other agents');
    const asked = row('Agents may read');
    pane.append(other, asked);
    document.body.append(pane);
    const scrolled = vi.fn();
    asked.scrollIntoView = scrolled;
    markSetting(pane, 'Agents may read');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(asked.classList.contains('rl-pref-row-marked')).toBe(true);
    expect(other.classList.contains('rl-pref-row-marked')).toBe(false);
    expect(document.activeElement).toBe(asked.querySelector('select'));
    vi.advanceTimersByTime(MARK_MS);
    expect(asked.classList.contains('rl-pref-row-marked')).toBe(false);
    expect(asked.classList.contains('rl-pref-row-unmarking')).toBe(true);
    // Once faded, nothing of the mark is left on the row.
    vi.advanceTimersByTime(FADE_MS);
    expect(asked.className).toBe('rl-pref-row');
  });

  it('is waited for when the pane draws it a little later', async () => {
    const pane = document.createElement('div');
    document.body.append(pane);
    markSetting(pane, 'Agents may read');
    const asked = row('Agents may read');
    pane.append(asked);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.classList.contains('rl-pref-row-marked')).toBe(true);
  });

  it('marks nothing when no row has the label, and stops waiting', async () => {
    const pane = document.createElement('div');
    document.body.append(pane);
    markSetting(pane, 'Agents may "read"');
    await vi.advanceTimersByTimeAsync(5000);
    const late = row('Agents may "read"');
    pane.append(late);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.classList.contains('rl-pref-row-marked')).toBe(false);
  });

  it('takes the mark away when the pane changes first', () => {
    const pane = document.createElement('div');
    const asked = row('Agents may read');
    pane.append(asked);
    document.body.append(pane);
    const unmark = markSetting(pane, 'Agents may read');
    unmark();
    expect(asked.classList.contains('rl-pref-row-marked')).toBe(false);
  });
});
