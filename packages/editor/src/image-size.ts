// An image's size and alignment (#526, format §3.5, "Image size"). Markdown's `![alt](src)` has no
// size, so the first size an image is given turns it into an HTML `<img>` tag with a `width`, and
// giving it back its own size turns the tag into `![alt](src)` again, when nothing else in the tag
// would be lost. The same goes for the alignment, an `align` of `center` or `right` (the left is
// where an image alone in its line stands, as GitHub and every other reader draw one with no
// alignment, and is the absence of the attribute, #1866).
//
// A change of size is a change of the whole image's text: with Track Changes on the editing rules
// write it as a substitution of the image, which is how they take any change to atomic content
// (format §3.5), and one Undo takes it back.

import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { Facet, type EditorState, Transaction } from '@codemirror/state';
import { ownReplacement, payloadMarksOf, type MarkRange } from '@redlines/format';
import type { EditorView } from '@codemirror/view';
import { dialectFacet } from './dialect.ts';
import { destination } from './images.ts';
import { labelKey, referenceDefinition, referenceLabel } from './reference-definitions.ts';
import { fileText } from './line-breaks.ts';
import { joinsNewestStep } from './history/index.ts';
import {
  askAccept,
  askUntrackedEdit,
  untrackedAnswerAnnotation,
  untrackedTitle,
} from './tracked/ask.ts';
import { authorFacet, parsedField, trackedEditAnnotation } from './tracked/field.ts';
import { acceptChoices, contextFor, refusedEditEffect, trackingField } from './tracked/typing.ts';

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

export { dialectFacet };

/**
 * A pandoc attribute block right after an image, `{width=50%}`: `{`, anything but braces, angle
 * brackets and line breaks, `}`. The same text the format library keeps as one with the image.
 */
const ATTRIBUTE_BLOCK = /^\{[^{}<>\r\n]*\}/;

