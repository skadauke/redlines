// Quarto's columns (#1357): a `.columns` div that holds `.column` divs is drawn as Quarto renders
// it, the columns side by side at their widths (`width="40%"`), or sharing what is left evenly where
// none is given, each drawn as the rest of the document is (paragraphs, lists, pictures, math,
// tracked changes and comments) in a reading view of its own (reading.ts). Where the window is too
// narrow for them, they stack, all at once. A press in a column is the document's: a click puts the
// caret there, a double-click selects the word and a triple-click the line, a drag selects, and
// Shift extends, each where the reading view says the pointer is; the div opens to its source (its
// fences as chips, the columns one under the other, quarto-div.ts) when the button comes up, and is
// drawn again when the caret leaves. The arrow keys step into it from above and below. Drawing never
// changes the file.
//
// A columns div is left open, as source, where a change or a comment reaches one of its fences
// (a whole div inserted, deleted or moved, or a mark that runs from one column into the next): the
// fences then show where the change is.

import {
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  WidgetType,
} from '@codemirror/view';
import { noticeFacet } from '../image-size.ts';
import { switchLookAt } from '../tracked/bar-switch.ts';
import { markupViewFacet, parsedField, viewModeField } from '../tracked/field.ts';
import { dialectFacet } from '../dialect.ts';
import { divsOf, type Div } from './divs.ts';
import { citationsStamp } from './quarto-cites.ts';
import { targetsOf } from './quarto-refs.ts';
import { mountReading, outerDoc, readingImages, rootState } from './reading.ts';

/** A column: where its body is in the document, its text, and its share of the width. */
interface Column {
  from: number;
  text: string;
  share: number;
}

/** A `.columns` div that is drawn: its lines, from its opening fence to its closing one. */
export interface DrawnColumns {
  div: Div;
  from: number;
  to: number;
  columns: Column[];
}

/** A column's width as a share of the whole, from `width="40%"`; null where none is given. */
function widthOf(div: Div): number | null {
  const width = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(div.attributes['width'] ?? '');
  const value = width?.[1] ? Number(width[1]) : NaN;
  return value > 0 ? value : null;
}

/** The lines `[from, to]` that a fence takes, as offsets. */
function fenceRange(doc: Text, line: number): [number, number] {
  const { from, to } = doc.line(line);
  return [from, to];
}

/**
 * The columns of `div` if it is a `.columns` div that can be drawn: closed, at the top level, holding
 * nothing but `.column` divs and blank lines, with no change or comment reaching a fence. Null
 * otherwise.
 */
export function columnsOfDiv(
  state: EditorState,
  div: Div,
  divs: readonly Div[],
): DrawnColumns | null {
  if (!div.classes.includes('columns') || div.close === 0 || div.depth !== 0) return null;
  const { doc } = state;
  const children = divs.filter(
    (child) => child.depth === 1 && child.open > div.open && child.open < div.close,
  );
  if (children.length === 0) return null;
  if (children.some((child) => child.close === 0 || !child.classes.includes('column'))) return null;
  // Nothing between the columns but blank lines.
  let line = div.open + 1;
  for (const child of children) {
    for (; line < child.open; line++) if (doc.line(line).text.trim() !== '') return null;
    line = child.close + 1;
  }
  for (; line < div.close; line++) if (doc.line(line).text.trim() !== '') return null;
  // No mark reaches a fence.
  const fences = [
    div.open,
    div.close,
    ...children.flatMap((child) => [child.open, child.close]),
  ].map((n) => fenceRange(doc, n));
  const parsed = state.field(parsedField, false);
  for (const mark of parsed?.marks ?? []) {
    for (const segment of mark.segments) {
      const from = segment.open.from;
      const to = segment.close?.to ?? segment.content.to;
      if (fences.some(([a, b]) => from <= b && to >= a)) return null;
    }
  }
  const widths = children.map(widthOf);
  const given = widths.reduce<number>((sum, width) => sum + (width ?? 0), 0);
  const unsized = widths.filter((width) => width === null).length;
  const rest = unsized > 0 ? Math.max(100 - given, 0) / unsized : 0;
  const columns = children.map((child, i) => {
    const from = doc.line(child.open).to + 1;
    const to = child.close > child.open + 1 ? doc.line(child.close - 1).to : from;
    // A column whose width is left to share, when the others take it all, still has some.
    const share = widths[i] ?? (rest > 0 ? rest : 100 / children.length);
    return { from, text: doc.sliceString(from, Math.max(from, to)), share };
  });
  return { div, from: doc.line(div.open).from, to: doc.line(div.close).to, columns };
}

