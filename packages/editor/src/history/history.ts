// The undo history: a copy of the history half of @codemirror/commands 6.11.1, from `fromHistory`
// to `historyKeymap`, in TypeScript. Redlines keeps its own so that its steps can have an owner
// (docs/superpowers/specs/2026-11-10-agents-undo-and-allow-design.md, A history of our own). It
// reads CodeMirror's own `isolateHistory` annotation and `invertedEffects` facet, so what uses
// them works with it unchanged. Left out of the copy: `canUndoSelection` and `canRedoSelection`,
// which nothing here uses (and CodeMirror's `canRedoSelection` reads the done branch, not the
// undone one).
//
// MIT License
//
// Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

import { invertedEffects, isolateHistory } from '@codemirror/commands';
import {
  Annotation,
  ChangeDesc,
  ChangeSet,
  combineConfig,
  EditorSelection,
  type EditorState,
  type Extension,
  Facet,
  type StateCommand,
  StateEffect,
  StateField,
  type Text,
  Transaction,
} from '@codemirror/state';
import { EditorView, type KeyBinding } from '@codemirror/view';
import {
  applyChanges,
  parse,
  rejectMarks,
  setLedger,
  type MarkEntry,
  type Parsed,
  type Person,
  type TextChange,
} from '@redlines/format';
import { parsedField } from '../tracked/field.ts';
import { refusedEditEffect } from '../tracked/typing.ts';
import type { AgentStep } from '../api.ts';
import { plainIntent, recordedAs } from '../tracked/intent.ts';
import type { StepLabel } from './names.ts';
import { maxOf, pushAll } from '../many.ts';

/** The branch a step is popped from: the steps done, or the steps undone. */
const DONE = 0;
const UNDONE = 1;
type BranchName = typeof DONE | typeof UNDONE;

type Branch = readonly HistEvent[];

interface FromHistory {
  side: BranchName;
  rest: Branch;
  selection: EditorSelection;
  /** The agent whose step this takes back or brings back, or null. */
  owner: AgentStep | null;
  /** The name of the step (Redlines), which goes with it through Undo and Redo. */
  label: StepLabel | null;
  /** Whose step it is (per-person undo), which goes with it through Undo and Redo. */
  meta: StepMeta;
}

/**
 * Whose a step is, in a session with other people (per-person undo): the person's id (the handle),
 * the ids of the marks a tracked step wrote, and who changed its text since, by display name.
 */
interface StepMeta {
  person: string | null;
  marks: readonly string[];
  touchedBy: string | null;
  /**
   * Whether the step is typing or deleting with Track Changes off (its intent says so): only such a
   * step is taken back by its text alone (`untrackedBack`). A decision or a comment is not.
   */
  untracked?: boolean;
  /** Whether another person typed inside the step's text, which rejecting its marks would take. */
  tainted?: boolean;
  /** Which of its marks that was typed inside: rejecting the others takes nobody's typing. */
  taintedIds?: readonly string[];
  /**
   * The text the step's tracked deletions took out (their payloads), where each stands in the text
   * after the step, while its mark is there.
   */
  deleted?: readonly DeletedText[];
  /**
   * The same, once another person rejected the deletion: its text is back in the file, and the
   * step's changes would put it there a second time.
   */
  reinstated?: readonly DeletedText[];
  /**
   * The ledger entry of each mark the step wrote or removed, as it was (and its author's person):
   * the ledger is never mapped over another person's edits, it is made again from these.
   */
  entries?: Readonly<Record<string, LedgerNote>>;
  /** Whether another person's edit changed the ledger since, so its changes can't be mapped there. */
  ledgerStale?: boolean;
}

/** A mark's ledger entry, and the person it names. */
interface LedgerNote {
  entry: MarkEntry;
  person?: Person;
}

/** The old text of a tracked deletion, and where its marker stands. */
interface DeletedText {
  id: string;
  at: number;
  text: string;
}

/** What one tracked step is made of, for `HistoryConfig.stepInfo`. */
export interface StepInfo {
  person: string | null;
  marks: readonly string[];
  /** The step's edits are the person's, made with Track Changes off (no decision, no comment). */
  untracked?: boolean;
  deleted?: readonly DeletedText[];
  entries?: Readonly<Record<string, LedgerNote>>;
}

const NO_META: StepMeta = { person: null, marks: [], touchedBy: null };

/**
 * Marks a transaction that is another person's edit, come from the session: it is kept out of the
 * history, and the steps it touches are marked so that Undo leaves its text alone. `person` is the
 * other person's id, `name` as people read it.
 */
export const remoteStep = Annotation.define<{ person: string; name: string }>();

const fromHistory = Annotation.define<FromHistory>();

/**
 * Marks an agent's transaction: a step of its own, joined to the newest step when that is its
 * group's, whatever the time and whatever was selected since.
 */
export const agentStep = Annotation.define<AgentStep>();

/**
 * Marks a transaction whose step the history joins to the step before it, next to it or not
 * (Redlines): a Return over a selection is the deletion's step, though a mark's closer can stand
 * between the two. Time and the user event still decide, as for any join.
 */
export const joinsStep = Annotation.define<true>();

/**
 * Marks a transaction that joins the newest step, whatever its owner, the time since it, the
 * selections after it and what isolated it (Redlines): a change that is no step of its own, such as
 * the view a Save records in the ledger. Undo gives it back with that step, so that the steps below
 * still fit the text, as they wouldn't if it were made outside the history (a step that replaced
 * the ledger would be taken back over the line the change put in it). With no step to join, it is
 * a step of its own.
 */
export const joinsNewestStep = Annotation.define<true>();

/**
 * Takes the steps done back to `depth` of them (Redlines): a take-back of Returns outside the
 * history carries it, with the depth before the first Return it takes back, so that no step of a
 * Return it took back, nor of what was done and undone between them, is left to replay. When that
 * Return was joined to the step at `depth` (a Return over a selection, or after the take-back of an
 * empty line), `joined` holds the changes it made, and the step stays without them: it undoes what
 * it undid before the join, from the text as it was before the Return. They are composed out of
 * the step, not mapped away. A Return can replace text that the step replaced too (a ledger, which
 * the tracked layer writes again): its inverse then puts the old text back, and the step, mapped
 * over it, no longer deleted that text but still inserted its own beside it, a second ledger in
 * the file.
 */
export const dropStepsEffect = StateEffect.define<{ depth: number; joined: ChangeSet | null }>();

/**
 * How many steps have been done, for `dropStepsEffect`'s depth (Redlines): counted from the start of
 * the history, with the steps trimmed off its bottom (`minDepth`), so that a depth stays the same
 * step's however much is trimmed after it is taken.
 */
export function doneDepth(state: EditorState): number {
  const history = state.field(historyField_, false);
  return history ? history.trimmed + history.done.length : 0;
}

/** The agent whose step `tr` makes, takes back or brings back; null for anything else. */
export function agentOf(tr: Transaction): AgentStep | null {
  return tr.annotation(agentStep) ?? tr.annotation(fromHistory)?.owner ?? null;
}

/**
 * Whether anchors follow text through `tr` rather than map: a reload, an agent's step, and its
 * Undo and Redo.
 */
export function followsText(tr: Transaction): boolean {
  return tr.isUserEvent('reload') || agentOf(tr) !== null;
}

interface HistoryConfig {
  /** The minimum depth (amount of events) to store. Defaults to 100. */
  minDepth?: number;
  /**
   * The maximum time (in milliseconds) that adjacent events can be apart and still be grouped
   * together. Defaults to 500.
   */
  newGroupDelay?: number;
  /**
   * By default, when close enough together in time, changes are joined into an existing undo
   * event if they touch any of the changed ranges from that event. A custom predicate here
   * influences that logic.
   */
  joinToEvent?: (tr: Transaction, isAdjacent: boolean) => boolean;
  /**
   * Where the caret goes when an agent's step is taken back or brought back (Redlines), given that
   * undo or redo as made with the step's own start selection. By default, there.
   */
  agentCaret?: (tr: Transaction) => EditorSelection;
  /**
   * The selection a redo of the person's own step ends with (Redlines), given that redo as made:
   * the step's start selection can fall in text that the change made hidden, and a redo runs no
   * transaction filter that would move it out (#461). By default, as made.
   */
  visibleCaret?: (tr: Transaction) => EditorSelection;
  /**
   * What a transaction's step is called (Redlines), for the Edit menu: the label its event keeps,
   * the first transaction's, while later ones join it. By default, none.
   */
  label?: (tr: Transaction) => StepLabel | null;
  /**
   * Whose a transaction's step is (per-person undo): the person's id, and the ids of the marks it
   * wrote when it was tracked. By default, nobody's.
   */
  stepInfo?: (tr: Transaction) => StepInfo;
  /**
   * The changes that write `edits` (offsets of `text`, whose parse is `parsed`) the way the person's
   * own edits are written: tracked when Track Changes is on. Null when they can't be. Undo takes
   * back what another person decided of a tracked step with it (per-person undo).
   */
  takeBack?: (
    state: EditorState,
    text: string,
    parsed: Parsed,
    edits: readonly TextChange[],
  ) => ChangeSet | null;
}

