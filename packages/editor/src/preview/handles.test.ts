// @vitest-environment happy-dom
// The handles of tables and pictures follow the text size within limits (#2357).
import { describe, expect, it } from 'vitest';
import { markPx, markScale, markScaleOf } from './handles.ts';
import { baseThemeSpec } from './theme.ts';

describe('the handles’ scale', () => {
  it('is the text size held between 75% and 150%', () => {
    expect([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map(markScaleOf)).toEqual([
      0.75, 0.75, 0.75, 1, 1.25, 1.5, 1.5, 1.5,
    ]);
  });

  it('is 1 where no text size is set, or it is no number', () => {
    expect(markScaleOf(Number.NaN)).toBe(1);
    expect(markScaleOf(0)).toBe(1);
    expect(markScale(document.createElement('div'))).toBe(1);
  });

  it('reads the text size where it is set', () => {
    const el = document.createElement('div');
    el.style.setProperty('--rl-text-scale', '2');
    document.body.append(el);
    expect(markScale(el)).toBe(1.5);
    el.remove();
  });

  it('is the theme’s token in CSS', () => {
    expect(markPx(14)).toBe('round(calc(14px * var(--rl-mark-scale, 1)), 1px)');
  });

  it('sizes a picture’s handles, and not their lines', () => {
    const spec = baseThemeSpec as Record<string, Record<string, string>>;
    expect(spec['.rl-image-handle']?.['width']).toBe(markPx(14));
    expect(spec['.rl-image-handle::before']?.['height']).toBe(markPx(32));
    expect(spec['.rl-image-move']?.['width']).toBe(markPx(24));
    expect(spec['.rl-image-move svg']?.['height']).toBe(markPx(12));
    expect(spec['.rl-image-handle::before']?.['border']).toBe('1px solid var(--rl-ink-3)');
  });
});
