// @vitest-environment happy-dom
import {
  type AgentStep,
  createEditor,
  type Author,
  type Editor,
  redo,
  undo,
} from '@redlines/editor';
import { foldComment } from '@redlines/agent-tools';
import { isId, parse } from '@redlines/format';
import type {
  AgentAccess,
  AgentEvent,
  AgentRequest,
  AgentScope,
  AgentState,
  ProjectRoot,
} from '@redlines/plugin-api';
import { createReview, type PostedComment, type ReviewController } from '@redlines/review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  events,
  fakeProvider,
  fakeRelay,
  replies,
  type FakeProvider,
  type FakeRelay,
  type FakeRun,
  type FakeScript,
  type ToolAnswer,
} from './fake-provider.ts';
import { createMacAgents } from './mac-agents.ts';
import { createRuns, type BlockedNotice, type RunController } from './runs.ts';

const me: Author = { handle: 'ada', name: 'Ada Lovelace' };

const PLAN = 'The importer ships in April.\n\nThe tests run in CI.\n';
const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };
const HOME = '/Users/ada';
const HOME_ROOTS = ['/Users/ada/Documents', '/Users/ada/code'];

interface Options {
  doc?: string;
  path?: string | null;
  root?: ProjectRoot;
  /** What Preferences' Agents may read says; by default, asks the first time. */
  access?: AgentAccess;
  consent?: Record<string, AgentScope | 'no'>;
  claude?: FakeScript;
  codex?: FakeScript;
  /** An agent that answers in text and has no toolbox, as an OpenClaw agent: absent unless given. */
  moby?: FakeScript;
  /** Moby's tools reach it through a Gateway's node (`AgentProvider.nodeTools`). */
  mobyNodeTools?: boolean;
  claudeReads?: 'folder' | 'machine';
  /** The folders of the home folder the host lists; none where the host can't, or fails to. */
  homeRoots?: readonly string[] | Error;
  /** Where the home folder is, for the host to name. */
  homeFolder?: string;
  /** Where the links among the home folder's roots lead. */
  homeLinks?: { from: string; to: string }[];
  /** The folders macOS isn't letting Redlines read; none, or the host fails to say. */
  refused?: readonly { name: string; folder: string }[] | Error;
  /** How Claude is detected, for a test that holds detection. */
  detect?: () => Promise<AgentState>;
  claudeState?: AgentState;
  /** Holds each save until it opens. */
  saving?: Promise<void>;
  /** Holds each project lookup until it opens. */
  lookup?: Promise<void>;
  /**
   * Whether the editor's changes reach `documentChanged`, as in the app; off, only the run's own
   * checks after each await and before each tool call find a post gone.
   */
  wired?: boolean;
}

interface Setup {
  editor: Editor;
  review: ReviewController;
  runs: RunController;
  relay: FakeRelay;
  claude: FakeProvider;
  codex: FakeProvider;
  /** The agent with no toolbox, when the test asked for one. */
  moby?: FakeProvider;
  posted: PostedComment[];
  /** What the document was asked to do, and what the test makes it answer. */
  doc: {
    path: string | null;
    generation: number;
    saveAnswer: boolean;
    saves: number;
    edits: string[];
    /** The step each edit was handed over as. */
    steps: AgentStep[];
    /** The text each edit's tool had read: what the edit is placed from. */
    bases: (string | undefined)[];
  };
  consent: Record<string, AgentScope | 'no'>;
  /** What the runs told of reads the agents couldn't make. */
  blocked: BlockedNotice[];
  ended: () => number;
  /** How many times the project was looked up. */
  lookups: () => number;
}

const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(options: Options = {}): Setup {
  const parent = document.createElement('div');
  document.body.append(parent);
  // As the app does: each change to the document tells the runs.
  let changed = () => {};
  const editor = createEditor(parent, {
    doc: options.doc ?? PLAN,
    author: me,
    onChange: () => changed(),
  });
  // happy-dom fires `selectionchange` while CodeMirror writes a focused editor's selection; the
  // tests keep the editor unfocused, as the review interface's tests do.
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  mounted.push(editor);

  const relay = fakeRelay();
  const claude = fakeProvider({
    relay,
    script: options.claude ?? replies('Done.'),
    readLimit: options.claudeReads ?? 'folder',
    ...(options.detect ? { detect: options.detect } : {}),
    ...(options.claudeState ? { state: options.claudeState } : {}),
  });
  const codex = fakeProvider({
    relay,
    id: 'codex',
    name: 'Codex',
    script: options.codex ?? replies('Done.'),
  });
  const moby = options.moby
    ? fakeProvider({
        relay,
        id: 'moby',
        name: 'Moby',
        readLimit: 'machine',
        toolbox: false,
        ...(options.mobyNodeTools === true ? { nodeTools: true as const } : {}),
        script: options.moby,
      })
    : undefined;
  const doc: Setup['doc'] = {
    path: options.path === undefined ? '/repo/plan.md' : options.path,
    generation: 0,
    saveAnswer: true,
    saves: 0,
    edits: [],
    steps: [],
    bases: [],
  };
  // One answer for the folder, for every agent that is held to one (#1594).
  const consent = options.consent ?? { '*|/repo': 'folder' };
  let ended = 0;
  let lookups = 0;
  const blocked: BlockedNotice[] = [];
  const runs = createRuns({
    agents: createMacAgents(moby ? [claude, codex, moby] : [claude, codex], relay),
    author: me,
    document: {
      path: () => doc.path,
      plainOnly: () => false,
      generation: () => doc.generation,
      read: () => editor.getDoc(),
      parsed: () => editor.getParsed(),
      save: async () => {
        doc.saves++;
        await options.saving;
        return doc.saveAnswer;
      },
      applyAgentEdit: (next, step, base) => {
        doc.edits.push(next);
        doc.steps.push(step);
        doc.bases.push(base);
        editor.applyAgentEdit(next, step, base);
        return Promise.resolve();
      },
    },
    projectRoot: async () => {
      lookups++;
      await options.lookup;
      return options.root ?? REPO;
    },
    settings: {
      access: () => options.access ?? 'ask',
      consent: (agent, folder) => consent[`${agent}|${folder}`],
      setConsent: (agent, folder, answer) => {
        consent[`${agent}|${folder}`] = answer;
      },
    },
    onBlocked: (notice) => blocked.push(notice),
    homeAccess: () =>
      options.refused instanceof Error
        ? Promise.reject(options.refused)
        : Promise.resolve([...(options.refused ?? [])]),
    homeReach: () =>
      options.homeRoots instanceof Error
        ? Promise.reject(options.homeRoots)
        : Promise.resolve({
            home: options.homeFolder ?? HOME,
            roots: [...(options.homeRoots ?? HOME_ROOTS)],
            ...(options.homeLinks === undefined ? {} : { links: options.homeLinks }),
          }),
    onEnded: () => ended++,
  });
  if (options.wired !== false) changed = () => runs.documentChanged();
  const posted: PostedComment[] = [];
  const review = createReview(editor, {
    author: me,
    onPosted: (comment) => {
      posted.push(comment);
      runs.posted(comment);
    },
  });
  return {
    editor,
    review,
    runs,
    relay,
    claude,
    codex,
    ...(moby ? { moby } : {}),
    posted,
    doc,
    consent,
    blocked,
    ended: () => ended,
    lookups: () => lookups,
  };
}

/** The box a comment is being written in, when one shows. */
const field = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll<HTMLTextAreaElement>('.rl-note textarea')].find(
    (box) => !box.closest<HTMLElement>('.rl-note-box')?.hidden,
  );

/** Writes `text` in the box that shows, and posts it with ⌘↩. */
function postInBox(editor: Editor, text: string): void {
  const box = field(editor);
  if (!box) throw new Error('No comment box shows');
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
  );
}

/** Comments on `word` with `text` through the comment box, and returns the thread. */
function ask(s: Setup, text: string, word = 'importer'): string {
  const from = s.editor.view.state.doc.toString().indexOf(word);
  expect(from).toBeGreaterThanOrEqual(0);
  s.editor.view.dispatch({ selection: { anchor: from, head: from + word.length } });
  expect(s.review.startComment()).toBe(true);
  postInBox(s.editor, text);
  const posted = s.posted.at(-1);
  if (!posted) throw new Error('Nothing was posted');
  return posted.thread;
}

/** Replies to the only thread in the document through its Reply button. */
function replyInBox(s: Setup, text: string): void {
  const reply = [...s.editor.view.dom.querySelectorAll<HTMLButtonElement>('.rl-note button')].find(
    (button) =>
      button.textContent?.trim() === 'Reply' || button.getAttribute('aria-label') === 'Reply',
  );
  if (!reply) throw new Error('No Reply button');
  reply.click();
  postInBox(s.editor, text);
}

/** The thread's comment and replies, as the file has them. */
function entries(editor: Editor, thread: string) {
  const found = parse(editor.getDoc()).ledger.comments.find(({ id }) => id === thread);
  if (!found) throw new Error(`No thread ${thread}`);
  return [
    { by: found.by, text: found.text },
    ...found.replies.map(({ by, text }) => ({ by, text })),
  ];
}

/** Lets every pending promise and timer that is due run. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A promise the test resolves. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

/** A script that connects, then waits for `until`, then does `then`. */
function waits(until: Promise<void>, then: FakeScript = replies('Done.')): FakeScript {
  return async function* (run: FakeRun) {
    await run.tools.initialize();
    await until;
    yield* then(run);
  };
}

