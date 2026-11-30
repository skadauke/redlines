// @vitest-environment happy-dom
import { createEditor } from '@redlines/editor';
import { applyChanges, parse, suggestReplace } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answer,
  answerCommandLine,
  ASKED_EVENT,
  type Answer,
  type Asked,
} from './command-line-documents.ts';

const PLAN = 'The importer ships in April.\n\nIt reads CSV.\n';
const CLAUDE = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };

const editors: ReturnType<typeof createEditor>[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorWith(doc: string) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
  editors.push(editor);
  return editor;
}

const suggested = (text: string, old: string, added: string) =>
  applyChanges(
    text,
    suggestReplace(text, old, added, { author: CLAUDE, time: '2026-11-30T10:00Z' }).changes,
  );

describe('a command line edit of the document in this window (#1351)', () => {
  it('says what the window shows, unsaved edits and all', () => {
    const editor = editorWith(PLAN);
    expect(answer({ kind: 'read', id: 1 }, editor)).toEqual({ text: PLAN });
  });

  it('takes the edit as the agent’s step, placed on what was typed since it read', () => {
    const editor = editorWith(PLAN);
    const base = editor.getDoc();
    const next = suggested(base, 'April', 'May');
    // The person types while the command works.
    editor.view.dispatch({
      changes: { from: editor.getDoc().indexOf('CSV') + 3, insert: ' files' },
    });
    const said = answer({ kind: 'apply', id: 2, next, base, agent: 'Claude' }, editor);
    expect(said).toEqual({ dropped: 0 });
    const text = editor.getDoc();
    expect(text).toContain('CSV files');
    expect(parse(text).marks.map((mark) => mark.entry.by)).toEqual(['claude-ada']);
    expect(editor.getUiState().undo).toBe('Claude’s Changes');
    editor.undo();
    expect(editor.getDoc()).toBe(base.replace('CSV', 'CSV files'));
  });

  it('counts what couldn’t be placed, for the command to say', () => {
    const editor = editorWith(PLAN);
    const base = editor.getDoc();
    const next = suggested(base, 'April', 'May');
    editor.view.dispatch({
      changes: { from: 0, to: editor.getDoc().indexOf('.'), insert: 'Gone' },
    });
    expect(answer({ kind: 'apply', id: 3, next, base, agent: 'Claude' }, editor)).toEqual({
      dropped: 1,
    });
  });

  it('says so, and changes nothing, when the editor can’t take it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = {
      getDoc: () => PLAN,
      applyAgentEdit: () => {
        throw new Error('broken');
      },
    };
    expect(
      answer({ kind: 'apply', id: 4, next: 'x', base: PLAN, agent: 'Claude' }, editor),
    ).toEqual({
      error: 'The window couldn’t take the edit.',
    });
  });

  it('answers each question the app sends, by its id', async () => {
    const editor = editorWith(PLAN);
    let hear: ((asked: Asked) => void) | null = null;
    const answers: [number, Answer][] = [];
    const stop = vi.fn();
    const link = {
      listen: vi.fn((event: string, handler: (asked: Asked) => void) => {
        hear = handler;
        return Promise.resolve(stop);
      }),
      answer: (id: number, said: Answer) => {
        answers.push([id, said]);
        return Promise.resolve();
      },
    };
    expect(await answerCommandLine(link, editor)).toBe(stop);
    expect(link.listen).toHaveBeenCalledWith(ASKED_EVENT, expect.any(Function));
    hear!({ kind: 'read', id: 7 });
    expect(answers).toEqual([[7, { text: PLAN }]]);
  });
});
