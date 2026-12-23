// Markdown as the HTML a copy puts on the clipboard (design §5.10), for Google Docs, Mail, Pages
// and Word to paste. The Markdown is the selection's newest text; the HTML says the same, with no
// Redlines markup, no comments and no class a target can't use. Everything is escaped, and raw HTML
// in the source is text, never live. The tags `<sub>` and `<sup>` are formats, not raw HTML: a pair
// is copied as the element. A whole page (`documentHtml`: a print, a PDF) draws the other inline
// tags as the editor's Clean view does: a pair GitHub keeps as its element, `<br>` as a break, and
// an unknown tag's words without it.
//
// The fonts are inline, in the order a target that reads only the first name it has works with:
// the font a person opens a document in Word or Google Docs with, then its metric-compatible twin
// that Redlines bundles (design §6.6), then a generic family.

import { GFM, parser } from '@lezer/markdown';
import { headingBefore, headingSize, WORD_LOOK } from '@redlines/word/look';
import { attributeBlockOf, FIGURE_BLOCK, readTag } from '../image-size.ts';
import { emojiCodes, type EmojiLookup } from '../preview/emoji.ts';
import { headingAttributes } from '../preview/heading-attributes.ts';
import { htmlInline, keptAttributes, readTag as readHtmlTag } from '../preview/html-inline.ts';
import { pandocScripts } from '../preview/pandoc-scripts.ts';
import { scriptTags } from '../preview/script.ts';
import { splitTableFrom, textSource } from '../preview/split-table.ts';
import { maxOf } from '../many.ts';

/** The font stacks of a copy. */
export interface FontStacks {
  body: string;
  heading: string;
  mono: string;
}

const STACKS: Record<string, string> = {
  carlito: 'Calibri, Carlito, sans-serif',
  gelasio: 'Georgia, Gelasio, serif',
  cousine: '"Courier New", Cousine, monospace',
};

/** The stack for a CSS `font-family` value such as `'Gelasio', serif`: its first font's twins. */
export function fontStack(family: string): string {
  // A program that pastes can't resolve a CSS variable: a value that still holds one is no font.
  if (/\bvar\(/.test(family)) return STACKS.carlito!;
  const first =
    family
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') ?? '';
  return STACKS[first.toLowerCase()] ?? (first ? `${first}, ${STACKS.carlito}` : STACKS.carlito!);
}

export const DEFAULT_FONTS: FontStacks = {
  body: STACKS.carlito!,
  heading: STACKS.carlito!,
  mono: STACKS.cousine!,
};

// The tags of subscript and superscript are read as pairs, so that they are copied as live tags; the
// other inline tags as the editor reads them (html-inline.ts), which a page draws as the editor does
// and a copy leaves as text.
const markdown = parser.configure([GFM, scriptTags, htmlInline, emojiCodes]);
// A pandoc file's page also reads `~sub~` and `^sup^` (pandoc-scripts.ts).
const pandocMarkdown = parser.configure([GFM, scriptTags, pandocScripts, htmlInline, emojiCodes]);

/** A reference label as definitions and uses agree on it. */
const key = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
type SyntaxNode = ReturnType<typeof markdown.parse>['topNode'];

/** `text` escaped for HTML text, and for an attribute in double quotes. */
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The entities that stay entities; any other `&…;` is text, as in Markdown. */
const ENTITY =
  /^&(?:#\d{1,7}|#x[\da-f]{1,6}|amp|lt|gt|quot|apos|nbsp|copy|reg|trade|mdash|ndash|hellip);$/i;

/** A link address a page may open; `javascript:` and its kin become plain text. */
const SAFE_URL = /^(?:[a-z][a-z\d+.-]*:|[^:]*$)/i;
const UNSAFE_SCHEME = /^\s*(?:javascript|vbscript|data):/i;
const safe = (url: string) => !UNSAFE_SCHEME.test(url) && SAFE_URL.test(url.trim());

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

/** A link destination as the reader of the Markdown has it: unescaped, with its entities decoded. */
export function destination(written: string): string {
  return written
    .replace(/^<(.*)>$/s, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(
      /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi,
      (all: string, dec?: string, hex?: string, name?: string) => {
        if (name) return NAMED[name.toLowerCase()] ?? all;
        const code = dec ? Number(dec) : Number.parseInt(hex ?? '', 16);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
      },
    );
}

/** The address of a link written bare, which a reader's app would add a scheme to. */
function bare(address: string): string {
  if (/^www\./i.test(address)) return `https://${address}`;
  if (/^[^\s@/:]+@[^\s@/:]+$/.test(address)) return `mailto:${address}`;
  return address;
}

/**
 * What a document (not a selection) is drawn with, for a page or a file: the parts of the language
 * that a clip leaves as text. Everything here is off for a copy.
 */
export interface DocumentParts {
  /** The address an image is loaded from, for the written one; null draws its alt text only. */
  imageUrl?: (written: string) => string | null;
  /** A block of HTML as the sanitized HTML that is drawn of it; null leaves it as text. */
  html?: (source: string) => string | null;
  /**
   * Draw for a program that pastes (Word, Google Docs): `<s>` for a strike, a code color of its own,
   * borders and widths on every table cell, a quote that reads without its rule, and no class.
   */
  office?: boolean;
  /** A selection of a document, not a whole one: footnotes, alerts and HTML blocks stay text. */
  clip?: boolean;
  /** Which images (by destination) come out as their alt text. */
  altOnly?: (href: string) => boolean;
  /**
   * The file is pandoc's (a `.qmd`): `~sub~` and `^sup^` are read, a heading's attributes and an
   * image's attribute block are left out of the page, and a table's caption (`: Who owns what
   * {#tbl-owners}`) is drawn as one, with the label of its target (`targets`: "Table 1").
   */
  pandoc?: { targets: ReadonlyMap<string, { text: string }> };
}

/** The widest a picture goes on a page of Word or Docs: 6.5 in at 96 dpi. */
const COLUMN_PX = 624;

/** The size in px of an image given as a `data:` address, read from its header; null if unknown. */
function dataImageSize(url: string): { width: number; height: number } | null {
  const comma = url.indexOf(',');
  if (!/^data:image\/[\w+.-]+;base64$/i.test(url.slice(0, comma))) return null;
  let bytes: Uint8Array;
  try {
    const binary = atob(url.slice(comma + 1, comma + 1 + 262_144).replace(/=+$/, ''));
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const u16 = (i: number) => (bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8);
  const be16 = (i: number) => ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
  const be32 = (i: number) => be16(i) * 65536 + be16(i + 2);
  // eslint-disable-next-line no-restricted-syntax -- bounded: a signature of three or four bytes.
  const ascii = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  let size: { width: number; height: number } | null = null;
  if (ascii(1, 3) === 'PNG') size = { width: be32(16), height: be32(20) };
  else if (ascii(0, 3) === 'GIF') size = { width: u16(6), height: u16(8) };
  else if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8X') {
      size = {
        width: 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)),
        height: 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)),
      };
    } else if (kind === 'VP8 ') size = { width: u16(26) & 0x3fff, height: u16(28) & 0x3fff };
    else if (kind === 'VP8L') {
      const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
      size = { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let turned = false;
    for (let i = 2; i + 9 < bytes.length;) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1]!;
      // Fill bytes, and markers with no length.
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        size = turned ? null : { height: be16(i + 5), width: be16(i + 7) };
        break;
      }
      // EXIF orientation 5 to 8 turns the picture a quarter: its stored size isn't how it shows.
      if (marker === 0xe1 && ascii(i + 4, 4) === 'Exif') {
        const t = i + 10;
        const little = ascii(t, 2) === 'II';
        const w16 = (j: number) => (little ? u16(j) : be16(j));
        const w32 = (j: number) => (little ? u16(j) + u16(j + 2) * 65536 : be32(j));
        const ifd = t + w32(t + 4);
        for (let n = 0, count = w16(ifd); n < count && n < 64; n++) {
          if (w16(ifd + 2 + n * 12) === 0x0112 && w16(ifd + 2 + n * 12 + 8) >= 5) turned = true;
        }
      }
      i += 2 + be16(i + 2);
    }
  }
  return size && size.width > 0 && size.height > 0 ? size : null;
}

