// Cross-references as links (docs/research/quarto.md, decision 3): `@fig-plot`, `@tbl-x`, `@eq-x`,
// `@lst-x` and `@sec-x` are drawn as the target's label and number ("Figure 2", or a section's title
// where the file doesn't number sections) in the text's own look, with a fine dotted underline, where
// the target exists in the file, and as Quarto prints one whose target is not in it, in bold with a
// question mark before the label (`?@sec-x`), where it doesn't (#1531). A click puts the caret there,
// which shows the source (as any syntax does); ⌘-click goes to the target and scrolls the whole
// figure, table, equation, listing or section into view (`goToTarget`). The file's labels
// come from `{#fig-x}` attributes (images, tables, divs, headings, equations) and `#| label:` lines
// of chunks, numbered in the order of the document; sections are numbered by their headings, and
// only where the file asks for it (`number-sections: true`), as Quarto does. A file is read once for
// each text it has, and again only when its text changes.

import {
  EditorSelection,
  type EditorState,
  type Extension,
  type Range,
  StateField,
  type Text,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { dialectFacet } from '../dialect.ts';
import { tablesOf } from '../table/model.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { imageResolver } from './image.ts';
import { expansionOf, includesRead, includeTextsField } from './include-texts.ts';
import { mathFacet, mathOf } from './math.ts';
import { printedCitations } from './quarto-cites.ts';
import { type LinkCard, linkCards } from './quarto-hover.ts';
import { outerDoc, outerFacet } from './reading.ts';
import { revealsSource } from './reveal.ts';

/** The kinds of target whose chips are drawn, with the word before the number. */
const KINDS: Readonly<Record<string, string>> = {
  fig: 'Figure',
  tbl: 'Table',
  eq: 'Equation',
  lst: 'Listing',
  sec: 'Section',
};

/** A reference token: `@` and a label of a kind that Quarto numbers (format §3.1, rule 9). */
const TOKEN = /(?<![\w@])@((?:fig|tbl|eq|lst|sec)-[\w][\w:.-]*)(?<![:.-])/g;
const ATTRIBUTE_ID = /\{[^}\n]*?#((?:fig|tbl|eq|lst|sec)-[\w][\w:.-]*)(?<![:.-])[^}\n]*\}/g;
const CHUNK_LABEL = /^#\|\s*label:\s*((?:fig|tbl|eq|lst)-[\w][\w:.-]*)\s*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})[ \t]+\S/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const UNNUMBERED = /\{[^}]*(?:\.unnumbered|\s-)[^}]*\}[ \t]*$/;

/** A target: its label's text, "Figure 2", and where it is in the document: `pos` where it starts, and
 * `end` where the whole of it ends (a figure's line, a table with its caption, an equation, a chunk,
 * a section down to the next heading of its level or above), so that it can be shown whole. */
interface Target {
  text: string;
  pos: number;
  end: number;
  /** Where the label was first written: its attribute block's `{`, or a chunk's `#| label:` line. */
  at: number;
  /** A section is shown from its heading down, as far as the window goes. */
  section?: boolean;
}

/** A reference in the text: where it is, and the label it names. */
export interface Reference {
  from: number;
  to: number;
  label: string;
}

/**
 * Whether the character at `index` of `text` is escaped, as pandoc reads it: an odd number of
 * backslashes just before it (`\@sec-t` is the text "@sec-t", `\\@sec-t` a backslash and a
 * reference).
 */
export function escapedAt(text: string, index: number): boolean {
  let n = 0;
  while (index - 1 - n >= 0 && text[index - 1 - n] === '\\') n++;
  return n % 2 === 1;
}

/** A text with each escaped `@` as the `@` it stands for: `see \\@a` is "see @a". */
export const unescapedAt = (text: string): string =>
  text.replace(/(\\+)@/g, (all, run: string) =>
    run.length % 2 === 1 ? `${run.slice(0, -1)}@` : all,
  );

interface Read {
  targets: Map<string, Target>;
  references: Reference[];
}

const kept = new WeakMap<Text, Read>();

/** `text` with the HTML comments (the markers and the ledger) and inline code blanked, in its place. */
export function blanked(text: string, comment: { open: boolean }): string {
  let out = '';
  let at = 0;
  while (at < text.length) {
    if (comment.open) {
      const end = text.indexOf('-->', at);
      if (end < 0) {
        out += ' '.repeat(text.length - at);
        return out;
      }
      out += ' '.repeat(end + 3 - at);
      at = end + 3;
      comment.open = false;
    } else {
      const start = text.indexOf('<!--', at);
      if (start < 0) {
        out += text.slice(at);
        break;
      }
      out += text.slice(at, start);
      at = start;
      comment.open = true;
    }
  }
  return out.replace(/(`+)[^`]*?\1/g, (span) => ' '.repeat(span.length));
}

function read(doc: Text): Read {
  const known = kept.get(doc);
  if (known) return known;
  const targets = new Map<string, Target>();
  const references: Reference[] = [];
  const counts: Record<string, number> = {};
  const levels = [0, 0, 0, 0, 0, 0];
  const comment = { open: false };
  let code: string | null = null;
  let numbered = false;
  let n = 1;
  if (doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text)) {
    for (let i = 2; i <= doc.lines; i++) {
      const text = doc.line(i).text;
      if (/^(?:---|\.\.\.)[ \t]*$/.test(text)) {
        n = i + 1;
        break;
      }
      if (/^number-sections:\s*true\b/.test(text)) numbered = true;
    }
    // Front matter that is never closed is not front matter.
    if (n === 1) numbered = false;
  }
  const add = (
    label: string,
    text: string,
    pos: number,
    end: number,
    at: number,
    section = false,
  ) => {
    if (!targets.has(label))
      targets.set(label, { text, pos, end, at, ...(section ? { section } : {}) });
  };
  /** The first and last line of the block of text lines that line `at` is in. */
  const blockOf = (at: number): [number, number] => {
    let a = at;
    let b = at;
    while (a > 1 && doc.line(a - 1).text.trim() !== '') a--;
    while (b < doc.lines && doc.line(b + 1).text.trim() !== '') b++;
    return [a, b];
  };
  /** The extent of the target whose attributes are on line `at`: the block of its line, and for a
   * table's caption (`: Caption {#tbl-x}`) the table above it or below it too. */
  const extentOf = (at: number): [number, number] => {
    const [a, b] = blockOf(at);
    let from = doc.line(a).from;
    let to = doc.line(b).to;
    if (/^:/.test(doc.line(a).text)) {
      const above = a - 2 >= 1 && doc.line(a - 1).text.trim() === '' ? a - 2 : 0;
      const below = b + 2 <= doc.lines && doc.line(b + 1).text.trim() === '' ? b + 2 : 0;
      if (above > 0 && doc.line(above).text.includes('|')) from = doc.line(blockOf(above)[0]).from;
      else if (below > 0 && doc.line(below).text.includes('|')) to = doc.line(blockOf(below)[1]).to;
    }
    return [from, to];
  };
  const sections: { target: Target; depth: number }[] = [];
  let chunkFrom = 0;
  const chunkTargets: Target[] = [];
  const next = (kind: string) => (counts[kind] = (counts[kind] ?? 0) + 1);
  for (; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = blanked(line.text, comment);
    // A fence is read from the line as written: the inline code that `blanked` looks for would eat it.
    const fence = FENCE.exec(line.text);
    if (code !== null) {
      if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) {
        code = null;
        // The chunk ends with its closing fence: the whole chunk is what its target shows.
        for (const target of chunkTargets.splice(0)) target.end = line.to;
      } else {
        const chunk = CHUNK_LABEL.exec(line.text);
        if (chunk?.[1]) {
          const kind = chunk[1].slice(0, chunk[1].indexOf('-'));
          add(chunk[1], `${KINDS[kind]} ${next(kind)}`, chunkFrom, doc.length, line.from);
          const made = targets.get(chunk[1]);
          if (made && made.pos === chunkFrom) chunkTargets.push(made);
        }
      }
      continue;
    }
    if (fence?.[1]) {
      code = fence[1];
      chunkFrom = line.from;
      continue;
    }
    // A heading, by `#`s or by its underline; the underline's line is no heading of its own.
    let depth = -1;
    const heading = HEADING.exec(text);
    if (heading?.[1]) depth = heading[1].length - 1;
    else if (text.trim() !== '' && n < doc.lines) {
      const under = SETEXT.exec(doc.line(n + 1).text);
      if (under?.[1]) depth = under[1].startsWith('=') ? 0 : 1;
    }
    let sectionNumber = '';
    if (depth >= 0 && numbered && !UNNUMBERED.test(text)) {
      levels[depth] = (levels[depth] ?? 0) + 1;
      for (let i = depth + 1; i < levels.length; i++) levels[i] = 0;
      sectionNumber = levels.slice(0, depth + 1).join('.');
    }
    for (const found of text.matchAll(ATTRIBUTE_ID)) {
      const label = found[1] ?? '';
      const kind = label.slice(0, label.indexOf('-'));
      if (kind === 'sec') {
        // A section is its number where the file numbers them, and else its title.
        const title = text
          .replace(/^#{1,6}[ \t]+/, '')
          .replace(/[ \t]*\{[^}]*\}[ \t]*$/, '')
          .trim();
        const named = sectionNumber !== '' ? `Section ${sectionNumber}` : title;
        if (named !== '') {
          add(label, named, line.from, doc.length, line.from + (found.index ?? 0), true);
          const made = targets.get(label);
          if (made && made.pos === line.from && depth >= 0) sections.push({ target: made, depth });
        }
      } else {
        const [from, to] = extentOf(n);
        add(label, `${KINDS[kind]} ${next(kind)}`, from, to, line.from + (found.index ?? 0));
      }
    }
    if (text.includes('@')) {
      for (const found of text.matchAll(TOKEN)) {
        // An escaped `\@sec-t` is the text "@sec-t", no reference.
        if (escapedAt(text, found.index)) continue;
        const from = line.from + found.index;
        references.push({ from, to: from + found[0].length, label: found[1] ?? '' });
      }
    }
  }
  // A section runs to the heading that is of its level or above, or to the end of the document. (A
  // heading without an id of its own still ends it, so the headings are read again.)
  const heads: { from: number; depth: number }[] = [];
  let inCode: string | null = null;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const fence = FENCE.exec(line.text);
    if (inCode !== null) {
      if (fence?.[1] && fence[1][0] === inCode[0] && fence[1].length >= inCode.length)
        inCode = null;
      continue;
    }
    if (fence?.[1]) {
      inCode = fence[1];
      continue;
    }
    const heading = HEADING.exec(line.text);
    if (heading?.[1]) heads.push({ from: line.from, depth: heading[1].length - 1 });
  }
  for (const { target, depth } of sections) {
    const after = heads.find((head) => head.from > target.pos && head.depth <= depth);
    target.end = after ? after.from - 1 : doc.length;
  }
  const made = { targets, references };
  kept.set(doc, made);
  return made;
}