const historyConfig = Facet.define<HistoryConfig, Required<HistoryConfig>>({
  combine(configs) {
    return combineConfig<Required<HistoryConfig>>(
      configs,
      {
        minDepth: 100,
        newGroupDelay: 500,
        joinToEvent: (t: Transaction, isAdjacent: boolean) =>
          isAdjacent || !!t.annotation(joinsStep),
        agentCaret: (tr: Transaction) => tr.state.selection,
        visibleCaret: (tr: Transaction) => tr.state.selection,
        label: () => null,
        stepInfo: () => ({ person: null, marks: [] }),
        takeBack: () => null,
      },
      {
        minDepth: Math.max,
        newGroupDelay: Math.min,
        joinToEvent:
          (a: Required<HistoryConfig>['joinToEvent'], b: Required<HistoryConfig>['joinToEvent']) =>
          (tr: Transaction, adj: boolean) =>
            a(tr, adj) || b(tr, adj),
        agentCaret: (a: Required<HistoryConfig>['agentCaret']) => a,
        visibleCaret: (a: Required<HistoryConfig>['visibleCaret']) => a,
        label: (a: Required<HistoryConfig>['label']) => a,
        stepInfo: (a: Required<HistoryConfig>['stepInfo']) => a,
        takeBack: (a: Required<HistoryConfig>['takeBack']) => a,
      },
    );
  },
});

interface HistoryJSON {
  done: EventJSON[];
  undone: EventJSON[];
}

const historyField_ = StateField.define<HistoryState>({
  create() {
    return HistoryState.empty;
  },
  update(state, tr) {
    const config = tr.state.facet(historyConfig);
    const fromHist = tr.annotation(fromHistory);
    if (fromHist) {
      const item = HistEvent.fromTransaction(
        tr,
        fromHist.owner,
        fromHist.label,
        fromHist.meta,
        fromHist.selection,
      );
      const from = fromHist.side;
      let other = from === DONE ? state.undone : state.done;
      // Redo pushes onto the steps done, which may trim them.
      const trimmed = from === UNDONE && item ? trimmedBy(other.length, config.minDepth) : 0;
      if (item) other = updateBranch(other, other.length, config.minDepth, item);
      else other = addSelection(other, tr.startState.selection);
      return new HistoryState(
        from === DONE ? fromHist.rest : other,
        from === DONE ? other : fromHist.rest,
        0,
        undefined,
        false,
        state.trimmed + trimmed,
      );
    }
    const remote = tr.annotation(remoteStep);
    if (remote && !tr.changes.empty) return state.addRemote(tr.changes.desc, remote, tr);
    const drop = tr.effects.find((effect) => effect.is(dropStepsEffect));
    if (drop) {
      // The text is as before those steps again: the steps below them need no mapping of it.
      state = state.dropSteps(drop.value.depth);
      return drop.value.joined ? state.unjoin(drop.value.joined) : state;
    }
    const isolate = tr.annotation(isolateHistory);
    if (isolate === 'full' || isolate === 'before') state = state.isolate();
    if (tr.annotation(Transaction.addToHistory) === false) {
      return !tr.changes.empty ? state.addMapping(tr.changes.desc) : state;
    }
    const event = HistEvent.fromTransaction(
      tr,
      tr.annotation(agentStep) ?? null,
      // Only for a transaction that has an event: a keystroke costs what it costs on main.
      tr.changes.empty ? null : config.label(tr),
      tr.changes.empty ? NO_META : metaOf(config, tr),
    );
    const time = tr.annotation(Transaction.time)!;
    const userEvent = tr.annotation(Transaction.userEvent);
    if (event) state = state.addChanges(event, time, userEvent, config, tr);
    else if (tr.selection) {
      state = state.addSelection(tr.startState.selection, time, userEvent, config.newGroupDelay);
    }
    if (isolate === 'full' || isolate === 'after') state = state.isolate();
    return state;
  },
  toJSON(value): HistoryJSON {
    return {
      done: value.done.map((e) => e.toJSON()),
      undone: value.undone.map((e) => e.toJSON()),
    };
  },
  fromJSON(json: HistoryJSON) {
    return new HistoryState(
      json.done.map((e) => HistEvent.fromJSON(e)),
      json.undone.map((e) => HistEvent.fromJSON(e)),
    );
  },
});

/** The history, with the given configuration, and Undo and Redo from the input events. */
export function history(config: HistoryConfig = {}): Extension {
  return [
    historyField_,
    historyConfig.of(config),
    EditorView.domEventHandlers({
      beforeinput(e, view) {
        const command =
          e.inputType === 'historyUndo' ? undo : e.inputType === 'historyRedo' ? redo : null;
        if (!command) return false;
        e.preventDefault();
        return command(view);
      },
    }),
  ];
}

/** The state field that holds the history. */
export const historyField: StateField<unknown> = historyField_;

/** What Undo says when the step it took is all gone and nothing below changes the text: another
 * person's edit or decision took what it wrote. */
export const UNDO_NOTHING_LEFT =
  'Nothing of that step is left to undo: another person’s edit or decision took it.';
/** What Redo says likewise. */
export const REDO_NOTHING_LEFT =
  'Nothing of that step is left to redo: another person’s edit or decision took it.';

function cmd(side: BranchName, selection: boolean): StateCommand {
  return function ({ state, dispatch }) {
    if (!selection && state.readOnly) return false;
    const historyState = state.field(historyField_, false);
    if (!historyState) return false;
    const tr = historyState.pop(side, state, selection);
    if (!tr) return false;
    dispatch(tr);
    return true;
  };
}

/** Undo a single group of history events. Returns false if no group was available. */
export const undo: StateCommand = cmd(DONE, false);
/** Redo a group of history events. Returns false if no group was available. */
export const redo: StateCommand = cmd(UNDONE, false);
/** Undo a change or selection change. */
const undoSelection: StateCommand = cmd(DONE, true);
/** Redo a change or selection change. */
const redoSelection: StateCommand = cmd(UNDONE, true);

function depth(side: BranchName) {
  return function (state: EditorState): number {
    const histState = state.field(historyField_, false);
    if (!histState) return 0;
    const branch = side === DONE ? histState.done : histState.undone;
    return branch.length - (branch.length && !branch[0]!.changes ? 1 : 0);
  };
}

/** The amount of undoable change events available in a given state. */
export const undoDepth: (state: EditorState) => number = depth(DONE);
/** The amount of redoable change events available in a given state. */
export const redoDepth: (state: EditorState) => number = depth(UNDONE);

function topLabel(side: BranchName): (state: EditorState) => StepLabel | null {
  return (state) => {
    const branch = state.field(historyField_, false)?.[side === DONE ? 'done' : 'undone'];
    const event = branch?.[branch.length - 1];
    return event?.changes ? event.label : null;
  };
}

/** The label of the step Undo would take back, or null for none or a step without one. */
export const undoLabel: (state: EditorState) => StepLabel | null = topLabel(DONE);
/** The label of the step Redo would bring back, likewise. */
export const redoLabel: (state: EditorState) => StepLabel | null = topLabel(UNDONE);

interface EventJSON {
  changes: unknown;
  mapped: unknown;
  startSelection: unknown;
  selectionsAfter: unknown[];
  owner?: AgentStep | null;
  label?: StepLabel | null;
  meta?: StepMeta;
}

// History events store groups of changes or effects that need to be undone/redone together.
class HistEvent {
  // The changes in this event. Normal events hold at least one change or effect. But it may be
  // necessary to store selection events before the first change, in which case a special type of
  // instance is created which doesn't hold any changes, with changes == startSelection ==
  // undefined
  readonly changes: ChangeSet | undefined;
  // The effects associated with this event
  readonly effects: readonly StateEffect<unknown>[];
  // Accumulated mapping (from addToHistory==false) that should be applied to events below this
  // one.
  readonly mapped: ChangeDesc | undefined;
  // The selection before this event
  readonly startSelection: EditorSelection | undefined;
  // Stores selection changes after this event, to be used for selection undo/redo.
  readonly selectionsAfter: readonly EditorSelection[];
  // The agent whose step this is, or null for the person's own (Redlines).
  readonly owner: AgentStep | null;
  // What the step is called, for the Edit menu, or null (Redlines).
  readonly label: StepLabel | null;
  // Whose it is, in a session (per-person undo).
  readonly meta: StepMeta;

  constructor(
    changes: ChangeSet | undefined,
    effects: readonly StateEffect<unknown>[],
    mapped: ChangeDesc | undefined,
    startSelection: EditorSelection | undefined,
    selectionsAfter: readonly EditorSelection[],
    owner: AgentStep | null,
    label: StepLabel | null,
    meta: StepMeta = NO_META,
  ) {
    this.changes = changes;
    this.effects = effects;
    this.mapped = mapped;
    this.startSelection = startSelection;
    this.selectionsAfter = selectionsAfter;
    this.owner = owner;
    this.label = label;
    this.meta = meta;
  }

  withMeta(meta: StepMeta): HistEvent {
    return new HistEvent(
      this.changes,
      this.effects,
      this.mapped,
      this.startSelection,
      this.selectionsAfter,
      this.owner,
      this.label,
      meta,
    );
  }

  withTouched(name: string, tainted: boolean, taintedIds?: readonly string[]): HistEvent {
    return new HistEvent(
      this.changes,
      this.effects,
      this.mapped,
      this.startSelection,
      this.selectionsAfter,
      this.owner,
      this.label,
      { ...this.meta, touchedBy: name, tainted, taintedIds },
    );
  }

  setSelAfter(after: readonly EditorSelection[]): HistEvent {
    return new HistEvent(
      this.changes,
      this.effects,
      this.mapped,
      this.startSelection,
      after,
      this.owner,
      this.label,
      this.meta,
    );
  }

  toJSON(): EventJSON {
    return {
      changes: this.changes?.toJSON(),
      mapped: this.mapped?.toJSON(),
      startSelection: this.startSelection?.toJSON(),
      selectionsAfter: this.selectionsAfter.map((s): unknown => s.toJSON()),
      owner: this.owner,
      label: this.label,
      meta: this.meta,
    };
  }

