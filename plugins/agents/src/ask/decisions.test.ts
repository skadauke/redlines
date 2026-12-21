// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, redo, undo } from '@redlines/editor';
import { applyChanges, suggestReplaceAsOne } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addedChanges, type AskChange } from './changes.ts';
import { type ChangeTracker, trackChanges } from './decisions.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const AGENT = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };
const PLAN =
  '# Plan\n\nThe rollout begins after the security review.\n\nThe tests run in CI on every pull request.\n';

const made: { editor: Editor; tracker: ChangeTracker }[] = [];
afterEach(() => {
  for (const { editor, tracker } of made.splice(0)) {
    tracker.destroy();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** An editor on `PLAN` with a tracker, and the agent's changes `swaps` as the text holds them. */
function open(swaps: [string, string][]) {
  let text = PLAN;
  for (const [old, now] of swaps) {
    const { changes } = suggestReplaceAsOne(text, old, now, {
      author: AGENT,
      time: '2026-11-30T05:00Z',
    });
    text = applyChanges(text, changes);
  }
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: PLAN, author: ada });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const tracker = trackChanges(editor);
  made.push({ editor, tracker });
  // The agent's edit arrives as a step, as the host writes it.
  editor.applyAgentEdit(text, { group: 'ask-1', agent: 'Claude' });
  const changes: AskChange[] = addedChanges(PLAN, text, AGENT.handle);
  return { editor, tracker, changes };
}

describe('what became of a change the agent suggested (#1593)', () => {
  it('is pending while its marks are in the text, in the color the document gives the agent', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    expect(changes).toHaveLength(1);
    const found = tracker.stateOf(changes[0]!);
    expect(found.state).toBe('pending');
    expect(found.color).toBeGreaterThan(0);
    expect(editor.getDoc()).toContain('claude-ada');
  });

  it('is accepted or rejected once someone decides it, and pending again when Undo takes that back', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
      ['The tests run', 'The checks run'],
    ]);
    const [first, second] = changes as [AskChange, AskChange];
    editor.accept(first.ids);
    editor.reject(second.ids);
    expect(tracker.stateOf(first).state).toBe('accepted');
    expect(tracker.stateOf(second).state).toBe('rejected');
    undo(editor.view);
    expect(tracker.stateOf(second).state).toBe('pending');
    expect(tracker.stateOf(first).state).toBe('accepted');
    undo(editor.view);
    expect(tracker.stateOf(first).state).toBe('pending');
  });

  it('reads Accepted again when Redo makes an accept that Undo took back', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    const [change] = changes as [AskChange];
    editor.accept(change.ids);
    undo(editor.view);
    expect(tracker.stateOf(change).state).toBe('pending');
    redo(editor.view);
    expect(tracker.stateOf(change).state).toBe('accepted');
  });

  it('reads Rejected again when Redo makes a reject that Undo took back', () => {
    const { editor, tracker, changes } = open([['The tests run', 'The checks run']]);
    const [change] = changes as [AskChange];
    editor.reject(change.ids);
    undo(editor.view);
    expect(tracker.stateOf(change).state).toBe('pending');
    redo(editor.view);
    expect(tracker.stateOf(change).state).toBe('rejected');
  });

  it('is gone, not accepted, when Undo takes back the decision and then the agent’s step', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    const [change] = changes as [AskChange];
    editor.accept(change.ids);
    undo(editor.view);
    undo(editor.view);
    expect(tracker.stateOf(change).state).toBe('gone');
  });

  it('keeps the color it had while it was pending, once it is decided', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    const color = tracker.stateOf(changes[0]!).color;
    editor.accept(changes[0]!.ids);
    expect(tracker.stateOf(changes[0]!)).toEqual({ state: 'accepted', color });
  });

  it('is gone where its marks left the text and no one was seen to decide it', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    // Undo takes the agent's whole step back: the change was never decided.
    undo(editor.view);
    expect(tracker.stateOf(changes[0]!).state).toBe('gone');
    // A change that this page never saw is gone too.
    expect(tracker.stateOf({ ids: ['zzzz'], kind: 'insert', old: '', new: 'x' }).state).toBe(
      'gone',
    );
  });

  it('is told of each edit, so that the chat draws the decision, and not after it is destroyed', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    const heard = vi.fn();
    const stop = tracker.subscribe(heard);
    editor.accept(changes[0]!.ids);
    expect(heard).toHaveBeenCalledTimes(1);
    undo(editor.view);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    editor.view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('shows a change in the text: the caret goes to it, and nothing where it is gone', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(tracker.show(changes[0]!)).toBe(true);
    const [mark] = editor.getParsed().marks;
    expect(editor.view.state.selection.main.head).toBe(mark!.segments[0]!.open.from);
    undo(editor.view);
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(tracker.show(changes[0]!)).toBe(false);
    expect(editor.view.state.selection.main.head).toBe(0);
  });

  it('puts the keyboard in the document once it shows a change, as a cited passage does', async () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
    ]);
    const focus = vi.spyOn(editor.view, 'focus').mockImplementation(() => {});
    tracker.show(changes[0]!);
    expect(focus).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(focus).toHaveBeenCalledTimes(1);
    // Nothing shown, nothing taken.
    undo(editor.view);
    tracker.show(changes[0]!);
    await Promise.resolve();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('learns a decision made by Accept All as it learns any other', () => {
    const { editor, tracker, changes } = open([
      ['after the security review', 'once security signs off'],
      ['The tests run', 'The checks run'],
    ]);
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(editor.acceptAllAndStopTracking()).toBe(true);
    expect(changes.map((change) => tracker.stateOf(change).state)).toEqual([
      'accepted',
      'accepted',
    ]);
  });
});
