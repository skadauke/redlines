// Tab and Shift-Tab in list items (design: block editing, "Tab and Shift-Tab; numbered sublists").
// Tab anywhere in an item indents it under the item above it, with its nested items; Shift-Tab
// outdents it. Each is the format's block change (`trackedFormat`, `untrackedFormat`), which with
// Track Changes on writes `<!--fmt … was=indent=N-->`, and on an item that is all your own pending
// insertion edits its text and writes no mark. What the format refuses (the first item of a list,
// a list with too many pending changes to check) is said in its words.
//
// `planTab` decides by the block at the caret and returns null where it isn't in a list item, so
// that the keys of other kinds of block (code, tables) can be tried beside it.

import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { type ChangeSpec, EditorSelection, type EditorState } from '@codemirror/state';
import {
  accept,
  applyChanges,
  EditError,
  parse,
  reject,
  trackedEdits,
  type FormatOp,
  type TextChange,
  widenedFirstEdits,
} from '@redlines/format';
import { blockFormat, caretKeptInLine, contextFor, trackingField } from '../tracked/typing.ts';
import { authorFacet, parsedField } from '../tracked/field.ts';
import { EMPTY_ITEM, unsoundEmptyItem } from './empty-item.ts';
import { type Item, itemsAround, type KeyEdit, nothing } from './edits.ts';
import { openBlock, recordField } from './open.ts';
import { readsWorse } from './read-check.ts';
import { type Block, blockAt } from './structure.ts';
import { takesCodeKeys } from './code.ts';
import { pushAll } from '../many.ts';

/** The innermost list item that a paragraph block is in, with the text position that stands for it. */
function itemOf(state: EditorState, block: Block, pos: number) {
  if (block.kind !== 'paragraph' || block.containers.at(-1)?.kind !== 'item') return null;
  const item = itemsAround(state, block)[0];
  if (!item) return null;
  // The first paragraph of the item takes the position as it is, in its text; a later paragraph
  // stands for the item by the start of its first paragraph's text, where the format finds it.
  const first = block.lines.from <= item.line.to && block.lines.to >= item.line.from;
  const mark = item.node.getChild('ListMark');
  const at = first
    ? Math.min(Math.max(pos, block.text.from), block.text.to)
    : Math.min(item.line.to, (mark?.to ?? item.line.from) + 1);
  return { item, at };
}

const FIRST_ITEM = 'The first item has no item above it to go under.';
const THEIR_SPLIT =
  "Another person's pending change made this item. Accept or reject it before indenting or outdenting it.";
const NOT_UNDER_TEXT = "An empty item can't go under a line of text. Type in the item first.";
const READS_OTHERWISE = "This item can't go under an empty item. Type in that item first.";
const NOT_ITEM = 'Only a list item can be indented or outdented.';
const NO_PARENT =
  "This item isn't under another item. Backspace at its start takes the bullet away.";

/**
 * A plain edit of an empty item's line, with the caret kept in place. With Track Changes on the
 * edit is final, as it stands, no typing: of the break of the item's own pending split, or of a
 * line no reader sees the indentation of.
 */
function planned(
  state: EditorState,
  changes: ChangeSpec[],
  more: Partial<KeyEdit> = {},
  item?: Item,
): KeyEdit {
  const { head } = state.selection.main;
  // Another person's pending split made the break: its prefix is theirs, and the tracked layer
  // takes no edit of it until their change is decided, so it is refused, in words.
  const me = state.facet(authorFacet)?.handle;
  const theirs =
    item !== undefined &&
    item.line.number > 1 &&
    state
      .field(parsedField)
      .marks.some(
        (mark) =>
          mark.kind === 'split' &&
          mark.entry.by !== me &&
          mark.segments.some((g) => g.open.to === state.doc.line(item.line.number - 1).to),
      );
  if (theirs) return { ...nothing(state), userEvent: 'indent', refusal: THEIR_SPLIT };
  const plain: KeyEdit = {
    changes,
    selection: EditorSelection.single(state.changes(changes).mapPos(head, 1)),
    userEvent: 'indent',
    caretAt: head,
    ...more,
  };
  if (!state.field(trackingField, false)) return plain;
  // The edit is final, as it stands, only where the format's check finds that the file reads as it
  // did, in every order of decisions (#465); otherwise the list that holds the item is replaced.
  const text = state.doc.toString();
  if (!readsWorse(text, state.changes(changes).apply(state.doc).toString())) {
    return { ...plain, final: true };
  }
  const edits = changes.map((change) => {
    const {
      from,
      to = from,
      insert = '',
    } = change as { from: number; to?: number; insert?: string };
    return { from, to, insert: String(insert) };
  });
  try {
    const widened = widenedFirstEdits(text, edits, contextFor(state));
    const caret = caretKeptInLine(state, widened.changes, head);
    return {
      ...plain,
      caretAt: undefined,
      caretExact: caret,
      changes: widened.changes,
      selection: EditorSelection.single(caret),
      final: true,
    };
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return { ...nothing(state), userEvent: 'indent', refusal: error.message };
  }
}