/**
 * The `width` and `height` attributes of a picture for a program that pastes, so it doesn't guess:
 * the width set in the document, else the file's own, kept inside the column, aspect kept.
 */
function pictureSize(shown: string, set: number | null): string {
  const natural = dataImageSize(shown);
  let width = set ?? natural?.width ?? null;
  if (width === null) return '';
  width = Math.min(width, COLUMN_PX);
  if (!natural) return ` width="${Math.round(width)}"`;
  return ` width="${Math.round(width)}" height="${Math.max(1, Math.round((width * natural.height) / natural.width))}"`;
}

/** The face of the Word export (`BODY_FONT` in `packages/word`), then its metric twin; it takes the
 * place of the default Calibri, and a theme's own face is kept. */
const OFFICE_BODY = 'Arial, "Liberation Sans", Helvetica, sans-serif';
// The look of a copy for a program that pastes is the Word export's: one table of faces, sizes,
// colors and space, `WORD_LOOK`, which the export reads too (#1361).
const LOOK = WORD_LOOK;
const pt = (points: number) => (points === 0 ? '0' : `${points}pt`);
/** A color of the look, as CSS writes it. */
const hex = (color: string) => `#${color.toLowerCase()}`;
/** The text: its size, line height and color, which the blocks inside take. */
const OFFICE_TEXT = `font-size:${pt(LOOK.size)};line-height:${Math.round(LOOK.line * 100)}%;color:${hex(LOOK.color)}`;
/** The text width of a new document in Word: 6.5 in on Letter with 1 in margins. */
const OFFICE_TABLE = 'border-collapse:collapse;width:6.5in';
const CODE_FILL = hex(LOOK.code.fill);
/** A code block's shading, with room inside it: a box of borders in the shading's color, whose
 * padding is the room, on the one element that holds the code (#1588). WebKit rewrites the HTML a page
 * puts on the clipboard, keeping the CSS it knows and dropping Word's `mso-element:para-border-div`,
 * so that a box on a wrapper was no box in Word, and the space after it no space. */
const OFFICE_CODE_BOX = `border:solid ${CODE_FILL} .5pt;padding:${pt(LOOK.code.padY)} ${pt(LOOK.code.padX)};background:${CODE_FILL}`;
/** Code at the text's size, as the export writes it: Word gives a `pre` a smaller one of its own. */
const OFFICE_PRE = `font-size:${pt(LOOK.size)};${OFFICE_CODE_BOX};color:#24292f;`;
const OFFICE_CODE = `background:${CODE_FILL};color:#24292f;`;
const OFFICE_CELL = `border:${pt(LOOK.table.lineWidth)} solid ${hex(LOOK.table.line)};padding:${pt(LOOK.table.padY)} ${pt(LOOK.table.padX)};`;
/** A quote: its text starts at the export's indent, past the rule and the space before it. */
const OFFICE_QUOTE = `padding:0 0 0 ${pt(LOOK.quote.ruleSpace)};border-left:${pt(LOOK.quote.ruleWidth)} solid ${hex(LOOK.quote.rule)};color:${hex(LOOK.quote.color)}`;
const QUOTE_MARGIN = LOOK.quote.indent - LOOK.quote.ruleSpace - LOOK.quote.ruleWidth;

