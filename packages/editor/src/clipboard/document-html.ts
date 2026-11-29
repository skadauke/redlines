// A document as clean HTML, with no marks (design §5.10, §6.8): what a printed page, a PDF or a
// file for another program holds. It is the document as it reads now: every pending change accepted
// in the Clean view, every one rejected in the Original, and in both no marker, no comment, no
// ledger and no deleted text. The same Markdown renderer as the clipboard's does the drawing
// (copy-html.ts), with the parts of the language that a selection leaves as text: footnotes,
// alerts, task items, HTML blocks and inline HTML. Formulas are read as the editor reads them
// (math.ts), and drawn as it draws them with the engine the host gave it (#1536); with none, and in
// a copy, a formula is its source as written.
//
// YAML front matter is the file's own data, not part of the text, and is left out (the Quick Look
// preview shows it as a table of its own; a printed page does not).
//
// Nothing here is the app's. `documentHtml` takes the file's text and runs anywhere; HTML blocks
// are drawn through the DOM when there is one. `editorDocumentHtml` reads what the host gave the
// editor (its emoji, its way to find a local image, its fonts) from a view.

import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { frontMatterEnd, newestView, originalView } from '@redlines/format';
import { type EmojiLookup, emojiLookup } from '../preview/emoji.ts';
import { renderHtml } from '../preview/html-block.ts';
import { imageResolver, sourceOf } from '../preview/image.ts';
import {
  formulaHtml,
  loadedMathEngine,
  type MathEngine,
  type MathRange,
  mathOf,
} from '../preview/math.ts';
import { targetsOf } from '../preview/quarto-refs.ts';
import { type DocumentParts, type FontStacks, markdownToDocumentHtml } from './copy-html.ts';

/** Which text of a file is drawn: every change accepted, or every change rejected. */
export type DocumentViewKind = 'clean' | 'original';

/** What `documentHtml` may be told. */
export interface DocumentHtmlOptions {
  /** The host's emoji for a shortcode; one it doesn't know stays as written. */
  emoji?: EmojiLookup;
  /** The URL for a local image, given its path as `resolveImage` is (`EditorOptions`). */
  resolveImage?: (path: string) => string | null;
  /** The font stacks; by default the document's own CSS variables, which a page defines. */
  fonts?: FontStacks;
  /** Draws HTML blocks as the sanitizer allows. On by default when there is a DOM. */
  htmlBlocks?: boolean;
  /**
   * For a program that pastes, Word or Google Docs, not a page: inline styles instead of the
   * stylesheet's, `<s>` for a strike, borders on table cells, a quote that reads without its rule.
   */
  office?: boolean;
  /** `source` is a selection's text, taken as it is: no front matter, no view, parts as text. */
  clip?: boolean;
  /** Which images (by destination) come out as their alt text. */
  altOnly?: (href: string) => boolean;
  /** An image as a `data:` address, which a program that pastes can't fail to load; else null. */
  embedImage?: (shown: string) => string | null;
  /** The engine that draws a formula, the editor's (`EditorOptions.math`); without one, a formula
   * is its source as written. */
  math?: MathEngine;
}

/** The fonts of the page the HTML goes in, by its CSS variables. */
const PAGE_FONTS: FontStacks = {
  body: 'var(--rl-font-body)',
  heading: 'var(--rl-font-heading)',
  mono: 'var(--rl-font-mono)',
};

/**
 * The text of `source` that the document reads as in `view`, without markers, deleted text, the
 * ledger or YAML front matter.
 */
export function documentText(source: string, view: DocumentViewKind = 'clean'): string {
  let text: string;
  try {
    text = (view === 'original' ? originalView(source) : newestView(source)).text;
  } catch {
    // The format refuses nothing here; a page that can't be made would print nothing at all.
    text = source;
  }
  const end = frontMatterEnd(text);
  return end >= 0 ? text.slice(end) : text;
}

function drawnHtml(source: string, image: (written: string) => string | null): string | null {
  if (typeof document === 'undefined') return null;
  const holder = document.createElement('div');
  holder.appendChild(renderHtml(source, document, image));
  return holder.innerHTML;
}

/**
 * The HTML of the file whose text is `source`, as it reads in `view`: a `div` of headings,
 * paragraphs, lists, tables, code, images and quotes, with no mark of Redlines. Images are the
 * ones `resolveImage` can find, and any other is its alt text.
 */
