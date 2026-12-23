// The tracked-change layer's state (design §5.3, §5.5): the parse of the document, how it is
// shown, and who is editing. Format calls run on the LF text that CodeMirror holds, so the parse's
// offsets are CodeMirror positions.

import { Annotation, Compartment, Facet, StateEffect, StateField } from '@codemirror/state';
import {
  isDecidable,
  type MarkRange,
  type Parsed,
  type ParseChange,
  parse,
} from '@redlines/format';
import type { Author, MarkupView, MenuView, MetPerson, ViewMode } from '../api.ts';

/**
 * Whether the document is a Plain-only file (`DocumentKind`): text and code, which is never read
 * for marks or a ledger, and shows in Plain alone.
 */
export const plainOnlyFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/** Why a Plain-only file has no Clean or Redlines view, no Track Changes and no review. */
export const PLAIN_ONLY_VIEWS = 'Only Markdown files have Clean and Redlines views.';

/** Why a Plain-only file has no Track Changes and no review. */
export const PLAIN_ONLY_TRACKING = 'Only Markdown files have Track Changes and review.';

/** The parse of a Plain-only file: its text, and no mark, ledger or warning. */
const plainParsed = (text: string): Parsed => ({ ...parse(''), text });

/**
 * Marks a transaction the tracked layer has dealt with: an edit of the author's, tracked or plain,
 * or a decision on a change. Track Changes leaves it as it is, and the caret moves out of hidden
 * text after it.
 */
export const trackedEditAnnotation = Annotation.define<boolean>();

/** The person editing. Their marks take the first author color. */
export const authorFacet = Facet.define<Author, Author | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * The people this machine has met, with their colors (design §5.5), when the host keeps them;
 * null otherwise, and then colors come from handles alone.
 */
export const peopleFacet = Facet.define<readonly MetPerson[], readonly MetPerson[] | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * Whether an inserted or a deleted line break shows its mark, a small pilcrow (¶), in Redlines
 * (design §5.5). Hidden, as by default, the change bar still marks its line.
 */
export const lineBreakMarksFacet = Facet.define<boolean, boolean>({
  combine: (values) => values[0] ?? false,
});

/**
 * The look of Redlines chosen last, the full markup or the simple look, which the editor shows
 * where it picks Redlines for you (design: Which look, when).
 */
export const markupViewFacet = Facet.define<MarkupView, MarkupView>({
  combine: (values) => values[0] ?? 'redlines',
});

/**
 * Where the markup view lives in a state. One compartment serves every editor: it is only a key.
 */
export const markupViewCompartment = new Compartment();

/**
 * The view a View menu lists for a mode (design §5.3): Redlines for both of its looks, so Simple,
 * which is a look and no view of its own, is Redlines to a menu.
 */
export function menuViewOf(mode: ViewMode): MenuView {
  return mode === 'simple' ? 'redlines' : mode;
}

/**
 * What choosing a look or a view does, as effects for one transaction: shows it, and when it is
 * Simple or Redlines makes it the markup view (the look chosen last) too. The review bar and the
 * automatic switches dispatch `setViewModeEffect` alone, because they don't choose.
 */
export function chooseViewEffects(mode: ViewMode): StateEffect<unknown>[] {
  const effects: StateEffect<unknown>[] = [setViewModeEffect.of(mode)];
  if (mode === 'simple' || mode === 'redlines') {
    effects.push(markupViewCompartment.reconfigure(markupViewFacet.of(mode)));
  }
  return effects;
}

/**
 * The parse of the document. Each parse hands the previous one to the next, so a ledger whose
 * text didn't change isn't read again on every keystroke.
 */
export const parsedField = StateField.define<Parsed>({
  create: (state) =>
    state.facet(plainOnlyFacet) ? plainParsed(state.doc.toString()) : parse(state.doc.toString()),
  update: (parsed, tr) => {
    // A file that becomes Markdown, or Plain-only, by its name (a rename, Save As) is read again.
    const kindChanged = tr.startState.facet(plainOnlyFacet) !== tr.state.facet(plainOnlyFacet);
    if (!tr.docChanged && !kindChanged) return parsed;
    if (tr.state.facet(plainOnlyFacet)) return plainParsed(tr.newDoc.toString());
    if (kindChanged) return parse(tr.newDoc.toString());
    // Where the text changed, as one stretch: the parse reads the marks again only there (#700).
    let change: ParseChange | undefined;
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      change = change
        ? { from: change.from, oldTo: toA, newTo: toB }
        : { from: fromA, oldTo: toA, newTo: toB };
    });
    return parse(tr.newDoc.toString(), parsed, change);
  },
});

/**
 * Where the body ends when the ledger ends the file, as it should: the ledger is hidden, and so
 * is the line break after it, but CodeMirror still has an empty last line there, where the caret
 * or typing would land after the ledger. Null when the file has no ledger at its end.
 */
export function bodyEnd(parsed: Parsed): number | null {
  const ledger = parsed.ledgerRange;
  return ledger && !parsed.text.slice(ledger.to).trim() ? ledger.from : null;
}

/**
 * Whether a document has redlines (design §5.3): pending changes, format changes among them,
 * highlights or comment threads. Marks this version doesn't draw, such as table columns, don't count.
 */
export function hasRedlines(parsed: Parsed): boolean {
  return (
    parsed.ledger.comments.length > 0 ||
    parsed.marks.some((mark) => isDrawnChange(mark) || mark.kind === 'hl' || mark.kind === 'cmt')
  );
}

/**
 * The check change a marker's text names: `+check` is a box checked, `-check` one unchecked (also
 * `-check=X`). The one test for a box's point mark, as the format writes it (format §2.6).
 */