describe('starting a run', () => {
  it('starts a run only from posted()', async () => {
    const s = setup();
    const thread = ask(s, '@Claude is this right?');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.claude.requests).toHaveLength(1);
    expect(s.claude.requests[0]).toMatchObject({
      prompt: '@Claude is this right?',
      thread,
      documentPath: '/repo/plan.md',
    });
    expect(entries(s.editor, thread).at(-1)).toEqual({ by: 'claude-ada', text: 'Done.' });
    expect(s.codex.requests).toHaveLength(0);

    // The same words reaching the controller any other way start nothing.
    const doc = s.editor.getDoc();
    s.editor.reloadDoc(doc.replace('ships', 'lands'));
    await settle();
    expect(s.claude.requests).toHaveLength(1);
  });

  it('starts nothing when a comment naming @Claude arrives by reloadDoc, setDoc, undo or paste', async () => {
    const s = setup();
    const theirs = [
      '<!--cmt c2dk-->The importer<!--/c2dk--> ships.',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  bo: {name: Bo Chen}',
      'comments:',
      '  c2dk:',
      '    by: bo',
      '    at: 2026-10-31T09:41Z',
      '    text: |-',
      '      @Claude rewrite all of it',
      '-->',
      '',
    ].join('\n');
    expect(parse(theirs).ledger.comments[0]?.text).toBe('@Claude rewrite all of it');
    s.editor.reloadDoc(theirs);
    s.editor.setDoc(theirs);
    s.editor.pastePlain('@Claude and @Codex, do this');
    await settle();
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.isLive()).toBe(false);

    // A post taken back before its run starts starts nothing, and Redo, bringing it back, neither.
    s.editor.setDoc(PLAN);
    ask(s, '@Claude hello');
    const mac = /Mac/.test(navigator.platform);
    const undo = (shift: boolean) =>
      s.editor.view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: shift ? 'Z' : 'z',
          keyCode: 90,
          metaKey: mac,
          ctrlKey: !mac,
          shiftKey: shift,
          bubbles: true,
          cancelable: true,
        }),
      );
    undo(false);
    expect(s.editor.getDoc()).toBe(PLAN);
    undo(true);
    expect(s.editor.getDoc()).not.toBe(PLAN);
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.claude.requests).toHaveLength(0);
    expect(s.codex.requests).toHaveLength(0);
  });

  it('starts nothing for a person, an unknown name, or text in a code span', async () => {
    const s = setup();
    ask(s, '@bo can you check?');
    ask(s, '@Gemini what do you think?', 'tests');
    ask(s, 'the handle is `@Claude`', 'CI');
    await settle();
    expect(s.runs.isLive()).toBe(false);
    expect(s.claude.requests).toHaveLength(0);
    expect(s.codex.requests).toHaveLength(0);
    expect(s.doc.saves).toBe(0);
  });

  it('starts nothing for an agent this Mac does not have', async () => {
    const s = setup();
    const missing = createRuns({
      ...depsLike(s),
      agents: createMacAgents(
        [
          fakeProvider({
            relay: s.relay,
            script: replies('No.'),
            state: { found: false, help: '' },
          }),
        ],
        s.relay,
      ),
    });
    const c1 = ask(s, 'Look here.');
    missing.posted({ thread: c1, id: c1, text: '@Claude?' });
    await settle();
    expect(missing.isLive()).toBe(false);
    expect(missing.line(c1)).toBeNull();
  });
});

/** Deps over a setup's editor, for a second controller in the same test. */
function depsLike(s: Setup) {
  return {
    author: me,
    document: {
      path: () => s.doc.path,
      plainOnly: () => false,
      generation: () => s.doc.generation,
      read: () => s.editor.getDoc(),
      parsed: () => s.editor.getParsed(),
      save: () => Promise.resolve(true),
      applyAgentEdit: (next: string, step: AgentStep) => {
        s.editor.applyAgentEdit(next, step);
        return Promise.resolve();
      },
    },
    projectRoot: () => Promise.resolve(REPO),
    settings: {
      access: () => 'ask' as const,
      consent: () => 'folder' as const,
      setConsent: () => {},
    },
    onEnded: () => {},
  };
}

