// @vitest-environment happy-dom
import type { PreferencesPlace } from './failure.ts';
import { assignColors, createEditor, type Author, type Editor } from '@redlines/editor';
import { parse } from '@redlines/format';
import { createReview } from '@redlines/review';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { events, fakeProvider, fakeRelay, type FakeScript } from './fake-provider.ts';
import {
  createLiveLines,
  fitStatus,
  LIVE_LINE_STYLE,
  renderLiveLine,
  shownInWindow,
  type LiveLineNotice,
  type LiveLineActions,
  type LiveLinesDeps,
} from './live-line.ts';
import type { AgentFailure } from '@redlines/plugin-api';
import { FAILURE_CAUSES } from './failure.ts';
import { createMacAgents } from './mac-agents.ts';
import { createRuns, type LiveLine } from './runs.ts';

const me: Author = { handle: 'ada', name: 'Ada Lovelace' };

/** Whether Preferences says it started a sign-in for a Sign In… (#1878): what `begins` holds. */
const asksSignIn = (place: PreferencesPlace) => typeof place === 'object' && 'signIn' in place;

/** Lets what Preferences answered reach the line. */
const answered = () => new Promise((resolve) => setTimeout(resolve, 0));

function actions(begins = true): LiveLineActions & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    answer: (answer) => calls.push(`answer ${answer}`),
    stop: () => calls.push('stop'),
    dismiss: () => calls.push('dismiss'),
    showLog: (path) => calls.push(`log ${path}`),
    openPreferences: (place) => {
      calls.push(place === undefined ? 'preferences' : `preferences ${JSON.stringify(place)}`);
      return asksSignIn(place) ? Promise.resolve(begins) : undefined;
    },
    tryAgain: () => calls.push('again'),
    askInstead: (agent) => calls.push(`instead ${agent}`),
  };
}

/** What a question for an agent held to a folder ends with: one answer for every agent (#1594). */
const HOLDS =
  ' Your answer holds for every agent. To stop being asked, set Agents may read in Preferences › Agents.';

/** The line's buttons, but a sentence's link to Preferences (#1879), which is tested apart. */
const buttons = (el: ParentNode) => [
  ...el.querySelectorAll<HTMLButtonElement>('button:not(.rl-prefs-link)'),
];
const named = (button: HTMLButtonElement) =>
  button.getAttribute('aria-label') ?? button.textContent ?? '';
const press = (el: ParentNode, name: string) => {
  const found = buttons(el).find((button) => named(button) === name);
  if (!found) throw new Error(`No button "${name}"`);
  found.click();
};
/** What the line says, without its buttons. */
const said = (el: HTMLElement) => {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const button of copy.querySelectorAll('button')) button.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
};

const running = (status: string, agent = 'claude', agentName = 'Claude'): LiveLine => ({
  kind: 'running',
  agent,
  agentName,
  status,
});

/** The line's own style sheet. */
const styleSheet = () => document.getElementById('rl-live-line-style')?.textContent ?? '';

afterEach(() => {
  document.body.replaceChildren();
});

describe('a running line’s status', () => {
  it('goes on to a second line where Stop leaves it no room, and is never cut on one', () => {
    // "Searching the importer" was "Searching the import…" beside Stop at 100% (L12's demo).
    const rule =
      /\.rl-live-line-running \.rl-live-line-text \{([^}]*)\}/.exec(LIVE_LINE_STYLE)?.[1] ?? '';
    expect(rule).not.toMatch(/white-space:\s*nowrap/);
    expect(rule).toMatch(/-webkit-line-clamp:\s*2/);
    expect(rule).toMatch(/overflow:\s*hidden/);
  });
});

