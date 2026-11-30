// The edges of Quarto's columns (#1583). While the caret is in a set of columns, the set is open to
// its source: its fences are chips and its columns lie one under the other (quarto-div.ts), so how
// wide each is in the drawing, and where it starts and ends, can't be told. Each column is then
// outlined faintly, from its fence line to its last line, with its width at the top of the outline:
// "30%", the share it gets in the drawing, whether the document gives it or it takes what the others
// leave. A layer under the text draws them, from where the lines are, so that a table or a picture
// in a column is inside its outline, and the file and the text are never touched.

import { type EditorState, type Extension, type Range, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  layer,
  type LayerMarker,
  RectangleMarker,
} from '@codemirror/view';
import { dialectFacet } from '../dialect.ts';
import { viewModeField } from '../tracked/field.ts';
import { divsOf } from './divs.ts';
import { caretIn, columnsOfDiv, heldAt } from './quarto-columns.ts';
import { textPx } from './theme.ts';

/** A column's outline: its first line (the fence) and its last, 1-based, and the width it says. */
export interface ColumnEdge {
  first: number;
  last: number;
  label: string;
}

/** A share as a person reads it: "30%", and "33.3%" where it isn't whole. */
function said(share: number): string {
  const rounded = Math.round(share * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

/**
 * The columns to outline in `state`: those of each set that the caret is in (and that can be drawn
 * as columns, which is what gives each its share), in order. None in a Markdown file or in Plain.
 */
export function columnEdgesOf(state: EditorState): ColumnEdge[] {
  if (state.facet(dialectFacet) !== 'pandoc') return [];
  if (state.field(viewModeField, false) === 'raw') return [];
  const { doc } = state;
  const divs = divsOf(doc);
  const edges: ColumnEdge[] = [];
  for (const div of divs) {
    if (!div.classes.includes('columns') || div.close === 0 || div.depth !== 0) continue;
    // Open: the caret is in it, and no press that began with it drawn is going on.
    if (!caretIn(state, div.open, div.close) || heldAt(state, doc.line(div.open).from)) continue;
    const drawn = columnsOfDiv(state, div, divs);
    if (!drawn) continue;
    for (const column of drawn.columns) {
      // The fence is the line that ends just before the body starts; the body ends where its text does.
      const first = doc.lineAt(column.from - 1).number;
      const last = column.text === '' ? first : doc.lineAt(column.from + column.text.length).number;
      edges.push({ first, last, label: said(column.share) });
    }
  }
  return edges;
}

/** How far an outline stands outside the text on each side, in px at the theme's own text size. */
const AIR = 8;

/**
 * A column's fence line is given room above it while the set is open, which the outline's top edge
 * is drawn inside, and the outline's bottom edge is drawn that far past the last line: the lines of
 * the columns lie one against the next, and two outlines never share an edge.
 */
const ROOM = 12;
const TOP_INSET = 6;
const BOTTOM_OUT = 3;

const START = Decoration.line({ class: 'rl-column-start' });

/** The fence lines of the columns that are outlined, which hold the room above their outline. */
const room = StateField.define<DecorationSet>({
  create: (state) => roomOf(state),
  update: (value, tr) => (tr.docChanged || tr.selection ? roomOf(tr.state) : value),
  provide: (field) => EditorView.decorations.from(field),
});

function roomOf(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (const edge of columnEdgesOf(state)) {
    const from = state.doc.line(edge.first).from;
    if (seen.has(from)) continue;
    seen.add(from);
    ranges.push(START.range(from));
  }
  return Decoration.set(ranges, true);
}

/** An outline: a rectangle with the column's width at the middle of its top edge. */
class EdgeMarker extends RectangleMarker {
  readonly label: string;

  constructor(left: number, top: number, width: number, height: number, label: string) {
    super('rl-column-edge', left, top, width, height);
    this.label = label;
  }

  override draw(): HTMLDivElement {
    const box = super.draw();
    const tag = document.createElement('span');
    tag.className = 'rl-column-edge-label';
    tag.textContent = this.label;
    box.append(tag);
    return box;
  }

  override update(box: HTMLElement, prev: RectangleMarker): boolean {
    const done = super.update(box, prev);
    const tag = box.querySelector('.rl-column-edge-label');
    if (tag && tag.textContent !== this.label) tag.textContent = this.label;
    return done;
  }

  override eq(other: RectangleMarker): boolean {
    return super.eq(other) && other instanceof EdgeMarker && other.label === this.label;
  }
}

/** The outlines of the open columns, where their lines are now. */
function markersOf(view: EditorView): readonly LayerMarker[] {
  const edges = columnEdgesOf(view.state);
  if (edges.length === 0) return [];
  const { doc } = view.state;
  const scroller = view.scrollDOM.getBoundingClientRect();
  const base = {
    left: scroller.left - view.scrollDOM.scrollLeft,
    top: scroller.top - view.scrollDOM.scrollTop,
  };
  const content = view.contentDOM;
  const box = content.getBoundingClientRect();
  const style = getComputedStyle(content);
  const scale = parseFloat(style.getPropertyValue('--rl-text-scale')) || 1;
  const air = AIR * scale;
  const left = box.left + (parseFloat(style.paddingLeft) || 0) - air;
  const right = box.right - (parseFloat(style.paddingRight) || 0) + air;
  const markers: LayerMarker[] = [];
  for (const edge of edges) {
    const top = view.lineBlockAt(doc.line(edge.first).from);
    const bottom = view.lineBlockAt(doc.line(edge.last).to);
    const y = view.documentTop + top.top - base.top + TOP_INSET * scale;
    const height = bottom.bottom - top.top + (BOTTOM_OUT - TOP_INSET) * scale;
    if (!(height > 0) || !(right > left)) continue;
    markers.push(new EdgeMarker(left - base.left, y, right - left, height, edge.label));
  }
  return markers;
}

const edges = layer({
  above: false,
  class: 'rl-column-edges',
  update: (update) =>
    update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged,
  markers: markersOf,
});

/**
 * A faint outline, and the width a label on its top edge, in the theme's grays: the page's own
 * color behind the label, so that the outline passes behind it.
 */
const theme = EditorView.baseTheme({
  '.rl-column-start': { paddingTop: textPx(ROOM) },
  '.rl-column-edges': { pointerEvents: 'none' },
  '.rl-column-edge': {
    position: 'absolute',
    boxSizing: 'border-box',
    border: '1px solid var(--rl-rule)',
    borderRadius: '6px',
  },
  '.rl-column-edge-label': {
    position: 'absolute',
    top: '0',
    right: '12px',
    transform: 'translateY(-50%)',
    padding: '0 6px',
    backgroundColor: 'var(--rl-page)',
    color: 'var(--rl-ink-2)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui-small)',
    lineHeight: '1.2',
  },
});

/** Each column of a set the caret is in, outlined with its width. */
export function quartoColumnEdges(): Extension {
  return [room, edges, theme];
}
