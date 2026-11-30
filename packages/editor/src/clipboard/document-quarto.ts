// A Quarto file's page (#1484): a print draws the file as the editor does, and not as the Markdown it
// would be without its Quarto layer. The editor draws that layer as decorations of the lines it is
// written on (preview/quarto-*.ts); the page is HTML, so this reads the same lines the same way
// (the divs, the callouts, the citations, the cross-references, the includes) and, as the formulas
// of a page are (document-math.ts), takes each out of the text as a word that nothing reads as
// markup, before the Markdown renderer sees it, and puts what it stands for back in the page's HTML:
//
// - a callout is a box with its title, drawn as an alert is, and a folded one prints open;
// - `.columns` of `.column`s are side by side at their widths (stacked where the page is narrow),
//   and any other div is its content, its fences and its chip not shown;
// - an include line is the included file's text, as Quarto reads it, "copied and pasted";
// - a citation prints from the bibliography the window read, "(Knuth 1984)", a key it lacks as
//   Quarto does ("nobody2001?"), and with no bibliography as the keys, as the chip says them;
// - a cross-reference is its target's name ("Figure 1"), and stays as written where it has none;
// - the list of works cited stands where an empty `{#refs}` div is, or after the last block.
//
// A heading's attributes, an image's, a table's caption and `~sub~`, `^sup^` are the renderer's
// (copy-html.ts, `DocumentParts.pandoc`). Only a page of the editor's (`editorDocumentHtml`) uses
// this, and only for a pandoc file: in a Markdown file the same characters are text.

import { Text } from '@codemirror/state';
import type { Piece, Reference } from '@redlines/citations';
import { frontMatterEnd } from '@redlines/format';
import { calloutName } from '../preview/callout.ts';
import { calloutsOf, type Div, divsOf, type QuartoCallout } from '../preview/divs.ts';
import { expandedText, type IncludeTexts } from '../preview/include-texts.ts';
import { type Citation, citationsOf, type Loaded } from '../preview/quarto-cites.ts';
import { referencesOf, targetsOf } from '../preview/quarto-refs.ts';

/** What a Quarto file's page is given of the window that has read it. */
export interface QuartoParts {
  /** The included files as the window last read them. */
  includes?: IncludeTexts | undefined;
  /** The bibliography the window read, which prints the citations and the list of works cited. */
  bibliography?: Loaded | null | undefined;
}

/** A Quarto file's text made ready for the Markdown renderer, and how to finish its page. */
interface QuartoPage {
  /** The text to draw: its includes in it, no front matter, and the Quarto layer as words. */
  text: string;
  /** Puts what the words stand for in the HTML that the text was drawn as. */
  put: (html: string) => string;
  /** The targets of the file's references by label, which a table's caption names its number by. */
  targets: ReadonlyMap<string, { text: string }>;
}

/** What `documentHtml` is given to draw a Quarto file: its text as it reads in `view`. */
export type PageQuarto = (text: string, view: 'clean' | 'original') => QuartoPage;

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The letters of a number, its digits as a to j, which no Markdown reads. */
const letters = (n: number) =>
  String(n).replace(/\d/g, (digit) => String.fromCharCode(97 + +digit));
const number = (written: string) =>
  Number(written.replace(/[a-j]/g, (c) => `${c.charCodeAt(0) - 97}`));

/** The columns of white space a line starts with, a tab being four. */
const indentOf = (text: string) => /^[ \t]*/.exec(text)![0].replace(/\t/g, '    ').length;

/** A change to the text: `from`–`to` is replaced by `insert`. */
interface Edit {
  from: number;
  to: number;
  insert: string;
}

/** What a div is drawn as: the HTML where it opens, and where it closes. */
interface Drawn {
  open: string;
  close: string;
}

/** A column's width as a share of the whole, from `width="40%"`; null where none is given. */
function widthOf(div: Div): number | null {
  const width = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(div.attributes['width'] ?? '');
  const value = width?.[1] ? Number(width[1]) : NaN;
  return value > 0 ? value : null;
}

/** The title of a callout, from its attribute, its first heading, or else its type's name. */
const titleOf = (callout: QuartoCallout) =>
  callout.title === '' ? calloutName(callout.type) : callout.title;

/** The text of the last heading before line `before`, without its attributes, or ''. */
function lastHeading(doc: Text, before: number): string {
  for (let n = before; n >= 1; n--) {
    const found = /^#{1,6}[ \t]+(.*?)[ \t]*(?:\{[^}\n]*\})?[ \t]*$/.exec(doc.line(n).text);
    if (found) return found[1] ?? '';
  }
  return '';
}

/** A work cited, as the list prints it: an entry a paragraph, with its number where it has one. */
function entryHtml(reference: Reference): string {
  const body = reference.runs
    .map((run) => (run.italic ? `<i>${escape(run.text)}</i>` : escape(run.text)))
    .join('');
  if (!reference.label) return `<p class="rl-ref">${body}</p>`;
  const label = `<span class="rl-ref-label">[${escape(reference.label)}]</span>`;
  return `<p class="rl-ref rl-ref-numbered">${label}<span class="rl-ref-body">${body}</span></p>`;
}

