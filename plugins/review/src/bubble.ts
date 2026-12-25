// The review card of a place, for the toolbar (design §5.1, #1190): what a right-click on a change,
// a comment or a highlight, or ⇧⌘P at one, stacks above the toolbar's row in the same card. It says
// who and when and what, and has the buttons the margin note or the change card has: Accept and
// Reject for a change, Resolve and Reply for a comment, Remove for a highlight. The toolbar owns the
// card around it and puts it where it goes; this makes the element, in the toolbar's own grays, and
// tells the toolbar with a bubbling `rl-bubble-done` event that a button has done its work.

import type { EditorView } from '@codemirror/view';
import { parsedField } from '@redlines/editor';
import {
  type MarkRange,
  type Range,
  type Segment,
  type Thread,
  rejectReason,
} from '@redlines/format';
import { type BoxOptions, CommentBox } from './comment-box.ts';
import { deleteQuestion, editedMark, EntryMenu, offerEntryMenu } from './entry-menu.ts';
import { highlightsAt, toggleHighlight } from './highlight.ts';
import { icon, type IconName } from './icons.ts';
import { authorLine, byline, colorClass } from './people.ts';
import {
  attempt,
  decideSuggestion,
  describeChanges,
  element,
  errorLine,
  heldLineOf,
  type ReviewContext,
  segmentSpan,
  setReason,
  suggestionIn,
} from './shared.ts';

/** What the card needs of the rail: the comment's text as the note draws it, and the Reply box. */
interface BubbleHost {
  renderText?(thread: Thread): Node | string;
  /** Opens the thread's note with its reply box, as its Reply button does. */
  reply(thread: string): void;
  /**
   * Changes the text of your comment or reply, and deletes your reply or your comment's thread, as
   * the note's ⋯ does (#1375). Without them the card has no ⋯.
   */
  editComment?: (thread: string, reply: string | undefined, body: string) => void;
  deleteComment?: (thread: string, reply?: string) => void;
  /** What the host adds to the boxes, for the box that edits a comment in the card. */
  boxOptions?: BoxOptions;
}

/**
 * Sent to the card by the toolbar when Escape is pressed, before the toolbar's own menus have it: a
 * card with a menu or a question open closes that, gives the keyboard back to what opened it, and
 * cancels the event, and the toolbar stays. Anything else leaves it to the toolbar.
 */
const BUBBLE_ESCAPE = 'rl-bubble-escape';

/** Tells the toolbar that this card's work is done, so that it goes away. */
function done(root: HTMLElement): void {
  root.dispatchEvent(new CustomEvent('rl-bubble-done', { bubbles: true }));
}

/** An action of the card: an icon and a word. The keyboard stays where it is, in the document. */
function action(
  card: HTMLElement,
  name: string,
  iconName: IconName,
  error: HTMLElement,
  run: () => void,
  finish = true,
): HTMLButtonElement {
  const button = element('button', 'rl-bubble-action');
  button.type = 'button';
  button.append(icon(iconName, 14), element('span', 'rl-bubble-label', name));
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    // The toolbar redraws without the card when the text changes (a decision does that), so the
    // event is sent from what holds the card, found before the action runs.
    const root = card.closest<HTMLElement>('.rl-toolbar') ?? card;
    // A refused action changes nothing, says why, and leaves the card.
    if (attempt(error, run) && finish) done(root);
  });
  return button;
}

function frame(view: EditorView, by: string): HTMLElement {
  const card = element('div', 'rl-bubble');
  card.setAttribute('role', 'group');
  // The author's color, as the editor's `rl-author-N` sets it for the notes (that rule is the editor's).
  const color = /\d+$/.exec(colorClass(view.state, by))?.[0] ?? '0';
  card.style.setProperty('--rl-color', `var(--rl-author-${color})`);
  return card;
}

