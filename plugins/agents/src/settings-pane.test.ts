// @vitest-environment happy-dom
import type { AgentAccess, AgentState } from '@redlines/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenClawConnection } from './openclaw/connection.ts';
import type { GuidedDeps } from './openclaw/guided.ts';
import {
  renderAgentsPane,
  type AgentsPaneDeps,
  type AgentsPaneSettings,
  type OtherAgent,
  type PaneSkill,
  type SetupResult,
  type SetupUnderWay,
  type SkillInstalled,
  type SkillState,
} from './settings-pane.ts';

afterEach(() => document.body.replaceChildren());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** What a finished update or sign-in says. */
const done: SetupResult = { ok: true, message: '' };

function setup(
  states: Record<string, AgentState | Error | Promise<AgentState>>,
  start: Partial<AgentsPaneSettings> = {},
  skills: Record<string, PaneSkill> = {},
) {
  let settings: AgentsPaneSettings = {
    agentAccess: 'ask',
    consent: {},
    agentHandles: {},
    ...start,
  };
  const detect = vi.fn<(id: string, fresh?: boolean) => Promise<AgentState>>((id) => {
    const state = states[id];
    if (state instanceof Error) return Promise.reject(state);
    return Promise.resolve(state!);
  });
  const update = vi.fn((change: Partial<AgentsPaneSettings>) => {
    settings = { ...settings, ...change };
  });
  const openLogs = vi.fn<() => Promise<void>>(() => Promise.resolve());
  const updater = vi.fn<(id: string) => Promise<SetupResult>>(() => Promise.resolve(done));
  const signer = vi.fn<(id: string) => Promise<SetupResult>>(() => Promise.resolve(done));
  const terminal = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  const copy = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  const stopper = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  const homeAccess = vi.fn<() => Promise<{ name: string; folder: string }[]>>(() =>
    Promise.resolve([]),
  );
  const openSettings = vi.fn<() => Promise<void>>(() => Promise.resolve());
  const showGeneral = vi.fn<() => void>();
  /** What the host says is under way, by agent. */
  const under: Record<string, SetupUnderWay | undefined> = {};
  const deps: AgentsPaneDeps = {
    agents: ['claude', 'codex'].map((id) => ({
      id,
      name: id === 'claude' ? 'Claude' : 'Codex',
      ...(id === 'claude' ? { program: 'Claude Code' } : {}),
      detect: (fresh) => detect(id, fresh),
      update: () => updater(id),
      signIn: () => signer(id),
      signInInTerminal: () => terminal(id),
      stop: () => stopper(id),
      running: () => under[id],
      ...(skills[id] ? { skill: skills[id] } : {}),
    })),
    copy,
    showGeneral,
    homeAccess,
    openFilesAndFoldersSettings: openSettings,
    settings: () => settings,
    update,
    openLogs,
  };
  const container = document.createElement('div');
  document.body.append(container);
  return {
    deps,
    container,
    detect,
    update,
    openLogs,
    updater,
    signer,
    terminal,
    copy,
    stopper,
    homeAccess,
    openSettings,
    showGeneral,
    under,
    now: () => settings,
  };
}

/**
 * A row of the pane by its label. An agent's is the rows of its sheet, which opens from its row in
 * the list (#1382).
 */
const row = (container: HTMLElement, label: string) => {
  const listed = [...container.querySelectorAll<HTMLButtonElement>('.rl-agent-row')].find(
    (item) => item.querySelector('.rl-agent-name')?.textContent === label,
  );
  if (listed) {
    let sheet = container.querySelector<HTMLElement>('.rl-pref-sheet');
    if (sheet?.querySelector('.rl-pref-sheet-title')?.textContent !== label) {
      sheet?.querySelector<HTMLButtonElement>('.rl-pref-sheet-done')?.click();
      listed.click();
      sheet = container.querySelector<HTMLElement>('.rl-pref-sheet');
    }
    const rows = sheet?.querySelector<HTMLElement>('.rl-pref-sheet-rows');
    if (!rows) throw new Error(`no sheet for ${label}`);
    return rows;
  }
  const found = container.querySelector<HTMLElement>(`[data-row="${label}"]`);
  if (!found) throw new Error(`no row ${label}`);
  return found;
};

