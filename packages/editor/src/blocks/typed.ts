// Typed Markdown makes a block (design: block editing, "Typed syntax and the Paragraph menu on an
// empty paragraph"). Most of it needs no code: `# `, `- `, `1. ` and `> ` typed in an empty
// paragraph are the block's syntax as text, and the format takes them as part of the paragraph's
// whole-block insertion; the preview draws a lone `#` or `-` as body until the space completes it
// (`preview/decorations.ts`). What is written here is what typing alone leaves open or wrong:
//
// - Three backticks (or tildes) alone on an empty paragraph's line are a code block, closed at
//   once, with the caret after the opening fence for a language. An open fence runs to the end of
//   the file, over the ledger, which the format refuses with Track Changes on.
// - `---`, `***` or `___` and Return: a thematic break and an empty paragraph after it.
// - A number and a period typed as the start of a list item's text (`- 1.`): Markdown reads a
//   marker with nothing after it as a numbered list in the item, so the period is written escaped
//   (`- 1\.`), which stays text (#666). A space after it takes the backslash away: the numbered sublist (#512).
// - A row of cells, `| a | b |`, and Return: the table's delimiter row (and a first row to type in).
// - The first letter in an empty item right over its nested list numbered from other than 1: a
//   blank line between, or the list would be more of the item's text (#1814).
// - A `#` in a heading's `#`s with Track Changes on: the heading's level, not a letter of its text
//   (#1861).

