// Math (#1173): `$x^2$` inline and `$$ E = mc^2 $$` as a display, drawn as MathML in a Markdown or a
// Quarto file (GitHub draws both too). The source shows while the caret is in it, as any syntax
// does. The reading follows pandoc: an opening `$` has no space after it, a closing `$` none before
// it and no digit after it, so "costs $5 and $6" is no math; `\$` is a dollar; code (a fence, a code
// span), front matter, a comment marker and the ledger are text. A display that stands alone across
// lines (`$$` on a line, the formula, `$$` on a line) is a block; a display with a Quarto label
// after it (`{#eq-mass}`) takes the equation's number.
//
// The engine is the host's to load (`EditorOptions.math`, Temml in the app, which writes MathML that
// the web view draws with no fonts of its own), so that a page that doesn't (the website's embed)
// never holds it, and a document with no math never loads it. Until it is loaded, the source shows.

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
import { htmlBlockStart } from '@redlines/format';
import type { MarkdownDialect } from '../api.ts';
import { wholeBlocks } from '../block-selection.ts';
import { dialectFacet } from '../dialect.ts';
import { parsedField, viewModeField } from '../tracked/field.ts';
import { leadAt, pressToSource, sourcePresses } from './press-source.ts';
import { blanked, targetsOf } from './quarto-refs.ts';
import { includeTextsField } from './include-texts.ts';
import { outerDoc } from './reading.ts';
import { revealsSource } from './reveal.ts';

/** What the host gives to draw math: TeX in, MathML out. */
export interface MathEngine {
  renderToString(tex: string, options?: { displayMode?: boolean; throwOnError?: boolean }): string;
}

/** The host's way to load the engine; without it the source stays. */
export const mathFacet = Facet.define<
  () => Promise<MathEngine>,
  (() => Promise<MathEngine>) | null
>({ combine: (values) => values[0] ?? null });

/** A formula in the text. */
export interface MathRange {
  from: number;
  to: number;
  tex: string;
  display: boolean;
  /** A display that fills its lines: drawn as a block. */
  block: boolean;
  /** The Quarto label after a display (`eq-mass`), which numbers it. */
  label?: string;
}

const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const ATTRIBUTE = /^[ \t]*\{[^}\n]*#(eq-[\w][\w:.-]*)[^}\n]*\}/;
const kept = { gfm: new WeakMap<Text, MathRange[]>(), pandoc: new WeakMap<Text, MathRange[]>() };

/** The index of the unescaped `$$` at or after `from`, or -1. */
function closingDisplay(text: string, from: number): number {
  for (let i = from; i < text.length - 1; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$' && text[i + 1] === '$') return i;
  }
  return -1;
}

/** The index of the `$` that closes an inline formula opened before `from`, or -1. */
function closingInline(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === '$') {
      // No space before it, no digit after it; a `$$` is not a close.
      if (/\s/.test(text[i - 1] ?? ' ') || text[i + 1] === '$' || /\d/.test(text[i + 1] ?? '')) {
        return -1;
      }
      return i;
    }
  }
  return -1;
}

/** A line indented as code is: four spaces, or a tab. */
const INDENTED = /^(?: {4}|\t| {1,3}\t)/;
/** A list item's first line. */
const ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** CommonMark's attribute of a tag (§6.6): a quoted or unquoted value may hold a `$`. */
const ATTRIBUTE_OF_TAG = String.raw`(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?)`;
/**
 * What in a line is no prose, where a dollar is no formula's (#1965): a link's or a picture's
 * destination and title (a picture's alt text is its caption, drawn with its formulas), an autolink, a bare address, a tag (as CommonMark
 * reads one: `$x<y$ and $z>w$` holds none), and a link reference's definition.
 */
const NOT_PROSE = new RegExp(
  [
    String.raw`\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)`,
    String.raw`<[A-Za-z][\w+.-]*:[^\s<>]*>`,
    String.raw`<[^\s<>@]+@[^\s<>]+>`,
    String.raw`(?:https?:\/\/|www\.)[^\s<]*`,
    String.raw`<[A-Za-z][A-Za-z0-9-]*${ATTRIBUTE_OF_TAG}*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>`,
    String.raw`^ {0,3}\[[^\]]+\]:.*`,
  ].join('|'),
  'g',
);

/**
 * The stretches of a line that are no prose. The dollars are read first, and a formula that starts
 * or ends in one is none: a stretch never reaches into a formula that is outside it.
 */
