// @vitest-environment happy-dom
// The estimator reads a column of indentation and a quote's indent from the lines drawn (#1972). An
// item's line in a quote hangs (#2505), and its padding is the quote's and the hang's together: it
// is read for neither, so a document that starts with a quoted list counts its rows as drawn.

import { describe, expect, it } from 'vitest';
import { indentsOf } from './space-estimate.ts';

/** A drawn line: its classes, its padding and rule in px, and its hang in columns. */
function line(classes: string, padding: number, hang?: number, border = 0): HTMLElement {
  const el = document.createElement('div');
  el.className = `cm-line ${classes}`;
  el.style.paddingLeft = `${padding}px`;
  if (border) el.style.borderLeft = `${border}px solid black`;
  if (hang !== undefined) el.style.setProperty('--rl-hang', String(hang));
  return el;
}

describe('the indentation the estimator reads (#2505)', () => {
  // At 16 px: a column of the monospace indentation is 9.6 px, a quote's padding 18 and its rule 2.
  it('skips a quoted item’s line, which a quoted list starts with', () => {
    const content = document.createElement('div');
    content.append(
      // `> - a`: the quote's 18 and three columns of 9.6, and the rule.
      line('rl-quote rl-hang rl-li', 18 + 3 * 9.6, 3, 2),
      line('rl-quote', 18, undefined, 2),
      line('rl-hang rl-li', 3 * 9.6, 3),
    );
    // Read from the first lines, these were 46.8 / 3 = 15.6 and 46.8 + 2 = 48.8 (the review's
    // numbers); they are the plain item's and the plain quote's.
    expect(indentsOf(content, 16, 1)).toEqual({ mono: 9.6, quote: 20 });
  });

  it('takes the theme’s where every drawn line is a quoted item’s', () => {
    const content = document.createElement('div');
    for (let i = 0; i < 20; i++) content.append(line('rl-quote rl-hang rl-li', 18 + 3 * 9.6, 3, 2));
    const { mono, quote } = indentsOf(content, 16, 1);
    expect(mono).toBeCloseTo(9.6, 6);
    expect(quote).toBe(20);
  });
});
