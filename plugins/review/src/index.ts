// The review interface (design §5.5–§5.7): margin notes, change cards and the review bar.

import type { EditorState, Extension } from '@codemirror/state';
import { ViewPlugin } from '@codemirror/view';
import {
  type Author,
  barClickHandlers,
  type Editor,
  hasRedlines,
  inFrontMatter,
  isChange,
  parsedField,
  viewModeField,
} from '@redlines/editor';
import type { PluginManifest } from '@redlines/plugin-api';
import {
  changeBubble,
  highlightBubble,
  installBubbleStyle,
  markStretchAt,
  threadAt,
  threadBubble,
} from './bubble.ts';
import { barClickHandler, closeBar, isBarOpen, move, openBar, reviewBar, start } from './bar.ts';
import { cards } from './cards.ts';
import {
  highlightDisabledReason,
  highlightsAt,
  highlightTitle,
  toggleHighlight,
} from './highlight.ts';
import { type PinnedElement, rail, type RailOptions } from './rail.ts';
import { EditError, type MarkRange, type Range, rejectReason, type Thread } from '@redlines/format';
import { applyReview, decideSuggestion, type ReviewContext, spanOf } from './shared.ts';
import { reviewTheme } from './styles.ts';

export type { FieldAttachment, PostedComment } from './comment-box.ts';
export { icon } from './icons.ts';
export type { PinnedElement } from './rail.ts';
export { railSqueezes } from './rail.ts';
export { visibleSpace } from './shared.ts';
export { RAIL_GAP } from './styles.ts';

/**
 * What the review interface is and needs. It reads and changes the document, and keeps the comments
 * being written in its own store of document data (`ReviewOptions.documentData`).
 */
export const manifest: PluginManifest = {
  id: 'redlines.review',
  name: 'Review',
  version: '0.0.0',
  needs: ['document:read', 'document:edit', 'document:data'],
};

/**
 * The id of the Highlight command, for a host that draws it itself, such as a palette that finds it
 * in the editor's commands. It makes a reviewer's highlight on the selection, or on the word under
 * the caret, and takes it away where the selection or caret is in one.
 */
export const HIGHLIGHT_COMMAND = 'highlight.toggle';