/** The pieces of a citation as HTML: a key the bibliography lacks in bold, as Quarto prints it. */
const piecesHtml = (pieces: readonly Piece[]) =>
  pieces
    .map((piece) => (piece.missing ? `<strong>${escape(piece.text)}</strong>` : escape(piece.text)))
    .join('');

/**
 * What a Quarto file's page is drawn from: the text of the file as it reads in the view drawn (its
 * front matter still in it, for what it says), made ready for the Markdown renderer.
 */
export function pageQuarto(parts: QuartoParts): PageQuarto {
  return (full, view) => {
    const known = parts.includes;
    const text = known && known.size > 0 ? expandedText(full, known, [], view) : full;
    const doc = Text.of(text.split('\n'));
    const front = frontMatterEnd(text);
    const bodyAt = front < 0 ? 0 : front;
    let mark = 'RLQUARTOQX';
    while (text.includes(mark)) mark += 'Q';
    const word = (kind: 'O' | 'C' | 'K' | 'R' | 'L', n: number) => `${mark}${kind}${letters(n)}XQ`;
    const edits: Edit[] = [];
    /** A block's word: a paragraph of its own, at the indent of the line it stands for. */
    const block = (
      line: { from: number; to: number; text: string },
      kind: 'O' | 'C',
      n: number,
    ) => {
      const indent = /^[ \t]*/.exec(line.text)![0];
      edits.push({ from: line.from, to: line.to, insert: `\n${indent}${word(kind, n)}\n` });
    };

    // ---- The divs -----------------------------------------------------------------------------
    const all = divsOf(doc);
    /**
     * Whether a div can be drawn as a box: closed, its fences at one indent, and nothing in it less
     * indented than its fences where they are in a list item, which the box would then cross.
     */
    const sound = (div: Div): boolean => {
      if (div.close === 0) return false;
      const indent = indentOf(doc.line(div.open).text);
      if (indentOf(doc.line(div.close).text) !== indent) return false;
      if (indent < 2) return true;
      for (let n = div.open + 1; n < div.close; n++) {
        const line = doc.line(n).text;
        if (line.trim() !== '' && indentOf(line) < indent) return false;
      }
      return true;
    };
    const callouts = new Map(calloutsOf(doc, all).map((callout) => [callout.open, callout]));
    /** The `.column`s of a `.columns` div that is drawn side by side, and the share of each. */
    const columnShares = new Map<Div, string>();
    const columnsDrawn = new Set<Div>();
    for (const div of all) {
      if (!div.classes.includes('columns') || !sound(div)) continue;
      const children = all.filter(
        (child) => child.depth === div.depth + 1 && child.open > div.open && child.open < div.close,
      );
      if (children.length === 0) continue;
      if (children.some((child) => !sound(child) || !child.classes.includes('column'))) continue;
      // Nothing between the columns but blank lines.
      let line = div.open + 1;
      let clear = true;
      for (const child of children) {
        for (; line < child.open; line++) clear &&= doc.line(line).text.trim() === '';
        line = child.close + 1;
      }
      for (; line < div.close; line++) clear &&= doc.line(line).text.trim() === '';
      if (!clear) continue;
      const widths = children.map(widthOf);
      const given = widths.reduce<number>((sum, width) => sum + (width ?? 0), 0);
      const unsized = widths.filter((width) => width === null).length;
      const rest = unsized > 0 ? Math.max(100 - given, 0) / unsized : 0;
      const shares = widths.map((width) => width ?? (rest > 0 ? rest : 100 / children.length));
      const total = shares.reduce((sum, share) => sum + share, 0);
      columnsDrawn.add(div);
      children.forEach((child, i) => {
        columnShares.set(child, `${Number(((shares[i]! / total) * 100).toFixed(2))}%`);
      });
    }

    // ---- The citations and the list of works cited --------------------------------------------
    const citations = citationsOf(doc).filter((citation) => citation.from >= bodyAt);
    const keys = citations.flatMap((citation) => citation.keys);
    const bibliography = parts.bibliography ?? null;
    const context = bibliography ? bibliography.context(keys) : null;
    const piecesOf = (citation: Citation): readonly Piece[] => {
      if (!bibliography || !context) return [{ text: citation.text }];
      if (citation.narrative) {
        const suffix = citation.items?.[0]?.suffix ?? '';
        return bibliography.api.narrativePieces(citation.keys[0] ?? '', context, suffix);
      }
      return citation.items
        ? bibliography.api.bracketPieces(citation.items, context)
        : [{ text: citation.text }];
    };
    const references =
      bibliography && context && !bibliography.options.suppress
        ? bibliography.api.referenceList(context, keys, bibliography.options.nocite)
        : [];
    const listHtml = (title: string | undefined) =>
      `<div class="rl-refs">${title ? `<h2 class="rl-refs-title">${escape(title)}</h2>` : ''}${references.map(entryHtml).join('')}</div>`;
    const refsDiv = all.find((div) => div.attributes['id'] === 'refs' && sound(div)) ?? null;
    let refsEmpty = refsDiv !== null;
    for (let n = (refsDiv?.open ?? 0) + 1; refsDiv && n < refsDiv.close; n++) {
      if (doc.line(n).text.trim() !== '') refsEmpty = false;
    }
    /** The list stands in the place of an empty refs div, after one with something in it, or last. */
    const listAt = references.length === 0 ? 'none' : !refsDiv ? 'end' : refsEmpty ? 'in' : 'after';
    /** The list where a word of its own stands for it ('in' and 'end'). */
    let list = '';

    // ---- Each div as its HTML, in the order of the page ----------------------------------------
    const drawn: Drawn[] = [];
    for (const div of all) {
      if (!sound(div)) continue;
      const opener = doc.line(div.open);
      const closer = doc.line(div.close);
      if (listAt === 'in' && div === refsDiv) {
        const indent = /^[ \t]*/.exec(opener.text)![0];
        list = listHtml(bibliography?.options.title);
        edits.push({ from: opener.from, to: closer.to, insert: `\n${indent}${word('L', 0)}\n` });
        continue;
      }
      let open: string;
      let close = '</div>';
      const callout = callouts.get(div.open);
      const share = columnShares.get(div);
      if (callout) {
        open = `<blockquote class="rl-callout rl-callout-${callout.type}"><p class="rl-callout-title">${escape(titleOf(callout))}</p>`;
        close = '</blockquote>';
        // The title a heading gave is the box's, and no heading of its body.
        if (callout.attributes['title'] === undefined && callout.title !== '') {
          const heading = doc.line(div.open + 1);
          edits.push({ from: heading.from, to: Math.min(heading.to + 1, doc.length), insert: '' });
        }
      } else if (share !== undefined) {
        open = `<div class="rl-column" style="width:${share}">`;
      } else if (columnsDrawn.has(div)) {
        open = '<div class="rl-columns">';
      } else {
        open = '<div class="rl-div">';
      }
      if (listAt === 'after' && div === refsDiv) close += listHtml(bibliography?.options.title);
      const n = drawn.push({ open, close }) - 1;
      block(opener, 'O', n);
      block(closer, 'C', n);
    }
    if (listAt === 'end') {
      let last = doc.lines;
      while (last > 1 && doc.line(last).text.trim() === '') last--;
      const title = bibliography?.options.title ?? 'References';
      const said = ['references', title.toLowerCase()].includes(
        lastHeading(doc, last).trim().toLowerCase(),
      );
      list = listHtml(said ? undefined : title);
      edits.push({ from: doc.length, to: doc.length, insert: `\n\n${word('L', 0)}\n` });
    }

    // ---- The citations and the cross-references, as words --------------------------------------
    const inline: string[] = [];
    /** What each word stands for as page text, and as source (where it is inside a tag). */
    const written: string[] = [];
    citations.forEach((citation) => {
      const n = inline.push(`<span class="rl-cite">${piecesHtml(piecesOf(citation))}</span>`) - 1;
      written.push(text.slice(citation.from, citation.to));
      edits.push({ from: citation.from, to: citation.to, insert: word('K', n) });
    });
    const targets = targetsOf(doc);
    for (const reference of referencesOf(doc)) {
      const target = targets.get(reference.label);
      if (!target || reference.from < bodyAt) continue;
      const n = inline.push(`<span class="rl-xref">${escape(target.text)}</span>`) - 1;
      written.push(text.slice(reference.from, reference.to));
      edits.push({ from: reference.from, to: reference.to, insert: word('R', n) });
    }

    // ---- The text ------------------------------------------------------------------------------
    edits.sort((a, b) => a.from - b.from || a.to - b.to);
    let made = '';
    let at = 0;
    for (const edit of edits) {
      // An edit inside another goes with it: a citation in a title that a box has taken.
      if (edit.from < at) continue;
      made += text.slice(at, edit.from) + edit.insert;
      at = edit.to;
    }
    made += text.slice(at);

    const put = (html: string): string => {
      const box = (kind: string, letter: string) => {
        const n = number(letter);
        if (kind === 'L') return list;
        return (kind === 'O' ? drawn[n]?.open : drawn[n]?.close) ?? '';
      };
      const words = (kind: string) => new RegExp(`${mark}([${kind}])([a-j]+)XQ`, 'g');
      const boxed = html
        .replace(
          new RegExp(`<p>${mark}([OCL])([a-j]+)XQ</p>`, 'g'),
          (_whole: string, kind: string, letter: string) => box(kind, letter),
        )
        .replace(words('OCL'), (_whole: string, kind: string, letter: string) => box(kind, letter));
      // A word in a tag (an image's alt text) is the source as it was written.
      return boxed
        .split(/(<[^>]*>)/)
        .map((part, index) =>
          part.replace(words('KR'), (whole: string, _kind: string, letter: string) => {
            const n = number(letter);
            return index % 2 === 1 ? escape(written[n] ?? '') : (inline[n] ?? whole);
          }),
        )
        .join('');
    };
    return { text: made.slice(bodyAt), put, targets };
  };
}
