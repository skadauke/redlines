// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { createEditor, undo } from '@redlines/editor';
import { newestView, parse } from '@redlines/format';
import type { ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import type { AskTurn } from '../ask/session.ts';
import { createChat } from './index.ts';
import { memoryStore, recordText } from './history.ts';
import { documentKeeper, KEEP_BYTES, KEEP_TURNS, planKeep, type ChatKeeper } from './keep.ts';

const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };
const ada = { handle: 'ada', name: 'Ada Lovelace' };
const DOC = '# Loan\n\nThe Lender shall hold a first lien on the property.\n\nThe Borrower pays.\n';

const turn = (n: number, extra: Partial<AskTurn> = {}): AskTurn => ({
  question: `Question ${n}`,
  answer: `Answer ${n}`,
  agent: { id: 'claude', name: 'Claude' },
  at: 1000 + n,
  ...extra,
});

describe('what a keep holds', () => {
  it('is the one answer, with the passage it was about', () => {
    const one = turn(1, { about: 'a first lien' });
    expect(planKeep(one, [one, turn(2)], 'answer')).toEqual({
      turns: [one],
      about: 'a first lien',
      of: 1,
    });
  });

  it('is the whole exchange, without a turn that ended with no answer', () => {
    const all = [turn(1, { about: 'a first lien' }), turn(2, { ended: 'failed' }), turn(3)];
    const plan = planKeep(all[0]!, all, 'exchange');
    expect(plan.turns.map((each) => each.question)).toEqual(['Question 1', 'Question 3']);
    expect(plan.about).toBe('a first lien');
    expect(plan.of).toBe(2);
  });

  it('is capped at the newest 20 turns', () => {
    const all = Array.from({ length: 30 }, (_, at) => turn(at));
    const plan = planKeep(all[0]!, all, 'exchange');
    expect(plan.turns).toHaveLength(KEEP_TURNS);
    expect(plan.turns[0]?.question).toBe('Question 10');
    expect(plan.turns.at(-1)?.question).toBe('Question 29');
    expect(plan.of).toBe(30);
  });

  it('is capped at 20 KB, the newest turns that fit, and never none', () => {
    const big = (n: number) => turn(n, { answer: 'x'.repeat(KEEP_BYTES / 4) });
    const all = [big(1), big(2), big(3), big(4), big(5)];
    const plan = planKeep(all[0]!, all, 'exchange');
    expect(plan.turns.map((each) => each.question)).toEqual([
      'Question 3',
      'Question 4',
      'Question 5',
    ]);
    const huge = [turn(1, { answer: 'y'.repeat(KEEP_BYTES * 2) })];
    expect(planKeep(huge[0]!, huge, 'exchange').turns).toHaveLength(1);
  });
});

describe('the document keeper', () => {
  const make = (doc = DOC) => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author: ada });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    const shown: string[] = [];
    const keeper = documentKeeper({
      editor: () => editor,
      author: ada,
      showThread: (thread) => {
        shown.push(thread);
        return true;
      },
    });
    return { editor, keeper, shown };
  };

  it('writes a comment thread on the passage: the question, then the agent’s reply', () => {
    const { editor, keeper, shown } = make();
    expect(keeper.placed('a first lien')).toBe('passage');
    keeper.keep([turn(1), turn(2)], 'a first lien');
    const parsed = parse(editor.view.state.doc.toString());
    expect(parsed.ledger.comments).toHaveLength(1);
    const thread = parsed.ledger.comments[0]!;
    expect(thread.text).toBe('Question 1');
    expect(thread.replies.map((reply) => reply.text)).toEqual([
      'Answer 1',
      'Question 2',
      'Answer 2',
    ]);
    expect(thread.replies[0]?.by).toBe('claude-ada');
    expect(thread.replies[1]?.by).toBe('ada');
    expect(shown).toEqual([thread.id]);
    expect(newestView(editor.view.state.doc.toString()).text).toContain('a first lien');
  });

  it('puts it at the top, after the front matter, when the passage is gone or none was given', () => {
    const doc = '---\ntitle: Loan\n---\n\nThe Lender shall hold a lien.\n';
    const { editor, keeper } = make(doc);
    expect(keeper.placed(undefined)).toBe('top');
    expect(keeper.placed('words that are not here')).toBe('top');
    keeper.keep([turn(1)], 'words that are not here');
    const text = editor.view.state.doc.toString();
    expect(text.startsWith('---\ntitle: Loan\n---\n')).toBe(true);
    expect(parse(text).ledger.comments).toHaveLength(1);
    expect(parse(text).ledger.comments[0]?.text).toBe('Question 1');
  });

  it('keeps a long answer whole, with its paragraphs, and not cut to what a reply may be', () => {
    const answer = `${'First paragraph. '.repeat(20)}\n\n${'More words here. '.repeat(150)}`;
    const { editor, keeper } = make();
    keeper.keep([turn(1, { answer })], 'a first lien');
    const thread = parse(editor.view.state.doc.toString()).ledger.comments[0]!;
    expect(thread.replies[0]?.text).toBe(answer.trim());
  });

  it.each([
    ['a code fence', '```\ncode\n```\n\nText after.\n'],
    ['a table', '| a | b |\n| - | - |\n| 1 | 2 |\n\nText after.\n'],
    ['a thematic break', '* * *\n\nText after.\n'],
    ['indented code', '    indented\n\nText after.\n'],
    ['front matter then a fence', '---\na: 1\n---\n```\ncode\n```\n\nText after.\n'],
  ])('finds a place at the top of a document that starts with %s', (_name, doc) => {
    const { editor, keeper } = make(doc);
    expect(keeper.placed(undefined)).toBe('top');
    keeper.keep([turn(1)], undefined);
    const text = editor.view.state.doc.toString();
    expect(parse(text).ledger.comments).toHaveLength(1);
    expect(text.startsWith(doc.slice(0, 4))).toBe(true);
  });

  it('says there is no place, and writes nothing, when none can hold the comment', () => {
    const doc = '---\na: 1\n---';
    const { editor, keeper } = make(doc);
    expect(keeper.placed(undefined)).toBe('none');
    keeper.keep([turn(1)], undefined);
    expect(editor.view.state.doc.toString()).toBe(doc);
  });

  it('is one step: a single Undo takes the whole thread back', () => {
    const { editor, keeper } = make();
    keeper.keep([turn(1), turn(2)], undefined);
    undo(editor.view);
    expect(editor.view.state.doc.toString()).toBe(DOC);
  });
});