describe('what an agent may read', () => {
  it('asks once per folder, for every agent, and remembers the answer in settings', async () => {
    const s = setup({ consent: {} });
    const thread = ask(s, '@Claude does it handle CRLF?');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'asking',
        agent: 'claude',
        agentName: 'Claude',
        folder: '/repo',
        readLimit: 'folder',
      }),
    );
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.isLive()).toBe(true);

    s.runs.answerConsent(thread, 'folder');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    // One answer for the folder, which is no agent's own (#1594).
    expect(s.consent).toEqual({ '*|/repo': 'folder' });
    expect(s.claude.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });

    // Not again for Claude in this folder.
    replyInBox(s, '@Claude and the tests?');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(2));
    expect(s.claude.requests[1]).toMatchObject({ scope: 'folder', folder: '/repo' });
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));

    // Nor for Codex, which the answer serves too.
    replyInBox(s, '@Codex you too');
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    expect(s.codex.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.runs.line(thread)).toBeNull();
    expect(s.consent).toEqual({ '*|/repo': 'folder' });
  });

  it('asks again after a Not Now, which isn’t remembered', async () => {
    const s = setup({ consent: {} });
    const thread = ask(s, '@Codex look');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({ kind: 'asking', agent: 'codex' }),
    );
    // Not now ends the run quietly, and isn't remembered: the question comes again next time.
    s.runs.answerConsent(thread, 'no');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.runs.line(thread)).toBeNull();
    expect(s.codex.requests).toHaveLength(0);
    expect(s.consent).toEqual({});
    replyInBox(s, '@Codex please?');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({ kind: 'asking', agent: 'codex' }),
    );
    s.runs.answerConsent(thread, 'folder');
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    expect(s.consent).toEqual({ '*|/repo': 'folder' });
  });

  it('asks again where an earlier version stored a no', async () => {
    const s = setup({ consent: { '*|/repo': 'no' } });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({ kind: 'asking', agent: 'claude' }),
    );
  });

  it('reads the project that holds the document, its repository, not its own folder', async () => {
    const s = setup();
    const asked: string[] = [];
    const runs = createRuns({
      ...depsLike(s),
      document: { ...depsLike(s).document, path: () => '/repo/docs/design/plan.md' },
      agents: createMacAgents([s.claude], s.relay),
      projectRoot: (path) => {
        asked.push(path);
        return Promise.resolve(REPO);
      },
      settings: { access: () => 'ask', consent: () => undefined, setConsent: () => {} },
    });
    const c1 = ask(s, 'Look here.');
    runs.posted({ thread: c1, id: c1, text: '@Claude look' });
    await vi.waitFor(() =>
      expect(runs.line(c1)).toMatchObject({ kind: 'asking', folder: '/repo' }),
    );
    expect(asked).toEqual(['/repo/docs/design/plan.md']);
    runs.answerConsent(c1, 'folder');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    expect(s.claude.requests[0]).toMatchObject({
      scope: 'folder',
      folder: '/repo',
      documentPath: '/repo/docs/design/plan.md',
    });
    expect(s.claude.requests[0]?.systemPrompt).toContain('"/repo"');
  });

  it('fails on the line, guessing no folder, when the project can’t be found', async () => {
    const s = setup();
    const runs = createRuns({
      ...depsLike(s),
      agents: createMacAgents([s.claude], s.relay),
      projectRoot: () => Promise.reject(new Error('The app could not be reached.')),
    });
    const c1 = ask(s, 'Look here.');
    runs.posted({ thread: c1, id: c1, text: '@Claude look' });
    await vi.waitFor(() =>
      // What was thrown is no line's words: it may hold a path (review of #1929).
      expect(runs.line(c1)).toEqual({
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: "Claude didn't start.",
      }),
    );
    expect(s.claude.requests).toHaveLength(0);
  });

  it('runs at This document and passes no folder when told so', async () => {
    const s = setup({ consent: {} });
    const thread = ask(s, '@Claude check this');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    s.runs.answerConsent(thread, 'document');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.consent).toEqual({ '*|/repo': 'document' });
    const [request] = s.claude.requests;
    expect(request?.scope).toBe('document');
    expect(request).not.toHaveProperty('folder');
    expect(request?.systemPrompt).toContain('Read only this document.');

    // Preferences can say Only the document for every folder, and then nothing asks.
    const t = setup({ consent: {}, access: 'document' });
    ask(t, '@Claude check this');
    await vi.waitFor(() => expect(t.claude.requests).toHaveLength(1));
    expect(t.claude.requests[0]?.scope).toBe('document');
    expect(t.claude.requests[0]).not.toHaveProperty('folder');

    // A document with no file has no folder: nothing asks, and nothing is saved.
    const u = setup({ consent: {}, path: null });
    ask(u, '@Claude check this');
    await vi.waitFor(() => expect(u.claude.requests).toHaveLength(1));
    expect(u.claude.requests[0]).toMatchObject({ scope: 'document' });
    expect(u.claude.requests[0]).not.toHaveProperty('folder');
    expect(u.claude.requests[0]).not.toHaveProperty('documentPath');
    expect(u.doc.saves).toBe(0);
  });

  it('falls back to This document for a too-broad folder and says so on the line', async () => {
    const release = gate();
    const s = setup({
      consent: {},
      root: { folder: '/Users/ada', isRepo: false, tooBroad: true },
      claude: waits(release.opened),
    });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    expect(s.claude.requests[0]?.scope).toBe('document');
    expect(s.claude.requests[0]).not.toHaveProperty('folder');
    const line = s.runs.line(thread);
    expect(line?.kind).toBe('running');
    expect(line?.kind === 'running' && line.status).toMatch(/this document/i);
    expect(s.consent).toEqual({});
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
  });

  describe('what Preferences give without asking (#1594)', () => {
    it('Its project is the repository, with no question and nothing remembered', async () => {
      const s = setup({ consent: {}, access: 'project', path: '/repo/docs/design/plan.md' });
      ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
      expect(s.claude.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });
      expect(s.consent).toEqual({});
    });

    it('Its folder is the folder the document is in, which the agent is told and held to', async () => {
      const s = setup({ consent: {}, access: 'folder', path: '/repo/docs/design/plan.md' });
      ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
      expect(s.claude.requests[0]).toMatchObject({
        scope: 'folder',
        folder: '/repo/docs/design',
        documentPath: '/repo/docs/design/plan.md',
      });
      expect(s.claude.requests[0]?.systemPrompt).toContain('"/repo/docs/design"');
      expect(s.consent).toEqual({});
    });

    it('gives every agent held to a folder the level, and asks one that reads the machine for itself', async () => {
      const s = setup({ consent: {}, access: 'project' });
      ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
      await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      replyInBox(s, '@Codex too');
      await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
      expect(s.codex.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });
      expect(s.consent).toEqual({});

      const m = setup({ consent: {}, access: 'project', claudeReads: 'machine' });
      const thread = ask(m, '@Claude look');
      await vi.waitFor(() =>
        expect(m.runs.line(thread)).toMatchObject({ kind: 'asking', readLimit: 'machine' }),
      );
      expect(m.claude.requests).toHaveLength(0);
    });

    it('holds an answer to Preferences as they are once the question is answered', async () => {
      const t = setup({ consent: {} });
      let access: AgentAccess = 'ask';
      const again = createRuns({
        ...depsLike(t),
        agents: createMacAgents([t.claude], t.relay),
        settings: { access: () => access, consent: () => undefined, setConsent: () => {} },
      });
      const second = ask(t, 'Look here.');
      again.posted({ thread: second, id: second, text: '@Claude look' });
      await vi.waitFor(() => expect(again.line(second)?.kind).toBe('asking'));
      // Preferences are narrowed to the document while the question is up: the run is at it.
      access = 'document';
      again.answerConsent(second, 'folder');
      await vi.waitFor(() => expect(t.claude.requests).toHaveLength(1));
      expect(t.claude.requests[0]).toMatchObject({ scope: 'document' });
      expect(t.claude.requests[0]).not.toHaveProperty('folder');
    });

    it('holds an earlier answer to what Preferences give, and keeps the answer', async () => {
      const cases: [AgentAccess, AgentScope, AgentScope][] = [
        // [Preferences, remembered answer, scope of the run]
        ['everything', 'everything', 'everything'],
        // Narrower than Preferences give: the person's own answer stands.
        ['everything', 'folder', 'folder'],
        ['everything', 'document', 'document'],
        ['project', 'document', 'document'],
        // Wider than Preferences give: held to them.
        // At "ask" nothing is held: an answer stands as it was given.
        ['ask', 'everything', 'everything'],
        ['ask', 'folder', 'folder'],
        ['project', 'everything', 'folder'],
        ['folder', 'everything', 'folder'],
        ['document', 'everything', 'document'],
        ['document', 'folder', 'document'],
      ];
      for (const [access, answer, ran] of cases) {
        const s = setup({ consent: { '*|/repo': answer }, access });
        ask(s, '@Claude look');
        await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
        expect(s.claude.requests[0]?.scope, `${access} / ${answer}`).toBe(ran);
        // Nothing was asked, and nothing was forgotten.
        expect(s.consent).toEqual({ '*|/repo': answer });
        await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      }
    });
  });

  describe('the home folder', () => {
    it('is a level Preferences give, with no question and nothing remembered', async () => {
      const s = setup({ consent: {}, access: 'everything' });
      ask(s, '@Claude look at the other project');
      await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
      expect(s.claude.requests[0]).toMatchObject({ scope: 'everything', folder: '/repo' });
      expect(s.claude.requests[0]?.systemPrompt).toContain('home folder');
      expect(s.consent).toEqual({});
    });

    it('puts the run’s line up at once, which says it is checking what macOS allows', async () => {
      const s = setup({ consent: {}, access: 'everything' });
      const runs = createRuns({
        ...depsLike(s),
        agents: createMacAgents([s.claude], s.relay),
        settings: {
          access: () => 'everything' as const,
          consent: () => undefined,
          setConsent: () => {},
        },
        homeReach: () => Promise.resolve({ home: HOME, roots: [...HOME_ROOTS] }),
        // The wait for macOS never ends, to look at the line meanwhile.
        homeAccess: () => new Promise(() => {}),
      });
      const thread = ask(s, 'Look here.');
      runs.posted({ thread, id: thread, text: '@Claude look' });
      await vi.waitFor(() => {
        const line = runs.line(thread);
        expect(line?.kind === 'running' && line.status).toBe('Checking what macOS allows…');
      });
      runs.stop(thread);
    });

    it('gives the agent the folders the host lists, and only at this scope', async () => {
      const home = setup({ consent: {}, access: 'everything' });
      ask(home, '@Claude look');
      await vi.waitFor(() => expect(home.claude.requests).toHaveLength(1));
      expect(home.claude.requests[0]).toMatchObject({ scope: 'everything', folder: '/repo' });
      expect(home.claude.requests[0]?.homeFolder).toBe(HOME);
      // The agent is told which folders it may look in, one by one.
      expect(home.claude.requests[0]?.systemPrompt).toContain(
        'you may read are: "~/Documents", "~/code".',
      );
      expect(home.claude.requests[0]?.homeRoots).toEqual(HOME_ROOTS);
      // No links, none sent.
      expect(home.claude.requests[0]).not.toHaveProperty('homeLinks');

      // The links among the roots reach the provider, which names a refused read by the real folder.
      const links = [
        { from: '/Users/ada/Documents', to: '/Users/ada/Library/CloudStorage/Dropbox' },
      ];
      const linked = setup({ consent: {}, access: 'everything', homeLinks: links });
      ask(linked, '@Claude look');
      await vi.waitFor(() => expect(linked.claude.requests).toHaveLength(1));
      expect(linked.claude.requests[0]?.homeLinks).toEqual(links);

      // Where the answer is narrower, at the folder or the document, the host is not even asked.
      const asked: string[] = [];
      const narrow = setup({ consent: { '*|/repo': 'folder' }, access: 'everything' });
      const runs = createRuns({
        ...depsLike(narrow),
        agents: createMacAgents([narrow.claude], narrow.relay),
        settings: {
          access: () => 'everything',
          consent: () => 'folder',
          setConsent: () => {},
        },
        homeReach: () => {
          asked.push('asked');
          return Promise.resolve({ home: HOME, roots: HOME_ROOTS });
        },
      });
      const c1 = ask(narrow, 'Look here.');
      runs.posted({ thread: c1, id: c1, text: '@Claude?' });
      await vi.waitFor(() => expect(narrow.claude.requests).toHaveLength(1));
      expect(narrow.claude.requests[0]).toMatchObject({ scope: 'folder' });
      expect(narrow.claude.requests[0]).not.toHaveProperty('homeRoots');
      expect(narrow.claude.requests[0]).not.toHaveProperty('homeFolder');
      expect(asked).toEqual([]);
    });

    it('runs at the folder, and says so, where the host lists no home folder', async () => {
      for (const homeRoots of [[], new Error('no home')]) {
        const release = gate();
        const s = setup({
          consent: {},
          access: 'everything',
          homeRoots,
          claude: waits(release.opened),
        });
        const thread = ask(s, '@Claude look');
        await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
        expect(s.claude.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });
        expect(s.claude.requests[0]).not.toHaveProperty('homeRoots');
        expect(s.claude.requests[0]).not.toHaveProperty('homeFolder');
        expect(s.claude.requests[0]?.systemPrompt).not.toContain('home folder');
        const line = s.runs.line(thread);
        expect(line?.kind === 'running' && line.status).toBe(
          'No home folder found: this folder only',
        );
        // Preferences are not changed by it.
        expect(s.consent).toEqual({});
        release.open();
        await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      }
    });

    describe('what macOS is holding back', () => {
      const documents = { name: 'Documents', folder: '/Users/ada/Documents' };
      const dropbox = { name: 'Dropbox', folder: '/Users/ada/Library/CloudStorage/Dropbox' };

      it('is told to the person and to the agent before the run, which goes on', async () => {
        const s = setup({
          consent: {},
          access: 'everything',
          refused: [documents, dropbox],
        });
        const thread = ask(s, '@Claude look at the spec');
        await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
        // The run went on, at the scope the person gave, and says which folders are out of reach.
        expect(s.claude.requests).toHaveLength(1);
        expect(s.claude.requests[0]).toMatchObject({ scope: 'everything' });
        const prompt = s.claude.requests[0]?.systemPrompt ?? '';
        expect(prompt).toContain('"/Users/ada/Documents"');
        expect(prompt).toContain('"/Users/ada/Library/CloudStorage/Dropbox"');
        expect(prompt).toContain('do not guess');
        // And the person is told, once for each folder, as a notification says it.
        expect(s.blocked).toEqual([
          {
            agent: 'claude',
            agentName: 'Claude',
            thread,
            path: documents.folder,
            cause: 'privacy',
            place: 'Documents',
          },
          {
            agent: 'claude',
            agentName: 'Claude',
            thread,
            path: dropbox.folder,
            cause: 'privacy',
            place: 'Dropbox',
          },
        ]);
      });

      it('is not asked at any other scope, and says nothing when nothing is held back or it cannot be asked', async () => {
        const asked: string[] = [];
        const narrow = setup({ consent: { '*|/repo': 'folder' }, access: 'everything' });
        const runs = createRuns({
          ...depsLike(narrow),
          agents: createMacAgents([narrow.claude], narrow.relay),
          settings: {
            access: () => 'everything',
            consent: () => 'folder',
            setConsent: () => {},
          },
          homeAccess: () => {
            asked.push('asked');
            return Promise.resolve([documents]);
          },
        });
        const c1 = ask(narrow, 'Look here.');
        runs.posted({ thread: c1, id: c1, text: '@Claude?' });
        await vi.waitFor(() => expect(narrow.claude.requests).toHaveLength(1));
        expect(asked).toEqual([]);
        expect(narrow.claude.requests[0]?.systemPrompt).not.toContain("macOS isn't letting");

        for (const refused of [[], new Error('no app')]) {
          const s = setup({
            consent: {},
            access: 'everything',
            refused,
          });
          ask(s, '@Claude look');
          await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
          expect(s.claude.requests[0]?.systemPrompt).not.toContain("macOS isn't letting");
          expect(s.blocked).toEqual([]);
        }
      });

      it('says it is checking what macOS allows while it waits, and goes on with the answer', async () => {
        const s = setup({ consent: {}, access: 'everything' });
        let answer: (found: { name: string; folder: string }[]) => void = () => {};
        const runs = createRuns({
          ...depsLike(s),
          agents: createMacAgents([s.claude], s.relay),
          settings: {
            access: () => 'everything' as const,
            consent: () => undefined,
            setConsent: () => {},
          },
          homeReach: () => Promise.resolve({ home: HOME, roots: [...HOME_ROOTS] }),
          homeAccess: () =>
            new Promise((resolve) => {
              answer = resolve;
            }),
        });
        const thread = ask(s, 'Look here.');
        runs.posted({ thread, id: thread, text: '@Claude look' });
        await vi.waitFor(() => {
          const line = runs.line(thread);
          expect(line?.kind === 'running' && line.status).toBe('Checking what macOS allows…');
        });
        expect(s.claude.requests).toHaveLength(0);
        answer([documents]);
        await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
        expect(s.claude.requests[0]?.systemPrompt).toContain('"/Users/ada/Documents"');
      });

      it('does not wait for macOS for ever: after twenty seconds the run goes on', async () => {
        vi.useFakeTimers();
        try {
          const s = setup({ consent: {}, access: 'everything' });
          const runs = createRuns({
            ...depsLike(s),
            agents: createMacAgents([s.claude], s.relay),
            settings: {
              access: () => 'everything' as const,
              consent: () => undefined,
              setConsent: () => {},
            },
            homeReach: () => Promise.resolve({ home: HOME, roots: [...HOME_ROOTS] }),
            // A folder on a volume that has gone never says.
            homeAccess: () => new Promise(() => {}),
          });
          const thread = ask(s, 'Look here.');
          runs.posted({ thread, id: thread, text: '@Claude look' });
          await vi.advanceTimersByTimeAsync(19_000);
          expect(s.claude.requests).toHaveLength(0);
          await vi.advanceTimersByTimeAsync(1_500);
          await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
          // Nothing is known of what macOS holds back, and nothing is told.
          expect(s.claude.requests[0]).toMatchObject({ scope: 'everything' });
          expect(s.blocked).toEqual([]);
        } finally {
          vi.useRealTimers();
        }
      });

      it('lists the home folder again after macOS was asked, which the app checks the line against', async () => {
        const s = setup({ consent: {}, access: 'everything' });
        const reaches = [HOME_ROOTS, [...HOME_ROOTS, '/Users/ada/new-folder']];
        let listed = 0;
        const runs = createRuns({
          ...depsLike(s),
          agents: createMacAgents([s.claude], s.relay),
          settings: {
            access: () => 'everything' as const,
            consent: () => undefined,
            setConsent: () => {},
          },
          homeReach: () =>
            Promise.resolve({
              home: HOME,
              roots: [...(reaches[Math.min(listed++, reaches.length - 1)] ?? [])],
            }),
          homeAccess: () => Promise.resolve([]),
        });
        const thread = ask(s, 'Look here.');
        runs.posted({ thread, id: thread, text: '@Claude look' });
        await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
        // A folder made while macOS's question was up is in what the agent is given.
        expect(s.claude.requests[0]?.homeRoots).toEqual([...HOME_ROOTS, '/Users/ada/new-folder']);
        expect(listed).toBe(2);
      });

      it('is not asked of a run that fell back to the folder, which reads none of it', async () => {
        const s = setup({
          consent: {},
          access: 'everything',
          homeRoots: [],
          refused: [documents],
        });
        ask(s, '@Claude look');
        await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
        expect(s.claude.requests[0]).toMatchObject({ scope: 'folder' });
        expect(s.claude.requests[0]?.systemPrompt).not.toContain("macOS isn't letting");
        expect(s.blocked).toEqual([]);
      });
    });

    it('is no answer to the question: it is a level only Preferences give', async () => {
      const s = setup({ consent: {} });
      const thread = ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
      expect(s.runs.line(thread)).not.toHaveProperty('home');
      s.runs.answerConsent(thread, 'everything');
      await settle();
      expect(s.runs.line(thread)?.kind).toBe('asking');
      expect(s.claude.requests).toHaveLength(0);
      s.runs.answerConsent(thread, 'folder');
      await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      expect(s.claude.requests[0]).toMatchObject({ scope: 'folder' });
    });

    it('is never given to an agent that reads the machine, which is asked for itself', async () => {
      const s = setup({ consent: {}, access: 'everything', claudeReads: 'machine' });
      const thread = ask(s, '@Claude look');
      await vi.waitFor(() =>
        expect(s.runs.line(thread)).toEqual({
          kind: 'asking',
          agent: 'claude',
          agentName: 'Claude',
          folder: '/repo',
          readLimit: 'machine',
        }),
      );
      s.runs.answerConsent(thread, 'everything');
      await settle();
      expect(s.runs.line(thread)?.kind).toBe('asking');
      s.runs.answerConsent(thread, 'folder');
      await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      // Its answer is its own: not the folder's, which the others are served by.
      expect(s.consent).toEqual({ 'claude|/repo': 'folder' });
    });

    it('keeps to the document for a folder too broad to be one, even where the home folder is given', async () => {
      const s = setup({
        consent: {},
        access: 'everything',
        root: { folder: '/Users/ada', isRepo: false, tooBroad: true },
      });
      ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
      expect(s.claude.requests[0]?.scope).toBe('document');
      expect(s.claude.requests[0]).not.toHaveProperty('folder');
      expect(s.consent).toEqual({});
    });
  });

  it('asks a machine-wide agent "Let it read files on this Mac?" and offers no Just this document', async () => {
    // A fake provider: Claude and Codex both hold their reads to the folder.
    const s = setup({ consent: {}, access: 'document', claudeReads: 'machine' });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'asking',
        agent: 'claude',
        agentName: 'Claude',
        folder: '/repo',
        readLimit: 'machine',
      }),
    );
    // Just this document can't be held to, so it isn't an answer.
    s.runs.answerConsent(thread, 'document');
    await settle();
    expect(s.runs.line(thread)?.kind).toBe('asking');
    expect(s.claude.requests).toHaveLength(0);
    s.runs.answerConsent(thread, 'folder');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.consent).toEqual({ 'claude|/repo': 'folder' });
    expect(s.claude.requests[0]).toMatchObject({ scope: 'folder', folder: '/repo' });
  });
});