/** The card of change `id`'s suggestion: who, when, what it did, Accept and Reject. */
export function changeBubble(view: EditorView, ctx: ReviewContext, change: MarkRange): HTMLElement {
  const parsed = view.state.field(parsedField);
  const marks = suggestionIn(ctx, change.id);
  const card = frame(view, change.entry.by);
  const what = describeChanges(parsed, marks.length > 1 ? marks : [change]);
  const held = heldLineOf(ctx, parsed, marks.length ? marks : [change]);
  card.setAttribute('aria-label', held ? `${what}. ${held}` : what);
  const error = errorLine('rl-bubble-error');
  const accept = action(card, 'Accept', 'accept', error, () =>
    decideSuggestion(ctx, 'accept', change.id),
  );
  const reject = action(card, 'Reject', 'reject', error, () =>
    decideSuggestion(ctx, 'reject', change.id),
  );
  // A format change whose text has lost the formatting can only be accepted.
  setReason(
    reject,
    marks.map((mark) => rejectReason(parsed, mark)).find((reason) => reason !== undefined),
  );
  const actions = element('div', 'rl-bubble-actions');
  actions.append(accept, reject);
  card.append(
    authorLine('rl-bubble', byline(parsed, change.entry.by, ctx.author), change.entry.at),
    element('div', 'rl-bubble-what', what),
    ...(held ? [element('div', 'rl-bubble-held', held)] : []),
    actions,
    error,
  );
  return card;
}