/**
 * Whether a selection is in the lines `from` to `to` (1-based) of a columns div, which opens it to
 * its source: a caret there, or a selection with an end there. One that spans the whole div (Select
 * All) leaves it drawn.
 */
export function caretIn(state: EditorState, from: number, to: number): boolean {
  const start = state.doc.line(from).from;
  const end = state.doc.line(to).to;
  return state.selection.ranges.some(
    (range) => range.from <= end && range.to >= start && !(range.from < start && range.to > end),
  );
}

// ---- Held while a button is down ------------------------------------------------------------

/**
 * The columns divs, by where they start, that stay drawn while a mouse button is down: those drawn
 * when it went down. A press opens nothing until the button comes up, so that nothing moves under
 * the pointer while it selects.
 */
const setHeld = StateEffect.define<readonly number[]>();

export const heldField = StateField.define<readonly number[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setHeld)) return effect.value;
    return tr.docChanged ? value.map((from) => tr.changes.mapPos(from)) : value;
  },
});

/** Whether the columns div starting at `from` is held drawn. */
export function heldAt(state: EditorState, from: number): boolean {
  return state.field(heldField, false)?.includes(from) ?? false;
}

/** The drawn columns divs of `decorations`, with their widgets. */
function drawnIn(
  decorations: DecorationSet,
): { from: number; to: number; widget: ColumnsWidget }[] {
  const found: { from: number; to: number; widget: ColumnsWidget }[] = [];
  decorations.between(0, Number.MAX_SAFE_INTEGER, (from, to, value) => {
    const widget = (value.spec as { widget?: unknown }).widget;
    if (widget instanceof ColumnsWidget) found.push({ from, to, widget });
  });
  return found;
}

/** The drawings of columns in the view's document, as the editor draws them now. */
function drawingsOf(view: EditorView): { from: number; to: number; box: HTMLElement }[] {
  const found: { from: number; to: number; box: HTMLElement }[] = [];
  for (const box of view.contentDOM.querySelectorAll<HTMLElement>('.rl-columns')) {
    if (!drawings.has(box)) continue;
    let from: number;
    try {
      from = view.posAtDOM(box);
    } catch {
      continue;
    }
    const drawn = drawnColumnsAt(view.state, from);
    if (drawn) found.push({ from: drawn.from, to: drawn.to, box });
  }
  return found;
}

// ---- What a drawing holds -------------------------------------------------------------------

/** A drawing's reading views, and where each column's text starts and how long it is. */
interface Drawing {
  views: EditorView[];
  offsets: readonly number[];
  texts: readonly string[];
}

const drawings = new WeakMap<HTMLElement, Drawing>();

/** The presses a drawing handed on to the editor, which are the presses it took. */
const handed = new WeakSet<Event>();

/** The column of a drawing under a point, or the nearest to it. */
function columnAt(box: HTMLElement, x: number, y: number): number {
  const columns = [...box.querySelectorAll<HTMLElement>(':scope > .rl-columns-row > .rl-column')];
  let best = 0;
  let distance = Infinity;
  columns.forEach((column, i) => {
    const rect = column.getBoundingClientRect();
    const dx = Math.max(rect.left - x, 0, x - rect.right);
    const dy = Math.max(rect.top - y, 0, y - rect.bottom);
    const d = Math.hypot(dx, dy);
    if (d < distance) {
      distance = d;
      best = i;
    }
  });
  return best;
}

/** The place in the document at a point over a drawing of columns, as its reading view reads it. */
function posInDrawing(view: EditorView, box: HTMLElement, x: number, y: number): number | null {
  const drawing = drawings.get(box);
  if (!drawing) return null;
  let from: number;
  try {
    from = view.posAtDOM(box);
  } catch {
    return null;
  }
  const index = columnAt(box, x, y);
  const reading = drawing.views[index];
  const offset = drawing.offsets[index];
  const length = drawing.texts[index]?.length ?? 0;
  if (!reading || offset === undefined) return null;
  const inside = reading.posAtCoords({ x, y }, false);
  return from + offset + Math.min(Math.max(inside, 0), length);
}