/** The targets of a document by their label (`fig-plot`), the first of each label. */
export function targetsOf(doc: Text): Map<string, Target> {
  return read(doc).targets;
}

/** The references of a document (`@fig-plot`), in order, with the label each names. */
export function referencesOf(doc: Text): readonly Reference[] {
  return read(doc).references;
}

/**
 * Takes the caret to `target` and scrolls the whole of it into view: a figure, a table with its
 * caption, an equation or a chunk as far as the window holds it, and a section from its heading down.
 */
function goToTarget(view: EditorView, target: Pick<Target, 'pos' | 'end' | 'section'>): void {
  const end = Math.min(Math.max(target.end, target.pos), view.state.doc.length);
  view.dispatch({
    selection: { anchor: target.pos },
    effects: EditorView.scrollIntoView(EditorSelection.range(target.pos, end), {
      y: target.section ? 'start' : 'nearest',
      yMargin: 24,
    }),
  });
  // (After the update: the focus moves the browser's own selection, which the view reads back.)
  queueMicrotask(() => view.focus());
}

/**
 * The press of a reference or a citation drawn as a link: a click puts the caret at the end of the
 * token, which shows its source; ⌘-click (Ctrl on other systems) goes to `go`, if the link has a place
 * to go to. Another press (a right-click, or with Shift or Alt) is left to the editor.
 */