function notProse(text: string): { from: number; to: number }[] {
  if (!text.includes('$')) return [];
  return [...text.matchAll(NOT_PROSE)].map((found) => ({
    from: found.index,
    to: found.index + found[0].length,
  }));
}

/**
 * The formulas of `doc`. In GitHub's dialect an HTML block is HTML, where a dollar is text; pandoc
 * reads the Markdown inside it (`markdown_in_html_blocks`), math too.
 */
function read(doc: Text, dialect: MarkdownDialect = 'gfm'): MathRange[] {
  const known = kept[dialect].get(doc);
  if (known) return known;
  const found: MathRange[] = [];
  const comment = { open: false };
  let code: string | null = null;
  let n = 1;
  if (doc.lines > 1 && /^---[ \t]*$/.test(doc.line(1).text)) {
    for (let i = 2; i <= doc.lines; i++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(i).text)) {
        n = i + 1;
        break;
      }
    }
  }
  // Where the lines are: in an indented code block, in an HTML block (until its end: a blank line,
  // null, or a closing tag), in a list (whose indented lines are its items' paragraphs; code in an
  // item or a quote, indented past its text, is still read as text: the container's indent isn't
  // counted), and whether the line before was blank.
  let indented = false;
  let html: RegExp | null | undefined;
  let list = false;
  let afterBlank = true;
  for (; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = blanked(line.text, comment);
    const fence = FENCE.exec(line.text);
    const blank = line.text.trim() === '';
    const wasBlank = afterBlank;
    afterBlank = blank;
    if (code !== null) {
      if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) code = null;
      continue;
    }
    if (html !== undefined) {
      if (html === null ? blank : html.test(line.text)) html = undefined;
      continue;
    }
    if (indented) {
      if (blank || INDENTED.test(line.text)) continue;
      indented = false;
    }
    if (blank) continue;
    if (INDENTED.test(line.text)) {
      // Code only where a paragraph doesn't go on and no list holds it.
      if (wasBlank && !list) {
        indented = true;
        continue;
      }
    } else if (ITEM.test(line.text)) list = true;
    else if (wasBlank) list = false;
    // An HTML block, as CommonMark starts one (a comment is read apart, as Redlines' markers are).
    const opens =
      dialect === 'gfm' && !/^ {0,3}<!--/.test(line.text)
        ? htmlBlockStart(line.text, !wasBlank)
        : undefined;
    if (opens !== undefined) {
      if (opens === null || !opens.test(line.text)) html = opens;
      continue;
    }
    if (fence?.[1]) {
      code = fence[1];
      continue;
    }
    if (!text.includes('$')) continue;
    // A display across lines: `$$` alone on a line, the formula, `$$` (and a label) on a line.
    if (/^\s*\$\$\s*$/.test(text) && line.text === text) {
      for (let m = n + 1; m <= Math.min(doc.lines, n + 200); m++) {
        const close = doc.line(m);
        if (blanked(close.text, { open: false }) !== close.text) break;
        const done = /^\s*\$\$[ \t]*(\{[^}\n]*\})?[ \t]*$/.exec(close.text);
        if (!done) continue;
        const tex = doc.sliceString(line.to + 1, close.from - 1).trim();
        const label = ATTRIBUTE.exec(done[1] ?? '')?.[1];
        if (tex) {
          found.push({
            from: line.from,
            to: close.to,
            tex,
            display: true,
            block: true,
            ...(label ? { label } : {}),
          });
          n = m;
        }
        break;
      }
      continue;
    }
    // Formulas inside a line: none that starts or ends where the line is no prose.
    const plain = (from: number, to: number) => line.text.slice(from, to) === text.slice(from, to);
    const away = notProse(text);
    const inProse = (open: number, close: number) =>
      !away.some(
        (part) => (open >= part.from && open < part.to) || (close >= part.from && close < part.to),
      );
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] !== '$') continue;
      if (text[i + 1] === '$') {
        const close = closingDisplay(text, i + 2);
        const tex = close < 0 ? '' : text.slice(i + 2, close).trim();
        if (close < 0 || !tex || !plain(i, close + 2) || !inProse(i, close + 1)) {
          i += 1;
          continue;
        }
        let to = close + 2;
        const label = ATTRIBUTE.exec(text.slice(to));
        if (label && plain(to, to + label[0].length)) to += label[0].length;
        const whole = text.slice(0, i).trim() === '' && text.slice(to).trim() === '';
        found.push({
          from: line.from + i,
          to: line.from + to,
          tex,
          display: true,
          block: whole,
          ...(label?.[1] ? { label: label[1] } : {}),
        });
        i = to - 1;
        continue;
      }
      if (/[\s$]/.test(text[i + 1] ?? ' ')) continue;
      const close = closingInline(text, i + 1);
      if (close < 0 || !plain(i, close + 1) || !inProse(i, close)) continue;
      found.push({
        from: line.from + i,
        to: line.from + close + 1,
        tex: text.slice(i + 1, close),
        display: false,
        block: false,
      });
      i = close;
    }
  }
  kept[dialect].set(doc, found);
  return found;
}