/**
 * The place in the document at a point, where a drawing of columns is under it: the place its
 * reading view reads there. Null elsewhere, where the editor's own reading holds.
 */
export function columnsPosAt(view: EditorView, x: number, y: number): number | null {
  for (const box of view.contentDOM.querySelectorAll<HTMLElement>('.rl-columns')) {
    const rect = box.getBoundingClientRect();
    if (y < rect.top || y > rect.bottom || x < rect.left || x > rect.right) continue;
    return posInDrawing(view, box, x, y);
  }
  return null;
}

/** The place at a point: in a drawing of columns as it reads it, elsewhere as the editor does. */
function posAt(view: EditorView, x: number, y: number): number {
  return columnsPosAt(view, x, y) ?? view.posAtCoords({ x, y }, false);
}

/** Whether a point is on a change bar of a reading view in a drawing. */
function onBar(box: HTMLElement, x: number, y: number): boolean {
  for (const bar of box.querySelectorAll<HTMLElement>('.rl-bar-seg')) {
    const rect = bar.getBoundingClientRect();
    if (y >= rect.top && y <= rect.bottom && x >= rect.left - 5 && x <= rect.right + 5) return true;
  }
  return false;
}

// ---- The widget -----------------------------------------------------------------------------

export class ColumnsWidget extends WidgetType {
  readonly texts: readonly string[];
  readonly shares: readonly number[];
  /** Where each column's text starts, from the start of the div. */
  readonly offsets: readonly number[];
  /**
   * What else the drawing follows: the view, the look and the dialect; the ledger's entries of the
   * marks in the columns, and the people; and the outer targets and bibliography the columns read.
   * The rest of the ledger, which changes with every tracked key elsewhere, isn't drawn here.
   */
  readonly key: string;

  constructor(drawn: DrawnColumns, key: string) {
    super();
    const { columns } = drawn;
    this.texts = columns.map((column) => column.text);
    this.shares = columns.map((column) => column.share);
    this.offsets = columns.map((column) => column.from - drawn.from);
    this.key = key;
  }

  override eq(other: ColumnsWidget): boolean {
    return (
      other.key === this.key &&
      other.texts.length === this.texts.length &&
      other.texts.every(
        (text, i) =>
          text === this.texts[i] &&
          other.shares[i] === this.shares[i] &&
          other.offsets[i] === this.offsets[i],
      )
    );
  }

  override get estimatedHeight(): number {
    return Math.max(...this.texts.map((text) => text.split('\n').length)) * 28;
  }

  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div');
    box.className = 'rl-columns';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `${this.texts.length} columns`);
    const row = document.createElement('div');
    row.className = 'rl-columns-row';
    box.append(row);
    const ledger = view.state.field(parsedField, false)?.ledgerRange;
    const suffix = ledger ? `\n\n${view.state.sliceDoc(ledger.from, ledger.to)}` : '';
    const root = () => rootState(view.state);
    const views = this.texts.map((text, i) => {
      const column = document.createElement('div');
      column.className = 'rl-column';
      column.style.flexGrow = String(this.shares[i] ?? 1);
      row.append(column);
      return mountReading(view.state, text + suffix, column, root);
    });
    drawings.set(box, { views, offsets: this.offsets, texts: this.texts });
    // A press is the document's: it is taken before the reading views see it, and given to the
    // editor as a press on the drawing, which `columnPresses` reads.
    box.addEventListener(
      'mousedown',
      (event) => {
        if (handed.has(event)) return;
        event.preventDefault();
        event.stopPropagation();
        const press = new MouseEvent('mousedown', event);
        handed.add(press);
        box.dispatchEvent(press);
      },
      true,
    );
    // A picture dropped on a column is put nowhere: the column is a drawing, and says so.
    box.addEventListener('dragover', (event) => event.preventDefault());
    box.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      view.state.facet(noticeFacet)?.(
        'Columns are drawn here: click in the column to open it, then drop the picture there.',
      );
    });
    // Too narrow for each to keep a readable width, they stack, all at once.
    const stack = () =>
      box.classList.toggle('rl-columns-stacked', box.clientWidth < 200 * this.texts.length);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(stack).observe(box);
    return box;
  }

  /**
   * Where a place in a column is on the screen, as its reading view draws it: the margin's cards
   * and the editor's own measures find text in the columns where it is.
   */
  override coordsAt(dom: HTMLElement, pos: number, side: number) {
    const drawing = drawings.get(dom);
    if (!drawing) return null;
    for (let i = this.offsets.length - 1; i >= 0; i--) {
      const offset = this.offsets[i] ?? 0;
      const text = this.texts[i] ?? '';
      if (pos < offset) continue;
      if (pos > offset + text.length) return null;
      return drawing.views[i]?.coordsAtPos(pos - offset, side < 0 ? -1 : 1) ?? null;
    }
    return null;
  }

  override destroy(dom: HTMLElement): void {
    for (const reading of drawings.get(dom)?.views ?? []) reading.destroy();
    drawings.delete(dom);
  }

  // The editor takes the presses given to the drawing itself (above); the reading views' own
  // events never reach it.
  override ignoreEvent(event: Event): boolean {
    return !(
      event.type === 'mousedown' &&
      event.target instanceof HTMLElement &&
      event.target.classList.contains('rl-columns')
    );
  }
}