import type { SyntaxNode } from '@lezer/common';
import {
  EditorSelection,
  EditorState,
  Prec,
  type Annotation,
  type Transaction,
} from '@codemirror/state';
import {
  authorFacet,
  parsedField,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import { trackingField } from '../tracked/typing.ts';
import { textStart } from './edits.ts';
import { blockAt, isGapLine, treeThrough } from './structure.ts';

/** A transaction's annotations (CodeMirror reads them by type only; a transaction keeps a list). */
function annotationsOf(tr: Transaction): Annotation<unknown>[] {
  return [
    ...((tr as unknown as { annotations?: readonly Annotation<unknown>[] }).annotations ?? []),
  ];
}

/** The nodes of a document in which a line is code: its blank lines and fences are content. */
const CODE_NODES = new Set([
  'FencedCode',
  'CodeBlock',
  'HTMLBlock',
  'CommentBlock',
  'ProcessingInstructionBlock',
  'FrontMatter',
  'Table',
]);

/**
 * Whether the line from `from` to `to` stands alone as a paragraph of the top level: blank lines
 * (or the edges of the document) on either side of it, and no block around it that holds lines.
 */
function aloneAt(state: EditorState, lineNumber: number): boolean {
  const { doc } = state;
  const line = doc.line(lineNumber);
  const blankAt = (n: number) => n < 1 || n > doc.lines || isGapLine(state, doc.line(n));
  if (!blankAt(lineNumber - 1) || !blankAt(lineNumber + 1)) return false;
  if (!line.text.length || /^[ \t]/.test(line.text)) return false;
  for (
    let node = treeThrough(state, line.to).resolveInner(line.from, 1) as SyntaxNode | null;
    node;
    node = node.parent
  ) {
    if (CODE_NODES.has(node.name)) return false;
  }
  return true;
}

/**
 * The third backtick or tilde typed after two on a line of their own: the fence is closed at
 * once, with the caret after the opening one. The change is widened before the tracked layer
 * writes it, so that it records one insertion, a code block that is closed.
 */
const closeFence = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  let seen: string | null = null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || seen !== null) single = false;
    seen = text.toString();
  });
  const typed = String(seen ?? '');
  const fence = typed === '`' || typed === '~';
  const rule = typed === '-' || typed === '*' || typed === '_';
  if (!single || !(fence || rule)) return tr;
  const line = start.doc.lineAt(main.head);
  // Two of them in front of the caret, and nothing after it but the closer of an insertion.
  const before = start.sliceDoc(line.from, main.head);
  const after = start.sliceDoc(main.head, line.to);
  if (before !== typed.repeat(2) || !/^(?:<!--[^]*?-->)*$/.test(after)) return tr;
  if (!aloneAt(start, line.number)) return tr;
  if (start.field(trackingField, false)) {
    // The two characters are the author's own pending insertion, which a closed code block is
    // written into whole, its closer on a line of its own, as a block inserted is (format §3.5): the
    // format takes a code block only whole.
    const handle = start.facet(authorFacet)?.handle;
    const mine = start
      .field(parsedField)
      .marks.find(
        (mark) =>
          mark.kind === 'ins' &&
          mark.entry.by === handle &&
          mark.segments.some(
            (g) =>
              g.close?.from === main.head &&
              g.content.to === main.head &&
              /^(?:<!--split [a-z0-9]+-->)?\n*$/.test(start.sliceDoc(g.content.from, line.from)),
          ),
      );
    if (!mine) return tr;
    return {
      changes: {
        from: line.from,
        to: main.head,
        // A thematic break's line takes nothing after it, not even a closer.
        insert: fence ? `${typed.repeat(3)}\n\n${typed.repeat(3)}\n` : `${typed.repeat(3)}\n`,
      },
      selection: EditorSelection.cursor(line.from + 3),
      annotations: [...annotationsOf(tr), trackedEditAnnotation.of(true)],
      effects: tr.effects,
      scrollIntoView: tr.scrollIntoView,
    };
  }
  // With Track Changes off a thematic break needs nothing but typing.
  if (rule) return tr;
  return {
    changes: { from: main.head, insert: `${typed}\n\n${typed.repeat(3)}` },
    selection: EditorSelection.cursor(main.head + 1),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * A single character typed at the caret, with nothing selected, in a list item's first line of
 * text, where `pattern` matches the text before the caret (markers of the tracked layer left out)
 * and nothing but markers follows it on the line. Null otherwise.
 */
function typedAtItemStart(tr: Transaction, chars: string[], pattern: RegExp) {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return null;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return null;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return null;
  let seen: string | null = null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || seen !== null) single = false;
    seen = text.toString();
  });
  const typed = String(seen ?? '');
  if (!single || !chars.includes(typed)) return null;
  const block = blockAt(start, main.head);
  const item = block?.containers.at(-1);
  // A task item's `1.` is text for Markdown as it stands (a box is no list).
  if (!block || block.kind !== 'paragraph' || item?.kind !== 'item' || item.task) return null;
  // The item's first paragraph: its marker is on the block's first line, or alone on the line
  // above it, where a tracked insertion's opener (the carrier) put the text on a line of its own.
  const first = start.doc.lineAt(block.lines.from);
  const above = first.number > 1 ? start.doc.line(first.number - 1).text : '';
  if (
    !/[-*+]|\d[.)]/.test(start.sliceDoc(item.prefix.from, item.prefix.to)) &&
    !/^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?$/.test(
      above.replace(/<!--[^]*?-->/g, ''),
    )
  ) {
    return null;
  }
  const from = textStart(start, block);
  if (main.head < from) return null;
  const before = start.sliceDoc(from, main.head).replace(/<!--[^]*?-->/g, '');
  if (!pattern.test(before)) return null;
  // Nothing after the caret but markers: a period before more text, as `1.5`, is text as it is.
  const line = start.doc.lineAt(main.head);
  const after = start.sliceDoc(main.head, line.to).replace(/<!--[^]*?-->/g, '');
  if (/\S/.test(after) || block.text.to > line.to) return null;
  return { head: main.head, typed };
}

/**
 * The period or parenthesis typed after the digits that are the whole of a list item's first line
 * of text, with nothing after the caret: written escaped, so that the line reads as text and not as
 * the marker of a numbered list in the item (#666; format §3.2).
 */
