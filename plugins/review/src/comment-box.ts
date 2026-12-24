// The box a comment or a reply is written in, in a note in the rail.

import { EditError, type EditErrorCode } from '@redlines/format';
import { button, element, errorLine } from './shared.ts';

/** A comment or a reply, just posted from one of the rail's boxes. */
export interface PostedComment {
  thread: string;
  /** What was posted: the thread's id for a new comment, the reply's for a reply. */
  id: string;
  text: string;
}

export interface FieldAttachment {
  /** Called with each comment box as it opens; returns a function that detaches. */
  (field: HTMLTextAreaElement): () => void;
}

/** What a host adds to the boxes. */
export interface BoxOptions {
  /**
   * Called when a comment or a reply is posted from a box in the rail, once it is in the document
   * and the box has closed. Nothing else calls it: not a reload, an undo, a paste or `setDoc`.
   */
  onPosted?(comment: PostedComment): void;
  attachToField?: FieldAttachment;
}

interface BoxActions {
  /**
   * Posts the text, and returns its thread and what was posted: the thread's id for a new comment,
   * the reply's for a reply. Throws an `EditError` when it can't.
   */
  post(text: string): { thread: string; id: string };
  /** Called when the person changes the text, at each change. */
  edited(): void;
  /** Called after the box closes, with what Escape left in it; empty after Cancel or a post. */
  close(kept: string): void;
  /** Called when the box changes size. */
  resize(): void;
  /** Called with a part of the box that should show. */
  reveal(el: HTMLElement): void;
}

/** Why a comment or a reply wasn't posted, in a line of a note. Others go in the format's words. */
const REFUSALS: Partial<Record<EditErrorCode, string>> = {
  'inside-code': 'To comment on code, select all of it.',
  'front-matter': "Comments can't go in front matter yet.",
  'no-legal-placement': 'Select other text to comment on.',
  'would-hide-marks': 'Decide the changes here first.',
  'unreadable-ledger': "This file's ledger can't be read.",
  'unclosed-end': 'Close the code block that ends the file.',
};

/**
 * The box a comment or a reply is written in. What is written in it is private until it is posted.
 * Cancel discards its text. A reply's box stays with its note, and Escape puts it away with its
 * text for Reply to bring back. A new comment's goes with its note, and Escape sets its text aside
 * for the next start on that anchor.
 */
export class CommentBox {
  readonly dom: HTMLElement;
  private readonly field: HTMLTextAreaElement;
  private readonly postButton: HTMLButtonElement;
  private readonly error: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly row: HTMLElement;
  private readonly options: BoxOptions;
  private readonly actions: BoxActions;
  private detachField: (() => void) | null = null;
  /** Whether what is written can be posted: not a reply whose thread is gone. */
  private postable = true;
  /** Whether the last post was refused. */
  refused = false;
  /** Whether the box changes text that was posted already (Save), rather than posting new text. */
  private readonly saves: boolean;

