// The alert (design: widen, alert or disable, §3): an edit that no mark can hold is asked about, and
// made without tracking when the person says so, as Word does (format §3.13). An edit in the YAML
// front matter, and typing in Raw while Track Changes is on, never reach a widened replacement; any
// other tracked edit is asked about when no unit holds it either, and it can be made without
// tracking (#1601). The question says what can't be tracked, in the words of the refusal.
//
// The edit is held: the transaction filter swallows it and says what it was (`heldEditEffect`); the
// host's sheet asks; Make Edit applies the same edit again with the answer on it, which the filter
// lets through without tracking, if the document is still the one it was made against, and Cancel
// (or a document that changed) drops it. A key, a paste, a drop and a menu command are all one
// transaction and held alike; an input method's composition is held when it ends (`typing.ts`).

import {
  Annotation,
  ChangeSet,
  type EditorSelection,
  type EditorState,
  Facet,
  StateEffect,
  StateField,
  type Text,
  Transaction,
} from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { type EditorView, ViewPlugin } from '@codemirror/view';

/**
 * Why an edit is asked about: it can't be tracked (`front-matter`, `raw`, and `untrackable` for any
 * other edit that no mark and no unit holds), or, with Track Changes off, it can't be made without
 * accepting other changes first (`accept-pending`, design §3.4).
 */
export type UntrackedReason = 'front-matter' | 'raw' | 'untrackable' | 'accept-pending';

/** What every question about an edit that can't be tracked asks, after saying what can't be. */
export const UNTRACKED_QUESTION = 'Make the edit without tracking?';

/**
 * The title of the question about an edit that can't be tracked: what can't be, in the words of the
 * refusal ("Changes on a ::: line can't be tracked."), then the question (#1601).
 */
export const untrackedTitle = (what: string): string => `${what} ${UNTRACKED_QUESTION}`;

/** The titles of the two questions whose words are fixed. */
const FIXED_TITLES: Record<'front-matter' | 'raw', string> = {
  'front-matter': untrackedTitle("Changes in front matter can't be tracked."),
  raw: untrackedTitle("Changes in Plain can't be tracked."),
};

/**
 * The line under the title (design §3.1): why front matter and Plain take no mark, and, for any
 * other edit, whose title says why already, what making it without tracking means.
 */
export const UNTRACKED_DETAILS: Record<Exclude<UntrackedReason, 'accept-pending'>, string> = {
  'front-matter': "Other tools read this block as data, so Redlines can't mark a change in it.",
  raw: "Plain shows the file's own text, so Redlines can't mark changes there.",
  untrackable: 'Without tracking, the edit leaves no change to accept or reject.',
};

export type UntrackedAnswer = 'make' | 'cancel';

/**
 * The words of a question: its title, and the line under it. A question of accepting
 * (`accept-pending`) has no line and no "Don't ask again", since it decides other people's changes
 * and is asked every time.
 */
export interface UntrackedWords {
  title: string;
  detail?: string;
  /** The button that makes the edit, where it isn't Make Edit (Accept, #2325). */
  confirm?: string;
}

/** The words the sheet shows for an edit held for `reason`, with the edit's own title if it has one. */
export function untrackedWords(reason: UntrackedReason, words?: UntrackedWords): UntrackedWords {
  if (reason === 'accept-pending') {
    return { title: words?.title ?? '', ...(words?.confirm ? { confirm: words.confirm } : {}) };
  }
  const title =
    words?.title ??
    (reason === 'untrackable'
      ? untrackedTitle("This edit can't be tracked.")
      : FIXED_TITLES[reason]);
  return { title, detail: words?.detail ?? UNTRACKED_DETAILS[reason] };
}

/**
 * What the host gives for the alert. `ask` shows the sheet with the words given and answers; the
 * host keeps "Don't ask again in this document" itself, and `skip` says it is set, so that the edit
 * is made at once.
 */
