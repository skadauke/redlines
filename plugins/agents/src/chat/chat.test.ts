// @vitest-environment happy-dom
import type { ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay, type FakeScript } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import type { AskChange } from '../ask/changes.ts';
import type { ChangeState, ChangeTracker } from '../ask/decisions.ts';
import { createChat } from './index.ts';
import { conversationTitle, memoryStore, parseRecord, recordText, whenOf } from './history.ts';
import { renderMarkdown } from '../markdown.ts';

const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };

const answers = (text: string): FakeScript =>
  async function* ({ tools }) {
    await tools.initialize();
    await tools.call('view', {});
    yield { type: 'done', finalText: text };
  };

function setup(
  script: FakeScript = answers('It ships in April.'),
  notices: string[] = [],
  unavailable?: string,
  changes?: ChangeTracker,
) {
  const relay = fakeRelay();
  const claude = fakeProvider({
    relay,
    script,
    models: [
      { id: 'opus', name: 'Opus' },
      { id: 'sonnet', name: 'Sonnet' },
    ],
  });
  const store = memoryStore();
  const generation = { value: 1 };
  const found = createMacAgents(unavailable ? [] : [claude], relay);
  const chat = createChat({
    agents: unavailable ? { ...found, unavailable } : found,
    author: { handle: 'ada', name: 'Ada' },
    document: {
      path: () => '/repo/plan.md',
      generation: () => generation.value,
      read: () => 'Plan',
    },
    projectRoot: () => Promise.resolve(REPO),
    settings: { access: () => 'document', consent: () => undefined, setConsent: () => {} },
    store,
    notice: (message) => notices.push(message),
    ...(changes ? { changes } : {}),
  });
  document.body.append(chat.el);
  return { chat, claude, store, generation };
}

/** The turns kept for the document, in all its conversations. */
const keptTurns = (store: { kept: ReadonlyMap<string, string> }) =>
  parseRecord(store.kept.get('/repo/plan.md') ?? null).conversations.flatMap((one) => one.turns);

/** Opens the first conversation of the list, which a document with chats opens at. */
const openFirst = async (chat: { el: HTMLElement }) => {
  await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-row-main')).not.toBeNull());
  chat.el.querySelector<HTMLButtonElement>('.rl-chat-row-main')!.click();
};

const field = (chat: { el: HTMLElement }) => chat.el.querySelector('textarea')!;
const send = (chat: { el: HTMLElement }, text: string) => {
  field(chat).value = text;
  chat.el
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
};
const theirs = (chat: { el: HTMLElement }) => [...chat.el.querySelectorAll('.rl-chat-theirs')];

describe('a record', () => {
  const turn = { question: 'Q', answer: 'A', agent: { id: 'claude', name: 'Claude' }, at: 5 };

  it('reads what it wrote, and an empty record from anything else', () => {
    const record = {
      version: 2 as const,
      conversations: [
        {
          id: 'c1',
          title: 'Named',
          agent: 'claude',
          model: 'opus',
          turns: [turn],
          created: 5,
          updated: 9,
        },
        { id: 'c2', title: '', turns: [], created: 6, updated: 6 },
      ],
    };
    expect(parseRecord(recordText(record))).toEqual(record);
    for (const bad of [
      null,
      '',
      'not json',
      '[]',
      '{"version":3,"conversations":[]}',
      '{"version":2}',
    ]) {
      expect(parseRecord(bad)).toEqual({ version: 2, conversations: [] });
    }
  });

  it('reads a version 1 record, a document’s one long chat, as one conversation named by its first question (#1592)', () => {
    const old = JSON.stringify({
      version: 1,
      agent: 'claude',
      model: 'opus',
      turns: [
        { ...turn, question: 'Who signs off on the release notes?', at: 100 },
        { ...turn, at: 300 },
      ],
    });
    const record = parseRecord(old);
    expect(record.version).toBe(2);
    expect(record.conversations).toHaveLength(1);
    const [only] = record.conversations;
    expect(only).toMatchObject({
      title: '',
      agent: 'claude',
      model: 'opus',
      created: 100,
      updated: 300,
    });
    expect(only?.turns).toHaveLength(2);
    expect(only?.id).toMatch(/\S/);
    expect(conversationTitle(only!)).toBe('Who signs off on the release notes?');
    // A version 1 record with no turns is no conversation.
    expect(parseRecord('{"version":1,"turns":[]}').conversations).toEqual([]);
  });

  it('names a conversation by what the person called it, else by its first question, cut for a row', () => {
    const base = { id: 'c', turns: [turn], created: 1, updated: 1 };
    expect(conversationTitle({ ...base, title: 'Release plan' })).toBe('Release plan');
    expect(
      conversationTitle({
        ...base,
        title: '  ',
        turns: [{ ...turn, question: '  Is the  June\ndate clear?  ' }],
      }),
    ).toBe('Is the June date clear?');
    const long = 'word '.repeat(40);
    const cut = conversationTitle({ ...base, title: '', turns: [{ ...turn, question: long }] });
    expect(cut.length).toBeLessThanOrEqual(60);
    expect(cut.endsWith('…')).toBe(true);
    // A cut never splits a surrogate pair: 70 emoji are cut between whole ones.
    const emoji = conversationTitle({
      ...base,
      title: '',
      turns: [{ ...turn, question: '😀'.repeat(70) }],
    });
    expect(emoji).toBe(`${'😀'.repeat(59)}…`);
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    // An empty first question means "explain this": the passage it was about names it.
    expect(
      conversationTitle({
        ...base,
        title: '',
        turns: [{ ...turn, question: '', about: 'a first lien on the property' }],
      }),
    ).toBe('Explain “a first lien on the property”');
    expect(conversationTitle({ ...base, title: '', turns: [] })).toBe('New chat');
  });

  it('says when a conversation was last at, as the list shows it', () => {
    const now = new Date(2026, 10, 30, 21, 41).getTime();
    const at = (day: number, hour = 8, minute = 15) =>
      new Date(2026, 10, day, hour, minute).getTime();
    expect(whenOf(at(30, 20, 5), now)).toMatch(/^Today \d{1,2}:05\s?(PM|pm)?$|^Today 20:05$/);
    expect(whenOf(at(29), now)).toBe('Yesterday');
    expect(whenOf(at(27), now)).toBe('Fri, Nov 27');
    expect(whenOf(at(22), now)).toBe('Nov 22');
    expect(whenOf(new Date(2025, 11, 31, 10).getTime(), now)).toBe('Dec 31, 2025');
  });

  it('keeps a turn’s id and the changes its agent suggested, with what became of each (#1593)', () => {
    const turn = {
      question: 'Tighten this.',
      answer: 'Done.',
      agent: { id: 'claude', name: 'Claude' },
      at: 5,
      id: 'k3x9-0',
      changes: [
        { ids: ['p5m3', 'q4k2'], kind: 'replace' as const, old: 'first', new: 'senior' },
        {
          ids: ['r7t2'],
          kind: 'insert' as const,
          old: '',
          new: ' more',
          state: 'accepted' as const,
        },
        { ids: ['s6w4'], kind: 'delete' as const, old: 'old', new: '', state: 'rejected' as const },
        { ids: ['t8v6'], kind: 'other' as const, old: '', new: '' },
      ],
    };
    const record = {
      version: 2 as const,
      conversations: [{ id: 'c1', title: '', turns: [turn], created: 5, updated: 5 }],
    };
    expect(parseRecord(recordText(record))).toEqual(record);
  });

  it('drops what is no change from a turn’s changes, and keeps the turn', () => {
    const text = JSON.stringify({
      version: 1,
      turns: [
        {
          question: 'q',
          answer: 'a',
          agent: { id: 'x', name: 'X' },
          changes: [
            null,
            { ids: [], kind: 'replace', old: 'a', new: 'b' },
            { ids: ['p5m3'], kind: 'sideways', old: 'a', new: 'b' },
            { ids: ['p5m3', 7], kind: 'replace', old: 'a', new: 'b' },
            { ids: ['p5m3'], kind: 'replace', old: 'a', new: 'b', state: 'mixed' },
          ],
        },
      ],
    });
    const [turn] = parseRecord(text).conversations[0]?.turns ?? [];
    // Only the last is one, and its state, which is none of the two, is not kept.
    expect(turn?.changes).toEqual([{ ids: ['p5m3'], kind: 'replace', old: 'a', new: 'b' }]);
  });

  it('drops a turn that is not one', () => {
    const text = JSON.stringify({
      version: 1,
      turns: [{ question: 1 }, null, { question: 'q', answer: 'a', agent: { id: 'x', name: 'X' } }],
    });
    expect(parseRecord(text).conversations[0]?.turns).toHaveLength(1);
  });
});

