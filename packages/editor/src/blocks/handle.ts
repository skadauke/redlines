// The handle beside every block (#2355): the six-dot handle a table and a picture have, shown in the
// margin left of the change bars while the pointer is over a block. A click selects the block (⇧-click
// adds it to the selection), and a drag moves it as selected blocks are dragged (`drag.ts`): an item
// with what is nested in it, a paragraph, a quote (the whole of it), a code block. A heading's handle
// takes its section, the heading and what is under it up to the next heading of its rank or higher,
// which lands only between sections. A table and a picture keep their own handles, and Plain has
// none. Its size follows the text within the limits of the other handles (#2357).
//
// While the pointer moves, the handle is placed from the syntax tree alone, and only when the line
// under the pointer or the document changes, once a frame: what it picks up, which reads the
// file's blocks, is read when it is pressed.

import { syntaxTree } from '@codemirror/language';
import { type EditorState, EditorSelection, type Extension, type Text } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { blockRunAt, type BlockGap, type BlockRun } from '@redlines/format';
import { viewModeField } from '../tracked/field.ts';
import { handleDots, markPx, markScale } from '../preview/handles.ts';
import { BAR_LEFT } from '../tracked/bar-layer.ts';
import { dragBlockAt } from './drag.ts';

/** The handle's size at 100% text, as a table's and a picture's (#2357), and the room between it and
 * the change bars, in px. */
const HANDLE_SIZE = 24;
const HANDLE_GAP = 6;

/** What a handle picks up: the range to select and drag, and where its section may land. */
export interface HandleTarget {
  /** The block's own text, from past its marker to its last line's end. */
  from: number;
  to: number;
  /** Where its first line starts, which the handle stands beside. */
  line: number;
  /** For a heading's section, the gaps it may land at: before a heading of its rank or higher, or
   * at the end, read in `state`, the one the gaps are in. Every gap of the run otherwise. */
  lands?: (gap: BlockGap, state: EditorState) => boolean;
  /** What the hint says the handle does. */
  label: string;
  /** Nowhere to go (an item alone in its list): a press selects it, and no drag starts (#2460). */
  stays?: boolean;
}

const HEADING = /^(?:ATXHeading(\d)|SetextHeading(\d))$/;

/** A heading's level, or undefined for any other node. */
function headingLevel(name: string): number | undefined {
  const m = HEADING.exec(name);
  return m ? Number(m[1] ?? m[2]) : undefined;
}

/** A heading's rank on the line at `at` of `doc`, read from its text (markers before it skipped):
 * the gaps of a run are in offsets of the file's text, whose tree may not be parsed. */
function rankAt(doc: Text, at: number): number | undefined {
  const line = doc.lineAt(at);
  const text = line.text.replace(/^(?:<!--[^>]*-->)+/, '');
  const atx = /^ {0,3}(#{1,6})(?:[ \t]|$)/.exec(text);
  if (atx) return atx[1]!.length;
  if (line.number >= doc.lines || !text.trim() || /^ {0,3}(?:[-*+]|\d+[.)])[ \t]/.test(text)) {
    return undefined;
  }
  const under = doc.line(line.number + 1).text;
  if (/^ {0,3}=+[ \t]*$/.test(under)) return 1;
  if (/^ {0,3}-+[ \t]*$/.test(under)) return 2;
  return undefined;
}

/** The top-level node whose text holds `pos`, if any. */
function topNodeHolding(state: EditorState, pos: number) {
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.from > pos) return undefined;
    if (node.to >= pos) return node;
  }
  return undefined;
}

/** The top-level node that starts on the line at `pos`, if any. */
function topNodeAt(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    if (node.from > line.to) return undefined;
    if (node.from >= line.from && node.from <= line.to) return node;
  }
  return undefined;
}

/** The ledger's block at the file's end, which nothing moves over. */
const isLedger = (state: EditorState, from: number) =>
  state.sliceDoc(from, from + 13) === '<!-- redlines';

/**
 * What the handle beside the line at `pos` picks up, or undefined where there is no handle: Plain,
 * front matter, the ledger, a table or a picture alone on its line (they have handles of their own).
 */
