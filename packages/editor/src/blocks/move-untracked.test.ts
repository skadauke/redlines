// @vitest-environment happy-dom
// A move that reaches more blocks than a widened edit holds is never refused: the person is asked,
// and the move is made without tracking on Make Edit (design: widen, alert or disable, §3.1).
import { forceParsing } from '@codemirror/language';
import { newestView } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
// No fine or widened write is made for a move this far (a document that only a mock can reach).
const why = vi.hoisted(() => ({ reason: 'too-large' }));
vi.mock('@redlines/format', async (importOriginal) => {
  const format = await importOriginal<typeof import('@redlines/format')>();
  return {
    ...format,
    trackedBlockMove: () => {
      throw why.reason === 'too-large'
        ? new format.Untrackable('too-large', 'This change would replace 12 blocks.', 12)
        : new format.Untrackable('no-unit', 'This move would join two lists.');
    },
  };
});

import { EditorView } from '@codemirror/view';
import {
  createEditor,
  type Editor,
  type Intent,
  intentOf,
  moveRunTo,
  runOfSelection,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const reset = () => {
  why.reason = 'too-large';
};
afterEach(reset);

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
const DOC = Array.from({ length: 12 }, (_, i) => `P${i}.`).join('\n\n') + '\n';

const intents: Intent[] = [];

function load(answers: UntrackedAnswer[], asking = true, skip: () => boolean = () => false) {
  intents.length = 0;
  const asked: UntrackedReason[] = [];
  const titles: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: DOC,
    author: { handle: 'ada', name: 'Ada' },
    tracking: true,
    ...(asking
      ? {
          askUntracked: {
            ask: (reason: UntrackedReason, words: UntrackedWords) => {
              asked.push(reason);
              titles.push(words.title);
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip,
          },
        }
      : {}),
    extensions: [
      EditorView.updateListener.of((update) => {
        for (const tr of update.transactions) {
          const intent = intentOf(tr);
          if (intent) intents.push(intent);
        }
      }),
    ],
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  editor.view.dispatch({ selection: { anchor: 1 } });
  return { editor, asked, titles };
}

/** Moves the blocks at the caret to the last gap, as a drag to the end does. */
function dragToEnd(editor: Editor): boolean {
  const run = runOfSelection(editor.view.state)!;
  return moveRunTo(editor.view, run, run.gaps.at(-1)!);
}

const view = (editor: Editor) => newestView(editor.getDoc()).text;

describe('a move that reaches too many blocks to be tracked', () => {
  it('asks first, and moves the blocks untracked on Make Edit', async () => {
    const { editor, asked, titles } = load(['make']);
    expect(dragToEnd(editor)).toBe(true);
    // Held while the sheet is up.
    expect(editor.getDoc()).toBe(DOC);
    await tick();
    // The one question of an edit that can't be tracked, which says why (#1601).
    expect(asked).toEqual(['untrackable']);
    expect(titles).toEqual([
      'This move is too large to be tracked. Make the edit without tracking?',
    ]);
    expect(view(editor).endsWith('P0.\n')).toBe(true);
    expect(editor.getParsed().marks).toEqual([]);
    // The move made without tracking is recorded as the plain edits it was.
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ kind: 'typing', tracking: false });
  });

  it('writes nothing on Cancel', async () => {
    const { editor, asked } = load(['cancel']);
    dragToEnd(editor);
    await tick();
    expect(asked).toEqual(['untrackable']);
    expect(editor.getDoc()).toBe(DOC);
  });
});

describe('a move that would join two lists', () => {
  it('says so in its question', async () => {
    why.reason = 'no-unit';
    const { editor, titles } = load(['cancel']);
    dragToEnd(editor);
    await tick();
    expect(titles).toEqual([
      "This move would join two lists, so it can't be tracked. Make the edit without tracking?",
    ]);
    expect(editor.getDoc()).toBe(DOC);
  });
});

describe('a move asked about already', () => {
  it("is made unasked after Don't ask again", async () => {
    let skipping = false;
    const { editor, asked } = load(['cancel'], true, () => skipping);
    dragToEnd(editor);
    await tick();
    expect(asked).toEqual(['untrackable']);
    expect(editor.getDoc()).toBe(DOC);
    skipping = true;
    expect(dragToEnd(editor)).toBe(true);
    await tick();
    expect(asked).toEqual(['untrackable']);
    expect(view(editor).endsWith('P0.\n')).toBe(true);
  });

  it('is not asked when the host skips the question', async () => {
    const { editor, asked } = load([], true, () => true);
    expect(dragToEnd(editor)).toBe(true);
    await tick();
    expect(asked).toEqual([]);
    expect(view(editor).endsWith('P0.\n')).toBe(true);
  });

  it('is asked once for the run', async () => {
    const { editor, asked } = load(['make']);
    dragToEnd(editor);
    await tick();
    expect(asked).toEqual(['untrackable']);
    // The caret follows the moved block; move the first of what is left to the end, within the run.
    editor.view.dispatch({ selection: { anchor: 1 } });
    expect(dragToEnd(editor)).toBe(true);
    await tick();
    expect(asked).toEqual(['untrackable']);
  });
});
