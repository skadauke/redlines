// Citations as links (docs/research/quarto.md, Q9 and decision 3): `[@smith2020]`, `[@a; @b, p. 4]`
// and a narrative `@smith2020` are drawn in the text's own look with a fine dotted underline, the
// way the cross-references of quarto-refs.ts are. With the bibliography read they print as Quarto
// prints them, "(Smith 2020)", a key it lacks as "**smith2020?**", and the list of works cited is
// drawn in place of an empty `::: {#refs}` div, or else after the last block (#1354). With no
// bibliography to read, nothing else is claimed: the chip says the keys. A click puts the caret
// there and shows the source; ⌘-click goes to the bibliography's entry, once there is one to go to. The chip is as atomic as the citation is
// (a marker never stands inside one, format §3.1, rule 9); the source shows while the caret is on
// it. The kinds that Quarto numbers (`@fig-x`, `@sec-x`…) are cross-references, not citations, and
// are left to quarto-refs.ts. A citation inside code, a comment marker, front matter or the ledger
// is text.

import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type {
  Bibliography,
  Context,
  Entry,
  Item,
  ListOptions,
  Piece,
  Reference,
  Run,
} from '@redlines/citations';
import type { BibliographyTrouble } from '../api.ts';
import { dialectFacet } from '../dialect.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { type Div, divsOf } from './divs.ts';
import { blanked, escapedAt, pressLink, unescapedAt } from './quarto-refs.ts';
import { includeFacet, includeTextsField } from './include-texts.ts';
import { outerDoc, outerFacet, rootState } from './reading.ts';
import { revealsLines, revealsSource } from './reveal.ts';
import { type LinkCard, linkCards } from './quarto-hover.ts';
import { pushAll } from '../many.ts';

/** The kinds of label that Quarto numbers: a key that starts with one is a cross-reference. */
const XREF = /^(?:fig|tbl|sec|eq|lst|thm|lem|cor|prp|cnj|def|exm|exr|nte|tip|wrn|cau|imp)-/;
/** A bracket of citations, `[@a; @b, p. 4]` or `[-@a]` (pandoc), with its keys. */
const BRACKET = /\[(?=[^\][\n]*-?@)[^\][\n]*\]/g;
/** A citation key: pandoc's characters, as quarto-refs.ts and the format's rule 9 have them. */
const KEY = /(?<![\w@])-?@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])/g;
const NARRATIVE = /(?<![\w@\]])@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])/g;
/**
 * The brackets right after a citation that is part of the sentence, which pandoc reads as its
 * locator (`@knuth1984 [p. 97]`): no key in them, and no link or span made of them.
 */
