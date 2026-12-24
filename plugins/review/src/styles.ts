// The review interface's look (design §5.1, §5.7, §6.6), entirely through the theme's tokens, in
// its interface font. Notes are light: a thin border, no shadow or fill. Text and controls are
// grays; a person's color marks only their dot, a selected note's border and its anchor's tint.
// The notes and cards follow the text size above 100% and keep their size at 100% and below: their
// text takes --rl-size-ui-scaled, and --rl-size-ui-small-scaled for a byline, a timestamp or a
// hint, and their lengths are px times --rl-note-scale (notePx). The review bar is a control, not
// part of the page, and keeps the interface's own sizes.

import { EditorView } from '@codemirror/view';

/** The rail's width, and its distance from the text column, at the theme's own size. */
export const RAIL_WIDTH = 248;
export const RAIL_GAP = 44;
/** How far right of the text column the rail ends: the gap and the rail. */
export const RAIL_SPACE = RAIL_GAP + RAIL_WIDTH;
/** The least space between two notes. */
export const NOTE_GAP = 8;
/** A badge's height: what a block of cards that folded takes in the rail (#1377). */
export const BADGE_HEIGHT = 24;
/** The column's least margin at 100% (`--rl-margin`); it grows above that. The rail stays inside it. */
export const MARGIN = 24;

/** A length of the notes and cards: px at 100%, times the note scale (1 or more). */
export function notePx(px: number): string {
  return `calc(${px}px * var(--rl-note-scale, 1))`;
}

/** The notes and cards shown over the page are never wider than the window less 16 px a side. */
const WINDOW = 'calc(100vw - 32px)';

