// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { colorsOf, createEditor, type Editor, undo } from '@redlines/editor';
import { newestView, parse } from '@redlines/format';
import type { AgentScope, ProjectRoot } from '@redlines/plugin-api';
import type { PinnedElement } from '@redlines/review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeProvider, fakeRelay, type FakeScript } from '../fake-provider.ts';
import { createMacAgents } from '../mac-agents.ts';
import { fakeLayout } from './fake-layout.ts';
import { type Ask, createAsk, type AskOptions } from './index.ts';
import type { AskTurn } from './session.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const DOC =
  '# Loan\n\nThe Lender shall hold a first lien on the property until paid in full.\n\nThe Borrower shall pay on time.\n';
const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };

const mounted: { editor: Editor; ask: Ask }[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const { editor, ask } of mounted.splice(0)) {
    ask.destroy();
    editor.destroy();
  }
  document.body.replaceChildren();
  document.head.replaceChildren();
});

/** An agent that reads the document, then answers with `text` as its last message. */
const answers = (text: string): FakeScript =>
  async function* ({ tools }) {
    await tools.initialize();
    await tools.call('view', {});
    yield { type: 'done', finalText: text };
  };

interface Options {
  doc?: string;
  script?: FakeScript;
  /** Codex too, for a follow-up that names it. */
  codex?: FakeScript;
  /** What Claude can be held to reading: its folder, or, as an agent the person added, the Mac. */
  reads?: 'folder' | 'machine';
  scope?: 'folder' | 'document';
  consent?: Record<string, AgentScope | 'no'>;
  window?: boolean;
  /** What opening a window does, besides recording the text: it may take a while, or fail. */
  openWindow?: (text: string) => void | Promise<void>;
  /** What Copy does, besides recording the text: it may fail. */
  copyTo?: (text: string) => void | Promise<void>;
  view?: 'clean' | 'raw' | 'redlines';
  generation?: { value: number };
  /** The comment rail, which lays the bubble out among its notes where it can. */
  pinToRail?: AskOptions['pinToRail'];
  /** The document's chat is in the window: turns go into it, and Open in Chat is offered (#1194). */
  chat?: boolean;
  closed?: AskOptions['closed'];
  bubbleSize?: AskOptions['bubbleSize'];
  keepInChat?: AskOptions['keepInChat'];
  /** An OpenClaw agent, Moby, with no toolbox: what it does in a run (#1595). */
  moby?: FakeScript;
  /** The agent Preferences name, by id. */
  defaultAgent?: string;
  /** The models Claude lists, and the one Preferences chose for it (#530). */
  models?: { id: string; name: string }[];
  chosenModel?: string;
  /** The host writes an agent's edit, as the app does (#1593). */
  edits?: boolean;
}

function mount(options: Options = {}) {
  const turns: AskTurn[] = [];
  const chatOpened: { count: number; ids: (string | undefined)[] } = { count: 0, ids: [] };
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: options.doc ?? DOC,
    author: ada,
    ...(options.view ? { view: options.view } : {}),
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection, in the
  // middle of the update that writes it: the keyboard stays out of the editor here.
  const focus = vi.spyOn(editor.view, 'focus').mockImplementation(() => {});
  const relay = fakeRelay();
  const claude = fakeProvider({
    relay,
    script: options.script ?? answers('A lien is a claim.'),
    ...(options.reads ? { readLimit: options.reads } : {}),
    ...(options.models ? { models: options.models } : {}),
  });
  const codex = options.codex
    ? fakeProvider({ relay, id: 'codex', name: 'Codex', script: options.codex })
    : null;
  const moby = options.moby
    ? fakeProvider({
        relay,
        id: 'moby',
        name: 'Moby',
        readLimit: 'machine',
        toolbox: false,
        script: options.moby,
      })
    : null;
  const agents = createMacAgents(
    [claude, ...(codex ? [codex] : []), ...(moby ? [moby] : [])],
    relay,
  );
  const generation = options.generation ?? { value: 0 };
  const notices: string[] = [];
  const consent: Record<string, AgentScope | 'no'> = { ...options.consent };
  const opened: string[] = [];
  const copied: string[] = [];
  const shown: string[] = [];
  const preferences: string[] = [];
  const attached: HTMLTextAreaElement[] = [];
  const base: AskOptions = {
    agents,
    author: ada,
    document: {
      path: () => '/repo/loan.md',
      generation: () => generation.value,
      read: () => editor.getDoc(),
    },
    projectRoot: () => Promise.resolve(REPO),
    settings: {
      access: () => (options.scope === 'folder' ? 'ask' : 'document'),
      consent: (agent, folder) => consent[`${agent}|${folder}`],
      setConsent: (agent, folder, answer) => {
        consent[`${agent}|${folder}`] = answer;
      },
    },
    notice: (message) => notices.push(message),
    ...(options.defaultAgent ? { defaultAgent: () => options.defaultAgent } : {}),
    ...(options.chosenModel ? { chosenModel: () => options.chosenModel } : {}),
    showThread: (thread) => {
      shown.push(thread);
      return true;
    },
    openPreferences: () => {
      preferences.push('agents');
    },
    copy: (text) => {
      copied.push(text);
      return options.copyTo?.(text);
    },
    attachToField: (field) => {
      attached.push(field);
      return () => {};
    },
    ...(options.pinToRail ? { pinToRail: options.pinToRail } : {}),
    ...(options.closed ? { closed: options.closed } : {}),
    ...(options.edits
      ? {
          edits: {
            apply: (next: string, step: { group: string; agent: string }, base?: string) => {
              editor.applyAgentEdit(next, step, base);
            },
          },
        }
      : {}),
    ...(options.bubbleSize ? { bubbleSize: options.bubbleSize } : {}),
    ...(options.keepInChat ? { keepInChat: options.keepInChat } : {}),
    ...(options.chat === true
      ? {
          onTurn: (turn: AskTurn) => {
            turns.push(turn);
          },
          openInChat: (conversation?: string) => {
            chatOpened.count++;
            chatOpened.ids.push(conversation);
          },
        }
      : {}),
    ...(options.window === false
      ? {}
      : {
          openInNewWindow: (text: string) => {
            opened.push(text);
            return options.openWindow?.(text);
          },
        }),
  };
  const ask = createAsk(editor, base);
  mounted.push({ editor, ask });
  return {
    editor,
    ask,
    claude,
    codex,
    moby,
    notices,
    opened,
    copied,
    shown,
    preferences,
    attached,
    focus,
    generation,
    turns,
    chatOpened,
  };
}

const bubble = () => document.querySelector<HTMLElement>('.rl-qa');
const field = () => document.querySelector<HTMLTextAreaElement>('.rl-qa textarea');
const answerOf = () => document.querySelector<HTMLElement>('.rl-qa-answer');
const label = (name: string) =>
  document.querySelector<HTMLButtonElement>(`.rl-qa button[aria-label="${name}"]`);
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.rl-qa button')].find(
    (candidate) => candidate.textContent === text,
  );

/** Selects `text` in the document. */
function select(editor: Editor, text: string): void {
  const from = editor.view.state.doc.toString().indexOf(text);
  if (from < 0) throw new Error(`No "${text}" in the document`);
  editor.view.dispatch({ selection: { anchor: from, head: from + text.length } });
}

/** Types a question into the field and presses Return. */
function ask(question: string): void {
  const box = field();
  if (!box) throw new Error('No field to ask in');
  box.value = question;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  );
}

const answered = () => vi.waitFor(() => expect(answerOf()).not.toBeNull(), { timeout: 2000 });

function key(name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  document.body.dispatchEvent(event);
  return event;
}

describe('the command', () => {
  it('is Ask… in the Review menu beside Add Comment, with its key', () => {
    const { editor } = mount();
    const command = editor.commands.list().find(({ id }) => id === 'ask.start');
    expect(command).toMatchObject({
      title: 'Ask…',
      shortcut: 'Mod-Alt-k',
      menu: 'review',
      group: 'comment',
    });
  });

  it('opens the box at the selection, with the keyboard in it and the text tinted', () => {
    const { editor, ask: asking } = mount();
    select(editor, 'first lien');
    expect(editor.commands.run('ask.start')).toBe(true);
    expect(asking.isOpen()).toBe(true);
    expect(bubble()).not.toBeNull();
    expect(bubble()?.parentElement).toBe(editor.view.scrollDOM);
    expect(document.activeElement).toBe(field());
    expect(field()?.placeholder).toBe('Ask about this, or press Return');
    // The text it is about stays tinted, though the keyboard is in the box.
    const tinted = [...editor.view.dom.querySelectorAll('.rl-qa-target')].map(
      (el) => el.textContent,
    );
    expect(tinted.join('')).toBe('first lien');
  });

  it('is about the word under the caret when nothing is selected', () => {
    const { editor } = mount();
    const at = editor.view.state.doc.toString().indexOf('Lender') + 2;
    editor.view.dispatch({ selection: { anchor: at } });
    expect(editor.commands.run('ask.start')).toBe(true);
    const tinted = [...editor.view.dom.querySelectorAll('.rl-qa-target')].map(
      (el) => el.textContent,
    );
    expect(tinted.join('')).toBe('Lender');
  });

  it('is about the word before a hidden marker when the caret sits after it', () => {
    const doc = 'A <!--ins k3x9-->tracked<!--/k3x9--> word.\n';
    const { editor, notices } = mount({ doc, view: 'redlines' });
    const text = editor.view.state.doc.toString();
    // Just after the closing marker, which is hidden: a space is next, so there is no word at it.
    editor.view.dispatch({ selection: { anchor: text.indexOf('<!--/k3x9-->') + 12 } });
    expect(editor.commands.run('ask.start')).toBe(true);
    expect(notices).toEqual([]);
    const tinted = [...editor.view.dom.querySelectorAll('.rl-qa-target')].map(
      (el) => el.textContent,
    );
    expect(tinted.join('')).toContain('tracked');
  });

  it('is grayed, with its hint, and opens nothing, with no text to ask about (#1601)', () => {
    // On a blank line there is no word.
    const { editor, ask } = mount({ doc: 'a\n\n\nb\n' });
    editor.view.dispatch({ selection: { anchor: 3 } });
    expect(editor.getUiState().disabledReasons['ask.start']).toBe('Select some text to ask about.');
    expect(editor.commands.run('ask.start')).toBe(false);
    // Started another way, it says so.
    expect(ask.start()).toBe(false);
    expect(bubble()).toBeNull();
    // A word at the caret is something to ask about.
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(editor.getUiState().disabledReasons['ask.start']).toBeUndefined();
  });

  it('is grayed in Plain, where a selection holds markers (#1601)', () => {
    const { editor, notices, ask } = mount({ view: 'raw' });
    select(editor, 'first lien');
    expect(editor.getUiState().disabledReasons['ask.start']).toBe(
      'Ask works in Clean or Redlines.',
    );
    expect(editor.commands.run('ask.start')).toBe(false);
    expect(ask.start()).toBe(false);
    expect(notices).toEqual(['Ask works in Clean or Redlines.']);
    expect(bubble()).toBeNull();
  });

  it('opens one box at a time', () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    expect(document.querySelectorAll('.rl-qa')).toHaveLength(1);
    const tinted = [...editor.view.dom.querySelectorAll('.rl-qa-target')].map(
      (el) => el.textContent,
    );
    expect(tinted.join('')).toBe('Borrower');
  });

  it('gives the field the @ picker', () => {
    const { editor, attached } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    expect(attached).toEqual([field()]);
  });
});