/** The tokens of an attribute block's inside: `width=50%`, `.class`, `#id`, `key="a b"`. */
const TOKEN = /(?:[^\s"'=]+=(?:"[^"]*"|'[^']*'|\S*)|"[^"]*"|'[^']*'|\S+)/g;

/** Where an image is placed in its line. */
export type ImageAlign = 'left' | 'center' | 'right';

/** One attribute of an `<img>` tag: its name in lowercase, its value read, and its text. */
interface Attribute {
  name: string;
  /** The value with its quotes taken off and its character references read; null for none. */
  value: string | null;
  /** The attribute as it is written, kept when the attribute stays as it was. */
  source: string;
}

/** An image in the document, as a Markdown image or as an `<img>` tag. */
export interface ImageElement {
  /** The range of the image's text: `![alt](src)` or the tag. */
  from: number;
  to: number;
  form: 'markdown' | 'tag';
  /** A Markdown image of a pandoc file with its attribute block, as written (`{width=50%}`). */
  block: string | null;
  /** A Markdown image's own text, without its attribute block; null in a GitHub file. */
  base: string | null;
  /** The file is pandoc's (`.qmd`, `.Rmd`), where a size is written `{width=}`. */
  pandoc: boolean;
  src: string;
  alt: string;
  title: string | null;
  /** The width in px as written, or null for none or one that isn't a number of pixels. */
  width: number | null;
  /** The width as written, when it isn't a number of pixels (`50%`). */
  widthText: string | null;
  align: ImageAlign;
  /** For a tag, its attributes; empty for a Markdown image. */
  attributes: Attribute[];
  /** The image is in a table cell, where a `|` in a value would end the cell. */
  inTable: boolean;
  /**
   * A reference-style image's address, where its definition writes it (`[pic]: picture.png`), which
   * other images may use too: a command that would write its address or its size is disabled
   * (`IMAGE_IN_DEFINITION`). Absent for an image whose text holds its address.
   */
  definition?: { from: number; to: number };
}

/** Why an image whose address is in a link definition has no size, alignment or crop (#1849). */
export const IMAGE_IN_DEFINITION =
  'This picture’s address is in a link definition, which other pictures may share. Write the address in the picture, as ![alt](address), to change its size, alignment or crop.';

/** A change to the document's text. */
interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Text with its character references read: `&amp;`, `&#38;` and `&#x26;`. */
function readReferences(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g,
    (all: string, dec?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name] ?? all;
      const code = dec ? Number(dec) : parseInt(hex ?? '', 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
}

/** Text as an attribute value in double quotes. */
function escapeAttribute(text: string, inTable: boolean): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  // A pipe in a table cell would end it, as a character reference it doesn't.
  return inTable ? escaped.replace(/\|/g, '&#124;') : escaped;
}

/** Whether `node` is in a table. */
function inTableOf(node: SyntaxNode): boolean {
  for (let up: SyntaxNode | null = node; up; up = up.parent) if (up.name === 'Table') return true;
  return false;
}

/** The ASCII punctuation that a backslash in front of makes literal in Markdown. */
const ESCAPABLE = /\\([!-/:-@[-`{-~])/g;

/**
 * An image's destination, alt text or title as the document writes it, read as text: in one pass,
 * so that what a backslash made literal (`\&amp;`) is not read as a character reference.
 */
export function readMarkdown(written: string): string {
  let text = '';
  let last = 0;
  for (const escape of written.matchAll(ESCAPABLE)) {
    text += readReferences(written.slice(last, escape.index)) + escape[1];
    last = escape.index + escape[0].length;
  }
  return text + readReferences(written.slice(last));
}

const TAG = /^<img((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>$/i;
/**
 * A lone tag's block that a change's closer on the next line ends: the tag is the first group. The
 * closer's line starts with what its container gives every line: a list item's indent, a quote's
 * marks.
 */
const TAG_CLOSER =
  /^([^\n]*)\n[ \t>]*<!--\/[bcdfghjkmnpqrstvwxz][bcdfghjkmnpqrstvwxz2-9]{3}-->\s*$/;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** The attributes of an `<img>` tag as it is written, or null when `text` is no one whole tag. */
export function readTag(text: string): Attribute[] | null {
  const match = TAG.exec(text.trim());
  if (!match) return null;
  const attributes: Attribute[] = [];
  for (const found of (match[1] ?? '').matchAll(ATTRIBUTE)) {
    const value = found[2] ?? found[3] ?? found[4];
    attributes.push({
      name: found[1]!.toLowerCase(),
      value: value === undefined ? null : readReferences(value),
      source: found[0],
    });
  }
  return attributes;
}

const valueOf = (attributes: readonly Attribute[], name: string) =>
  attributes.find((attribute) => attribute.name === name)?.value ?? null;

/** A width attribute: a number of pixels (`200`, `200px`) or something else, such as `50%`. */
export function readWidth(value: string | null): { width: number | null; text: string | null } {
  if (value === null) return { width: null, text: null };
  const pixels = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value);
  if (pixels && Number(pixels[1]) > 0) return { width: Math.round(Number(pixels[1])), text: null };
  return { width: null, text: value.trim() || null };
}

/** The alignment an `align` says: centered or at the right; any other value, and none, is the left. */
function readAlign(value: string | null): ImageAlign {
  const align = value?.trim().toLowerCase();
  return align === 'center' || align === 'right' ? align : 'left';
}

/** The width and the height of an attribute block, as written, and its other tokens. */
export function readBlock(block: string): { width: string | null; tokens: string[] } {
  const tokens = [...block.slice(1, -1).matchAll(TOKEN)].map((found) => found[0]);
  const width = tokens.find((token) => /^width=/i.test(token));
  return {
    width: width === undefined ? null : width.slice(6).replace(/^(["'])(.*)\1$/, '$2'),
    tokens,
  };
}

/**
 * The pandoc attribute block that `text` starts with (`{#fig-x width=50%}`), as the editor reads
 * one after an image: its length, and its width as written (`50%`, `300`); null where none starts it.
 */
export function attributeBlockOf(text: string): { length: number; width: string | null } | null {
  const block = ATTRIBUTE_BLOCK.exec(text)?.[0];
  return block === undefined ? null : { length: block.length, width: readBlock(block).width };
}

/** An attribute block that holds a figure's id: `{#fig-sketch width=50%}`. */
export const FIGURE_BLOCK = /\{[^}\n]*?#(fig-[\w][\w:.-]*)(?<![:.-])[^}\n]*\}/;

/**
 * The id of the figure a Markdown image of a pandoc file is when it stands alone in its line: its
 * attribute block has an id that starts `fig-` (`{#fig-sketch}`). Null for any other image.
 */
export function figureId(image: ImageElement): string | null {
  if (!image.pandoc || image.form !== 'markdown' || image.inTable || image.block === null) {
    return null;
  }
  return FIGURE_BLOCK.exec(image.block)?.[1] ?? null;
}

/** A tag's image, from the tag's attributes. */
function tagImage(
  from: number,
  to: number,
  attributes: Attribute[],
  inTable: boolean,
  pandoc: boolean,
): ImageElement | null {
  const src = valueOf(attributes, 'src');
  if (!src) return null;
  const { width, text } = readWidth(valueOf(attributes, 'width'));
  return {
    from,
    to,
    form: 'tag',
    block: null,
    base: null,
    pandoc,
    src,
    alt: valueOf(attributes, 'alt') ?? '',
    title: valueOf(attributes, 'title'),
    width,
    widthText: text,
    align: readAlign(valueOf(attributes, 'align')),
    attributes,
    inTable,
  };
}

/** The image that a node is: an `Image`, an `<img>` tag, or a block that is no more than one. */
/**
 * A reference-style image (`![alt][label]`, `![alt][]`, `![alt]`) whose label a definition gives a
 * destination: drawn, copied and listed with it, as micromark reads it. Its own text holds no
 * destination for a size to go with, so a size or an alignment writes it as a tag or an inline
 * image (`base` is null). Only what is parsed is read: a definition further on is found once the
 * parse gets there, when the images are drawn again.
 */
function referenceImage(
  state: EditorState,
  node: SyntaxNode,
  altFrom: number,
  altTo: number,
): ImageElement | null {
  const label = referenceLabel(state, node);
  const found = label === null ? null : referenceDefinition(state, label, false);
  if (!found) return null;
  const src = found.written.trim();
  const unwrapped = src.startsWith('<') && src.endsWith('>') ? src.slice(1, -1) : src;
  return {
    from: node.from,
    to: node.to,
    form: 'markdown',
    pandoc: state.facet(dialectFacet) === 'pandoc',
    block: null,
    base: null,
    src: readMarkdown(unwrapped),
    alt: readMarkdown(state.sliceDoc(altFrom, altTo)),
    title: null,
    width: null,
    widthText: null,
    align: 'left',
    attributes: [],
    inTable: inTableOf(node),
    definition: { from: found.from, to: found.to },
  };
}

export function imageOfNode(state: EditorState, node: SyntaxNode): ImageElement | null {
  if (node.name === 'Image') {
    const marks = node.getChildren('LinkMark');
    const url = node.getChild('URL');
    const [open, close] = marks;
    if (!open || !close) return null;
    // A reference-style image has its destination in the definition of its label, and is the text
    // it reads as where nothing defines it (#1849).
    if (!url) return referenceImage(state, node, open.to, close.from);
    const title = node.getChild('LinkTitle');
    // In a pandoc file the attribute block that follows with no space is the image's own.
    const pandoc = state.facet(dialectFacet) === 'pandoc';
    const block = pandoc
      ? (ATTRIBUTE_BLOCK.exec(state.sliceDoc(node.to, state.doc.lineAt(node.to).to))?.[0] ?? null)
      : null;
    const size = readWidth(block === null ? null : readBlock(block).width);
    const src = state.sliceDoc(url.from, url.to).trim();
    const unwrapped = src.startsWith('<') && src.endsWith('>') ? src.slice(1, -1) : src;
    return {
      from: node.from,
      to: node.to + (block?.length ?? 0),
      form: 'markdown',
      pandoc,
      block,
      base: pandoc ? state.sliceDoc(node.from, node.to) : null,
      src: readMarkdown(unwrapped),
      alt: readMarkdown(state.sliceDoc(open.to, close.from)),
      title: title ? readMarkdown(state.sliceDoc(title.from + 1, title.to - 1)) : null,
      width: size.width,
      widthText: size.text,
      align: 'left',
      attributes: [],
      inTable: inTableOf(node),
    };
  }
  if (node.name === 'HTMLTag' || node.name === 'HTMLBlock') {
    // A substitution's closer goes on the line after a lone tag (docs/format.md, #628), so that
    // the block holds it too: the image is the tag, and the closer stays outside it.
    let to = node.to;
    if (node.name === 'HTMLBlock') {
      const closer = TAG_CLOSER.exec(state.sliceDoc(node.from, node.to));
      if (closer) to = node.from + closer[1]!.length;
    }
    const attributes = readTag(state.sliceDoc(node.from, to));
    return attributes
      ? tagImage(node.from, to, attributes, inTableOf(node), state.facet(dialectFacet) === 'pandoc')
      : null;
  }
  return null;
}

/** The node names an image can be. */
export const IMAGE_NODES = new Set(['Image', 'HTMLTag', 'HTMLBlock']);

/** The image whose text holds or touches `pos`, or null. */
export function imageAt(state: EditorState, pos: number): ImageElement | null {
  const ended = imageEndingAt(state, pos);
  if (ended !== null) return ended;
  for (const side of [1, -1] as const) {
    for (
      let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (!IMAGE_NODES.has(node.name)) continue;
      const image = imageOfNode(state, node);
      if (image) return image;
    }
  }
  return null;
}

/** The image whose text, a pandoc attribute block included, ends at `pos`: a caret after its `}`. */
function imageEndingAt(state: EditorState, pos: number): ImageElement | null {
  if (state.facet(dialectFacet) !== 'pandoc' || state.sliceDoc(pos - 1, pos) !== '}') return null;
  const line = state.doc.lineAt(pos);
  const open = state.sliceDoc(line.from, pos).lastIndexOf('{');
  if (open === -1) return null;
  const image = imageAt(state, line.from + open - 1);
  return image !== null && image.to === pos ? image : null;
}

/** The image under the caret, or the first in the selection. */
export function imageInSelection(state: EditorState): ImageElement | null {
  const { from, to, empty } = state.selection.main;
  if (empty) return imageAt(state, from);
  let found: ImageElement | null = null;
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (found || !IMAGE_NODES.has(node.name)) return;
      found = imageOfNode(state, node.node);
    },
  });
  return found;
}

/**
 * The picture that is selected, as a click selects it: the selection is all of one image and nothing
 * else. Its keys (⌘L, ⌘E, ⌘R, ⇧⌘. and ⇧⌘,, ⌘K, #1884) are the picture's only then, so that a
 * selection of words that holds a picture keeps them for the words.
 */
export function selectedImage(state: EditorState): ImageElement | null {
  const { main } = state.selection;
  if (main.empty || state.selection.ranges.length !== 1) return null;
  const image = imageInSelection(state);
  return image && image.from === main.from && image.to === main.to ? image : null;
}

/** The host's way to tell the person something (`EditorOptions.onNotice`), for a drag's refusal. */
export const noticeFacet = Facet.define<
  ((message: string) => void) | undefined,
  ((message: string) => void) | undefined
>({ combine: (values) => values[0] });

/** What the person asks for: a width in px (null for the image's own size) and an alignment. */
export interface ImageLook {
  width?: number | null;
  align?: ImageAlign;
}

/** The width an image is written with, an integer of at least 1. */
const clampWidth = (width: number) => Math.max(1, Math.round(width));

/** The attributes the image is written with: its own, with the new look, in the order of `ORDER`. */
function attributesWith(image: ImageElement, look: ImageLook): Attribute[] {
  const kept = new Map<string, Attribute>();
  const known = new Map<string, Attribute>();
  const named = (name: string, value: string | null): Attribute => ({
    name,
    value,
    source: value === null ? name : `${name}="${escapeAttribute(value, image.inTable)}"`,
  });
  if (image.form === 'tag') {
    for (const attribute of image.attributes) {
      // A repeated attribute: the first is the one that counts, as in HTML.
      if (!known.has(attribute.name)) known.set(attribute.name, attribute);
    }
  } else {
    known.set('src', named('src', image.src));
    if (image.alt) known.set('alt', named('alt', image.alt));
    if (image.title !== null) known.set('title', named('title', image.title));
    // The size of a pandoc image's attribute block goes into the tag.
    const size = image.width !== null ? String(image.width) : image.widthText;
    if (size !== null) known.set('width', named('width', size));
  }
  const width = look.width === undefined ? image.width : look.width;
  const align = look.align ?? image.align;
  for (const [name, attribute] of known) kept.set(name, attribute);
  if (look.width !== undefined) {
    kept.delete('width');
    // A height of its own would no longer be the image's: the aspect follows the width.
    kept.delete('height');
    if (width !== null) kept.set('width', named('width', String(clampWidth(width))));
  }
  // The alignment it has is what is asked for: its `align`, or its lack of one, stays as written.
  if (look.align !== undefined && look.align !== image.align) {
    // An `align` that changes stays where it stands in the tag; the left takes it away.
    if (align === 'left') kept.delete('align');
    else kept.set('align', named('align', align));
  }
  return [...kept.values()];
}

/** The attributes that a Markdown image holds: all there is to an image without a tag. */
const MARKDOWN_ATTRIBUTES = new Set(['src', 'alt', 'title']);

/**
 * `![alt](src "title")` for a tag's attributes, or null when it would not be the same image: an
 * attribute that Markdown has no place for, or text that would need more than escaping to be
 * written there. A tag goes back to Markdown only where nothing is lost.
 */
function asMarkdown(attributes: readonly Attribute[], inTable: boolean): string | null {
  if (!attributes.every((attribute) => MARKDOWN_ATTRIBUTES.has(attribute.name))) return null;
  const src = valueOf(attributes, 'src');
  const alt = valueOf(attributes, 'alt') ?? '';
  const title = valueOf(attributes, 'title');
  if (!src || /[\s<>\\&\p{Cc}]/u.test(src) || /[()]/.test(src)) return null;
  if (inTable && [src, alt, title ?? ''].some((value) => value.includes('|'))) return null;
  // Plain text only: whatever Markdown would read as more than text stays a tag.
  if (/[[\]\\*_`<>&!\r\n]/.test(alt)) return null;
  if (title !== null && /["\\\r\n&<]/.test(title)) return null;
  // An empty title is a title: `""` is written too.
  return `![${alt}](${src}${title === null ? '' : ` "${title}"`})`;
}

/**
 * The attribute block of a pandoc image with a new width (`{width=300px}`): its other tokens as
 * they are written, its height gone (the aspect follows the width), and no block at all when none
 * is left.
 */
function blockWith(image: ImageElement, width: number | null): string {
  const kept = readBlock(image.block ?? '{}').tokens.filter(
    (token) => !/^(?:width|height)=/i.test(token),
  );
  if (width !== null) kept.push(`width=${clampWidth(width)}px`);
  return kept.length === 0 ? '' : `{${kept.join(' ')}}`;
}

/** Whether a pandoc image's attribute block holds only a size, which a tag can write. */
function blockIsSize(image: ImageElement): boolean {
  return readBlock(image.block ?? '{}').tokens.every((token) => /^(?:width|height)=/i.test(token));
}

/** Whether a tag, which an alignment needs, can hold everything the image has. */
export function keepsAttributes(image: ImageElement): boolean {
  return image.base === null || image.block === null || blockIsSize(image);
}

/** An image's text with the look: a tag, or `![alt](src)` where nothing is left of the tag. */
export function imageText(image: ImageElement, look: ImageLook): string {
  // A Markdown image of a pandoc file is sized by its attribute block, and stays Markdown; only an
  // alignment, which pandoc has no word for, makes it a tag.
  if (image.base !== null && (image.block !== null || look.width !== undefined)) {
    const unaligned = (look.align ?? image.align) === 'left';
    if (unaligned) {
      if (look.width === undefined) return `${image.base}${image.block ?? ''}`;
      return `${image.base}${blockWith(image, look.width)}`;
    }
  }
  const attributes = attributesWith(image, look);
  // A tag of a pandoc file that is given a width, and has nothing a Markdown image can't hold,
  // is written as pandoc writes a size.
  if (image.pandoc && image.form === 'tag' && look.width !== undefined && look.width !== null) {
    const rest = attributes.filter((attribute) => attribute.name !== 'width');
    const own = rest.every((attribute) => MARKDOWN_ATTRIBUTES.has(attribute.name));
    const markdown = own ? asMarkdown(rest, image.inTable) : null;
    if (markdown !== null) return `${markdown}{width=${clampWidth(look.width)}px}`;
  }
  const plain = asMarkdown(attributes, image.inTable);
  if (plain !== null) return plain;
  return `<img ${attributes.map((attribute) => attribute.source).join(' ')}>`;
}

/**
 * Whether the tag that `change` writes would be an HTML block that takes in the lines under it
 * (a tag alone on its line, at the start of a block, is CommonMark's seventh kind, which runs to the
 * next blank line and reads what is in it as raw HTML), asked of the parse of the changed text.
 */
function swallows(
  state: EditorState,
  change: { from: number; to?: number; insert: string },
  more: readonly TextEdit[] = [],
): boolean {
  const trial = state.update({ changes: [change, ...more] }).state;
  const tree = ensureSyntaxTree(trial, trial.doc.length, 500) ?? syntaxTree(trial);
  let block: SyntaxNode | null = tree.resolveInner(change.from + 1, 1);
  while (block && block.name !== 'HTMLBlock') block = block.parent;
  return block !== null && block.to > change.from + change.insert.length;
}

/**
 * The openers of changes, and nothing else, up to the end of a line: a split, a deletion, a
 * substitution or an insertion whose text starts on the next line. Never a closer, which ends a
 * mark that holds the image, and that a break written after it would stand in; nor a comment's or a
 * highlight's opener, which the untracked writer would put back in front of the image, its range
 * then holding the image (#2022).
 */
const OPENERS_TO_END =
  /^(?:<!--(?:split|del|sub|ins) [a-z0-9]{4}(?:[ \t](?:(?!-->)[^])*)?-->)+[ \t]*$/;

/**
 * The container's prefix for the line the replacement's closer goes on, above a caption under the
 * picture (#2374): the picture's own line's quote markers and item indent, its item markers made
 * spaces (`- > ` gives `  > `), never the caption line's own extra indent. Null where the caption's
 * line doesn't go on in that container as a paragraph's line: it isn't under that prefix, or starts
 * with a tab or four columns or more past it (its text indented code or a line of its own), or it
 * is closers alone, the end of the person's own replacement around the picture. Null too where the
 * picture's container is a quote in an item (`- > `), where the tracked writer would carry the
 * item's marker to the line it opens, or an item in a quote (`> - `), where it leaves the prefix's
 * line alone and replaces the item: there the paragraph is parted as before, and another person's
 * change in it is asked about first (`askBeside`, #2476).
 */
function captionPrefix(state: EditorState, image: ImageElement, next: string): string | null {
  const line = state.doc.lineAt(image.from);
  const lead = state.sliceDoc(line.from, image.from).replace(/<!--(?:(?!-->)[^])*-->/g, '');
  if (!/^(?:[ >]*|(?: {2})*(?:[-*+]|\d{1,9}[.)]) +)$/.test(lead)) return null;
  const cont = lead.replace(/(?:[-*+]|\d{1,9}[.)])(?= )/, (marker) => ' '.repeat(marker.length));
  if (!next.startsWith(cont)) return null;
  const rest = next.slice(cont.length);
  if (/^(?:\t| {0,3}\t| {4})/.test(rest)) return null;
  if (/^[ \t>]*(?:<!--\/[a-z0-9]{4}-->[ \t]*)+$/.test(next)) return null;
  return cont;
}

/** Whether the image is in the text of a setext heading, which a tag on its line would end. */
function inSetextHeading(state: EditorState, image: ImageElement): boolean {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(image.from, 1);
    node;
    node = node.parent
  ) {
    if (node.name.startsWith('SetextHeading')) return true;
  }
  return false;
}

/** What is said of an image that is the text of a setext heading, whose line can't be a tag. */
export const IMAGE_IN_HEADING =
  'This image is the text of a heading, which a tag on its line would end. Turn the heading into an ATX heading (#) first.';

/** What is said of an image of a pandoc file whose attributes a tag has no place for. */
export const IMAGE_ATTRIBUTES =
  "This image has attributes that an aligned image can't keep. Remove them first, or leave it unaligned.";

/** The edit that gives an image its look: its changes, whether it parts a paragraph, or why not. */
interface LookEdit {
  changes: TextEdit[];
  /** The edit parts the paragraph below the image from it, which Track Changes may refuse. */
  parts?: boolean;
  /** The parting goes in front of the openers of marks after the image (#1332), which the
   * editing rules may not move to a line of their own. */
  past?: boolean;
  /** Why the image can't have the look, said to the person; no change is made. */
  blocked?: string;
}

/** The edit that gives `image` the look, or null where it changes nothing. */
export function lookEdit(
  state: EditorState,
  image: ImageElement,
  look: ImageLook,
  /** Whether it is written with Track Changes on: as the editor is, by default. */
  tracking = state.field(trackingField, false) ?? false,
): LookEdit | null {
  // Its text holds no address for a size or an alignment to go with (#1849).
  if (image.definition) return { changes: [], blocked: IMAGE_IN_DEFINITION };
  const aligning = look.align !== undefined && look.align !== 'left';
  if (aligning && !keepsAttributes(image)) {
    return { changes: [], blocked: IMAGE_ATTRIBUTES };
  }
  const insert = imageText(image, look);
  if (insert === state.sliceDoc(image.from, image.to)) return null;
  const change: TextEdit = { from: image.from, to: image.to, insert };
  // A Markdown image alone at the start of a block, with lines under it that a tag there would
  // take as raw HTML, parts the paragraph after it instead: the line break is the one it had, and
  // the blank line after it the new one. Any marker on the image's line stays in front of it.
  // The openers of marks that stand after the image, at the end of its line, are no text of the
  // line: in the newest view the tag is alone on it as without them (#1332).
  const line = state.doc.lineAt(image.to);
  const openers = OPENERS_TO_END.test(state.sliceDoc(image.to, line.to));
  const behind: TextEdit[] = openers ? [{ from: image.to, to: line.to, insert: '' }] : [];
  if (image.form === 'markdown' && insert.startsWith('<img') && swallows(state, change, behind)) {
    if (inSetextHeading(state, image)) return { changes: [], blocked: IMAGE_IN_HEADING };
    const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    if (next) {
      // The blank line has the quote markers of the line below it, and none of its indent.
      const prefix = /^[\s>]*/.exec(next.text)![0];
      const blank = prefix.includes('>') ? prefix.trimEnd() : '';
      // Openers after the image go to a line of their own under the blank line, in the container
      // (a quote's `> `, a list item's indent), a line of markers alone being an HTML block that
      // ends there, as a closer after a tag alone (format §3.3): after the tag on its line, they
      // would make it a paragraph, which the newest view doesn't read (#1332). The line breaks
      // they hold or stand before stay after them.
      // With Track Changes on, the parting is one edit with the tag, and leaves a line of the
      // container's prefix alone above the text under it: the replacement's closer goes there, on a
      // line of its own, and the text under the picture (a caption) is not taken into the change,
      // with another person's mark in it live and theirs (#2374). Written as a break at the end of
      // the image's line, the closer stood in front of the caption and the whole paragraph was
      // replaced, their mark in its old text.
      // (Not where the line under it is closers alone, as the closer of the person's own
      // replacement around the picture: there is no caption to keep out.)
      const under = !openers && tracking ? captionPrefix(state, image, next.text) : null;
      if (under !== null) {
        const caption = next.text.slice(under.length);
        const quoted = under.includes('>');
        // A caption line that starts with an opener (another person's change or comment) is raw
        // HTML of its own in the file, but not in the newest view, which leaves the markers out.
        // Where deciding it changes no text (a comment, not in an item's later paragraph), the
        // picture's tag alone is written, with no parting, and their marker stays where it is.
        // Their deletion of the whole line is parted from the tag as any caption is (#2476).
        // Elsewhere (their insertion or deletion, whose text a decision puts on the line or takes
        // off it) no write keeps their change outside and reads alike once it is decided: the
        // closer can't stand at a line's start in front of their marker, and the tag alone takes
        // the text into its raw HTML once their change is decided. Deciding it first lets the
        // picture be sized, as for a change right after the picture (the review of #2455), which
        // the command asks first (`askBeside`, #2476). Under
        // a comment's opener in a quote, where the closer can't have a line of its own, and under
        // a closer, the end of a change around the picture, the paragraph is parted as before.
        // (their highlight as their comment: deciding it changes no text either)
        if (/^<!--(?!\/|cmt |hl )/.test(caption) || (!quoted && /^<!--(?:cmt|hl) /.test(caption))) {
          const lead = state.sliceDoc(line.from, image.from).replace(/<!--(?:(?!-->)[^])*-->/g, '');
          const comment = /^<!--(?:cmt|hl) /.test(caption);
          if (comment && !/^ +$/.test(lead)) return { changes: [change] };
          const deleted = /^<!--del [a-z0-9]{4}(?:(?!-->)[^])*-->[ \t]*$/.test(caption);
          if (!deleted) return { changes: [], blocked: IMAGE_PARTS_PARAGRAPH };
        }
        if (!/^<!--(?:cmt |hl |\/)/.test(caption)) {
          const parting = quoted ? under.trimEnd() : '';
          return {
            changes: [{ ...change, insert: `${insert}\n${parting}\n${under}` }],
            parts: true,
          };
        }
      }
      const at = openers ? image.to : line.to;
      const tail = openers ? `\n${prefix}` : '';
      return {
        changes: [change, { from: at, to: at, insert: `\n${blank}${tail}` }],
        parts: true,
        ...(openers ? { past: true } : {}),
      };
    }
  }
  return { changes: [change] };
}

/**
 * What is said when the editing rules refuse the new size of an image whose paragraph goes on
 * under it, because of a pending change after it on its line: the tag would be an HTML block, and
 * the lines under it would be raw HTML, so the paragraph is parted after the image, in front of
 * the change's marker, which can't go to a line of its own (a deletion or a replacement, with
 * Track Changes off). Deciding the change lets the image be sized. It names nothing that is true of
 * one state of Track Changes only (the review of #2008).
 */
export const IMAGE_PARTS_PARAGRAPH =
  'Changing the size or the place of this image would turn the lines under it into HTML, and the change right after the image keeps them from being parted. Accept or reject that change first.';

/** The transaction's spec of a look's edit. */
const lookSpec = (edit: LookEdit, joined = false) => ({
  changes: edit.changes,
  userEvent: 'input.image.size',
  annotations: joined ? joinsNewestStep.of(true) : isolateHistory.of('full'),
});

/** The words a mark is named by in a question: "Bo Chen's insertion". */
const KIND_WORDS: Record<MarkRange['kind'], string> = {
  ins: 'insertion',
  del: 'deletion',
  sub: 'replacement',
  fmt: 'format change',
  hl: 'highlight',
  cmt: 'comment',
  split: 'line break',
};

/** Other people's marks that `tr` puts in a payload, where they weren't before it. */
function takesTheirs(state: EditorState, tr: Transaction): MarkRange[] {
  if (tr.effects.some((effect) => effect.is(refusedEditEffect)) || !tr.docChanged) return [];
  const me = state.facet(authorFacet)?.handle;
  const held = new Set(payloadMarksOf(state.field(parsedField)).map(({ mark }) => mark.id));
  return payloadMarksOf(tr.state.field(parsedField))
    .map(({ mark }) => mark)
    .filter((mark) => mark.entry.by !== me && !held.has(mark.id));
}

/**
 * The look, where another person's change beside the image keeps it from being written with
 * Track Changes on (#2476): their change in the caption under the picture, which the write would
 * take into its old text or which keeps the caption from being parted, or their deletion right
 * after the picture. Asked first: accepting their change, where the look is then written with
 * nothing of anyone else's in its old text ("Making this edit accepts Bo Chen's 1 pending change
 * in this paragraph. Make the edit?"); else, naming their change, made without tracking, which
 * keeps it as it is. Where there is no host to ask, nothing is done, and the notice says why.
 */
function askBeside(
  view: EditorView,
  image: ImageElement,
  look: ImageLook,
  notice: ((message: string) => void) | undefined,
): boolean {
  const { state } = view;
  const me = state.facet(authorFacet)?.handle;
  const line = state.doc.lineAt(image.to);
  const end = line.number < state.doc.lines ? state.doc.line(line.number + 1).to : line.to;
  const range = { from: image.from, to: end };
  // (the changes to accept first, where that lets the look be tracked with the rest kept out:
  // asked, and true or false as the question was put; undefined where no choice does)
  const accepting = (only?: (mark: MarkRange) => boolean): boolean | undefined => {
    for (const choice of acceptChoices(state, [range], undefined, only)) {
      const accepted = state.update({
        changes: choice.changes,
        annotations: trackedEditAnnotation.of(true),
      }).state;
      const at = choice.changes.mapPos(image.from, 1);
      // (read to the caption's line, as the editor's own state is before the command: a parse cut
      // short by time would read the picture's container otherwise)
      ensureSyntaxTree(
        accepted,
        Math.min(accepted.doc.length, choice.changes.mapPos(end, 1) + 1),
        2000,
      );
      const again = imageAt(accepted, at);
      const edit = again && lookEdit(accepted, again, look);
      if (!edit || edit.blocked) continue;
      const tr = accepted.update(lookSpec(edit));
      if (tr.effects.some((effect) => effect.is(refusedEditEffect))) continue;
      if (takesTheirs(accepted, tr).length) continue;
      const asked = askAccept(view, {
        title: choice.words.title,
        make: (made) => {
          made.dispatch({
            changes: choice.changes,
            annotations: [isolateHistory.of('before'), trackedEditAnnotation.of(true)],
            userEvent: 'input.image.size',
          });
          writeLook(made, look, at, notice, true);
        },
      });
      if (!asked) notice?.(IMAGE_PARTS_PARAGRAPH);
      return asked;
    }
    return undefined;
  };
  const theirsFirst = accepting((mark) => mark.entry.by !== me);
  if (theirsFirst !== undefined) return theirsFirst;
  // No acceptance lets it be tracked: made without tracking, their change named.
  const untracked = lookEdit(state, image, look, false);
  if (!untracked || untracked.blocked) {
    // (the question that accepts the person's own changes too, where that lets it be tracked)
    const all = accepting();
    if (all !== undefined) return all;
    notice?.(untracked?.blocked ?? IMAGE_PARTS_PARAGRAPH);
    return false;
  }
  const theirs = takesTheirs(state, state.update(lookSpec(lookEdit(state, image, look)!)));
  const names: string[] = [];
  for (const mark of theirs.length ? theirs : theirsBeside(state, range)) {
    const by = state.field(parsedField).ledger.people.find((one) => one.handle === mark.entry.by);
    const name = `${by?.name ?? mark.entry.by}'s ${KIND_WORDS[mark.kind]}`;
    if (!names.includes(name)) names.push(name);
  }
  const list =
    names.length > 1
      ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      : (names[0] ?? 'a change');
  const why = `This change can't be tracked without taking in ${list} next to it.`;
  // (asked only where Make Edit can make it: an untracked write the rules refuse is said, not asked)
  // (as Make Edit dispatches it)
  const trial = state.update({
    changes: untracked.changes,
    annotations: [
      Transaction.userEvent.of('input.image.size'),
      isolateHistory.of('full'),
      untrackedAnswerAnnotation.of(true),
    ],
  });
  if (trial.effects.some((effect) => effect.is(refusedEditEffect))) {
    // (then the question that accepts their changes and the person's own beside the picture,
    // where that lets it be tracked, as with Track Changes off; said only where none does)
    const all = accepting();
    if (all !== undefined) return all;
    notice?.(IMAGE_PARTS_PARAGRAPH);
    return false;
  }
  const asked = askUntrackedEdit(view, {
    title: untrackedTitle(why),
    changes: untracked.changes,
    userEvent: 'input.image.size',
    annotations: [isolateHistory.of('full')],
  });
  if (!asked) notice?.(why);
  return asked;
}

/**
 * The picture's size in an item in a quote (`> - `) or a quote in an item (`- > `), with a caption
 * under it, written as the picture's own replacement apart from the caption: the opener, a line of
 * the container's bare prefix, the tag, another such line, and the closer at the start of a line
 * of the container, the caption's line untouched (the review of #2525). Undefined where it holds
 * any mark in its old text, or reads otherwise in some order of deciding the marks near it: then
 * the size is asked about (`askBeside`).
 */
function partedApart(
  state: EditorState,
  image: ImageElement,
  look: ImageLook,
): ReturnType<typeof ownReplacement> {
  const line = state.doc.lineAt(image.from);
  if (image.to !== line.to || line.number >= state.doc.lines) return undefined;
  const lead = state.sliceDoc(line.from, image.from);
  if (!/^(?:> ?(?:[-*+]|\d{1,9}[.)]) +|(?:[-*+]|\d{1,9}[.)]) +> ?)$/.test(lead)) return undefined;
  const insert = imageText(image, look);
  if (!insert.startsWith('<img')) return undefined;
  const cont = lead.replace(/(?:[-*+]|\d{1,9}[.)])(?= )/, (marker) => ' '.repeat(marker.length));
  const next = state.doc.line(line.number + 1).text;
  if (!next.startsWith(cont) || !/\S/.test(next.slice(cont.length))) return undefined;
  const bare = cont.trimEnd();
  const now = `\n${bare}\n${cont}${insert}\n${bare}\n${cont}`;
  try {
    return ownReplacement(state.doc.toString(), image.from, image.to, now, contextFor(state));
  } catch {
    return undefined;
  }
}

/** Other people's marks from `range.from` to `range.to`. */
function theirsBeside(state: EditorState, range: { from: number; to: number }): MarkRange[] {
  const me = state.facet(authorFacet)?.handle;
  return state
    .field(parsedField)
    .marks.filter(
      (mark) =>
        mark.entry.by !== me &&
        mark.segments.some(
          (segment) =>
            segment.open.from <= range.to && (segment.close?.to ?? segment.open.to) >= range.from,
        ),
    );
}

/**
 * Gives the image at `at` (default: the one under the caret or in the selection) the look, as one
 * change: with Track Changes on, the editing rules write it as the substitution of the image, and
 * they may refuse it as any edit (`onNotice` says why); one Undo takes it back. False when there
 * is no such image or it changes nothing.
 */
export function setImageLook(
  view: EditorView,
  look: ImageLook,
  at?: number,
  notice?: (message: string) => void,
): boolean {
  return writeLook(view, look, at, notice, false);
}

/** `setImageLook`; `joined`, one step to undo with the step before it (an acceptance asked for). */
function writeLook(
  view: EditorView,
  look: ImageLook,
  at: number | undefined,
  notice: ((message: string) => void) | undefined,
  joined: boolean,
): boolean {
  const image = at === undefined ? imageInSelection(view.state) : imageAt(view.state, at);
  if (!image) return false;
  const edit = lookEdit(view.state, image, look);
  if (!edit) return false;
  const tracking = view.state.field(trackingField, false) ?? false;
  if (edit.blocked && !(tracking && edit.blocked === IMAGE_PARTS_PARAGRAPH)) {
    notice?.(edit.blocked);
    return false;
  }
  const before = view.state.doc;
  const { past, changes } = edit;
  const spec = lookSpec(edit, joined);
  // With Track Changes on, a change of another person's that the write would take into the
  // replacement's old text, or that keeps the caption from being parted, is asked about first
  // (#2476): accepted, where that lets the look be written with theirs kept out of it; else the
  // look is made without tracking, which keeps their mark as it is.
  const first = view.state.update(spec);
  if (tracking && (edit.blocked || takesTheirs(view.state, first).length)) {
    // In an item in a quote or a quote in an item, the picture's own replacement, parted from the
    // caption under it, where it keeps their marks out and reads right (the review of #2525).
    const parted = partedApart(view.state, image, look);
    if (parted) {
      view.dispatch({
        changes: parted.changes,
        userEvent: 'input.image.size',
        annotations: [
          trackedEditAnnotation.of(true),
          joined ? joinsNewestStep.of(true) : isolateHistory.of('full'),
        ],
      });
      return true;
    }
    return askBeside(view, image, look, notice);
  }
  // The editing rules' words for a refusal of a parting in front of a mark's opener are about
  // that mark and an edit the person didn't make: it is asked first, and said in words about the
  // image. Any other refusal is the rules', in their words for the state of Track Changes.
  if (past && notice && first.effects.some((e) => e.is(refusedEditEffect))) {
    notice(IMAGE_PARTS_PARAGRAPH);
    return false;
  }
  const selected = selectedImage(view.state);
  const tr = first;
  view.dispatch(tr);
  // The picture that was selected stays the selection, so that the next key is for it (#1884). With
  // Track Changes on, the new picture is written apart from the old one, where the selection
  // doesn't follow it: it is found where the change is, the last image written there.
  if (selected?.from === image.from && !selectedImage(view.state)) {
    const insert = changes[0]!.insert;
    let from = view.state.doc.length;
    let to = 0;
    tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      from = Math.min(from, fromB);
      to = Math.max(to, toB);
    });
    from = Math.max(0, from - insert.length);
    to = Math.min(view.state.doc.length, to + insert.length);
    const found = view.state.sliceDoc(from, to).lastIndexOf(insert);
    const now = found < 0 ? null : imageAt(view.state, from + found);
    if (now && now.from === from + found && now.to === now.from + insert.length) {
      view.dispatch({ selection: { anchor: now.from, head: now.to }, userEvent: 'select' });
    }
  }
  return view.state.doc !== before;
}

