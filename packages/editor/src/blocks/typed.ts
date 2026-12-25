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
// - Text typed in front of a quote's `>` marks, where the view hides them: after them, in the quote
//   (#2419).
// - Text typed in front of a continuation line's indentation, which the view hides: where the
//   line's text starts (#2428).

import type { SyntaxNode } from '@lezer/common';
import type { MarkRange } from '@redlines/format';
import {
  EditorSelection,
  EditorState,
  Prec,
  StateField,
  Transaction,
  type Annotation,
  type Line,
} from '@codemirror/state';
import {
  authorFacet,
  parsedField,
  trackedEditAnnotation,
  viewModeField,
} from '../tracked/field.ts';
import { trackingField } from '../tracked/typing.ts';
import { textStart } from './edits.ts';
import { caretAfterText } from './keys.ts';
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
  const found = /^((?:[ \t]*>[ \t]?)*[ \t]+)([-*+]|\d{1,9}[.)])([ \t]+)([-*+]|1[.)])[ \t]+$/.exec(
    before,
  );
  if (!found) return tr;
  const [, lead, outer, , inner] = found as unknown as [string, string, string, string, string];
  if (/^[-*+]$/.test(outer) === /^[-*+]$/.test(inner)) return tr;
  // The outer marker is an item nested in another: the line above it in the list is an item's.
  const block = blockAt(start, main.head);
  const items = block?.containers.filter((c) => c.kind === 'item') ?? [];
  if (items.length < 3 || items.some((c) => c.task)) return tr;
  // Only the marker changes, from the item's marker to the caret: with Track Changes on, inside the
  // author's own insertion of the new item, the insertion as typed (#2367), no replacement of the
  // text above it, which would strike the parent's text and take another person's marks near it in.
  return {
    changes: { from: line.from + lead.length, to: main.head, insert: `${inner} ${typed}` },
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

/** A line's quote marks, the spaces after them and its list markers: what the view draws apart from
 * its text. */
const LEAD = /^(?: {0,3}>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?)*/;

/**
 * Text typed in a quote's `>` marks at the start of a line, which the view hides: the caret can rest
 * in front of them on a blank line between the quote's paragraphs, where no block's text starts to
 * move it past them (#2419). The text goes into the quote: after the marks, or on a blank line, as a
 * paragraph of its own there. Typed in front of them it would start a paragraph outside the quote,
 * and with Track Changes on take the quote, with another person's pending changes in it, into the
 * old text of a replacement.
 */
const intoQuote = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  const inserted: string[] = [];
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || inserted.length > 0) single = false;
    inserted.push(text.toString());
  });
  const [typed] = inserted;
  if (!single || !typed || /\n/.test(typed)) return tr;
  // A `>` or white space typed there is the line's syntax, not its text, and so is a lone `-`, `*`,
  // `+` or `#`, an item or a heading in waiting: it is written where it is typed, as before.
  if (/^(?:[>\s]+|[-*+#])$/.test(typed)) return tr;
  const line = start.doc.lineAt(main.head);
  const marks = /^(?: {0,3}>[ \t]?)+/.exec(line.text)?.[0];
  if (!marks) return tr;
  // A callout's title line (`> [!NOTE]`): its marker is the callout's syntax, and a letter in front
  // of it would end the callout. Written as typed.
  if (/^\[!/.test(line.text.slice(marks.length).trimStart())) return tr;
  // Where the line's text starts: past an item's marker and the spaces around it, which the view
  // draws apart from the text; on a line of text alone, right after the marks, as typing there
  // writes it.
  const lead = LEAD.exec(line.text)?.[0] ?? '';
  const item = /(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/.test(line.text.slice(marks.length, lead.length));
  const blankLine = !/\S/.test(line.text.slice(marks.length));
  // A paragraph's line may start with spaces after the marks, which the view hides too: its text
  // starts past them.
  // But on the line that Shift-Return just made, the spaces it carried down with the rest of the
  // line are text, not indentation: the text starts right after the marks (#2559, as #2534 has it
  // after an item's marker). Any other line under a hard break steps past its indentation.
  const carried = !blankLine && carriedAt(start, line, main.head);
  const spaces = carried ? 0 : /^[ \t]*/.exec(line.text.slice(marks.length))![0].length;
  const text = line.from + (item ? lead.length : marks.length + (blankLine ? 0 : spaces));
  // In front of the marks, or in front of an item's marker (`> ‸- item`). On a blank line between
  // two lines of the quote's text, which the caret steps over whole so that a click lands at either
  // end of it, past the marks too: typed there the letter would join the text around it. A blank
  // line under another, under a hard break, or under a pending line break that Return wrote
  // (#111), is where Return or Shift-Return opens an empty line, and is left as typed.
  const quoteText = (n: number) =>
    n >= 1 &&
    n <= start.doc.lines &&
    /\S/.test(start.doc.line(n).text.replace(/^(?: {0,3}>[ \t]?)+/, ''));
  // Under a hard break or a pending line break, the blank line is the empty line that Return or
  // Shift-Return opened, at either end: a letter there goes on it, as typed.
  const underBreak =
    blankLine &&
    line.number > 1 &&
    /(?:\\|<!--split [a-z0-9]+-->)$/.test(start.doc.line(line.number - 1).text);
  if (underBreak) return tr;
  const between = blankLine && quoteText(line.number - 1) && quoteText(line.number + 1);
  if (main.head >= (blankLine ? (between ? line.to + 1 : line.from + marks.length) : text)) {
    return tr;
  }
  // Past an item's markers, a task's box and the one space after them, the caret is in the item's
  // text: a space that Return carried down to the start of a new item stands after it, and the
  // letter goes where the caret is, in front of that space (#2534, as #2331 outside a quote).
  if (item) {
    const marked = lead.replace(/[ \t]+$/, '');
    const textStart = line.from + marked.length + (marked.length < lead.length ? 1 : 0);
    if (main.head >= textStart) return tr;
  }
  // A quote's line, and no code's: its `>` marks are syntax, not text.
  const tree = treeThrough(start, line.to);
  let quoted = false;
  for (const at of [line.from + marks.length - 1, Math.min(text, line.to)]) {
    for (let node = tree.resolveInner(at, 1) as SyntaxNode | null; node; node = node.parent) {
      if (CODE_NODES.has(node.name)) return tr;
      if (node.name === 'Blockquote') quoted = true;
    }
  }
  if (!quoted) return tr;
  if (!blankLine) {
    return {
      changes: { from: text, insert: typed },
      selection: EditorSelection.cursor(text + typed.length),
      annotations: annotationsOf(tr),
      effects: tr.effects,
      scrollIntoView: tr.scrollIntoView,
    };
  }
  // A blank line of the quote, between its blocks: the text is a paragraph of its own there, with
  // blank lines of the quote around it. On the blank line itself it would join the blocks around
  // it into one paragraph. It is written from the end of the line above, so that with Track
  // Changes on it is one insertion after the block above, and the blocks around it are no part of
  // the change. Over more blank lines of the quote, it is written after the nearest block above.
  // A quote whose first lines are blank has no block above to write after, and the line is left as
  // it is (#2419).
  let n = line.number - 1;
  while (n >= 1 && /^(?: {0,3}>[ \t]?)+$/.test(start.doc.line(n).text)) n--;
  if (n < 1) return tr;
  const above = start.doc.line(n);
  const aboveLead = LEAD.exec(above.text)?.[0] ?? '';
  const bare = marks.replace(/[ \t]+$/, '');
  // An empty item is a block above too (#2419), but not a `-` that underlines a setext heading.
  const emptyText = !/\S/.test(above.text.slice(aboveLead.length));
  if (
    emptyText &&
    (!/(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/.test(aboveLead.slice(bare.length)) ||
      blockAt(start, above.from)?.kind === 'heading')
  ) {
    return tr;
  }
  // A setext heading's underline or a rule above: the paragraph written after it would be read with
  // it, and the key is written as typed.
  if (
    !emptyText &&
    /^[ \t]*(?:=+|-+|(?:[-*_][ \t]*){3,})[ \t]*$/.test(
      above.text.replace(/^(?: {0,3}>[ \t]?)+/, ''),
    )
  ) {
    return tr;
  }
  // After an item's line, where the block below goes on in the item: at the item's content column,
  // so that the list goes on around the new paragraph.
  const below = start.doc.lines > line.number ? start.doc.line(line.number + 1).text : '';
  const column = aboveLead.length - bare.length;
  const inItem =
    /(?:[-*+]|\d{1,9}[.)])[ \t]/.test(aboveLead.slice(bare.length)) &&
    below.startsWith(bare) &&
    /^[ \t]*/.exec(below.slice(bare.length))![0].length >= column;
  const prefix = inItem ? bare + ' '.repeat(column) : `${bare} `;
  // Over a blank line inside a pending mark that spans the blocks around it, the paragraph is
  // written after the mark's closer, where that ends the paragraph it is in; else as before (the
  // mark is never parted in two).
  let from = above.to;
  const marksOf = start.field(parsedField).marks;
  const spanning = markAcross(marksOf, line);
  if (spanning !== undefined) {
    const close = start.doc.lineAt(spanning);
    const next = close.number < start.doc.lines ? start.doc.line(close.number + 1).text : '';
    if (spanning !== close.to || !(next === '' || /^(?: {0,3}>[ \t]?)*$/.test(next))) return tr;
    if (!close.text.startsWith(bare)) return tr;
    from = close.to;
  }
  // Next to another person's change that ends the line written after, or a format change of theirs
  // on it, the paragraph written there would take their change into the author's replacement. It
  // is written in front of the block below instead, their change left as it is, and the caret goes
  // after the letter, which the tracked layer's caret would leave behind. Where that block can't
  // take it, the key is written as typed. So it is under an empty item (#2419): a marker can't
  // stand at the end of an item with no space after its marker (`> -`), and the paragraph would be
  // written with the blocks around it, another person's changes in them taken in.
  const handle = start.facet(authorFacet)?.handle;
  const at = start.doc.lineAt(from);
  const theirs = marksOf.some(
    (mark) =>
      mark.entry.by !== handle &&
      mark.segments.some(
        (g) =>
          (mark.kind === 'fmt' && g.open.from <= at.to && (g.close?.to ?? g.open.to) >= at.from) ||
          (g.close !== undefined && g.close.to === at.to && g.close.to !== spanning),
      ),
  );
  if (theirs || emptyText) {
    const next = start.doc.lines > line.number ? start.doc.line(line.number + 1) : undefined;
    if (spanning !== undefined || !next?.text.startsWith(bare) || (inItem && !emptyText)) return tr;
    // Under an empty item, over two blank lines of the quote, the paragraph takes the second one's
    // place, so that one blank line stays on each side of it (#2526's review).
    let below = next;
    const blankBelow =
      emptyText && /^[ \t]*$/.test(next.text.slice(bare.length)) && next.number < start.doc.lines;
    if (blankBelow) {
      below = start.doc.line(next.number + 1);
      if (!below.text.startsWith(bare)) return tr;
    }
    // Only in front of a paragraph's line of the same quote, its text at the quote's own column: an
    // item, a nested quote, a fence, a table, a heading, a rule, an HTML block, indented code, or a
    // line of an item's content below would lose its syntax or its item to the letter (#2429's and
    // #2526's reviews), and the key is written as typed there.
    const rest = below.text.slice(bare.length);
    if (emptyText && !/^ ?\S/.test(rest)) return tr;
    if (
      /^[ \t]*(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|`{3}|~{3}|\||#{1,6}(?:[ \t]|$)|<|(?:[-*_][ \t]*){3,}$)/.test(
        rest,
      ) ||
      /^ ?(?:\t| {4})/.test(rest)
    ) {
      return tr;
    }
    // Under an empty item, on either of two blank lines of the quote, the paragraph takes the
    // second one's place, so that one blank line stays on each side of it (#2526's review, round
    // 2). Written at the end of the first blank line, or of the line above the second, so that it
    // is an insertion and the blank lines stay as they are, their spaces and all: a replacement of
    // a space would be written wide, with the blocks around it (round 3), and a write after the
    // second line's marks would leave the insertion's split outside its group (the final check).
    if (emptyText && (blankBelow || n < line.number - 1)) {
      const point = blankBelow ? line.to : start.doc.line(line.number - 1).to;
      return {
        changes: { from: point, insert: `\n${bare} ${typed}` },
        selection: EditorSelection.cursor(point + bare.length + 2 + typed.length),
        annotations: [...annotationsOf(tr), caretAfterText(point + 1, `${bare} ${typed}`)],
        effects: tr.effects,
        scrollIntoView: tr.scrollIntoView,
      };
    }
    const point = next.from + bare.length;
    return {
      changes: { from: point, insert: ` ${typed}\n${bare}${blankBelow ? '' : `\n${bare}`}` },
      selection: EditorSelection.cursor(point + 1 + typed.length),
      annotations: [...annotationsOf(tr), caretAfterText(next.from, `${bare} ${typed}`)],
      effects: tr.effects,
      scrollIntoView: tr.scrollIntoView,
    };
  }
  const insert = `\n${bare}\n${prefix}${typed}`;
  const end = from + insert.length;
  return {
    changes: { from, insert },
    selection: EditorSelection.cursor(end),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * The white space that Shift-Return just carried down to the start of the line it made, with the
 * rest of the line (`one ‸ two` → `one\⏎‸ two`): text of the line, not indentation, so that a letter
 * typed in front of it goes where the caret is (#2559, #2475's review). It belongs to the key, not
 * to the line's shape: a line under a hard break may have indentation of its own, and a quoted
 * item's lines always have the item's. It is cleared by any other edit of the person's (typing,
 * Undo, Redo), by an edit from elsewhere that touches it, and by a caret that leaves the line; a
 * file opened again starts without it.
 */
export const carriedField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(value, tr) {
    if (tr.docChanged && tr.isUserEvent('input.break.line')) {
      const { main } = tr.state.selection;
      if (!main.empty) return null;
      const line = tr.state.doc.lineAt(main.head);
      const white = /^[ \t]*/.exec(tr.state.sliceDoc(main.head, line.to))![0].length;
      return white > 0 ? { from: main.head, to: main.head + white } : null;
    }
    if (!value) return null;
    if (tr.docChanged) {
      if (tr.annotation(Transaction.userEvent) !== undefined) return null;
      if (tr.changes.touchesRange(value.from, value.to)) return null;
      value = { from: tr.changes.mapPos(value.from), to: tr.changes.mapPos(value.to) };
    }
    const { main } = tr.state.selection;
    const line = tr.state.doc.lineAt(value.from);
    return main.head >= line.from && main.head <= line.to ? value : null;
  },
});

/** Whether `line` is the one that Shift-Return just made, and `at` in the white space it carried
 * down (`carriedField`). */
function carriedAt(state: EditorState, line: Line, at: number): boolean {
  const carried = state.field(carriedField, false);
  return !!carried && carried.from >= line.from && carried.from <= line.to && at <= carried.to;
}

/** Where the text of `line` starts when it is a paragraph's line after its first, past its quote
 * marks and its indentation, which are no syntax of its own; null on any other line. */
function continuationText(state: EditorState, line: Line): number | null {
  if (line.number === 1) return null;
  const marks = /^(?: {0,3}>[ \t]?)*/.exec(line.text)![0].length;
  const indent = /^[ \t]*/.exec(line.text.slice(marks))![0].length;
  const text = line.from + marks + indent;
  if (text >= line.to) return null;
  let node = treeThrough(state, line.to).resolveInner(text, 1) as SyntaxNode | null;
  // A task's text parses as `Task`, not `Paragraph`: its lines after the first are the same.
  while (node && node.name !== 'Paragraph' && node.name !== 'Task') {
    if (CODE_NODES.has(node.name)) return null;
    node = node.parent;
  }
  return node && node.from < line.from ? text : null;
}

/**
 * Text typed in a paragraph's continuation line, in front of the indentation that the view hides
 * (`> two⏎>   ‸ more` with the caret before the spaces): it goes where the line's text starts, as
 * the line reads. Typed in front of the spaces it would become the line's text with them after it,
 * and with Track Changes on the paragraph's replacement, which takes in another person's pending
 * change in the paragraph (#2428).
 */
const pastIndent = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent('input.type') || tr.isUserEvent('input.type.compose')) {
    return tr;
  }
  const { startState: start } = tr;
  if (start.field(viewModeField, false) === 'raw') return tr;
  const { main } = start.selection;
  if (start.selection.ranges.length > 1 || !main.empty) return tr;
  const inserted: string[] = [];
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (fromA !== main.head || toA !== main.head || inserted.length > 0) single = false;
    inserted.push(text.toString());
  });
  const [typed] = inserted;
  if (!single || !typed || /\n/.test(typed)) return tr;
  const line = start.doc.lineAt(main.head);
  // The cheap test first: only a caret between the line's quote marks and the end of the white space
  // after them can move, and a letter in the middle of a line pays for no tree.
  const marks = /^(?: {0,3}>[ \t]?)*/.exec(line.text)![0].length;
  const white = /^[ \t]*/.exec(line.text.slice(marks))![0].length;
  if (main.head < line.from + marks || main.head >= line.from + marks + white) return tr;
  // On the line that Shift-Return just made, the white space after the caret is text the key
  // carried down (`carriedField`), not indentation: the letter goes
  // where the caret is (#2475's review, as #2534 in a quote).
  if (carriedAt(start, line, main.head)) return tr;
  const text = continuationText(start, line);
  if (text === null || main.head >= text) return tr;
  return {
    changes: { from: text, insert: typed },
    selection: EditorSelection.cursor(text + typed.length),
    annotations: annotationsOf(tr),
    effects: tr.effects,
    scrollIntoView: tr.scrollIntoView,
  };
});

/**
 * The end of the closer of a pending mark that opens before `line` and closes after it, if any: the
 * line is inside the mark. Read from the parse.
 */
function markAcross(marks: readonly MarkRange[], line: Line): number | undefined {
  for (const mark of marks) {
    for (const g of mark.segments) {
      if (g.close && g.open.from < line.from && g.close.to > line.to) return g.close.to;
    }
  }
  return undefined;
}

/** Typed syntax that needs more than typing. Below the tracked layer's filter, which runs after. */
export const typedSyntax = Prec.low([
  carriedField,
  intoQuote,
  pastIndent,
  closeFence,
  escapeMarker,
  startSublist,
  turnSublist,
  apartFromList,
  headingLevel,
]);