/** The card of a comment: who, when, its text and replies, Resolve (or Reopen) and Reply. */
export function threadBubble(
  view: EditorView,
  ctx: ReviewContext,
  thread: Thread,
  host: BubbleHost,
  decide: (how: 'resolve' | 'reopen', thread: string) => void,
): HTMLElement {
  const parsed = view.state.field(parsedField);
  const card = frame(view, thread.by);
  card.setAttribute('aria-label', 'Comment');
  const error = errorLine('rl-bubble-error');
  const { editComment, deleteComment } = host;
  /** Your own comment and replies have a ⋯ (Edit, Delete), as the note's do (#1375). */
  const yours = (by: string) =>
    by === ctx.author.handle && editComment !== undefined && deleteComment !== undefined;
  /** The text of an entry, with "(edited)" after it once its author has changed it. */
  const textOf = (shown: Node | string, edited: string | undefined) => {
    const text = element('div', 'rl-bubble-text');
    text.append(shown);
    if (edited !== undefined) text.append(editedMark(edited));
    return text;
  };
  const menus: EntryMenu[] = [];
  /** The ⋯ of each of your entries, by the element that holds it: a reply's own, and the card for the comment's. */
  const menuOfEntry = new Map<Element, EntryMenu>();
  /** The question before a thread that others replied to is deleted, while it is open. */
  let asking: HTMLElement | null = null;
  /** The card's ⋯ for your comment (`reply` undefined) or reply: Edit in place, Delete. */
  const menuOf = (reply: string | undefined, text: HTMLElement, body: string) => {
    const menu = new EntryMenu(
      {
        edit: () => editInPlace(reply, text, body),
        delete: () => remove(reply),
      },
      (open) => card.classList.toggle('rl-bubble-menu-open', open),
    );
    // Reached by the toolbar's arrow keys, as the card's other buttons are.
    menu.trigger.classList.add('rl-bubble-action', 'rl-bubble-more');
    menus.push(menu);
    return menu;
  };
  /** Opens your comment's or reply's text in a box in place of it, whose Save writes it. */
  const editInPlace = (reply: string | undefined, text: HTMLElement, body: string) => {
    const box = new CommentBox(
      'Edit',
      host.boxOptions ?? {},
      {
        post: (next) => {
          editComment?.(thread.id, reply, next);
          return { thread: thread.id, id: reply ?? thread.id };
        },
        edited: () => {},
        close: () => {
          box.detach();
          box.dom.remove();
          text.hidden = false;
          // The card's work is done once the text is saved: the toolbar draws it again, or goes.
          done(card.closest<HTMLElement>('.rl-toolbar') ?? card);
          view.focus();
        },
        resize: () => {},
        reveal: (el) => el.scrollIntoView({ block: 'nearest' }),
      },
      true,
    );
    text.hidden = true;
    text.after(box.dom);
    box.setDraft(body);
    box.open({ preventScroll: true });
  };
  /** Deletes your reply, or your comment with its thread, asking first where others replied. */
  const remove = (reply: string | undefined) => {
    const root = card.closest<HTMLElement>('.rl-toolbar') ?? card;
    const others = thread.replies.some((each) => each.by !== ctx.author.handle);
    if (reply !== undefined || !others) {
      if (attempt(error, () => deleteComment?.(thread.id, reply))) done(root);
      return;
    }
    asking?.remove();
    const question = deleteQuestion(thread.replies.length, (yes) => {
      question.remove();
      asking = null;
      if (yes && attempt(error, () => deleteComment?.(thread.id))) done(root);
      else view.focus();
    });
    asking = question;
    error.before(question);
    question.querySelector<HTMLButtonElement>('.rl-note-delete')?.focus({ preventScroll: true });
  };

  const text = textOf(host.renderText?.(thread) ?? thread.text, thread.edited);
  const head = authorLine('rl-bubble', byline(parsed, thread.by, ctx.author), thread.at);
  card.append(head, text);
  for (const reply of thread.replies) {
    const item = element('div', 'rl-bubble-reply');
    // Each reply's dot in its author's color, as in the note; the card's is the comment's author's.
    const color = /\d+$/.exec(colorClass(view.state, reply.by))?.[0] ?? '0';
    item.style.setProperty('--rl-color', `var(--rl-author-${color})`);
    const head = authorLine('rl-bubble', byline(parsed, reply.by, ctx.author), reply.at, true);
    const body = textOf(reply.text, reply.edited);
    // A reply's ⋯ ends its own first line, as in the note.
    if (yours(reply.by)) {
      const menu = menuOf(reply.id, body, reply.text);
      menuOfEntry.set(item, menu);
      head.append(menu.dom);
    }
    item.append(head, body);
    card.append(item);
  }
  const actions = element('div', 'rl-bubble-actions');
  actions.append(
    thread.resolved
      ? action(card, 'Reopen', 'reopen', error, () => decide('reopen', thread.id))
      : action(card, 'Resolve', 'resolve', error, () => decide('resolve', thread.id)),
    // The reply is written in the thread's note: the toolbar goes first, and the note takes the keyboard.
    action(card, 'Reply', 'reply', error, () => {}, false),
  );
  const replyButton = actions.querySelector<HTMLButtonElement>('button:last-child');
  replyButton?.addEventListener('click', () => {
    done(card.closest<HTMLElement>('.rl-toolbar') ?? card);
    host.reply(thread.id);
  });
  // The comment's ⋯ ends its own first line, as each reply's ends its own (#1577), and as the
  // note's does: the card's last row is Resolve and Reply alone. A right-click on the card offers
  // its menu where the pointer is (#1575).
  if (yours(thread.by)) {
    const menu = menuOf(undefined, text, thread.text);
    menuOfEntry.set(card, menu);
    head.append(menu.dom);
  }
  card.append(actions, error);
  // A right-click offers the ⋯'s menu of your entry under the pointer where it is (#1575), and
  // away from the replies, on the card, your comment's. Somebody else's has none.
  card.addEventListener('contextmenu', (event) => {
    const reply = event.target instanceof Element ? event.target.closest('.rl-bubble-reply') : null;
    offerEntryMenu(event, menuOfEntry.get(reply ?? card));
  });
  // Escape closes an open menu, with the keyboard back on its ⋯, or the question, with it on the
  // comment's ⋯, and the card stays, as in the note.
  card.addEventListener(BUBBLE_ESCAPE, (event) => {
    const open = menus.find((menu) => menu.open);
    if (open) {
      open.close(true);
      event.preventDefault();
    } else if (asking) {
      asking.remove();
      asking = null;
      menus.at(-1)?.trigger.focus({ preventScroll: true });
      event.preventDefault();
    }
  });
  return card;
}