/**
 * Alt text as the document writes it between `![` and `]`: one line, with what Markdown would read
 * as more than text escaped with a backslash (format §3.5.1), so that reading it back
 * (`readMarkdown`) gives the text that was typed.
 */
export function escapeAlt(text: string, inTable: boolean): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.replace(inTable ? /[\\[\]&`*_<>|]/g : /[\\[\]&`*_<>]/g, '\\$&');
}

/** The change that gives `image` the alt text, or null where it has that text already. */
function altEdit(state: EditorState, image: ImageElement, alt: string): TextEdit | null {
  const wanted = alt.replace(/\s+/g, ' ').trim();
  // The alt it has is what is asked for: nothing to write, however the image happens to be written.
  if (image.alt === wanted) return null;
  let insert: string;
  if (image.form === 'tag') {
    const attributes = attributesWith(image, {});
    const kept = attributes.filter((attribute) => attribute.name !== 'alt');
    const at = attributes.findIndex((attribute) => attribute.name === 'alt');
    // An alt taken away from a tag stays as `alt=""`: no alt at all is a picture that has not been
    // described, and an empty one says it needs no description, as `![](src)` does.
    const written: Attribute[] =
      wanted === '' && at === -1
        ? []
        : [
            {
              name: 'alt',
              value: wanted,
              source: `alt="${escapeAttribute(wanted, image.inTable)}"`,
            },
          ];
    // Where the alt was stays its place; a new one goes after the src, as a tag is first written.
    const place = at === -1 ? Math.min(1, kept.length) : at;
    const all = [...kept.slice(0, place), ...written, ...kept.slice(place)];
    insert = `<img ${all.map((attribute) => attribute.source).join(' ')}>`;
  } else {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(image.from + 1, 1);
    while (node && node.name !== 'Image') node = node.parent;
    const [open, close] = node?.getChildren('LinkMark') ?? [];
    if (!node || !open || !close) return null;
    // A reference-style image whose label is its text (`![pic]`, `![pic][]`) keeps its label, now
    // written after the new text: else the new alt would be a label that nothing defines (#1849).
    const label = node.getChild('URL') ? null : referenceLabel(state, node);
    const ownLabel = label !== null && label === state.sliceDoc(open.to, close.from);
    insert =
      state.sliceDoc(image.from, open.to) +
      escapeAlt(wanted, image.inTable) +
      (ownLabel ? `][${label}]` : state.sliceDoc(close.from, image.to));
  }
  return insert === state.sliceDoc(image.from, image.to)
    ? null
    : { from: image.from, to: image.to, insert };
}

