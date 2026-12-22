// The blocks of a Markdown file, read with micromark's own events (GFM's too), flattened to what a
// Word file has: paragraphs, headings, code lines, rules and tables, each with its inline atoms.
//
// Every atom keeps the offsets of the source it came from. That is what lets the exporter tell which
// marks cover it: it never reads a marker itself, `parse` from @redlines/format does, and an atom is
// covered by a mark when it lies in the mark's content.

import { frontMatterEnd, htmlHandling } from '@redlines/format';
import { gfm } from 'micromark-extension-gfm';
import { parse, postprocess, preprocess } from 'micromark';
import type { Event, Token } from 'micromark-util-types';

export interface Fmt {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  sub: boolean;
  sup: boolean;
}

export type Atom =
  | {
      kind: 'text';
      text: string;
      /** The source range the text was read from. */
      from: number;
      to: number;
      /** Whether `text` is the source's characters one for one, so that it may be cut anywhere. */
      exact: boolean;
      fmt: Fmt;
      link: string | null;
      /** The `[ ]` or `[x]` of a task item. */
      task?: boolean;
    }
  /** An image: its alt text and the address that stood in its parentheses, or the `src` and the
   * `width` (in pixels) of an `<img>` tag, as a picture resized in Redlines is written (#1322). */
  | {
      kind: 'image';
      alt: string;
      src: string | null;
      title: string | null;
      from: number;
      to: number;
      width?: number;
      /** An `<img>` whose size the export can't draw (a percent, a style, a height alone). */
      unsized?: boolean;
    }
  /** `para`: the break between two blocks of a deleted text, not a line break in one. */
  | { kind: 'break'; from: number; to: number; para?: boolean };

interface ListContext {
  ordered: boolean;
  /** 0 for an item of a list at the top. */
  level: number;
  /** Tells one ordered list from another, so each one numbers from 1. */
  instance: number;
  /** Tells one list from the next, of any kind: the outermost list's count. */
  group: number;
  /** The first block of its item: the one that shows the bullet or the number. */
  first: boolean;
}

export interface Leaf {
  type: 'paragraph' | 'heading' | 'code' | 'rule';
  /** 1 to 6, of a heading. */
  level: number;
  atoms: Atom[];
  from: number;
  to: number;
  list: ListContext | null;
  /** How many block quotes it is in. */
  quote: number;
  /** Of a code line: which code block it is a line of, so that two blocks side by side are two. */
  codeBlock?: number;
  /**
   * Where a paragraph that is one picture stands, when its tag says (`<img … align="center">`,
   * #1866). A picture with no alignment stands at the left, in Word as everywhere.
   */
  align?: 'center' | 'right';
}

interface TableCell {
  atoms: Atom[];
  from: number;
  to: number;
}

interface TableBlock {
  type: 'table';
  from: number;
  to: number;
  rows: { header: boolean; cells: TableCell[] }[];
}

export type Block = Leaf | TableBlock;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  mdash: '—',
  ndash: '–',
  hellip: '…',
};

/** The text of a character reference, `&amp;` or `&#8212;`; the reference itself when unknown. */
function decodeReference(reference: string): string {
  const body = reference.slice(1, -1);
  const numeric = /^#(?:[xX]([0-9a-fA-F]+)|(\d+))$/.exec(body);
  if (numeric) {
    const code = numeric[1] ? parseInt(numeric[1], 16) : parseInt(numeric[2] ?? '0', 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
  }
  return NAMED[body] ?? reference;
}

export const PLAIN: Fmt = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  sub: false,
  sup: false,
};

/** The events of a text, with GitHub's extensions. */
function eventsOf(text: string): Event[] {
  return postprocess(
    parse({ extensions: [gfm()] })
      .document()
      .write(preprocess()(text, undefined, true)),
  );
}

/** The address of the link that is entered at `start`, which only its end knows. */
function linkAddress(events: Event[], start: number, text: string): string | null {
  let depth = 0;
  let images = 0;
  let found: string | null = null;
  for (let i = start; i < events.length; i++) {
    const [kind, token] = events[i] as Event;
    if (token.type === 'link') {
      depth += kind === 'enter' ? 1 : -1;
      if (depth === 0) return found;
    } else if (token.type === 'image') {
      images += kind === 'enter' ? 1 : -1;
    } else if (token.type === 'resourceDestinationString' && kind === 'enter' && images === 0) {
      found = text.slice(token.start.offset, token.end.offset);
    }
  }
  return found;
}