/** The inline tags that stay elements in a copy for Word: what the export draws (`blocks.ts`). */
const OFFICE_TAGS = new Set(['a', 'b', 'strong', 'i', 'em']);

/** A footnote's mark in prose: `[^1]`, not followed by the colon of its definition. */
const FOOTNOTE_MARK = /\[\^([^\]\s&]+)\](?!:)/g;

function render(
  src: string,
  fonts: FontStacks,
  keepAsText: (href: string) => boolean,
  emoji: EmojiLookup = () => undefined,
  doc?: DocumentParts,
): string {
  const office = doc?.office === true;
  // A program that pastes gets the face the Word export uses, not the editor's own (#1181).
  if (office) {
    const arial = (stack: string) => (stack === STACKS.carlito ? OFFICE_BODY : stack);
    fonts = { body: arial(fonts.body), heading: arial(fonts.heading), mono: fonts.mono };
  }
  // The parts of the language that a whole page draws and a selection leaves as text.
  const page = doc && !doc.clip ? doc : undefined;
  // A picture as data is what a program that pastes can always draw.
  const pictureOk = (href: string) =>
    safe(href) || (office && /^data:image\/(?:png|jpe?g|gif|webp);base64,[\w+/=]+$/i.test(href));
  if (doc?.altOnly) {
    const first = keepAsText;
    const also = doc.altOnly;
    keepAsText = (href) => first(href) || also(href);
  }
  const tree = (page?.pandoc ? pandocMarkdown : markdown).parse(src);
  // Reference links take the address of their definition, when the copy has it.
  const definitions = new Map<string, string>();
  tree.iterate({
    enter: (node) => {
      if (node.name !== 'LinkReference') return;
      const label = node.node.getChild('LinkLabel');
      const url = node.node.getChild('URL');
      // `[^1]: note` is a footnote, which stays text.
      if (label && url && src[label.from + 1] !== '^') {
        definitions.set(
          key(src.slice(label.from + 1, label.to - 1)),
          destination(src.slice(url.from, url.to)),
        );
      }
      return false;
    },
  });
  const style = (stack: string) => ` style="font-family:${escape(stack)}"`;
  /** The space above the next block of a copy for Word: the space after a table, which has none of
   * its own in Word, so the block after it takes it (#1361). */
  let lift = 0;
  /** A block's margins in a copy for Word: the space `before` it (or after a table, when that is
   * more), the space `after` it, and its indent. */
  const margins = (before: number, after: number, left = '0') => {
    const top = Math.max(before, lift);
    lift = 0;
    return `margin:${pt(top)} 0 ${pt(after)}${left === '0' ? '' : ` ${left}`}`;
  };
  /** Whether the list being written is the last thing of its item's list, so that its last line
   * has the space after the list (a list's items stand together, as Word's List Paragraph's do). */
  let listEnds = true;
  /** Whether the paragraphs being written are a quote's. */
  let inQuote = false;
  /**
   * An `<img>` tag (an image with a size, format §3.5.1) as the element a target can paste: its
   * address, alt text and width. Null for anything else, and for an image kept as text.
   */
  function tagPicture(tag: string): string | null {
    const attributes = readTag(tag);
    if (!attributes) return null;
    const value = (name: string) => attributes.find((a) => a.name === name)?.value ?? null;
    const href = value('src') ?? '';
    if (!href) return null;
    if (!pictureOk(href) || keepAsText(href)) return escape(value('alt') ?? '');
    const shown = doc?.imageUrl ? doc.imageUrl(href) : href;
    if (shown === null) return escape(value('alt') ?? '');
    const width = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value('width') ?? '')?.[1];
    const set = width && Number(width) > 0 ? Number(width) : null;
    return `<img src="${escape(shown)}" alt="${escape(value('alt') ?? '')}"${
      office ? pictureSize(shown, set) : set ? ` width="${Math.round(set)}"` : ''
    }>`;
  }

  /**
   * Where a picture that is alone in its block stands (#1866): where the tag's `align` says, `center`
   * or `right`, and null for the left, which is where a picture with no alignment stands everywhere.
   */
  function tagAlign(tag: string): 'center' | 'right' | null {
    const align = readTag(tag)
      ?.find((a) => a.name === 'align')
      ?.value?.trim()
      .toLowerCase();
    return align === 'center' || align === 'right' ? align : null;
  }

  /**
   * A paragraph or a division that holds only pictures, `<p align="center"><img …></p>`, which is
   * how a file centers a picture for GitHub, as the paragraph a target can paste: the pictures, and
   * where the wrapper places them. Null for any other HTML, and where a picture stays text.
   */
  function wrappedPictures(source: string): string | null {
    const wrapper = /^\s*<(p|div)(\s[^>]*)?>([\s\S]*)<\/\1\s*>\s*$/i.exec(source);
    if (!wrapper) return null;
    const tags = wrapper[3]!.match(/<img\b[^>]*>/gi) ?? [];
    if (tags.length === 0 || wrapper[3]!.replace(/<img\b[^>]*>/gi, '').trim() !== '') return null;
    const pictures = tags.map((tag) => tagPicture(tag));
    if (pictures.some((picture) => picture === null)) return null;
    const align = /(?:^|\s)align\s*=\s*["']?\s*(center|right)\b/i.exec(wrapper[2] ?? '')?.[1];
    const placed = align ? (align.toLowerCase() as 'center' | 'right') : null;
    return `${paragraphOpen(placed)}${pictures.join(' ')}</p>`;
  }

  /**
   * Whether a paragraph of the page is one figure of a pandoc file, `![A sketch](s.png){#fig-sketch}`
   * and nothing else: Quarto prints a figure centered, and the editor draws it so.
   */
  function isFigure(node: SyntaxNode): boolean {
    const image = node.firstChild;
    if (!page?.pandoc || image?.name !== 'Image' || image.from !== node.from) return false;
    const block = attributeBlockOf(slice(image.to, node.to));
    if (block === null || slice(image.to + block.length, node.to).trim() !== '') return false;
    return FIGURE_BLOCK.test(slice(image.to, image.to + block.length));
  }

  /** Whether a table cell is being written. */
  let inCell = false;
  const slice = (from: number, to: number) => src.slice(from, to);

  /** Text between nodes, as the Markdown it was written. */
  const text = (from: number, to: number) => escape(slice(from, to));

  /** Text of a document's prose, in which a footnote's mark is a superscript. */
  const prose = (from: number, to: number) =>
    page ? text(from, to).replace(FOOTNOTE_MARK, '<sup>$1</sup>') : text(from, to);

  /**
   * The attribute block that follows an image in a pandoc file (`{#fig-x width=50%}`), which the
   * page leaves out, and the width it gives; null for any other node, and where none follows.
   */
  function attributesAfter(
    child: SyntaxNode,
    to: number,
  ): { length: number; width: string | null } | null {
    return page?.pandoc && child.name === 'Image' ? attributeBlockOf(slice(child.to, to)) : null;
  }

  /** The children of `node` between `from` and `to`, with the text between them. */
  function inlines(node: SyntaxNode, from = node.from, to = node.to): string {
    let pos = from;
    let out = '';
    /** Where the attribute block of the last image, which is left out, ends. */
    let left = 0;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      // (A child inside an image's attribute block is no child of the text.)
      if (child.to <= from || child.from >= to || child.from < left) continue;
      out += prose(pos, child.from);
      const block = attributesAfter(child, to);
      out += inline(child, block);
      pos = child.to + (block?.length ?? 0);
      if (block) left = pos;
    }
    return out + prose(pos, to);
  }

  /** The children of `node` that are not marks, with the text between them. */
  function inner(node: SyntaxNode, marks: ReadonlySet<string>): string {
    let pos = node.from;
    let out = '';
    let left = 0;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.from < left) continue;
      out += prose(pos, child.from);
      const block = attributesAfter(child, node.to);
      if (!marks.has(child.name)) out += inline(child, block);
      pos = child.to + (block?.length ?? 0);
      if (block) left = pos;
    }
    return out + prose(pos, node.to);
  }

  const wrap = (tag: string, node: SyntaxNode, marks: string) =>
    `<${tag}>${inner(node, new Set([marks]))}</${tag}>`;

  function link(node: SyntaxNode): string {
    const marks = node.getChildren('LinkMark');
    const url = node.getChild('URL');
    if (!marks[0] || !marks[1]) return prose(node.from, node.to);
    const label = inlines(node, marks[0].to, marks[1].from);
    let href: string | undefined;
    if (url) href = destination(slice(url.from, url.to));
    else {
      const named = node.getChild('LinkLabel');
      const inside = slice(
        named ? named.from + 1 : marks[0].to,
        named ? named.to - 1 : marks[1].from,
      );
      href = definitions.get(key(inside.trim() ? inside : slice(marks[0].to, marks[1].from)));
    }
    if (href === undefined) return prose(node.from, node.to);
    return safe(href) ? `<a href="${escape(href)}">${label}</a>` : label;
  }

  /**
   * A pair of inline tags GitHub keeps (`<kbd>`, `<mark>`, `<abbr>`…) as the element, with the
   * attributes the editor gives it (`dir`, `lang`, `title`) and a link's address when it is safe.
   */
  function htmlElement(node: SyntaxNode): string {
    const marks = node.getChildren('HtmlTagMark');
    const open = marks[0];
    const tag = open && marks.length > 1 ? readHtmlTag(slice(open.from, open.to)) : null;
    if (!tag) return inlines(node);
    const kept = keptAttributes(tag.name, tag.attributes);
    let attributes = '';
    for (const name of ['dir', 'lang', 'title']) {
      if (kept[name] !== undefined) attributes += ` ${name}="${escape(kept[name])}"`;
    }
    const href = tag.name === 'a' ? kept['href'] : undefined;
    if (href !== undefined && safe(href)) attributes += ` href="${escape(href)}"`;
    return `<${tag.name}${attributes}>${inner(node, new Set(['HtmlTagMark']))}</${tag.name}>`;
  }

  /** The `width` that an image's attribute block gives, as an attribute of the `<img>`. */
  function blockWidth(block: { width: string | null } | null): string {
    const width = block?.width?.trim();
    if (!width) return '';
    const pixels = /^(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(width)?.[1];
    if (pixels && Number(pixels) > 0) return ` width="${Math.round(Number(pixels))}"`;
    const percent = /^(\d+(?:\.\d+)?)\s*%$/.exec(width)?.[1];
    return percent && Number(percent) > 0 ? ` style="width:${Number(percent)}%"` : '';
  }

  /**
   * A pair of inline tags in a copy for Word and Docs: the ones the export draws (a link, bold and
   * italic) as the element, and any other, `<kbd>`, `<mark>`, `<span>`…, as its words alone, as the
   * export leaves them.
   */
  function officeElement(node: SyntaxNode): string {
    const open = node.getChildren('HtmlTagMark')[0];
    const name = open ? readHtmlTag(slice(open.from, open.to))?.name : undefined;
    return name && OFFICE_TAGS.has(name)
      ? htmlElement(node)
      : inner(node, new Set(['HtmlTagMark']));
  }

  function inline(node: SyntaxNode, block: { width: string | null } | null = null): string {
    switch (node.name) {
      case 'Emphasis':
        return wrap('em', node, 'EmphasisMark');
      case 'StrongEmphasis':
        return wrap('strong', node, 'EmphasisMark');
      case 'Strikethrough':
        return wrap(office ? 's' : 'del', node, 'StrikethroughMark');
      case 'Subscript':
        return wrap('sub', node, 'SubscriptMark');
      case 'Superscript':
        return wrap('sup', node, 'SuperscriptMark');
      case 'InlineCode': {
        const marks = node.getChildren('CodeMark');
        const from = marks[0]?.to ?? node.from;
        const to = marks.length > 1 ? marks[marks.length - 1]!.from : node.to;
        return `<code style="font-family:${escape(fonts.mono)}${office ? `;${OFFICE_CODE}` : ''}">${text(from, to)}</code>`;
      }
      case 'Link':
        return link(node);
      case 'Image': {
        const marks = node.getChildren('LinkMark');
        const url = node.getChild('URL');
        if (!url || !marks[1]) return text(node.from, node.to);
        const alt = slice(marks[0]!.to, marks[1].from);
        const href = destination(slice(url.from, url.to));
        // An image the preview doesn't fetch is not one a target should: its alt text only.
        const shown = doc?.imageUrl ? doc.imageUrl(href) : href;
        return pictureOk(href) && !keepAsText(href) && shown !== null
          ? `<img src="${escape(shown)}" alt="${escape(alt)}"${office ? pictureSize(shown, null) : blockWidth(block)}>`
          : escape(alt);
      }
      case 'Autolink':
        return inline(node.getChild('URL') ?? node);
      case 'URL': {
        const href = bare(destination(slice(node.from, node.to)));
        return safe(href)
          ? `<a href="${escape(href)}">${escape(slice(node.from, node.to))}</a>`
          : text(node.from, node.to);
      }
      case 'Emoji': {
        // A shortcode the host knows is its character, as the editor draws it.
        const char = emoji(slice(node.from + 1, node.to - 1));
        return char === undefined ? text(node.from, node.to) : escape(char);
      }
      case 'Escape':
        return escape(slice(node.from + 1, node.to));
      case 'Entity': {
        const entity = slice(node.from, node.to);
        return ENTITY.test(entity) ? entity : escape(entity);
      }
      case 'HardBreak':
        return '<br>';
      case 'HTMLTag': {
        const picture = tagPicture(slice(node.from, node.to));
        if (picture !== null) return picture;
        return text(node.from, node.to);
      }
      // Inline HTML (html-inline.ts): a page draws it as the editor does (html-draw.ts), a copy for
      // Word and Docs as the export does (#1588: a break is one, the tags it keeps are elements, and
      // any other goes with its tag and its words stay), and any other copy leaves it as text, but
      // for a table cell's line break.
      case 'HtmlElement':
        return page ? htmlElement(node) : office ? officeElement(node) : inlines(node);
      case 'HtmlBreak':
        return page || office || (inCell && /^<br\s*\/?>$/i.test(slice(node.from, node.to)))
          ? '<br>'
          : text(node.from, node.to);
      case 'HtmlWbr':
        return page ? '<wbr>' : office ? '' : text(node.from, node.to);
      case 'HtmlDropped':
        // An unknown tag, or `<u>`: its words stay, without it.
        return page || office ? '' : text(node.from, node.to);
      case 'HtmlChip': {
        // An element with no text of its own, as the editor's chip (a print doesn't show it, and
        // there is nothing in it for a program that pastes).
        const name = readHtmlTag(slice(node.from, node.to))?.name;
        if (office) return '';
        return page && name
          ? `<span class="rl-html-chip">${escape(name)}</span>`
          : text(node.from, node.to);
      }
      case 'Comment':
      case 'ProcessingInstruction':
      case 'QuoteMark':
        return '';
      default:
        // HTML tags and anything else are text, never live.
        return text(node.from, node.to);
    }
  }

  let columns = 1;
  function cells(row: SyntaxNode, tag: string, aligns: string[]): string {
    inCell = true;
    try {
      return cellsOf(row, tag, aligns);
    } finally {
      inCell = false;
    }
  }

  function cellsOf(row: SyntaxNode, tag: string, aligns: string[]): string {
    return (
      '<tr>' +
      row
        .getChildren('TableCell')
        .map((cell, i) => {
          const align = aligns[i];
          const css =
            (office
              ? `${OFFICE_CELL}font-family:${escape(fonts.body)};width:${Math.floor(100 / columns)}%;${tag === 'th' ? `background:${hex(LOOK.table.headerFill)};font-weight:bold;` : ''}`
              : '') + (align ? `text-align:${align}` : '');
          return `<${tag}${css ? ` style="${css}"` : ''}>${inlines(cell)}</${tag}>`;
        })
        .join('') +
      '</tr>'
    );
  }

  function table(node: SyntaxNode): string {
    const delimiter = node
      .getChildren('TableDelimiter')
      .find(
        (d) => /^[\s|:-]*-[\s|:-]*$/.test(slice(d.from, d.to)) && slice(d.from, d.to).length > 1,
      );
    const aligns = (delimiter ? slice(delimiter.from, delimiter.to) : '')
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((spec) => {
        const s = spec.trim();
        return s.startsWith(':')
          ? s.endsWith(':')
            ? 'center'
            : 'left'
          : s.endsWith(':')
            ? 'right'
            : '';
      });
    const head = node.getChild('TableHeader');
    const rows = node.getChildren('TableRow');
    columns = Math.max(1, aligns.length, head?.getChildren('TableCell').length ?? 0);
    lift = 0;
    const html =
      (office ? `<table width="624" style="${OFFICE_TABLE}">` : '<table>') +
      (head ? `<thead>${cells(head, 'th', aligns)}</thead>` : '') +
      (rows.length
        ? `<tbody>${rows.map((row) => cells(row, 'td', aligns)).join('')}</tbody>`
        : '') +
      '</table>';
    lift = LOOK.gap;
    return html;
  }

  /** An item's parts, as HTML, and whether it is a task item (a box, `☐` or `☑`, in front). */
  function itemParts(node: SyntaxNode, ends = true): { parts: string[]; task: boolean } {
    const parts: string[] = [];
    const prose = node.getChildren('Paragraph').length + node.getChildren('Task').length;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      listEnds = ends && !child.nextSibling;
      if (child.name === 'ListMark') continue;
      if (child.name === 'Task') {
        const marker = child.getChild('TaskMarker');
        const checked = marker ? /x/i.test(slice(marker.from, marker.to)) : false;
        const body = inner(child, new Set(['TaskMarker'])).replace(/^\s+/, '');
        parts.push(`${checked ? '☑' : '☐'} ${body}`);
      } else if (child.name === 'Paragraph' && prose === 1) {
        parts.push(inlines(child));
      } else {
        parts.push(block(child));
      }
    }
    listEnds = true;
    return { parts, task: !!doc && parts.some((part) => /^[☐☑]/.test(part)) };
  }

  function listItem(node: SyntaxNode): string {
    const { parts, task } = itemParts(node);
    return `<li${task ? ' class="rl-task"' : ''}>${parts.join('')}</li>`;
  }

  /** How many lists the one being written is inside. */
  let depth = 0;

  /**
   * The items of a list for a program that pastes: Word draws a bullet beside every item of a `<ul>`
   * whatever its style says, so a task item is a paragraph of its own, indented as its bullet would
   * be, and the bulleted items around it are lists of their own (#1181).
   */
  function officeItems(node: SyntaxNode, ordered: boolean, first: number): string {
    const ends = listEnds;
    let out = '';
    let run: string[] = [];
    let tasks = '';
    let number = first;
    let runStart = first;
    const items = node.getChildren('ListItem');
    const flush = () => {
      if (run.length > 0) {
        // The items carry the space; the list has none of its own, as Word's lists have none.
        const css = ' style="margin-top:0;margin-bottom:0"';
        const open = ordered
          ? `<ol${runStart > 1 ? ` start="${runStart}"` : ''}${css}>`
          : `<ul${css}>`;
        out += `${open}${run.join('')}</${ordered ? 'ol' : 'ul'}>`;
        run = [];
      }
      // The paragraphs of a run of task items stand in one element that a paste back reads as a list.
      if (tasks) out += `<div data-rl-tasks>${tasks}</div>`;
      tasks = '';
    };
    items.forEach((item, i) => {
      // The items stand together, and the list's last line has the space after it.
      const last = ends && i === items.length - 1;
      const top = Math.max(0, lift);
      lift = 0;
      const { parts, task } = itemParts(item, last);
      const after = last && parts.length <= 1 ? LOOK.gap : 0;
      if (!task) {
        if (tasks) flush();
        if (run.length === 0) runStart = number;
        run.push(`<li style="margin:${pt(top)} 0 ${pt(after)}">${parts.join('')}</li>`);
      } else {
        if (run.length > 0) flush();
        const [head = '', ...rest] = parts;
        const box = `margin:${pt(top)} 0 ${pt(after)} ${depth * 0.5}in`;
        tasks += `<p style="${box}">${head}</p>${rest.join('')}`;
      }
      number++;
    });
    flush();
    return out;
  }

  function list(node: SyntaxNode): string {
    const ordered = node.name !== 'BulletList';
    const first = node.getChild('ListItem')?.getChild('ListMark');
    const start = ordered && first ? Number.parseInt(slice(first.from, first.to), 10) : 1;
    depth++;
    try {
      if (office) return officeItems(node, ordered, start);
      const items = node.getChildren('ListItem').map(listItem).join('');
      return ordered
        ? `<ol${start > 1 ? ` start="${start}"` : ''}>${items}</ol>`
        : `<ul>${items}</ul>`;
    } finally {
      depth--;
    }
  }

  function code(node: SyntaxNode): string {
    const parts = node.getChildren('CodeText');
    const body = parts.length ? slice(parts[0]!.from, parts[parts.length - 1]!.to) : '';
    const info = node.getChild('CodeInfo');
    const lang = info ? slice(info.from, info.to).trim().split(/\s+/)[0] : '';
    const className = lang && /^[\w+#.-]+$/.test(lang) ? ` class="language-${escape(lang)}"` : '';
    if (office) {
      return `<pre style="font-family:${escape(fonts.mono)};${OFFICE_PRE}${margins(0, LOOK.gap)}"><code${className}>${escape(body)}</code></pre>`;
    }
    return `<pre${style(fonts.mono)}><code${className}>${escape(body)}</code></pre>`;
  }

  /** Where the text of a heading, from `from` to `to`, ends: before the attributes that a pandoc
   * file's heading has at its end (`{#sec-intro}`), which a page does not show. */
  function textEnd(from: number, to: number): number {
    // (A setext heading's text line ends at its line break, before the underline.)
    const found = page?.pandoc ? headingAttributes(slice(from, to).trimEnd()) : null;
    return found ? from + found.from : to;
  }

  function heading(node: SyntaxNode, level: number): string {
    const marks = node.getChildren('HeaderMark');
    let body: string;
    if (node.name.startsWith('Setext')) {
      const end = marks[0]?.from ?? node.to;
      body = inlines(node, node.from, textEnd(node.from, end)).trim();
    } else {
      const trailing = marks.length > 1 ? marks[marks.length - 1]!.from : node.to;
      const start = marks[0]?.to ?? node.from;
      body = inlines(node, start, textEnd(start, trailing)).trim();
    }
    const face = fonts.heading === fonts.body ? '' : `font-family:${escape(fonts.heading)}`;
    const css = office
      ? `${face ? `${face};` : ''}font-size:${pt(headingSize(level))};color:${hex(LOOK.color)};${margins(headingBefore(level), LOOK.gap)}`
      : face;
    return `<h${level}${css ? ` style="${css}"` : ''}>${body}</h${level}>`;
  }

  /**
   * A paragraph's opening tag: in a copy for Word, with its space after it, and a quote's style.
   * `align` places a picture that is all of the paragraph (#1866): Word and Docs read the style, and
   * the printed page's sheet reads it too (print.css).
   */
  function paragraphOpen(align: 'center' | 'right' | null = null): string {
    const placed = align ? `text-align:${align}` : '';
    if (!office) return placed ? `<p style="${placed}">` : '<p>';
    const css = `${margins(0, LOOK.gap)}${placed ? `;${placed}` : ''}`;
    return inQuote
      ? `<p class="MsoQuote" style="mso-style-name:Quote;${css}">`
      : `<p style="${css}">`;
  }

  /**
   * A table's caption in a pandoc file: a paragraph of one line that starts with a colon, beside a
   * table. It is a line of its own, small, with the label of its target in front ("Table 1: ") where
   * its attributes name one; the colon and the attributes are not shown. Null for any other paragraph.
   */
  function tableCaption(node: SyntaxNode): string | null {
    const targets = page?.pandoc?.targets;
    if (!targets) return null;
    const written = slice(node.from, node.to);
    const colon = /^:[ \t]+/.exec(written)?.[0];
    if (!colon || /\n/.test(written.trimEnd())) return null;
    if (node.prevSibling?.name !== 'Table' && node.nextSibling?.name !== 'Table') return null;
    const attributes = headingAttributes(written);
    const body = inlines(
      node,
      node.from + colon.length,
      node.from + (attributes?.from ?? written.length),
    );
    const id = /#(tbl-[\w:.-]*[\w])/.exec(attributes?.inner ?? '')?.[1];
    const label = id ? targets.get(id)?.text : undefined;
    const named = label ? `<span class="rl-table-caption-label">${escape(label)}: </span>` : '';
    return `<p class="rl-table-caption">${named}${body.trim()}</p>`;
  }

  function block(node: SyntaxNode): string {
    const level = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name)?.[1];
    if (level) return heading(node, Number(level));
    switch (node.name) {
      case 'Paragraph': {
        const caption = tableCaption(node);
        if (caption !== null) return caption;
        const note = page ? /^\[\^([^\]\s]+)\]:[ \t]*/.exec(slice(node.from, node.to)) : null;
        if (note) {
          const body = inlines(node, node.from + note[0].length);
          return `<p class="rl-footnote"><sup>${escape(note[1]!)}</sup> ${body}</p>`;
        }
        return `${paragraphOpen(isFigure(node) ? 'center' : null)}${inlines(node)}</p>`;
      }
      case 'Blockquote': {
        if (office) {
          // A quote's paragraphs are Word's "Quote" style (`class=MsoQuote`).
          const css = `${OFFICE_QUOTE};${margins(0, 0, pt(QUOTE_MARGIN))}`;
          const was = inQuote;
          inQuote = true;
          const body = blocks(node);
          inQuote = was;
          return `<blockquote style="${css}">${body}</blockquote>`;
        }
        const body = blocks(node);
        const alert = page ? /^<p>\[!([A-Za-z][A-Za-z0-9-]*)\][ \t]*/.exec(body) : null;
        if (!alert) return `<blockquote>${body}</blockquote>`;
        const type = alert[1]!.toLowerCase();
        const title = type.charAt(0).toUpperCase() + type.slice(1);
        return `<blockquote class="rl-callout rl-callout-${escape(type)}"><p class="rl-callout-title">${escape(title)}</p><p>${body.slice(alert[0].length)}</blockquote>`;
      }
      case 'BulletList':
      case 'OrderedList':
        return list(node);
      case 'FencedCode':
      case 'CodeBlock':
        return code(node);
      case 'HorizontalRule':
        return '<hr>';
      case 'Table':
        return table(node);
      case 'LinkReference': {
        const note = page
          ? /^\[\^([^\]\s]+)\]:[ \t]*([\s\S]*)$/.exec(slice(node.from, node.to))
          : null;
        if (note) {
          return `<p class="rl-footnote"><sup>${escape(note[1]!)}</sup> ${escape(note[2]!.trim())}</p>`;
        }
        return `${paragraphOpen()}${text(node.from, node.to)}</p>`;
      }
      case 'HTMLBlock': {
        const picture = tagPicture(slice(node.from, node.to));
        if (picture !== null) {
          return `${paragraphOpen(tagAlign(slice(node.from, node.to)))}${picture}</p>`;
        }
        // The page draws HTML as the editor does; any other copy has the pictures of a paragraph
        // that holds nothing else, placed as it places them (#1866).
        const wrapped = page ? null : wrappedPictures(slice(node.from, node.to));
        if (wrapped !== null) return wrapped;
        if (page) {
          // A comment is not shown; other HTML is drawn as the sanitizer allows.
          const source = slice(node.from, node.to);
          if (/^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(source)) return '';
          const drawn = page.html?.(source);
          if (drawn !== null && drawn !== undefined) return `<div class="rl-html">${drawn}</div>`;
        }
        return `<p>${text(node.from, node.to).replace(/\n/g, '<br>')}</p>`;
      }
      default:
        return '';
    }
  }

  /**
   * A table of Markdown in cells (#1902): HTML blocks with blocks of Markdown between them, which a
   * browser reads as one table. On a page it is drawn as the editor draws it, its HTML as written and
   * its Markdown as this renders it, through the sanitizer; in a copy it is its text, whole, as any
   * HTML block is there. Its last block, or null where `node` opens none (or it isn't drawn).
   */
  function splitTable(node: SyntaxNode): { html: string; last: SyntaxNode } | null {
    const span = splitTableFrom(textSource(src), node);
    if (!span) return null;
    let last = node;
    let html = '';
    for (let n: SyntaxNode | null = node; n && n.from < span.to; n = n.nextSibling) {
      html += n.name === 'HTMLBlock' ? `${slice(n.from, n.to)}\n` : block(n);
      last = n;
    }
    if (page) {
      const drawn = page.html?.(html);
      if (drawn === null || drawn === undefined) return null;
      return { html: `<div class="rl-html">${drawn}</div>`, last };
    }
    return { html: `<p>${escape(slice(span.from, span.to)).replace(/\n/g, '<br>')}</p>`, last };
  }

  function blocks(node: SyntaxNode): string {
    let out = '';
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const table = child.name === 'HTMLBlock' ? splitTable(child) : null;
      if (table) {
        out += table.html;
        child = table.last;
      } else out += block(child);
    }
    return out;
  }

  const root = office
    ? ` style="font-family:${escape(fonts.body)};${OFFICE_TEXT}"`
    : style(fonts.body);
  return `<div data-redlines${root}>${blocks(tree.topNode)}</div>`;
}

