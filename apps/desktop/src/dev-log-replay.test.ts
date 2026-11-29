// @vitest-environment happy-dom
// A dev log entry is enough to make the same question again (#1388): its text around the edit, its
// selection, Track Changes and its view, read into a new editor, ask it again for the same key.

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, type UntrackedReason } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { replayText, textAround, type TextAround } from './dev-log-context.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

/** An editor whose questions are written down, as the window's are logged, with the text around. */
function load(doc: string, tracking: boolean) {
  const asked: { reason: UntrackedReason; around: TextAround }[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor: Editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    tracking,
    askUntracked: {
      ask: (reason) => {
        const { state } = editor.view;
        const { anchor, head } = state.selection.main;
        asked.push({ reason, around: textAround(state.doc.toString(), { anchor, head }) });
        return Promise.resolve('cancel');
      },
      skip: () => false,
    },
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return { editor, asked };
}

const type = (editor: Editor, text: string) =>
  editor.view.dispatch(editor.view.state.replaceSelection(text), { userEvent: 'input.type' });

describe('a dev log entry (#1388)', () => {
  it('holds enough to ask the same question again in a test', async () => {
    const body = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1} of the notes.`);
    const doc = `---\ntitle: Notes\n---\n\n${body.join('\n\n')}\n`;
    const first = load(doc, true);
    first.editor.view.dispatch({ selection: { anchor: '---\ntitle: Notes'.length } });
    type(first.editor, 'X');
    await tick();
    expect(first.asked.map((a) => a.reason)).toEqual(['front-matter']);
    const entry = JSON.parse(JSON.stringify(first.asked[0]!.around)) as TextAround;
    // The entry holds only the text around it, not the whole document.
    expect(entry.text.length).toBeLessThan(doc.length);
    // Replayed from the entry alone: its text, its selection and the same key.
    const again = load(replayText(entry), true);
    again.editor.view.dispatch({ selection: entry.selection });
    type(again.editor, 'X');
    await tick();
    expect(again.asked.map((a) => a.reason)).toEqual(['front-matter']);
  });

  it('holds enough mid-document too, inside a mark, with the ledger entries its marks name', async () => {
    const before = Array.from({ length: 150 }, (_, i) => `Paragraph ${i + 1} of the notes.`);
    const after = Array.from({ length: 150 }, (_, i) => `Closing paragraph ${i + 1}.`);
    const body = [
      ...before,
      'First <!--ins k3x9-->new words<!--/k3x9--> here, and <!--cmt c7mw-->a comment<!--/c7mw-->.',
      ...after,
      'Far away, <!--ins q2zz-->Bo’s words<!--/q2zz-->.',
    ].join('\n\n');
    const ledger = [
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      '  bo: {name: Bo}',
      'marks:',
      // The insertion is written with no entry, as a hand edit leaves it: whose it is isn't known,
      // so an edit inside it asks first. (With Bo's entry, the edit is made beside Bo's text.)
      '  q2zz: {by: bo, at: 2026-11-28T09:00Z}',
      'comments:',
      '  c7mw:',
      '    by: ada',
      '    at: 2026-11-28T10:01Z',
      '    text: Why here?',
      '-->',
    ].join('\n');
    const doc = `${body}\n\n${ledger}\n`;
    // Track Changes off: an edit inside someone's pending insertion asks to accept it first.
    const first = load(doc, false);
    first.editor.view.dispatch({ selection: { anchor: doc.indexOf('new words') + 4 } });
    type(first.editor, 'X');
    await tick();
    expect(first.asked.map((a) => a.reason)).toEqual(['accept-pending']);
    const entry = JSON.parse(JSON.stringify(first.asked[0]!.around)) as TextAround;
    // Only the text around it, which starts at a block's edge mid-document, with the ledger cut to
    // the marks and the thread it holds.
    expect(entry.from).toBeGreaterThan(0);
    expect(entry.text).not.toContain('<!-- redlines');
    expect(entry.ledger).toContain('c7mw:');
    // A mark far from the edit isn't in it.
    expect(entry.ledger).not.toContain('q2zz');
    expect(entry.ledger).toContain('Why here?');
    expect(entry.ledger).toContain('bo: {name: Bo}');
    const replayed = replayText(entry);
    const again = load(replayed, false);
    // The marks read with the entries the file gave them, and the thread with its text.
    const parsed = again.editor.getParsed();
    expect(parsed.marks.map((m) => [m.id, m.entry.by])).toEqual([
      ['k3x9', 'unknown'],
      ['c7mw', 'ada'],
    ]);
    expect(parsed.ledger.comments.map((c) => c.text)).toEqual(['Why here?']);
    again.editor.view.dispatch({ selection: entry.selection });
    type(again.editor, 'X');
    await tick();
    expect(again.asked.map((a) => a.reason)).toEqual(['accept-pending']);
  });
});
