// A citation as the text prints it. Pandoc's default is the Chicago author-date style: `(Knuth 1984)`,
// `Knuth (1984)` for a citation that is part of the sentence, `(Lamport 1994, 4)` with a page and
// `(Knuth 1984; Lamport 1994)` for several. Two more styles are read from a CSL file's name and
// title: APA's author-date (`(Knuth, 1984)`) and numbers (`[1]`). Any other style is drawn as the
// default, which a caller can say (`styleOfCsl` answers `undefined` for it).

import type { Bibliography, Entry } from './bibliography.ts';

export type StyleName = 'chicago-author-date' | 'apa' | 'numeric';

/** What a CSL file says it is: its title and id, which name the styles that are known. */
export function styleOfCsl(csl: string): StyleName | undefined {
  const head = [
    /<id>([^<]*)<\/id>/.exec(csl)?.[1],
    /<title>([^<]*)<\/title>/.exec(csl)?.[1],
    /<title-short>([^<]*)<\/title-short>/.exec(csl)?.[1],
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/chicago[^ ]*author-date|chicago.*author-date/.test(head)) return 'chicago-author-date';
  if (/\bapa\b|american-psychological/.test(head)) return 'apa';
  if (/ieee|vancouver|nature|numeric|\bamerican-medical/.test(head)) return 'numeric';
  if (/citation-format="numeric"/.test(csl)) return 'numeric';
  return undefined;
}

/** A style's `subsequent-author-substitute`: what takes the place of an author the entry before repeats. */
export interface Substitute {
  text: string;
  /** CSL's `subsequent-author-substitute-rule`; `complete-all` where the style names none. */
  rule: 'complete-all' | 'complete-each' | 'partial-each' | 'partial-first';
}

/**
 * What a CSL file's `<bibliography>` puts in place of a repeated author, or `undefined` where it sets
 * nothing (the author is printed again, as Pandoc's default style does).
 */
