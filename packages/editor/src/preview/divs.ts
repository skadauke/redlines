// Fenced divs of pandoc and Quarto, as the preview reads them (docs/research/quarto.md): a line of
// three or more colons and attributes opens one, a line of colons alone closes the innermost. The
// lezer tree has no node for a div, so this reads the lines. Only a `.qmd` or `.Rmd` file has them
// (the dialect, format §9.1); in code, in front matter and in the ledger a `:::` line is text.

import type { Text } from '@codemirror/state';

/** The five kinds of Quarto's callouts. */
export const QUARTO_CALLOUTS = ['note', 'tip', 'important', 'warning', 'caution'] as const;

/** A fenced div: the lines of its fences, and its attributes. */
export interface Div {
  /** The line numbers (1-based) of the opening and closing fences; `close` is 0 for an unclosed div. */
  open: number;
  close: number;
  /** The depth, 0 for a div at the top level. */
  depth: number;
  /** How many block quotes the div is in, 0 for one that is not in a quote (#1530). */
  quote: number;
  /** The classes, ids and key-value pairs of the opening fence's attributes. */
  classes: string[];
  attributes: Record<string, string>;
}

/** A callout, which is a div with a class `callout-TYPE`. */
export interface QuartoCallout extends Div {
  type: (typeof QUARTO_CALLOUTS)[number];
  /** The title from `title="…"`, or the first line after the fence when it is a heading. */
  title: string;
  /** `collapse="true"` folds the body at first, `"false"` is open but can be folded. */
  collapse: boolean | null;
}

const OPEN = /^( *)(:{3,})[ \t]*(.*?)[ \t]*:*[ \t]*$/;
const CLOSE = /^( *):{3,}[ \t]*$/;
// A code fence may be indented, as in a list item.
const CODE_FENCE = /^[ \t]*(`{3,}|~{3,})/;
const MAY_MATTER = /^[ \t]*[`~:]/;
/** A line that starts a list item: its indent, its marker, and the spaces before its text, if it
 * has any (an item with nothing on its line has none). */
const ITEM_START = /^( *)([-+*]|\d{1,9}[.)])(?:( +)(?=\S)|[ \t]*$)/;

/**
 * The column at which a line that starts a list item has its text: after its marker and the spaces
 * that follow, one to four of them (five or more are the start of code in the item, whose text then
 * starts one space after the marker, as an empty item's does). Null for a line that starts no item.
 */
function itemText(text: string): number | null {
  const found = ITEM_START.exec(text);
  if (!found) return null;
  const spaces = found[3]?.length ?? 0;
  return (
    (found[1] ?? '').length + (found[2] ?? '').length + (spaces === 0 || spaces > 4 ? 1 : spaces)
  );
}

/** How many columns of indent a fence may have past the text of the item it is in, and no more:
 * four are code (CommonMark's rule, and pandoc's, which counts from the item's text, #1550). */
const FENCE_INDENT = 3;

const QUOTE_FIRST = /^ *>[ ]?/;
const QUOTE_NEXT = /^ {0,3}>[ ]?/;

/**
 * The text of a line inside `depth` block quotes, and where it starts in the line: the quote marks
 * (each with the one space that may follow) are not in it. Null when the line has fewer quotes.
 */
export function inQuote(text: string, depth: number): { rest: string; at: number } | null {
  let at = 0;
  for (let i = 0; i < depth; i++) {
    const found = (i === 0 ? QUOTE_FIRST : QUOTE_NEXT).exec(text.slice(at));
    if (!found) return null;
    at += found[0].length;
  }
  return { rest: text.slice(at), at };
}

/** How many block quotes a line is in, and where its text starts. */
function quoteOf(text: string): { depth: number; at: number } {
  let depth = 0;
  let at = 0;
  for (let found = QUOTE_FIRST.exec(text); found; found = QUOTE_NEXT.exec(text.slice(at))) {
    depth++;
    at += found[0].length;
  }
  return { depth, at };
}

/** The attributes of an opening fence: `{.class #id key="value"}`, or one bare class (`::: warning`). */
function readAttributes(text: string): {
  classes: string[];
  attributes: Record<string, string>;
} {
  const classes: string[] = [];
  const attributes: Record<string, string> = {};
  const braced = /^\{(.*)\}$/.exec(text);
  const body = braced ? (braced[1] ?? '') : text;
  if (!braced) {
    if (/^[\w-]+$/.test(body)) classes.push(body);
    return { classes, attributes };
  }
  for (const m of body.matchAll(
    /\.([\w-]+)|#([\w:.-]+)|([\w-]+)=(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"'}]+))/g,
  )) {
    if (m[1] !== undefined) classes.push(m[1]);
    else if (m[2] !== undefined) attributes['id'] = m[2];
    else if (m[3] !== undefined) attributes[m[3]] = m[4] ?? m[5] ?? m[6] ?? '';
  }
  return { classes, attributes };
}

const kept = new WeakMap<Text, Div[]>();
const keptOutside = new WeakMap<Text, Div[]>();

/** The line after the front matter that a document starts with, or 1 when it has none. */
function bodyStart(doc: Text): number {
  if (doc.lines < 2 || !/^---[ \t]*$/.test(doc.line(1).text)) return 1;
  for (let n = 2; n <= doc.lines; n++) {
    if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(n).text)) return n + 1;
  }
  // Front matter that is never closed is not front matter.
  return 1;
}

/**
 * The divs of a document that are not in a block quote, in the order of their opening lines. A div
 * in a quote is drawn only as a callout (`allDivsOf`, #1530).
 */
export function divsOf(doc: Text): Div[] {
  const known = keptOutside.get(doc);
  if (known) return known;
  const divs = allDivsOf(doc).filter((div) => div.quote === 0);
  keptOutside.set(doc, divs);
  return divs;
}

