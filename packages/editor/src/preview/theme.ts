// The editor's look (design §5.1, §6.6), entirely through the tokens of @redlines/themes: a
// centered column on the page, text in the theme's ink and fonts, and Markdown drawn as the
// finished document. Syntax shown around the caret is in the quiet syntax gray. Color is kept
// for people: the caret is yours, in your author color (the one you picked, `--rl-author-me`)
// unless the host sets --rl-caret.

import { EditorView } from '@codemirror/view';
import { markPx } from './handles.ts';

/** The advance of one monospace (Cousine) character, which lines list text up with its source. */
const MONO = '0.6em';

/** A length inside the column, in px at the theme's own size, times the text size. */
export function textPx(px: number): string {
  return `calc(${px}px * var(--rl-text-scale, 1))`;
}
const s = textPx;

/** The theme's space between blocks of a kind, with today's sizes where no theme is set. */
const SPACE = { block: 16, h1: 18, heading: 10, item: 6, loose: 16 } as const;

/** The space between blocks of a kind, in px at the theme's own size, times the text size. */
export function space(kind: keyof typeof SPACE): string {
  return `calc(var(--rl-space-${kind}, ${SPACE[kind]}px) * var(--rl-text-scale, 1))`;
}

type ThemeSpec = Parameters<typeof EditorView.baseTheme>[0];

/**
 * The clip that keeps a quote's bar out of the space around the quote, and leaves its sides. Where
 * the quote goes on through the space, above the line or below it (#1904), or there is no space on
 * a side, that side isn't clipped: a pixel past the line, since a clip at its edge cuts the border
 * a pixel short where the line's height is fractional, and the bar shows a seam.
 */
const QUOTE_CLIP =
  'inset(var(--rl-quote-clip-top, var(--rl-clip-top, -1px)) -100vw var(--rl-quote-clip-bottom, var(--rl-clip-bottom, -1px)) -100vw)';

/** The tint of a selection in an editor that has lost the focus: the ink, faint on the page, as
 * near the system's inactive text selection (a light gray, a dark one in dark themes) as tokens go. */
export const INACTIVE_SELECTION =
  'color-mix(in srgb, var(--rl-ink, #1d1d1f) 15%, var(--rl-page, #fff))';

/**
 * A rule for each kind of space: above a block's first line, below the text of the line above
 * code, front matter or a table, whose first line is tinted or not drawn, and outside an alert's
 * box, above the second of two.
 */
/** The deepest quote drawn with a bar of its own: a quote deeper still is drawn at this depth. */
export const QUOTE_DEPTHS = 6;

/** Where the text of a quote `depth` deep starts in its line: after a bar and its padding each. */
function quoteIn(depth: number): string {
  return depth === 1 ? s(18) : `calc(${depth} * ${s(18)} + ${(depth - 1) * 2}px)`;
}

/**
 * A quote in a quote (#1904): a bar for each quote that holds the line. The outermost is the
 * line's border, as for every quote, and each inside it a 2 px stripe of the line's background,
 * where the quote around it has its padding. The space between blocks is padding on a line, above
 * its text or below it: a quote's bar is drawn through it only where the quote holds the blocks on
 * both sides. `rl-quote-on-<n>`: the outermost n quotes of the line go on from the block above;
 * `rl-quote-down-<n>`: to the block below. The bars of the others stop at the space, and the
 * border, the outermost bar, is clipped where its quote doesn't go on (`QUOTE_CLIP`).
 */
function quoteDepthRules(): ThemeSpec {
  const rules: ThemeSpec = {};
  for (let depth = 2; depth <= QUOTE_DEPTHS; depth++) {
    const bars = Array.from({ length: depth - 1 }, (_, i) => i + 2);
    const top = (bar: number) => `var(--rl-bar-${bar}-top, 0px)`;
    const bottom = (bar: number) => `var(--rl-bar-${bar}-bottom, 0px)`;
    // A block widget in a quote is drawn in a shell that is the quote's lines (`rl-quote-shell`):
    // a struck block (tracked/decorations.ts), the head of an HTML block's source (html-block.ts).
    rules[`.cm-line.rl-quote-${depth}, .rl-quote-shell.rl-quote-${depth}`] = {
      '--rl-quote-in': quoteIn(depth),
      backgroundImage: bars.map(() => 'linear-gradient(var(--rl-rule), var(--rl-rule))').join(', '),
      backgroundRepeat: 'no-repeat',
      backgroundSize: bars.map((bar) => `2px calc(100% - ${top(bar)} - ${bottom(bar)})`).join(', '),
      backgroundPosition: bars.map((bar) => `${quoteIn(bar - 1)} ${top(bar)}`).join(', '),
    };
  }
  rules['.cm-line.rl-quote-on'] = { '--rl-quote-clip-top': '-1px' };
  rules['.cm-line.rl-quote-down'] = { '--rl-quote-clip-bottom': '-1px' };
  // Where neither side is clipped, no clip at all: a clip of nothing still cuts the border at the
  // line's edge, a pixel short where the line's height is fractional, and the bar shows a seam.
  // After the space rules, whose clips these replace.
  const clipsTop = ['block', 'h1', 'heading'].map((kind) => `:not(.rl-space-${kind})`).join('');
  rules[
    [
      '.cm-line.rl-quote.rl-quote-on:not([class*="-below"]):not([class*="-clip"])',
      '.cm-line.rl-quote.rl-quote-on.rl-quote-down',
      `.cm-line.rl-quote.rl-quote-down${clipsTop}:not([class*="-apart"])`,
    ].join(', ')
  ] = { clipPath: 'none' };
  for (let on = 1; on < QUOTE_DEPTHS; on++) {
    const tops: Record<string, string> = {};
    const bottoms: Record<string, string> = {};
    for (let bar = on + 1; bar <= QUOTE_DEPTHS; bar++) {
      tops[`--rl-bar-${bar}-top`] = 'var(--rl-clip-top, 0px)';
      bottoms[`--rl-bar-${bar}-bottom`] = 'var(--rl-clip-bottom, 0px)';
    }
    rules[`.cm-line.rl-quote-on-${on}`] = tops;
    rules[`.cm-line.rl-quote-down-${on}`] = bottoms;
  }
  return rules;
}