describe('the chat of a document', () => {
  it('says why in its agent menu where the system has no agents', async () => {
    const reason = 'Agents aren’t available on Windows yet.';
    const { chat, claude } = setup(undefined, [], reason);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.el.querySelector<HTMLElement>('.rl-chat-who')!.click();
    // The agent menu hangs in the page's body (#1379).
    expect(document.querySelector('.rl-agent-note')?.textContent).toBe(reason);
    expect(claude.requests).toHaveLength(0);
  });

  it('answers, draws the answer as the agent’s message, and keeps it in the app’s data', async () => {
    const { chat, store } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'When does it ship?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toBe('When does it ship?');
    expect(theirs(chat)[0]?.textContent).toContain('It ships in April.');
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(keptTurns(store)[0]).toMatchObject({
      question: 'When does it ship?',
      answer: 'It ships in April.',
    });
  });

  it('is found again when the document comes back, and goes to the agent with the conversation', async () => {
    const { chat, claude } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'When does it ship?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    // Another document takes the window, and then this one is opened again.
    chat.follow('/repo/other.md', 2, 'other.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.follow('/repo/plan.md', 3, 'plan.md');
    await openFirst(chat);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    send(chat, 'And the tests?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(2));
    const request = claude.requests.at(-1)!;
    expect(request.prompt).toContain('It ships in April.');
    expect(request.prompt).toContain('And the tests?');
    // A conversation's prompt, not a question about a selection.
    expect(request.systemPrompt).toContain('continuing conversation');
  });

  it('keeps one chat for each document', async () => {
    const { chat } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'Q');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    chat.follow('/repo/other.md', 2, 'other.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(theirs(chat)).toHaveLength(0);
  });

  it('goes with its document when Redlines renames it, and with a new document when it is saved', async () => {
    const { chat, store } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'Q');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    await vi.waitFor(() => expect(keptTurns(store)).toHaveLength(1));
    chat.follow('/repo/renamed.md', 1, 'renamed.md');
    await vi.waitFor(() => expect(store.kept.has('/repo/renamed.md')).toBe(true));
    expect(store.kept.has('/repo/plan.md')).toBe(false);
    expect(theirs(chat)).toHaveLength(1);
  });

  it('keeps a question an Ask could not send in its field, unsent, after what is there (#1378)', () => {
    const { chat } = setup();
    const field = chat.el.querySelector<HTMLTextAreaElement>('.rl-chat-field')!;
    chat.keepDraft('What is a lien?');
    expect(field.value).toBe('What is a lien?');
    chat.keepDraft('And the Borrower?');
    expect(field.value).toBe('What is a lien?\n\nAnd the Borrower?');
    expect(theirs(chat)).toHaveLength(0);
  });

  it('keeps nothing for a document with no file until it is saved', async () => {
    const { chat, store } = setup();
    chat.follow(null, 1, 'Untitled');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'Q');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(store.kept.size).toBe(0);
    chat.follow('/repo/new.md', 1, 'new.md');
    await vi.waitFor(() => expect(store.kept.has('/repo/new.md')).toBe(true));
  });

  it('suggests a first question, then the one the agent suggests, and Tab takes it (#1380)', async () => {
    const { chat, store } = setup(answers('It ships in April.\n\n<<next: Who signs off on it?>>'));
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    const box = field(chat);
    expect(box.placeholder).toBe('Summarize this document in a few lines');
    box.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(box.value).toBe('Summarize this document in a few lines');
    send(chat, box.value);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    // The suggestion is the field's, never the answer's, and it is kept with the chat.
    expect(theirs(chat)[0]?.textContent).not.toContain('<<next');
    expect(box.placeholder).toBe('Who signs off on it?');
    expect(keptTurns(store)[0]?.next).toBe('Who signs off on it?');
  });

  it('lists the agent and its models in the picker, and keeps the pick with the chat', async () => {
    const { chat, claude, store } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() =>
      expect(chat.el.querySelector('.rl-chat-who .rl-agent-name')?.textContent).toBe('Claude'),
    );
    chat.el.querySelector<HTMLElement>('.rl-chat-who')!.click();
    const names = (selector: string) =>
      [...document.querySelectorAll(`${selector} .rl-agent-item-name`)].map((e) => e.textContent);
    // The agents, and the agent's models in a submenu on hover (#1379).
    expect(names('.rl-agent-menu:not(.rl-agent-submenu)')).toEqual(['Claude']);
    document.querySelector('.rl-agent-row')!.dispatchEvent(new Event('pointerenter'));
    expect(names('.rl-agent-submenu')).toEqual(['Default', 'Opus', 'Sonnet']);
    [...document.querySelectorAll<HTMLElement>('.rl-agent-model-row')][2]!.click();
    expect(chat.el.querySelector('.rl-chat-who .rl-agent-model')?.textContent).toBe('· Sonnet');
    send(chat, 'Q');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(claude.requests.at(-1)?.model).toBe('sonnet');
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).conversations[0]).toMatchObject({
      agent: 'claude',
      model: 'sonnet',
    });
  });

  it('shows a failure on the live line, and keeps the message as one that got no answer', async () => {
    const { chat, store, claude } = setup(async function* () {
      await Promise.resolve();
      yield { type: 'error', message: 'Claude stopped.' } as const;
    });
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'What is the plan?');
    await vi.waitFor(() =>
      expect(chat.el.querySelector('.rl-chat-live')?.textContent).toContain('Claude stopped.'),
    );
    // The words the person wrote are still in the column, and in the history.
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toBe('What is the plan?');
    const ended = chat.el.querySelector<HTMLElement>('.rl-chat-ended');
    expect(ended?.textContent).toBe('Couldn’t answer: Claude stopped.');
    // Said once: the line says it while it shows, and the history once it is put away.
    expect(ended?.hidden).toBe(true);
    const dismiss = [...chat.el.querySelectorAll<HTMLButtonElement>('.rl-chat-live button')].find(
      (button) => (button.getAttribute('aria-label') ?? button.textContent) === 'Dismiss',
    );
    dismiss?.click();
    await vi.waitFor(() =>
      expect(chat.el.querySelector<HTMLElement>('.rl-chat-ended')?.hidden).toBe(false),
    );
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(keptTurns(store)).toMatchObject([
      { question: 'What is the plan?', answer: 'Claude stopped.', ended: 'failed' },
    ]);
    // It is never sent to an agent as an answer.
    expect(claude.requests).toHaveLength(1);
  });

  it('asks a message that failed again from its Try Again, and the answer follows it (#1878)', async () => {
    let calls = 0;
    const { chat, store, claude } = setup(async function* ({ tools }) {
      await tools.initialize();
      calls++;
      if (calls === 1) {
        yield { type: 'error', message: "Claude can't reach the network.", cause: 'network' };
        return;
      }
      await tools.call('view', {});
      yield { type: 'done', finalText: 'It ships in April.' };
    });
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'When?');
    const again = () =>
      [...chat.el.querySelectorAll<HTMLButtonElement>('.rl-chat-live button')].find(
        (button) => button.textContent === 'Try Again',
      );
    await vi.waitFor(() => expect(again()).toBeDefined());
    again()?.click();
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(claude.requests.map(({ prompt }) => prompt)).toEqual(['When?', 'When?']);
    // The message that failed stays in the history, as failed; the one asked again is answered.
    await vi.waitFor(() =>
      expect(keptTurns(store)).toMatchObject([
        { question: 'When?', ended: 'failed' },
        { question: 'When?', answer: 'It ships in April.' },
      ]),
    );
  });

  it('keeps a message that was stopped, as Stopped, and does not quote it to the agent', async () => {
    const { chat, store, claude } = setup(async function* ({ tools }) {
      await tools.initialize();
      // Never answers: the person stops it.
      await new Promise(() => {});
      yield { type: 'done', finalText: 'never' } as const;
    });
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'A long question');
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    chat.el.querySelector<HTMLElement>('.rl-chat-send')!.click();
    await vi.waitFor(() =>
      expect(chat.el.querySelector('.rl-chat-ended')?.textContent).toBe('Stopped.'),
    );
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toBe('A long question');
    await vi.waitFor(() =>
      expect(keptTurns(store)).toMatchObject([
        { question: 'A long question', answer: 'Stopped.', ended: 'stopped' },
      ]),
    );
  });

  it('does not send on the Return that confirms an input method’s candidate', async () => {
    const { chat, claude } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    field(chat).value = 'に';
    const confirm = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, cancelable: true });
    field(chat).dispatchEvent(confirm);
    expect(claude.requests).toHaveLength(0);
    expect(field(chat).value).toBe('に');
    // A plain Return sends.
    field(chat).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
  });

  it('keeps a history it can not read aside, says so, and starts a new chat', async () => {
    const notices: string[] = [];
    const { chat, store } = setup(undefined, notices);
    await store.write('/repo/plan.md', '{"version":1,"turns":[');
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(store.kept.get('/repo/plan.md#unreadable')).toBe('{"version":1,"turns":[');
    expect(notices).toEqual(['This chat’s history couldn’t be read, so the chat starts anew.']);
    send(chat, 'Q');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    // The old text is still there, beside the new chat.
    expect(store.kept.get('/repo/plan.md#unreadable')).toBe('{"version":1,"turns":[');
  });
});

