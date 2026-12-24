// A picture's caption and attributes in a pandoc file (#1585, #1586). An image on a line of its own
// that is written with an attribute block, `![A pencil sketch](sketch.png){#fig-sketch width=60%}`,
// is drawn as its picture with the block as a chip after it, in the grays of a heading's chip
// (#1170): the id where the block has one, else its first attribute. A press on the chip opens just
// the braces, as source at the body's size, with the picture still drawn, and a caret in them or
// beside them keeps them open.
//
// An id that starts `fig-` makes the picture a figure, and Quarto prints its alt text as the caption
// under it, "Figure 1: A pencil sketch". It is drawn so: the label and the words, small and quiet as a
// table's caption is (quarto-table-caption.ts), centered under the picture, and the chip after them.
// The words are the alt text, and they stay text of the document, in the line: the caret goes in them
// and typing edits them where they are, with the picture still drawn.
//
// The picture stands for `![` in a figure, and for `![alt](src)` in a picture with no caption; what
// is left of the syntax, `](sketch.png)`, is hidden. The preview draws all of this but the label
// (decorations.ts); the label is numbered as the references to it are, so it is drawn here, again
// whenever the text changes.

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
import { figureId, type ImageElement, imageAt, imageOfNode, readBlock } from '../image-size.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { aloneInItsLine, selectionInside } from './image.ts';
import { includeTextsField } from './include-texts.ts';
import { CAPTION_LABEL, CAPTION_TEXT } from './quarto-table-caption.ts';
import { labelOf } from './quarto-refs.ts';
import { drawnRanges } from './drawn-ranges.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** A picture with an attribute block, and the places of what is drawn of it. */
export interface Picture {
  image: ImageElement;
  /** The attribute block, braces included, and what its chip says: the id, else the first attribute. */
  attrs: { from: number; to: number; chip: string };
  /** A figure's caption: its id, and its words, the alt text between `![` and `](`; null in no figure. */
  figure: { id: string; words: { from: number; to: number } } | null;
}