export function handleTargetAt(state: EditorState, pos: number): HandleTarget | undefined {
  if (state.field(viewModeField, false) === 'raw') return undefined;
  const text = state.doc.toString();
  // A quote's handle takes the whole quote, which moves among the blocks around it; what is inside
  // it moves by the keys.
  const container = topNodeHolding(state, pos);
  if (container?.name === 'Blockquote') {
    const quote = blockRunAt(text, { from: container.from, to: container.to });
    if (quote && quote.from <= container.from && quote.to >= container.to - 1) {
      return {
        from: quote.textFrom,
        to: quote.to,
        line: state.doc.lineAt(quote.from).from,
        label: 'Select the quote, or drag it',
        stays: quote.gaps.length === 0,
      };
    }
  }
  const run = blockRunAt(text, { from: pos, to: pos });
  if (!run || run.kind === 'table') return undefined;
  const firstLine = state.doc.lineAt(run.from);
  // A picture alone on its line has its own handle at its top left (#1883).
  if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(firstLine.text) && run.count === 1) return undefined;
  const top = topNodeAt(state, run.from);
  const level = top && top.from >= firstLine.from ? headingLevel(top.name) : undefined;
  if (top && level !== undefined && run.kind === 'block') {
    // The heading's section: to the block before the next heading of its rank or higher.
    let end = top.to;
    for (let node = top.nextSibling; node; node = node.nextSibling) {
      const other = headingLevel(node.name);
      if ((other !== undefined && other <= level) || isLedger(state, node.from)) break;
      end = node.to;
    }
    const section = blockRunAt(text, { from: run.textFrom, to: end });
    const to = section && section.first === run.first ? section.to : run.to;
    const lands = (gap: BlockGap, read: EditorState) => {
      if (gap.after) return true;
      const rank = rankAt(read.doc, gap.at);
      return rank !== undefined && rank <= level;
    };
    return {
      from: run.textFrom,
      to,
      line: firstLine.from,
      lands,
      label: 'Select the section, or drag it',
      stays: (section ?? run).gaps.length === 0,
    };
  }
  const what = run.kind === 'item' ? 'item' : run.kind === 'quote' ? 'quote' : 'block';
  const stays = run.gaps.length === 0;
  return {
    from: run.textFrom,
    to: run.to,
    line: firstLine.from,
    label: stays ? `Select the ${what}` : `Select the ${what}, or drag it`,
    stays,
  };
}

/** Where the handle stands for the line at `pos`, and what it says, read from the syntax tree: the
 * place it is shown, while what it picks up is read when it is pressed (`handleTargetAt`). */
export interface HandleSpot {
  /** Where its block's first line starts. */
  line: number;
  /** A place in the block, which the press reads the block at. */
  pos: number;
  label: string;
}

const PICTURE_LINE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;

/** The spot of the handle at `pos`, or undefined where there is none (`handleTargetAt`'s places). */
export function handleSpotAt(state: EditorState, pos: number): HandleSpot | undefined {
  if (state.field(viewModeField, false) === 'raw') return undefined;
  const top = topNodeHolding(state, pos);
  if (!top || top.name === 'Table' || top.name === 'FrontMatter') return undefined;
  if (isLedger(state, top.from)) return undefined;
  const lineOf = (at: number) => state.doc.lineAt(at).from;
  if (headingLevel(top.name) !== undefined) {
    return { line: lineOf(top.from), pos, label: 'Select the section, or drag it' };
  }
  if (top.name === 'Blockquote') {
    return { line: lineOf(top.from), pos, label: 'Select the quote, or drag it' };
  }
  if (top.name === 'BulletList' || top.name === 'OrderedList') {
    let item = syntaxTree(state).resolveInner(pos, 1);
    while (item.name !== 'ListItem' && item.parent) item = item.parent;
    if (item.name !== 'ListItem') return undefined;
    // An item alone in its list has nowhere to go: the hint says only what a click does.
    let items = 0;
    for (let child = item.parent?.firstChild; child; child = child.nextSibling) {
      if (child.name === 'ListItem') items++;
    }
    const label = items > 1 ? 'Select the item, or drag it' : 'Select the item';
    return { line: lineOf(item.from), pos, label };
  }
  const first = state.doc.lineAt(top.from);
  if (top.name === 'Paragraph' && PICTURE_LINE.test(first.text) && first.to >= top.to) {
    return undefined;
  }
  return { line: first.from, pos, label: 'Select the block, or drag it' };
}