const escapeMarker = EditorState.transactionFilter.of((tr) => {
  const found = typedAtItemStart(tr, ['.', ')'], /^\d{1,9}$/);
  if (!found) return tr;
  return {
    changes: { from: found.head, insert: `\\${found.typed}` },
    selection: EditorSelection.cursor(found.head + 2),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * The space typed after the escaped delimiter (`- 1\.`, the whole of the item's first line): the
 * person typed `1. ` at the start of the item's text, the numbered sublist (#512; format §3.2). The
 * backslash goes (with Track Changes on it is a letter of the author's own insertion, which a
 * deletion of it only takes back) and the item holds the numbered list, `- 1. `.
 */
const startSublist = EditorState.transactionFilter.of((tr) => {
  const found = typedAtItemStart(tr, [' '], /^\d{1,9}\\[.)]$/);
  if (!found || !/^\\[.)]$/.test(tr.startState.sliceDoc(found.head - 2, found.head))) return tr;
  return {
    changes: [
      { from: found.head - 2, to: found.head - 1 },
      { from: found.head, insert: ' ' },
    ],
    selection: EditorSelection.cursor(found.head),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/** Whether another person's mark has a marker on the line or in the block above it. */
function othersAbove(state: EditorState, lineNumber: number): boolean {
  const parsed = state.field(parsedField, false);
  const me = state.facet(authorFacet)?.handle;
  if (!parsed) return false;
  const { doc } = state;
  let first = lineNumber;
  while (first > 1 && doc.line(first - 1).text.trim() !== '') first--;
  const from = doc.line(first).from;
  const to = doc.line(lineNumber).to;
  return parsed.marks.some(
    (mark) =>
      mark.entry.by !== me &&
      mark.segments.some(
        ({ open, close }) =>
          (open.from < to && open.to > from) || (!!close && close.from < to && close.to > from),
      ),
  );
}

/**
 * The first letter typed in an item of a nested list whose text is only a list marker of the other
 * kind (`  - 1. ‸`, `   1. - ‸`, what `1. ` or `- ` typed at the start of a new sub-item's text
 * leaves): the item's own marker turns into the typed one, and the letter is its text (#2339).
 * Typing a marker at the start of a sub-item means that the sublist is to be of that kind, not that
 * the item holds a list of its own. The item stands at its level as an item of the new kind, and
 * the items above it stay as they were: Markdown reads a new list from there, as any change of
 * marker starts one. Made at the first letter, so that with Track Changes on the item has text to
 * hold the change (an empty item under a line of text is no item). An item at the left edge keeps
 * the list in the item (#512); a task's box is no marker.
 */
const turnSublist = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  let typed = null as string | null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || typed !== null) single = false;
    typed = text.toString();
  });
  if (!single || !typed || /\s/.test(typed)) return tr;
  const line = start.doc.lineAt(main.head);
  const bare = (text: string) => text.replace(/<!--[^]*?-->/g, '');
  // Nothing after the caret but markers.
  if (bare(start.sliceDoc(main.head, line.to)) !== '') return tr;
  const before = start.sliceDoc(line.from, main.head);
  if (before.includes('<!--')) return tr;
  const found =
    /^((?:[ \t]*>[ \t]?)*[ \t]+)([-*+]|\d{1,9}[.)])([ \t]+)([-*+]|\d{1,9}[.)])[ \t]+$/.exec(before);
  if (!found) return tr;
  const [, lead, outer, , inner] = found as unknown as [string, string, string, string, string];
  if (/^[-*+]$/.test(outer) === /^[-*+]$/.test(inner)) return tr;
  // The outer marker is an item nested in another: the line above it in the list is an item's.
  const block = blockAt(start, main.head);
  const items = block?.containers.filter((c) => c.kind === 'item') ?? [];
  if (items.length < 3 || items.some((c) => c.task)) return tr;
  // With Track Changes on the turn is written as a replacement of the text above it, which would
  // take another person's pending change or comment there into its old text: kept as typed, a list
  // in the item, as before (#2339).
  if (start.field(trackingField, false) && othersAbove(start, line.number)) return tr;
  // Written from the line's start, its lead with it: a change that starts at the item's marker,
  // inside the author's own insertion, the format writes wrong (#2367).
  return {
    changes: { from: line.from, to: main.head, insert: `${lead}${inner} ${typed}` },
    selection: EditorSelection.cursor(
      line.from + lead.length + inner.length + 1 + String(typed).length,
    ),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * The first character typed in an empty item whose nested list starts right under it with an item
 * that can't interrupt a paragraph (a number other than 1, or an empty item): a blank line goes
 * between, or the list would read as more text of the item. Return at the end of an item's text
 * leaves such an empty item above the item's nested list, which it takes (#1814).
 */
const apartFromList = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  let typed = null as string | null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || typed !== null) single = false;
    typed = text.toString();
  });
  if (!single || !typed || /\n/.test(typed)) return tr;
  const { doc } = start;
  const line = doc.lineAt(main.head);
  if (line.number >= doc.lines) return tr;
  // The caret's line is an empty item: its syntax, and markers of the tracked layer.
  const bare = (text: string) => text.replace(/<!--[^]*?-->/g, '');
  const item = /^((?:[ \t]*>)*[ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/.exec(
    bare(line.text),
  );
  if (!item || /\S/.test(bare(start.sliceDoc(main.head, line.to)))) return tr;
  const column = bare(line.text).length;
  // The next line starts an item in it, one that can't interrupt a paragraph: a marker before a
  // comment's opener is an item with text.
  const next = doc.line(line.number + 1).text;
  const quotes = /^(?:[ \t]*>)*/.exec(item[1]!)?.[0] ?? '';
  if (!next.startsWith(quotes)) return tr;
  const child = /^([ \t]*)(?:(\d{1,9})[.)]|[-*+])([ \t]+\S)?/.exec(next.slice(quotes.length));
  if (!child || quotes.length + child[1]!.length < column) return tr;
  const number = child[2];
  if (number === undefined ? child[3] : number === '1' && child[3]) return tr;
  // At the start of the list's line: the caret follows the typed text, not the blank line.
  if (start.field(trackingField, false)) {
    // With Track Changes on, only in new text of the author's own (the replacement that Return
    // wrote): elsewhere the format would write the two changes apart, around marks of their own.
    const handle = start.facet(authorFacet)?.handle;
    const own = start
      .field(parsedField)
      .marks.some(
        (mark) =>
          (mark.kind === 'ins' || mark.kind === 'sub') &&
          mark.entry.by === handle &&
          mark.segments.some(
            (g) => g.content.from <= main.head && g.content.to >= doc.line(line.number + 1).to,
          ),
      );
    if (!own) return tr;
  }
  const blank = `${quotes.replace(/[ \t]+$/, '')}\n`;
  // With Track Changes on they are in the author's own new text, and go in as they are, as text
  // typed there: the format, given the two, holds them to the breaks of the replacement they are
  // in, which the blank line lengthens, and refused them (#2004).
  const own = start.field(trackingField, false) === true;
  return {
    changes: [
      { from: main.head, insert: typed },
      { from: line.to + 1, insert: blank },
    ],
    selection: EditorSelection.cursor(main.head + String(typed).length),
    annotations: own ? [...annotationsOf(tr), trackedEditAnnotation.of(true)] : annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * A `#` typed in a heading's `#`s, or at their end, with Track Changes on: the heading's level
 * changes, as it does with Track Changes off and as a `#` typed in front of them does (#1861). The
 * format puts text typed inside a block's markers after them (format §3.4), where the `#` would be
 * a letter of the heading's text. So the edit is given to it as the `#`s in front of the caret
 * typed again with one more, a change of the heading's prefix, which it writes as it writes
 * Backspace and Delete there. In new text of the author's own that holds the marks (the heading
 * typed, or its level changed, and still pending) the `#` goes in as it is, as text typed there.
 */
const headingLevel = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw' || !start.field(trackingField, false)) return tr;
  if (tr.annotation(trackedEditAnnotation) !== undefined) return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  let typed = null as string | null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || typed !== null) single = false;
    typed = text.toString();
  });
  if (!single || !typed || !/^#+$/.test(typed)) return tr;
  const block = blockAt(start, main.head);
  if (block?.kind !== 'heading' || block.setext) return tr;
  const marks = /#+(?=[ \t]*$)/.exec(start.sliceDoc(block.prefix.from, block.text.from));
  if (!marks) return tr;
  const from = block.prefix.from + marks.index;
  if (main.head < from || main.head > from + marks[0].length) return tr;
  const handle = start.facet(authorFacet)?.handle;
  const own = start
    .field(parsedField)
    .marks.some(
      (mark) =>
        (mark.kind === 'ins' || mark.kind === 'sub') &&
        mark.entry.by === handle &&
        mark.segments.some((g) => g.content.from <= from && g.content.to >= main.head),
    );
  // In front of the marks the format's own write is the heading's replacement already.
  if (!own && main.head === from) return tr;
  return {
    changes: own
      ? tr.changes
      : { from, to: main.head, insert: start.sliceDoc(from, main.head) + String(typed) },
    selection: EditorSelection.cursor(main.head + String(typed).length),
    annotations: own ? [...annotationsOf(tr), trackedEditAnnotation.of(true)] : annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/** Typed syntax that needs more than typing. Below the tracked layer's filter, which runs after. */
export const typedSyntax = Prec.low([
  closeFence,
  escapeMarker,
  startSublist,
  turnSublist,
  apartFromList,
  headingLevel,
]);