export const reviewThemeSpec: Parameters<typeof EditorView.baseTheme>[0] = {
  // With the rail, the column's box takes in the rail on its right, so that column and rail are
  // centered together and the text column moves left.
  '&.rl-has-rail .cm-content': {
    maxWidth: `calc(var(--rl-column) * var(--rl-text-scale, 1) + 2 * var(--rl-margin, ${MARGIN}px) + ${RAIL_SPACE}px * var(--rl-note-scale, 1))`,
    paddingRight: `calc(var(--rl-margin, ${MARGIN}px) + ${RAIL_SPACE}px * var(--rl-note-scale, 1))`,
  },

  // The rail, and the notes in it, placed by the rail's measurements.
  '.rl-rail': {
    position: 'absolute',
    top: '0',
    left: '0',
    width: notePx(RAIL_WIDTH),
    height: '0',
    color: 'var(--rl-ink)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui-scaled)',
    lineHeight: '1.38',
    cursor: 'default',
  },
  '.rl-note': {
    position: 'absolute',
    left: '0',
    boxSizing: 'border-box',
    width: '100%',
    padding: `${notePx(6)} ${notePx(10)} ${notePx(9)}`,
    border: '1px solid var(--rl-rule)',
    // The theme's card radius, as what floats has it, with the note's scale.
    borderRadius: 'calc(var(--rl-radius-card) * var(--rl-note-scale, 1))',
    // Room around a new comment's note, scrolled into view as it opens.
    scrollMargin: notePx(12),
    transition: 'border-color 120ms ease',
  },
  // The notes slide into place when the note level with its anchor changes, as the page scrolls or
  // another is selected: the rail has this class for a moment then (rail.ts), and not while a
  // keystroke or a resize moves the text, when a note should keep up with its anchor.
  '.rl-rail-sliding .rl-note': { transition: 'border-color 120ms ease, top 180ms ease' },
  // A hovered note, whose actions' hints rise above it, comes in front of its neighbors.
  '.rl-note:hover': { zIndex: '1', backgroundColor: 'var(--rl-page)' },
  '.rl-note-selected': { borderColor: 'var(--rl-color)' },
  // Replies sit a little in from the comment they answer.
  '.rl-note-item + .rl-note-item, .rl-note-replies + .rl-note-item': {
    margin: `${notePx(8)} 0 0 ${notePx(12)}`,
  },

  // Who wrote it: a 6px dot in their color, the name, whom an agent acts for, and in a note the
  // time and the actions, which show on hover or while the note is selected.
  '.rl-note-head, .rl-card-head': {
    display: 'flex',
    alignItems: 'center',
    gap: notePx(6),
    minWidth: '0',
    whiteSpace: 'nowrap',
  },
  '.rl-dot': {
    flex: 'none',
    width: notePx(6),
    height: notePx(6),
    borderRadius: '50%',
    backgroundColor: 'var(--rl-color)',
  },
  '.rl-note-name, .rl-card-name': {
    flex: 'none',
    maxWidth: '100%',
    overflow: 'hidden',
    fontWeight: '700',
    textOverflow: 'ellipsis',
  },
  '.rl-note-for, .rl-card-for': {
    minWidth: '0',
    overflow: 'hidden',
    color: 'var(--rl-ink-2)',
    textOverflow: 'ellipsis',
  },
  '.rl-card-time': {
    flex: 'none',
    marginLeft: 'auto',
    paddingLeft: notePx(4),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
  },
  '.rl-note-head': {
    minHeight: notePx(22),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
  },
  '.rl-note-name': { color: 'var(--rl-ink)' },
  '.rl-note-for': { flex: 'none' },
  '.rl-note-time': {
    display: 'none',
    flex: '0 1 auto',
    minWidth: '0',
    marginLeft: notePx(-2),
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.rl-note-time::before': { content: '"· "' },
  '.rl-note:hover .rl-note-time, .rl-note-selected .rl-note-time': { display: 'block' },
  '.rl-note-text': {
    marginTop: notePx(1),
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  // A change's note: what the change did (in the full markup the old text struck through, in the
  // simple look a sentence in the card's words), and then why, quieter.
  '.rl-note-change': { marginTop: notePx(1), overflowWrap: 'anywhere' },
  // A suggestion of several marks: its changes in one line, clipped to three with an ellipsis.
  '.rl-note-changes': {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: '3',
    overflow: 'hidden',
  },
  '.rl-note-old': { color: 'var(--rl-ink-2)', textDecoration: 'line-through' },
  '.rl-note-change + .rl-note-text': { marginTop: notePx(2), color: 'var(--rl-ink-2)' },
  // Other people's pending changes that the change holds, which accepting it settles (#2325).
  '.rl-note-held': {
    marginTop: notePx(4),
    padding: `${notePx(2)} ${notePx(6)}`,
    borderRadius: notePx(4),
    background: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
  },

  // A compact card (#1377): the comment's first two lines, and in place of its replies a line with
  // the newest one's first line and how many there are.
  // The pointer opens it over its neighbors, which stay where they are; selecting it opens it in
  // the rail, and the others move.
  '.rl-note-replies': { display: 'none' },
  '.rl-note-compact:not(:hover):not(:focus-within):not(.rl-note-writing) .rl-note-text': {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: '2',
    overflow: 'hidden',
  },
  '.rl-note-compact:not(:hover):not(:focus-within):not(.rl-note-writing) .rl-note-replies ~ .rl-note-item':
    {
      display: 'none',
    },
  '.rl-note-compact:not(:hover):not(:focus-within):not(.rl-note-writing) .rl-note-replies': {
    display: 'flex',
    marginTop: notePx(3),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    whiteSpace: 'nowrap',
  },
  // The newest reply's first line, cut to one line; the count after it always shows.
  '.rl-note-replies-last': {
    flex: '0 1 auto',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.rl-note-replies-name': { color: 'var(--rl-ink)' },
  // `pre`: the space before the dot is the line's, which a flex item would drop.
  '.rl-note-replies-count': { flex: 'none', whiteSpace: 'pre' },
  // Open over its neighbors: in front of them, on the page's color (`.rl-note:hover`), and lifted
  // off them with the shadow of what floats, as a card opened from its dot is.
  '.rl-note-compact:hover, .rl-note-compact:focus-within': {
    zIndex: '2',
    backgroundColor: 'var(--rl-page)',
    boxShadow: 'var(--rl-shadow)',
  },
  // A card the keyboard is in shows its actions, as a hovered one does, and Tab goes on to them.
  '.rl-note:focus-within:not(.rl-note-writing) .rl-note-actions': { display: 'flex' },
  '.rl-note:focus-visible': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '2px' },

  // The actions: icons at the end of the first line, on hover or while the note is selected.
  '.rl-note-actions': {
    display: 'none',
    flex: 'none',
    alignItems: 'center',
    gap: notePx(1),
    margin: `0 ${notePx(-5)} 0 auto`,
  },
  '.rl-note:hover .rl-note-actions, .rl-note-selected .rl-note-actions': { display: 'flex' },
  '.rl-note-writing .rl-note-actions, .rl-note-writing:hover .rl-note-actions': {
    display: 'none',
  },
  '.rl-note-icon': {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: notePx(22),
    height: notePx(22),
    padding: '0',
    border: '0',
    borderRadius: notePx(6),
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    cursor: 'default',
  },
  // The icons are drawn at 14, 12 and 16 px; the note scale makes them grow with their boxes.
  '.rl-note-icon svg': { width: notePx(14), height: notePx(14) },
  '.rl-note-icon:hover, .rl-note-icon:focus-visible': {
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
    color: 'var(--rl-ink)',
    outline: 'none',
  },
  // A button grayed with its reason as the hint (`setReason`): dimmed, still under the pointer.
  '.rl-reason-disabled[aria-disabled="true"], .rl-reason-disabled[aria-disabled="true"] svg': {
    color: 'var(--rl-ink-3)',
  },
  '.rl-reason-disabled[aria-disabled="true"]:hover': { backgroundColor: 'transparent' },
  '.rl-note-button': {
    height: notePx(22),
    padding: `0 ${notePx(6)}`,
    border: '0',
    borderRadius: notePx(5),
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    font: 'inherit',
    fontSize: 'var(--rl-size-ui-scaled)',
    cursor: 'default',
  },
  '.rl-note-button:hover, .rl-note-button:focus-visible': {
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
    color: 'var(--rl-ink)',
    outline: 'none',
  },
  '.rl-note-button:disabled': { color: 'var(--rl-ink-3)', backgroundColor: 'transparent' },

  // Your own comment or reply (#1375): "(edited)" after its text, and a ⋯ whose menu has Edit and
  // Delete, on its own card as the toolbar's menus are.
  '.rl-note-edited': {
    marginLeft: notePx(4),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    whiteSpace: 'nowrap',
  },
  '.rl-note-reply-actions': { position: 'relative' },
  '.rl-note-more': { position: 'relative', display: 'flex' },
  '.rl-note-menu': {
    position: 'absolute',
    zIndex: '3',
    top: `calc(100% + ${notePx(4)})`,
    right: '0',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    minWidth: notePx(120),
    padding: notePx(4),
    border: '1px solid var(--rl-rule)',
    borderRadius: 'calc(var(--rl-radius-card) * var(--rl-note-scale, 1))',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
  },
  '.rl-note-menu[hidden]': { display: 'none' },
  '.rl-note-menu-item': {
    height: notePx(26),
    padding: `0 ${notePx(8)}`,
    border: '0',
    borderRadius: notePx(5),
    background: 'transparent',
    color: 'var(--rl-ink)',
    font: 'inherit',
    fontSize: 'var(--rl-size-ui-scaled)',
    textAlign: 'left',
    cursor: 'default',
  },
  '.rl-note-menu-item:hover, .rl-note-menu-item:focus-visible, .rl-note-menu-item:focus': {
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
    outline: 'none',
  },
  // While its menu is open, the note is in front of its neighbors, and its actions stay shown.
  '.rl-note-menu-open': { zIndex: '2', backgroundColor: 'var(--rl-page)' },
  '.rl-note-menu-open .rl-note-actions': { display: 'flex' },
  // The hint of a ⋯ whose menu is open would cover the menu's card.
  '.rl-note-menu-open .rl-note-more .rl-hint': { display: 'none' },
  // The question before a thread that others replied to is deleted.
  '.rl-note-question': { marginTop: notePx(8) },
  '.rl-note-question-text': { color: 'var(--rl-ink)' },
  // A thread whose text is gone (#1376): "On deleted text" and the old words struck through, or
  // "Detached", its quote and Attach to Selection, in a line over the comment, in grays.
  '.rl-note-place': {
    marginBottom: notePx(4),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    overflowWrap: 'anywhere',
  },
  '.rl-note-place-label': { marginRight: notePx(6), color: 'var(--rl-ink-2)' },
  // The label and the quote: two lines at most, the rest cut with an ellipsis.
  '.rl-note-place-text': {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: '2',
    overflow: 'hidden',
  },
  '.rl-note-quote': { color: 'var(--rl-ink-2)' },
  'del.rl-note-quote': { textDecorationColor: 'var(--rl-ink-3)' },
  '.rl-note-place-row': {
    display: 'flex',
    justifyContent: 'flex-end',
    margin: `${notePx(2)} ${notePx(-6)} 0 0`,
  },

  // A comment or a reply being written: private until it is posted with ⌘↩.
  '.rl-note-box': { marginTop: notePx(8) },
  '.rl-note-box textarea': {
    display: 'block',
    boxSizing: 'border-box',
    width: '100%',
    minHeight: notePx(48),
    padding: `${notePx(5)} ${notePx(7)}`,
    border: '1px solid var(--rl-rule)',
    borderRadius: notePx(6),
    outline: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    resize: 'none',
    // The text wraps, so the field never scrolls across: at a fractional width (a window zoom, a
    // text size) the browser's own overflow would show a bar under one line (#2337).
    overflowX: 'hidden',
  },
  '.rl-note-box textarea:focus': { borderColor: 'var(--rl-ink-3)' },
  '.rl-note-box textarea::placeholder': { color: 'var(--rl-ink-2)' },
  '.rl-note-box-row': {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: notePx(2),
    margin: `${notePx(5)} ${notePx(-6)} 0 0`,
    // As for the note, and past the padding under the row.
    scrollMargin: notePx(24),
  },
  // Why an action was refused, for a few seconds.
  '.rl-note-error, .rl-note-notice, .rl-card-error': {
    marginTop: notePx(4),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-scaled)',
  },
  '.rl-card-error': { paddingRight: notePx(6) },

  // In a narrow editor, the rail shrinks to a dot in the author's color beside each anchor. A dot
  // shows its note over the page, to its left: on hover, or pinned by a click.
  '.rl-rail-compact': { width: '0' },
  '.rl-rail-compact .rl-note': {
    display: 'none',
    left: 'auto',
    right: notePx(14),
    width: `min(${notePx(RAIL_WIDTH)}, ${WINDOW})`,
    zIndex: '2',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
  },
  '.rl-rail-compact .rl-note-open': { display: 'block' },
  '.rl-note-parked': { display: 'none !important' },
  '.rl-note-dot': { display: 'none' },
  '.rl-rail-compact .rl-note-dot': {
    display: 'block',
    position: 'absolute',
    left: notePx(-4),
    boxSizing: 'border-box',
    width: notePx(8),
    height: notePx(8),
    padding: '0',
    border: '0',
    borderRadius: '50%',
    backgroundColor: 'var(--rl-color)',
    cursor: 'default',
  },
  '.rl-rail-sliding.rl-rail-compact .rl-note-dot': { transition: 'top 180ms ease' },
  // A target larger than the dot.
  '.rl-rail-compact .rl-note-dot::before': {
    content: '""',
    position: 'absolute',
    inset: notePx(-6),
  },
  '.rl-note-dot-selected': { boxShadow: '0 0 0 3px var(--rl-color-tint)' },
  '.rl-note-dot:focus-visible': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '2px' },

  // A block whose cards can't sit near their text folds into a badge (#1377): its cards are hidden,
  // and shown again, stacked from the badge, while it is open (the pointer on it, a click on it, or
  // the selected note in it). The badge is a pill in the first author's color with how many it holds.
  '.rl-rail:not(.rl-rail-compact) .rl-note-folded': {
    visibility: 'hidden',
    pointerEvents: 'none',
  },
  '.rl-rail:not(.rl-rail-compact) .rl-note-folded.rl-note-open': {
    visibility: 'visible',
    pointerEvents: 'auto',
    zIndex: '2',
    backgroundColor: 'var(--rl-card)',
  },
  // The panel the cards of an open badge stand on: what is under them doesn't show in the gaps.
  '.rl-badge-panel': {
    position: 'absolute',
    left: notePx(-8),
    zIndex: '1',
    boxSizing: 'border-box',
    width: `calc(${notePx(RAIL_WIDTH)} + ${notePx(16)})`,
    border: '1px solid var(--rl-rule)',
    borderRadius: 'calc(var(--rl-radius-card) * var(--rl-note-scale, 1))',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
  },
  '.rl-badge': {
    position: 'absolute',
    left: '0',
    display: 'flex',
    alignItems: 'center',
    gap: notePx(6),
    boxSizing: 'border-box',
    height: notePx(BADGE_HEIGHT),
    padding: `0 ${notePx(10)} 0 ${notePx(8)}`,
    border: '1px solid var(--rl-rule)',
    borderRadius: '999px',
    backgroundColor: 'var(--rl-card)',
    color: 'var(--rl-ink)',
    font: 'inherit',
    fontSize: 'var(--rl-size-ui-scaled)',
    lineHeight: '1',
    cursor: 'default',
    transition: 'border-color 120ms ease',
  },
  '.rl-rail-sliding .rl-badge': { transition: 'border-color 120ms ease, top 180ms ease' },
  '.rl-badge-dot': {
    flex: 'none',
    width: notePx(8),
    height: notePx(8),
    borderRadius: '50%',
    backgroundColor: 'var(--rl-color)',
  },
  '.rl-badge:hover, .rl-badge[aria-expanded="true"]': { borderColor: 'var(--rl-color)' },
  '.rl-badge-selected': {
    borderColor: 'var(--rl-color)',
    boxShadow: '0 0 0 3px var(--rl-color-tint)',
  },
  '.rl-badge:focus-visible': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '2px' },
  // The line of a card that had to move back to its text (#1377): faint, in its author's color, and
  // gone while the notes slide, which would leave it behind them.
  '.rl-rail-links': {
    position: 'absolute',
    left: '0',
    top: '0',
    width: notePx(1),
    height: notePx(1),
    overflow: 'visible',
    pointerEvents: 'none',
  },
  '.rl-link': {
    fill: 'none',
    stroke: 'color-mix(in srgb, var(--rl-color) 45%, transparent)',
    strokeWidth: '1px',
    transition: 'opacity 120ms ease',
  },
  '.rl-rail-sliding .rl-link': { opacity: '0' },

  // A resolved thread's dot is a hollow ring in gray, apart from the open ones.
  '.rl-rail-compact .rl-note-dot-resolved': {
    backgroundColor: 'transparent',
    border: '1.5px solid var(--rl-ink-3)',
  },

  // The anchor of the selected note: its tint doubled. A resolved thread's text has none at rest,
  // so its selected anchor takes only a light one.
  '.rl-anchor': { backgroundColor: 'var(--rl-color-tint)' },
  // The change Review Changes is on: a ring around its text in the theme's inks, so that it reads
  // as "this one" and never as a selection (the system's blue) or a comment's tint (an author's
  // color). It has no wash: text sits on the page, or on the tint of code blocks and tables, and
  // any wash takes some author colors under 4.5:1 there (measured over every theme; Book's red on
  // its tint is already 4.49 bare), so the ring and the wider bar carry the mark.
  '.rl-review-current': {
    boxShadow:
      '0 0 0 1px color-mix(in srgb, var(--rl-page) 80%, transparent), 0 0 0 2.5px color-mix(in srgb, var(--rl-ink-2) 75%, transparent)',
    borderRadius: '2px',
  },
  '.rl-anchor-resolved': {
    backgroundColor: 'color-mix(in srgb, var(--rl-ink-3) 18%, transparent)',
  },

  // A resolved note is settled: its text and names in the theme's grays, its border plain until
  // it is selected, and who resolved it under the thread.
  // Settled means gray, never a person's color: the border, the anchor and the dots.
  '.rl-note-resolved': { borderStyle: 'dashed' },
  '.rl-note-resolved.rl-note-selected': { borderColor: 'var(--rl-ink-3)' },
  '.rl-note-dot-resolved.rl-note-dot-selected': {
    boxShadow: '0 0 0 3px color-mix(in srgb, var(--rl-ink-3) 25%, transparent)',
  },
  '.rl-note-resolved .rl-note-name, .rl-note-resolved .rl-note-text': {
    color: 'var(--rl-ink-2)',
  },
  '.rl-note-resolved .rl-dot': { backgroundColor: 'var(--rl-ink-3)' },
  '.rl-note-resolved-line': {
    display: 'flex',
    alignItems: 'center',
    gap: notePx(4),
    marginTop: notePx(6),
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
  },
  '.rl-note-resolved-line svg': { flex: 'none', width: notePx(12), height: notePx(12) },
  '.rl-note-resolved-time::before': { content: '"· "' },

  // A change's card, floating over the page above or below the change's lines. It replaces the
  // look of the tooltip that holds it.
  '&light .cm-tooltip.cm-tooltip-hover:has(> .rl-card), &dark .cm-tooltip.cm-tooltip-hover:has(> .rl-card), &light .cm-tooltip.cm-tooltip-hover:has(> .rl-bubble-card), &dark .cm-tooltip.cm-tooltip-hover:has(> .rl-bubble-card)':
    { border: 'none', backgroundColor: 'transparent' },
  '.rl-card': {
    boxSizing: 'border-box',
    minWidth: `min(${notePx(232)}, ${WINDOW})`,
    maxWidth: `min(${notePx(360)}, ${WINDOW})`,
    padding: `${notePx(6)} ${notePx(6)} ${notePx(9)} ${notePx(12)}`,
    border: '1px solid var(--rl-rule)',
    borderRadius: 'calc(var(--rl-radius-card) * var(--rl-note-scale, 1))',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
    color: 'var(--rl-ink)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui-scaled)',
    lineHeight: '1.38',
    cursor: 'default',
  },
  '.rl-card-head': { fontSize: 'var(--rl-size-ui-small-scaled)' },
  '.rl-card-buttons': { display: 'flex', flex: 'none', gap: notePx(1), marginLeft: notePx(4) },
  '.rl-card-button': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: notePx(26),
    height: notePx(24),
    padding: '0',
    border: '0',
    borderRadius: notePx(6),
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    cursor: 'default',
  },
  '.rl-card-button svg': { width: notePx(16), height: notePx(16) },
  '.rl-card-button:hover, .rl-card-button:focus-visible': {
    backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
    color: 'var(--rl-ink)',
    outline: 'none',
  },
  '.rl-card-what': {
    marginTop: notePx(1),
    paddingRight: notePx(6),
    overflowWrap: 'anywhere',
    // A suggestion of several marks: clipped to three lines with an ellipsis.
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: '3',
    overflow: 'hidden',
  },

  // The review panel (Review Changes): a card beside the change, in the margin or below or above it,
  // fixed in the window. Its title is the handle that drags it.
  '.rl-review-panel': {
    position: 'fixed',
    // Above the text, below the title bar (2) whose menus open over it.
    zIndex: '1',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    boxSizing: 'border-box',
    width: '328px',
    maxWidth: 'calc(100vw - 24px)',
    padding: '8px 10px 10px',
    border: '1px solid var(--rl-rule)',
    borderRadius: '12px',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
    color: 'var(--rl-ink)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui)',
    lineHeight: '1.35',
    cursor: 'default',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  },
  '.rl-review-panel:focus': { outline: 'none' },
  '.rl-review-panel-dragging': { boxShadow: 'var(--rl-shadow-lifted, var(--rl-shadow))' },
  '.rl-rp-top': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    margin: '-2px -4px 0 0',
    cursor: 'grab',
    touchAction: 'none',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small)',
  },
  '.rl-review-panel-dragging .rl-rp-top': { cursor: 'grabbing' },
  '.rl-rp-title': {
    color: 'var(--rl-ink)',
    fontSize: 'var(--rl-size-ui)',
    fontWeight: '700',
    lineHeight: '1.3',
  },
  '.rl-rp-top .rl-bar-count': {
    flex: '1',
    minWidth: '0',
    padding: '0',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  },
  '.rl-rp-body': { display: 'flex', flexDirection: 'column', gap: '4px' },
  '.rl-rp-head': {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small)',
  },
  '.rl-rp-head .rl-dot': {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: 'var(--rl-color)',
  },
  '.rl-rp-name': { color: 'var(--rl-ink)', fontWeight: '600' },
  '.rl-rp-what': { overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' },
  '.rl-rp-form': { display: 'block' },
  '.rl-rp-form[hidden]': { display: 'none' },
  '.rl-rp-field': {
    boxSizing: 'border-box',
    width: '100%',
    resize: 'none',
    padding: '6px 8px',
    border: '1px solid var(--rl-rule)',
    borderRadius: '8px',
    backgroundColor: 'var(--rl-paper, transparent)',
    color: 'var(--rl-ink)',
    font: 'inherit',
    userSelect: 'text',
    WebkitUserSelect: 'text',
    // It wraps: never a bar across (#2337).
    overflowX: 'hidden',
  },
  '.rl-rp-field:focus': { outline: '2px solid var(--rl-ink-3)', outlineOffset: '-1px' },
  // Two rows on one grid (#665): Accept, Reject and Comment on one line, never wrapping; Previous
  // and Next under them, at the same left and right edges. The keys are small enough for all three
  // to fit the panel; where they don't fit they are left out (`rl-rp-narrow`), and a label that still
  // doesn't fit is cut short.
  '.rl-rp-actions, .rl-rp-nav': {
    display: 'flex',
    flexWrap: 'nowrap',
    justifyContent: 'space-between',
    margin: '0 -4px',
  },
  '.rl-rp-nav': { paddingTop: '6px', borderTop: '1px solid var(--rl-rule)' },
  '.rl-rp-actions .rl-bar-text, .rl-rp-nav .rl-bar-text': {
    gap: '4px',
    padding: '0 6px',
    whiteSpace: 'nowrap',
    minWidth: '0',
    flex: '0 1 auto',
  },
  '.rl-rp-actions .rl-bar-label, .rl-rp-nav .rl-bar-label': {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.rl-rp-actions .rl-bar-key, .rl-rp-nav .rl-bar-key': {
    marginLeft: '1px',
    minWidth: '14px',
    padding: '0 3px',
  },
  '.rl-rp-narrow .rl-bar-key': { display: 'none' },
  '.rl-rp-actions[hidden], .rl-rp-nav[hidden]': { display: 'none' },
  '.rl-bar-key': {
    marginLeft: '2px',
    minWidth: '16px',
    padding: '1px 4px',
    border: '1px solid var(--rl-rule)',
    borderRadius: '4px',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui-small)',
    lineHeight: '1.2',
    textAlign: 'center',
  },
  // Why a decision was refused, above the bar for a few seconds.
  '.rl-bar-error': {
    boxSizing: 'border-box',
    padding: '7px 10px',
    border: '1px solid var(--rl-rule)',
    borderRadius: '8px',
    backgroundColor: 'var(--rl-card)',
    color: 'var(--rl-ink-2)',
    fontSize: 'var(--rl-size-ui)',
    lineHeight: '1.35',
    whiteSpace: 'normal',
  },
  '.rl-bar-error[hidden]': { display: 'none' },
  '.rl-bar-count': {
    minWidth: '104px',
    padding: '0 4px',
    color: 'var(--rl-ink-2)',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'center',
  },
  '.rl-bar-icon, .rl-bar-text': {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '30px',
    border: '0',
    borderRadius: '8px',
    background: 'transparent',
    color: 'var(--rl-ink-2)',
    font: 'inherit',
    cursor: 'default',
  },
  '.rl-bar-icon': { width: '30px', padding: '0' },
  '.rl-bar-text': { gap: '6px', padding: '0 11px 0 9px', color: 'var(--rl-ink)' },
  '.rl-bar-text svg': { color: 'var(--rl-ink-2)' },
  '.rl-bar-icon:enabled:hover, .rl-bar-text:enabled:hover, .rl-bar-icon:focus-visible, .rl-bar-text:focus-visible':
    {
      backgroundColor: 'color-mix(in srgb, var(--rl-pressed) 55%, transparent)',
      outline: 'none',
    },
  '.rl-bar-icon:disabled, .rl-bar-text:disabled, .rl-bar-text:disabled svg': {
    color: 'var(--rl-ink-3)',
  },

  // An icon's hint, shown above it after a pause on hover: its name and shortcut.
  '.rl-hint': {
    position: 'absolute',
    bottom: 'calc(100% + 10px)',
    left: '50%',
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '7px 10px',
    borderRadius: '8px',
    border: '1px solid var(--rl-rule)',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
    color: 'var(--rl-ink)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    lineHeight: '1',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    transform: 'translateX(-50%)',
    visibility: 'hidden',
    opacity: '0',
    transition: 'opacity 90ms ease-out, visibility 0s linear 90ms',
  },
  '.rl-bar-icon:hover .rl-hint, .rl-note-icon:hover .rl-hint': {
    visibility: 'visible',
    opacity: '1',
    transition: 'opacity 90ms ease-out 400ms, visibility 0s linear 400ms',
  },
  // The review bar's hints keep the interface's own size, whatever the text size.
  '.rl-review-panel .rl-hint': { fontSize: 'var(--rl-size-ui-small)' },
  '.rl-hint-keys': { color: 'var(--rl-ink-2)', letterSpacing: '0.04em' },

  '@media (prefers-reduced-motion: reduce)': {
    // Every selector above that moves something by a transition is here, with its own specificity.
    '.rl-note, .rl-rail-sliding .rl-note, .rl-note-dot, .rl-rail-sliding.rl-rail-compact .rl-note-dot, .rl-badge, .rl-rail-sliding .rl-badge, .rl-link, .rl-hint, .rl-bar-icon:hover .rl-hint, .rl-note-icon:hover .rl-hint':
      {
        transition: 'none',
      },
  },
};

export const reviewTheme = EditorView.baseTheme(reviewThemeSpec);
