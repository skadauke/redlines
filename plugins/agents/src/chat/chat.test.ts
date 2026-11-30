// @vitest-environment happy-dom
import type { ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay, type FakeScript } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import type { AskChange } from '../ask/changes.ts';
import type { ChangeState, ChangeTracker } from '../ask/decisions.ts';
import { createChat } from './index.ts';
import { memoryStore, parseRecord, recordText } from './history.ts';
import { renderMarkdown } from './markdown.ts';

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
    settings: { defaultScope: () => 'document', consent: () => undefined, setConsent: () => {} },
    store,
    notice: (message) => notices.push(message),
    ...(changes ? { changes } : {}),
  });
  document.body.append(chat.el);
  return { chat, claude, store, generation };
}

const field = (chat: { el: HTMLElement }) => chat.el.querySelector('textarea')!;
const send = (chat: { el: HTMLElement }, text: string) => {
  field(chat).value = text;
  chat.el
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
};
const theirs = (chat: { el: HTMLElement }) => [...chat.el.querySelectorAll('.rl-chat-theirs')];

describe('a record', () => {
  it('reads what it wrote, and an empty chat from anything else', () => {
    const record = {
      version: 1 as const,
      agent: 'claude',
      model: 'opus',
      turns: [{ question: 'Q', answer: 'A', agent: { id: 'claude', name: 'Claude' }, at: 5 }],
    };
    expect(parseRecord(recordText(record))).toEqual(record);
    for (const bad of [null, '', 'not json', '[]', '{"version":2,"turns":[]}', '{"version":1}']) {
      expect(parseRecord(bad)).toEqual({ version: 1, turns: [] });
    }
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
    const record = { version: 1 as const, turns: [turn] };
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
    const [turn] = parseRecord(text).turns;
    // Only the last is one, and its state, which is none of the two, is not kept.
    expect(turn?.changes).toEqual([{ ids: ['p5m3'], kind: 'replace', old: 'a', new: 'b' }]);
  });

  it('drops a turn that is not one', () => {
    const text = JSON.stringify({
      version: 1,
      turns: [{ question: 1 }, null, { question: 'q', answer: 'a', agent: { id: 'x', name: 'X' } }],
    });
    expect(parseRecord(text).turns).toHaveLength(1);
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
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns[0]).toMatchObject({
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
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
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
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns[0]?.next).toBe(
      'Who signs off on it?',
    );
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
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null)).toMatchObject({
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
    expect(chat.el.querySelector('.rl-chat-ended')?.textContent).toBe(
      'Couldn’t answer: Claude stopped.',
    );
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns).toMatchObject([
      { question: 'What is the plan?', answer: 'Claude stopped.', ended: 'failed' },
    ]);
    // It is never sent to an agent as an answer.
    expect(claude.requests).toHaveLength(1);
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
      expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns).toMatchObject([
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
});

describe('an Ask’s turn in the chat (#1194)', () => {
  const asked = {
    question: 'What is a lien?',
    answer: 'A lien is a claim on property.',
    agent: { id: 'claude', name: 'Claude' },
    about: 'a first lien on the property',
  };

  it('is drawn with the passage it was about, kept, and read by the agent with the next message', async () => {
    const { chat, claude, store } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.addTurn(asked);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-about-quote')?.textContent).toBe(
      '“a first lien on the property”',
    );
    expect(chat.el.querySelector('.rl-chat-about-label')?.textContent).toBe('Asked about');
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns[0]).toMatchObject({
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
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toBe('What is a lien?');
  });

  it('keeps an empty first question as what it asked, which is to explain the passage', async () => {
    const { chat } = setup();
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    chat.addTurn({ ...asked, question: '' });
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    expect(chat.el.querySelector('.rl-chat-bubble')?.textContent).toContain('Explain this');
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

  const cards = (chat: { el: HTMLElement }) => [
    ...chat.el.querySelectorAll<HTMLElement>('.rl-chat-change'),
  ];
  const label = (card: HTMLElement, name: string) =>
    card.querySelector(`.rl-chat-change-${name}`)?.textContent;

  async function opened(changes: readonly AskChange[], tracker?: ReturnType<typeof fakeTracker>) {
    const made = setup(undefined, [], undefined, tracker?.tracker);
    made.chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(made.chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    made.chat.addTurn(turn(changes));
    await vi.waitFor(() => expect(theirs(made.chat)).toHaveLength(1));
    return made;
  }

  it('draws each change under the answer: what it did, its words, and what became of it', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'accepted');
    fake.quietly('r7t2', 'rejected');
    const { chat } = await opened([REPLACE, INSERT, DELETE], fake);
    const found = cards(chat);
    expect(found).toHaveLength(3);
    expect(found.map((card) => label(card, 'kind'))).toEqual(['Replaced', 'Inserted', 'Deleted']);
    expect(found.map((card) => label(card, 'state'))).toEqual(['Pending', 'Accepted', 'Rejected']);
    expect(found.map((card) => card.dataset['state'])).toEqual(['pending', 'accepted', 'rejected']);
    expect(found[0]?.querySelector('del.rl-chat-change-old')?.textContent).toBe(
      'after the security review',
    );
    expect(found[0]?.querySelector('ins.rl-chat-change-new')?.textContent).toBe(
      'once security signs off',
    );
    // An insertion has no old words, nor a deletion new ones, and no arrow between none.
    expect(found[1]?.querySelector('del')).toBeNull();
    expect(found[1]?.querySelector('ins')?.textContent).toBe(', in full');
    expect(found[2]?.querySelector('ins')).toBeNull();
    expect(found[2]?.querySelector('del')?.textContent).toBe('very ');
    expect(found[1]?.textContent).not.toContain('→');
    // They come after the answer, in the agent's message, before its hover row.
    const message = theirs(chat)[0]!;
    const order = [...message.children].map((child) => child.className);
    expect(order.indexOf('rl-chat-md')).toBeLessThan(
      order.findIndex((c) => c.includes('rl-chat-change')),
    );
    expect(order.findIndex((c) => c.includes('rl-chat-change'))).toBeLessThan(
      order.indexOf('rl-chat-hover'),
    );
  });

  it('says Not in the text for a change whose marks are gone and that no one was seen to decide', async () => {
    const fake = fakeTracker();
    const { chat } = await opened([REPLACE], fake);
    expect(label(cards(chat)[0]!, 'state')).toBe('Not in the text');
    expect(cards(chat)[0]?.dataset['state']).toBe('gone');
  });

  it('draws the same cards again, in place, when the tracker says something changed', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat } = await opened([REPLACE], fake);
    const [card] = cards(chat);
    fake.set('p5m3', 'accepted');
    expect(cards(chat)[0]).toBe(card);
    expect(label(card!, 'state')).toBe('Accepted');
    expect(card?.dataset['state']).toBe('accepted');
    fake.set('p5m3', 'rejected');
    expect(label(card!, 'state')).toBe('Rejected');
    fake.set('p5m3', 'pending');
    expect(label(card!, 'state')).toBe('Pending');
    // A screen reader is told what it is and what became of it.
    expect(card?.getAttribute('aria-label')).toMatch(/Replaced.*Pending/);
  });

  it('draws the new words in the color the document gave the agent, and gray where it is not known', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending', 3);
    fake.quietly('q4k2', 'pending', 0);
    const { chat } = await opened([REPLACE, INSERT], fake);
    const [first, second] = cards(chat);
    expect(first?.style.getPropertyValue('--rl-change-color')).toBe('var(--rl-author-3)');
    expect(second?.style.getPropertyValue('--rl-change-color')).toBe('');
  });

  it('shows a pending change in the text when its card is clicked, and does nothing for the others', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'accepted');
    const { chat } = await opened([REPLACE, INSERT], fake);
    const [pending, decided] = cards(chat);
    decided?.click();
    expect(fake.shown).toEqual([]);
    pending?.click();
    expect(fake.shown).toEqual([REPLACE]);
    expect(pending?.getAttribute('aria-disabled')).toBeNull();
    expect(decided?.getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps what became of a change in the record, and clears it when Undo makes the change pending again', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat, store } = await opened([REPLACE], fake);
    const kept = () =>
      parseRecord(store.kept.get('/repo/plan.md') ?? null).turns[0]?.changes?.[0]?.state;
    await vi.waitFor(() => expect(store.kept.has('/repo/plan.md')).toBe(true));
    expect(kept()).toBeUndefined();
    fake.set('p5m3', 'accepted');
    await vi.waitFor(() => expect(kept()).toBe('accepted'));
    fake.set('p5m3', 'rejected');
    await vi.waitFor(() => expect(kept()).toBe('rejected'));
    // A change that is gone, or pending, is not kept as decided.
    fake.set('p5m3', 'pending');
    await vi.waitFor(() => expect(kept()).toBeUndefined());
    expect(chat.el.querySelectorAll('.rl-chat-change')).toHaveLength(1);
  });

  it('says what was kept of a change when the tracker no longer knows it, as after the app was closed', async () => {
    const store = memoryStore();
    await store.write(
      '/repo/plan.md',
      recordText({
        version: 1,
        turns: [
          turn([{ ...REPLACE, state: 'accepted' }, { ...INSERT, state: 'rejected' }, DELETE]),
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
      settings: { defaultScope: () => 'document', consent: () => undefined, setConsent: () => {} },
      store,
      notice: () => {},
      changes: fake.tracker,
    });
    document.body.append(chat.el);
    chat.follow('/repo/plan.md', 1, 'plan.md');
    await vi.waitFor(() => expect(cards(chat)).toHaveLength(3));
    expect(cards(chat).map((card) => label(card, 'state'))).toEqual([
      'Accepted',
      'Rejected',
      'Not in the text',
    ]);
    chat.destroy();
  });

  it('puts a turn that is told again, with more changes, in the place of the first telling', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    fake.quietly('q4k2', 'pending');
    const { chat, store } = await opened([REPLACE], fake);
    chat.addTurn(turn([REPLACE, INSERT]));
    await vi.waitFor(() => expect(cards(chat)).toHaveLength(2));
    expect(theirs(chat)).toHaveLength(1);
    await vi.waitFor(() =>
      expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns).toHaveLength(1),
    );
    const [kept] = parseRecord(store.kept.get('/repo/plan.md') ?? null).turns;
    expect(kept?.changes).toHaveLength(2);
    // It keeps the time of its first telling.
    expect(kept?.at).toEqual(expect.any(Number));
  });

  it('draws the words of the cards as text, whatever the agent wrote in them', async () => {
    const fake = fakeTracker();
    fake.quietly('p5m3', 'pending');
    const { chat } = await opened(
      [{ ...REPLACE, old: '<img src=x onerror=alert(1)>', new: '<b>bold</b>' }],
      fake,
    );
    expect(chat.el.querySelector('.rl-chat-change img')).toBeNull();
    expect(chat.el.querySelector('.rl-chat-change b')).toBeNull();
    expect(chat.el.querySelector('.rl-chat-change-new')?.textContent).toBe('<b>bold</b>');
  });

  it('draws no card, and no state, for a turn with no changes, and cards with no state where there is no tracker', async () => {
    const { chat } = await opened([]);
    expect(cards(chat)).toHaveLength(0);
    const without = await opened([REPLACE]);
    expect(cards(without.chat).length).toBeGreaterThan(0);
    expect(without.chat.el.querySelector('.rl-chat-change-state')).toBeNull();
  });
});
