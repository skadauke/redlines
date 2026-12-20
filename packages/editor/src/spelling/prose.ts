// The prose a spell checker reads (#1391): the text the page shows of each paragraph, heading and
// table cell, without what isn't prose. Code, URLs, HTML, comments, citation keys, math (inline, or
// a display, in its own block or in a paragraph), shortcodes and the front matter are never sent,
// and neither is the ledger, Plain, nor the markers of tracked changes, which the page hides
// (`shownRuns`). Markdown's marks (`**`, `#`, `>`, `[` and `](`) are left out, so that
// `un**believ**able` is one word; anything else left out becomes a space, so that it parts the
// words on either side as it does on the page.

import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { Range } from '@redlines/format';
import { dialectFacet } from '../dialect.ts';
import { mathOf } from '../preview/math.ts';
import { tablesField } from '../table/model.ts';
import { shownRuns } from '../tracked/corrections.ts';
import { bodyEnd, parsedField, viewModeField } from '../tracked/field.ts';

/** A stretch of the text a checker reads: the document's text at `from`, or a space put in. */
interface Piece {
  text: string;
  /** Where the text is in the document, or null for a space that stands for what was left out. */
  from: number | null;
}

/** One block of prose: a paragraph, a heading or a table cell, as a checker reads it. */
export interface ProseUnit extends Range {
  /** What the checker reads. */
  text: string;
  pieces: readonly Piece[];
}

/** The blocks whose text is prose. Anything else (code, HTML, math, the front matter) is not. */
const PROSE_BLOCKS = new Set([
  'Paragraph',
  'ATXHeading1',
  'ATXHeading2',
  'ATXHeading3',
  'ATXHeading4',
  'ATXHeading5',
  'ATXHeading6',
  'SetextHeading1',
  'SetextHeading2',
]);

/** What is no prose inside a block, read as a space. */
const NOT_PROSE = new Set([
  'InlineCode',
  'URL',
  'Autolink',
  'LinkLabel',
  'LinkTitle',
  'HTMLTag',
  'HtmlInlineTag',
  'HtmlBreak',
  'HtmlWbr',
  'Comment',
  'ProcessingInstruction',
  'Entity',
  'Escape',
  'Emoji',
  'ScriptTag',
]);

/** What isn't caught by the parser but is no prose either, read as a space. */
const NOT_PROSE_TEXT = [
  // A citation key, narrative or in brackets: `@smith2020`, `[@doe99, p. 3]`'s key.
  /(?<![\p{L}\p{N}_.@])@[\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]*/gu,
  // A Quarto shortcode, and attributes: `{{< include x.qmd >}}`, `{#fig-a .wide}`.
  /\{\{<[^\n]*?>\}\}/g,
  /\{[#.][^}\n]*\}/g,
  // A bare web address, which the parser leaves as text in some places.
  /\bhttps?:\/\/[^\s<>()]+/g,
];

/** Whether a node is one of Markdown's marks: removed, not spaced. */
const isMark = (name: string) => name.endsWith('Mark') || name === 'TaskMarker';

/** The ranges of `from`–`to` that are no prose: marks to remove, the rest to space. */
function leftOut(state: EditorState, from: number, to: number): { range: Range; mark: boolean }[] {
  const out: { range: Range; mark: boolean }[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (node.to <= from || node.from >= to) return;
      if (NOT_PROSE.has(node.name)) {
        out.push({ range: { from: node.from, to: node.to }, mark: false });
        return false;
      }
      if (isMark(node.name)) out.push({ range: { from: node.from, to: node.to }, mark: true });
      return undefined;
    },
  });
  // Math, inline or a display, as the preview reads it (preview/math.ts).
  for (const math of mathOf(state.doc, state.facet(dialectFacet))) {
    if (math.to > from && math.from < to)
      out.push({ range: { from: math.from, to: math.to }, mark: false });
  }
  const text = state.sliceDoc(from, to);
  for (const pattern of NOT_PROSE_TEXT) {
    pattern.lastIndex = 0;
    for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
      const start = from + found.index;
      out.push({ range: { from: start, to: start + found[0].length }, mark: false });
    }
  }
  return out.sort((a, b) => a.range.from - b.range.from);
}

/** The prose of `from`–`to` (a block's text), as the pieces a checker reads. */
function unitOf(state: EditorState, from: number, to: number): ProseUnit | null {
  const out = leftOut(state, from, to);
  const pieces: Piece[] = [];
  const space = () => {
    const last = pieces.at(-1);
    if (last && last.from === null) return;
    pieces.push({ text: ' ', from: null });
  };
  for (const run of shownRuns(state, from, to)) {
    let pos = run.from;
    for (const { range, mark } of out) {
      if (range.to <= pos || range.from >= run.to) continue;
      if (range.from > pos) pieces.push({ text: state.sliceDoc(pos, range.from), from: pos });
      if (!mark) space();
      pos = Math.max(pos, Math.min(range.to, run.to));
    }
    if (pos < run.to) pieces.push({ text: state.sliceDoc(pos, run.to), from: pos });
  }
  const text = pieces.map((piece) => piece.text).join('');
  if (!/\p{L}/u.test(text)) return null;
  return { from, to, text, pieces };
}

/**
 * The prose units that meet `from`–`to`, in order: every paragraph, heading and table cell there,
 * whole. None in Plain, in the front matter or in the ledger.
 */
export function proseUnits(state: EditorState, from: number, to: number): ProseUnit[] {
  if (state.field(viewModeField, false) === 'raw') return [];
  const ledger = bodyEnd(state.field(parsedField));
  const end = Math.min(to, ledger ?? state.doc.length);
  const units: ProseUnit[] = [];
  const tables = state.field(tablesField, false) ?? [];
  syntaxTree(state).iterate({
    from,
    to: end,
    enter(node) {
      if (node.name === 'FrontMatter' || node.name === 'Table') return false;
      if (!PROSE_BLOCKS.has(node.name)) return undefined;
      const unit = unitOf(state, node.from, Math.min(node.to, ledger ?? node.to));
      if (unit) units.push(unit);
      return false;
    },
  });
  for (const table of tables) {
    if (table.to < from || table.from > end) continue;
    for (const row of table.rows) {
      for (const cell of row.cells) {
        if (cell.textTo < from || cell.textFrom > end) continue;
        const unit = unitOf(state, cell.textFrom, cell.textTo);
        if (unit) units.push(unit);
      }
    }
  }
  return units.sort((a, b) => a.from - b.from);
}

/**
 * Where an offset into a unit's text is in the document: in the piece that holds it, at its start
 * (`side` 1) or its end (-1). Null for an offset in a space that was put in.
 */
export function docPos(unit: ProseUnit, offset: number, side: -1 | 1): number | null {
  let at = 0;
  for (const piece of unit.pieces) {
    const end = at + piece.text.length;
    const inside = side > 0 ? offset >= at && offset < end : offset > at && offset <= end;
    if (inside) return piece.from === null ? null : piece.from + (offset - at);
    at = end;
  }
  return null;
}
