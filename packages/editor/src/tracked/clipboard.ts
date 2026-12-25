// Copy, cut and paste (design §5.10). In Clean and Redlines, what is copied or cut is the newest
// text of the selection (format §8): what it reads with every change accepted, without markers,
// deleted text or the ledger. Plain copies the source as written.
//
// A paste never creates marks from the clipboard's content. In Clean and Redlines, pasted text that
// holds Redlines markup becomes its newest text before it goes in, so it is plain text of the
// paster's own, an insertion of theirs while Track Changes is on. Plain, where markup is edited by
// hand, pastes the text as it is.
//
// Rich text goes both ways outside Plain. A copy also puts the same newest text on the clipboard as
// HTML (clipboard/copy-html.ts), and a paste whose clipboard has HTML that says more than its plain
// text is turned into Markdown (clipboard/paste-html.ts), which then goes in as a plain-text paste
// does, through the guard above. Paste as Plain Text never reads HTML: it sends the text alone.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import type { ImageSpot } from '../api.ts';
import { dialectFacet } from '../dialect.ts';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import {
  newestView,
  parse,
  type Range,
  serializeLedger,
  type Thread,
  type WarningCode,
  newestOldTextOf,
} from '@redlines/format';
import { type FontStacks, destination, fontStack } from '../clipboard/copy-html.ts';
import { documentHtml } from '../clipboard/document-html.ts';
import { pageFormulas } from '../clipboard/document-math.ts';
import { imageReader, imageResolver, sourceOf } from '../preview/image.ts';
import {
  type PictureSink,
  encodeUrl,
  htmlToMarkdown,
  htmlToRange,
  withPictureLinks,
} from '../clipboard/paste-html.ts';
import { noticeFacet } from '../image-size.ts';
import {
  destination as pathDestination,
  imageFetcherFacet,
  imageSaverFacet,
  pictureGap,
} from '../images.ts';
import { place } from '../clipboard/place.ts';
import { pasteListItems } from '../blocks/keys.ts';
import { looksLikeItems, parseClock, type ParseClock } from '../blocks/paste.ts';
import { emojiLookup } from '../preview/emoji.ts';
import { loadedMathEngine } from '../preview/math.ts';
import { heldRemoteImages } from '../preview/image.ts';
import { headCell, rectOf } from '../table/cells.ts';
import {
  cellFromPlain,
  copyOfCells,
  partsToHtml,
  type TableCopy,
  tsvToRange,
} from '../table/clipboard.ts';
import { pasteRange } from '../table/paste.ts';
import { viewModeField } from './field.ts';
import { treeThrough } from '../blocks/structure.ts';

/** The warnings the format gives a marker that makes no mark, with the marker's range. */
const STRAY: ReadonlySet<WarningCode> = new Set([
  'unclosed-mark',
  'unopened-close',
  'kind-mismatch',
  'duplicate-id',
]);

/** A comment's anchor, whose thread may be in another file's ledger. */
const ANCHOR = /<!--cmt ([a-z0-9]{4})(?: [^\r\n]*?)?-->/g;

/**
 * The newest text of `text`. Comment anchors whose threads are not in its own ledger are content to
 * the format; given threads of their own, they are marks too, which the newest text leaves out.
 */
function newest(text: string): string {
  const own = newestView(text).text;
  const ids = [...new Set(Array.from(own.matchAll(ANCHOR), ([, id]) => id!))];
  if (!ids.length) return own;
  const threads = ids.map((id): Thread => ({
    id,
    by: 'unknown',
    at: '',
    likes: [],
    replies: [],
    text: '',
  }));
  const ledger = serializeLedger({ version: 1, people: [], marks: {}, comments: threads });
  const result = newestView(`${own}\n\n${ledger}`).text;
  // In code, such as an unclosed fence, the ledger is text too, and the anchors make no marks.
  return result.includes(ledger) ? own : result;
}

/** `text` without the markers that make no mark in it. */
function withoutStrays(text: string): string {
  const strays: Range[] = parse(text)
    .warnings.flatMap(({ code, range }) => (STRAY.has(code) && range ? [range] : []))
    .sort((a, b) => b.from - a.from);
  let result = text;
  let end = Infinity;
  for (const { from, to } of strays) {
    if (to > end) continue;
    result = result.slice(0, from) + result.slice(to);
    end = from;
  }
  return result;
}