export function pressLink(
  view: EditorView,
  event: MouseEvent,
  token: HTMLElement,
  length: number,
  go: (() => void) | null,
): void {
  if (event.button !== 0 || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (event.metaKey || event.ctrlKey) {
    go?.();
    return;
  }
  const from = view.posAtDOM(token);
  view.dispatch({ selection: { anchor: from + length } });
  view.focus();
}

/**
 * Text of the document's source as a card says it, as the preview draws it: no markers, comments or
 * attributes, the inline marks' characters gone, a link as its text, a reference as its label and a
 * citation as the chips print it.
 */
function said(state: EditorState, text: string): string {
  const { targets } = read(state.doc);
  const plain = blanked(text, { open: false })
    .replace(/[ \t]*\{[^}\n]*\}[ \t]*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(TOKEN, (whole, label: string, at: number, all: string) =>
      escapedAt(all, at) ? whole : (targets.get(label)?.text ?? whole),
    )
    .replace(/(\*\*|__|\*|_|~~|`)(?=\S)(.+?)(?<=\S)\1/g, '$2');
  return printedCitations(state, plain).replace(/\s+/g, ' ').trim();
}

/** The most of a section's first paragraph a card shows. */
const SECTION_TEXT = 240;

/** How many body rows, and how many columns, of a table a card shows (#1584). */
const CARD_ROWS = 3;
const CARD_COLUMNS = 5;

/**
 * A table cell's text as the table draws it, for a card: no marker of a change, no mark of emphasis or
 * a link, a link as its text, and code and a formula as written, without their marks.
 */
function cellText(written: string): string {
  return written
    .split(/(`+[^`]*?`+)/)
    .map((part, i) =>
      i % 2 === 1
        ? part.replace(/^`+|`+$/g, '')
        : part
            .replace(/<!--[^]*?-->/g, '')
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/(\*\*|__|\*|_|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
            .replace(/\\([!-/:-@[-`{-~])/g, '$1')
            .replace(/\$(\S(?:[^$]*\S)?)\$/g, '$1'),
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The first rows of the table a target is the caption of, as a small grid for its card: the header
 * and the first body rows, each cell's text, a column's alignment kept, and how many rows are left
 * out. Null where the target holds no table of this document (an include's, for one).
 */
function tableGrid(state: EditorState, target: Pick<Target, 'pos' | 'end'>): HTMLElement | null {
  const table = tablesOf(state).find(
    (each) => each.from >= target.pos && each.to <= target.end + 1,
  );
  if (!table || table.rows.length === 0) return null;
  const columns = Math.min(table.columns, CARD_COLUMNS);
  const wrap = document.createElement('div');
  const grid = document.createElement('table');
  grid.className = 'rl-xref-card-table';
  const shown = table.rows.slice(0, 1 + CARD_ROWS);
  for (const row of shown) {
    const line = grid.insertRow();
    for (let col = 0; col < columns; col++) {
      const cell = row.cells[col];
      const text =
        cell && !cell.missing ? cellText(state.sliceDoc(cell.textFrom, cell.textTo)) : '';
      const box = document.createElement(row.header ? 'th' : 'td');
      box.textContent = text;
      const align = table.aligns[col];
      if (align) box.style.textAlign = align;
      line.append(box);
    }
  }
  wrap.append(grid);
  const left = table.rows.length - shown.length;
  if (left > 0 || table.columns > columns) {
    const more = document.createElement('div');
    more.className = 'rl-xref-card-more';
    const parts = [];
    if (table.columns > columns)
      parts.push(
        `${table.columns - columns} more column${table.columns - columns === 1 ? '' : 's'}`,
      );
    if (left > 0) parts.push(`${left} more row${left === 1 ? '' : 's'}`);
    more.textContent = `… ${parts.join(' and ')}`;
    wrap.append(more);
  }
  return wrap;
}

/**
 * The card of a cross-reference (quarto-hover.ts), as Quarto's `crossrefs-hover` shows its target: a
 * section's heading and the start of its first paragraph, a figure's picture and caption, a table's
 * caption, and an equation drawn.
 */
function targetCard(view: EditorView, target: Target): LinkCard {
  const { state } = view;
  const { doc } = state;
  const body = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'rl-xref-card-title';
  body.append(title);
  const text = (content: string) => {
    const line = document.createElement('div');
    line.className = 'rl-xref-card-text';
    line.textContent = content;
    body.append(line);
  };
  const start = doc.lineAt(target.pos);
  if (target.section) {
    const heading = said(state, start.text.replace(/^#{1,6}[ \t]+/, ''));
    title.textContent = /^Section \d/.test(target.text) ? `${target.text} ${heading}` : heading;
    // The first paragraph under the heading.
    const lines: string[] = [];
    for (let n = start.number + 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      if (line.from > target.end) break;
      if (line.text.trim() === '') {
        if (lines.length > 0) break;
        continue;
      }
      if (/^(?:#{1,6}[ \t]|:::|```|~~~|\$\$|<!--)/.test(line.text) && lines.length === 0) break;
      lines.push(line.text);
    }
    const first = said(state, lines.join(' '));
    if (first) {
      // Cut at a word, never inside one.
      const cut = first.slice(0, SECTION_TEXT + 1).replace(/\s+\S*$/, '');
      text(first.length > SECTION_TEXT ? `${cut}…` : first);
    }
    return { body, goes: true };
  }
  const source = doc.sliceString(target.pos, Math.min(target.end, target.pos + 20_000));
  const figure = /!\[([^\]]*)\]\(<?([^)\s>]+)>?[^)]*\)/.exec(source);
  const caption = /^:[ \t]*(.*\S)[ \t]*\{[^}\n]*\}[ \t]*$/m.exec(source);
  const formula = mathOf(doc).find((each) => each.from >= target.pos && each.to <= target.end);
  if (target.text.startsWith('Figure') && figure) {
    const url = state.facet(imageResolver)?.(figure[2] ?? '') ?? null;
    if (url) {
      const image = document.createElement('img');
      image.className = 'rl-xref-card-image';
      image.src = url;
      image.alt = said(state, figure[1] ?? '');
      body.insertBefore(image, title);
    }
    const words = said(state, figure[1] ?? '');
    title.textContent = words ? `${target.text}: ${words}` : target.text;
  } else if (target.text.startsWith('Equation') && formula) {
    title.textContent = target.text;
    const drawn = document.createElement('div');
    drawn.className = 'rl-xref-card-math rl-xref-card-tex';
    drawn.textContent = formula.tex;
    body.append(drawn);
    // Drawn as the document draws it, once the engine is there; its source until then.
    state
      .facet(mathFacet)?.()
      .then((engine) => {
        drawn.innerHTML = engine.renderToString(formula.tex, {
          displayMode: true,
          throwOnError: false,
        });
        drawn.classList.remove('rl-xref-card-tex');
      })
      .catch(() => {});
  } else {
    const words = caption ? said(state, caption[1] ?? '') : '';
    title.textContent = words ? `${target.text}: ${words}` : target.text;
    // A table's first rows, as the figure's picture and the equation's formula are shown (#1584).
    const grid = target.text.startsWith('Table') ? tableGrid(state, target) : null;
    if (grid) body.append(grid);
  }
  return { body, goes: true };
}