describe('the Agents pane', () => {
  it('asks the agents nothing until it is drawn', async () => {
    const { deps, container, detect } = setup({});
    expect(detect).not.toHaveBeenCalled();
    detect.mockImplementation(() => Promise.resolve({ found: false, help: 'x' }));
    renderAgentsPane(container, deps);
    await settle();
    expect(detect).toHaveBeenCalledTimes(2);
  });

  /** The buttons of one agent's row, by their words. */
  const buttons = (container: HTMLElement, label: string) =>
    [...row(container, label).querySelectorAll('button')].map((button) => button.textContent);

  const buttonOf = (container: HTMLElement, label: string, text: string) => {
    const found = [...row(container, label).querySelectorAll('button')].find(
      (button) => button.textContent === text,
    );
    if (!found) throw new Error(`no button ${text} in ${label}`);
    return found;
  };

  const statusOf = (container: HTMLElement, label: string) =>
    row(container, label).querySelector('[role="status"]')?.textContent;

  /** What Advanced says of an agent's program: where it is, and its version (#1382). */
  const program = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll('[data-advanced="programs"] .rl-pref-arow')]
      .find((item) => item.querySelector('.rl-pref-alabel')?.textContent === label)
      ?.querySelector('.rl-pref-acode')?.textContent;

  const claude = '/Users/me/.local/bin/claude';

  it('lists Claude and Codex with their state, version and where the program is', async () => {
    const { deps, container } = setup({
      claude: { found: true, signedIn: true, version: '2.1.400', path: claude },
      codex: {
        found: true,
        signedIn: false,
        reason: 'signed-out',
        version: '0.170.0',
        path: '/opt/homebrew/bin/codex',
        help: 'Run `codex login`.',
      },
    });
    renderAgentsPane(container, deps);
    expect(statusOf(container, 'Claude')).toBe('Checking…');
    await settle();
    expect(statusOf(container, 'Claude')).toBe('Signed in');
    expect(program(container, 'Claude Code')).toBe(`${claude} · 2.1.400`);
    expect(statusOf(container, 'Codex')).toBe('Signed out');
    expect(program(container, 'Codex')).toBe('/opt/homebrew/bin/codex · 0.170.0');
  });

  it('offers the next step as a button: nothing but Check Again for a program that is fine', async () => {
    const { deps, container } = setup({
      claude: { found: true, signedIn: true, version: '2.1.400', path: claude },
      codex: {
        found: true,
        signedIn: false,
        reason: 'signed-out',
        version: '0.170.0',
        path: '/opt/homebrew/bin/codex',
        help: 'Run `codex login`.',
      },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(buttons(container, 'Claude')).toEqual(['Check Again']);
    expect(buttons(container, 'Codex')).toEqual(['Sign In', 'Check Again']);
    // The button says it, so the help that told the person what to type is left out.
    expect(row(container, 'Codex').textContent).not.toContain('Run `codex login`.');
  });

  it('says an update is needed for a program that is too old, and not that it is signed out', async () => {
    const { deps, container } = setup({
      claude: {
        found: true,
        signedIn: false,
        reason: 'too-old',
        version: '2.1.201',
        path: claude,
        help: 'Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer.',
      },
      codex: {
        found: true,
        signedIn: false,
        reason: 'too-old',
        version: '0.150.2',
        path: '/opt/homebrew/bin/codex',
        help: 'Codex 0.150.2 is too old. Update it to 0.166.0 or newer.',
        account: 'signed-in',
      },
    });
    renderAgentsPane(container, deps);
    await settle();
    // Sign-in is reported only once the program has been asked, and said what it said.
    expect(statusOf(container, 'Claude')).toBe('Needs an update');
    expect(statusOf(container, 'Codex')).toBe('Needs an update · signed in');
    for (const label of ['Claude', 'Codex']) {
      expect(row(container, label).textContent).not.toMatch(/Not signed in|Signed out/);
      expect(buttons(container, label)).toEqual(['Update', 'Check Again']);
    }
    expect(row(container, 'Claude').textContent).toContain('Update it to 2.1.318 or newer.');
    expect(program(container, 'Claude Code')).toBe(`${claude} · 2.1.201`);
  });

  it('offers only an update to a program too old that says it is signed out', async () => {
    const { deps, container } = setup({
      claude: {
        found: true,
        signedIn: false,
        reason: 'too-old',
        version: '2.1.201',
        path: claude,
        account: 'signed-out',
      },
      codex: { found: true, signedIn: true },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(statusOf(container, 'Claude')).toBe('Needs an update · signed out');
    expect(buttons(container, 'Claude')).toEqual(['Update', 'Check Again']);
  });

  it('says how to install a program that is not found, with the command to copy', async () => {
    const { deps, container, copy } = setup({
      claude: {
        found: false,
        help: "Claude Code isn't installed on this Mac.",
        install: 'curl -fsSL https://claude.ai/install.sh | bash',
      },
      codex: { found: false, help: "Codex isn't installed on this Mac." },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(statusOf(container, 'Claude')).toBe('Not installed');
    expect(row(container, 'Claude').textContent).toContain("Claude Code isn't installed");
    expect(row(container, 'Claude').querySelector('code')?.textContent).toBe(
      'curl -fsSL https://claude.ai/install.sh | bash',
    );
    expect(buttons(container, 'Claude')).toEqual(['Check Again', 'Copy']);
    expect(statusOf(container, 'Codex')).toBe('Not installed');
    // Without a command to give, no Copy.
    expect(buttons(container, 'Codex')).toEqual(['Check Again']);
    expect(row(container, 'Codex').querySelector('code')).toBeNull();

    buttonOf(container, 'Claude', 'Copy').click();
    expect(copy).toHaveBeenCalledWith('curl -fsSL https://claude.ai/install.sh | bash');
    await settle();
    expect(buttons(container, 'Claude')).toContain('Copied');
  });

  it('offers no Copy where the host cannot copy', async () => {
    const { deps, container } = setup({
      claude: { found: false, help: 'x', install: 'curl x | bash' },
      codex: { found: true, signedIn: true },
    });
    delete deps.copy;
    renderAgentsPane(container, deps);
    await settle();
    expect(buttons(container, 'Claude')).toEqual(['Check Again']);
    expect(row(container, 'Claude').querySelector('code')?.textContent).toBe('curl x | bash');
  });

  it('offers no Update or Sign In where the host cannot run them, only Check Again', async () => {
    const { deps, container } = setup({
      claude: { found: true, signedIn: false, reason: 'too-old', version: '2.1.201' },
      codex: { found: true, signedIn: false, reason: 'signed-out', help: 'Run `codex login`.' },
    });
    deps.agents = deps.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      detect: (fresh) => agent.detect(fresh),
    }));
    renderAgentsPane(container, deps);
    await settle();
    expect(buttons(container, 'Claude')).toEqual(['Check Again']);
    expect(buttons(container, 'Codex')).toEqual(['Check Again']);
    // With no button to say it, the help is the way to fix it.
    expect(row(container, 'Codex').textContent).toContain('Run `codex login`.');
  });

  it('checks again from Check Again, asking fresh', async () => {
    const { deps, container, detect } = setup({
      claude: { found: true, signedIn: true },
      codex: { found: true, signedIn: true },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(detect.mock.calls.map(([, fresh]) => fresh)).toEqual([undefined, undefined]);
    detect.mockImplementationOnce(() =>
      Promise.resolve({ found: true, signedIn: true, version: '9.9.9' }),
    );
    buttonOf(container, 'Claude', 'Check Again').click();
    expect(statusOf(container, 'Claude')).toBe('Checking…');
    await settle();
    expect(detect).toHaveBeenLastCalledWith('claude', true);
    expect(program(container, 'Claude Code')).toBe('9.9.9');
    expect(statusOf(container, 'Claude')).toBe('Signed in');
  });

  describe('Update', () => {
    const tooOld: AgentState = {
      found: true,
      signedIn: false,
      reason: 'too-old',
      version: '2.1.201',
      path: claude,
    };
    const updated: AgentState = { found: true, signedIn: true, version: '2.1.400', path: claude };

    it('runs the updater, says so while it runs, then checks again', async () => {
      const { deps, container, updater, detect } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      let finish: (result: SetupResult) => void = () => {};
      updater.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      expect(updater).toHaveBeenCalledWith('claude');
      // The chip says it runs, and so does the button; the Account line keeps its state (#1889).
      expect(container.querySelector('.rl-pref-sheet')?.textContent).toContain('Updating…');
      expect(statusOf(container, 'Claude')).toBe('Needs an update');
      for (const button of row(container, 'Claude').querySelectorAll('button')) {
        // Everything waits but Cancel, which stops it.
        expect(button.disabled).toBe(button.textContent !== 'Cancel');
      }
      // The button shows that the update runs (#1889): a spinner and Updating…, and it waits.
      const running = buttonOf(container, 'Claude', 'Updating…');
      expect(running.disabled).toBe(true);
      expect(running.querySelector('.rl-pref-spinner')).not.toBeNull();
      expect(running.getAttribute('aria-label')).toBe('Updating Claude Code');
      // Asking twice at once would run the updater twice.
      running.click();
      expect(updater).toHaveBeenCalledTimes(1);

      detect.mockImplementation((id) =>
        Promise.resolve(id === 'claude' ? updated : { found: true, signedIn: true }),
      );
      finish(done);
      await settle();
      expect(detect).toHaveBeenLastCalledWith('claude', true);
      expect(statusOf(container, 'Claude')).toBe('Signed in');
      expect(program(container, 'Claude Code')).toContain('2.1.400');
      expect(buttons(container, 'Claude')).toEqual(['Check Again']);
      // It ends with the version it came to (#1889).
      expect(row(container, 'Claude').textContent).toContain('Updated to version 2.1.400.');
    });

    it('says a failure in plain words, with the updater’s own line small under it (#1889)', async () => {
      const { deps, container, updater } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({
        ok: false,
        message: 'It couldn’t reach the internet. Check the connection, then press Update again.',
        detail: 'npm error code <b>ENOTFOUND</b>',
        log: true,
      });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      const said = row(container, 'Claude').querySelector<HTMLElement>('.rl-pref-failure')!;
      expect(said.firstChild?.textContent).toBe(
        'The update didn’t finish. It couldn’t reach the internet. Check the connection, then press Update again.',
      );
      const detail = said.querySelector<HTMLElement>('.rl-pref-detail')!;
      // What the updater printed is text, never markup.
      expect(detail.textContent).toBe('npm error code <b>ENOTFOUND</b>');
      expect(detail.querySelector('b')).toBeNull();
    });

    it('offers the log of an update that failed, which opens the agent logs (#1889)', async () => {
      const { deps, container, updater, openLogs } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({ ok: false, message: 'npm error code EACCES', log: true });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain(
        'The update didn’t finish: npm error code EACCES',
      );
      const show = buttonOf(container, 'Claude', 'Show Log');
      expect(show.getAttribute('aria-label')).toBe('Show the log of the update of Claude Code');
      show.click();
      expect(openLogs).toHaveBeenCalledTimes(1);
      // A failure with no log, or one stopped, offers none.
      updater.mockResolvedValueOnce({ ok: false, message: 'EACCES' });
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(buttons(container, 'Claude')).toEqual(['Update', 'Check Again']);
    });

    it('says in a line why an update failed, and checks again all the same', async () => {
      const { deps, container, updater, detect } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({ ok: false, message: 'Error: EACCES: permission denied' });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain(
        'The update didn’t finish: Error: EACCES: permission denied',
      );
      expect(detect).toHaveBeenLastCalledWith('claude', true);
      // Still too old, so still offered.
      expect(buttons(container, 'Claude')).toEqual(['Update', 'Check Again']);
    });

    it('does not open Terminal for an update that failed at once, as it does for a login', async () => {
      const { deps, container, updater, terminal } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({ ok: false, message: 'EACCES', needsTerminal: true });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(terminal).not.toHaveBeenCalled();
      expect(row(container, 'Claude').textContent).toContain('The update didn’t finish: EACCES');
    });

    it('says in a line when the update could not even start', async () => {
      const { deps, container, updater } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockRejectedValueOnce(new Error('Redlines didn’t find brew.'));
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain('Redlines didn’t find brew.');
    });

    it('draws nothing late once the pane is tidied up', async () => {
      const { deps, container, updater } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      let finish: (result: SetupResult) => void = () => {};
      updater.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      const tidy = renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      tidy();
      finish(done);
      await settle();
      expect(buttons(container, 'Claude')).toContain('Updating…');
    });
  });

  describe('Sign In', () => {
    const signedOut: AgentState = {
      found: true,
      signedIn: false,
      reason: 'signed-out',
      version: '0.170.0',
      path: '/opt/homebrew/bin/codex',
    };

    it('runs the login, says so while it runs, then checks again', async () => {
      const { deps, container, signer, detect } = setup({
        claude: { found: true, signedIn: true },
        codex: signedOut,
      });
      let finish: (result: SetupResult) => void = () => {};
      signer.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Codex', 'Sign In').click();
      expect(signer).toHaveBeenCalledWith('codex');
      expect(statusOf(container, 'Codex')).toBe('Signing in…');
      expect(row(container, 'Codex').textContent).toContain('Finish in your browser.');

      detect.mockImplementation(() =>
        Promise.resolve({ found: true, signedIn: true, version: '0.170.0' }),
      );
      finish(done);
      await settle();
      expect(statusOf(container, 'Codex')).toBe('Signed in');
      expect(row(container, 'Codex').textContent).not.toContain('Finish in your browser.');
    });

    it('opens Terminal with the command when the login needs one, and checks again when the person comes back', async () => {
      const { deps, container, signer, terminal, detect } = setup({
        claude: { found: true, signedIn: true },
        codex: signedOut,
      });
      signer.mockResolvedValueOnce({
        ok: false,
        message: 'stdin is not a TTY',
        needsTerminal: true,
      });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Codex', 'Sign In').click();
      await settle();
      expect(terminal).toHaveBeenCalledWith('codex');
      expect(row(container, 'Codex').textContent).toContain(
        'Sign-in needs a terminal, so Redlines opened one.',
      );

      // Back from Terminal, the window is the app's again: it looks.
      const calls = detect.mock.calls.length;
      detect.mockImplementation(() => Promise.resolve({ found: true, signedIn: true }));
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(detect.mock.calls.length).toBe(calls + 1);
      expect(statusOf(container, 'Codex')).toBe('Signed in');
      // Signed in: the next focus asks nothing.
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(detect.mock.calls.length).toBe(calls + 1);
    });

    it('says in a line why a login failed that did not need a terminal', async () => {
      const { deps, container, signer, terminal } = setup({
        claude: { found: true, signedIn: true },
        codex: signedOut,
      });
      signer.mockResolvedValueOnce({ ok: false, message: 'Timed out waiting for the browser.' });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Codex', 'Sign In').click();
      await settle();
      expect(terminal).not.toHaveBeenCalled();
      expect(row(container, 'Codex').textContent).toContain(
        'Sign-in didn’t finish: Timed out waiting for the browser.',
      );
    });

    it('does not look when the window is focused and nothing waits on Terminal', async () => {
      const { deps, container, detect } = setup({
        claude: { found: true, signedIn: true },
        codex: signedOut,
      });
      renderAgentsPane(container, deps);
      await settle();
      const calls = detect.mock.calls.length;
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(detect.mock.calls.length).toBe(calls);
    });
  });

  describe('while something is under way', () => {
    const tooOld: AgentState = {
      found: true,
      signedIn: false,
      reason: 'too-old',
      version: '2.1.201',
      path: claude,
    };
    const signedOut: AgentState = {
      found: true,
      signedIn: false,
      reason: 'signed-out',
      version: '0.170.0',
      path: '/opt/homebrew/bin/codex',
    };

    it('follows an update the host already runs when the pane is drawn again, and looks when it ends', async () => {
      const { deps, container, under, updater, detect } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      let finish: (result: SetupResult) => void = () => {};
      const first = renderAgentsPane(container, deps);
      await settle();
      updater.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      buttonOf(container, 'Claude', 'Update').click();
      under['claude'] = {
        doing: 'update',
        ended: new Promise<SetupResult>((resolve) => (finish = resolve)),
      };

      // Another window changes a setting: the pane is tidied up and drawn again.
      first();
      container.replaceChildren();
      renderAgentsPane(container, deps);
      expect(statusOf(container, 'Claude')).toBe('Updating…');
      // Not offered again, and not asked about while it runs.
      expect(buttons(container, 'Claude')).toEqual(['Updating…', 'Check Again', 'Cancel']);
      for (const button of row(container, 'Claude').querySelectorAll('button')) {
        expect(button.textContent === 'Cancel' ? false : button.disabled).toBe(
          button.textContent !== 'Cancel',
        );
      }
      const asked = detect.mock.calls.filter(([id]) => id === 'claude').length;
      await settle();
      expect(detect.mock.calls.filter(([id]) => id === 'claude').length).toBe(asked);

      detect.mockImplementation((id) =>
        Promise.resolve(
          id === 'claude'
            ? { found: true as const, signedIn: true as const, version: '2.1.400' }
            : { found: true as const, signedIn: true as const },
        ),
      );
      finish(done);
      await settle();
      expect(detect).toHaveBeenLastCalledWith('claude', true);
      expect(statusOf(container, 'Claude')).toBe('Signed in');
      expect(program(container, 'Claude Code')).toContain('2.1.400');
    });

    it('offers Cancel while an update or a sign-in runs, and nothing is said of one that was stopped', async () => {
      const { deps, container, updater, stopper, detect } = setup({
        claude: tooOld,
        codex: signedOut,
      });
      let finish: (result: SetupResult) => void = () => {};
      updater.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      renderAgentsPane(container, deps);
      await settle();
      expect(buttons(container, 'Claude')).not.toContain('Cancel');
      buttonOf(container, 'Claude', 'Update').click();
      expect(buttons(container, 'Claude')).toContain('Cancel');
      // The others wait, and Cancel doesn't.
      expect(buttonOf(container, 'Claude', 'Cancel').disabled).toBe(false);
      buttonOf(container, 'Claude', 'Cancel').click();
      expect(stopper).toHaveBeenCalledWith('claude');

      finish({ ok: false, message: '', stopped: true });
      await settle();
      expect(row(container, 'Claude').textContent).not.toContain('didn’t finish');
      expect(row(container, 'Claude').textContent).not.toContain('Stopped');
      expect(buttons(container, 'Claude')).toEqual(['Update', 'Check Again']);
      expect(detect).toHaveBeenLastCalledWith('claude', true);
    });

    it('offers no Cancel where the host cannot stop', async () => {
      const { deps, container, updater } = setup({ claude: tooOld, codex: signedOut });
      deps.agents = deps.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        detect: (fresh) => agent.detect(fresh),
        update: () => agent.update!(),
      }));
      updater.mockImplementationOnce(() => new Promise<SetupResult>(() => {}));
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      expect(buttons(container, 'Claude')).not.toContain('Cancel');
    });

    it('says what an update said when it ended well and left the program as old as it was', async () => {
      const { deps, container, updater } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({ ok: true, message: 'Already up to date.' });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain(
        'The update ran, but version 2.1.201 is still too old. It said: Already up to date.',
      );
      // With nothing said, nothing is quoted.
      updater.mockResolvedValueOnce({ ok: true, message: '' });
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain(
        'The update ran, but version 2.1.201 is still too old.',
      );
      expect(row(container, 'Claude').textContent).not.toContain('It said');
    });

    it('puts away what failed before once a look finds the agent ready', async () => {
      const { deps, container, updater, detect } = setup({
        claude: tooOld,
        codex: { found: true, signedIn: true },
      });
      updater.mockResolvedValueOnce({ ok: false, message: 'EACCES' });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Claude', 'Update').click();
      await settle();
      expect(row(container, 'Claude').textContent).toContain('EACCES');
      detect.mockImplementation(() => Promise.resolve({ found: true, signedIn: true }));
      buttonOf(container, 'Claude', 'Check Again').click();
      await settle();
      expect(row(container, 'Claude').textContent).not.toContain('EACCES');
    });

    it('does not look when the window comes back while a sign-in runs, and stops looking after one look that finds it signed out', async () => {
      const { deps, container, signer, terminal, detect } = setup({
        claude: { found: true, signedIn: true },
        codex: signedOut,
      });
      signer.mockResolvedValueOnce({ ok: false, message: 'no tty', needsTerminal: true });
      renderAgentsPane(container, deps);
      await settle();
      buttonOf(container, 'Codex', 'Sign In').click();
      await settle();
      expect(terminal).toHaveBeenCalledOnce();

      // A second sign-in, whose browser hands the focus back while it runs.
      let finish: (result: SetupResult) => void = () => {};
      signer.mockImplementationOnce(
        () => new Promise<SetupResult>((resolve) => (finish = resolve)),
      );
      buttonOf(container, 'Codex', 'Sign In').click();
      const calls = detect.mock.calls.length;
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(detect.mock.calls.length).toBe(calls);
      expect(statusOf(container, 'Codex')).toBe('Signing in…');
      finish({ ok: false, message: 'cancelled' });
      await settle();

      // Back from Terminal: one look, and still signed out, so no more until Check Again.
      const before = detect.mock.calls.length;
      window.dispatchEvent(new Event('focus'));
      await settle();
      const looked = detect.mock.calls.length - before;
      window.dispatchEvent(new Event('focus'));
      await settle();
      expect(detect.mock.calls.length - before).toBe(looked);
    });
  });

  it('says it could not check what could not be checked, which is not the same as not installed', async () => {
    const { deps, container } = setup({
      claude: { found: false, help: "Claude Code couldn't be checked: boom", unchecked: true },
      codex: { found: false, help: "Codex isn't installed on this Mac." },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(statusOf(container, 'Claude')).toBe('Couldn’t check');
    expect(row(container, 'Claude').textContent).toContain("couldn't be checked: boom");
    expect(statusOf(container, 'Codex')).toBe('Not installed');
  });

  it('shows one failed check as a line and carries on with the others', async () => {
    const { deps, container } = setup({
      claude: new Error('boom'),
      codex: { found: true, signedIn: true },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(row(container, 'Claude').textContent).toContain('Couldn’t check');
    expect(row(container, 'Codex').textContent).toContain('Signed in');
    // It can be tried again.
    expect(buttons(container, 'Claude')).toEqual(['Check Again']);
  });

  it('draws nothing late once it is tidied up', async () => {
    const { deps, container } = setup({
      claude: { found: true, signedIn: true },
      codex: { found: true, signedIn: true },
    });
    const tidy = renderAgentsPane(container, deps);
    tidy();
    await settle();
    expect(container.textContent).not.toContain('Signed in');
  });

  it('sets what agents may read: Ask the first time, which is the default, or one of four levels (#1594)', () => {
    const { deps, container, update, now } = setup({});
    renderAgentsPane(container, deps);
    const select = row(container, 'Agents may read').querySelector('select')!;
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ['ask', 'Ask the first time'],
      ['document', 'Only the document'],
      ['folder', 'Its folder'],
      ['project', 'Its project (the git repository)'],
      ['everything', 'My home folder'],
    ]);
    expect(select.value).toBe('ask');
    for (const level of ['document', 'folder', 'project', 'everything', 'ask']) {
      select.value = level;
      select.dispatchEvent(new Event('change'));
      expect(update).toHaveBeenLastCalledWith({ agentAccess: level });
      expect(now().agentAccess).toBe(level);
    }
  });

  it('shows the level that is set', () => {
    for (const level of ['ask', 'document', 'folder', 'project', 'everything'] as const) {
      const { deps, container } = setup({}, { agentAccess: level });
      renderAgentsPane(container, deps);
      expect(row(container, 'Agents may read').querySelector('select')!.value).toBe(level);
    }
  });

  describe('answers that stand again when the setting is widened (#382)', () => {
    const widen = (container: HTMLElement, to: string) => {
      const select = row(container, 'Agents may read').querySelector('select')!;
      select.value = to;
      select.dispatchEvent(new Event('change'));
    };
    // One answer for each folder, for every agent that is held to one (#1594).
    const consent = {
      '*|/a': 'everything',
      '*|/b': 'folder',
      '*|/c': 'no',
    } as const;

    it('says how many right under the setting, and offers Forget them', () => {
      const { deps, container } = setup({}, { agentAccess: 'document', consent: { ...consent } });
      renderAgentsPane(container, deps);
      widen(container, 'folder');
      const text = row(container, 'Agents may read').textContent;
      expect(text).toContain('2 folders you allowed before are readable again.');
      expect(buttons(container, 'Agents may read')).toContain('Forget them');
    });

    it('says nothing when narrowed, or when nothing was answered wider', () => {
      const { deps, container } = setup({}, { agentAccess: 'folder', consent: { ...consent } });
      renderAgentsPane(container, deps);
      widen(container, 'document');
      expect(row(container, 'Agents may read').textContent).not.toContain('allowed before');
      const bare = setup({}, { agentAccess: 'document' });
      renderAgentsPane(bare.container, bare.deps);
      widen(bare.container, 'everything');
      expect(row(bare.container, 'Agents may read').textContent).not.toContain('allowed before');
    });

    it('counts every answer that stands again when widened in two steps, and none after narrowing back', () => {
      const { deps, container, now } = setup(
        {},
        { agentAccess: 'document', consent: { ...consent } },
      );
      renderAgentsPane(container, deps);
      const line = () => row(container, 'Agents may read').textContent;
      widen(container, 'folder');
      widen(container, 'everything');
      expect(line()).toContain('2 folders you allowed before are readable again.');
      buttonOf(container, 'Agents may read', 'Forget them').click();
      expect(now().consent).toEqual({ '*|/c': 'no' });
      widen(container, 'document');
      expect(line()).not.toContain('allowed before');
    });

    it('forgets those answers and no others, and the line goes', () => {
      const { deps, container, now } = setup(
        {},
        { agentAccess: 'project', consent: { ...consent } },
      );
      renderAgentsPane(container, deps);
      widen(container, 'everything');
      expect(row(container, 'Agents may read').textContent).toContain(
        '1 folder you allowed before is readable again.',
      );
      buttonOf(container, 'Agents may read', 'Forget them').click();
      expect(now().consent).toEqual({ '*|/b': 'folder', '*|/c': 'no' });
      expect(row(container, 'Agents may read').textContent).not.toContain('allowed before');
    });

    it('counts again when an answer is changed or forgotten where it is listed, and never says what is no longer so', () => {
      const { deps, container } = setup({}, { agentAccess: 'document', consent: { ...consent } });
      renderAgentsPane(container, deps);
      const line = () => row(container, 'Agents may read').textContent;
      widen(container, 'folder');
      expect(line()).toContain('2 folders you allowed before are readable again.');
      // Narrowed where it is listed, one is no longer an answer that stands again.
      const answer = container.querySelector<HTMLSelectElement>('[data-key="*|/a"] select')!;
      answer.value = 'document';
      answer.dispatchEvent(new Event('change'));
      expect(line()).toContain('1 folder you allowed before is readable again.');
      // Forgotten, there is nothing left to say, and nothing to forget.
      container.querySelector<HTMLButtonElement>('[data-key="*|/b"] button')!.click();
      expect(line()).not.toContain('allowed before');
      expect(buttons(container, 'Agents may read')).not.toContain('Forget them');
    });

    it('says nothing where an answer is changed and no setting was widened', () => {
      const { deps, container } = setup({}, { agentAccess: 'project', consent: { ...consent } });
      renderAgentsPane(container, deps);
      const answer = container.querySelector<HTMLSelectElement>('[data-key="*|/b"] select')!;
      answer.value = 'everything';
      answer.dispatchEvent(new Event('change'));
      expect(row(container, 'Agents may read').textContent).not.toContain('allowed before');
    });

    it('counts what Ask the first time gives back, where an answer is held by nothing', () => {
      const { deps, container } = setup({}, { agentAccess: 'project', consent: { ...consent } });
      renderAgentsPane(container, deps);
      widen(container, 'ask');
      expect(row(container, 'Agents may read').textContent).toContain(
        '1 folder you allowed before is readable again.',
      );
    });
  });

  it('has one switch that keeps the agents’ programs and the Redlines skill up to date, off by default (#1558)', () => {
    const { deps, container, update, now } = setup({});
    renderAgentsPane(container, deps);
    const keep = row(container, 'Updates').querySelector('input')!;
    expect(keep.type).toBe('checkbox');
    expect(keep.checked).toBe(false);
    expect(keep.getAttribute('aria-label')).toBe(
      'Keep agents’ programs and the Redlines skill up to date',
    );
    const words = row(container, 'Updates').textContent ?? '';
    expect(words).toContain('once a day');
    expect(words).toContain('while no agent is at work');
    expect(words).toContain('never replaced without asking');
    keep.checked = true;
    keep.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenCalledWith({ keepAgentsUpdated: true });
    expect(now().keepAgentsUpdated).toBe(true);
    // It shows what is set, and is cleared the same way.
    const again = setup({}, { keepAgentsUpdated: true });
    renderAgentsPane(again.container, again.deps);
    const set = row(again.container, 'Updates').querySelector('input')!;
    expect(set.checked).toBe(true);
    set.checked = false;
    set.dispatchEvent(new Event('change'));
    expect(again.now().keepAgentsUpdated).toBe(false);
  });

  it('has one switch for the web, off by default, for every agent (#529)', () => {
    const { deps, container, update, now } = setup({});
    renderAgentsPane(container, deps);
    const web = row(container, 'Web access').querySelector('input')!;
    expect(web.type).toBe('checkbox');
    expect(web.checked).toBe(false);
    expect(row(container, 'Web access').textContent).toContain('Allow Once, or Allow Always');
    web.checked = true;
    web.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenCalledWith({ webAccess: true });
    expect(now().webAccess).toBe(true);
    web.checked = false;
    web.dispatchEvent(new Event('change'));
    expect(now().webAccess).toBe(false);
  });

  describe('the note under Agents may read', () => {
    const noteOf = (container: HTMLElement) =>
      row(container, 'Agents may read').querySelector('.rl-pref-note')?.textContent ?? '';

    it('says what each choice lets an agent read (#1594)', () => {
      const says: [AgentAccess, string[]][] = [
        [
          'ask',
          [
            'asks what it may read there',
            'the document alone, or the folder',
            'holds for every agent',
          ],
        ],
        ['document', ['only the document', 'with its comments and changes', 'no other file']],
        [
          'folder',
          [
            'every file in the folder the document is in',
            'folders inside it',
            'hidden files such as .env included',
            'nothing above it',
          ],
        ],
        [
          'project',
          [
            'every file in the git repository the document is in',
            'A document that is in no repository has its folder instead',
            'hidden files such as .env included',
            'nothing above it',
          ],
        ],
        ['everything', ['anywhere in your home folder', 'Hidden files and folders and ~/Library']],
      ];
      for (const [agentAccess, phrases] of says) {
        const { deps, container } = setup({}, { agentAccess });
        renderAgentsPane(container, deps);
        for (const phrase of phrases) {
          expect(noteOf(container), `${agentAccess}: ${phrase}`).toContain(phrase);
        }
      }
    });

    it('says the risk of a document that someone else wrote wherever an agent reads files, and not where it reads none', () => {
      for (const agentAccess of ['folder', 'project', 'everything'] as const) {
        const { deps, container } = setup({}, { agentAccess });
        renderAgentsPane(container, deps);
        const note = noteOf(container);
        expect(note, agentAccess).toContain('change only the document');
        expect(note, agentAccess).toContain('someone else wrote');
        expect(note, agentAccess).toContain('private file');
        expect(note, agentAccess).toContain('travels with the document');
      }
      for (const agentAccess of ['ask', 'document'] as const) {
        const { deps, container } = setup({}, { agentAccess });
        renderAgentsPane(container, deps);
        expect(noteOf(container), agentAccess).not.toContain('someone else wrote');
      }
    });

    it('is what a screen reader says with the choice, and says again when the choice changes', async () => {
      const { deps, container } = setup({}, { agentAccess: 'folder' });
      renderAgentsPane(container, deps);
      const select = row(container, 'Agents may read').querySelector('select')!;
      const note = row(container, 'Agents may read').querySelector('.rl-pref-note')!;
      // The note is the select's description, and a live region, which a change is heard from.
      expect(note.id).not.toBe('');
      expect(select.getAttribute('aria-describedby')).toBe(note.id);
      expect(note.getAttribute('role')).toBe('status');
      select.value = 'everything';
      select.dispatchEvent(new Event('change'));
      await settle();
      expect(note.textContent).toContain('macOS may ask');
    });

    it('says plainly what the home folder choice opens, leaves out, risks and asks of macOS', () => {
      const { deps, container } = setup({}, { agentAccess: 'everything' });
      renderAgentsPane(container, deps);
      const note = noteOf(container);
      // What it opens.
      expect(note).toContain('anywhere in your home folder');
      // What it leaves out, and the exception.
      expect(note).toContain('Hidden files and folders and ~/Library are left out');
      expect(note).toContain('cloud folders');
      // The names that are left out, and that an agent is told of the first 30 folders (#382).
      expect(note).toContain('one of the characters * ? [ ] { } ! " or \\ is left out too');
      expect(note).toContain('told of the first 30 folders');
      // Writes don't change.
      expect(note).toContain('change only the document');
      // The risk, in words: text someone else wrote, a private file, a comment that travels.
      expect(note).toContain('someone else wrote');
      expect(note).toContain('private file');
      expect(note).toContain('travels with the document');
      // macOS's questions, expected.
      expect(note).toContain('macOS may ask');
      expect(note).toContain('Documents');
    });

    describe('what macOS is holding back', () => {
      const choose = (container: HTMLElement, value: string) => {
        const select = row(container, 'Agents may read').querySelector('select')!;
        select.value = value;
        select.dispatchEvent(new Event('change'));
      };
      const accessOf = (container: HTMLElement) => row(container, 'Agents may read').textContent;

      it('is looked for when the person picks the home folder, and said with a way to System Settings', async () => {
        const { deps, container, homeAccess, openSettings } = setup({});
        homeAccess.mockResolvedValueOnce([
          { name: 'Documents', folder: '/Users/ada/Documents' },
          { name: 'iCloud Drive', folder: '/Users/ada/Library/Mobile Documents' },
        ]);
        renderAgentsPane(container, deps);
        // Not at the draw: nothing in the pane makes macOS ask until the person chooses.
        expect(homeAccess).not.toHaveBeenCalled();
        choose(container, 'everything');
        expect(homeAccess).toHaveBeenCalledOnce();
        await settle();
        expect(accessOf(container)).toContain(
          'macOS isn’t letting Redlines read your Documents folder.',
        );
        expect(accessOf(container)).toContain('macOS isn’t letting Redlines read iCloud Drive.');
        const open = [...row(container, 'Agents may read').querySelectorAll('button')].find(
          (button) => button.textContent === 'Open System Settings',
        )!;
        open.click();
        expect(openSettings).toHaveBeenCalledOnce();
      });

      it('says nothing when macOS lets Redlines read every folder, or cannot be asked', async () => {
        const { deps, container, homeAccess } = setup({});
        renderAgentsPane(container, deps);
        choose(container, 'everything');
        await settle();
        expect(accessOf(container)).not.toContain('macOS isn’t letting');
        homeAccess.mockRejectedValueOnce(new Error('no app'));
        choose(container, 'folder');
        choose(container, 'everything');
        await settle();
        expect(accessOf(container)).not.toContain('macOS isn’t letting');
        const bare = setup({});
        delete bare.deps.homeAccess;
        renderAgentsPane(bare.container, bare.deps);
        choose(bare.container, 'everything');
        await settle();
        expect(bare.container.textContent).not.toContain('macOS isn’t letting');
      });

      it('is not looked for at the narrower choices, and goes with the choice, also when it comes late', async () => {
        const { deps, container, homeAccess } = setup({});
        let answer: (refused: { name: string; folder: string }[]) => void = () => {};
        homeAccess.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
        renderAgentsPane(container, deps);
        choose(container, 'document');
        choose(container, 'folder');
        expect(homeAccess).not.toHaveBeenCalled();
        choose(container, 'everything');
        // The person picks another choice before macOS has been answered.
        choose(container, 'folder');
        answer([{ name: 'Documents', folder: '/Users/ada/Documents' }]);
        await settle();
        expect(accessOf(container)).not.toContain('macOS isn’t letting');
      });

      it('says in a line when System Settings could not be opened', async () => {
        const { deps, container, homeAccess, openSettings } = setup({});
        homeAccess.mockResolvedValueOnce([{ name: 'Desktop', folder: '/Users/ada/Desktop' }]);
        openSettings.mockRejectedValueOnce(new Error('no'));
        renderAgentsPane(container, deps);
        choose(container, 'everything');
        await settle();
        [...container.querySelectorAll('button')]
          .find((button) => button.textContent === 'Open System Settings')!
          .click();
        await settle();
        expect(accessOf(container)).toContain('Couldn’t open System Settings.');
      });
    });

    it('changes with the choice, without drawing the pane again', () => {
      const { deps, container } = setup({});
      renderAgentsPane(container, deps);
      const select = row(container, 'Agents may read').querySelector('select')!;
      expect(noteOf(container)).toContain('asks what it may read there');
      select.value = 'everything';
      select.dispatchEvent(new Event('change'));
      expect(noteOf(container)).toContain('anywhere in your home folder');
      expect(row(container, 'Agents may read').querySelector('select')).toBe(select);
      select.value = 'folder';
      select.dispatchEvent(new Event('change'));
      expect(noteOf(container)).toContain('the folder the document is in');
    });
  });

  it('forgets one folder’s answer and keeps the rest', () => {
    const { deps, container, update, now } = setup(
      {},
      {
        consent: {
          '*|/Users/me/notes': 'folder',
          'gemini|/Users/me/notes': 'no',
          '*|/Users/me/a|b': 'document',
        },
      },
    );
    renderAgentsPane(container, deps);
    const remembered = row(container, 'Remembered answers');
    expect(remembered.textContent).toContain('/Users/me/notes');
    expect(remembered.textContent).toContain('/Users/me/a|b');
    const forget = [...remembered.querySelectorAll('button')].find((button) =>
      button.closest('[data-key="*|/Users/me/notes"]'),
    )!;
    forget.click();
    expect(update).toHaveBeenCalledWith({
      consent: { 'gemini|/Users/me/notes': 'no', '*|/Users/me/a|b': 'document' },
    });
    expect(now().consent['*|/Users/me/notes']).toBeUndefined();
    expect(container.querySelector('[data-key="*|/Users/me/notes"]')).toBeNull();
    expect(container.querySelector('[data-key="gemini|/Users/me/notes"]')).not.toBeNull();
  });

  it('names each remembered answer, the home folder one too, and an answer for every agent as that (#1594)', () => {
    const { deps, container } = setup(
      {},
      {
        consent: {
          '*|/Users/me/a': 'folder',
          '*|/Users/me/b': 'document',
          '*|/Users/me/c': 'everything',
          'gemini|/Users/me/d': 'no',
        },
      },
    );
    renderAgentsPane(container, deps);
    const said = (key: string) =>
      row(container, 'Remembered answers').querySelector(`[data-key="${key}"]`)?.textContent;
    expect(said('*|/Users/me/a')).toContain('All agents · May read the folder');
    expect(said('*|/Users/me/b')).toContain('All agents · This document only');
    expect(said('*|/Users/me/c')).toContain('All agents · May read the folder and the home folder');
    expect(said('gemini|/Users/me/d')).toContain('gemini · Not allowed');
  });

  it('changes what was answered for a folder, for every agent, and leaves what an agent answered for itself (#1594)', () => {
    const { deps, container, update, now } = setup(
      {},
      { consent: { '*|/Users/me/a': 'folder', 'gemini|/Users/me/a': 'folder' } },
    );
    renderAgentsPane(container, deps);
    const item = (key: string) =>
      row(container, 'Remembered answers').querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const select = item('*|/Users/me/a').querySelector('select')!;
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ['document', 'This document only'],
      ['folder', 'May read the folder'],
      ['everything', 'May read the folder and the home folder'],
    ]);
    expect(select.value).toBe('folder');
    expect(select.getAttribute('aria-label')).toBe('What agents may read in /Users/me/a');
    select.value = 'document';
    select.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenCalledWith({
      consent: { '*|/Users/me/a': 'document', 'gemini|/Users/me/a': 'folder' },
    });
    expect(now().consent['*|/Users/me/a']).toBe('document');
    expect(item('*|/Users/me/a').textContent).toContain('All agents · This document only');
    // An agent that answered for itself has nothing to change here: it has Forget.
    expect(item('gemini|/Users/me/a').querySelector('select')).toBeNull();
    expect(item('gemini|/Users/me/a').querySelector('button')).not.toBeNull();
  });

  it('says of an OpenClaw agent, which has no toolbox, that it may be sent the document, and of no other agent', async () => {
    const { deps, container } = setup(
      {},
      {
        consent: {
          'moby|/Users/me/a': 'folder',
          'moby|/Users/me/b': 'no',
          'gemini|/Users/me/a': 'folder',
        },
      },
    );
    deps.openclaw = {
      list: () =>
        Promise.resolve([
          { id: 'moby', name: 'Moby', url: 'wss://gateway.example.org', tokenFile: '/Users/me/.t' },
        ]),
      add: () => Promise.reject(new Error('Not here.')),
      remove: () => Promise.resolve([]),
    };
    renderAgentsPane(container, deps);
    await settle();
    // Gemini is another agent the person added: it is shown as the others are, not as OpenClaw's.
    expect(
      row(container, 'Remembered answers').querySelector('[data-key="gemini|/Users/me/a"]')
        ?.textContent,
    ).not.toContain('May be sent the document');
    const said = (key: string) =>
      row(container, 'Remembered answers').querySelector(`[data-key="${key}"]`)?.textContent;
    expect(said('moby|/Users/me/a')).toContain(
      'moby · May be sent the document and its comment thread',
    );
    expect(said('moby|/Users/me/a')).not.toContain('read the folder');
    expect(said('moby|/Users/me/b')).toContain('moby · Not allowed');
  });

  it('forgets what an OpenClaw agent was allowed when it is removed, and nothing of any other', async () => {
    const { deps, container } = setup(
      {},
      {
        consent: {
          'moby|/Users/me/a': 'folder',
          'moby|/Users/me/b': 'folder',
          'mobyx|/Users/me/a': 'folder',
          'claude|/Users/me/a': 'folder',
        },
      },
    );
    let list = [
      { id: 'moby', name: 'Moby', url: 'wss://gateway.example.org', tokenFile: '/Users/me/.t' },
    ];
    deps.openclaw = {
      list: () => Promise.resolve(list),
      add: () => Promise.reject(new Error('Not here.')),
      remove: (id) => {
        list = list.filter((agent) => agent.id !== id);
        return Promise.resolve(list);
      },
    };
    renderAgentsPane(container, deps);
    await settle();
    container.querySelector<HTMLButtonElement>('[data-agent="command:moby"]')?.click();
    container.querySelector<HTMLButtonElement>('button[aria-label="Remove Moby"]')?.click();
    await settle();
    expect(deps.settings().consent).toEqual({
      'mobyx|/Users/me/a': 'folder',
      'claude|/Users/me/a': 'folder',
    });
    // The pane shows what is left, and nothing of Moby's.
    const left = row(container, 'Remembered answers');
    expect(left.querySelector('[data-key="moby|/Users/me/a"]')).toBeNull();
    expect(left.querySelector('[data-key="mobyx|/Users/me/a"]')).not.toBeNull();
  });

  it('has no remembered-answers row when nothing is remembered', () => {
    const { deps, container } = setup({});
    renderAgentsPane(container, deps);
    expect(container.querySelector('[data-row="Remembered answers"]')).toBeNull();
  });

  it('opens the logs from a button, and says in a line when it cannot', async () => {
    const { deps, container, openLogs } = setup({});
    renderAgentsPane(container, deps);
    const logs = container.querySelector<HTMLElement>('[data-advanced="logs"]')!;
    const button = logs.querySelector('button')!;
    expect(button.textContent).toBe('Show Agent Logs');
    button.click();
    expect(openLogs).toHaveBeenCalledOnce();
    await settle();
    expect(container.textContent).not.toContain('Couldn’t open');
    openLogs.mockRejectedValueOnce(new Error('no'));
    button.click();
    await settle();
    expect(logs.textContent).toContain('Couldn’t open the logs.');
  });

  it('holds the rows in order', () => {
    const { deps, container } = setup({}, { consent: { 'claude|/f': 'folder' } });
    renderAgentsPane(container, deps);
    // The agents, then what agents may do, then Advanced (#1382).
    expect([...container.querySelectorAll('.rl-agent-name')].map((n) => n.textContent)).toEqual([
      'Claude',
      'Codex',
    ]);
    expect(
      [...container.querySelectorAll<HTMLElement>('.rl-pref-row')].map((r) => r.dataset['row']),
    ).toEqual(['Agents may read', 'Web access', 'Updates', 'Remembered answers']);
    expect(
      [...container.querySelectorAll<HTMLElement>('.rl-pref-section, .rl-pref-advanced-title')].map(
        (h) => h.textContent,
      ),
    ).toEqual(['Your agents', 'What agents may do', 'Advanced']);
  });

  describe('other agents', () => {
    const gemini: OtherAgent = {
      id: 'gemini',
      name: 'Gemini',
      command: '/opt/homebrew/bin/gemini --experimental-acp',
    };

    function withOthers(list: OtherAgent[]) {
      const base = setup({});
      let now = list;
      const others = {
        list: vi.fn(() => Promise.resolve(now)),
        add: vi.fn((name: string, command: string): Promise<OtherAgent[]> => {
          now = [...now, { id: name.toLowerCase(), name, command: `/bin/${command}` }];
          return Promise.resolve(now);
        }),
        remove: vi.fn((id: string): Promise<OtherAgent[]> => {
          now = now.filter((agent) => agent.id !== id);
          return Promise.resolve(now);
        }),
      };
      return { ...base, deps: { ...base.deps, others }, others };
    }

    const buttonNamed = (container: HTMLElement, name: string) => {
      const within = container.querySelector<HTMLElement>('[data-advanced="others"]') ?? container;
      const found = [...within.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent === name || button.getAttribute('aria-label') === name,
      );
      if (!found) throw new Error(`no button ${name}`);
      return found;
    };

    const field = (container: HTMLElement, label: string) => {
      const found = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      if (!found) throw new Error(`no field ${label}`);
      return found;
    };

    const type = (input: HTMLInputElement, text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    };

    it('has no row where the host keeps no list', () => {
      const { deps, container } = setup({});
      renderAgentsPane(container, deps);
      expect(container.querySelector('[data-row="Other agents"]')).toBeNull();
    });

    it('lists each with its command, after Claude and Codex, and says what adding one means', async () => {
      const { deps, container } = withOthers([gemini]);
      renderAgentsPane(container, deps);
      await settle();
      // Under Advanced, after what agents may do.
      expect(
        [...container.querySelectorAll<HTMLElement>('.rl-pref-row')].map((r) => r.dataset['row']),
      ).toEqual(['Agents may read', 'Web access', 'Updates', 'Other agents']);
      const text = row(container, 'Other agents').textContent;
      expect(text).toContain('Gemini');
      expect(text).toContain('/opt/homebrew/bin/gemini --experimental-acp');
      expect(text).toContain('act on its own');
      expect(text).toContain('outside what it asks Redlines');
      expect(text).toContain('follow settings it finds in the folders it works in');
      expect(text).toContain('Stop ends the agent and what it started');
      expect(text).toContain('detaches on its own may outlive it');
    });

    it('removes one, once the app has asked', async () => {
      const { deps, container, others } = withOthers([gemini]);
      renderAgentsPane(container, deps);
      await settle();
      buttonNamed(container, 'Remove Gemini').click();
      await settle();
      expect(others.remove).toHaveBeenCalledWith('gemini');
      expect(row(container, 'Other agents').textContent).not.toContain('/opt/homebrew/bin/gemini');
    });

    it('adds one from a name and a command, and says in a line when the person said no', async () => {
      const { deps, container, others } = withOthers([]);
      renderAgentsPane(container, deps);
      await settle();
      buttonNamed(container, 'Add Other Agent…').click();
      const add = buttonNamed(container, 'Add');
      expect(add.disabled).toBe(true);
      type(field(container, 'Name'), 'Goose');
      expect(add.disabled).toBe(true);
      type(field(container, 'Command'), 'goose acp');
      expect(add.disabled).toBe(false);

      others.add.mockImplementationOnce(() => Promise.reject(new Error('Goose wasn’t added.')));
      add.click();
      await settle();
      expect(row(container, 'Other agents').textContent).toContain('Goose wasn’t added.');
      // What was typed stays, to try again.
      expect(field(container, 'Command').value).toBe('goose acp');

      buttonNamed(container, 'Add').click();
      await settle();
      expect(others.add).toHaveBeenLastCalledWith('Goose', 'goose acp');
      const text = row(container, 'Other agents').textContent;
      expect(text).toContain('/bin/goose acp');
      expect(text).not.toContain('wasn’t added');
      expect(container.querySelector('input[aria-label="Name"]')).toBeNull();
    });

    it('cancels adding, and draws nothing late once it is tidied up', async () => {
      const { deps, container, others } = withOthers([gemini]);
      const tidy = renderAgentsPane(container, deps);
      buttonNamed(container, 'Add Other Agent…').click();
      buttonNamed(container, 'Cancel').click();
      expect(container.querySelector('input[aria-label="Name"]')).toBeNull();
      tidy();
      await settle();
      expect(others.list).toHaveBeenCalled();
      expect(row(container, 'Other agents').textContent).not.toContain('Gemini');
    });
  });
});

describe('the Redlines skill', () => {
  const claudeState: AgentState = {
    found: true,
    signedIn: true,
    version: '2.1.400',
    path: '/Users/me/.local/bin/claude',
  };
  const folder = '~/.claude/skills/redlines';
  const skillState = (state: SkillState['state'], message: string | null = null): SkillState => ({
    folder,
    state,
    message,
  });
  const onPath: SkillInstalled = { folder, commandLine: { found: 'onPath' } };

  /** A host that looks at the skill and installs it. */
  function host(initial: SkillState, installed: SkillInstalled = onPath, alsoReadBy?: string) {
    const status = vi.fn<() => Promise<SkillState>>(() => Promise.resolve(initial));
    const install = vi.fn<() => Promise<SkillInstalled>>(() => Promise.resolve(installed));
    const skill: PaneSkill = { status, install, ...(alsoReadBy ? { alsoReadBy } : {}) };
    return { status, install, skill };
  }

  const words = (container: HTMLElement, label = 'Claude') => row(container, label).textContent;
  const buttons = (container: HTMLElement, label = 'Claude') =>
    [...row(container, label).querySelectorAll('button')].map((button) => button.textContent);
  const press = (container: HTMLElement, text: string, label = 'Claude') => {
    const found = [...row(container, label).querySelectorAll('button')].find(
      (button) => button.textContent === text,
    );
    if (!found) throw new Error(`no button ${text} in ${label}`);
    found.click();
  };

  it('says nothing of a skill where the host has none', async () => {
    const { deps, container } = setup({ claude: claudeState, codex: claudeState });
    renderAgentsPane(container, deps);
    await settle();
    expect(words(container)).not.toMatch(/skill/i);
    expect(buttons(container)).toEqual(['Check Again']);
  });

  it('offers to install it for an agent that is found, and for no other', async () => {
    const claude = host(skillState('missing'));
    const codex = host(skillState('missing'));
    const { deps, container } = setup(
      { claude: claudeState, codex: { found: false, help: 'Install Codex.' } },
      {},
      { claude: claude.skill, codex: codex.skill },
    );
    renderAgentsPane(container, deps);
    await settle();
    expect(words(container)).toContain('Redlines skill: not installed.');
    expect(buttons(container)).toEqual(['Check Again', 'Install Skill']);
    expect(
      row(container, 'Claude').querySelector(
        'button[aria-label="Install the Redlines skill for Claude"]',
      ),
    ).not.toBeNull();
    expect(words(container, 'Codex')).not.toMatch(/skill/i);
    expect(codex.status).not.toHaveBeenCalled();
    // Looking changes nothing.
    expect(claude.install).not.toHaveBeenCalled();
  });

  it('installs it, says where it went, and shows it as installed', async () => {
    const claude = host(skillState('missing'));
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    expect(claude.install).toHaveBeenCalledTimes(1);
    // While it writes: said so, and the button waits.
    expect(words(container)).toContain('Installing the Redlines skill…');
    const waiting = row(container, 'Claude').querySelector(
      'button[aria-label^="Install the Redlines"]',
    );
    // Not disabled, which would take the focus from it; a second press does nothing.
    expect((waiting as HTMLButtonElement).disabled).toBe(false);
    expect(waiting?.getAttribute('aria-disabled')).toBe('true');
    (waiting as HTMLButtonElement).click();
    expect(claude.install).toHaveBeenCalledTimes(1);
    await settle();
    expect(words(container)).toContain('Redlines skill installed in ~/.claude/skills/redlines.');
    expect(words(container)).not.toContain('Installing');
    // Nothing more to say: where it went is said once.
    expect(words(container)?.match(/~\/\.claude\/skills\/redlines/g)).toHaveLength(1);
    expect(buttons(container)).toEqual(['Check Again']);
    // Nothing else is asked of the host: the app knows what it wrote.
    expect(claude.status).toHaveBeenCalledTimes(1);
  });

  it('updates an older copy, and says it did', async () => {
    const claude = host(skillState('older'));
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    expect(words(container)).toContain(
      'Redlines skill installed in ~/.claude/skills/redlines, and this app has a newer one. Update replaces SKILL.md, keeping the old file as SKILL.md.bak (or the next free SKILL.md.bak.1, .2 …), so no earlier backup is lost.',
    );
    expect(buttons(container)).toEqual(['Check Again', 'Update Skill']);
    press(container, 'Update Skill');
    await settle();
    expect(claude.install).toHaveBeenCalledTimes(1);
    expect(words(container)).toContain('Redlines skill updated in ~/.claude/skills/redlines.');
    expect(buttons(container)).toEqual(['Check Again']);
  });

  it('leaves a copy that is current, newer or somebody else’s, and says why', async () => {
    const cases: [SkillState, string][] = [
      [skillState('current'), 'Redlines skill installed in ~/.claude/skills/redlines.'],
      [
        skillState(
          'newer',
          'The skill in ~/.claude/skills/redlines is newer than this app’s, so it stays as it is.',
        ),
        'is newer than this app’s, so it stays as it is.',
      ],
      [
        skillState(
          'other',
          '~/.claude/skills/redlines is a link, and Redlines leaves links as they are.',
        ),
        'is a link, and Redlines leaves links as they are.',
      ],
    ];
    for (const [state, said] of cases) {
      const claude = host(state);
      const { deps, container } = setup(
        { claude: claudeState, codex: claudeState },
        {},
        {
          claude: claude.skill,
        },
      );
      renderAgentsPane(container, deps);
      await settle();
      expect(words(container), state.state).toContain(said);
      expect(buttons(container), state.state).toEqual(['Check Again']);
      expect(claude.install).not.toHaveBeenCalled();
      container.remove();
    }
  });

  it('says why installing failed, and offers it again', async () => {
    const claude = host(skillState('missing'));
    claude.install.mockImplementationOnce(() =>
      Promise.reject(
        new Error('Couldn’t write ~/.claude/skills/redlines/SKILL.md: Permission denied.'),
      ),
    );
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain('Permission denied.');
    expect(words(container)).toContain('Redlines skill: not installed.');
    expect(buttons(container)).toEqual(['Check Again', 'Install Skill']);
    // Again, and it works: the failure is gone.
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).not.toContain('Permission denied.');
    expect(words(container)).toContain('Redlines skill installed in ~/.claude/skills/redlines.');
  });

  it('says when it could not even start', async () => {
    const claude = host(skillState('missing'));
    claude.install.mockImplementationOnce(() => {
      throw new Error('Not in the app.');
    });
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain('Not in the app.');
    expect(buttons(container)).toEqual(['Check Again', 'Install Skill']);
  });

  it('says the redlines command is missing, and opens General for it', async () => {
    const claude = host(skillState('missing'), { folder, commandLine: { found: 'missing' } });
    const { deps, container, showGeneral } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain(
      'The skill runs the redlines command, which isn’t installed yet. Install it in General › Command line.',
    );
    expect(buttons(container)).toEqual(['Check Again', 'Open General']);
    press(container, 'Open General');
    expect(showGeneral).toHaveBeenCalledTimes(1);
  });

  it('says the redlines command is off the PATH, and names where it is', async () => {
    const claude = host(skillState('missing'), {
      folder,
      commandLine: { found: 'offPath', linked: '~/.local/bin/redlines' },
    });
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain(
      'which is linked at ~/.local/bin/redlines, but that folder isn’t on your PATH.',
    );
    expect(buttons(container)).toContain('Open General');
  });

  it('offers no way to General where the host has none', async () => {
    const claude = host(skillState('missing'), { folder, commandLine: { found: 'missing' } });
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    const without: AgentsPaneDeps = { ...deps };
    delete without.showGeneral;
    renderAgentsPane(container, without);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain('Install it in General › Command line.');
    expect(buttons(container)).toEqual(['Check Again']);
  });

  it('names another agent that reads the same folder', async () => {
    const codex = host(
      { folder: '~/.agents/skills/redlines', state: 'missing', message: null },
      { folder: '~/.agents/skills/redlines', commandLine: { found: 'onPath' } },
      'OpenClaw',
    );
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        codex: codex.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill', 'Codex');
    await settle();
    expect(words(container, 'Codex')).toContain(
      'Redlines skill installed in ~/.agents/skills/redlines.',
    );
    expect(words(container, 'Codex')).toContain('OpenClaw reads that folder too.');
  });

  it('says that a plugin with the same skill is listed twice, beside an installed skill only', async () => {
    const note = 'Keep one: the plugin lists the skill again.';
    const claude = host(skillState('current'));
    claude.skill.alsoAPlugin = note;
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      { claude: claude.skill },
    );
    renderAgentsPane(container, deps);
    await settle();
    expect(words(container)).toContain(note);
    // Not installed: nothing is listed twice yet.
    const none = host(skillState('missing'));
    none.skill.alsoAPlugin = note;
    const second = setup({ claude: claudeState, codex: claudeState }, {}, { claude: none.skill });
    renderAgentsPane(second.container, second.deps);
    await settle();
    expect(words(second.container)).not.toContain(note);
  });

  it('installs once, however often the button is pressed while it writes', async () => {
    const claude = host(skillState('missing'));
    let finish: (done: SkillInstalled) => void = () => {};
    claude.install.mockImplementationOnce(
      () =>
        new Promise<SkillInstalled>((resolve) => {
          finish = resolve;
        }),
    );
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    const install = [...row(container, 'Claude').querySelectorAll('button')].find(
      (button) => button.textContent === 'Install Skill',
    )!;
    install.click();
    install.click();
    expect(claude.install).toHaveBeenCalledTimes(1);
    finish(onPath);
    await settle();
    expect(words(container)).toContain('Redlines skill installed in ~/.claude/skills/redlines.');
  });

  it('keeps the focus in the row when the button that was pressed goes', async () => {
    const claude = host(skillState('missing'));
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    const install = [...row(container, 'Claude').querySelectorAll('button')].find(
      (button) => button.textContent === 'Install Skill',
    )!;
    install.focus();
    install.click();
    // While it writes, the focus stays on the button.
    expect(document.activeElement).toBe(install);
    await settle();
    expect(row(container, 'Claude').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Check Again');
  });

  it('forgets what installing said when the agent is gone, with its button to General', async () => {
    const claude = host(skillState('missing'), { folder, commandLine: { found: 'missing' } });
    const { deps, container, detect } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(buttons(container)).toContain('Open General');
    detect.mockImplementation((id) =>
      Promise.resolve(
        id === 'claude' ? { found: false, help: 'Install Claude Code.' } : claudeState,
      ),
    );
    press(container, 'Check Again');
    await settle();
    expect(words(container)).not.toMatch(/skill|redlines command/i);
    expect(buttons(container)).not.toContain('Open General');
  });

  it('is not drawn over by a look that was asked before the install and answers after it', async () => {
    const claude = host(skillState('missing'));
    let slow: (state: SkillState) => void = () => {};
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    // The next look is a slow one, asked while the Install button still shows.
    claude.status.mockImplementationOnce(
      () =>
        new Promise<SkillState>((resolve) => {
          slow = resolve;
        }),
    );
    press(container, 'Check Again');
    await settle();
    press(container, 'Install Skill');
    await settle();
    expect(words(container)).toContain('Redlines skill installed in ~/.claude/skills/redlines.');
    // It answers now, and says what was true before the install: not what draws.
    slow(skillState('missing'));
    await settle();
    expect(words(container)).toContain('Redlines skill installed in ~/.claude/skills/redlines.');
    expect(words(container)).not.toContain('not installed');
    expect(buttons(container)).toEqual(['Check Again']);
  });

  it('says so when the skill folder could not be looked at, and offers nothing', async () => {
    const claude = host(skillState('missing'));
    claude.status.mockImplementation(() => Promise.reject(new Error('no home')));
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    expect(words(container)).toContain('Couldn’t look at the Redlines skill.');
    expect(buttons(container)).toEqual(['Check Again']);
  });

  it('looks again with Check Again, and forgets it when the agent goes', async () => {
    const claude = host(skillState('missing'));
    const { deps, container, detect } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    renderAgentsPane(container, deps);
    await settle();
    press(container, 'Check Again');
    await settle();
    expect(claude.status).toHaveBeenCalledTimes(2);
    // The agent is gone from the machine: nothing of its skill is shown.
    detect.mockImplementation((id) =>
      Promise.resolve(
        id === 'claude' ? { found: false, help: 'Install Claude Code.' } : claudeState,
      ),
    );
    press(container, 'Check Again');
    await settle();
    expect(words(container)).not.toMatch(/skill/i);
  });

  it('draws nothing late once it is tidied up', async () => {
    const claude = host(skillState('missing'));
    const { deps, container } = setup(
      { claude: claudeState, codex: claudeState },
      {},
      {
        claude: claude.skill,
      },
    );
    const tidy = renderAgentsPane(container, deps);
    tidy();
    await settle();
    expect(words(container)).not.toMatch(/skill/i);
  });

  describe('the handle', () => {
    const field = (container: HTMLElement, id: string) => {
      // The field is in the agent's sheet, which opens from its row.
      row(container, id === 'claude' ? 'Claude' : 'Codex');
      const root = container.querySelector<HTMLElement>(`[data-handle-of="${id}"]`)!;
      return {
        input: root.querySelector('input')!,
        text: () => root.textContent ?? '',
      };
    };
    const type = async (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    const ready: AgentState = { found: true, signedIn: true };

    it('starts as claude and codex, shown as Claude and Codex', async () => {
      const { container, deps } = setup({ claude: ready, codex: ready });
      renderAgentsPane(container, deps);
      await settle();
      expect(field(container, 'claude').input.value).toBe('claude');
      expect(field(container, 'claude').text()).toContain('Shown as Claude');
      expect(field(container, 'codex').input.value).toBe('codex');
    });

    it('keeps a new handle, and shows what it is shown as', async () => {
      const { container, deps, now } = setup({ claude: ready, codex: ready });
      renderAgentsPane(container, deps);
      await settle();
      await type(field(container, 'claude').input, 'ada');
      expect(now().agentHandles).toEqual({ claude: 'ada' });
      expect(field(container, 'claude').text()).toContain('Shown as Ada');
    });

    it('refuses a handle another agent has, says so, and puts the old one back', async () => {
      const { container, deps, now } = setup({ claude: ready, codex: ready });
      renderAgentsPane(container, deps);
      await settle();
      await type(field(container, 'claude').input, 'codex');
      expect(now().agentHandles).toEqual({});
      expect(field(container, 'claude').input.value).toBe('claude');
      expect(field(container, 'claude').text()).toContain('Another agent is @codex.');
    });

    it('keeps nothing for a handle put back to the default', async () => {
      const { container, deps, now } = setup(
        { claude: ready, codex: ready },
        { agentHandles: { claude: 'ada' } },
      );
      renderAgentsPane(container, deps);
      await settle();
      await type(field(container, 'claude').input, 'claude');
      expect(now().agentHandles).toEqual({});
    });

    it('refuses what is not a handle', async () => {
      const { container, deps, now } = setup({ claude: ready, codex: ready });
      renderAgentsPane(container, deps);
      await settle();
      await type(field(container, 'codex').input, 'Bo Peep');
      expect(now().agentHandles).toEqual({});
      expect(field(container, 'codex').input.value).toBe('codex');
      expect(field(container, 'codex').text()).toMatch(/lowercase letters, digits and hyphens/);
    });
  });
});

describe('the Model field (#530)', () => {
  const ok: AgentState = { found: true, signedIn: true, version: '1', path: '/bin/x' };
  const models = [
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
  ];
  const field = (container: HTMLElement) => {
    row(container, 'Claude');
    return container.querySelector<HTMLSelectElement>('.rl-pref-agent-model select');
  };

  it('has none for an agent that lists no models', async () => {
    const { container, deps } = setup({ claude: ok, codex: ok });
    renderAgentsPane(container, deps);
    await settle();
    expect(field(container)).toBeNull();
  });

  it('lists Default and the models, shows the one kept, and keeps a new choice', async () => {
    const { container, deps, now } = setup(
      { claude: ok, codex: ok },
      { agentModels: { claude: 'sonnet' } },
    );
    deps.agents = deps.agents.map((agent) =>
      agent.id === 'claude' ? { ...agent, models } : agent,
    );
    renderAgentsPane(container, deps);
    await settle();
    const select = field(container)!;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Default',
      'Opus',
      'Sonnet',
    ]);
    expect(select.value).toBe('sonnet');
    select.value = 'opus';
    select.dispatchEvent(new Event('change'));
    expect(now().agentModels).toEqual({ claude: 'opus' });
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(now().agentModels).toEqual({});
  });
});