export function substituteOfCsl(csl: string): Substitute | undefined {
  // A comment may mention the tag, and a `>` may stand inside an attribute's value.
  const tag = /<bibliography\b(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(
    csl.replace(/<!--[\s\S]*?-->/g, ''),
  )?.[0];
  if (!tag) return undefined;
  const text = /\bsubsequent-author-substitute\s*=\s*(["'])(.*?)\1/s.exec(tag)?.[2];
  if (text === undefined || text === '') return undefined;
  const rule = /\bsubsequent-author-substitute-rule\s*=\s*(["'])(.*?)\1/s.exec(tag)?.[2];
  const unescaped = text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  return {
    text: unescaped,
    rule:
      rule === 'complete-each' || rule === 'partial-each' || rule === 'partial-first'
        ? rule
        : 'complete-all',
  };
}

/** One cited work of a citation: `see @knuth1984, p. 4`, or `-@knuth1984`. */
export interface Item {
  key: string;
  prefix: string;
  /** What follows the key, after its comma: `p. 4`. */
  suffix: string;
  /** `-@key`: the author is left out. */
  suppress: boolean;
}

const KEY = /(-)?@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])/g;

/** Whether the character at `at` is escaped, as pandoc reads it: an odd number of backslashes before it. */
export function isEscaped(text: string, at: number): boolean {
  let n = 0;
  while (at - 1 - n >= 0 && text[at - 1 - n] === '\\') n++;
  return n % 2 === 1;
}

/** A text with each escaped `@` as the `@` it stands for: `see \@a` is "see @a". */
export const unescapeAt = (text: string): string =>
  text.replace(/(\\+)@/g, (all, run: string) =>
    run.length % 2 === 1 ? `${run.slice(0, -1)}@` : all,
  );

/** The items of a citation in brackets, `[see @a, p. 4; @b]`, or undefined where it names none. */
export function parseBracket(bracket: string): Item[] | undefined {
  const items: Item[] = [];
  for (const part of bracket.slice(1, -1).split(';')) {
    // An escaped `@` (`\@a`) is text, part of the prefix, and no key.
    const found = [...part.matchAll(KEY)].find((each) => !isEscaped(part, each.index));
    if (!found) continue;
    items.push({
      key: found[2] ?? '',
      prefix: unescapeAt(part.slice(0, found.index).trim()),
      suffix: part
        .slice(found.index + found[0].length)
        .trim()
        .replace(/^,\s*/, ''),
      suppress: found[1] === '-',
    });
  }
  return items.length > 0 ? items : undefined;
}

/** What a document's citations are formatted with. */
export interface Context {
  bib: Bibliography;
  style: StyleName;
  /** The letter after a year that tells two works of one author and year apart. */
  suffixes: Map<string, string>;
  /** The number of each work in the order it is first cited, for numbers. */
  numbers: Map<string, number>;
  /** The style's substitute for a repeated author in the list of works cited; none prints it again. */
  substitute?: Substitute;
}

function authorsOf(entry: Entry, style: StyleName): string {
  const names = (entry.authors.length > 0 ? entry.authors : entry.editors).map((n) => n.family);
  if (names.length === 0) return entry.title ?? entry.key;
  if (style === 'apa') {
    if (names.length === 1) return names[0] ?? '';
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names[0]} et al.`;
  }
  if (names.length === 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]}, and ${names[2]}`;
  return `${names[0]} et al.`;
}

/** The context for citing `cited` (every key of the document, in order) from `bib`. */
export function makeContext(
  bib: Bibliography,
  style: StyleName,
  cited: string[],
  substitute?: Substitute,
): Context {
  const numbers = new Map<string, number>();
  const groups = new Map<string, Entry[]>();
  for (const key of cited) {
    const entry = bib.get(key);
    if (!entry || numbers.has(key)) continue;
    numbers.set(key, numbers.size + 1);
    const same = `${authorsOf(entry, style)}|${entry.year ?? ''}`;
    groups.set(same, [...(groups.get(same) ?? []), entry]);
  }
  const suffixes = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    [...group]
      .sort((a, b) => (a.title ?? '').toLowerCase().localeCompare((b.title ?? '').toLowerCase()))
      .forEach((entry, i) => suffixes.set(entry.key, String.fromCharCode(97 + (i % 26))));
  }
  return { bib, style, suffixes, numbers, ...(substitute ? { substitute } : {}) };
}

const year = (entry: Entry, ctx: Context) =>
  `${entry.year ?? 'n.d.'}${ctx.suffixes.get(entry.key) ?? ''}`;

/** A locator as the style prints it: Chicago leaves the label of a page out, APA keeps it. */
function locator(suffix: string, style: StyleName): string {
  const text = suffix.trim();
  if (!text) return '';
  const page = /^(pp?|pages?)\.?\s*(.+)$/i.exec(text);
  if (!page) return text;
  const value = (page[2] ?? '').replace(/(\d)\s*-+\s*(\d)/g, '$1–$2');
  if (style === 'apa') return `${/–|,/.test(value) ? 'pp.' : 'p.'} ${value}`;
  return value;
}

/** A piece of a printed citation; a key the bibliography lacks is `missing`, which Quarto prints in
 * bold with a question mark, "**knuth1984?**". */
export interface Piece {
  text: string;
  missing?: boolean;
}

/** The pieces of a printed piece list joined into as few as they can be. */
function joinPieces(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    if (piece.text === '') continue;
    const last = out.at(-1);
    if (last && !last.missing && !piece.missing) last.text += piece.text;
    else out.push({ ...piece });
  }
  return out;
}

/**
 * A citation in brackets as Quarto prints it, `(Knuth 1984)`, in pieces: a key the bibliography
 * lacks is a piece of its own, `missing`, printed as the key and a question mark.
 */
export function bracketPieces(items: Item[], ctx: Context): Piece[] {
  const entries = items.map((item) => ctx.bib.get(item.key));
  const missing = (key: string): Piece => ({ text: `${key}?`, missing: true });
  if (ctx.style === 'numeric') {
    const known = items.filter((_, i) => entries[i] !== undefined);
    const numbers = known.map((item) => ctx.numbers.get(item.key) ?? 0).sort((a, b) => a - b);
    const pieces: Piece[] = [{ text: '[' }];
    if (numbers.length > 0) pieces.push({ text: numbers.join(', ') });
    items.forEach((item, i) => {
      if (entries[i] !== undefined) return;
      if (pieces.length > 1) pieces.push({ text: ', ' });
      pieces.push(missing(item.key));
    });
    pieces.push({ text: ']' });
    return joinPieces(pieces);
  }
  const comma = ctx.style === 'apa' ? ', ' : ' ';
  const parts: Piece[][] = [];
  items.forEach((item, i) => {
    const entry = entries[i];
    const prefix = item.prefix ? `${item.prefix} ` : '';
    const where = locator(item.suffix, ctx.style);
    const tail = where ? `, ${where}` : '';
    if (!entry) {
      parts.push([{ text: prefix }, missing(item.key), { text: tail }]);
      return;
    }
    const author = authorsOf(entry, ctx.style);
    const last = items[i - 1];
    const lastEntry = entries[i - 1];
    const lastPart = parts.at(-1);
    // The same author again, with nothing before it: the year only (`Knuth 1984, 1986`).
    if (
      last &&
      lastEntry &&
      lastPart &&
      !item.suppress &&
      !item.prefix &&
      !last.suppress &&
      authorsOf(lastEntry, ctx.style) === author
    ) {
      const same = lastEntry.year === entry.year;
      lastPart.push({
        text: `, ${same ? (ctx.suffixes.get(entry.key) ?? year(entry, ctx)) : year(entry, ctx)}${tail}`,
      });
      return;
    }
    parts.push([
      {
        text: item.suppress
          ? `${prefix}${year(entry, ctx)}${tail}`
          : `${prefix}${author}${comma}${year(entry, ctx)}${tail}`,
      },
    ]);
  });
  const pieces: Piece[] = [{ text: '(' }];
  parts.forEach((part, i) => {
    if (i > 0) pieces.push({ text: '; ' });
    pieces.push(...part);
  });
  pieces.push({ text: ')' });
  return joinPieces(pieces);
}

/**
 * A citation in brackets as printed, `(Knuth 1984)`; undefined where a key is not in the
 * bibliography, which the caller shows as the key.
 */
export function formatBracket(items: Item[], ctx: Context): string | undefined {
  const pieces = bracketPieces(items, ctx);
  return pieces.some((piece) => piece.missing)
    ? undefined
    : pieces.map((piece) => piece.text).join('');
}

/**
 * A citation that is part of the sentence, `Knuth (1984)`, or `Knuth (1984, 97)` with the locator
 * in brackets after it (`@knuth1984 [p. 97]`, whose `suffix` is `p. 97`); undefined where the key
 * isn't known. Numbers leave the locator out, as they do in brackets.
 */
export function formatNarrative(key: string, ctx: Context, suffix = ''): string | undefined {
  const entry = ctx.bib.get(key);
  if (!entry) return undefined;
  if (ctx.style === 'numeric') return `[${ctx.numbers.get(key) ?? 0}]`;
  const where = locator(suffix, ctx.style);
  return `${authorsOf(entry, ctx.style)} (${year(entry, ctx)}${where ? `, ${where}` : ''})`;
}

/**
 * A citation that is part of the sentence in pieces, as `bracketPieces` gives a bracket's: a key
 * the bibliography lacks is printed as the key and a question mark, `missing`, with its locator
 * after it in parentheses, "**knuth1984?** (97)".
 */
export function narrativePieces(key: string, ctx: Context, suffix = ''): Piece[] {
  const text = formatNarrative(key, ctx, suffix);
  if (text !== undefined) return [{ text }];
  const where = ctx.style === 'numeric' ? '' : locator(suffix, ctx.style);
  return [{ text: `${key}?`, missing: true }, ...(where ? [{ text: ` (${where})` }] : [])];
}

/** A locator: a number, or one of CSL's locator terms, written out or short, and a number. */
const LOCATOR =
  /^(?:\d|(?:pp?|pages?|ch(?:ap(?:ter)?)?s?|sec(?:tion)?s?|§§?|vol(?:ume)?s?|nos?|numbers?|figs?|figures?|para(?:graph)?s?|¶¶?|ll?|lines?|nn?|notes?|pts?|parts?|cols?|columns?|vv?|verses?|bks?|books?|fols?|folios?|op|opus)(?:\.\s*|\s+|(?=\d))(?:\d|[ivxlcdm]+\b))/i;

/**
 * Whether the text in the brackets right after a citation that is part of the sentence is its
 * locator, which pandoc reads as the citation's own (`@knuth1984 [p. 33]`, `@knuth1984 [chap. 2,
 * and elsewhere]`): a number, or a locator's label and a number. Any other bracket there is text.
 * The editor reads the same (`LOCATOR` in quarto-cites.ts).
 */
export function isLocator(text: string): boolean {
  return LOCATOR.test(text.trim());
}