describe('Keep in Document in the chat', () => {
  async function open(keeper: ChatKeeper, turns: AskTurn[] = [turn(1, { about: 'a first lien' })]) {
    const relay = fakeRelay();
    const claude = fakeProvider({
      relay,
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'done', finalText: 'ok' };
      },
    });
    const store = memoryStore();
    await store.write(
      '/repo/plan.md',
      recordText({
        version: 2,
        conversations: [{ id: 'c1', title: '', turns, created: 1, updated: 2 }],
      }),
    );
    const notices: string[] = [];
    const chat = createChat({
      agents: createMacAgents([claude], relay),
      author: ada,
      document: { path: () => '/repo/plan.md', generation: () => 1, read: () => DOC },
      projectRoot: () => Promise.resolve(REPO),
      settings: { access: () => 'document', consent: () => undefined, setConsent: () => {} },
      store,
      keeper,
      notice: (message) => notices.push(message),
    });
    document.body.append(chat.el);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-row-main')).not.toBeNull());
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-row-main')!.click();
    return { chat, notices };
  }

  const keepButton = (chat: { el: HTMLElement }) =>
    chat.el.querySelector<HTMLButtonElement>('button[aria-label="Keep in Document"]');

  it('asks first, says where it goes, and writes nothing until the person says so', async () => {
    const keep = vi.fn();
    const { chat, notices } = await open({ placed: () => 'passage', keep });
    keepButton(chat)!.click();
    const card = chat.el.querySelector('.rl-chat-keep')!;
    expect(card.textContent).toContain('On “a first lien”');
    expect(card.textContent).toContain('goes wherever the file goes');
    // One answer only: there is no whole exchange to offer.
    expect(card.textContent).not.toContain('Whole Exchange');
    expect(keep).not.toHaveBeenCalled();
    card.querySelector<HTMLButtonElement>('.rl-chat-confirm-no')!.click();
    expect(chat.el.querySelector('.rl-chat-keep')).toBeNull();
    expect(keep).not.toHaveBeenCalled();
    keepButton(chat)!.click();
    [...chat.el.querySelectorAll<HTMLButtonElement>('.rl-chat-keep-choice')]
      .find((button) => button.textContent?.includes('Keep This Answer'))!
      .click();
    expect(keep).toHaveBeenCalledTimes(1);
    expect(keep.mock.calls[0]?.[1]).toBe('a first lien');
    expect(notices).toEqual(['Kept the answer in the document as a comment.']);
  });

  it('offers the whole exchange, says when it is capped, and says when it goes to the top', async () => {
    const keep = vi.fn();
    const many = Array.from({ length: 24 }, (_, at) => turn(at));
    const { chat } = await open({ placed: () => 'top', keep }, many);
    keepButton(chat)!.click();
    const card = chat.el.querySelector('.rl-chat-keep')!;
    expect(card.textContent).toContain('At the top of the document');
    expect(card.textContent).toContain('The latest 20 of 24 messages');
    [...card.querySelectorAll<HTMLButtonElement>('.rl-chat-keep-choice')]
      .find((button) => button.textContent?.includes('Whole Exchange'))!
      .click();
    expect(keep.mock.calls[0]?.[0]).toHaveLength(20);
  });

  it('keeps what the card showed, even if the exchange grew while it was open', async () => {
    const keep = vi.fn();
    const { chat } = await open({ placed: () => 'top', keep }, [turn(1), turn(2)]);
    keepButton(chat)!.click();
    const card = chat.el.querySelector('.rl-chat-keep')!;
    expect(card.textContent).toContain('2 messages');
    // Another answer arrives while the card is open.
    chat.addTurn(turn(3, { conversation: 'c1' }));
    [...card.querySelectorAll<HTMLButtonElement>('.rl-chat-keep-choice')]
      .find((button) => button.textContent?.includes('Whole Exchange'))!
      .click();
    expect(keep.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('offers nothing to keep when the document has no place for a comment', async () => {
    const keep = vi.fn();
    const { chat } = await open({ placed: () => 'none', keep });
    keepButton(chat)!.click();
    const card = chat.el.querySelector('.rl-chat-keep')!;
    expect(card.textContent).toContain('no place in this document');
    expect(card.querySelector('.rl-chat-keep-choice')).toBeNull();
  });

  it('has no Keep button when the host has no keeper to give', () => {
    const relay = fakeRelay();
    const chat = createChat({
      agents: createMacAgents([], relay),
      author: ada,
      document: { path: () => null, generation: () => 1, read: () => DOC },
      projectRoot: () => Promise.resolve(REPO),
      settings: { access: () => 'document', consent: () => undefined, setConsent: () => {} },
      store: memoryStore(),
      notice: () => {},
    });
    expect(keepButton(chat)).toBeNull();
  });
});
