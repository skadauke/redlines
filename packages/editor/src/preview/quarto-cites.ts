// Citations as links (docs/research/quarto.md, Q9 and decision 3): `[@smith2020]`, `[@a; @b, p. 4]`
// and a narrative `@smith2020` are drawn as the cited keys, in the text's own look with a fine dotted
// underline, the way the cross-references of quarto-refs.ts are, and with no bibliography to read,
// nothing else is claimed: the text says what was cited, not who wrote it. A click puts the caret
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
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { Bibliography, Context, Entry, Item } from '@redlines/citations';
import type { BibliographyTrouble } from '../api.ts';
import { dialectFacet } from '../dialect.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { blanked, pressLink } from './quarto-refs.ts';
import { outerDoc, outerFacet, rootState } from './reading.ts';
import { includeFacet } from './quarto-include.ts';

/** The kinds of label that Quarto numbers: a key that starts with one is a cross-reference. */
const XREF = /^(?:fig|tbl|sec|eq|lst|thm|lem|cor|prp|cnj|def|exm|exr|nte|tip|wrn|cau|imp)-/;
/** A bracket of citations, `[@a; @b, p. 4]` or `[-@a]` (pandoc), with its keys. */
const BRACKET = /\[(?=[^\][\n]*-?@)[^\][\n]*\]/g;
/** A citation key: pandoc's characters, as quarto-refs.ts and the format's rule 9 have them. */
const KEY = /(?<![\w@])-?@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])/g;
const NARRATIVE = /(?<![\w@\]])@([\w][\w:.#$%&+?<>~/-]*)(?<![:.#$%&+?<>~/-])/g;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

/** A citation in the text: where it is, and the keys it cites. */
interface Citation {
  from: number;
  to: number;
  keys: string[];
  /** What the chip says: the keys, with a locator after the key it belongs to. */
  text: string;
  /** The works cited and how, for the bibliography to print; none for a narrative one's. */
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
    const found = [...part.matchAll(KEY)];
    const last = found.at(-1);
    if (!last) continue;
    const named = found.map((each) => each[1] ?? '');
    keys.push(...named);
    const locator = part.slice((last.index ?? 0) + last[0].length).trim();
    const said = named.join(', ');
    parts.push(locator === '' ? said : `${said} ${locator.replace(/^,\s*/, '')}`);
    for (const each of found) {
      items.push({
        key: each[1] ?? '',
        prefix: each === found[0] ? part.slice(0, each.index ?? 0).trim() : '',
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
      spans.push({ from: bracket.index, to: end });
      // A bracket that a `(`, `{` or `[` follows is a link or a span.
      if (/^[({[]/.test(whole.slice(end, end + 1)) || !plain(bracket.index, end)) continue;
      const said = bracketText(bracket[0]);
      if (said) found.push({ from: line.from + bracket.index, to: line.from + end, ...said });
    }
    for (const key of whole.matchAll(NARRATIVE)) {
      const from = key.index;
      const to = from + key[0].length;
      if (XREF.test(key[1] ?? '') || !plain(from, to)) continue;
      if (spans.some((span) => from >= span.from && to <= span.to)) continue;
      // Not in an address or an autolink.
      const word =
        whole
          .slice(Math.max(0, from - 120), from)
          .split(/\s/)
          .at(-1) ?? '';
      if (/[/<]$/.test(word) || /:\/\/|\]\(/.test(word)) continue;
      found.push({
        from: line.from + from,
        to: line.from + to,
        keys: [key[1] ?? ''],
        text: key[1] ?? '',
        narrative: true,
      });
    }
  }
  found.sort((a, b) => a.from - b.from);
  kept.set(doc, found);
  return found;
}

/** The citations of a document, in order. */
export function citationsOf(doc: Text): readonly Citation[] {
  return read(doc);
}

/** The bibliography a document's front matter names, read, and what formats with it. */
interface Loaded {
  /** What it was read from, so that the same files are not read into a new value. */
  stamp: string;
  context: (cited: string[]) => Context;
  api: Pick<typeof import('@redlines/citations'), 'formatBracket' | 'formatNarrative'>;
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

class CiteWidget extends WidgetType {
  readonly text: string;
  readonly length: number;
  readonly keys: string;

  constructor(text: string, length: number, keys: string) {
    super();
    this.text = text;
    this.length = length;
    this.keys = keys;
  }

  override eq(other: CiteWidget): boolean {
    return other.text === this.text && other.length === this.length && other.keys === this.keys;
  }

  override toDOM(view: EditorView): HTMLElement {
    const link = document.createElement('span');
    link.className = 'rl-cite';
    link.textContent = this.text;
    link.setAttribute('role', 'link');
    link.setAttribute('aria-label', `Citation: ${this.text}. Click to edit`);
    // The keys, where the chip says the authors.
    if (this.keys !== this.text) link.title = this.keys;
    // (No bibliography entry to go to yet: ⌘-click does nothing more than a click's caret.)
    link.addEventListener('mousedown', (event) => pressLink(view, event, link, this.length, null));
    return link;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown';
  }
}

/** The chips of the citations in `state`; none outside a pandoc file or in Plain. */
function citeDecorations(state: EditorState): DecorationSet {
  if (state.facet(dialectFacet) !== 'pandoc') return Decoration.none;
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const citations = read(state.doc);
  if (citations.length === 0) return Decoration.none;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  // A reading view prints with the document's bibliography, read once there.
  const loaded = rootState(state).field(loadedField, false) ?? null;
  const context = loaded?.context(citations.flatMap((citation) => citation.keys));
  /** What the bibliography prints of a citation; undefined where it has no such work. */
  const printed = (citation: Citation): string | undefined => {
    if (!loaded || !context) return undefined;
    if (citation.narrative) return loaded.api.formatNarrative(citation.keys[0] ?? '', context);
    return citation.items ? loaded.api.formatBracket(citation.items, context) : undefined;
  };
  const ranges: Range<Decoration>[] = [];
  for (const citation of citations) {
    const { from, to } = citation;
    if (ledger && from >= ledger.from) break;
    if (state.selection.ranges.some((range) => range.from <= to && range.to >= from)) continue;
    const widget = new CiteWidget(printed(citation) ?? citation.text, to - from, citation.text);
    ranges.push(Decoration.replace({ widget }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define<DecorationSet>({
  create: (state) => citeDecorations(state),
  update: (value, tr) =>
    tr.docChanged ||
    tr.selection !== undefined ||
    tr.effects.some((effect) => effect.is(setBibliography)) ||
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
        const named = JSON.stringify(refs);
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
        const loaded: Loaded | null =
          bib.size === 0
            ? null
            : { stamp: named, api, context: (cited) => api.makeContext(bib, style, cited) };
        view.dispatch({ effects: setBibliography.of(loaded) });
      } catch {
        if (token === this.token) this.clear();
      }
    }
  },
);

/** What the document's bibliography was read from, which a drawing of its parts follows: '' for none. */
export function bibliographyStamp(state: EditorState): string {
  return rootState(state).field(loadedField, false)?.stamp ?? '';
}

/** Citations drawn as links in a pandoc file (the look is quarto-refs.ts's). */
export function quartoCites(): Extension {
  return [loadedField, field, bibliographyLoader];
}
