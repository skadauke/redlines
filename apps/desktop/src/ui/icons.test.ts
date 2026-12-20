// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { icon, type IconName } from './icons.ts';

/** Each straight piece of an icon's paths: a move and then one line, as `M7 5.5h4` is. */
function strokes(name: IconName): string[] {
  return [...icon(name).querySelectorAll('path')].flatMap((path) =>
    (path.getAttribute('d') ?? '').split(/(?=M)/).map((piece) => piece.trim()),
  );
}

describe('the View menu’s icons (#1894)', () => {
  it('draws the Redlines view as the page of Clean with a change bar, and nothing across it', () => {
    // Every stroke goes straight across (a line of text) or straight down (the bar): the struck
    // line that read as a stray diagonal at 16 px is gone.
    for (const stroke of strokes('redlines')) expect(stroke).toMatch(/^M[\d.]+ [\d.]+[hv][\d.]+$/);
    // The page and its lines are Clean's, a point to the right to leave room for the bar.
    const page = (name: IconName) => icon(name).querySelector('rect')?.outerHTML;
    expect(page('redlines')).toBe(page('clean')?.replace('x="3.5"', 'x="4.5"'));
    const lines = strokes('redlines').filter((stroke) => stroke.includes('h'));
    expect(lines).toEqual(['M7 5.5h4', 'M7 8h4', 'M7 10.5h2.5']);
    // One bar in the margin, left of the page.
    expect(strokes('redlines').filter((stroke) => stroke.includes('v'))).toEqual(['M2 5.5v5']);
  });
});