/** What a chip says of an attribute block: the first id it holds, else its first attribute. */
function chipOf(block: string): string {
  const { tokens } = readBlock(block);
  return tokens.find((token) => /^#[^\s#]/.test(token)) ?? tokens[0] ?? '';
}

/**
 * The picture that an `Image` node is, or null: in a pandoc file, written as Markdown, on a line of
 * its own (pandoc makes a figure of an image that is alone in its paragraph) with an attribute block
 * that holds something, and not in a table cell. It is a figure when the block has an id that
 * starts `fig-`.
 */
export function pictureOf(
  state: EditorState,
  node: SyntaxNode,
  image: ImageElement,
): Picture | null {
  if (node.name !== 'Image' || !image.pandoc || image.form !== 'markdown' || image.inTable) {
    return null;
  }
  const { block } = image;
  if (block === null || !aloneInItsLine(state, image)) return null;
  const chip = chipOf(block);
  if (chip === '') return null;
  const attrs = { from: node.to, to: node.to + block.length, chip };
  const id = figureId(image);
  if (id === null) return { image, attrs, figure: null };
  const [open, close] = node.getChildren('LinkMark');
  if (!open || !close) return null;
  return { image, attrs, figure: { id, words: { from: open.to, to: close.from } } };
}

/**
 * Where a caret may be without the whole of the image's source showing (`selectionInside`): from
 * the start of a figure's words, or of a picture's attributes, to the end of the line.
 */
export function drawnFrom(picture: Picture): { from: number; to: number } {
  return {
    from: picture.figure ? picture.figure.words.from : picture.attrs.from,
    to: picture.image.to,
  };
}

/** Whether a picture is drawn as it is here now: it isn't in the ledger, and no caret is in its syntax. */
export function pictureDrawn(state: EditorState, picture: Picture): boolean {
  const { image } = picture;
  if (selectionInside(state, image.from, image.to, drawnFrom(picture))) return false;
  const ledger = state.field(parsedField).ledgerRange;
  return !(ledger && image.from < ledger.to && image.to > ledger.from);
}

/**
 * Whether the attributes are open, as source: an end of the selection is in the braces or at either
 * edge of them, which is where the caret arrives by the keys, and where a press on the chip puts it.
 * A picture that is selected whole (a click on it) is outlined, with its handles, and stays closed.
 */
export function attrsOpen(state: EditorState, picture: Picture): boolean {
  const { from, to } = picture.attrs;
  const { image } = picture;
  return state.selection.ranges.some((range) => {
    if (range.from === image.from && range.to === image.to) return false;
    return (range.from >= from && range.from <= to) || (range.to >= from && range.to <= to);
  });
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
  for (const { from, to } of drawnRanges(view)) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        if (ref.name !== 'Image' || seen.has(ref.from)) return;
        seen.add(ref.from);
        const image = imageOfNode(state, ref.node);
        const picture = image && pictureOf(state, ref.node, image);
        if (!picture?.figure || !pictureDrawn(state, picture)) return;
        // A duplicate of an id is no label's: the first figure with it is.
        const label = labelOf(state, picture.figure.id, picture.attrs.from);
        if (label === undefined) return;
        // A caption with no words is its label alone, with no colon after it.
        const { words } = picture.figure;
        const text = words.from < words.to ? `${label}: ` : label;
        ranges.push(
          Decoration.widget({ widget: new LabelWidget(text), side: -1 }).range(words.from),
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
 * The picture whose syntax a Backspace (or, `forward`, a Delete) with the caret at `pos` would take a
 * piece of, or null. The picture, and a figure's `](sketch.png)`, are each a unit that the caret
 * steps over, so a key at the edge of one would leave the rest as broken text, and a picture drawn
 * so never loses a piece of itself. (In the open braces the keys are the text's.)
 */
function pictureAtEdge(state: EditorState, pos: number, forward: boolean): ImageElement | null {
  if (state.facet(dialectFacet) !== 'pandoc' || state.field(viewModeField, false) === 'raw') {
    return null;
  }
  const image = imageAt(state, pos);
  if (!image) return null;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(image.from + 1, 1);
  while (node && node.name !== 'Image') node = node.parent;
  const picture = node && pictureOf(state, node, image);
  if (!picture || !pictureDrawn(state, picture)) return null;
  const { figure, attrs } = picture;
  // Where a unit ends (a Backspace takes it) and where one starts (a Delete takes it).
  const ends = figure ? [figure.words.from, attrs.from] : [attrs.from];
  const starts = figure ? [image.from, figure.words.to] : [image.from];
  return (forward ? starts : ends).includes(pos) ? image : null;
}

/** The key that selects the picture, which is drawn selected, instead of taking a piece of it. */
function selectPicture(forward: boolean): (view: EditorView) => boolean {
  return (view) => {
    const { selection } = view.state;
    if (selection.ranges.length > 1 || !selection.main.empty) return false;
    const image = pictureAtEdge(view.state, selection.main.head, forward);
    if (!image) return false;
    view.dispatch({
      selection: EditorSelection.range(image.from, image.to),
      scrollIntoView: true,
      userEvent: 'select',
    });
    return true;
  };
}

/** Backspace and Delete at the edge of a picture's units select the whole picture. */
const pictureKeys = Prec.highest(
  keymap.of([
    { key: 'Backspace', run: selectPicture(false) },
    { key: 'Delete', run: selectPicture(true) },
  ]),
);

/**
 * The caption of a figure as a table's is: its line is centered, its words small and quiet. The
 * chip, and the braces when they are open, follow them as a table caption's do, whose source has a
 * space before them.
 */
const theme = EditorView.baseTheme({
  // A figure is centered, as Quarto prints one; a picture with attributes alone stands where any
  // picture does, at the left, with its chip after it (#1866). The line's own size and gray, as a
  // table caption's line has, so that a formula, a code span or a link in the words is the size it
  // is in a table's (the picture's sizes are all in px).
  '.rl-figure': { ...CAPTION_TEXT, textAlign: 'center' },
  '.rl-figure-label': CAPTION_LABEL,
  '.rl-figure .rl-attr-chip': { marginLeft: '0.4em' },
  '.rl-figure .rl-attr-source': { marginLeft: '0.5em' },
});

/** The label of a figure's caption, and the keys of a picture's units, in a pandoc file. */
export function quartoFigureCaptions(): Extension {
  return [plugin, theme, pictureKeys];
}
