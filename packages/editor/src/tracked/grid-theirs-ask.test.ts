// @vitest-environment happy-dom
// Beside a grid table, an edit that only a replacement taking another person's pending change in
// could track, and that made without tracking would lose their change (#2289, the review of #2396):
// the editor asks whether to accept their change first, naming whose it is, and on Make Edit
// accepts it and makes the edit tracked. Never the question whose yes deletes their change.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer, type UntrackedWords } from '../index.ts';
import { parsed } from '../test-editors.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const SMALL = '+----+----+\n| a  | b  |\n+----+----+';
const DOC = `Before<!--ins tftf--> more<!--/tftf-->.\n\n${SMALL}\n\nAfter.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  tftf: {by: bo, at: 2026-10-31T09:00Z}\n-->\n`;

function load(answers: UntrackedAnswer[]) {
  const asked: { reason: string; words: UntrackedWords | undefined }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc: DOC,
      author: { handle: 'ada', name: 'Ada' },
      tracking: true,
      dialect: 'pandoc',
      view: 'redlines',
      askUntracked: {
        ask: (reason, words) => {
          asked.push({ reason, words });
          return Promise.resolve(answers.shift() ?? 'cancel');
        },
        skip: () => false,
      },
    }),
  );
  open.push(editor);
  return { editor, asked };
}

/** Deletes the first paragraph and its line break, as a selection of it and Delete. */
function deleteFirst(editor: Editor) {
  const to = DOC.indexOf('.\n') + 2;
  editor.view.dispatch({
    changes: { from: 0, to, insert: '' },
    userEvent: 'delete.selection',
  });
}

describe('deleting a paragraph with Bo’s insertion beside a grid table (#2289)', () => {
  it('asks whether to accept his change, by name, and on Make Edit tracks the deletion', async () => {
    const { editor, asked } = load(['make']);
    deleteFirst(editor);
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.reason).toBe('accept-pending');
    expect(asked[0]!.words?.title).toMatch(/^Making this edit accepts Bo Chen's 1 pending change/);
    // His insertion was accepted, and the deletion is Ada's, tracked: rejecting it brings it back.
    const marks = editor.getParsed().marks;
    expect(marks.map((mark) => mark.entry.by)).toEqual(['ada']);
    expect(marks[0]!.kind).toBe('del');
    expect(marks[0]!.payload).toContain('Before more.');
  });

  it('changes nothing on Cancel', async () => {
    const { editor, asked } = load(['cancel']);
    deleteFirst(editor);
    await tick();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(DOC);
  });
});