export function boxChange(markerText: string): '+' | '-' | null {
  const sign = /([+-])check\b/.exec(markerText)?.[1];
  return sign === '+' || sign === '-' ? sign : null;
}

/**
 * Whether the editor draws a mark as a change: an insertion, a deletion, a substitution, an
 * inserted line break (a split, format §3.4), the two halves of a move included, or a format
 * change that accept and reject decide, and an inserted table row or column and a deleted one
 * (format §3.7). Format changes with operations this version can't undo are kept as written, with
 * their markers hidden, but this version doesn't draw them.
 */
export function isDrawnChange(mark: MarkRange): boolean {
  if (mark.kind === 'sub' || mark.kind === 'split') return true;
  if (mark.kind === 'fmt') return isDecidable(mark);
  if (mark.kind === 'ins') {
    return mark.payload === undefined || mark.payload === 'row' || mark.payload === 'col';
  }
  if (mark.kind === 'del') return true;
  return false;
}

/** A deleted row of a table (format §3.7), kept below it and drawn as a ghost row at its place. */
export function isRowDeletion(mark: MarkRange): boolean {
  return mark.kind === 'del' && /^row=/.test(mark.payload ?? '');
}

/** A deleted column of a table (format §3.7), kept below it and drawn as a ghost cell in each row. */
export function isColDeletion(mark: MarkRange): boolean {
  return mark.kind === 'del' && /^col=/.test(mark.payload ?? '');
}

/** A deleted row or column, which is drawn as ghosts and never as deleted text. */
export const isTableDeletion = (mark: MarkRange): boolean =>
  isRowDeletion(mark) || isColDeletion(mark);

/** An inserted column of a table (format §3.7): the marker in its header cell. */
export const isColInsertion = (mark: MarkRange): boolean =>
  mark.kind === 'ins' && mark.payload === 'col';

/** The ids of a file's marks, by its list of marks, read once. */
const idsOf = new WeakMap<readonly MarkRange[], Set<string>>();

/**
 * The id of the other half of `mark`'s move (format §3.14, its entry's `move`), where a mark of
 * `marks` has that id; undefined for no link, and for a link whose partner is gone, which is ignored
 * (the block moved again, or a file from another tool or a hand edit). Without `marks` the link is
 * taken as it stands.
 */
export function moveLink(mark: MarkRange, marks?: readonly MarkRange[]): string | undefined {
  const link = mark.entry.move;
  if (link === undefined || !marks) return link;
  let ids = idsOf.get(marks);
  if (!ids) idsOf.set(marks, (ids = new Set(marks.map((other) => other.id))));
  return ids.has(link) ? link : undefined;
}

/**
 * Whether the editor lists and decides a mark as a change, in the review bar, its counts and the
 * cards: a change it draws, except the halves of a move (format §5.2), which v0.1 doesn't accept or
 * reject. Given as a filter of a file's marks (`marks.filter(isChange)`), it reads the list for the
 * other half of a move: a link whose partner is gone is no move.
 */
export function isChange(mark: MarkRange, _index?: number, marks?: readonly MarkRange[]): boolean {
  const move = moveLink(mark, marks);
  // A move of a row or column is one change, the row or column at its new place: its old place is its
  // ghost.
  if (isTableDeletion(mark)) return move === undefined;
  if (mark.kind === 'ins' && (mark.payload === 'row' || mark.payload === 'col')) return true;
  // The halves of a move of blocks share a group (format §3.14) and are changes as any group is.
  return isDrawnChange(mark) && (move === undefined || mark.entry.group !== undefined);
}

export const setViewModeEffect = StateEffect.define<ViewMode>();

/**
 * Marks an edit whose switch from Clean waits: the empty line Shift-Return opens holds the view
 * until the first character is typed (blocks/shift-line.ts), since the line goes again if the
 * caret leaves.
 */
export const holdViewAnnotation = Annotation.define<boolean>();

/**
 * How the document is shown. A document with no redlines, a new one or a plain Markdown file, starts
 * in Clean, whatever view was used last and whatever its ledger says (format §5.6, design §5.3). One
 * that has redlines starts in the view its ledger says it was saved in (`view`), or else in
 * Redlines, in the look chosen last (the markup view), and after that it stays as chosen: Redlines
 * is available whatever the document holds, so one whose last redline goes stays in it. The one
 * exception is a document that gains redlines while it is shown Clean, as when an agent's
 * suggestions arrive, which switches to Redlines in that look, so suggestions are never invisible.
 */
export const viewModeField = StateField.define<ViewMode>({
  create: (state) => {
    if (state.facet(plainOnlyFacet)) return 'raw';
    const parsed = state.field(parsedField);
    // Nothing to show, nothing to be left in: a ledger that only says how the file was left
    // doesn't open it in Redlines.
    if (!hasRedlines(parsed)) return 'clean';
    return parsed.ledger.view ?? state.facet(markupViewFacet);
  },
  update(mode, tr) {
    // A Plain-only file has no other view, however one is asked for.
    if (tr.state.facet(plainOnlyFacet)) return 'raw';
    const chosen = tr.effects.findLast((effect) => effect.is(setViewModeEffect));
    if (chosen) return chosen.value;
    if (!tr.docChanged || mode !== 'clean' || tr.annotation(holdViewAnnotation)) return mode;
    const gained =
      hasRedlines(tr.state.field(parsedField)) && !hasRedlines(tr.startState.field(parsedField));
    return gained ? tr.state.facet(markupViewFacet) : mode;
  },
});