  static fromJSON(json: EventJSON): HistEvent {
    return new HistEvent(
      json.changes ? ChangeSet.fromJSON(json.changes) : undefined,
      [],
      json.mapped ? ChangeDesc.fromJSON(json.mapped) : undefined,
      json.startSelection ? EditorSelection.fromJSON(json.startSelection) : undefined,
      json.selectionsAfter.map((s) => EditorSelection.fromJSON(s)),
      json.owner ?? null,
      json.label ?? null,
      json.meta ?? NO_META,
    );
  }

  // This does not check `addToHistory` and such, it assumes the transaction needs to be converted
  // to an item. Returns null when there are no changes or effects in the transaction.
  static fromTransaction(
    tr: Transaction,
    owner: AgentStep | null,
    label: StepLabel | null,
    meta: StepMeta,
    selection?: EditorSelection,
  ): HistEvent | null {
    let effects: readonly StateEffect<unknown>[] = none;
    for (const invert of tr.startState.facet(invertedEffects)) {
      const result = invert(tr);
      if (result.length) effects = effects.concat(result);
    }
    if (!effects.length && tr.changes.empty) return null;
    return new HistEvent(
      tr.changes.invert(tr.startState.doc),
      effects,
      undefined,
      selection || tr.startState.selection,
      none,
      owner,
      label,
      meta,
    );
  }

  static selection(selections: readonly EditorSelection[]): HistEvent {
    return new HistEvent(undefined, none, undefined, undefined, selections, null, null);
  }
}

/** How many events from the bottom `updateBranch` cuts off, pushing at `to`. */
function trimmedBy(to: number, maxLen: number): number {
  return to + 1 > maxLen + 20 ? to - maxLen - 1 : 0;
}

function updateBranch(branch: Branch, to: number, maxLen: number, newEvent: HistEvent): Branch {
  const start = trimmedBy(to, maxLen);
  const newBranch = branch.slice(start, to);
  newBranch.push(newEvent);
  return newBranch;
}

function isAdjacent(a: ChangeDesc, b: ChangeDesc): boolean {
  const ranges: number[] = [];
  let isAdjacent = false;
  a.iterChangedRanges((f, t) => ranges.push(f, t));
  b.iterChangedRanges((_f, _t, f, t) => {
    for (let i = 0; i < ranges.length;) {
      const from = ranges[i++]!;
      const to = ranges[i++]!;
      if (t >= from && f <= to) isAdjacent = true;
    }
  });
  return isAdjacent;
}

function eqSelectionShape(a: EditorSelection, b: EditorSelection): boolean {
  return (
    a.ranges.length === b.ranges.length &&
    a.ranges.filter((r, i) => r.empty !== b.ranges[i]!.empty).length === 0
  );
}

function conc<T>(a: readonly T[], b: readonly T[]): readonly T[] {
  return !a.length ? b : !b.length ? a : a.concat(b);
}

const none: readonly never[] = [];

const MaxSelectionsPerEvent = 200;

function addSelection(branch: Branch, selection: EditorSelection): Branch {
  if (!branch.length) return [HistEvent.selection([selection])];
  const lastEvent = branch[branch.length - 1]!;
  const sels = lastEvent.selectionsAfter.slice(
    Math.max(0, lastEvent.selectionsAfter.length - MaxSelectionsPerEvent),
  );
  if (sels.length && sels[sels.length - 1]!.eq(selection)) return branch;
  sels.push(selection);
  return updateBranch(branch, branch.length - 1, 1e9, lastEvent.setSelAfter(sels));
}

// Assumes the top item has one or more selectionAfter values
function popSelection(branch: Branch): Branch {
  const last = branch[branch.length - 1]!;
  const newBranch = branch.slice();
  newBranch[branch.length - 1] = last.setSelAfter(
    last.selectionsAfter.slice(0, last.selectionsAfter.length - 1),
  );
  return newBranch;
}

// Add a mapping to the top event in the given branch. If this maps away all the changes and
// effects in that item, drop it and propagate the mapping to the next item.
function addMappingToBranch(branch: Branch, mapping: ChangeDesc): Branch {
  if (!branch.length) return branch;
  let length = branch.length;
  let selections: readonly EditorSelection[] = none;
  while (length) {
    const event = mapEvent(branch[length - 1]!, mapping, selections);
    if ((event.changes && !event.changes.empty) || event.effects.length) {
      // Event survived mapping
      const result = branch.slice(0, length);
      result[length - 1] = event;
      return result;
    } else {
      // Drop this event, since there's no changes or effects left
      mapping = event.mapped!;
      length--;
      selections = event.selectionsAfter;
    }
  }
  return selections.length ? [HistEvent.selection(selections)] : none;
}

function mapEvent(
  event: HistEvent,
  mapping: ChangeDesc,
  extraSelections: readonly EditorSelection[],
): HistEvent {
  const selections = conc(
    event.selectionsAfter.length ? event.selectionsAfter.map((s) => s.map(mapping)) : none,
    extraSelections,
  );
  // Change-less events don't store mappings (they are always the last event in a branch)
  if (!event.changes) return HistEvent.selection(selections);
  const mappedChanges = event.changes.map(mapping);
  const before = mapping.mapDesc(event.changes, true);
  const fullMapping = event.mapped ? event.mapped.composeDesc(before) : before;
  return new HistEvent(
    mappedChanges,
    StateEffect.mapEffects(event.effects, mapping),
    fullMapping,
    event.startSelection!.map(before),
    selections,
    event.owner,
    event.label,
    mappedMeta(event.meta, mapping),
  );
}

/** The meta of an event with the places it keeps mapped over a change made to the text. */
function mappedMeta(meta: StepMeta, mapping: ChangeDesc): StepMeta {
  if (!meta.deleted?.length && !meta.reinstated?.length) return meta;
  const at = (list: readonly DeletedText[] | undefined) =>
    // An event that went to the redo side keeps places of the text it was made on, which the text
    // that stands now (after the Undo) may be shorter than: such a place isn't mapped (it throws),
    // and the step is placed by its marks, as it is for a mark that is gone.
    list?.map((entry) => ({
      ...entry,
      at: entry.at <= mapping.length ? mapping.mapPos(entry.at, -1) : entry.at,
    }));
  return { ...meta, deleted: at(meta.deleted), reinstated: at(meta.reinstated) };
}

/**
 * The label of an event that another joins: the first's, but for an agent's step, which stays a
 * reply only while every edit joined to it changed nothing but threads.
 */
function joinedLabel(first: StepLabel | null, next: StepLabel | null): StepLabel | null {
  if (first && next && 'agent' in first && 'agent' in next) {
    return { agent: first.agent, onlyThreads: first.onlyThreads && next.onlyThreads };
  }
  return first;
}

function metaOf(config: Required<HistoryConfig>, tr: Transaction): StepMeta {
  const info = config.stepInfo(tr);
  return {
    person: info.person,
    marks: info.marks,
    touchedBy: null,
    ...(info.untracked ? { untracked: true } : {}),
    deleted: info.deleted,
    entries: info.entries,
  };
}

/**
 * Whether the text `changes` takes back (its ranges, in the text it applies to) was touched by
 * `remote`, a change made to the same text: an overlap, or an insertion inside; one at an edge of
 * inserted text is beside it, not in it.
 */
function touches(changes: ChangeSet, remote: ChangeDesc): boolean {
  const own: number[] = [];
  changes.iterChangedRanges((from, to) => own.push(from, to));
  let touched = false;
  remote.iterChangedRanges((from, to) => {
    for (let i = 0; i < own.length; i += 2) {
      const a = own[i]!;
      const b = own[i + 1]!;
      if (a === b) {
        // A deletion of its own: where it was.
        if (from <= a && a <= to) touched = true;
      } else if (from === to ? from > a && from < b : from < b && to > a) touched = true;
    }
  });
  return touched;
}

/** Whether `remote` inserts text strictly inside a range `changes` takes back. */
function insertsInside(changes: ChangeSet, remote: ChangeDesc): boolean {
  const own: number[] = [];
  changes.iterChangedRanges((from, to) => own.push(from, to));
  let inside = false;
  remote.iterChangedRanges((from, to, _fromB, toB) => {
    if (toB === _fromB) return;
    for (let i = 0; i < own.length; i += 2) {
      const a = own[i]!;
      const b = own[i + 1]!;
      if (from === to ? from > a && from < b : from < b && to > a) inside = true;
    }
  });
  return inside;
}

/**
 * The marks `tr` made by parting one of the marks `ids`: new in it, by the same person, over text
 * that was in that mark before (a mark of new text, typed tracked, is not one).
 */
function piecesOf(ids: readonly string[], tr: Transaction): string[] {
  const before = tr.startState.field(parsedField, false);
  const after = tr.state.field(parsedField, false);
  if (!before || !after) return [];
  const known = new Set(before.marks.map((mark) => mark.id));
  const own = before.marks.filter((mark) => ids.includes(mark.id));
  if (!own.length) return [];
  const back = tr.changes.invertedDesc;
  return after.marks
    .filter((mark) => !known.has(mark.id))
    .filter((mark) => {
      const entry = after.ledger.marks[mark.id];
      return (
        !!entry &&
        mark.segments.some((g) => {
          const from = back.mapPos(g.content.from, 1);
          const to = back.mapPos(g.content.to, -1);
          return (
            from < to &&
            own.some(
              (was) =>
                before.ledger.marks[was.id]?.by === entry.by &&
                was.kind === mark.kind &&
                was.segments.some((w) => w.content.from <= from && to <= w.content.to),
            )
          );
        })
      );
    })
    .map((mark) => mark.id);
}