/** The divs of a document, those in block quotes too, in the order of their opening lines. */
export function allDivsOf(doc: Text): Div[] {
  const known = kept.get(doc);
  if (known) return known;
  const divs: Div[] = [];
  const open: Div[] = [];
  /** The fence that opened the code block we are in, and how many quotes it is in. */
  let code: { fence: string; quote: number } | null = null;
  // Where the text of each list item that the line is in starts, the outermost first: a fence is
  // indented from there, not from the margin, so that one in a nested item is a fence (#1550).
  const items: number[] = [];
  const last = doc.lines;
  for (let n = bodyStart(doc); n <= last; n++) {
    const text = doc.line(n).text;
    if (code === null) {
      // A line that is less indented than an item's text is outside the item; a blank line is not.
      const indent = text.search(/\S/);
      if (indent >= 0) {
        while (items.length > 0 && indent < items[items.length - 1]!) items.pop();
        // An item that starts four columns or more past its container is code, not an item.
        const here = items[items.length - 1] ?? 0;
        const c = text.charCodeAt(indent);
        if (
          indent - here <= FENCE_INDENT &&
          (c === 45 || c === 43 || c === 42 || (c >= 48 && c <= 57))
        ) {
          const at = itemText(text);
          if (at !== null) items.push(at);
        }
      }
    }
    // A quote is the line's marks, indented by three columns at most past the item it is in.
    const margin = items[items.length - 1] ?? 0;
    const lead = text.length - text.trimStart().length;
    const marks = lead - margin <= FENCE_INDENT && text.charCodeAt(lead) === 62;
    // What the line says inside its quotes: a line is a quote's only up to the marks.
    let quote = marks ? quoteOf(text) : { depth: 0, at: 0 };
    if (code !== null && code.quote > 0) {
      // A code block in a quote ends with the quote.
      const inside = inQuote(text, code.quote);
      if (inside) quote = { depth: code.quote, at: inside.at };
      else code = null;
    } else if (code !== null) quote = { depth: 0, at: 0 };
    const rest = text.slice(quote.at);
    if (!MAY_MATTER.test(rest)) {
      // A line that is not in a quote ends the divs that were in one.
      if (code === null)
        while (open.length > 0 && open[open.length - 1]!.quote > quote.depth) open.pop();
      continue;
    }
    const fence = CODE_FENCE.exec(rest);
    if (code !== null) {
      if (
        fence?.[1] &&
        fence[1][0] === code.fence[0] &&
        fence[1].length >= code.fence.length &&
        /^[ \t]*$/.test(rest.slice(fence[0].length))
      ) {
        code = null;
      }
      continue;
    }
    while (open.length > 0 && open[open.length - 1]!.quote > quote.depth) open.pop();
    if (fence?.[1]) {
      code = { fence: fence[1], quote: quote.depth };
      continue;
    }
    // A fence is indented by three columns at most past the text of the item it is in, or of its quote.
    const indented =
      quote.depth > 0
        ? rest.length - rest.trimStart().length > FENCE_INDENT
        : lead - margin > FENCE_INDENT;
    if (indented) continue;
    if (CLOSE.test(rest)) {
      const top = open[open.length - 1];
      if (top && top.quote === quote.depth) {
        open.pop();
        top.close = n;
      }
      continue;
    }
    const found = OPEN.exec(rest);
    if (!found?.[3]) continue;
    const { classes, attributes } = readAttributes(found[3]);
    const div: Div = {
      open: n,
      close: 0,
      depth: open.length,
      quote: quote.depth,
      classes,
      attributes,
    };
    divs.push(div);
    open.push(div);
  }
  kept.set(doc, divs);
  return divs;
}

/** A heading's text: its marks, a closing sequence and an attribute block are not in it. */
const HEADING = /^([ \t]*)#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*(?:\{[^}]*\})?$/d;

/**
 * The heading on the line after a div's opening fence, which titles a callout without `title=`:
 * where its text is, and the text. It is indented as the fence is, give or take three columns, so
 * that one in a list item counts (#1538); four more are code.
 */
export function titleHeading(
  doc: Text,
  div: Div,
): { from: number; to: number; text: string } | null {
  if (div.open + 1 >= div.close) return null;
  const line = doc.line(div.open + 1);
  // In a quote, the heading is in it too, and is indented from the quote's text.
  const inside = inQuote(line.text, div.quote);
  const fence = inQuote(doc.line(div.open).text, div.quote);
  if (!inside || !fence) return null;
  const found = HEADING.exec(inside.rest);
  const text = found?.indices?.[2];
  // (A fence is indented by spaces alone; a tab is four columns.)
  const indent = found?.[1]?.replace(/\t/g, '    ').length ?? 0;
  if (!found?.[2] || !text || indent > fence.rest.search(/\S/) + 3) return null;
  return {
    from: line.from + inside.at + text[0],
    to: line.from + inside.at + text[1],
    text: found[2],
  };
}

/** The callouts among `divs`, with their titles read from `doc`. */
export function calloutsOf(doc: Text, divs: readonly Div[]): QuartoCallout[] {
  const out: QuartoCallout[] = [];
  for (const div of divs) {
    const type = QUARTO_CALLOUTS.find((kind) => div.classes.includes(`callout-${kind}`));
    if (!type || div.close === 0) continue;
    let title = div.attributes['title'] ?? '';
    // Without `title=`, the first heading of the body is the title (Quarto's own rule).
    if (title === '') title = titleHeading(doc, div)?.text ?? '';
    const collapse = div.attributes['collapse'];
    out.push({
      ...div,
      type,
      title,
      collapse: collapse === 'true' ? true : collapse === 'false' ? false : null,
    });
  }
  return out;
}
