// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { swallowBackAndForward } from './text-system-keys.ts';

const press = (init: KeyboardEventInit, before?: (event: KeyboardEvent) => void) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  if (before) before(event);
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const left = { key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true, ctrlKey: true };
const right = { key: 'ArrowRight', code: 'ArrowRight', metaKey: true, ctrlKey: true };

describe('⌃⌘← and ⌃⌘→ in a window without Back (#2341)', () => {
  let stop = () => {};
  afterEach(() => stop());

  it('takes both keys on the Mac, and nothing else', () => {
    stop = swallowBackAndForward(window, true);
    expect(press(left)).toBe(true);
    expect(press(right)).toBe(true);
    expect(press({ ...left, ctrlKey: false })).toBe(false);
    expect(press({ ...left, altKey: true })).toBe(false);
    expect(press({ ...right, shiftKey: true })).toBe(false);
    expect(press({ key: 'a', code: 'KeyA', metaKey: true })).toBe(false);
  });

  it('leaves them where there is no text system to take them', () => {
    stop = swallowBackAndForward(window, false);
    expect(press(left)).toBe(false);
  });

  it('stops when told', () => {
    swallowBackAndForward(window, true)();
    expect(press(left)).toBe(false);
  });
});