export interface UntrackedAsker {
  ask(reason: UntrackedReason, words: UntrackedWords): Promise<UntrackedAnswer>;
  skip(reason: UntrackedReason): boolean;
}

export const untrackedAskFacet = Facet.define<UntrackedAsker, UntrackedAsker | null>({
  combine: (askers) => askers[0] ?? null,
});

/** An edit that waits for the answer: what it did, to the document it was made against. */
interface HeldEdit {
  reason: UntrackedReason;
  /** Its own words, for `untrackable` and `accept-pending`. */
  words?: UntrackedWords;
  doc: Text;
  changes: ChangeSet;
  selection: EditorSelection | undefined;
  annotations: readonly Annotation<unknown>[];
  /** Effects the edit makes with it, besides the answer's own (the open block it takes back). */
  effects?: readonly StateEffect<unknown>[];
  scrollIntoView: boolean;
  /**
   * What Make Edit does instead of making `changes` again: for a key whose plan with Track Changes
   * off is another edit than the one it refused (`blocks/keys.ts`), that plan, made without tracking.
   */
  make?: (view: EditorView) => void;
}

export const heldEditEffect = StateEffect.define<HeldEdit>();

/** Put on the edit that Make Edit makes: the filter lets it through without tracking. */
export const untrackedAnswerAnnotation = Annotation.define<boolean>();

/** How long an answer of Make Edit holds for the edits that follow in the same run (design §3.1). */
const UNTRACKED_RUN_MS = 5000;

/** A run of edits made without tracking: why, when the last was, and for `untrackable`, the title
 * that said what can't be tracked. */
interface Run {
  reason: UntrackedReason;
  at: number;
  title?: string;
}

const ranEffect = StateEffect.define<Run>();

/** The last Make Edit, so that typing a word in Raw, or on a `:::` line, is one alert, not one for
 * each letter. */
export const untrackedRunField = StateField.define<Run | null>({
  create: () => null,
  update(run, tr) {
    for (const effect of tr.effects) if (effect.is(ranEffect)) return effect.value;
    return run;
  },
});

/** The top-level blocks of the document that the changed ranges of `tr` touch, as they stood
 * before it (the whole list an item was taken out of), mapped into its new state. */
function blocksChanged(tr: Transaction): { from: number; to: number } | null {
  let from = Infinity;
  let to = -Infinity;
  tr.changes.iterChangedRanges((fromA, toA) => {
    from = Math.min(from, fromA);
    to = Math.max(to, toA);
  });
  if (from > to) return null;
  const doc = tr.startState.doc;
  let start = doc.lineAt(from).from;
  let end = doc.lineAt(to).to;
  for (let child = syntaxTree(tr.startState).topNode.firstChild; child; child = child.nextSibling) {
    if (child.from <= to && child.to >= from) {
      start = Math.min(start, child.from);
      end = Math.max(end, child.to);
    }
  }
  return { from: tr.changes.mapPos(start, -1), to: tr.changes.mapPos(end, 1) };
}

/** Where the last edit made without tracking on an answer was: the top-level blocks it changed,
 * mapped through the edits since. An answer for an edit that can't be tracked holds there only,
 * so that the same command on another list or table asks again (#2170). */
export const untrackedPlaceField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(place, tr) {
    if (!tr.docChanged) return place;
    if (tr.annotation(untrackedAnswerAnnotation)) return blocksChanged(tr) ?? place;
    return place && { from: tr.changes.mapPos(place.from, -1), to: tr.changes.mapPos(place.to, 1) };
  },
});

/** Whether an edit of `reason` is made at once: the person chose "Don't ask again", or answered
 * Make Edit for this run not long ago. An edit that can't be tracked for another reason than the
 * run's (another title) is asked about again. */