/**
 * Gives the image at `at` (default: the one under the caret or in the selection) the alt text, as
 * one change: with Track Changes on, the editing rules write it as the substitution of the image
 * (an image is atomic content), and one Undo takes it back. False when there is no such image or
 * it has that alt text already.
 */
export function setImageAlt(view: EditorView, alt: string, at?: number): boolean {
  const image = at === undefined ? imageInSelection(view.state) : imageAt(view.state, at);
  if (!image) return false;
  const change = altEdit(view.state, image, alt);
  if (!change) return false;
  const before = view.state.doc;
  view.dispatch({
    changes: change,
    userEvent: 'input.image.alt',
    annotations: isolateHistory.of('full'),
  });
  return view.state.doc !== before;
}

/**
 * The change that points `image` at the file `src` (a path relative to the document, decoded), or
 * null where it points there already. Only the address changes, and the change covers the address
 * alone: the alt text, the title, the width and the alignment stay as they are written (Crop,
 * #624), and an image inside another person's pending change stays in it. The editing rules then
 * do with it what they do with any edit there (#1350): with Track Changes on, the substitution of
 * the image (an image is atomic content), nested in their change; with it off, the question before
 * an edit in their change is written untracked, never their change dropped unasked.
 */
function srcEdit(state: EditorState, image: ImageElement, src: string): TextEdit | null {
  // The address as a link writes it, so that a path with a space is not written twice over.
  const address = addressOf(src);
  if (image.src === address) return null;
  if (image.form === 'tag') {
    const own = image.attributes.find((attribute) => attribute.name === 'src');
    const written = `src="${escapeAttribute(address, image.inTable)}"`;
    const tag = state.sliceDoc(image.from, image.to);
    const at = own ? tag.indexOf(own.source) : -1;
    if (!own || at < 0 || own.source === written) return null;
    return { from: image.from + at, to: image.from + at + own.source.length, insert: written };
  }
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(image.from + 1, 1);
  while (node && node.name !== 'Image') node = node.parent;
  const url = node?.getChild('URL');
  if (!node || !url) return null;
  return state.sliceDoc(url.from, url.to) === address
    ? null
    : { from: url.from, to: url.to, insert: address };
}