/**
 * Whether `tr` inserted text inside the content of any of the marks `ids`, text that rejecting the
 * marks would take with their own. A tracked insertion of another person splits a mark's segments
 * around itself, and is then no part of them.
 */
function typedInsideMarks(ids: readonly string[], tr: Transaction): string[] {
  const parsed = tr.state.field(parsedField, false);
  if (!parsed) return [...ids];
  const inside = new Set<string>();
  const marks = parsed.marks.filter((mark) => ids.includes(mark.id));
  tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    // Markers alone (a tracked deletion's) are no text of theirs that rejecting would take.
    const words = tr.state.doc.sliceString(fromB, toB).replace(/<!--[\s\S]*?-->/g, '');
    if (!words) return;
    for (const mark of marks) {
      if (mark.segments.some((seg) => fromB >= seg.content.from && toB <= seg.content.to)) {
        inside.add(mark.id);
      }
    }
  });
  return [...inside];
}

/** The ledger notes of the marks that `after` has and `before` hasn't, or the other way. */
export function markNotes(before: Parsed, after: Parsed): Record<string, LedgerNote> {
  const notes: Record<string, LedgerNote> = {};
  const note = (parsed: Parsed, id: string) => {
    const entry = parsed.ledger.marks[id];
    if (!entry) return;
    notes[id] = { entry, person: parsed.ledger.people.find((p) => p.handle === entry.by) };
  };
  const was = new Set(before.marks.map((mark) => mark.id));
  const is = new Set(after.marks.map((mark) => mark.id));
  for (const id of is) if (!was.has(id)) note(after, id);
  for (const id of was) if (!is.has(id)) note(before, id);
  return notes;
}

/**
 * The changes that make the ledger of `text` hold what the notes say: the entry of each mark that
 * is in the text, and none for a mark that is not. Written by the format, so that no entry is left
 * without its mark and the file has one ledger.
 */
function ledgerSync(text: string, notes: Readonly<Record<string, LedgerNote>>): TextChange[] {
  try {
    const parsed = parse(text);
    const present = new Set(parsed.marks.map((mark) => mark.id));
    const marks = { ...parsed.ledger.marks };
    const people = [...parsed.ledger.people];
    for (const [id, note] of Object.entries(notes)) {
      if (!present.has(id)) {
        delete marks[id];
      } else if (!marks[id]) {
        marks[id] = note.entry;
        if (note.person && !people.some((p) => p.handle === note.person!.handle)) {
          people.push(note.person);
        }
      }
    }
    return setLedger(text, { ...parsed.ledger, marks, people });
  } catch {
    return [];
  }
}

/**
 * The edits of `changes` that are made to the body, in the text they apply to: what they do to the
 * ledger, which another person's edit changed, is left out (it is made again by `ledgerSync`).
 */
function bodyEdits(changes: ChangeSet, text: string): TextChange[] {
  const ledgerAt = parse(text).ledgerRange?.from ?? null;
  const edits: TextChange[] = [];
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    // Body text the step wrote at the body's end, which the others' edits have mapped to the
    // ledger's start (the second part of a substitution after their insertion, the review of
    // #2541, round 2): it is the body's, at its end, in front of the line breaks before the ledger.
    if (ledgerAt !== null && from === ledgerAt && to === ledgerAt) {
      const insert = inserted.toString();
      if (insert && !insert.includes('<!-- redlines')) {
        let end = ledgerAt;
        while (end > 0 && /[\r\n]/.test(text[end - 1]!)) end--;
        edits.push({ from: end, to: end, insert });
      }
      return;
    }
    if (ledgerAt !== null && from >= ledgerAt) return;
    edits.push({
      from,
      to: ledgerAt === null ? to : Math.min(to, ledgerAt),
      insert: inserted.toString(),
    });
  });
  return edits;
}

/** `edits` over `text`, and the ledger made again from `notes`, as one set of changes. */
function settled(
  text: string,
  edits: readonly TextChange[],
  notes: Readonly<Record<string, LedgerNote>>,
): ChangeSet {
  const body = ChangeSet.of(edits, text.length);
  const next = applyChanges(text, edits);
  return body.compose(ChangeSet.of(ledgerSync(next, notes), next.length));
}

/** The changes that take back a tracked step by rejecting its own marks, or null if they are gone. */
function rejection(event: HistEvent, state: EditorState): ChangeSet | null {
  if (!event.meta.marks.length || event.meta.tainted) return null;
  // All of its marks, or none: a step taken back in part can't be retried or redone as it was.
  const present = new Set(state.field(parsedField, false)?.marks.map((mark) => mark.id));
  if (event.meta.marks.some((id) => !present.has(id))) return null;
  try {
    const list = rejectMarks(state.doc.toString(), event.meta.marks);
    if (!list.length) return null;
    return ChangeSet.of(list, state.doc.length);
  } catch {
    return null;
  }
}

/**
 * What Undo writes for a tracked step that another person touched. Marks and ledger entries are
 * only ever written by the format (`rejectMarks`, the tracked writer, `setLedger`); the step's own
 * changes, mapped over theirs, are used for the body alone. By what is left of its marks:
 * - all there, nobody typed inside: rejected by id;
 * - there, with their typing inside: your marks, your text and their entries go from the body, and
 *   their typing stays (plain, or under their own mark);
 * - some decided by them: what is left of the step is written as the person's own edit, tracked
 *   when Track Changes is on: an accepted insertion's text deleted, an accepted deletion's text
 *   inserted. What they rejected leaves nothing to take back ('nothing': Undo goes on to the step
 *   below).
 */
function takenBack(event: HistEvent, state: EditorState): ChangeSet | 'nothing' | null {
  const { meta } = event;
  if (!meta.marks.length) return null;
  const parsed = state.field(parsedField, false);
  if (!parsed) return null;
  const alive = new Set(parsed.marks.map((mark) => mark.id));
  const present = meta.marks.filter((id) => alive.has(id));
  if (present.length === meta.marks.length && !meta.tainted) return rejection(event, state);
  // Typing inside a mark is only in the way of rejecting that mark: the others are rejected by id.
  const typedIn = (id: string) => meta.taintedIds?.includes(id) ?? meta.tainted ?? false;
  const clean = present.filter((id) => !typedIn(id));
  const typedPresent = present.length > clean.length;
  const doc = state.doc.toString();
  const rejecting = clean.length > 0;
  let first: ChangeSet;
  try {
    first = ChangeSet.of(rejecting ? rejectMarks(doc, clean) : [], doc.length);
  } catch {
    return null;
  }
  const text = first.apply(state.doc).toString();
  const edits = bodyEdits(event.changes!.map(first), text);
  // What is back in the file, rejected by them or by the rejection above, the step's changes would
  // put there a second time.
  const back = [
    ...(meta.reinstated ?? []),
    ...(rejecting ? (meta.deleted ?? []).filter((entry) => clean.includes(entry.id)) : []),
  ];
  for (const entry of back) {
    const twice = edits.find((edit) => edit.insert.includes(entry.text));
    if (twice) twice.insert = twice.insert.replace(entry.text, '');
  }
  for (let i = edits.length - 1; i >= 0; i--) {
    if (edits[i]!.from === edits[i]!.to && !edits[i]!.insert) edits.splice(i, 1);
  }
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  // An insertion that falls inside a deletion goes to its end.
  let end = 0;
  for (const edit of edits) {
    if (edit.from === edit.to && edit.from < end) {
      edit.from = end;
      edit.to = end;
    }
    end = Math.max(end, edit.to);
  }
  const notes = meta.entries ?? {};
  let rest: ChangeSet;
  if (!edits.length) {
    if (first.empty) return 'nothing';
    rest = ChangeSet.of([], text.length);
  } else if (present.length < meta.marks.length) {
    // What is left of the marks they decided is written as the person's own edit. Your marks that
    // are still there, with their typing inside, are taken away plain as a rejection is: the
    // edits that only put text back are the decided part's.
    const config = state.facet(historyConfig);
    const own = typedPresent
      ? edits.filter((edit) => edit.insert).map((edit) => ({ ...edit, to: edit.from }))
      : edits;
    const plain = typedPresent
      ? edits.filter((edit) => edit.from !== edit.to).map((edit) => ({ ...edit, insert: '' }))
      : [];
    // The plain removals are made first, and the decided part is written on what is left, so that
    // text put back doesn't join a mark of yours that is about to go.
    const taken = ChangeSet.of(plain, text.length);
    const left = applyChanges(text, plain);
    const mapped = own.map((edit) => ({
      from: taken.mapPos(edit.from, 1),
      to: taken.mapPos(edit.to, 1),
      insert: edit.insert,
    }));
    const written = mapped.length
      ? writtenAsOwn(config, state, left, mapped)
      : ChangeSet.of([], left.length);
    if (!written) return first.empty ? 'nothing' : first;
    rest = taken.compose(written);
  } else {
    // Your own marks that are still there are taken away plain, as a rejection is.
    rest = ChangeSet.of(edits, text.length);
  }
  let middle = first.compose(rest);
  let after = middle.apply(state.doc).toString();
  // Their tracked typing inside one of your marks parts it: the closer and the opener they wrote
  // around their text are theirs, so the step's changes, mapped over theirs, leave them standing
  // with nothing of yours between (#2461). They go too: what is left of your mark is no mark.
  const strays = strayMarkers(after, present.filter(typedIn));
  if (strays.length) {
    const strip = ChangeSet.of(strays, after.length);
    middle = middle.compose(strip);
    after = applyChanges(after, strays);
  }
  return middle.compose(ChangeSet.of(ledgerSync(after, notes), after.length));
}

