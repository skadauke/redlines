// A selection across blocks is drawn as whole blocks (#1368). The selection is the browser's own,
// which boxes every piece of a block it covers: a bullet, a checkbox, each word of inline code, the
// quote's marker, each line of code, and a picture two or three times over. A block that the
// selection covers whole is drawn instead as one band across the text column, under its text, as a
// table's selected cells already are, and the browser's tint is taken off its parts; a picture in it
// gets one tint and no outline or handles. Blocks that touch or overlap (the items of a list, a
// struck block in its list) are one band. A block the selection covers only in part keeps the
// browser's tint on its text. The bands fill the space between the blocks, so that a selection
// across them reads as one region (#1572): two bands that follow each other are one, and a band goes
// on to the table whose cells are drawn selected, or to the text of the block the selection starts
// or ends in, beside it. In an editor that has lost the focus the bands are the quiet gray the
// selected cells of a table are (#1470).

import {
  type EditorSelection,
  type EditorState,
  type Extension,
  type Range,
  StateField,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  layer,
  type LayerMarker,
  RectangleMarker,
  type ViewUpdate,
} from '@codemirror/view';
import { blockAt } from './blocks/structure.ts';
import { INACTIVE_SELECTION } from './preview/theme.ts';
import { viewModeField } from './tracked/field.ts';
import { pushAll } from './many.ts';

/** A run of lines the selection covers whole: one block, or blocks that touch or overlap. */
interface Whole {
  from: number;
  to: number;
}

/** The last answer, by text: a selection, a view, and the runs (asked on every measure). */
const answers = new WeakMap<Text, { selection: EditorSelection; mode: unknown; runs: Whole[] }>();

/**
 * The runs of lines of the blocks the main selection covers whole, when it reaches across more than
 * one block; none for a selection inside one block, or of one block alone (a picture a click
 * selected, a triple-click), which the text's tint draws. Tables are left out: their cells are drawn
 * selected (`table/reach.ts`). Blocks whose lines touch or overlap are one run, so that no band lies
 * in another.
 */
export function wholeBlocks(state: EditorState): Whole[] {
  const mode = state.field(viewModeField, false);
  const known = answers.get(state.doc);
  if (known && known.selection.eq(state.selection) && known.mode === mode) return known.runs;
  const runs = findWhole(state, mode);
  answers.set(state.doc, { selection: state.selection, mode, runs });
  return runs;
}

function findWhole(state: EditorState, mode: unknown): Whole[] {
  const { from, to, empty } = state.selection.main;
  if (empty || state.selection.ranges.length > 1 || mode === 'raw') return [];
  const { doc } = state;
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(to).number;
  if (first === last) return [];
  const found: Whole[] = [];
  let touched = 0;
  let after = -1;
  for (let n = first; n <= last; n++) {
    const line = doc.line(n);
    if (line.from <= after) continue;
    const block = blockAt(state, line.from);
    if (!block) continue;
    after = block.lines.to;
    if (block.text.to < from || block.text.from > to) continue;
    touched++;
    if (block.kind === 'table') continue;
    if (from <= block.text.from && to >= block.text.to && block.text.to > block.text.from) {
      found.push({ from: block.lines.from, to: block.lines.to });
    }
  }
  if (touched < 2) return [];
  // One run for blocks whose lines overlap or follow on the next line.
  found.sort((a, b) => a.from - b.from);
  const runs: Whole[] = [];
  for (const block of found) {
    const run = runs.at(-1);
    if (run && block.from <= run.to + 1) run.to = Math.max(run.to, block.to);
    else runs.push({ ...block });
  }
  return runs;
}

