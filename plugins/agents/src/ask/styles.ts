// The bubble's look (issue #324): in the comment rail's style, a thin border and no shadow, in the
// interface font at the size of a note's text, which follows the text size above 100%: every length
// is px times the note scale, and no font size is anything but the theme's. The review interface's
// own styles (`rl-note-box`, `rl-note-icon`, `rl-hint`, `rl-note-button`) and the live line's
// (`rl-live-line`, the first-run question) do the rest, so that the bubble looks as a note does.

import { EditorView } from '@codemirror/view';

const STYLE_ID = 'rl-qa-style';

const px = (n: number) => `calc(${n}px * var(--rl-note-scale, 1))`;

/**
 * The width the bubble opens at, at the theme's own size (#1590): wider than a note of the rail,
 * since a good deal of text comes through it. Where the margin beside the column leaves it less,
 * it is as wide as the margin is.
 */
export const BUBBLE_WIDTH = 400;
/**
 * The least room beside the column that the bubble hangs there in, at the theme's own size: the
 * width of a note of the rail, which the bubble had before it was wider. With less, it goes under
 * the selection.
 */
export const BUBBLE_BESIDE_LEAST = 248;
/** The narrowest and widest the person can make the bubble, at the theme's own size (#1378). */
export const BUBBLE_MIN_WIDTH = 200;
export const BUBBLE_MAX_WIDTH = 720;
/** The lowest the person can make the bubble, in pixels of the window. */
export const BUBBLE_MIN_HEIGHT = 120;
/**
 * A line of the bubble's text, at the theme's own size (14 px at 1.38): what the lines it holds are
 * counted in where the layout can't say how high they are (#1589).
 */
export const BUBBLE_LINE = 19;
/**
 * The lines of an answer the bubble always shows, under the agent's name, however small it is made
 * (#1589); or all of it when it is shorter.
 */
export const BUBBLE_ANSWER_LINES = 2;
/** The lines of a question that waits for its answer that the bubble holds. */
export const BUBBLE_QUESTION_LINES = 3;
/** How high the bubble grows before its exchange scrolls: about half the window (#1378). */
const BUBBLE_MAX_HEIGHT = '50vh';

/** The class of the bubble while the rail lays it out among its notes (`AskOptions.pinToRail`). */
export const RAILED = 'rl-qa-railed';