/**
 * The changes that take back an untracked step another person's edit has touched, by its text alone:
 * what it typed goes and what it deleted comes back, and the markers it wrote, which their edits
 * have since moved or written again, are left to the marks that stand. A mark of theirs its typing
 * parted is joined again where nothing is left between the parts (#2461). Null when that can't be
 * written soundly: the step deleted markers, or the text it gives has a warning the text doesn't.
 */
function untrackedBack(
  event: HistEvent,
  state: EditorState,
  config: Required<HistoryConfig>,
): ChangeSet | null {
  return markersLeft(event, state) ?? textOnly(event, state, config);
}

/** `untrackedBack` with the step's own changes, less the markers it wrote. */
function markersLeft(event: HistEvent, state: EditorState): ChangeSet | null {
  const doc = state.doc.toString();
  let before;
  try {
    before = parse(doc);
  } catch {
    return null;
  }
  const markers = (t: string) => (t.match(/<!--[^]*?-->/g) ?? []).toSorted().join('');
  const body = bodyEdits(event.changes!, doc);
  // Edits that only move markers (an opener the step moved past its typing, put back) are made as
  // they are; else the markers it wrote, which are theirs to place now, are left out.
  const moves =
    markers(body.map((edit) => doc.slice(edit.from, edit.to)).join('')) ===
    markers(body.map((edit) => edit.insert).join(''));
  const text: TextChange[] = [];
  for (const edit of body) {
    const gone = markers(doc.slice(edit.from, edit.to));
    if (moves || gone === markers(edit.insert)) text.push(edit);
    else if (gone) return null;
    else text.push({ ...edit, insert: edit.insert.replace(/<!--[^]*?-->/g, '') });
  }
  // A line break and container prefix put back after an opener (its carrier, format §3.3) goes
  // after the opener that starts a line of text again, wherever their edits have moved it.
  const carriers: TextChange[] = [];
  for (let i = text.length - 1; i >= 0; i--) {
    const edit = text[i]!;
    if (edit.from === edit.to && /^(?:\r?\n[> \t]*)+$/.test(edit.insert)) {
      carriers.push(edit);
      text.splice(i, 1);
    } else if (edit.from === edit.to && !edit.insert) text.splice(i, 1);
  }
  let changes = ChangeSet.of(text, doc.length);
  let after = applyChanges(doc, text);
  if (carriers.length) {
    const was = new Set(before.warnings.map((w) => w.code + (w.id ?? '')));
    const put = parse(after)
      .warnings.filter((w) => w.code === 'line-start-marker' && w.range && !was.has(w.code + w.id))
      .slice(0, carriers.length)
      .map((w, i) => ({ from: w.range!.to, to: w.range!.to, insert: carriers[i]!.insert }));
    // A line break no opener claims is the step's own, deleted (a Backspace that joined two
    // paragraphs): it goes back where the step deleted it (the review of #2541, round 2: else the
    // Undo wrote nothing, and the break never came back).
    const own = carriers
      .slice(put.length)
      .map((edit) => {
        const at = changes.mapPos(edit.from, 1);
        return { from: at, to: at, insert: edit.insert };
      })
      .toSorted((a, b) => a.from - b.from);
    const placed = ChangeSet.of(put, after.length);
    const rest = own.map((edit) => {
      const at = placed.mapPos(edit.from, 1);
      return { ...edit, from: at, to: at };
    });
    changes = changes.compose(placed);
    after = applyChanges(after, put);
    if (rest.length) {
      changes = changes.compose(ChangeSet.of(rest, after.length));
      after = applyChanges(after, rest);
    }
  }
  const notes: Record<string, LedgerNote> = {};
  ({ changes, after } = joinParted(before, after, changes, notes));
  // (the ledger only where an entry changes: a ledger from another writer stays as it is)
  const sync = Object.keys(notes).length ? ledgerSync(after, notes) : [];
  changes = changes.compose(ChangeSet.of(sync, after.length));
  after = applyChanges(after, sync);
  try {
    const result = parse(after);
    const ledgers = (t: string) => t.match(/^<!-- redlines/gm)?.length ?? 0;
    if (result.warnings.length > before.warnings.length) return null;
    if (ledgers(after) > Math.max(1, ledgers(doc))) return null;
  } catch {
    return null;
  }
  return changes;
}

/**
 * `changes` (from the text `before` was read from, to `after`) with each part of a mark of one
 * entry that now follows the part before it, with nothing between, joined to it, where the two were
 * not side by side before (the review of #2541: else another person's one suggestion stays two to
 * decide). The parts' entries go in `notes`.
 */
function joinParted(
  before: ReturnType<typeof parse>,
  after: string,
  changes: ChangeSet,
  notes: Record<string, LedgerNote>,
  /** Only the marks of this person, and the marks whose ids are given, where given. */
  only?: { person: string | null; ids: ReadonlySet<string> },
): { changes: ChangeSet; after: string } {
  // A part of a mark that now follows the part before it, with nothing between, joins it.
  for (let joined = true; joined;) {
    joined = false;
    const parsed = parse(after);
    for (const mark of parsed.marks) {
      const [seg] = mark.segments;
      if (mark.segments.length !== 1 || !seg?.close || mark.kind !== 'ins') continue;
      if (only && mark.entry.by !== only.person && !only.ids.has(mark.id)) continue;
      const prev = parsed.marks.find(
        (other) =>
          other !== mark &&
          other.kind === 'ins' &&
          other.segments.length === 1 &&
          other.segments[0]!.close?.to === seg.open.from &&
          !before.marks.some((was) => was.id === mark.id && was.segments.length > 1) &&
          // The same entry, whole: one suggestion, not two of one person's (the review of #2541).
          JSON.stringify(other.entry) === JSON.stringify(mark.entry) &&
          // Parted by this step: not side by side before it, as two suggestions can stand.
          !adjacentIn(before, other.id, mark.id),
      );
      if (!prev) continue;
      const close = prev.segments[0]!.close!;
      const join = [
        { from: close.from, to: seg.open.to, insert: '' },
        { from: seg.close.from, to: seg.close.to, insert: `<!--/${prev.id}-->` },
      ];
      notes[mark.id] = { entry: mark.entry };
      changes = changes.compose(ChangeSet.of(join, after.length));
      after = applyChanges(after, join);
      joined = true;
      break;
    }
  }
  return { changes, after };
}

/**
 * `changes`, the Undo or Redo of `event` written on `state`, with the parts of an insertion it
 * leaves side by side joined (`joinParted`): the person's own, or a piece the step wrote (its letter
 * parted another person's insertion, and their letter beside it has gone since; the review of
 * #2541, round 2). Two of another person's suggestions can stand side by side: those it leaves.
 */
function joinedAfter(event: HistEvent, state: EditorState, changes: ChangeSet): ChangeSet {
  const person = event.meta.person;
  const before = state.field(parsedField, false);
  if (!before || !before.marks.some((mark) => mark.kind === 'ins')) return changes;
  const notes: Record<string, LedgerNote> = {};
  let after = changes.apply(state.doc).toString();
  let joined: ChangeSet;
  try {
    // (the pieces the step wrote: its way back deletes their openers)
    const ids = new Set<string>();
    const doc = state.doc.toString();
    event.changes?.iterChanges((from, to) => {
      for (const found of doc.slice(from, to).matchAll(/<!--ins ([a-z0-9]{4})-->/g))
        ids.add(found[1]!);
    });
    const plain = after;
    // (the person's own parts only where another person's edit came since the step: else only the
    // parts its way back takes, so that two of their suggestions side by side stay two; the review
    // of #2541, round 3)
    const whose = event.meta.touchedBy || (event.mapped && !event.mapped.empty) ? person : null;
    ({ changes: joined, after } = joinParted(before, after, changes, notes, {
      person: whose,
      ids,
    }));
    // A part its text joined to the part before it (the plain way back of a letter typed between
    // them) leaves no entry behind in the ledger: only a part the join took away, not a mark the
    // way back itself takes (its ledger is the step's).
    if (after !== plain) {
      const had = new Set(parse(plain).marks.map((mark) => mark.id));
      const now = new Set(parse(after).marks.map((mark) => mark.id));
      for (const mark of before.marks) {
        if (had.has(mark.id) && !now.has(mark.id) && mark.kind === 'ins') {
          notes[mark.id] ??= { entry: mark.entry };
        }
      }
    }
  } catch {
    return changes;
  }
  if (Object.keys(notes).length === 0) return changes;
  const sync = ledgerSync(after, notes);
  return sync.length ? joined.compose(ChangeSet.of(sync, after.length)) : joined;
}

/** `selection` with its points no further than `length`: the last resort, after mapping. */
function within(selection: EditorSelection, length: number): EditorSelection {
  if (selection.ranges.every((range) => range.to <= length)) return selection;
  return EditorSelection.create(
    selection.ranges.map((range) =>
      EditorSelection.range(Math.min(range.anchor, length), Math.min(range.head, length)),
    ),
    selection.mainIndex,
  );
}

/** Whether mark `first` ends right where mark `next` starts in `parsed`, both single parts. */
function adjacentIn(parsed: Parsed, first: string, next: string): boolean {
  const a = parsed.marks.find((mark) => mark.id === first);
  const b = parsed.marks.find((mark) => mark.id === next);
  if (!a || !b) return false;
  return a.segments.some((x) => b.segments.some((y) => x.close?.to === y.open.from));
}