/** The card of a highlight: who, when, and Remove where the selection is inside it. */
export function highlightBubble(
  view: EditorView,
  ctx: ReviewContext,
  mark: MarkRange,
): HTMLElement {
  const parsed = view.state.field(parsedField);
  const card = frame(view, mark.entry.by);
  card.setAttribute('aria-label', 'Highlight');
  const error = errorLine('rl-bubble-error');
  card.append(
    authorLine('rl-bubble', byline(parsed, mark.entry.by, ctx.author), mark.entry.at),
    element('div', 'rl-bubble-what', 'Highlighted'),
  );
  // Remove acts on the highlight the selection is in (the command's own rule).
  if (highlightsAt(view.state).some((found) => found.id === mark.id)) {
    const actions = element('div', 'rl-bubble-actions');
    actions.append(
      action(card, 'Remove Highlight', 'reject', error, () => {
        toggleHighlight(ctx);
      }),
    );
    card.append(actions);
  }
  card.append(error);
  return card;
}

/** The comment thread whose anchor holds `pos`, the innermost, or null. */
export function threadAt(view: EditorView, pos: number): Thread | null {
  const parsed = view.state.field(parsedField);
  const found = markAt(parsed.marks, 'cmt', pos);
  return found ? (parsed.ledger.comments.find((thread) => thread.id === found.id) ?? null) : null;
}

/** The highlight that holds `pos`, the innermost, or null. */
export function highlightAt(view: EditorView, pos: number): MarkRange | null {
  return markAt(view.state.field(parsedField).marks, 'hl', pos);
}

function markAt(marks: readonly MarkRange[], kind: 'cmt' | 'hl', pos: number): MarkRange | null {
  return segmentAt(marks, kind, pos)?.mark ?? null;
}

/** The innermost segment of a comment or highlight that holds `pos`, with its mark. */
function segmentAt(
  marks: readonly MarkRange[],
  kind: 'cmt' | 'hl',
  pos: number,
): { mark: MarkRange; segment: Segment } | null {
  let found: { mark: MarkRange; segment: Segment } | null = null;
  let size = Infinity;
  for (const mark of marks) {
    if (mark.kind !== kind) continue;
    for (const segment of mark.segments) {
      const { from, to } = segmentSpan(segment);
      if (pos < from || pos > to || to - from >= size) continue;
      found = { mark, segment };
      size = to - from;
    }
  }
  return found;
}

/**
 * The comment or highlight at `pos`, the innermost, by its stretch there: where it stands, markers
 * included (how wide it is), and the text it is anchored to without them, which a right-click on it
 * selects (#1576): null where the mark has none (a comment on a point).
 */
export function markStretchAt(
  view: EditorView,
  kind: 'cmt' | 'hl',
  pos: number,
): { mark: MarkRange; span: Range; text: Range | null } | null {
  const found = segmentAt(view.state.field(parsedField).marks, kind, pos);
  if (!found) return null;
  const { content } = found.segment;
  return {
    mark: found.mark,
    span: segmentSpan(found.segment),
    text: content.to > content.from ? { from: content.from, to: content.to } : null,
  };
}

const STYLE_ID = 'rl-bubble-style';

