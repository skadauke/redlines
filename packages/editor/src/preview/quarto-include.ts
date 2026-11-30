// Includes of a Quarto file (#1358): a line that holds only `{{< include _part.qmd >}}` is drawn in
// place, as the rest of the document is, since Quarto reads an include as the included file's text
// pasted in. The included file is a file of its own, with its own ledger (several ledgers, format
// §5.8), drawn by a reading view (reading.ts) with its callouts, math, references, citations, and
// its own tracked changes and comments. It is marked lightly: a thin rule in the margin, the file's
// name beside it, and Open. The document's references reach the include's targets and the
// include's reach the document's, numbered together (include-texts.ts), and the outline lists its
// headings (`includedHeadings`). It is read-only in place: typing in it offers to open the file.
// The source shows while the caret is on the line. Only a pandoc file has includes.
//
// The files are read through the host (`includeFacet`), again when the window comes back to the
// front, so that an include changed elsewhere is drawn again; an include of an include is read too,
// a few deep (`INCLUDE_DEPTH`).

import { type EditorState, type Extension, type Range, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { newestView, parse } from '@redlines/format';
import type { IncludeHost } from '../api.ts';
import { dialectFacet } from '../dialect.ts';
import { isChange, markupViewFacet, parsedField, viewModeField } from '../tracked/field.ts';
import {
  INCLUDE_DEPTH,
  includeFacet,
  includeLinesOf,
  includeLinesOfText,
  includePath,
  includeTextsField,
  type IncludeTexts,
  sameTexts,
  setIncludeTexts,
} from './include-texts.ts';
import { citationsStamp, listMayChange } from './quarto-cites.ts';
import {
  mountReading,
  outerFacet,
  readingDepthFacet,
  readingImages,
  rootState,
} from './reading.ts';

export { includeFacet, includePath };

/** How many changes are pending in a file's text, and the text of its newest view. */
export function summaryOf(text: string): { pending: number; newest: string } {
  const parsed = parse(text);
  const pending = parsed.marks.filter(isChange).length;
  return { pending, newest: newestView(text).text };
}

/** The reading views mounted in the drawings, to destroy with them. */
const mounted = new WeakMap<HTMLElement, EditorView>();

class IncludeWidget extends WidgetType {
  readonly path: string;
  readonly host: IncludeHost | null;
  /** The file's text as last read: null where it can't be read, undefined before it is. */
  readonly text: string | null | undefined;
  /** What else the drawing follows: the view, the look, the dialect and how deep it is. */
  readonly look: string;

  constructor(
    path: string,
    host: IncludeHost | null,
    text: string | null | undefined,
    look: string,
  ) {
    super();
    this.path = path;
    this.host = host;
    this.text = text;
    this.look = look;
  }

  override eq(other: IncludeWidget): boolean {
    return (
      other.path === this.path &&
      other.host === this.host &&
      other.text === this.text &&
      other.look === this.look
    );
  }

  override get estimatedHeight(): number {
    return typeof this.text === 'string' ? 28 * Math.min(this.text.split('\n').length, 40) : 28;
  }

  override toDOM(view: EditorView): HTMLElement {
    const { path, host, text } = this;
    const block = document.createElement('div');
    block.className = 'rl-include';
    block.setAttribute('role', 'group');
    block.setAttribute('aria-label', `Included from ${path}`);
    // It takes the focus on a press, so that typing in it is heard and offers to open the file.
    block.tabIndex = -1;
    const head = document.createElement('div');
    head.className = 'rl-include-head';
    const name = document.createElement('span');
    name.className = 'rl-include-name';
    name.textContent = path;
    const note = document.createElement('span');
    note.className = 'rl-include-note';
    head.append(name, note);
    const deep = view.state.facet(readingDepthFacet) >= INCLUDE_DEPTH;
    if (deep) note.textContent = 'nested too deeply';
    else if (text === null) note.textContent = 'not found';
    let open: HTMLButtonElement | null = null;
    if (host) {
      open = document.createElement('button');
      open.type = 'button';
      open.className = 'rl-include-open';
      open.textContent = 'Open';
      open.setAttribute('aria-label', `Open ${path}`);
      // A title is the app's hint (docs/widgets.md): it says what a click does, and a ⇧-click.
      open.title = `Open ${path}. ⇧-click opens it in a new window.`;
      // A click opens the file here, as it did; with Shift (or ⇧-Return) it opens in a window of its own.
      const openIt = (shift: boolean) =>
        shift ? host.open(path, { newWindow: true }) : host.open(path);
      open.addEventListener('mousedown', (event) => {
        event.preventDefault();
        if (event.button === 0) openIt(event.shiftKey);
      });
      open.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        openIt(event.shiftKey);
      });
      head.append(open);
    }
    block.append(head);
    if (typeof text === 'string' && !deep) {
      const body = document.createElement('div');
      body.className = 'rl-include-body';
      block.append(body);
      mounted.set(
        block,
        mountReading(view.state, text, body, () => rootState(view.state)),
      );
    }
    // A press in it gives the block the focus, so that typing is heard, and puts nothing in the
    // text: a selection in the reading view would be read by the document as its own.
    block.addEventListener(
      'mousedown',
      (event) => {
        if (event.target instanceof Element && event.target.closest('button')) return;
        event.preventDefault();
        event.stopPropagation();
        block.focus({ preventScroll: true });
      },
      true,
    );
    block.addEventListener('keydown', (event) => keyIn(view, block, note, open, event));
    return block;
  }

  override destroy(dom: HTMLElement): void {
    mounted.get(dom)?.destroy();
    mounted.delete(dom);
  }

  // The block's events are its own: the reading view's presses, and the keys it hears.
  override ignoreEvent(): boolean {
    return true;
  }
}