export const ASK_STYLE = `
.rl-qa {
  position: absolute;
  z-index: 5;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: ${px(BUBBLE_WIDTH)};
  max-width: calc(100vw - ${px(32)});
  max-height: ${BUBBLE_MAX_HEIGHT};
  padding: ${px(6)} ${px(10)} ${px(9)};
  border: 1px solid var(--rl-rule);
  border-radius: ${px(8)};
  background-color: var(--rl-page);
  color: var(--rl-ink);
  font-family: var(--rl-font-ui);
  font-size: var(--rl-size-ui-scaled);
  line-height: 1.38;
  cursor: default;
}
/*
 * Laid out among the rail's notes, which make room for it, the bubble covers none and needs no
 * z-index to be over them. It keeps its page color: the notes it pushed aside slide for a moment
 * (180 ms), and show through a bubble that has none.
 */
.rl-qa.${RAILED} {
  z-index: auto;
}
/* Everything but the exchange keeps its height; the exchange scrolls when the bubble is full. */
.rl-qa > * { flex: none; }
.rl-qa > .rl-qa-exchange {
  flex: 0 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  /* The scroll bar sits in the bubble's padding, clear of the text. */
  margin-right: ${px(-6)};
  padding-right: ${px(6)};
}
/*
 * A scroll bar that is always drawn, in the theme's grays, so that an answer longer than the bubble
 * shows that it goes on: the Mac's own hides until the wheel turns.
 */
.rl-qa-exchange::-webkit-scrollbar { width: 8px; }
/* The track starts under the close button, which is in the same corner. */
.rl-qa-exchange::-webkit-scrollbar-track { margin-top: ${px(20)}; background: transparent; }
.rl-qa-exchange::-webkit-scrollbar-thumb {
  border: 2px solid var(--rl-page);
  border-radius: 4px;
  background-color: var(--rl-ink-3);
}
/* The close button, in the corner; the first line of the bubble stops short of it. */
.rl-qa > .rl-qa-close.rl-note-icon { position: absolute; top: ${px(3)}; right: ${px(3)}; }
/*
 * Its hint hangs from the bubble's right edge. Centered over the button, 3 px from that edge, it
 * reached past it: hidden, it is laid out all the same, and next to the window's edge it made the
 * page scroll across (#1590).
 */
.rl-qa > .rl-qa-close .rl-hint { left: auto; right: 0; transform: none; }
.rl-qa-exchange > .rl-qa-turn:first-child > .rl-qa-question { padding-right: ${px(16)}; }
.rl-qa-fresh .rl-qa-composer textarea { width: calc(100% - ${px(18)}); }
/*
 * The top edge takes hold of the bubble and moves it, as a part of Find's bar that is no control
 * does: a band across the top, over the padding and a little of the border, that stops short of
 * the close button and above the first line of the question (#1590).
 */
.rl-qa-grip { position: absolute; z-index: 1; touch-action: none; top: -3px; left: ${px(8)}; right: ${px(28)}; height: calc(${px(7)} + 3px); cursor: grab; }
.rl-qa-moving { user-select: none; }
.rl-qa-moving .rl-qa-grip { cursor: grabbing; }
/* The edges that resize the bubble: the right, the bottom, and their corner. */
.rl-qa-edge { position: absolute; z-index: 1; touch-action: none; }
.rl-qa-edge-right { top: ${px(8)}; right: -3px; bottom: ${px(8)}; width: 6px; cursor: ew-resize; }
.rl-qa-edge-bottom { left: ${px(8)}; right: ${px(8)}; bottom: -3px; height: 6px; cursor: ns-resize; }
.rl-qa-edge-corner { right: -3px; bottom: -3px; width: ${px(12)}; height: ${px(12)}; cursor: nwse-resize; }
.rl-qa-question {
  margin: ${px(2)} 0 ${px(4)};
  color: var(--rl-ink-2);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.rl-qa-turn + .rl-qa-turn { margin-top: ${px(8)}; padding-top: ${px(6)}; border-top: 1px solid var(--rl-rule); }
.rl-qa-web {
  margin-top: ${px(4)};
  color: var(--rl-ink-2);
  font-size: var(--rl-size-ui-small-scaled);
}
.rl-qa-answer p { margin: 0 0 ${px(6)}; overflow-wrap: anywhere; }
.rl-qa-answer ul, .rl-qa-answer ol { margin: 0 0 ${px(6)}; overflow-wrap: anywhere; }
.rl-qa-answer ul { padding-left: ${px(16)}; }
.rl-qa-answer ol { padding-left: ${px(20)}; }
.rl-qa-answer p:last-child, .rl-qa-answer ul:last-child, .rl-qa-answer ol:last-child { margin-bottom: 0; }
.rl-qa-answer code { font-family: var(--rl-font-mono); }
.rl-qa-cite {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--rl-ink-2);
  font: inherit;
  text-decoration: underline;
  text-decoration-color: var(--rl-ink-3);
  text-underline-offset: ${px(2)};
  cursor: default;
}
.rl-qa-cite:hover { color: var(--rl-ink); text-decoration-color: var(--rl-ink-2); }
/* The second ink is 5:1 or more on the page in every theme: enough for the ring (3:1) and for text. */
.rl-qa-cite:focus-visible { outline: 2px solid var(--rl-ink-2); outline-offset: 1px; }
.rl-qa-lost { color: var(--rl-ink-2); }
/* Said to a screen reader, never seen: what a passage that is not in the document says of itself. */
.rl-qa-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.rl-qa-sources {
  margin-top: ${px(6)};
  padding-top: ${px(5)};
  border-top: 1px solid var(--rl-rule);
  color: var(--rl-ink-2);
  font-size: var(--rl-size-ui-small-scaled);
}
.rl-qa-source { display: block; overflow-wrap: anywhere; }
.rl-qa-source button { text-align: left; }
.rl-qa-actions {
  display: flex;
  align-items: center;
  gap: ${px(1)};
  margin: ${px(6)} ${px(-5)} 0 ${px(-5)};
}
.rl-qa-actions .rl-note-icon { flex: none; }
.rl-qa-live { margin-top: ${px(2)}; }
/*
 * The first-run question scrolls in the bubble when its words and buttons are taller than the bubble
 * has room for, as the exchange does (a long question at 200% text, #1595): Allow and Not Now are
 * always in reach. The question above it keeps its room, up to a fifth of the window. No other line
 * scrolls: a focus ring or the Stop button at its edge isn't cut.
 */
.rl-qa.rl-qa-asking > .rl-qa-exchange { flex: 0 0 auto; max-height: 20vh; }
.rl-qa.rl-qa-asking > .rl-qa-live {
  flex: 0 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.rl-qa.rl-qa-asking > .rl-qa-live::-webkit-scrollbar { width: 8px; }
.rl-qa.rl-qa-asking > .rl-qa-live::-webkit-scrollbar-thumb {
  border: 2px solid var(--rl-page);
  border-radius: 4px;
  background-color: var(--rl-ink-3);
}
/* The question of changes outside the selection: a card under the answer (#1593). */
.rl-qa-reach {
  margin-top: ${px(8)};
  padding: ${px(8)} ${px(10)} ${px(10)};
  border: 1px solid var(--rl-ink-3);
  border-radius: ${px(8)};
}
.rl-qa-reach[hidden] { display: none; }
.rl-qa-reach-title { display: flex; gap: ${px(6)}; font-weight: 700; color: var(--rl-ink); overflow-wrap: anywhere; }
.rl-qa-reach-title .rl-dot { flex: none; margin-top: ${px(6)}; }
.rl-qa-reach-note { margin-top: ${px(4)}; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small-scaled); overflow-wrap: anywhere; }
.rl-qa-reach-answers { display: flex; flex-wrap: wrap; gap: ${px(6)}; margin-top: ${px(8)}; }
.rl-qa-reach-answers button,
.rl-qa-changes-row .rl-qa-decide {
  min-height: ${px(26)};
  padding: ${px(3)} ${px(12)};
  border: 1px solid var(--rl-ink-3);
  border-radius: ${px(6)};
  background: var(--rl-page);
  box-shadow: 0 1px 1px rgb(0 0 0 / 0.06);
  color: var(--rl-ink);
  font: inherit;
  font-size: var(--rl-size-ui-scaled);
  cursor: default;
}
.rl-qa-reach-answers .rl-qa-reach-allow { border-color: var(--rl-ink-2); font-weight: 700; }
.rl-qa-reach-answers button:hover, .rl-qa-reach-answers button:focus-visible,
.rl-qa-changes-row button:hover, .rl-qa-changes-row button:focus-visible { background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); outline: none; }
/* The changes the agent suggested, under the answer, to accept or reject (#1593). */
.rl-qa-changes {
  margin-top: ${px(8)};
  padding-top: ${px(8)};
  border-top: 1px solid var(--rl-rule);
}
.rl-qa-changes[hidden] { display: none; }
.rl-qa-changes-title { display: flex; align-items: center; gap: ${px(6)}; font-weight: 700; color: var(--rl-ink); overflow-wrap: anywhere; }
.rl-qa-changes-title .rl-dot { flex: none; }
.rl-qa-changes-title svg { flex: none; }
.rl-qa-changes-row { display: flex; flex-wrap: wrap; align-items: center; gap: ${px(6)}; margin-top: ${px(6)}; }
.rl-qa-changes-row .rl-qa-decide { display: inline-flex; align-items: center; gap: ${px(5)}; padding: ${px(3)} ${px(10)}; }
.rl-qa-changes-row .rl-qa-changes-show {
  margin-left: auto;
  padding: ${px(3)} ${px(6)};
  border: 0;
  border-radius: ${px(6)};
  background: none;
  color: var(--rl-ink-2);
  font: inherit;
  font-size: var(--rl-size-ui-scaled);
  cursor: default;
}
.rl-qa-changes-note { margin-top: ${px(6)}; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small-scaled); overflow-wrap: anywhere; }
.rl-qa-composer { display: flex; flex-direction: column; }
/* The field is drawn first, over its row, which comes first in the keyboard's order. */
.rl-qa-composer > textarea { order: -1; }
.rl-qa-composer[hidden] { display: none; }
.rl-qa .rl-qa-who.rl-agent-button { height: ${px(22)}; margin: 0 auto 0 ${px(-4)}; padding: 0 ${px(5)} 0 ${px(4)}; border-radius: ${px(6)}; font-size: var(--rl-size-ui-small-scaled); }
.rl-qa .rl-qa-who[hidden] { display: none; }
.rl-qa-composer textarea { min-height: ${px(24)}; }
.rl-qa-composer textarea[data-suggestion]::placeholder { color: var(--rl-ink-3); }
.rl-qa-composer-follow { margin-top: ${px(6)}; }
@media print { .rl-qa { display: none !important; } }
`;

/** Puts the style in the page, once. */
export function addStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = ASK_STYLE;
  document.head.append(style);
}

/** The tint of the text the question is about, while the bubble is open. */
export const askTheme = EditorView.baseTheme({
  '.rl-qa-target': { backgroundColor: 'color-mix(in srgb, var(--rl-ink) 14%, transparent)' },
  // The paragraphs the agent wants to change past the selection (#1593): a tint in its color, which
  // reaches a little left of the text, and a dashed bar beyond it, never over the words.
  '.cm-line.rl-qa-held': {
    position: 'relative',
    backgroundColor: 'color-mix(in srgb, var(--rl-color, var(--rl-ink-2)) 9%, transparent)',
  },
  '.cm-line.rl-qa-held::before': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: '-10px',
    width: '10px',
    backgroundColor: 'color-mix(in srgb, var(--rl-color, var(--rl-ink-2)) 9%, transparent)',
  },
  '.cm-line.rl-qa-held::after': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: '-18px',
    borderLeft: '2px dashed var(--rl-color, var(--rl-ink-2))',
  },
});