describe('asking', () => {
  it('shows the question and the answer, with who answered, and writes nothing to the file', async () => {
    const { editor } = mount();
    const before = editor.getDoc();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    // The box gives way to the question and the run's line.
    expect(document.querySelector('.rl-qa-question')?.textContent).toBe('What is a lien?');
    expect(document.querySelector('.rl-qa-composer')?.hasAttribute('hidden')).toBe(true);
    await answered();
    expect(answerOf()?.textContent).toBe('A lien is a claim.');
    expect(document.querySelector('.rl-qa .rl-note-name')?.textContent).toBe('Claude');
    expect(editor.getDoc()).toBe(before);
    expect(parse(editor.getDoc()).ledger.comments).toEqual([]);
    // Undo has nothing of it to take back.
    expect(undo(editor.view)).toBe(false);
  });

  it('shows what the agent is doing while it works, with Stop', async () => {
    let release: () => void = () => {};
    const { editor } = mount({
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'status', text: 'Reading loan.md' };
        await new Promise<void>((resolve) => (release = resolve));
        yield { type: 'done', finalText: 'Done.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-live-line-text')?.textContent).toContain(
        'Reading loan.md',
      ),
    );
    expect(button('Stop')).toBeDefined();
    release();
    await answered();
    expect(document.querySelector('.rl-live-line')).toBeNull();
  });

  it('explains the text when the question is empty', async () => {
    const { editor, claude } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('');
    await answered();
    expect(claude.requests[0]?.prompt).toBe('Explain this in the context of the document.');
    expect(document.querySelector('.rl-qa-question')?.textContent).toBe(
      'Explain this in the context of the document.',
    );
  });

  it('tells the agent what was selected, as quoted text', async () => {
    const { editor, claude } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    expect(claude.requests[0]?.systemPrompt).toContain('> first lien');
  });

  it('keeps Shift-Return for a new line in the question, and only Return asks', async () => {
    const { editor, claude } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    // The control: Return asks. The question is on the bubble at once, and the provider is asked
    // once the agents are looked up, a moment after: the moment is measured, and waited again.
    const box = field();
    if (!box) throw new Error('No field to ask in');
    box.value = 'What is a lien?';
    const pressed = performance.now();
    box.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(document.querySelector('.rl-qa-question')?.textContent).toBe('What is a lien?');
    await vi.waitFor(() => expect(claude.requests).toHaveLength(1));
    const moment = performance.now() - pressed;
    await answered();

    // Another question, with Shift-Return: nothing asks, the question stays in the field, and the
    // field is left the key, which makes the new line.
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    const next = field();
    if (!next) throw new Error('No field to ask in');
    next.value = 'Who pays?';
    const shifted = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    next.dispatchEvent(shifted);
    expect(shifted.defaultPrevented).toBe(false);
    expect(document.querySelector('.rl-qa-question')).toBeNull();
    expect(document.querySelector('.rl-qa-composer')?.hasAttribute('hidden')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, Math.max(50, moment * 3)));
    expect(claude.requests).toHaveLength(1);
    expect(next.value).toBe('Who pays?');
  });

  it('shows a failure on the agent’s line, and brings the question back to ask again', async () => {
    const { editor } = mount({
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'error', message: 'Claude has hit its usage limit.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-live-line-failed')?.textContent).toContain('usage limit'),
    );
    // The question is in the box again, to ask once more.
    await vi.waitFor(() => expect(field()?.value).toBe('What is a lien?'));
    // A usage limit is not for Preferences to put right: the line offers to try again (#1878).
    expect(button('Sign In…')).toBeUndefined();
    expect(button('Try Again')).toBeDefined();
  });

  it('asks the same question again from a failure’s Try Again, and empties the field (#1878)', async () => {
    let calls = 0;
    const { editor, claude } = mount({
      script: async function* ({ tools }) {
        await tools.initialize();
        calls++;
        if (calls === 1) {
          yield { type: 'error', message: 'Claude can’t reach the network.', cause: 'network' };
          return;
        }
        yield { type: 'done', finalText: 'A lien is a claim.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await vi.waitFor(() => expect(button('Try Again')).toBeDefined());
    await vi.waitFor(() => expect(field()?.value).toBe('What is a lien?'));
    button('Try Again')?.click();
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa')?.textContent).toContain('A lien is a claim.'),
    );
    expect(claude.requests.map((request) => request.prompt)).toEqual([
      'What is a lien?',
      'What is a lien?',
    ]);
    // Asked, so it is not in the field to be asked a third time.
    expect(field()?.value).toBe('');
  });

  it('offers Sign In for a failure of sign-in, which opens Preferences', async () => {
    const { editor, preferences } = mount({
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'error', message: 'Claude isn’t signed in.', cause: 'signed-out' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await vi.waitFor(() => expect(button('Sign In…')).toBeDefined());
    expect(preferences).toEqual([]);
    button('Sign In…')?.click();
    expect(preferences).toEqual(['agents']);
  });

  it('asks the first-run question in the bubble, and goes on when the folder is allowed', async () => {
    const { editor, claude } = mount({ scope: 'folder' });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa .rl-ask-title')?.textContent).toBe(
        'Allow Claude to read this folder?',
      ),
    );
    expect(claude.requests).toHaveLength(0);
    // For an agent held to its folder, a question changes nothing.
    expect(document.querySelector('.rl-qa .rl-ask-note')?.textContent).toBe(
      'Claude reads files here to answer, and changes nothing. Your answer holds for every agent. To stop being asked, set Agents may read in Preferences › Agents.',
    );
    button('Allow')?.click();
    await answered();
    expect(claude.requests[0]?.scope).toBe('folder');
  });

  it('asks an agent that reads the whole Mac in the bubble, and does not say it changes nothing', async () => {
    const { editor, claude } = mount({ scope: 'folder', reads: 'machine' });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa .rl-ask-title')?.textContent).toBe(
        'Allow Claude to read files on this Mac?',
      ),
    );
    // What is true of it: its own settings decide what it reads, and it may act on its own.
    const note = document.querySelector('.rl-qa .rl-ask-note')?.textContent ?? '';
    expect(note).toContain('its own settings decide what it reads');
    expect(note).toContain('It may also act on its own.');
    expect(note).not.toMatch(/changes nothing/);
    // There is no This Document for it.
    expect(button('Just This Document')).toBeUndefined();
    expect(claude.requests).toHaveLength(0);
    button('Allow')?.click();
    await answered();
    expect(claude.requests[0]?.scope).toBe('folder');
  });
});

