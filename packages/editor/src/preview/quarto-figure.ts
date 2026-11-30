// A figure's caption in a pandoc file (#1585): an image with an id of its own, `{#fig-sketch}`, on a
// line of its own is a figure, and Quarto prints its alt text as the caption under it, "Figure 1:
// A pencil sketch". It is drawn so: the picture, then its label and its words, small and quiet as a
// table's caption is (quarto-table-caption.ts), centered under the picture, with the attributes as
// the chip a heading's are (#1170).
//
// The words are the alt text, and they stay text of the document, in the line: the caret goes in
// them and typing edits them where they are, with the picture still drawn. The picture stands for
// `![`, the rest of the syntax (`](sketch.png)`) is hidden, and the attributes are the chip, whose
// press puts the caret in them, which shows the whole image's source as any caret in an image's
// syntax does. The preview draws all of this but the label (decorations.ts); the label is numbered
// as the references to it are, so it is drawn here, again whenever the text changes.

import { syntaxTree } from '@codemirror/language';
import {
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { dialectFacet } from '../dialect.ts';
import { type ImageElement, imageAt, imageOfNode } from '../image-size.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { aloneInItsLine, selectionInside } from './image.ts';
import { includeTextsField } from './include-texts.ts';
import { CAPTION_LABEL, CAPTION_TEXT } from './quarto-table-caption.ts';
import { labelOf } from './quarto-refs.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** An attribute block that holds a figure's id: `{#fig-sketch width=50%}`. */
const FIGURE_ID = /\{[^}\n]*?#(fig-[\w][\w:.-]*)(?<![:.-])[^}\n]*\}/;

/** A figure: an image with an id, and the places of its caption and its attributes. */
export interface Figure {
  /** The id, `fig-sketch`. */
  id: string;
  /** The caption's words: the alt text, between `![` and `](`. */
  words: { from: number; to: number };
  /** Where the attribute block starts, the `{`: what says which figure carries a label. */
  at: number;
  /**
   * What follows the words, which is hidden and stands as the chip: `](sketch.png){#fig-sketch}`,
   * from the closing bracket to the end of the attribute block, and what the block holds
   * (`#fig-sketch width=50%`).
   */
  tail: { from: number; to: number; inner: string };
}

/** What the source holds from the start of a figure's tail to the text of its attributes. */
export const FIGURE_LEAD = /^\]\([^\n]*?\)\{[ \t]*/;

/**
 * The figure that an `Image` node is, or null: in a pandoc file, written as Markdown, with an id of
 * its own that starts `fig-`, on a line of its own (pandoc makes a figure of an image that is alone
 * in its paragraph), and not in a table cell.
 */
export function figureOf(state: EditorState, node: SyntaxNode, image: ImageElement): Figure | null {
  if (node.name !== 'Image' || !image.pandoc || image.form !== 'markdown' || image.inTable) {
    return null;
  }
  const { block } = image;
  const id = block === null ? undefined : FIGURE_ID.exec(block)?.[1];
  if (block === null || id === undefined || !aloneInItsLine(state, image)) return null;
  const [open, close] = node.getChildren('LinkMark');
  if (!open || !close) return null;
  return {
    id,
    words: { from: open.to, to: close.from },
    at: node.to,
    tail: { from: close.from, to: node.to + block.length, inner: block.slice(1, -1).trim() },
  };
}

/** Whether a figure is drawn as a caption now: its source isn't showing, and it isn't in the ledger. */
export function figureDrawn(state: EditorState, image: ImageElement, figure: Figure): boolean {
  if (selectionInside(state, image.from, image.to, figure.words)) return false;
  const ledger = state.field(parsedField).ledgerRange;
  return !(ledger && image.from < ledger.to && image.to > ledger.from);
}

/** The figure's label, "Figure 1: ", drawn before its words. */
class LabelWidget extends WidgetType {
  readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }

  override eq(other: LabelWidget): boolean {
    return other.text === this.text;
  }

  override toDOM(): HTMLElement {
    const label = document.createElement('span');
    label.className = 'rl-figure-label';
    label.textContent = this.text;
    return label;
  }

  // A press on it is the editor's, which puts the caret at the nearest place: the words' start.
  override ignoreEvent(): boolean {
    return false;
  }
}

