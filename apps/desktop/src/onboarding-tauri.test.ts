import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn<(command: string) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string) => invoke(command) }));

const { tauriInstalls, quickLookAlreadyOn } = await import('./onboarding-tauri.ts');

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
