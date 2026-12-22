// An image file dragged from the sidebar into the document (#681): it lands between blocks, as a
// block of its own, at the gap nearest the pointer, and a line shows which gap that is while the
// pointer is over the text. Dragging in the project's own file is no copy: the link is the
// file's path from the document, which the host works out (`EditorOptions.projectImageLink`).
// Dropping an image into the middle of another block is not what a person wants (#674).

import { ensureSyntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';

/** The drag's data type, set by the sidebar: the absolute path of an image file of the project. */
export const PROJECT_IMAGE_TYPE = 'application/x-redlines-project-image';

/** A place between blocks where a block of its own can go. */
interface BlockGap {
  /** Where the text is written. */
  pos: number;
  /** The line breaks that set the new block apart, written before it and after it. */
  before: string;
  after: string;
  /** The block above it, by its place in `topBlocks`: null at the top of the document. */
  above: number | null;
  /** The block below it, null at the end. */
  below: number | null;
}

/** What starts the ledger, which stands at the end of a file and is never a place for text. */
const LEDGER = /^<!--\s*redlines\b/;

interface Span {
  from: number;
  to: number;
  name: string;
}

/** The top-level blocks a reader sees, and the ledger that ends the file, if it has one. */
function topBlocks(state: EditorState): { blocks: Span[]; ledger: Span | null } {
  const tree = ensureSyntaxTree(state, state.doc.length, 200);
  const blocks: Span[] = [];
  if (!tree) return { blocks, ledger: null };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    blocks.push({ from: node.from, to: node.to, name: node.name });
  }
  const last = blocks.at(-1);
  const isLedger = last !== undefined && LEDGER.test(state.sliceDoc(last.from, last.to));
  return { blocks: isLedger ? blocks.slice(0, -1) : blocks, ledger: isLedger ? last : null };
}

/**
 * The gaps of the document's top-level blocks: before each block, but not above front matter, which
 * has to be the first thing in the file, and after the last. A block of its own is written with
 * a blank line after it where a block follows (the ledger that ends a file counts as one), and with
 * one before it at the end of the document.
 */
export function blockGaps(state: EditorState): BlockGap[] {
  const { blocks, ledger } = topBlocks(state);
  const tail = ledger ? '\n\n' : '';
  if (blocks.length === 0) {
    return [{ pos: ledger?.from ?? 0, before: '', after: tail, above: null, below: null }];
  }
  const gaps: BlockGap[] = [];
  /** Whether a block starts a paragraph of its own: at the top, or after a blank line. */
  const apart = (pos: number) => {
    const line = state.doc.lineAt(pos);
    return line.number === 1 || state.doc.line(line.number - 1).text.trim() === '';
  };
  blocks.forEach((block, index) => {
    if (index === 0 && block.name === 'FrontMatter') return;
    // A block that follows with no blank line between is part of the one above, though the parse
    // may split them (a quote or list under a paragraph, the rest of a paragraph a change's marker
    // made an HTML block of): the image would join it, or cut it in two.
    if (index > 0 && !apart(block.from)) return;
    gaps.push({
      pos: block.from,
      before: '',
      after: '\n\n',
      above: index === 0 ? null : index - 1,
      below: index,
    });
  });
  const last = blocks.length - 1;
  if (ledger) {
    if (apart(ledger.from)) {
      gaps.push({ pos: ledger.from, before: '', after: '\n\n', above: last, below: null });
    }
  } else {
    gaps.push({ pos: blocks[last]!.to, before: '\n\n', after: '', above: last, below: null });
  }
  return gaps;
}

/**
 * The gap nearest after `pos` in the document: the first that starts at it or after it (after the
 * block `pos` is in), or the last one when none does. Where an image put at `pos` would not be drawn
 * (front matter, HTML, a comment, an address), it goes here, on its own line, as near as it can.
 */
