// The handle beside every block (#2355): the six-dot handle a table and a picture have, shown in the
// margin left of the change bars while the pointer is over a block. A click selects the block (⇧-click
// adds it to the selection), and a drag moves it as selected blocks are dragged (`drag.ts`): an item
// with what is nested in it, a paragraph, a quote, a code block. A heading's handle takes its section,
// the heading and what is under it up to the next heading of its rank or higher, which lands only
// between sections. A table and a picture keep their own handles, and Plain has none.

import { syntaxTree } from '@codemirror/language';
import { type EditorState, EditorSelection, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { blockRunAt, type BlockGap, type BlockRun } from '@redlines/format';
import { viewModeField } from '../tracked/field.ts';
import { handleDots } from '../preview/handles.ts';
import { BAR_LEFT } from '../tracked/bar-layer.ts';
import { dragBlockAt } from './drag.ts';

/** The handle's size, and the room between it and the change bars, in px. */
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
   * at the end. Every gap of the run otherwise. */
  lands?: (gap: BlockGap) => boolean;
  /** What VoiceOver says and the hint says. */
  label: string;
}

const HEADING = /^(?:ATXHeading(\d)|SetextHeading(\d))$/;

/** A heading's level, or undefined for any other node. */
function headingLevel(name: string): number | undefined {
  const m = HEADING.exec(name);
  return m ? Number(m[1] ?? m[2]) : undefined;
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
    const lands = (gap: BlockGap) => {
      if (gap.after) return true;
      const at = topNodeAt(state, gap.at);
      const rank = at && headingLevel(at.name);
      return rank !== undefined && rank <= level;
    };
    return {
      from: run.textFrom,
      to,
      line: firstLine.from,
      lands,
      label: 'Select the section, or drag it',
    };
  }
  const what = run.kind === 'item' ? 'item' : run.kind === 'quote' ? 'quote' : 'block';
  return {
    from: run.textFrom,
    to: run.to,
    line: firstLine.from,
    label: `Select the ${what}, or drag it`,
  };
}

/** Its hint, after the label's verb: what a click and a drag do. */
function hintOf(target: HandleTarget): string {
  const what = target.label.replace(/^Select the (\w+).*$/, '$1');
  return `Drag to move the ${what} · click to select it`;
}

/** Adds `target` to the selection: the range from the selection's start or end to the block's. */
function extended(state: EditorState, target: HandleTarget): EditorSelection {
  const { main } = state.selection;
  return EditorSelection.single(Math.min(main.from, target.from), Math.max(main.to, target.to));
}

class Handle {
  readonly dom: HTMLElement;
  private target: HandleTarget | undefined;
  private readonly view: EditorView;
  private pressed = false;

  constructor(view: EditorView) {
    this.view = view;
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement('div');
    dom.className = 'rl-block-handle';
    dom.setAttribute('role', 'button');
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
    const { view, target } = this;
    if (!target || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    view.focus();
    if (event.shiftKey) {
      view.dispatch({ selection: extended(view.state, target), userEvent: 'select.pointer' });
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
    const { view } = this;
    if (view.state.readOnly || !view.contentDOM.isContentEditable) return this.hide();
    const content = view.contentDOM.getBoundingClientRect();
    // Beside the text too: the margin, where the handle is, names the block on that row.
    if (event.clientX > content.right) return this.hide();
    const x = Math.max(event.clientX, content.left + 2);
    const pos = view.posAtCoords({ x, y: event.clientY }, false);
    const target = handleTargetAt(view.state, pos);
    if (!target) return this.hide();
    this.show(target);
  };

  private readonly onLeave = () => {
    if (!this.pressed) this.hide();
  };

  private show(target: HandleTarget): void {
    const { dom } = this;
    const same = this.target && this.target.from === target.from && this.target.to === target.to;
    this.target = target;
    if (!same) {
      dom.setAttribute('aria-label', target.label);
      dom.title = hintOf(target);
    }
    // Shown only where there is room for it: `place` hides it where there is none.
    if (this.place()) dom.hidden = false;
  }

  /** Beside the first line of the block, left of the change bars, which are left of the text. */
  place(): boolean {
    const { view, dom, target } = this;
    if (!target) return false;
    const coords = view.coordsAtPos(target.line, 1);
    if (!coords) {
      this.hide();
      return false;
    }
    const box = view.scrollDOM.getBoundingClientRect();
    const textLeft = view.contentDOM.getBoundingClientRect().left;
    const lineHeight = view.lineBlockAt(target.line).height;
    const scaleY = view.scaleY || 1;
    const scaleX = view.scaleX || 1;
    const top = (coords.top - box.top) / scaleY + view.scrollDOM.scrollTop;
    const centred = top + Math.min(lineHeight, coords.bottom - coords.top) / 2 - HANDLE_SIZE / 2;
    const left =
      (textLeft - box.left) / scaleX +
      view.scrollDOM.scrollLeft -
      BAR_LEFT -
      HANDLE_GAP -
      HANDLE_SIZE;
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
    this.target = undefined;
    this.dom.hidden = true;
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged) {
      if (!this.pressed) this.hide();
    } else if (update.geometryChanged && this.target) {
      this.view.requestMeasure({ read: () => this.place() });
    }
  }

  destroy(): void {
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
    width: `${HANDLE_SIZE}px`,
    height: `${HANDLE_SIZE}px`,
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
  '.rl-block-handle svg': { position: 'relative', pointerEvents: 'none' },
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