/** The labels of the figures that are drawn near the window. */
function draw(view: EditorView): DecorationSet {
  const { state } = view;
  if (state.facet(dialectFacet) !== 'pandoc') return Decoration.none;
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        if (ref.name !== 'Image' || seen.has(ref.from)) return;
        seen.add(ref.from);
        const image = imageOfNode(state, ref.node);
        const figure = image && figureOf(state, ref.node, image);
        if (!image || !figure || !figureDrawn(state, image, figure)) return;
        // A duplicate of an id is no label's: the first figure with it is.
        const label = labelOf(state, figure.id, figure.at);
        if (label === undefined) return;
        // A caption with no words is its label alone, with no colon after it.
        const text = figure.words.from < figure.words.to ? `${label}: ` : label;
        ranges.push(
          Decoration.widget({ widget: new LabelWidget(text), side: -1 }).range(figure.words.from),
        );
      },
    });
  }
  return Decoration.set(ranges, true);
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = draw(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        // The parse that reached further, or an include that read in.
        syntaxTree(update.state) !== syntaxTree(update.startState) ||
        update.startState.field(includeTextsField, false) !==
          update.state.field(includeTextsField, false) ||
        update.startState.facet(dialectFacet) !== update.state.facet(dialectFacet) ||
        update.startState.field(viewModeField, false) !== update.state.field(viewModeField, false)
      ) {
        this.decorations = draw(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * The figure whose syntax a Backspace (or, `forward`, a Delete) with the caret at `pos` would take a
 * piece of, or null. The picture stands for `![` before the words and the tail stands after them,
 * each a unit that the caret steps over, so a key at the edge of one would leave the rest as broken
 * text, and a figure drawn so never loses a piece of itself.
 */
function figureAtEdge(state: EditorState, pos: number, forward: boolean): ImageElement | null {
  if (state.facet(dialectFacet) !== 'pandoc' || state.field(viewModeField, false) === 'raw') {
    return null;
  }
  const image = imageAt(state, pos);
  if (!image) return null;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(image.from + 1, 1);
  while (node && node.name !== 'Image') node = node.parent;
  const figure = node && figureOf(state, node, image);
  if (!figure || !figureDrawn(state, image, figure)) return null;
  const edge = forward
    ? pos === image.from || pos === figure.words.to
    : pos === figure.words.from || pos === image.to;
  return edge ? image : null;
}

/** The key that selects the figure, which is drawn selected, instead of taking a piece of it. */
function selectFigure(forward: boolean): (view: EditorView) => boolean {
  return (view) => {
    const { selection } = view.state;
    if (selection.ranges.length > 1 || !selection.main.empty) return false;
    const image = figureAtEdge(view.state, selection.main.head, forward);
    if (!image) return false;
    view.dispatch({
      selection: EditorSelection.range(image.from, image.to),
      scrollIntoView: true,
      userEvent: 'select',
    });
    return true;
  };
}

/** Backspace and Delete at the edge of a figure's picture or its tail select the whole figure. */
const figureKeys = Prec.highest(
  keymap.of([
    { key: 'Backspace', run: selectFigure(false) },
    { key: 'Delete', run: selectFigure(true) },
  ]),
);

/** The caption of a figure as a table's is: its picture's line is centered, its words small and quiet. */
const theme = EditorView.baseTheme({
  '.rl-figure': { textAlign: 'center' },
  '.rl-figure-words, .rl-figure-label': CAPTION_TEXT,
  '.rl-figure-label': CAPTION_LABEL,
  // The chip follows the words as a table caption's does, whose source has a space before it.
  '.rl-figure .rl-attr-chip': { marginLeft: '0.4em' },
});

/** The label of a figure's caption, in a pandoc file. */
export function quartoFigureCaptions(): Extension {
  return [plugin, theme, figureKeys];
}
