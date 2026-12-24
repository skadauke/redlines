// Images the person adds by pasting or dropping them (#308): the editor finds the image files in a
// paste or a drop and hands them to the host, which saves them where the document can reach them and
// says what to link; the links go in at the paste's caret or the drop's point, as the person's own
// insertion (a tracked one while Track Changes is on), which Undo takes back in one step. The
// editor knows nothing of where files are kept: that is the host's (`EditorOptions.onImageFiles`).

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { Facet, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { ImageSpot } from './api.ts';
import { EMPTY_LINE_HOLD } from './blocks/edits.ts';
import { openBlock } from './blocks/open.ts';
import { pageScroller } from './edge-scroll.ts';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  serializeLedger,
  TAKES_IN,
  THEIRS_TAKEN_IN,
  type MarkRange,
  type Parsed,
} from '@redlines/format';
import {
  dropLine,
  dropLinesFollow,
  gapAfter,
  nearestGap,
  PROJECT_IMAGE_TYPE,
  type BlockGap,
} from './image-drop.ts';
import { authorFacet, parsedField } from './tracked/field.ts';
import { freshImageEffect, freshImageField } from './preview/fresh.ts';
import { rectOf } from './table/cells.ts';
import {
  answeredAlready,
  askRawEdit,
  askUntrackedEdit,
  runOf,
  untrackedAnswerAnnotation,
  untrackedAskFacet,
  untrackedTitle,
  untrackedWords,
  wasHeld,
} from './tracked/ask.ts';
import {
  RAW_READ_ONLY,
  rawIsReadOnly,
  refusedEditEffect,
  trackingField,
} from './tracked/typing.ts';
import { viewModeField } from './tracked/field.ts';
import { treeThrough } from './blocks/structure.ts';

/** Why an image doesn't go where the caret is in code, which would show the link as it is. */
export const IMAGE_IN_CODE = "A picture can't go inside code. Put the caret outside it.";

/** What `refusal` gives where the edit at the spot is held for a question, another person's change
 * in its way (#2445): not there, and the picture tries its other places. Never shown. */
const THEIRS_IN_WAY = "Another person's pending change is in the way of the picture here.";

/** Why an image doesn't go where it would never be drawn: front matter, HTML, a comment, display math, the inside of a link's address or of another image. Such a place takes it on its own line after its block (`holdSpot`); this is said only where no such line is. */
export const IMAGE_NOT_DRAWN = 'An image can’t go here: it wouldn’t be drawn.';

/**
 * What is said when the document was replaced while the images were being saved, so that their
 * links have nowhere to go: they stay where they were saved, and the person is told.
 */
export const DOCUMENT_CHANGED =
  'The document changed before the images were added, so their links weren’t written.';

const ENCODER = new TextEncoder();

/** The characters of a path that a link destination holds as they are: the rest is percent-coded. */
const AS_WRITTEN = /[A-Za-z0-9\-._~!$*+,;=@/]/;

/**
 * A path as a link destination: letters of any language stay as they are, and anything that could
 * end the destination or mean something else in it is a percent code (a space, parentheses, `#` and
 * `?`, `%` itself, `:`, which would make the first name a scheme, and `&`, which could begin a
 * character reference). The preview reads it back the same way (`preview/image.ts`).
 */