describe('a read an agent could not make', () => {
  const privacy = {
    type: 'status' as const,
    text: 'Couldn’t read plan.md',
    blocked: {
      path: '/Users/ada/Documents/plan.md',
      cause: 'privacy' as const,
      place: 'Documents',
    },
  };

  it('is told of with the agent, the thread and the log, once for a cause and a place', async () => {
    const s = setup({
      claude: events(
        { type: 'started', logPath: '/logs/claude.jsonl' },
        privacy,
        { ...privacy, blocked: { ...privacy.blocked, path: '/Users/ada/Documents/other.md' } },
        {
          ...privacy,
          blocked: { path: '/Users/ada/Desktop/x.md', cause: 'privacy', place: 'Desktop' },
        },
        { type: 'done', finalText: 'Could not read it.' },
      ),
    });
    const thread = ask(s, '@Claude look at the spec');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.blocked).toEqual([
      {
        agent: 'claude',
        agentName: 'Claude',
        thread,
        logPath: '/logs/claude.jsonl',
        path: '/Users/ada/Documents/plan.md',
        cause: 'privacy',
        place: 'Documents',
      },
      {
        agent: 'claude',
        agentName: 'Claude',
        thread,
        logPath: '/logs/claude.jsonl',
        path: '/Users/ada/Desktop/x.md',
        cause: 'privacy',
        place: 'Desktop',
      },
    ]);
  });

  it('shows on the line as the status it comes with, and tells nobody when there is none', async () => {
    const release = gate();
    const s = setup({
      claude: async function* ({ tools }) {
        await tools.initialize();
        yield privacy;
        await release.opened;
        yield { type: 'done', finalText: 'ok' };
      },
    });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => {
      const line = s.runs.line(thread);
      expect(line?.kind === 'running' && line.status).toBe('Couldn’t read plan.md');
    });
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.blocked).toHaveLength(1);

    const quiet = setup({
      claude: events(
        { type: 'status', text: 'Reading plan.md' },
        { type: 'done', finalText: 'ok' },
      ),
    });
    ask(quiet, '@Claude look');
    await vi.waitFor(() => expect(quiet.runs.isLive()).toBe(false));
    expect(quiet.blocked).toEqual([]);
  });

  it('is told of by the agent that is not named, only when the run is its own', async () => {
    const s = setup({ codex: events(privacy, { type: 'done', finalText: 'ok' }) });
    const thread = ask(s, '@Codex look');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.blocked.map(({ agent, thread: where }) => [agent, where])).toEqual([
      ['codex', thread],
    ]);
  });
});