/** The labels that a column's text names: its references, and the labels of its own targets. */
const LABELS = /[@#]((?:fig|tbl|eq|lst|sec)-[\w][\w:.-]*)/g;

/**
 * The drawing of a columns div: its widget, keyed on what it draws besides its text (`key`). The
 * ledger's entries are those of the marks in the div, so that a tracked key elsewhere draws nothing
 * again.
 */
export function columnsWidget(state: EditorState, drawn: DrawnColumns): ColumnsWidget {
  const parsed = state.field(parsedField, false);
  const marks = (parsed?.marks ?? []).filter((mark) =>
    mark.segments.some(
      (segment) => segment.open.from >= drawn.from && segment.open.from <= drawn.to,
    ),
  );
  const ids = new Set(marks.map((mark) => mark.id));
  const comments = (parsed?.ledger.comments ?? []).filter((thread) =>
    ids.has((thread as { id?: string }).id ?? ''),
  );
  const text = drawn.columns.map((column) => column.text).join('\n');
  let outer = '';
  if (/[@#](?:fig|tbl|eq|lst|sec)-/.test(text)) {
    const targets = targetsOf(outerDoc(state));
    outer = [...text.matchAll(LABELS)]
      .map(([, written]) => {
        // (A label ends before the punctuation after it, as quarto-refs.ts reads it.)
        const label = (written ?? '').replace(/[:.-]+$/, '');
        return `${label}=${targets.get(label)?.text ?? ''}`;
      })
      .join(' ');
  }
  const key = JSON.stringify([
    state.field(viewModeField, false),
    state.facet(markupViewFacet),
    state.facet(dialectFacet),
    marks.map((mark) => [mark.id, mark.kind, mark.entry]),
    comments,
    parsed?.ledger.people ?? null,
    outer,
    citationsStamp(state, text),
  ]);
  return new ColumnsWidget(drawn, key);
}

/** The columns div drawn from the line at `pos`, read from the state as it is now. */
function drawnColumnsAt(state: EditorState, pos: number): DrawnColumns | null {
  const line = state.doc.lineAt(pos).number;
  const divs = divsOf(state.doc);
  const div = divs.find((found) => found.open === line);
  return div ? columnsOfDiv(state, div, divs) : null;
}

// ---- Presses --------------------------------------------------------------------------------

/**
 * A press on a drawing of columns, as the mouse selection of the document: the place under the
 * pointer as the column's reading view reads it, the word for a double-click and the line for a
 * triple-click, Shift extending the selection, and a drag selecting to wherever the pointer goes.
 */
const columnPresses = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.button !== 0 || !(event.target instanceof HTMLElement)) return null;
  const box = event.target;
  if (!box.classList.contains('rl-columns') || !view.contentDOM.contains(box)) return null;
  const start = posInDrawing(view, box, event.clientX, event.clientY);
  if (start === null) return null;
  const detail = event.detail;
  const unit = (state: EditorState, pos: number) => {
    if (detail === 2) {
      const word = state.wordAt(pos);
      if (word) return { from: word.from, to: word.to };
    }
    if (detail >= 3) {
      const line = state.doc.lineAt(pos);
      return { from: line.from, to: line.to };
    }
    return { from: pos, to: pos };
  };
  let first = unit(view.state, start);
  return {
    get(current, extend) {
      const pos = posAt(view, current.clientX, current.clientY);
      if (extend) return EditorSelection.single(view.state.selection.main.anchor, pos);
      const here = unit(view.state, pos);
      return pos >= first.from
        ? EditorSelection.single(first.from, Math.max(here.to, first.to))
        : EditorSelection.single(first.to, Math.min(here.from, first.from));
    },
    update(update) {
      if (update.docChanged) {
        first = {
          from: update.changes.mapPos(first.from),
          to: update.changes.mapPos(first.to),
        };
      }
      return false;
    },
  };
});

