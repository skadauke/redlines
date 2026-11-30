// The picker of your author color (#1316, design §5.5): the theme's eight author colors as a row of
// swatches, one of them chosen. The first-launch onboarding asks for it on its first screen, and
// Preferences › General › You changes it later. It is a group of radio buttons: the arrows, Home and
// End choose, Tab goes in and out at the chosen one. The color is this Mac's, shown to no one else
// and written to no file, so that changing it never rewrites an old document.

import { ownColor } from '@redlines/editor';
import './color-picker.css';

/** The names of the eight author colors, from the first, which the theme draws the same in every look. */
export const COLOR_NAMES = [
  'Red',
  'Violet',
  'Teal',
  'Blue',
  'Magenta',
  'Green',
  'Gold',
  'Sky blue',
] as const;

export interface ColorPicker {
  element: HTMLElement;
  /** Chooses a color from outside, as when Preferences change in another window. */
  set(color: number): void;
}

export interface ColorPickerOptions {
  /** The color chosen now, 1 to 8. */
  value: number;
  /** Called when the person chooses a color. */
  onChange(color: number): void;
  /** The group's name for a screen reader. */
  label?: string;
}

export function createColorPicker(options: ColorPickerOptions): ColorPicker {
  const group = document.createElement('div');
  group.className = 'rl-colors';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', options.label ?? 'Your color');
  let chosen = ownColor(options.value);

  const swatches = COLOR_NAMES.map((name, i) => {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'rl-color';
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', name);
    swatch.dataset['color'] = String(i + 1);
    swatch.style.setProperty('--rl-swatch', `var(--rl-author-${i + 1})`);
    group.append(swatch);
    return swatch;
  });

  const show = () => {
    swatches.forEach((swatch, i) => {
      const on = i + 1 === chosen;
      swatch.setAttribute('aria-checked', String(on));
      // The group is one stop of the keyboard, at the chosen swatch.
      swatch.tabIndex = on ? 0 : -1;
    });
  };
  const choose = (color: number, focus = false) => {
    const changed = color !== chosen;
    chosen = color;
    show();
    if (focus) swatches[color - 1]?.focus();
    if (changed) options.onChange(color);
  };

  group.addEventListener('click', (event) => {
    const swatch = (event.target as Element).closest<HTMLElement>('.rl-color');
    if (swatch) choose(Number(swatch.dataset['color']));
  });
  group.addEventListener('keydown', (event) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    const to =
      event.key === 'Home'
        ? 1
        : event.key === 'End'
          ? swatches.length
          : ((chosen - 1 + step + swatches.length) % swatches.length) + 1;
    if (step === 0 && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    choose(to, true);
  });

  show();
  return {
    element: group,
    set(color) {
      chosen = ownColor(color);
      show();
    },
  };
}
