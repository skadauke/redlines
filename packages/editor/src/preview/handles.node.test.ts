// @whole-tree: reads the themes' tokens.css
// The handles' limits live twice (#2357): in the theme's CSS, `--rl-mark-scale`, and in the script
// that places and hit-tests them, `MARK_SCALE_MIN` and `MARK_SCALE_MAX`. They are one rule: what
// is drawn and what the pointer finds agree only while both say the same.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MARK_SCALE_MAX, MARK_SCALE_MIN } from './handles.ts';

it('holds the theme’s clamp to the script’s limits', () => {
  const tokens = readFileSync(
    new URL('../../../../plugins/themes/src/tokens.css', import.meta.url),
    'utf8',
  );
  expect(tokens).toContain(
    `--rl-mark-scale: clamp(${MARK_SCALE_MIN}, var(--rl-text-scale, 1), ${MARK_SCALE_MAX});`,
  );
});