export function answeredAlready(
  state: EditorState,
  reason: UntrackedReason,
  now: number,
  title?: string,
): boolean {
  const asker = state.facet(untrackedAskFacet);
  // Accepting what others proposed is asked every time: no answer stands for the next edit.
  if (!asker || reason === 'accept-pending') return false;
  if (asker.skip(reason)) return true;
  const run = state.field(untrackedRunField, false);
  if (
    run === null ||
    run === undefined ||
    run.reason !== reason ||
    run.title !== title ||
    now - run.at >= UNTRACKED_RUN_MS
  ) {
    return false;
  }
  if (reason !== 'untrackable') return true;
  // An edit that can't be tracked rides on the answer only in the blocks it was given for: the
  // caret, where the next edit is made, is in them (#2170).
  const place = state.field(untrackedPlaceField, false);
  if (!place) return true;
  const { head } = state.selection.main;
  return head >= place.from && head <= place.to;
}

/** The effect that records that an edit was made without tracking, which starts or keeps the run. */
export const runOf = (reason: UntrackedReason, at: number, title?: string) =>
  ranEffect.of({ reason, at, ...(title === undefined ? {} : { title }) });

/** The title a held edit's run is kept by: its own, for an edit that can't be tracked. */
const runTitle = (held: HeldEdit) =>
  held.reason === 'untrackable' ? held.words?.title : undefined;

/** The held edit of a transaction, as the filter swallows it. */
export function holdEdit(
  tr: Transaction,
  reason: UntrackedReason,
  annotations: readonly Annotation<unknown>[],
  words?: UntrackedWords,
): { effects: StateEffect<HeldEdit> } {
  return {
    effects: heldEditEffect.of({
      reason,
      ...(words ? { words } : {}),
      doc: tr.startState.doc,
      changes: tr.changes,
      selection: tr.selection,
      annotations,
      scrollIntoView: tr.scrollIntoView,
    }),
  };
}

/** Whether a transaction was held, which a key plan that has another form takes as a refusal. */
export const wasHeld = (tr: Transaction) => tr.effects.some((effect) => effect.is(heldEditEffect));

/** Asks, then makes the held edit without tracking, or drops it. One at a time: the sheet is modal. */
class Resolver {
  private waiting = false;
  private readonly queue: HeldEdit[] = [];

  private readonly view: EditorView;

  constructor(view: EditorView) {
    this.view = view;
  }

  take(held: HeldEdit): void {
    this.queue.push(held);
    // After the update that carried the effect: a plugin may not dispatch from inside one.
    queueMicrotask(() => void this.next());
  }

  private async next(): Promise<void> {
    if (this.waiting) return;
    const held = this.queue.shift();
    if (!held) return;
    this.waiting = true;
    try {
      const asker = this.view.state.facet(untrackedAskFacet);
      const answer = asker
        ? await asker.ask(held.reason, untrackedWords(held.reason, held.words))
        : 'cancel';
      const { view } = this;
      if (answer === 'make' && view.dom.isConnected) {
        // The sheet is modal, so the document is the one the edit was made against; if it isn't, the
        // edit would land somewhere else, and is dropped.
        if (view.state.doc.eq(held.doc)) {
          const run =
            held.reason === 'accept-pending'
              ? []
              : [runOf(held.reason, Date.now(), runTitle(held))];
          if (held.make) {
            held.make(view);
            if (run.length) view.dispatch({ effects: run });
          } else {
            view.dispatch({
              changes: held.changes,
              selection: held.selection,
              annotations: [...held.annotations, untrackedAnswerAnnotation.of(true)],
              effects: [...(held.effects ?? []), ...run],
              scrollIntoView: held.scrollIntoView,
            });
          }
        }
      }
    } finally {
      this.waiting = false;
      this.queue.length = 0;
    }
  }
}

/** Takes the held edits that the filter and the composition's end make, and asks about them. */
export const untrackedAsking = ViewPlugin.fromClass(
  class {
    private readonly resolver: Resolver;
    constructor(view: EditorView) {
      this.resolver = new Resolver(view);
    }
    update(update: { transactions: readonly Transaction[] }): void {
      for (const tr of update.transactions) {
        for (const effect of tr.effects)
          if (effect.is(heldEditEffect)) this.resolver.take(effect.value);
      }
    }
  },
);