/**
 * `untrackedBack` where the step's changes, mapped over theirs, can't be made soundly: its text
 * alone, taken out and put back as the person's edits are written now, around the marks that stand.
 */
function textOnly(
  event: HistEvent,
  state: EditorState,
  config: Required<HistoryConfig>,
): ChangeSet | null {
  const doc = state.doc.toString();
  const marker = /<!--[^]*?-->/g;
  const edits: TextChange[] = [];
  for (const edit of bodyEdits(event.changes!, doc)) {
    const put = edit.insert.replace(marker, '');
    const plain = /^(?:\r?\n[> \t]*)*$/.test(put) ? '' : put;
    let at = edit.from;
    const parts: TextChange[] = [];
    for (const found of doc.slice(edit.from, edit.to).matchAll(marker)) {
      const start = edit.from + found.index;
      if (start > at) parts.push({ from: at, to: start, insert: '' });
      at = start + found[0].length;
    }
    if (edit.to > at) parts.push({ from: at, to: edit.to, insert: '' });
    if (plain) {
      if (parts[0]) parts[0] = { ...parts[0], insert: plain };
      else parts.push({ from: edit.from, to: edit.from, insert: plain });
    }
    pushAll(edits, parts);
  }
  if (!edits.length) return null;
  const written = writtenAsOwn(config, state, doc, edits);
  if (!written) return null;
  try {
    const after = written.apply(state.doc).toString();
    const ledgers = (t: string) => t.match(/^<!-- redlines/gm)?.length ?? 0;
    if (parse(after).warnings.length > parse(doc).warnings.length) return null;
    if (ledgers(after) > Math.max(1, ledgers(doc))) return null;
  } catch {
    return null;
  }
  return written;
}

/** Whether the step, taken back as recorded, would leave the file with a warning it hasn't. */
function breaksFile(event: HistEvent, state: EditorState): boolean {
  // Only a step that edits made since it was recorded have moved: alone, its way back is exact.
  if (!event.changes || !event.mapped || event.mapped.empty) return false;
  const before = state.field(parsedField, false);
  if (!before) return false;
  try {
    const after = parse(plainWay(event, state).apply(state.doc).toString());
    return after.warnings.length > before.warnings.length;
  } catch {
    return false;
  }
}

/**
 * The changes Undo writes for a step taken back as it was recorded. A step whose ledger changes
 * another person's edit has made stale is made again, on the body, with its ledger from its notes.
 * So is one that, as recorded, would leave a second ledger there: its ledger changes were made for a
 * ledger that is not the one that stands now (another window's write that hasn't reached the
 * history yet). Only that: the text it gives back is otherwise exactly what it recorded.
 */
/** Whether `changes` leave the text with more warnings than it has. */
function addsWarning(state: EditorState, changes: ChangeSet): boolean {
  try {
    const was =
      state.field(parsedField, false)?.warnings.length ??
      parse(state.doc.toString()).warnings.length;
    return parse(changes.apply(state.doc).toString()).warnings.length > was;
  } catch {
    return false;
  }
}

function plainWay(event: HistEvent, state: EditorState): ChangeSet {
  const changes = event.changes!;
  const ledgers = (text: string) => text.match(/^<!-- redlines/gm)?.length ?? 0;
  const breaks = (): boolean => {
    const was = state.doc.toString();
    return ledgers(changes.apply(state.doc).toString()) > Math.max(1, ledgers(was));
  };
  return event.meta.entries && (event.meta.ledgerStale || breaks())
    ? settled(state.doc.toString(), bodyEdits(changes, state.doc.toString()), event.meta.entries)
    : changes;
}

/** `branch` without the steps at its top that leave nothing to take back in `state`. */
function withoutDead(branch: Branch, state: EditorState): Branch {
  let left = branch;
  while (left.length > 0) {
    const top = left[left.length - 1]!;
    if (!top.changes || top.effects.length > 0) break;
    const touched = !!top.meta.person && !!top.meta.touchedBy;
    // Untouched, a step whose changes give the text back as it is (what they deleted put back).
    const dead = touched
      ? takenBack(top, state) === 'nothing'
      : plainWay(top, state).apply(state.doc).eq(state.doc);
    if (!dead) break;
    left = left.length === 1 ? none : left.slice(0, left.length - 1);
    if (top.mapped) left = addMappingToBranch(left, top.mapped);
    // The steps below stand where the step's recorded way back would leave the text; nothing is
    // written for it, so they are mapped back over that to the text as it stands (round 2 of #2490).
    const nothing = ChangeSet.empty(state.doc.length);
    left = addMappingToBranch(left, difference(state.doc, top.changes, nothing));
  }
  return left;
}

/**
 * The changes from the text `recorded` makes of `doc` to the text `written` makes of it, as small
 * as their pieces allow: where both write the same bytes, nothing (a mapping over a deletion and
 * the same text put back would take the steps below away with it).
 */
function difference(doc: Text, recorded: ChangeSet, written: ChangeSet): ChangeDesc {
  const ranges: [number, number][] = [];
  const add = (from: number, to: number) => ranges.push([from, to]);
  recorded.iterChangedRanges(add);
  written.iterChangedRanges(add);
  ranges.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const [from, to] of ranges) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  const was = recorded.apply(doc).toString();
  const now = written.apply(doc).toString();
  const edits: TextChange[] = [];
  for (const [from, to] of merged) {
    const a0 = recorded.mapPos(from, -1);
    const a1 = recorded.mapPos(to, 1);
    const b0 = written.mapPos(from, -1);
    const b1 = written.mapPos(to, 1);
    const a = was.slice(a0, a1);
    const b = now.slice(b0, b1);
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (
      tail < a.length - head &&
      tail < b.length - head &&
      a[a.length - 1 - tail] === b[b.length - 1 - tail]
    )
      tail++;
    if (head + tail === a.length && head + tail === b.length) continue;
    edits.push({ from: a0 + head, to: a1 - tail, insert: b.slice(head, b.length - tail) });
  }
  return ChangeSet.of(edits, was.length).desc;
}

/** The openers, closers and splits of `ids` in the body of `text`, as deletions. */
function strayMarkers(text: string, ids: readonly string[]): TextChange[] {
  if (!ids.length) return [];
  const end = parse(text).ledgerRange?.from ?? text.length;
  const strays: TextChange[] = [];
  const marker = /<!--(?:(?:ins|split) ([a-z0-9]{4})|\/([a-z0-9]{4}))-->/g;
  for (const match of text.slice(0, end).matchAll(marker)) {
    const id = match[1] ?? match[2];
    if (id && ids.includes(id))
      strays.push({ from: match.index, to: match.index + match[0].length, insert: '' });
  }
  return strays;
}

/**
 * `edits` written the way the person's own edits are: tracked when Track Changes is on. When the
 * format has no fine tracked form for them, one edit that holds them all is tried (the same
 * widening as any edit); null when it has none for that either.
 */
function writtenAsOwn(
  config: Required<HistoryConfig>,
  state: EditorState,
  text: string,
  edits: readonly TextChange[],
): ChangeSet | null {
  const write = (list: readonly TextChange[]) => {
    try {
      return config.takeBack(state, text, parse(text), list);
    } catch {
      return null;
    }
  };
  const fine = write(edits);
  if (fine || edits.length < 2) return fine;
  const from = edits[0]!.from;
  const to = maxOf(edits.map((edit) => edit.to));
  let insert = '';
  let at = from;
  for (const edit of edits) {
    insert += text.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return write([{ from, to, insert: insert + text.slice(at, to) }]);
}

/**
 * The events with `ledgerStale` set when `tr`, another person's edit, changed the ledger: what an
 * event did to the ledger can't be mapped over that.
 */
function staled(branch: Branch, tr: Transaction): Branch {
  const before = tr.startState.field(parsedField, false);
  const after = tr.state.field(parsedField, false);
  if (!before || !after) return branch;
  // The ledger as the parse reads it: what the edit did to it, wherever it wrote it.
  const touched = JSON.stringify(before.ledger) !== JSON.stringify(after.ledger);
  if (!touched) return branch;
  return branch.map((event) =>
    event.changes && event.meta.entries
      ? event.withMeta({ ...event.meta, ledgerStale: true })
      : event,
  );
}

/**
 * The event with the deletions that another person rejected in `tr` noted: their text is back in
 * the file, and nothing of them is left to take back. One they accepted is gone with its text, and
 * the step's changes, mapped over theirs, put it back.
 */
function decidedBy(event: HistEvent, tr: Transaction): HistEvent {
  const before = tr.startState.field(parsedField, false);
  const after = tr.state.field(parsedField, false);
  if (!before || !after) return event;
  const alive = new Set(after.marks.map((mark) => mark.id));
  const deleted: DeletedText[] = [];
  const reinstated = [...(event.meta.reinstated ?? [])];
  for (const entry of event.meta.deleted ?? []) {
    const mark = before.marks.find((candidate) => candidate.id === entry.id);
    if (alive.has(entry.id) || !mark) {
      deleted.push(entry);
      continue;
    }
    const open = mark.segments[0]!.open;
    let rejected = false;
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (
        fromA <= open.from &&
        open.to <= toA &&
        tr.state.doc.sliceString(fromB, toB).includes(entry.text)
      )
        rejected = true;
    });
    if (rejected) reinstated.push(entry);
  }
  return event.withMeta({ ...event.meta, deleted, reinstated });
}