describe('renderLiveLine', () => {
  it('shows the dot, the agent and its status in one line while it runs, with Stop on hover', () => {
    const act = actions();
    const el = renderLiveLine(running('Reading tests'), act, { color: 'rl-author-3' });
    expect(el.classList).toContain('rl-live-line');
    expect(el.classList).toContain('rl-author-3');
    expect(el.querySelector('.rl-live-line-dot')).not.toBeNull();
    expect(said(el)).toBe('Claude Reading tests');
    expect(el.getAttribute('role')).toBe('status');
    expect(buttons(el).map(named)).toEqual(['Stop']);
    // Stop shows on hover, or while the note is selected.
    const stop = el.querySelector('.rl-live-line-stop');
    expect(stop).not.toBeNull();
    expect(styleSheet()).toMatch(/\.rl-note:hover \.rl-live-line-running \.rl-live-line-stop/);
    press(el, 'Stop');
    expect(act.calls).toEqual(['stop']);
  });

  it('keeps Stop in the keyboard’s way while the agent runs, and shows it when it has the keyboard', () => {
    const el = renderLiveLine(running('Reading tests'), actions());
    const stop = el.querySelector<HTMLButtonElement>('.rl-live-line-stop');
    expect(stop?.tabIndex).toBe(0);
    expect(stop?.hidden).toBe(false);
    const sheet = styleSheet();
    // Hidden from sight, not from the keyboard: never display: none or visibility: hidden.
    const rules = [...sheet.matchAll(/([^{}]*\.rl-live-line-stop[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body] of rules)
      expect(body).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(sheet).toMatch(/\.rl-live-line-running:focus-within \.rl-live-line-stop/);
  });

  it('cuts a status over 40 characters, with an ellipsis', () => {
    const long = 'Reading packages/format/src/importer.test.ts';
    expect(long.length).toBeGreaterThan(40);
    const el = renderLiveLine(running(long), actions());
    const text = el.querySelector('.rl-live-line-text');
    expect(Array.from(text?.textContent ?? '')).toHaveLength(40);
    expect(text?.textContent).toBe(`${long.slice(0, 39)}…`);
    // The whole status is a hover away.
    expect(text?.getAttribute('title')).toBe(long);
    expect(fitStatus('Editing §3')).toBe('Editing §3');
    expect(fitStatus('x'.repeat(40))).toBe('x'.repeat(40));
    // Counted in characters, as the status tool counts them, and on one line.
    expect(fitStatus('😀'.repeat(41))).toBe(`${'😀'.repeat(39)}…`);
    expect(fitStatus('Reading\nimporter.ts')).toBe('Reading importer.ts');
    // No space before the ellipsis.
    expect(fitStatus(`${'a'.repeat(38)} bcd`)).toBe(`${'a'.repeat(38)}…`);
  });

  const ASK: LiveLine = {
    kind: 'asking',
    agent: 'claude',
    agentName: 'Claude',
    folder: '/Users/ada/code/redlines',
    readLimit: 'folder',
  };
  const textOf = (el: HTMLElement, id: string | null) =>
    id === null
      ? null
      : (id.split(' ').map((one) => el.querySelector(`#${one}`)?.textContent) ?? []);

  it('makes Preferences › Agents in the question a link to Agents may read (#1879)', () => {
    const opened: PreferencesPlace[] = [];
    const el = renderLiveLine(ASK, {
      ...actions(),
      openPreferences: (place) => {
        opened.push(place);
      },
    });
    const note = el.querySelector<HTMLElement>('.rl-ask-note')!;
    const link = note.querySelector<HTMLButtonElement>('.rl-prefs-link');
    expect(link?.textContent).toBe('Preferences › Agents');
    expect(link?.getAttribute('aria-label')).toBe('Open Preferences › Agents at Agents may read');
    // The look of the line's other link, Show log.
    expect(link?.classList.contains('rl-live-line-log')).toBe(true);
    link?.click();
    expect(opened).toEqual([{ setting: 'Agents may read' }]);
    // Where Preferences can't be opened, it is the sentence as it was.
    const without = actions();
    delete without.openPreferences;
    const plain = renderLiveLine(ASK, without).querySelector('.rl-ask-note')!;
    expect(plain.querySelector('button')).toBeNull();
    expect(plain.textContent).toBe(note.textContent);
  });

  it('links only its own words to Preferences, whatever the agent is called (#1879)', () => {
    const opened: PreferencesPlace[] = [];
    const el = renderLiveLine(
      { ...ASK, agentName: 'Preferences › General' },
      {
        ...actions(),
        openPreferences: (place) => {
          opened.push(place);
        },
      },
    );
    const note = el.querySelector<HTMLElement>('.rl-ask-note')!;
    expect(note.textContent).toContain('Preferences › General reads files here');
    const links = [...note.querySelectorAll<HTMLButtonElement>('.rl-prefs-link')];
    expect(links.map((link) => link.textContent)).toEqual(['Preferences › Agents']);
    links[0]?.click();
    expect(opened).toEqual([{ setting: 'Agents may read' }]);
    // A name with "›" alone, or with markup, is text too: one link, the app's own.
    for (const agentName of ['Moby › Work', '›', '<b>Preferences</b> › Agents']) {
      const named = renderLiveLine({ ...ASK, agentName }, actions());
      const own = named.querySelector('.rl-ask-note')!;
      expect(own.textContent, agentName).toContain(`${agentName} reads files here`);
      expect([...own.querySelectorAll('button')].map((link) => link.textContent)).toEqual([
        'Preferences › Agents',
      ]);
      expect(own.querySelector('b')).toBeNull();
    }
  });

  it('says a question changes nothing, where a run says it changes this document', () => {
    const el = renderLiveLine({ ...ASK, readOnly: true }, actions());
    expect(el.querySelector('.rl-ask-note')?.textContent).toBe(
      `Claude reads files here to answer, and changes nothing.${HOLDS}`,
    );
  });

  it('says what is true of a question that may suggest changes: only suggestions, in the selection (#1593)', () => {
    const el = renderLiveLine({ ...ASK, readOnly: true, suggests: true }, actions());
    const note = el.querySelector('.rl-ask-note')?.textContent;
    expect(note).toBe(
      'Claude reads files here to answer, and may suggest changes to your selection. Your answer holds for every agent. To stop being asked, set Agents may read in Preferences › Agents.',
    );
    expect(note).not.toMatch(/changes nothing/);
    // An agent the person added, which Redlines can't hold to its tools, is told as it was.
    const GEMINI: LiveLine = {
      kind: 'asking',
      agent: 'gemini',
      agentName: 'Gemini',
      folder: '/p',
      readLimit: 'machine',
      readOnly: true,
      suggests: true,
    };
    expect(renderLiveLine(GEMINI, actions()).querySelector('.rl-ask-note')?.textContent).toBe(
      'Redlines can’t keep Gemini to one folder: its own settings decide what it reads. It may also act on its own.',
    );
  });

  it('does not say it of an agent that reads the whole Mac: it says what is true of it', () => {
    const GEMINI: LiveLine = {
      kind: 'asking',
      agent: 'gemini',
      agentName: 'Gemini',
      folder: '/p',
      readLimit: 'machine',
    };
    // A question: Redlines' tools only read, but this agent can't be held to them, and may act on
    // its own. The words of the panel for a run are kept, and nothing of "changes nothing" is said.
    const ask = renderLiveLine({ ...GEMINI, readOnly: true }, actions());
    const note = ask.querySelector('.rl-ask-note')?.textContent ?? '';
    expect(note).toBe(
      'Redlines can’t keep Gemini to one folder: its own settings decide what it reads. It may also act on its own.',
    );
    expect(note).not.toMatch(/changes nothing/);
    expect(textOf(ask, ask.getAttribute('aria-labelledby'))).toEqual([
      'Allow Gemini to read files on this Mac?',
    ]);
    // The panel is still described by it, for a screen reader.
    expect(textOf(ask, ask.getAttribute('aria-describedby'))).toEqual([note]);
    expect(buttons(ask).map(named)).toEqual(['Allow', 'Not Now']);
    // A run's panel for the same agent is as it was.
    const run = renderLiveLine(GEMINI, actions());
    expect(run.querySelector('.rl-ask-note')?.textContent).toBe(
      'Redlines can’t keep Gemini to one folder: its own settings decide what it reads.',
    );
  });

  it('says it of Claude and Codex, which are held to their folder, as of any agent that is', () => {
    for (const [agent, agentName] of [
      ['claude', 'Claude'],
      ['codex', 'Codex'],
    ] as const) {
      const el = renderLiveLine(
        { kind: 'asking', agent, agentName, folder: '/p', readLimit: 'folder', readOnly: true },
        actions(),
      );
      expect(el.querySelector('.rl-ask-note')?.textContent).toBe(
        `${agentName} reads files here to answer, and changes nothing.${HOLDS}`,
      );
    }
  });

  it('asks as a panel of Redlines’ own: title, folder, what it means, and three buttons in a group', () => {
    const act = actions();
    const el = renderLiveLine(ASK, act);
    expect([...el.classList]).toEqual(['rl-ask']);
    expect(el.querySelector('.rl-live-line-dot')).toBeNull();
    expect(el.getAttribute('role')).toBe('group');
    expect(textOf(el, el.getAttribute('aria-labelledby'))).toEqual([
      'Allow Claude to read this folder?',
    ]);
    expect(textOf(el, el.getAttribute('aria-describedby'))).toEqual([
      '~/code/redlines',
      `Claude reads files here to answer, and changes only this document.${HOLDS}`,
    ]);
    expect(el.querySelector('.rl-ask-folder')?.getAttribute('title')).toBe(
      '/Users/ada/code/redlines',
    );
    expect(buttons(el).map(named)).toEqual(['Allow', 'Just This Document', 'Not Now']);
    for (const each of buttons(el)) {
      expect(each.type).toBe('button');
      expect(each.tabIndex).toBe(0);
    }
    expect(buttons(el)[0]?.classList).toContain('rl-ask-allow');
    press(el, 'Allow');
    press(el, 'Just This Document');
    press(el, 'Not Now');
    expect(act.calls).toEqual(['answer folder', 'answer document', 'answer no']);
    // Two panels never share ids.
    const other = renderLiveLine(ASK, act);
    expect(other.getAttribute('aria-labelledby')).not.toBe(el.getAttribute('aria-labelledby'));
  });

  it('says the answer holds for every agent, and where to stop being asked, and offers no home folder (#1594)', () => {
    const act = actions();
    const el = renderLiveLine(ASK, act);
    // The home folder is a level only Preferences give: no button, and no second note.
    expect(buttons(el).map(named)).toEqual(['Allow', 'Just This Document', 'Not Now']);
    expect([...el.querySelectorAll('.rl-ask-note')].map((each) => each.textContent)).toEqual([
      `Claude reads files here to answer, and changes only this document.${HOLDS}`,
    ]);
    expect((el.getAttribute('aria-describedby') ?? '').split(' ')).toHaveLength(2);
    press(el, 'Allow');
    expect(act.calls).toEqual(['answer folder']);
    // An agent that can't be kept to a folder is asked for itself, and its words don't say it.
    const alone = renderLiveLine(
      { kind: 'asking', agent: 'gemini', agentName: 'Gemini', folder: '/p', readLimit: 'machine' },
      actions(),
    );
    expect(alone.querySelector('.rl-ask-note')?.textContent).not.toContain('every agent');
  });

  it('asks an agent that can’t be kept to a folder about the Mac, with Allow and Not Now', () => {
    const el = renderLiveLine(
      { kind: 'asking', agent: 'gemini', agentName: 'Gemini', folder: '/p', readLimit: 'machine' },
      actions(),
    );
    expect(textOf(el, el.getAttribute('aria-labelledby'))).toEqual([
      'Allow Gemini to read files on this Mac?',
    ]);
    expect(el.querySelector('.rl-ask-note')?.textContent).toBe(
      'Redlines can’t keep Gemini to one folder: its own settings decide what it reads.',
    );
    expect(el.querySelector('.rl-ask-folder')).toBeNull();
    expect(buttons(el).map(named)).toEqual(['Allow', 'Not Now']);
  });

  it('asks for an agent with no toolbox to be sent the document and the thread, and says what Allow keeps', () => {
    const el = renderLiveLine(
      {
        kind: 'asking',
        agent: 'moby',
        agentName: 'Moby',
        folder: '/Users/ada/code/redlines',
        readLimit: 'machine',
        toolbox: false,
      },
      actions(),
    );
    expect(textOf(el, el.getAttribute('aria-labelledby'))).toEqual([
      'Send this document and this thread to Moby?',
    ]);
    // The folder is shown, because the answer is kept for it, though the agent reads none of it.
    expect(el.querySelector('.rl-ask-folder')?.textContent).toBe('~/code/redlines');
    const note = el.querySelector('.rl-ask-note')?.textContent ?? '';
    expect(note).toContain('it is sent the document and that comment thread');
    expect(note).toContain('its OpenClaw Gateway, wherever that runs');
    expect(note).toContain('Allow remembers it for documents in this folder.');
    // What it says is true: no comments of other threads are sent, and nothing is read.
    expect(note).not.toContain('its comments');
    expect(buttons(el).map(named)).toEqual(['Allow', 'Not Now']);
  });

  it('asks, for a question put to an agent with no toolbox, to send the document and the question (#1595)', () => {
    const el = renderLiveLine(
      {
        kind: 'asking',
        agent: 'moby',
        agentName: 'Moby',
        folder: '/Users/ada/code/redlines',
        readLimit: 'machine',
        readOnly: true,
        toolbox: false,
      },
      actions(),
    );
    // An Ask is in no comment thread: nothing of one is sent, so none is said.
    expect(textOf(el, el.getAttribute('aria-labelledby'))).toEqual([
      'Send this document and your question to Moby?',
    ]);
    const note = el.querySelector('.rl-ask-note')?.textContent ?? '';
    expect(note).toContain('When you ask Moby, it is sent the document and your question');
    expect(note).toContain('its OpenClaw Gateway, wherever that runs');
    expect(note).toContain('Allow remembers it for documents in this folder.');
    expect(note).toContain('It can’t change the document: what it says is shown as the answer.');
    expect(note).not.toContain('thread');
    expect(note).not.toContain('comment');
    expect(el.querySelector('.rl-ask-folder')?.textContent).toBe('~/code/redlines');
    expect(buttons(el).map(named)).toEqual(['Allow', 'Not Now']);
  });

  it('says so when a document with no file has no folder to keep the answer for', () => {
    const el = renderLiveLine(
      {
        kind: 'asking',
        agent: 'moby',
        agentName: 'Moby',
        folder: '',
        readLimit: 'machine',
        toolbox: false,
      },
      actions(),
    );
    expect(el.querySelector('.rl-ask-folder')).toBeNull();
    expect(el.querySelector('.rl-ask-note')?.textContent).toContain(
      'Allow remembers it for documents that aren’t in a folder yet.',
    );
  });

  it('names a deep folder by its start and its end', () => {
    const el = renderLiveLine(
      { ...ASK, folder: '/Volumes/Work/clients/acme/projects/2026/importer-rewrite' },
      actions(),
    );
    expect(el.querySelector('.rl-ask-folder')?.textContent).toBe(
      '/Volumes/…/2026/importer-rewrite',
    );
  });

  it('answers Not Now on Escape from any of its buttons', () => {
    const act = actions();
    const el = renderLiveLine(ASK, act);
    document.body.append(el);
    buttons(el)[1]?.focus();
    const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const outside = vi.fn();
    document.body.addEventListener('keydown', outside);
    buttons(el)[1]?.dispatchEvent(key);
    document.body.removeEventListener('keydown', outside);
    expect(act.calls).toEqual(['answer no']);
    expect(key.defaultPrevented).toBe(true);
    expect(outside).not.toHaveBeenCalled();
  });

  it('gives the keyboard back after an answer from the keyboard: where it was, else to the document', () => {
    const field = document.createElement('textarea');
    document.body.append(field);
    const calls: string[] = [];
    const act = { ...actions(), focusDocument: () => calls.push('document') };
    const el = renderLiveLine(ASK, act);
    document.body.append(el);
    field.focus();
    buttons(el)[0]?.focus();
    buttons(el)[0]?.click();
    expect(act.calls).toEqual(['answer folder']);
    expect(document.activeElement).toBe(field);
    expect(calls).toEqual([]);

    // Came from nowhere else: the document.
    field.remove();
    (document.activeElement as HTMLElement | null)?.blur();
    buttons(el)[1]?.focus();
    buttons(el)[1]?.click();
    expect(calls).toEqual(['document']);

    // A click that never had the keyboard moves nothing.
    (document.activeElement as HTMLElement | null)?.blur();
    buttons(el)[0]?.click();
    expect(calls).toEqual(['document']);
  });

  it('draws its buttons so they look like buttons, wrap at large sizes and keep the 24 px floor', () => {
    renderLiveLine(ASK, actions());
    const sheet = styleSheet();
    const rule = (selector: string) =>
      [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(
        ([, name]) => name?.trim() === selector,
      )?.[2] ?? '';
    const buttonRule = rule('.rl-ask-answers button');
    expect(buttonRule).toContain('min-height: max(24px, calc(26px * var(--rl-text-scale, 1)))');
    expect(buttonRule).toContain('white-space: normal');
    expect(buttonRule).toContain('font-size: var(--rl-size-ui-scaled)');
    expect(buttonRule).toMatch(/border:\s*1px solid/);
    expect(rule('.rl-ask-folder, .rl-ask-note')).toContain('var(--rl-size-ui-small-scaled)');
    expect(rule('.rl-ask-answers .rl-ask-allow')).toContain('font-weight: 700');
    for (const [, name, body] of sheet.matchAll(/([^{}]*\.rl-ask[^{}]*)\{([^}]*)\}/g))
      expect(body, name).not.toMatch(/(?:^|[;\s])(?:min-|max-)?width:\s*\d+px/);
  });

  it('shows a failure in one line, which can be dismissed, with its log when it has one', () => {
    const act = actions();
    const el = renderLiveLine(
      {
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: 'Claude stopped: run `claude doctor`.',
        logPath: '/logs/run.jsonl',
      },
      act,
      { color: 'rl-author-4' },
    );
    // The name starts the message, as on the running line; a command reads as code.
    expect(said(el)).toBe('Claude stopped: run claude doctor.');
    expect(el.querySelector('.rl-live-line-text code')?.textContent).toBe('claude doctor');
    // In the agent's color, never red.
    expect(el.classList).toContain('rl-author-4');
    expect(el.classList).not.toContain('rl-author-1');
    expect(buttons(el).map(named)).toEqual(['Try Again', 'Show log', 'Dismiss']);
    press(el, 'Show log');
    press(el, 'Dismiss');
    expect(act.calls).toEqual(['log /logs/run.jsonl', 'dismiss']);
  });

  describe('the one button of a failure (#1878)', () => {
    const failure = (cause?: AgentFailure): LiveLine & { kind: 'failed' } => ({
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: 'Claude failed.',
      ...(cause === undefined ? {} : { cause }),
    });
    /**
     * Every cause, and what its button says and does: Preferences › Agents at the sheet of the
     * agent that failed, at Add Agent…, or as it opens; or the same run again.
     */
    const SHEET = 'preferences {"agent":"claude"}';
    const ROWS: [AgentFailure | undefined, string, string][] = [
      ['not-installed', 'Install…', SHEET],
      ['too-old', 'Update…', SHEET],
      // Sign In… starts the agent's own sign-in in its sheet.
      ['signed-out', 'Sign In…', 'preferences {"agent":"claude","signIn":true}'],
      // A refused token or pairing: trying again sends the same, so the connection's sheet.
      ['refused', 'Check Connection…', SHEET],
      ['no-agent', 'Set Up an Agent…', 'preferences "add"'],
      ['model', 'Choose a Model…', SHEET],
      ['unsupported', 'Choose an Agent…', 'preferences'],
      ['unreachable', 'Try Again', 'again'],
      ['network', 'Try Again', 'again'],
      ['limit', 'Try Again', 'again'],
      ['busy', 'Try Again', 'again'],
      ['timed-out', 'Try Again', 'again'],
      ['stopped', 'Try Again', 'again'],
      ['changed', 'Try Again', 'again'],
      ['tools', 'Try Again', 'again'],
      [undefined, 'Try Again', 'again'],
    ];

    it('has a row for every cause there is', () => {
      expect(ROWS.flatMap(([cause]) => (cause === undefined ? [] : [cause])).sort()).toEqual(
        [...FAILURE_CAUSES].sort(),
      );
    });

    it.each(ROWS)('for %s is "%s"', (cause, label, does) => {
      const act = actions();
      const el = renderLiveLine({ ...failure(cause), logPath: '/logs/run.jsonl' }, act);
      // One button that does the next thing, then the log, then the cross: never two buttons.
      expect(buttons(el).map(named)).toEqual([label, 'Show log', 'Dismiss']);
      expect(el.querySelectorAll('.rl-live-line-do')).toHaveLength(1);
      press(el, label);
      expect(act.calls).toEqual([does]);
    });

    /**
     * Each provider's own sentence for a cause, as its tests have it said (agent-claude,
     * agent-codex, agent-acp), and the button it gets: a signed-out program signs in, and only
     * OpenClaw's bridge has a connection to check (#1929).
     */
    const PROVIDERS: [string, string, string, AgentFailure, string, string][] = [
      ['claude', 'Claude', "Claude isn't signed in.", 'signed-out', 'Sign In…', 'claude'],
      ['codex', 'Codex', "Codex isn't signed in.", 'signed-out', 'Sign In…', 'codex'],
      ['gemini', 'Gemini', "Gemini isn't signed in.", 'signed-out', 'Sign In…', 'gemini'],
      [
        'moby',
        'Moby',
        'Moby stopped: it didn’t accept the token.',
        'refused',
        'Check Connection…',
        'moby',
      ],
      [
        'moby',
        'Moby',
        'Moby stopped: this Mac isn’t paired with it yet.',
        'refused',
        'Check Connection…',
        'moby',
      ],
      [
        'moby',
        'Moby',
        'Moby couldn’t be reached: the connection was refused.',
        'unreachable',
        'Try Again',
        '',
      ],
    ];

    it.each(PROVIDERS)(
      'for %s, says "%s" and offers its button',
      (agent, agentName, message, cause, label, sheet) => {
        const act = actions();
        const el = renderLiveLine({ kind: 'failed', agent, agentName, message, cause }, act);
        expect(el.querySelector('.rl-live-line-name')?.textContent).toBe(agentName);
        expect(el.querySelector('.rl-live-line-text')?.textContent).toMatch(
          new RegExp(`^${message.replace(/[.?]/g, '\\$&')} ${label}`),
        );
        press(el, label);
        const place = cause === 'signed-out' ? { agent: sheet, signIn: true } : { agent: sheet };
        expect(act.calls).toEqual([
          sheet === '' ? 'again' : `preferences ${JSON.stringify(place)}`,
        ]);
      },
    );

    it('is Try Again once Preferences has started the sign-in, drawn again or not', async () => {
      const act = actions();
      const line = { ...failure('signed-out'), logPath: '/logs/run.jsonl' };
      const el = renderLiveLine(line, act);
      document.body.append(el);
      const signIn = buttons(el)[0]!;
      signIn.focus();
      press(el, 'Sign In…');
      await answered();
      expect(buttons(el).map(named)).toEqual(['Try Again', 'Show log', 'Dismiss']);
      // The same button, with its words changed: the focus stays where the person was.
      expect(buttons(el)[0]).toBe(signIn);
      expect(document.activeElement).toBe(signIn);
      el.remove();
      press(el, 'Try Again');
      expect(act.calls).toEqual(['preferences {"agent":"claude","signIn":true}', 'again']);
      // The same failure, drawn again, stays so; another is asked to sign in afresh.
      expect(buttons(renderLiveLine(line, act)).map(named)[0]).toBe('Try Again');
      expect(buttons(renderLiveLine({ ...line }, act)).map(named)[0]).toBe('Sign In…');
    });

    it('stays Sign In… where Preferences started no sign-in', async () => {
      // The agent was found signed in, or can't be signed in from its sheet.
      const act = actions(false);
      const el = renderLiveLine(failure('signed-out'), act);
      press(el, 'Sign In…');
      await answered();
      expect(buttons(el).map(named)[0]).toBe('Sign In…');
      expect(buttons(renderLiveLine(failure('signed-out'), act)).map(named)[0]).toBe('Sign In…');
    });

    it('stays Sign In… where the place can’t try again', async () => {
      const act = actions();
      delete act.tryAgain;
      const el = renderLiveLine(failure('signed-out'), act);
      press(el, 'Sign In…');
      await answered();
      expect(buttons(el).map(named)).toEqual(['Sign In…', 'Dismiss']);
      expect(act.calls).toEqual(['preferences {"agent":"claude","signIn":true}']);
    });

    it('names no agent when there is none: the agent asked for is gone', () => {
      const el = renderLiveLine(
        { ...failure('no-agent'), message: 'There is no agent named claude here.' },
        actions(),
      );
      expect(el.querySelector('.rl-live-line-name')).toBeNull();
      expect(el.querySelector('.rl-live-line-text')?.textContent).toMatch(
        /^There is no agent named claude here\. Set Up an Agent…/,
      );
    });

    it('is a button, on a row of its own under the words, and Show log a smaller link', () => {
      const el = renderLiveLine(
        { ...failure('signed-out'), logPath: '/logs/run.jsonl' },
        actions(),
      );
      const next = el.querySelector('.rl-live-line-text > .rl-live-line-next');
      expect([...(next?.querySelectorAll('button') ?? [])].map((b) => b.className)).toEqual([
        'rl-live-line-do',
        'rl-live-line-log',
      ]);
      const sheet = styleSheet();
      const rule = (selector: string) =>
        [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(
          ([, name]) => name?.trim() === selector,
        )?.[2] ?? '';
      expect(rule('.rl-live-line-do')).toMatch(/border:\s*1px solid/);
      expect(rule('.rl-live-line-do')).toContain('font-size: var(--rl-size-ui-scaled)');
      expect(rule('.rl-live-line-next .rl-live-line-log')).toContain(
        'font-size: var(--rl-size-ui-small-scaled)',
      );
      expect(rule('.rl-live-line-next')).toContain('flex-wrap: wrap');
    });

    it('is not offered where this place can’t do it, and the row then has only the log', () => {
      const without = actions();
      delete without.openPreferences;
      delete without.tryAgain;
      expect(buttons(renderLiveLine(failure('signed-out'), without)).map(named)).toEqual([
        'Dismiss',
      ]);
      expect(buttons(renderLiveLine(failure('network'), without)).map(named)).toEqual(['Dismiss']);
      const logged = renderLiveLine({ ...failure(), logPath: '/logs/run.jsonl' }, without);
      expect(buttons(logged).map(named)).toEqual(['Show log', 'Dismiss']);
    });

    it('is not offered for what was no run to try again', () => {
      const line: LiveLine = {
        kind: 'failed',
        agent: 'claude',
        agentName: 'Claude',
        message: 'One of the changes was not made: its passage is no longer as it was.',
        final: true,
      };
      const el = renderLiveLine(line, actions());
      expect(buttons(el).map(named)).toEqual(['Dismiss']);
      expect(el.querySelector('.rl-live-line-next')).toBeNull();
    });
  });

  describe('a failure of an agent with no toolbox (#1595)', () => {
    const down: LiveLine = {
      kind: 'failed',
      agent: 'moby',
      agentName: 'Moby',
      message: 'Moby couldn’t be reached: the Gateway isn’t answering.',
      instead: { id: 'claude', name: 'Claude' },
    };

    it('says so, and offers to ask the built-in agent instead, which only a press does', () => {
      const act = actions();
      const el = renderLiveLine(down, act);
      expect(said(el)).toBe('Moby couldn’t be reached: the Gateway isn’t answering.');
      expect(buttons(el).map(named)).toEqual(['Try Again', 'Ask Claude instead', 'Dismiss']);
      // Nothing was asked of anyone by drawing it.
      expect(act.calls).toEqual([]);
      press(el, 'Ask Claude instead');
      expect(act.calls).toEqual(['instead claude']);
    });

    it('names the agent offered, whatever it is called, and keeps the log after it', () => {
      const el = renderLiveLine(
        { ...down, logPath: '/logs/run.jsonl', instead: { id: 'codex', name: 'Codex' } },
        actions(),
      );
      expect(buttons(el).map(named)).toEqual([
        'Try Again',
        'Ask Codex instead',
        'Show log',
        'Dismiss',
      ]);
    });

    it('offers no other agent where the host has no way to ask, or when none is offered', () => {
      const without = actions();
      delete without.askInstead;
      expect(buttons(renderLiveLine(down, without)).map(named)).toEqual(['Try Again', 'Dismiss']);
      const alone: LiveLine = { ...down };
      delete (alone as { instead?: unknown }).instead;
      expect(buttons(renderLiveLine(alone, actions())).map(named)).toEqual([
        'Try Again',
        'Dismiss',
      ]);
    });

    it('is a control with a name a screen reader can say, in the line’s own style', () => {
      const el = renderLiveLine(down, actions());
      const instead = buttons(el).find((button) => named(button) === 'Ask Claude instead');
      expect(instead?.className).toBe('rl-live-line-log');
      expect(instead?.closest('.rl-live-line-text')).not.toBeNull();
    });
  });

  it('names the agent before a failure that doesn’t, and offers no log without one', () => {
    const el = renderLiveLine(
      { kind: 'failed', agent: 'claude', agentName: 'Claude', message: 'Stopped.' },
      actions(),
    );
    expect(said(el)).toBe('Claude Stopped.');
    expect(buttons(el).map(named)).toEqual(['Try Again', 'Dismiss']);
  });

  it('keeps the keyboard in the document when its buttons are pressed', () => {
    const el = renderLiveLine(running('Reading tests'), actions());
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    buttons(el)[0]?.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });
});

/** A run controller the test drives by hand. */
function handRuns() {
  const lines = new Map<string, LiveLine>();
  const listeners = new Set<(thread: string) => void>();
  const calls: string[] = [];
  const runs: LiveLinesDeps['runs'] = {
    line: (thread) => lines.get(thread) ?? null,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answerConsent: (thread, answer) => calls.push(`answer ${thread} ${answer}`),
    stop: (thread) => calls.push(`stop ${thread}`),
    dismiss: (thread) => calls.push(`dismiss ${thread}`),
    retry: (thread) => calls.push(`retry ${thread}`),
  };
  const set = (thread: string, line: LiveLine | null) => {
    if (line) lines.set(thread, line);
    else lines.delete(thread);
    for (const listener of [...listeners]) listener(thread);
  };
  return { runs, set, calls };
}

const PLAIN = parse('The importer ships in April.\n');

/** Waits for the next animation frame, when the rail has laid out. */
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function liveLines(overrides: Partial<LiveLinesDeps> = {}) {
  const hand = handRuns();
  const refreshed: string[] = [];
  const notices: { notice: LiveLineNotice; closed: boolean }[] = [];
  const logs: string[] = [];
  const lines = createLiveLines({
    runs: hand.runs,
    author: me,
    getParsed: () => PLAIN,
    refresh: (thread) => refreshed.push(thread),
    showLog: (path) => logs.push(path),
    openPreferences: (place) => {
      logs.push('preferences');
      return asksSignIn(place) ? Promise.resolve(true) : undefined;
    },
    notify: (notice) => {
      const shown = { notice, closed: false };
      notices.push(shown);
      return { close: () => (shown.closed = true) };
    },
    inView: () => true,
    ...overrides,
  });
  return { lines, ...hand, refreshed, notices, logs };
}

const FAILED: LiveLine = {
  kind: 'failed',
  agent: 'claude',
  agentName: 'Claude',
  message: "Claude can't reach the network.",
  logPath: '/logs/run.jsonl',
};

describe('createLiveLines', () => {
  it('draws the thread’s line again whenever it changes, and changes it in place', () => {
    const s = liveLines();
    expect(s.lines.footer('c2dk')).toBeNull();

    s.set('c2dk', running('Thinking…'));
    expect(s.refreshed).toEqual(['c2dk']);
    const el = s.lines.footer('c2dk');
    expect(el && said(el)).toBe('Claude Thinking…');
    const dot = el?.querySelector('.rl-live-line-dot');
    const stop = el?.querySelector('button');

    // The agent's own status replaces the provider's in place: the same line, dot and Stop.
    s.set('c2dk', running('Searching the importer'));
    expect(s.lines.footer('c2dk')).toBe(el);
    expect(el && said(el)).toBe('Claude Searching the importer');
    expect(el?.querySelector('.rl-live-line-dot')).toBe(dot);
    expect(el?.querySelector('button')).toBe(stop);

    // Another kind of line, still in the same place.
    s.set('c2dk', FAILED);
    expect(s.lines.footer('c2dk')).toBe(el);
    expect(el?.classList).toContain('rl-live-line-failed');
    expect(buttons(el!).map(named)).toEqual(['Try Again', 'Show log', 'Dismiss']);

    s.set('c2dk', null);
    expect(s.lines.footer('c2dk')).toBeNull();
    expect(s.refreshed).toEqual(['c2dk', 'c2dk', 'c2dk', 'c2dk']);
  });

  it('gives the same element and buttons when asked again for the same line', () => {
    const s = liveLines();
    for (const line of [
      running('Thinking…'),
      {
        kind: 'asking',
        agent: 'claude',
        agentName: 'Claude',
        folder: '/repo',
        readLimit: 'folder',
      } satisfies LiveLine,
      FAILED,
    ]) {
      s.set('c2dk', line);
      const el = s.lines.footer('c2dk');
      const before = el ? buttons(el) : [];
      expect(s.lines.footer('c2dk')).toBe(el);
      // The very same buttons, not new ones like them.
      const after = el ? buttons(el) : [];
      expect(after).toHaveLength(before.length);
      after.forEach((button, i) => expect(button).toBe(before[i]));
    }
  });

  it('sends its buttons to the thread’s run', () => {
    const s = liveLines();
    s.set('c2dk', running('Thinking…'));
    press(s.lines.footer('c2dk')!, 'Stop');
    s.set('c2dk', {
      kind: 'asking',
      agent: 'claude',
      agentName: 'Claude',
      folder: '/repo',
      readLimit: 'folder',
    });
    press(s.lines.footer('c2dk')!, 'Just This Document');
    s.set('c2dk', FAILED);
    press(s.lines.footer('c2dk')!, 'Show log');
    press(s.lines.footer('c2dk')!, 'Dismiss');
    expect(s.calls).toEqual(['stop c2dk', 'answer c2dk document', 'dismiss c2dk']);
    expect(s.logs).toEqual(['/logs/run.jsonl']);
  });

  it('draws the agent in the color it will have once it writes', () => {
    const ledger = (people: string[]) =>
      parse(
        [
          'The importer ships.',
          '',
          '<!-- redlines',
          'version: 1',
          'people:',
          ...people,
          '-->',
          '',
        ].join('\n'),
      );
    const before = ledger(['  ada: {name: Ada Lovelace}', '  bo: {name: Bo Chen}']);
    const after = ledger([
      '  ada: {name: Ada Lovelace}',
      '  bo: {name: Bo Chen}',
      '  claude-ada: {name: Claude, agent: true, for: ada}',
    ]);
    const color = assignColors(after, 'ada').get('claude-ada');
    expect(color).toBeGreaterThanOrEqual(2);
    for (const parsed of [before, after]) {
      const s = liveLines({ getParsed: () => parsed });
      s.set('c2dk', running('Thinking…'));
      expect(s.lines.footer('c2dk')?.classList).toContain(`rl-author-${color}`);
    }
  });

  it('turns into the running line in the same element, a status again', () => {
    const s = liveLines();
    s.set('c2dk', {
      kind: 'asking',
      agent: 'claude',
      agentName: 'Claude',
      folder: '/repo',
      readLimit: 'folder',
    });
    const el = s.lines.footer('c2dk');
    expect([...(el?.classList ?? [])]).toEqual(['rl-ask']);
    s.set('c2dk', running('Starting…'));
    expect(s.lines.footer('c2dk')).toBe(el);
    expect(el?.classList).toContain('rl-live-line');
    expect(el?.classList).toContain('rl-live-line-running');
    expect(el?.getAttribute('role')).toBe('status');
    expect(el?.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('writes in the color of the record of people met', () => {
    const parsed = parse('The importer ships.\n');
    const s = liveLines({
      getParsed: () => parsed,
      getMet: () => [{ handle: 'claude-ada', color: 7 }],
    });
    s.set('c2dk', running('Thinking…'));
    expect(s.lines.footer('c2dk')?.classList).toContain('rl-author-7');
  });

  it('tells of a failure in a notification only when the thread is out of view', async () => {
    let inView = true;
    const s = liveLines({ inView: () => inView });
    s.set('c2dk', running('Thinking…'));
    s.lines.footer('c2dk');
    s.set('c2dk', FAILED);
    s.lines.footer('c2dk');
    await frame();
    expect(s.notices).toEqual([]);

    inView = false;
    const failure: LiveLine = {
      ...FAILED,
      message: 'Claude stopped: run `claude doctor`.',
    };
    s.set('c3fm', running('Thinking…'));
    s.lines.footer('c3fm');
    s.set('c3fm', failure);
    s.lines.footer('c3fm');
    await frame();
    expect(s.notices.map(({ notice }) => notice.text)).toEqual([
      'Claude stopped: run claude doctor.',
    ]);
    const [shown] = s.notices;
    // A run that failed is a warning, which the window shows at the top center (#1556).
    expect(shown?.notice.kind).toBe('warning');
    // The notification has the line's one button, which does the next thing (#1878).
    expect(shown?.notice.action?.label).toBe('Try Again');
    shown?.notice.action?.run();
    expect(s.calls).toEqual(['retry c3fm']);

    // The same failure, drawn again, isn't told of twice.
    s.set('c3fm', failure);
    s.lines.footer('c3fm');
    await frame();
    expect(s.notices).toHaveLength(1);
    expect(shown?.closed).toBe(false);

    // Dismissing the line takes its notification away.
    s.set('c3fm', null);
    expect(shown?.closed).toBe(true);
  });

  it('sends a failure’s button to the window, in the line and in the notification', async () => {
    const s = liveLines({ inView: () => false });
    const setupFailure: LiveLine = {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: "Claude isn't signed in.",
      logPath: '/logs/run.jsonl',
      cause: 'signed-out',
    };
    s.set('c2dk', setupFailure);
    await frame();
    // What the person can do about it is sign in, so that is the notification's button too.
    expect(s.notices.map(({ notice }) => notice.action?.label)).toEqual(['Sign In…']);
    s.notices[0]?.notice.action?.run();
    expect(s.logs).toEqual(['preferences']);
    await answered();
    // Then the line's button is Try Again, which runs the thread again.
    press(s.lines.footer('c2dk')!, 'Try Again');
    expect(s.calls).toEqual(['retry c2dk']);
  });

  it('tries the thread’s run again from the line', () => {
    const s = liveLines();
    s.set('c2dk', FAILED);
    press(s.lines.footer('c2dk')!, 'Try Again');
    expect(s.calls).toEqual(['retry c2dk']);
  });

  it('names the agent in a notification for a failure that doesn’t', async () => {
    const s = liveLines({ inView: () => false });
    s.set('c2dk', { kind: 'failed', agent: 'codex', agentName: 'Codex', message: 'Stopped.' });
    await frame();
    expect(s.notices.map(({ notice }) => [notice.text, notice.action?.label])).toEqual([
      ['Codex: Stopped.', 'Try Again'],
    ]);
  });

  it('offers the log in a notification for a failure that has no button', async () => {
    const s = liveLines({ inView: () => false });
    s.set('c2dk', { ...FAILED, final: true });
    await frame();
    expect(s.notices.map(({ notice }) => notice.action?.label)).toEqual(['Show log']);
    s.notices[0]?.notice.action?.run();
    expect(s.logs).toEqual(['/logs/run.jsonl']);
  });

  describe('a question', () => {
    const ASKING: LiveLine = {
      kind: 'asking',
      agent: 'claude',
      agentName: 'Claude',
      folder: '/repo',
      readLimit: 'folder',
    };
    const region = () => document.querySelector('.rl-live-line-said');

    it('tells of a question out of view in a notification with Show, which shows its thread', async () => {
      const showThread = vi.fn(() => true);
      const s = liveLines({ inView: () => false, showThread });
      s.set('c2dk', ASKING);
      s.lines.footer('c2dk');
      await frame();
      expect(s.notices).toHaveLength(1);
      const [shown] = s.notices;
      expect(shown?.notice.text).toBe('Claude is waiting for your answer.');
      // A question that waits out of view is a question, in the corner (#1556).
      expect(shown?.notice.kind).toBe('ask');
      expect(shown?.notice.action?.label).toBe('Show');
      shown?.notice.action?.run();
      expect(showThread).toHaveBeenCalledWith('c2dk');
    });

    it('tells of a question whose thread has no note, as in Clean or Plain, at once', async () => {
      const inView = vi.fn(() => true);
      const s = liveLines({ inView });
      s.set('c2dk', ASKING);
      await frame();
      expect(s.notices).toHaveLength(1);
      expect(inView).not.toHaveBeenCalled();
    });

    it('takes the notification away when the question goes', async () => {
      const s = liveLines({ inView: () => false });
      s.set('c2dk', ASKING);
      s.lines.footer('c2dk');
      await frame();
      const [shown] = s.notices;
      expect(shown?.closed).toBe(false);
      s.set('c2dk', running('Starting…'));
      expect(shown?.closed).toBe(true);
    });

    it('empties the live region when the question goes', async () => {
      const s = liveLines({ inView: () => true });
      s.set('c2dk', ASKING);
      s.lines.footer('c2dk');
      await frame();
      s.set('c2dk', running('Starting…'));
      expect(region()?.textContent).toBe('');
    });

    it('says the question once: by its live region in view, by the notification out of view', async () => {
      const inView = vi.fn(() => true);
      const s = liveLines({ inView });
      expect(region()?.getAttribute('aria-live')).toBe('polite');
      expect(region()?.textContent).toBe('');
      s.set('c2dk', ASKING);
      s.lines.footer('c2dk');
      await frame();
      expect(region()?.textContent).toBe(
        'Claude is waiting for your answer: Allow Claude to read this folder?',
      );
      expect(s.notices).toEqual([]);

      const away = liveLines({ inView: () => false });
      away.set('c3fm', ASKING);
      away.lines.footer('c3fm');
      await frame();
      expect(away.notices).toHaveLength(1);
      // The second live lines' own region: nothing said where the notification tells of it.
      expect(document.querySelectorAll('.rl-live-line-said')[1]?.textContent).toBe('');
    });

    it('keeps a resolved thread’s note while its run asks', () => {
      const s = liveLines();
      s.set('c2dk', ASKING);
      expect(s.lines.keepsShown('c2dk')).toBe(true);
      s.set('c2dk', running('Starting…'));
      expect(s.lines.keepsShown('c2dk')).toBe(false);
    });
  });

  it('tells of a failure whose thread has no note, as in Plain', async () => {
    const inView = vi.fn(() => true);
    const s = liveLines({ inView });
    s.set('c2dk', FAILED);
    await frame();
    // The note never asked for its line: there is nothing on screen to look at.
    expect(inView).not.toHaveBeenCalled();
    expect(s.notices).toHaveLength(1);
  });
});

// The line in a real thread, as a real run moves it on.

const PLAN = 'The importer ships in April.\n\nThe tests run in CI.\n';

const mounted: Editor[] = [];
afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
});

/** A promise the test resolves. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

function mountRun(
  script: FakeScript,
  consent: Record<string, 'folder' | 'document'> = {},
  { inView = () => true }: { inView?: () => boolean } = {},
) {
  let generation = 0;
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: PLAN, author: me });
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  mounted.push(editor);
  const relay = fakeRelay();
  const claude = fakeProvider({ relay, script });
  const runs = createRuns({
    agents: createMacAgents([claude], relay),
    author: me,
    document: {
      path: () => '/repo/plan.md',
      plainOnly: () => false,
      generation: () => generation,
      read: () => editor.getDoc(),
      parsed: () => editor.getParsed(),
      save: () => Promise.resolve(true),
      applyAgentEdit: (next, step) => {
        editor.applyAgentEdit(next, step);
        return Promise.resolve();
      },
    },
    projectRoot: () => Promise.resolve({ folder: '/repo', isRepo: true, tooBroad: false }),
    settings: {
      access: () => 'ask',
      consent: (agent, folder) => consent[`${agent}|${folder}`],
      setConsent: (agent, folder, answer) => {
        if (answer !== 'no' && answer !== 'everything') consent[`${agent}|${folder}`] = answer;
      },
    },
    onEnded: () => {},
  });
  const posted: string[] = [];
  // Built before the review, which asks for footers as it draws, and wired to it after.
  let refresh: (thread: string) => void = () => {};
  const notices: { notice: LiveLineNotice; closed: boolean }[] = [];
  const lines = createLiveLines({
    runs,
    author: me,
    getParsed: () => editor.getParsed(),
    refresh: (thread) => refresh(thread),
    notify: (notice) => {
      const shown = { notice, closed: false };
      notices.push(shown);
      return { close: () => (shown.closed = true) };
    },
    inView,
  });
  const review = createReview(editor, {
    author: me,
    onPosted: (comment) => {
      posted.push(comment.thread);
      runs.posted(comment);
    },
    extras: { footer: (thread) => lines.footer(thread) },
  });
  refresh = (thread) => review.refreshThread(thread);

  /** Comments on `word` with `text` through the comment box, and returns the thread. */
  const post = (text: string, word: string): string => {
    const from = editor.getDoc().indexOf(word);
    editor.view.dispatch({ selection: { anchor: from, head: from + word.length } });
    expect(review.startComment()).toBe(true);
    const box = [
      ...editor.view.dom.querySelectorAll<HTMLTextAreaElement>('.rl-note textarea'),
    ].find((field) => !field.closest<HTMLElement>('.rl-note-box')?.hidden);
    if (!box) throw new Error('No comment box shows');
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    const thread = posted.at(-1);
    if (!thread) throw new Error('Nothing was posted');
    return thread;
  };
  /** The note of the thread whose comment says `text`. */
  const noteWith = (text: string) => {
    const found = [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')].find((note) =>
      note.querySelector('.rl-note-text')?.textContent?.includes(text),
    );
    if (!found) throw new Error(`No note says "${text}"`);
    return found;
  };
  /** Another document takes this one's place in the editor, as the desktop app does it. */
  const replace = (text: string) => {
    generation++;
    editor.setDoc(text);
    runs.documentReplaced();
  };
  return { editor, runs, review, lines, post, noteWith, notices, replace };
}

describe('the live line in a thread', () => {
  it('is not in getDoc() at any time', async () => {
    const step = gate();
    const s = mountRun(async function* ({ tools }) {
      yield { type: 'started', logPath: '/logs/run.jsonl' };
      await tools.initialize();
      await tools.call('status', { text: 'Searching the importer' });
      await step.opened;
      yield { type: 'error', message: "Claude can't reach the network." };
    });
    const posted: string[] = [];
    const check = (shown: string) => {
      const doc = s.editor.getDoc();
      posted.push(doc);
      const line = s.editor.view.dom.querySelector<HTMLElement>('.rl-live-line, .rl-ask');
      expect(line && said(line)).toContain(shown);
      expect(doc).not.toContain(shown);
      expect(doc).not.toMatch(/rl-live-line|Allow|Not Now|Starting|Searching|reach the network/);
    };
    const thread = s.post('@Claude does it handle CRLF?', 'importer');

    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    check('Allow Claude to read this folder?');
    press(s.noteWith('CRLF'), 'Allow');

    await vi.waitFor(() =>
      expect(s.runs.line(thread)).toMatchObject({ status: 'Searching the importer' }),
    );
    check('Searching the importer');

    step.open();
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('failed'));
    check("can't reach the network.");
    // The document is the one posted: nothing about the run went in.
    expect(new Set(posted).size).toBe(1);

    press(s.noteWith('CRLF'), 'Dismiss');
    expect(s.editor.view.dom.querySelector('.rl-live-line')).toBeNull();
    expect(s.editor.getDoc()).toBe(posted[0]);
  });

  it('re-measures the rail when the line appears or goes', async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    // happy-dom lays nothing out: a note is 60 pixels high, and 30 more with its live line.
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('rl-note')) return 0;
        return this.querySelector('.rl-live-line') ? 90 : 60;
      },
    });
    try {
      const release = gate();
      const s = mountRun(
        async function* ({ tools }) {
          await tools.initialize();
          await release.opened;
          await tools.call('reply', { text: 'The new one.' });
          yield { type: 'done' };
        },
        { '*|/repo': 'folder' },
      );
      // Two threads on one line: the second note sits under the first.
      s.post('Or May?', 'April');
      const thread = s.post('@Claude which importer?', 'importer');
      const gap = () =>
        parseFloat(s.noteWith('Or May?').style.top) -
        parseFloat(s.noteWith('which importer?').style.top);

      // The first thread's line pushes the second note down.
      await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('running'));
      await frame();
      expect(gap()).toBe(90 + 8);

      // The line goes as the reply comes, and the second note moves back up.
      release.open();
      await vi.waitFor(() => expect(s.runs.isLive()).toBe(false));
      expect(s.runs.line(thread)).toBeNull();
      await frame();
      expect(gap()).toBe(60 + 8);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original);
    }
  });

  it('takes a failure’s notification away when another document takes this one’s place', async () => {
    const s = mountRun(
      events({ type: 'error', message: "Claude can't reach the network." }),
      { '*|/repo': 'folder' },
      { inView: () => false },
    );
    const thread = s.post('@Claude does it handle CRLF?', 'importer');
    await vi.waitFor(() => expect(s.notices).toHaveLength(1));
    expect(s.notices[0]?.closed).toBe(false);
    s.replace('Another document.\n');
    expect(s.notices[0]?.closed).toBe(true);
    // Nothing of the old line is kept to be drawn again.
    expect(s.runs.line(thread)).toBeNull();
    expect(s.lines.footer(thread)).toBeNull();
  });

  it('leaves the keyboard in a comment box when the question appears', async () => {
    const s = mountRun(async function* () {
      await new Promise(() => {});
      yield { type: 'done' };
    });
    s.post('Or May?', 'April');
    press(s.noteWith('Or May?'), 'Reply');
    const box = s.noteWith('Or May?').querySelector<HTMLTextAreaElement>('textarea');
    box?.focus();
    const thread = s.post('@Claude does it handle CRLF?', 'importer');
    // Back in the reply box, where the person is typing when the question appears.
    box?.focus();
    const active = document.activeElement;
    expect(active).toBe(box);
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    await frame();
    const panel = s.noteWith('CRLF').querySelector('.rl-ask');
    expect(panel).not.toBeNull();
    expect(panel?.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).not.toBe(buttons(s.noteWith('CRLF'))[0]);
    expect(document.activeElement).toBe(active);
  });

  it('turns into the running line in place after Allow, and is gone after Not Now, remembering nothing', async () => {
    const consent: Record<string, 'folder' | 'document'> = {};
    const s = mountRun(async function* () {
      await new Promise(() => {});
      yield { type: 'done' };
    }, consent);
    const thread = s.post('@Claude does it handle CRLF?', 'importer');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    const panel = s.noteWith('CRLF').querySelector('.rl-ask');
    press(s.noteWith('CRLF'), 'Allow');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('running'));
    expect(s.lines.footer(thread)).toBe(panel);
    expect(panel?.classList).toContain('rl-live-line-running');
    expect(consent).toEqual({ '*|/repo': 'folder' });

    const none: Record<string, 'folder' | 'document'> = {};
    const t = mountRun(async function* () {
      await new Promise(() => {});
      yield { type: 'done' };
    }, none);
    const second = t.post('@Claude and now?', 'importer');
    await vi.waitFor(() => expect(t.runs.line(second)?.kind).toBe('asking'));
    press(t.noteWith('and now?'), 'Not Now');
    await vi.waitFor(() => expect(t.runs.line(second)).toBeNull());
    expect(t.noteWith('and now?').querySelector('.rl-ask, .rl-live-line')).toBeNull();
    expect(none).toEqual({});
  });

  it('keeps its buttons when the note is drawn again with the same line, so a click lands', async () => {
    const s = mountRun(async function* () {
      await new Promise(() => {});
      yield { type: 'done' };
    });
    const thread = s.post('@Claude does it handle CRLF?', 'importer');
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('asking'));
    const allow = buttons(s.noteWith('CRLF')).find((button) => named(button) === 'Allow');
    if (!allow) throw new Error('No Allow');
    // Pressed, then the rail draws the note again, as an agent edit elsewhere makes it, then let go.
    const init = { bubbles: true, cancelable: true, button: 0 };
    allow.dispatchEvent(new MouseEvent('mousedown', init));
    s.review.refreshThread(thread);
    allow.dispatchEvent(new MouseEvent('mouseup', init));
    expect(allow.isConnected).toBe(true);
    allow.click();
    await vi.waitFor(() => expect(s.runs.line(thread)?.kind).toBe('running'));
  });
});