/** The formulas of a document, in order. */
export function mathOf(doc: Text, dialect: MarkdownDialect = 'gfm'): readonly MathRange[] {
  return read(doc, dialect);
}

const setEngine = StateEffect.define<MathEngine | null>();

/** The height of a line of the text, from the view: a display not drawn yet is counted from it. */
const setLine = StateEffect.define<number>();

const lineField = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setLine)) return effect.value;
    return value;
  },
});

/** What a display not drawn yet is counted at, before CodeMirror measures it (#1972): in lines
 * of the text, so that it follows the text's size, a fraction, root, sum or matrix taller than a
 * line, each row of an aligned display another, and its padding (0.4em above and below) half a
 * line. 48 px until the line is known. */
export function displayEstimate(tex: string, line: number): number {
  if (!(line > 0)) return 48;
  const tall = /\\(?:[dt]?frac|over\b|binom|sqrt|sum|int|oint|prod|lim|begin)/.test(tex);
  const rows = 1 + (tex.match(/\\\\/g)?.length ?? 0);
  return Math.round(line * (0.5 + rows * (tall ? 1.75 : 1)));
}

/** The widget that drew each formula's box, so that one only counted another keeps the box. */
const drawnBy = new WeakMap<HTMLElement, MathWidget>();

const engineField = StateField.define<MathEngine | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setEngine)) return effect.value;
    return value;
  },
});

/** The engine the host has loaded for `state`, or null until it has (or when it has none). */
export function loadedMathEngine(state: EditorState): MathEngine | null {
  return state.field(engineField, false) ?? null;
}

class MathWidget extends WidgetType {
  readonly range: MathRange;
  readonly engine: MathEngine;
  readonly number: string | undefined;
  /** A display in a block of a selection that covers whole blocks: it is in the band (#1571). */
  readonly selected: boolean;
  /** What a display is counted at while it isn't drawn. */
  readonly estimate: number;

  /** The formula as it is written, dollars and all: what shows where the engine can't read it. */
  readonly source: string;

  constructor(
    range: MathRange,
    engine: MathEngine,
    number: string | undefined,
    selected: boolean,
    source: string,
    estimate: number,
  ) {
    super();
    this.range = range;
    this.source = source;
    this.engine = engine;
    this.number = number;
    this.selected = selected;
    this.estimate = estimate;
  }

  override eq(other: MathWidget): boolean {
    return this.draws(other) && other.estimate === this.estimate;
  }

  /** Whether `other` draws the same formula. */
  draws(other: MathWidget): boolean {
    return (
      other.engine === this.engine &&
      other.range.tex === this.range.tex &&
      other.source === this.source &&
      other.range.display === this.range.display &&
      other.range.block === this.range.block &&
      other.number === this.number &&
      other.selected === this.selected
    );
  }

  override get estimatedHeight(): number {
    return this.range.block ? this.estimate : -1;
  }

  // A widget only counted at another height keeps the box drawn: the formula is the same.
  override updateDOM(dom: HTMLElement): boolean {
    const was = drawnBy.get(dom);
    if (!was || !this.draws(was)) return false;
    drawnBy.set(dom, this);
    return true;
  }

  override toDOM(): HTMLElement {
    const { tex, display, block } = this.range;
    const box = document.createElement(block ? 'div' : 'span');
    box.className = `rl-math${display ? ' rl-math-display' : ''}${block ? ' rl-math-block' : ''}${this.selected ? ' rl-sel-whole' : ''}`;
    box.setAttribute('role', 'math');
    box.setAttribute('aria-label', tex);
    const drawn = document.createElement('span');
    drawn.className = 'rl-math-formula';
    // A formula the engine can't read shows as it is written, never as the engine's error (#1965).
    try {
      drawn.innerHTML = this.engine.renderToString(tex, {
        displayMode: display,
        throwOnError: true,
      });
    } catch {
      drawn.textContent = this.source;
    }
    box.append(drawn);
    if (this.number) {
      const label = document.createElement('span');
      label.className = 'rl-math-number';
      label.textContent = `(${this.number})`;
      box.append(label);
    }
    // A click puts the caret at the start of the formula's TeX, after its dollars.
    pressToSource(box, (state, from) => leadAt(state, from, /^\$\$?\s*/));
    drawnBy.set(box, this);
    return box;
  }