/**
 * Tab or Shift-Tab in an empty item, which has no text for the format to write a change around:
 * the item's marker line takes the indentation of its sibling above, or of its parent, as the line
 * of an item that was typed would. Where Track Changes is on, that is the break of the item's own
 * pending split, and no mark. A numbered item that becomes the first of a new sublist is `1.`.
 */
function planEmptyItem(state: EditorState, item: Item, outdent: boolean): KeyEdit {
  const { doc } = state;
  const mark = item.node.getChild('ListMark');
  if (!mark) return nothing(state);
  const line = item.line;
  const head = state.selection.main.head;
  if (outdent) {
    const parent = itemsAround(state, blockAt(state, head)!)[1];
    if (!parent) return { ...nothing(state), userEvent: 'indent' };
    const changes: ChangeSpec[] = [{ from: line.from, to: mark.from, insert: parent.indent }];
    // An open item that moves out is an ordinary item again, and Backspace right after puts it
    // back, open.
    const open = openBlock(state)?.item === true;
    const more = open ? { record: true } : {};
    // (An open item is out of the file, where no substitution can start at its line's end.)
    const under =
      open && state.field(trackingField, false)
        ? null
        : nestedMove(state, item, parent.indent.length - (mark.from - line.from));
    // (Where no tracked form reads right, the marker's line alone, as before.)
    const tracked = under?.replace ? trackedMove(state, changes[0]!, under.replace, more) : null;
    if (tracked) return tracked;
    pushAll(changes, under?.changes ?? []);
    return planned(state, changes, more, item);
  }
  let before = item.node.prevSibling;
  while (before && before.name !== 'ListItem') before = before.prevSibling;
  const above = before?.getChild('ListMark');
  if (!before || !above) return { ...nothing(state), userEvent: 'indent', refusal: FIRST_ITEM };
  // The sibling's text column: its marker and the spaces after it, as many as CommonMark counts.
  const aboveLine = doc.lineAt(above.from);
  const spaces = /^[ \t]*/.exec(aboveLine.text.slice(above.to - aboveLine.from))?.[0].length ?? 0;
  const column = above.to - aboveLine.from + Math.max(1, Math.min(spaces, 4));
  const indentation = ' '.repeat(Math.max(0, column - (mark.from - line.from)));
  // A numbered item that opens a sublist is numbered 1, as the format writes it; after items of a
  // numbered sublist it keeps its number.
  const number = /^\d+/.exec(item.marker)?.[0];
  const renumber = number && number !== '1' && !before.getChild('OrderedList');
  const changes: ChangeSpec[] = [
    renumber
      ? { from: mark.from, to: mark.from + number.length, insert: `${indentation}1` }
      : { from: mark.from, insert: indentation },
  ];
  // Under a line of text Markdown has no such item: it is open, as an empty paragraph is, if the
  // person's own Return just made it; otherwise refused.
  const found = EMPTY_ITEM.exec(line.text);
  if (
    found &&
    unsoundEmptyItem(doc, line.number, found[1]!, found[2]!.length + indentation.length, found[3]!)
  ) {
    const made = state.field(recordField, false)?.at(-1)?.caret === head;
    if (!made) return { ...nothing(state), userEvent: 'indent', refusal: NOT_UNDER_TEXT };
    return planned(state, changes, { open: { at: head, assoc: 1, item: true } }, item);
  }
  return planned(state, changes, {}, item);
}

