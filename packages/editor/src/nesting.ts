// How deep the parse nests quotes and lists (#2258). Each `> `, `- ` or `1. ` at the start of a line
// opens a block inside the one before, and the parse holds every open block. One line of a million
// characters of `> > > …` opened half a million, and the parse's memory grew past 4 GB; a line of
// `1. 1. 1. …` costs each new item a scan of the line before it, and 333,333 of them parsed for
// minutes. CommonMark sets no depth, and no document a person writes comes near one.
//
// On a line longer than `LONG_LINE`, past `MAX_DEPTH` open blocks, the rest of the line is a
// paragraph inside the deepest block: its markers are its text, drawn as typed, and a line after it
// that would continue it lazily is read on its own. A shorter line nests as deep as it says, as
// CommonMark reads it: its cost is its length, and the keys on it read the blocks the file holds.
// The bound is on what the editor draws, never on what a key writes: on a line the bound cut
// (`cutByBound`) no key writes from the tree; an edit in the line's text goes through, and the format
// reads it with the whole line, and one that would change the line's quotes and lists is told
// (`cutLineGuard`). The bound reads the text alone, never a clock, so the same file always parses the
// same way. The text itself is never touched: a file over the bound opens,
// shows and saves byte for byte as it is.

import { syntaxTree } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import type { BlockContext, Line, MarkdownConfig } from '@lezer/markdown';
import { viewModeField } from './tracked/field.ts';
import { refusedEditEffect } from './tracked/typing.ts';

/** The most quotes and lists the parse holds open at once on a long line (a list and its item
 * count as two). */
export const MAX_DEPTH = 100;

/** How long a line is, in characters, before the parse holds it to `MAX_DEPTH`. */
export const LONG_LINE = 4096;

const space = (code: number) => code === 32 || code === 9 || Number.isNaN(code);
const digit = (code: number) => code >= 48 && code <= 57;

/**
 * How many blocks the line, where it stands, opens: one for a quote (`>`), two for a list item that
 * starts a list (`-`, `+`, `*`, `1.`, `1)`: the list and its item), and none for anything else. A
 * thematic break (`- - -`, `***`) opens nothing, and is left to its own parser.
 */
function opens(line: Line): 0 | 1 | 2 {
  const { text, pos, next } = line;
  if (next === 62 /* > */) return 1;
  if ((next === 45 || next === 43 || next === 42) /* - + * */ && space(text.charCodeAt(pos + 1))) {
    return /^([-*_])([ \t]*\1){2,}[ \t]*$/.test(text.slice(pos)) ? 0 : 2;
  }
  let end = pos;
  while (end < text.length && end - pos < 9 && digit(text.charCodeAt(end))) end++;
  const mark = text.charCodeAt(end);
  return end > pos && (mark === 46 || mark === 41) /* . ) */ && space(text.charCodeAt(end + 1))
    ? 2
    : 0;
}

/** The node a paragraph cut by the bound holds at its start: empty, and drawn as nothing. */
export const HELD = 'NestingHeld';

/** At the bound, a long line that would open more blocks than it allows is a paragraph, to its
 * end. */
function holdDepth(cx: BlockContext, line: Line): boolean {
  if (line.text.length <= LONG_LINE || line.indent - line.baseIndent >= 4) return false;
  const more = opens(line);
  // The document itself is the first block on the stack. An item in a list that is already open
  // opens only itself, so a list counts as one there.
  const open = cx.depth - 1;
  const inList = /^(BulletList|OrderedList)$/.test(cx.parentType().name);
  if (more === 0 || open + (more === 2 && inList ? 1 : more) <= MAX_DEPTH) return false;
  const from = cx.lineStart + line.pos;
  const rest = line.text.slice(line.pos);
  const inline = [cx.elt(HELD, from, from), ...cx.parser.parseInline(rest, from)];
  cx.addElement(cx.elt('Paragraph', from, from + rest.length, inline));
  cx.nextLine();
  return true;
}