export function documentHtml(
  source: string,
  view: DocumentViewKind = 'clean',
  options: DocumentHtmlOptions = {},
): string {
  const resolve = options.resolveImage;
  const imageUrl = (written: string): string | null => {
    const found = sourceOf(written);
    if (found.kind === 'remote' || found.kind === 'data') return found.url;
    if (found.kind === 'local') return resolve?.(found.path) ?? null;
    return null;
  };
  const parts: DocumentParts = {
    imageUrl: (written) => {
      const url = imageUrl(written);
      return url !== null && options.embedImage ? (options.embedImage(url) ?? url) : url;
    },
    office: options.office,
    clip: options.clip,
    altOnly: options.altOnly,
    html: options.htmlBlocks === false ? undefined : (source) => drawnHtml(source, imageUrl),
  };
  const taken = takeMath(options.clip ? source : documentText(source, view));
  const html = markdownToDocumentHtml(
    taken.text,
    options.fonts ?? PAGE_FONTS,
    options.emoji,
    parts,
  );
  return putMath(html, taken, options.math);
}

/** A text with its formulas taken out, and words in their place. */
interface TakenMath {
  text: string;
  /** The text as it was, which the formulas' positions are in. */
  source: string;
  formulas: readonly MathRange[];
  /** The words' prefix, which the text doesn't hold. */
  mark: string;
}

/** The word for formula `n`: letters only (its digits as a to j), which no Markdown reads. */
const word = (mark: string, n: number) =>
  `${mark}${String(n).replace(/\d/g, (digit) => String.fromCharCode(97 + Number(digit)))}XQ`;

/**
 * `text` with each formula the editor draws (`mathOf`: the editor's own reading, pandoc's rules)
 * replaced by a word, so that the Markdown renderer never reads TeX as Markdown (`a_1` as
 * emphasis), and the formulas, which `putMath` puts back.
 */
function takeMath(text: string): TakenMath {
  let mark = 'RLMATHQX';
  while (text.includes(mark)) mark += 'Q';
  const formulas = text.includes('$') ? mathOf(Text.of(text.split('\n'))) : [];
  let out = text;
  for (let n = formulas.length - 1; n >= 0; n--) {
    const { from, to } = formulas[n]!;
    out = out.slice(0, from) + word(mark, n) + out.slice(to);
  }
  return { text: out, source: text, formulas, mark };
}

const escapeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * `html` with the words of `takeMath` put back: in the text, each formula drawn as the editor draws
 * it, with its equation's number, or with no engine its source as written; inside a tag (an
 * image's alt text), its source.
 */
function putMath(html: string, taken: TakenMath, engine: MathEngine | undefined): string {
  const { formulas, mark, source } = taken;
  if (formulas.length === 0) return html;
  const words = new RegExp(`${mark}([a-j]+)XQ`, 'g');
  const targets =
    engine && formulas.some((formula) => formula.label)
      ? targetsOf(Text.of(source.split('\n')))
      : null;
  const formulaOf = (letters: string) =>
    formulas[Number(letters.replace(/[a-j]/g, (letter) => String(letter.charCodeAt(0) - 97)))];
  const written = (whole: string, letters: string) => {
    const formula = formulaOf(letters);
    return formula ? escapeText(source.slice(formula.from, formula.to)) : whole;
  };
  const drawn = (whole: string, letters: string) => {
    const formula = formulaOf(letters);
    if (!formula || !engine) return written(whole, letters);
    const number = formula.label
      ? targets?.get(formula.label)?.text.replace(/^\D+/, '')
      : undefined;
    return formulaHtml(formula, engine, number);
  };
  return html
    .split(/(<[^>]*>)/)
    .map((part, index) => part.replace(words, index % 2 === 1 ? written : drawn))
    .join('');
}

/**
 * The HTML of the document that `view` holds, as the window shows it: the Original when the window
 * shows that, the Clean text for every other view, and what the host gave the editor to draw
 * emoji and local images.
 */
export function editorDocumentHtml(view: EditorView, original = false): string {
  const state = view.state;
  const math = loadedMathEngine(state);
  return documentHtml(state.doc.toString(), original ? 'original' : 'clean', {
    emoji: state.facet(emojiLookup),
    resolveImage: state.facet(imageResolver) ?? undefined,
    ...(math ? { math } : {}),
  });
}