/** A label as micromark matches it: runs of white space are one space, and case doesn't count. */
const labelKey = (label: string): string =>
  label
    .replace(/[\t\n\r ]+/g, ' ')
    .trim()
    .toLowerCase()
    .toUpperCase();

/** The link definitions of a document by label, the first of each label: what a reference reads. */
const definitionsOf = new WeakMap<Event[], Map<string, string>>();
function definitions(events: Event[], text: string): Map<string, string> {
  const known = definitionsOf.get(events);
  if (known) return known;
  const found = new Map<string, string>();
  let label: string | null = null;
  for (const [kind, token] of events) {
    if (kind !== 'enter') continue;
    if (token.type === 'definitionLabelString') {
      label = labelKey(text.slice(token.start.offset, token.end.offset));
    } else if (token.type === 'definitionDestinationString' && label !== null) {
      if (!found.has(label)) found.set(label, text.slice(token.start.offset, token.end.offset));
      label = null;
    }
  }
  definitionsOf.set(events, found);
  return found;
}

/**
 * The alt text and the address of the image entered at `start`. A reference-style image
 * (`![alt][label]`, `![alt][]`, `![alt]`) takes the address of its label's definition (#1849).
 */
function imageParts(
  events: Event[],
  start: number,
  text: string,
): { alt: string; src: string | null; title: string | null; end: number } {
  let depth = 0;
  let alt = '';
  let src: string | null = null;
  let title: string | null = null;
  let label: string | null = null;
  for (let i = start; i < events.length; i++) {
    const [kind, token] = events[i] as Event;
    if (token.type === 'image') {
      depth += kind === 'enter' ? 1 : -1;
      if (depth === 0) {
        // A reference names its label, or is its own (`![alt][]`, `![alt]`).
        if (src === null) src = definitions(events, text).get(labelKey(label ?? alt)) ?? null;
        return { alt, src, title, end: token.end.offset };
      }
    } else if (kind === 'enter' && depth === 1) {
      if (token.type === 'labelText') alt = text.slice(token.start.offset, token.end.offset);
      else if (token.type === 'referenceString') {
        label = text.slice(token.start.offset, token.end.offset);
      } else if (token.type === 'resourceDestinationString') {
        src = text.slice(token.start.offset, token.end.offset);
      } else if (token.type === 'resourceTitleString') {
        title = text.slice(token.start.offset, token.end.offset);
      }
    }
  }
  return { alt, src, title, end: text.length };
}

/** An `<img>` tag's attributes by name, its values unquoted and unescaped. */
function imgAttributes(tag: string): Map<string, string> | null {
  const body = /^<img(\s[^>]*?)?\s*\/?>$/i.exec(tag.trim());
  if (!body) return null;
  const found = new Map<string, string>();
  const entity = (value: string) =>
    value
      .replace(/&#(\d+);|&#x([0-9a-f]+);/gi, (whole, decimal?: string, hex?: string) => {
        const code = decimal ? Number(decimal) : parseInt(hex ?? '', 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      })
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  for (const attribute of (body[1] ?? '').matchAll(
    /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
  )) {
    found.set(
      attribute[1]!.toLowerCase(),
      entity(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''),
    );
  }
  return found;
}

/** Where an `<img>` tag places its picture: `center` or `right`; undefined for the left. */
function imgAlign(tag: string): 'center' | 'right' | undefined {
  const align = imgAttributes(tag)?.get('align')?.trim().toLowerCase();
  return align === 'center' || align === 'right' ? align : undefined;
}

/**
 * A paragraph or a division that holds only pictures, `<p align="center"><img …></p>`, which is how
 * a file centers a picture for GitHub: its opening tag's attributes and what is inside it.
 */
const PICTURE_WRAPPER = /^\s*<(p|div)(\s[^>]*)?>([\s\S]*)<\/\1\s*>\s*$/i;