/** The parse holds at most `MAX_DEPTH` quotes and lists open at once on a long line. */
export const boundedNesting: MarkdownConfig = {
  defineNodes: [{ name: HELD }],
  parseBlock: [{ name: 'BoundedNesting', before: 'IndentedCode', parse: holdDepth }],
};

/**
 * Whether the line at `pos` was cut by the bound: the parse read the rest of a line as a paragraph
 * where it opened more blocks than the bound allows. The editor's tree there is not the file's, so
 * the block keys, which write from it, leave such a line to the plain keys and the format.
 */
export function cutByBound(state: EditorState, pos: number): boolean {
  return heldStart(state, pos) >= 0;
}

/**
 * Where the paragraph that the bound made of the rest of the line at `pos` starts: past the line's
 * first `MAX_DEPTH` blocks' markers. -1 where the bound didn't cut the line.
 */
export function heldStart(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos);
  // Only a long line is cut, and a key on any other reads nothing here.
  if (line.length <= LONG_LINE) return -1;
  const tree = syntaxTree(state);
  if (tree.length < line.to) return -1;
  let start = -1;
  let done = false;
  tree.iterate({
    from: line.from,
    to: line.to,
    enter: (node) => {
      if (done) return false;
      // The mark is a paragraph's first child; the paragraph's inline nodes aren't read.
      if (node.name === 'Paragraph') {
        done = true;
        if (node.node.firstChild?.name === HELD) start = node.from;
        return false;
      }
      return undefined;
    },
  });
  return start;
}

/** What the person is told where an edit would change a cut line's quotes and lists. */
export const CUT_LINE =
  'This line nests its quotes and lists too deeply to change them here. Typing in its text still works, and Plain edits all of it.';

/** The quote and list markers at the start of a cut line's held text, with their spaces. */
const MARKERS = /^(?:[ \t]*(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))*[ \t]*/;

/** The edits a person makes: the guard reads these, and lets anything else (undo, a reload) be. */
const PERSONS = ['input', 'delete', 'move', 'indent'];

/**
 * On a line the bound cut, outside Plain, the editor's tree holds fewer quotes and lists than the
 * file, and no key may plan a write from it: CodeMirror's Markdown keys (Return continues the
 * markup, Backspace takes a marker out) would write the tree's markup, not the file's (#2258's
 * review, round 2). An edit there goes through where it stays inside the line's text, past the
 * bound and the markers after it, on that line, with no line break, which the format reads with
 * the whole line; anything
 * else that touches the line (Return, Backspace or Delete across its markers or its line break, a
 * paste of lines, a list or quote command) writes nothing, and the person is told why.
 */
// CodeMirror runs the filters from the lowest precedence to the highest, and of one precedence the
// last registered first: `createEditor` registers this one last of its own, so that it runs first.
export const cutLineGuard = Prec.lowest(
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || !PERSONS.some((event) => tr.isUserEvent(event))) return tr;
    const state = tr.startState;
    if (state.field(viewModeField, false) === 'raw') return tr;
    let told = false;
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      if (told) return;
      const first = state.doc.lineAt(from);
      const last = state.doc.lineAt(to);
      for (let n = first.number; n <= last.number && !told; n++) {
        const line = state.doc.line(n);
        const held = line.length > LONG_LINE ? heldStart(state, line.from) : -1;
        if (held < 0) continue;
        // The text starts past the markers the bound left as text, which the file reads as quotes
        // and lists all the same.
        const markers = MARKERS.exec(state.doc.sliceString(held, line.to))![0].length;
        const inside =
          first.number === last.number &&
          from >= held + markers &&
          !/[\r\n]/.test(inserted.toString());
        if (!inside) told = true;
      }
    });
    return told ? { effects: refusedEditEffect.of(CUT_LINE) } : tr;
  }),
);