const STYLE = `
/* A card on its own, over the page (a click on a highlight): the tooltip's chrome around it. */
.rl-bubble-card {
  border: 1px solid var(--rl-rule);
  border-radius: 10px;
  background-color: var(--rl-card);
  box-shadow: var(--rl-shadow);
}
/* The review card of a place, in the toolbar's card (bubble.ts). */
.rl-bubble {
  box-sizing: border-box;
  width: min(340px, calc(100vw - 48px));
  max-height: min(320px, 50vh);
  overflow-y: auto;
  padding: 10px 12px 6px;
  color: var(--rl-ink);
  font-family: var(--rl-font-ui);
  font-size: var(--rl-size-ui);
  line-height: 1.38;
  -webkit-user-select: text;
  user-select: text;
}
.rl-bubble-head { display: flex; align-items: center; gap: 7px; min-width: 0; margin-bottom: 4px; white-space: nowrap; }
.rl-bubble .rl-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background-color: var(--rl-color); }
.rl-bubble-name { flex: 0 1 auto; min-width: 0; overflow: hidden; font-weight: 700; text-overflow: ellipsis; }
.rl-bubble-for { min-width: 0; overflow: hidden; color: var(--rl-ink-2); text-overflow: ellipsis; }
.rl-bubble-time { flex: none; margin-left: auto; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-bubble-what, .rl-bubble-text { overflow-wrap: anywhere; }
.rl-bubble-text { white-space: pre-wrap; }
/* Other people's pending changes that the change holds, which accepting it settles (#2325). */
.rl-bubble-held {
  margin-top: 6px;
  padding: 3px 8px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--rl-pressed) 55%, transparent);
  color: var(--rl-ink-2);
  font-size: var(--rl-size-ui-small);
}
.rl-bubble-reply { margin: 8px 0 0 12px; }
.rl-bubble-actions { display: flex; gap: 2px; margin: 8px -4px 0; }
.rl-bubble-action {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
  height: var(--rl-row-h, 30px);
  padding: 0 9px;
  border: 0;
  border-radius: var(--rl-ctl-radius, 7px);
  background: transparent;
  color: var(--rl-ink);
  font: inherit;
  white-space: nowrap;
  cursor: default;
}
.rl-bubble-action svg { color: var(--rl-ink-2); }
.rl-bubble-action:hover,
.rl-bubble-action:focus-visible { background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); }
.rl-bubble-action:focus-visible { outline: none; box-shadow: inset 0 0 0 1px var(--rl-ink-3); }
.rl-bubble-action[aria-disabled='true'] { opacity: 0.5; }
.rl-bubble-error { color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
/* Your comment's and replies' ⋯ (#1375), as the note has them: at the end of the first line of
   each entry (#1577). Its menu is a small card above it, as the toolbar's menus are.
   The note's own styles are the editor's theme, which doesn't reach the toolbar: these are theirs,
   in the card's sizes. */
.rl-bubble-more { padding: 0 7px; }
.rl-bubble .rl-note-more { position: relative; display: flex; }
.rl-bubble-head .rl-note-more { margin-left: 4px; }
.rl-bubble-head .rl-bubble-more { height: 22px; padding: 0 4px; }
.rl-bubble .rl-note-more .rl-hint { display: none; }
.rl-bubble .rl-note-menu {
  position: absolute;
  z-index: 3;
  bottom: calc(100% + 4px);
  right: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-width: 120px;
  padding: 4px;
  border: 1px solid var(--rl-rule);
  border-radius: var(--rl-radius-card, 10px);
  background-color: var(--rl-card);
  box-shadow: var(--rl-shadow);
}
.rl-bubble .rl-note-menu[hidden] { display: none; }
.rl-bubble .rl-note-menu-item {
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--rl-ink);
  font: inherit;
  text-align: left;
  cursor: default;
}
.rl-bubble .rl-note-menu-item:hover,
.rl-bubble .rl-note-menu-item:focus { background-color: color-mix(in srgb, var(--rl-pressed) 55%, transparent); outline: none; }
.rl-bubble-menu-open { overflow: visible; }
.rl-bubble .rl-note-edited { margin-left: 4px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); white-space: nowrap; }
.rl-bubble .rl-note-box { margin-top: 4px; }
.rl-bubble .rl-note-box textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  padding: 5px 7px;
  border: 1px solid var(--rl-rule);
  border-radius: 6px;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
  resize: none;
  /* It wraps: never a bar across (#2337). */
  overflow-x: hidden;
}
.rl-bubble .rl-note-box textarea:focus { border-color: var(--rl-ink-3); }
.rl-bubble .rl-note-box-row { display: flex; justify-content: flex-end; gap: 2px; margin: 5px -6px 0 0; }
.rl-bubble .rl-note-button {
  height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--rl-ink-2);
  font: inherit;
  cursor: default;
}
.rl-bubble .rl-note-button:hover,
.rl-bubble .rl-note-button:focus-visible { background-color: color-mix(in srgb, var(--rl-pressed) 55%, transparent); color: var(--rl-ink); outline: none; }
.rl-bubble .rl-note-button:disabled { color: var(--rl-ink-3); background-color: transparent; }
.rl-bubble .rl-note-question { margin-top: 8px; }
.rl-bubble .rl-note-question-text { color: var(--rl-ink); }
.rl-bubble-error:empty { display: none; }
`;

/** Puts the card's style in the page, once. */
export function installBubbleStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  doc.head.append(style);
}