/**
 * Holds the drawn columns while a button is down in the editor, and lets go when it comes up: the
 * press, and a drag that ends over a drawing, end where its reading view says the pointer is, and
 * the div opens then, if the selection is in it. (A right-click's menu finds its place with
 * `columnsPosAt`.)
 */
const holder = ViewPlugin.fromClass(
  class {
    view: EditorView;
    /** Whether the press began on a drawing, and the release waiting for a second click. */
    onDrawing = false;
    later: ReturnType<typeof setTimeout> | undefined;
    constructor(view: EditorView) {
      this.view = view;
      view.contentDOM.addEventListener('mousedown', this.down, true);
      view.scrollDOM.addEventListener('mousedown', this.bar, true);
      view.contentDOM.addEventListener('keydown', this.key, true);
      view.dom.ownerDocument.addEventListener('mouseup', this.up, true);
    }
    destroy() {
      clearTimeout(this.later);
      this.view.contentDOM.removeEventListener('mousedown', this.down, true);
      this.view.scrollDOM.removeEventListener('mousedown', this.bar, true);
      this.view.contentDOM.removeEventListener('keydown', this.key, true);
      this.view.dom.ownerDocument.removeEventListener('mouseup', this.up, true);
    }
    readonly down = (event: MouseEvent) => {
      // (The press the drawing hands on is the same press.)
      if (handed.has(event)) return;
      clearTimeout(this.later);
      this.later = undefined;
      this.onDrawing =
        event.target instanceof Element && event.target.closest('.rl-columns') !== null;
      const drawn = drawingsOf(this.view);
      if (drawn.length === 0) return;
      const held = drawn.map((found) => found.from);
      const now = this.view.state.field(heldField, false) ?? [];
      if (held.join() !== now.join()) this.view.dispatch({ effects: setHeld.of(held) });
    };
    /**
     * A press on a column's change bar, which stands in the gutter beside the column, switches the
     * look, as a bar's elsewhere does (bar-switch.ts), with the line it marks kept in place.
     */
    readonly bar = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.altKey || event.shiftKey || event.ctrlKey) {
        return;
      }
      const { clientX: x, clientY: y } = event;
      for (const box of this.view.contentDOM.querySelectorAll<HTMLElement>('.rl-columns')) {
        if (!onBar(box, x, y)) continue;
        event.preventDefault();
        event.stopPropagation();
        const bar = [...box.querySelectorAll<HTMLElement>('.rl-bar-seg')].find((seg) => {
          const rect = seg.getBoundingClientRect();
          return y >= rect.top && y <= rect.bottom;
        });
        const rect = bar?.getBoundingClientRect();
        // The place of the text the bar marks: just right of the bar, in the column.
        const at = rect ? posInDrawing(this.view, box, rect.right + 30, y) : null;
        if (at !== null) switchLookAt(this.view, at);
        return;
      }
    };
    // A key lets go at once: it acts on the div opened where the caret is.
    readonly key = () => {
      if (this.later === undefined) return;
      clearTimeout(this.later);
      this.later = undefined;
      this.release(null);
    };
    readonly up = (event: MouseEvent) => {
      if ((this.view.state.field(heldField, false) ?? []).length === 0) return;
      const { clientX: x, clientY: y } = event;
      // After the editor's own handling of the release; a single click on a drawing waits a
      // moment for a second, which takes the word, on the drawing that is still there.
      const wait = this.onDrawing && event.detail < 3 ? DOUBLE_CLICK_MS : 0;
      clearTimeout(this.later);
      this.later = setTimeout(() => {
        this.later = undefined;
        this.release({ x, y });
      }, wait);
    };
    release(at: { x: number; y: number } | null) {
      const view = this.view;
      if (!view.dom.isConnected) return;
      const over = at ? columnsPosAt(view, at.x, at.y) : null;
      const { main } = view.state.selection;
      const drawn = drawnIn(view.state.field(columnsDecorations, false) ?? EMPTY);
      // A drag that ended over a drawing ends where its reading view says, not at its edge.
      const atEdge = drawn.some(({ from, to }) => main.head === from || main.head === to);
      const selection =
        over !== null && !main.empty && atEdge
          ? EditorSelection.single(main.anchor, over)
          : undefined;
      view.dispatch({ effects: setHeld.of([]), ...(selection ? { selection } : {}) });
    }
  },
);