class RefWidget extends WidgetType {
  readonly text: string;
  readonly target: Target;
  readonly length: number;

  constructor(text: string, target: Target, length: number) {
    super();
    this.text = text;
    this.target = target;
    this.length = length;
  }

  override eq(other: RefWidget): boolean {
    return (
      other.text === this.text &&
      other.target.pos === this.target.pos &&
      other.target.end === this.target.end &&
      other.length === this.length
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const link = document.createElement('span');
    link.className = 'rl-xref';
    link.textContent = this.text;
    // What it points to shows on hover (quarto-hover.ts).
    const target = this.target;
    linkCards.set(link, (shown) => targetCard(shown, target));
    link.setAttribute('role', 'link');
    link.setAttribute('aria-label', `${this.text}. Click to edit, Command-click to go to it`);
    link.addEventListener('mousedown', (event) =>
      pressLink(view, event, link, this.length, () => goToTarget(view, this.target)),
    );
    return link;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown';
  }
}

/** What a reference with no target says on hover: where it is not. */
const missingTarget = (label: string) => `The target “${label}” isn’t in this file.`;

/** The card of a reference with no target: that it is not in this file, and nowhere to go. */
function missingCard(label: string): LinkCard {
  const body = document.createElement('div');
  const line = document.createElement('div');
  line.className = 'rl-xref-card-text';
  line.textContent = missingTarget(label);
  body.append(line);
  return { body, goes: false };
}

/**
 * A reference whose label no target of the file has, as Quarto prints it: in bold, with a question
 * mark before the label (`?@sec-methods`), which is what a part of a document says of the targets
 * that are in the document that includes it (#1531).
 */
class MissingRefWidget extends WidgetType {
  readonly label: string;
  /** What it prints. */
  readonly text: string;
  readonly length: number;

