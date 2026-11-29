// A selection across blocks is drawn as whole blocks (#1368). The selection is the browser's own,
// which boxes every piece of a block it covers: a bullet, a checkbox, each word of inline code, the
// quote's marker, each line of code, and a picture two or three times over. A block that the
// selection covers whole is drawn instead as one band across the text column, under its text, as a
// table's selected cells already are, and the browser's tint is taken off its parts; a picture in it
// gets one tint and no outline or handles. A block the selection covers only in part keeps the
// browser's tint on its text. In a window without the focus, the bands are the inactive gray, as the
// browser's own selection is; while the keyboard is elsewhere in the window, there are none, as
// there is no selection of the browser's.

import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  layer,
  type LayerMarker,
  RectangleMarker,
  ViewPlugin,
} from '@codemirror/view';
import { blockAt } from './blocks/structure.ts';
import { viewModeField } from './tracked/field.ts';

/** The blocks a selection covers whole, as the ranges of their lines and of their text. */
interface Whole {
  lines: { from: number; to: number };
  text: { from: number; to: number };
}

/**
 * The blocks the main selection covers whole, when it reaches across more than one block; none for
 * a selection inside one block, or of one block alone (a picture a click selected, a triple-click),
 * which the text's tint draws. Tables are left out: their cells are drawn selected (`table/reach.ts`).
 */
export function wholeBlocks(state: EditorState): Whole[] {
  const { from, to, empty } = state.selection.main;
  if (empty || state.selection.ranges.length > 1) return [];
  if (state.field(viewModeField, false) === 'raw') return [];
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
      found.push({ lines: block.lines, text: block.text });
    }
  }
  return touched > 1 ? found : [];
}

/** Lines of blocks the selection covers whole: the browser's tint is taken off them. */
function lineDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const mark = Decoration.line({ class: 'rl-sel-whole' });
  for (const block of wholeBlocks(state)) {
    for (let pos = block.lines.from; pos <= block.lines.to;) {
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

/** The window has the focus, or not: what the browser draws its selection gray for. */
const windowActive = StateEffect.define<boolean>();

const windowActiveField = StateField.define<boolean>({
  create: () => typeof document === 'undefined' || document.hasFocus(),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(windowActive)) value = effect.value;
    return value;
  },
  provide: (field) =>
    EditorView.editorAttributes.from(field, (active): Record<string, string> =>
      active ? {} : { class: 'rl-window-inactive' },
    ),
});

const windowWatch = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly onChange = () => {
      const active = this.view.dom.ownerDocument.hasFocus();
      if (active === this.view.state.field(windowActiveField)) return;
      this.view.dispatch({ effects: windowActive.of(active) });
    };

    constructor(view: EditorView) {
      this.view = view;
      const win = view.dom.ownerDocument.defaultView;
      win?.addEventListener('focus', this.onChange);
      win?.addEventListener('blur', this.onChange);
    }

    destroy() {
      const win = this.view.dom.ownerDocument.defaultView;
      win?.removeEventListener('focus', this.onChange);
      win?.removeEventListener('blur', this.onChange);
    }
  },
);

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

/** A band across the text column for each block the selection covers whole, under its text. */
const bands = layer({
  above: false,
  class: 'rl-sel-bands',
  update: (update) =>
    update.selectionSet ||
    update.docChanged ||
    update.viewportChanged ||
    update.geometryChanged ||
    update.focusChanged,
  markers(view): readonly LayerMarker[] {
    const blocks = wholeBlocks(view.state);
    if (blocks.length === 0) return [];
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
    const markers: LayerMarker[] = [];
    for (const block of blocks) {
      let top = Infinity;
      let bottom = -Infinity;
      for (const line of drawnLines(view, block.lines.from, block.lines.to)) {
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
      if (!(bottom > top)) continue;
      markers.push(
        new RectangleMarker(
          'rl-sel-band',
          left - base.left,
          top - base.top,
          right - left,
          bottom - top,
        ),
      );
    }
    return markers;
  },
});

/** The selection's gray in a window without the focus, as the browser draws its own. */
const INACTIVE = 'color-mix(in srgb, GrayText 28%, transparent)';

const theme = EditorView.baseTheme({
  // The band: the system's selection color, as the table's selected cells, while the keyboard is
  // in the text; gray in a window without the focus; none while the keyboard is elsewhere in it.
  '.rl-sel-bands': { pointerEvents: 'none' },
  '.rl-sel-band': { position: 'absolute', backgroundColor: 'Highlight', display: 'none' },
  '&.cm-focused .rl-sel-band, &.rl-window-inactive .rl-sel-band': { display: 'block' },
  '&.rl-window-inactive .rl-sel-band': { backgroundColor: INACTIVE },
  // A table's selected cells, the same.
  '&.rl-window-inactive .rl-tc:has(.rl-sel)': {
    backgroundImage: `linear-gradient(${INACTIVE}, ${INACTIVE})`,
    color: 'inherit',
  },
  '&.rl-window-inactive .rl-tc:not(:first-child):has(.rl-sel)::before': {
    backgroundColor: INACTIVE,
  },
  // Its parts get no tint of their own, and nothing in it draws a box of its own over the band.
  '.cm-line.rl-sel-whole::selection, .cm-line.rl-sel-whole *::selection': {
    backgroundColor: 'transparent',
  },
  '&.cm-focused .cm-line.rl-sel-whole, &.rl-window-inactive .cm-line.rl-sel-whole': {
    backgroundColor: 'transparent',
  },
  '&.cm-focused .rl-sel-whole .rl-code, &.rl-window-inactive .rl-sel-whole .rl-code': {
    backgroundColor: 'transparent',
  },
  // A picture in it: one tint over it, no outline and no handles.
  '.rl-sel-whole img': { outline: 'none', userSelect: 'none', WebkitUserSelect: 'none' },
  '.rl-sel-whole .rl-image-handle': { display: 'none' },
  '&.cm-focused .rl-sel-whole .rl-image-frame::after, &.rl-window-inactive .rl-sel-whole .rl-image-frame::after':
    {
      content: '""',
      position: 'absolute',
      inset: '0',
      backgroundColor: 'Highlight',
      opacity: '0.45',
      pointerEvents: 'none',
    },
  '&.rl-window-inactive .rl-sel-whole .rl-image-frame::after': {
    backgroundColor: 'GrayText',
    opacity: '0.28',
  },
});

/** Whole blocks in a selection drawn as bands (#1368). */
export function blockSelection(): Extension {
  return [wholeLines, windowActiveField, windowWatch, bands, theme];
}