describe('a note in the window', () => {
  /** A page that scrolls, at `top`, with `padding` of room at its top, and a note at `at`. */
  function page(top: number, padding: string, at: { top: number; bottom: number }) {
    // The document itself clips nothing, as in a browser (happy-dom leaves its overflow unset).
    document.documentElement.style.overflowY = 'visible';
    document.body.style.overflowY = 'visible';
    const scroller = document.createElement('div');
    scroller.style.overflowY = 'auto';
    scroller.style.paddingTop = padding;
    scroller.getBoundingClientRect = () => new DOMRect(0, top, 800, 700);
    const note = document.createElement('div');
    note.getBoundingClientRect = () => new DOMRect(0, at.top, 200, at.bottom - at.top);
    note.getClientRects = () => [note.getBoundingClientRect()] as unknown as DOMRectList;
    scroller.append(note);
    document.body.append(scroller);
    return note;
  }
  afterEach(() => document.body.replaceChildren());

  it('shows while it is below the top of what its page shows', () => {
    expect(shownInWindow(page(52, '0px', { top: 60, bottom: 90 }))).toBe(true);
    // Under a bar above the page, which hides what is scrolled up to it.
    expect(shownInWindow(page(52, '0px', { top: 20, bottom: 40 }))).toBe(false);
  });

  it('is hidden under a title bar that floats over the page, whose room is its top padding', () => {
    // The page reaches the top of the window, and keeps the bar's room as padding: a note that has
    // scrolled up into it is under the bar, though it is inside the page's own box.
    expect(shownInWindow(page(0, '52px', { top: 10, bottom: 40 }))).toBe(false);
    expect(shownInWindow(page(0, '52px', { top: 60, bottom: 90 }))).toBe(true);
    // Partly under it, partly below: it shows.
    expect(shownInWindow(page(0, '52px', { top: 40, bottom: 80 }))).toBe(true);
  });
});