/** The annotations of a transaction, which CodeMirror reads by type and keeps in a list. */
export function annotationsOfTransaction(tr: Transaction): readonly Annotation<unknown>[] {
  return (tr as unknown as { annotations?: readonly Annotation<unknown>[] }).annotations ?? [];
}

/**
 * A command's edit that Track Changes can't hold, and that is made without tracking (`changes`, on
 * the document as it is): asked about in the words of `title` ("Formatting beside pending changes
 * can't be tracked. Make the edit without tracking?"), and made on Make Edit; made at once where the
 * person answered already (#1601). False where there is no host to ask, and nothing is done.
 */
export function askUntrackedEdit(
  view: EditorView,
  edit: {
    title: string;
    /** Said under the title, before the line every such question has. */
    detail?: string;
    changes: readonly { from: number; to: number; insert: string }[];
    userEvent: string;
    annotations: readonly Annotation<unknown>[];
  },
): boolean {
  const { state } = view;
  if (!state.facet(untrackedAskFacet)) return false;
  const changes = ChangeSet.of(
    edit.changes.map(({ from, to, insert }) => ({ from, to, insert })),
    state.doc.length,
  );
  const annotations = [Transaction.userEvent.of(edit.userEvent), ...edit.annotations];
  const now = Date.now();
  if (answeredAlready(state, 'untrackable', now, edit.title)) {
    view.dispatch({
      changes,
      annotations: [...annotations, untrackedAnswerAnnotation.of(true)],
      effects: runOf('untrackable', now, edit.title),
      scrollIntoView: true,
    });
    return true;
  }
  view.dispatch({
    effects: heldEditEffect.of({
      reason: 'untrackable',
      words: {
        title: edit.title,
        ...(edit.detail ? { detail: `${edit.detail} ${UNTRACKED_DETAILS.untrackable}` } : {}),
      },
      doc: state.doc,
      changes,
      selection: undefined,
      annotations,
      scrollIntoView: true,
    }),
  });
  return true;
}

/**
 * An edit in Plain while Track Changes is on that is made later, as a picture pasted or dropped there
 * is, once its file is saved: asked about as typing there is (design §3.1), and `make` runs on Make
 * Edit, or at once where the person answered already. False where there is no host to ask, and
 * nothing is done.
 */
export function askRawEdit(view: EditorView, make: (view: EditorView) => void): boolean {
  const { state } = view;
  if (!state.facet(untrackedAskFacet)) return false;
  const now = Date.now();
  if (answeredAlready(state, 'raw', now)) {
    view.dispatch({ effects: runOf('raw', now) });
    make(view);
    return true;
  }
  view.dispatch({
    effects: heldEditEffect.of({
      reason: 'raw',
      doc: state.doc,
      changes: ChangeSet.empty(state.doc.length),
      selection: undefined,
      annotations: [],
      scrollIntoView: false,
      make,
    }),
  });
  return true;
}

/**
 * A command that pending changes are in the way of, with Track Changes off (design §3.4, #2080):
 * asked about in the words of `title` ("Making this edit accepts Bo Chen's 1 pending change in this
 * paragraph. Make the text bold?"), every time, and `make` accepts them and makes it on Make Edit.
 * False where there is no host to ask, and nothing is done.
 */
export function askAccept(
  view: EditorView,
  edit: { title: string; make: (view: EditorView) => void; confirm?: string },
): boolean {
  const { state } = view;
  if (!state.facet(untrackedAskFacet)) return false;
  view.dispatch({
    effects: heldEditEffect.of({
      reason: 'accept-pending',
      words: { title: edit.title, ...(edit.confirm ? { confirm: edit.confirm } : {}) },
      doc: state.doc,
      changes: state.changes([]),
      selection: undefined,
      annotations: [],
      scrollIntoView: false,
      make: edit.make,
    }),
  });
  return true;
}
