// The space between blocks, drawn by their kinds (design: block editing, "What Clean and Redlines
// draw"): padding on the first line of a block, from the theme's tokens, the same whether the file
// has no blank line between the blocks (a paragraph right under a heading), one or three. The
// blank lines themselves are hidden (`blocks/hidden.ts`).

import { language, syntaxTree } from '@codemirror/language';
import type { EditorState, Text } from '@codemirror/state';
import { type Input, type Tree, TreeFragment } from '@lezer/common';
import type { Range as TextRange } from '@redlines/format';
import { openBlock } from '../blocks/open.ts';
import { isGapLine, leafKind, loose } from '../blocks/structure.ts';
import { calloutOf } from './callout.ts';
import type { QuartoBox } from './quarto-callout.ts';
import { parsedField } from '../tracked/field.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/**
 * The text the blocks are read from: the document, or, while an empty paragraph is open, the
 * document with a character in it (`blocks/open.ts`), which has the same lines.
 */
interface Reading {
  doc: Text;
  sliceDoc(from: number, to?: number): string;
  /** Whether line `n` belongs to a break: blank, or markers alone, in the document. */
  gapLine(n: number): boolean;
  /** Whether `pos` is in the ledger. */
  inLedger(from: number, to: number): boolean;
}

/** The document itself as a reading. */
function readingOf(state: EditorState): Reading {
  const ledger = state.field(parsedField, false)?.ledgerRange;
  return {
    doc: state.doc,
    sliceDoc: (from, to) => state.sliceDoc(from, to),
    gapLine: (n) => isGapLine(state, state.doc.line(n)),
    inLedger: (from, to) => !!ledger && from >= ledger.from && to <= ledger.to,
  };
}

/**
 * The space above a block: `block` between blocks, `h1` under a heading 1, `heading` under
 * headings 2 to 6, `item` between the items of a tight list, `loose` between the items of a loose
 * list and between the paragraphs of a quote or an item. Each is a line class, `rl-space-<kind>`.
 */
type Spacing = 'block' | 'h1' | 'heading' | 'item' | 'loose';

/** What the blocks are read from: a reading, its tree, and its positions in the document. */
interface ReadTree {
  reading: Reading;
  tree: Tree;
  /** A position of the reading in the document. */
  back: (pos: number) => number;
  /** A position of the document in the reading. */
  forth: (pos: number) => number;
}

/** A character an empty paragraph holds for its reading: a letter, so that it is a paragraph. */
const HELD = 'x';

/**
 * The blocks as the person sees them: while an empty paragraph is open, read as if it held a
 * character, never from the live text alone, in which an empty paragraph opened in the middle of
 * a list (`- one⏎⏎ ⏎⏎- two`) reads as one loose list (design: block editing, "Spacing and numbers
 * while it is open"). The reading reuses the document's parse where the character changes
 * nothing.
 */
export function readTree(state: EditorState): ReadTree {
  const open = openBlock(state);
  const lang = state.facet(language);
  if (!open || open.line || !lang) {
    const same = (pos: number) => pos;
    return { reading: readingOf(state), tree: syntaxTree(state), back: same, forth: same };
  }
  const at = open.empty.to;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  // The same text, tree and place as the last reading (a selection change, say): the same reading.
  const base = syntaxTree(state);
  const hit = lastRead;
  if (
    hit &&
    hit.docIn === state.doc &&
    hit.base === base &&
    hit.at === at &&
    hit.ledger?.from === ledger?.from &&
    hit.ledger?.to === ledger?.to
  ) {
    return hit.value;
  }
  const doc = state.doc.replace(at, at, state.toText(HELD));
  const fragments = TreeFragment.applyChanges(TreeFragment.addTree(syntaxTree(state)), [
    { fromA: at, toA: at, fromB: at, toB: at + HELD.length },
  ]);
  // Read from the text's own chunks, not a string of all of it (#2176).
  const tree = lang.parser.parse(new TextInput(doc), fragments);
  const back = (pos: number) => (pos > at ? pos - HELD.length : pos);
  const forth = (pos: number) => (pos > at ? pos + HELD.length : pos);
  const reading: Reading = {
    doc,
    sliceDoc: (from, to) => doc.sliceString(from, to),
    gapLine: (n) => n !== state.doc.lineAt(at).number && isGapLine(state, state.doc.line(n)),
    inLedger: (from, to) => !!ledger && back(from) >= ledger.from && back(to) <= ledger.to,
  };
  const value = { reading, tree, back, forth };
  // `gapLine` reads the state's own lines, which the document alone decides.
  lastRead = { docIn: state.doc, base, at, ledger, value };
  return value;
}