  /**
   * `saves`: the box edits a comment or a reply that was posted (#1375). Its button says Save, and
   * what it saves is no new post: `onPosted` isn't called for it.
   */
  constructor(label: string, options: BoxOptions, actions: BoxActions, saves = false) {
    this.options = options;
    this.actions = actions;
    this.saves = saves;
    this.dom = element('div', 'rl-note-box');
    this.field = element('textarea', '');
    this.field.rows = 2;
    this.field.placeholder = label;
    this.field.setAttribute('aria-label', label);
    this.error = errorLine('rl-note-error');
    this.notice = errorLine('rl-note-notice');
    const word = saves ? 'Save' : 'Post';
    this.postButton = button('rl-note-button', word, () => this.post());
    this.postButton.title = `${word} (⌘↩)`;
    this.postButton.disabled = true;
    this.row = element('div', 'rl-note-box-row');
    this.row.append(
      button('rl-note-button', 'Cancel', () => this.close()),
      this.postButton,
    );
    this.dom.append(this.field, this.notice, this.error, this.row);

    this.field.addEventListener('input', () => {
      this.changed();
      this.actions.edited();
    });
    this.field.addEventListener('keydown', (event) => {
      // A key during composition belongs to the input method: Escape there drops the composition.
      if (event.isComposing) return;
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        this.post();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close(this.field.value);
      }
    });
  }

  private changed(): void {
    this.postButton.disabled = !this.written || !this.postable;
    this.error.hidden = true;
    this.fit();
    this.actions.resize();
  }

  /**
   * As high as the text, with the borders that `scrollHeight` leaves out, and a pixel more:
   * `scrollHeight` is a whole number while the text's height at a zoom is fractional, and the part
   * of a pixel would show a bar (#2337). The overflow stays `auto`, so text that wraps to more lines
   * later (a zoom, a text size) shows a bar until the box is fitted again, and is never cut off. A
   * box that isn't laid out (a draft put in a hidden card) is fitted when it is: `open()`, and the
   * field's width, which the observer watches, as the rail's width follows the text size.
   */
  private fit(): void {
    const { field } = this;
    // A field that has left the page (the refit after Cancel or Post) gets no observer; one that
    // is on it but not laid out does, to be fitted when it is.
    if (!field.isConnected) return;
    this.watchWidth();
    if (field.clientWidth === 0) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + 1 + field.offsetHeight - field.clientHeight}px`;
  }

  private watcher: ResizeObserver | null = null;
  private width = 0;

  private watchWidth(): void {
    const Observer = this.field.ownerDocument.defaultView?.ResizeObserver;
    if (this.watcher || !Observer) return;
    this.watcher = new Observer(() => {
      const width = this.field.clientWidth;
      if (width === this.width) return;
      this.width = width;
      if (width === 0) return;
      // In the next frame: a height set in the observer's own callback is a size change it would
      // have to report again in the same frame.
      const view = this.field.ownerDocument.defaultView;
      view?.requestAnimationFrame(() => {
        this.fit();
        this.actions.resize();
      });
    });
    this.watcher.observe(this.field);
  }

  /** Whether there is a draft in the box. */
  get written(): boolean {
    return !!this.field.value.trim();
  }

  /** What is written in the box, as it was typed. */
  get text(): string {
    return this.field.value;
  }

  /** Shows the box, with the keyboard in it unless `focus` is false. */
  open(focus?: FocusOptions | false): void {
    this.dom.hidden = false;
    this.detachField ??= this.options.attachToField?.(this.field) ?? null;
    if (focus !== false) this.field.focus(focus);
    // A draft put in before the box was laid out is fitted now.
    this.fit();
    this.actions.resize();
  }

  /** Where the caret is in the box, when the box has the keyboard; null when it hasn't. */
  keyboard(): { start: number; end: number; direction: 'forward' | 'backward' | 'none' } | null {
    const { field } = this;
    if (field.ownerDocument.activeElement !== field) return null;
    return {
      start: field.selectionStart,
      end: field.selectionEnd,
      direction: field.selectionDirection ?? 'none',
    };
  }

  /** Gives the box the keyboard back, with the caret where `keyboard()` said it was. */
  restoreKeyboard(at: {
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
  }): void {
    this.field.focus({ preventScroll: true });
    this.field.setSelectionRange(at.start, at.end, at.direction);
  }

  /** Puts the keyboard in the box, where the caret was, without scrolling to it. */
  focus(): void {
    this.field.focus({ preventScroll: true });
  }

  /** Puts a draft in the box, with the caret at its end. */
  setDraft(text: string): void {
    this.field.value = text;
    this.field.setSelectionRange(text.length, text.length);
    this.changed();
  }

  /** Says something about the draft under it, such as that its anchor changed, or says nothing. */
  setNotice(text: string | null): void {
    // Only when it changes: it is a status line, which a screen reader reads out when written.
    if (this.notice.textContent === (text ?? '')) return;
    this.notice.textContent = text ?? '';
    this.notice.hidden = text === null;
  }

  /** Lets the draft be posted, or not: Post is off, and ⌘↩ does nothing, while it can't be. */
  setPostable(postable: boolean): void {
    if (postable === this.postable) return;
    this.postable = postable;
    this.postButton.disabled = !this.written || !postable;
  }

  /** Puts away why the last post was refused. */
  clearRefusal(): void {
    this.refused = false;
    this.error.hidden = true;
  }

  /** Lets go of what a host attached to the field. */
  detach(): void {
    this.detachField?.();
    this.detachField = null;
    this.watcher?.disconnect();
    this.watcher = null;
    this.width = 0;
  }

  private close(kept = ''): void {
    this.dom.hidden = true;
    this.detach();
    this.actions.close(kept);
  }

  private post(): void {
    const text = this.field.value.trim();
    if (!text || !this.postable) return;
    let posted: { thread: string; id: string };
    try {
      posted = this.actions.post(text);
    } catch (error) {
      // Such as an anchor inside code, or a ledger that can't be read: the draft stays.
      if (!(error instanceof EditError)) throw error;
      this.refused = true;
      this.error.textContent = (error.code && REFUSALS[error.code]) ?? error.message;
      this.error.hidden = false;
      // The row is under the message, which can come to be past the foot of the window.
      this.actions.reveal(this.row);
      return;
    }
    this.field.value = '';
    this.field.style.height = '';
    this.postButton.disabled = true;
    this.close();
    if (!this.saves) this.options.onPosted?.({ ...posted, text });
  }
}