/**
 * What Shift-Tab in an empty item does to its nested items, whose text column moves left by `-by`
 * columns with its marker: where one of them would else stand four columns or more past that
 * column, indented code and no list (walk seed 483, #1321), they all move left with it, as the
 * format moves an item's nested items when it has text, which keeps their depth among themselves;
 * otherwise they stay, as Backspace leaves what is under an item that leaves its list (design:
 * block editing, "What is nested under an item stays a list"). Track Changes off, each line's
 * indentation; on, the item's line is the break of the author's own split, written as it stands,
 * and its nested lines are one substitution that holds the old lines, from the end of the item's
 * line to the end of its last, as Backspace writes them. Null where nothing moves.
 */
function nestedMove(
  state: EditorState,
  item: Item,
  by: number,
): { changes: ChangeSpec[]; replace: ChangeSpec | null } | null {
  const lines = nestedLines(state, item);
  if (by >= 0 || !lines.length) return null;
  // The blocks right in the item (its sublist, not that sublist's own): one that would stand four
  // columns or more past the item's new text column is what makes the move needed.
  const { doc } = state;
  const column = lines[0]!.column + by;
  let needed = false;
  const tracking = state.field(trackingField, false);
  for (let child = item.node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'ListMark' || child.name === 'Task') continue;
    // Code under it is code already, and keeps being code. Untracked it moves with the rest, which
    // keeps its text; tracked, as Backspace leaves it (`leaving` in `joins.ts`), it stays where it
    // is, with the spaces its text gains, since no substitution in an item can hold it.
    if (tracking && (child.name === 'CodeBlock' || child.name === 'FencedCode')) continue;
    const row = doc.lineAt(child.from);
    if (row.number === item.line.number) continue;
    const lead = /^[ \t>]*/.exec(row.text)![0].length;
    if (lead - column >= 4) needed = true;
  }
  if (!needed) return null;
  const changes = lines.map(({ at }): ChangeSpec => ({ from: at, to: at - by }));
  if (!state.field(trackingField, false)) return { changes, replace: null };
  const from = item.line.to;
  const to = doc.lineAt(item.node.to).to;
  const moved = state.changes(changes);
  const insert = state
    .update({ changes })
    .state.doc.sliceString(moved.mapPos(from, -1), moved.mapPos(to, 1));
  return { changes: [], replace: { from, to, insert } };
}

/**
 * Shift-Tab in an empty item with Track Changes on, its nested items moved with it (`nestedMove`):
 * written as the tracked layer writes the marker's line and the substitution of the lines under
 * it, or, where those two can't stand side by side (the item's line right under the break of the
 * author's split), as one substitution from the end of the line above to the end of the item, as
 * Backspace writes an item that leaves its list under a block. Where the tracked layer refuses
 * both, the key says why and writes nothing; where both are written but read otherwise, null.
 */
function trackedMove(
  state: EditorState,
  marker: ChangeSpec,
  replace: ChangeSpec,
  more: Partial<KeyEdit>,
): KeyEdit | null {
  const { doc } = state;
  const head = state.selection.main.head;
  const text = doc.toString();
  const plain = (change: ChangeSpec) => {
    const {
      from,
      to = from,
      insert = '',
    } = change as { from: number; to?: number; insert?: string };
    return { from, to, insert: String(insert) };
  };
  const one = plain(replace);
  const mark = plain(marker);
  const above =
    doc.lineAt(mark.from).number > 1 ? doc.line(doc.lineAt(mark.from).number - 1) : null;
  const whole = above && {
    from: above.to,
    to: one.to,
    insert:
      doc.sliceString(above.to, mark.from) +
      mark.insert +
      doc.sliceString(mark.to, one.from) +
      one.insert,
  };
  const ctx = contextFor(state);
  const forms: (() => { changes: TextChange[]; markIds: readonly string[] } | null)[] = [
    // The marker's line and the lines' substitution, side by side: where the marker's line is the
    // break of the author's own split, the tracked layer writes it as it stands.
    () => trackedEdits(text, [mark, one], ctx),
  ];
  if (whole) {
    forms.push(() => trackedEdits(text, [whole], ctx));
    forms.push(() => widenedFirstEdits(text, [whole], ctx));
  }
  let error: unknown = null;
  for (const form of forms) {
    try {
      const made = form();
      if (!made) continue;
      const { changes, markIds } = made;
      const after = applyChanges(text, changes);
      if (readsWorse(text, after)) continue;
      // Every state of the decisions reads alike, a decision of one mark alone included.
      if (markIds.some((id) => decidedAloneReadsWorse(text, after, id))) continue;
      const caret = caretKeptInLine(state, changes, head);
      return {
        changes,
        selection: EditorSelection.single(caret),
        userEvent: 'indent',
        caretExact: caret,
        final: true,
        ...more,
      };
    } catch (caught) {
      if (!(caught instanceof EditError)) throw caught;
      error = caught;
    }
  }
  if (error instanceof EditError)
    return { ...nothing(state), userEvent: 'indent', refusal: error.message };
  return null;
}

