// @vitest-environment happy-dom
// @whole-tree: reads tokens.css, which it doesn't import
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyTheme, THEMES, TOKENS, type Appearance } from './index.ts';

// A path rather than a URL: under happy-dom, `URL` is the DOM's class, which node:fs rejects.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'tokens.css'), 'utf8');

/** The declarations of the rule for `selector`, by property name. */
function rule(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`tokens.css has no rule for ${selector}`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const declarations = new Map<string, string>();
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    declarations.set(match[1]!, match[2]!.trim().replace(/\s+/g, ' '));
  }
  return declarations;
}

/** The declarations of the block for one theme and appearance, by property name. */
function block(theme: string, appearance: Appearance): Map<string, string> {
  return rule(`[data-rl-theme='${theme}'][data-rl-appearance='${appearance}']`);
}

/** A size in pixels, such as `13.5px`, as a number. */
function px(value: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
  if (!match) throw new Error(`not a size in pixels: ${value}`);
  return Number(match[1]);
}

/**
 * What a size that follows the text size works out to: `max(<floor>px, calc(var(<token>) *
 * var(--rl-note-scale)))`, with the theme's `declared` tokens and the text size `scale`, which the
 * note scale holds at 1 or more.
 */
function scaled(value: string | undefined, declared: Map<string, string>, scale: number): number {
  const match =
    /^max\((\d+(?:\.\d+)?)px, calc\(var\((--[\w-]+)\) \* var\(--rl-note-scale\)\)\)$/.exec(
      value ?? '',
    );
  if (!match) throw new Error(`not a size that follows the text size: ${value}`);
  return Math.max(Number(match[1]), px(declared.get(match[2]!)) * Math.max(1, scale));
}

/** The interface's floors (#163): its text is at least 13 px, and a secondary line at least 12. */
const FLOOR = { text: 13, secondary: 12 };

