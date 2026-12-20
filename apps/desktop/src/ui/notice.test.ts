// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotice, NOTICE_FLOOR_MS } from './notice.ts';
import { stayMs } from './notifications.ts';

describe('the passing words at the top center (#1863)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function setup() {
    const notice = createNotice(document.body);
    const box = document.querySelector<HTMLElement>('.rl-notice')!;
    return { notice, box };
  }

  // What ⌘B says in a code span: nine words, which build 24 showed for 2.4 seconds.
  const REFUSAL = 'Select the whole code span to format it.';

  it('stay as long as their words take to read, by the one rule', () => {
    const { notice, box } = setup();
    const stay = stayMs(REFUSAL, NOTICE_FLOOR_MS);
    // About twice as long as the 2.4 seconds every notice had.
    expect(stay).toBe(4400);
    notice.flash(REFUSAL);
    expect(box.hidden).toBe(false);
    expect(box.textContent).toBe(REFUSAL);
    vi.advanceTimersByTime(stay - 1);
    expect(box.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(box.hidden).toBe(true);
    expect(box.textContent).toBe('');
  });

  it('stay their floor when they are a word or two', () => {
    const { notice, box } = setup();
    notice.flash('Saved.');
    vi.advanceTimersByTime(NOTICE_FLOOR_MS - 1);
    expect(box.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(box.hidden).toBe(true);
  });

  it('stay while the pointer rests on them', () => {
    const { notice, box } = setup();
    const stay = stayMs(REFUSAL, NOTICE_FLOOR_MS);
    notice.flash(REFUSAL);
    vi.advanceTimersByTime(stay - 1);
    box.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(stay * 10);
    expect(box.hidden).toBe(false);
    box.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(stay - 1);
    expect(box.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(box.hidden).toBe(true);
  });

  it('give the next words their own time, from when they come', () => {
    const { notice, box } = setup();
    const long = stayMs(REFUSAL, NOTICE_FLOOR_MS);
    notice.flash(REFUSAL);
    vi.advanceTimersByTime(long - 1);
    notice.flash('Zoom 110%');
    const short = stayMs('Zoom 110%', NOTICE_FLOOR_MS);
    vi.advanceTimersByTime(short - 1);
    expect(box.textContent).toBe('Zoom 110%');
    expect(box.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(box.hidden).toBe(true);
  });

  it('are gone with the notice', () => {
    const { notice } = setup();
    notice.flash(REFUSAL);
    notice.destroy();
    expect(document.querySelector('.rl-notices')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
