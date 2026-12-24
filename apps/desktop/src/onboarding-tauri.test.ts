import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn<(command: string, args?: unknown) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: unknown) =>
    args === undefined ? invoke(command) : invoke(command, args),
}));

const { tauriInstalls, quickLookAlreadyOn, skillsSaid } = await import('./onboarding-tauri.ts');

afterEach(() => invoke.mockReset());

describe('the onboarding’s Quick Look install (#1872)', () => {
  it('turns both extensions on itself, and opens nothing when that took', async () => {
    invoke.mockResolvedValue({ preview: 'on', thumbnails: 'on' });
    const result = await tauriInstalls.quickLook();
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['turn_on_quick_look']);
    expect(result).toEqual({ ok: true, line: 'On: press Space on a document in Finder.' });
  });

  it('opens System Settings and names the two switches where it didn’t take', async () => {
    for (const answer of [
      () => Promise.resolve({ preview: 'on', thumbnails: 'unset' }),
      () => Promise.resolve({ preview: 'unknown', thumbnails: 'unknown' }),
    ]) {
      invoke.mockReset();
      invoke.mockImplementationOnce(answer).mockResolvedValue(undefined);
      const result = await tauriInstalls.quickLook();
      expect(invoke.mock.calls.map(([command]) => command)).toEqual([
        'turn_on_quick_look',
        'open_quick_look_settings',
      ]);
      expect(result.line).toBe(
        'System Settings is open at the Quick Look extensions: turn on Redlines Quick Look and Redlines Thumbnails there.',
      );
    }
  });

  it('says the app’s refusal in the step, and opens nothing, in a copy that isn’t installed', async () => {
    const refusal =
      'Only the Redlines in Applications turns these on, and this copy runs from somewhere else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines Thumbnails in System Settings.';
    invoke.mockRejectedValueOnce(refusal);
    const result = await tauriInstalls.quickLook();
    expect(result).toEqual({ ok: false, line: refusal });
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(['turn_on_quick_look']);
  });

  it('tells whether both are on already, and says no where it can’t tell', async () => {
    invoke.mockResolvedValueOnce({ preview: 'on', thumbnails: 'on' });
    expect(await quickLookAlreadyOn()).toBe(true);
    invoke.mockResolvedValueOnce({ preview: 'on', thumbnails: 'off' });
    expect(await quickLookAlreadyOn()).toBe(false);
    invoke.mockRejectedValueOnce('no');
    expect(await quickLookAlreadyOn()).toBe(false);
    expect(invoke).toHaveBeenLastCalledWith('quick_look_state');
  });
});

describe('the onboarding’s skill install (#2351)', () => {
  const agents = [
    { id: 'claude', name: 'Claude' },
    { id: 'codex', name: 'Codex' },
  ];

  it('writes each agent’s copy, and says for whom', async () => {
    invoke.mockResolvedValue(undefined);
    expect(await tauriInstalls.skills(agents)).toEqual({
      ok: true,
      line: 'Installed for Claude and Codex.',
    });
    expect(invoke.mock.calls).toEqual([
      ['skill_install', { agent: 'claude' }],
      ['skill_install', { agent: 'codex' }],
    ]);
  });

  it('says which copy was written and which not, and where to try again', async () => {
    invoke.mockImplementation((_command, args) =>
      (args as { agent: string }).agent === 'codex'
        ? Promise.reject(new Error('A newer copy is there.'))
        : Promise.resolve(undefined),
    );
    expect(await tauriInstalls.skills(agents)).toEqual({
      ok: false,
      line: 'Installed for Claude. Not installed for Codex: A newer copy is there. Preferences › Agents can try it again.',
    });
    expect(skillsSaid([], ['Claude: no room'])).toEqual({
      ok: false,
      line: 'Not installed for Claude: no room. Preferences › Agents can try it again.',
    });
  });
});