/**
 * A key while the block has the focus. Typing, Return and deleting offer to open the file, since
 * the include is another file and read-only here; the arrows, Escape and Tab go back to the
 * document, before the block (up and left) or after it. A shortcut (⌘C) is left alone.
 */
function keyIn(
  view: EditorView,
  block: HTMLElement,
  note: HTMLElement,
  open: HTMLButtonElement | null,
  event: KeyboardEvent,
): void {
  if (event.target !== block) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const back = ['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  if (back.includes(event.key)) {
    event.preventDefault();
    let line;
    try {
      line = view.state.doc.lineAt(view.posAtDOM(block));
    } catch {
      return;
    }
    const before = event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.shiftKey;
    const anchor = before
      ? Math.max(line.from - 1, 0)
      : Math.min(line.to + 1, view.state.doc.length);
    view.focus();
    view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' });
    return;
  }
  if (event.key.length !== 1 && !['Enter', 'Backspace', 'Delete'].includes(event.key)) return;
  event.preventDefault();
  block.classList.add('rl-include-offering');
  note.textContent = open
    ? 'is a file of its own: open it to edit it.'
    : 'is a file of its own, edited there.';
  note.setAttribute('role', 'status');
  open?.focus();
  // The offer goes when the focus leaves the block.
  block.addEventListener(
    'focusout',
    (left) => {
      if (left.relatedTarget instanceof Node && block.contains(left.relatedTarget)) return;
      block.classList.remove('rl-include-offering');
      note.removeAttribute('role');
      note.textContent = '';
    },
    { once: true },
  );
}

/** The texts of the files that the file at `path` includes, as deep as they are read, as one key. */
function nestedTexts(path: string, texts: IncludeTexts | undefined, seen = [path]): string {
  const text = texts?.get(path);
  if (typeof text !== 'string' || seen.length > INCLUDE_DEPTH) return '';
  return includeLinesOfText(text)
    .filter((line) => !seen.includes(line.path))
    .map((line) => {
      const inner = texts?.get(line.path);
      return `${line.path}\u0000${inner ?? '-'}${nestedTexts(line.path, texts, [...seen, line.path])}`;
    })
    .join('\u0001');
}