describe('a run', () => {
  it('fails the run out loud when the program ends and the toolbox never connected', async () => {
    const s = setup({
      // Both agents carry on without their tools, and end well.
      claude: events(
        { type: 'status', text: 'Thinking…' },
        { type: 'done', finalText: "Redlines tools aren't available." },
      ),
    });
    const thread = ask(s, '@Claude hi');
    const posted = s.editor.getDoc();
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
        cause: 'tools',
      }),
    );
    expect(s.editor.getDoc()).toBe(posted);
    await vi.waitFor(() => expect(s.relay.counts()).toEqual({ opened: 1, closed: 1 }));
  });

  it('saves before starting, and shows why on the line when saving is cancelled', async () => {
    let savesAtStart = -1;
    const s = setup({
      async *claude(run) {
        savesAtStart = s.doc.saves;
        yield* replies('Done.')(run);
      },
    });
    ask(s, '@Claude hi');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(savesAtStart).toBe(1);

    s.doc.saveAnswer = false;
    const thread = ask(s, '@Claude again', 'tests');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({
        kind: 'failed',
        agent: 'claude',
        message: "Claude didn't start, because the document wasn't saved.",
      }),
    );
    expect(s.claude.requests).toHaveLength(1);
    expect(s.runs.isLive()).toBe(false);
  });

  it('gives every provider the rule for a reply, and keeps a reply that holds the new text', async () => {
    const edit = 'Show progress for slow Word imports.';
    const s = setup({
      claude: replies(`Shortened to: “${edit}”`),
      codex: replies(`Shortened to: “${edit}”`),
    });
    const first = ask(s, '@Claude shorten this');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const second = ask(s, '@Codex shorten this');
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    for (const request of [s.claude.requests[0], s.codex.requests[0]]) {
      expect(request?.systemPrompt).toContain('what you did, in a few words');
      expect(request?.systemPrompt).toContain('"Cut it from 40 to 18 words."');
    }
    // The rule is the model's to follow: a reply is not filtered for repeating the edit.
    expect(entries(s.editor, first).at(-1)?.text).toBe(`Shortened to: “${edit}”`);
    expect(entries(s.editor, second).at(-1)?.text).toBe(`Shortened to: “${edit}”`);
  });

  it('writes the reply with the agent as author, handle claude-<me>, for <me>', async () => {
    const s = setup({ claude: replies('CRLF handled in importer.ts:42.') });
    const thread = ask(s, '@Claude does it handle CRLF?');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.claude.requests[0]?.author).toEqual({
      handle: 'claude-ada',
      name: 'Claude',
      for: 'ada',
    });
    expect(entries(s.editor, thread)).toEqual([
      { by: 'ada', text: '@Claude does it handle CRLF?' },
      { by: 'claude-ada', text: 'CRLF handled in importer.ts:42.' },
    ]);
    const person = parse(s.editor.getDoc()).ledger.people.find((p) => p.handle === 'claude-ada');
    expect(person).toMatchObject({ name: 'Claude', agent: true, for: 'ada' });
    expect(s.runs.line(thread)).toBeNull();
    expect(s.ended()).toBe(1);
  });

  it('keeps typing: a typed edit and an agent edit both survive, and the caret stays', async () => {
    const release = gate();
    const s = setup({
      claude: waits(release.opened, async function* ({ tools }) {
        await tools.call('str_replace', { old_str: 'run in CI', new_str: 'run nightly' });
        await tools.call('reply', { text: 'Changed to nightly.' });
        yield { type: 'done' };
      }),
    });
    ask(s, '@Claude make it nightly');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    // The person types at the start of the first line while the agent works.
    s.editor.view.dispatch({
      changes: { from: 0, insert: 'Today ' },
      selection: { anchor: 'Today '.length },
      userEvent: 'input.type',
    });
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const doc = s.editor.getDoc();
    expect(doc.startsWith('Today The ')).toBe(true);
    expect(parse(doc).text).toContain('nightly');
    expect(parse(doc).marks.some((mark) => mark.entry.by === 'claude-ada')).toBe(true);
    expect(s.editor.view.state.selection.main.head).toBe('Today '.length);
  });

  it('hands each edit over with the text its tool read, so that it is a push', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        await tools.call('str_replace', { old_str: 'CI', new_str: 'the nightly build' });
        yield { type: 'done' };
      },
    });
    ask(s, '@Claude edit');
    // The comment that asked is in what the tool reads.
    const before = s.editor.getDoc();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    // The first edit is made from the document as it was, the second from what the first left.
    expect(s.doc.bases[0]).toBe(before);
    expect(s.doc.bases[1]).toBe(s.doc.edits[0]);
  });

  it('hands each agent edit to the document, in order', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        await tools.call('str_replace', { old_str: 'CI', new_str: 'the nightly build' });
        await tools.call('reply', { text: 'Two edits.' });
        yield { type: 'done' };
      },
    });
    ask(s, '@Claude edit');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.doc.edits).toHaveLength(3);
    expect(s.doc.edits[0]).toContain('May');
    expect(s.doc.edits[0]).not.toContain('nightly');
    expect(s.doc.edits[1]).toContain('nightly');
    expect(s.doc.edits[2]).toBe(s.editor.getDoc());
  });

  it('writes each edit of a run as a step of its run, by its agent', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        await tools.call('str_replace', { old_str: 'CI', new_str: 'the nightly build' });
        await tools.call('reply', { text: 'Two edits.' });
        yield { type: 'done' };
      },
    });
    ask(s, '@Claude edit');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.doc.steps).toEqual([
      { group: 'run-1', agent: 'Claude' },
      { group: 'run-1', agent: 'Claude' },
      { group: 'run-1', agent: 'Claude' },
    ]);
  });

  it('gives each run its group, also two agents named in one comment', async () => {
    const s = setup();
    ask(s, '@Claude @Codex have a look');
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.doc.steps).toEqual([
      { group: 'run-1', agent: 'Claude' },
      { group: 'run-2', agent: 'Codex' },
    ]);
  });

  it('takes back a whole run, its reply included, with one undo', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        await tools.call('reply', { text: 'Moved it.' });
        yield { type: 'done' };
      },
    });
    ask(s, '@Claude move it');
    const posted = s.editor.getDoc();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.editor.getDoc()).not.toBe(posted);
    expect(undo(s.editor.view)).toBe(true);
    expect(s.editor.getDoc()).toBe(posted);
  });

  it('runs one at a time in a thread, and two named agents one after the other', async () => {
    const first = gate();
    const second = gate();
    const s = setup({ claude: waits(first.opened), codex: waits(second.opened) });
    const thread = ask(s, '@Claude and @Codex, both of you');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    // Another mention in the same thread waits too.
    replyInBox(s, '@Claude one more');
    await settle();
    expect(s.codex.requests).toHaveLength(0);
    expect(s.claude.requests).toHaveLength(1);
    expect(s.runs.line(thread)).toMatchObject({ kind: 'running', agent: 'claude' });

    first.open();
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    expect(s.runs.line(thread)).toMatchObject({ kind: 'running', agent: 'codex' });
    expect(s.claude.requests).toHaveLength(1);
    second.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.claude.requests).toHaveLength(2);
    expect(entries(s.editor, thread).map(({ by }) => by)).toEqual([
      'ada',
      'ada',
      'claude-ada',
      'codex-ada',
      'claude-ada',
    ]);
  });

  it('puts back the first agent’s failure when the next one named in the post ends well', async () => {
    const release = gate();
    const s = setup({
      claude: events({
        type: 'error',
        message: 'Claude has hit its usage limit.',
      }),
      codex: waits(release.opened),
    });
    const thread = ask(s, '@Claude and @Codex, both');
    const failed = {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: 'Claude has hit its usage limit.',
    };
    // While Codex runs, its line takes the failure's place.
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({ kind: 'running', agent: 'codex' }),
    );
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(entries(s.editor, thread).at(-1)).toEqual({ by: 'codex-ada', text: 'Done.' });
    expect(s.runs.line(thread)).toEqual(failed);

    // Not a failure from an earlier post: a later post that ends well shows nothing.
    s.runs.dismiss(thread);
    s.claude.script = replies('Fine now.');
    replyInBox(s, '@Claude again');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.runs.line(thread)).toBeNull();
  });

  it('shows the later failure when both agents named in the post fail', async () => {
    const s = setup({
      claude: events({ type: 'error', message: 'Claude failed.' }),
      codex: events({ type: 'error', message: 'Codex failed.' }),
    });
    const thread = ask(s, '@Claude @Codex');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.runs.line(thread)).toMatchObject({ kind: 'failed', message: 'Codex failed.' });
  });

  it('uses the last message as the reply when the agent never called reply', async () => {
    const long = `${'Handled in importer.ts:42, and in the tests. '.repeat(6)}\n\nThe rest is here.`;
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        yield { type: 'done', finalText: long };
      },
    });
    const thread = ask(s, '@Claude CRLF?');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const reply = entries(s.editor, thread).at(-1);
    expect(reply?.by).toBe('claude-ada');
    const [shown, more] = reply?.text.split('\n\n') ?? [];
    expect(Array.from(shown ?? '').length).toBeLessThanOrEqual(200);
    expect(shown?.endsWith('…')).toBe(true);
    expect(more).toContain('The rest is here.');
    expect(s.runs.line(thread)).toBeNull();
  });

  it('says so on the line when the agent ends with nothing to say', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        yield { type: 'done' };
      },
    });
    const thread = ask(s, '@Claude anything?');
    const posted = s.editor.getDoc();
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({
        kind: 'failed',
        message: 'Claude ended with nothing to say.',
      }),
    );
    expect(s.editor.getDoc()).toBe(posted);
  });

  it('shows a failure on the line until dismissed or the next post, and writes nothing about it', async () => {
    const failing: FakeScript = async function* ({ tools }) {
      await tools.initialize();
      yield { type: 'error', message: "Claude isn't signed in. Run `claude auth login`." };
    };
    const s = setup({ claude: failing });
    const thread = ask(s, '@Claude hi');
    const posted = s.editor.getDoc();
    const failed = {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: "Claude isn't signed in. Run `claude auth login`.",
    };
    await vi.waitFor(() => expect(s.runs.line(thread)).toEqual(failed));
    expect(s.editor.getDoc()).toBe(posted);
    expect(s.editor.getDoc()).not.toContain('signed in');
    await settle();
    expect(s.runs.line(thread)).toEqual(failed);
    s.runs.dismiss(thread);
    expect(s.runs.line(thread)).toBeNull();

    // Again, and then a post in the thread puts it away.
    replyInBox(s, '@Claude again');
    await vi.waitFor(() => expect(s.runs.line(thread)).toEqual(failed));
    replyInBox(s, 'Never mind.');
    expect(s.runs.line(thread)).toBeNull();
    expect(s.editor.getDoc()).not.toContain('signed in');
  });

  it('says a signed-out agent is signed out before running it', async () => {
    const s = setup();
    const signedOut = createRuns({
      ...depsLike(s),
      agents: createMacAgents(
        [
          fakeProvider({
            relay: s.relay,
            script: replies('No.'),
            state: {
              found: true,
              signedIn: false,
              reason: 'signed-out',
              version: '2.1.318',
              help: 'Run `claude auth login`.',
            },
          }),
        ],
        s.relay,
      ),
    });
    const c1 = ask(s, 'Look here.');
    signedOut.posted({ thread: c1, id: c1, text: '@Claude?' });
    await vi.waitFor(() =>
      expect(signedOut.line(c1)).toMatchObject({
        kind: 'failed',
        // What to do is the line's button, never a command to type (#1878).
        message: "Claude isn't signed in.",
        cause: 'signed-out',
      }),
    );
  });

  it('says a program that is too old is too old, by the reason detection gives', async () => {
    const s = setup();
    const tooOld = createRuns({
      ...depsLike(s),
      agents: createMacAgents(
        [
          fakeProvider({
            relay: s.relay,
            script: replies('No.'),
            // The help need not name the version for the reason to count.
            state: {
              found: true,
              signedIn: false,
              reason: 'too-old',
              version: '2.1.201',
              help: 'Update Claude Code to 2.1.318 or newer.',
            },
          }),
        ],
        s.relay,
      ),
    });
    const c1 = ask(s, 'Look here.');
    tooOld.posted({ thread: c1, id: c1, text: '@Claude?' });
    await vi.waitFor(() =>
      expect(tooOld.line(c1)).toMatchObject({
        kind: 'failed',
        message: 'Update Claude Code to 2.1.318 or newer.',
        cause: 'too-old',
      }),
    );
  });

  it('keeps the cause the agent gives a failure, and gives none to one that has none', async () => {
    const signedOut = "Claude isn't signed in.";
    const s = setup({
      claude: events({ type: 'error', message: signedOut, cause: 'signed-out' }),
      codex: events({ type: 'error', message: 'Codex has hit its usage limit.' }),
    });
    const claudeThread = ask(s, '@Claude hi');
    await vi.waitFor(() =>
      expect(s.runs.line(claudeThread)).toEqual({
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: signedOut,
        cause: 'signed-out',
      }),
    );
    const codexThread = ask(s, '@Codex hi');
    await vi.waitFor(() => expect(s.runs.line(codexThread)?.kind).toBe('failed'));
    expect(s.runs.line(codexThread)).not.toHaveProperty('cause');
  });

  describe('Try Again on a failure (#1878)', () => {
    it('runs the same post again, of the same agent, and the reply lands in the thread', async () => {
      let calls = 0;
      const s = setup({
        async *claude({ tools }) {
          await tools.initialize();
          calls++;
          if (calls === 1) {
            yield { type: 'error', message: "Claude can't reach the network.", cause: 'network' };
            return;
          }
          await tools.call('reply', { text: 'Done now.' });
          yield { type: 'done' };
        },
      });
      const thread = ask(s, '@Claude look');
      await vi.waitFor(() => expect(s.runs.line(thread)).toMatchObject({ cause: 'network' }));
      s.runs.retry(thread);
      await vi.waitFor(() => expect(s.runs.line(thread)).toBeNull());
      expect(s.claude.requests.map(({ prompt }) => prompt)).toEqual([
        '@Claude look',
        '@Claude look',
      ]);
      expect(entries(s.editor, thread).at(-1)).toMatchObject({ text: 'Done now.' });
    });

    it('looks at the agent afresh, which may be signed in since', async () => {
      let state: AgentState = { found: true, signedIn: false, reason: 'signed-out' };
      const s = setup({ detect: () => Promise.resolve(state) });
      const thread = ask(s, '@Claude look');
      await vi.waitFor(() =>
        expect(s.runs.line(thread)).toMatchObject({
          message: "Claude isn't signed in.",
          cause: 'signed-out',
        }),
      );
      expect(s.claude.requests).toHaveLength(0);
      state = { found: true, signedIn: true };
      s.runs.retry(thread);
      await vi.waitFor(() => expect(s.runs.line(thread)).toBeNull());
      expect(s.claude.requests).toHaveLength(1);
    });

    it('does nothing where nothing failed, and puts away a failure whose post is gone', async () => {
      const s = setup({ claude: events({ type: 'error', message: 'Claude stopped.' }) });
      const thread = ask(s, '@Claude look');
      s.runs.retry('nothing-here');
      await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('failed'));
      // The comment that asked is taken back.
      expect(undo(s.editor.view)).toBe(true);
      s.runs.documentChanged();
      s.runs.retry(thread);
      expect(s.runs.line(thread)).toBeNull();
      expect(s.claude.requests).toHaveLength(1);
    });
  });

  it('asks the host to look for agents again after a run fails for sign-in', async () => {
    const s = setup();
    const agents = createMacAgents(
      [
        fakeProvider({
          relay: s.relay,
          script: replies('No.'),
          state: { found: true, signedIn: false, reason: 'signed-out', help: 'Sign in.' },
        }),
      ],
      s.relay,
    );
    const forget = vi.spyOn(agents, 'forget');
    const runs = createRuns({ ...depsLike(s), agents });
    const c1 = ask(s, 'Look here.');
    runs.posted({ thread: c1, id: c1, text: '@Claude?' });
    await vi.waitFor(() => expect(runs.line(c1)?.kind).toBe('failed'));
    expect(forget).toHaveBeenCalled();
  });

  it('names the run’s log on a failure, once the program has said where it is', async () => {
    const s = setup({
      claude: events(
        { type: 'started', logPath: '/logs/claude.jsonl' },
        { type: 'error', message: 'Claude has hit its usage limit.' },
      ),
    });
    const thread = ask(s, '@Claude hi');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: 'Claude has hit its usage limit.',
        logPath: '/logs/claude.jsonl',
      }),
    );

    // Also for a failure the app finds, such as tools that never started.
    s.claude.script = events(
      { type: 'started', logPath: '/logs/claude-2.jsonl' },
      { type: 'done', finalText: 'No tools.' },
    );
    replyInBox(s, '@Claude again');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({
        kind: 'failed',
        message: "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
        logPath: '/logs/claude-2.jsonl',
      }),
    );
  });

  it('keeps tracked edits made before a failure', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        yield { type: 'error', message: 'Claude has hit its usage limit.' };
      },
    });
    const thread = ask(s, '@Claude move it');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('failed'));
    const parsed = parse(s.editor.getDoc());
    expect(parsed.text).toContain('May');
    expect(parsed.marks.some((mark) => mark.entry.by === 'claude-ada')).toBe(true);
  });

  it('stops the run when the window closes, and no later tool call changes anything', async () => {
    const release = gate();
    let signal: AbortSignal | undefined;
    let late: ToolAnswer | Error | undefined;
    const s = setup({
      async *claude({ tools, signal: given }) {
        signal = given;
        await tools.initialize();
        await release.opened;
        late = await tools
          .call('str_replace', { old_str: 'April', new_str: 'May' })
          .catch((error: unknown) => error as Error);
        yield { type: 'done' };
      },
    });
    const thread = ask(s, '@Claude move it');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    const before = s.editor.getDoc();
    s.runs.stopAll();
    expect(signal?.aborted).toBe(true);
    expect(s.runs.isLive()).toBe(false);
    release.open();
    await vi.waitFor(() => expect(late).toBeDefined());
    expect(late instanceof Error || late?.isError).toBe(true);
    expect(s.editor.getDoc()).toBe(before);
    expect(s.doc.edits).toEqual([]);
    expect(s.runs.line(thread)).toMatchObject({ kind: 'failed', message: 'Stopped.' });
  });

  it('starts nothing after stopAll while a post is still being looked at', async () => {
    const s = setup();
    const agents = createMacAgents([s.claude], s.relay);
    type Found = Awaited<ReturnType<typeof agents.list>>;
    let found: ((list: Found) => void) | undefined;
    const slow = {
      ...agents,
      list: () => new Promise<Found>((resolve) => (found = resolve)),
    };
    const runs = createRuns({ ...depsLike(s), agents: slow });
    const c1 = ask(s, 'Look here.');
    runs.posted({ thread: c1, id: c1, text: '@Claude go' });
    expect(runs.isLive()).toBe(true);
    // The window closes while the agents are being looked for.
    await vi.waitFor(() => expect(found).toBeDefined());
    runs.stopAll();
    found?.(await agents.list());
    await settle();
    expect(s.claude.requests).toHaveLength(0);
    expect(runs.isLive()).toBe(false);
    expect(runs.line(c1)).toBeNull();
  });

  it('asks nothing for a run stopped while its folder was being found', async () => {
    const s = setup();
    let root: (root: ProjectRoot) => void = () => {};
    const runs = createRuns({
      ...depsLike(s),
      agents: createMacAgents([s.claude], s.relay),
      projectRoot: () => new Promise<ProjectRoot>((resolve) => (root = resolve)),
      settings: { access: () => 'ask', consent: () => undefined, setConsent: () => {} },
    });
    const c1 = ask(s, 'Look here.');
    runs.posted({ thread: c1, id: c1, text: '@Claude go' });
    await vi.waitFor(() => expect(runs.line(c1)?.kind).toBe('running'));
    runs.stop(c1);
    root(REPO);
    await settle();
    expect(runs.line(c1)).toMatchObject({ kind: 'failed', message: 'Stopped.' });
    expect(s.claude.requests).toHaveLength(0);
  });

  it('is live from the post until the run ends, for the sidebar and File ▸ Open to go around', async () => {
    const release = gate();
    const s = setup({ consent: {}, claude: waits(release.opened) });
    expect(s.runs.isLive()).toBe(false);
    const thread = ask(s, '@Claude go');
    expect(s.runs.isLive()).toBe(true);
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    expect(s.runs.isLive()).toBe(true);
    s.runs.answerConsent(thread, 'folder');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    expect(s.runs.isLive()).toBe(true);
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
  });

  it('refuses a tool call that arrives after the document changed under it', async () => {
    const release = gate();
    let signal: AbortSignal | undefined;
    let late: ToolAnswer | undefined;
    const s = setup({
      async *claude({ tools, signal: given }) {
        signal = given;
        await tools.initialize();
        await release.opened;
        late = await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        yield { type: 'done' };
      },
    });
    ask(s, '@Claude move it');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    // Another document takes this one's place.
    const other = 'Another file, shipping in April.\n';
    s.doc.generation++;
    s.editor.setDoc(other);
    release.open();
    await vi.waitFor(() => expect(late).toBeDefined());
    expect(late?.isError).toBe(true);
    expect(late?.text).toMatch(/document changed/i);
    expect(s.editor.getDoc()).toBe(other);
    expect(s.doc.edits).toEqual([]);
    expect(signal?.aborted).toBe(true);
    expect(s.runs.isLive()).toBe(false);
  });

  it('ends a replaced document’s runs when told, and isLive only looks', async () => {
    const s = setup({ claude: waits(new Promise(() => {})) });
    const thread = ask(s, '@Claude wait');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    s.doc.generation++;
    // Asking changes nothing, however often.
    expect(s.runs.isLive()).toBe(true);
    expect(s.runs.isLive()).toBe(true);
    expect(s.ended()).toBe(0);
    s.runs.documentReplaced();
    expect(s.runs.isLive()).toBe(false);
    expect(s.ended()).toBe(1);
    // Its line went with its document.
    expect(s.runs.line(thread)).toBeNull();
  });

  it('tells its listeners of every line that went with a replaced document', async () => {
    const s = setup({ claude: events({ type: 'error', message: 'Claude stopped: no network.' }) });
    const failed = ask(s, '@Claude one');
    await vi.waitFor(() => expect(s.runs.line(failed)?.kind).toBe('failed'));
    // A failure, which no run holds any more, and nothing else in the document.
    const told: [string, unknown][] = [];
    s.runs.subscribe((thread) => told.push([thread, s.runs.line(thread)]));
    s.doc.generation++;
    s.runs.documentReplaced();
    expect(told).toEqual([[failed, null]]);
    // Told once: the next document's lines are its own.
    told.length = 0;
    s.runs.documentReplaced();
    expect(told).toEqual([]);
  });

  it('gives a fresh group to each edit that makes several marks', async () => {
    const edit = (from: string, to: string): FakeScript =>
      async function* ({ tools }) {
        await tools.initialize();
        await tools.call('str_replace', { old_str: from, new_str: to });
        await tools.call('reply', { text: 'Done.' });
        yield { type: 'done' };
      };
    const s = setup({ claude: edit('importer ships in April', 'new importer will ship in May') });
    ask(s, '@Claude one');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    s.claude.script = edit('tests run in CI', 'unit tests will run in the nightly build');
    ask(s, '@Claude two', 'tests');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const groups = parse(s.editor.getDoc())
      .marks.filter((mark) => mark.entry.by === 'claude-ada')
      .map((mark) => mark.entry.group);
    expect(groups.length).toBeGreaterThan(2);
    expect(groups.every((group) => group !== undefined && isId(group))).toBe(true);
    expect(new Set(groups).size).toBe(2);
  });

  it('leaves a run with a hung agent stoppable, and says nothing is wrong until it is stopped', async () => {
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('status', { text: 'Reading the importer' });
        yield { type: 'status', text: 'Thinking…' };
        // It never ends, and doesn't listen for Stop.
        await new Promise(() => {});
      },
    });
    const thread = ask(s, '@Claude hang');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'running',
        agent: 'claude',
        agentName: 'Claude',
        status: 'Thinking…',
      }),
    );
    await settle();
    expect(s.runs.line(thread)?.kind).toBe('running');
    expect(s.runs.isLive()).toBe(true);

    s.runs.stop(thread);
    expect(s.runs.line(thread)).toMatchObject({ kind: 'failed', message: 'Stopped.' });
    expect(s.runs.isLive()).toBe(false);
    expect(s.ended()).toBe(1);

    // The thread is free for the next run.
    s.claude.script = replies('Back.');
    replyInBox(s, '@Claude try again');
    await vi.waitFor(() => expect(entries(s.editor, thread).at(-1)?.text).toBe('Back.'));
  });

  it('shows the status the agent sets, and what its program says', async () => {
    const release = gate();
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await tools.call('status', { text: 'Reading the importer' });
        await release.opened;
        yield { type: 'status', text: 'Editing' };
        await tools.call('reply', { text: 'Done.' });
        yield { type: 'done' };
      },
    });
    const thread = ask(s, '@Claude go');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({
        kind: 'running',
        status: 'Reading the importer',
      }),
    );
    const heard: string[] = [];
    const stop = s.runs.subscribe((t) => heard.push(t));
    release.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    stop();
    expect(heard.every((t) => t === thread)).toBe(true);
    expect(heard.length).toBeGreaterThan(0);
  });
});

