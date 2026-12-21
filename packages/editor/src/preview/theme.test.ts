// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { trackedThemeSpec } from '../tracked/decorations.ts';
import { baseThemeSpec, space, textPx } from './theme.ts';

const s = textPx;

describe('the column', () => {
  it('makes the column the measure times the text size, between margins that grow above 100%', () => {
    expect(s(16)).toBe('calc(16px * var(--rl-text-scale, 1))');
    expect(baseThemeSpec['.cm-content']).toMatchObject({
      maxWidth: 'calc(var(--rl-column) * var(--rl-text-scale, 1) + 2 * var(--rl-margin, 24px))',
      padding: `${s(32)} var(--rl-margin, 24px) 30vh`,
    });
  });

  it('lets the column be narrower than the widest thing in it, which scrolls in its own box', () => {
    // At 400% a table's cells can't fit the column, and the table scrolls inside its box; the
    // column must not grow to its width, or the page would scroll sideways.
    expect(baseThemeSpec['.cm-content']).toMatchObject({ minWidth: '0' });
    expect(baseThemeSpec['.rl-tbl-scroll']).toMatchObject({ overflowX: 'auto' });
  });

  it('writes every length inside the column times the text size', () => {
    const spec = baseThemeSpec;
    expect(spec['.rl-quote']).toMatchObject({
      '--rl-quote-in': s(18),
      paddingLeft: 'var(--rl-quote-in)',
    });
    expect(spec['.rl-image-own']).toMatchObject({ padding: `${s(6)} 0` });
    expect(spec['.rl-codeblock, .rl-frontmatter']).toMatchObject({ padding: `0 ${s(16)}` });
    // The room above a table is its box's where the first row is drawn, and the room under it is
    // counted as a block of its own (#1875).
    expect(spec['.rl-tbl-scroll']).toMatchObject({
      margin: '0 0 0 -24px',
      padding: `0 0 ${s(6)} 24px`,
    });
    expect(spec['.rl-tbl-scroll:has(.rl-th)']).toEqual({ paddingTop: s(6) });
    // The space between two tables is room above the second one's first row.
    expect(spec['.rl-tbl-scroll:has(> .rl-tbl > .rl-space-block-table)']).toEqual({
      paddingTop: `calc(${space('block')} + 3 * ${s(6)})`,
    });
    // The block lies over the padding and takes no room of its own.
    expect(spec['.rl-tbl-room']).toMatchObject({
      height: s(6),
      marginBottom: `calc(-1 * ${s(6)})`,
    });
    expect(spec['.rl-tc']).toMatchObject({
      padding: `${s(10)} ${s(16)} ${s(10)} 0`,
    });
    expect(spec['.rl-th .rl-tc']).toMatchObject({ paddingBottom: s(8) });
  });

  it("draws the space between blocks from the theme's tokens, times the text size", () => {
    const spec = baseThemeSpec;
    for (const [kind, px] of [
      ['block', 16],
      ['h1', 18],
      ['heading', 10],
      ['item', 6],
      ['loose', 16],
    ] as const) {
      const length = `calc(var(--rl-space-${kind}, ${px}px) * var(--rl-text-scale, 1))`;
      expect(space(kind)).toBe(length);
      expect(spec[`.cm-line.rl-space-${kind}`]).toEqual({
        paddingTop: `calc(${length} + var(--rl-above, 0px))`,
      });
      expect(spec[`.cm-line.rl-space-${kind}-below`]).toEqual({ paddingBottom: length });
    }
    // A heading keeps its own space above it, added to the space between blocks.
    expect(spec['.rl-h2']).toMatchObject({ '--rl-above': '0.8em', paddingTop: 'var(--rl-above)' });
  });

  it("draws the caret of a cell a row lacks only while the editor has the focus, as CodeMirror's own does", () => {
    // A line drawn with no such guard stays solid after the editor blurs or the window is
    // deactivated, while the page's own caret is hidden in the row.
    const drawn = Object.keys(baseThemeSpec).filter(
      (selector) => selector.includes('.rl-tc-active') && selector.includes('::after'),
    );
    expect(drawn).toEqual(['&.cm-focused .rl-tc-active > .rl-tc-fill::after']);
    expect(baseThemeSpec[drawn[0]!]).toMatchObject({
      // The caret is the reader's own color: the one they picked (`--rl-author-me`, #1316), and
      // the theme's first author color (red) until they pick one.
      borderLeft: '1px solid var(--rl-caret, var(--rl-author-me, var(--rl-author-1)))',
    });
    expect(baseThemeSpec['.cm-line:has(> .rl-tc-active)']).toEqual({ caretColor: 'transparent' });
  });

  it('gives Plain its column times the text size, and leaves the change bars where they are', () => {
    expect(trackedThemeSpec['&.rl-view-raw .cm-content']).toMatchObject({
      maxWidth: 'calc(760px * var(--rl-text-scale, 1) + 2 * var(--rl-margin, 24px))',
      paddingTop: s(40),
      fontSize: 'calc(13.5px * var(--rl-text-scale, 1))',
    });
    // A struck block's bar; the bars of the text are the layer's (bar-layer.test.ts).
    expect(trackedThemeSpec['.rl-bar:not(.cm-line)::before']).toMatchObject({
      left: '-24px',
      width: '2px',
    });
  });
});
