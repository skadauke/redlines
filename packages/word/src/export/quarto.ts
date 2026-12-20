// A Quarto document as the Markdown that the Word export reads (#1215). Word has no callout, no
// cross-reference and no heading attribute, and the export read them as the text they are written
// as. This writes what each one is in Word's own terms, before the file is parsed:
//
// - a callout (`::: {.callout-note}` … `:::`) is a box with a rule of its color at the left and its
//   title in bold, and columns (`::: {.columns}`) a table with no borders, a cell to a column
//   (boxes.ts); the fences of any other div are dropped and its paragraphs stay apart;
// - the attributes of a heading, a picture or a caption (`{#sec-intro}`) are dropped, and the
//   caption of a table (`: Who owns what {#tbl-owners}`) is a paragraph, "Table 1: Who owns what";
// - a reference (`@fig-sketch`) is its label, as Quarto prints it ("Figure 1"), numbered in the
//   order the targets are written;
// - a formula is a Word equation (math.ts), and a display formula (`$$ E = mc^2 $$ {#eq-mass}`)
//   has its number at the right; with no `Formulas` to hold them, a formula is its TeX as code;
// - `x^2^` and `H~2~O` are a superscript and a subscript.
//
// Code (a fence, a code span), the front matter and the ledger are never touched. A document with
// none of Quarto's syntax is returned as it is. The text that comes out is no longer the file's, so
// the export leaves the carriers of a round trip out of it and says so.

import {
  bibliographyRefs,
  bracketPieces,
  isEscaped,
  isLocator,
  listOptions,
  makeContext,
  narrativePieces,
  parseBibliography,
  parseBracket,
  referenceList,
  styleOfCsl,
  substituteOfCsl,
} from '@redlines/citations';
import type { Bibliography, Piece, StyleName, Substitute } from '@redlines/citations';
import { CROSS_REFERENCE, type MarkdownDialect } from '@redlines/format';
import { type Formulas, INLINE_MATH } from './math.ts';
import { Boxes, type CalloutType } from './boxes.ts';

/** The bibliography of a document and the style its citations are printed in. */
interface Citations {
  bib: Bibliography;
  style: StyleName;
  /** The style's substitute for a repeated author in the list of works cited. */
  substitute?: Substitute;
}

const XREF = /^(?:fig|tbl|sec|eq|lst|thm|lem|cor|prp|cnj|def|exm|exr|nte|tip|wrn|cau|imp)-/;
/**
 * A citation in brackets, or one that is part of the sentence (`@smith2020`) with the brackets
 * after it, which are its locator when they hold one (`@smith2020 [p. 4]`), as the editor reads
 * them (quarto-cites.ts).
 */