export function destination(path: string): string {
  return Array.from(path, (char) => {
    if (AS_WRITTEN.test(char) || (char.codePointAt(0)! > 0x7f && !/\s/.test(char))) return char;
    // A percent code for each byte of the character: one for ASCII, more for a space of another kind.
    return Array.from(
      ENCODER.encode(char),
      (byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`,
    ).join('');
  }).join('');
}

/** The link of an image at `path`, which is relative to the document: no alt text, as `![](…)`. */
export function imageLink(path: string): string {
  return `![](${destination(path)})`;
}

/** A place the links of images are written. Its ends follow the document as it is edited. */
interface Spot {
  from: number;
  to: number;
  /** The text the spot covers, as it was when it was taken: it is replaced only while it is all there. */
  text: string;
  /** For a spot that covers nothing: whether text written at it goes before the spot or after it. */
  after: boolean;
}

/**
 * The spots that are held, and how they follow the document. One for each editor. Text written at
 * the ends of a spot stays outside it: a spot that covers text takes in none of what is typed at its
 * edges, and one that covers none goes before what is typed at it, as a paste goes before what is
 * typed after it.
 */
const spots = ViewPlugin.define(() => ({
  held: new Set<Spot>(),
  update(update: ViewUpdate) {
    if (!update.docChanged) return;
    for (const spot of this.held) {
      if (spot.from === spot.to && spot.text === '') {
        spot.from = spot.to = update.changes.mapPos(spot.from, spot.after ? 1 : -1);
      } else {
        spot.from = update.changes.mapPos(spot.from, 1);
        spot.to = Math.max(spot.from, update.changes.mapPos(spot.to, -1));
      }
    }
  },
}));

/** Why a project image isn't linked: it is on another drive from the document. */
export const NO_LINK =
  "This picture is on another drive, so the document can't link to it. Copy it into the document's folder first.";

/** Why the sidebar's pictures are not dropped into a document that is not saved: no folder to link from. */
export const NO_FOLDER =
  'Pictures can’t be added from the sidebar to a document that isn’t saved: save it, to add pictures from its folder.';

/** What stands for the links in the probe that asks whether the document takes them. */
const PROBE = imageLink('image.png');

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** The syntax tree, parsed to `pos`'s line: the state's own tree covers only what the parser has
 * reached, which in a long document can end before the place an image is put (#2091). */
function treeAt(state: EditorState, pos: number) {
  return treeThrough(state, pos);
}

/** Whether the syntax at `pos`, looking to its `side`, is in a node called one of `names`. */
function within(state: EditorState, pos: number, side: -1 | 1, names: readonly string[]): boolean {
  let node: SyntaxNode | null = treeAt(state, pos).resolveInner(pos, side);
  for (; node; node = node.parent) if (names.includes(node.name)) return true;
  return false;
}

/**
 * Whether a link at `pos` would be in code, which shows it as it is. In inline code that is between
 * its backticks: right before it or after it is outside, where an image goes. In a code block, at
 * the edge of its fences, and in the indent before its first line or its fence, none of which is in
 * the block's node and all of which a link would break.
 */
function inCode(state: EditorState, pos: number): boolean {
  if (within(state, pos, -1, ['InlineCode']) && within(state, pos, 1, ['InlineCode'])) return true;
  const blocks = ['FencedCode', 'CodeBlock'];
  if (within(state, pos, -1, blocks) || within(state, pos, 1, blocks)) return true;
  const line = state.doc.lineAt(pos);
  const indent = /^[ \t]*/.exec(line.text.slice(pos - line.from))![0].length;
  return indent > 0 && within(state, pos + indent, 1, blocks);
}

/** The nodes a link to an image is never drawn inside of. */
const UNDRAWN = [
  'FrontMatter',
  'HTMLBlock',
  'CommentBlock',
  'Comment',
  'HTMLTag',
  'ProcessingInstruction',
  'Autolink',
  'URL',
  'LinkTitle',
  'Image',
];

/**
 * Whether a link at `pos` is where none is drawn: strictly inside front matter, an HTML block or
 * tag, a comment, the address or title of a link or the alt text or source of another image (its
 * edges are outside it), or inside display math, which the parse doesn't know (`$$` before it an odd
 * number of times, on its lines and in its own).
 */
function undrawn(state: EditorState, pos: number): boolean {
  const node = undrawnNodeAt(state, pos);
  if (node && !(BLOCKS.has(node.name) && markerLed(state, node, pos))) return true;
  return insideMath(state, pos);
}

/** The prefix of a line that is a block's syntax: quote markers, bullets and numbers, a heading's `#`s. */
const BLOCK_PREFIX =
  /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]*)*(?:#{1,6}(?=[ \t]|$)[ \t]*)?/;

/** A line made of syntax alone: a table's delimiter row, a rule, a heading's underline. */
const SYNTAX_LINE = /^[ \t|:]*(?:[-=*_][ \t|:]*){3,}$/;

/**
 * Whether a link at `pos` would stand in a block's syntax and break it: in front of a line's quote
 * marker, bullet, number or a heading's `#`, or among them before the space that ends them, or on a
 * line that is syntax alone (a table's delimiter row, a rule, a heading's underline). Right after
 * that space is the block's text, where an image is drawn.
 */
function inBlockSyntax(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  // A blank line between blocks: a link there would join the block after it. (The empty last line
  // of the document takes it as typing there does, and so does the empty line the caret is on
  // after Return: a paragraph of its own, in its block's quotes and items.)
  if (line.text.trim() === '' && line.number < state.doc.lines && !onOpenLine(state, pos)) {
    return true;
  }
  if (SYNTAX_LINE.test(line.text)) return true;
  // In or after the closing `#`s of a heading, which would be text then.
  const closing = /^ {0,3}#{1,6}[ \t].*?([ \t]+#+[ \t]*)$/.exec(line.text);
  if (closing?.[1] && pos - line.from > line.text.length - closing[1].length) return true;
  // At the start of an HTML block's first line, which would no longer open it.
  if (
    pos === line.from &&
    /^ {0,3}<[A-Za-z/!?]/.test(line.text) &&
    within(state, pos, 1, BLOCK_NODES)
  ) {
    return true;
  }
  // At the end of an HTML block's last line, which the link would join.
  if (
    pos === line.to &&
    within(state, pos, -1, BLOCK_NODES) &&
    !within(state, pos, 1, BLOCK_NODES)
  ) {
    return true;
  }
  if (inLinkSyntax(state, pos)) return true;
  const prefix = BLOCK_PREFIX.exec(line.text)?.[0] ?? '';
  if (!/[>\-*+\d#]/.test(prefix)) return false;
  // The end of the markers, without the space after the last one.
  const markers = prefix.replace(/[ \t]+$/, '').length;
  const at = pos - line.from;
  // The empty paragraph Return opened in a quote, where its line is the quote's `>` alone: what is
  // written at its end is the paragraph's text, as what is typed there is.
  if (at === line.text.length && /^[ \t>]+$/.test(line.text) && onOpenLine(state, pos))
    return false;
  // At the end of the markers: before their space, or at the end of a line that is markers alone.
  return (
    at < markers || (at === markers && (markers < prefix.length || markers === line.text.length))
  );
}

/**
 * Whether `pos` is on the empty line Return or Shift-Return opened (`blocks/open.ts`): the empty
 * paragraph, with the indent of the item it is in, or the line that holds a no-break space. It
 * looks like a blank line between blocks and is a place to write on, as typing there does (#1886).
 */
function onOpenLine(state: EditorState, pos: number): boolean {
  const open = openBlock(state);
  return !!open && pos >= open.empty.from && pos <= open.empty.to;
}

/**
 * The range an image written at `range` replaces: on the empty line Shift-Return opened, the
 * no-break space that holds the line with it, which the first thing written there replaces, as the
 * first character typed does (`blocks/shift-line.ts`), so that the file never gets it.
 */
function overHold(state: EditorState, range: { from: number; to: number }) {
  const open = openBlock(state);
  if (!open?.line || range.from !== range.to || !onOpenLine(state, range.from)) return range;
  const at = range.from;
  if (state.sliceDoc(at, at + 1) === EMPTY_LINE_HOLD) return { from: at, to: at + 1 };
  if (state.sliceDoc(at - 1, at) === EMPTY_LINE_HOLD) return { from: at - 1, to: at };
  return range;
}

/** The blocks of HTML, whose first line opens them. */
const BLOCK_NODES = ['HTMLBlock', 'CommentBlock'];

/**
 * Whether a link at `pos` would stand in the syntax of a link or an image and break it: anywhere in
 * an image's own link, and in a link's but in its text (between `[` and `]`, where an image is
 * drawn): at `](`, in the address, before the `)`.
 */
function inLinkSyntax(state: EditorState, pos: number): boolean {
  for (const side of [-1, 1] as const) {
    for (
      let node: SyntaxNode | null = treeAt(state, pos).resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (node.name !== 'Link' && node.name !== 'Image') continue;
      if (!(node.from < pos && pos < node.to)) continue;
      if (node.name === 'Image') return true;
      // The link's text: from after its `[` to its `]`.
      const marks = node.getChildren('LinkMark');
      const open = marks[0];
      const close = marks.find((mark) => state.sliceDoc(mark.from, mark.to) === ']');
      if (!open || !close) return false;
      return !(pos >= open.to && pos <= close.from);
    }
  }
  return false;
}

/**
 * The gap between blocks where an image put at `from`–`to` goes instead (#1601): where it would not
 * be drawn (`undrawn`), or would break a block's syntax (`inBlockSyntax`), the gap after the block it
 * was put in, if the document takes an image there. Null where it goes where it was put, and in code,
 * which refuses it with its own reason.
 */
export function pictureGap(
  state: EditorState,
  from: number,
  to: number,
): { pos: number; before: string; after: string } | null {
  if (inCode(state, from)) return null;
  const moved =
    undrawn(state, from) ||
    undrawn(state, to) ||
    inBlockSyntax(state, from) ||
    inBlockSyntax(state, to);
  if (!moved) return null;
  const gap = gapAfter(state, to);
  if (!gap) return null;
  // (Their change in the way there too: the gap all the same, where `holdSpot` finds the place that
  // keeps it whole, #2445.)
  const there = refusal(state, gap.pos, gap.pos, gap);
  if (there === null || there === THEIRS_IN_WAY) return gap;
  const tries: { pos: number; before: string; after: string }[] = [];
  // At the end of a file that is front matter alone, after the closing line's line break: there
  // the image starts the body, which Track Changes writes.
  if (gap.before === '\n\n' && state.sliceDoc(gap.pos, gap.pos + 1) === '\n') {
    tries.push({ pos: gap.pos + 1, before: '\n', after: gap.after });
  }
  // In front of a block that Track Changes takes nothing in front of (a list, a quote, a rule, a
  // fence), the same gap from its other side: at the end of the block above, set apart by a blank
  // line.
  let end = gap.pos;
  while (end > 0 && /\s/.test(state.sliceDoc(end - 1, end))) end--;
  if (end > 0 && end < gap.pos) tries.push({ pos: end, before: '\n\n', after: '' });
  return (
    tries.find((place) => {
      const why = refusal(state, place.pos, place.pos, place);
      return why === null || why === THEIRS_IN_WAY;
    }) ?? null
  );
}

/** The nodes that are whole blocks, which a tracked change's marker at a line's start makes of a paragraph. */
const BLOCKS = new Set(['HTMLBlock', 'CommentBlock']);

/** A pending change's marker, as docs/format.md §2.1 writes it. */
const MARKER =
  /<!--(?:\/[bcdfghjkmnpqrstvwxz][bcdfghjkmnpqrstvwxz2-9]{3}|(?:ins|del|sub|fmt|hl|cmt|split) [bcdfghjkmnpqrstvwxz][bcdfghjkmnpqrstvwxz2-9]{3}(?: (?:(?!-->).)*)?)-->/g;

/**
 * The node, of the kinds in `UNDRAWN`, that `pos` is strictly inside: the same one on both sides of
 * it, so that the gap between two images or two tags, or between a comment's closer and the next
 * marker, is inside neither.
 */
function undrawnNodeAt(state: EditorState, pos: number): SyntaxNode | null {
  const around = (side: -1 | 1) => {
    for (
      let node: SyntaxNode | null = treeAt(state, pos).resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (UNDRAWN.includes(node.name)) return node;
    }
    return null;
  };
  const before = around(-1);
  const after = around(1);
  return before && after && before.from === after.from && before.to === after.to ? before : null;
}

/**
 * Whether the block `node`, which holds `pos`, is a paragraph that a pending change's marker at its
 * start made an HTML block (a line that begins `<!--` is one to the `-->`), and `pos` is outside the
 * markers in it: an image goes there, as in any paragraph.
 */
function markerLed(state: EditorState, node: SyntaxNode, pos: number): boolean {
  const text = state.sliceDoc(node.from, node.to);
  const first = new RegExp(MARKER.source, 'y').exec(text);
  if (!first) return false;
  for (const found of text.matchAll(MARKER)) {
    const from = node.from + found.index;
    if (pos > from && pos < from + found[0].length) return false;
  }
  return true;
}

/**
 * Whether `pos` is inside display math, which the parse doesn't know: the `$$` before it, counted
 * outside fenced code and inline code, are odd in number.
 */
function insideMath(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const count = (text: string) => (text.replace(/`+[^`]*`+/g, '').match(/\$\$/g) ?? []).length;
  let opened = count(line.text.slice(0, pos - line.from));
  let fence = false;
  for (let n = 1; n < line.number; n++) {
    const text = state.doc.line(n).text;
    if (/^\s*(?:```|~~~)/.test(text)) fence = !fence;
    else if (!fence) opened += count(text);
  }
  return opened % 2 === 1;
}

/**
 * Why the document takes no image in `from`–`to`, or null when it does: in code, where none is
 * drawn, or by what the edit would be refused for, asked of the editing rules themselves so that none is repeated here.
 */
/** The probe's write, kept per state: the refusal and the trial beside another person's change
 * read the same one, which in a long document is the costly part (#2443 review). */
const probes = new WeakMap<EditorState, Map<string, Transaction>>();
function probeWrite(state: EditorState, from: number, to: number, insert: string): Transaction {
  let known = probes.get(state);
  if (!known) probes.set(state, (known = new Map<string, Transaction>()));
  const key = `${from} ${to} ${insert}`;
  let tr = known.get(key);
  if (!tr) {
    tr = state.update({ changes: { from, to, insert }, userEvent: 'input.image' });
    known.set(key, tr);
  }
  return tr;
}

function refusal(
  state: EditorState,
  from: number,
  to: number,
  wrap?: { before: string; after: string },
): string | null {
  if (inCode(state, from)) return IMAGE_IN_CODE;
  if (undrawn(state, from)) return IMAGE_NOT_DRAWN;
  const probe = probeWrite(state, from, to, wrap ? wrap.before + PROBE + wrap.after : PROBE);
  const refused = probe.effects.find((effect) => effect.is(refusedEditEffect));
  // (Refused for it where nobody can be asked, #2445: the same; and for their comments alone in the
  // way, `TAKES_IN`, which is held where somebody can be.)
  if (refused) {
    return refused.value === THEIRS_TAKEN_IN || refused.value === TAKES_IN
      ? THEIRS_IN_WAY
      : refused.value;
  }
  if (probe.docChanged) return null;
  // Held for a question (another person's change in the way, as on a lazy line, #2445): not there,
  // and the picture tries its other places, which keep their change whole (`THEIRS_IN_WAY`).
  return wasHeld(probe) ? THEIRS_IN_WAY : IMAGE_IN_CODE;
}

/** The line breaks around a block of its own, and whether it goes in a list item (`itemGap`). */
interface Wrap {
  before: string;
  after: string;
  item?: true | undefined;
  /** Written without tracking, once the person says so: no tracked write leaves another person's
   * change whole there (#2412). */
  ask?: true | undefined;
  /** Already the place that leaves every other person's change whole (`whole`). */
  placed?: true | undefined;
  /** Where the picture went instead of where it was put, and whose change made it: said once it is
   * written, or asked in these words where it is written without tracking (#2443 review). */
  moved?: { where: string; whose: string } | undefined;
  /** Where the picture was put, before `pictureGap` moved it to a block of its own. */
  origin?: number | undefined;
}

/** Other people's pending changes, each with its segments' text: what a drop must leave as it is. */
function othersMarks(state: EditorState, text: string): string {
  const author = state.facet(authorFacet)?.handle;
  return parse(text)
    .marks.filter((mark) => mark.entry.by !== author)
    .map(
      (mark) =>
        `${mark.id} ${mark.kind} ${mark.payload ?? ''} ${mark.segments
          .map((segment) => text.slice(segment.content.from, segment.content.to))
          .join('|')}`,
    )
    .join('\n');
}

/**
 * The top-level block that holds `pos`, from a tree that reaches past its end: null outside a
 * block, undefined where such a tree can't be had within `ms` (0: the tree the editor has). The
 * state's own tree covers only what the parser has reached, and its list then ends where the parse
 * stopped, inside a long list (#2321).
 */
function topBlock(
  state: EditorState,
  pos: number,
  ms: number,
): { from: number; to: number } | null | undefined {
  const { length } = state.doc;
  const deadline = Date.now() + ms;
  let upto = state.doc.lineAt(pos).to;
  for (;;) {
    const tree = ms
      ? ensureSyntaxTree(state, upto, Math.max(1, deadline - Date.now()))
      : syntaxTree(state);
    if (!tree || tree.length < state.doc.lineAt(pos).to) return undefined;
    let top = tree.resolveInner(pos, -1);
    while (top.parent && top.parent.parent) top = top.parent;
    if (!top.parent) return null;
    // Done once the parse has read the next line with text after the block, which is then no
    // part of it, or reached the end of the document: a parse that stopped ends its list there.
    if (tree.length >= length || tree.length >= nextText(state, top.to)) {
      return { from: top.from, to: top.to };
    }
    if (!ms || Date.now() >= deadline) return undefined;
    upto = Math.min(length, tree.length + Math.max(4096, tree.length - pos));
  }
}

/** The end of the first line with text after `pos`'s line; the document's length if none. */
function nextText(state: EditorState, pos: number): number {
  const { doc } = state;
  for (let n = doc.lineAt(pos).number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (line.text.trim()) return line.to;
  }
  return doc.length;
}

/**
 * Whether another person's pending change, or a comment of theirs, lies in the top-level block that
 * holds `pos`, or on the line after it: read from the parse the editor keeps, so nothing is parsed
 * again. Where that parse stops short of the block's end, as though one were there, so that the
 * trial decides.
 */
function othersNear(state: EditorState, pos: number): boolean {
  const parsed = state.field(parsedField, false);
  // No parse kept: as though one were there, so that the trial decides.
  if (!parsed) return true;
  const top = topBlock(state, pos, 0);
  if (top === undefined) return true;
  const from = top ? top.from : pos;
  const end = top ? top.to : pos;
  const to = state.doc.lineAt(Math.min(state.doc.length, end + 1)).to;
  const author = state.facet(authorFacet)?.handle;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== author &&
      mark.segments.some(
        (segment) => segment.open.from <= to && (segment.close ?? segment.content).to >= from,
      ),
  );
}

/**
 * The list's own gap under the top-level block that holds `pos`: the picture as a block of its own
 * right after the block's last line, a blank line before it. Null outside a block, or where the
 * parse can't reach the block's end within a tenth of a second.
 */
function listGap(state: EditorState, pos: number): (Wrap & { pos: number }) | null {
  const top = topBlock(state, pos, 100);
  if (!top) return null;
  return { pos: state.doc.lineAt(top.to).to, before: '\n\n', after: '' };
}

/**
 * Whether a picture written at `gap` leaves every other person's pending change as it was: not
 * refused, and not folded into the author's change, split around it or rewritten, once the picture
 * is written, accepted or rejected (#2260). Two trial edits, and the file parsed twelve times in all.
 */
function keepsOthers(state: EditorState, gap: BlockGap): boolean {
  if (refusal(state, gap.pos, gap.pos, gap) !== null) return false;
  const text = state.doc.toString();
  const probe = state.update({
    changes: { from: gap.pos, insert: gap.before + PROBE + gap.after },
    userEvent: 'input.image',
  });
  const after = probe.state.doc.toString();
  const theirs = othersMarks(state, text);
  // Theirs stays as it was once the picture is accepted or rejected too.
  const author = state.facet(authorFacet)?.handle;
  const mine = (mark: MarkRange) => mark.entry.by === author;
  return (
    othersMarks(state, after) === theirs &&
    othersMarks(state, applyChanges(after, acceptAll(after, mine))) === theirs &&
    othersMarks(state, applyChanges(after, rejectAll(after, mine))) === theirs
  );
}

/**
 * Whether another person's pending change is in the block at `pos` or in the blocks on either side
 * of it (`othersNear` of each): a picture written between two blocks is beside both.
 */
function othersAround(state: EditorState, pos: number): boolean {
  if (othersNear(state, pos)) return true;
  const { doc } = state;
  const line = doc.lineAt(pos);
  // Both sides: a split's break ends the block above with its marker, and the next has none.
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const next = doc.line(n);
    if (!next.text.trim()) continue;
    if (othersNear(state, next.from)) return true;
    break;
  }
  for (let n = line.number - 1; n >= 1; n--) {
    const previous = doc.line(n);
    if (previous.text.trim()) return othersNear(state, previous.to);
  }
  return false;
}

/**
 * The top-level blocks round `pos`, with every other person's change that reaches into them whole:
 * a replacement of a whole list starts with its opener on a line of its own, which the parse reads
 * as a block of its own. Null outside a block, or where the parse can't reach its end in time.
 */
function blocksWithTheirs(state: EditorState, pos: number): { from: number; to: number } | null {
  // At the start of a line, the block that starts there; on a line that is a change's opener
  // alone, which is no block, the change.
  const line = state.doc.lineAt(pos);
  const top =
    topBlock(state, pos, 100) ??
    (pos === line.from && line.text.trim() && pos < state.doc.length
      ? topBlock(state, pos + 1, 100)
      : null);
  const parsed = state.field(parsedField, false);
  const author = state.facet(authorFacet)?.handle;
  let { from, to } = top ?? { from: pos, to: pos };
  for (let round = 0; round < 8; round++) {
    let wider = false;
    for (const mark of parsed?.marks ?? []) {
      if (mark.entry.by === author) continue;
      const first = mark.segments[0];
      const last = mark.segments.at(-1);
      if (!first || !last) continue;
      const start = first.open.from;
      const end = (last.close ?? last.content).to;
      if (start > to || end < from || (start >= from && end <= to)) continue;
      from = Math.min(from, start);
      to = Math.max(to, end);
      wider = true;
    }
    for (const at of [from, to]) {
      const block = topBlock(state, at, 100);
      if (block && (block.from < from || block.to > to)) {
        from = Math.min(from, block.from);
        to = Math.max(to, block.to);
        wider = true;
      }
    }
    if (!wider) break;
  }
  return top || from < to ? { from, to } : null;
}

/** The question where a picture goes in only without tracking: whose change, and where it goes. */
function askWords(wrap: Wrap): string {
  const moved = wrap.moved;
  return untrackedTitle(
    moved
      ? `A picture here would change ${moved.whose}. It can go ${moved.where}, but only as an edit that isn’t tracked.`
      : 'A picture here would change another person’s change.',
  );
}

/** Whose pending change is in the blocks `run`, as the words name a person: "Bo Chen's change". */
function theirName(state: EditorState, run: { from: number; to: number }): string {
  const parsed = state.field(parsedField, false);
  const author = state.facet(authorFacet)?.handle;
  const mark = parsed?.marks.find(
    (each) =>
      each.entry.by !== author &&
      each.segments.some(
        ({ open, close }) => open.from <= run.to && (close ?? open).to >= run.from,
      ),
  );
  const by = mark?.entry.by;
  if (!by || by === 'unknown') return 'another person’s change';
  const name = parsed?.ledger.people.find((person) => person.handle === by)?.name ?? by;
  return `${name}’s change`;
}

/**
 * The block that starts at `pos` as the words name it: the list, the quote, the table, the code
 * block, the heading, or the text. The markers of changes at the line's start are no part of it.
 */
function blockWord(state: EditorState, pos: number): string {
  const line = state.doc.lineAt(pos);
  const text = line.text.replace(/^(?:<!--[^]*?-->)+/, '');
  if (/^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(text)) return 'the list';
  if (/^[ \t]*>/.test(text)) return 'the quote';
  if (/^[ \t]*\|/.test(text)) return 'the table';
  if (/^[ \t]{0,3}(?:`{3,}|~{3,})/.test(text)) return 'the code block';
  if (/^[ \t]{0,3}#{1,6}(?:[ \t]|$)/.test(text)) return 'the heading';
  // A setext heading: its text, then a line of `=` or `-` under it.
  if (text.trim() && line.number < state.doc.lines) {
    const under = state.doc.line(line.number + 1).text.replace(/<!--[^]*?-->/g, '');
    if (/^[ \t]{0,3}(?:=+|-+)[ \t]*$/.test(under)) return 'the heading';
  }
  return 'the text';
}

/**
 * The last block of `run` as the words name it (`blockWord`): what a picture put after the run
 * comes after, which may be another kind of block than the run's first (#2191).
 */
export function lastBlockWord(state: EditorState, run: { from: number; to: number }): string {
  const { doc } = state;
  // The last line of the run with text of its own, not a marker alone.
  let n = doc.lineAt(run.to).number;
  const first = doc.lineAt(run.from).number;
  while (
    n > first &&
    !doc
      .line(n)
      .text.replace(/<!--[^]*?-->/g, '')
      .trim()
  )
    n--;
  const block = topBlock(state, doc.line(n).to, 100);
  return blockWord(state, block && block.from >= run.from ? block.from : doc.line(n).from);
}

/**
 * The place beside the blocks that hold `pos` (`blocksWithTheirs`) where a picture, a block of its
 * own, leaves every other person's change whole (`wholeForOthers`): after them, else in front of
 * them; tracked where the editing rules write it so, else without tracking, which is asked about.
 * Null where none does.
 */
function whole(
  state: EditorState,
  pos: number,
  origin = pos,
): (Wrap & { pos: number; ask?: true }) | null {
  let run = blocksWithTheirs(state, pos);
  // A block of its own between two blocks is beside both: where the one above holds another
  // person's change (a split's break ends it with its marker), the run takes it in too.
  const { doc } = state;
  for (let n = doc.lineAt(pos).number - 1; run && n >= 1; n--) {
    const above = doc.line(n);
    if (!above.text.trim()) continue;
    if (above.to < run.from && othersNear(state, above.to)) {
      const more = blocksWithTheirs(state, above.to);
      if (more) run = { from: Math.min(run.from, more.from), to: Math.max(run.to, more.to) };
    }
    break;
  }
  const places: (Wrap & { pos: number })[] = [];
  // Put on an item's bullet: the start of its text, the nearest place, in the text as a paste there is.
  const line = state.doc.lineAt(origin);
  const bullet = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(line.text);
  if (bullet && origin < line.from + bullet[0].length) {
    places.push({ pos: line.from + bullet[0].length, before: '', after: '', placed: true });
  }
  if (run) {
    const whose = theirName(state, run);
    places.push({
      pos: state.doc.lineAt(run.to).to,
      before: '\n\n',
      after: '',
      moved: { where: `after ${lastBlockWord(state, run)}`, whose },
    });
    places.push({
      pos: run.from,
      before: '',
      after: '\n\n',
      moved: { where: `in front of ${blockWord(state, run.from)}`, whose },
    });
  }
  const tracked = places.find(
    (place) =>
      refusal(state, place.pos, place.pos, place) === null &&
      wholeForOthers(state, { from: place.pos, to: place.pos }, place),
  );
  if (tracked) return tracked;
  // With Track Changes off every write is untracked already, and nothing is asked.
  if (!state.field(trackingField, false)) return null;
  const untracked = places.find(
    (place) =>
      place.moved && wholeForOthers(state, { from: place.pos, to: place.pos }, place, true),
  );
  return untracked ? { ...untracked, ask: true } : null;
}

/**
 * The blocks round `range`, with the block on either side and every other person's change that
 * reaches into them (`blocksWithTheirs`), and the ledger: the text and the written text cut to them,
 * where the write changed nothing else in the body. Null where they can't be cut so.
 */
function trialWindow(
  state: EditorState,
  range: { from: number; to: number },
  written: string,
): { text: string; written: string } | null {
  const { doc } = state;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  if (!ledger) return null;
  const around = (pos: number) => blocksWithTheirs(state, pos) ?? { from: pos, to: pos };
  const run = around(range.from);
  let from = Math.min(run.from, range.from);
  let to = Math.max(run.to, range.to);
  // The block on either side, with what reaches into it.
  for (let n = doc.lineAt(from).number - 1; n >= 1; n--) {
    const line = doc.line(n);
    if (!line.text.trim()) continue;
    from = Math.min(from, around(line.from).from);
    break;
  }
  for (let n = doc.lineAt(to).number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.trim() || line.from >= ledger.from) continue;
    to = Math.max(to, around(line.to).to);
    break;
  }
  from = doc.lineAt(from).from;
  to = doc.lineAt(to).to;
  if (to > ledger.from) return null;
  const text = doc.toString();
  const writtenLedger = parse(written).ledgerRange;
  if (!writtenLedger) return null;
  const delta = writtenLedger.from - ledger.from;
  if (
    written.slice(0, from) !== text.slice(0, from) ||
    written.slice(to + delta, writtenLedger.from) !== text.slice(to, ledger.from)
  ) {
    return null;
  }
  const body = text.slice(from, to);
  const writtenBody = written.slice(from, to + delta);
  const parsed = state.field(parsedField, false);
  if (!parsed) return null;
  return {
    text: body + ledgerFor(parsed, text, body),
    written: writtenBody + ledgerFor(parse(written), written, writtenBody),
  };
}

/** The file's ledger with the entries of the marks and threads in `body` alone, as the file writes it. */
function ledgerFor(parsed: Parsed, text: string, body: string): string {
  const range = parsed.ledgerRange;
  if (!range) return '';
  const tail = text.slice(range.from);
  const open = tail.indexOf('<!-- redlines');
  const close = tail.indexOf('-->', open);
  if (open < 0 || close < 0) return tail;
  const held = (id: string) => body.includes(id);
  const { ledger } = parsed;
  const trimmed = {
    ...ledger,
    marks: Object.fromEntries(Object.entries(ledger.marks).filter(([id]) => held(id))),
    comments: ledger.comments.filter((thread) => held(thread.id)),
  };
  return tail.slice(0, open) + serializeLedger(trimmed) + tail.slice(close + 3);
}

/**
 * Whether a picture written at `range` (as a block of its own with `wrap`) leaves every other
 * person's pending change whole in every order of deciding: the author's change and theirs, each
 * accepted or rejected, one first and then the other, never throws, gives the file theirs alone
 * would where the author's is rejected, and the same blocks with the picture added where it is
 * accepted (#2412). True with no trial where no other person's change is near.
 */
function wholeForOthers(
  state: EditorState,
  range: { from: number; to: number },
  wrap?: { before: string; after: string },
  untracked = false,
): boolean {
  if (!untracked && !othersAround(state, range.from)) return true;
  const insert = wrap ? wrap.before + PROBE + wrap.after : PROBE;
  let text = state.doc.toString();
  let written: string;
  if (untracked) written = applyChanges(text, [{ ...range, insert }]);
  else {
    const after = probeWrite(state, range.from, range.to, insert).state.doc;
    // Refused: the editing rules say why when it is written.
    if (after === state.doc) return true;
    written = after.toString();
  }
  if (othersMarks(state, written) !== othersMarks(state, text)) return false;
  // The orders are tried on the blocks round the spot and the ledger alone, where nothing else
  // changed: a long document is read a few times, not a dozen (#2443 review).
  const window = trialWindow(state, range, written);
  if (window) ({ text, written } = window);
  const author = state.facet(authorFacet)?.handle;
  const mine = (mark: MarkRange) => mark.entry.by === author;
  const theirs = (mark: MarkRange) => mark.entry.by !== author;
  // The author's side is decided by the write itself: written with no mark of theirs (Track Changes
  // off, or the untracked write), the picture is in every order, and only the blocks are compared.
  const anyMine = parse(written).marks.some(mine) && !untracked;
  const blocks = (view: string) =>
    view
      .replace(PROBE, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line)
      .join('\n');
  try {
    for (const decide of [acceptAll, rejectAll]) {
      const want = newestView(applyChanges(text, decide(text, theirs))).text;
      for (const own of [acceptAll, rejectAll]) {
        const first = applyChanges(written, own(written, mine));
        const mineFirst = applyChanges(first, decide(first, theirs));
        const second = applyChanges(written, decide(written, theirs));
        const theirsFirst = applyChanges(second, own(second, mine));
        for (const file of [mineFirst, theirsFirst]) {
          const got = newestView(file).text;
          if (own === rejectAll && anyMine ? got !== want : blocks(got) !== blocks(want)) {
            return false;
          }
          // The picture on a line of its own or in a line's text, never in front of a block's marker.
          if (got.includes(`${PROBE}- `) || /!\[\]\([^)]*\)(?:[-*+]|\d+[.)]) /.test(got))
            return false;
        }
      }
    }
  } catch {
    return false;
  }
  return true;
}

/** Whether a gap may take the picture, kept per state: a drag over the same item asks once. */
const writableGaps = new WeakMap<EditorState, Map<string, boolean>>();

/** How many trials were run, for the tests that hold a drag to its cost. */
export const dropTrials = { count: 0 };

/**
 * Whether a list item's gap may take the picture as it is (#2260). Where no other person's change
 * is in the list, it may, with no trial: the drag reads the parse the editor keeps and nothing
 * else. Where one is, the trial (`keepsOthers`) decides, once per gap and state. An item's gap that
 * may not falls back to the list's own.
 */
function writable(state: EditorState): (gap: BlockGap) => boolean {
  return (gap) => {
    if (!gap.item || !othersNear(state, gap.pos)) return true;
    let known = writableGaps.get(state);
    if (!known) writableGaps.set(state, (known = new Map<string, boolean>()));
    const key = `${gap.pos} ${gap.before} ${gap.after}`;
    const kept = known.get(key);
    if (kept !== undefined) return kept;
    dropTrials.count++;
    const ok = keepsOthers(state, gap);
    known.set(key, ok);
    return ok;
  };
}

/**
 * The position of the text under the client point `at`, or null when the point is over none: over
 * the sidebar, the title bar or a card, or below the end of the document. CodeMirror gives a position
 * for any point, the start or the end of the document for one above or below the text and the
 * nearest on a line for one beside it, so what is under the point is asked first. That holds for a
 * scrolled document too, whose text goes on under the title bar.
 */
function textAt(view: EditorView, at: { x: number; y: number }): number | null {
  const hit = view.root.elementFromPoint(at.x, at.y);
  return hit && view.contentDOM.contains(hit) ? view.posAtCoords(at) : null;
}

/**
 * A spot for the links of images: the gap between blocks that the client point `at` is nearest, if
 * given and over some text (a block of its own, as for a drop line), else the selection, which a
 * paste replaces and a drop leaves. A point that is over no text, in a margin, the sidebar or below
 * the text, is no place: the caret is. Null when the document
 * takes no image there, which `notice` then says.
 */
export function imageSpot(
  view: EditorView,
  at: { x: number; y: number } | undefined,
  notice: ((message: string) => void) | undefined,
): ImageSpot | null {
  const { state } = view;
  const { main } = state.selection;
  const point = at ? textAt(view, at) : null;
  if (state.field(viewModeField, false) === 'raw') {
    // A spot the host asks for in Plain while Track Changes is on has no edit to ask about yet: a
    // pasted or dropped file asks first (`images`), and a spot asked for is none.
    if (rawIsReadOnly(state)) {
      notice?.(RAW_READ_ONLY);
      return null;
    }
    return plainSpot(view, plainRange(view, point));
  }
  // A file dropped on the text lands between blocks, as a block of its own, at the gap that the
  // drop line shows, as an image dragged from the sidebar does (#674, #681): never in the middle of
  // another block.
  if (at && point != null) {
    const near = nearestGap(view, at.y, writable(view.state));
    if (near) {
      const { gap } = near;
      return blockSpot(
        view,
        gap.pos,
        { before: gap.before, after: gap.after, item: gap.item },
        notice,
      );
    }
  }
  // Cells selected are no one place for a link, and replacing them would take the table apart.
  const range =
    point != null
      ? { from: point, to: point }
      : at || main.empty || rectOf(state)
        ? { from: main.head, to: main.head }
        : { from: main.from, to: main.to };
  return holdSpot(view, overHold(state, range), notice);
}

/**
 * Where a picture goes in Plain, which shows the file's own text (#2326): its Markdown goes in as text
 * at the caret, replacing the selection as a paste does, or at the text a drop is over. No place is
 * looked for, no indent written and nothing moved, whatever the line is (an item, a quote, a table
 * row, a code block).
 */
function plainRange(view: EditorView, point: number | null): { from: number; to: number } {
  const text = view.state.doc.toString();
  if (point != null) {
    const at = outsideMarkers(text, point);
    return { from: at, to: at };
  }
  const { main } = view.state.selection;
  const from = outsideMarkers(text, main.from);
  const to = outsideMarkers(text, main.to);
  // An end inside a marker: the link after it, the selection kept (#2431's review).
  return from !== main.from || to !== main.to ? { from: to, to } : { from, to };
}

/** A marker comment's opening: an insertion, deletion, substitution, split, highlight, comment,
 * format change or a closer. */
const MARKER_START = /^<!--(?:ins|del|sub|split|hl|cmt|fmt)[ \t]|^<!--\//;

/**
 * `pos`, or, where it is strictly inside a marker comment of a change, beside that comment outside
 * the mark: before the opener of a mark that holds text (an insertion, a substitution, a highlight,
 * a comment, a format change), so that the link isn't written into another person's text; after a
 * closer, a deletion or a split. Inside a ledger, or past the last one, at the end of the body
 * before it. A link written into either would leave the format unable to read the mark (#2431's
 * review).
 */
function outsideMarkers(text: string, pos: number): number {
  const parsed = parse(text);
  for (const ledger of parsed.earlierLedgers) {
    if (pos > ledger.from && pos < ledger.to) return ledger.from;
  }
  // The last ledger to the end of the file.
  const ledger = parsed.ledgerRange;
  if (ledger && pos > ledger.from && (pos < ledger.to || text.slice(ledger.to).trim() === '')) {
    return ledger.from;
  }
  const start = text.lastIndexOf('<!--', pos - 1);
  if (start < 0 || !MARKER_START.test(text.slice(start, start + 12))) return pos;
  const end = text.indexOf('-->', start + 4);
  if (end < 0) return pos;
  if (!(pos > start && pos < end + 3)) return pos;
  return /^<!--(?:ins|sub|hl|cmt|fmt)[ \t]/.test(text.slice(start, start + 12)) ? start : end + 3;
}

/** The spot of a picture in Plain (`plainRange`). */
function plainSpot(view: EditorView, range: { from: number; to: number }): ImageSpot | null {
  return holdSpot(view, range, undefined, undefined, true);
}

/**
 * A spot for an image that is a block of its own, at `pos`, which is where a block begins or ends
 * (the gaps of `image-drop.ts`): `before` and `after` are the line breaks that set the link apart
 * from the text on either side, written with it. Null when the document takes no image there.
 */
function blockSpot(
  view: EditorView,
  pos: number,
  wrap: Wrap,
  notice: ((message: string) => void) | undefined,
): ImageSpot | null {
  return holdSpot(view, { from: pos, to: pos }, notice, wrap);
}

/**
 * Keeps what is above a block written at `pos` where it is on the screen (#1574), for the next few
 * frames. CodeMirror keeps a page that is scrolled to its end at its end as the document grows, so
 * a picture dropped in the last screen scrolled the page, and the text above the drop moved up it;
 * and the picture's height is counted before it draws and corrected as it arrives. The block above
 * `pos` is put back where it was, unless the person scrolls meanwhile. The block's place is read
 * now; the function it returns is called once the block is written, so that the first putting back
 * runs after CodeMirror's own measure, in the same frame, and the page is never painted moved.
 */
function keepAbove(view: EditorView, pos: number): () => void {
  const scroller = pageScroller(view);
  const win = view.dom.ownerDocument.defaultView;
  const place = Math.max(0, pos - 1);
  const was = view.coordsAtPos(place)?.top;
  if (!scroller || !win || was === undefined) return () => {};
  // The person scrolls, or presses a key, or the pointer goes down: nothing of theirs is undone.
  let theirs = false;
  const doc = view.dom.ownerDocument;
  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const mine = () => void (theirs = true);
  for (const type of events) doc.addEventListener(type, mine, { capture: true, passive: true });
  let frames = 0;
  const settle = () => {
    let now: number | undefined;
    try {
      now = theirs ? undefined : view.coordsAtPos(place)?.top;
    } catch {
      now = undefined;
    }
    if (now !== undefined && Math.abs(now - was) > 0.5) scroller.scrollTop += now - was;
    if (!theirs && now !== undefined && ++frames < 15) win.requestAnimationFrame(settle);
    else for (const type of events) doc.removeEventListener(type, mine, { capture: true });
  };
  return () => void win.requestAnimationFrame(settle);
}

/**
 * `pos`, or the start of the range the caret steps over that `pos` is inside: the end of the links
 * where Track Changes closed its insertion after them and hidden lines follow the closer (the blank
 * lines under an empty paragraph, the ledger), so that the caret never rests inside what it steps over.
 */
function outOfHidden(view: EditorView, pos: number): number {
  for (const source of view.state.facet(EditorView.atomicRanges)) {
    for (let range = source(view).iter(); range.value && range.from < pos; range.next()) {
      if (pos < range.to) return range.from;
    }
  }
  return pos;
}

/**
 * Holds `range` for links to come. In Plain (`plain`), the range as it is: the links go in as text
 * there, and with Track Changes on they were asked about before the spot was held (`images`).
 */
function holdSpot(
  view: EditorView,
  range: { from: number; to: number },
  notice: ((message: string) => void) | undefined,
  wrap?: Wrap,
  plain = false,
): ImageSpot | null {
  const plugin = view.plugin(spots);
  if (!plugin) return null;
  const { state } = view;
  // Where it wouldn't be drawn, or would break the syntax around it, the image goes on its own line
  // after the block it was put in, the nearest place where it is drawn (#1601), and nothing is said.
  const gap = wrap || plain ? null : pictureGap(state, range.from, range.to);
  if (gap) {
    return holdSpot(view, { from: gap.pos, to: gap.pos }, notice, {
      before: gap.before,
      after: gap.after,
      origin: range.from,
    });
  }
  const reason = plain ? null : refusal(state, range.from, range.to, wrap);
  // Their change in the way where it was put: the places that keep it whole, as below (#2445).
  const inWay = reason === THEIRS_IN_WAY && !wrap?.item && !wrap?.placed;
  // (A place written without tracking, once the person says so: what the tracked write would ask is
  // beside the point there.)
  const untrackedPlace = reason === THEIRS_IN_WAY && wrap?.ask === true;
  if (reason !== null && !inWay && !untrackedPlace) {
    notice?.(reason === THEIRS_IN_WAY ? IMAGE_IN_CODE : reason);
    return null;
  }
  // Beside another person's pending change, the picture goes where every order of deciding the two
  // people's changes gives a sound file; where it is, else in the list's own gap (#2412).
  // With Track Changes off the same, judged by the plain write, and nothing is asked: where no
  // place leaves their change whole, it is written where it was put, as any typing is (#2443 review).
  if (!wrap?.item && !wrap?.placed && (inWay || !wholeForOthers(state, range, wrap))) {
    const place = whole(state, range.from, wrap?.origin);
    if (place) {
      return holdSpot(view, { from: place.pos, to: place.pos }, notice, {
        before: place.before,
        after: place.after,
        placed: true,
        ...(place.ask ? { ask: true as const } : {}),
        ...(place.moved ? { moved: place.moved } : {}),
      });
    }
  }
  const spot: Spot = { ...range, text: state.sliceDoc(range.from, range.to), after: false };
  plugin.held.add(spot);
  /** Used, let go, or lost with its document: nothing more is written. */
  let spent = false;
  /** Where it is written without tracking: the person said so before the picture was saved. */
  let approved = false;
  const ask = wrap?.ask ? wrap : null;
  const letGo = () => {
    spent = true;
    return view.plugin(spots)?.held.delete(spot) ?? false;
  };
  return {
    insert: (paths) => {
      if (spent || !paths.length) return false;
      const held = view.plugin(spots)?.held;
      if (!held?.has(spot)) {
        // The document was replaced since, and the spot went with it.
        spent = true;
        notice?.(DOCUMENT_CHANGED);
        return false;
      }
      const before = view.state.doc;
      const { selection } = view.state;
      // A list item's gap was found writable in the state it was dropped in. The links of a file
      // come once it is saved, and the list may have changed meanwhile: it is asked again (#2260).
      // Where it no longer is, the picture goes to the list's own gap, as a drag there would have
      // put it, so that the saved picture keeps its link.
      if (
        wrap?.item &&
        view.state !== state &&
        !writable(view.state)({ pos: spot.to, ...wrap, above: null, below: null, item: true })
      ) {
        // The list's own gap is asked as a drop there is: where it would move another person's
        // change, the picture is let go, with the notice.
        const own = listGap(view.state, spot.to);
        if (!own || !writable(view.state)({ ...own, above: null, below: null, item: true })) {
          letGo();
          notice?.(DOCUMENT_CHANGED);
          return false;
        }
        spot.from = spot.to = own.pos;
        spot.text = '';
        wrap = { before: own.before, after: own.after };
      }
      // The text the spot covers is replaced only while it is all there: what was typed or written
      // in it since stays, and the links go after it.
      const replaces = before.sliceString(spot.from, spot.to) === spot.text;
      const from = replaces ? spot.from : spot.to;
      // The caret goes with the links only if it is still where they came, not if the person has
      // moved on while they were saved.
      const atSpot =
        selection.ranges.length === 1 &&
        selection.main.from >= spot.from &&
        selection.main.to <= spot.to;
      // Where the links end, once Track Changes has put its markers around them.
      const end: Spot = { from: spot.to, to: spot.to, text: '', after: true };
      held.add(end);
      // A block of its own, dropped between blocks, leaves what is above it where it is.
      const kept = wrap ? keepAbove(view, from) : null;
      if (wrap?.ask && approved) {
        try {
          view.dispatch({
            changes: {
              from,
              to: spot.to,
              insert: wrap.before + paths.map(imageLink).join('\n\n') + wrap.after,
            },
            userEvent: 'input.image',
            annotations: untrackedAnswerAnnotation.of(true),
          });
        } finally {
          letGo();
          held.delete(end);
          kept?.();
        }
        return view.state.doc !== before;
      }
      if (wrap?.ask) {
        try {
          return askUntrackedEdit(view, {
            title: askWords(wrap),
            changes: [
              {
                from,
                to: spot.to,
                insert: wrap.before + paths.map(imageLink).join('\n\n') + wrap.after,
              },
            ],
            userEvent: 'input.image',
            annotations: [],
          });
        } finally {
          letGo();
          held.delete(end);
          kept?.();
        }
      }
      try {
        view.dispatch({
          changes: {
            from,
            to: spot.to,
            insert: wrap
              ? wrap.before + paths.map(imageLink).join('\n\n') + wrap.after
              : paths.map(imageLink).join(' '),
          },
          userEvent: 'input.image',
          // In Plain with Track Changes on, the person made the edit without tracking already.
          ...(plain && rawIsReadOnly(view.state)
            ? { annotations: untrackedAnswerAnnotation.of(true) }
            : {}),
        });
      } finally {
        letGo();
        held.delete(end);
      }
      kept?.();
      // The editing rules refused it, and said why through `onNotice`: nothing was written.
      if (view.state.doc === before) return false;
      // Somewhere else than where it was put: the person is told where, and why.
      if (wrap?.moved) {
        notice?.(`The picture went ${wrap.moved.where}, which keeps ${wrap.moved.whose} whole.`);
      }
      // A block of its own leaves the caret where it was: the links are above or below it.
      if (atSpot && !wrap) {
        // The caret is at the end of the links, as a paste leaves it, where the preview draws the
        // image all the same (`freshImageField`).
        // Where Track Changes wrote the links as part of a larger insertion in front of the spot
        // (an empty paragraph held open with its blank line below, written with them), the end
        // maps to the insertion's front: the caret goes after the links in it (#2327).
        const links = paths.map(imageLink).join(' ');
        let caret = end.to;
        if (view.state.sliceDoc(caret - links.length, caret) !== links) {
          const ahead = view.state.sliceDoc(caret, caret + links.length + 512).indexOf(links);
          if (ahead >= 0) caret += ahead + links.length;
        }
        view.dispatch({ selection: { anchor: caret }, scrollIntoView: true });
        // Where the caret rests: the end of the links, or in front of the hidden closer that ends
        // the body's text when that is where the end is (#393), and in front of a closer that
        // hidden lines follow, never between the two.
        const rests = outOfHidden(view, view.state.selection.main.head);
        if (rests !== view.state.selection.main.head) {
          view.dispatch({ selection: { anchor: rests }, scrollIntoView: true });
        }
        view.dispatch({ effects: freshImageEffect.of(view.state.selection.main.head) });
      }
      return true;
    },
    release: () => void letGo(),
    // Where the picture can only go in without tracking, the person is asked before it is saved:
    // on Cancel nothing is saved, and nothing is left behind (#2443 review).
    ...(ask
      ? {
          ready: async () => {
            const title = askWords(ask);
            const asker = view.state.facet(untrackedAskFacet);
            if (!asker) {
              // Nobody to ask, in an embed that set no asker: nothing is saved, and the person is told.
              notice?.(`The picture wasn’t added. ${title}`);
              return false;
            }
            if (answeredAlready(view.state, 'untrackable', Date.now(), title)) {
              approved = true;
              return true;
            }
            const answer = await asker.ask('untrackable', untrackedWords('untrackable', { title }));
            approved = answer === 'make' && view.dom.isConnected;
            if (approved) view.dispatch({ effects: runOf('untrackable', Date.now(), title) });
            return approved;
          },
        }
      : {}),
  };
}

/**
 * The host's image saving (`EditorOptions.onImageFiles`), which a paste of HTML uses for the pictures
 * in it (Word's, whose bytes come with the HTML).
 */
export const imageSaverFacet = Facet.define<
  ((files: File[], spot: ImageSpot, pasted: boolean) => void) | undefined,
  ((files: File[], spot: ImageSpot, pasted: boolean) => void) | undefined
>({ combine: (values) => values[0] });

/** A picture the host fetched by its address: its bytes, their type and the extension to save with. */
interface FetchedImage {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
  extension: string;
}

/**
 * The host's fetch of a picture by address (`EditorOptions.onFetchImage`), which a paste from Google
 * Docs uses to save its pictures instead of leaving them linked to Google's addresses.
 */
export const imageFetcherFacet = Facet.define<
  ((url: string) => Promise<FetchedImage | null>) | undefined,
  ((url: string) => Promise<FetchedImage | null>) | undefined
>({ combine: (values) => values[0] });

/** The image files on a clipboard or in a drop, unless it holds web content (design §5.10). */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data || data.getData('text/html')) return [];
  return Array.from(data.files).filter((file) => file.type.startsWith('image/'));
}

/**
 * The spots that images being added will be written at, and, when the host takes images, the
 * paste and drop of image files: they go to the host with their spot, and the page does nothing
 * with them itself, not even where there is no spot to give.
 */
export function images(
  onImageFiles: ((files: File[], spot: ImageSpot, pasted: boolean) => void) | undefined,
  notice: ((message: string) => void) | undefined,
  projectImageLink?: (dragged: string) => string | null,
  hasFolder?: () => boolean,
): Extension {
  const base = [
    imageSaverFacet.of(onImageFiles),
    spots,
    freshImageField,
    ...(projectImageLink ? [projectDrops(projectImageLink, notice, hasFolder)] : []),
  ];
  if (!onImageFiles) return base;
  const take = (
    event: Event,
    view: EditorView,
    files: File[],
    pasted: boolean,
    at?: { x: number; y: number },
  ) => {
    if (!files.length) return false;
    event.preventDefault();
    // Plain while edits are tracked asks first, as for the text of a paste or a drop there, and the
    // picture's Markdown goes in at the caret once the person makes the edit without tracking. Where
    // nothing asks, Plain is read-only and `rawEditsRefused` has said why.
    if (rawIsReadOnly(view.state)) {
      const range = plainRange(view, at ? textAt(view, at) : null);
      askRawEdit(view, (asked) => {
        const spot = plainSpot(asked, range);
        if (spot) onImageFiles(files, spot, pasted);
      });
      return true;
    }
    const spot = imageSpot(view, at, notice);
    if (spot) onImageFiles(files, spot, pasted);
    return true;
  };
  return [
    ...base,
    fileDragLine(),
    EditorView.domEventHandlers({
      paste: (event, view) => take(event, view, imageFiles(event.clipboardData), true),
      drop: (event, view) =>
        take(event, view, imageFiles(event.dataTransfer), false, {
          x: event.clientX,
          y: event.clientY,
        }),
    }),
  ];
}

/** Whether a drag carries files from outside the page (Finder). Their types are known while they
 * are dragged; what kind of files they are is not, until the drop. */
function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/**
 * The line that shows, while files are dragged over the text, the gap between blocks that an image
 * would land at (#674): the same line as an image dragged from the sidebar draws.
 */
function fileDragLine(): Extension {
  const lines = new WeakMap<EditorView, ReturnType<typeof dropLine>>();
  const lineOf = (view: EditorView) => {
    let line = lines.get(view);
    if (!line) lines.set(view, (line = dropLine(view)));
    return line;
  };
  return [
    dropLinesFollow,
    EditorView.domEventHandlers({
      dragover(event, view) {
        if (!carriesFiles(event) || carriesProjectImage(event)) return false;
        // In Plain a file goes in at the text it is dropped on, and no gap is shown.
        const near =
          view.state.field(viewModeField, false) !== 'raw' &&
          textAt(view, { x: event.clientX, y: event.clientY })
            ? nearestGap(view, event.clientY, writable(view.state))
            : null;
        const { clientX: x, clientY: y } = event;
        if (near) {
          lineOf(view).show(near.y, near.left, () =>
            textAt(view, { x, y }) ? nearestGap(view, y, writable(view.state)) : null,
          );
        } else lineOf(view).hide();
        return false;
      },
      dragleave(event, view) {
        if (!carriesFiles(event)) return false;
        if (!(event.relatedTarget instanceof Node) || !view.dom.contains(event.relatedTarget)) {
          lineOf(view).hide();
        }
        return false;
      },
      drop(event, view) {
        if (carriesFiles(event)) lineOf(view).hide();
        return false;
      },
    }),
  ];
}

/** Whether a drag carries an image file of the project, as the sidebar sets it. */
function carriesProjectImage(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(PROJECT_IMAGE_TYPE);
}

/** What the host does with an image file of the project dragged into the document. */
interface ProjectDrops {
  linkFor: (dragged: string) => string | null;
  notice: ((message: string) => void) | undefined;
  /** Whether the document has a folder to link from; default yes. */
  hasFolder?: (() => boolean) | undefined;
}

const projectDropsFacet = Facet.define<ProjectDrops, ProjectDrops | null>({
  combine: (values) => values[0] ?? null,
});

const dropLines = new WeakMap<EditorView, ReturnType<typeof dropLine>>();
const dropLineOf = (view: EditorView) => {
  let line = dropLines.get(view);
  if (!line) dropLines.set(view, (line = dropLine(view)));
  return line;
};

/**
 * The pointer of a drag of an image file from the sidebar is at client height `y`: a line shows the
 * gap between blocks it is nearest. In Plain no line shows: the link goes in as text at the pointer,
 * as a file dropped from Finder does (#2193). False where the document takes no such drag.
 */
export function overProjectImage(view: EditorView, y: number): boolean {
  // Raw, with Track Changes on, takes no image: no line, and the drop is not allowed.
  const drops = view.state.facet(projectDropsFacet);
  // A document with no folder takes no such drag either: no line, and the drop is not allowed.
  if (!drops || rawIsReadOnly(view.state) || drops.hasFolder?.() === false) return false;
  if (view.state.field(viewModeField, false) === 'raw') {
    dropLineOf(view).hide();
    return true;
  }
  const near = nearestGap(view, y, writable(view.state));
  if (near) {
    dropLineOf(view).show(near.y, near.left, () => nearestGap(view, y, writable(view.state)));
  } else dropLineOf(view).hide();
  return true;
}

/** The drag is over: the line goes. */
export function leaveProjectImage(view: EditorView): void {
  dropLineOf(view).hide();
}

/**
 * An image file of the project, `dragged`, is dropped at client height `y`: a link to it is written
 * as a block of its own at the nearest gap between blocks, as the person's own insertion (tracked
 * while Track Changes is on, one step for Undo). In Plain, the source, it goes in as text at the
 * text under the pointer (`x`, `y`), or at the caret off the text, as a file dropped from Finder
 * does (#2193). The host says what to write (`projectImageLink`).
 */
export function dropProjectImage(view: EditorView, y: number, dragged: string, x?: number): void {
  dropLineOf(view).hide();
  const drops = view.state.facet(projectDropsFacet);
  if (!drops || rawIsReadOnly(view.state)) return;
  if (drops.hasFolder?.() === false) {
    drops.notice?.(NO_FOLDER);
    return;
  }
  const link = dragged ? drops.linkFor(dragged) : null;
  if (link === null) {
    drops.notice?.(NO_LINK);
    return;
  }
  if (view.state.field(viewModeField, false) === 'raw') {
    const point = x === undefined ? null : textAt(view, { x, y });
    plainSpot(view, plainRange(view, point))?.insert([link]);
    return;
  }
  const near = nearestGap(view, y, writable(view.state));
  if (!near) return;
  const { gap } = near;
  blockSpot(view, gap.pos, { before: gap.before, after: gap.after }, drops.notice)?.insert([link]);
}

/**
 * The drag of an image file from the sidebar (#681): a line shows the gap between blocks that the
 * pointer is nearest, and the drop writes a link, a block of its own, there. The sidebar's rows are
 * dragged with the pointer (`overProjectImage`, `dropProjectImage`), since the app's web view
 * delivers no drag events of the page's own; a drag that carries the file's path as data (a page
 * that has them) is the same.
 */
function projectDrops(
  linkFor: (dragged: string) => string | null,
  notice: ((message: string) => void) | undefined,
  hasFolder?: () => boolean,
): Extension {
  return [
    projectDropsFacet.of({ linkFor, notice, hasFolder }),
    dropLinesFollow,
    EditorView.domEventHandlers({
      dragover(event, view) {
        if (!carriesProjectImage(event)) return false;
        if (!overProjectImage(view, event.clientY)) return false;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        return true;
      },
      dragleave(event, view) {
        if (!carriesProjectImage(event)) return false;
        if (!(event.relatedTarget instanceof Node) || !view.dom.contains(event.relatedTarget)) {
          leaveProjectImage(view);
        }
        return false;
      },
      drop(event, view) {
        if (!carriesProjectImage(event)) return false;
        event.preventDefault();
        dropProjectImage(
          view,
          event.clientY,
          event.dataTransfer?.getData(PROJECT_IMAGE_TYPE) ?? '',
          event.clientX,
        );
        return true;
      },
    }),
  ];
}
