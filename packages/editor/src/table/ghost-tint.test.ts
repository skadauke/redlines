// A deleted row's or column's tint (#2193, from #1967's and #2023's reviews): a deleted row's is
// the row's, with no seam between its cells, and a deleted column's runs between the lines that
// divide the columns, which both show.
import { describe, expect, it } from 'vitest';
import { textPx } from '../preview/theme.ts';
import { trackedThemeSpec } from '../tracked/decorations.ts';

const rule = (selector: string) =>
  (trackedThemeSpec[selector] ?? null) as Record<string, string> | null;

describe('the tint of a deleted row or column', () => {
  it('a row: one tint across its cells, none of a cell’s own', () => {
    expect(rule('.rl-trow.rl-ghost')).toMatchObject({ backgroundColor: 'var(--rl-color-tint)' });
    expect(rule('.rl-trow.rl-ghost > .rl-tc')).toBeNull();
  });

  it('a column: from its own dividing line to the next', () => {
    expect(rule('.rl-tc.rl-ghost-col')?.['background']).toContain(
      `calc(100% - ${textPx(8)}) 100% no-repeat`,
    );
    expect(rule('.rl-tc.rl-ghost-col:last-child')).toEqual({ backgroundSize: '100% 100%' });
    expect(rule('.rl-tc.rl-ghost-col:not(:nth-child(1 of .rl-tc))')).toEqual({
      boxShadow: `calc(-1 * ${textPx(8)}) 0 0 var(--rl-color-tint)`,
    });
    expect(rule('.rl-tc.rl-ghost-col')?.['backgroundColor']).toBeUndefined();
  });
});