describe('citations', () => {
  const CITED =
    'The lender holds a lien [1] until the debt is paid [2].\n\nSources:\n[1] "a first lien on the property"\n[2] "until paid in full"';

  it('are links to the passages, which select them in the document', async () => {
    const { editor } = mount({ script: answers(CITED) });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    const links = [...document.querySelectorAll<HTMLButtonElement>('.rl-qa-answer p .rl-qa-cite')];
    expect(links.map((link) => link.textContent)).toEqual(['[1]', '[2]']);
    links[1]?.click();
    const { from, to } = editor.view.state.selection.main;
    expect(editor.view.state.sliceDoc(from, to)).toBe('until paid in full');
    // The bubble stays, and its text is still tinted.
    expect(bubble()).not.toBeNull();
    links[0]?.click();
    expect(editor.view.state.sliceDoc(...rangeOf(editor))).toBe('a first lien on the property');
  });

  it('are plain text where the passage is not in the document', async () => {
    const { editor } = mount({
      script: answers('It is so [1].\n\nSources:\n[1] "words that are not in the document"'),
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    expect(document.querySelector('.rl-qa-answer p .rl-qa-cite')).toBeNull();
    expect(document.querySelector('.rl-qa-source.rl-qa-lost')).not.toBeNull();
  });

  it('are plain text, and say so to a screen reader, where the quote is only part of a word', async () => {
    const { editor } = mount({ script: answers('It is a claim [1].\n\nSources:\n[1] "lie"') });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    expect(document.querySelector('.rl-qa-answer p .rl-qa-cite')).toBeNull();
    expect(document.querySelector('.rl-qa-answer p .rl-qa-lost')?.textContent).toBe('[1]');
    const source = document.querySelector('.rl-qa-source.rl-qa-lost');
    expect(source?.querySelector('.rl-qa-sr')?.textContent).toBe('(not found in the document)');
    expect(source?.querySelector('button')).toBeNull();
  });

  it('go to the place nearest the text asked about, where a quote is in several', async () => {
    const script = answers('It binds [1].\n\nSources:\n[1] "shall"');
    const { editor } = mount({ script });
    const doc = editor.view.state.doc.toString();
    // Asked about the Borrower's sentence, it is the second "shall" that is cited.
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    document.querySelector<HTMLButtonElement>('.rl-qa-answer p .rl-qa-cite')?.click();
    expect(rangeOf(editor)).toEqual([doc.lastIndexOf('shall'), doc.lastIndexOf('shall') + 5]);
    // Asked about the Lender's, the first.
    select(editor, 'Lender');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() => expect(answerOf()?.textContent).toContain('It binds'));
    document.querySelector<HTMLButtonElement>('.rl-qa-answer p .rl-qa-cite')?.click();
    expect(rangeOf(editor)).toEqual([doc.indexOf('shall'), doc.indexOf('shall') + 5]);
  });

  it('say so when the passage went from the document after the answer', async () => {
    const { editor, notices } = mount({ script: answers(CITED) });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    const at = editor.view.state.doc.toString().indexOf('until paid in full');
    editor.view.dispatch({
      changes: { from: at, to: at + 'until paid in full'.length, insert: 'soon' },
    });
    document.querySelectorAll<HTMLButtonElement>('.rl-qa-answer p .rl-qa-cite')[1]?.click();
    expect(notices).toEqual(['That passage is no longer in the document.']);
  });
});

/** The main selection's range. */
function rangeOf(editor: Editor): [number, number] {
  const { from, to } = editor.view.state.selection.main;
  return [from, to];
}

describe('putting it away', () => {
  it('goes on Esc, and the keyboard goes back to the text', () => {
    const { editor, ask: asking, focus } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    focus.mockClear();
    const event = key('Escape');
    expect(event.defaultPrevented).toBe(true);
    expect(asking.isOpen()).toBe(false);
    expect(bubble()).toBeNull();
    expect(editor.view.dom.querySelector('.rl-qa-target')).toBeNull();
    expect(focus).toHaveBeenCalled();
  });

  it('stays for a press and a click elsewhere, and for one inside it (#1378)', async () => {
    const { editor, focus } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Q');
    await answered();
    focus.mockClear();
    for (const target of [document.body, editor.view.contentDOM, field()!]) {
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    expect(bubble()).not.toBeNull();
    expect(editor.view.dom.querySelector('.rl-qa-target')?.textContent).toBe('first lien');
    expect(focus).not.toHaveBeenCalled();
  });

  it('goes on its close button, and the keyboard goes back to the text, with no Cancel beside it', () => {
    const { editor, focus } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    expect(button('Cancel')).toBeUndefined();
    const close = label('Close')!;
    expect(close.querySelector('.rl-hint')?.textContent).toBe('Close (Esc)');
    focus.mockClear();
    close.click();
    expect(bubble()).toBeNull();
    expect(editor.view.dom.querySelector('.rl-qa-target')).toBeNull();
    expect(focus).toHaveBeenCalled();
  });

  it('has its close button while the agent works, when the field is away', async () => {
    let finish: () => void = () => {};
    const { editor } = mount({
      script: async function* ({ tools }) {
        await tools.initialize();
        await new Promise<void>((resolve) => (finish = resolve));
        yield { type: 'done', finalText: 'Done.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Q');
    await vi.waitFor(() => expect(document.querySelector('.rl-live-line')).not.toBeNull());
    expect(document.querySelector<HTMLElement>('.rl-qa-composer')?.hidden).toBe(true);
    label('Close')!.click();
    expect(bubble()).toBeNull();
    finish();
  });

  it('tells the host it was closed, and whether it had an answer, for the chat’s hint', async () => {
    const closed: { kept: boolean }[] = [];
    const { editor } = mount({ closed: (info) => closed.push(info) });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    key('Escape');
    expect(closed).toEqual([{ kept: false }]);
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Q');
    await answered();
    label('Close')!.click();
    expect(closed).toEqual([{ kept: false }, { kept: true }]);
    // Put away by an action, or by another question, it was not closed by the person.
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Q');
    await answered();
    label('Make Comment')!.click();
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    expect(closed).toHaveLength(2);
  });

  it('stays when something nearer took the Esc, and goes on one that nobody took', () => {
    const { editor, ask: asking } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    // The @ picker, or a text box, takes an Esc it has a use for, and says so.
    document.body.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    const taken = key('Escape');
    expect(taken.defaultPrevented).toBe(true);
    expect(asking.isOpen()).toBe(true);
    expect(bubble()).not.toBeNull();
    // An Esc that ends an input method's composition is the input method's.
    key('Escape', { isComposing: true });
    expect(asking.isOpen()).toBe(true);
    // Nobody took this one.
    key('Escape');
    expect(asking.isOpen()).toBe(false);
    expect(bubble()).toBeNull();
  });

  it('stops the run, and writes nothing, when it goes while the agent works', async () => {
    let signal: AbortSignal | undefined;
    const { editor } = mount({
      script: async function* ({ tools, signal: given }) {
        await tools.initialize();
        signal = given;
        await new Promise<void>((resolve) => given.addEventListener('abort', () => resolve()));
        yield { type: 'done', finalText: 'too late' };
      },
    });
    const before = editor.getDoc();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() => expect(signal).toBeDefined());
    key('Escape');
    expect(signal?.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bubble()).toBeNull();
    expect(editor.getDoc()).toBe(before);
  });

  it('goes when another document takes this one’s place', () => {
    const generation = { value: 0 };
    const { editor, ask: asking } = mount({ generation });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    generation.value = 1;
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(asking.isOpen()).toBe(false);
  });

  it('goes when the text it is about is all gone', () => {
    const { editor, ask: asking } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    const at = editor.view.state.doc.toString().indexOf('first lien');
    editor.view.dispatch({ changes: { from: at, to: at + 'first lien'.length } });
    expect(asking.isOpen()).toBe(false);
  });

  describe('never drops a question that was typed and not sent (#1378)', () => {
    const type = (text: string) => {
      const box = field()!;
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('on Esc: the next Ask on the same text starts with it', () => {
      const { editor } = mount();
      start(editor);
      type('What is a lien?');
      key('Escape');
      expect(bubble()).toBeNull();
      // Another text has its own, empty field.
      start(editor, 'Borrower');
      expect(field()?.value).toBe('');
      key('Escape');
      start(editor);
      expect(field()?.value).toBe('What is a lien?');
    });

    it('on the close button, and once sent it is not kept', async () => {
      const { editor } = mount();
      start(editor);
      type('What is a lien?');
      label('Close')!.click();
      start(editor);
      expect(field()?.value).toBe('What is a lien?');
      ask('What is a lien?');
      await answered();
      label('Close')!.click();
      start(editor);
      expect(field()?.value).toBe('');
    });

    it('keeps one for each passage of the same words, and follows each through edits before it', () => {
      const { editor } = mount({ doc: 'TODO: the lien.\n\nTODO: the payment.\n' });
      const at = (n: number) =>
        editor.view.state.doc.toString().split('TODO', n).join('TODO').length;
      const askAt = (from: number) => {
        editor.view.dispatch({ selection: { anchor: from, head: from + 4 } });
        editor.commands.run('ask.start');
      };
      askAt(at(1));
      type('About the lien?');
      key('Escape');
      askAt(at(2));
      expect(field()?.value).toBe('');
      type('About the payment?');
      key('Escape');
      // Text typed before both moves them; each passage still has its own question.
      editor.view.dispatch({ changes: { from: 0, insert: 'Notes. ' } });
      askAt(at(2));
      expect(field()?.value).toBe('About the payment?');
      key('Escape');
      askAt(at(1));
      expect(field()?.value).toBe('About the lien?');
    });

    it('when the text it is about is deleted: it waits in the chat', () => {
      const kept: string[] = [];
      const { editor } = mount({ keepInChat: (text) => kept.push(text) });
      start(editor);
      type('What is a lien?');
      const at = editor.view.state.doc.toString().indexOf('first lien');
      editor.view.dispatch({ changes: { from: at, to: at + 'first lien'.length } });
      expect(bubble()).toBeNull();
      expect(kept).toEqual(['What is a lien?']);
    });

    it('when the text is deleted: an empty field sends nothing to the chat, and nothing is asked', () => {
      const kept: string[] = [];
      const { editor, claude } = mount({ keepInChat: (text) => kept.push(text) });
      start(editor);
      type('   ');
      const at = editor.view.state.doc.toString().indexOf('first lien');
      editor.view.dispatch({ changes: { from: at, to: at + 'first lien'.length } });
      expect(bubble()).toBeNull();
      expect(kept).toEqual([]);
      expect(claude.requests).toEqual([]);
    });
  });

  it('keeps the text tinted where the text moves', () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
    const tinted = [...editor.view.dom.querySelectorAll('.rl-qa-target')].map(
      (el) => el.textContent,
    );
    expect(tinted.join('')).toBe('first lien');
  });
});

describe('stopping', () => {
  it('brings the question back into the field after Stop, to ask again', async () => {
    const { editor } = mount({
      script: async function* ({ tools, signal }) {
        await tools.initialize();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
        yield { type: 'done', finalText: 'too late' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await vi.waitFor(() => expect(button('Stop')).toBeDefined());
    button('Stop')?.click();
    await vi.waitFor(() => expect(field()?.value).toBe('What is a lien?'));
    expect(document.querySelector('.rl-qa-answer')).toBeNull();
    expect(bubble()).not.toBeNull();
  });
});

describe('follow-up', () => {
  it('has a field after the answer, and answers with the earlier exchange as context', async () => {
    const { editor, claude } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    // The keyboard is back in the field for the follow-up.
    expect(document.activeElement).toBe(field());
    expect(field()?.placeholder).toBe('Ask a follow-up');
    expect(field()?.hasAttribute('hidden')).toBe(false);
    // The question that was answered is not asked again: the field is empty.
    expect(field()?.value).toBe('');
    ask('Who holds it?');
    await vi.waitFor(() => expect(claude.requests).toHaveLength(2));
    expect(claude.requests[1]?.prompt).toContain('What is a lien?');
    expect(claude.requests[1]?.prompt).toContain('A lien is a claim.');
    await vi.waitFor(() => expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(2));
    expect([...document.querySelectorAll('.rl-qa-question')].map((q) => q.textContent)).toEqual([
      'What is a lien?',
      'Who holds it?',
    ]);
  });

  it('asks nothing when Return is pressed in the empty follow-up field', async () => {
    const { editor, claude, notices } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    expect(document.activeElement).toBe(field());
    // A stray Return, and one after a space: no run, no turn, no notice, and the keyboard stays.
    const enter = () =>
      field()?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    enter();
    const box = field();
    if (box) box.value = '  ';
    enter();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(claude.requests).toHaveLength(1);
    expect(document.querySelectorAll('.rl-qa-question')).toHaveLength(1);
    expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(1);
    expect(document.querySelector('.rl-qa-composer')?.hasAttribute('hidden')).toBe(false);
    expect(notices).toEqual([]);
    expect(document.activeElement).toBe(field());
    // The Ask button, pressed on an empty field, is the same.
    button('Ask')?.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claude.requests).toHaveLength(1);
    // The first question may be empty, though: that is the one that explains.
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    ask('');
    await vi.waitFor(() => expect(claude.requests).toHaveLength(2));
    expect(claude.requests[1]?.prompt).toBe('Explain this in the context of the document.');
  });

  it('names the agent that gave each answer, when a follow-up goes to another', async () => {
    const { editor, claude, codex } = mount({ codex: answers('Codex agrees.') });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    ask('@Codex do you agree?');
    await vi.waitFor(() => expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(2));
    // Each header is its own answer's agent's, not the latest's.
    expect(
      [...document.querySelectorAll('.rl-qa .rl-note-name')].map((n) => n.textContent),
    ).toEqual(['Claude', 'Codex']);
    expect([...document.querySelectorAll('.rl-qa-answer')].map((a) => a.textContent)).toEqual([
      'A lien is a claim.',
      'Codex agrees.',
    ]);
    expect(claude.requests).toHaveLength(1);
    expect(codex?.requests).toHaveLength(1);
  });
});

/** The changes made to `target`'s children, however deep, until it is stopped. */
function watch(target: Element) {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((list) => records.push(...list));
  observer.observe(target, { childList: true, subtree: true });
  return {
    /** What was taken out and what was put in, once the observer has been told. */
    async changes() {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {
        removed: records.flatMap((record) => [...record.removedNodes]),
        added: records.flatMap((record) => [...record.addedNodes]),
      };
    },
    stop: () => observer.disconnect(),
  };
}

describe('the exchange', () => {
  it('is a live region that says what is added, and the answers are added to it', async () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    const exchange = document.querySelector<HTMLElement>('.rl-qa-exchange');
    expect(exchange?.getAttribute('aria-live')).toBe('polite');
    if (!exchange) throw new Error('No exchange');
    const seen = watch(exchange);
    ask('What is a lien?');
    await answered();
    const { removed, added } = await seen.changes();
    seen.stop();
    // The question, then the answer, are added; nothing is taken away.
    expect(removed).toEqual([]);
    expect(
      added.some((node) => node instanceof HTMLElement && node.querySelector('.rl-qa-question')),
    ).toBe(true);
    expect(
      added.some((node) => node instanceof HTMLElement && node.classList.contains('rl-qa-answer')),
    ).toBe(true);
  });

  it('keeps the turns that were said as they are while a follow-up works, and when it answers', async () => {
    let release: () => void = () => {};
    const { editor } = mount({
      script: async function* ({ tools, request }) {
        await tools.initialize();
        if (request.prompt.includes('follow-up')) {
          yield { type: 'status', text: 'Reading loan.md' };
          await new Promise<void>((resolve) => (release = resolve));
          yield { type: 'status', text: 'Thinking it over' };
          yield { type: 'done', finalText: 'The Lender holds it.' };
          return;
        }
        yield { type: 'done', finalText: 'A lien is a claim.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    const exchange = document.querySelector<HTMLElement>('.rl-qa-exchange');
    if (!exchange) throw new Error('No exchange');
    const first = exchange.firstElementChild;
    const firstAnswer = first?.querySelector('.rl-qa-answer');
    expect(firstAnswer?.textContent).toBe('A lien is a claim.');

    const seen = watch(exchange);
    ask('Who holds it?');
    // The follow-up's status changes, once and again, while the first answer is on show.
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-live-line-text')?.textContent).toContain(
        'Reading loan.md',
      ),
    );
    expect(exchange.firstElementChild).toBe(first);
    release();
    await vi.waitFor(() => expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(2));
    const { removed, added } = await seen.changes();
    seen.stop();

    // The first turn is the node it was, with the answer it had; nothing was taken out of the
    // region, for a screen reader to say it all again.
    expect(exchange.firstElementChild).toBe(first);
    expect(first?.querySelector('.rl-qa-answer')).toBe(firstAnswer);
    expect(removed).toEqual([]);
    expect(exchange.children).toHaveLength(2);
    // What was added is the follow-up's turn, and its answer to it, and nothing of the first turn.
    const second = exchange.children[1];
    expect(added).toContain(second);
    expect(
      added.some(
        (node) =>
          node instanceof HTMLElement &&
          node.classList.contains('rl-qa-answer') &&
          second?.contains(node) === true,
      ),
    ).toBe(true);
    expect(added.some((node) => node === first || first?.contains(node))).toBe(false);
  });
});

describe('keeping an answer', () => {
  it('Make Comment: the question is the person’s comment and the answer the agent’s reply, as one step', async () => {
    const { editor, shown, ask: asking } = mount();
    const before = editor.getDoc();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    label('Make Comment')?.click();
    const { ledger } = parse(editor.getDoc());
    expect(ledger.comments).toHaveLength(1);
    const [thread] = ledger.comments;
    expect(thread).toMatchObject({ by: 'ada', text: 'What is a lien?', quote: 'first lien' });
    expect(thread?.replies).toMatchObject([{ by: 'claude-ada', text: 'A lien is a claim.' }]);
    expect(ledger.people.find((person) => person.handle === 'claude-ada')).toMatchObject({
      name: 'Claude',
      agent: true,
      for: 'ada',
    });
    // The text of the document is as it was; the thread's anchor is the only mark.
    expect(newestView(editor.getDoc()).text).toBe(newestView(before).text);
    expect(shown).toEqual([thread?.id]);
    expect(asking.isOpen()).toBe(false);
    // One step: a single Undo takes the whole thread back.
    expect(undo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(before);
    expect(undo(editor.view)).toBe(false);
  });

  it('Make Comment: an empty question is the explanation it asked for', async () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('');
    await answered();
    label('Make Comment')?.click();
    expect(parse(editor.getDoc()).ledger.comments[0]?.text).toBe(
      'Explain this in the context of the document.',
    );
  });

  it('Make Comment: follow-ups are replies, in turn, of the person and the agent', async () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    ask('Who holds it?');
    await vi.waitFor(() => expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(2));
    label('Make Comment')?.click();
    const [thread] = parse(editor.getDoc()).ledger.comments;
    expect(thread?.text).toBe('What is a lien?');
    expect(thread?.replies.map(({ by, text }) => [by, text])).toEqual([
      ['claude-ada', 'A lien is a claim.'],
      ['ada', 'Who holds it?'],
      ['claude-ada', 'A lien is a claim.'],
    ]);
  });

  it('Make Comment: each reply is its own agent’s, when a follow-up went to another', async () => {
    const { editor, ask: asking } = mount({ codex: answers('Codex agrees.') });
    const before = editor.getDoc();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    ask('@Codex do you agree?');
    await vi.waitFor(() => expect(document.querySelectorAll('.rl-qa-answer')).toHaveLength(2));
    label('Make Comment')?.click();
    const { ledger } = parse(editor.getDoc());
    const [thread] = ledger.comments;
    // Claude's answer is Claude's, the person's question is theirs, and Codex's answer is Codex's.
    expect(thread?.replies.map(({ by, text }) => [by, text])).toEqual([
      ['claude-ada', 'A lien is a claim.'],
      ['ada', '@Codex do you agree?'],
      ['codex-ada', 'Codex agrees.'],
    ]);
    // Both agents are among the people, each acting for the person who asked.
    expect(
      ledger.people
        .filter(({ agent }) => agent === true)
        .map(({ handle, name, for: by }) => [handle, name, by]),
    ).toEqual([
      ['claude-ada', 'Claude', 'ada'],
      ['codex-ada', 'Codex', 'ada'],
    ]);
    expect(asking.isOpen()).toBe(false);
    // One Undo takes the whole thread back.
    expect(undo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(before);
    expect(undo(editor.view)).toBe(false);
  });

  it('Make Comment: a long answer is cut to the limits of an agent’s reply, as the toolbox cuts one', async () => {
    const long = `${'word '.repeat(80).trim()}\n\nAnd a second paragraph.`;
    const { editor } = mount({ script: answers(long) });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Make Comment')?.click();
    const [thread] = parse(editor.getDoc()).ledger.comments;
    const text = thread?.replies[0]?.text ?? '';
    // At most 200 characters shown, cut at a word, and the rest after a blank line, as details.
    const [shown = '', more = ''] = text.split('\n\n');
    expect(shown.length).toBeLessThanOrEqual(200);
    expect(shown.endsWith('…')).toBe(true);
    expect(more.endsWith('And a second paragraph.')).toBe(true);
    expect(text.match(/word/g)).toHaveLength(80);
  });

  it('Make Comment: the details of a very long answer are cut at 2,000 characters', async () => {
    const { editor } = mount({ script: answers('word '.repeat(1000).trim()) });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Make Comment')?.click();
    const [thread] = parse(editor.getDoc()).ledger.comments;
    const [shown = '', more = ''] = (thread?.replies[0]?.text ?? '').split('\n\n');
    expect(shown.length).toBeLessThanOrEqual(200);
    expect(more.length).toBeLessThanOrEqual(2000);
    expect(more.endsWith('…')).toBe(true);
  });

  it('Make Comment: a refusal says why, and keeps the bubble', async () => {
    const doc = 'Text.\n\n```\nlet lien = 1;\n```\n';
    const { editor, notices, ask: asking } = mount({ doc });
    select(editor, 'lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Make Comment')?.click();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/code/i);
    expect(asking.isOpen()).toBe(true);
    expect(parse(editor.getDoc()).ledger.comments).toEqual([]);
  });

  it('Open in New Window: the question, the text and the answer, as a document', async () => {
    const { editor, opened, ask: asking } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    label('Open in New Window')?.click();
    expect(opened).toEqual(['# What is a lien?\n\n> first lien\n\nA lien is a claim.\n']);
    // The bubble goes once the window is open.
    await vi.waitFor(() => expect(asking.isOpen()).toBe(false));
  });

  it('Open in New Window: the bubble stays until the window is open, and a second press waits', async () => {
    let opens: () => void = () => {};
    const {
      editor,
      opened,
      ask: asking,
    } = mount({
      openWindow: () =>
        new Promise<void>((resolve) => {
          opens = resolve;
        }),
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Open in New Window')?.click();
    label('Open in New Window')?.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toHaveLength(1);
    expect(asking.isOpen()).toBe(true);
    opens();
    await vi.waitFor(() => expect(asking.isOpen()).toBe(false));
    expect(opened).toHaveLength(1);
  });

  it('Open in New Window: says so, and keeps the bubble and the exchange, when no window opens', async () => {
    const {
      editor,
      opened,
      notices,
      ask: asking,
    } = mount({
      openWindow: () => Promise.reject(new Error('A browser tab can’t be opened for text.')),
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    label('Open in New Window')?.click();
    await vi.waitFor(() => expect(notices).toEqual(['Couldn’t open a new window.']));
    expect(asking.isOpen()).toBe(true);
    expect(answerOf()?.textContent).toBe('A lien is a claim.');
    expect(document.querySelector('.rl-qa-question')?.textContent).toBe('What is a lien?');
    // It can be tried again.
    label('Open in New Window')?.click();
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    await vi.waitFor(() => expect(notices).toHaveLength(2));
    expect(asking.isOpen()).toBe(true);
  });

  it('Open in New Window: a host that throws is the same as one that rejects', async () => {
    const {
      editor,
      notices,
      ask: asking,
    } = mount({
      openWindow: () => {
        throw new Error('No windows.');
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Open in New Window')?.click();
    await vi.waitFor(() => expect(notices).toEqual(['Couldn’t open a new window.']));
    expect(asking.isOpen()).toBe(true);
  });

  it('Open in New Window: leaves a bubble that another has taken the place of', async () => {
    let opens: () => void = () => {};
    const { editor, ask: asking } = mount({
      openWindow: () =>
        new Promise<void>((resolve) => {
          opens = resolve;
        }),
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Open in New Window')?.click();
    // The person asks about something else while the window opens: the new bubble is not the one
    // whose window it was.
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    opens();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asking.isOpen()).toBe(true);
    expect(bubble()).not.toBeNull();
  });

  it('Open in New Window: not offered where the host cannot open a window with text', async () => {
    const { editor } = mount({ window: false });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    expect(label('Open in New Window')).toBeNull();
    expect(label('Make Comment')).not.toBeNull();
    expect(label('Copy')).not.toBeNull();
  });

  it('Copy: the answer as text', async () => {
    const { editor, copied, notices } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Copy')?.click();
    await vi.waitFor(() => expect(notices).toEqual(['Copied the answer.']));
    expect(copied).toEqual(['A lien is a claim.']);
  });

  it('Copy: says so when the answer can’t be put on the clipboard, and never that it was copied', async () => {
    const {
      editor,
      notices,
      ask: asking,
    } = mount({
      copyTo: () => Promise.reject(new Error('The page wouldn’t copy')),
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Copy')?.click();
    await vi.waitFor(() => expect(notices).toEqual(['Couldn’t copy the answer.']));
    // The bubble stays, and nothing else is said.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(notices).toEqual(['Couldn’t copy the answer.']);
    expect(asking.isOpen()).toBe(true);
  });

  it('Copy: a clipboard that throws is the same as one that fails', async () => {
    const { editor, notices } = mount({
      copyTo: () => {
        throw new Error('The page wouldn’t copy');
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await answered();
    label('Copy')?.click();
    await vi.waitFor(() => expect(notices).toEqual(['Couldn’t copy the answer.']));
  });

  it('has no actions until there is an answer, and none while the next is being answered', async () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    expect(label('Copy')).toBeNull();
    ask('What?');
    expect(label('Copy')).toBeNull();
    await answered();
    expect(label('Copy')).not.toBeNull();
  });
});

/** The calls Ask makes of the rail it holds the bubble with. */
type Held = { [Call in keyof PinnedElement]: ReturnType<typeof vi.fn<PinnedElement[Call]>> };

/**
 * A comment rail that takes the bubble while `holds` is true, and hears what Ask tells it. `lost` is
 * how it says it let go.
 */
function fakeRail() {
  const state = { holds: true };
  const pins: { el: HTMLElement; anchor: () => number; lost: () => void; held: Held }[] = [];
  const pinToRail = vi.fn<NonNullable<AskOptions['pinToRail']>>((el, anchor, lost) => {
    if (!state.holds) return null;
    const held: Held = { resized: vi.fn(), reveal: vi.fn(), release: vi.fn() };
    pins.push({ el, anchor, lost, held });
    return held;
  });
  return { state, pins, pinToRail };
}

const start = (editor: Editor, text = 'first lien') => {
  select(editor, text);
  editor.commands.run('ask.start');
};
const placedByAsk = () => bubble()?.style.left !== '' && bubble()?.style.top !== '';
const heardOf = (held: Held) => ({
  resized: held.resized.mock.calls.length,
  reveal: held.reveal.mock.calls.length,
  release: held.release.mock.calls.length,
});

describe('in the comment rail', () => {
  it('is laid out by the rail, level with the start of the selection, and not placed by Ask', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    expect(rail.pins).toHaveLength(1);
    const [pin] = rail.pins;
    expect(pin?.el).toBe(bubble());
    expect(pin?.anchor()).toBe(editor.getDoc().indexOf('first lien'));
    // Nothing placed it: its `left` and `top` are the rail's to write.
    expect(bubble()?.style.left).toBe('');
    expect(bubble()?.style.top).toBe('');
    // It is Ask's own element, where Ask put it, and it needs no page color to cover the notes.
    expect(bubble()?.parentElement).toBe(editor.view.scrollDOM);
    expect(bubble()?.classList).toContain('rl-qa-railed');
    // It was told to scroll to the bubble once, and has not been let go.
    expect(heardOf(pin!.held).reveal).toBe(1);
    expect(heardOf(pin!.held).release).toBe(0);
  });

  it('puts the keyboard in the field without scrolling to where the bubble is not yet, and has the rail scroll to it', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    expect(document.activeElement).toBe(field());
    expect(focus.mock.contexts).toContain(field());
    expect(focus.mock.calls.some(([options]) => options?.preventScroll === true)).toBe(true);
    // The rail scrolls to it, once it has placed it, and Ask does not.
    expect(rail.pins[0]?.held.reveal).toHaveBeenCalledOnce();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('is placed by Ask, as it was, where no rail is given', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const { editor } = mount();
    start(editor);
    expect(placedByAsk()).toBe(true);
    expect(bubble()?.classList).not.toContain('rl-qa-railed');
    expect(document.activeElement).toBe(field());
    expect(focus.mock.calls.some(([options]) => options?.preventScroll === true)).toBe(false);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scroll.mock.contexts[0]).toBe(bubble());
  });

  it('is placed by Ask, as it was, where the rail answers that it takes nothing', () => {
    const rail = fakeRail();
    rail.state.holds = false;
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    expect(rail.pinToRail).toHaveBeenCalled();
    expect(rail.pins).toHaveLength(0);
    expect(placedByAsk()).toBe(true);
    expect(bubble()?.classList).not.toContain('rl-qa-railed');
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('is asked of the rail by the start of the text asked about, which follows the text', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    const anchor = rail.pins[0]!.anchor;
    const before = anchor();
    editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
    expect(anchor()).toBe(before + 'Added line.\n\n'.length);
    expect(anchor()).toBe(editor.getDoc().indexOf('first lien'));
  });

  it('tells the rail when the bubble changes height: a live line, an answer, a follow-up field', async () => {
    const rail = fakeRail();
    const gate = () => {
      let open: () => void = () => {};
      const opened = new Promise<void>((resolve) => (open = resolve));
      return { opened, open: () => open() };
    };
    const [reading, thinking] = [gate(), gate()];
    const { editor } = mount({
      pinToRail: rail.pinToRail,
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'status', text: 'Reading loan.md' };
        await reading.opened;
        yield { type: 'status', text: 'Thinking it over' };
        await thinking.opened;
        yield { type: 'done', finalText: 'A lien is a claim.' };
      },
    });
    start(editor);
    const held = rail.pins[0]!.held;
    const resized = () => held.resized.mock.calls.length;
    const line = () => document.querySelector('.rl-live-line-text')?.textContent;
    let seen = resized();
    ask('What is a lien?');
    // The question, and the live line under it.
    await vi.waitFor(() => expect(line()).toContain('Reading loan.md'));
    expect(resized()).toBeGreaterThan(seen);
    seen = resized();
    // The line says something else.
    reading.open();
    await vi.waitFor(() => expect(line()).toContain('Thinking it over'));
    expect(resized()).toBeGreaterThan(seen);
    seen = resized();
    // The answer takes the line's place.
    thinking.open();
    await answered();
    expect(document.querySelector('.rl-live-line')).toBeNull();
    expect(resized()).toBeGreaterThan(seen);
    seen = resized();
    // The field grows with what is typed in it.
    const box = field();
    if (box) box.value = 'Who holds it?\nAnd for how long?';
    box?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(resized()).toBeGreaterThan(seen);
    // It asks the rail again, and never for another hold: the one it has lays it out.
    expect(rail.pinToRail).toHaveBeenCalledOnce();
  });

  it('still answers into its polite live region, stops, and returns the keyboard to the follow-up field', async () => {
    let signal: AbortSignal | undefined;
    const rail = fakeRail();
    const { editor } = mount({
      pinToRail: rail.pinToRail,
      script: async function* ({ tools, signal: given, request }) {
        await tools.initialize();
        if (request.prompt.includes('follow-up')) {
          signal = given;
          await new Promise<void>((resolve) => given.addEventListener('abort', () => resolve()));
          yield { type: 'done', finalText: 'too late' };
          return;
        }
        yield { type: 'done', finalText: 'A lien is a claim.' };
      },
    });
    start(editor);
    ask('What is a lien?');
    await answered();
    expect(answerOf()?.textContent).toBe('A lien is a claim.');
    // The answer comes in the region a screen reader is told to speak from.
    const region = document.querySelector('.rl-qa-exchange');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.contains(answerOf())).toBe(true);
    expect(document.activeElement).toBe(field());
    ask('And a follow-up?');
    await vi.waitFor(() => expect(button('Stop')).toBeDefined());
    button('Stop')?.click();
    expect(signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(field()?.value).toBe('And a follow-up?'));
    expect(bubble()).not.toBeNull();
    expect(editor.view.dom.querySelector('.rl-qa-target')?.textContent).toBe('first lien');
    expect(rail.pins[0]?.held.release).not.toHaveBeenCalled();
  });

  describe('lets the rail go when the bubble goes', () => {
    it('on Esc', () => {
      const rail = fakeRail();
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      key('Escape');
      expect(bubble()).toBeNull();
      expect(editor.view.dom.querySelector('.rl-qa-target')).toBeNull();
      expect(heardOf(rail.pins[0]!.held).release).toBe(1);
    });

    it('on its close button, and not on a press in the bubble or elsewhere', () => {
      const rail = fakeRail();
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      field()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      expect(heardOf(rail.pins[0]!.held).release).toBe(0);
      label('Close')?.click();
      expect(bubble()).toBeNull();
      expect(heardOf(rail.pins[0]!.held).release).toBe(1);
    });

    it('on Make Comment, and when Ask is taken out', async () => {
      const rail = fakeRail();
      const { editor, ask: asking } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      ask('What is a lien?');
      await answered();
      label('Make Comment')?.click();
      expect(asking.isOpen()).toBe(false);
      expect(heardOf(rail.pins[0]!.held).release).toBe(1);
      start(editor, 'Borrower');
      asking.destroy();
      expect(heardOf(rail.pins[1]!.held).release).toBe(1);
    });

    it('when another question takes its place, which has its own hold', () => {
      const rail = fakeRail();
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      start(editor, 'Borrower');
      expect(document.querySelectorAll('.rl-qa')).toHaveLength(1);
      expect(rail.pins).toHaveLength(2);
      expect(heardOf(rail.pins[0]!.held).release).toBe(1);
      expect(heardOf(rail.pins[1]!.held).release).toBe(0);
      expect(rail.pins[1]?.el).toBe(bubble());
    });
  });

  it('stays open and held for a press and a click in one of the rail’s notes (#1378)', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    vi.useFakeTimers();
    const notes = document.createElement('div');
    notes.className = 'rl-rail';
    const note = notes.appendChild(document.createElement('div'));
    note.className = 'rl-note';
    const reply = note.appendChild(document.createElement('button'));
    editor.view.scrollDOM.append(notes);
    reply.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    reply.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    vi.advanceTimersByTime(5000);
    expect(bubble()).not.toBeNull();
    expect(heardOf(rail.pins[0]!.held).release).toBe(0);
  });

  describe('when the rail lets go of it', () => {
    it('hangs it by the selection itself at once, asking the rail first, and asks again at each layout after', () => {
      const rail = fakeRail();
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      const [first] = rail.pins;
      expect(bubble()?.style.left).toBe('');
      const asked = () => rail.pinToRail.mock.calls.length;
      const before = asked();
      // The window turned narrow: the rail shows dots, and says it let go.
      rail.state.holds = false;
      first?.lost();
      // Asked again then, once, and told no: Ask hung the bubble itself.
      expect(asked()).toBe(before + 1);
      expect(placedByAsk()).toBe(true);
      expect(bubble()?.classList).not.toContain('rl-qa-railed');
      expect(rail.pins).toHaveLength(1);
      // The next layout asks again, and is told no again. It was the rail that let go: there is
      // nothing for Ask to release.
      editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
      expect(asked()).toBeGreaterThan(before + 1);
      expect(heardOf(first!.held).release).toBe(0);
      // The window is wide again, and the next layout finds the rail taking it.
      rail.state.holds = true;
      window.dispatchEvent(new Event('resize'));
      expect(rail.pins).toHaveLength(2);
      expect(bubble()?.classList).toContain('rl-qa-railed');
      key('Escape');
      expect(heardOf(first!.held).release).toBe(0);
      expect(heardOf(rail.pins[1]!.held).release).toBe(1);
    });

    it('does not write its own place over the rail’s, when the rail turns ready while Ask reads the layout to place the bubble', () => {
      const rail = fakeRail();
      rail.state.holds = false;
      // A rail writes the bubble's top when it takes it.
      const take = rail.pinToRail.getMockImplementation();
      rail.pinToRail.mockImplementation((el, anchor, lost) => {
        const held = take?.(el, anchor, lost) ?? null;
        if (held) el.style.top = '123px';
        return held;
      });
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      expect(rail.pins).toHaveLength(0);
      // Reading the layout makes the editor run a measure that was waiting, and its update
      // listeners, Ask's among them, ask for the bubble to be placed again, with the rail ready.
      vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(() => {
        if (!rail.state.holds) {
          rail.state.holds = true;
          window.dispatchEvent(new Event('resize'));
        }
        return { left: 0, right: 5, top: 300, bottom: 320 };
      });
      // The window is resized: Ask places the bubble, and reads the layout.
      window.dispatchEvent(new Event('resize'));
      expect(rail.pins).toHaveLength(1);
      expect(bubble()?.classList).toContain('rl-qa-railed');
      expect(bubble()?.style.top).toBe('123px');
    });

    it('does nothing for a rail that lets go after the bubble is gone', () => {
      const rail = fakeRail();
      const { editor, ask: asking } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      key('Escape');
      const calls = rail.pinToRail.mock.calls.length;
      rail.state.holds = false;
      rail.pins[0]?.lost();
      expect(asking.isOpen()).toBe(false);
      expect(rail.pinToRail.mock.calls.length).toBe(calls);
      expect(bubble()).toBeNull();
    });

    it('does nothing for a rail that lets go of a bubble that another has taken the place of', () => {
      const rail = fakeRail();
      const { editor } = mount({ pinToRail: rail.pinToRail });
      start(editor);
      start(editor, 'Borrower');
      const calls = rail.pinToRail.mock.calls.length;
      const heard = heardOf(rail.pins[1]!.held);
      rail.pins[0]?.lost();
      // Not a word to the new bubble's hold, nor a new one asked for.
      expect(rail.pinToRail.mock.calls.length).toBe(calls);
      expect(heardOf(rail.pins[1]!.held)).toEqual(heard);
      expect(bubble()?.classList).toContain('rl-qa-railed');
    });
  });
});

describe('Ask and the document’s chat (#1194)', () => {
  it('keeps every answered turn in the chat, with the passage it was about', async () => {
    const { editor, turns } = mount({ chat: true });
    start(editor);
    ask('What does this mean?');
    await answered();
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      question: 'What does this mean?',
      answer: 'A lien is a claim.',
      about: 'first lien',
    });
  });

  it('keeps nothing in the chat without one', async () => {
    const { editor, turns } = mount({ chat: false });
    start(editor);
    ask('Q');
    await answered();
    expect(turns).toEqual([]);
  });

  it('offers Open in Chat only with a chat, which closes the bubble and opens the sidebar', async () => {
    const without = mount();
    start(without.editor);
    ask('Q');
    await answered();
    expect(button('Open in Chat')).toBeUndefined();
    without.ask.close();

    const { editor, chatOpened } = mount({ chat: true });
    start(editor);
    ask('Q');
    await answered();
    button('Open in Chat')!.click();
    expect(chatOpened.count).toBe(1);
    expect(bubble()).toBeNull();
  });
});

describe('an Ask is a conversation of its own in the chat (#1592)', () => {
  it('gives the turns of one bubble one conversation, another bubble another, and names it to Open in Chat', async () => {
    const { editor, turns, chatOpened } = mount({ chat: true });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    ask('And a second lien?');
    await vi.waitFor(() => expect(turns).toHaveLength(2), { timeout: 2000 });
    expect(turns[0]?.conversation).toMatch(/\S/);
    expect(turns[1]?.conversation).toBe(turns[0]?.conversation);
    key('Escape');
    select(editor, 'Borrower');
    editor.commands.run('ask.start');
    ask('Who pays?');
    await vi.waitFor(() => expect(turns).toHaveLength(3), { timeout: 2000 });
    expect(turns[2]?.conversation).not.toBe(turns[0]?.conversation);
    // It is told to Open in Chat, which opens that conversation.
    await vi.waitFor(() => expect(button('Open in Chat')).toBeDefined());
    button('Open in Chat')!.click();
    expect(chatOpened.ids).toEqual([turns[2]?.conversation]);
  });
});

describe('how long the bubble stays (#1378)', () => {
  it('stays after an answer, however long it is left, until it is closed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const made = mount({ script: answers('one two three four') });
    start(made.editor);
    ask('Q');
    await vi.waitFor(() => expect(answerOf()).not.toBeNull(), { timeout: 2000 });
    bubble()!.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(10 * 60_000);
    expect(bubble()).not.toBeNull();
  });
});

describe('the bubble’s size (#1378)', () => {
  /** Drags `edge` of the bubble by `dx`, `dy`. */
  function dragEdge(edge: 'right' | 'bottom' | 'corner', dx: number, dy: number): void {
    const grip = document.querySelector<HTMLElement>(`.rl-qa-edge-${edge}`)!;
    const at = (type: string, x: number, y: number) =>
      grip.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
      );
    at('pointerdown', 100, 100);
    at('pointermove', 100 + dx / 2, 100 + dy / 2);
    at('pointermove', 100 + dx, 100 + dy);
    at('pointerup', 100 + dx, 100 + dy);
  }
  /** happy-dom lays nothing out: the bubble is as wide and high as it is said to be. */
  function sized(width: number, height: number) {
    vi.spyOn(bubble()!, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
    } as DOMRect);
  }

  it('grows to about half the window, and its exchange scrolls past that', () => {
    const { editor } = mount();
    start(editor);
    const style = document.getElementById('rl-qa-style')?.textContent ?? '';
    expect(style).toMatch(/\.rl-qa \{[^}]*max-height: 50vh;/);
    expect(style).toMatch(/\.rl-qa > \.rl-qa-exchange \{[^}]*overflow-y: auto;/);
    // A scroll bar that is drawn, and never one across.
    expect(style).toMatch(/\.rl-qa-exchange::-webkit-scrollbar \{ width: 8px; \}/);
    expect(style).toMatch(/\.rl-qa > \.rl-qa-exchange \{[^}]*overflow-x: hidden;/);
    expect(bubble()!.style.maxHeight).toBe('');
  });

  it('is resized by its right edge, its bottom edge and their corner, and keeps the size', () => {
    const kept: unknown[] = [];
    const { editor } = mount({
      bubbleSize: { load: () => null, save: (size) => kept.push(size) },
    });
    start(editor);
    sized(248, 200);
    dragEdge('right', 100, 40);
    expect(bubble()!.style.width).toBe('calc(348px * var(--rl-note-scale, 1))');
    expect(bubble()!.style.maxHeight).toBe('');
    dragEdge('bottom', 30, 100);
    expect(bubble()!.style.width).toBe('calc(348px * var(--rl-note-scale, 1))');
    expect(bubble()!.style.maxHeight).toBe('min(300px, calc(100vh - 32px))');
    sized(348, 300);
    dragEdge('corner', -48, -50);
    expect(kept.at(-1)).toEqual({ width: 300, height: 250 });
    expect(kept).toHaveLength(3);
  });

  it('is never narrower, wider or lower than its bounds, or wider than the window', () => {
    const kept: { width: number; height: number | null }[] = [];
    const { editor } = mount({
      bubbleSize: { load: () => null, save: (size) => kept.push(size) },
    });
    start(editor);
    sized(248, 200);
    dragEdge('corner', -500, -500);
    expect(kept.at(-1)).toEqual({ width: 200, height: 120 });
    dragEdge('right', 5000, 0);
    expect(kept.at(-1)?.width).toBe(Math.min(720, window.innerWidth - 16));
  });

  it('is never made lower than its field and agent row need, and two lines of its answer (#1589)', async () => {
    const kept: { width: number; height: number | null }[] = [];
    const { editor } = mount({
      bubbleSize: { load: () => null, save: (size) => kept.push(size) },
    });
    start(editor);
    ask('When does it ship?');
    await answered();
    sized(248, 300);
    bubble()!.style.paddingBottom = '9px';
    // What is not the exchange is 128 high, with the padding under it 137; the question over two
    // lines and the agent's name are 62, and two lines of the answer, at the theme's own size,
    // are 38.
    const chrome = fakeLayout(bubble()!, {
      all: 188,
      shown: 120,
      actions: 28,
      composer: 80,
      turn: { block: 188, answerAt: 62, answer: 126 },
    });
    dragEdge('corner', -500, -500);
    expect(kept.at(-1)).toEqual({ width: 200, height: chrome + 9 + 62 + 38 });
    // Higher than the least is the person's own.
    dragEdge('bottom', 0, 400);
    expect(kept.at(-1)?.height).toBe(300 + 400);
  });

  it('opens at the size kept, at the text size, and at its own when none is', () => {
    const { editor } = mount({
      bubbleSize: { load: () => ({ width: 320, height: 400 }), save: () => {} },
    });
    start(editor);
    expect(bubble()!.style.width).toBe('calc(320px * var(--rl-note-scale, 1))');
    expect(bubble()!.style.maxHeight).toBe('min(400px, calc(100vh - 32px))');
    key('Escape');
    const plain = mount();
    start(plain.editor);
    expect(bubble()!.style.width).toBe('');
  });

  it('keeps the size for the next bubble without a host to keep it', () => {
    const { editor } = mount();
    start(editor);
    sized(248, 200);
    dragEdge('right', 52, 0);
    key('Escape');
    start(editor, 'Borrower');
    expect(bubble()!.style.width).toBe('calc(300px * var(--rl-note-scale, 1))');
  });

  it('asks the editor’s scroller for room past a short document’s end, and gives it back', () => {
    const { editor } = mount();
    const scroller = editor.view.scrollDOM;
    // As high as the document, and the room added under it.
    vi.spyOn(scroller, 'clientHeight', 'get').mockImplementation(
      () => 400 + (parseFloat(scroller.style.paddingBottom) || 0),
    );
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(380);
    start(editor);
    // 300 + 380 + 16 is 296 more than the scroller's 400.
    expect(scroller.style.paddingBottom).toBe('296px');
    // The least height is the rail's, and the bubble leaves it alone.
    expect(scroller.style.minHeight).toBe('');
    key('Escape');
    expect(scroller.style.paddingBottom).toBe('');
    // Room the document has already is left as it is.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
    start(editor);
    expect(scroller.style.paddingBottom).toBe('');
  });

  it('places itself again while it is resized, for the rail to make room', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    start(editor);
    sized(248, 200);
    const before = heardOf(rail.pins[0]!.held).resized;
    dragEdge('bottom', 0, 80);
    expect(heardOf(rail.pins[0]!.held).resized).toBeGreaterThan(before);
  });
});

describe('an agent with no toolbox, such as an OpenClaw agent (#1595)', () => {
  const MOBY_SAYS: FakeScript = async function* () {
    await Promise.resolve();
    yield { type: 'done', finalText: 'The Lender may hold it.' } as const;
  };
  const GATEWAY_DOWN: FakeScript = async function* () {
    await Promise.resolve();
    yield {
      type: 'error',
      message: 'Moby couldn’t be reached: the Gateway isn’t answering.',
    } as const;
  };
  /** Moby may be sent this folder's documents. */
  const consent = { 'moby|/repo': 'folder' } as const;

  it('answers in the bubble, with the document and the question sent it, and says who answered', async () => {
    const { editor, moby, claude } = mount({
      moby: MOBY_SAYS,
      defaultAgent: 'moby',
      scope: 'folder',
      consent: { ...consent, '*|/repo': 'folder' },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Who holds it?');
    await answered();
    expect(answerOf()?.textContent).toBe('The Lender may hold it.');
    expect(document.querySelector('.rl-qa .rl-note-name')?.textContent).toBe('Moby');
    expect(claude?.requests).toHaveLength(0);
    const request = moby?.requests[0];
    expect(request?.prompt).toContain('The Lender shall hold a first lien on the property');
    expect(request?.prompt.endsWith("The question, which is the person's:\nWho holds it?")).toBe(
      true,
    );
    expect(request?.systemPrompt).toContain('> first lien');
  });

  it('is in the menu at the bubble’s lower left, marked Default when Preferences name it', async () => {
    const { editor } = mount({ moby: MOBY_SAYS, defaultAgent: 'moby' });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa .rl-agent-name')?.textContent).toBe('Moby'),
    );
    document.querySelector<HTMLButtonElement>('.rl-qa .rl-agent-button')?.click();
    const rows = [...document.querySelectorAll('.rl-agent-menu .rl-agent-row')].map(
      (row) => row.textContent,
    );
    expect(rows).toEqual(['Claude', 'MobyDefault']);
  });

  it('says so when its Gateway is down, and answers with no other agent until the person asks one', async () => {
    const { editor, claude, moby } = mount({
      moby: GATEWAY_DOWN,
      defaultAgent: 'moby',
      scope: 'folder',
      consent: { ...consent, '*|/repo': 'folder' },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Who holds it?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-live-line-failed')?.textContent).toContain(
        'Moby couldn’t be reached',
      ),
    );
    // The question that failed is back in the field, to ask once more, as for any failure.
    await vi.waitFor(() => expect(field()?.value).toBe('Who holds it?'));
    // Offered, not done.
    expect(button('Ask Claude instead')).toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(claude.requests).toHaveLength(0);
    expect(moby?.requests).toHaveLength(1);
    expect(answerOf()).toBeNull();

    button('Ask Claude instead')?.click();
    await answered();
    expect(answerOf()?.textContent).toBe('A lien is a claim.');
    expect(document.querySelector('.rl-qa .rl-note-name')?.textContent).toBe('Claude');
    expect(document.querySelector('.rl-qa-question')?.textContent).toBe('Who holds it?');
    expect(claude.requests).toHaveLength(1);
    expect(claude.requests[0]?.prompt).toBe('Who holds it?');
    // The failure is gone, and Claude answers the next question too.
    expect(document.querySelector('.rl-live-line-failed')).toBeNull();
    // The question was asked, so it is not left in the field to be asked again.
    expect(field()?.value).toBe('');
    expect(document.querySelector('.rl-qa .rl-agent-name')?.textContent).toBe('Claude');
  });

  it('leaves a question the person has changed since in the field, when Claude is asked the one that failed', async () => {
    const { editor, claude } = mount({
      moby: GATEWAY_DOWN,
      defaultAgent: 'moby',
      scope: 'folder',
      consent: { ...consent, '*|/repo': 'folder' },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Who holds it?');
    await vi.waitFor(() => expect(button('Ask Claude instead')).toBeDefined());
    await vi.waitFor(() => expect(field()?.value).toBe('Who holds it?'));
    const box = field()!;
    box.value = 'Who pays it?';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    button('Ask Claude instead')?.click();
    await answered();
    // The question that failed was asked, and what the person wrote since is theirs.
    expect(claude.requests[0]?.prompt).toBe('Who holds it?');
    expect(field()?.value).toBe('Who pays it?');
  });

  it('offers no other agent for the failure of one that has a toolbox', async () => {
    const { editor } = mount({
      moby: MOBY_SAYS,
      script: async function* ({ tools }) {
        await tools.initialize();
        yield { type: 'error', message: 'Claude has hit its usage limit.' };
      },
    });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('Who holds it?');
    await vi.waitFor(() => expect(document.querySelector('.rl-live-line-failed')).not.toBeNull());
    expect(button('Ask Moby instead')).toBeUndefined();
    expect(button('Ask Claude instead')).toBeUndefined();
  });
});

describe('who answered, in the bubble (#1595)', () => {
  const MODELS = [
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
  ];

  it('names the model beside the agent over every answer that was written by one', async () => {
    const { editor } = mount({ models: MODELS, chosenModel: 'sonnet' });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa .rl-agent-model')?.textContent).toBe('· Sonnet'),
    );
    ask('What is a lien?');
    await answered();
    expect(document.querySelector('.rl-qa .rl-note-name')?.textContent).toBe('Claude · Sonnet');
  });

  it('names the agent alone over the answer of one that lists no model', async () => {
    const { editor } = mount();
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What is a lien?');
    await answered();
    expect(document.querySelector('.rl-qa .rl-note-name')?.textContent).toBe('Claude');
  });
});

const geometry = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;

/**
 * Gives the editor a window `width` wide, with its text column from 260 to 940 and 24 of padding
 * either side, and the bubble a box of 400 by 200: happy-dom lays nothing out. What it returns is
 * what a test changes to change the window. One stand-in answers for every element, since a
 * second one on the same prototype would take the first one's place.
 */
function lay(editor: Editor, width: number) {
  const page = { width, bubble: { width: 400, height: 200 } };
  const { scrollDOM, contentDOM } = editor.view;
  Object.defineProperty(scrollDOM, 'clientWidth', { configurable: true, get: () => page.width });
  contentDOM.style.paddingLeft = '24px';
  contentDOM.style.paddingRight = '24px';
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === scrollDOM) return geometry(0, 52, page.width, 652);
    if (this === contentDOM) return geometry(260, 0, 940, 3000);
    if (this.classList.contains('rl-qa')) {
      return geometry(0, 0, page.bubble.width, page.bubble.height);
    }
    return geometry(0, 0, 0, 0);
  });
  return page;
}

describe('the bubble’s width in the margin (#1590)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is held to the margin where the rail lays it out, which a window of this size leaves 324', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    lay(editor, 1300);
    start(editor);
    expect(rail.pins).toHaveLength(1);
    // The column ends at 916, the rail starts at 960, and 16 are left to the window's edge.
    expect(bubble()?.style.maxWidth).toBe('324px');
  });

  it('is whole where the margin has the room, and is held again when the window narrows', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    const page = lay(editor, 1500);
    start(editor);
    expect(bubble()?.style.maxWidth).toBe('');
    page.width = 1250;
    window.dispatchEvent(new Event('resize'));
    expect(bubble()?.style.maxWidth).toBe('274px');
    // And whole again where the window is wide again.
    page.width = 1500;
    window.dispatchEvent(new Event('resize'));
    expect(bubble()?.style.maxWidth).toBe('');
  });

  it('is as wide as the margin where Ask places it itself, beside the column', () => {
    const { editor } = mount();
    lay(editor, 1300);
    start(editor);
    expect(bubble()?.style.left).toBe('960px');
    expect(bubble()?.style.maxWidth).toBe('324px');
  });
});

describe('the bubble moves by its top edge (#1590)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Drags the bubble's top edge by `dx`, `dy`, as a pointer does. */
  function dragTop(dx: number, dy: number, button = 0): void {
    const grip = document.querySelector<HTMLElement>('.rl-qa-grip')!;
    const at = (target: EventTarget, type: string, x: number, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button }),
      );
    at(grip, 'pointerdown', 500, 300);
    at(window, 'pointermove', 500 + dx / 2, 300 + dy / 2);
    at(window, 'pointermove', 500 + dx, 300 + dy);
    at(window, 'pointerup', 500 + dx, 300 + dy);
  }
  const spot = () => [bubble()!.style.left, bubble()!.style.top];

  it('follows the pointer from its top edge, and keeps its place while it is open', async () => {
    const { editor } = mount();
    lay(editor, 1500);
    start(editor);
    // Beside the column: 960, level with the selection's top (the editor's own top is 52).
    expect(bubble()!.style.left).toBe('960px');
    const [left, top] = [parseFloat(bubble()!.style.left), parseFloat(bubble()!.style.top)];
    dragTop(-300, 90);
    expect(spot()).toEqual([`${left - 300}px`, `${top + 90}px`]);
    // The text moves, the window is resized, an answer comes: it stays where it was left.
    editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
    window.dispatchEvent(new Event('resize'));
    ask('Q');
    await answered();
    expect(spot()).toEqual([`${left - 300}px`, `${top + 90}px`]);
  });

  it('is kept inside the window, and its top edge in view', () => {
    const { editor } = mount();
    lay(editor, 1500);
    start(editor);
    dragTop(-5000, -5000);
    // 16 from the left edge; at the top of the page, which is what shows under the editor's top.
    expect(spot()).toEqual(['16px', '0px']);
    dragTop(9000, 9000);
    // 1500 less its 400 and 16: the right edge; and its top edge a grip's reach above the window's
    // foot: 768 less 32, less the 52 that the editor starts at.
    expect(spot()).toEqual(['1084px', '684px']);
  });

  it('is as wide as it wants once it is moved: the cap of the margin it was in is taken away', () => {
    const { editor } = mount();
    lay(editor, 1300);
    start(editor);
    // Beside the column the margin leaves it 324 of its 400, and the cap holds it to that.
    expect(bubble()!.style.maxWidth).toBe('324px');
    dragTop(-300, 60);
    // In the text column it is no longer in the margin: the cap is gone, and the window's own
    // limit is all that is left, so that its resize edge can make it wider than the margin was.
    expect(bubble()!.style.maxWidth).toBe('');
    // A later place of it (the window's size, the text) does not put the cap back.
    window.dispatchEvent(new Event('resize'));
    editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
    expect(bubble()!.style.maxWidth).toBe('');
  });

  it('is as wide as it wants once it is moved off the rail, which held it to the margin', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    lay(editor, 1300);
    start(editor);
    expect(bubble()!.style.maxWidth).toBe('324px');
    dragTop(-300, 60);
    expect(bubble()!.style.maxWidth).toBe('');
  });

  it('is not moved by another button than the main one', () => {
    const { editor } = mount();
    lay(editor, 1500);
    start(editor);
    const before = spot();
    dragTop(-200, 50, 2);
    expect(spot()).toEqual(before);
  });

  it('lets the rail go when it is moved, and the rail does not take it back', () => {
    const rail = fakeRail();
    const { editor } = mount({ pinToRail: rail.pinToRail });
    lay(editor, 1500);
    start(editor);
    const held = rail.pins[0]!.held;
    expect(bubble()!.classList).toContain('rl-qa-railed');
    // The rail wrote its place, as it does.
    bubble()!.style.left = '960px';
    bubble()!.style.top = '295px';
    // A press on the strip is not a move: the rail keeps it.
    const grip = document.querySelector<HTMLElement>('.rl-qa-grip')!;
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, button: 0 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 500 }));
    expect(heardOf(held).release).toBe(0);
    dragTop(-200, 40);
    expect(heardOf(held).release).toBe(1);
    expect(spot()).toEqual(['760px', '335px']);
    expect(bubble()!.classList).not.toContain('rl-qa-railed');
    // It is its own again: the rail is not asked, and not told of a layout, whatever changes.
    const asked = rail.pinToRail.mock.calls.length;
    const told = heardOf(held).resized;
    window.dispatchEvent(new Event('resize'));
    editor.view.dispatch({ changes: { from: 0, insert: 'Added line.\n\n' } });
    expect(rail.pinToRail.mock.calls.length).toBe(asked);
    expect(heardOf(held).resized).toBe(told);
    expect(spot()).toEqual(['760px', '335px']);
    // The rail is let go once: closing the bubble does not release it again.
    key('Escape');
    expect(heardOf(held).release).toBe(1);
  });

  it('asks the editor’s scroller for the room under it, where it is moved below a short document', () => {
    const { editor } = mount();
    lay(editor, 1500);
    const scroller = editor.view.scrollDOM;
    vi.spyOn(scroller, 'clientHeight', 'get').mockImplementation(
      () => 400 + (parseFloat(scroller.style.paddingBottom) || 0),
    );
    start(editor);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(380);
    dragTop(0, 200);
    // 300 + 380 + 16 is 296 more than the scroller's 400.
    expect(scroller.style.paddingBottom).toBe('296px');
    key('Escape');
    expect(scroller.style.paddingBottom).toBe('');
  });

  it('is placed by the text again for the next question, and not where the last was left', () => {
    const { editor } = mount();
    lay(editor, 1500);
    start(editor);
    const placedBy = spot();
    dragTop(-300, 120);
    expect(spot()).not.toEqual(placedBy);
    key('Escape');
    start(editor);
    expect(spot()).toEqual(placedBy);
  });
});

