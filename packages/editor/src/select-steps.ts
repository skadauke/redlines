// ⌘A selects by steps (#2354): each press takes the smallest thing in the document's structure that
// holds more than the selection has now: the paragraph, heading or code's text, the item, the
// parent item, the list, the quote, the code block, the section under a heading, the larger section,
// and last the whole document. In a table the table's own keys go first, as they always have (the
// cell's text, then the table, `selectAllInCell`), and the steps go on outward from there. ⇧⌘A
// selects the whole document at once.
//
// A step's edges never fall inside a change: they are taken outward past the markers of any change
// they would cut, so what a step selects is whole changes and text, as a drag over them selects.

import { syntaxTree } from '@codemirror/language';
import { EditorSelection, Prec, type EditorState, type Extension } from '@codemirror/state';
import { type Command, keymap } from '@codemirror/view';
import { selectAll } from '@codemirror/commands';
import type { SyntaxNode } from '@lezer/common';
import { selectAllInCell } from './table/keys.ts';
import { parsedField, plainOnlyFacet } from './tracked/field.ts';

interface Span {
  from: number;
  to: number;
}

const HEADING = /^(ATX|Setext)Heading(\d)$/;

/** The text of a heading, without its `#`s or its underline. */
function headingText(state: EditorState, node: SyntaxNode): Span {
  let from = node.from;
  let to = node.to;
  const first = node.firstChild;
  if (node.name.startsWith('ATX')) {
    if (first?.name === 'HeaderMark') from = first.to;
    const last = node.lastChild;
    // A closing run of `#`s; the opening one is the first child, at the same place.
    if (last && last.from !== first?.from && last.name === 'HeaderMark') to = last.from;
  } else {
    // A setext heading's text ends with the line before its underline.
    to = state.doc.lineAt(node.to).from - 1;
  }
  const text = state.sliceDoc(from, to);
  const lead = text.length - text.trimStart().length;
  const trail = text.length - text.trimEnd().length;
  return from + lead < to - trail ? { from: from + lead, to: to - trail } : { from, to };
}

/** What the structure around `node` gives as steps, from the node itself up to the document. */
function spansAround(state: EditorState, node: SyntaxNode | null): Span[] {
  const spans: Span[] = [];
  for (let at = node; at; at = at.parent) {
    const { name } = at;
    if (name === 'Document') break;
    if (HEADING.test(name)) spans.push(headingText(state, at));
    else if (name === 'FencedCode') {
      const code = at.getChild('CodeText');
      if (code) spans.push({ from: code.from, to: code.to });
      spans.push({ from: at.from, to: at.to });
    } else if (
      name === 'Paragraph' ||
      name === 'ListItem' ||
      name === 'BulletList' ||
      name === 'OrderedList' ||
      name === 'Blockquote' ||
      name === 'CodeBlock' ||
      name === 'HTMLBlock'
    ) {
      spans.push({ from: at.from, to: at.to });
    }
  }
  return spans;
}

/** The sections that hold `span`: each heading of the document's top level before it, to the next
 * heading of its rank or higher. */
function sectionsAround(state: EditorState, span: Span): Span[] {
  const headings: { from: number; level: number }[] = [];
  for (let at = syntaxTree(state).topNode.firstChild; at; at = at.nextSibling) {
    const found = HEADING.exec(at.name);
    if (found) headings.push({ from: at.from, level: Number(found[2]) });
  }
  const sections: Span[] = [];
  headings.forEach((heading, index) => {
    if (heading.from > span.from) return;
    const next = headings.slice(index + 1).find((later) => later.level <= heading.level);
    let to = next ? next.from : bodyEndOf(state);
    // Not the blank lines before the next heading.
    while (to > heading.from && /\s/.test(state.sliceDoc(to - 1, to))) to--;
    if (to >= span.to) sections.push({ from: heading.from, to });
  });
  return sections;
}

/** Where the document's text ends: before its ledger. */
function bodyEndOf(state: EditorState): number {
  const ledger = state.field(parsedField, false)?.ledgerRange;
  return ledger ? ledger.from : state.doc.length;
}

/** `span`, its edges taken outward past the markers of any change they would cut. */
export function wholeChanges(state: EditorState, span: Span): Span {
  const parsed = state.field(parsedField, false);
  if (!parsed) return span;
  let { from, to } = span;
  for (let changed = true; changed;) {
    changed = false;
    for (const mark of parsed.marks) {
      for (const segment of mark.segments) {
        const start = segment.open.from;
        const end = segment.close?.to ?? segment.content.to;
        if (start < from && from < end) {
          from = start;
          changed = true;
        }
        if (start < to && to < end) {
          to = end;
          changed = true;
        }
      }
    }
  }
  return { from, to };
}

/** The table the selection is in, if any: a step from a table goes past the whole table. */
function tableAround(state: EditorState, span: Span): Span | null {
  for (
    let at: SyntaxNode | null = syntaxTree(state).resolveInner(span.from, 1);
    at;
    at = at.parent
  ) {
    if (at.name === 'Table') return at.to >= span.to ? { from: at.from, to: at.to } : null;
  }
  return null;
}

/**
 * The next step from the selection `[from, to]`: the smallest thing that holds all of it and more,
 * with its edges outside any change. Null when the next step is the whole document.
 */
export function nextStep(state: EditorState, from: number, to: number): Span | null {
  const table = tableAround(state, { from, to });
  // In a table, its own steps have taken the cell and the table: what comes next holds the table.
  const now = table ?? { from, to };
  const tree = syntaxTree(state);
  const spans = [
    ...spansAround(state, tree.resolveInner(now.from, 1)),
    ...spansAround(state, tree.resolveInner(now.to, -1)),
    ...sectionsAround(state, now),
  ]
    .map((span) => wholeChanges(state, span))
    .filter(
      (span) =>
        span.from <= now.from && span.to >= now.to && (span.from < now.from || span.to > now.to),
    )
    .sort((a, b) => a.to - a.from - (b.to - b.from));
  const next = spans[0];
  if (!next) return null;
  // A step to everything the document has is the document's step.
  if (next.from <= 0 && next.to >= bodyEndOf(state)) return null;
  return next;
}

/** ⌘A: the next step, or the whole document. */
export const selectMore: Command = (view) => {
  const { state } = view;
  if (state.facet(plainOnlyFacet)) return selectAll(view);
  const { from, to } = state.selection.main;
  const next = nextStep(state, from, to);
  if (!next) return selectAll(view);
  view.dispatch({
    selection: EditorSelection.range(next.from, next.to),
    userEvent: 'select',
    scrollIntoView: true,
  });
  return true;
};

/** ⌘A from the menu: the table's steps first, as its key does, then the steps outward. */
export const selectByStep: Command = (view) => selectAllInCell(view) || selectMore(view);

/** ⇧⌘A from the menu: the whole document. */
export const selectEverything: Command = selectAll;

/** ⌘A by steps, ⇧⌘A the whole document. After the table's keys, which take ⌘A first in a cell. */
export function selectSteps(): Extension {
  return Prec.high(
    keymap.of([
      // ⇧⌘A by its key code: a letter's name drops Shift, so CodeMirror would find Mod-a for it.
      { any: (view, event) => isShiftModA(event) && selectAll(view) },
      { key: 'Mod-a', run: selectMore },
    ]),
  );
}

const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

/** ⇧⌘A on a Mac, Shift-Ctrl-A elsewhere, by the key's place. */
function isShiftModA(event: KeyboardEvent): boolean {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const a = event.code === 'KeyA' || event.key.toLowerCase() === 'a';
  return mod && event.shiftKey && !event.altKey && a;
}