/**
 * Text as plain text, for a paste: its newest text (format §8), without the markers of its marks,
 * the text they deleted or its ledger, and without the markers that make no mark in it alone but
 * would where it is pasted, such as an opener whose closer was left behind, or the anchor of a
 * thread in another file's ledger. Text without markup comes back as it is, as does markup in code.
 */
export function plainText(text: string): string {
  let plain = text;
  // Taking markers out can bring the halves of another together; a few rounds are plenty.
  for (let round = 0; round < 4 && plain.includes('<!--'); round++) {
    const next = withoutStrays(newest(plain));
    if (next === plain) break;
    plain = next;
  }
  return plain;
}

/** What CodeMirror copies: the selected text, or with nothing selected the lines of the carets. */
function copiedRanges(state: EditorState): Range[] {
  const selected = state.selection.ranges.filter((range) => !range.empty);
  if (selected.length) return selected;
  const lines: Range[] = [];
  let last = -1;
  for (const { from } of state.selection.ranges) {
    const line = state.doc.lineAt(from);
    if (line.number > last) lines.push({ from: line.from, to: line.to });
    last = line.number;
  }
  return lines;
}

/** The text to copy, given as written: the newest text of what is copied. */
function copiedText(text: string, state: EditorState): string {
  const ranges = copiedRanges(state);
  const written = ranges.map(({ from, to }) => state.sliceDoc(from, to)).join(state.lineBreak);
  // Text from elsewhere than the selection, such as a dragged widget, is read on its own.
  if (written !== text) return plainText(text);
  const { text: shown, map } = newestView(state.doc.toString());
  const newestText = ranges
    .map(({ from, to }) => {
      const start = map.fromSource(from);
      const end = map.fromSource(to);
      return shown.slice(inCode(state, from) ? start : withMarkers(shown, start, end), end);
    })
    .join(state.lineBreak);
  // A selection of nothing but pending deleted text copies what is seen: the struck text, as plain
  // text, with no marks (#35). Clean shows no deletion, and copies nothing.
  if (newestText === '' && state.field(viewModeField) !== 'clean') {
    return struckText(state, ranges) ?? newestText;
  }
  return newestText;
}

/**
 * The markers that open a line's blocks, before its text, after any indentation: a quote's `>`, a
 * list item's bullet or number with a task's box, and a heading's `#`s.
 */
const BLOCK_MARKERS =
  /^([ \t]*)((?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*(?:#{1,6}[ \t]+)?)$/;

/**
 * Where a copy of `text` from `start` to `end` begins: at the markers of the blocks it starts in,
 * when it starts at the first letter of a heading, a list item, a task or a quote and goes on past
 * that line, so that the paste keeps the blocks' style (#1360), as a copy that holds a paragraph's
 * end does in Word. A copy within the line, or one that starts inside the text, is the text alone.
 * An indentation deeper than three spaces is left out: it would make the first line code.
 */
function withMarkers(text: string, start: number, end: number): number {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (lineStart === start || !text.slice(start, end).includes('\n')) return start;
  const found = BLOCK_MARKERS.exec(text.slice(lineStart, start));
  if (!found?.[2]) return start;
  const indent = found[1]!.length;
  return indent <= 3 ? lineStart : lineStart + indent;
}

/**
 * The old text of the pending deletions that `ranges` hold, in order, as plain text; null when they
 * hold none.
 */
function struckText(state: EditorState, ranges: readonly Range[]): string | null {
  const parsed = parse(state.doc.toString());
  const { marks } = parsed;
  const parts: string[] = [];
  for (const { from, to } of ranges) {
    for (const mark of marks) {
      if (mark.kind !== 'del') continue;
      const open = mark.segments[0]?.open;
      if (open && open.from < to && from < open.to) parts.push(newestOldTextOf(parsed, mark));
    }
  }
  return parts.length ? parts.join(state.lineBreak) : null;
}

const raw = (state: EditorState) => state.field(viewModeField) === 'raw';

/** The document fonts the editor is showing, as stacks for a target that may not have them. */
function fontsOf(view: EditorView): FontStacks {
  const read = (name: string) =>
    view.dom.style.getPropertyValue(name).trim() ||
    (typeof getComputedStyle === 'function'
      ? getComputedStyle(view.dom).getPropertyValue(name).trim()
      : '');
  const body = read('--rl-font-body');
  return {
    body: fontStack(body),
    heading: fontStack(read('--rl-font-heading') || body),
    mono: fontStack(read('--rl-font-mono') || 'Cousine'),
  };
}

/** The files of a selection's local images, read ahead by the host: the URL they show at, as data. */
const fetched = new WeakMap<EditorView, Map<string, string>>();
const IMAGE_MARKUP = /!\[[^\]]*\]\(\s*(<[^>\n]*>|[^\s)]+)|\bsrc="([^"\n]*)"/g;
/** The most text of a selection that is searched for images, and the images read for one. */
const SEARCHED = 400_000;
const MOST_IMAGES = 12;