function spaceRules(): ThemeSpec {
  const rules: ThemeSpec = {};
  for (const kind of Object.keys(SPACE) as (keyof typeof SPACE)[]) {
    // A struck block (tracked/decorations.ts) takes the space of the kind it was.
    const above = { paddingTop: `calc(${space(kind)} + var(--rl-above, 0px))` };
    rules[`.cm-line.rl-space-${kind}`] = above;
    rules[`.rl-struck.rl-space-${kind}, .rl-struck > .rl-space-${kind}`] = above;
    if (kind === 'h1' || kind === 'heading') {
      // Blocks struck under a heading, above the line that took its place (a list replaced whole):
      // the heading's space is above them, and the line under them is a block apart from them, as
      // the old and the new are (#2193). The line keeps the class the text alone would give it.
      rules[`.rl-struck-blocks:has(+ .cm-line.rl-space-${kind}) > .rl-struck:first-child`] = above;
      rules[`.rl-struck-blocks + .cm-line.rl-space-${kind}`] = {
        paddingTop: `calc(${space('block')} + var(--rl-above, 0px))`,
      };
    }
    rules[`.cm-line.rl-space-${kind}-below`] = { paddingBottom: space(kind) };
    // A table under a table: the space is room above the second table's first row, in its box,
    // with the room a table keeps above itself and the room that stood around the space while it
    // was a block of its own (the tables are as far apart as they were). A table that is not laid
    // out as one takes the space as any line does.
    rules[`.rl-tbl-scroll:has(> .rl-tbl > .rl-space-${kind}-table)`] = {
      paddingTop: `calc(${space(kind)} + 3 * ${s(6)})`,
    };
    rules[`.cm-line.rl-space-${kind}-table:not(.rl-trow)`] = { paddingTop: space(kind) };
    // An alert under an alert (#389): the box's first line takes the space as padding, which the
    // tint would paint, so the tint is clipped to the box (a transparent border would square the
    // box's top corners, which the radius rounds from the border box). The alert's own padding is
    // the same as `.rl-callout-first`'s.
    // Code, a table or an alert under a tinted block (#639) do the same: the space is padding on the
    // line that starts the box (an alert's has its own padding, code's none), clipped out of the
    // tint, and for a table under a box, padding on the box's last line, clipped the same way. The
    // clip's insets and corners are variables, so a single line that is both ends takes both.
    const clipped =
      'inset(var(--rl-clip-top, 0px) 0 var(--rl-clip-bottom, 0px) 0 round var(--rl-clip-rt, 0px) var(--rl-clip-rt, 0px) var(--rl-clip-rb, 0px) var(--rl-clip-rb, 0px))';
    // A quote's bar is the line's border, which would be drawn through the space above the quote
    // and the space below it, where a block under it takes it as padding on its last line (#1183):
    // the bar is clipped to the text's own lines (sideways it is left whole). The space between
    // a quote's paragraphs ('loose') is inside the quote, and the bar goes on through it.
    if (kind === 'block' || kind === 'h1' || kind === 'heading') {
      rules[`.cm-line.rl-quote.rl-space-${kind}`] = {
        '--rl-clip-top': space(kind),
        clipPath: QUOTE_CLIP,
      };
    }
    // A box in a quote (code, a Quarto callout) is drawn as its line's `::before`, which starts
    // below the space above it and ends above the space below it: the line itself is clipped as a
    // quote's is, so that the bar goes through the space where the quote does (#1904).
    for (const box of ['codeblock', 'callout']) {
      rules[`.cm-line.rl-quote.rl-${box}-first.rl-space-${kind}-apart`] = { clipPath: QUOTE_CLIP };
      rules[`.cm-line.rl-quote.rl-${box}-last.rl-space-${kind}-clip`] = { clipPath: QUOTE_CLIP };
    }
    rules[`.cm-line.rl-quote.rl-space-${kind}-below`] = {
      '--rl-clip-bottom': space(kind),
      clipPath: QUOTE_CLIP,
    };
    rules[`.cm-line.rl-callout-first.rl-space-${kind}-apart`] = {
      paddingTop: `calc(${space(kind)} + ${textPx(10)})`,
      '--rl-clip-top': space(kind),
      '--rl-clip-rt': '8px',
      clipPath: clipped,
    };
    rules[`.cm-line.rl-codeblock-first.rl-space-${kind}-apart`] = {
      paddingTop: space(kind),
      '--rl-clip-top': space(kind),
      '--rl-clip-rt': '6px',
      clipPath: clipped,
    };
    rules[`.cm-line.rl-callout-last.rl-space-${kind}-clip`] = {
      paddingBottom: `calc(${space(kind)} + ${textPx(10)})`,
      '--rl-clip-bottom': space(kind),
      '--rl-clip-rb': '8px',
      clipPath: clipped,
    };
    rules[`.cm-line.rl-codeblock-last.rl-space-${kind}-clip`] = {
      paddingBottom: space(kind),
      '--rl-clip-bottom': space(kind),
      '--rl-clip-rb': '6px',
      clipPath: clipped,
    };
    // Code that ends an alert is the alert's last line: its padding and corners.
    rules[`.cm-line.rl-callout-last.rl-codeblock-last.rl-space-${kind}-clip`] = {
      paddingBottom: `calc(${space(kind)} + ${textPx(10)})`,
      '--rl-clip-bottom': space(kind),
      '--rl-clip-rb': '8px',
      clipPath: clipped,
    };
  }
  return rules;
}