/**
 * Whether the image at `at` has its address in its own text, where `setImageSrc` can point it at
 * another file: false for none there, and for a reference-style image, whose address is in a
 * definition (#1849). Asked before a file is written for it (Crop), so that no copy is left that
 * nothing points to.
 */
export function canPointImage(state: EditorState, at: number): boolean {
  const image = imageAt(state, at);
  return image !== null && !image.definition && srcEdit(state, image, `${image.src}#`) !== null;
}

/** An address as a destination: a path is encoded as a link writes it, and a `data:` picture is as it is. */
const addressOf = (src: string): string => (src.startsWith('data:') ? src : destination(src));

/**
 * Points the image at `at` (default: the one under the caret or in the selection) at the file
 * `src`, as one change: with Track Changes on, the editing rules write it as the substitution of
 * the image (an image is atomic content), an ordinary tracked change, and one Undo takes it back.
 * False when there is no such image or it points there already.
 */
export function setImageSrc(view: EditorView, src: string, at?: number): boolean {
  const image = at === undefined ? imageInSelection(view.state) : imageAt(view.state, at);
  if (!image) return false;
  const change = srcEdit(view.state, image, src);
  if (!change) return false;
  const before = view.state.doc;
  view.dispatch({
    changes: change,
    userEvent: 'input.image.src',
    annotations: isolateHistory.of('full'),
  });
  return view.state.doc !== before;
}

