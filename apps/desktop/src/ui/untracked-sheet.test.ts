// @vitest-environment happy-dom
// The sheet that asks whether to make an edit without tracking (#1601): a key pressed as it opens,
// such as the Return after a word typed fast on a `:::` line, answers nothing; once it can have been
// seen, Return and Escape are Cancel and ⌘Return is Make Edit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UntrackedAnswer } from '@redlines/editor';
import { createUntrackedSheet } from './untracked-sheet.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** A sheet in the page, asked once: the answer, when there is one. */
function ask() {
  vi.useFakeTimers();
  const container = document.createElement('div');
  document.body.append(container);
  const sheet = createUntrackedSheet({
    container,
    path: () => null,
    answers: { skipped: () => false, skip: () => {} },
    restoreFocus: () => {},
  });
  let answer: UntrackedAnswer | undefined;
  void sheet
    .ask('untrackable', {
      title: "Changes on a ::: line can't be tracked. Make the edit without tracking?",
      detail: 'Without tracking, the edit leaves no change to accept or reject.',
    })
    .then((a) => (answer = a));
  const press = (key: string, meta = false) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, metaKey: meta, bubbles: true, cancelable: true }),
    );
  return { press, answer: () => answer, open: () => document.querySelector('.rl-sheet') !== null };
}

describe('the untracked sheet', () => {
  for (const [key, meta] of [
    ['Enter', false],
    ['Escape', false],
    ['Enter', true],
  ] as const) {
    it(`takes no answer from ${meta ? '⌘' : ''}${key} pressed as it opens`, async () => {
      const sheet = ask();
      sheet.press(key, meta);
      await vi.advanceTimersByTimeAsync(0);
      expect(sheet.open()).toBe(true);
      expect(sheet.answer()).toBeUndefined();
    });
  }

  it('says when it answers keys, so that a check waits for it and not for a time', async () => {
    const sheet = ask();
    const shown = () => document.querySelector('.rl-sheet')!;
    expect(shown().hasAttribute('data-ready')).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(shown().hasAttribute('data-ready')).toBe(true);
    sheet.press('Enter');
    await vi.advanceTimersByTimeAsync(0);
    expect(sheet.answer()).toBe('cancel');
  });

  it('is Cancel on Return and Escape once it can have been seen, and Make Edit on ⌘Return', async () => {
    for (const [key, meta, expected] of [
      ['Enter', false, 'cancel'],
      ['Escape', false, 'cancel'],
      ['Enter', true, 'make'],
    ] as const) {
      const sheet = ask();
      await vi.advanceTimersByTimeAsync(200);
      sheet.press(key, meta);
      await vi.advanceTimersByTimeAsync(0);
      expect(sheet.answer(), `${meta ? '⌘' : ''}${key}`).toBe(expected);
      expect(sheet.open()).toBe(false);
      vi.useRealTimers();
    }
  });
});