export interface ReviewController {
  /** Opens the review bar, which is hidden until asked for. */
  openBar(): void;
  /**
   * Review Changes: opens the bar on the first change of the document, or the first the selection
   * touches (the selection goes), marked in the text and on its bars.
   */
  startReview(): void;
  closeBar(): void;
  isBarOpen(): boolean;
  /** Selects the next change and opens the bar (⌥⌘]). */
  next(): void;
  /** Selects the previous change and opens the bar (⌥⌘[). */
  previous(): void;
  /**
   * Opens a box for a new comment (⌥⌘M), level with what it is on: the selection, or else the word
   * under the caret, or else the caret. A document shown Clean switches to the markup view, and what Escape
   * set aside on that anchor comes back. Returns false when it did nothing: Plain takes no comments,
   * and says so through the editor's `onNotice`. With `initialText`, an empty box opens with it, the
   * caret after it and nothing posted; a draft that Escape set aside, or a box being written in,
   * keeps its own words.
   */
  startComment(initialText?: string): boolean;
  /**
   * Whether a comment or a reply that isn't posted has text, which opening another document
   * (`Editor.setDoc`) would drop: in a box that shows, in a reply's box that was closed, or in a
   * comment set aside with Escape.
   */
  hasDraft(): boolean;
  /**
   * The host put the view at a place of its own in this document, such as a line a window was
   * opened at: drafts that come back for it leave the scroll and the keyboard as they are, where
   * they would otherwise go to the box last typed in.
   */
  keepPlace(): void;
  /** Writes the drafts now rather than in a moment, as before the window closes or the app quits. */
  saveDrafts(): void;
  /**
   * Forgets the drafts of the document, kept and about to be kept: the person discarded them, to
   * open another document. What is typed after this is kept again.
   */
  discardDrafts(): void;
  /**
   * Whether resolved comments show in the rail, as settled notes that can be reopened. Off at the
   * start unless `ReviewOptions.showResolved` says otherwise; the choice stays when the editor
   * opens another document.
   */
  showsResolved(): boolean;
  setShowResolved(show: boolean): void;
  /** Draws a thread's note again, with its text and its footer, and lays the rail out. */
  refreshThread(thread: string): void;
  /**
   * Shows a thread's note, as Show in a notification asks: a document shown Clean or Plain switches
   * to the markup view, the note is selected and scrolled into view, and in a narrow editor it is pinned
   * over the page from its dot. Returns false, changing nothing, when the rail has no note for it:
   * no such thread, or a resolved one that isn't shown.
   */
  showThread(thread: string): boolean;
  /**
   * Puts away a change's card and a note shown from its dot, as a zoom change does: their places
   * were measured for the old layout. A note being written stays open, with its draft and the
   * keyboard.
   */
  closePopovers(): void;
  /**
   * Holds the rail in the state it has, notes or dots, while the host pinches the text: however
   * the editor's width changes, nothing switches under the fingers. `holdRail(false)` lets it go
   * and applies the rule once.
   */
  holdRail(held: boolean): void;
  /**
   * Has the rail lay out `el`, an element of the host's, among its notes, level with the text at
   * `anchor` (a position the host keeps up with edits, which the rail reads when it syncs its
   * notes, that is when the document or the selection changes, among other things, and not at
   * each layout): as a new comment's box is, it stays level with its anchor, and the notes around
   * it go up or down to clear it, so that none is covered. Ask's bubble is one. The rail sets the
   * element's `left` and `top`, as for a note, and nothing else: it neither draws the element nor
   * moves it in the page, and the host makes it as wide as a note (the rail's width), fills it,
   * tells the rail when its height changes (`resized`, which measures the height again and
   * nothing more) and takes it out of the page itself.
   *
   * The element is the one that stays level, and anything else is placed around it: a comment's
   * box open at the same time is laid out like any note, below the element if its text is, and so
   * may sit lower than its text. The rail holds one element at a time in this way: given two, the
   * first in the text stays level, and the other is laid out around it as a note is.
   *
   * It returns null, and lays out nothing, where the rail doesn't show its notes in full: in a
   * narrow editor (the notes are dots), in Clean and Plain, and when the rail has no note of its own,
   * where the column makes no room for it, and when `anchor` throws. The host places the element
   * itself then, as it would without a rail. One that was laid out is let go when the rail stops
   * showing its notes, or when `anchor` throws, and `lost` is called, once, after the update that
   * did it, for the host to place the element. Calling `release` takes it out of the layout, and
   * the notes go back to their places.
   */
  pinToRail(el: HTMLElement, anchor: () => number, lost: () => void): PinnedElement | null;
  /**
   * The review card of a place, for the toolbar to stack above its row (#1190): the card of the
   * change, comment or highlight at `pos`, or under `target`, the element a right-click was on (a
   * deleted text is drawn as one). Null where there is none, and in Clean and Plain, which show
   * none. It puts away a change's card that was open, since this is the same card. Its buttons
   * decide, and send a bubbling `rl-bubble-done` event from the card, for the toolbar to go.
   */
  bubbleAt(at: { pos: number; target?: Element | null }): HTMLElement | null;
  /**
   * The text of the comment, change or highlight at a place, the one `bubbleAt` shows the card of,
   * which a right-click there selects in place of the word (#1576): an insertion's text, a
   * deletion's marker (drawn as its struck words), a comment's or highlight's anchored text. Null
   * where nothing is marked, or the mark has no text of its own, and in the Clean view.
   */
  rangeAt(at: { pos: number; target?: Element | null }): { from: number; to: number } | null;
  /**
   * While the toolbar is open, hovering a change shows no card of its own over the page: the
   * toolbar's card is the one. The host holds it as the toolbar shows and lets go as it goes.
   */
  holdCards(held: boolean): void;
  /** Takes the review interface out of the editor. */
  destroy(): void;
}

