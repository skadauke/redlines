// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLOR_NAMES, createColorPicker } from './color-picker.ts';

afterEach(() => document.body.replaceChildren());

function mount(value = 1) {
  const onChange = vi.fn();
  const picker = createColorPicker({ value, onChange });
  document.body.append(picker.element);
  const swatches = [...picker.element.querySelectorAll<HTMLButtonElement>('.rl-color')];
  const press = (swatch: HTMLElement, key: string) =>
    swatch.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const checked = () => swatches.findIndex((s) => s.getAttribute('aria-checked') === 'true') + 1;
  return { picker, swatches, onChange, press, checked };
}

describe('the picker of your color (#1316)', () => {
  it('is a group of eight radio buttons, one for each of the theme’s author colors', () => {
    const { picker, swatches } = mount();
    expect(picker.element.getAttribute('role')).toBe('radiogroup');
    expect(picker.element.getAttribute('aria-label')).toBe('Your color');
    expect(swatches).toHaveLength(8);
    expect(swatches.map((s) => s.getAttribute('role'))).toEqual(Array(8).fill('radio'));
    expect(swatches.map((s) => s.getAttribute('aria-label'))).toEqual([...COLOR_NAMES]);
    // Each is drawn in its color through the theme's token, and none in a color of its own.
    expect(swatches.map((s) => s.style.getPropertyValue('--rl-swatch'))).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--rl-author-${n})`),
    );
  });

  it('chooses the color it is given, red when that is none of the eight', () => {
    expect(mount(5).checked()).toBe(5);
    expect(mount(0).checked()).toBe(1);
    expect(mount(9).checked()).toBe(1);
  });

  it('is one stop of the keyboard, at the chosen swatch', () => {
    const { swatches } = mount(3);
    expect(swatches.map((s) => s.tabIndex)).toEqual([-1, -1, 0, -1, -1, -1, -1, -1]);
  });

  it('chooses with a click, and tells only when the color changed', () => {
    const { swatches, onChange, checked } = mount();
    swatches[3]?.click();
    expect(checked()).toBe(4);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(4);
    swatches[3]?.click();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('moves and chooses with the arrow keys, around the ends, and with Home and End', () => {
    const { swatches, onChange, press, checked } = mount();
    swatches[0]?.focus();
    press(swatches[0]!, 'ArrowLeft');
    expect(checked()).toBe(8);
    expect(document.activeElement).toBe(swatches[7]);
    press(swatches[7]!, 'ArrowRight');
    expect(checked()).toBe(1);
    press(swatches[0]!, 'ArrowDown');
    expect(checked()).toBe(2);
    press(swatches[1]!, 'ArrowUp');
    expect(checked()).toBe(1);
    press(swatches[0]!, 'End');
    expect(checked()).toBe(8);
    press(swatches[7]!, 'Home');
    expect(checked()).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(6);
  });

  it('leaves the other keys alone', () => {
    const { swatches, onChange, checked } = mount(2);
    const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
    swatches[1]?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(checked()).toBe(2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is set from outside without telling, as when Preferences change in another window', () => {
    const { picker, onChange, checked, swatches } = mount();
    picker.set(6);
    expect(checked()).toBe(6);
    expect(swatches[5]?.tabIndex).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});
