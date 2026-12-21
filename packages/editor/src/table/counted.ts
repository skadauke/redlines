// The rows of a table counted before they are drawn (#1972).
//
// CodeMirror counts a line it hasn't drawn from its letters, as if they filled the column. A row of
// a table is drawn as cells, each in its own column with its padding, and its height is its tallest
// cell's: a row of a few words in each cell was counted as a line of 27 px and drawn at 45, and one
// whose cell wraps in a narrow column at 69 or more. The page of a document of tables grew by a
// tenth as it was scrolled, and a press in the scrollbar's track landed off.
//
// What the rows are short by is counted in a block at the table's end, inside its box, with no
// height of its own (as the space between blocks is, `space-estimate.ts`): CodeMirror counts its
// `estimatedHeight` while it isn't drawn and measures it at 0 once it is. Each row's height is found
// from the lines of text it is expected to be drawn in (`rowLines`, from the column widths that are
// found from every row, drawn or not) and the height of a row of one line and of a line in a cell,
// measured on a table made for it, as the sample of a line of text is (`text-size.ts`).
//
// The count is made again each time the widths are found, until any of the table is drawn, and
// kept from then on while the text keeps its size: a new count for a table whose rows CodeMirror
// has measured would be counted beside what they hold now.
// It is in the block at the end, so a table drawn from its top counts its drawn rows twice until its
// end is drawn too, below the window; one drawn from its end counts the rows above short, as before.