/** Every image of the document, in order, with its address as written (decoded). */
function imagesOf(state: EditorState): ImageElement[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
  const found: ImageElement[] = [];
  tree.iterate({
    enter: (node) => {
      if (!IMAGE_NODES.has(node.name)) return;
      const image = imageOfNode(state, node.node);
      // An image inside one already found (a tag in a block) is the same image.
      if (image && !found.some((one) => one.from <= image.from && image.to <= one.to)) {
        found.push(image);
      }
    },
  });
  return found;
}

/** A link definition (`[r]: path`) that a reference-style image (`![a][r]`) takes its address from. */
interface ImageDefinition {
  /** The address, as written (decoded). */
  src: string;
  /** Where the address is written. */
  from: number;
  to: number;
}

/** The link definitions the document's reference-style images use, in order. */
function imageDefinitions(state: EditorState): ImageDefinition[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
  const used = new Set<string>();
  const definitions: (ImageDefinition & { key: string })[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.name === 'Image' && !node.node.getChild('URL')) {
        // `![a][r]` names `r`; `![r][]` and `![r]` name their own text.
        const label = node.node.getChild('LinkLabel');
        const [open, close] = node.node.getChildren('LinkMark');
        const named = label ? state.sliceDoc(label.from + 1, label.to - 1) : '';
        if (named.trim() !== '') used.add(labelKey(named));
        else if (open && close) used.add(labelKey(state.sliceDoc(open.to, close.from)));
      } else if (node.name === 'LinkReference') {
        const label = node.node.getChild('LinkLabel');
        const url = node.node.getChild('URL');
        if (!label || !url) return;
        const written = state.sliceDoc(url.from, url.to).trim();
        const unwrapped =
          written.startsWith('<') && written.endsWith('>') ? written.slice(1, -1) : written;
        definitions.push({
          key: labelKey(state.sliceDoc(label.from + 1, label.to - 1)),
          src: readMarkdown(unwrapped),
          from: url.from,
          to: url.to,
        });
      }
    },
  });
  return definitions.filter((definition) => used.has(definition.key));
}

