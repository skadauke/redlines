// What became of the changes an Ask's agent suggested (#1593), for the chat to say: a change is
// pending while its marks are in the text, accepted or rejected once someone decided it, and gone
// when its marks left the text and no one was seen to decide it (Undo took the agent's step back, the
// words were typed away, another document took the place). The editor says nothing of decisions
// after the fact, so this watches the transactions for them, as the editor does for the message a
// late decision gets: a decision is a transaction with a `decide` intent, whoever made it and from
// wherever (the bubble's Accept, a card, the rail, the review bar). What it learns it keeps in this
// page, and the chat keeps what it needs of it in the record.

import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { colorsOf, type Editor, intentOf } from '@redlines/editor';
import type { AskChange } from './changes.ts';

export type ChangeState = 'pending' | 'accepted' | 'rejected' | 'gone';

export interface ChangeTracker {
  /**
   * What became of `change`, with the author color slot its text was drawn in (`rl-author-N`): the
   * one the document gave the agent while the change was pending, and gray (0) where that was
   * never seen.
   */
  stateOf(change: AskChange): { state: ChangeState; color: number };
  /** Puts the caret at the change in the text and scrolls there; false where it is not in the text. */
  show(change: AskChange): boolean;
  /** Called after each edit, when what became of a change may have changed. */
  subscribe(listener: () => void): () => void;
  destroy(): void;
}

/** Puts the caret at `at`, with that place in the middle of the view, as a citation's Show does. */
export function placeCaret(view: EditorView, at: number): void {
  view.dispatch({
    selection: EditorSelection.cursor(at),
    effects: EditorView.scrollIntoView(at, { y: 'center' }),
    userEvent: 'select.citation',
  });
}

/** Watches `editor` for decisions, from now on: make it before the changes can be decided. */
export function trackChanges(editor: Editor): ChangeTracker {
  const { view } = editor;
  /** The decisions seen, by mark id. A decision that Undo took back is forgotten. */
  const decided = new Map<string, 'accepted' | 'rejected'>();
  /**
   * The decisions that Undo took back, which Redo makes again: Undo and Redo carry no decision, so
   * the tracker remembers what it saw undone and gives it back when a redo takes the marks out.
   */
  const undone = new Map<string, 'accepted' | 'rejected'>();
  /** The color each change's marks were drawn in while they stood. */
  const colors = new Map<string, number>();
  const listeners = new Set<() => void>();
  /** The marks of the text as the last edit left it. */
  let known = new Set(editor.getParsed().marks.map(({ id }) => id));

  const removeExtension = editor.addExtension(
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      const now = new Set(editor.getParsed().marks.map(({ id }) => id));
      for (const tr of update.transactions) {
        if (tr.isUserEvent('redo')) {
          for (const id of known) {
            const back = undone.get(id);
            if (back !== undefined && !now.has(id)) {
              decided.set(id, back);
              undone.delete(id);
            }
          }
          continue;
        }
        const intent = intentOf(tr);
        if (intent?.kind !== 'review' || intent.op.op !== 'decide') continue;
        // Only the marks it decided: those it was asked about that it left alone are not its own.
        for (const id of intent.op.ids) {
          if (known.has(id) && !now.has(id)) {
            decided.set(id, intent.op.decision === 'accept' ? 'accepted' : 'rejected');
            undone.delete(id);
          }
        }
      }
      // A decision taken back by Undo puts its marks back: they are undecided again.
      for (const [id, decision] of [...decided]) {
        if (!now.has(id)) continue;
        decided.delete(id);
        undone.set(id, decision);
      }
      known = now;
      for (const listener of [...listeners]) listener();
    }),
  );

  return {
    stateOf(change) {
      const standing = editor.getParsed().marks.find(({ id }) => change.ids.includes(id));
      if (standing) {
        const color = colorsOf(view.state).get(standing.entry.by) ?? 0;
        for (const id of change.ids) colors.set(id, color);
        return { state: 'pending', color };
      }
      const color = change.ids.map((id) => colors.get(id)).find((seen) => seen !== undefined) ?? 0;
      const state = change.ids.map((id) => decided.get(id)).find((seen) => seen !== undefined);
      return { state: state ?? 'gone', color };
    },
    show(change) {
      const mark = editor.getParsed().marks.find(({ id }) => change.ids.includes(id));
      const at = mark?.segments[0]?.open.from;
      if (at === undefined) return false;
      placeCaret(view, at);
      // With the keys on it once the update is done, as a cited passage is shown.
      queueMicrotask(() => view.focus());
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {
      listeners.clear();
      removeExtension();
    },
  };
}