describe('a message in Markdown', () => {
  const html = (text: string) => renderMarkdown(text).innerHTML;

  it('draws headings, lists, code and emphasis, and shows no mark', () => {
    const out = html(
      '## Plan\n\nIt is **late**, _very_ late, see `x`.\n\n- one\n- two\n\n1. a\n2. b\n\n```\ncode here\n```',
    );
    expect(out).toContain('rl-chat-h');
    expect(out).toContain('<strong>late</strong>');
    expect(out).toContain('<em>very</em>');
    expect(out).toContain('<code>x</code>');
    expect(out).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(out).toContain('<ol><li>a</li><li>b</li></ol>');
    expect(out).toContain('<pre><code>code here</code></pre>');
    for (const raw of ['##', '**', '```']) expect(out).not.toContain(raw);
  });

  it('never makes markup of the agent’s words', () => {
    const out = html('<img src=x onerror=alert(1)> <script>x</script>');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
  });

  it('shows a link’s real address on hover, so that its words can’t hide where it goes', () => {
    const root = renderMarkdown('[https://apple.com](https://evil.example/x)', {
      openLink: () => {},
    });
    expect(root.querySelector('a')?.title).toBe('https://evil.example/x');
  });

  it('links only a web address, and only through the host', () => {
    const open = vi.fn();
    const root = renderMarkdown('[a](https://x.org) [b](javascript:alert(1))', { openLink: open });
    const links = root.querySelectorAll('a');
    expect(links).toHaveLength(1);
    links[0]!.click();
    expect(open).toHaveBeenCalledWith('https://x.org');
    expect(root.textContent).toContain('[b](javascript:alert(1))');
  });

  it('links an address written out, and a file in the project at its line (#1881)', async () => {
    const open = vi.fn();
    const openLink = vi.fn();
    const root = renderMarkdown(
      'See https://x.org/a. And *[the notes](notes.md#L4)*, not `https://x.org/c`.',
      {
        openLink,
        findFile: (path) =>
          Promise.resolve(path === 'notes.md' ? { file: '/p/notes.md', open } : null),
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const links = [...root.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['https://x.org/a', 'the notes']);
    expect(root.textContent).toBe('See https://x.org/a. And the notes, not https://x.org/c.');
    links[1]?.click();
    expect(open).toHaveBeenCalledWith(4);
    links[0]?.click();
    expect(openLink).toHaveBeenCalledWith('https://x.org/a');
  });
});

describe('an Ask’s turn in the chat (#1194)', () => {
  const asked = {
    question: 'What is a lien?',
    answer: 'A lien is a claim on property.',
    agent: { id: 'claude', name: 'Claude' },
    about: 'a first lien on the property',
    conversation: 'a1',
  };

  it('is drawn with the passage it was about, kept, and read by the agent with the next message', async () => {
    const { chat, claude, store } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.addTurn(asked);
    chat.show('a1');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-about-quote')?.textContent).toBe(
      '“a first lien on the property”',
    );
    expect(chat.el.querySelector('.rl-chat-about-label')?.textContent).toBe('Asked about');
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(keptTurns(store)[0]).toMatchObject({
      about: 'a first lien on the property',
      at: expect.any(Number) as number,
    });
    send(chat, 'And a second lien?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(2));
    expect(claude.requests.at(-1)?.prompt).toContain('A lien is a claim on property.');
  });

  it('draws an Ask’s Sources apart from its answer, with no raw list', async () => {
    const { chat } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.addTurn({
      ...asked,
      answer: 'A lien is a claim [1].\n\nSources:\n[1] "a first lien on the property"',
    });
    chat.show('a1');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-md')?.textContent).toBe('A lien is a claim [1].');
    expect(chat.el.querySelector('.rl-chat-source')?.textContent).toBe(
      '[1] “a first lien on the property”',
    );
    expect(chat.el.textContent).not.toContain('Sources:');
  });

  it('waits for the chat to be read when the Ask is answered first', async () => {
    const { chat } = setup();
    chat.addTurn(asked);
    chat.show('a1');
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toBe('What is a lien?');
  });

  it('keeps an empty first question as what it asked, which is to explain the passage', async () => {
    const { chat } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.addTurn({ ...asked, question: '' });
    chat.show('a1');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toContain('Explain this');
  });
});

describe('the chat with an agent that has no toolbox, such as an OpenClaw agent (#1595)', () => {
  /** A chat with Claude and Moby, which has no toolbox, and is the default agent. */
  function withMoby(mobyScript: FakeScript, defaultAgent: string | undefined = 'moby') {
    const relay = fakeRelay();
    const claude = fakeProvider({
      relay,
      script: answers('Claude says.'),
      models: [
        { id: 'opus', name: 'Opus' },
        { id: 'sonnet', name: 'Sonnet' },
      ],
    });
    const moby = fakeProvider({
      relay,
      id: 'moby',
      name: 'Moby',
      readLimit: 'machine',
      toolbox: false,
      script: mobyScript,
    });
    const store = memoryStore();
    const chat = createChat({
      agents: createMacAgents([claude, moby], relay),
      author: { handle: 'ada', name: 'Ada' },
      document: { path: () => '/repo/plan.md', generation: () => 1, read: () => 'Plan' },
      projectRoot: () => Promise.resolve(REPO),
      settings: {
        access: () => 'ask',
        // Each agent was allowed this folder before.
        consent: () => 'folder',
        setConsent: () => {},
      },
      ...(defaultAgent === undefined ? {} : { defaultAgent: () => defaultAgent }),
      store,
      notice: () => {},
    });
    document.body.append(chat.el);
    return { chat, claude, moby, store };
  }
  const mobySays: FakeScript = async function* () {
    await Promise.resolve();
    yield { type: 'done', finalText: 'Moby says it ships in May.' } as const;
  };
  const gatewayDown: FakeScript = async function* () {
    await Promise.resolve();
    yield {
      type: 'error',
      message: 'Moby couldn’t be reached: the Gateway isn’t answering.',
    } as const;
  };
  const from = (chat: { el: HTMLElement }) =>
    [...chat.el.querySelectorAll('.rl-chat-from')].map((one) => one.textContent);
  const failedLine = (chat: { el: HTMLElement }) => chat.el.querySelector('.rl-live-line-failed');
  const instead = (chat: { el: HTMLElement }) =>
    [...chat.el.querySelectorAll<HTMLButtonElement>('.rl-live-line-failed button')].find(
      (one) => one.textContent === 'Ask Claude instead',
    );

  it('is in the agent menu, answers when it is the default, and is named over its answer', async () => {
    const { chat, moby, claude } = withMoby(mobySays);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    await vi.waitFor(() =>
      expect(chat.el.querySelector('.rl-chat-who .rl-agent-name')?.textContent).toBe('Moby'),
    );
    chat.el.querySelector<HTMLElement>('.rl-chat-who')!.click();
    // The menu hangs in the page's body: this chat's is the last of them.
    const lists = [...document.querySelectorAll('.rl-agent-menu:not(.rl-agent-submenu)')];
    const rows = [...lists.at(-1)!.querySelectorAll('.rl-agent-row')].map((row) => row.textContent);
    expect(rows).toEqual(['Claude', 'MobyDefault']);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));

    send(chat, 'When does it ship?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(theirs(chat)[0]?.textContent).toContain('Moby says it ships in May.');
    expect(from(chat)).toEqual(['Moby']);
    expect(claude.requests).toHaveLength(0);
    // It is sent the document in its prompt, and the words of a conversation.
    const request = moby.requests[0]!;
    expect(request.prompt).toContain('----- document -----');
    expect(request.prompt).toContain('Plan');
    expect(request.systemPrompt).toContain('This is a continuing conversation');
    expect(request.systemPrompt).toContain("You have no tools of Redlines'");
  });

  it('says so when its Gateway is down, and asks Claude only when the person says so', async () => {
    const { chat, claude, moby, store } = withMoby(gatewayDown);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    send(chat, 'When does it ship?');
    await vi.waitFor(() => expect(instead(chat)).toBeDefined());
    expect(failedLine(chat)?.textContent).toContain('Moby couldn’t be reached');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(claude.requests).toHaveLength(0);
    // The message that got no answer stays in the history, as it does for any failure.
    await vi.waitFor(() => expect(keptTurns(store)).toHaveLength(1));

    instead(chat)?.click();
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(theirs(chat)[0]?.textContent).toContain('Claude says.');
    expect(from(chat)).toEqual(['Claude']);
    expect(claude.requests).toHaveLength(1);
    expect(claude.requests[0]?.prompt).toBe('When does it ship?');
    expect(moby.requests).toHaveLength(1);
    expect(failedLine(chat)).toBeNull();
    // Both messages are in the history: the one that failed, and the one that was answered.
    await vi.waitFor(() => {
      const turns = keptTurns(store);
      expect(turns.map(({ ended, agent }) => [agent.id, ended])).toEqual([
        ['moby', 'failed'],
        ['claude', undefined],
      ]);
    });
  });
});

describe('the agent a document’s chat was given (#1595)', () => {
  it('is none until the person picks one, is the pick after, and is each document’s own', async () => {
    const { chat } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(chat.pickedAgent()).toBeUndefined();
    // The agents are known once the button names the one that answers.
    await vi.waitFor(() =>
      expect(chat.el.querySelector('.rl-chat-who .rl-agent-name')?.textContent).toBe('Claude'),
    );
    chat.el.querySelector<HTMLElement>('.rl-chat-who')!.click();
    const lists = [...document.querySelectorAll('.rl-agent-menu:not(.rl-agent-submenu)')];
    const row = [...lists.at(-1)!.querySelectorAll<HTMLElement>('.rl-agent-row')].find(
      (one) => one.textContent === 'Claude',
    )!;
    row.click();
    expect(chat.pickedAgent()).toBe('claude');
    // The pick is kept with the conversation the first message makes.
    send(chat, 'Hello');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    // Another document has none of its own.
    chat.follow('/repo/other.md', 2, 'other.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(chat.pickedAgent()).toBeUndefined();
    // And the conversation's is found again when it comes back and is opened.
    chat.follow('/repo/plan.md', 3, 'plan.md');
    await openFirst(chat);
    await vi.waitFor(() => expect(chat.pickedAgent()).toBe('claude'));
  });
});

describe('the changes an Ask suggested, in the chat (#1593)', () => {
  const REPLACE: AskChange = {
    ids: ['p5m3'],
    kind: 'replace',
    old: 'after the security review',
    new: 'once security signs off',
  };
  const INSERT: AskChange = { ids: ['q4k2'], kind: 'insert', old: '', new: ', in full' };
  const DELETE: AskChange = { ids: ['r7t2'], kind: 'delete', old: 'very ', new: '' };
  const turn = (changes: readonly AskChange[], id = 't1') => ({
    question: 'Can you tighten this?',
    answer: 'Shorter, and it keeps the date.',
    agent: { id: 'claude', name: 'Claude' },
    about: 'The rollout to all customers',
    id,
    changes,
  });

  /** A tracker that says what the test tells it, and what was shown. */
  function fakeTracker() {
    const states = new Map<string, { state: ChangeState; color: number }>();
    const listeners = new Set<() => void>();
    const shown: AskChange[] = [];
    const tracker: ChangeTracker = {
      stateOf: (change) => states.get(change.ids[0] ?? '') ?? { state: 'gone', color: 0 },
      show: (change) => {
        shown.push(change);
        return states.get(change.ids[0] ?? '')?.state === 'pending';
      },
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      destroy: () => listeners.clear(),
    };
    return {
      tracker,
      shown,
      /** Says what became of the change `id`, and that something changed. */
      set(id: string, state: ChangeState, color = 2) {
        states.set(id, { state, color });
        for (const listener of [...listeners]) listener();
      },
      /** Says it without telling the chat. */
      quietly(id: string, state: ChangeState, color = 2) {
        states.set(id, { state, color });
      },
    };
  }

  /** The lines of changes, one an answer. */
  const lines = (chat: { el: HTMLElement }) => [
    ...chat.el.querySelectorAll<HTMLElement>('.rl-chat-change-line'),
  ];
  const said = (chat: { el: HTMLElement }) => lines(chat).map((line) => line.textContent);
  const showOf = (chat: { el: HTMLElement }) =>
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-change-line button');

  async function opened(changes: readonly AskChange[], tracker?: ReturnType<typeof fakeTracker>) {
    const made = setup(undefined, [], undefined, tracker?.tracker);
    made.chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(made.chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    made.chat.addTurn(turn(changes));
    made.chat.show('t1');
    await vi.waitFor(() => expect(theirs(made.chat)).toHaveLength(1));
    return made;
  }

  it('says in one quiet line under the answer who changed the text, with Show (#1880)', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat } = await opened([REPLACE], fake);
    expect(said(chat)).toEqual(['Claude changed the text · Show']);
    // No card of the change: its words, its kind and Accept and Reject are the margin's.
    expect(chat.el.querySelector('.rl-chat-change, del, ins')).toBeNull();
    // It comes after the answer, in the agent's message, before its hover row.
    const message = theirs(chat)[0]!;
    const order = [...message.children].map((child) => child.className);
    expect(order.indexOf('rl-chat-md')).toBeLessThan(order.indexOf('rl-chat-changes'));
    expect(order.indexOf('rl-chat-changes')).toBeLessThan(order.indexOf('rl-chat-hover'));
  });

  it('counts several changes in one line, and says how many are left to decide', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'pending');
    fake.quietly('r7t2', 'pending');
    const { chat } = await opened([REPLACE, INSERT, DELETE], fake);
    expect(said(chat)).toEqual(['Claude made 3 changes · Show']);
    fake.set('q4k2', 'accepted');
    expect(said(chat)).toEqual(['2 of Claude’s 3 changes are undecided · Show']);
    fake.set('p5m3', 'rejected');
    fake.set('r7t2', 'accepted');
    expect(said(chat)).toEqual(['Of Claude’s 3 changes, 2 accepted, 1 rejected']);
    expect(showOf(chat)).toBeNull();
  });

  it('says what became of one change, in place, when the tracker says something changed', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat } = await opened([REPLACE], fake);
    const box = chat.el.querySelector('.rl-chat-changes');
    fake.set('p5m3', 'accepted');
    expect(chat.el.querySelector('.rl-chat-changes')).toBe(box);
    expect(said(chat)).toEqual(['Claude’s change was accepted']);
    fake.set('p5m3', 'rejected');
    expect(said(chat)).toEqual(['Claude’s change was rejected']);
    fake.set('p5m3', 'pending');
    expect(said(chat)).toEqual(['Claude changed the text · Show']);
    expect(box?.getAttribute('aria-live')).toBe('polite');
  });

  it('leaves the live line alone for an edit that changes nothing it says, so it is read once (review of #2016)', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat } = await opened([REPLACE], fake);
    const box = chat.el.querySelector<HTMLElement>('.rl-chat-changes')!;
    expect(box.getAttribute('aria-live')).toBe('polite');
    const changed: MutationRecord[] = [];
    const watch = new MutationObserver((records) => changed.push(...records));
    watch.observe(box, { childList: true, subtree: true, characterData: true, attributes: true });
    // The tracker tells of every edit, as it does of each keystroke: the state stays the same.
    fake.set('p5m3', 'pending');
    fake.set('p5m3', 'pending');
    fake.set('p5m3', 'pending');
    await new Promise((resolve) => setTimeout(resolve, 0));
    changed.push(...watch.takeRecords());
    expect(changed).toHaveLength(0);
    // A decision changes what it says: then it is drawn again.
    fake.set('p5m3', 'accepted');
    await new Promise((resolve) => setTimeout(resolve, 0));
    changed.push(...watch.takeRecords());
    watch.disconnect();
    expect(changed.length).toBeGreaterThan(0);
    expect(said(chat)).toEqual(['Claude’s change was accepted']);
  });

  it('says a change is no longer in the text when its marks are gone and no one was seen to decide it', async () => {
    const { chat } = await opened([REPLACE], fakeTracker());
    expect(said(chat)).toEqual(['Claude’s change is no longer in the text']);
  });

  it('names the agent that made the changes', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const made = setup(undefined, [], undefined, fake.tracker);
    made.chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(made.chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    made.chat.addTurn({ ...turn([REPLACE]), agent: { id: 'codex', name: 'Codex' } });
    made.chat.show('t1');
    await vi.waitFor(() => expect(said(made.chat)).toEqual(['Codex changed the text · Show']));
  });

  it('shows the next undecided change in the text with each press of Show, going round', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'accepted');
    fake.quietly('r7t2', 'pending');
    const { chat } = await opened([REPLACE, INSERT, DELETE], fake);
    showOf(chat)?.click();
    showOf(chat)?.click();
    showOf(chat)?.click();
    expect(fake.shown).toEqual([REPLACE, DELETE, REPLACE]);
  });

  it('keeps what became of a change in the record, and clears it when Undo makes the change pending again', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat, store } = await opened([REPLACE], fake);
    const kept = () => keptTurns(store)[0]?.changes?.[0]?.state;
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(kept()).toBeUndefined();
    fake.set('p5m3', 'accepted');
    await vi.waitFor(() => expect(kept()).toBe('accepted'));
    fake.set('p5m3', 'rejected');
    await vi.waitFor(() => expect(kept()).toBe('rejected'));
    // A change that is gone, or pending, is not kept as decided.
    fake.set('p5m3', 'pending');
    await vi.waitFor(() => expect(kept()).toBeUndefined());
    expect(lines(chat)).toHaveLength(1);
  });

  it('says what was kept of the changes when the tracker no longer knows them, as after the app was closed', async () => {
    const store = memoryStore();
    await store.write(
      '/repo/plan.md',
      recordText({
        version: 2,
        conversations: [
          {
            id: 'c1',
            title: '',
            created: 1,
            updated: 1,
            turns: [
              turn([{ ...REPLACE, state: 'accepted' }, { ...INSERT, state: 'rejected' }, DELETE]),
            ],
          },
        ],
      }),
    );
    const relay = fakeRelay();
    const found = createMacAgents([fakeProvider({ relay, script: answers('x') })], relay);
    const fake = fakeTracker();
    const chat = createChat({
      agents: found,
      author: { handle: 'ada', name: 'Ada' },
      document: { path: () => '/repo/plan.md', generation: () => 1, read: () => 'Plan' },
      projectRoot: () => Promise.resolve(REPO),
      settings: { access: () => 'ask', consent: () => undefined, setConsent: () => {} },
      store,
      notice: () => {},
      changes: fake.tracker,
    });
    document.body.append(chat.el);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-row-main')).not.toBeNull());
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-row-main')!.click();
    await vi.waitFor(() => expect(lines(chat)).toHaveLength(1));
    expect(said(chat)).toEqual([
      'Of Claude’s 3 changes, 1 accepted, 1 rejected, 1 no longer in the text',
    ]);
    chat.destroy();
  });

  it('puts a turn that is told again, with more changes, in the place of the first telling', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'pending');
    const { chat, store } = await opened([REPLACE], fake);
    chat.addTurn(turn([REPLACE, INSERT]));
    await vi.waitFor(() => expect(said(chat)).toEqual(['Claude made 2 changes · Show']));
    expect(theirs(chat)).toHaveLength(1);
    await vi.waitFor(() => expect(keptTurns(store)).toHaveLength(1));
    const [kept] = keptTurns(store);
    expect(kept?.changes).toHaveLength(2);
    // It keeps the time of its first telling.
    expect(kept?.at).toEqual(expect.any(Number));
  });

  it('draws the agent’s name as text, whatever it is', async () => {
    const made = setup(undefined, [], undefined, fakeTracker().tracker);
    made.chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(made.chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    made.chat.addTurn({
      ...turn([REPLACE]),
      agent: { id: 'x', name: '<img src=x onerror=alert(1)>' },
    });
    made.chat.show('t1');
    await vi.waitFor(() => expect(lines(made.chat)).toHaveLength(1));
    expect(made.chat.el.querySelector('.rl-chat-changes img')).toBeNull();
  });

  it('draws no line for a turn with no changes, and a line with no Show where there is no tracker', async () => {
    const { chat } = await opened([]);
    expect(lines(chat)).toHaveLength(0);
    const without = await opened([REPLACE]);
    expect(said(without.chat)).toEqual(['Claude changed the text']);
    expect(showOf(without.chat)).toBeNull();
  });
});