export const baseThemeSpec: ThemeSpec = {
  '&': {
    color: 'var(--rl-ink)',
    backgroundColor: 'var(--rl-page)',
    fontSize: 'calc(var(--rl-size-body) * var(--rl-text-scale, 1))',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--rl-font-body)',
    lineHeight: 'var(--rl-line-height)',
  },
  '.cm-content': {
    boxSizing: 'border-box',
    // The measure grows with the text size, between margins that grow above 100%.
    maxWidth: 'calc(var(--rl-column) * var(--rl-text-scale, 1) + 2 * var(--rl-margin, 24px))',
    margin: '0 auto',
    // Narrower than the widest thing in it, if it comes to that: a table's cells can't fit the
    // column at 400%, and the table scrolls in its own box, where the column would otherwise grow
    // to its width and the page scroll sideways.
    minWidth: '0',
    padding: `${s(32)} var(--rl-margin, 24px) 30vh`,
    caretColor: 'var(--rl-caret, var(--rl-author-me, var(--rl-author-1)))',
    // The text cursor, also in hosts whose chrome sets the default arrow.
    cursor: 'text',
  },
  '.cm-line': { padding: '0' },
  // The space between blocks, by their kinds (preview/spacing.ts): padding on the first line of the
  // block below, whatever blank lines the file has between them, which are hidden. A heading adds
  // the space it keeps above itself.
  ...spaceRules(),
  ...quoteDepthRules(),

  // Headings: the heading font and weight, no rule under them, more space above than below.
  '.rl-h1, .rl-h2, .rl-h3, .rl-h4, .rl-h5, .rl-h6': {
    fontFamily: 'var(--rl-font-heading)',
    fontWeight: 'var(--rl-weight-heading)',
    lineHeight: '1.25',
  },
  // CodeMirror's zero-width buffers beside hidden syntax (a heading's `#` while the caret is away,
  // bold's asterisks) are 1em tall on the baseline, which in a heading's tight lines reaches above
  // the line and makes it taller than with the `#` showing: the text below moved each time the
  // caret went in and out of the mark (#1987). Hung from the line's top, they fit in it.
  '.rl-h1 .cm-widgetBuffer, .rl-h2 .cm-widgetBuffer, .rl-h3 .cm-widgetBuffer, .rl-h4 .cm-widgetBuffer, .rl-h5 .cm-widgetBuffer, .rl-h6 .cm-widgetBuffer':
    { verticalAlign: 'top' },
  // `--rl-above` is the space a heading keeps above itself, added to the space between blocks.
  '.rl-h1': {
    fontSize: 'calc(var(--rl-size-h1) * var(--rl-text-scale, 1))',
    letterSpacing: 'var(--rl-tracking-h1)',
    lineHeight: '1.15',
    '--rl-above': '0.3em',
    paddingTop: 'var(--rl-above)',
  },
  '.rl-h2': {
    fontSize: 'calc(var(--rl-size-h2) * var(--rl-text-scale, 1))',
    '--rl-above': '0.8em',
    paddingTop: 'var(--rl-above)',
  },
  '.rl-h3': {
    fontSize: 'calc(var(--rl-size-h3) * var(--rl-text-scale, 1))',
    '--rl-above': '0.7em',
    paddingTop: 'var(--rl-above)',
  },
  '.rl-h4, .rl-h5, .rl-h6': {
    fontSize: '1em',
    '--rl-above': '0.5em',
    paddingTop: 'var(--rl-above)',
  },
  '.rl-h6': { color: 'var(--rl-ink-2)' },

  '.rl-strong': { fontWeight: '700' },
  '.rl-em': { fontStyle: 'italic' },
  '.rl-strike': { textDecoration: 'line-through', color: 'var(--rl-ink-2)' },
  // Subscript and superscript are smaller, and moved from the baseline without changing the line's
  // height, so that a line with one is as tall as the others.
  '.rl-sub, .rl-sup': {
    fontSize: '0.75em',
    lineHeight: '0',
    position: 'relative',
    verticalAlign: 'baseline',
  },
  '.rl-sub': { bottom: '-0.25em' },
  '.rl-sup': { top: '-0.5em' },
  // Inline HTML as GitHub draws it (#687), in the text's ink unless it says otherwise.
  '.rl-h-kbd': {
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.84em',
    border: '1px solid var(--rl-rule)',
    borderBottomWidth: '2px',
    borderRadius: '5px',
    backgroundColor: 'var(--rl-tint)',
    padding: '0.08em 0.38em',
  },
  '.rl-h-samp, .rl-h-tt, .rl-h-code': {
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.84em',
  },
  '.rl-h-code': {
    backgroundColor: 'var(--rl-tint)',
    borderRadius: '5px',
    padding: '0.12em 0.38em',
  },
  '.rl-h-var, .rl-h-dfn, .rl-h-cite, .rl-h-i, .rl-h-em': { fontStyle: 'italic' },
  '.rl-h-b, .rl-h-strong': { fontWeight: '700' },
  '.rl-h-mark': {
    backgroundColor: 'light-dark(#fff8c5, rgba(187, 128, 9, 0.35))',
    color: 'inherit',
    padding: '0 0.1em',
  },
  '.rl-h-small': { fontSize: '0.85em' },
  '.rl-h-abbr': {
    textDecoration: 'underline dotted',
    textUnderlineOffset: '0.2em',
  },
  '.rl-h-ins': { textDecoration: 'underline' },
  // The spell checker's flags (spelling/spelling.ts): a dotted line under the word, as the Mac draws
  // it, red for spelling and blue for grammar. Dots drawn as a background, at the foot of the text,
  // so that they sit under a tracked insertion's underline rather than on it.
  '.rl-spelling, .rl-grammar': {
    backgroundRepeat: 'repeat-x',
    backgroundPosition: 'left bottom',
    backgroundSize: '4px 3px',
  },
  '.rl-spelling': {
    backgroundImage:
      'radial-gradient(circle at 2px 1.5px, var(--rl-spelling) 1px, transparent 1.4px)',
  },
  '.rl-grammar': {
    backgroundImage:
      'radial-gradient(circle at 2px 1.5px, var(--rl-grammar) 1px, transparent 1.4px)',
  },
  '.rl-h-del, .rl-h-s, .rl-h-strike': { textDecoration: 'line-through' },
  // The chip of an element GitHub drops grows with the text it stands in, as the margin notes do:
  // 13 px at 100%, 26 px at 200% (#2029).
  '.rl-html-chip': {
    display: 'inline-block',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    color: 'var(--rl-ink-2)',
    backgroundColor: 'var(--rl-tint)',
    borderRadius: 'calc(5px * var(--rl-note-scale, 1))',
    padding: '0 0.4em',
    cursor: 'default',
  },
  // An HTML block with no Markdown twin, drawn as GitHub draws it (#689): no frame at rest, an
  // outline and its label on hover and when selected.
  '.rl-html-block': {
    position: 'relative',
    margin: '0.4em 0',
    padding: '4px 0',
    borderRadius: '6px',
    cursor: 'default',
  },
  // In a quote's or an item's line (#1904), after the marks and the indentation there: the line's
  // only box, so that the line is the drawing's height, and as wide as the line's text.
  '.rl-html-block.rl-html-block-in-line': {
    display: 'inline-block',
    width: '100%',
    boxSizing: 'border-box',
    verticalAlign: 'top',
    textIndent: '0',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  },
  // Selected, it is drawn with its outline alone, as a selected picture is: none of the browser's
  // own selection tint over it.
  '.rl-html-block-in-line::selection, .rl-html-block-in-line *::selection, .cm-line:has(> .rl-html-block-selected)::selection':
    { backgroundColor: 'transparent' },
  '.rl-html-block:hover, .rl-html-block-selected': {
    boxShadow: '0 0 0 1px var(--rl-rule)',
  },
  '.rl-html-block-selected': {
    outline: '1px solid var(--rl-ink-3)',
    outlineOffset: '0',
    boxShadow: 'none',
  },
  '.rl-html-label': {
    position: 'absolute',
    top: '-0.9em',
    right: '0',
    display: 'none',
    font: 'inherit',
    fontSize: 'var(--rl-size-ui-small)',
    lineHeight: '1.4',
    color: 'var(--rl-ink-2)',
    backgroundColor: 'var(--rl-tint)',
    border: 'none',
    borderRadius: '5px',
    padding: '0 0.5em',
    cursor: 'pointer',
  },
  '.rl-html-block:hover .rl-html-label, .rl-html-block-selected .rl-html-label': {
    display: 'block',
  },
  // The editor keeps its line breaks (pre-wrap); HTML's own whitespace folds, as on GitHub.
  '.rl-html-body': { overflowWrap: 'anywhere', whiteSpace: 'normal' },
  '.rl-html-body > :first-child': { marginTop: '0' },
  '.rl-html-body > :last-child': { marginBottom: '0' },
  // Links are text, not color (`.rl-link`).
  '.rl-html-body a': { color: 'inherit' },
  '.rl-html-body table': { borderCollapse: 'collapse', margin: '0.4em 0' },
  '.rl-html-body th, .rl-html-body td': { padding: '0.25em 0.7em' },
  '.rl-html-body table[border] th, .rl-html-body table[border] td': {
    border: '1px solid var(--rl-rule)',
  },
  '.rl-html-body [align="center"], .rl-html-body [align="middle"]': { textAlign: 'center' },
  '.rl-html-body [align="right"]': { textAlign: 'right' },
  '.rl-html-body [align="left"]': { textAlign: 'left' },
  '.rl-html-body [align="justify"]': { textAlign: 'justify' },
  '.rl-html-body table[align="center"]': { marginLeft: 'auto', marginRight: 'auto' },
  '.rl-html-body table[align="right"]': { marginLeft: 'auto' },
  '.rl-html-body [valign="top"]': { verticalAlign: 'top' },
  '.rl-html-body [valign="bottom"]': { verticalAlign: 'bottom' },
  '.rl-html-body [valign="middle"]': { verticalAlign: 'middle' },
  '.rl-html-body p, .rl-html-body dl, .rl-html-body figure': { margin: '0.4em 0' },
  '.rl-html-body figure': { margin: '0.6em 2em' },
  '.rl-html-body figcaption, .rl-html-body caption': {
    color: 'var(--rl-ink-2)',
    fontSize: '0.9em',
  },
  '.rl-html-body dt': { fontWeight: '600' },
  '.rl-html-body dd': { marginLeft: '2em' },
  '.rl-html-body blockquote': {
    margin: '0.4em 0',
    paddingLeft: '1em',
    borderLeft: '3px solid var(--rl-rule)',
    color: 'var(--rl-ink-2)',
  },
  '.rl-html-body hr': { border: 'none', borderTop: '1px solid var(--rl-rule)' },
  '.rl-html-body pre': {
    whiteSpace: 'pre',
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.86em',
    backgroundColor: 'var(--rl-tint)',
    borderRadius: '6px',
    padding: '0.5em 1em',
    overflowX: 'auto',
  },
  '.rl-html-body h1, .rl-html-body h2, .rl-html-body h3': { margin: '0.5em 0 0.3em' },
  '.rl-html-img': {
    display: 'inline-block',
    fontSize: 'var(--rl-size-ui-small)',
    color: 'var(--rl-ink-2)',
    border: '1px dashed var(--rl-rule)',
    borderRadius: '5px',
    padding: '0 0.4em',
  },
  // The source, open: a code box with a head that says what it is, and closes it.
  '.rl-html-source-head': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: 'var(--rl-size-ui-small)',
    color: 'var(--rl-ink-2)',
    backgroundColor: 'var(--rl-tint)',
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px',
    padding: '0.1em 1em',
    margin: '0.4em 0 0',
  },
  '.rl-html-done': {
    font: 'inherit',
    color: 'var(--rl-ink)',
    background: 'transparent',
    border: '1px solid var(--rl-rule)',
    borderRadius: '5px',
    padding: '0 0.6em',
    cursor: 'pointer',
  },
  '.rl-html-source': {
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.86em',
    backgroundColor: 'var(--rl-tint)',
    padding: `0 ${s(16)}`,
  },
  '.rl-html-source-last': {
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
    marginBottom: '0.4em',
  },
  '.rl-code': {
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.84em',
    backgroundColor: 'var(--rl-tint)',
    borderRadius: '5px',
    padding: '0.12em 0.38em',
  },
  // Links are text, not color: color means a person.
  '.rl-link': {
    textDecoration: 'underline',
    textDecorationColor: 'var(--rl-ink-3)',
    textDecorationThickness: '1px',
    textUnderlineOffset: '0.2em',
  },
  '.rl-syntax': { color: 'var(--rl-syntax)' },

  '.rl-quote': {
    '--rl-quote-in': s(18),
    borderLeft: '2px solid var(--rl-rule)',
    paddingLeft: 'var(--rl-quote-in)',
    fontFamily: 'var(--rl-quote-font)',
    fontStyle: 'var(--rl-quote-style)',
    fontSize: 'var(--rl-quote-size)',
    color: 'var(--rl-quote-color)',
  },

  // Alerts (#311): the lines of the quote are a box, tinted like code and not like a quote, with a
  // title row on its first line: an icon, the type's name and a menu that shows for the pointer or
  // the caret and is gone otherwise. Gray: color is for people, and a pending change of the type is
  // in its author's.
  '.rl-callout': {
    backgroundColor: 'var(--rl-tint)',
    padding: `0 ${s(16)}`,
  },
  '.rl-callout-first': {
    borderTopLeftRadius: '8px',
    borderTopRightRadius: '8px',
    paddingTop: s(10),
  },
  '.rl-callout-last': {
    borderBottomLeftRadius: '8px',
    borderBottomRightRadius: '8px',
    paddingBottom: s(10),
  },
  '.rl-callout-head': {
    display: 'inline-flex',
    // A hanging line's indent is no indent of the title's (a callout in a list item, #1538).
    textIndent: '0',
    alignItems: 'center',
    gap: '0.45em',
    fontWeight: '600',
    color: 'var(--rl-ink)',
    cursor: 'text',
  },
  '.rl-callout-text': { fontWeight: '600' },
  '.rl-callout-icon': {
    width: '1em',
    height: '1em',
    flex: 'none',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.3',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    color: 'var(--rl-ink-2)',
  },
  '.rl-callout-menu': {
    display: 'inline-flex',
    alignItems: 'center',
    margin: '0 0 0 0.1em',
    padding: '0.1em 0.2em',
    border: 'none',
    borderRadius: '4px',
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    opacity: '0',
    cursor: 'pointer',
    font: 'inherit',
  },
  '.rl-callout-menu svg': {
    width: '0.8em',
    height: '0.8em',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  '.rl-callout-title:hover .rl-callout-menu, .rl-callout-active .rl-callout-menu, .rl-callout-menu:focus-visible':
    { opacity: '1' },
  // Quarto's callouts (decision 2 of docs/research/quarto.md) wear the same box. A callout that can
  // fold has a chevron, shown for the pointer and the caret like the alert's menu.
  '.rl-callout-fold': {
    display: 'inline-flex',
    alignItems: 'center',
    margin: '0 0 0 0.1em',
    padding: '0.1em 0.2em',
    border: 'none',
    borderRadius: '4px',
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    cursor: 'pointer',
    font: 'inherit',
  },
  '.rl-callout-fold svg': {
    width: '0.8em',
    height: '0.8em',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.5',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  '.rl-callout-fold:hover, .rl-callout-fold:focus-visible': {
    color: 'var(--rl-ink)',
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
  },
  '.rl-callout-fold:focus, .rl-callout-fold:focus-visible': { outline: 'none' },
  '.rl-callout-menu:hover, .rl-callout-menu:focus-visible': {
    color: 'var(--rl-ink)',
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
  },
  '.rl-callout-menu:focus, .rl-callout-menu:focus-visible': { outline: 'none' },
  '.rl-callout-pending, .rl-callout-pending .rl-callout-icon': { color: 'var(--rl-color)' },

  // Images: no frame. One on a line of its own stands at the left, as every reader of Markdown
  // draws it (#1866), or where its `align` says, at most as wide as the text column; inline, it sits
  // in the text. A missing one is its alt text, quietly.
  '.rl-image': { position: 'relative' },
  // The pointer is the frame's, never the picture's: WebKit's Live Text finds the text in a picture
  // the pointer rests on and lays selectable lines over it, which a click on the picture then drew
  // as bands of selection over each line of its text (#1365). The frame is as big as the picture,
  // so a click, a double-click and the handles' hover are the same.
  '.cm-content img': { pointerEvents: 'none', WebkitUserDrag: 'none' },
  '.rl-image img': { maxWidth: '100%', height: 'auto', verticalAlign: 'middle' },
  '.rl-image-own': { display: 'block', textAlign: 'left', padding: `${s(6)} 0`, textIndent: '0' },
  // CodeMirror's zero-width buffers beside a widget each made a line box of their own next to a picture
  // that is a block: an empty line above it, so that in a column it started a line below the text
  // beside it, and another below (#1552). Out of the flow, they make none.
  '.cm-line .cm-widgetBuffer:has(+ .rl-image-own), .cm-line .rl-image-own + .cm-widgetBuffer': {
    position: 'absolute',
  },
  // In a list item, on a line an item's indentation starts, and in a quote, the bullet, the
  // indentation or the hidden `>` is drawn before the picture: as a block, the picture made a line box
  // of them above it, and stood a line too low (#2332). There it fills the rest of the line, beside
  // them.
  '.cm-line.rl-hang > .rl-image-own, .cm-line.rl-li > .rl-image-own, .cm-line.rl-quote > .rl-image-own':
    {
      display: 'inline-block',
      width: '100%',
      boxSizing: 'border-box',
      verticalAlign: 'top',
    },
  '.rl-image-own.rl-image-center': { textAlign: 'center' },
  '.rl-image-own.rl-image-right': { textAlign: 'right' },
  '.rl-image-frame': {
    display: 'inline-block',
    position: 'relative',
    maxWidth: '100%',
    verticalAlign: 'top',
  },
  '.rl-image-own img': { display: 'block', margin: '0', verticalAlign: 'top' },
  // In a line of text the frame sits where the picture did: on the text's middle.
  '.rl-image:not(.rl-image-own) .rl-image-frame': { verticalAlign: 'middle' },
  '.rl-image:not(.rl-image-own) .rl-image-frame img': { display: 'block', margin: '0' },
  '.rl-image-missing': { color: 'var(--rl-ink-2)' },
  // A click selects the image: a very faint outline, and its handles (#1195).
  // A picture a click selected is drawn with its outline alone: none of the browser's own selection
  // tint, nor of the lines Live Text finds in it (#1365).
  '.rl-image-selected img': {
    outline: '1px solid color-mix(in srgb, var(--rl-ink-3) 40%, transparent)',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  },
  '.rl-image-selected .rl-image-handle': { opacity: '1' },
  '&.rl-image-is-selected .cm-line::selection, &.rl-image-is-selected .cm-line *::selection': {
    backgroundColor: 'transparent',
  },
  // Resize handles (#526): on the left and right edges only, while the pointer is over the image.
  // Each is a strip along its edge, wide enough to grab, just outside it (#676) so that it never covers
  // the picture, with a light pill that shows on any background.
  '.rl-image-handle': {
    position: 'absolute',
    top: '0',
    bottom: '0',
    width: markPx(14),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'ew-resize',
    opacity: '0',
    touchAction: 'none',
    userSelect: 'none',
  },
  '.rl-image-handle-left': { right: '100%' },
  '.rl-image-handle-right': { left: '100%' },
  // Where that is outside the text column (a column-wide image): inside the edge, off the margin's notes.
  '.rl-handle-in-left .rl-image-handle-left': { right: 'auto', left: '0' },
  '.rl-handle-in-right .rl-image-handle-right': { left: 'auto', right: '0' },
  // The pill is a hairline (#1893): the paper's fill and one 1 px line in the theme's gray, darker
  // with the pressed ground under the pointer, and filled with that gray when pressed. No shadow.
  '.rl-image-handle::before': {
    content: '""',
    boxSizing: 'border-box',
    width: markPx(6),
    height: markPx(32),
    maxHeight: '60%',
    border: '1px solid var(--rl-ink-3)',
    borderRadius: '3px',
    backgroundColor: 'var(--rl-card)',
  },
  '.rl-image-handle:hover::before': {
    backgroundColor: 'var(--rl-pressed)',
    borderColor: 'var(--rl-ink-2)',
  },
  '.rl-image-handle:active::before, .rl-image-resizing .rl-image-handle::before': {
    backgroundColor: 'var(--rl-ink-2)',
    borderColor: 'var(--rl-ink-2)',
  },
  '.rl-image-frame:hover .rl-image-handle, .rl-image:not(.rl-image-own):hover .rl-image-handle, .rl-image-resizing .rl-image-handle':
    { opacity: '1' },
  // The handles' lengths follow the text size within limits (`markPx`, #2357); their lines don't.
  // The object handle of a picture on a line of its own (#1883), the table's at its top left: a
  // 24 px reach outside the corner, whose 20 px square is drawn as every handle is (#1893), with six
  // dots. Hidden, it takes no press: shown with the resize handles. It takes no focus, as the
  // table's doesn't: the keyboard selects and moves a picture without it.
  '.rl-image-move': {
    position: 'absolute',
    right: '100%',
    bottom: '100%',
    boxSizing: 'border-box',
    width: markPx(24),
    height: markPx(24),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--rl-ink-2)',
    cursor: 'grab',
    opacity: '0',
    pointerEvents: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  },
  '.rl-image-move::before': {
    content: '""',
    position: 'absolute',
    inset: '2px',
    boxSizing: 'border-box',
    border: '1px solid var(--rl-ink-3)',
    borderRadius: '6px',
    backgroundColor: 'var(--rl-card)',
  },
  '.rl-image-move svg': {
    position: 'relative',
    width: markPx(8),
    height: markPx(12),
    pointerEvents: 'none',
  },
  '.rl-image-move:hover': { color: 'var(--rl-ink)' },
  '.rl-image-move:hover::before': {
    backgroundColor: 'var(--rl-pressed)',
    borderColor: 'var(--rl-ink-2)',
  },
  '.rl-image-move:active': { cursor: 'grabbing', color: 'var(--rl-card)' },
  '.rl-image-move:active::before': {
    backgroundColor: 'var(--rl-ink-2)',
    borderColor: 'var(--rl-ink-2)',
  },
  '.rl-image-frame:hover .rl-image-move, .rl-image-selected .rl-image-move': {
    opacity: '1',
    pointerEvents: 'auto',
  },
  '.rl-image-resizing .rl-image-move': { opacity: '0', pointerEvents: 'none' },
  // Among a paragraph's words a picture is no block: nothing moves it. In a list item's line it moves
  // the item (#2333).
  '.cm-line:not(.rl-hang) .rl-image:not(.rl-image-own) .rl-image-move': { display: 'none' },
  // In a line of an item's text, the line above is the item's: the handle goes in the picture's
  // top left corner, over nothing but the picture.
  '.cm-line.rl-hang .rl-image:not(.rl-image-own) .rl-image-move': {
    right: 'auto',
    bottom: 'auto',
    top: '2px',
    left: '2px',
  },
  // During a crop the picture's own handles go: the crop's are the only ones (#1893).
  '.rl-image-cropping .rl-image-handle, .rl-image-cropping .rl-image-move': { display: 'none' },
  // The line a dragged image file shows between blocks (#681), the faint blue of every drop marker.
  '.rl-drop-line': {
    position: 'absolute',
    height: '2px',
    borderRadius: '1px',
    backgroundColor: 'var(--rl-drop, rgba(10, 100, 255, 0.45))',
    pointerEvents: 'none',
    zIndex: '5',
  },
  '.rl-image-badge': {
    position: 'absolute',
    top: '6px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '2px 8px',
    borderRadius: '10px',
    border: '1px solid var(--rl-rule)',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
    color: 'var(--rl-ink)',
    fontSize: 'var(--rl-size-ui-small)',
    lineHeight: '1.4',
    whiteSpace: 'nowrap',
    // A list item's line hangs its text with a negative indent, which the pill would take on: its
    // text far to the left of it, the pill as narrow as its padding (#2335).
    textIndent: '0',
    pointerEvents: 'none',
  },

  // Lists: indentation and markers take the width they have in monospace, so nested items line
  // up under their parent's text and showing a marker's source doesn't move the line. A zero
  // line height keeps the monospace font's taller metrics from making those lines taller.
  '.rl-indent, .rl-list-source': { fontFamily: 'var(--rl-font-mono)', lineHeight: '0' },
  '.rl-hang': {
    paddingLeft: `calc(var(--rl-hang) * ${MONO})`,
    textIndent: `calc(var(--rl-hang) * -${MONO})`,
  },
  // An item in a quote (#2505) hangs after the quote's bar and padding, as it does at the margin.
  '.rl-quote.rl-hang': {
    paddingLeft: `calc(var(--rl-quote-in) + var(--rl-hang) * ${MONO})`,
  },
  // A box in a list item (a Quarto callout, #1538; code and a quote, #1551): it starts where the
  // item's text does, `--rl-box` columns in at the text's size (a heading's columns are wider), and
  // its lines start inside the box's padding. A line indented past the box hangs there as it would
  // outside one: its leading whitespace, drawn `--rl-hang` columns wide, starts that far before the
  // padding's end.
  '.rl-box-in-item': {
    marginLeft: `calc(var(--rl-box) * 0.6 * var(--rl-size-body) * var(--rl-text-scale, 1))`,
    paddingLeft: s(16),
    textIndent: '0',
  },
  '.rl-box-in-item.rl-hang': {
    paddingLeft: `calc(${s(16)} + (var(--rl-hang) - var(--rl-box)) * ${MONO})`,
    textIndent: `calc(var(--rl-hang) * -${MONO})`,
  },
  // Code in an item keeps no hang of its own, so what is indented in the code is its own: the
  // item's indentation, which is drawn `--rl-box` columns wide in the code's font, starts before
  // the padding and ends at it, and the first character of the code is after the padding as it is
  // outside a list. A wrapped line is back at the padding.
  '.rl-codeblock.rl-box-in-item': { textIndent: `calc(var(--rl-box) * -${MONO})` },
  // A quote in an item: its bar is the box's edge, and its text is after the quote's padding, not a
  // callout box's.
  '.rl-quote.rl-box-in-item': { paddingLeft: 'var(--rl-quote-in)' },
  '.rl-quote.rl-box-in-item.rl-hang': {
    paddingLeft: `calc(var(--rl-quote-in) + (var(--rl-hang) - var(--rl-box)) * ${MONO})`,
  },
  // Code in a block quote (#1904), as a Quarto callout in one is below: the lines are the quote's,
  // its bars their border and background, and the code's box starts at the quote's text, after
  // the bars and their padding, its tint the line's `::before`, below the space above it. The code
  // starts at the box's padding, as it does outside a quote.
  '.cm-line.rl-quote.rl-codeblock': {
    position: 'relative',
    isolation: 'isolate',
    backgroundColor: 'transparent',
    borderRadius: '0',
    paddingLeft: `calc(var(--rl-quote-in) + ${s(16)})`,
  },
  '.cm-line.rl-quote.rl-codeblock::before': {
    content: '""',
    position: 'absolute',
    zIndex: '-1',
    top: 'var(--rl-clip-top, 0px)',
    bottom: 'var(--rl-clip-bottom, 0px)',
    left: 'var(--rl-quote-in)',
    right: '0',
    width: 'auto',
    backgroundColor: 'var(--rl-tint)',
  },
  '.cm-line.rl-quote.rl-codeblock-first::before': {
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px',
  },
  '.cm-line.rl-quote.rl-codeblock-last::before': {
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
  },
  // The source of an HTML block in a quote (#1904), open: a box as code in a quote is, its head in
  // a shell of the quote's lines, so that the bars go on beside both.
  '.rl-quote-shell': { display: 'flow-root' },
  '.cm-line.rl-quote.rl-html-source': {
    position: 'relative',
    isolation: 'isolate',
    backgroundColor: 'transparent',
    paddingLeft: `calc(var(--rl-quote-in) + ${s(16)})`,
  },
  '.cm-line.rl-quote.rl-html-source::before': {
    content: '""',
    position: 'absolute',
    zIndex: '-1',
    top: 'var(--rl-clip-top, 0px)',
    bottom: '0',
    left: 'var(--rl-quote-in)',
    right: '0',
    backgroundColor: 'var(--rl-tint)',
  },
  '.cm-line.rl-quote.rl-html-source-last': { marginBottom: '0', paddingBottom: '0.4em' },
  '.cm-line.rl-quote.rl-html-source-last::before': {
    bottom: '0.4em',
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
  },
  // A Quarto callout in a block quote (#1530): the lines are the quote's, its bar their border, and
  // the box starts at the quote's text, after the bar and its padding (also in a quote in a list
  // item, whose own padding rules come before this). The tint is the line's
  // `::before`, behind its text, so that the bar and the padding stay outside the box.
  '.cm-line.rl-quote.rl-quarto-callout': {
    position: 'relative',
    isolation: 'isolate',
    backgroundColor: 'transparent',
    borderRadius: '0',
    paddingLeft: `calc(var(--rl-quote-in) + ${s(16)})`,
  },
  // The space between the box's paragraphs is inside it: the quote's clip is for the space around.
  '.cm-line.rl-quote.rl-quarto-callout:not(.rl-callout-first):not([class*="-clip"])': {
    clipPath: 'none',
  },
  '.cm-line.rl-quote.rl-quarto-callout::before': {
    content: '""',
    position: 'absolute',
    zIndex: '-1',
    top: 'var(--rl-clip-top, 0px)',
    bottom: 'var(--rl-clip-bottom, 0px)',
    left: 'var(--rl-quote-in)',
    right: '0',
    backgroundColor: 'var(--rl-tint)',
  },
  '.cm-line.rl-quote.rl-quarto-callout.rl-callout-first::before': {
    borderTopLeftRadius: '8px',
    borderTopRightRadius: '8px',
  },
  '.cm-line.rl-quote.rl-quarto-callout.rl-callout-last::before': {
    borderBottomLeftRadius: '8px',
    borderBottomRightRadius: '8px',
  },
  // The marker ends a little before the item's text, so that numbers line up on their periods.
  '.rl-list-mark': {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: `calc(var(--rl-cols) * ${MONO})`,
    paddingRight: '0.45em',
    textAlign: 'right',
    textIndent: '0',
  },
  // Task boxes: a small SVG, 0.8em square and centred on the x-height, so it is the size of the
  // text at every text size, in every theme. Gray, never red: a 1.25px border in the third ink
  // (the SVG is 16 units across, so 1.5625 units are 1.25px at 16px text) and a radius of 0.18em.
  // A checked one is filled in the second ink, with its check mark in the page's color.
  '.rl-box': {
    display: 'inline-block',
    width: '0.8em',
    height: '0.8em',
    verticalAlign: 'middle',
    cursor: 'default',
    overflow: 'visible',
  },
  '.rl-box rect': {
    fill: 'none',
    stroke: 'var(--rl-ink-3)',
    strokeWidth: '1.5625',
  },
  '.rl-box:hover rect': { stroke: 'var(--rl-ink-2)' },
  '.rl-box-checked rect': { fill: 'var(--rl-ink-2)', stroke: 'var(--rl-ink-2)' },
  '.rl-box-checked:hover rect': { fill: 'var(--rl-ink)', stroke: 'var(--rl-ink)' },
  '.rl-box path': {
    fill: 'none',
    stroke: 'var(--rl-page)',
    strokeWidth: '1.9',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  // A box with a pending change, in its new state: border and fill in its author's color.
  '.rl-box-pending .rl-box rect': { stroke: 'var(--rl-color)' },
  '.rl-box-pending .rl-box-checked rect': { fill: 'var(--rl-color)', stroke: 'var(--rl-color)' },
  // The keyboard's focus: the ring every control has, on keyboard focus only.
  '.rl-box:focus': { outline: 'none' },
  '.rl-box:focus-visible': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '2px' },
  '.rl-box-pending .rl-box-checked:hover rect': {
    fill: 'color-mix(in srgb, var(--rl-color) 70%, var(--rl-ink))',
    stroke: 'color-mix(in srgb, var(--rl-color) 70%, var(--rl-ink))',
  },
  '.rl-box-pending .rl-box:hover rect': {
    stroke: 'color-mix(in srgb, var(--rl-color) 70%, var(--rl-ink))',
  },
  // Code blocks, and front matter, dimmed because it is about the document rather than part of it.
  '.rl-codeblock, .rl-frontmatter': {
    fontFamily: 'var(--rl-font-mono)',
    fontSize: '0.86em',
    backgroundColor: 'var(--rl-tint)',
    padding: `0 ${s(16)}`,
  },
  '.rl-frontmatter': { color: 'var(--rl-ink-2)' },
  '.rl-codeblock-first, .rl-frontmatter-first': {
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px',
  },
  '.rl-codeblock-last, .rl-frontmatter-last': {
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
  },

  // A rule drawn across the line while its source is hidden.
  '.rl-hr:not(:has(.rl-syntax))': {
    backgroundImage: 'linear-gradient(var(--rl-rule), var(--rl-rule))',
    backgroundSize: '100% 1px',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    // In the middle of the line's text, not of the space above it.
    backgroundOrigin: 'content-box',
  },

  // Tables: a header row and horizontal rules only. A table is the lines of its source laid out as
  // one (`table/layout.ts`): a wrapper that scrolls, a wrapper that is the table, a line for each
  // row and a mark for each cell. The editor's line wrapping lets text break anywhere, which lets a
  // table squeeze a column below its longest word; cells break between words, and inside a word only
  // when it can't fit. The box reaches 24px into the margin, so that its scrolling doesn't cut off
  // the change bars of its rows.
  '.rl-tbl-scroll': {
    overflowX: 'auto',
    margin: '0 0 0 -24px',
    padding: `0 0 ${s(6)} 24px`,
    cursor: 'text',
    wordBreak: 'normal',
    overflowWrap: 'break-word',
  },
  // The room above a table is kept where its first row is drawn, and only there, and the room under
  // it is counted as a block of its own after the last row (`RoomWidget`). CodeMirror draws the rows
  // near the window alone, in a box that then starts or ends in the middle of the table, and counts
  // the room at the box's edges into a row or into the block after the table: a row was 5 px taller
  // while it was the first one drawn, the block under a table as much taller while the table's end
  // was drawn with it, and the page's length changed by that as a table was scrolled past (#1875).
  // The block lies over the box's bottom padding and takes no room of its own (its margin takes
  // back its height), so the table's own box is its rows, as it was.
  '.rl-tbl-scroll:has(.rl-th)': { paddingTop: s(6) },
  '.rl-tbl-room': {
    display: 'table-caption',
    captionSide: 'bottom',
    height: s(6),
    marginBottom: `calc(-1 * ${s(6)})`,
    pointerEvents: 'none',
  },
  '.rl-tbl': {
    display: 'table',
    tableLayout: 'fixed',
    borderCollapse: 'collapse',
    width: '100%',
    fontSize: '0.94em',
    lineHeight: '1.45',
  },
  '.cm-line.rl-trow': { display: 'table-row', padding: '0' },
  '.rl-tc': {
    display: 'table-cell',
    position: 'relative',
    // The widths (`table/widths.ts`) are of the whole cell, its padding in them.
    boxSizing: 'border-box',
    padding: `${s(10)} ${s(16)} ${s(10)} 0`,
    textAlign: 'left',
    verticalAlign: 'top',
    borderBottom: '1px solid var(--rl-rule)',
  },
  '.rl-tc:last-child': { paddingRight: '0' },
  // Faint lines divide the columns: each cell but the first draws one at its left, halfway across the
  // gap the cell before it keeps (its right padding). It is drawn, not a border or a padding, so that
  // it changes no cell's measure (`table/widths.ts` reads one cell's padding for every column).
  '.rl-tc:not(:nth-child(1 of .rl-tc))::after': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: s(-8),
    borderLeft: '1px solid var(--rl-rule)',
    pointerEvents: 'none',
  },
  '.rl-tc-hidden + .rl-tc::after, .rl-tc-hidden::after': { display: 'none' },
  '.rl-tc-hidden': { display: 'none' },
  '.rl-tc[data-align="left"]': { textAlign: 'left' },
  '.rl-tc[data-align="center"]': { textAlign: 'center' },
  '.rl-tc[data-align="right"]': { textAlign: 'right' },
  // A cell that is empty has a filler for the caret to stand on, which takes no room. An inline-block
  // with `overflow: hidden` rests its bottom edge on the baseline, so a box as high as a line made the
  // line, and the row, 6.85 px taller than a line of text (measured in Chromium); aligned to the top
  // of the line it is no taller than the line.
  // A list written as HTML in a cell (#1900): each item's marker, set off from its text, and in a
  // Quarto file the note that Quarto drops the list.
  '.rl-tli-marker': {
    display: 'inline-block',
    minWidth: '1.2em',
    paddingRight: '0.3em',
    color: 'var(--rl-ink-2)',
    userSelect: 'none',
  },
  '.rl-tli-note': {
    fontSize: 'var(--rl-size-ui-small-scaled)',
    fontWeight: '400',
    color: 'var(--rl-ink-2)',
    userSelect: 'none',
  },
  '.rl-tc-fill': {
    display: 'inline-block',
    width: '0',
    overflow: 'hidden',
    verticalAlign: 'top',
  },
  // An empty header cell shows a faint placeholder, which is drawn and not in the file (a new table's
  // header cells are empty). It hangs from the cell's filler, which takes no room, so that it changes
  // no width and no height; a centered or right-aligned column's reaches back from the filler, which
  // stands where its text would.
  '.rl-tbl > .rl-th:not(.rl-ghost) .rl-tc:not(.rl-tc-missing) .rl-tc-fill': {
    position: 'relative',
    overflow: 'visible',
  },
  '.rl-tbl > .rl-th:not(.rl-ghost) .rl-tc:not(.rl-tc-missing) .rl-tc-fill::before': {
    content: '"Header"',
    position: 'absolute',
    left: '0',
    top: '0',
    whiteSpace: 'nowrap',
    fontWeight: '400',
    color: 'var(--rl-ink-2)',
    opacity: '0.6',
    pointerEvents: 'none',
    userSelect: 'none',
  },
  '.rl-tbl > .rl-th .rl-tc[data-align="center"]:not(.rl-tc-missing) .rl-tc-fill::before': {
    transform: 'translateX(-50%)',
  },
  '.rl-tbl > .rl-th .rl-tc[data-align="right"]:not(.rl-tc-missing) .rl-tc-fill::before': {
    transform: 'translateX(-100%)',
  },
  // The cells a row lacks (`table/missing.ts`) stand at the end of the row, where the page's own caret
  // can't say which of them it is in: the one the caret is in draws it, and the line's own is hidden.
  // (The last cell of a row has no padding on its right, and the break CodeMirror ends a line with, hidden
  // below, would be the last child.)
  '.rl-tc-missing:last-of-type': { paddingRight: '0' },
  '.rl-tc-active > .rl-tc-fill': { position: 'relative', overflow: 'visible' },
  // The line stands only while the editor has the focus, as CodeMirror's own cursor does: a solid line
  // left after the editor blurs or the window is deactivated would be a caret in a text that has none
  // (the page's own is hidden below either way).
  '&.cm-focused .rl-tc-active > .rl-tc-fill::after': {
    content: '""',
    position: 'absolute',
    left: '0',
    top: '0.12em',
    bottom: '0.12em',
    borderLeft: '1px solid var(--rl-caret, var(--rl-author-me, var(--rl-author-1)))',
  },
  '.cm-line:has(> .rl-tc-active)': { caretColor: 'transparent' },
  // CodeMirror's buffers beside a widget and its line-end break are inline boxes in the row, each of
  // which a table row wraps in a cell of its own: between the cells of a row that lacks some they would
  // push the cells after them a column along. They are not needed there, for the caret is never beside
  // a widget of the row (found in a browser, measuring the cells of a row).
  '.rl-trow:has(> .rl-tc-missing) > .cm-widgetBuffer, .rl-trow:has(> .rl-tc-missing) > br': {
    display: 'none',
  },
  // The cells a selection reaches (`table/reach.ts`): the system's selection color, over the whole
  // cell; the text highlight stays for what lies outside the table.
  // The cell is painted, not the mark: a block mark inside a cell, between the widget buffers
  // around it, stacks into lines and makes the row taller (found in a measure of a selected row).
  // The tint runs from one column line to the next, not over the cell's box: the lines are drawn half a
  // gap (8px) left of the cell, so the box is that far to the right of them. The cell's own background
  // covers the box but for the gap, and a block before the cell (a cell but the first has one: the line
  // is its ::after) covers the gap before it, short of the cell's bottom rule. The last cell has no
  // gap after it.
  '.rl-tc:has(.rl-sel)': {
    backgroundColor: 'transparent',
    backgroundImage: 'linear-gradient(Highlight, Highlight)',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: '0 0',
    backgroundSize: `calc(100% - ${s(8)}) 100%`,
    color: 'HighlightText',
  },
  '.rl-tc:last-child:has(.rl-sel)': { backgroundSize: '100% 100%' },
  '.rl-tc:not(:nth-child(1 of .rl-tc)):has(.rl-sel)::before': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: s(-8),
    width: s(8),
    backgroundColor: 'Highlight',
    pointerEvents: 'none',
  },
  // One tint for every selection: over a row or a column a change has made (the author's tint, which
  // an inserted row's cells and an inserted column's have), the selection's blue wins and the text
  // keeps the readable ink (#522).
  // An inserted column's tint is a background image of its own (#2280, `tracked/decorations.ts`),
  // which the plainer rule above loses to: the selection's image is given again here, where it
  // outranks every tint, with the column's tinted gap (its box shadow) taken away (#2453).
  '&.rl-cell-selecting .rl-trow > .rl-tc:has(.rl-sel)': {
    backgroundColor: 'transparent',
    backgroundImage: 'linear-gradient(Highlight, Highlight)',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: '0 0',
    backgroundSize: `calc(100% - ${s(8)}) 100%`,
    boxShadow: 'none',
    color: 'HighlightText',
    textDecorationColor: 'currentColor',
  },
  '&.rl-cell-selecting .rl-trow > .rl-tc:last-child:has(.rl-sel)': { backgroundSize: '100% 100%' },
  // Simple draws an inserted column as its author's color alone (`rl-ins-col-plain`), which the
  // selection's ink takes: selected, the column's dividing line at its left is drawn in that color,
  // 2 px wide, as the change bar in the margin is, so that it still reads as pending (#2193). Each
  // row's cell draws its piece of the line, and the pieces meet down the column. A first column has
  // no dividing line: its bar is at its left edge.
  '&.rl-cell-selecting .rl-trow > .rl-tc.rl-ins-col-plain:not(:nth-child(1 of .rl-tc)):has(.rl-sel)::after':
    { borderLeft: '2px solid var(--rl-color)' },
  '&.rl-cell-selecting .rl-trow > .rl-tc.rl-ins-col-plain:nth-child(1 of .rl-tc):has(.rl-sel)': {
    boxShadow: 'inset 2px 0 0 var(--rl-color)',
  },
  // The same for a change inside a selected cell (inserted, deleted or formatted text): its author's
  // color on the selection's blue would be unreadable, so it takes the ink as the cell's text does.
  // (Simple's inserted text, `rl-ins-plain`, is colored and nothing more: it takes the ink too.)
  '&.rl-cell-selecting .rl-trow > .rl-tc:has(.rl-sel) :is(.rl-ins, .rl-ins-plain, .rl-del, .rl-fmt)':
    {
      color: 'inherit',
      textDecorationColor: 'currentColor',
    },
  '.rl-sel': { color: 'inherit' },
  // The text highlight stays out of the table's rows while cells are selected: the cells are the
  // selection. The page's own highlight of the text between the first and the last cell reached
  // boxes on the hidden pipes' widgets and CodeMirror's buffers, over and beside the cells' color, and
  // on the cells of the rows between that are not selected (a column's, a rectangle's) (#522). Text
  // outside the table keeps its highlight, and with no cell selected (a caret, or text inside one
  // cell) nothing here applies.
  '&.rl-cell-selecting .rl-trow::selection, &.rl-cell-selecting .rl-trow *::selection': {
    backgroundColor: 'transparent',
    color: 'inherit',
  },
  // The header row is quieter than the data, and sits on the darker rule.
  '.rl-th .rl-tc': {
    paddingTop: '0',
    paddingBottom: s(8),
    color: 'var(--rl-ink-2)',
    fontFamily: 'var(--rl-th-font)',
    fontWeight: '700',
    textTransform: 'var(--rl-th-case)',
    letterSpacing: 'var(--rl-th-track)',
    borderBottomColor: 'var(--rl-ink-3)',
  },
  // Under a deleted header, drawn above it in the table (`table/ghosts.ts`, #1946), the header keeps
  // a row's room above its words, as the ghost is a row.
  '.rl-th:has(~ .rl-ghost-head) .rl-tc': { paddingTop: s(10) },
  // A selected header cell reads as the others do: the quieter gray on the selection's blue was 3.4:1.
  '.rl-th .rl-tc:has(.rl-sel)': { color: 'HighlightText' },
  // In an editor that has lost the focus (another field, another window, the window inactive), the
  // cells keep their selection in a quiet gray, as the system draws an inactive text selection, and
  // their text its own ink (#734). A menu of the editor's own (a grip's) keeps the blue, as a context
  // menu does.
  '&:not(.cm-focused):not(:focus-within) .rl-tc:has(.rl-sel)': {
    backgroundImage: `linear-gradient(${INACTIVE_SELECTION}, ${INACTIVE_SELECTION})`,
    color: 'inherit',
  },
  '&:not(.cm-focused):not(:focus-within) .rl-tc:not(:nth-child(1 of .rl-tc)):has(.rl-sel)::before':
    {
      backgroundColor: INACTIVE_SELECTION,
    },
  '&:not(.cm-focused):not(:focus-within).rl-cell-selecting .rl-trow > .rl-tc:has(.rl-sel)': {
    backgroundImage: `linear-gradient(${INACTIVE_SELECTION}, ${INACTIVE_SELECTION})`,
    color: 'inherit',
  },
  '&:not(.cm-focused):not(:focus-within) .rl-th .rl-tc:has(.rl-sel)': { color: 'var(--rl-ink-2)' },
};

export const baseTheme = EditorView.baseTheme(baseThemeSpec);