/** Where a wrapper's `align` places what it holds: `center` or `right`; undefined for the left. */
function wrapperAlign(attributes: string | undefined): 'center' | 'right' | undefined {
  const align = /(?:^|\s)align\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(
    attributes ?? '',
  );
  const value = (align?.[1] ?? align?.[2] ?? align?.[3])?.trim().toLowerCase();
  return value === 'center' || value === 'right' ? value : undefined;
}

/** The image an `<img>` tag is, as an atom; null for any other HTML. */
function imgAtom(tag: string, from: number, to: number): Atom | null {
  const attributes = imgAttributes(tag);
  const src = attributes?.get('src');
  if (!attributes || !src) return null;
  const width = Number(
    /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(attributes.get('width') ?? '')?.[1],
  );
  // A size the export can't draw: a width that isn't pixels, one in a style, a height alone.
  const unsized =
    (attributes.has('width') && !(width > 0)) ||
    /(?:^|;)\s*(?:max-)?width\s*:/i.test(attributes.get('style') ?? '') ||
    (attributes.has('height') && !attributes.has('width'));
  return {
    kind: 'image',
    alt: attributes.get('alt') ?? '',
    src,
    title: attributes.get('title') ?? null,
    from,
    to,
    ...(width > 0 ? { width } : {}),
    ...(unsized ? { unsized: true } : {}),
  };
}

/** The HTML comments in a piece of raw HTML take no text; what is between them does (a line that
 * starts with a marker is an HTML block, and its words are text). */
function outsideComments(html: string, from: number): { text: string; from: number }[] {
  const pieces: { text: string; from: number }[] = [];
  let at = 0;
  for (const found of html.matchAll(/<!--[\s\S]*?-->/g)) {
    if (found.index > at) pieces.push({ text: html.slice(at, found.index), from: from + at });
    at = found.index + found[0].length;
  }
  if (at < html.length) pieces.push({ text: html.slice(at), from: from + at });
  return pieces;
}

/**
 * The inline tags whose loss needs no word: the export draws them (`sub`, `sup`, a picture's
 * `img`), or what they mark is plain in a Word file too (a link's or a line's tag, bold and
 * italic). Every other tag the export leaves out is reported (#1456).
 */
const UNREPORTED = new Set(['sub', 'sup', 'img', 'br', 'wbr', 'a', 'b', 'strong', 'i', 'em']);

/** A tag as an inline piece of HTML starts: its name, lowercase, or null for no tag (a comment). */
function tagName(html: string): string | null {
  return /^<\/?([a-zA-Z][a-zA-Z0-9-]*)/.exec(html)?.[1]?.toLowerCase() ?? null;
}

/**
 * The blocks of `text`, front matter left out. The names of the inline tags it leaves out that a
 * person would miss go in `dropped`, for the report (#1456): the ones GitHub and the editor drop
 * (an unknown tag, `<u>`), and the elements they draw that the export doesn't (`<kbd>`, `<mark>`,
 * `<span>`), whose text stays.
 */