const CITATION =
  /\[(?=[^\][\n]*-?@)[^\][\n]*\]|(?<![\w@\]])@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])(?:[ \t]*\[(?!\^)([^\][\n@]*)\](?![[({]))?/g;

const LEDGER = /\n<!-- redlines\n[\s\S]*$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})/;
const OPEN_DIV = /^(:{3,})\s*(\{[^}]*\}|[\w-]+)\s*$/;
const CLOSE_DIV = /^:{3,}\s*$/;
const ATTRIBUTES = /\s*\{[#.][^{}]*\}\s*$/;
const ID = /\{[^{}]*#((?:sec|fig|tbl|eq|lst)-[\w:.-]*\w)[^{}]*\}/;
/**
 * `text` as a Markdown code span: its fence is one backtick longer than any run in it, and a text
 * that starts or ends with a backtick is padded with a space, which a reader takes off again.
 */
export function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** A display formula on one line, and the attributes after it (`{#eq-mass}`). */
const DISPLAY_IN_LINE = /(?<!\\)\$\$((?:\\.|[^$\\]|\$(?!\$))+?)\$\$(?:[ \t]*(\{[^{}]*\}))?/g;
const CALLOUT = /\.callout-(note|tip|warning|important|caution)\b/;
/** A cross-reference: the one rule of the editor, this export and Quick Look. */
const REFERENCE = CROSS_REFERENCE;

const NAMES: Record<string, string> = {
  sec: 'Section',
  fig: 'Figure',
  tbl: 'Table',
  eq: 'Equation',
  lst: 'Listing',
};

/**
 * Whether a text has Quarto's own syntax: a callout, a cross-reference target or a code chunk, and,
 * in a file of the pandoc dialect (`.qmd`, `.Rmd`), a cross-reference: a part of a document opened
 * by itself has references to the targets of the file that includes it, and nothing else of
 * Quarto's (#1709). Only the text itself counts (#1537): what a fence or a code span shows, an HTML
 * comment (and so the text a change deleted), the front matter and the ledger are no part of it.
 */
export function isQuarto(text: string, dialect?: MarkdownDialect): boolean {
  const ledger = LEDGER.exec(text)?.[0] ?? '';
  const lines = (ledger ? text.slice(0, text.length - ledger.length) : text).split('\n');
  const { code, opens } = codeLines(lines);
  const first = frontMatterEnd(lines);
  // A code chunk is the one piece of Quarto's syntax that is code: the line that opens it.
  if (opens.some((i) => i >= first && /^ {0,3}(?:`{3,}|~{3,})\{[a-z]+/.test(lines[i]!))) {
    return true;
  }
  const prose = lines
    .map((line, i) => (i < first || code[i] ? '' : outsideSpans(line, (plain) => plain, '')))
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '');
  return (
    // A callout, or columns, in a quote or an item, and after a change's markers (#1458), which
    // are comments and gone from the prose.
    /^[ \t>]*:{3,}\s*\{[^}]*\.(?:callout-|columns?\b)/m.test(prose) ||
    /\{[^{}]*#(?:sec|fig|tbl|eq|lst)-[\w:.-]+[^{}]*\}/.test(prose) ||
    /^[ \t]*\{\{<\s*include\s/m.test(prose) ||
    (dialect === 'pandoc' && new RegExp(REFERENCE).test(prose)) ||
    // Citations that a bibliography prints.
    (/\[[^\]\n]*@\w/.test(prose) && bibliographyRefs(text) !== undefined)
  );
}

/** The index of a text's first line after its front matter: 0 when it has none. */
function frontMatterEnd(lines: string[]): number {
  if (lines[0] !== '---') return 0;
  const end = lines.indexOf('---', 1);
  return end > 0 ? end + 1 : 0;
}

/** A text's lines that are code (inside a fence, the fences too), and the lines that open one. */
function codeLines(lines: string[]): { code: boolean[]; opens: number[] } {
  const code: boolean[] = [];
  const opens: number[] = [];
  let fence: { char: string; length: number } | null = null;
  lines.forEach((line, i) => {
    const found = FENCE.exec(line);
    if (fence) {
      code.push(true);
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
    } else if (found) {
      code.push(true);
      opens.push(i);
      fence = { char: found[2]![0]!, length: found[2]!.length };
    } else code.push(false);
  });
  return { code, opens };
}

/** `text` with `change` applied to the stretches outside code spans; the spans are kept, or each
 * is `span` when it is given. */
function outsideSpans(text: string, change: (plain: string) => string, span?: string): string {
  return text
    .split(/(`+[^`]*`+)/)
    .map((part, i) => (i % 2 === 1 ? (span ?? part) : change(part)))
    .join('');
}

/** Text as Markdown reads it back: its syntax escaped. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>~|#$@^]/g, (c) => `\\${c}`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A line that may be a div's fence: in a quote or an item, between the markers of a change. */
interface FenceLine {
  /** The quote marks and the indentation before it. */
  lead: string;
  /** The lead as a blank line of the same quote or item. */
  blank: string;
  /** The markers of the format before and after it, and what stands between them. */
  opens: string;
  core: string;
  trail: string;
}

const BARE: FenceLine = { lead: '', blank: '', opens: '', core: '', trail: '' };

function fenceLine(line: string): FenceLine {
  const found = /^((?:[ \t]*>)*[ \t]*)((?:<!--[^>]*?-->)*)(.*?)((?:<!--[^>]*?-->)*)[ \t]*\r?$/.exec(
    line,
  );
  if (!found) return { ...BARE, core: line };
  const lead = found[1]!;
  return {
    lead,
    blank: lead.includes('>') ? lead.replace(/[ \t]+$/, '') : '',
    opens: found[2]!,
    core: found[3]!,
    trail: found[4]!,
  };
}

/** A heading's text, to put a callout's title from. */
const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;

/**
 * Whether the `@` at `at` of a text is in an address or an autolink (`https://x.com/@ada`), where it
 * cites nothing, as the editor reads it (quarto-cites.ts).
 */
function inAddress(text: string, at: number): boolean {
  const word =
    text
      .slice(Math.max(0, at - 120), at)
      .split(/\s/)
      .at(-1) ?? '';
  return /[/<]$/.test(word) || /:\/\/|\]\(/.test(word);
}

/**
 * The text of a Quarto document as the Markdown the Word export reads. The keys its citations name
 * that the bibliography lacks are added to `missing`.
 */
export function quartoToMarkdown(
  text: string,
  citations?: Citations,
  boxes: Boxes = new Boxes(text),
  formulas?: Formulas,
  missing?: Set<string>,
): string {
  const ledger = LEDGER.exec(text)?.[0] ?? '';
  const body = ledger ? text.slice(0, text.length - ledger.length) : text;
  const lines = body.split('\n');
  const { code } = codeLines(lines);
  // The front matter is YAML, whatever is in it.
  const first = frontMatterEnd(lines);

  // The targets, in the order they are written, and each one's number among those of its kind.
  const numbers = new Map<string, string>();
  const counts: Record<string, number> = {};
  const define = (id: string) => {
    if (numbers.has(id)) return;
    const kind = id.slice(0, id.indexOf('-'));
    counts[kind] = (counts[kind] ?? 0) + 1;
    numbers.set(id, `${NAMES[kind]} ${counts[kind]}`);
  };
  lines.forEach((line, i) => {
    if (i < first) return;
    const chunk = code[i] ? /^#\|\s*label:\s*((?:fig|tbl|lst)-[\w:.-]*\w)/.exec(line) : null;
    if (chunk) define(chunk[1]!);
    else if (!code[i]) {
      const id = ID.exec(line)?.[1];
      if (id) define(id);
    }
  });

  /**
   * The keys a match of `CITATION` cites: an escaped `\\@key` is text; an escaped `\\[` is a literal
   * bracket, after which each `@key` is read by itself, as pandoc reads it.
   */
  const citedBy = (text: string, found: RegExpMatchArray): string[] => {
    const at = found.index ?? 0;
    if (found[1]) return isEscaped(text, at) || inAddress(text, at) ? [] : [found[1]];
    if (isEscaped(text, at)) {
      return [...found[0].slice(1).matchAll(CITATION)].flatMap((inner) =>
        inner[1] ? [inner[1]] : [],
      );
    }
    return parseBracket(found[0])?.map((item) => item.key) ?? [];
  };

  // The works cited, in order, so that years can be told apart and works numbered.
  const cited: string[] = [];
  if (citations) {
    lines.forEach((line, i) => {
      if (i < first || code[i]) return;
      outsideSpans(line, (plain) => {
        for (const found of plain.matchAll(CITATION)) {
          const keys = citedBy(plain, found);
          if (!keys.some((key) => XREF.test(key))) cited.push(...keys);
        }
        return plain;
      });
    });
  }
  const context = citations
    ? makeContext(citations.bib, citations.style, cited, citations.substitute)
    : undefined;
  /** Printed pieces as Markdown: a key the bibliography lacks in bold, as the editor draws it. */
  const written = (pieces: Piece[]) =>
    pieces
      .map((piece) => {
        if (!piece.missing) return piece.text;
        missing?.add(piece.text.replace(/\?$/, ''));
        return `**${escapeMarkdown(piece.text)}**`;
      })
      .join('');
  const cite = (plain: string) =>
    context
      ? plain.replace(
          CITATION,
          (found: string, key: string | undefined, bracket: string | undefined, at: number) => {
            // `\@key` is text, left as written for the converter to read. `\[` is a literal
            // bracket: it stays, and a citation after it is written.
            if (isEscaped(plain, at)) {
              return key === undefined ? found[0] + cite(found.slice(1)) : found;
            }
            if (key !== undefined) {
              if (XREF.test(key) || inAddress(plain, at)) return found;
              const where = bracket?.trim() ?? '';
              if (isLocator(where)) return written(narrativePieces(key, context, where));
              // Brackets that are no locator stay text.
              return written(narrativePieces(key, context)) + found.slice(key.length + 1);
            }
            // A bracket that a `(`, `{` or `[` follows is a link or a span.
            if (/^[({[]/.test(plain.slice(at + found.length, at + found.length + 1))) return found;
            const items = parseBracket(found);
            if (!items || items.some((item) => XREF.test(item.key))) return found;
            return written(bracketPieces(items, context));
          },
        )
      : plain;
  // A reference whose target isn't in the file is printed as Quarto prints it, and as the editor
  // draws it: in bold, with a question mark before the label (#1709).
  const label = (id: string) => numbers.get(id) ?? `**${escapeMarkdown(`?@${id}`)}**`;
  /** The prose of a line: references, superscripts and subscripts, outside code spans. */
  const prose = (line: string) =>
    outsideSpans(line, (plain) =>
      cite(
        plain
          // A display in a quote or an item, with the number of its label.
          .replace(DISPLAY_IN_LINE, (all, tex: string, attributes: string | undefined) => {
            const id = ID.exec(attributes ?? '')?.[1];
            const number = id ? numbers.get(id)?.replace(/^\D+/, '') : undefined;
            const token = formulas?.token({ tex: tex.trim(), display: true, number });
            return token ?? `${codeSpan(tex.trim())}${number ? `    (${number})` : ''}`;
          })
          .replace(
            INLINE_MATH,
            (_all, tex: string) => formulas?.token({ tex, display: false }) ?? codeSpan(tex),
          ),
      )
        // An escaped `\@sec-x` is the text, left for the converter to read.
        .replace(REFERENCE, (all: string, id: string, at: number, whole: string) =>
          isEscaped(whole, at) ? all : label(id),
        )
        .replace(/(?<![\\^])\^([^\s^]+)\^/g, '<sup>$1</sup>')
        .replace(/(?<![\\~])~([^\s~]+)~(?!~)/g, '<sub>$1</sub>'),
    );

  const out: string[] = [];
  // The open divs: a callout, a row of columns and a column are boxes in Word (boxes.ts), and the
  // fences of any other are dropped.
  const divs: ({ kind: 'callout' | 'columns' | 'column' | 'refs'; at: FenceLine } | null)[] = [];
  // The list of works cited (#1363), as the editor draws it: where `::: {#refs}` stands, or else at
  // the end under its heading. None without a bibliography read, or with `suppress-bibliography`.
  const list = listOptions(text);
  const works = context && !list.suppress ? referenceList(context, cited, list.nocite) : [];
  let listed = false;
  const putList = (title: string | undefined) => {
    listed = true;
    if (works.length === 0) return;
    put('');
    if (title) {
      put(`# ${escapeMarkdown(title)}`);
      put('');
    }
    for (const work of works) {
      const runs = work.runs
        .map((run) => (run.italic ? `*${escapeMarkdown(run.text)}*` : escapeMarkdown(run.text)))
        .join('');
      put(`${work.label ? `\\[${work.label}\\] ` : ''}${runs}`.replace(/^(\d+)\./, '$1\\.'));
      put('');
    }
  };
  const put = (line: string) => {
    out.push(line);
  };
  /**
   * A paragraph of its own, that boxes.ts makes a box of, in the quote or the item its fence stood
   * in, with the markers of a change that stood around the fence (#1458).
   */
  const mark = (marker: string, at: FenceLine = BARE) => {
    put(at.blank);
    put(`${at.lead}${at.opens}${marker}${at.trail}`);
    put(at.blank);
  };
  /** A fence that is dropped: nothing but the markers of a change around it, if any. */
  const drop = (at: FenceLine) =>
    put(at.opens || at.trail ? `${at.lead}${at.opens}${at.trail}` : at.blank);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (i < first || code[i]) {
      put(line);
      continue;
    }
    const at = fenceLine(line);
    const open = OPEN_DIV.exec(at.core);
    if (open) {
      const attributes = open[2]!;
      const callout = CALLOUT.exec(attributes);
      const columns = /^\{[^}]*\.columns\b/.test(attributes);
      const column = !columns && /^\{[^}]*\.column\b/.test(attributes);
      const kind = callout
        ? 'callout'
        : columns
          ? 'columns'
          : column
            ? 'column'
            : /^\{\s*#refs\b/.test(attributes)
              ? 'refs'
              : null;
      divs.push(kind ? { kind, at } : null);
      if (columns) mark(boxes.columnsOpen(), at);
      else if (column) {
        const width = /\bwidth="?(\d+(?:\.\d+)?)%"?/.exec(attributes)?.[1];
        mark(boxes.columnOpen(width === undefined ? null : Number(width)), at);
      } else if (!callout) drop(at);
      if (callout) {
        const type = callout[1]! as CalloutType;
        mark(boxes.calloutOpen(type), at);
        const empty = (n: number) => fenceLine(lines[n] ?? '').core.trim() === '';
        let title = /\btitle="([^"]*)"/.exec(attributes)?.[1] ?? null;
        if (title === null) {
          // A title is the first heading of the callout.
          let next = i + 1;
          while (next < lines.length && empty(next)) next++;
          const heading = HEADING.exec(fenceLine(lines[next] ?? '').core);
          if (heading && !code[next]) {
            title = heading[1]!;
            i = next;
          }
        }
        put(`${at.lead}**${prose(title ?? type[0]!.toUpperCase() + type.slice(1))}**`);
        put(at.blank);
        while (i + 1 < lines.length && empty(i + 1)) i++;
      }
      continue;
    }
    if (CLOSE_DIV.test(at.core) && divs.length > 0) {
      const div = divs.pop();
      if (div?.kind === 'refs') putList(list.title);
      else if (div) mark(boxes.close(div.kind), at);
      else drop(at);
      continue;
    }
    // A display formula, on a line or across lines: its TeX as a paragraph, numbered.
    const single = /^\s*\$\$(.+?)\$\$\s*(\{[^{}]*\})?\s*$/.exec(line);
    const opening = /^\s*\$\$\s*$/.test(line);
    if (single || opening) {
      let tex = single?.[1] ?? '';
      let attributes = single?.[2] ?? '';
      if (!single) {
        let end = i + 1;
        const parts: string[] = [];
        while (end < lines.length && !/^\s*\$\$\s*(\{[^{}]*\})?\s*$/.test(lines[end]!)) {
          parts.push(lines[end]!.trim());
          end++;
        }
        if (end < lines.length) {
          tex = parts.join(' ');
          attributes = /\{[^{}]*\}/.exec(lines[end]!)?.[0] ?? '';
          i = end;
        } else {
          put(prose(line));
          continue;
        }
      }
      const id = ID.exec(attributes)?.[1];
      const number = id ? numbers.get(id)?.replace(/^\D+/, '') : undefined;
      const token = formulas?.token({ tex: tex.trim(), display: true, number });
      // Else the TeX is code, so that Markdown reads none of it (`\,` an escape, `_` emphasis).
      put(token ?? `${codeSpan(tex.trim())}${number ? `    (${number})` : ''}`);
      continue;
    }
    // A table's caption, after its rows.
    const caption = /^:\s+(.*?)\s*(\{[^{}]*\})?\s*$/.exec(line);
    if (caption && /^\s*\|/.test(previousLine(lines, i))) {
      const id = ID.exec(caption[2] ?? '')?.[1];
      put(`${id ? `${label(id)}: ` : ''}${prose(caption[1]!)}`);
      continue;
    }
    // The attributes of a heading, and of a picture or a link, which are no text.
    const stripped = /^#{1,6}\s/.test(line)
      ? line.replace(ATTRIBUTES, '')
      : line.replace(/(\]\([^)]*\))\{[^{}]*\}/g, '$1');
    put(prose(stripped));
  }
  if (!listed && works.length > 0) {
    // At the end, under its heading, unless the last heading already says it.
    const title = list.title ?? 'References';
    const last = [...out].reverse().find((line) => /^#{1,6}\s/.test(line)) ?? '';
    const said = new RegExp(`^#{1,6}\\s+(?:${escapeRegExp(title)}|References)\\s*$`, 'i');
    putList(said.test(last.trim()) ? undefined : title);
  }
  return out.join('\n') + ledger;
}

function previousLine(lines: string[], from: number): string {
  for (let i = from - 1; i >= 0; i--) if (lines[i]!.trim() !== '') return lines[i]!;
  return '';
}

/**
 * The bibliography and the style a document's front matter names, read through the reader of the
 * files it names, or else through the same reader as its pictures (the files beside the document).
 * The paths that couldn't be read are `unread`.
 */
export async function readBibliography(
  text: string,
  options: {
    files?: (path: string) => string | undefined | Promise<string | undefined>;
    images?: (path: string) => Uint8Array | undefined | Promise<Uint8Array | undefined>;
  },
): Promise<{ citations?: Citations; unread: string[] }> {
  const refs = bibliographyRefs(text);
  if (!refs) return { unread: [] };
  const unread: string[] = [];
  const read = async (path: string): Promise<string | undefined> => {
    try {
      const file = await options.files?.(path);
      if (file !== undefined) return file;
      const bytes = await options.images?.(path);
      if (bytes) return new TextDecoder().decode(bytes);
    } catch {
      // Told below.
    }
    unread.push(path);
    return undefined;
  };
  const bib: Bibliography = new Map();
  for (const path of refs.files) {
    const file = await read(path);
    if (file) for (const [key, entry] of parseBibliography(path, file)) bib.set(key, entry);
  }
  const csl = refs.csl ? await read(refs.csl) : undefined;
  if (bib.size === 0) return { unread };
  return {
    citations: {
      bib,
      style: (csl ? styleOfCsl(csl) : undefined) ?? 'chicago-author-date',
      ...(csl && substituteOfCsl(csl) ? { substitute: substituteOfCsl(csl) } : {}),
    },
    unread,
  };
}
