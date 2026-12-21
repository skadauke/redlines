// The rows of a table counted before they are drawn (#1972).
//
// CodeMirror counts a line it hasn't drawn from its letters, as if they filled the column. A row of
// a table is drawn as cells, each in its own column with its padding, and its height is its tallest
// cell's: a row of a few words in each cell was counted as a line of 27 px and drawn at 45, and one
// whose cell wraps in a narrow column at 69 or more. The page of a document of tables grew by a
// tenth as it was scrolled, and a press in the scrollbar's track landed off.
//
// Each row holds a widget at its start that draws nothing (`display: none`), whose `estimatedHeight`
// is the row's height as it will be drawn: CodeMirror counts a line it hasn't drawn at the tallest of
// its widgets' heights and its own count, and measures it once it is drawn. (A block between rows
// would part the table's box.) CodeMirror keeps the height a line had when only its decorations
// change, so a line whose widgets say another height is counted again (`recountLines`); a row in
// the window keeps the widget it has. The row's height is found from the lines of text it is
// expected to be drawn in (`rowLines`, from the column widths that are found from every row, drawn
// or not) and the height of a row of one line and of a line in a cell, measured on a table made for
// it, as the sample of a line of text is (`text-size.ts`), and a table right under a table has the
// room above its first row. Each row counts for itself, so a row drawn takes the place of its own
// count and of no other's: a count of a whole table at its end vanished when its end was drawn,
// with the rows above it not drawn yet, and the view jumped against the wheel.