  // The editor takes the presses: `sourcePresses` puts the caret in the source.
  override ignoreEvent(): boolean {
    return false;
  }
}

/** The drawn formulas of `state`: none in Plain, with no engine, or in a file with no math. */
function mathDecorations(state: EditorState): DecorationSet {
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const engine = state.field(engineField, false);
  if (!engine) return Decoration.none;
  const formulas = read(state.doc, state.facet(dialectFacet));
  if (formulas.length === 0) return Decoration.none;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const targets = formulas.some((formula) => formula.label) ? targetsOf(outerDoc(state)) : null;
  const ranges: Range<Decoration>[] = [];
  const runs = wholeBlocks(state);
  const line = state.field(lineField, false) ?? 0;
  for (const formula of formulas) {
    if (ledger && formula.from >= ledger.from) break;
    if (revealsSource(state, formula.from, formula.to)) continue;
    const number = formula.label
      ? targets?.get(formula.label)?.text.replace(/^\D+/, '')
      : undefined;
    // A display that fills its lines, in a run of whole blocks of the selection: drawn in its band.
    const selected =
      formula.block && runs.some((run) => run.from <= formula.from && formula.to <= run.to);
    const source = state.sliceDoc(formula.from, formula.to);
    const estimate = formula.block ? displayEstimate(formula.tex, line) : -1;
    const widget = new MathWidget(formula, engine, number, selected, source, estimate);
    ranges.push(
      Decoration.replace({ widget, block: formula.block }).range(formula.from, formula.to),
    );
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define<DecorationSet>({
  create: (state) => mathDecorations(state),
  update: (value, tr) =>
    tr.docChanged ||
    tr.selection !== undefined ||
    tr.effects.some((effect) => effect.is(setEngine) || effect.is(setLine)) ||
    tr.startState.field(includeTextsField, false) !== tr.state.field(includeTextsField, false) ||
    tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false)
      ? mathDecorations(tr.state)
      : value,
  provide: (f) => [
    EditorView.decorations.from(f),
    EditorView.atomicRanges.of((v) => v.state.field(f)),
  ],
});

/** Loads the engine once, the first time the document has a formula. */
const loader = ViewPlugin.fromClass(
  class {
    started = false;
    view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      this.check();
      this.measureLine();
    }

    update(update: ViewUpdate) {
      if (update.docChanged) this.check();
      if (update.geometryChanged || update.docChanged) this.measureLine();
    }

    /** The line's height, for the displays not drawn yet, when the document has one. */
    measureLine() {
      this.view.requestMeasure({
        key: this,
        read: (view) => view.defaultLineHeight,
        write: (line, view) => {
          const was = view.state.field(lineField, false) ?? 0;
          const { doc } = view.state;
          if (Math.abs(line - was) < 0.5) return;
          if (!read(doc, view.state.facet(dialectFacet)).some((f) => f.block)) return;
          queueMicrotask(() => {
            if (Math.abs((view.state.field(lineField, false) ?? 0) - line) >= 0.5) {
              view.dispatch({ effects: setLine.of(line) });
            }
          });
        },
      });
    }

    check() {
      if (this.started) return;
      const load = this.view.state.facet(mathFacet);
      const { state } = this.view;
      if (!load || read(state.doc, state.facet(dialectFacet)).length === 0) return;
      this.started = true;
      load().then(
        (engine) => this.view.dispatch({ effects: setEngine.of(engine) }),
        () => {
          this.started = false;
        },
      );
    }
  },
);

const theme = EditorView.baseTheme({
  '.rl-math': { color: 'inherit' },
  '.rl-math math': { fontSize: '1.08em' },
  '.rl-math-display:not(.rl-math-block)': { display: 'inline-block' },
  '.rl-math-block': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '1em',
    padding: '0.4em 0',
    position: 'relative',
  },
  '.rl-math-number': {
    position: 'absolute',
    right: '0',
    color: 'var(--rl-ink-2)',
  },
});

/** Math drawn from its source, with the engine the host loads. */
export function math(): Extension {
  return [engineField, lineField, field, loader, theme, sourcePresses];
}