/**
 * The HTML of a whole document's Markdown, for a page or a file: `markdownToHtml` and the parts of
 * the language that a copy leaves as text (footnotes, alerts, task items, HTML blocks, the images
 * the host resolves). `documentHtml` (document-html.ts) reads the document first.
 */
export function markdownToDocumentHtml(
  source: string,
  fonts: FontStacks,
  emoji: EmojiLookup | undefined,
  parts: DocumentParts,
): string {
  return render(source, fonts, () => false, emoji, parts);
}

/**
 * The HTML of Markdown `source`, for the clipboard. `altOnly` says which images (by destination)
 * come out as their alt text: the ones the preview doesn't load, such as a pending change's.
 */
export function markdownToHtml(
  source: string,
  fonts: FontStacks = DEFAULT_FONTS,
  altOnly: (href: string) => boolean = () => false,
  emoji?: EmojiLookup,
): string {
  return render(source, fonts, altOnly, emoji);
}

/**
 * The HTML table of cells of Markdown text (each cell as written, a pipe as `\|`, a line break as
 * `<br>`), the first row `th` when `header`. Alignments are per column: `''`, `left`, `center` or
 * `right`.
 */
export function cellsToHtml(
  rows: readonly (readonly string[])[],
  header: boolean,
  aligns: readonly string[] = [],
  fonts: FontStacks = DEFAULT_FONTS,
  altOnly: (href: string) => boolean = () => false,
  emoji?: EmojiLookup,
): string {
  const width = Math.max(1, maxOf(rows.map((row) => row.length)));
  const line = (row: readonly string[]) =>
    `| ${Array.from({ length: width }, (_, i) => (row[i] ?? '').replace(/\r?\n/g, ' ')).join(' | ')} |`;
  const delimiter = `| ${Array.from({ length: width }, (_, i) => {
    const align = aligns[i];
    return align === 'center' ? ':-:' : align === 'left' ? ':-' : align === 'right' ? '-:' : '-';
  }).join(' | ')} |`;
  const first = rows[0] ?? [];
  const html = render(
    [line(first), delimiter, ...rows.slice(1).map(line)].join('\n'),
    fonts,
    altOnly,
    emoji,
  );
  const table = /<table>.*<\/table>/s.exec(html)?.[0] ?? '<table></table>';
  const open = /^<div[^>]*>/.exec(html)?.[0] ?? '<div data-redlines>';
  if (header) return `${open}${table}</div>`;
  // No header in the copy: the first row is a row of the body.
  const head = /<thead>(.*?)<\/thead>/s.exec(table)?.[1] ?? '';
  const body = /<tbody>(.*?)<\/tbody>/s.exec(table)?.[1] ?? '';
  const data = head.replace(/<th(?=[ >])/g, '<td').replace(/<\/th>/g, '</td>');
  return `${open}<table><tbody>${data}${body}</tbody></table></div>`;
}
