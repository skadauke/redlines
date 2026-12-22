// An image file dragged from the sidebar into the document (#681): it lands between blocks, as a
// block of its own, at the gap nearest the pointer, and a line shows which gap that is while the
// pointer is over the text. Dragging in the project's own file is no copy: the link is the
// file's path from the document, which the host works out (`EditorOptions.projectImageLink`).
// Dropping an image into the middle of another block is not what a person wants (#674).

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';

/** The drag's data type, set by the sidebar: the absolute path of an image file of the project. */
export const PROJECT_IMAGE_TYPE = 'application/x-redlines-project-image';

/** A place between blocks where a block of its own can go. */
export interface BlockGap {
  /** Where the text is written. */
  pos: number;
  /** The line breaks that set the new block apart, written before it and after it. */
  before: string;
  after: string;
  /** The block above it, by its place in `topBlocks`: null at the top of the document. */
  above: number | null;
  /** The block below it, null at the end. */
  below: number | null;
  /** In a list item (`itemGap`), not between top-level blocks. */
  item?: true;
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

/** A gap and where its line is drawn: client y, and the client x it starts at, if not the column's. */
export interface NearGap {
  gap: BlockGap;
  y: number;
  left?: number;
}

/** The quote marks and list markers at the start of a line, nested in any order, and the space after. */
const CONTAINERS = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/**
 * The gap in the list item that the client height `y` is over (#2191): under the block of the item
 * the pointer's line is in (its paragraph, or a picture or table of it), the innermost item where
 * they nest, where a picture is that item's own paragraph: after a blank line, at the item's
 * indent (`>` too on the blank line, in a quote). Null where `y` is over no item's line: above a
 * list's first item and below its last, the gap is the list's own, between blocks.
 */
function itemGap(view: EditorView, y: number): NearGap | null {
  const { state } = view;
  const height = y - view.documentTop;
  const block = view.lineBlockAtHeight(height);
  if (height < block.top || height > block.bottom) return null;
  const line = state.doc.lineAt(block.from);
  // A blank line, or one of a quote's `>` alone, is between blocks.
  if (/^[\s>]*$/.test(line.text)) return null;
  // Parsed as far as the line once, not at each move of the pointer: the drag waits on nothing.
  const parsed = syntaxTree(state);
  const tree = parsed.length >= line.to ? parsed : (ensureSyntaxTree(state, line.to, 50) ?? parsed);
  let child = null;
  let item = null;
  for (let node = tree.resolveInner(line.to, -1); node.parent; node = node.parent) {
    if (node.name === 'ListItem') {
      item = node;
      break;
    }
    child = node;
  }
  if (!item) return null;
  // Under code, HTML or a table in an item, or over a line the parse hasn't reached, the gap is
  // the list's own: a picture there would be read as the block's text.
  if (child && /Code|HTML|Table|Comment/.test(child.name)) return null;
  if (!child || child.name === 'ListMark') {
    // An empty item: the picture is its text, on its marker's line.
    const pos = state.doc.lineAt(item.from).to;
    const gap: BlockGap = {
      pos,
      before: /[ \t]$/.test(state.sliceDoc(pos - 1, pos)) ? '' : ' ',
      after: '',
      above: null,
      below: null,
      item: true,
    };
    return {
      gap,
      y: view.documentTop + view.lineBlockAt(pos).bottom + 2,
      left: view.coordsAtPos(pos)?.left,
    };
  }
  // Above a list's first line, in the room the list keeps above it, is the gap before the list
  // (between two lists, the gap between them): the item is under the pointer from its text down.
  let top = item;
  while (top.parent && top.parent.parent) top = top.parent;
  if (state.doc.lineAt(top.from).number === line.number) {
    const text = view.coordsAtPos(line.from + /^[ \t>]*/.exec(line.text)![0].length, 1);
    if (text && y < text.top) return null;
  }
  // The item's text starts after its marker and the spaces after it (one, where more than four
  // would make the text code); a task's box is its text.
  const mark = item.firstChild;
  if (!mark || mark.name !== 'ListMark') return null;
  const first = state.doc.lineAt(item.from);
  const spaces = /^[ \t]*/.exec(state.sliceDoc(mark.to, first.to))![0].length;
  const start = mark.to + (spaces >= 1 && spaces <= 4 ? spaces : 1);
  const prefix = CONTAINERS.exec(state.sliceDoc(first.from, start))![0]
    .replace(/[-+*]|\d{1,9}[.)]/g, (m) => ' '.repeat(m.length))
    .padEnd(start - first.from, ' ');
  const blank = prefix.trimEnd();
  // The end of the block the pointer is over; past an empty item's marker, its line.
  const end = child.name === 'ListMark' ? first.to : state.doc.lineAt(child.to).to;
  const endLine = state.doc.lineAt(end);
  const next = endLine.number < state.doc.lines ? state.doc.line(endLine.number + 1) : null;
  const follows = next !== null && next.text.trim() !== '' && next.text.trim() !== blank;
  const gap: BlockGap = {
    pos: end,
    before: `\n${blank}\n${prefix}`,
    // What follows on the next line is set apart by a blank line too.
    after: follows ? `\n${blank}` : '',
    above: null,
    below: null,
    item: true,
  };
  const at = Math.min(start, first.to);
  return {
    gap,
    y: view.documentTop + view.lineBlockAt(end).bottom + 2,
    left: view.coordsAtPos(at)?.left ?? undefined,
  };
}

