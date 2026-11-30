// @vitest-environment happy-dom
import type { ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay, type FakeScript } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import { createChat } from './index.ts';
import { TAB_HINT } from '../field.ts';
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
    expect(box.placeholder).toBe(`Summarize this document in a few lines${TAB_HINT}`);
    box.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    );
    expect(box.value).toBe('Summarize this document in a few lines');
    send(chat, box.value);
    await vi.waitFor(() => expect(theirs(chat)).toHaveLength(1));
    // The suggestion is the field's, never the answer's, and it is kept with the chat.
    expect(theirs(chat)[0]?.textContent).not.toContain('<<next');
    expect(box.placeholder).toBe(`Who signs off on it?${TAB_HINT}`);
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
        defaultScope: () => 'folder',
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
    await vi.waitFor(() =>
      expect(parseRecord(store.kept.get('/repo/plan.md') ?? null).turns).toHaveLength(1),
    );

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
      const turns = parseRecord(store.kept.get('/repo/plan.md') ?? null).turns;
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
    // Another document has none of its own.
    chat.follow('/repo/other.md', 2, 'other.md');
    await vi.waitFor(() => expect(chat.el.querySelector('.rl-chat-empty')).not.toBeNull());
    expect(chat.pickedAgent()).toBeUndefined();
    // And this one's is found again when it comes back.
    chat.follow('/repo/plan.md', 3, 'plan.md');
    await vi.waitFor(() => expect(chat.pickedAgent()).toBe('claude'));
  });
});
