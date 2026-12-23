// Blocks struck under a heading take the heading's space, and the line under them the space between
// blocks (#2193): the first new item of a list replaced whole kept the heading's space, under the
// old list.
import { describe, expect, it } from 'vitest';
import { baseThemeSpec, space } from './theme.ts';

const rule = (selector: string) =>
  (baseThemeSpec[selector] ?? null) as Record<string, string> | null;

describe('the space around blocks struck under a heading', () => {
  for (const kind of ['h1', 'heading'] as const) {
    it(`under ${kind === 'h1' ? 'a heading 1' : 'a heading 2 to 6'}`, () => {
      expect(
        rule(`.rl-struck-blocks:has(+ .cm-line.rl-space-${kind}) > .rl-struck:first-child`),
      ).toEqual({ paddingTop: `calc(${space(kind)} + var(--rl-above, 0px))` });
      expect(rule(`.rl-struck-blocks + .cm-line.rl-space-${kind}`)).toEqual({
        paddingTop: `calc(${space('block')} + var(--rl-above, 0px))`,
      });
    });
  }
});