/**
 * The gap nearest the client height `y`, and where its line is drawn: in the list item the pointer
 * is over (`itemGap`), or else the gap between top-level blocks nearest it. Null for none.
 */
export function nearestGap(
  view: EditorView,
  y: number,
  usable: (gap: BlockGap) => boolean = () => true,
): NearGap | null {
  const inItem = itemGap(view, y);
  // An item's gap that can't be written as it is goes to the list's own, as before (#2260).
  if (inItem && usable(inItem.gap)) return inItem;
  const gaps = blockGaps(view.state);
  const { blocks } = topBlocks(view.state);
  let best: NearGap | null = null;
  for (const gap of gaps) {
    const at = gapY(view, gap, blocks);
    if (best === null || Math.abs(at - y) < Math.abs(best.y - y)) best = { gap, y: at };
  }
  return best;
}

/** Where a drop line goes: the gap's client height, and where its line starts in a list item. */
type LinePlace = { y: number; left?: number | undefined } | null;

/** The drop lines shown in each editor, each with how to find its gap again: each is drawn again
 * when the document or its layout changes under a drag that hasn't moved (#2193). */
const shown = new WeakMap<EditorView, Map<HTMLElement, () => LinePlace>>();

/** The line that shows the gap a drag is over, in the editor, until it is hidden. `find` gives
 * the gap again, for the pointer where it is, when the document changes under it. */
export function dropLine(view: EditorView): {
  show(clientY: number, clientLeft?: number, find?: () => LinePlace): void;
  hide(): void;
} {
  let line: HTMLElement | null = null;
  return {
    show(clientY, clientLeft, find) {
      if (!line) {
        line = view.dom.ownerDocument.createElement('div');
        line.className = 'rl-drop-line';
        line.setAttribute('aria-hidden', 'true');
        view.dom.append(line);
      }
      let lines = shown.get(view);
      if (!lines) shown.set(view, (lines = new Map<HTMLElement, () => LinePlace>()));
      if (find) lines.set(line, find);
      else lines.delete(line);
      followScrolls(view, lines.size > 0);
      put(line, measure(view, { y: clientY, left: clientLeft }));
    },
    hide() {
      const lines = shown.get(view);
      if (line) lines?.delete(line);
      followScrolls(view, (lines?.size ?? 0) > 0);
      line?.remove();
      line = null;
    },
  };
}

/** The scroll listener of each editor whose drop lines follow a scroll, while a line is shown: a
 * wheel or a trackpad moves the blocks under a still pointer, and may leave CodeMirror's viewport
 * as it was (#2313). */
const scrolls = new WeakMap<EditorView, () => void>();

function followScrolls(view: EditorView, on: boolean): void {
  const doc = view.dom.ownerDocument;
  const listening = scrolls.get(view);
  if (on && !listening) {
    const listener = () => placeAgain(view);
    scrolls.set(view, listener);
    doc.addEventListener('scroll', listener, { capture: true, passive: true });
  } else if (!on && listening) {
    scrolls.delete(view);
    doc.removeEventListener('scroll', listening, { capture: true });
  }
}

/** Where a line goes, in the editor's own coordinates, for `place`: null where it is hidden. */
function measure(
  view: EditorView,
  place: LinePlace,
): { top: number; left: number; width: number } | null {
  if (!place) return null;
  const host = view.dom.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  // In a list item, from the item's text: the line shows the picture goes in the item.
  const left = Math.max(content.left, Math.min(place.left ?? content.left, content.right));
  return {
    top: Math.round(place.y - host.top - 1),
    left: Math.round(left - host.left),
    width: Math.round(content.right - left),
  };
}

function put(line: HTMLElement, at: ReturnType<typeof measure>): void {
  line.style.display = at ? '' : 'none';
  if (!at) return;
  line.style.top = `${at.top}px`;
  line.style.left = `${at.left}px`;
  line.style.width = `${at.width}px`;
}

/**
 * Draws the drop lines again when the document changes, or its layout does, during a drag: a
 * collaborator's edit, or a save that writes the link of another drop, moves the blocks under a
 * pointer that stays where it was, and the line follows the gap it is nearest now (#2193).
 */
export const dropLinesFollow = ViewPlugin.define((view) => ({
  update(update: ViewUpdate) {
    if (!update.docChanged && !update.geometryChanged && !update.viewportChanged) return;
    placeAgain(view);
  },
  destroy() {
    followScrolls(view, false);
  },
}));

/** Measures every drop line shown in `view` again, at the gap it finds now. */
function placeAgain(view: EditorView): void {
  const lines = shown.get(view);
  if (!lines?.size) return;
  view.requestMeasure({
    key: dropLinesFollow,
    read: () => [...lines].map(([line, find]) => [line, measure(view, find())] as const),
    write: (placed) => {
      for (const [line, at] of placed) if (line.isConnected) put(line, at);
    },
  });
}