import { type EditorState, type Range, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { viewModeField } from '../tracked/field.ts';
import { tablesOf } from './model.ts';
import { widthsOf } from './widths.ts';

/** A row's height while it isn't drawn: counted, never drawn. */
class RowCount extends WidgetType {
  readonly height: number;
  constructor(height: number) {
    super();
    this.height = height;
  }
  override eq(other: RowCount): boolean {
    return other.height === this.height;
  }
  override get estimatedHeight(): number {
    return this.height;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'rl-trow-count';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** The height of a header row and a body row of one line of text, and of a line in a cell, and
 * the room a table right under a table has above its first row, in its box. */
export interface RowSize {
  head: number;
  body: number;
  line: number;
  stacked: number;
}

/** The parts of CodeMirror's view this reaches for (`text-size.ts` reaches for the same). */
interface Internals {
  observer?: { ignore?: (f: () => RowSize | null) => RowSize | null };
}

/**
 * The heights of a table's rows in `view`, measured on a table made for it in the content for a
 * moment; null where the view can't make one, or nothing is laid out.
 */
export function rowSize(view: EditorView): RowSize | null {
  const observer = (view as unknown as Internals).observer;
  const content = view.contentDOM;
  if (typeof observer?.ignore !== 'function' || !content.isConnected) return null;
  const made = content.ownerDocument.createElement('div');
  made.className = 'rl-tbl-scroll';
  made.style.cssText = 'position: absolute; visibility: hidden; left: 0; right: 0; top: 0';
  const table = content.ownerDocument.createElement('div');
  table.className = 'rl-tbl';
  made.append(table);
  const row = (className: string, lines: number) => {
    const el = content.ownerDocument.createElement('div');
    el.className = `cm-line ${className}`;
    const cell = content.ownerDocument.createElement('span');
    cell.className = 'rl-tc';
    for (let i = 0; i < lines; i++) {
      if (i) cell.append(content.ownerDocument.createElement('br'));
      cell.append('Xg');
    }
    el.append(cell);
    table.append(el);
    return el;
  };
  const head = row('rl-trow rl-th', 1);
  const body = row('rl-trow', 1);
  const two = row('rl-trow', 2);
  // A table under a table, whose first row takes the space between them (the theme's
  // `rl-space-*-table`, the space between blocks).
  const under = made.cloneNode(false) as HTMLElement;
  const second = table.cloneNode(false) as HTMLElement;
  const first = head.cloneNode(true) as HTMLElement;
  first.classList.add('rl-space-block-table');
  second.append(first);
  under.append(second);
  return observer.ignore.call(observer, () => {
    content.append(made, under);
    try {
      const pad = (el: HTMLElement) => parseFloat(getComputedStyle(el).paddingTop) || 0;
      const size = {
        head: head.getBoundingClientRect().height,
        body: body.getBoundingClientRect().height,
        line: two.getBoundingClientRect().height - body.getBoundingClientRect().height,
        stacked: Math.max(0, pad(under) - pad(made)),
      };
      return size.body > 0 && size.line > 0 ? size : null;
    } finally {
      made.remove();
      under.remove();
    }
  });
}

/**
 * The height each row of each table will be drawn at, as `[line start, height]` in the document's
 * order: its lines (from the widths' `rows`) at the heights of `size`. A table whose widths aren't
 * found yet has none.
 */
export function rowHeights(state: EditorState, size: RowSize): [number, number][] {
  const found: [number, number][] = [];
  const widths = new Map(widthsOf(state).map((table) => [table.id, table]));
  let before: { to: number } | null = null;
  for (const table of tablesOf(state)) {
    const lines = widths.get(table.id)?.rows;
    // A table right under a table, a blank line between them: its first row has the room above it.
    const stacked =
      before !== null &&
      state.doc.lineAt(table.from).number - state.doc.lineAt(before.to).number === 2;
    before = table;
    if (!lines || lines.length !== table.rows.length) continue;
    table.rows.forEach((row, i) => {
      const base = (row.header ? size.head : size.body) + (stacked && i === 0 ? size.stacked : 0);
      found.push([row.from, Math.round(base + Math.max(0, (lines[i] ?? 1) - 1) * size.line)]);
    });
  }
  return found;
}

/** The parts of CodeMirror's height map this reaches for. */
export interface HeightNode {
  left?: HeightNode;
  right?: HeightNode;
  widgetHeight?: number;
  collapsed?: number;
  replace?: (from: number, to: number, nodes: (HeightNode | null)[]) => HeightNode;
}

const RECOUNTS = Symbol('rl-recounts');
/** Whether the patch is on: it is on the class every view's lines share. */
let recounting = false;

/**
 * A line of text's node in a height map, wherever it is: the first leaf may be no line's (a block
 * widget's on line 1, a picture or a formula, or a stretch not measured yet in a document that
 * opened scrolled). Null where there is none, as in a map of only such stretches.
 */
export function textLine(map: HeightNode | undefined): HeightNode | null {
  const stack = map ? [map] : [];
  for (let seen = 0; stack.length > 0 && seen < 4096; seen++) {
    const node = stack.pop()!;
    if (node.left || node.right) {
      if (node.right) stack.push(node.right);
      if (node.left) stack.push(node.left);
    } else if (typeof node.widgetHeight === 'number' && typeof node.collapsed === 'number') {
      return node;
    }
  }
  return null;
}

/**
 * Has CodeMirror count a line anew when its widgets say another height than they did: it keeps the
 * height a line had when only its decorations change, so that a row's count would reach only lines
 * it hadn't counted yet. False where the height map isn't what this knows.
 */
export function recountLines(view: EditorView): boolean {
  if (recounting) return true;
  const node = textLine(
    (view as unknown as { viewState?: { heightMap?: HeightNode } }).viewState?.heightMap,
  );
  if (!node) return false;
  const proto = Object.getPrototypeOf(node) as HeightNode & { [RECOUNTS]?: true };
  const own = proto.replace;
  if (proto[RECOUNTS]) return (recounting = true);
  if (typeof own !== 'function') return false;
  proto[RECOUNTS] = true;
  recounting = true;
  proto.replace = function (this: HeightNode, from, to, nodes) {
    const node = nodes[0];
    // The new line as counted, with its widgets (`NodeBuilder` counts it before this), or, where
    // its widgets are gone, the stretch of one line it is now.
    if (
      nodes.length === 1 &&
      node &&
      !node.left &&
      !node.right &&
      (Object.getPrototypeOf(node) === proto
        ? node.widgetHeight !== this.widgetHeight
        : typeof node.widgetHeight !== 'number' && (this.widgetHeight ?? 0) > 0)
    ) {
      return node;
    }
    return own.call(this, from, to, nodes);
  };
  return true;
}

const setCounts = StateEffect.define<DecorationSet>();

const countsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setCounts)) return effect.value;
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const countsPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private size: RowSize | null = null;
    private sizeOf = '';

    constructor(view: EditorView) {
      this.view = view;
    }

    update(update: ViewUpdate) {
      recountLines(update.view);
      if (
        update.state.field(viewModeField, false) !==
          update.startState.field(viewModeField, false) ||
        widthsOf(update.state) !== widthsOf(update.startState)
      ) {
        this.count();
      }
    }

    private count() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          if (view.state.field(viewModeField, false) === 'raw') return [];
          // The rows' heights change only with the text's size and font.
          const style = getComputedStyle(view.contentDOM);
          const sizeOf = `${style.fontSize} ${style.fontFamily} ${style.getPropertyValue('--rl-text-scale')}`;
          if (sizeOf !== this.sizeOf || !this.size) {
            this.size = rowSize(view);
            this.sizeOf = sizeOf;
          }
          if (!this.size) return null;
          // A row in the window keeps its count: CodeMirror has measured it, and would count it
          // again at a new one.
          const { from, to } = view.viewport;
          const kept = new Map<number, number>();
          view.state.field(countsField).between(from, to, (at, _to, deco) => {
            kept.set(at, (deco.spec as { widget: RowCount }).widget.height);
          });
          return rowHeights(view.state, this.size).map(([at, height]): [number, number] =>
            at >= from && at <= to && kept.has(at) ? [at, kept.get(at)!] : [at, height],
          );
        },
        write: (found) => {
          if (!found) return;
          const { state } = this.view;
          const was: [number, number][] = [];
          state.field(countsField).between(0, state.doc.length, (from, _to, deco) => {
            was.push([from, (deco.spec as { widget: RowCount }).widget.height]);
          });
          if (
            was.length === found.length &&
            was.every(([at, height], i) => found[i]?.[0] === at && found[i]?.[1] === height)
          ) {
            return;
          }
          const ranges: Range<Decoration>[] = found.map(([at, height]) =>
            // At the row's start, where nothing is drawn of it (`display: none`).
            Decoration.widget({ widget: new RowCount(height), side: -1 }).range(at),
          );
          // After this update: a dispatch can't be made while one is being written.
          queueMicrotask(() => {
            this.view.dispatch({ effects: setCounts.of(Decoration.set(ranges, true)) });
          });
        },
      });
    }
  },
);

const theme = EditorView.baseTheme({
  // Counted, and no box of the row's: a box in a row would be a cell of its own.
  '.rl-trow-count': { display: 'none' },
  // CodeMirror puts an image after an inline widget for the caret, which a table's row would make
  // a cell of its own, before the first: over a deleted header's ghost row it took the first
  // column's width (#1946). No caret stands at a row's start, where the pipe is hidden.
  '.rl-trow-count + .cm-widgetBuffer': { display: 'none' },
});

/** The rows of tables counted as they will be drawn, before they are (#1972). */
export function tableCounts() {
  return [countsField, countsPlugin, theme];
}