/** Its hint, after the label's verb: what a click and a drag do, or a click alone. */
function hintOf(target: { label: string }): string {
  const what = target.label.replace(/^Select the (\w+).*$/, '$1');
  if (!target.label.includes('drag')) return `Click to select the ${what}`;
  return `Drag to move the ${what} · click to select it`;
}

/** Adds `target` to the selection: the range from the selection's start or end to the block's. */
function extended(state: EditorState, target: HandleTarget): EditorSelection {
  const { main } = state.selection;
  return EditorSelection.single(Math.min(main.from, target.from), Math.max(main.to, target.to));
}

class Handle {
  readonly dom: HTMLElement;
  private spot: HandleSpot | undefined;
  private readonly view: EditorView;
  private pressed = false;
  /** The line and the document the spot was read for, which a move on the same line reuses. */
  private read: { line: number; doc: Text } | undefined;
  /** The last move's place, read once a frame. */
  private point: { x: number; y: number } | undefined;
  private frame = 0;

  constructor(view: EditorView) {
    this.view = view;
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement('div');
    dom.className = 'rl-block-handle';
    // A pointer's handle: the keys move blocks with ⌥↑ and ⌥↓, and select them as text.
    dom.setAttribute('aria-hidden', 'true');
    dom.append(handleDots());
    dom.hidden = true;
    this.dom = dom;
    view.scrollDOM.append(dom);
    dom.addEventListener('mousedown', this.onPress);
    view.scrollDOM.addEventListener('mousemove', this.onMove);
    view.scrollDOM.addEventListener('mouseleave', this.onLeave);
    view.scrollDOM.addEventListener('mousedown', this.onTextPress);
  }

  /** A press in the text (a selection, a drag of text) puts the handle away until the pointer moves. */
  private readonly onTextPress = (event: MouseEvent) => {
    if (event.target !== this.dom && !this.dom.contains(event.target as Node)) this.hide();
  };

  private readonly onPress = (event: MouseEvent) => {
    const { view, spot } = this;
    if (!spot || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    view.focus();
    // What it picks up, read now: the blocks of the file as it is.
    const target = handleTargetAt(view.state, spot.pos);
    if (!target) return this.hide();
    if (event.shiftKey) {
      view.dispatch({ selection: extended(view.state, target), userEvent: 'select.pointer' });
      return;
    }
    // Nowhere to go: a press selects it, and no ghost follows the pointer.
    if (target.stays) {
      view.dispatch({
        selection: EditorSelection.range(target.from, target.to),
        userEvent: 'select.pointer',
        scrollIntoView: false,
      });
      return;
    }
    this.pressed = true;
    const select = () =>
      view.dispatch({
        selection: EditorSelection.range(target.from, target.to),
        userEvent: 'select.pointer',
        scrollIntoView: false,
      });
    const started = dragBlockAt(
      view,
      { from: target.from, to: target.to },
      event,
      () => {
        this.pressed = false;
        select();
      },
      { lands: target.lands, onEnd: () => (this.pressed = false) },
    );
    if (!started) {
      this.pressed = false;
      select();
    }
  };

  private readonly onMove = (event: MouseEvent) => {
    if (this.pressed || event.buttons) return;
    if (event.target === this.dom || this.dom.contains(event.target as Node)) return;
    this.point = { x: event.clientX, y: event.clientY };
    const win = this.view.dom.ownerDocument.defaultView;
    if (!this.frame && win) this.frame = win.requestAnimationFrame(this.onFrame);
  };

  /** The last move of a frame: the handle for the line under the pointer. */
  private readonly onFrame = () => {
    this.frame = 0;
    const { view, point } = this;
    if (!point || this.pressed) return;
    if (view.state.readOnly || !view.contentDOM.isContentEditable) return this.hide();
    const content = view.contentDOM.getBoundingClientRect();
    // Beside the text too: the margin, where the handle is, names the block on that row.
    if (point.x > content.right) return this.hide();
    const x = Math.max(point.x, content.left + 2);
    const pos = view.posAtCoords({ x, y: point.y }, false);
    const { doc } = view.state;
    const line = doc.lineAt(pos).from;
    if (this.spot && this.read && this.read.line === line && this.read.doc === doc) return;
    this.read = { line, doc };
    const spot = handleSpotAt(view.state, pos);
    if (!spot) return this.hide();
    this.show(spot);
  };

  private readonly onLeave = () => {
    if (!this.pressed) this.hide();
  };

  private show(spot: HandleSpot): void {
    const { dom } = this;
    const same = this.spot && this.spot.line === spot.line && this.spot.label === spot.label;
    this.spot = spot;
    if (!same) dom.title = hintOf(spot);
    // Shown only where there is room for it: `place` hides it where there is none.
    if (this.place()) dom.hidden = false;
  }

  /** Beside the first line of the block, left of the change bars, which are left of the text. */
  place(): boolean {
    const { view, dom, spot } = this;
    if (!spot) return false;
    const coords = view.coordsAtPos(spot.line, 1);
    if (!coords) {
      this.hide();
      return false;
    }
    const box = view.scrollDOM.getBoundingClientRect();
    const textLeft = view.contentDOM.getBoundingClientRect().left;
    const lineHeight = view.lineBlockAt(spot.line).height;
    // As a table's and a picture's handles are: 24 px at 100% text, within the limits (#2357).
    const size = Math.round(HANDLE_SIZE * markScale(view.dom));
    const scaleY = view.scaleY || 1;
    const scaleX = view.scaleX || 1;
    const top = (coords.top - box.top) / scaleY + view.scrollDOM.scrollTop;
    const centred = top + Math.min(lineHeight, coords.bottom - coords.top) / 2 - size / 2;
    const left =
      (textLeft - box.left) / scaleX + view.scrollDOM.scrollLeft - BAR_LEFT - HANDLE_GAP - size;
    // A window with no margin for it (a narrow one, large text) has none, as it has no change bars:
    // it would stand on the text. The selection still drags.
    if (left < 0) {
      this.hide();
      return false;
    }
    dom.style.top = `${Math.max(0, centred)}px`;
    dom.style.left = `${left}px`;
    return true;
  }

  hide(): void {
    this.spot = undefined;
    this.read = undefined;
    this.dom.hidden = true;
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged) {
      if (!this.pressed) this.hide();
    } else if (update.geometryChanged && this.spot) {
      this.view.requestMeasure({ read: () => this.place() });
    }
  }