export function markdownBlocks(text: string, dropped?: Set<string>): Block[] {
  const events = eventsOf(text);
  const frontEnd = Math.max(0, frontMatterEnd(text));
  const blocks: Block[] = [];

  let bold = 0;
  let italic = 0;
  let strike = 0;
  let code = 0;
  let sub = 0;
  let sup = 0;
  let resources = 0;
  let images = 0;
  const links: (string | null)[] = [];
  let sink: Atom[] | null = null;
  let leaf: Leaf | null = null;
  let table: TableBlock | null = null;
  let header = false;
  let row: TableBlock['rows'][number] | null = null;
  let cell: TableCell | null = null;
  const lists: { ordered: boolean; instance: number; group: number }[] = [];
  let instances = 0;
  let groups = 0;
  let quote = 0;
  let newItem = false;
  let inCode = false;
  let codeBlocks = 0;
  let breakFollows = false;
  // An HTML list in a table cell, GitHub's only way to put one there (#2025), or in a paragraph:
  // each item is a line, after a bullet or its number, as Word has no list in a line of text.
  // `gap` is set between the list's tags, where the spaces are no text; `after`, once an item or a
  // list closes, until the text after it starts its own line or another tag opens.
  let htmlLists: { ordered: boolean; next: number }[] = [];
  let htmlListGap = false;
  let afterHtmlList = false;
  const resetHtmlLists = () => {
    htmlLists = [];
    htmlListGap = false;
    afterHtmlList = false;
  };
  /** A line break before what comes next, where the cell or paragraph has text on this line: the
   * spaces at the end of that text go, as they would at the end of a line. */
  const newLine = (at: number) => {
    const last = sink?.[sink.length - 1];
    if (!sink || !last || last.kind === 'break') return;
    if (last.kind === 'text' && !last.task) {
      const kept = last.text.replace(/\s+$/, '');
      if (kept === '') sink.pop();
      else if (kept !== last.text) {
        sink[sink.length - 1] = {
          ...last,
          text: kept,
          to: last.exact ? last.to - (last.text.length - kept.length) : last.to,
        };
      }
      if (sink.length === 0 || sink[sink.length - 1]?.kind === 'break') return;
    }
    sink.push({ kind: 'break', from: at, to: at });
  };

  const fmt = (): Fmt => ({
    bold: bold > 0,
    italic: italic > 0,
    strike: strike > 0,
    code: code > 0,
    sub: sub > 0,
    sup: sup > 0,
  });
  const context = (): ListContext | null => {
    const list = lists[lists.length - 1];
    if (!list) return null;
    const first = newItem;
    newItem = false;
    return {
      ordered: list.ordered,
      level: lists.length - 1,
      instance: list.instance,
      group: list.group,
      first,
    };
  };
  const startLeaf = (type: Leaf['type'], token: Token): Leaf => ({
    type,
    level: 1,
    atoms: [],
    from: token.start.offset,
    to: token.end.offset,
    list: context(),
    quote,
  });
  const push = (block: Block) => {
    if (block.from >= frontEnd) blocks.push(block);
  };

  events.forEach(([kind, token, ctx], index) => {
    const slice = () => ctx.sliceSerialize(token);
    // An image is one atom: what is inside it (its alt text) is read once, by `imageParts`.
    if (token.type === 'image') {
      if (kind === 'enter') {
        if (images++ === 0 && sink) {
          const found = imageParts(events, index, text);
          sink.push({
            kind: 'image',
            alt: found.alt,
            src: found.src,
            title: found.title,
            from: token.start.offset,
            to: found.end,
          });
        }
      } else images--;
      return;
    }
    // What stands in a link's parentheses, its address and title, is no text of the document.
    if (token.type === 'resource') {
      resources += kind === 'enter' ? 1 : -1;
      return;
    }
    if (images > 0 || resources > 0) return;
    if (kind === 'enter') {
      switch (token.type as string) {
        case 'blockQuote':
          quote++;
          break;
        case 'listOrdered':
        case 'listUnordered':
          lists.push({
            ordered: token.type === 'listOrdered',
            instance: token.type === 'listOrdered' ? ++instances : 0,
            group: lists.length === 0 ? ++groups : (lists[lists.length - 1]?.group ?? groups),
          });
          break;
        case 'listItemPrefix':
          newItem = true;
          break;
        case 'paragraph':
          leaf = startLeaf('paragraph', token);
          sink = leaf.atoms;
          resetHtmlLists();
          break;
        case 'atxHeading':
        case 'setextHeading':
          leaf = startLeaf('heading', token);
          sink = leaf.atoms;
          break;
        case 'atxHeadingSequence':
          if (leaf) leaf.level = Math.min(6, slice().length);
          break;
        case 'setextHeadingLineSequence':
          if (leaf) leaf.level = slice().startsWith('=') ? 1 : 2;
          break;
        case 'thematicBreak':
          push(startLeaf('rule', token));
          break;
        case 'codeFenced':
        case 'codeIndented':
          inCode = true;
          codeBlocks++;
          break;
        case 'codeFlowValue': {
          const line = startLeaf('code', token);
          line.codeBlock = codeBlocks;
          line.atoms.push({
            kind: 'text',
            text: slice(),
            from: token.start.offset,
            to: token.end.offset,
            exact: true,
            fmt: { ...PLAIN, code: true },
            link: null,
          });
          push(line);
          break;
        }
        case 'htmlFlow': {
          const raw = slice();
          const words = outsideComments(raw, token.start.offset).filter(
            (piece) => piece.text.trim() !== '',
          );
          if (words.length > 0) {
            const para = startLeaf('paragraph', token);
            for (const piece of words) {
              // A picture written as a tag, on a line of its own, is the picture; so is one in a
              // paragraph or a division of its own, which places it (#1866).
              const tags = [...piece.text.matchAll(/<img\b[^>]*>/gi)];
              const pictures = tags.map((found) =>
                imgAtom(
                  found[0],
                  piece.from + found.index,
                  piece.from + found.index + found[0].length,
                ),
              );
              const wrapper = PICTURE_WRAPPER.exec(piece.text);
              const around = (wrapper ? wrapper[3]! : piece.text).replace(/<img\b[^>]*>/gi, '');
              if (
                tags.length > 0 &&
                pictures.every((atom) => atom !== null) &&
                around.trim() === ''
              ) {
                para.atoms.push(...pictures);
                // A picture alone in its block is placed where its wrapper says, or its own tag.
                const align = wrapper
                  ? wrapperAlign(wrapper[2])
                  : tags.length === 1
                    ? imgAlign(tags[0]![0])
                    : undefined;
                if (align && words.length === 1) para.align = align;
                continue;
              }
              para.atoms.push({
                kind: 'text',
                text: piece.text,
                from: piece.from,
                to: piece.from + piece.text.length,
                exact: true,
                fmt: fmt(),
                link: null,
              });
            }
            push(para);
          }
          break;
        }
        case 'table':
          table = { type: 'table', from: token.start.offset, to: token.end.offset, rows: [] };
          break;
        case 'tableHead':
          header = true;
          break;
        case 'tableBody':
          header = false;
          break;
        case 'tableRow':
          row = { header, cells: [] };
          table?.rows.push(row);
          break;
        case 'tableHeader':
        case 'tableData':
          cell = { atoms: [], from: token.start.offset, to: token.end.offset };
          resetHtmlLists();
          row?.cells.push(cell);
          sink = cell.atoms;
          break;
        case 'emphasis':
          italic++;
          break;
        case 'strong':
          bold++;
          break;
        case 'strikethrough':
          strike++;
          break;
        case 'codeText':
          code++;
          break;
        case 'link':
          links.push(linkAddress(events, index, text));
          break;
        case 'taskListCheck':
          sink?.push({
            kind: 'text',
            text: /[xX]/.test(slice()) ? '☒' : '☐',
            from: token.start.offset,
            to: token.end.offset,
            exact: false,
            fmt: fmt(),
            link: null,
            task: true,
          });
          break;
        case 'autolinkProtocol':
        case 'autolinkEmail':
        case 'literalAutolink': {
          // An address that is its own text: written as a link whose text is the address.
          const shown = slice();
          const mail = /^[^/:\s]+@/.test(shown);
          const link = mail ? `mailto:${shown}` : /^www\./i.test(shown) ? `http://${shown}` : shown;
          sink?.push({
            kind: 'text',
            text: shown,
            from: token.start.offset,
            to: token.end.offset,
            exact: true,
            fmt: fmt(),
            link,
          });
          break;
        }
        case 'htmlText': {
          const picture = sink ? imgAtom(slice(), token.start.offset, token.end.offset) : null;
          if (picture && sink) {
            sink.push(picture);
            break;
          }
          const html = slice();
          // `<br>`, `<br/>` and `<br />`: a line break, as a hard break in Markdown is (#1506).
          if (/^<br\s*\/?>$/i.test(html)) {
            sink?.push({ kind: 'break', from: token.start.offset, to: token.end.offset });
            break;
          }
          const list = /^<(\/?)(ul|ol|li)(?=[\s/>])([^>]*)>$/i.exec(html);
          if (list && sink) {
            const closing = list[1] === '/';
            const tag = list[2]?.toLowerCase();
            const at = token.start.offset;
            htmlListGap = true;
            // A tag that opens starts its own line; text after one that closes (an item's, or a
            // list's at any depth) starts a line of its own.
            afterHtmlList = closing;
            if (tag !== 'li' && !closing) {
              newLine(at);
              const start = /\bstart\s*=\s*["']?(-?\d+)/i.exec(list[3] ?? '');
              htmlLists.push({ ordered: tag === 'ol', next: start ? Number(start[1]) : 1 });
            } else if (tag !== 'li') {
              htmlLists.pop();
            } else if (!closing) {
              newLine(at);
              const current = htmlLists[htmlLists.length - 1];
              const indent = '\u00a0'.repeat(4 * Math.max(0, htmlLists.length - 1));
              const mark = current?.ordered ? `${current.next++}. ` : '• ';
              sink.push({
                kind: 'text',
                text: indent + mark,
                from: at,
                to: at,
                exact: false,
                fmt: { ...PLAIN },
                link: null,
              });
            }
            break;
          }
          const name = tagName(html);
          // The tags GFM escapes (`<title>`, `<script>` and the others) are shown as written, as
          // text; a tag GitHub drops goes, and is reported, its text staying.
          if (name && sink && htmlHandling(name) === 'text') {
            sink.push({
              kind: 'text',
              text: html,
              from: token.start.offset,
              to: token.end.offset,
              exact: true,
              fmt: fmt(),
              link: links[links.length - 1] ?? null,
            });
            break;
          }
          const handling = name ? htmlHandling(name) : null;
          if (name && (handling === 'unwrap' || handling === 'inline') && !UNREPORTED.has(name)) {
            dropped?.add(name);
          }
          const tag = /^<(\/?)(sub|sup)>$/.exec(html);
          if (tag) {
            const step = tag[1] ? -1 : 1;
            if (tag[2] === 'sub') sub = Math.max(0, sub + step);
            else sup = Math.max(0, sup + step);
          }
          break;
        }
        case 'data':
        case 'codeTextData':
          if (sink && !inCode) {
            let data = slice();
            let from = token.start.offset;
            // The spaces between an HTML list's tags, and before an item's text, are no text.
            if (htmlListGap || afterHtmlList) {
              const kept = data.replace(/^\s+/, '');
              if (kept === '') break;
              from += data.length - kept.length;
              data = kept;
              if (afterHtmlList) newLine(from);
              htmlListGap = false;
              afterHtmlList = false;
            }
            sink.push({
              kind: 'text',
              text: data,
              from,
              to: token.end.offset,
              exact: true,
              fmt: fmt(),
              link: links[links.length - 1] ?? null,
            });
          }
          break;
        case 'characterEscapeValue':
          sink?.push({
            kind: 'text',
            text: slice(),
            from: token.start.offset,
            to: token.end.offset,
            exact: true,
            fmt: fmt(),
            link: links[links.length - 1] ?? null,
          });
          break;
        case 'characterReference':
          sink?.push({
            kind: 'text',
            text: decodeReference(slice()),
            from: token.start.offset,
            to: token.end.offset,
            exact: false,
            fmt: fmt(),
            link: links[links.length - 1] ?? null,
          });
          break;
        case 'hardBreakEscape':
        case 'hardBreakTrailing':
          sink?.push({ kind: 'break', from: token.start.offset, to: token.end.offset });
          breakFollows = true;
          break;
        case 'lineEnding':
          if (sink && !inCode) {
            if (breakFollows) breakFollows = false;
            else {
              sink.push({
                kind: 'text',
                text: ' ',
                from: token.start.offset,
                to: token.end.offset,
                exact: false,
                fmt: fmt(),
                link: links[links.length - 1] ?? null,
              });
            }
          }
          break;
        default:
          break;
      }
    } else {
      switch (token.type as string) {
        case 'blockQuote':
          quote--;
          break;
        case 'listOrdered':
        case 'listUnordered':
          lists.pop();
          break;
        case 'paragraph':
        case 'atxHeading':
        case 'setextHeading':
          if (leaf) {
            leaf.to = token.end.offset;
            push(leaf);
          }
          leaf = null;
          sink = null;
          break;
        case 'codeFenced':
        case 'codeIndented':
          inCode = false;
          break;
        case 'table':
          if (table) push(table);
          table = null;
          row = null;
          break;
        case 'tableHeader':
        case 'tableData':
          cell = null;
          sink = null;
          break;
        case 'emphasis':
          italic--;
          break;
        case 'strong':
          bold--;
          break;
        case 'strikethrough':
          strike--;
          break;
        case 'codeText':
          code--;
          break;
        case 'link':
          links.pop();
          break;
        default:
          break;
      }
    }
  });
  return blocks;
}