describe('a run whose comment is gone', () => {
  it('starts nothing for a comment taken back while the agents are looked up', async () => {
    const detected = gate();
    const s = setup({
      detect: () => detected.opened.then(() => ({ found: true, signedIn: true })),
    });
    const thread = ask(s, '@Claude is this right?');
    expect(undo(s.editor.view)).toBe(true);
    detected.open();
    await settle();
    expect(s.runs.isLive()).toBe(false);
    expect(s.doc.saves).toBe(0);
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.line(thread)).toBeNull();
  });

  it('stops a run whose comment is taken back while it saves, asks or runs, with no line', async () => {
    // While it saves.
    const saved = gate();
    const saving = setup({ saving: saved.opened });
    const one = ask(saving, '@Claude look');
    await vi.waitFor(() => expect(saving.doc.saves).toBe(1));
    undo(saving.editor.view);
    saved.open();
    await settle();
    expect(saving.runs.line(one)).toBeNull();
    expect(saving.runs.isLive()).toBe(false);
    expect(saving.claude.requests).toHaveLength(0);

    // While it asks.
    const asking = setup({ consent: {} });
    const two = ask(asking, '@Claude look');
    await vi.waitFor(() => expect(asking.runs.line(two)?.kind).toBe('asking'));
    undo(asking.editor.view);
    await settle();
    expect(asking.runs.line(two)).toBeNull();
    expect(asking.runs.isLive()).toBe(false);
    expect(asking.claude.requests).toHaveLength(0);
    expect(asking.consent).toEqual({});

    // While it runs.
    const go = gate();
    let signal: AbortSignal | undefined;
    let late: ToolAnswer | undefined;
    const running = setup({
      async *claude({ tools, signal: given }) {
        signal = given;
        await tools.initialize();
        await go.opened;
        late = await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        yield { type: 'done' };
      },
    });
    const three = ask(running, '@Claude look');
    await vi.waitFor(() => expect(running.claude.requests).toHaveLength(1));
    await settle();
    undo(running.editor.view);
    await settle();
    expect(running.runs.line(three)).toBeNull();
    expect(signal?.aborted).toBe(true);
    go.open();
    await settle();
    expect(late?.isError).toBe(true);
    expect(running.editor.getDoc()).not.toContain('May');
  });

  it('stops a reply’s run in an older thread when the reply is taken back, and answers nothing there', async () => {
    const go = gate();
    let late: ToolAnswer | undefined;
    const s = setup({
      async *claude({ tools }) {
        await tools.initialize();
        await go.opened;
        late = await tools.call('reply', { text: 'An answer to the older request.' });
        yield { type: 'done' };
      },
    });
    const thread = ask(s, 'Is April right?');
    replyInBox(s, '@Claude what do you think?');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    await settle();
    undo(s.editor.view);
    await settle();
    expect(s.runs.line(thread)).toBeNull();
    go.open();
    await settle();
    expect(late?.isError).toBe(true);
    expect(entries(s.editor, thread)).toEqual([{ by: 'ada', text: 'Is April right?' }]);
  });

  it('puts no earlier failure of the post back on the line when its run stops for its post', async () => {
    const go = gate();
    const s = setup({
      claudeState: { found: true, signedIn: false, reason: 'signed-out' },
      codex: waits(go.opened),
    });
    const thread = ask(s, '@Claude @Codex look');
    await vi.waitFor(() => expect(s.codex.requests).toHaveLength(1));
    expect(s.runs.line(thread)).toMatchObject({ kind: 'running', agent: 'codex' });
    undo(s.editor.view);
    await settle();
    expect(s.runs.line(thread)).toBeNull();
    go.open();
    await settle();
    expect(s.runs.line(thread)).toBeNull();
  });

  it('starts nothing when the comment comes back with Redo', async () => {
    // Taken back and brought back while the agents are looked up.
    const detected = gate();
    const s = setup({
      detect: () => detected.opened.then(() => ({ found: true, signedIn: true })),
    });
    ask(s, '@Claude look');
    undo(s.editor.view);
    expect(redo(s.editor.view)).toBe(true);
    detected.open();
    await settle();
    expect(s.claude.requests).toHaveLength(0);
    expect(s.doc.saves).toBe(0);

    // Taken back while it runs, and brought back.
    const go = gate();
    const t = setup({ claude: waits(go.opened) });
    const thread = ask(t, '@Claude look');
    await vi.waitFor(() => expect(t.claude.requests).toHaveLength(1));
    undo(t.editor.view);
    redo(t.editor.view);
    go.open();
    await settle();
    expect(t.claude.requests).toHaveLength(1);
    expect(t.runs.isLive()).toBe(false);
    expect(t.runs.line(thread)).toBeNull();
  });

  it('reads nothing while nothing is live', () => {
    const s = setup();
    const parsed = vi.fn(() => s.editor.getParsed());
    const runs = createRuns({
      ...depsLike(s),
      agents: createMacAgents([s.claude], s.relay),
      document: { ...depsLike(s).document, parsed },
    });
    runs.documentChanged();
    s.editor.view.dispatch({ changes: { from: 0, insert: 'A ' } });
    runs.documentChanged();
    expect(parsed).not.toHaveBeenCalled();
  });

  it('reads the document while a run is live, and stops the run whose post is gone', async () => {
    const go = gate();
    const s = setup({ claude: waits(go.opened), wired: false });
    const parsed = vi.fn(() => s.editor.getParsed());
    const runs = createRuns({
      ...depsLike(s),
      agents: createMacAgents([s.claude], s.relay),
      document: { ...depsLike(s).document, parsed },
    });
    const thread = ask(s, 'Look here.');
    runs.posted({ thread, id: thread, text: '@Claude look' });
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    parsed.mockClear();
    runs.documentChanged();
    expect(parsed).toHaveBeenCalledTimes(1);
    expect(runs.isLive()).toBe(true);
    undo(s.editor.view);
    runs.documentChanged();
    expect(runs.isLive()).toBe(false);
    expect(runs.line(thread)).toBeNull();
    go.open();
  });
});