/**
 * Reads the local images of the selection through the host, while the person reaches for the copy
 * key, so that the copy (which can only write the clipboard before its event ends) has the bytes.
 * An image not read in time is copied by its address.
 */
function readAhead(view: EditorView): void {
  const reader = view.state.facet(imageReader);
  const resolve = view.state.facet(imageResolver);
  if (!reader || !resolve) return;
  const { from, to } = view.state.selection.main;
  if (from === to) return;
  const text = view.state.sliceDoc(from, Math.min(to, from + SEARCHED));
  // Each selection reads its images again, so that a file saved since is not copied as it was, and
  // nothing outlives the selection it was read for.
  const known = new Map<string, string>();
  fetched.set(view, known);
  const seen = new Set<string>();
  for (const match of text.matchAll(IMAGE_MARKUP)) {
    const found = sourceOf(destination(match[1] ?? match[2] ?? ''));
    if (found.kind !== 'local' || seen.size >= MOST_IMAGES) continue;
    const shown = resolve(found.path);
    if (shown === null || seen.has(shown)) continue;
    seen.add(shown);
    reader(found.path)
      .then((file) => {
        // A newer selection has its own map by now; this one is dropped.
        if (file && fetched.get(view) === known) {
          known.set(shown, `data:${file.mimeType};base64,${file.data}`);
        }
      })
      .catch(() => undefined);
  }
}

/**
 * An image the editor has drawn, as a `data:` address, which Word and Google Docs load where they
 * fail a remote or local one. Null when it isn't loaded here or the page may not read its pixels.
 */