/** The blocks of the includes in `state`; none outside a pandoc file or in Plain. */
export function includeDecorations(state: EditorState): DecorationSet {
  if (state.facet(dialectFacet) !== 'pandoc') return Decoration.none;
  if (state.field(viewModeField, false) === 'raw') return Decoration.none;
  const { doc } = state;
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const lines = includeLinesOf(doc, ledger?.from ?? doc.length);
  if (lines.length === 0) return Decoration.none;
  const host = state.facet(includeFacet);
  // The document's texts, in a reading view too: the document reads its includes' includes, as
  // deep as they are drawn.
  const texts = rootState(state).field(includeTextsField, false);
  const look = [
    state.field(viewModeField, false),
    state.facet(markupViewFacet),
    state.facet(readingDepthFacet),
  ].join(' ');
  const ranges: Range<Decoration>[] = [];
  for (const line of lines) {
    // The source shows for a caret on the line or a selection inside it; a selection that spans
    // the block (Select All) leaves it drawn.
    const spans = state.selection.ranges.some((r) => r.from < line.from && r.to > line.to);
    const touches = state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
    if (touches && !spans) continue;
    // (The drawing follows the texts of the includes inside it too, and what their citations print
    // with, which is the whole document's.)
    const nested = nestedTexts(line.path, texts);
    const cites = citationsStamp(state, `${texts?.get(line.path) ?? ''}${nested}`);
    const key = `${look} ${nested} ${cites}`;
    const widget = new IncludeWidget(line.path, host, texts?.get(line.path), key);
    ranges.push(Decoration.replace({ widget, block: true }).range(line.from, line.to));
  }
  return Decoration.set(ranges, true);
}