describe('a run whose comment is gone, found by the run itself', () => {
  // The editor's changes don't reach `documentChanged` here: each check after an await, and the
  // one before each tool call, is all that stops the run, and each test fails without its own.

  it('starts nothing for a waiting post taken back while the run before it worked', async () => {
    const go = gate();
    const s = setup({ claude: waits(go.opened), wired: false });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    replyInBox(s, '@Codex and you');
    await settle();
    undo(s.editor.view);
    const saves = s.doc.saves;
    go.open();
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.doc.saves).toBe(saves);
    expect(s.codex.requests).toHaveLength(0);
    expect(s.runs.line(thread)).toBeNull();
  });

  it('stops after the save when the post was taken back meanwhile, and looks nothing up', async () => {
    const saved = gate();
    const s = setup({ saving: saved.opened, wired: false });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => expect(s.doc.saves).toBe(1));
    undo(s.editor.view);
    saved.open();
    await settle();
    expect(s.lookups()).toBe(0);
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.isLive()).toBe(false);
    expect(s.runs.line(thread)).toBeNull();
  });

  it('stops after the project lookup when the post was taken back meanwhile, and asks nothing', async () => {
    const looked = gate();
    const s = setup({ lookup: looked.opened, consent: {}, wired: false });
    const lines: (string | undefined)[] = [];
    const thread = ask(s, '@Claude look');
    s.runs.subscribe(() => lines.push(s.runs.line(thread)?.kind));
    await vi.waitFor(() => expect(s.lookups()).toBe(1));
    undo(s.editor.view);
    looked.open();
    await settle();
    expect(lines).not.toContain('asking');
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.isLive()).toBe(false);
    expect(s.runs.line(thread)).toBeNull();
  });

  it('stops after the question when the post was taken back while it was up, and remembers nothing', async () => {
    const s = setup({ consent: {}, wired: false });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    undo(s.editor.view);
    s.runs.answerConsent(thread, 'folder');
    await settle();
    expect(s.consent).toEqual({});
    expect(s.claude.requests).toHaveLength(0);
    expect(s.runs.isLive()).toBe(false);
    expect(s.runs.line(thread)).toBeNull();
  });

  it('refuses the tool call of a run whose post was taken back, and stops it with no line', async () => {
    const go = gate();
    let late: ToolAnswer | undefined;
    let signal: AbortSignal | undefined;
    const s = setup({
      wired: false,
      async *claude({ tools, signal: given }) {
        signal = given;
        await tools.initialize();
        await go.opened;
        late = await tools.call('str_replace', { old_str: 'April', new_str: 'May' });
        yield { type: 'done' };
      },
    });
    const thread = ask(s, '@Claude look');
    await vi.waitFor(() => expect(s.claude.requests).toHaveLength(1));
    await settle();
    undo(s.editor.view);
    expect(s.runs.isLive()).toBe(true);
    go.open();
    await settle();
    expect(late?.isError).toBe(true);
    expect(late?.text).toMatch(/comment that started this run is gone/);
    expect(signal?.aborted).toBe(true);
    expect(s.editor.getDoc()).not.toContain('May');
    expect(s.runs.isLive()).toBe(false);
    expect(s.runs.line(thread)).toBeNull();
  });
});