function embedded(view: EditorView, shown: string): string | null {
  if (shown.startsWith('data:') || typeof document === 'undefined') return shown;
  const read = fetched.get(view)?.get(shown);
  if (read) return read;
  for (const img of Array.from(view.dom.querySelectorAll('img'))) {
    if (img.src !== shown && img.getAttribute('src') !== shown) continue;
    if (!img.complete || !img.naturalWidth) return null;
    // A picture too large to copy in a keystroke stays an address.
    if (img.naturalWidth * img.naturalHeight > 12_000_000) return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(img, 0, 0);
      const url = canvas.toDataURL('image/png');
      return url.startsWith('data:image') && url.length < 8_000_000 ? url : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether `pos` is in code, where a paste is text as it is. The tree is parsed to `pos` first: the
 * state's own tree covers only what the parser has reached, which can end before it (#2091). */
function inCode(state: EditorState, pos: number): boolean {
  const tree = treeThrough(state, pos);
  for (let node = tree.resolveInner(pos, -1) as { name: string; parent: unknown } | null; node;) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true;
    // A code span, but not the place right behind its closing mark, which is text again (list
    // items pasted there left their first marker in the item, #1876).
    if (node.name === 'InlineCode' && pos < (node as unknown as { to: number }).to) return true;
    node = node.parent as typeof node;
  }
  return false;
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The paste events of Paste as Plain Text, which never read HTML and put anything in as text. */
export const plainPastes = new WeakSet<Event>();

/** Whether this editor wrote the clipboard's HTML: its wrapper says so. */
const OWN_WRAPPER = /<div\s[^>]*\bdata-redlines[\s=>/]/i;

/** The Markdown of a paste's HTML, or nothing when the plain text is what to paste. */
function pastedMarkdown(
  data: DataTransfer,
  ownText: string | null,
  pictures?: PictureSink,
): string | null {
  const html = data.getData('text/html');
  if (!html) return null;
  // Redlines' own copy is Markdown already: its plain text is the source, and the HTML would only
  // lose what Markdown has and HTML hasn't (references, footnotes, comments, raw HTML). A page
  // could forge the attribute, and gets what plain text gets.
  // Cells copied here, pasted outside a table, are a table (a range), not the tab-separated text.
  const cells = /<table[\s>]/i.test(html) && data.getData('text/plain').includes('\t');
  if (
    !cells &&
    (OWN_WRAPPER.test(html) || (ownText !== null && data.getData('text/plain') === ownText))
  ) {
    return null;
  }
  const markdown = htmlToMarkdown(html, pictures);
  const plain = squash(data.getData('text/plain'));
  // A single link to its own address, or markup around the same words, adds nothing.
  if (
    !markdown ||
    squash(markdown) === plain ||
    squash(markdown.replace(/^<(.*)>$/, '$1')) === plain
  ) {
    return null;
  }
  return markdown;
}

/**
 * A paste into a table's cells, which is the table's to place: a range (an HTML table, or text with
 * tabs) over the cells, one value into each selected cell, Paste as Plain Text as text with its tabs
 * as spaces. False for a paste the text way suits (a value at a caret in a cell, anything outside a
 * table).
 */
function pasteInCells(view: EditorView, event: ClipboardEvent, ownText: string | null): boolean {
  const data = event.clipboardData;
  const { state } = view;
  if (!data || (!rectOf(state) && !headCell(state))) return false;
  // As every paste: the newest text of what is on the clipboard, never a live marker (design §5.10).
  const text = plainText(data.getData('text/plain')).replace(/(?:\r?\n)+$/, '');
  if (plainPastes.has(event)) {
    if (!text) return false;
    if (rectOf(state)) return pasteRange(view, [[cellFromPlain(text)]]);
    // At a caret in a cell, lines are one line, their paragraphs joined by `<br>`, as a paste's are.
    const { from, to } = state.selection.main;
    const flat = text.replace(/\t/g, ' ');
    const placed = flat.includes('\n') ? place(state, flat, from, to, undefined, true) : null;
    view.dispatch({
      ...state.replaceSelection(placed && 'cell' in placed && placed.cell ? placed.text : flat),
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
    return true;
  }
  const html = data.getData('text/html');
  const range = (html ? htmlToRange(html) : null) ?? tsvToRange(text);
  if (range)
    return pasteRange(
      view,
      range.map((row) => row.map(plainText)),
    );
  // One value onto selected cells: into every one of them.
  const rect = rectOf(state);
  if (!rect) return false;
  const markdown = pastedMarkdown(data, ownText);
  const value = cellFromPlain(markdown === null ? text : plainText(markdown));
  return pasteRange(view, [[value]]);
}

/** A paste of list items into a list item, made; false for any other paste. */
function listPaste(view: EditorView, text: string, clock: ParseClock): boolean {
  if (!looksLikeItems(text)) return false;
  const plain = plainText(text);
  return plain !== '' && pasteListItems(view, plain, clock);
}

/** Pastes already placed (`place`, `containerPaste`), which go in as they are. */
const placedPastes = new WeakSet<Event>();

/** Plain lines placed in their container (`containerPaste`), which are no list of their own. */
const containedPastes = new WeakSet<Event>();

/** Pastes Markdown at the selection, as the person's own insertion, through a paste of plain text. */
function pasteMarkdown(view: EditorView, markdown: string, clock?: ParseClock): void {
  const { from, to } = view.state.selection.main;
  const placed = place(view.state, plainText(markdown), from, to, clock);
  // After a `<` of the document's own, a paste must not begin a tag or a comment.
  if (from > 0 && view.state.sliceDoc(from - 1, from) === '<') {
    placed.text = placed.text.replace(/^[!?/]|^[A-Za-z]/, (c) =>
      /[A-Za-z]/.test(c) ? `&#${c.charCodeAt(0)};` : `\\${c}`,
    );
  }
  if ('rest' in placed) {
    // The first paragraph joins a heading's or a link's line, the rest follows the line.
    view.dispatch({
      changes: [
        { from, to, insert: placed.text },
        { from: placed.at, insert: plainText(placed.rest) },
      ],
      selection: { anchor: from + placed.text.length },
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
    return;
  }
  // The Markdown goes in as plain text does, in a paste event of its own with no HTML, placed
  // already: not placed again as plain lines are (`containerPaste`).
  const converted = new DataTransfer();
  converted.setData('text/plain', placed.text);
  const event = new ClipboardEvent('paste', {
    clipboardData: converted,
    bubbles: true,
    cancelable: true,
  });
  placedPastes.add(event);
  view.contentDOM.dispatchEvent(event);
}

/** The start of a line in a quote or a list item, or of an indented line of an item's later paragraph. */
const CONTAINER_LINE = /^[ \t]*(?:>|[-+*][ \t]|\d{1,9}[.)][ \t])|^[ \t]+\S/;

/** The quote marks and list markers at the start of a line, nested in any order, and the space after. */
const CONTAINERS = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*/;

/**
 * Rows a plain paste keeps out of a container: a fence, a thematic break or a setext underline, an
 * HTML block, which Track Changes writes otherwise there than Track Changes off does, or reads
 * otherwise once written (#2259).
 */
const NOT_CONTAINED = /^[ \t]*(?:```|~~~|<|(?:[-*_=][ \t]*){2,}$)/;

/**
 * The lines of a plain paste of more than one line, placed in the quote or the list item the caret
 * is in (#2191): each later line takes the containers' continuation (the quote marks as they are,
 * each list marker as spaces; a task's box is text, as the file reads it), `>` alone on a blank line of a quote, and one blank
 * line where the paste has more. A line that already starts with a quote mark, in a quote, or is
 * indented to the item's text or further, in an item, is left as it is (#1964). Null where the
 * paste goes in as it came: not in a container, or in a table's cell; the whole list or quote holds
 * a marker of anyone's change or a comment (so that another person's pending change is never
 * written into, around or apart by a placed paste, with Track Changes on or off); or a line the
 * container can't hold as it is.
 */
function containedLines(
  state: EditorState,
  text: string,
  from: number,
  clock: ParseClock,
): string | null {
  const line = state.doc.lineAt(from);
  const before = state.sliceDoc(line.from, from);
  if (!CONTAINER_LINE.test(before)) return null;
  // The block the caret is in, from the tree through the caret's line, parsed within the paste's
  // time (as `place` does); past it, the paste goes in as it came.
  const tree = ensureSyntaxTree(state, line.to, clock.left()) ?? syntaxTree(state);
  if (tree.length < line.to) return null;
  let top = tree.resolveInner(from, -1);
  // A table's row is no line of the container, in a cell or at the row's start: the cell's own
  // paste handles it (#2225), or it goes in as it came.
  for (let node: typeof top | null = tree.resolveInner(from, 1); node; node = node.parent) {
    if (node.name === 'Table') return null;
  }
  let inContainer = false;
  for (let node: typeof top | null = top; node && node.parent; node = node.parent) {
    // A table's cell is no line of the container: the cell's own paste handles it (#2225).
    if (node.name === 'Table') return null;
    if (node.name === 'ListItem' || node.name === 'Blockquote') inContainer = true;
    top = node;
  }
  // Read once per paste of more than one line in a container: the list or quote the caret is in,
  // never the file, so it grows with that one block (a megabyte-long list reads a megabyte).
  if (!inContainer || state.sliceDoc(top.from, top.to).includes('<!--')) return null;
  const rows = text.split('\n');
  if (rows.slice(1).some((row) => NOT_CONTAINED.test(row))) return null;
  // A numbered item other than the first right under a line of text: CommonMark reads it as that
  // paragraph's text, and the editor's own reading as an item.
  if (
    rows.some((row, i) => i > 0 && rows[i - 1]!.trim() && /^[ \t]*(?!1[.)])\d{1,9}[.)]/.test(row))
  )
    return null;
  // What follows the selection on its line: a paste that ends in a line break puts it on a line of
  // the container's; where nothing follows, the last line is empty.
  const rest = state.sliceDoc(
    state.selection.main.to,
    state.doc.lineAt(state.selection.main.to).to,
  );
  // Between a quote mark and its space, the pasted lines would take the mark without the space,
  // and what follows the caret keeps it: as it came, as before.
  if (/>$/.test(before) && /^[ \t]/.test(rest)) return null;
  const prefix = CONTAINERS.exec(before)![0].replace(/[^>\t]/g, ' ');
  const quoted = prefix.includes('>');
  const blank = quoted ? prefix.trimEnd() : '';
  const column = prefix.replace(/\t/g, '    ').length;
  const indent = (row: string) => /^[ \t]*/.exec(row)![0].replace(/\t/g, '    ').length;
  // In an item, lines copied from an item (all of them indented to its text or further) are kept
  // as they are; where any line starts nearer the margin, the lines are the paste's own, and its
  // nesting goes in under the item's text (a list in the paste stays nested).
  const later = rows.slice(1).filter((row) => row.trim());
  const copied = !quoted && later.length > 0 && later.every((row) => indent(row) >= column);
  /** Whether a row is already set in the container, and is kept as it is. */
  const carries = (row: string) => (quoted ? /^[ \t]*>/.test(row) : copied);
  /** Whether a row is indented code where it goes: four columns or more past the container's. */
  const code = (row: string | undefined) => {
    if (row === undefined || !row.trim()) return false;
    if (!carries(row)) return indent(row) >= 4;
    if (quoted) return indent(row.replace(/^(?:[ \t]*>[ \t]?)+/, '')) >= 4;
    return indent(row) - column >= 4;
  };
  const nonBlank = (i: number, step: 1 | -1) => {
    for (let j = i + step; j > 0 && j < rows.length; j += step) if (rows[j]!.trim()) return rows[j];
    return undefined;
  };
  const out: string[] = [];
  // Inside indented code every blank line is the code's own. Two together can't be written in the
  // container as they are (Track Changes refuses a line break beside another): as it came.
  if (
    rows.some(
      (row, i) =>
        i > 1 &&
        !row.trim() &&
        !rows[i - 1]!.trim() &&
        i < rows.length - 1 &&
        code(nonBlank(i, -1)) &&
        code(nonBlank(i, 1)),
    )
  )
    return null;
  rows.forEach((row, i) => {
    if (i === 0) out.push(row);
    else if (row.trim()) out.push(carries(row) ? row : prefix + row);
    else if (i === rows.length - 1) out.push(rest.trim() ? prefix : '');
    // One blank line between blocks, as a blank line is written in the container.
    else if (out.at(-1) !== blank) out.push(blank);
  });
  return out.join('\n');
}

/**
 * A paste of plain text of more than one line in a quote or a list item, made with its later lines
 * in it (`containedLines`); false for any other paste, which goes in as it is. Plain text, Redlines'
 * own copy and Paste as Plain Text alike; Markdown and HTML go by `place`, unchanged (#2259).
 */
function containerPaste(view: EditorView, event: ClipboardEvent, clock: ParseClock): boolean {
  if (placedPastes.has(event)) return false;
  const text = plainText(event.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
  if (!text.includes('\n')) return false;
  const { state } = view;
  const placed = containedLines(state, text, state.selection.main.from, clock);
  if (placed === null || placed === text) return false;
  event.preventDefault();
  const converted = new DataTransfer();
  converted.setData('text/plain', placed);
  const again = new ClipboardEvent('paste', {
    clipboardData: converted,
    bubbles: true,
    cancelable: true,
  });
  placedPastes.add(again);
  containedPastes.add(again);
  if (plainPastes.has(event)) plainPastes.add(again);
  view.contentDOM.dispatchEvent(again);
  return true;
}

/** The pastes `cellPaste` made, which go in as they are. */
const celled = new WeakSet<Event>();

/**
 * Plain text of more than one line pasted at a caret in a table cell that `pasteInCells` doesn't
 * reach (a table in a quote or a list item): one line, its paragraphs joined by `<br>`, as Markdown
 * pasted there is (`place`), in a paste of its own (#2191). Pasted as it was, its line breaks broke
 * the table's row. False for any other paste, which CodeMirror puts in as it is.
 */
function cellPaste(view: EditorView, event: ClipboardEvent, clock: ParseClock): boolean {
  const raw = event.clipboardData?.getData('text/plain') ?? '';
  if (celled.has(event) || !raw.includes('\n')) return false;
  const { from, to } = view.state.selection.main;
  // No cell without a pipe on the caret's line: a long paste elsewhere isn't read again.
  if (!view.state.doc.lineAt(from).text.includes('|')) return false;
  // Whether the caret is in a cell is known before the paste is read as Markdown.
  const placed = place(view.state, plainText(raw), from, to, clock, true);
  if (!('cell' in placed) || !placed.cell) return false;
  event.preventDefault();
  const converted = new DataTransfer();
  converted.setData('text/plain', placed.text);
  const again = new ClipboardEvent('paste', {
    clipboardData: converted,
    bubbles: true,
    cancelable: true,
  });
  celled.add(again);
  if (plainPastes.has(event)) plainPastes.add(again);
  view.contentDOM.dispatchEvent(again);
  return true;
}

/**
 * Saves one picture through the host, as a pasted screenshot is saved, and resolves to the path its
 * link goes by, or null when the host said no (it says why through its own notice).
 */
function savePicture(
  save: (files: File[], spot: ImageSpot, pasted: boolean) => void,
  picture: PictureSink['pictures'][number],
): Promise<string | null> {
  return new Promise((resolve) => {
    const file = new File([picture.bytes], `image.${picture.extension}`, { type: picture.type });
    let settled = false;
    const spot: ImageSpot = {
      insert: (paths) => {
        if (settled) return false;
        settled = true;
        resolve(paths[0] ?? null);
        return true;
      },
      release: () => {
        if (settled) return;
        settled = true;
        resolve(null);
      },
    };
    try {
      save([file], spot, true);
    } catch {
      spot.release();
    }
  });
}

/**
 * A paste whose HTML holds pictures (Word's come with their bytes): each is saved through the host,
 * one after another, and the Markdown goes in with links to the saved files. A picture that can't be
 * saved is left out, and the person is told, never silently: the pictures that stay linked to a web
 * address are said to be so too.
 */
function pasteWithPictures(view: EditorView, markdown: string, found: PictureSink): void {
  // The selection the person pasted at, which is where it goes if the document is as it was.
  const start = { doc: view.state.doc, selection: view.state.selection };
  // Pastes with pictures go one after another, so that the host never saves two at once.
  const run = () => pasteWithPicturesNow(view, markdown, found, start);
  if (!found.pictures.length) {
    void run();
    return;
  }
  const next = (pictureQueues.get(view) ?? Promise.resolve()).then(run);
  pictureQueues.set(
    view,
    next.catch(() => undefined),
  );
}

const pictureQueues = new WeakMap<EditorView, Promise<void>>();

async function pasteWithPicturesNow(
  view: EditorView,
  markdown: string,
  found: PictureSink,
  start: { doc: EditorState['doc']; selection: EditorState['selection'] },
): Promise<void> {
  const notice = view.state.facet(noticeFacet);
  const save = view.state.facet(imageSaverFacet);
  const fetchImage = view.state.facet(imageFetcherFacet);
  // What each picture is linked by: the saved file's path, or, for a picture fetched by its address
  // that couldn't be fetched or saved, the address itself (never dropped).
  const paths: (string | null)[] = [];
  // The pictures that stay linked to their address after all: fetched ones that failed.
  let stayed = 0;
  const savedAt = new Map<string, string | null>();
  if (save) {
    for (const picture of found.pictures) {
      if (picture.url === undefined) {
        paths.push(await savePicture(save, picture));
        continue;
      }
      // The same address twice in one paste is saved once.
      const again = savedAt.get(picture.url);
      let path: string | null = again === undefined ? null : again;
      if (again === undefined) {
        try {
          const fetched = fetchImage ? await fetchImage(picture.url) : null;
          if (fetched) path = await savePicture(save, fetched);
        } catch {
          path = null;
        }
        savedAt.set(picture.url, path);
      }
      if (path === null) stayed++;
      paths.push(path ?? picture.url);
    }
  }
  if (!view.dom.isConnected) return;
  const left = found.pictures.filter(
    (picture, index) => picture.url === undefined && paths[index] == null,
  ).length;
  const parts: string[] = [];
  if (left || found.unreadable) {
    const count = left + found.unreadable;
    parts.push(
      save
        ? `${count === 1 ? 'A picture' : `${count} pictures`} couldn’t be added from the paste.`
        : `${count === 1 ? 'A picture' : `${count} pictures`} in the paste ${count === 1 ? 'wasn’t' : 'weren’t'} added: this window can’t save pictures.`,
    );
  }
  const linked = found.linked + stayed;
  if (linked) {
    parts.push(
      `${linked === 1 ? 'A picture stays' : `${linked} pictures stay`} linked to ${linked === 1 ? 'its' : 'their'} web address: ${linked === 1 ? 'it isn’t' : 'they aren’t'} saved in the document’s images folder.`,
    );
  }
  const text = withPictureLinks(markdown, (index) => {
    const path = paths[index];
    if (!path) return null;
    // A picture that stayed linked keeps its address, written as a pasted address is.
    return path === found.pictures[index]?.url ? encodeUrl(path) : pathDestination(path);
  });
  // The document is as it was: the paste goes where it was made, not where the caret has gone.
  if (view.state.doc === start.doc && !view.state.selection.eq(start.selection)) {
    view.dispatch({ selection: start.selection });
  }
  // Pictures pasted where a picture wouldn't be drawn, or would break the syntax around it, go with
  // the rest of the paste on lines of their own after the block (#1601), as a pasted file does.
  const { from, to } = view.state.selection.main;
  const gap = text && /!\[[^\]]*\]\(/.test(text) ? pictureGap(view.state, from, to) : null;
  if (text && gap) {
    view.dispatch({
      changes: { from: gap.pos, insert: gap.before + text.trim() + gap.after },
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
  } else if (text) pasteMarkdown(view, text);
  if (parts.length) notice?.(parts.join(' '));
}

/** Copy, cut, drag and paste of the newest text, outside Plain. */
export function clipboard(): Extension {
  // The text this editor last put on the clipboard, which it knows again when it is pasted.
  let lastCopied: string | null = null;
  // The remote images of the selection that the preview doesn't fetch, found when the text is
  // taken, which is before a cut removes it: those come out as alt text.
  let held: Set<string> | null = new Set();
  // Cells being copied: the tab-separated text goes out as the plain text, and the HTML is made from
  // the cells themselves, not from that text.
  let cells: TableCopy | null = null;
  return [
    // On the editor's root, whose listeners run after CodeMirror's on its content, which clears the
    // clipboard before it writes the text. The HTML is made from the text that was just written.
    ViewPlugin.define((view) => {
      const copied = (event: Event) => {
        const data = (event as ClipboardEvent).clipboardData;
        if (!data || !event.defaultPrevented || raw(view.state)) return;
        const text = data.getData('text/plain');
        if (!text) return;
        lastCopied = text;
        const holding = held;
        const altOnly = (href: string) =>
          holding === null || [...holding].some((url) => destination(url) === href);
        const lookup = view.state.facet(emojiLookup);
        const own = cells && cells.text === text ? cells : null;
        cells = null;
        data.setData(
          'text/html',
          own
            ? partsToHtml(own.parts, fontsOf(view), altOnly, lookup)
            : documentHtml(text, 'clean', {
                office: true,
                clip: true,
                fonts: fontsOf(view),
                emoji: lookup,
                altOnly,
                resolveImage: view.state.facet(imageResolver) ?? ((path) => path),
                embedImage: (shown) => embedded(view, shown),
                // A formula is the MathML that Word makes an equation of, once the engine is loaded
                // (#1588); before that, its source.
                formulas: pageFormulas(
                  loadedMathEngine(view.state),
                  true,
                  view.state.facet(dialectFacet),
                ),
              }),
        );
      };
      view.dom.addEventListener('copy', copied);
      view.dom.addEventListener('cut', copied);
      return {
        update: (update: ViewUpdate) => {
          if (update.selectionSet && !raw(update.state)) readAhead(view);
        },
        destroy: () => {
          view.dom.removeEventListener('copy', copied);
          view.dom.removeEventListener('cut', copied);
        },
      };
    }),
    EditorView.clipboardOutputFilter.of((text, state) => {
      if (raw(state)) return text;
      held = heldRemoteImages(state);
      cells = copyOfCells(state);
      return cells ? cells.text : copiedText(text, state);
    }),
    EditorView.domEventHandlers({
      paste(event, view) {
        const data = event.clipboardData;
        if (!data || raw(view.state) || inCode(view.state, view.state.selection.main.head)) {
          return false;
        }
        if (pasteInCells(view, event, lastCopied)) {
          event.preventDefault();
          return true;
        }
        const pictures: PictureSink = {
          pictures: [],
          unreadable: 0,
          linked: 0,
          fetch:
            view.state.facet(imageFetcherFacet) !== undefined &&
            view.state.facet(imageSaverFacet) !== undefined,
          read: new Map(),
        };
        const markdown = pastedMarkdown(data, lastCopied, pictures);
        // One clock for the paste's own readings of the tree, whichever way it goes in (#2109).
        const clock = parseClock();
        // List items into a list item are items of that list, whether they came as Markdown or as
        // plain text; one step to undo (blocks/paste.ts).
        if (
          !plainPastes.has(event) &&
          !containedPastes.has(event) &&
          !pictures.pictures.length &&
          listPaste(view, markdown ?? data.getData('text/plain'), clock)
        ) {
          event.preventDefault();
          return true;
        }
        // A table's cell first: its own handling (#2225), then a quote's or an item's (#2191).
        if (markdown === null)
          return cellPaste(view, event, clock) || containerPaste(view, event, clock);
        event.preventDefault();
        if (!pictures.pictures.length && !pictures.unreadable && !pictures.linked) {
          pasteMarkdown(view, markdown, clock);
          return true;
        }
        void pasteWithPictures(view, markdown, pictures);
        return true;
      },
    }),
    EditorView.clipboardInputFilter.of((text, state) => (raw(state) ? text : plainText(text))),
  ];
}