const field = StateField.define<DecorationSet>({
  create: (state) => includeDecorations(state),
  update: (value, tr) =>
    tr.docChanged ||
    tr.selection !== undefined ||
    // The bibliography read, which the include's citations print with.
    listMayChange(tr) ||
    tr.startState.facet(dialectFacet) !== tr.state.facet(dialectFacet) ||
    tr.startState.facet(includeFacet) !== tr.state.facet(includeFacet) ||
    tr.startState.field(includeTextsField, false) !== tr.state.field(includeTextsField, false) ||
    tr.startState.field(viewModeField, false) !== tr.state.field(viewModeField, false)
      ? includeDecorations(tr.state)
      : value,
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Reads the included files, and the files they include, through the host: when the document is
 * made, when its includes change, and when the window comes back to the front (the files may have
 * changed elsewhere). A file is read once a round; one that includes a file already read isn't
 * followed again.
 */
const loader = ViewPlugin.fromClass(
  class {
    view: EditorView;
    round = 0;
    paths = '';
    gone = false;
    readonly again = () => void this.load(true);

    constructor(view: EditorView) {
      this.view = view;
      window.addEventListener('focus', this.again);
      queueMicrotask(() => void this.load(true));
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.startState.facet(includeFacet) !== update.state.facet(includeFacet) ||
        update.startState.facet(dialectFacet) !== update.state.facet(dialectFacet)
      ) {
        const paths = this.mainPaths().join('\n');
        // (After the update: reading may answer at once, and its answer is a transaction.)
        if (paths !== this.paths) queueMicrotask(() => void this.load());
      }
    }

    destroy() {
      this.gone = true;
      this.round++;
      window.removeEventListener('focus', this.again);
    }

    mainPaths(): string[] {
      const { state } = this.view;
      if (state.facet(dialectFacet) !== 'pandoc') return [];
      const ledger = state.field(parsedField, false)?.ledgerRange;
      return includeLinesOf(state.doc, ledger?.from ?? state.doc.length).map((line) => line.path);
    }

    /**
     * Reads the includes: every one when the window comes back (`all`), else only those the set
     * hasn't read yet, so that typing before an include line reads nothing again.
     */
    async load(all = false) {
      if (this.gone) return;
      // A reading view reads none: it draws with the document's (`includeDecorations`).
      if (this.view.state.facet(outerFacet)) return;
      const none: IncludeTexts = new Map<string, string | null>();
      const known = all ? none : (this.view.state.field(includeTextsField, false) ?? none);
      const host = this.view.state.facet(includeFacet);
      const round = ++this.round;
      const first = this.mainPaths();
      this.paths = first.join('\n');
      if (!host || first.length === 0) {
        this.set(new Map());
        return;
      }
      const texts = new Map<string, string | null>();
      let paths = [...new Set(first)];
      for (let depth = 0; depth < INCLUDE_DEPTH && paths.length > 0; depth++) {
        const read = await Promise.all(
          paths.map((path) =>
            known.has(path)
              ? Promise.resolve(known.get(path) ?? null)
              : host.read(path).then(
                  (text) => text,
                  () => null,
                ),
          ),
        );
        if (round !== this.round) return;
        const next: string[] = [];
        paths.forEach((path, i) => {
          const text = read[i] ?? null;
          texts.set(path, text);
          if (text === null) return;
          for (const line of includeLinesOfText(text)) {
            if (!texts.has(line.path) && !next.includes(line.path)) next.push(line.path);
          }
        });
        paths = next;
      }
      this.set(texts);
    }

    set(texts: IncludeTexts) {
      if (this.gone) return;
      const now = this.view.state.field(includeTextsField, false);
      if (!now || sameTexts(now, texts)) return;
      this.view.dispatch({ effects: setIncludeTexts.of(texts) });
    }
  },
);

/** An included file's headings, where its include line is: the outline lists them with the rest. */
export interface IncludedHeading {
  /** The include line's start: the outline goes there. */
  from: number;
  level: number;
  text: string;
}

/**
 * The headings of the files that `state`'s document includes, as each reads with its changes taken,
 * at the place of its include line, an include's includes' among them.
 */
export function includedHeadings(state: EditorState): IncludedHeading[] {
  const texts = state.field(includeTextsField, false);
  if (!texts || texts.size === 0) return [];
  const ledger = state.field(parsedField, false)?.ledgerRange;
  const found: IncludedHeading[] = [];
  const add = (path: string, from: number, seen: readonly string[]) => {
    const text = texts.get(path);
    if (typeof text !== 'string') return;
    const newest = newestView(text).text;
    const included = new Map(includeLinesOfText(newest).map((line) => [line.from, line.path]));
    let code: string | null = null;
    let at = 0;
    for (const line of newest.split('\n')) {
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      const start = at;
      at += line.length + 1;
      if (code !== null) {
        if (fence?.[1] && fence[1][0] === code[0] && fence[1].length >= code.length) code = null;
        continue;
      }
      if (fence?.[1]) {
        code = fence[1];
        continue;
      }
      const inner = included.get(start);
      if (inner !== undefined) {
        if (!seen.includes(inner) && seen.length < INCLUDE_DEPTH)
          add(inner, from, [...seen, inner]);
        continue;
      }
      const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
      if (!heading?.[1]) continue;
      const title = (heading[2] ?? '').replace(/\s*\{[^{}]*\}\s*$/, '').trim();
      if (title) found.push({ from, level: heading[1].length, text: title });
    }
  };
  for (const line of includeLinesOf(state.doc, ledger?.from ?? state.doc.length)) {
    add(line.path, line.from, [line.path]);
  }
  return found;
}

/**
 * The include's marks, quiet as the chips are: a thin rule in the margin beside the text, the file's
 * name over it in the interface's small size, and Open.
 */
const theme = EditorView.baseTheme({
  '.rl-include': {
    position: 'relative',
    // The space between blocks above it, as the columns have (spacing.ts gives the block after it
    // its own).
    paddingTop: 'calc(var(--rl-space-block, 16px) * var(--rl-text-scale, 1))',
    outline: 'none',
  },
  '.rl-include::before': {
    content: '""',
    position: 'absolute',
    left: '-12px',
    top: 'calc(var(--rl-space-block, 16px) * var(--rl-text-scale, 1) + 2px)',
    bottom: '2px',
    width: '1px',
    backgroundColor: 'var(--rl-rule)',
  },
  '.rl-include:focus-visible::before, .rl-include.rl-include-offering::before': {
    width: '2px',
    backgroundColor: 'var(--rl-ink-3)',
  },
  '.rl-include-head': {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui-small-scaled)',
    lineHeight: '1.4',
    color: 'var(--rl-ink-2)',
  },
  '.rl-include-name': { color: 'var(--rl-ink-2)' },
  // A light gray pill, the chips' ground in the theme's tokens, darker under the pointer (#1587).
  '.rl-include-open': {
    border: 'none',
    backgroundColor: 'var(--rl-tint)',
    color: 'var(--rl-ink-2)',
    font: 'inherit',
    cursor: 'pointer',
    borderRadius: '999px',
    padding: '1px 10px',
  },
  '.rl-include-open:hover': { color: 'var(--rl-ink)', backgroundColor: 'var(--rl-pressed)' },
  '.rl-include-open:focus-visible': {
    outline: '2px solid var(--rl-ink-3)',
    outlineOffset: '1px',
  },
  '.rl-include-body': { cursor: 'text' },
});

/** Includes drawn in place in a pandoc file. */
export function quartoIncludes(): Extension {
  return [includeTextsField, field, loader, theme, readingImages];
}