/** Whether accepting or rejecting the mark `id` alone leaves a file that reads worse than `text`. */
function decidedAloneReadsWorse(text: string, after: string, id: string): boolean {
  for (const decide of [accept, reject]) {
    let decided: string;
    try {
      decided = applyChanges(after, decide(after, id));
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      continue;
    }
    if (readsWorse(text, decided)) return true;
  }
  return false;
}

/**
 * The lines of an empty item's nested items, each with where its indentation starts (after its
 * quote markers), how far its text stands in and the item's text column, both counted from the
 * line's start. Blank lines, and lazy lines not indented as far as the item's text, are left out.
 */
function nestedLines(
  state: EditorState,
  item: Item,
): { at: number; lead: number; column: number }[] {
  const { doc } = state;
  const mark = item.node.getChild('ListMark');
  if (!mark) return [];
  // The item's text column on a later line of it: its quote markers, its indentation, its marker
  // and a space.
  const column = item.indent.length + (mark.to - mark.from) + 1;
  const quotes = /^(?:[ \t]*>[ ]?)*/.exec(item.indent)?.[0].length ?? 0;
  const last = doc.lineAt(item.node.to).number;
  const lines: { at: number; lead: number; column: number }[] = [];
  for (let n = item.line.number + 1; n <= last; n++) {
    const row = doc.line(n);
    if (/^[ \t>]*$/.test(row.text)) continue;
    const lead = /^[ \t>]*/.exec(row.text)![0];
    if (lead.length < column || /[>\t]/.test(lead.slice(quotes))) continue;
    lines.push({ at: row.from + quotes, lead: lead.length, column });
  }
  return lines;
}

/** A mark's opener alone on the rest of a line: the marker that starts a block, with the block's
 * text on the next line (format §3.3). */
/** What stands in front of an item's text on its marker's line: quote markers, indentation and a
 * bullet or number, with nothing after it. */