describe('Update, only when there is a newer version (#527)', () => {
  const claude = '/Users/me/.local/bin/claude';
  const installed: AgentState = { found: true, signedIn: true, version: '2.1.400', path: claude };
  const buttonsOf = (container: HTMLElement) =>
    [...row(container, 'Claude').querySelectorAll('button')].map((b) => b.textContent);

  const withLatest = (latest: (fresh?: boolean) => Promise<string>) => {
    const made = setup({ claude: installed, codex: installed });
    made.deps.agents = made.deps.agents.map((agent) => ({ ...agent, latest }));
    return made;
  };

  it('offers Update, and says which version is out, when a newer one is', async () => {
    const { container, deps } = withLatest(() => Promise.resolve('2.2.0'));
    renderAgentsPane(container, deps);
    await settle();
    expect(buttonsOf(container)).toContain('Update');
    expect(row(container, 'Claude').textContent).toContain('Version 2.2.0 is available.');
  });

  it('keeps why an update of a working program failed, and its log, through the look after (#1889)', async () => {
    const { container, deps, updater, openLogs } = withLatest(() => Promise.resolve('2.2.0'));
    updater.mockResolvedValueOnce({ ok: false, message: 'npm error code EACCES', log: true });
    renderAgentsPane(container, deps);
    await settle();
    [...row(container, 'Claude').querySelectorAll('button')]
      .find((b) => b.textContent === 'Update')!
      .click();
    await settle();
    // The program still works, so the look after finds it ready: what failed is still so.
    expect(row(container, 'Claude').textContent).toContain(
      'The update didn’t finish: npm error code EACCES',
    );
    expect(buttonsOf(container)).toEqual(['Update', 'Check Again', 'Show Log']);
    [...row(container, 'Claude').querySelectorAll('button')]
      .find((b) => b.textContent === 'Show Log')!
      .click();
    expect(openLogs).toHaveBeenCalledTimes(1);
  });

  it('says an update that ended well but left the program behind did not bring the newest (#1889)', async () => {
    const { container, deps, updater } = withLatest(() => Promise.resolve('2.2.0'));
    updater.mockResolvedValueOnce({ ok: true, message: 'Already up to date' });
    renderAgentsPane(container, deps);
    await settle();
    [...row(container, 'Claude').querySelectorAll('button')]
      .find((b) => b.textContent === 'Update')!
      .click();
    await settle();
    const text = row(container, 'Claude').textContent;
    expect(text).toContain(
      'The update ran, but version 2.1.400 is still installed. It said: Already up to date',
    );
    expect(text).not.toContain('Updated to');
  });

  it('offers none when the program is the newest, or ahead', async () => {
    for (const latest of ['2.1.400', '2.1.3']) {
      const { container, deps } = withLatest(() => Promise.resolve(latest));
      renderAgentsPane(container, deps);
      await settle();
      expect(buttonsOf(container)).not.toContain('Update');
    }
  });

  it('offers none, and says nothing, when the newest can not be found', async () => {
    const { container, deps } = withLatest(() => Promise.reject(new Error('offline')));
    renderAgentsPane(container, deps);
    await settle();
    expect(buttonsOf(container)).not.toContain('Update');
    expect(row(container, 'Claude').textContent).not.toContain('offline');
  });

  it('asks afresh on Check Again, and Update goes once the program is current', async () => {
    const asked: (boolean | undefined)[] = [];
    const { container, deps, detect } = withLatest((fresh) => {
      asked.push(fresh);
      return Promise.resolve('2.2.0');
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(buttonsOf(container)).toContain('Update');
    detect.mockImplementation((id) =>
      Promise.resolve(id === 'claude' ? { ...installed, version: '2.2.0' } : installed),
    );
    const again = [...row(container, 'Claude').querySelectorAll('button')].find(
      (b) => b.textContent === 'Check Again',
    ) as HTMLButtonElement;
    again.click();
    await settle();
    expect(asked.at(-1)).toBe(true);
    expect(buttonsOf(container)).not.toContain('Update');
  });
});

describe('the default agent, in each sheet, and the OpenClaw agents (#1382, #1595)', () => {
  /** A connection of the guided setup, as the host lists it. */
  const moby = (over: Partial<OpenClawConnection> = {}): OpenClawConnection => ({
    handle: 'moby-ada',
    name: 'Moby',
    computer: 'studio-mini',
    url: 'wss://studio-mini.yak-bebop.ts.net',
    level: 'suggest',
    folders: [],
    created: 1,
    node_token: true,
    operator_token: true,
    device_key: true,
    ...over,
  });

  function withConnections(list: OpenClawConnection[]) {
    const base = setup({
      claude: { found: true, signedIn: true },
      codex: { found: true, signedIn: true },
    });
    let now = list;
    const guided: GuidedDeps = {
      connections: {
        list: () => Promise.resolve(now),
        change: () => Promise.resolve(now),
        remove: () => Promise.resolve([]),
      },
      node: {
        connect: () => Promise.resolve(),
        status: () => Promise.resolve(null),
        stop: () => Promise.resolve(),
      },
      chooseFolder: () => Promise.resolve(null),
      openSetup: () => {},
      poll: { node: 1000 },
    };
    base.deps.openclaw = {
      list: () => Promise.resolve([]),
      add: () => Promise.reject(new Error('Not here.')),
      remove: () => Promise.resolve([]),
      guided,
    };
    return { ...base, change: (next: OpenClawConnection[]) => (now = next) };
  }

  const names = (container: HTMLElement) =>
    [...container.querySelectorAll('.rl-agent-name')].map((name) => name.textContent);
  /** The box of an agent's sheet that makes it the one Ask goes to when none is named. */
  const askBox = (container: HTMLElement, label: string) =>
    row(container, label).querySelector<HTMLInputElement>('input[type="checkbox"]')!;

  it('lists an agent connected through the guided setup as a row, which Ask and the chat can go to', async () => {
    const { deps, container } = withConnections([moby()]);
    renderAgentsPane(container, deps);
    await settle();
    await settle();
    expect(names(container)).toEqual(['Claude', 'Codex', 'Moby']);
    const listed = container.querySelector<HTMLElement>('[data-agent="connection:moby-ada"]')!;
    expect(listed.textContent).toContain('@moby');
    expect(listed.textContent).toContain('OpenClaw on another computer');
    expect(listed.textContent).toContain('Model: Default');
    expect(askBox(container, 'Moby').disabled).toBe(false);
  });

  it('keeps its id when its box is checked, and shows it as the default when it is', async () => {
    const { deps, container, update } = withConnections([moby()]);
    renderAgentsPane(container, deps);
    await settle();
    await settle();
    const box = askBox(container, 'Moby');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenCalledWith({ defaultAgent: 'moby-ada' });

    const again = withConnections([moby()]);
    again.deps.settings = () => ({ ...again.now(), defaultAgent: 'moby-ada' });
    const second = document.createElement('div');
    document.body.append(second);
    renderAgentsPane(second, again.deps);
    await settle();
    await settle();
    expect(second.querySelector('[data-agent="connection:moby-ada"]')?.textContent).toContain(
      'Default agent',
    );
    expect(second.querySelector('[data-agent="claude"]')?.textContent).not.toContain(
      'Default agent',
    );
    expect(askBox(second, 'Moby').checked).toBe(true);
  });

  it('lists one that cannot chat, with its box off: it is never the default', async () => {
    const { deps, container } = withConnections([
      moby({ handle: 'node-only-ada', name: 'Nodey', operator_token: false }),
      moby({ handle: 'no-key-ada', name: 'Keyless', device_key: false }),
    ]);
    deps.settings = () => ({
      agentAccess: 'ask',
      consent: {},
      agentHandles: {},
      defaultAgent: 'node-only-ada',
    });
    renderAgentsPane(container, deps);
    await settle();
    await settle();
    expect(names(container)).toEqual(['Claude', 'Codex', 'Nodey', 'Keyless']);
    for (const label of ['Nodey', 'Keyless']) {
      expect(askBox(container, label).disabled).toBe(true);
      expect(askBox(container, label).checked).toBe(false);
    }
    // The choice of one that cannot answer is passed over: the first ready agent is the default.
    expect(container.querySelector('[data-agent="claude"]')?.textContent).toContain(
      'Default agent',
    );
  });

  it('follows a connection made while the pane is open, and leaves the list alone when nothing changed', async () => {
    const { deps, container, change } = withConnections([]);
    // The pane looks at the connections again every few seconds.
    const connections = deps.openclaw!.guided!;
    connections.poll = { node: 10 };
    renderAgentsPane(container, deps);
    await settle();
    expect(names(container)).toEqual(['Claude', 'Codex']);
    change([moby()]);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(names(container)).toEqual(['Claude', 'Codex', 'Moby']);
    // The same list again changes nothing: the row is the same element.
    const listed = container.querySelector('[data-agent="connection:moby-ada"]');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(container.querySelector('[data-agent="connection:moby-ada"]')).toBe(listed);
  }, 10_000);

  describe('the agents that Redlines runs', () => {
    it('makes the first one that is ready the default, until one is chosen', async () => {
      const { deps, container } = setup({
        claude: { found: false, help: 'x' },
        codex: { found: true, signedIn: true },
      });
      renderAgentsPane(container, deps);
      await settle();
      expect(askBox(container, 'Codex').checked).toBe(true);
      expect(askBox(container, 'Claude').checked).toBe(false);
      expect(container.querySelector('[data-agent="codex"]')?.textContent).toContain(
        'Default agent',
      );
    });

    it('moves the default to the agent whose box is checked, and takes the box of the one before', async () => {
      const { deps, container, update, now } = setup({
        claude: { found: true, signedIn: true },
        codex: { found: true, signedIn: true },
      });
      renderAgentsPane(container, deps);
      await settle();
      expect(askBox(container, 'Claude').checked).toBe(true);
      const codex = askBox(container, 'Codex');
      codex.checked = true;
      codex.dispatchEvent(new Event('change'));
      expect(update).toHaveBeenLastCalledWith({ defaultAgent: 'codex' });
      expect(now().defaultAgent).toBe('codex');
      expect(askBox(container, 'Claude').checked).toBe(false);
      expect(container.querySelector('[data-agent="codex"]')?.textContent).toContain(
        'Default agent',
      );
      expect(container.querySelector('[data-agent="claude"]')?.textContent).not.toContain(
        'Default agent',
      );
    });

    it('hands the default to the next agent that is ready when its box is cleared, and the only one keeps it', async () => {
      const { deps, container, now } = setup(
        { claude: { found: true, signedIn: true }, codex: { found: true, signedIn: true } },
        { defaultAgent: 'claude' },
      );
      renderAgentsPane(container, deps);
      await settle();
      const claude = askBox(container, 'Claude');
      claude.checked = false;
      claude.dispatchEvent(new Event('change'));
      expect(now().defaultAgent).toBe('codex');
      expect(askBox(container, 'Codex').checked).toBe(true);

      const alone = setup({
        claude: { found: true, signedIn: true },
        codex: { found: false, help: 'x' },
      });
      const second = document.createElement('div');
      document.body.append(second);
      renderAgentsPane(second, alone.deps);
      await settle();
      const only = askBox(second, 'Claude');
      only.checked = false;
      only.dispatchEvent(new Event('change'));
      expect(only.checked).toBe(true);
      expect(alone.now().defaultAgent).toBe('claude');
    });
  });
});

describe('Your agents, their sheets, and Advanced (#1382)', () => {
  const ready: AgentState = {
    found: true,
    signedIn: true,
    version: '2.1.400',
    path: '/Users/me/.local/bin/claude',
  };
  const signedOut: AgentState = {
    found: true,
    signedIn: false,
    reason: 'signed-out',
    version: '0.40.0',
    path: '/opt/homebrew/bin/codex',
  };
  const open = (container: HTMLElement, label: string) => {
    [...container.querySelectorAll<HTMLButtonElement>('.rl-agent-row')]
      .find((item) => item.querySelector('.rl-agent-name')?.textContent === label)!
      .click();
    return container.querySelector<HTMLElement>('.rl-pref-sheet')!;
  };
  const chips = (container: HTMLElement) =>
    [...container.querySelectorAll('.rl-agent-row')].map(
      (item) => item.querySelector('.rl-agent-chip')?.textContent,
    );
  const press = (node: Element, key: string) =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  it('lists each agent under Your agents: its handle, its state in a chip, and its model', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    deps.agents = deps.agents.map((agent) =>
      agent.id === 'claude'
        ? {
            ...agent,
            models: [
              { id: 'opus', name: 'Opus' },
              { id: 'sonnet', name: 'Sonnet' },
            ],
          }
        : agent,
    );
    deps.settings = () => ({
      agentAccess: 'ask',
      consent: {},
      agentHandles: {},
      agentModels: { claude: 'sonnet' },
    });
    renderAgentsPane(container, deps);
    // Before the first look answers, each says so.
    expect(chips(container)).toEqual(['Checking…', 'Checking…']);
    await settle();
    const rows = [...container.querySelectorAll('.rl-agent-row')];
    expect(rows.map((item) => item.querySelector('.rl-agent-name')?.textContent)).toEqual([
      'Claude',
      'Codex',
    ]);
    // Each says its program's version, the default agent too (#1887).
    expect(rows[0]?.querySelector('.rl-agent-sub')?.textContent).toBe('@claude · Version 2.1.400');
    expect(rows[1]?.querySelector('.rl-agent-sub')?.textContent).toBe('@codex · Version 0.40.0');
    expect(chips(container)).toEqual(['Ready', 'Not signed in']);
    // On the right, the model, by name or as its program chooses it, and under it Default agent.
    const right = (row: Element | undefined) =>
      [row?.querySelector('.rl-agent-model-name'), row?.querySelector('.rl-agent-tag')].map(
        (cell) => (cell instanceof HTMLElement && !cell.hidden ? cell.textContent : null),
      );
    expect(right(rows[0])).toEqual(['Sonnet', 'Default agent']);
    expect(right(rows[1])).toEqual(['Default', null]);
    expect(rows[1]?.querySelector('.rl-agent-model-line')?.textContent).toBe('Model: Default');
    expect(rows[0]?.getAttribute('aria-label')).toBe(
      'Claude, @claude · Version 2.1.400, Ready, Model: Sonnet, Default agent',
    );
    expect(container.querySelector('.rl-pref-section')?.textContent).toBe('Your agents');
  });

  it('says in the chip what is the matter: an update, a program that is not there, or a look that failed', async () => {
    const { deps, container } = setup({
      claude: { found: true, signedIn: false, reason: 'too-old', version: '2.1.201' },
      codex: { found: false, help: 'x', install: 'brew install --cask codex' },
    });
    renderAgentsPane(container, deps);
    await settle();
    expect(chips(container)).toEqual(['Needs an update', 'Not installed']);
    const failed = setup({ claude: new Error('boom'), codex: ready });
    const second = document.createElement('div');
    document.body.append(second);
    renderAgentsPane(second, failed.deps);
    await settle();
    expect(chips(second)).toEqual(['Couldn’t check', 'Ready']);
  });

  it('opens a sheet from a row: the agent, what it runs on and its version, and its state', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    const sheet = open(container, 'Claude');
    expect(sheet.getAttribute('role')).toBe('dialog');
    const head = sheet.querySelector('.rl-pref-sheet-head')!;
    expect(head.querySelector('.rl-pref-sheet-title')?.textContent).toBe('Claude');
    expect(head.textContent).toContain('Runs on this Mac · Version 2.1.400');
    expect(head.querySelector('.rl-agent-chip')?.textContent).toBe('Ready');
    // Its rows: the account and the buttons of the next step, the handle, the model's place, Ask.
    const labels = [...sheet.querySelectorAll('.rl-pref-row')].map((r) =>
      r.getAttribute('data-row'),
    );
    expect(labels).toEqual(['Account', 'Handle', 'Ask']);
    expect(sheet.querySelector('.rl-pref-foot, .rl-pref-sheet-foot')?.textContent).toContain(
      'Paths, install command and skill files are under Advanced.',
    );
    // What was not found is said, with what installs it.
    const missing = setup({ claude: { found: false, help: 'x' }, codex: ready });
    const second = document.createElement('div');
    document.body.append(second);
    renderAgentsPane(second, missing.deps);
    await settle();
    expect(open(second, 'Claude').textContent).toContain('Not found on this Mac');
  });

  it('closes with Done or Esc, and gives the focus back to its row', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    const row = container.querySelector<HTMLButtonElement>('[data-agent="claude"]')!;
    open(container, 'Claude');
    container.querySelector<HTMLButtonElement>('.rl-pref-sheet-done')!.click();
    expect(container.querySelector('.rl-pref-sheet')).toBeNull();
    expect(document.activeElement).toBe(row);
    open(container, 'Claude');
    press(container.querySelector('.rl-pref-sheet')!, 'Escape');
    expect(container.querySelector('.rl-pref-sheet')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('makes the pane under the sheet unreachable while it is up', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    const main = container.querySelector('.rl-agents-main')!;
    expect(main.hasAttribute('inert')).toBe(false);
    open(container, 'Claude');
    expect(main.hasAttribute('inert')).toBe(true);
    container.querySelector<HTMLButtonElement>('.rl-pref-sheet-done')!.click();
    expect(main.hasAttribute('inert')).toBe(false);
  });

  it('keeps the sheet open as what is drawn changes, and its header follows the agent', async () => {
    const { deps, container, detect } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    const sheet = open(container, 'Claude');
    detect.mockImplementationOnce(() =>
      Promise.resolve({ found: true, signedIn: false, reason: 'signed-out', version: '2.1.400' }),
    );
    [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Check Again')!.click();
    // Looking: the chip says so, and the sheet is still there.
    expect(container.querySelector('.rl-pref-sheet .rl-agent-chip')?.textContent).toBe('Checking…');
    await settle();
    expect(container.querySelector('.rl-pref-sheet')).toBe(sheet);
    expect(sheet.querySelector('.rl-agent-chip')?.textContent).toBe('Not signed in');
    expect(chips(container)[0]).toBe('Not signed in');
  });

  it('leaves no sheet behind once the pane is tidied up', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    const tidy = renderAgentsPane(container, deps);
    await settle();
    open(container, 'Codex');
    tidy();
    expect(container.querySelector('.rl-pref-sheet')).toBeNull();
  });

  it('keeps one sheet at a time', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    open(container, 'Claude');
    // The pane under the sheet can't be clicked by a person; a row asked all the same replaces it.
    container.querySelector<HTMLButtonElement>('[data-agent="codex"]')!.click();
    expect(container.querySelectorAll('.rl-pref-sheet')).toHaveLength(1);
    expect(container.querySelector('.rl-pref-sheet-title')?.textContent).toBe('Codex');
  });

  describe('Add Agent…', () => {
    it('opens a menu of the kinds of agent, today OpenClaw alone, whose entry opens its setup (#2348)', async () => {
      const made = setup({ claude: ready, codex: signedOut });
      const openSetup = vi.fn();
      made.deps.openclaw = guidedOpenClaw(openSetup);
      renderAgentsPane(made.container, made.deps);
      await settle();
      const add = [...made.container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === 'Add Agent…',
      )!;
      // The agents Redlines runs are listed already: the menu holds the one kind there is to add,
      // and another kind will be one more entry.
      expect(made.container.textContent).toContain(
        'An OpenClaw agent, on this Mac or another computer.',
      );
      expect(add.getAttribute('aria-haspopup')).toBe('menu');
      add.click();
      expect(openSetup).not.toHaveBeenCalled();
      const items = [...made.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      expect(items.map((item) => item.textContent)).toEqual(['OpenClaw…']);
      items[0]!.click();
      expect(openSetup).toHaveBeenCalledTimes(1);
    });

    it('is not there where the app has no OpenClaw setup: there is nothing to add', async () => {
      const { deps, container } = setup({ claude: ready, codex: signedOut });
      renderAgentsPane(container, deps);
      await settle();
      expect(
        [...container.querySelectorAll('button')].some((b) => b.textContent === 'Add Agent…'),
      ).toBe(false);
    });
  });

  describe('an OpenClaw agent added by command', () => {
    const aria = {
      id: 'aria',
      name: 'Aria',
      url: 'wss://gateway.example.org',
      tokenFile: '/Users/me/gateway-token',
      agent: 'research',
    };
    const withAria = (consent: AgentsPaneSettings['consent'] = {}) => {
      const made = setup({ claude: ready, codex: signedOut }, { consent });
      let list = [aria];
      made.deps.openclaw = {
        list: () => Promise.resolve(list),
        add: () => Promise.reject(new Error('Not here.')),
        remove: (id) => {
          list = list.filter((agent) => agent.id !== id);
          return Promise.resolve(list);
        },
      };
      return made;
    };

    it('is a row after the others, and opens a sheet with its Gateway, its token file and what it is sent', async () => {
      const { deps, container } = withAria();
      renderAgentsPane(container, deps);
      await settle();
      const listed = container.querySelector('[data-agent="command:aria"]')!;
      expect(listed.textContent).toContain('Aria');
      expect(listed.textContent).toContain('@aria · OpenClaw on another computer');
      expect(listed.textContent).toContain('Model: Default');
      const sheet = open(container, 'Aria');
      const text = sheet.textContent ?? '';
      expect(text).toContain('OpenClaw on another computer · gateway.example.org');
      expect(text).toContain('wss://gateway.example.org');
      expect(text).toContain('/Users/me/gateway-token');
      expect(text).toContain('research');
      expect(text).toContain('The document and its comment thread');
      expect(text).toContain('It has no toolbox here; it reads on its own computer.');
      expect(text).toContain('Not for this agent');
      expect(text).toContain('Remove');
    });

    it('says the skill is for this Mac where its Gateway is here', async () => {
      const { deps, container } = withAria();
      deps.openclaw!.list = () =>
        Promise.resolve([{ ...aria, url: 'ws://127.0.0.1:18789', agent: undefined as never }]);
      renderAgentsPane(container, deps);
      await settle();
      const text = open(container, 'Aria').textContent ?? '';
      expect(text).toContain('OpenClaw on this Mac');
      expect(text).toContain('For this Mac');
      expect(text).toContain('installed and updated under Advanced');
    });

    it('is removed from its sheet, which closes, and the row goes', async () => {
      const { deps, container } = withAria();
      renderAgentsPane(container, deps);
      await settle();
      open(container, 'Aria');
      container.querySelector<HTMLButtonElement>('button[aria-label="Remove Aria"]')!.click();
      await settle();
      expect(container.querySelector('.rl-pref-sheet')).toBeNull();
      expect(container.querySelector('[data-agent="command:aria"]')).toBeNull();
    });

    it('is Ask’s default when its box is checked, which Redlines’ own agents then lose', async () => {
      const { deps, container, now } = withAria();
      renderAgentsPane(container, deps);
      await settle();
      const sheet = open(container, 'Aria');
      const box = sheet.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      expect(now().defaultAgent).toBe('aria');
      expect(container.querySelector('[data-agent="command:aria"]')?.textContent).toContain(
        'Default agent',
      );
      expect(container.querySelector('[data-agent="claude"]')?.textContent).not.toContain(
        'Default agent',
      );
    });

    it('says how many folders it was answered for, and forgets those answers alone', async () => {
      const { deps, container, now } = withAria({
        'aria|/Users/me/a': 'folder',
        'aria|/Users/me/b': 'folder',
        '*|/Users/me/a': 'folder',
      });
      renderAgentsPane(container, deps);
      await settle();
      const sheet = open(container, 'Aria');
      const remembered = sheet.querySelector('[data-row="Remembered"]')!;
      expect(remembered.textContent).toContain('May be sent in 2 folders');
      [...remembered.querySelectorAll('button')].find((b) => b.textContent === 'Forget')!.click();
      expect(now().consent).toEqual({ '*|/Users/me/a': 'folder' });
    });
  });

  describe('Advanced', () => {
    const advanced = (container: HTMLElement) =>
      container.querySelector<HTMLDetailsElement>('details.rl-pref-advanced')!;
    const block = (container: HTMLElement, name: string) =>
      container.querySelector<HTMLElement>(`[data-advanced="${name}"]`);

    it('is folded, and says what is in it, and what it is for once it is open', async () => {
      const { deps, container } = setup({ claude: ready, codex: signedOut });
      renderAgentsPane(container, deps);
      await settle();
      const details = advanced(container);
      expect(details.open).toBe(false);
      expect(details.querySelector('summary')?.textContent).toContain('Advanced');
      expect(details.querySelector('summary')?.textContent).toContain(
        'Logs, program paths, install commands, skill files.',
      );
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      expect(details.querySelector('summary')?.textContent).toContain(
        'For setting up and fixing; most people never open this.',
      );
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
      expect(details.querySelector('summary')?.textContent).toContain('Logs, program paths');
    });

    it('lists where each program is, with Check Again, and what it says of one that is not found', async () => {
      const { deps, container, detect } = setup({
        claude: ready,
        codex: { found: false, help: 'x', install: 'brew install --cask codex' },
      });
      renderAgentsPane(container, deps);
      await settle();
      const programs = block(container, 'programs')!;
      expect(programs.textContent).toContain('/Users/me/.local/bin/claude · 2.1.400');
      expect(programs.textContent).toContain('Not found on this Mac');
      detect.mockClear();
      [...programs.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label') === 'Check Claude Code again')!
        .click();
      await settle();
      expect(detect).toHaveBeenCalledWith('claude', true);
    });

    it('names the programs as they are installed: Claude Code, where the agent is Claude (#1870)', async () => {
      const { deps, container } = setup({
        claude: {
          found: false,
          help: 'x',
          install: 'curl -fsSL https://claude.ai/install.sh | bash',
        },
        codex: signedOut,
      });
      renderAgentsPane(container, deps);
      await settle();
      const labels = (name: string) =>
        [...block(container, name)!.querySelectorAll('.rl-pref-arow')].map(
          (row) => row.firstElementChild?.textContent,
        );
      expect(labels('programs')).toEqual(['Claude Code', 'Codex']);
      expect(labels('install')).toEqual(['Claude Code']);
      const buttons = [...container.querySelectorAll('button')].map((b) =>
        b.getAttribute('aria-label'),
      );
      expect(buttons).toContain('Check Claude Code again');
      expect(buttons).toContain('Copy the command that installs Claude Code');
      // The list and the sheet are the agent's: Claude.
      expect(container.querySelector('[data-agent="claude"] .rl-agent-name')?.textContent).toBe(
        'Claude',
      );
      open(container, 'Claude');
      const sheet = container.querySelector<HTMLElement>('.rl-pref-sheet')!;
      expect(sheet.querySelector('.rl-pref-sheet-title')?.textContent).toBe('Claude');
      expect(
        [...sheet.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
      ).toContain('Copy the command that installs Claude Code');
    });

    it('lists what installs a program that is not found, with Copy, and nothing for one that is', async () => {
      const { deps, container, copy } = setup({
        claude: ready,
        codex: { found: false, help: 'x', install: 'brew install --cask codex' },
      });
      renderAgentsPane(container, deps);
      await settle();
      const installs = block(container, 'install')!;
      expect(installs.textContent).toContain('Install commands, for a program not found');
      expect(installs.textContent).toContain('Codex');
      expect(installs.textContent).toContain('brew install --cask codex');
      expect(installs.textContent).not.toContain('Claude');
      installs.querySelector<HTMLButtonElement>('button')!.click();
      expect(copy).toHaveBeenCalledWith('brew install --cask codex');
      await settle();
      expect(installs.querySelector('button')?.textContent).toBe('Copied');
      // Nothing to install, no block.
      const fine = setup({ claude: ready, codex: ready });
      const second = document.createElement('div');
      document.body.append(second);
      renderAgentsPane(second, fine.deps);
      await settle();
      expect(block(second, 'install')).toBeNull();
    });

    it('lists where the skill is for each agent that has one, and how backups are kept', async () => {
      const skill: PaneSkill = {
        status: () =>
          Promise.resolve({ folder: '~/.claude/skills/redlines', state: 'current', message: null }),
        install: () => Promise.reject(new Error('no')),
      };
      const { deps, container } = setup({ claude: ready, codex: signedOut }, {}, { claude: skill });
      renderAgentsPane(container, deps);
      await settle();
      const skills = block(container, 'skills')!;
      expect(skills.textContent).toContain('~/.claude/skills/redlines/SKILL.md');
      expect(skills.textContent).not.toContain('Codex');
      expect(skills.textContent).toContain('Update keeps the old file as SKILL.md.bak');
    });

    it('lists the OpenClaw agents with their token file and Gateway, and has the form that adds one', async () => {
      const made = setup({ claude: ready, codex: signedOut });
      made.deps.openclaw = {
        list: () =>
          Promise.resolve([
            {
              id: 'aria',
              name: 'Aria',
              url: 'wss://gateway.example.org',
              tokenFile: '/Users/me/t',
            },
          ]),
        add: () => Promise.reject(new Error('Not here.')),
        remove: () => Promise.resolve([]),
      };
      renderAgentsPane(made.container, made.deps);
      await settle();
      const claws = block(made.container, 'openclaw')!;
      expect(claws.textContent).toContain('Aria');
      expect(claws.textContent).toContain('Token file: /Users/me/t');
      expect(claws.textContent).toContain('Gateway: wss://gateway.example.org');
      const form = block(made.container, 'openclaw-form')!;
      expect(form.textContent).toContain('Add an OpenClaw agent by command');
      expect([...form.querySelectorAll('button')].map((b) => b.textContent)).toContain(
        'Add OpenClaw Agent…',
      );
    });

    it('draws what depends on an agent’s state again when the state changes, and only then', async () => {
      const { deps, container, detect } = setup({ claude: ready, codex: signedOut });
      renderAgentsPane(container, deps);
      await settle();
      const programs = block(container, 'programs')!;
      const before = programs.parentElement!.firstElementChild;
      // The same state again changes nothing in what is drawn.
      const again = () =>
        [...row(container, 'Claude').querySelectorAll('button')]
          .find((b) => b.textContent === 'Check Again')!
          .click();
      detect.mockImplementation((id) => Promise.resolve(id === 'claude' ? ready : signedOut));
      again();
      await settle();
      expect(block(container, 'programs')).toBe(programs);
      // A new version changes the line.
      detect.mockImplementation((id) =>
        Promise.resolve(id === 'claude' ? { ...ready, version: '9.9.9' } : signedOut),
      );
      again();
      await settle();
      expect(block(container, 'programs')?.textContent).toContain('9.9.9');
      expect(before).not.toBeNull();
    });
  });

  describe('what the palette asks of the pane in opening it', () => {
    it('does what Add Agent… does: opens its menu of the kinds of agent (#2348)', async () => {
      const { deps, container } = setup({ claude: ready, codex: signedOut });
      const openSetup = vi.fn();
      deps.openclaw = guidedOpenClaw(openSetup);
      deps.takeAction = () => 'add';
      renderAgentsPane(container, deps);
      await settle();
      expect(openSetup).not.toHaveBeenCalled();
      const menu = container.querySelector<HTMLElement>('[role="menu"]');
      expect(menu?.hidden).toBe(false);
      expect(menu?.textContent).toBe('OpenClaw…');
    });

    it('looks at every agent again, asking fresh', async () => {
      const { deps, container, detect } = setup({ claude: ready, codex: signedOut });
      deps.takeAction = () => 'check';
      renderAgentsPane(container, deps);
      await settle();
      expect(detect).toHaveBeenCalledWith('claude', true);
      expect(detect).toHaveBeenCalledWith('codex', true);
      expect(container.querySelector('[role="menu"]')).toBeNull();
    });

    it('opens the sheet of the agent a failure’s button names (#1878)', async () => {
      const { deps, container } = setup({ claude: ready, codex: signedOut });
      deps.takeAction = () => ({ agent: 'codex' });
      renderAgentsPane(container, deps);
      await settle();
      expect(container.querySelector('.rl-pref-sheet .rl-pref-sheet-title')?.textContent).toBe(
        'Codex',
      );
    });

    it('starts the agent’s own sign-in for a failure’s Sign In…, once it is found signed out (#1878)', async () => {
      const { deps, container, signer } = setup({ claude: ready, codex: signedOut });
      signer.mockImplementationOnce(() => new Promise<SetupResult>(() => {}));
      deps.takeAction = () => ({ agent: 'codex', signIn: true });
      renderAgentsPane(container, deps);
      await settle();
      expect(container.querySelector('.rl-pref-sheet .rl-pref-sheet-title')?.textContent).toBe(
        'Codex',
      );
      expect(signer).toHaveBeenCalledTimes(1);
      expect(signer).toHaveBeenCalledWith('codex');
      // The sheet follows it, as its own Sign In does.
      expect(container.querySelector('.rl-pref-sheet')?.textContent).toContain('Signing in…');
    });

    it('starts no sign-in for an agent that is signed in, or with the sheet alone', async () => {
      const first = setup({ claude: ready, codex: signedOut });
      first.deps.takeAction = () => ({ agent: 'claude', signIn: true });
      renderAgentsPane(first.container, first.deps);
      await settle();
      expect(first.signer).not.toHaveBeenCalled();
      const second = setup({ claude: ready, codex: signedOut });
      second.deps.takeAction = () => ({ agent: 'codex' });
      renderAgentsPane(second.container, second.deps);
      await settle();
      expect(second.signer).not.toHaveBeenCalled();
    });

    it('opens no sheet for an agent that isn’t listed', async () => {
      const { deps, container } = setup({ claude: ready, codex: signedOut });
      deps.takeAction = () => ({ agent: 'gone' });
      renderAgentsPane(container, deps);
      await settle();
      expect(container.querySelector('.rl-pref-sheet')).toBeNull();
    });

    it('does nothing more when it asks for nothing', async () => {
      const { deps, container, detect } = setup({ claude: ready, codex: signedOut });
      deps.takeAction = () => null;
      renderAgentsPane(container, deps);
      await settle();
      expect(detect.mock.calls.every(([, fresh]) => fresh === undefined)).toBe(true);
      expect(container.querySelector('[role="menu"]')).toBeNull();
    });
  });

  it('puts what agents may do between the list and Advanced', async () => {
    const { deps, container } = setup({ claude: ready, codex: signedOut });
    renderAgentsPane(container, deps);
    await settle();
    const order = [...container.querySelectorAll('.rl-pref-section, .rl-pref-advanced-title')].map(
      (heading) => heading.textContent,
    );
    expect(order).toEqual(['Your agents', 'What agents may do', 'Advanced']);
    const mayDo = container.querySelector('[aria-labelledby]:has(.rl-pref-row)');
    expect(mayDo?.querySelector('[data-row="Agents may read"]')).not.toBeNull();
    expect(mayDo?.querySelector('[data-row="Web access"]')).not.toBeNull();
  });
});

/** An OpenClaw host with the guided setup and nothing connected, whose setup is `openSetup`. */
function guidedOpenClaw(openSetup: () => void): NonNullable<AgentsPaneDeps['openclaw']> {
  return {
    list: () => Promise.resolve([]),
    add: () => Promise.reject(new Error('Not here.')),
    remove: () => Promise.resolve([]),
    guided: {
      connections: {
        list: () => Promise.resolve([]),
        change: () => Promise.resolve([]),
        remove: () => Promise.resolve([]),
      },
      node: {
        connect: () => Promise.resolve(),
        status: () => Promise.resolve(null),
        stop: () => Promise.resolve(),
      },
      chooseFolder: () => Promise.resolve(null),
      openSetup,
      poll: { node: 1000 },
    },
  };
}