  destroy(): void {
    if (this.frame) this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
    this.dom.removeEventListener('mousedown', this.onPress);
    this.view.scrollDOM.removeEventListener('mousemove', this.onMove);
    this.view.scrollDOM.removeEventListener('mouseleave', this.onLeave);
    this.view.scrollDOM.removeEventListener('mousedown', this.onTextPress);
    this.dom.remove();
  }
}

// Made once: a theme mounts its styles in the document for good (#2194). Drawn as the object
// handle of a table and a picture is (`.rl-image-move`, "Hairline", #1893).
const HANDLE_THEME = EditorView.baseTheme({
  '.rl-block-handle': {
    position: 'absolute',
    zIndex: '4',
    boxSizing: 'border-box',
    width: markPx(HANDLE_SIZE),
    height: markPx(HANDLE_SIZE),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--rl-ink-2)',
    cursor: 'grab',
    userSelect: 'none',
    WebkitUserSelect: 'none',
  },
  '.rl-block-handle[hidden]': { display: 'none' },
  '.rl-block-handle::before': {
    content: '""',
    position: 'absolute',
    inset: '2px',
    boxSizing: 'border-box',
    border: '1px solid var(--rl-ink-3)',
    borderRadius: '6px',
    backgroundColor: 'var(--rl-card)',
  },
  '.rl-block-handle svg': {
    position: 'relative',
    width: markPx(8),
    height: markPx(12),
    pointerEvents: 'none',
  },
  '.rl-block-handle:hover': { color: 'var(--rl-ink)' },
  '.rl-block-handle:hover::before': {
    backgroundColor: 'var(--rl-pressed)',
    borderColor: 'var(--rl-ink-2)',
  },
  '.rl-block-handle:active': { cursor: 'grabbing', color: 'var(--rl-card)' },
  '.rl-block-handle:active::before': {
    backgroundColor: 'var(--rl-ink-2)',
    borderColor: 'var(--rl-ink-2)',
  },
  '@media print': { '.rl-block-handle': { display: 'none' } },
});

/** The handle beside every block. */
export function blockHandle(): Extension {
  return [ViewPlugin.fromClass(Handle), HANDLE_THEME];
}

/** For tests: the run a target's range names, as a drag of it would move. */
export function runOfTarget(state: EditorState, target: HandleTarget): BlockRun | undefined {
  return blockRunAt(state.doc.toString(), { from: target.from, to: target.to });
}