export interface ReviewOptions extends RailOptions {
  author: Author;
  /**
   * Called when the review bar opens or closes, also when opening another document closes it.
   * It may come while the editor is updating, so it must not change the editor itself.
   */
  onOpenChange?: (open: boolean) => void;
  /** Says in one line, without interrupting, why a decision from the toolbar was refused. */
  notice?: (message: string) => void;
  /**
   * Says that as a refusal, to a host that keeps its refusals with the text around them (the dev
   * log, #1561). Without it `notice` says it.
   */
  refuse?: (message: string) => void;
}

const NO_CHANGE = 'Put the caret in a change first.';
const NO_CHANGES = 'There are no changes to review.';

/**
 * Why Review Changes, Next Change and Previous Change are off: a document with no redlines, as the
 * menu bar's rows had it before they were commands (#2358): comments and highlights count, and a
 * change this version doesn't draw doesn't.
 */
const reviewReason = (state: EditorState): string | undefined => {
  const parsed = state.field(parsedField, false);
  return parsed && hasRedlines(parsed) ? undefined : NO_CHANGES;
};

/** Why Add Comment can't run where the selection is, or undefined: front matter has no text to
 * anchor in (format §3.8). (In Plain no such command runs: the registry says so, #2356.) */
function commentDisabledReason(state: EditorState): string | undefined {
  if (inFrontMatter(state))
    return "A comment can't be anchored in front matter. Select text in the body.";
  return undefined;
}

/**
 * The pending changes of `state`, read from the text: a command's reason is asked for while the
 * editor builds its state for the host, so it can't ask the editor for that.
 */
const pendingChanges = (state: EditorState): MarkRange[] =>
  (state.field(parsedField, false)?.marks ?? []).filter(isChange);

/** The change the selection touches, or undefined: the one a decision from the toolbar is for. */
function changeAtSelection(state: EditorState): MarkRange | undefined {
  const { from, to } = state.selection.main;
  const changes = pendingChanges(state);
  const reaches = (strict: boolean) =>
    changes.find((mark) => {
      const span = spanOf(mark);
      return strict
        ? span.from < Math.max(to, from + 1) && span.to > from
        : span.from <= to && span.to >= from;
    });
  // Inside a change, before one that only touches the selection's edge: a caret between two
  // changes decides the one it is in the middle of, or the first it touches.
  return reaches(true) ?? reaches(false);
}

/**
 * Adds the review interface to an editor: notes in the right margin, cards on changes, and the
 * review bar. The host routes its menu commands and shortcuts to the controller, and draws Add
 * Comment (`comment.add`) and Highlight (`HIGHLIGHT_COMMAND`) from the editor's commands. The
 * interface stays when the editor opens another document (`Editor.setDoc`), with the bar closed.
 */