/** Lines of blocks the selection covers whole: the browser's tint is taken off them. */
function lineDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const mark = Decoration.line({ class: 'rl-sel-whole' });
  for (const run of wholeBlocks(state)) {
    for (let pos = run.from; pos <= run.to;) {
      const line = state.doc.lineAt(pos);
      ranges.push(mark.range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges);
}

const wholeLines = StateField.define<DecorationSet>({
  create: lineDecorations,
  update(value, tr) {
    return tr.selection || tr.docChanged ? lineDecorations(tr.state) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The visible lines of `from`–`to`, as drawn: their elements, in order. */
function drawnLines(view: EditorView, from: number, to: number): HTMLElement[] {
  const lines: HTMLElement[] = [];
  const { viewport } = view;
  const start = Math.max(from, viewport.from);
  const end = Math.min(to, viewport.to);
  if (start > end) return lines;
  for (let pos = start; pos <= end;) {
    const line = view.state.doc.lineAt(pos);
    let node: Node | null;
    try {
      node = view.domAtPos(line.from).node;
    } catch {
      node = null;
    }
    const el = (node instanceof HTMLElement ? node : node?.parentElement)?.closest('.cm-line');
    if (el instanceof HTMLElement && !lines.includes(el)) lines.push(el);
    pos = line.to + 1;
  }
  return lines;
}

/**
 * The struck blocks drawn just after the last of `lines` (and, for the first run, just before the
 * first), past hidden lines only, that lie inside the selection: each is in one band, the one
 * above it.
 */
function struckBeside(
  view: EditorView,
  lines: readonly HTMLElement[],
  first: boolean,
): HTMLElement[] {
  const found: HTMLElement[] = [];
  const { from, to } = view.state.selection.main;
  const inside = (el: HTMLElement) => {
    try {
      const at = view.posAtDOM(el);
      return at >= from && at <= to;
    } catch {
      return false;
    }
  };
  const walk = (start: Element | null | undefined, step: (el: Element) => Element | null) => {
    for (let el = start; el && !el.classList.contains('cm-line'); el = step(el)) {
      if (el instanceof HTMLElement && el.classList.contains('rl-struck-blocks') && inside(el)) {
        found.push(el);
      }
    }
  };
  if (first) walk(lines[0]?.previousElementSibling, (el) => el.previousElementSibling);
  walk(lines.at(-1)?.nextElementSibling, (el) => el.nextElementSibling);
  return found;
}

/**
 * The blocks drawn as widgets in place of their lines (a display formula) that lie in the run
 * `from`–`to` and are marked whole (`rl-sel-whole`): they have no line to name them.
 */
function wholeWidgets(view: EditorView, from: number, to: number): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const el of view.contentDOM.children) {
    if (!(el instanceof HTMLElement) || el.classList.contains('cm-line')) continue;
    if (!el.classList.contains('rl-sel-whole')) continue;
    try {
      const at = view.posAtDOM(el);
      if (at >= from && at <= to) found.push(el);
    } catch {
      // Not in the document.
    }
  }
  return found;
}

/** A stretch of the page, from `top` to `bottom`: a band, or what is tinted beside one. */
export interface Piece {
  top: number;
  bottom: number;
  /** A band, which goes on to the pieces beside it; the others are tinted on their own. */
  band: boolean;
}

/** The text of a line, without the room it keeps around it. */
function textOf(line: HTMLElement): Piece | null {
  const rect = line.getBoundingClientRect();
  if (rect.height === 0) return null;
  const style = getComputedStyle(line);
  return {
    top: rect.top + (parseFloat(style.paddingTop) || 0),
    bottom: rect.bottom - (parseFloat(style.paddingBottom) || 0),
    band: false,
  };
}

/**
 * The line drawn next to `el` in the direction asked, past the room between blocks, and past a table
 * or a struck block, which are the selection's own and have no text to join. Null where another
 * widget stands first.
 */
function lineBeside(
  el: HTMLElement | undefined,
  step: 'previousElementSibling' | 'nextElementSibling',
): HTMLElement | null {
  for (let next = el?.[step]; next; next = next[step]) {
    if (!(next instanceof HTMLElement) || next.getBoundingClientRect().height === 0) continue;
    if (next.classList.contains('rl-tbl-scroll') || next.classList.contains('rl-struck-blocks')) {
      continue;
    }
    return next.classList.contains('cm-line') ? next : null;
  }
  return null;
}

/** The line of the document that a drawn line shows, or null for one that shows none. */
function docLine(view: EditorView, el: HTMLElement): { from: number; to: number } | null {
  try {
    return view.state.doc.lineAt(view.posAtDOM(el));
  } catch {
    return null;
  }
}

/** The tables the selection reaches: their cells are drawn selected, and are no band's. */
function tablesReached(view: EditorView): Piece[] {
  const { from, to } = view.state.selection.main;
  const found: Piece[] = [];
  for (const el of view.contentDOM.children) {
    if (!(el instanceof HTMLElement) || !el.classList.contains('rl-tbl-scroll')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height === 0) continue;
    try {
      const block = blockAt(view.state, view.posAtDOM(el));
      if (block?.kind !== 'table' || block.lines.from > to || block.lines.to < from) continue;
    } catch {
      continue;
    }
    found.push({ top: rect.top, bottom: rect.bottom, band: false });
  }
  return found;
}

/**
 * The bands with the space between the blocks filled (#1572): two bands that follow each other are
 * one, a band goes on to the piece tinted beside it, a table or the text of the block the selection
 * starts or ends in, and the space between two such pieces (the text of the first block and a table
 * below it, two tables) is a band of its own. No band goes past the first block the selection
 * covers or the last.
 */
export function filled(pieces: Piece[]): Piece[] {
  const sorted = [...pieces].sort((a, b) => a.top - b.top);
  const out: Piece[] = [];
  for (const piece of sorted) {
    const before = out.at(-1);
    if (before?.band && piece.band) {
      before.bottom = Math.max(before.bottom, piece.bottom);
      continue;
    }
    if (before?.band) before.bottom = Math.max(before.bottom, piece.top);
    else if (before && piece.band) piece.top = Math.min(piece.top, before.bottom);
    else if (before && piece.top > before.bottom) {
      out.push({ top: before.bottom, bottom: piece.top, band: true });
    }
    out.push(piece);
  }
  return out.filter((piece) => piece.band);
}

/**
 * CodeMirror's own measure, now: it draws the layers too. It is not in its public API (the editor's
 * motion keys call it as well), so where it is gone the bands are drawn a frame later.
 */
const measureNow = (view: EditorView) =>
  (view as unknown as { measure?(flush?: boolean): void }).measure?.();

/**
 * Whether the bands must be drawn again for an update. A selection that changes while one is made
 * has them drawn in this frame, not the next (#1573): a selection set from inside a frame (the edge
 * scroll of a drag does) leaves the editor's measure to the next one, and the block that just became
 * whole loses its tint, and a picture gets the overlay, a frame before its band is drawn under them.
 */
function redraw(update: ViewUpdate): boolean {
  if (
    update.selectionSet &&
    !update.docChanged &&
    (!update.state.selection.main.empty || !update.startState.selection.main.empty)
  ) {
    const { view } = update;
    queueMicrotask(() => measureNow(view));
  }
  return (
    update.selectionSet || update.docChanged || update.viewportChanged || update.geometryChanged
  );
}

/** A band across the text column for each run of whole blocks, under its text. */
const bands = layer({
  above: false,
  class: 'rl-sel-bands',
  update: redraw,
  markers(view): readonly LayerMarker[] {
    const runs = wholeBlocks(view.state);
    if (runs.length === 0) return [];
    const scroller = view.scrollDOM.getBoundingClientRect();
    const base = {
      left: scroller.left - view.scrollDOM.scrollLeft,
      top: scroller.top - view.scrollDOM.scrollTop,
    };
    const content = view.contentDOM;
    const box = content.getBoundingClientRect();
    const style = getComputedStyle(content);
    const left = box.left + (parseFloat(style.paddingLeft) || 0);
    const right = box.right - (parseFloat(style.paddingRight) || 0);
    const pieces: Piece[] = [];
    // What stands first in the first band and last in the last: a line, or a widget with none.
    let first: HTMLElement | undefined;
    let last: HTMLElement | undefined;
    for (const run of runs) {
      let top = Infinity;
      let bottom = -Infinity;
      const lines = drawnLines(view, run.from, run.to);
      for (const line of lines) {
        const rect = line.getBoundingClientRect();
        if (rect.height === 0) continue;
        // A picture on a line of its own: the band holds the picture, and none of the room the
        // line keeps above it.
        const own = line.querySelector(':scope > .rl-image-own .rl-image-frame');
        if (own) {
          const picture = own.getBoundingClientRect();
          top = Math.min(top, picture.top);
          bottom = Math.max(bottom, picture.bottom);
          continue;
        }
        const lineStyle = getComputedStyle(line);
        top = Math.min(top, rect.top + (parseFloat(lineStyle.paddingTop) || 0));
        bottom = Math.max(bottom, rect.bottom - (parseFloat(lineStyle.paddingBottom) || 0));
      }
      // A block drawn as a widget in the run (a display formula) has no line: its own box is in
      // the band.
      const widgets = wholeWidgets(view, run.from, run.to);
      for (const widget of widgets) {
        const rect = widget.getBoundingClientRect();
        if (rect.height === 0) continue;
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
      // A struck block beside the run, inside the selection (a deleted paragraph after it), is drawn
      // in its band: it is a widget between lines, which no run's lines hold.
      for (const struck of struckBeside(view, lines, run === runs[0])) {
        const rect = struck.getBoundingClientRect();
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
      if (!(bottom > top)) continue;
      pieces.push({ top, bottom, band: true });
      const inOrder = [...lines, ...widgets].sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      );
      first ??= inOrder[0];
      last = inOrder.at(-1) ?? last;
    }
    // What is tinted beside the bands on its own: the tables the selection reaches, and the text of
    // the blocks it starts and ends in, when they come right before and after the first and the
    // last band.
    pushAll(pieces, tablesReached(view));
    const { from, to } = view.state.selection.main;
    const above = lineBeside(first, 'previousElementSibling');
    const upper = above && docLine(view, above);
    if (above && upper && from < upper.to) {
      const text = textOf(above);
      if (text) pieces.push(text);
    }
    const below = lineBeside(last, 'nextElementSibling');
    const lower = below && docLine(view, below);
    if (below && lower && to > lower.from) {
      const text = textOf(below);
      if (text) pieces.push(text);
    }
    return filled(pieces).map(
      (band) =>
        new RectangleMarker(
          'rl-sel-band',
          left - base.left,
          band.top - base.top,
          right - left,
          band.bottom - band.top,
        ),
    );
  },
});

/** An editor that has lost the focus: another field, another window, the window inactive. */
const UNFOCUSED = '&:not(.cm-focused):not(:focus-within)';

const theme = EditorView.baseTheme({
  // The band: the system's selection color, as the table's selected cells; in an editor that has
  // lost the focus, their quiet gray.
  '.rl-sel-bands': { pointerEvents: 'none' },
  '.rl-sel-band': { position: 'absolute', backgroundColor: 'Highlight' },
  [`${UNFOCUSED} .rl-sel-band`]: { backgroundColor: INACTIVE_SELECTION },
  // Its parts get no tint of their own, and nothing in it draws a box of its own over the band.
  // A struck block between two lines of a run (a deleted item in its list) is in the band too.
  '.rl-sel-whole::selection, .rl-sel-whole *::selection, .rl-sel-whole + .rl-struck-blocks *::selection, .rl-struck-blocks:has(+ .rl-sel-whole) *::selection':
    {
      backgroundColor: 'transparent',
    },
  '&.cm-editor .cm-line.rl-sel-whole, &.cm-editor .rl-sel-whole .rl-code': {
    backgroundColor: 'transparent',
  },
  // A picture in it: one tint over it, no outline and no handles.
  '.rl-sel-whole img': { outline: 'none', userSelect: 'none', WebkitUserSelect: 'none' },
  '.rl-sel-whole .rl-image-handle': { display: 'none' },
  '.rl-sel-whole .rl-image-frame::after': {
    content: '""',
    position: 'absolute',
    inset: '0',
    backgroundColor: 'Highlight',
    opacity: '0.45',
    pointerEvents: 'none',
  },
  [`${UNFOCUSED} .rl-sel-whole .rl-image-frame::after`]: {
    backgroundColor: INACTIVE_SELECTION,
    opacity: '0.6',
  },
});

/** Whole blocks in a selection drawn as bands (#1368). */
export function blockSelection(): Extension {
  return [wholeLines, bands, theme];
}