/** The deleted text of a step joined to an earlier one: the earlier step's, moved over it. */
function joinedDeleted(
  last: StepMeta,
  event: HistEvent,
): Pick<StepMeta, 'deleted' | 'reinstated' | 'tainted' | 'taintedIds' | 'entries' | 'ledgerStale'> {
  const forward = event.changes!.invertedDesc;
  const moved = (list: readonly DeletedText[] | undefined) =>
    list?.map((entry) => ({ ...entry, at: forward.mapPos(entry.at, -1) }));
  return {
    deleted: [...(moved(last.deleted) ?? []), ...(event.meta.deleted ?? [])],
    reinstated: moved(last.reinstated),
    tainted: last.tainted,
    taintedIds: last.taintedIds,
    entries: { ...last.entries, ...event.meta.entries },
    ledgerStale: last.ledgerStale || event.meta.ledgerStale,
  };
}

const joinableUserEvent = /^(input\.type|delete)($|\.)/;

/** Whether a mark the step wrote still stands in the text. */
function marksStand(event: HistEvent, state: EditorState): boolean {
  const parsed = state.field(parsedField, false);
  if (!parsed) return false;
  const ids = new Set(parsed.marks.map((mark) => mark.id));
  return event.meta.marks.some((id) => ids.has(id));
}

/** Whether a step, given as its way back (`changes`), only took text away: its way back only
 * writes. */
function tookOnly(changes: ChangeSet | undefined): boolean {
  let only = !!changes && !changes.empty;
  changes?.iterChanges((fromA, toA) => {
    if (toA > fromA) only = false;
  });
  return only;
}

class HistoryState {
  static empty: HistoryState;
  readonly done: Branch;
  readonly undone: Branch;
  readonly prevTime: number;
  readonly prevUserEvent: string | undefined;
  // Redlines: whether the last event was isolated from what comes next (`isolateHistory`), which
  // an agent's event, joined whatever the time, can't tell from `prevTime`.
  readonly isolated: boolean;
  // Redlines: how many steps done have been trimmed off the bottom of `done` (`minDepth`), so that
  // `doneDepth` counts from the history's start.
  readonly trimmed: number;

  constructor(
    done: Branch,
    undone: Branch,
    prevTime = 0,
    prevUserEvent: string | undefined = undefined,
    isolated = false,
    trimmed = 0,
  ) {
    this.done = done;
    this.undone = undone;
    this.prevTime = prevTime;
    this.prevUserEvent = prevUserEvent;
    this.isolated = isolated;
    this.trimmed = trimmed;
  }

  isolate(): HistoryState {
    if (this.prevTime) {
      return new HistoryState(this.done, this.undone, 0, undefined, true, this.trimmed);
    }
    return this.isolated
      ? this
      : new HistoryState(
          this.done,
          this.undone,
          this.prevTime,
          this.prevUserEvent,
          true,
          this.trimmed,
        );
  }

  addChanges(
    event: HistEvent,
    time: number,
    userEvent: string | undefined,
    config: Required<HistoryConfig>,
    tr: Transaction,
  ): HistoryState {
    let done = this.done;
    let trimmed = this.trimmed;
    const lastEvent = done[done.length - 1];
    // Redlines: an agent's event joins the last only when that is its group's and nothing isolated
    // them (`isolateHistory`), whatever the time, the adjacency and the selections since; the
    // person's joins only the person's, by CodeMirror's rules, a composition's included. Steps
    // never cross owners.
    const lastChanges = lastEvent?.changes;
    if (
      lastEvent &&
      lastChanges &&
      event.changes &&
      (tr.annotation(joinsNewestStep) ||
        (event.owner
          ? !this.isolated && lastEvent.owner?.group === event.owner.group
          : !lastEvent.owner &&
            (!lastEvent.meta.person ||
              !event.meta.person ||
              lastEvent.meta.person === event.meta.person) &&
            !lastEvent.meta.touchedBy &&
            !lastChanges.empty &&
            (!userEvent || joinableUserEvent.test(userEvent)) &&
            ((!lastEvent.selectionsAfter.length &&
              time - this.prevTime < config.newGroupDelay &&
              config.joinToEvent(tr, isAdjacent(lastChanges, event.changes))) ||
              // For compose (but not compose.start) events, always join with previous event
              userEvent === 'input.type.compose')))
    ) {
      trimmed += trimmedBy(done.length - 1, config.minDepth);
      done = updateBranch(
        done,
        done.length - 1,
        config.minDepth,
        new HistEvent(
          event.changes.compose(lastChanges),
          conc(StateEffect.mapEffects(event.effects, lastChanges), lastEvent.effects),
          lastEvent.mapped,
          lastEvent.startSelection,
          none,
          lastEvent.owner,
          joinedLabel(lastEvent.label, event.label),
          {
            person: lastEvent.meta.person ?? event.meta.person,
            marks: [...lastEvent.meta.marks, ...event.meta.marks],
            touchedBy: lastEvent.meta.touchedBy,
            ...(lastEvent.meta.untracked && event.meta.untracked ? { untracked: true } : {}),
            ...joinedDeleted(lastEvent.meta, event),
          },
        ),
      );
    } else {
      trimmed += trimmedBy(done.length, config.minDepth);
      done = updateBranch(done, done.length, config.minDepth, event);
    }
    return new HistoryState(done, none, time, userEvent, false, trimmed);
  }

  addSelection(
    selection: EditorSelection,
    time: number,
    userEvent: string | undefined,
    newGroupDelay: number,
  ): HistoryState {
    const last = this.done.length ? this.done[this.done.length - 1]!.selectionsAfter : none;
    if (
      last.length > 0 &&
      time - this.prevTime < newGroupDelay &&
      userEvent === this.prevUserEvent &&
      userEvent &&
      /^select($|\.)/.test(userEvent) &&
      eqSelectionShape(last[last.length - 1]!, selection)
    ) {
      return this;
    }
    return new HistoryState(
      addSelection(this.done, selection),
      this.undone,
      time,
      userEvent,
      this.isolated,
      this.trimmed,
    );
  }

  /** With only the steps done before `depth` (a `doneDepth`) left, isolated. */
  dropSteps(depth: number): HistoryState {
    const keep = Math.max(0, Math.min(depth - this.trimmed, this.done.length));
    return new HistoryState(
      this.done.slice(0, keep),
      this.undone,
      0,
      undefined,
      true,
      this.trimmed,
    );
  }

  /**
   * The newest step with `joined` taken out of it, the changes the history added to it (a Return
   * that it joined to the step): the text is as it was before them, and the step undoes what it
   * did before them, exactly. `joined` and the step's changes, which undo both, compose into that.
   */
  unjoin(joined: ChangeSet): HistoryState {
    const last = this.done[this.done.length - 1];
    if (!last?.changes) return this;
    const back = joined.invertedDesc;
    const done = this.done.slice(0, -1);
    // The step's effects stay as they are: their positions are in the text it gives back, which
    // `joined` never touched. The selections after it are in the text it made, which `joined`
    // changed.
    done.push(
      new HistEvent(
        joined.compose(last.changes),
        last.effects,
        last.mapped,
        last.startSelection,
        last.selectionsAfter.map((selection) => selection.map(back)),
        last.owner,
        last.label,
        last.meta,
      ),
    );
    return new HistoryState(
      done,
      this.undone,
      this.prevTime,
      this.prevUserEvent,
      this.isolated,
      this.trimmed,
    );
  }

  /** Another person's change: the steps it touched, and then it is mapped away like any other. */
  addRemote(
    mapping: ChangeDesc,
    remote: { person: string; name: string },
    tr?: Transaction,
  ): HistoryState {
    const done = this.done.slice();
    const undone = tr ? staled(this.undone, tr) : this.undone;
    let m = mapping;
    for (let i = done.length - 1; i >= 0; i--) {
      const event = done[i]!;
      if (!event.changes) continue;
      // Their untracked typing inside one of the step's marks parts it: the part after their text
      // is a new mark, with a copy of the entry (format §2.4). It is the step's too, and goes
      // with it on Undo (#2461).
      const born = tr && event.meta.marks.length ? piecesOf(event.meta.marks, tr) : [];
      if (born.length) {
        done[i] = event.withMeta({ ...event.meta, marks: [...event.meta.marks, ...born] });
      }
      const { person, touchedBy, tainted, taintedIds } = event.meta;
      if (person && (person !== remote.person || born.length) && touches(event.changes, m)) {
        const typed = tr && event.meta.marks.length ? typedInsideMarks(event.meta.marks, tr) : [];
        const ids = [...new Set([...(taintedIds ?? []), ...typed])];
        done[i] = done[i]!.withTouched(
          touchedBy ?? remote.name,
          (tainted ?? false) ||
            ids.length > 0 ||
            (!(tr && event.meta.marks.length) && insertsInside(event.changes, m)),
          ids,
        );
      }
      if (tr && done[i]!.meta.deleted?.length) done[i] = decidedBy(done[i]!, tr);
      // The change in the text from before this step.
      m = m.mapDesc(event.changes);
      // The steps below keep the coordinates they had before the remote changes held in `mapped`.
      if (event.mapped) m = m.mapDesc(event.mapped.invertedDesc);
    }
    return new HistoryState(
      tr ? staled(done, tr) : done,
      undone,
      this.prevTime,
      this.prevUserEvent,
      this.isolated,
      this.trimmed,
    ).addMapping(mapping);
  }

  addMapping(mapping: ChangeDesc): HistoryState {
    return new HistoryState(
      addMappingToBranch(this.done, mapping),
      addMappingToBranch(this.undone, mapping),
      this.prevTime,
      this.prevUserEvent,
      this.isolated,
      this.trimmed,
    );
  }