/** WCAG relative luminance of a #rrggbb color. */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The color in OKLab, where the distance between two colors follows how different they look. */
function oklab(hex: string): [number, number, number] {
  const linear = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [linear(0), linear(1), linear(2)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function difference(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The brand's red, the Track Changes pen's and the website's, and the first author color. */
const BRAND_RED: Record<Appearance, string> = { light: '#d42a1e', dark: '#ff6a5c' };

const CODE_KINDS = ['keyword', 'string', 'number', 'comment', 'function', 'type'];

const APPEARANCES: Appearance[] = ['light', 'dark'];

describe('themes', () => {
  it('applyTheme sets attributes', () => {
    const root = document.createElement('div');
    applyTheme(root, 'book', 'dark');
    expect(root.getAttribute('data-rl-theme')).toBe('book');
    expect(root.getAttribute('data-rl-appearance')).toBe('dark');

    applyTheme(root, 'editorial', 'light');
    expect(root.getAttribute('data-rl-theme')).toBe('editorial');
    expect(root.getAttribute('data-rl-appearance')).toBe('light');
  });

  it('every theme defines every token', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        const missing = TOKENS.filter((token) => !declared.has(token));
        expect(missing, `${name} ${appearance}`).toEqual([]);
      }
    }
  });

  it('sizes the interface text to read: at least 13 px, and secondary lines at least 12 px', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        const label = `${name} ${appearance}`;
        const text = px(declared.get('--rl-size-ui'));
        const secondary = px(declared.get('--rl-size-ui-small'));
        expect(text, label).toBeGreaterThanOrEqual(FLOOR.text);
        expect(secondary, label).toBeGreaterThanOrEqual(FLOOR.secondary);
        // Captions, timestamps and hints are never larger than the text they go with.
        expect(secondary, label).toBeLessThanOrEqual(text);
      }
    }
  });

  it('grows the interface text that follows the text size above 100%, and keeps its size at 100% below', () => {
    // The margin notes, the cards and the review bar take these, worked out where the theme is.
    const derived = rule('[data-rl-theme]');
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        for (const [token, base, floor] of [
          ['--rl-size-ui-scaled', '--rl-size-ui', FLOOR.text],
          ['--rl-size-ui-small-scaled', '--rl-size-ui-small', FLOOR.secondary],
        ] as const) {
          const label = `${name} ${appearance} ${token}`;
          const size = (scale: number) => scaled(derived.get(token), declared, scale);
          // The theme's own size at 100% and below it, and 1.5 and 2 times that above.
          const own = px(declared.get(base));
          for (const scale of [0.8, 0.9, 1]) expect(size(scale), `${label} at ${scale}`).toBe(own);
          expect(size(1.5), label).toBe(1.5 * own);
          expect(size(2), label).toBe(2 * own);
          expect(size(0.8), label).toBeGreaterThanOrEqual(floor);
        }
      }
    }
  });

  it('works out the note scale and the least margin where the theme is set', () => {
    const derived = rule('[data-rl-theme]');
    expect(derived.get('--rl-note-scale')).toBe('max(1, var(--rl-text-scale, 1))');
    expect(derived.get('--rl-margin')).toBe('calc(24px * var(--rl-note-scale))');
  });

  it("works out the handles' scale there: the text size held between 75% and 150% (#2357)", () => {
    expect(rule('[data-rl-theme]').get('--rl-mark-scale')).toBe(
      'clamp(0.75, var(--rl-text-scale, 1), 1.5)',
    );
  });

  it('author colors meet 4.5:1', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        const page = declared.get('--rl-page')!;
        expect(page).toMatch(/^#[0-9a-f]{6}$/);
        for (let n = 1; n <= 8; n++) {
          const color = declared.get(`--rl-author-${n}`)!;
          expect(color).toMatch(/^#[0-9a-f]{6}$/);
          expect(contrast(color, page), `${name} ${appearance} author ${n}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    }
  });

  it('the code colors are in every theme, readable on the page and a code block, and none is red', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        for (const kind of CODE_KINDS) {
          const color = declared.get(`--rl-code-${kind}`)!;
          const label = `${name} ${appearance} ${kind}`;
          expect(color, label).toMatch(/^#[0-9a-f]{6}$/);
          for (const ground of ['--rl-page', '--rl-tint', '--rl-card']) {
            expect(
              contrast(color, declared.get(ground)!),
              `${label} on ${ground}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
          // Red is the pen's and the first author's: code never wears it.
          expect(difference(color, BRAND_RED[appearance]), `${label} near the red`).toBeGreaterThan(
            0.15,
          );
          const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
          expect(r! > g! + 40 && r! > b! + 40, `${label} is reddish`).toBe(false);
        }
      }
    }
  });

  it('the first author color, yours, is the brand red in every theme', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        expect(declared.get('--rl-author-1'), `${name} ${appearance}`).toBe(BRAND_RED[appearance]);
      }
    }
  });

  it('every tint is its color at 17%', () => {
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        for (let n = 1; n <= 8; n++) {
          const [r, g, b] = [1, 3, 5].map((at) =>
            parseInt(declared.get(`--rl-author-${n}`)!.slice(at, at + 2), 16),
          );
          expect(declared.get(`--rl-author-${n}-tint`), `${name} ${appearance} author ${n}`).toBe(
            `rgb(${r} ${g} ${b} / 0.17)`,
          );
        }
      }
    }
  });

  it('no author color is close to another, the red included', () => {
    // The closest pairs sit just above 0.08 apart. Keep that floor, so a
    // color added or changed later doesn't land next to one that is already there.
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        for (let a = 1; a <= 8; a++) {
          for (let b = a + 1; b <= 8; b++) {
            const [first, second] = [
              declared.get(`--rl-author-${a}`)!,
              declared.get(`--rl-author-${b}`)!,
            ];
            expect(
              difference(first, second),
              `${name} ${appearance} authors ${a} and ${b}`,
            ).toBeGreaterThanOrEqual(0.08);
          }
        }
      }
    }
  });
});

type Rgb = [number, number, number];

/** A `#rrggbb` or `rgb(r g b / a)` color, composited over `ground` when it has an alpha. */
function resolve(value: string, ground?: Rgb): Rgb {
  const hex = /^#([0-9a-f]{6})$/.exec(value);
  if (hex) return [0, 2, 4].map((at) => parseInt(hex[1]!.slice(at, at + 2), 16)) as Rgb;
  const fn = /^rgb\((\d+) (\d+) (\d+)(?: \/ (\d*\.?\d+))?\)$/.exec(value);
  if (!fn) throw new Error(`not a color the contrast test reads: ${value}`);
  const [r, g, b] = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  const alpha = fn[4] === undefined ? 1 : Number(fn[4]);
  if (alpha === 1) return [r, g, b];
  if (!ground) throw new Error(`a color with an alpha needs a ground: ${value}`);
  return [r, g, b].map((c, i) => c * alpha + ground[i]! * (1 - alpha)) as Rgb;
}