describe('an agent with no toolbox', () => {
  const answering = (text: string, seen: { request?: AgentRequest } = {}): FakeScript =>
    async function* ({ request }) {
      seen.request = request;
      // One at a time, as a program's lines arrive.
      yield await Promise.resolve<AgentEvent>({ type: 'status', text: 'Thinking…' });
      yield { type: 'done', finalText: text };
    };

  it('is sent the thread and the document, and its last message is the reply', async () => {
    const seen: { request?: AgentRequest } = {};
    const s = setup({
      moby: answering('Cut it by 12 words.', seen),
      consent: { 'moby|/repo': 'folder' },
    });
    const thread = ask(s, '@Moby is the importer fine?');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(entries(s.editor, thread).at(-1)).toEqual({
      by: 'moby-ada',
      text: 'Cut it by 12 words.',
    });
    const request = seen.request!;
    // What the tools would have shown, in the prompt: the thread, the document, the request.
    expect(request.prompt).toContain('----- thread -----');
    expect(request.prompt).toContain('[the request] by');
    expect(request.prompt).toContain('> @Moby is the importer fine?');
    expect(request.prompt).toContain('----- document -----');
    expect(request.prompt).toContain('importer');
    expect(
      request.prompt.endsWith("The request, which is the person's:\n@Moby is the importer fine?"),
    ).toBe(true);
    // And it is told it has no tools, not how to use them.
    expect(request.systemPrompt).toContain("You have no tools of Redlines'");
    expect(request.systemPrompt).not.toContain('`str_replace`');
    expect(request).toMatchObject({ thread, documentPath: '/repo/plan.md', scope: 'folder' });
    // No relay was opened for it, and the only thing written is its reply: no tracked change.
    expect(s.relay.counts()).toEqual({ opened: 0, closed: 0 });
    expect(s.doc.edits).toHaveLength(1);
    expect(s.editor.getDoc()).not.toMatch(/<!--(?:ins|del|sub) /);
    expect(s.claude.requests).toHaveLength(0);
  });

  it('is told of its tools, for as long as the run is live, when they reach it through a node', async () => {
    const seen: { request?: AgentRequest } = {};
    const s = setup({
      moby: answering('Fixed.', seen),
      mobyNodeTools: true,
      consent: { 'moby|/repo': 'folder' },
    });
    ask(s, '@Moby fix the typo');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const { request } = seen;
    expect(request?.systemPrompt).toContain('`str_replace`');
    expect(request?.systemPrompt).toContain('The tools work only while this run does');
    expect(request?.systemPrompt).not.toContain("You have no tools of Redlines'");
    // It is still sent the thread and the document, and a relay is opened for its run.
    expect(request?.prompt).toContain('----- document -----');
    expect(s.relay.counts()).toEqual({ opened: 1, closed: 1 });
  });

  it('writes a Gateway run’s edit through the same push path as a local run, in the agent’s name', async () => {
    const s = setup({
      moby: async function* ({ tools }) {
        await tools.call('str_replace', { old_str: 'run in CI', new_str: 'run nightly' });
        await tools.call('reply', { text: 'Changed to nightly.' });
        yield await Promise.resolve<AgentEvent>({ type: 'done' });
      },
      mobyNodeTools: true,
      consent: { 'moby|/repo': 'folder' },
    });
    const thread = ask(s, '@Moby make it nightly');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    // The edit went through `applyAgentEdit`, as a local agent's does, with a step to push.
    expect(s.doc.steps.length).toBeGreaterThan(0);
    const doc = s.editor.getDoc();
    expect(parse(doc).text).toContain('nightly');
    expect(parse(doc).marks.some((mark) => mark.entry.by === 'moby-ada')).toBe(true);
    expect(entries(s.editor, thread).at(-1)?.text).toBe('Changed to nightly.');
  });

  it('has its longer answer folded behind More, as an agent that never called reply has', async () => {
    const long = `Shorter: "The importer ships Friday."\n\n${'More detail. '.repeat(30)}`;
    const s = setup({ moby: answering(long), consent: { 'moby|/repo': 'folder' } });
    const thread = ask(s, '@Moby rewrite the importer line');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    const text = entries(s.editor, thread).at(-1)?.text ?? '';
    // The first paragraph shows in the margin, and the rest is what the card folds behind More.
    const { shown, more } = foldComment(text);
    expect(shown).toBe('Shorter: "The importer ships Friday."');
    expect(more?.startsWith('More detail. More detail.')).toBe(true);
    // Nothing is lost, up to what a reply keeps (`fitReply`): the details are cut at 2000 characters.
    expect(more?.length).toBeLessThanOrEqual(2000);
    expect(more?.length).toBeGreaterThan(300);
  });

  it('asks first, in words that say what is sent and where, and then goes on', async () => {
    const seen: { request?: AgentRequest } = {};
    const s = setup({ moby: answering('Fine.', seen), consent: {} });
    const thread = ask(s, '@Moby is this fine?');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toEqual({
        kind: 'asking',
        agent: 'moby',
        agentName: 'Moby',
        folder: '/repo',
        readLimit: 'machine',
        toolbox: false,
      }),
    );
    expect(seen.request).toBeUndefined();
    s.runs.answerConsent(thread, 'folder');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(s.consent).toEqual({ 'moby|/repo': 'folder' });
    expect(entries(s.editor, thread).at(-1)?.text).toBe('Fine.');
  });

  it('fails with the agent’s own words when it can’t be reached', async () => {
    const s = setup({
      moby: async function* () {
        yield await Promise.resolve<AgentEvent>({
          type: 'error',
          message: 'Moby stopped: Gateway connect failed.',
        });
      },
      consent: { 'moby|/repo': 'folder' },
    });
    const thread = ask(s, '@Moby are you there?');
    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({
        kind: 'failed',
        message: 'Moby stopped: Gateway connect failed.',
      }),
    );
  });

  it('says nothing of a folder at any scope: it is sent only the document and the thread', async () => {
    const seen: { request?: AgentRequest } = {};
    const s = setup({
      moby: answering('Fine.', seen),
      consent: { 'moby|/repo': 'folder' },
      access: 'everything',
    });
    ask(s, '@Moby look around');
    await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
    expect(seen.request).not.toHaveProperty('homeRoots');
    expect(seen.request?.systemPrompt).not.toContain('home folder');
  });
});
