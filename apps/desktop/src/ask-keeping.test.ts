import { describe, expect, it } from 'vitest';
import { bubbleSizeIn, CHAT_HINT, chatHint } from './ask-keeping.ts';

function store(seed: Record<string, string> = {}) {
  const items = new Map(Object.entries(seed));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe('the chat’s hint (#1378)', () => {
  function hint(kept = store()) {
    const shown: string[] = [];
    let opened = 0;
    const closed = chatHint({
      store: kept,
      show: (text, open) => {
        shown.push(text);
        open();
      },
      openChat: () => opened++,
    });
    return { closed, shown, opened: () => opened, kept };
  }

  it('is said the first time a bubble with an answer is closed, with the way to the chat', () => {
    const { closed, shown, opened } = hint();
    closed({ kept: true });
    expect(shown).toEqual([CHAT_HINT]);
    expect(CHAT_HINT).toBe('Every ask is kept in Chat.');
    expect(opened()).toBe(1);
  });

  it('is said once, in this window and the next', () => {
    const { closed, shown, kept } = hint();
    closed({ kept: true });
    closed({ kept: true });
    expect(shown).toHaveLength(1);
    const next = hint(kept);
    next.closed({ kept: true });
    expect(next.shown).toEqual([]);
  });

  it('waits for a bubble that had an answer: one with none has nothing in the chat', () => {
    const { closed, shown } = hint();
    closed({ kept: false });
    expect(shown).toEqual([]);
    closed({ kept: true });
    expect(shown).toHaveLength(1);
  });

  it('is said once in the window when nothing can be kept', () => {
    const shown: string[] = [];
    const closed = chatHint({
      store: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
      show: (text) => shown.push(text),
      openChat: () => {},
    });
    closed({ kept: true });
    closed({ kept: true });
    expect(shown).toHaveLength(1);
  });
});

describe('the bubble’s size (#1378)', () => {
  it('is kept and read back', () => {
    const kept = store();
    bubbleSizeIn(kept).save({ width: 320, height: 400 });
    expect(bubbleSizeIn(kept).load()).toEqual({ width: 320, height: 400 });
    bubbleSizeIn(kept).save({ width: 300, height: null });
    expect(bubbleSizeIn(kept).load()).toEqual({ width: 300, height: null });
  });

  it('is none when nothing, or nothing readable, was kept', () => {
    expect(bubbleSizeIn(store()).load()).toBeNull();
    expect(bubbleSizeIn(store({ 'redlines.ask-bubble-size': '{' })).load()).toBeNull();
    expect(
      bubbleSizeIn(store({ 'redlines.ask-bubble-size': '{"width":"wide"}' })).load(),
    ).toBeNull();
  });
});