const MARKER_ONLY = /^(?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+$/;

const OPENERS_ALONE = /^[ \t]*(?:<!--(?:ins|sub|fmt|cmt|hl) [a-z0-9]+(?: [^]*?)?-->[ \t]*)+$/;

/**
 * Where the caret stands for the text it is at. Right after an item's bullet or number (no task
 * box), in front of openers alone on the rest of the line, it is at the start of the text on the
 * next line, which the view draws on the caret's line (the item's text comes up to its bullet):
 * where Backspace of the author's own insertion leaves it, it is at the item's text, not in an
 * empty item (#1515). Anywhere else it stays.
 */
function pastOpeners(state: EditorState, pos: number): number {
  const { doc } = state;
  let at = pos;
  for (let n = 0; n < 4; n++) {
    const line = doc.lineAt(at);
    // Right after the item's marker on its own line (no task box, whose carrier line the editor
    // reads apart from the item), or, past the first, at the start of an opener's line.
    const lead = doc.sliceString(line.from, at);
    if (!(n === 0 ? MARKER_ONLY : /^[ \t>]*$/).test(lead)) break;
    if (!OPENERS_ALONE.test(doc.sliceString(at, line.to)) || line.number >= doc.lines) break;
    const next = doc.line(line.number + 1);
    if (/^[ \t>]*$/.test(next.text)) break;
    at = next.from + /^[ \t>]*/.exec(next.text)![0].length;
  }
  return at;
}

/** Whether the item is nested in another one. */
const nested = (state: EditorState, block: Block) => itemsAround(state, block).length > 1;

/**
 * Tab (`outdent` false) or Shift-Tab in a list item, or over a selection that touches items: the
 * format's block change of each, in one step. Null where the caret isn't in a list item.
 */
export function planTab(state: EditorState, outdent: boolean): KeyEdit | null {
  const { selection } = state;
  if (selection.ranges.length > 1) return null;
  const { anchor, head } = selection.main;
  const caret = selection.main.empty ? pastOpeners(state, head) : undefined;
  const from = caret ?? selection.main.from;
  const to = caret ?? selection.main.to;
  const start = blockAt(state, from);
  const end = from === to ? start : blockAt(state, to);
  if (!start || !end) return null;
  const first = itemOf(state, start, from);
  const last = itemOf(state, end, to);
  if (!first || !last) return null;
  // Shift-Tab in a top-level item does nothing.
  if (outdent && !nested(state, start) && !nested(state, end)) return nothing(state);
  // An empty item has no text for the format to write a change around: its line is edited.
  const only = from === to && first.item.node === last.item.node;
  if (only && start.text.from >= start.text.to && start.lines.from === first.item.line.from) {
    return planEmptyItem(state, first.item, outdent);
  }
  const op: FormatOp = { kind: 'indent', by: outdent ? -1 : 1 };
  const range = { from: Math.min(first.at, from), to: Math.max(last.at, to) };
  let changes;
  let intent;
  let widened = false;
  try {
    try {
      ({ changes, intent } = blockFormat(state, range, op));
      // A fine write that the file reads otherwise than the view (an item put under an empty item
      // whose pending split stands on its line, which the view reads as no item to nest under:
      // walk seed 159, #1052) is widened to the list as well (format §3.12); where that reads
      // otherwise too, the key says why it does nothing, as it does for an empty item.
      if (state.field(trackingField)) {
        const text = state.doc.toString();
        const worse = (made: TextChange[]) => readsWorse(text, applyChanges(text, made));
        if (worse(changes)) {
          let again: ReturnType<typeof blockFormat> | undefined;
          try {
            again = blockFormat(state, range, op, true);
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
          }
          if (!again || worse(again.changes)) {
            // Under the empty item that the author's own Return just left, with a blank line
            // between (that split's break), the item can't go under it as it is: the file would
            // end the empty item at the blank line. The blank line is theirs to take: it goes
            // with the Tab, and the item stands right under the empty one (#1202).
            const closed = closeBlankAbove(state, first.item.line, changes);
            if (!closed || worse(closed)) {
              // The change written into the author's own new text, where that text reads worse
              // already around it (an empty item under an empty item, from Return): the unit that
              // holds it, replaced, as the mark's way widens it (#1321, walk seed 597).
              const unit = ownWidened(state, changes, worse);
              if (!unit) {
                return { ...nothing(state), userEvent: 'indent', refusal: READS_OTHERWISE };
              }
              changes = unit;
              intent = undefined;
              widened = true;
            } else {
              changes = closed;
              widened = false;
            }
          } else {
            ({ changes, intent } = again);
            widened = true;
          }
        } else if (changes.every((change) => !change.insert.includes('<!--'))) {
          // A change that makes no mark (an edit of the author's own new text) in text that reads
          // wrongly around it already (an empty item under an empty item, from Return, in their
          // own replacement of the list): the unit replaced where that reads right where this
          // doesn't, as the mark's way would have widened it (#1321, walk seed 597).
          const after = applyChanges(text, changes);
          // (Only where it reads wrongly at all: a file with no problem is read once more.)
          const unit = readsWorse('', after) ? ownWidened(state, changes, worse) : null;
          if (unit && readsWorse(applyChanges(text, unit), after)) {
            changes = unit;
            intent = undefined;
            widened = true;
          }
        }
      }
    } catch (error) {
      // No fine form: the item or the list is replaced (format §3.12).
      if (!(error instanceof EditError)) throw error;
      ({ changes, intent } = blockFormat(state, range, op, true));
      // Not Shift-Tab where the replacement takes another person's pending mark into its old text:
      // on an item with a sibling above it, with their mark in its text, it ended their mark
      // (#2610). The key asks what the fine form asked, as it does on the list's first item. Tab's
      // replacement is as it was (#2613).
      if (outdent && state.field(trackingField) && takesTheirsIn(state, changes)) throw error;
      widened = true;
    }
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return { ...nothing(state), userEvent: 'indent', refusal: error.message };
  }
  if (!changes.length) return { ...nothing(state), userEvent: 'indent' };
  const kept = from === to ? { caretAt: head } : { range: { anchor, head } };
  if (widened && from === to) {
    // The caret stays in the new text of the replacement, not in the old text it holds.
    // The write is final, so the caret is placed after it (`keyCaret`): on its own line, at the same
    // place in the line's text, whatever the replacement does to the lines below (#1372).
    const caret = caretKeptInLine(state, changes, head);
    return {
      changes,
      selection: EditorSelection.single(caret),
      userEvent: 'indent',
      final: true,
      intent,
      caretExact: caret,
    };
  }
  return {
    changes,
    selection: EditorSelection.single(head),
    userEvent: 'indent',
    final: true,
    intent,
    ...kept,
  };
}

/** Whether `changes` leave a pending mark of another person's no longer live in the file. */
function takesTheirsIn(state: EditorState, changes: readonly TextChange[]): boolean {
  const me = state.facet(authorFacet)?.handle;
  const theirs = state.field(parsedField).marks.filter((mark) => mark.entry.by !== me);
  if (theirs.length === 0) return false;
  const live = new Set(parse(applyChanges(state.doc.toString(), changes)).marks.map((m) => m.id));
  return theirs.some((mark) => !live.has(mark.id));
}

/** `changes` as a replacement of the unit that holds them, where that reads no worse; else null. */
function ownWidened(
  state: EditorState,
  changes: readonly TextChange[],
  worse: (made: TextChange[]) => boolean,
): TextChange[] | null {
  try {
    const unit = widenedFirstEdits(state.doc.toString(), changes, contextFor(state)).changes;
    return unit.length && !worse(unit) ? unit : null;
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return null;
  }
}

/**
 * The Tab's changes with the blank line above the item taken out, where the line above that blank
 * line is an empty item whose end is the break of a split of the author's own: the blank line is
 * part of that break, so the author's own text goes, and no mark is written. Null elsewhere.
 */
function closeBlankAbove(
  state: EditorState,
  line: { number: number },
  changes: readonly TextChange[],
): TextChange[] | null {
  const { doc } = state;
  if (line.number < 3) return null;
  const blank = doc.line(line.number - 1);
  const empty = doc.line(line.number - 2);
  if (!/^[ \t>]*$/.test(blank.text)) return null;
  if (
    !/^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?(?:<!--[^]*?-->)*[ \t]*$/.test(
      empty.text,
    )
  )
    return null;
  const me = state.facet(authorFacet)?.handle;
  const own = state
    .field(parsedField)
    .marks.some(
      (mark) =>
        mark.kind === 'split' &&
        mark.entry.by === me &&
        mark.segments.some((g) => g.open.to === empty.to),
    );
  if (!own) return null;
  const gone = { from: blank.from, to: doc.line(line.number).from, insert: '' };
  return [gone, ...changes].sort((a, b) => a.from - b.from);
}

/** The most quotes a block is held by that Tab makes a deeper one for (the format's `QUOTE_LEVELS`). */
const QUOTE_LEVELS = 6;
export const QUOTE_DEEPEST = 'A quote holds six levels at most.';

/** Why Tab can't change the level on an alert's type line: a nested alert is no alert (#2423). */
export const QUOTE_ALERT_TYPE =
  "An alert's type line stays at its level: put the caret in the alert's text to quote it deeper.";

/** An alert's type line, `[!NOTE]`, after the quote's markers. */
const ALERT_TYPE = /^[ \t]*(?:>[ \t]?)+[ \t]*\[![A-Za-z]+\][ \t]*$/;

/**
 * Where Tab and Shift-Tab (and Indent and Outdent) change a quote's level (#2388), the level they
 * change: `deeper` (a quote one level deeper, inside the innermost quote), `shallower` (the innermost
 * quote taken off, as Quote does: at the first level the quote goes), `deepest` (six quotes hold the
 * blocks already: Tab says so), `alert-type` (on an alert's type line, which a deeper level would
 * make text: Tab says so), or null where they are a list's, a code block's, a table's or nothing's.
 * They are the quote's where the selection starts in a block that a quote holds directly (a
 * paragraph, a heading), and one quote holds its end too (#2423). In a list item they are the
 * list's, as outside a quote: the item moves a list level, and the quote's level stays. From the
 * menu (`menu`), Indent and Outdent are the quote's also where the selection holds the whole of a
 * list that a quote holds directly.
 */
export function quoteTabAt(
  state: EditorState,
  outdent: boolean,
  menu = false,
): 'deeper' | 'shallower' | 'deepest' | 'alert-type' | null {
  const { selection } = state;
  if (selection.ranges.length > 1) return null;
  const { from, to, empty } = selection.main;
  const block = blockAt(state, from);
  if (!block) return null;
  // Code, math, HTML and tables take Tab as their own, or not at all, as outside a quote.
  if (takesCodeKeys(block) || block.kind === 'table') return null;
  const inner = block.containers.at(-1);
  const quotes = block.containers.filter((container) => container.kind === 'quote').length;
  let held = inner?.kind === 'quote';
  if (!held && menu && !empty && inner?.kind === 'item') held = wholeListInQuote(state, from, to);
  if (!held) return null;
  // One quote holds the selection's end too: else nothing would change.
  let quote: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1);
  while (quote && quote.name !== 'Blockquote') quote = quote.parent;
  if (!quote || to > quote.to) return null;
  if (!outdent && ALERT_TYPE.test(state.doc.lineAt(from).text)) return 'alert-type';
  if (outdent) return 'shallower';
  return quotes >= QUOTE_LEVELS ? 'deepest' : 'deeper';
}