const AFTER = /^[ \t]*\[(?!\^)([^\][\n@]*)\](?![[({])/;
/** A locator, as `isLocator` in @redlines/citations reads one: a number, or a label and a number. */
const LOCATOR =
  /^(?:\d|(?:pp?|pages?|ch(?:ap(?:ter)?)?s?|sec(?:tion)?s?|§§?|vol(?:ume)?s?|nos?|numbers?|figs?|figures?|para(?:graph)?s?|¶¶?|ll?|lines?|nn?|notes?|pts?|parts?|cols?|columns?|vv?|verses?|bks?|books?|fols?|folios?|op|opus)(?:\.\s*|\s+|(?=\d))(?:\d|[ivxlcdm]+\b))/i;
/** A citation that is part of the sentence, and the brackets after it (`AFTER`), if any. */
const LOCATED = new RegExp(`${NARRATIVE.source}(?:${AFTER.source.slice(1)})?`, 'g');
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

/** A citation in the text: where it is, and the keys it cites. */
export interface Citation {
  from: number;
  to: number;
  keys: string[];
  /** What the chip says: the keys, with a locator after the key it belongs to. */
  text: string;
  /** The works cited and how, for the bibliography to print; for a narrative one, only where a
   * locator follows it, which is its item's suffix. */
  items?: Item[];
  /** A citation that is part of the sentence (`@smith2020`). */
  narrative?: boolean;
}

const kept = new WeakMap<Text, Citation[]>();

/** The text of a bracket as a chip says it: the keys, parted by semicolons, with their locators. A
 * bracket that holds a key Quarto numbers anywhere is a cross-reference's. */
function bracketText(bracket: string): { keys: string[]; text: string; items: Item[] } | undefined {
  const keys: string[] = [];
  const parts: string[] = [];
  const items: Item[] = [];
  for (const part of bracket.slice(1, -1).split(';')) {
    // An escaped `@` (`see \\@a`) is text of the prefix, and no key.
    const found = [...part.matchAll(KEY)].filter((each) => !escapedAt(part, each.index));
    const last = found.at(-1);
    if (!last) continue;
    const named = found.map((each) => each[1] ?? '');
    pushAll(keys, named);
    const locator = part.slice((last.index ?? 0) + last[0].length).trim();
    const said = named.join(', ');
    parts.push(locator === '' ? said : `${said} ${locator.replace(/^,\s*/, '')}`);
    for (const each of found) {
      items.push({
        key: each[1] ?? '',
        prefix: each === found[0] ? unescapedAt(part.slice(0, each.index).trim()) : '',
        suffix: each === last ? locator.replace(/^,\s*/, '') : '',
        suppress: each[0].startsWith('-'),
      });
    }
  }
  if (keys.length === 0 || keys.some((key) => XREF.test(key))) return undefined;
  return { keys, text: parts.join('; '), items };
}

function read(doc: Text): Citation[] {
  const known = kept.get(doc);
  if (known) return known;
  const found: Citation[] = [];
  const comment = { open: false };
  let code: string | null = null;
  let math = false;
  let blankBefore = true;
  let n = 1;
  if (doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text)) {
    for (let i = 2; i <= doc.lines; i++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(i).text)) {
        n = i + 1;
        break;
      }
    }
  }
  for (; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = blanked(line.text, comment);
    const fence = FENCE.exec(line.text);
    const wasBlank = blankBefore;
    blankBefore = line.text.trim() === '';
    if (code !== null) {
      if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) code = null;
      continue;
    }
    if (fence?.[1]) {
      code = fence[1];
      continue;
    }
    // Display math, and a code block indented by four spaces after a blank line, are no text.
    if (/^\s*\$\$/.test(text)) {
      const closes = /\$\$\s*(?:\{[^}]*\})?\s*$/.test(text.replace(/^\s*\$\$/, ''));
      if (!closes) math = !math;
      continue;
    }
    if (math) continue;
    if (wasBlank && /^(?: {4}|\t)/.test(line.text)) continue;
    if (!text.includes('@')) continue;
    const whole = text.replace(/\$[^$\n]*\$/g, (span) => ' '.repeat(span.length));
    // A text that differs from the line's own holds a marker or code there: no chip hides one.
    const plain = (from: number, to: number) => line.text.slice(from, to) === text.slice(from, to);
    const spans: { from: number; to: number }[] = [];
    for (const bracket of whole.matchAll(BRACKET)) {
      const end = bracket.index + bracket[0].length;
      // `\[` is an escape for "[": the bracket is no citation, and `@key` after it is read by itself.
      if (escapedAt(whole, bracket.index)) continue;
      spans.push({ from: bracket.index, to: end });
      // A bracket that a `(`, `{` or `[` follows is a link or a span.
      if (/^[({[]/.test(whole.slice(end, end + 1)) || !plain(bracket.index, end)) continue;
      const said = bracketText(bracket[0]);
      if (said) found.push({ from: line.from + bracket.index, to: line.from + end, ...said });
    }
    for (const key of whole.matchAll(NARRATIVE)) {
      const from = key.index;
      const to = from + key[0].length;
      if (XREF.test(key[1] ?? '') || !plain(from, to) || escapedAt(whole, from)) continue;
      if (spans.some((span) => from >= span.from && to <= span.to)) continue;
      // Not in an address or an autolink.
      const word =
        whole
          .slice(Math.max(0, from - 120), from)
          .split(/\s/)
          .at(-1) ?? '';
      if (/[/<]$/.test(word) || /:\/\/|\]\(/.test(word)) continue;
      const cited = key[1] ?? '';
      // A locator in brackets after it is its own (`@knuth1984 [p. 97]`), as pandoc reads it.
      const after = AFTER.exec(whole.slice(to));
      const where = after?.[1]?.trim() ?? '';
      if (after && LOCATOR.test(where) && plain(from, to + after[0].length)) {
        found.push({
          from: line.from + from,
          to: line.from + to + after[0].length,
          keys: [cited],
          text: `${cited} ${where}`,
          items: [{ key: cited, prefix: '', suffix: where, suppress: false }],
          narrative: true,
        });
        continue;
      }
      found.push({
        from: line.from + from,
        to: line.from + to,
        keys: [cited],
        text: cited,
        narrative: true,
      });
    }
  }
  found.sort((a, b) => a.from - b.from);
  kept.set(doc, found);
  return found;
}

/**
 * A line of the document's text with its citations as the chips print them, "(Knuth 1984)", or as
 * their keys without a bibliography: for a card that shows a passage of the text (quarto-hover.ts).
 */
export function printedCitations(state: EditorState, text: string): string {
  const loaded = rootState(state).field(loadedField, false) ?? null;
  const context = loaded ? contextOf(loaded, state) : undefined;
  const piecesOf = (items: Item[]) =>
    loaded && context ? piecesText(loaded.api.bracketPieces(items, context)) : undefined;
  // Code is text as it is written. In the rest, `\@` is the text "@" (no citation) and `\[` the
  // text "[" (a citation after it is still read); each is held out of the passes below, and put
  // back at the end, without its backslash. `\\` is one backslash.
  const heldAt = '\uE0F0';
  const heldBracket = '\uE0F1';
  const printedText = (plainText: string) => {
    const literal = plainText.replace(/(\\+)([@[])/g, (_all, run: string, mark: string) => {
      const kept = '\\'.repeat(Math.floor(run.length / 2));
      if (run.length % 2 === 0) return `${kept}${mark}`;
      return `${kept}${mark === '@' ? heldAt : heldBracket}`;
    });
    const brackets = literal.replace(BRACKET, (bracket) => {
      const said = bracketText(bracket);
      if (!said) return bracket;
      return piecesOf(said.items) ?? said.text;
    });
    return brackets
      .replace(LOCATED, (whole, key: string, bracket: string | undefined) => {
        if (XREF.test(key)) return whole;
        // The brackets after it are its locator, or else text that stays.
        const where = bracket?.trim() ?? '';
        const located = LOCATOR.test(where);
        const rest = bracket === undefined || located ? '' : whole.slice(key.length + 1);
        if (!loaded || !context) return `${located ? `${key} ${where}` : key}${rest}`;
        return piecesText(loaded.api.narrativePieces(key, context, located ? where : '')) + rest;
      })
      .replaceAll(heldAt, '@')
      .replaceAll(heldBracket, '[');
  };
  // The text between code spans is printed, the spans themselves are left as they are.
  return text
    .split(/(`+[^`\n]*`+)/)
    .map((part, i) => (i % 2 === 1 ? part : printedText(part)))
    .join('');
}

/**
 * The keys a document cites, in order: the whole document's, with its includes in it, so that the
 * years of an include's citations are told apart and its works numbered with the document's.
 */
function citedKeys(state: EditorState): string[] {
  return read(outerDoc(state)).flatMap((citation) => citation.keys);
}

/**
 * What a part of the document's citations print with, for the drawing of the part (an include, a
 * column) to follow: the bibliography read and the works the whole document cites that it holds, in
 * order, which give the letters after the years and the numbers. '' for a text with no citation.
 */
export function citationsStamp(state: EditorState, text: string): string {
  if (!text.includes('@')) return '';
  const loaded = rootState(state).field(loadedField, false) ?? null;
  if (!loaded) return '';
  const { bib } = loaded.context([]);
  const known = [...new Set(citedKeys(state))].filter((key) => bib.has(key));
  return `${loaded.stamp} ${known.join(' ')}`;
}

/** The citations of a document, in order. */
export function citationsOf(doc: Text): readonly Citation[] {
  return read(doc);
}

/** The bibliography a document's front matter names, read, and what formats with it. */
export interface Loaded {
  /** What it was read from, so that the same files are not read into a new value. */
  stamp: string;
  context: (cited: string[]) => Context;
  /** What the front matter says of the list of works cited. */
  options: ListOptions;
  api: Pick<
    typeof import('@redlines/citations'),
    'bracketPieces' | 'formatReference' | 'narrativePieces' | 'referenceList'
  >;
}

/** The host's way to load the formatter of citations; without it the chips say the keys. */
export const citationsFacet = Facet.define<
  () => Promise<typeof import('@redlines/citations')>,
  (() => Promise<typeof import('@redlines/citations')>) | null
>({ combine: (values) => values[0] ?? null });

/** Told of the files a document names for its citations that it can't use (`onBibliographyUnread`). */
export const bibliographyUnreadFacet = Facet.define<
  (files: BibliographyTrouble[]) => void,
  ((files: BibliographyTrouble[]) => void) | null
>({ combine: (values) => values[0] ?? null });

const setBibliography = StateEffect.define<Loaded | null>();

const loadedField = StateField.define<Loaded | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setBibliography)) return effect.value;
    return value;
  },
});

/**
 * The bibliography the window has read for the document, which prints its citations and its list of
 * works cited: for the printed page (clipboard/document-quarto.ts). Null where none is read.
 */
export function loadedBibliography(state: EditorState): Loaded | null {
  return state.field(loadedField, false) ?? null;
}

/** The text of the front matter that names a bibliography or a style, or '' (nothing to load). */
function frontMatter(doc: Text): string {
  if (doc.lines < 3 || !/^---[ \t]*$/.test(doc.line(1).text)) return '';
  const lines: string[] = [];
  for (let n = 1; n <= Math.min(doc.lines, 120); n++) {
    const text = doc.line(n).text;
    lines.push(text);
    if (n > 1 && /^(?:---|\.\.\.)[ \t]*$/.test(text)) {
      const whole = lines.join('\n');
      return /^(?:bibliography|csl)\s*:/m.test(whole) ? whole : '';
    }
  }
  return '';
}

/** The text of printed pieces, as a reader hears it. */
const piecesText = (pieces: readonly Piece[]) => pieces.map((piece) => piece.text).join('');

/** What a chip's hint says of the keys the bibliography lacks. */
function missingHint(keys: string[]): string {
  const named = keys.map((key) => `“${key}”`);
  if (named.length < 2) return `The bibliography has no entry ${named[0] ?? ''}.`;
  return `The bibliography has no entries ${named.slice(0, -1).join(', ')} and ${named.at(-1)}.`;
}

const contexts = new WeakMap<Text, { loaded: Loaded; context: Context }>();

/** The context the citations of `state` are printed in, the whole document's (`citedKeys`), made
 * once for each text and bibliography: every chip's card and description asks for it. */
function contextOf(loaded: Loaded, state: EditorState): Context {
  const doc = outerDoc(state);
  const kept = contexts.get(doc);
  if (kept?.loaded === loaded) return kept.context;
  const context = loaded.context(citedKeys(state));
  contexts.set(doc, { loaded, context });
  return context;
}

/** The card of a citation (quarto-hover.ts): the full reference of each work it cites, as the list
 * prints it, and for a key the bibliography lacks, that it lacks it. None without a bibliography. */
function citationCard(view: EditorView, keys: readonly string[]): LinkCard | null {
  const loaded = rootState(view.state).field(loadedField, false) ?? null;
  if (!loaded) return null;
  const context = contextOf(loaded, view.state);
  const body = document.createElement('div');
  const missing: string[] = [];
  let known = false;
  for (const key of new Set(keys)) {
    const entry = context.bib.get(key);
    if (!entry) {
      missing.push(key);
      continue;
    }
    known = true;
    const line = document.createElement('div');
    line.className = 'rl-xref-card-entry';
    appendRuns(line, loaded.api.formatReference(entry, context));
    body.append(line);
  }
  if (missing.length > 0) {
    const line = document.createElement('div');
    line.className = 'rl-xref-card-entry rl-xref-card-text';
    line.textContent = missingHint(missing);
    body.append(line);
  }
  return { body, goes: known && listPosition(view.state) !== null };
}

/** Runs of an entry's text into `parent`, the italic ones in `<i>`. */
function appendRuns(parent: HTMLElement, runs: readonly Run[]): void {
  for (const run of runs) {
    if (!run.italic) {
      parent.append(run.text);
      continue;
    }
    const italic = document.createElement('i');
    italic.textContent = run.text;
    parent.append(italic);
  }
}

/**
 * Goes to the entry of the first of `keys` that the list of works cited holds: scrolls the list into
 * view and the entry to the middle of the window, which it marks for a moment. The caret stays where
 * it is: on the list, it would show the div's source instead. Nothing without a list drawn.
 */
function goToEntry(view: EditorView, keys: readonly string[]): void {
  const pos = listPosition(view.state);
  const loaded = view.state.field(loadedField, false) ?? null;
  const key = keys.find((each) => loaded?.context([]).bib.has(each));
  if (pos === null || key === undefined) return;
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.requestMeasure({
    read: () => null,
    write: () => {
      const entry = [...view.dom.querySelectorAll<HTMLElement>('.rl-ref')].find(
        (each) => each.dataset['key'] === key,
      );
      if (!entry) return;
      entry.scrollIntoView({ block: 'center' });
      entry.classList.add('rl-ref-found');
      setTimeout(() => entry.classList.remove('rl-ref-found'), 1500);
    },
  });
}

class CiteWidget extends WidgetType {
  readonly pieces: readonly Piece[];
  readonly length: number;
  readonly keys: readonly string[];

  constructor(pieces: readonly Piece[], length: number, keys: readonly string[]) {
    super();
    this.pieces = pieces;
    this.length = length;
    this.keys = keys;
  }

  override eq(other: CiteWidget): boolean {
    return (
      other.length === this.length &&
      other.keys.join(' ') === this.keys.join(' ') &&
      other.pieces.length === this.pieces.length &&
      other.pieces.every(
        (piece, i) =>
          piece.text === this.pieces[i]?.text && piece.missing === this.pieces[i]?.missing,
      )
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const link = document.createElement('span');
    link.className = 'rl-cite';
    // A key is no word to check the spelling of.
    link.spellcheck = false;
    const text = piecesText(this.pieces);
    for (const piece of this.pieces) {
      if (!piece.missing) {
        link.append(piece.text);
        continue;
      }
      // As Quarto prints a key its bibliography lacks: in bold, with a question mark.
      const strong = document.createElement('strong');
      strong.textContent = piece.text;
      link.append(strong);
    }
    // What the card shows is the chip's description, for a screen reader, and Command-click is
    // offered only where it goes somewhere.
    const card = citationCard(view, this.keys);
    const goes = card?.goes ? ', Command-click to go to its reference' : '';
    link.setAttribute('role', 'link');
    link.setAttribute('aria-label', `Citation: ${text}. Click to edit${goes}`);
    const described = card?.body.textContent?.trim();
    if (described) link.setAttribute('aria-description', described);
    // The full reference shows on hover, and ⌘-click goes to its entry in the list.
    const keys = this.keys;
    linkCards.set(link, (shown) => citationCard(shown, keys));
    link.addEventListener('mousedown', (event) =>
      pressLink(view, event, link, this.length, () => goToEntry(view, keys)),
    );
    return link;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown';
  }
}

const UNCHECKED = Decoration.mark({ attributes: { spellcheck: 'false' } });

/** The chips of the citations in `state`; none outside a pandoc file or in Plain. */
function citeDecorations(state: EditorState): DecorationSet {
  if (state.facet(dialectFacet) !== 'pandoc') return Decoration.none;
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const citations = read(state.doc);
  if (citations.length === 0) return Decoration.none;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  // A reading view prints with the document's bibliography, read once there, and the works the
  // whole document cites: an include's years are told apart with the document's (#1540).
  const loaded = rootState(state).field(loadedField, false) ?? null;
  const context = loaded ? contextOf(loaded, state) : undefined;
  /** What the bibliography prints of a citation; undefined without one. */
  const printed = (citation: Citation): Piece[] | undefined => {
    if (!loaded || !context) return undefined;
    if (citation.narrative) {
      const suffix = citation.items?.[0]?.suffix ?? '';
      return loaded.api.narrativePieces(citation.keys[0] ?? '', context, suffix);
    }
    return citation.items ? loaded.api.bracketPieces(citation.items, context) : undefined;
  };
  const ranges: Range<Decoration>[] = [];
  for (const citation of citations) {
    const { from, to } = citation;
    if (ledger && from >= ledger.from) break;
    if (revealsSource(state, from, to)) {
      // Its source, under the caret, is no word to check the spelling of either.
      ranges.push(UNCHECKED.range(from, to));
      continue;
    }
    const pieces = printed(citation) ?? [{ text: citation.text }];
    const widget = new CiteWidget(pieces, to - from, citation.keys);
    ranges.push(Decoration.replace({ widget }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

/** Whether the included files were read again: the works the document cites may have changed. */
const includesChanged = (tr: Transaction) =>
  tr.startState.field(includeTextsField, false) !== tr.state.field(includeTextsField, false);

const field = StateField.define<DecorationSet>({
  create: (state) => citeDecorations(state),
  update: (value, tr) =>
    tr.docChanged ||
    tr.selection !== undefined ||
    listMayChange(tr) ||
    tr.startState.facet(dialectFacet) !== tr.state.facet(dialectFacet) ||
    tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false)
      ? citeDecorations(tr.state)
      : value,
  provide: (f) => [
    EditorView.decorations.from(f),
    EditorView.atomicRanges.of((v) => v.state.field(f)),
  ],
});

/**
 * The front matter a state's bibliography is read by: '' outside a pandoc file or without one. In a
 * reading view (reading.ts), the document's, which it is part of.
 */
const frontOf = (state: EditorState) =>
  state.facet(dialectFacet) === 'pandoc' ? frontMatter(outerDoc(state)) : '';

/**
 * Reads the bibliography and the style that the front matter names, through the host that reads a
 * document's includes (the files beside the document), when the front matter changes or the window
 * comes back to the front (the files may have changed), and never for typing elsewhere: a large
 * bibliography would be read and parsed at every keystroke. A file read again with the same text is
 * not parsed again. `@redlines/citations` is loaded only then, so a document with no bibliography
 * never holds it.
 */
const bibliographyLoader = ViewPlugin.fromClass(
  class {
    view: EditorView;
    token = 0;
    /** The front matter last read by. */
    front: string | null = null;
    /** What was last loaded from: the files and style named, and each one's text. */
    stamp: { refs: string; texts: (string | null)[] } | null = null;
    /** Each bibliography file's text and its entries, by path, so the same text isn't parsed twice. */
    parsed = new Map<string, { text: string; entries: Bibliography }>();
    /** The files last told of, so that the same are told of once. */
    told = '[]';
    readonly focus = () => void this.load();

    constructor(view: EditorView) {
      this.view = view;
      view.dom.addEventListener('focusin', this.focus);
      void this.load();
    }

    update(update: ViewUpdate) {
      const moved = update.startState.facet(dialectFacet) !== update.state.facet(dialectFacet);
      if (moved || (update.docChanged && frontOf(update.state) !== this.front)) void this.load();
    }

    destroy() {
      this.token++;
      this.view.dom.removeEventListener('focusin', this.focus);
    }

    /** Tells the host of the files it can't use when they differ from those told of last (none,
     * once they are used or no longer named). */
    tell(files: BibliographyTrouble[]) {
      const told = JSON.stringify(files);
      if (told === this.told) return;
      this.told = told;
      this.view.state.facet(bibliographyUnreadFacet)?.(files);
    }

    clear() {
      this.tell([]);
      this.stamp = null;
      if (this.view.state.field(loadedField, false)) {
        this.view.dispatch({ effects: setBibliography.of(null) });
      }
    }

    async load() {
      // A reading view reads none of its own: it prints with the document's (`citeDecorations`).
      if (this.view.state.facet(outerFacet)) return;
      const view = this.view;
      const front = frontOf(view.state);
      this.front = front;
      const host = view.state.facet(includeFacet);
      const token = ++this.token;
      const load = view.state.facet(citationsFacet);
      if (!front || !host || !load) {
        this.clear();
        return;
      }
      try {
        const api = await load();
        const refs = api.bibliographyRefs(front);
        if (!refs) {
          this.clear();
          return;
        }
        const paths = [...refs.files, ...(refs.csl ? [refs.csl] : [])];
        const texts = await Promise.all(paths.map((path) => host.read(path).catch(() => null)));
        if (token !== this.token) return;
        // What the front matter says of the list is part of what was loaded.
        const options = api.listOptions(front);
        const named = JSON.stringify([refs, options]);
        const last = this.stamp;
        if (last?.refs === named && texts.every((text, i) => text === last.texts[i])) return;
        this.stamp = { refs: named, texts };
        const bib = new Map<string, Entry>();
        // A file that can't be read, or holds no entry that can be, is said once, never passed over
        // in silence: the chips would show keys for no reason the person can see.
        const trouble: BibliographyTrouble[] = [];
        refs.files.forEach((path, i) => {
          const text = texts[i];
          if (text === null || text === undefined) {
            trouble.push({ path, problem: 'unread' });
            return;
          }
          const kept = this.parsed.get(path);
          const entries = kept?.text === text ? kept.entries : api.parseBibliography(path, text);
          this.parsed.set(path, { text, entries });
          if (entries.size === 0) trouble.push({ path, problem: 'empty' });
          for (const [key, entry] of entries) bib.set(key, entry);
        });
        const cslText = refs.csl ? texts[refs.files.length] : undefined;
        if (refs.csl && cslText === null) trouble.push({ path: refs.csl, problem: 'unread' });
        this.tell(trouble);
        const style = (cslText ? api.styleOfCsl(cslText) : undefined) ?? 'chicago-author-date';
        const substitute = cslText ? api.substituteOfCsl(cslText) : undefined;
        const loaded: Loaded | null =
          bib.size === 0
            ? null
            : {
                stamp: named,
                api,
                options,
                context: (cited) => api.makeContext(bib, style, cited, substitute),
              };
        view.dispatch({ effects: setBibliography.of(loaded) });
      } catch {
        if (token === this.token) this.clear();
      }
    }
  },
);

/** An empty `::: {#refs}` div: its fences, with nothing but blank lines between them. */
function emptyRefsDiv(doc: Text): Div | null {
  for (const div of divsOf(doc)) {
    if (div.attributes['id'] !== 'refs' || div.close === 0) continue;
    for (let n = div.open + 1; n < div.close; n++) {
      if (doc.line(n).text.trim() !== '') return null;
    }
    return div;
  }
  return null;
}

/** Whether the list of works cited is drawn in `state`: a pandoc file in a preview, its
 * bibliography read, and no `suppress-bibliography`. */
function listDrawn(state: EditorState): Loaded | null {
  if (state.facet(dialectFacet) !== 'pandoc') return null;
  if (state.field(viewModeField, false) === 'raw') return null;
  const loaded = state.field(loadedField, false) ?? null;
  return loaded && !loaded.options.suppress ? loaded : null;
}

/**
 * The empty `::: {#refs}` div that the list of works cited is drawn in place of, while the caret is
 * not on it; quarto-div.ts draws no chip for it then.
 */
export function refsDivDrawn(state: EditorState): Div | null {
  if (!listDrawn(state)) return null;
  const div = emptyRefsDiv(state.doc);
  return div && !revealsLines(state, div.open, div.close) ? div : null;
}

/** Whether a transaction may change where or whether the list is drawn, or what the citations
 * print: the bibliography read, or the included files, whose works it lists too. */
export function listMayChange(tr: Transaction): boolean {
  return tr.effects.some((effect) => effect.is(setBibliography)) || includesChanged(tr);
}

/** The list of works cited, as Quarto prints it: an entry a paragraph, with a hanging indent. */
class ListWidget extends WidgetType {
  readonly references: readonly Reference[];
  readonly title: string | undefined;

  constructor(references: readonly Reference[], title: string | undefined) {
    super();
    this.references = references;
    this.title = title;
  }

  override eq(other: ListWidget): boolean {
    return (
      other.title === this.title &&
      (other.references === this.references ||
        JSON.stringify(other.references) === JSON.stringify(this.references))
    );
  }

  override toDOM(): HTMLElement {
    const list = document.createElement('div');
    list.className = 'rl-refs';
    list.spellcheck = false;
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', this.title ?? 'References');
    if (this.title) {
      const title = document.createElement('div');
      title.className = 'rl-refs-title rl-h2';
      title.textContent = this.title;
      list.append(title);
    }
    for (const reference of this.references) {
      const entry = document.createElement('div');
      entry.className = reference.label ? 'rl-ref rl-ref-numbered' : 'rl-ref';
      entry.dataset['key'] = reference.key;
      entry.setAttribute('role', 'listitem');
      if (reference.label) {
        const label = document.createElement('span');
        label.className = 'rl-ref-label';
        label.textContent = `[${reference.label}]`;
        entry.append(label);
      }
      const body = document.createElement('span');
      body.className = 'rl-ref-body';
      appendRuns(body, reference.runs);
      entry.append(body);
      list.append(entry);
    }
    return list;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/** The list of works cited as drawn, and what it was made from, so that it is made again only
 * when that changes. */
interface ListState {
  deco: DecorationSet;
  /** The bibliography it was printed with, and the works cited, in order. */
  loaded: Loaded | null;
  cited: string;
  references: readonly Reference[];
  /** Whether the caret was on the refs div, which then shows its source. */
  inside: boolean;
}

const NO_LIST: ListState = {
  deco: Decoration.none,
  loaded: null,
  cited: '',
  references: [],
  inside: false,
};

/** Whether the caret is on the empty refs div of `state`. */
function caretOnRefs(state: EditorState): boolean {
  const div = emptyRefsDiv(state.doc);
  return div !== null && revealsLines(state, div.open, div.close);
}

/** The text of the last heading of `doc` before line `before`, without its attributes, or ''. */
function lastHeading(doc: Text, before: number): string {
  for (let n = before; n >= 1; n--) {
    const found = /^#{1,6}[ \t]+(.*?)[ \t]*(?:\{[^}\n]*\})?[ \t]*$/.exec(doc.line(n).text);
    if (found) return found[1] ?? '';
  }
  return '';
}

/**
 * The list of works cited of `state`: in place of an empty `::: {#refs}` div, after one that holds
 * something, or else after the last block, as Quarto prints it. There it has a heading, the front
 * matter's `reference-section-title` or "References", unless the document's last heading already
 * says so. None without a bibliography read, with `suppress-bibliography`, or with nothing to list.
 * The entries are printed again only when the works cited or the bibliography change (`previous`).
 */
function listState(state: EditorState, previous: ListState): ListState {
  const loaded = listDrawn(state);
  if (!loaded) return NO_LIST;
  const { doc } = state;
  // The works its includes cite are listed with its own, as Quarto lists them.
  const keys = citedKeys(state);
  const cited = keys.join(' ');
  const references =
    previous.loaded === loaded && previous.cited === cited
      ? previous.references
      : loaded.api.referenceList(contextOf(loaded, state), keys, loaded.options.nocite);
  const inside = caretOnRefs(state);
  const made = { loaded, cited, references, inside };
  if (references.length === 0) return { ...made, deco: Decoration.none };
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const refs = divsOf(doc).find((div) => div.attributes['id'] === 'refs' && div.close > 0);
  if (refs && (!ledger || doc.line(refs.close).to <= ledger.from)) {
    const widget = new ListWidget(references, loaded.options.title);
    const empty = emptyRefsDiv(doc) === refs;
    if (empty && inside) return { ...made, deco: Decoration.none };
    if (empty) {
      const from = doc.line(refs.open).from;
      const to = doc.line(refs.close).to;
      const deco = Decoration.set([Decoration.replace({ widget, block: true }).range(from, to)]);
      return { ...made, deco };
    }
    const end = doc.line(refs.close).to;
    const deco = Decoration.set([Decoration.widget({ widget, block: true, side: 1 }).range(end)]);
    return { ...made, deco };
  }
  // After the last line with text, before the ledger.
  let last = ledger ? doc.lineAt(ledger.from).number - 1 : doc.lines;
  while (last > 1 && doc.line(last).text.trim() === '') last--;
  last = Math.max(1, last);
  const title = loaded.options.title ?? 'References';
  const heading = lastHeading(doc, last).trim().toLowerCase();
  const said = heading === title.toLowerCase() || heading === 'references';
  const widget = new ListWidget(references, said ? undefined : title);
  const end = doc.line(last).to;
  const deco = Decoration.set([Decoration.widget({ widget, block: true, side: 1 }).range(end)]);
  return { ...made, deco };
}

/** Where the list of works cited is drawn, or null where it isn't. */
function listPosition(state: EditorState): number | null {
  const list = state.field(listField, false);
  if (!list) return null;
  const range = list.deco.iter();
  return range.value ? range.from : null;
}

const listField: StateField<ListState> = StateField.define<ListState>({
  create: (state) => listState(state, NO_LIST),
  update(value, tr) {
    if (
      tr.docChanged ||
      listMayChange(tr) ||
      tr.startState.facet(dialectFacet) !== tr.state.facet(dialectFacet) ||
      tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false)
    ) {
      return listState(tr.state, value);
    }
    // The caret moved: the list changes only as it goes on or off the refs div.
    if (tr.selection && value.loaded && caretOnRefs(tr.state) !== value.inside) {
      return listState(tr.state, value);
    }
    return value;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (list) => list.deco),
    // The caret goes past the list, never into the lines it stands for.
    EditorView.atomicRanges.of((view) => view.state.field(f).deco),
  ],
});

/** The list in the document's own type, an entry a paragraph with a hanging indent, as Quarto's. */
const listTheme = EditorView.baseTheme({
  '.rl-refs': { padding: '0.2em 0 0.4em', cursor: 'text' },
  '.rl-refs-title': { padding: '0.8em 0 0.4em' },
  '.rl-ref': { paddingLeft: '1.5em', textIndent: '-1.5em', margin: '0 0 0.5em' },
  '.rl-ref-numbered': { display: 'flex', gap: '0.5em', paddingLeft: '0', textIndent: '0' },
  // The entry a citation's ⌘-click went to, marked for a moment.
  '.rl-ref-found': { backgroundColor: 'var(--rl-tint)', borderRadius: '4px' },
  '.rl-ref-label': { flex: '0 0 2.2em', color: 'var(--rl-ink-2)' },
});

/** Citations drawn as links in a pandoc file (the look is quarto-refs.ts's), and the list. */
export function quartoCites(): Extension {
  return [loadedField, field, listField, listTheme, bibliographyLoader];
}