export function createReview(editor: Editor, options: ReviewOptions): ReviewController {
  const { view } = editor;
  const ctx: ReviewContext = { editor, author: options.author };
  let destroyed = false;

  let reported = false;
  const isOpen = () => !destroyed && isBarOpen(view.state);
  /** Tells the host when the bar has opened or closed since it was last told. */
  const report = () => {
    const open = isOpen();
    if (open === reported) return;
    reported = open;
    options.onOpenChange?.(open);
  };

  const notes = rail(ctx, options);
  const changeCards = cards(ctx);
  const extension: Extension = [
    notes.extension,
    changeCards.extension,
    reviewBar(ctx, report),
    barClickHandlers.of(barClickHandler(ctx, (view, id) => changeCards.pinChange(view, id))),
    reviewTheme,
    // Starts again with each document's state: a new document starts with the bar closed.
    ViewPlugin.define(() => {
      report();
      return {};
    }),
  ];
  const remove = editor.addExtension(extension);
  // Add Comment is the Review menu's first command, and Ask… follows it; Highlight is Format's, in a
  // group of its own. Highlight has ⇧⌘H: ⌥⌘H is the Mac's Hide Others.
  const decideAtSelection = (how: 'accept' | 'reject'): boolean => {
    const found = changeAtSelection(view.state);
    if (!found) return false;
    try {
      decideSuggestion(ctx, how, found.id);
      return true;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      if (options.refuse) options.refuse(error.message);
      else options.notice?.(error.message);
      return false;
    }
  };
  const removeCommands = editor.commands.register([
    {
      id: 'comment.add',
      title: 'Add Comment',
      shortcut: 'Mod-Alt-m',
      menu: 'review',
      group: 'comment',
      disabledReason: commentDisabledReason,
      run: () => notes.startComment(),
    },
    {
      id: HIGHLIGHT_COMMAND,
      title: highlightTitle,
      shortcut: 'Mod-Shift-h',
      // In Review, beside Add Comment, where the palette has it (#2358).
      menu: 'review',
      group: 'comment',
      disabledReason: highlightDisabledReason,
      run: () => toggleHighlight(ctx),
      isActive: (state) => highlightsAt(state).length > 0,
    },
    // The Review menu's, the menu bar's and the toolbar's (#2358): decide the change at the selection,
    // and go through all of them.
    {
      id: 'change.accept',
      title: 'Accept Change',
      menu: 'review',
      group: 'decide',
      disabledReason: (state) => (changeAtSelection(state) ? undefined : NO_CHANGE),
      run: () => decideAtSelection('accept'),
    },
    {
      id: 'change.reject',
      title: 'Reject Change',
      menu: 'review',
      group: 'decide',
      disabledReason: (state) => {
        const found = changeAtSelection(state);
        if (!found) return NO_CHANGE;
        const parsed = state.field(parsedField, false);
        return parsed ? rejectReason(parsed, found) : undefined;
      },
      run: () => decideAtSelection('reject'),
    },
    // Next and Previous Change: the menu bar's Review menu and the palette's, one command each (#2358).
    {
      id: 'review.next',
      // From a comment box or the find bar too, as the menu bar's row did.
      runsInFields: true,
      title: 'Next Change',
      shortcut: 'Alt-Mod-]',
      menu: 'review',
      group: 'go',
      disabledReason: reviewReason,
      run: () => {
        move(view, ctx, 1);
        report();
        return true;
      },
    },
    {
      id: 'review.previous',
      // From a comment box or the find bar too, as the menu bar's row did.
      runsInFields: true,
      title: 'Previous Change',
      shortcut: 'Alt-Mod-[',
      menu: 'review',
      group: 'go',
      disabledReason: reviewReason,
      run: () => {
        move(view, ctx, -1);
        report();
        return true;
      },
    },
    {
      id: 'review.start',
      title: 'Review Changes',
      menu: 'review',
      group: 'go',
      disabledReason: reviewReason,
      run: () => {
        start(view, ctx);
        report();
        return true;
      },
    },
  ]);

  const bubbleHost = {
    renderText: (thread: Thread) => {
      const { extras } = options;
      if (!extras?.renderText) return thread.text;
      const person = view.state
        .field(parsedField)
        .ledger.people.find(({ handle }) => handle === thread.by);
      return extras.renderText(
        { id: thread.id, by: thread.by, text: thread.text, resized: () => {} },
        person,
      );
    },
    reply: (thread: string) => void notes.replyTo(thread),
    editComment: (thread: string, reply: string | undefined, body: string) =>
      notes.editComment(thread, reply, body),
    deleteComment: (thread: string, reply?: string) => notes.deleteComment(thread, reply),
    boxOptions: notes.boxOptions,
  };
  /**
   * What marks a place, which the card and a right-click's selection are of (#1576): the narrower of
   * the change and the comment there, by the stretch each stands over (the inner one of two nested
   * marks, and a comment over part of an insertion is the comment); the change at equal width; a
   * highlight only where neither is.
   */
  type Marked =
    | { kind: 'change'; change: MarkRange; text: Range | null }
    | { kind: 'comment'; thread: Thread; text: Range | null }
    | { kind: 'highlight'; mark: MarkRange; text: Range | null };
  const markedAt = (pos: number, target: Element | null): Marked | null => {
    const clipped = Math.min(Math.max(pos, 0), view.state.doc.length);
    const change = changeCards.changeAtPlace(view, clipped, target);
    const thread = threadAt(view, clipped);
    const stretch = thread ? markStretchAt(view, 'cmt', clipped) : null;
    if (change && thread && stretch) {
      const narrower = stretch.span.to - stretch.span.from < change.span.to - change.span.from;
      return narrower
        ? { kind: 'comment', thread, text: stretch.text }
        : { kind: 'change', change: change.change, text: change.text };
    }
    if (change) return { kind: 'change', change: change.change, text: change.text };
    if (thread && stretch) return { kind: 'comment', thread, text: stretch.text };
    const highlight = markStretchAt(view, 'hl', clipped);
    return highlight ? { kind: 'highlight', mark: highlight.mark, text: highlight.text } : null;
  };

  const bubbleAt: ReviewController['bubbleAt'] = ({ pos, target = null }) => {
    if (destroyed) return null;
    const mode = view.state.field(viewModeField);
    if (mode !== 'redlines' && mode !== 'simple') return null;
    installBubbleStyle(view.dom.ownerDocument);
    const marked = markedAt(pos, target);
    const card = !marked
      ? null
      : marked.kind === 'change'
        ? changeBubble(view, ctx, marked.change)
        : marked.kind === 'comment'
          ? threadBubble(view, ctx, marked.thread, bubbleHost, (how, id) =>
              applyReview(view, ctx.author, { op: how, thread: id }, `review.${how}`),
            )
          : highlightBubble(view, ctx, marked.mark);
    // The card is in the toolbar now; a change's own card, hovered or clicked, goes.
    if (card) changeCards.close(view);
    return card;
  };

  const rangeAt: ReviewController['rangeAt'] = ({ pos, target = null }) => {
    if (destroyed) return null;
    const mode = view.state.field(viewModeField);
    if (mode !== 'redlines' && mode !== 'simple') return null;
    return markedAt(pos, target)?.text ?? null;
  };

  return {
    openBar() {
      openBar(view, ctx);
      report();
    },
    startReview() {
      start(view, ctx);
      report();
    },
    closeBar() {
      closeBar(view);
      report();
    },
    isBarOpen: isOpen,
    next() {
      move(view, ctx, 1);
      report();
    },
    previous() {
      move(view, ctx, -1);
      report();
    },
    bubbleAt,
    rangeAt,
    holdCards(held) {
      changeCards.hold(held);
      if (held) changeCards.close(view);
    },
    startComment: (initialText) => notes.startComment(initialText),
    hasDraft: () => notes.hasDraft(),
    saveDrafts: () => notes.saveDrafts(),
    discardDrafts: () => notes.discardDrafts(),
    keepPlace: () => notes.keepPlace(),
    showsResolved: () => notes.showsResolved(),
    setShowResolved: (show) => notes.setShowResolved(show),
    refreshThread: (thread) => notes.refreshThread(thread),
    showThread: (thread) => notes.showThread(thread),
    closePopovers() {
      changeCards.close(view);
      notes.closePopover();
    },
    holdRail: (held) => notes.hold(held),
    pinToRail: (el, anchor, lost) => notes.pinToRail(el, anchor, lost),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      notes.destroy();
      removeCommands();
      remove();
      report();
    },
  };
}