/**
 * The addresses of the document's images, as written, each once (the pictures of a Save As,
 * #1350): those written in the images, and those of the link definitions that reference-style
 * images use.
 */
export function imageSources(state: EditorState): string[] {
  return [
    ...new Set([
      ...imagesOf(state).map((image) => image.src),
      ...imageDefinitions(state).map((definition) => definition.src),
    ]),
  ];
}

/**
 * Points every image whose address is a key of `to` at its value (a path relative to the
 * document, decoded), and every link definition a reference-style image uses, as one change and
 * one Undo. Each change covers the address alone (`srcEdit`): with Track Changes on, each is the
 * tracked substitution of its image, as `setImageSrc` writes it; with it off, one inside another
 * person's pending change is asked about first, as any edit there is. Says how many addresses
 * changed: none while that question is up, or when it was answered Cancel.
 */
export function setImageSrcs(
  view: EditorView,
  to: ReadonlyMap<string, string>,
  options: { tracked?: boolean } = {},
): number {
  const edits = srcEdits(view.state, to);
  if (edits.length === 0) return 0;
  const before = view.state.doc;
  view.dispatch({
    changes: edits,
    userEvent: 'input.image.src',
    annotations: [
      isolateHistory.of('full'),
      // The same picture under another address is no change for a reader, so it can be left untracked.
      ...(options.tracked === false ? [trackedEditAnnotation.of(true)] : []),
    ],
  });
  return view.state.doc === before ? 0 : edits.length;
}

