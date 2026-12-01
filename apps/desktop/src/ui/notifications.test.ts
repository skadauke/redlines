// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGE_PLACES, type MessageKind } from './messages.ts';
import { createNotice } from './notice.ts';
import {
  createNotifications,
  kindOf,
  PASSING_MS,
  READING_BASE_MS,
  stayMs,
  WORD_MS,
} from './notifications.ts';

function setup() {
  // A stand-in for the editor, which has the keyboard while a notification comes and goes.
  const editor = document.createElement('textarea');
  document.body.append(editor);
  editor.focus();
  const notifications = createNotifications(document.body);
  const stack = () => {
    const found = document.querySelector<HTMLElement>('.rl-notifications');
    if (!found) throw new Error('no notification stack');
    return found;
  };
  const cards = () => [...stack().querySelectorAll<HTMLElement>('.rl-notification')];
  const texts = () =>
    cards().map((card) => card.querySelector('.rl-notification-text')?.textContent);
  return { editor, notifications, stack, cards, texts };
}

function button(card: HTMLElement | undefined, label: string): HTMLButtonElement {
  const found = [...(card?.querySelectorAll('button') ?? [])].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === label,
  );
  if (!found) throw new Error(`no ${label} button`);
  return found;
}

const press = (el: Element, key: string) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('notifications', () => {
  it('stack in one labeled place, the newest last, nearest the corner', () => {
    const { notifications, stack, texts } = setup();
    notifications.show({ text: 'Track Changes is on' });
    notifications.show({ text: 'Redlines 0.2.0 is ready to install.' });
    expect(texts()).toEqual(['Track Changes is on', 'Redlines 0.2.0 is ready to install.']);
    expect(stack().getAttribute('aria-label')).toBe('Notifications');
    // Read out as they come, without taking the focus.
    expect(stack().getAttribute('aria-live')).toBe('polite');
  });

  it('never take the focus, but their buttons are on the keyboard’s way', () => {
    const { editor, notifications, cards } = setup();
    notifications.show({ text: 'Ready', action: { label: 'Restart to update', run: vi.fn() } });
    expect(document.activeElement).toBe(editor);
    for (const b of cards()[0]?.querySelectorAll('button') ?? []) {
      expect(b.type).toBe('button');
      expect(b.tabIndex).toBe(0);
    }
  });

  it('dismiss with a cross, or with a word of their own', () => {
    const { notifications, cards, texts } = setup();
    const onDismiss = vi.fn();
    notifications.show({ text: 'Plain', onDismiss });
    notifications.show({ text: 'Worded', dismissLabel: 'Later' });
    expect(button(cards()[0], 'Dismiss').textContent).toBe('');
    expect(button(cards()[1], 'Later').getAttribute('aria-label')).toBeNull();
    button(cards()[0], 'Dismiss').click();
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(texts()).toEqual(['Worded']);
  });

  it('can offer a second choice before the action: Allow Once, then Allow Always (#529)', () => {
    const { notifications, cards } = setup();
    const once = vi.fn();
    notifications.show({
      text: 'Claude wants to use the web.',
      dismissLabel: 'Don’t Allow',
      secondaryAction: { label: 'Allow Once', run: once },
      action: { label: 'Allow Always', run: vi.fn() },
    });
    const buttons = [...(cards()[0]?.querySelectorAll('button') ?? [])];
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Don’t Allow',
      'Allow Once',
      'Allow Always',
    ]);
    buttons[1]?.click();
    expect(once).toHaveBeenCalledOnce();
  });

  it('put the action last, where the Mac puts the default button', () => {
    const { notifications, cards } = setup();
    notifications.show({
      text: 'Ready',
      action: { label: 'Restart to update', run: vi.fn() },
      dismissLabel: 'Later',
    });
    notifications.show({ text: 'Redlines is up to date.' });
    const [offer, plain] = cards();
    expect([...(offer?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Later',
      'Restart to update',
    ]);
    // A card that only says something has its cross beside the text.
    expect(offer?.classList.contains('rl-notification-compact')).toBe(false);
    expect(plain?.classList.contains('rl-notification-compact')).toBe(true);
  });

  it('stay until their action handles them', () => {
    const { notifications, cards, texts } = setup();
    const run = vi.fn();
    const shown = notifications.show({
      text: 'Ready',
      action: { label: 'Restart to update', run },
    });
    button(cards()[0], 'Restart to update').click();
    expect(run).toHaveBeenCalledWith(shown);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(texts()).toEqual(['Ready']);
    shown.close();
    expect(texts()).toEqual([]);
  });

  it('turn their buttons off while their action is under way', () => {
    const { notifications, cards } = setup();
    const shown = notifications.show({
      text: 'Ready',
      action: { label: 'Restart to update', run: vi.fn() },
      dismissLabel: 'Later',
    });
    shown.setBusy(true);
    expect(button(cards()[0], 'Restart to update').disabled).toBe(true);
    expect(button(cards()[0], 'Later').disabled).toBe(true);
    shown.setBusy(false);
    expect(button(cards()[0], 'Later').disabled).toBe(false);
  });

  it('replace the one with the same key', () => {
    const { notifications, texts } = setup();
    notifications.show({ text: 'Checking', key: 'updates' });
    notifications.show({ text: 'Track Changes is on' });
    notifications.show({ text: 'Redlines is up to date.', key: 'updates' });
    expect(texts()).toEqual(['Track Changes is on', 'Redlines is up to date.']);
  });

  it('pass by after a while, but not while the pointer or the keyboard is on them', () => {
    const { notifications, cards, texts } = setup();
    notifications.show({ text: 'Redlines is up to date.', timeout: PASSING_MS });
    vi.advanceTimersByTime(PASSING_MS - 1);
    expect(texts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(texts()).toHaveLength(0);

    notifications.show({ text: 'Redlines is up to date.', timeout: PASSING_MS });
    const card = cards()[0];
    card?.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(PASSING_MS * 3);
    expect(texts()).toHaveLength(1);
    card?.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(PASSING_MS);
    expect(texts()).toHaveLength(0);
  });

  it('stay as long as their words take to read, at 200 a minute', () => {
    const { notifications, texts } = setup();
    // 60 words: 2 s and 18 s.
    const text = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const stay = READING_BASE_MS + 60 * WORD_MS;
    expect(stay).toBe(20_000);
    notifications.show({ text, timeout: PASSING_MS });
    vi.advanceTimersByTime(stay - 1);
    expect(texts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(texts()).toHaveLength(0);
  });

  it('wait the whole time again once the pointer has been on them', () => {
    const { notifications, cards, texts } = setup();
    const text = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const stay = stayMs(text, PASSING_MS);
    notifications.show({ text, timeout: PASSING_MS });
    const card = cards()[0];
    vi.advanceTimersByTime(stay - 1000);
    card?.dispatchEvent(new PointerEvent('pointerenter'));
    vi.advanceTimersByTime(stay * 2);
    expect(texts()).toHaveLength(1);
    card?.dispatchEvent(new PointerEvent('pointerleave'));
    vi.advanceTimersByTime(stay - 1);
    expect(texts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(texts()).toHaveLength(0);
  });

  it('close with Esc when they have the keyboard, and give it back', () => {
    const { editor, notifications, cards, texts } = setup();
    const onDismiss = vi.fn();
    notifications.show({ text: 'Ready', dismissLabel: 'Later', onDismiss });
    const later = button(cards()[0], 'Later');
    later.focus();
    expect(document.activeElement).toBe(later);
    expect(press(later, 'Escape')).toBe(false);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(texts()).toEqual([]);
    expect(document.activeElement).toBe(editor);
  });

  it('give the keyboard back when one closes under it by itself', () => {
    const { editor, notifications, cards } = setup();
    const shown = notifications.show({ text: 'Ready', dismissLabel: 'Later' });
    button(cards()[0], 'Later').focus();
    shown.close();
    expect(document.activeElement).toBe(editor);
  });

  it('leave other keys alone', () => {
    const { notifications, cards, texts } = setup();
    notifications.show({ text: 'Ready', dismissLabel: 'Later' });
    expect(press(button(cards()[0], 'Later'), 'a')).toBe(true);
    expect(texts()).toEqual(['Ready']);
  });

  it('all go at once', () => {
    const { notifications, stack, texts } = setup();
    notifications.show({ text: 'One' });
    notifications.show({ text: 'Two', timeout: PASSING_MS });
    notifications.clear();
    expect(texts()).toEqual([]);
    vi.advanceTimersByTime(PASSING_MS);
    notifications.destroy();
    expect(stack.bind(null)).toThrow();
  });
});

describe('a second action', () => {
  it('sits before the action and runs on its own', () => {
    const { notifications, cards } = setup();
    const first = vi.fn();
    const second = vi.fn();
    notifications.show({
      text: 'Problem',
      dismissLabel: 'Dismiss',
      secondaryAction: { label: 'Reveal Log', run: second },
      action: { label: 'Report…', run: first },
    });
    const labels = [...(cards()[0]?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(labels).toEqual(['Dismiss', 'Reveal Log', 'Report…']);
    button(cards()[0], 'Reveal Log').click();
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });
});

describe('stayMs', () => {
  it('is a base time and the words at 200 a minute, and never less than the caller asked', () => {
    expect(stayMs('', 0)).toBe(READING_BASE_MS);
    expect(stayMs('one two  three\nfour', 0)).toBe(READING_BASE_MS + 4 * WORD_MS);
    // 200 words a minute is 300 ms a word.
    expect(WORD_MS * 200).toBe(60_000);
    // A short text stays as long as it was asked to.
    expect(stayMs('Redlines is up to date.', PASSING_MS)).toBe(PASSING_MS);
    // A long one stays for its reading, longer than it was asked to.
    expect(stayMs('word '.repeat(100), PASSING_MS)).toBe(READING_BASE_MS + 100 * WORD_MS);
  });
});

describe('where a message shows (#1556)', () => {
  /** The notice's column and the notifications that stack above its line at the top center. */
  function setupTop() {
    const editor = document.createElement('textarea');
    document.body.append(editor);
    editor.focus();
    const notice = createNotice(document.body);
    const notifications = createNotifications(document.body, { top: notice.column });
    const top = () => document.querySelector<HTMLElement>('.rl-notifications-top')!;
    const corner = () =>
      document.querySelector<HTMLElement>('.rl-notifications:not(.rl-notifications-top)')!;
    const texts = (stack: HTMLElement) =>
      [...stack.querySelectorAll('.rl-notification-text')].map((text) => text.textContent);
    return { editor, notice, notifications, top, corner, texts };
  }

  it('puts a refusal and a warning at the top center, and news and a question in the corner', () => {
    const { notifications, top, corner, texts } = setupTop();
    const kinds: MessageKind[] = ['refusal', 'warning', 'ask', 'news'];
    for (const kind of kinds) notifications.show({ text: kind, kind });
    expect(texts(top())).toEqual(['refusal', 'warning']);
    expect(texts(corner())).toEqual(['ask', 'news']);
    // The table in the design says the same: the places are the kinds'.
    expect(Object.entries(MESSAGE_PLACES)).toEqual([
      ['refusal', 'top'],
      ['warning', 'top'],
      ['ask', 'corner'],
      ['news', 'corner'],
    ]);
  });

  it('is a column at the top center, the cards above the passing line', () => {
    const { notice, notifications, top } = setupTop();
    notifications.show({ text: 'Couldn’t save plan.md.', kind: 'warning' });
    notice.flash('Track Changes on');
    expect([...notice.column.children].map((child) => child.className)).toEqual([
      'rl-notifications rl-notifications-top',
      'rl-notice',
    ]);
    expect(top().getAttribute('aria-label')).toBe('Warnings');
    // A warning that stays is an alert; the corner's cards are read when it is quiet.
    expect(top().getAttribute('role')).toBe('alert');
    expect(top().getAttribute('aria-live')).toBeNull();
  });

  it('keeps at most three cards that stay at the top, the oldest giving way', () => {
    const { notifications, top, texts } = setupTop();
    for (const n of [1, 2, 3, 4]) notifications.show({ text: `warning ${n}`, kind: 'warning' });
    expect(texts(top())).toEqual(['warning 2', 'warning 3', 'warning 4']);
    // One that passes by is no part of the count.
    notifications.show({ text: 'passes', kind: 'refusal', timeout: PASSING_MS });
    expect(texts(top())).toEqual(['warning 2', 'warning 3', 'warning 4', 'passes']);
    notifications.show({ text: 'warning 5', kind: 'warning' });
    expect(texts(top())).toEqual(['warning 3', 'warning 4', 'passes', 'warning 5']);
  });

  it('keeps a warning until it is dismissed, and lets one with a timeout pass by', () => {
    const { notifications, top, texts } = setupTop();
    notifications.show({ text: 'Stays', kind: 'warning' });
    notifications.show({ text: 'Passes', kind: 'refusal', timeout: PASSING_MS });
    vi.advanceTimersByTime(60_000);
    expect(texts(top())).toEqual(['Stays']);
    top().querySelector<HTMLButtonElement>('.rl-notification-close')!.click();
    expect(texts(top())).toEqual([]);
  });

  it('never takes the focus, at the top as in the corner', () => {
    const { editor, notifications, top } = setupTop();
    notifications.show({ text: 'Couldn’t save plan.md.', kind: 'warning' });
    expect(document.activeElement).toBe(editor);
    // Esc on the card dismisses it, and the keyboard goes back where it was.
    const card = top().querySelector<HTMLElement>('.rl-notification')!;
    card.querySelector('button')!.focus();
    press(card.querySelector('button')!, 'Escape');
    expect(top().querySelector('.rl-notification')).toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it('replaces a message of the same key wherever it was, and says its kind', () => {
    const { notifications, top, corner, texts } = setupTop();
    notifications.show({ text: 'Found 2.', kind: 'news', key: 'pictures' });
    notifications.show({ text: 'Couldn’t look.', kind: 'warning', key: 'pictures' });
    expect(texts(corner())).toEqual([]);
    expect(texts(top())).toEqual(['Couldn’t look.']);
    expect(top().querySelector<HTMLElement>('.rl-notification')?.dataset['kind']).toBe('warning');
  });

  it('puts every message in the corner where there is no top center to show it', () => {
    const { notifications, texts } = setup();
    notifications.show({ text: 'Warned', kind: 'warning' });
    expect(texts()).toEqual(['Warned']);
  });

  it('takes a card with buttons to answer with for a question, and any other for news', () => {
    expect(kindOf({ text: 'x' })).toBe('news');
    expect(kindOf({ text: 'x', action: { label: 'Yes', run: () => {} } })).toBe('ask');
    expect(kindOf({ text: 'x', dismissLabel: 'Later' })).toBe('ask');
    // A card that says its kind is what it says, buttons or none.
    expect(
      kindOf({ text: 'x', kind: 'warning', action: { label: 'Report…', run: () => {} } }),
    ).toBe('warning');
    expect(kindOf({ text: 'x', kind: 'news', action: { label: 'Undo', run: () => {} } })).toBe(
      'news',
    );
  });

  it('takes both stacks away with the notifications', () => {
    const { notifications } = setupTop();
    notifications.show({ text: 'Warned', kind: 'warning' });
    notifications.destroy();
    expect(document.querySelector('.rl-notifications')).toBeNull();
    expect(document.querySelector('.rl-notice')).not.toBeNull();
  });
});