  pop(side: BranchName, state: EditorState, onlySelection: boolean): Transaction | null {
    const branch = side === DONE ? this.done : this.undone;
    if (branch.length === 0) return null;
    const event = branch[branch.length - 1]!;
    // Redlines: an Undo of the step the text is still at (nothing since, from here or elsewhere)
    // keeps the selection the step left for its Redo, which the start, mapped over the step, can't
    // give where the step wrote more than one place (#2572: the caret after ⌘↩ in the paragraph it
    // opened, not past the ledger it wrote).
    // (not for a step that only took text away: Undo of a Backspace that closed an open paragraph
    // keeps the caret mapped into it, for its Redo, and for the Undo after that, to open it again)
    const left =
      side === DONE && (!event.mapped || event.mapped.empty) && !tookOnly(event.changes)
        ? state.selection
        : null;
    const selection =
      event.selectionsAfter[0] ||
      left ||
      (event.startSelection
        ? event.startSelection.map(event.changes!.invertedDesc, 1)
        : state.selection);
    if (onlySelection && event.selectionsAfter.length) {
      return state.update({
        selection: event.selectionsAfter[event.selectionsAfter.length - 1],
        annotations: fromHistory.of({
          side,
          rest: popSelection(branch),
          selection,
          owner: null,
          label: null,
          meta: NO_META,
        }),
        userEvent: side === DONE ? 'select.undo' : 'select.redo',
        scrollIntoView: true,
      });
    } else if (!event.changes) {
      return null;
    } else {
      let rest: Branch = branch.length === 1 ? none : branch.slice(0, branch.length - 1);
      if (event.mapped) rest = addMappingToBranch(rest, event.mapped);
      // Per-person undo: a step that others have touched is taken back as what is left of it.
      // Its marks are rejected by id when they are all there, or what they left is written as the
      // person's own edit; else the step's changes, mapped over theirs, take your text and keep
      // theirs. The caret goes to what it gave back.
      // A step of the person's whose way back, mapped over edits made elsewhere (their other window,
      // which isn't another person), would break the file is taken back as a touched one is (#2461).
      const broken =
        side === DONE && !!event.meta.person && !event.meta.touchedBy && breaksFile(event, state);
      const touched = (side === DONE && !!event.meta.person && !!event.meta.touchedBy) || broken;
      const taken = touched ? takenBack(event, state) : null;
      // What is left of a step another person's replacement took in, written back, may leave the
      // file with a warning it hasn't (a split again, inside their replacement's new text): then
      // nothing of it is left to take back (the review's keys, round 3), where none of its marks
      // stands (else it is written as it is: the review of #2541, round 3).
      const personal =
        taken && taken !== 'nothing' && addsWarning(state, taken) && !marksStand(event, state)
          ? 'nothing'
          : taken;
      // Taken back by its text alone, the step writes nothing: what it left now serves the marks
      // that stand (its line break, an opener's carrier). Nothing of it is left (the review of
      // #2541: else its Redo writes the break a second time).
      const back =
        touched && personal === null && !event.meta.marks.length && event.meta.untracked
          ? untrackedBack(event, state, state.facet(historyConfig))
          : null;
      const writesNothing = !!back && back.apply(state.doc).eq(state.doc);
      if (personal === 'nothing' || writesNothing) {
        // Nothing of the step is left: Undo goes on to the step below, with no message. The steps
        // below stand where the step's recorded way back would leave the text; nothing is written
        // for it, so they are mapped back over that to the text as it stands, as in `withoutDead`
        // (round 3 of #2490).
        rest = addMappingToBranch(
          rest,
          difference(state.doc, event.changes, ChangeSet.empty(state.doc.length)),
        );
        const below = new HistoryState(
          rest,
          this.undone,
          this.prevTime,
          this.prevUserEvent,
          this.isolated,
          this.trimmed,
        ).pop(side, state, onlySelection);
        // A press is never a silent no-op: where nothing below changes the text either, it says
        // why (the review of #2541, round 3).
        const why = refusedEditEffect.of(side === DONE ? UNDO_NOTHING_LEFT : REDO_NOTHING_LEFT);
        // (only for a step another person touched: a step of the person's own that their other
        // window moved, or an open block's, changes what the file holds, not the text)
        if (below?.docChanged || (below && !event.meta.touchedBy)) return below;
        if (!event.meta.touchedBy) {
          return state.update({
            annotations: fromHistory.of({
              side,
              rest,
              selection,
              owner: null,
              label: null,
              meta: NO_META,
            }),
            filter: false,
            userEvent: 'undo',
          });
        }
        return state.update({
          annotations: below?.annotation(fromHistory)
            ? fromHistory.of(below.annotation(fromHistory)!)
            : fromHistory.of({
                side,
                rest,
                selection,
                owner: null,
                label: null,
                meta: NO_META,
              }),
          ...(below ? { selection: below.selection } : {}),
          effects: [...(below?.effects ?? []), why],
          filter: false,
          userEvent: 'undo',
        });
      }
      const cleared = touched
        ? { ...event.meta, touchedBy: null, tainted: false, taintedIds: [] }
        : event.meta;
      // The marks this write adds or takes away, with their entries, for the way back.
      const noted = (made: ChangeSet): StepMeta => {
        const before = state.field(parsedField, false);
        if (!before || !(event.meta.entries || event.meta.marks.length)) return cleared;
        const after = parse(made.apply(state.doc).toString());
        return {
          ...cleared,
          entries: { ...cleared.entries, ...markNotes(before, after) },
          ledgerStale: false,
        };
      };
      // As recorded, or made again with its ledger from its notes (`plainWay`).
      const changes = personal
        ? event.changes
        : side === DONE
          ? joinedAfter(event, state, back ?? plainWay(event, state))
          : (back ?? plainWay(event, state));
      const meta = personal ? noted(personal) : noted(changes);
      // A step made again (its ledger from its notes) writes other bytes than it recorded: the
      // steps below are mapped over that difference, as below for a personal one (#2461).
      // The selection it had is mapped over the same difference: it is in the recorded text.
      let startSelection = event.startSelection;
      if (!personal && changes !== event.changes) {
        const moved = difference(state.doc, event.changes, changes);
        rest = addMappingToBranch(rest, moved);
        if (startSelection) startSelection = within(startSelection.map(moved), changes.newLength);
      }
      if (personal) {
        // The steps below are where the step's own way back would leave the text (`rest` is mapped
        // over the others' changes for that); what is written instead differs from it, by
        // keeping their text and taking the step's marks away whole. They are mapped over that
        // difference too: else a step below, taken back next, takes back bytes of the others'
        // text, or a change set of the wrong length (#2461).
        rest = addMappingToBranch(rest, difference(state.doc, event.changes, personal));
        // A step below that this take-back left nothing of (the Return whose split went with the
        // letter's mark) goes with it: else the next press would take back nothing and say
        // nothing (the review of #2490).
        rest = withoutDead(rest, state.update({ changes: personal, filter: false }).state);
        let from = -1;
        let to = 0;
        // Where it changed the body: the ledger's changes are no place for the caret.
        const ledgerAt = state.field(parsedField, false)?.ledgerRange?.from ?? null;
        personal.iterChangedRanges((fromA, _ta, fromB, toB) => {
          if (ledgerAt !== null && fromA >= ledgerAt) return;
          if (from < 0) from = fromB;
          // The caret goes where text was taken out; what was put back is selected.
          if (toB > fromB) to = toB;
        });
        return state.update({
          changes: personal,
          selection: EditorSelection.single(Math.max(0, from), Math.max(0, from, to)),
          annotations: [
            fromHistory.of({
              side,
              rest,
              selection,
              owner: null,
              label: event.label,
              meta,
            }),
            recordedAs(plainIntent(state, personal)),
          ],
          filter: false,
          userEvent: 'undo',
          scrollIntoView: true,
        });
      }
      const spec = {
        changes,
        selection: startSelection,
        effects: event.effects,
        annotations: [
          fromHistory.of({
            side,
            rest,
            selection,
            owner: event.owner,
            label: event.label,
            meta,
          }),
          // Undo and Redo write the text as it was or is to be: plain edits, to a session.
          recordedAs(plainIntent(state, changes)),
        ],
        filter: false,
        userEvent: side === DONE ? 'undo' : 'redo',
        scrollIntoView: true,
      };
      const tr = state.update(spec);
      // Redlines: an agent's step puts the caret where it changed, which the made step tells.
      const config = state.facet(historyConfig);
      if (event.owner) return state.update({ ...spec, selection: config.agentCaret(tr) });
      // Undo puts the selection back where the person had it, a place they were in; a redo has the
      // selection from before the change, which the change can have put inside hidden text.
      const shown = side === UNDONE ? config.visibleCaret(tr) : tr.state.selection;
      return shown.eq(tr.state.selection) ? tr : state.update({ ...spec, selection: shown });
    }
  }
}

HistoryState.empty = new HistoryState(none, none);

/**
 * Key bindings for the history: Mod-z undo, Mod-y (Mod-Shift-z on macOS) and Ctrl-Shift-z on
 * Linux redo, Mod-u undoSelection, Alt-u (Mod-Shift-u on macOS) redoSelection.
 */
export const historyKeymap: readonly KeyBinding[] = [
  { key: 'Mod-z', run: undo, preventDefault: true },
  { key: 'Mod-y', mac: 'Mod-Shift-z', run: redo, preventDefault: true },
  { linux: 'Ctrl-Shift-z', run: redo, preventDefault: true },
  { key: 'Mod-u', run: undoSelection, preventDefault: true },
  { key: 'Alt-u', mac: 'Mod-Shift-u', run: redoSelection, preventDefault: true },
];