  constructor(label: string, length: number) {
    super();
    this.label = label;
    this.text = `?@${label}`;
    this.length = length;
  }

  override eq(other: MissingRefWidget): boolean {
    return other.label === this.label && other.length === this.length;
  }

  override toDOM(view: EditorView): HTMLElement {
    const link = document.createElement('span');
    link.className = 'rl-xref rl-xref-missing';
    // A label is no word to check the spelling of.
    link.spellcheck = false;
    const printed = document.createElement('strong');
    printed.textContent = this.text;
    link.append(printed);
    const label = this.label;
    linkCards.set(link, () => missingCard(label));
    link.setAttribute('role', 'link');
    // As the citation that has no entry reads: what is printed, then what a click does; why it is
    // missing is the description.
    link.setAttribute('aria-label', `${this.text}. Click to edit`);
    link.setAttribute('aria-description', missingTarget(label));
    link.addEventListener('mousedown', (event) => pressLink(view, event, link, this.length, null));
    return link;
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown';
  }
}

const mapped = new WeakMap<Text, Map<string, Target>>();

/**
 * The targets the references of `state` reach: the whole document's, its includes' among them,
 * numbered as Quarto numbers them (include-texts.ts). In the document itself each is where it is
 * in the document, an included one at its include line; in a reading view, places are the outer
 * document's and only the label counts.
 */
function targetsIn(state: EditorState): Map<string, Target> {
  if (state.facet(outerFacet)) return read(outerDoc(state)).targets;
  const expansion = expansionOf(state);
  if (!expansion) return read(state.doc).targets;
  const known = mapped.get(expansion.doc);
  if (known) return known;
  const targets = new Map<string, Target>();
  for (const [label, target] of read(expansion.doc).targets) {
    targets.set(label, {
      ...target,
      pos: expansion.toDocument(target.pos),
      end: expansion.toDocument(target.end),
      at: expansion.toDocument(target.at),
    });
  }
  mapped.set(expansion.doc, targets);
  return targets;
}

/**
 * The label that the references of `state` print for the target `id`, "Figure 2": numbered as
 * Quarto numbers it, across the document's includes. Undefined where the document has no such target.
 * With `at`, the place of the attribute block that carries the id, it is undefined for a duplicate:
 * a later block that repeats an id, which Quarto warns of and the references don't reach, they
 * reach the first. (In a reading view the places are the outer document's, and only the label counts.)
 */
export function labelOf(state: EditorState, id: string, at?: number): string | undefined {
  const target = targetsIn(state).get(id);
  if (!target) return undefined;
  if (at !== undefined && !state.facet(outerFacet) && target.at !== at) return undefined;
  return target.text;
}

/** The chips of the references in `state`; none outside a pandoc file or in Plain. */
export function refDecorations(state: EditorState): DecorationSet {
  if (state.facet(dialectFacet) !== 'pandoc') return Decoration.none;
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const { references } = read(state.doc);
  if (references.length === 0) return Decoration.none;
  const targets = targetsIn(state);
  // A reference that no target answers is called missing only where every file that could hold the
  // target has been read, and not in a reading view, whose targets are the outer document's (#1531).
  const mayBeMissing = !state.facet(outerFacet) && includesRead(state);
  if (targets.size === 0 && !mayBeMissing) return Decoration.none;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const ranges: Range<Decoration>[] = [];
  for (const { from, to, label } of references) {
    const target = targets.get(label);
    if (!target && !mayBeMissing) continue;
    if (ledger && from >= ledger.from) break;
    if (revealsSource(state, from, to)) continue;
    const widget = target
      ? new RefWidget(target.text, target, to - from)
      : new MissingRefWidget(label, to - from);
    ranges.push(Decoration.replace({ widget }).range(from, to));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define<DecorationSet>({
  create: (state) => refDecorations(state),
  update: (value, tr) =>
    tr.docChanged ||
    tr.selection !== undefined ||
    tr.startState.facet(dialectFacet) !== tr.state.facet(dialectFacet) ||
    tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false) ||
    tr.startState.field(includeTextsField, false) !== tr.state.field(includeTextsField, false)
      ? refDecorations(tr.state)
      : value,
  provide: (f) => [
    EditorView.decorations.from(f),
    EditorView.atomicRanges.of((v) => v.state.field(f)),
  ],
});

/** A link in the text's own look: a fine dotted underline and nothing else. */
const theme = EditorView.baseTheme({
  '.rl-xref, .rl-cite': {
    textDecoration: 'underline dotted',
    textDecorationColor: 'var(--rl-ink-3)',
    textDecorationThickness: '1px',
    textUnderlineOffset: '0.2em',
  },
  '.rl-xref:hover, .rl-cite:hover': { textDecorationColor: 'var(--rl-ink-2)' },
});

/** Cross-references drawn as links in a pandoc file. */
export function quartoRefs(): Extension {
  return [field, theme];
}
