// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveWhenRead } from './leaving.ts';
import { READING_BASE_MS, readingMs, stayMs, WORD_MS, wordsIn } from './reading.ts';

describe('the reading time', () => {
  it('is a base and the words at 200 a minute, which every caller shares', () => {
    expect(WORD_MS * 200).toBe(60_000);
    expect(wordsIn('one two  three\nfour')).toBe(4);
    expect(wordsIn('')).toBe(0);
    expect(readingMs('', 2000)).toBe(2000);
    expect(readingMs('one two three four', 4000)).toBe(4000 + 4 * WORD_MS);
  });
});

describe('how long a message that leaves by itself stays (#1863)', () => {
  it('is the time to read its words, and never less than the floor', () => {
    expect(stayMs('', 0)).toBe(READING_BASE_MS);
    expect(stayMs('one two  three\nfour', 0)).toBe(READING_BASE_MS + 4 * WORD_MS);
    // A word or two stays as long as its caller asked.
    expect(stayMs('Zoom 110%', 2400)).toBe(2600);
    expect(stayMs('Saved.', 2400)).toBe(2400);
    expect(stayMs('Redlines is up to date.', 4000)).toBe(4000);
    // A long one is not gone before it is read.
    expect(stayMs('word '.repeat(100), 4000)).toBe(READING_BASE_MS + 100 * WORD_MS);
  });

  describe('a message waiting to leave', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      document.body.replaceChildren();
    });

    const TEXT = 'Only a list item can be indented or outdented.';
    const message = () => {
      const element = document.createElement('div');
      const button = document.createElement('button');
      element.append(button);
      document.body.append(element);
      return { element, button };
    };

    it('leaves once, after its time', () => {
      const { element } = message();
      const leave = vi.fn();
      leaveWhenRead(element, TEXT, 2400, leave);
      vi.advanceTimersByTime(stayMs(TEXT, 2400) - 1);
      expect(leave).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(leave).toHaveBeenCalledTimes(1);
      // It listens no more: a pointer that comes and goes afterwards starts nothing.
      element.dispatchEvent(new PointerEvent('pointerenter'));
      element.dispatchEvent(new PointerEvent('pointerleave'));
      vi.advanceTimersByTime(60_000);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('stays while the pointer rests on it, and its whole time again after', () => {
      const { element } = message();
      const leave = vi.fn();
      const stay = stayMs(TEXT, 2400);
      leaveWhenRead(element, TEXT, 2400, leave);
      vi.advanceTimersByTime(stay - 1);
      element.dispatchEvent(new PointerEvent('pointerenter'));
      vi.advanceTimersByTime(stay * 10);
      expect(leave).not.toHaveBeenCalled();
      element.dispatchEvent(new PointerEvent('pointerleave'));
      vi.advanceTimersByTime(stay - 1);
      expect(leave).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('stays while the keyboard is in it', () => {
      const { element, button } = message();
      const leave = vi.fn();
      const stay = stayMs(TEXT, 2400);
      leaveWhenRead(element, TEXT, 2400, leave);
      button.focus();
      vi.advanceTimersByTime(stay * 10);
      expect(leave).not.toHaveBeenCalled();
      button.blur();
      vi.advanceTimersByTime(stay);
      expect(leave).toHaveBeenCalledTimes(1);
    });

    it('never leaves once it is stopped', () => {
      const { element } = message();
      const leave = vi.fn();
      const leaving = leaveWhenRead(element, TEXT, 2400, leave);
      leaving.stop();
      element.dispatchEvent(new PointerEvent('pointerenter'));
      element.dispatchEvent(new PointerEvent('pointerleave'));
      vi.advanceTimersByTime(60_000);
      expect(leave).not.toHaveBeenCalled();
    });
  });
});