import { type EditorState, type Range, StateEffect, StateField } from '@codemirror/state';
import {
  type BlockInfo,
  BlockType,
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

/** How long the page holds still before the tables are counted again, in ms. */
const SETTLE_MS = 250;

/** What the rows of a table are short by while they aren't drawn: counted, never drawn. */
class CountWidget extends WidgetType {
  readonly height: number;
  constructor(height: number) {
    super();
    this.height = height;
  }
  override eq(other: CountWidget): boolean {
    return other.height === this.height;
  }
  override get estimatedHeight(): number {
    return this.height;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'rl-tbl-count';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** The height of a header row and a body row of one line of text, and of a line in a cell. */
export interface RowSize {
  head: number;
  body: number;
  line: number;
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
  return observer.ignore.call(observer, () => {
    content.append(made);
    try {
      const size = {
        head: head.getBoundingClientRect().height,
        body: body.getBoundingClientRect().height,
        line: two.getBoundingClientRect().height - body.getBoundingClientRect().height,
      };
      return size.body > 0 && size.line > 0 ? size : null;
    } finally {
      made.remove();
    }
  });
}

/**
 * What each table's rows not drawn are short by, by its id: each row as it will be drawn (its lines,
 * from `lines`, with the heights of `size`) less what CodeMirror counts it at (`counted`). A row in
 * `drawn` is measured, and counted as it is.
 */
export function shortBy(
  state: EditorState,
  size: RowSize,
  counted: (at: number) => number,
  drawn: (at: number) => boolean,
): Map<number, number> {
  const found = new Map<number, number>();
  const widths = new Map(widthsOf(state).map((table) => [table.id, table]));
  for (const table of tablesOf(state)) {
    const lines = widths.get(table.id)?.rows;
    if (!lines || lines.length !== table.rows.length) continue;
    let short = 0;
    table.rows.forEach((row, i) => {
      if (drawn(row.from)) return;
      const base = row.header ? size.head : size.body;
      short += base + Math.max(0, (lines[i] ?? 1) - 1) * size.line - counted(row.from);
    });
    // Whole px: a count that moves by less is kept.
    if (short >= 1) found.set(table.id, Math.round(short));
  }
  return found;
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

/** The height CodeMirror counts a line at, its text's alone (not the blocks beside it). */
function textHeight(view: EditorView, at: number): number {
  const block = view.lineBlockAt(at);
  const parts: BlockType | readonly BlockInfo[] = block.type;
  if (typeof parts === 'number') return block.height;
  return parts.find((part) => part.type === BlockType.Text)?.height ?? block.height;
}

const countsPlugin = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    /** What each table's count was made from: its widths and the lines of its rows. */
    private made = new Map<number, string>();
    /** The tables CodeMirror has drawn some of, whose rows it has measured: their counts stay. */
    private drawn = new Set<number>();
    private size: RowSize | null = null;
    private sizeOf = '';

    constructor(view: EditorView) {
      this.view = view;
    }

    /** Notes the tables in the content now, which CodeMirror measures as it draws them. */
    private readonly see = {
      key: {},
      read: (view: EditorView) => {
        for (const el of view.contentDOM.querySelectorAll<HTMLElement>('.rl-tbl[data-table]')) {
          const id = Number(el.dataset['table']);
          if (Number.isFinite(id)) this.drawn.add(id);
        }
      },
    };

    private timer: ReturnType<typeof setTimeout> | undefined;

    update(update: ViewUpdate) {
      if (update.viewportChanged || update.docChanged || update.geometryChanged) {
        this.view.requestMeasure({ key: this.see.key, read: this.see.read });
      }
      // Once the page holds still: what a count is made from comes in its own time (the widths,
      // the fonts, the margin's notes narrowing the column), and a table not drawn yet is counted
      // again at no risk.
      if (update.geometryChanged || update.docChanged) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.count(), SETTLE_MS);
      }
      const mode = update.state.field(viewModeField, false);
      if (mode !== update.startState.field(viewModeField, false)) {
        this.made.clear();
        this.count();
      } else if (widthsOf(update.state) !== widthsOf(update.startState)) this.count();
    }

    destroy() {
      clearTimeout(this.timer);
    }

    private count() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          if (view.state.field(viewModeField, false) === 'raw') return null;
          this.see.read(view);
          // The rows' heights change only with the text's size and font.
          const style = getComputedStyle(view.contentDOM);
          const sizeOf = `${style.fontSize} ${style.fontFamily} ${style.getPropertyValue('--rl-text-scale')}`;
          if (sizeOf !== this.sizeOf || !this.size) {
            this.size = rowSize(view);
            this.sizeOf = sizeOf;
            // Every row is another height: all are counted again, as CodeMirror's own are wrong now.
            this.made.clear();
            this.drawn.clear();
          }
          if (!this.size) return null;
          const { from, to } = view.viewport;
          // A table drawn before it had a count has rows CodeMirror measured: it gets none.
          const measured = new Set(
            tablesOf(view.state)
              .filter((table) => this.drawn.has(table.id) && !this.made.has(table.id))
              .flatMap((table) => table.rows.map((row) => row.from)),
          );
          return shortBy(
            view.state,
            this.size,
            (at) => textHeight(view, at),
            (at) => (at >= from && at <= to) || measured.has(at),
          );
        },
        write: (found) => {
          const { state } = this.view;
          const kept = new Map<number, Range<Decoration>>();
          state.field(countsField).between(0, state.doc.length, (from, _to, deco) => {
            const id = (deco.spec as { table?: number }).table;
            if (id !== undefined) kept.set(id, deco.range(from));
          });
          const widths = new Map(widthsOf(state).map((table) => [table.id, table]));
          const ranges: Range<Decoration>[] = [];
          let changed = false;
          const made = new Map<number, string>();
          for (const table of tablesOf(state)) {
            const of = widths.get(table.id);
            const key = of ? `${of.columns.join(' ')}|${of.rows?.join(' ')}` : '';
            const old = kept.get(table.id);
            // Kept while the table is as it was counted, and once any of it is drawn whatever it
            // is: CodeMirror has measured its rows since, and a new count would be counted beside
            // them. Until then it is counted again as its widths are found again (the column
            // narrows when the margin's notes come, and fonts load).
            if (
              old &&
              (this.made.get(table.id) === key ||
                (this.drawn.has(table.id) && this.made.has(table.id)))
            ) {
              ranges.push(old.value.range(table.to));
              made.set(table.id, this.made.get(table.id) ?? key);
              if (old.from !== table.to) changed = true;
              continue;
            }
            const short = found?.get(table.id);
            if (old) changed = true;
            if (!short) continue;
            changed = true;
            made.set(table.id, key);
            ranges.push(
              Decoration.widget({
                widget: new CountWidget(short),
                block: true,
                // Inside the table's box, after its rows and the deleted rows drawn under them
                // (`ghosts.ts`), before the room under it (`layout.ts`).
                side: 99_999,
                table: table.id,
              }).range(table.to),
            );
          }
          if (kept.size !== ranges.length) changed = true;
          this.made = made;
          if (!changed) return;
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
  // A caption under the rows with no height: the room under the table (`layout.ts`) stays where it is.
  '.rl-tbl-count': {
    display: 'table-caption',
    captionSide: 'bottom',
    height: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
  },
});

/** The rows of tables counted as they will be drawn, before they are (#1972). */
export function tableCounts() {
  return [countsField, countsPlugin, theme];
}