function ratio(text: Rgb, ground: Rgb): number {
  const lum = ([r, g, b]: Rgb) => {
    const f = (c: number) =>
      c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4;
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [hi, lo] = [lum(text), lum(ground)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('text contrast on the grounds', () => {
  // The tokens text is drawn in: the inks, the brand red, the eight author colors and the code
  // colors. --rl-ink-3 is the tertiary gray of disabled controls, grips and rules, which WCAG leaves
  // out when a control is inactive, so it is not held here; text a person has to read (hints,
  // placeholders, captions, timestamps, empty states) is --rl-ink-2 or darker, and
  // apps/desktop/src/text-contrast.node.test.ts fails when --rl-ink-3 colors any other text.
  const TEXT = [
    '--rl-ink',
    '--rl-ink-2',
    '--rl-red',
    ...Array.from({ length: 8 }, (_, i) => `--rl-author-${i + 1}`),
    ...CODE_KINDS.map((kind) => `--rl-code-${kind}`),
  ];

  it('every text color keeps 4.5:1 on the page, the tint and the card, in every theme', () => {
    const failing: string[] = [];
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        for (const ground of ['--rl-page', '--rl-tint', '--rl-card']) {
          const under = resolve(declared.get(ground)!);
          for (const token of TEXT) {
            const text = resolve(declared.get(token)!, under);
            const value = ratio(text, under);
            if (value < 4.5) {
              failing.push(`${name} ${appearance} ${token} on ${ground}: ${value.toFixed(2)}:1`);
            }
          }
        }
      }
    }
    expect(failing, `below 4.5:1:\n${failing.join('\n')}`).toEqual([]);
  });

  // The tertiary gray draws shapes: the focus rings, the checkboxes' outlines, a field's border when
  // it is focused (WCAG 1.4.11 asks 3:1 of them), and the text of disabled controls, which is
  // exempt and stays dimmer than --rl-ink-2 (#653).
  it('--rl-ink-3 keeps 3:1 on every ground a ring sits on, and stays dimmer than --rl-ink-2', () => {
    const failing: string[] = [];
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        const ink3 = resolve(declared.get('--rl-ink-3')!);
        // A ring is on the page, on a tint or a card, and on a row the pointer is over or that is
        // pressed or current, which is --rl-pressed, or --rl-rule.
        for (const ground of ['--rl-page', '--rl-tint', '--rl-card', '--rl-pressed', '--rl-rule']) {
          const value = ratio(ink3, resolve(declared.get(ground)!));
          if (value < 3)
            failing.push(`${name} ${appearance} ink-3 on ${ground}: ${value.toFixed(2)}:1`);
        }
        const page = resolve(declared.get('--rl-page')!);
        expect(
          ratio(resolve(declared.get('--rl-ink-2')!), page),
          `${name} ${appearance}: ink-3 is the dimmer`,
        ).toBeGreaterThan(ratio(ink3, page));
      }
    }
    expect(failing, `below 3:1:\n${failing.join('\n')}`).toEqual([]);
  });

  // Text is drawn on a row the pointer is over: the pressed background (#653).
  it('--rl-ink and --rl-ink-2 keep 4.5:1 on the pressed background, in every theme', () => {
    const failing: string[] = [];
    for (const { name } of THEMES) {
      for (const appearance of APPEARANCES) {
        const declared = block(name, appearance);
        const pressed = resolve(declared.get('--rl-pressed')!);
        for (const token of ['--rl-ink', '--rl-ink-2']) {
          const value = ratio(resolve(declared.get(token)!), pressed);
          if (value < 4.5) failing.push(`${name} ${appearance} ${token}: ${value.toFixed(2)}:1`);
        }
      }
    }
    expect(failing, `below 4.5:1:\n${failing.join('\n')}`).toEqual([]);
  });
});
