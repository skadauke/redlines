// Quarto's columns (#1357): a `.columns` div that holds `.column` divs is drawn as Quarto renders
// it, the columns side by side at their widths (`width="40%"`), or sharing what is left evenly where
// none is given, each drawn as the rest of the document is (paragraphs, lists, pictures, math,
// tracked changes and comments) in a reading view of its own (reading.ts). In a narrow window they
// stack, as Quarto's HTML does on a phone. A click in a column puts the caret there, and the div
// then opens to its source, its fences as chips (quarto-div.ts) and the columns one under the
// other, for editing; it is drawn again when the caret leaves. Drawing never changes the file.
//
// A columns div is left open, as source, where a change or a comment reaches one of its fences
// (a whole div inserted, deleted or moved, or a mark that runs from one column into the next): the
// fences then show where the change is.

import { type EditorState, type Text } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { parsedField } from '../tracked/field.ts';
import { divsOf, type Div } from './divs.ts';
import { mountReading, outerDoc } from './reading.ts';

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

/** The views mounted in a drawing, to destroy with it. */
const mounted = new WeakMap<HTMLElement, EditorView[]>();

export class ColumnsWidget extends WidgetType {
  readonly texts: readonly string[];
  readonly shares: readonly number[];
  /** Where each column's text starts, from the start of the div. */
  readonly offsets: readonly number[];
  /** The ledger, which the reading views read the marks' authors and comments from. */
  readonly ledger: string;
  /** What else the drawing follows: the view, the look and the dialect. */
  readonly look: string;

  constructor(drawn: DrawnColumns, ledger: string, look: string) {
    super();
    const { columns } = drawn;
    this.texts = columns.map((column) => column.text);
    this.shares = columns.map((column) => column.share);
    this.offsets = columns.map((column) => column.from - drawn.from);
    this.ledger = ledger;
    this.look = look;
  }

  override eq(other: ColumnsWidget): boolean {
    return (
      other.ledger === this.ledger &&
      other.look === this.look &&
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
    const views: EditorView[] = [];
    this.texts.forEach((text, i) => {
      const column = document.createElement('div');
      column.className = 'rl-column';
      column.style.flexGrow = String(this.shares[i] ?? 1);
      box.append(column);
      const suffix = this.ledger ? `\n\n${this.ledger}` : '';
      views.push(mountReading(view.state, text + suffix, column, () => outerDoc(view.state)));
    });
    mounted.set(box, views);
    // Any press in the columns is the editor's: it puts the caret in the document, where the
    // reading view says the press is, which opens the div to its source.
    box.addEventListener('mousedown', (event) => pressColumns(view, box, views, event), true);
    return box;
  }

  /**
   * Where a place in a column is on the screen, as its reading view draws it: the margin's cards
   * and the editor's own measures find text in the columns where it is.
   */
  override coordsAt(dom: HTMLElement, pos: number, side: number) {
    const views = mounted.get(dom);
    if (!views) return null;
    for (let i = this.offsets.length - 1; i >= 0; i--) {
      const offset = this.offsets[i] ?? 0;
      const text = this.texts[i] ?? '';
      if (pos < offset) continue;
      if (pos > offset + text.length) return null;
      return views[i]?.coordsAtPos(pos - offset, side < 0 ? -1 : 1) ?? null;
    }
    return null;
  }

  override destroy(dom: HTMLElement): void {
    for (const reading of mounted.get(dom) ?? []) reading.destroy();
    mounted.delete(dom);
  }

  // The reading views' events are their own, never the editor's: a press is taken above.
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Where a press in a drawing of columns puts the caret: the same place in the document's text. */
function pressColumns(
  view: EditorView,
  box: HTMLElement,
  views: readonly EditorView[],
  event: MouseEvent,
): void {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.target instanceof Node ? event.target : null;
  const columns = [...box.querySelectorAll<HTMLElement>(':scope > .rl-column')];
  let index = columns.findIndex((column) => target !== null && column.contains(target));
  if (index < 0) {
    // Between the columns: the nearest one.
    const distances = columns.map((column) => {
      const rect = column.getBoundingClientRect();
      return Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
    });
    index = distances.indexOf(Math.min(...distances));
  }
  let at: number;
  try {
    at = view.posAtDOM(box);
  } catch {
    return;
  }
  const { state } = view;
  const drawn = drawnColumnsAt(state, at);
  const column = drawn?.columns[index];
  const reading = views[index];
  if (!drawn || !column || !reading) return;
  const inside = reading.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  const anchor = column.from + Math.min(Math.max(inside, 0), column.text.length);
  view.focus();
  view.dispatch({ selection: { anchor }, userEvent: 'select.pointer', scrollIntoView: true });
}

/** The columns div drawn from the line at `pos`, read from the state as it is now. */
function drawnColumnsAt(state: EditorState, pos: number): DrawnColumns | null {
  const line = state.doc.lineAt(pos).number;
  const divs = divsOf(state.doc);
  const div = divs.find((found) => found.open === line);
  return div ? columnsOfDiv(state, div, divs) : null;
}

const BLOCK_SPACE = 'calc(var(--rl-space-block, 16px) * var(--rl-text-scale, 1))';

/** The columns side by side, wrapping into a stack where the window is narrow. */
export const columnsTheme = EditorView.baseTheme({
  '.rl-columns': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: '2em',
    // The space between blocks, above the columns and between them where they stack (spacing.ts
    // gives the block after them its own).
    paddingTop: BLOCK_SPACE,
    rowGap: BLOCK_SPACE,
    cursor: 'text',
  },
  '.rl-column': {
    flexShrink: '1',
    flexBasis: '0',
    // Below this, a column wraps under the one before it: the window's width decides, as the
    // screen's does for Quarto's HTML, not the text size.
    minWidth: 'min(100%, 200px)',
  },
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