/** A text as the parser's input, read a stretch at a time. */
class TextInput implements Input {
  private readonly text: Text;
  constructor(text: Text) {
    this.text = text;
  }
  get length(): number {
    return this.text.length;
  }
  chunk(from: number): string {
    return this.text.sliceString(from, Math.min(this.text.length, from + CHUNK));
  }
  readonly lineChunks = false;
  read(from: number, to: number): string {
    return this.text.sliceString(from, to);
  }
}

/** How much of the text the parser is given at a time. */
const CHUNK = 4096;

/** The last reading made while an empty paragraph was open, and what it was made from. */
let lastRead: {
  docIn: Text;
  base: Tree;
  at: number;
  ledger: TextRange | null | undefined;
  value: ReadTree;
} | null = null;

/** The innermost list item or quote around `node`. */
function containerOf(node: SyntaxNode): SyntaxNode | null {
  for (let up = node.parent; up; up = up.parent) {
    if (up.name === 'ListItem' || up.name === 'Blockquote') return up;
  }
  return null;
}

/** The list item whose first line `node` starts on, if any: the block that is its first. */
function itemStarted(state: Reading, node: SyntaxNode): SyntaxNode | null {
  const line = state.doc.lineAt(node.from).number;
  for (let up = node.parent; up; up = up.parent) {
    if (up.name === 'ListItem') return state.doc.lineAt(up.from).number === line ? up : null;
    if (up.name !== 'Blockquote') return null;
  }
  return null;
}

/** The space between `above` and `block`, the leaf blocks next to each other. */
function spacingOf(
  state: Reading,
  above: SyntaxNode,
  block: SyntaxNode,
  looseness: (list: SyntaxNode) => boolean,
): Spacing {
  if (above.name.startsWith('ATXHeading') || above.name.startsWith('SetextHeading')) {
    return above.name.endsWith('1') ? 'h1' : 'heading';
  }
  const item = itemStarted(state, block);
  const list = item?.parent;
  if (item && list) {
    if (above.from >= list.from) return looseness(list) ? 'loose' : 'item';
    // The first item of a list nested in an item, under that item's text: as its own list is.
    const parent = list.parent;
    if (parent?.name === 'ListItem' && parent.parent && above.from >= parent.from) {
      return looseness(parent.parent) ? 'loose' : 'item';
    }
    return 'block';
  }
  const container = containerOf(block);
  return container && above.from >= container.from ? 'loose' : 'block';
}

/** Whether a leaf block is no block to the person: the ledger, or a line of markers alone. */
function isGap(state: Reading, node: SyntaxNode): boolean {
  if (state.inLedger(node.from, node.to)) return true;
  if (leafKind(node.name) !== 'html') return false;
  const { doc } = state;
  for (let n = doc.lineAt(node.from).number; n <= doc.lineAt(node.to).number; n++) {
    if (!state.gapLine(n)) return false;
  }
  return true;
}

/**
 * Blocks drawn on a tint or as a widget: their first line can't take the space above them, which
 * would be tinted or not drawn, so the last line of the block above takes it, below its text.
 */
const BOXED = new Set(['FencedCode', 'CodeBlock', 'FrontMatter', 'Table']);

/** Whether `leaf` is the first block of an alert (#311): the paragraph that its title starts, drawn
 * as the box's first line, which can't take the space above it either. */
function startsCallout(state: Reading, leaf: SyntaxNode): boolean {
  const quote = leaf.parent;
  if (quote?.name !== 'Blockquote' || !calloutOf(state, quote)) return false;
  return state.doc.lineAt(leaf.from).number === state.doc.lineAt(quote.from).number;
}

/** Where the alert whose box `leaf` is a block of starts (#389): its lines are tinted. Null for a block outside any. */
function boxOf(state: Reading, leaf: SyntaxNode): number | null {
  for (let up = leaf.parent; up; up = up.parent) {
    if (up.name === 'Blockquote' && calloutOf(state, up)) return up.from;
  }
  return null;
}

