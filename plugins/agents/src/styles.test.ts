import { describe, expect, it } from 'vitest';
import { ASK_STYLE } from './ask/styles.ts';
import { LIVE_LINE_STYLE } from './live-line.ts';
import { PICKER_STYLE } from './picker.ts';

const NOTE = /-?\d+(\.\d+)?px \* var\(--rl-note-scale, 1\)/g;

/**
 * The style with its comments, its borders, its focus rings, its hidden Stop button's 1 px, and
 * the Ask bubble's scroll bar and resize edges taken out.
 */
function bare(style: string): string {
  return (
    style
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\b(border|outline|box-shadow)[\w-]*\s*:[^;]*;/g, '')
      // The answer buttons keep their 24 px floor and follow the text size on their own terms.
      .replace(/min-height:\s*max\(24px[^;]*;/g, '')
      // Two of the Ask bubble's rules keep their size, as borders do (#1378): its scroll bar (8 px
      // wide, its thumb inset 2 px and rounded 4 px), a control of the window's and not of the
      // note; and the bands at its right and bottom edges that take a drag to resize it (6 px, 3 px
      // out over the border), which are for the pointer, whatever the text size.
      .replace(
        /\.rl-qa(-exchange|\.rl-qa-asking > \.rl-qa-live)::-webkit-scrollbar[\w-]*\s*\{[^}]*\}/g,
        '',
      )
      .replace(/\.rl-qa-edge-(right|bottom|corner)\s*\{[^}]*\}/g, '')
      // And the band along its top edge that takes hold of it to move it (#1590), 3 px out over the
      // border as they are.
      .replace(/\.rl-qa-grip\s*\{[^}]*\}/g, '')
      .replaceAll(NOTE, '')
  );
}

describe('the agents plugin styles', () => {
  it("writes the live line's, the picker's and the Ask bubble's lengths times the note scale", () => {
    for (const style of [LIVE_LINE_STYLE, PICKER_STYLE, ASK_STYLE]) {
      expect(bare(style)).not.toMatch(/\b([2-9]|\d{2,})(\.\d+)?px/);
    }
  });

  it("draws the Ask bubble's lost passages and focus ring in the second ink, which reads", () => {
    // The third ink is 2.6:1 on the page in the light themes and 3.3:1 in the dark ones: too faint
    // for text (4.5:1) and for a ring (3:1) alike. The second is 5:1 or more on the page in every theme.
    expect(ASK_STYLE).toMatch(/\.rl-qa-lost\s*\{\s*color:\s*var\(--rl-ink-2\)/);
    expect(ASK_STYLE).toMatch(
      /\.rl-qa-cite:focus-visible\s*\{\s*outline:\s*2px solid var\(--rl-ink-2\)/,
    );
    expect(ASK_STYLE).not.toMatch(/\.rl-qa-lost[^}]*--rl-ink-3|outline:[^;]*--rl-ink-3/);
  });

  it('keeps the Ask bubble’s page color where the rail lays it out, and drops only its z-index', () => {
    const railed = /\.rl-qa\.rl-qa-railed\s*\{([^}]*)\}/.exec(ASK_STYLE)?.[1] ?? '';
    expect(railed).toContain('z-index: auto');
    // The notes slide aside for a moment as the bubble takes its place: they show through a bubble
    // that has no color.
    expect(railed).not.toMatch(/background/);
    expect(/\.rl-qa\s*\{([^}]*)\}/.exec(ASK_STYLE)?.[1]).toContain(
      'background-color: var(--rl-page)',
    );
  });

  it('lets the first-run question scroll in the bubble when it is taller than the bubble, and nothing else (#1595)', () => {
    const live = /\.rl-qa\.rl-qa-asking > \.rl-qa-live\s*\{([^}]*)\}/.exec(ASK_STYLE)?.[1] ?? '';
    // It may shrink, and scrolls: Allow and Not Now stay in reach at 200% text, as the exchange does.
    expect(live).toContain('flex: 0 1 auto');
    expect(live).toContain('min-height: 0');
    expect(live).toContain('overflow-y: auto');
    expect(live).toContain('overscroll-behavior: contain');
    // The question above it keeps its room, up to a fifth of the window, and scrolls past that.
    const exchange =
      /\.rl-qa\.rl-qa-asking > \.rl-qa-exchange\s*\{([^}]*)\}/.exec(ASK_STYLE)?.[1] ?? '';
    expect(exchange).toContain('flex: 0 0 auto');
    expect(exchange).toContain('max-height: 20vh');
    // The other lines keep their focus rings and Stop button where they are.
    expect(ASK_STYLE).not.toMatch(/\n\.rl-qa-live\s*\{[^}]*overflow/);
  });

  it('hides the words said only to a screen reader, without taking them out of the text', () => {
    const rule = /\.rl-qa-sr\s*\{([^}]*)\}/.exec(ASK_STYLE)?.[1] ?? '';
    expect(rule).toContain('position: absolute');
    expect(rule).toContain('clip-path: inset(50%)');
    expect(rule).toContain('overflow: hidden');
    // Not display: none or visibility: hidden, which a screen reader skips.
    expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });
});