/** How long a click on a drawing waits for a second before the div opens, in milliseconds. */
const DOUBLE_CLICK_MS = 300;

const EMPTY: DecorationSet = Decoration.none;

/** Where the div decorations are kept, which quarto-div.ts gives: the drawn columns are among them. */
let columnsDecorations: StateField<DecorationSet>;

/** Tells this module which field holds the drawn columns (quarto-div.ts). */
export function columnsFrom(field: StateField<DecorationSet>): void {
  columnsDecorations = field;
}

/**
 * Up and Down step into a drawn columns div from the line above or below it, where the editor would
 * step over it as one piece: down to the start of its first column, up to the start of its last
 * column's last line. Elsewhere they are the editor's.
 */
function stepInto(forward: boolean, extend: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    if (state.selection.ranges.length !== 1) return false;
    const range = state.selection.main;
    const moved = view.moveVertically(range, forward);
    for (const { from, to } of drawnIn(state.field(columnsDecorations, false) ?? EMPTY)) {
      const passes = forward
        ? range.head < from && moved.head >= from
        : range.head > to && moved.head <= to;
      if (!passes) continue;
      const drawn = drawnColumnsAt(state, from);
      const column = forward ? drawn?.columns[0] : drawn?.columns.at(-1);
      if (!column) return false;
      const head = forward ? column.from : state.doc.lineAt(column.from + column.text.length).from;
      view.dispatch({
        selection: extend ? EditorSelection.single(range.anchor, head) : { anchor: head },
        scrollIntoView: true,
        userEvent: 'select',
      });
      return true;
    }
    return false;
  };
}

const keys = Prec.highest(
  keymap.of([
    { key: 'ArrowDown', run: stepInto(true, false), shift: stepInto(true, true) },
    { key: 'ArrowUp', run: stepInto(false, false), shift: stepInto(false, true) },
  ]),
);

/** The space between blocks, above the columns and between them where they stack. */
const BLOCK_SPACE = 'calc(var(--rl-space-block, 16px) * var(--rl-text-scale, 1))';

/** The columns side by side, or stacked, all at once, where the window is too narrow for them. */
const theme = EditorView.baseTheme({
  '.rl-columns': { paddingTop: BLOCK_SPACE, cursor: 'text' },
  '.rl-columns-row': {
    display: 'flex',
    alignItems: 'flex-start',
    // Twice the space between blocks: the gutter keeps a column's change bars off the one before.
    columnGap: `calc(2 * ${BLOCK_SPACE})`,
    rowGap: BLOCK_SPACE,
  },
  '.rl-columns-stacked .rl-columns-row': { flexDirection: 'column', alignItems: 'stretch' },
  '.rl-column': { flexShrink: '1', flexBasis: '0', minWidth: '0' },
  '.rl-reading': { background: 'transparent', height: 'auto' },
  '.rl-reading.cm-focused': { outline: 'none' },
  '.rl-reading .cm-scroller': { overflow: 'visible', fontFamily: 'inherit', lineHeight: 'inherit' },
  '.rl-reading .cm-content': {
    padding: '0',
    margin: '0',
    width: 'auto',
    maxWidth: 'none',
    minHeight: '0',
  },
});

/** The presses, keys and look of the drawn columns (their drawing is quarto-div.ts's). */
export function quartoColumns(): Extension {
  // (The presses ahead of the block keys' own styles, which read the drawing as one piece.)
  return [heldField, Prec.highest(columnPresses), holder, keys, theme, readingImages];
}