/** Whether `from`–`to` holds all of a list that a quote holds directly, from its first item's marker
 * or text to its last line. */
function wholeListInQuote(state: EditorState, from: number, to: number): boolean {
  let list: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1);
  while (list && list.name !== 'BulletList' && list.name !== 'OrderedList') list = list.parent;
  if (!list || list.parent?.name !== 'Blockquote') return false;
  const first = list.firstChild;
  const text = first?.getChild('ListMark')?.to ?? list.from;
  // The list's end is its last line with text: the node goes on over the quote's blank `>` line
  // after it, where a paragraph of the quote follows (#2423's round 2).
  let last = state.doc.lineAt(list.to);
  while (last.from > list.from && /^[\s>]*$/.test(last.text))
    last = state.doc.line(last.number - 1);
  const end = Math.min(last.to, list.to);
  return from <= text + 1 && to >= end;
}

/**
 * Why Indent or Outdent (⌘] and ⌘[, Tab and Shift-Tab) can't act where the selection is, or
 * undefined: not in a list item, the first item of a list (nothing to go under), a top-level item
 * (nothing to come out of), or an empty item that would follow a line of text. It reads the shape of
 * the list only: what the format refuses beyond that (pending changes in the way) is widened, not
 * said here.
 */
export function indentReason(state: EditorState, outdent: boolean): string | undefined {
  const { selection } = state;
  if (selection.ranges.length > 1) return undefined;
  const { from } = selection.main;
  let { to } = selection.main;
  // A selection that ends at the start of a line (a triple-click) doesn't take that line.
  if (to > from && state.doc.lineAt(to).from === to) to = state.doc.lineAt(to).from - 1;
  const start = blockAt(state, from);
  const end = from === to ? start : blockAt(state, to);
  const first = start && itemOf(state, start, from);
  const last = end && itemOf(state, end, to);
  if (!start || !end || !first || !last) return NOT_ITEM;
  if (outdent) return !nested(state, start) && !nested(state, end) ? NO_PARENT : undefined;
  if (first.item.node !== last.item.node) return undefined;
  const empty =
    from === to && start.text.from >= start.text.to && start.lines.from === first.item.line.from;
  if (empty) {
    // An empty item's line is edited, and the plan says what is in its way.
    const { refusal } = planEmptyItem(state, first.item, false);
    return refusal === FIRST_ITEM || refusal === NOT_UNDER_TEXT ? refusal : undefined;
  }
  let before = first.item.node.prevSibling;
  while (before && before.name !== 'ListItem') before = before.prevSibling;
  return before ? undefined : FIRST_ITEM;
}
