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

  // #2193: the review bar's Accept asks with the keyboard in the bar; after the answer it is there
  // again. From the editor's text it goes back as the host gives it (`restoreFocus`).
  it('gives the keyboard back where it was when it closes', async () => {
    vi.useFakeTimers();
    for (const [where, inText] of [
      ['a panel', false],
      ['the text', true],
    ] as const) {
      document.body.replaceChildren();
      const container = document.createElement('div');
      const editor = document.createElement('div');
      editor.className = 'cm-content';
      editor.tabIndex = 0;
      const panel = document.createElement('div');
      panel.tabIndex = -1;
      container.append(editor, panel);
      document.body.append(container);
      const restored: string[] = [];
      const sheet = createUntrackedSheet({
        container,
        path: () => null,
        answers: { skipped: () => false, skip: () => {} },
        restoreFocus: () => restored.push('editor'),
      });
      (inText ? editor : panel).focus();
      const answer = sheet.ask('accept-pending', { title: 'Accept?', confirm: 'Accept' });
      expect(document.activeElement?.textContent, where).toBe('Cancel');
      await vi.advanceTimersByTimeAsync(200);
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(await answer, where).toBe('cancel');
      if (inText) expect(restored, where).toEqual(['editor']);
      else {
        expect(restored, where).toEqual([]);
        expect(document.activeElement, where).toBe(panel);
      }
    }
  });

  // #2486's review: the element that had the keyboard can be hidden or disabled by the time the
  // sheet closes (the review bar, after its last change was accepted): the editor takes it.
  it('gives the keyboard to the editor when what had it can’t take it back', async () => {
    vi.useFakeTimers();
    for (const how of ['hidden', 'disabled'] as const) {
      document.body.replaceChildren();
      const container = document.createElement('div');
      const back = document.createElement('button');
      container.append(back);
      document.body.append(container);
      const restored: string[] = [];
      const sheet = createUntrackedSheet({
        container,
        path: () => null,
        answers: { skipped: () => false, skip: () => {} },
        restoreFocus: () => restored.push('editor'),
      });
      back.focus();
      expect(document.activeElement, how).toBe(back);
      const answer = sheet.ask('accept-pending', { title: 'Accept?', confirm: 'Accept' });
      if (how === 'hidden') back.hidden = true;
      else back.disabled = true;
      await vi.advanceTimersByTimeAsync(200);
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      expect(await answer, how).toBe('cancel');
      expect(restored, how).toEqual(['editor']);
    }
  });
});