export function gapAfter(state: EditorState, pos: number): BlockGap | null {
  const gaps = blockGaps(state);
  return gaps.find((gap) => gap.pos >= pos) ?? gaps.at(-1) ?? null;
}

/** The client y of a gap: between the block above and the one below, at the top or at the bottom. */
function gapY(view: EditorView, gap: BlockGap, blocks: readonly Span[]): number {
  const top = view.documentTop;
  const above = gap.above === null ? null : blocks[gap.above];
  const below = gap.below === null ? null : blocks[gap.below];
  const bottomOf = (block: Span) => top + view.lineBlockAt(block.to).bottom;
  const topOf = (block: Span) => top + view.lineBlockAt(block.from).top;
  if (above && below) return (bottomOf(above) + topOf(below)) / 2;
  if (above) return bottomOf(above) + 2;
  return below ? topOf(below) - 2 : top;
}

/** The gap nearest the client height `y`, and where its line is drawn (client y), or null for none. */
export function nearestGap(view: EditorView, y: number): { gap: BlockGap; y: number } | null {
  const gaps = blockGaps(view.state);
  const { blocks } = topBlocks(view.state);
  let best: { gap: BlockGap; y: number } | null = null;
  for (const gap of gaps) {
    const at = gapY(view, gap, blocks);
    if (best === null || Math.abs(at - y) < Math.abs(best.y - y)) best = { gap, y: at };
  }
  return best;
}

/** The drop lines shown in each editor, with where the pointer was: each is drawn again when the
 * document or its layout changes under a drag that hasn't moved (#2193). */
const shown = new WeakMap<EditorView, Map<HTMLElement, number>>();

/** The line that shows the gap a drag is over, in the editor, until it is hidden. */
export function dropLine(view: EditorView): {
  show(clientY: number): void;
  hide(): void;
} {
  let line: HTMLElement | null = null;
  return {
    show(clientY) {
      if (!line) {
        line = view.dom.ownerDocument.createElement('div');
        line.className = 'rl-drop-line';
        line.setAttribute('aria-hidden', 'true');
        view.dom.append(line);
      }
      let lines = shown.get(view);
      if (!lines) shown.set(view, (lines = new Map()));
      lines.set(line, clientY);
      place(view, line, clientY);
    },
    hide() {
      if (line) shown.get(view)?.delete(line);
      line?.remove();
      line = null;
    },
  };
}

/** Where `line` goes for the gap nearest the client height `y`: null where there is none. */
function measure(view: EditorView, y: number): { top: number; left: number; width: number } | null {
  const near = nearestGap(view, y);
  if (!near) return null;
  const host = view.dom.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  return {
    top: Math.round(near.y - host.top - 1),
    left: Math.round(content.left - host.left),
    width: Math.round(content.width),
  };
}

function put(line: HTMLElement, at: ReturnType<typeof measure>): void {
  line.style.display = at ? '' : 'none';
  if (!at) return;
  line.style.top = `${at.top}px`;
  line.style.left = `${at.left}px`;
  line.style.width = `${at.width}px`;
}

/** Puts `line` at the gap nearest the client height `y`, or hides it where there is none. */
function place(view: EditorView, line: HTMLElement, y: number): void {
  put(line, measure(view, y));
}

/**
 * Draws the drop lines again when the document changes, or its layout does, during a drag: a
 * collaborator's edit, or a save that writes the link of another drop, moves the blocks under a
 * pointer that stays where it was, and the line follows the gap it is nearest now (#2193).
 */
export const dropLinesFollow = ViewPlugin.define((view) => ({
  update(update: ViewUpdate) {
    if (!update.docChanged && !update.geometryChanged && !update.viewportChanged) return;
    const lines = shown.get(view);
    if (!lines?.size) return;
    view.requestMeasure({
      key: dropLinesFollow,
      read: () => [...lines].map(([line, y]) => [line, measure(view, y)] as const),
      write: (placed) => {
        for (const [line, at] of placed) if (line.isConnected) put(line, at);
      },
    });
  },
}));