describe('the conversations of a document (#1592)', () => {
  const turn = (question: string, answer = 'An answer.', at = 1_000) => ({
    question,
    answer,
    agent: { id: 'claude', name: 'Claude' },
    at,
  });
  const conversation = (id: string, title: string, turns: ReturnType<typeof turn>[]) => ({
    id,
    title,
    turns,
    created: turns[0]?.at ?? 0,
    updated: turns.at(-1)?.at ?? 0,
  });

  /** A chat on /repo/plan.md, with `conversations` already kept for it. */
  async function opened(conversations: ReturnType<typeof conversation>[] = []) {
    const made = setup();
    if (conversations.length > 0) {
      await made.store.write('/repo/plan.md', recordText({ version: 2, conversations }));
    }
    made.chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() =>
      expect(list(made.chat) ?? made.chat.el.querySelector('.rl-chat-empty')).not.toBeNull(),
    );
    return made;
  }
  const rows = (chat: { el: HTMLElement }) => [
    ...chat.el.querySelectorAll<HTMLElement>('.rl-chat-row'),
  ];
  const titles = (chat: { el: HTMLElement }) =>
    rows(chat).map((row) => row.querySelector('.rl-chat-row-title')?.textContent);
  /** The list, when it is what the panel shows. */
  const list = (chat: { el: HTMLElement }) => {
    const found = chat.el.querySelector<HTMLElement>('.rl-chat-list');
    return found && !found.hidden ? found : null;
  };
  /** Whether the composer is what the panel shows. */
  const composing = (chat: { el: HTMLElement }) =>
    chat.el.querySelector<HTMLElement>('.rl-chat-composer')?.hidden === false;
  const named = (chat: { el: HTMLElement }, text: string) =>
    [...chat.el.querySelectorAll<HTMLButtonElement>('button')].find(
      (found) => found.textContent?.trim() === text,
    );
  const kept = (store: { kept: ReadonlyMap<string, string> }) =>
    parseRecord(store.kept.get('/repo/plan.md') ?? null).conversations;
  const chosen = (chat: { el: HTMLElement }, at: number) => {
    rows(chat)[at]!.querySelector<HTMLButtonElement>('.rl-chat-row-main')!.click();
  };

  it('opens a document with no chats at a new one: the composer, and no list', async () => {
    const { chat } = await opened();
    expect(list(chat)).toBeNull();
    expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull();
    expect(composing(chat)).toBe(true);
  });

  it('opens a document with chats at the list, newest first, each with its title, agent and time', async () => {
    const { chat } = await opened([
      conversation('c1', '', [turn('Is the June date clear?', 'Mostly.', 1_000)]),
      conversation('c2', 'Risks, tightened', [turn('Tighten the Risks section', 'Done.', 2_000)]),
    ]);
    expect(list(chat)).not.toBeNull();
    expect(composing(chat)).toBe(false);
    // The newest first, by its name, else its first question.
    expect(titles(chat)).toEqual(['Risks, tightened', 'Is the June date clear?']);
    expect(rows(chat)[0]?.querySelector('.rl-chat-row-meta')?.textContent).toMatch(/^Claude · /);
    expect(chat.el.querySelector('.rl-chat-privacy')?.textContent).toBe(
      'Kept on this Mac, for you alone.',
    );
  });

  it('opens a conversation from its row, with its turns and a way back to the list', async () => {
    const { chat } = await opened([
      conversation('c1', '', [turn('Is the June date clear?', 'Mostly. June 10.', 1_000)]),
      conversation('c2', '', [turn('Who signs off?', 'Design.', 2_000)]),
    ]);
    chosen(chat, 1);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(list(chat)).toBeNull();
    expect(chat.el.querySelector('.rl-chat-head-title')?.textContent).toBe(
      'Is the June date clear?',
    );
    expect(chat.el.querySelector('.rl-chat-head-meta')?.textContent).toMatch(/^Claude · /);
    expect(chat.el.querySelector('.rl-chat-md')?.textContent).toContain('Mostly. June 10.');
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-back')!.click();
    expect(titles(chat)).toHaveLength(2);
    expect(composing(chat)).toBe(false);
  });

  it('starts a new chat from New Chat, which is a conversation once its first message is sent, named by it', async () => {
    const { chat, store } = await opened([conversation('c1', '', [turn('Who signs off?')])]);
    named(chat, 'New Chat')!.click();
    expect(list(chat)).toBeNull();
    expect(theirs(chat)).toHaveLength(0);
    send(chat, 'What does the timeline say?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    await vi.waitFor(() => expect(kept(store)).toHaveLength(2));
    expect(kept(store).map((one) => one.turns[0]?.question)).toContain(
      'What does the timeline say?',
    );
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-back')!.click();
    // The one just used is first.
    expect(titles(chat)[0]).toBe('What does the timeline say?');
  });

  it('keeps a follow-up in the conversation it was asked in, and no other', async () => {
    const { chat, store } = await opened([conversation('c1', '', [turn('Who signs off?')])]);
    chosen(chat, 0);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    send(chat, 'And for the beta?');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(2));
    await vi.waitFor(() => expect(kept(store)[0]?.turns).toHaveLength(2));
    expect(kept(store)).toHaveLength(1);
  });

  it('searches the titles and the words of the conversations, and says when none matches', async () => {
    const { chat } = await opened([
      conversation('c1', '', [turn('Is the June date clear?', 'Mostly.')]),
      conversation('c2', '', [
        turn('Who signs off?', 'Design and support sign off on the release notes.'),
      ]),
      conversation('c3', 'Risks', [turn('Tighten this', 'Done.')]),
    ]);
    const box = chat.el.querySelector<HTMLInputElement>('.rl-chat-search input')!;
    const type = (text: string) => {
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };
    type('june');
    expect(titles(chat)).toEqual(['Is the June date clear?']);
    // The words of an answer count, and case does not.
    type('RELEASE NOTES');
    expect(titles(chat)).toEqual(['Who signs off?']);
    type('risks');
    expect(titles(chat)).toEqual(['Risks']);
    type('nothing like it');
    expect(rows(chat)).toHaveLength(0);
    expect(chat.el.querySelector('.rl-chat-none')?.textContent).toBe(
      'No chats match “nothing like it”.',
    );
    type('');
    expect(rows(chat)).toHaveLength(3);
    expect(box.getAttribute('aria-label')).toBe('Search chats');
  });

  it('renames a conversation from its ⋯ menu, and keeps the name', async () => {
    const { chat, store } = await opened([
      conversation('c1', '', [turn('Is the June date clear?')]),
    ]);
    rows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    named(chat, 'Rename')!.click();
    const box = chat.el.querySelector<HTMLInputElement>('.rl-chat-rename')!;
    expect(box.value).toBe('Is the June date clear?');
    box.value = 'The June date';
    box.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(titles(chat)).toEqual(['The June date']);
    await vi.waitFor(() => expect(kept(store)[0]?.title).toBe('The June date'));
    // Escape leaves the name as it was, and an empty name gives the first question back.
    rows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    named(chat, 'Rename')!.click();
    const again = chat.el.querySelector<HTMLInputElement>('.rl-chat-rename')!;
    again.value = 'Something else';
    again.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(titles(chat)).toEqual(['The June date']);
    rows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    named(chat, 'Rename')!.click();
    const empty = chat.el.querySelector<HTMLInputElement>('.rl-chat-rename')!;
    empty.value = '  ';
    empty.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(titles(chat)).toEqual(['Is the June date clear?']);
  });

  it('asks before it deletes a conversation, and deletes it, and the open one goes back to the list', async () => {
    const { chat, store } = await opened([
      conversation('c1', '', [turn('Is the June date clear?', 'Mostly.', 1_000)]),
      conversation('c2', '', [turn('Who signs off?', 'Design.', 2_000)]),
    ]);
    rows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    named(chat, 'Delete…')!.click();
    expect(chat.el.querySelector('.rl-chat-confirm-text')?.textContent).toBe(
      'Delete this chat? It can’t be undone.',
    );
    expect(chat.el.querySelector('.rl-chat-confirm-title')?.textContent).toBe('“Who signs off?”');
    named(chat, 'Cancel')!.click();
    expect(rows(chat)).toHaveLength(2);
    rows(chat)[0]!.querySelector<HTMLButtonElement>('.rl-chat-row-more')!.click();
    named(chat, 'Delete…')!.click();
    named(chat, 'Delete')!.click();
    expect(titles(chat)).toEqual(['Is the June date clear?']);
    await vi.waitFor(() => expect(kept(store)).toHaveLength(1));
    // From the open conversation's own menu.
    chosen(chat, 0);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    chat.el.querySelector<HTMLButtonElement>('.rl-chat-head-more')!.click();
    named(chat, 'Delete…')!.click();
    named(chat, 'Delete')!.click();
    expect(list(chat) ?? chat.el.querySelector('.rl-chat-empty')).not.toBeNull();
    await vi.waitFor(() => expect(kept(store)).toHaveLength(0));
  });

  it('shows the list, not an untouched new chat, once an Ask has made a conversation, and leaves a chat being typed alone', async () => {
    const { chat, store } = await opened();
    expect(composing(chat)).toBe(true);
    chat.addTurn({
      ...turn('Tighten this', 'Shorter.'),
      about: 'The rollout',
      conversation: 'ask-1',
    });
    await vi.waitFor(() => expect(list(chat)).not.toBeNull());
    expect(titles(chat)).toEqual(['Tighten this']);
    // A new chat with words in its field stays as it is: the person is writing.
    named(chat, 'New Chat')!.click();
    field(chat).value = 'A question I am typing';
    field(chat).dispatchEvent(new Event('input', { bubbles: true }));
    chat.addTurn({ ...turn('Another', 'Yes.', 2_000), conversation: 'ask-2' });
    await vi.waitFor(() => expect(kept(store)).toHaveLength(2));
    expect(list(chat)).toBeNull();
    expect(field(chat).value).toBe('A question I am typing');
  });

  it('puts the turns of one Ask in one conversation of its own, and opens it when asked to', async () => {
    const { chat, store } = await opened([conversation('c1', '', [turn('Who signs off?')])]);
    const asked = {
      ...turn('Tighten this', 'Shorter.'),
      about: 'The rollout',
      conversation: 'ask-1',
    };
    chat.addTurn(asked);
    chat.addTurn({
      ...turn('And the date?', 'June 10.', 3_000),
      about: 'The rollout',
      conversation: 'ask-1',
    });
    await vi.waitFor(() => expect(kept(store)).toHaveLength(2));
    const ask = kept(store).find((one) => one.id === 'ask-1');
    expect(ask?.turns.map((one) => one.question)).toEqual(['Tighten this', 'And the date?']);
    expect(titles(chat)).toContain('Tighten this');
    chat.show('ask-1');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(2));
    expect(chat.el.querySelector('.rl-chat-head-title')?.textContent).toBe('Tighten this');
    // A turn for the open conversation appears in it as it comes.
    chat.addTurn({ ...turn('One more', 'Yes.', 4_000), conversation: 'ask-1' });
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(3));
  });
});
