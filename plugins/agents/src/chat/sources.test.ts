// @vitest-environment happy-dom
// A chat answer's citations as links (#1381): `[1]` and each Sources line go to the passage in the
// document, found by the Ask bubble's finder; one in another file opens that file; a passage that is
// gone says so in its line; and a chat read again later works the same.

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AskTurn } from '../ask/session.ts';
import { memoryStore, recordText } from './history.ts';
import { createChat } from './index.ts';
import { createChatPanel } from './panel.ts';
import { documentPassages } from './passages.ts';
import { LOST_NOTE, type ChatPassages } from './sources.ts';

const ANSWER = [
  'It ships in June [1], after the review [2], as the notes say [3].',
  '',
  'Sources:',
  '[1] "We will ship the sync in June"',
  '[2] "after the security review"',
  '[3] notes/plan.md: "the review comes first"',
].join('\n');

const turn = (answer = ANSWER): AskTurn => ({
  question: 'When does it ship?',
  answer,
  agent: { id: 'claude', name: 'Claude' },
});

const DOC = [
  'Plan',
  '',
  'We will ship the <!--ins k3x9-->sync <!--/k3x9-->in June, after the security review.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-11-19T14:02Z}',
  '-->',
  '',
].join('\n');

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorOf(doc = DOC): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  return editor;
}

function panelWith(passages: ChatPassages, answer = ANSWER) {
  const panel = createChatPanel({
    open: () => {},
    back: () => {},
    newChat: () => {},
    rename: () => {},
    remove: () => {},
    search: () => {},
    attach: () => {},
    forget: () => {},
    send: () => {},
    stop: () => {},
    pick: () => {},
    consent: () => {},
    dismiss: () => {},
    copy: () => {},
    passages,
  });
  document.body.append(panel.el);
  panel.render({
    mode: 'chat',
    rows: [],
    query: '',
    canList: false,
    moved: [],
    canAttach: false,
    head: null,
    turns: [turn(answer)],
    pending: null,
    line: null,
    choice: null,
    agents: [],
  });
  return panel;
}

const rows = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.rl-chat-source')].map((row) => row.textContent);
const marker = (root: HTMLElement, n: number) =>
  [...root.querySelectorAll<HTMLElement>('.rl-chat-cite')].find(
    (el) => el.textContent === `[${n}]`,
  );

describe('a citation in the chat', () => {
  it('selects its passage in the document, found as the Ask bubble finds it, from [1] and from its Sources line', () => {
    const editor = editorOf();
    const panel = panelWith(documentPassages(() => editor.view));
    marker(panel.el, 1)?.click();
    const { from, to } = editor.view.state.selection.main;
    // Across the change's markers: the passage as a reader sees it.
    expect(editor.view.state.sliceDoc(from, to)).toBe(
      'We will ship the <!--ins k3x9-->sync <!--/k3x9-->in June',
    );
    editor.view.dispatch({ selection: { anchor: 0 } });
    panel.el.querySelectorAll<HTMLElement>('.rl-chat-source-link')[1]?.click();
    const second = editor.view.state.selection.main;
    expect(editor.view.state.sliceDoc(second.from, second.to)).toBe('after the security review');
  });

  it('says so in its line, and is no link, when the passage has changed since', () => {
    const editor = editorOf();
    const panel = panelWith(documentPassages(() => editor.view));
    // The document changes after the answer was drawn: the click finds nothing, and says so.
    const at = DOC.indexOf('security');
    editor.view.dispatch({ changes: { from: at, to: at + 'security'.length, insert: 'legal' } });
    const before = editor.view.state.selection.main;
    marker(panel.el, 2)?.click();
    expect(editor.view.state.selection.main).toEqual(before);
    expect(rows(panel.el)[1]).toBe(`[2] “after the security review” — ${LOST_NOTE}`);
    expect(marker(panel.el, 2)).toBeUndefined();
    // Drawn again, it is lost from the start.
    const again = panelWith(documentPassages(() => editor.view));
    expect(again.el.querySelectorAll('.rl-chat-source-lost')).toHaveLength(1);
  });

  it('shows the first of a passage that appears more than once, and says so', () => {
    const editor = editorOf('We will ship in June.\n\nThen more.\n\nWe will ship in June.\n');
    const notices: string[] = [];
    const panel = panelWith(
      documentPassages(
        () => editor.view,
        undefined,
        (message) => void notices.push(message),
      ),
      'It ships [1].\n\nSources:\n[1] "We will ship in June."',
    );
    marker(panel.el, 1)?.click();
    expect(editor.view.state.selection.main.from).toBe(0);
    expect(notices).toEqual(['This passage appears 2 times; showing the first.']);
    // Once only: no notice for a passage that is in one place.
    const single = panelWith(
      documentPassages(
        () => editor.view,
        undefined,
        (message) => void notices.push(message),
      ),
      'It goes on [1].\n\nSources:\n[1] "Then more."',
    );
    marker(single.el, 1)?.click();
    expect(notices).toHaveLength(1);
  });

  it('opens a passage in another file through the host, with its file and words', () => {
    const editor = editorOf();
    const openFile = vi.fn<(file: string, quote: string) => void>();
    const panel = panelWith(documentPassages(() => editor.view, openFile));
    expect(rows(panel.el)[2]).toBe('[3] notes/plan.md: “the review comes first”');
    marker(panel.el, 3)?.click();
    expect(openFile).toHaveBeenCalledWith('notes/plan.md', 'the review comes first');
    panel.el.querySelectorAll<HTMLElement>('.rl-chat-source-link')[2]?.click();
    expect(openFile).toHaveBeenCalledTimes(2);
  });

  it('leaves markers in code, and numbers with no source, as text', () => {
    const editor = editorOf();
    const panel = panelWith(
      documentPassages(() => editor.view),
      'In `a[1]` and [9], see [1].\n\nSources:\n[1] "after the security review"',
    );
    expect(panel.el.querySelectorAll('.rl-chat-cite')).toHaveLength(1);
    expect(panel.el.querySelector('code')?.textContent).toBe('a[1]');
  });

  it('works the same in a chat read again later', async () => {
    const editor = editorOf();
    const store = memoryStore();
    await store.write(
      '/repo/plan.md',
      recordText({
        version: 2,
        conversations: [{ id: 'c1', title: '', turns: [turn()], created: 1, updated: 1 }],
      }),
    );
    const chat = createChat({
      agents: { list: () => Promise.resolve([]) } as never,
      author: { handle: 'ada', name: 'Ada' },
      document: { path: () => '/repo/plan.md', generation: () => 1, read: () => DOC },
      projectRoot: () => Promise.resolve({ folder: '/repo', isRepo: true, tooBroad: false }),
      settings: { access: () => 'document', consent: () => undefined, setConsent: () => {} },
      store,
      notice: () => {},
      passages: documentPassages(() => editor.view),
    });
    document.body.append(chat.el);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    // The document opens at its list: the conversation is opened from its row.
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-row-main')).not.toBeNull());
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-row-main')!.click();
    // [1] and [2] here; [3] is in another file, which this chat has no way to open.
    await vi.waitFor(() => expect(chat.el.querySelectorAll('.rl-chat-cite')).toHaveLength(2));
    marker(chat.el, 2)?.click();
    const { from, to } = editor.view.state.selection.main;
    expect(editor.view.state.sliceDoc(from, to)).toBe('after the security review');
    chat.destroy();
  });
});
