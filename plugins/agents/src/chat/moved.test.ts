// @vitest-environment happy-dom
import type { ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import type { AskTurn } from '../ask/session.ts';
import { createChat } from './index.ts';
import { memoryStore, parseRecord, recordText, type Conversation } from './history.ts';

const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };

const turn = (question: string): AskTurn => ({
  question,
  answer: 'An answer.',
  agent: { id: 'claude', name: 'Claude' },
  at: 5000,
});
const conversation = (id: string, question: string): Conversation => ({
  id,
  title: '',
  turns: [turn(question)],
  created: 5000,
  updated: 5000,
});
const record = (...conversations: Conversation[]) => recordText({ version: 2, conversations });

function setup(path: string | null = '/repo/plan v2.md') {
  const relay = fakeRelay();
  const claude = fakeProvider({
    relay,
    script: async function* ({ tools }) {
      await tools.initialize();
      yield { type: 'done', finalText: 'ok' };
    },
  });
  const store = memoryStore();
  const notices: string[] = [];
  const chat = createChat({
    agents: createMacAgents([claude], relay),
    author: { handle: 'ada', name: 'Ada' },
    document: { path: () => path, generation: () => 1, read: () => 'Plan' },
    projectRoot: () => Promise.resolve(REPO),
    settings: { access: () => 'document', consent: () => undefined, setConsent: () => {} },
    store,
    notice: (message) => notices.push(message),
  });
  document.body.append(chat.el);
  return { chat, store, notices, path };
}

const movedRows = (chat: { el: HTMLElement }) => [
  ...chat.el.querySelectorAll('.rl-chat-moved-row'),
];

describe('the chats of documents that moved (#1592)', () => {
  it('are listed in the Chat tab, even for a document with no chats, and say so', async () => {
    const { chat, store } = setup();
    await store.write(
      '/repo/plan.md',
      record(conversation('a', 'When?'), conversation('b', 'Who?')),
    );
    store.gone.add('/repo/plan.md');
    chat.follow('/repo/plan v2.md', 1, 'plan v2.md');
    await vi.waitFor(() => expect(movedRows(chat)).toHaveLength(1));
    // The list, not a new chat: the document has none of its own, and these are what it may have.
    expect(chat.el.querySelector('.rl-chat-list')?.hasAttribute('hidden')).toBe(false);
    const head = chat.el.querySelector('.rl-chat-moved-head');
    expect(head?.textContent).toBe('Chats for documents that moved');
    const row = movedRows(chat)[0]!;
    expect(row.querySelector('.rl-chat-row-title')?.textContent).toBe('plan.md');
    expect(row.querySelector('.rl-chat-row-meta')?.textContent).toMatch(/^2 chats · /);
    // Nothing is attached by listing it.
    expect(store.kept.has('/repo/plan v2.md')).toBe(false);
  });

  it('are attached only when the person presses Attach: added to this document’s, and deleted from where they were', async () => {
    const { chat, store, notices } = setup();
    await store.write('/repo/plan v2.md', record(conversation('a', 'Already here?')));
    await store.write(
      '/repo/plan.md',
      record(conversation('a', 'When?'), conversation('b', 'Who?')),
    );
    store.gone.add('/repo/plan.md');
    chat.follow('/repo/plan v2.md', 1, 'plan v2.md');
    await vi.waitFor(() => expect(movedRows(chat)).toHaveLength(1));
    expect(parseRecord(store.kept.get('/repo/plan v2.md') ?? null).conversations).toHaveLength(1);
    movedRows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-attach')!.click();
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(false));
    const kept = parseRecord(store.kept.get('/repo/plan v2.md') ?? null).conversations;
    expect(kept.map(({ turns }) => turns[0]?.question).sort()).toEqual(
      ['Already here?', 'Who?', 'When?'].sort(),
    );
    // The one with the id this document already used got another, so that none is lost.
    expect(new Set(kept.map(({ id }) => id)).size).toBe(3);
    expect(notices).toEqual(['Attached 2 chats from plan.md.']);
    expect(movedRows(chat)).toHaveLength(0);
    expect(chat.el.querySelectorAll('.rl-chat-list .rl-chat-row-main')).toHaveLength(3);
  });

  it('can be deleted, after the person says so', async () => {
    const { chat, store } = setup();
    await store.write('/repo/plan.md', record(conversation('a', 'When?')));
    store.gone.add('/repo/plan.md');
    chat.follow('/repo/plan v2.md', 1, 'plan v2.md');
    await vi.waitFor(() => expect(movedRows(chat)).toHaveLength(1));
    movedRows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    chat.el.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
    expect(chat.el.querySelector('.rl-chat-confirm')?.textContent).toContain(
      'Delete this moved document’s chats? It can’t be undone.',
    );
    expect(store.kept.has('/repo/plan.md')).toBe(true);
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-confirm-yes')!.click();
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(false));
    expect(movedRows(chat)).toHaveLength(0);
  });

  it('are not offered to a document with no file, and one that has none to list opens a new chat', async () => {
    const { chat, store } = setup(null);
    await store.write('/repo/plan.md', record(conversation('a', 'When?')));
    store.gone.add('/repo/plan.md');
    chat.follow(null, 1, 'Untitled');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-field')).not.toBeNull());
    // A document with no file reads no chats at all: nothing to attach to yet.
    expect(movedRows(chat)).toHaveLength(0);

    const next = setup('/repo/other.md');
    next.chat.follow('/repo/other.md', 1, 'other.md');
    await vi.waitFor(() => expect(next.chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(next.chat.el.querySelector('.rl-chat-list')?.hasAttribute('hidden')).toBe(true);
  });

  it('leave out a chat that holds nothing, and the document’s own', async () => {
    const { chat, store } = setup();
    await store.write('/repo/empty.md', record());
    await store.write('/repo/plan v2.md', record(conversation('a', 'Mine')));
    store.gone.add('/repo/empty.md');
    store.gone.add('/repo/plan v2.md');
    chat.follow('/repo/plan v2.md', 1, 'plan v2.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-row-main')).not.toBeNull());
    expect(movedRows(chat)).toHaveLength(0);
  });

  it('says on the card when attaching would pass the most chats a document keeps', async () => {
    const { chat, store } = setup();
    const many = Array.from({ length: 199 }, (_, at) => conversation(`m${at}`, `Q${at}`));
    await store.write('/repo/plan v2.md', record(...many));
    await store.write(
      '/repo/plan.md',
      record(conversation('a', 'When?'), conversation('b', 'Who?')),
    );
    store.gone.add('/repo/plan.md');
    chat.follow('/repo/plan v2.md', 1, 'plan v2.md');
    await vi.waitFor(() => expect(movedRows(chat)).toHaveLength(1));
    expect(movedRows(chat)[0]?.querySelector('.rl-chat-row-meta')?.textContent).toContain(
      'the 1 oldest chats of the two won’t be kept',
    );
  });
});