/**
 * The document's text with every address that is a key of `to` pointed at its value, untracked and
 * written nowhere: for a copy of the file whose pictures are `data:` addresses (a value that starts
 * with `data:` is written as it is). The editor's own text is unchanged.
 */
export function imageSrcsText(state: EditorState, to: ReadonlyMap<string, string>): string {
  const edits = srcEdits(state, to);
  // As the file holds it: a CRLF file stays CRLF, which the editor keeps apart from its text.
  if (edits.length === 0) return fileText(state);
  return fileText(
    state.update({ changes: edits, annotations: trackedEditAnnotation.of(true), filter: false })
      .state,
  );
}

function srcEdits(state: EditorState, to: ReadonlyMap<string, string>): TextEdit[] {
  const edits: TextEdit[] = [];
  for (const image of imagesOf(state)) {
    const src = to.get(image.src);
    const edit = src === undefined ? null : srcEdit(state, image, src);
    if (edit) edits.push(edit);
  }
  for (const definition of imageDefinitions(state)) {
    const src = to.get(definition.src);
    if (src === undefined) continue;
    const address = addressOf(src);
    if (state.sliceDoc(definition.from, definition.to) !== address) {
      edits.push({ from: definition.from, to: definition.to, insert: address });
    }
  }
  edits.sort((a, b) => a.from - b.from);
  return edits;
}