/** Blocks whose lines are tinted, whatever is around them (code and front matter). */
const TINTED = new Set(['FencedCode', 'CodeBlock', 'FrontMatter']);

/** Where the space between two blocks goes: a line, by its number, and which side of it. */
interface Space {
  line: number;
  spacing: Spacing;
  /** Below the line's text, for a boxed block under it, rather than above. */
  below: boolean;
  /**
   * Outside the box, for a tinted block under another tinted one (#389, #639: an alert under an
   * alert, code or a table under an alert, an alert under code): padding on either would be
   * tinted too and the two boxes would touch. The space is padding on the line that starts the
   * second, which the tint is clipped to leave out.
   */
  apart?: boolean;
  /**
   * Outside the box above, for a table under a tinted block, which has no first line to take the
   * space (#639): padding below the last line of the box above, which the tint is clipped to leave
   * out.
   */
  clip?: boolean;
  /**
   * A table under a table: neither has a line to take the space, so the second table's box takes
   * it above its first row.
   */
  spacer?: boolean;
}

/** The space above each leaf block but the first, given the leaf blocks in document order. */
export function spacings(
  state: Reading,
  leaves: readonly SyntaxNode[],
  quarto: readonly QuartoBox[] = [],
): Space[] {
  const found: Space[] = [];
  const lists = new Map<number, boolean>();
  const looseness = (list: SyntaxNode) => {
    let value = lists.get(list.from);
    if (value === undefined) lists.set(list.from, (value = loose(state, list)));
    return value;
  };
  const { doc } = state;
  // A Quarto callout is a box like an alert's (#1183): the blocks in it are in its box, and the
  // space after it is kept out of its tint, on the last line that is drawn.
  const quartoBox = (node: SyntaxNode) => {
    const line = doc.lineAt(node.from).number;
    return quarto.find((box) => line >= box.open && line <= box.close);
  };
  const boxIn = (node: SyntaxNode): number | null => {
    const box = quartoBox(node);
    return boxOf(state, node) ?? (box ? -box.open : null);
  };
  let above: SyntaxNode | null = null;
  for (const leaf of leaves) {
    if (isGap(state, leaf)) continue;
    // The first block of a Quarto callout's body, under its fence line alone (drawn as its title):
    // no space, as where the fence and the body are one paragraph to the parse, whatever blank lines
    // or lines of markers stand between them (#2268: the opener of text typed there).
    const box = above ? quartoBox(leaf) : undefined;
    if (
      above &&
      box &&
      doc.lineAt(above.from).number === box.open &&
      doc.lineAt(above.to).number === box.open
    ) {
      above = leaf;
      continue;
    }
    if (above) {
      const spacing = spacingOf(state, above, leaf, looseness);
      const boxed = (node: SyntaxNode) => BOXED.has(node.name) || startsCallout(state, node);
      // Tinted: the block's own lines, or the lines of the alert it is in.
      const tinted = (node: SyntaxNode) => TINTED.has(node.name) || boxIn(node) !== null;
      // A block inside the same alert as the one above is in the same box.
      const apartBoxes = boxIn(leaf) !== boxIn(above) || boxIn(leaf) === null;
      const tintedStart = TINTED.has(leaf.name) || startsCallout(state, leaf);
      const apart = apartBoxes && tintedStart && (tinted(above) || above.name === 'Table');
      // Front matter has no last-line rule: the space stays where it was for a table under it.
      const clip =
        apartBoxes && leaf.name === 'Table' && tinted(above) && above.name !== 'FrontMatter';
      const below = !apart && !clip && boxed(leaf) && !boxed(above);
      // Under a table, a table has no line to take the space: the second table's box takes it.
      const spacer = above.name === 'Table' && leaf.name === 'Table';
      found.push({
        line: clip
          ? (quartoBox(above)?.last ?? doc.lineAt(above.to).number)
          : doc.lineAt(below ? above.to : leaf.from).number,
        spacing,
        below,
        ...(apart ? { apart } : {}),
        ...(clip ? { clip } : {}),
        ...(spacer ? { spacer } : {}),
      });
    }
    above = leaf;
  }
  return found;
}