describe('an Ask that suggests changes (#1593)', () => {
  /** An agent that reads the document, makes the changes, and answers. */
  const changes = (...edits: [string, string][]): FakeScript =>
    async function* ({ tools }) {
      await tools.initialize();
      await tools.call('view', {});
      for (const [old_str, new_str] of edits) await tools.call('str_replace', { old_str, new_str });
      yield { type: 'done', finalText: 'Done: the changes are in the text.' };
    };
  const SENIOR: [string, string] = ['first lien', 'senior lien'];
  const OUTSIDE: [string, string] = [
    'The Borrower shall pay on time.',
    'The Borrower shall pay on time, in full.',
  ];

  const list = () => document.querySelector<HTMLElement>('.rl-qa-changes');
  const listTitle = () => document.querySelector('.rl-qa-change-line')?.textContent;
  const reachCard = () => document.querySelector<HTMLElement>('.rl-qa-reach');
  const held = (editor: Editor) =>
    [...editor.view.dom.querySelectorAll('.rl-qa-held')].map((el) => el.textContent);

  /** Opens an Ask on `text`, asks, and waits for the answer. */
  async function asked(
    text: string,
    script: FakeScript,
    options: Options = {},
    question = 'Can you tighten this?',
  ) {
    const mounted = mount({ edits: true, ...options, script });
    select(mounted.editor, text);
    mounted.editor.commands.run('ask.start');
    ask(question);
    await answered();
    return mounted;
  }

  it('leaves the agent’s change in the text as a tracked change in its name, and lists it', async () => {
    const { editor, ask: asking } = await asked('first lien', changes(SENIOR));
    const marks = parse(editor.getDoc()).marks;
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ kind: 'sub' });
    expect(marks[0]?.entry.by).toBe('claude-ada');
    expect(marks[0]?.payload).toBe('first');
    // The bubble stays, the text it is about is tinted still, and one quiet line says it (#1880).
    expect(asking.isOpen()).toBe(true);
    expect(editor.view.dom.querySelector('.rl-qa-target')).not.toBeNull();
    expect(listTitle()).toBe('Claude changed the text · Show');
    expect(reachCard()?.hidden).toBe(true);
  });

  it('says in the first-run question that it may suggest changes to the selection, and not that it changes nothing', async () => {
    const { editor } = mount({ edits: true, scope: 'folder' });
    select(editor, 'first lien');
    editor.commands.run('ask.start');
    ask('What?');
    await vi.waitFor(() =>
      expect(document.querySelector('.rl-qa .rl-ask-note')?.textContent).toBe(
        'Claude reads files here to answer, and may suggest changes to your selection. Your answer holds for every agent. To stop being asked, set Agents may read in Preferences › Agents.',
      ),
    );
  });

  it('offers no decision in the bubble: the change’s card in the margin has Accept and Reject', async () => {
    await asked('first lien', changes(SENIOR));
    expect([...list()!.querySelectorAll('button')].map((found) => found.textContent)).toEqual([
      'Show',
    ]);
    expect(button('Accept')).toBeUndefined();
    expect(list()?.querySelector('.rl-dot')).toBeNull();
  });

  it('writes nothing for a question that suggests nothing, and offers nothing to decide', async () => {
    const { editor } = await asked('first lien', answers('A lien is a claim.'));
    expect(parse(editor.getDoc()).marks).toEqual([]);
    expect(list()?.hidden).toBe(true);
  });

  it('writes nothing, as before, where the host does not write', async () => {
    const mounted = mount({ script: changes(SENIOR) });
    select(mounted.editor, 'first lien');
    mounted.editor.commands.run('ask.start');
    ask('Can you tighten this?');
    await answered();
    expect(mounted.editor.getDoc()).toBe(DOC);
    expect(list()?.hidden).toBe(true);
  });

  it('says the change was accepted on its card, and undecided again when Undo takes that back', async () => {
    const { editor } = await asked('first lien', changes(SENIOR));
    // As the card in the margin does.
    editor.accept(parse(editor.getDoc()).marks.map(({ id }) => id));
    expect(editor.getDoc()).toContain('senior lien');
    expect(listTitle()).toBe('Claude’s change was accepted');
    expect(undo(editor.view)).toBe(true);
    expect(parse(editor.getDoc()).marks).toHaveLength(1);
    expect(listTitle()).toBe('Claude changed the text · Show');
  });

  it('says the change was rejected on its card: the words are as they were', async () => {
    const { editor } = await asked('first lien', changes(SENIOR));
    editor.reject(parse(editor.getDoc()).marks.map(({ id }) => id));
    expect(editor.getDoc()).toBe(DOC);
    expect(listTitle()).toBe('Claude’s change was rejected');
  });

  it('says the change is no longer in the text when Undo takes the agent’s edit back whole', async () => {
    const { editor } = await asked('first lien', changes(SENIOR));
    expect(undo(editor.view)).toBe(true);
    expect(editor.getDoc()).toBe(DOC);
    expect(listTitle()).toBe('Claude’s change is no longer in the text');
  });

  it('shows the change: the caret goes to it', async () => {
    const { editor } = await asked('first lien', changes(SENIOR));
    editor.view.dispatch({ selection: { anchor: 0 } });
    button('Show')?.click();
    const [mark] = parse(editor.getDoc()).marks;
    const first = mark!.segments[0]!.open.from;
    const last = mark!.segments.at(-1)!;
    const head = editor.view.state.selection.main.head;
    expect(head).toBeGreaterThanOrEqual(first);
    expect(head).toBeLessThanOrEqual(last.close?.to ?? last.content.to);
  });

  it('counts the changes of a follow-up with the first, as each is decided', async () => {
    let turn = 0;
    const { editor } = await asked('The Lender shall hold a first lien', async function* (run) {
      yield* (turn++ === 0 ? changes(SENIOR) : changes(['Lender', 'Mortgagee']))(run);
    });
    expect(listTitle()).toBe('Claude changed the text · Show');
    ask('And the Lender?');
    await vi.waitFor(() => expect(listTitle()).toBe('Claude made 2 changes · Show'), {
      timeout: 2000,
    });
    const [first, second] = parse(editor.getDoc()).marks;
    editor.accept([first!.id]);
    expect(listTitle()).toBe('1 of Claude’s 2 changes are undecided · Show');
    editor.accept([second!.id]);
    expect(editor.getDoc()).toContain('Mortgagee shall hold a senior lien');
    expect(listTitle()).toBe('Claude’s 2 changes were accepted');
  });

  it('judges a change by the words that are selected now: a second edit of the words it just wrote is inside', async () => {
    const { editor } = await asked(
      'first lien',
      changes(SENIOR, ['senior lien', 'senior secured lien']),
    );
    expect(reachCard()?.hidden).toBe(true);
    expect(editor.getDoc()).toContain('secured');
    for (const mark of parse(editor.getDoc()).marks) expect(mark.entry.by).toBe('claude-ada');
  });

  it('keeps the bubble when the agent changes all the words it was asked about', async () => {
    const { ask: asking } = await asked(
      'first lien',
      changes(['first lien', 'senior secured lien']),
    );
    expect(asking.isOpen()).toBe(true);
    expect(listTitle()).toBe('Claude changed the text · Show');
  });

  it('keeps each turn’s changes for the chat, by their marks', async () => {
    const { editor, turns } = await asked('first lien', changes(SENIOR), { chat: true });
    expect(turns).toHaveLength(1);
    expect(turns[0]?.changes).toEqual([
      expect.objectContaining({
        kind: 'replace',
        // The change is as the text records it, word by word.
        old: 'first',
        new: 'senior',
        ids: parse(editor.getDoc()).marks.map(({ id }) => id),
      }),
    ]);
  });

  describe('where it reaches past the selection', () => {
    const both = () => changes(SENIOR, OUTSIDE);

    it('asks first, writes nothing outside, and marks in the text what it wants to change', async () => {
      const { editor } = await asked('first lien', both());
      // The change inside the selection is made; the one outside is not.
      expect(parse(editor.getDoc()).marks).toHaveLength(1);
      expect(editor.getDoc()).not.toContain(', in full');
      expect(reachCard()?.hidden).toBe(false);
      expect(reachCard()?.textContent).toContain('Claude wants to change 1 more paragraph. Allow?');
      expect(held(editor).join('')).toContain('The Borrower shall pay on time.');
      expect(held(editor).join('')).not.toContain('Lender');
      // It is in the color the document gives the agent, which the card's dot has too.
      const color = colorsOf(editor.view.state).get('claude-ada');
      expect(editor.view.dom.querySelector('.rl-qa-held')?.classList).toContain(
        `rl-author-${color}`,
      );
      expect(document.querySelector('.rl-qa-reach-title')?.classList).toContain(
        `rl-author-${color}`,
      );
      expect(listTitle()).toBe('Claude changed the text · Show');
    });

    it('writes it when the person allows, joined to the question’s step, and the marking goes', async () => {
      const { editor } = await asked('first lien', both());
      button('Allow')?.click();
      await vi.waitFor(() => expect(reachCard()?.hidden).toBe(true), { timeout: 2000 });
      expect(editor.getDoc()).toContain(', in full');
      for (const mark of parse(editor.getDoc()).marks) expect(mark.entry.by).toBe('claude-ada');
      expect(held(editor)).toEqual([]);
      expect(listTitle()).toBe('Claude made 2 changes · Show');
      // One Undo takes back all the question’s changes.
      expect(undo(editor.view)).toBe(true);
      expect(editor.getDoc()).toBe(DOC);
    });

    it('drops it when the person says Only the Selection, and the marking goes', async () => {
      const { editor } = await asked('first lien', both());
      button('Only the Selection')?.click();
      expect(reachCard()?.hidden).toBe(true);
      expect(held(editor)).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(editor.getDoc()).not.toContain(', in full');
      expect(listTitle()).toBe('Claude changed the text · Show');
    });

    it('takes the marking away when the bubble goes, and with it what was held', async () => {
      const { editor } = await asked('first lien', both());
      key('Escape');
      expect(held(editor)).toEqual([]);
      expect(editor.getDoc()).not.toContain(', in full');
    });

    it('marks the whole paragraph, as many lines as it has, and follows the text as it is edited', async () => {
      const doc = '# Loan\n\nThe Lender holds a first lien.\n\nThe Borrower shall\npay on time.\n';
      const { editor } = await asked(
        'first lien',
        changes(['The Borrower shall\npay on time.', 'The Borrower shall pay on time, in full.']),
        { doc },
      );
      expect(reachCard()?.hidden).toBe(false);
      expect(held(editor)).toEqual(['The Borrower shall', 'pay on time.']);
      editor.view.dispatch({ changes: { from: 0, insert: 'Added.\n\n' } });
      expect(held(editor)).toEqual(['The Borrower shall', 'pay on time.']);
    });
  });
});
