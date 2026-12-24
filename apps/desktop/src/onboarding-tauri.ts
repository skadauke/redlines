// What the onboarding's three installs ask of the app (#1206): each is a command the app already
// has, the one Preferences uses, called with nothing of the page's. Its own file so that only the
// document window imports these commands (src/command-permissions.node.test.ts).

import { invoke } from '@tauri-apps/api/core';
import type { InstallResult, OnboardingAgent, WelcomeDeps } from './onboarding.ts';
import { QUICK_LOOK_IN_SETTINGS, quickLookOn, type QuickLookState } from './quick-look-state.ts';

/** The agents the app writes the Redlines skill for (agents/skills.rs), by id. */
const SKILL_AGENTS = ['claude', 'codex'];

type CommandLine =
  | { outcome: 'linked'; linked: string; onPath: boolean }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; why: string };

/**
 * What the skill's install says: for whom it was written, and for whom not and why, with where to
 * try again.
 */
export function skillsSaid(written: readonly string[], refused: readonly string[]): InstallResult {
  if (!refused.length) return { ok: true, line: `Installed for ${written.join(' and ')}.` };
  const not = `Not installed for ${refused.join('; ')}`;
  return {
    ok: false,
    line: `${written.length ? `Installed for ${written.join(' and ')}. ` : ''}${not.replace(/\.$/, '')}. Preferences › Agents can try it again.`,
  };
}

export const tauriInstalls: WelcomeDeps['install'] = {
  async skills(agents: readonly OnboardingAgent[]): Promise<InstallResult> {
    const ids = agents.map((agent) => agent.id).filter((id) => SKILL_AGENTS.includes(id));
    if (ids.length === 0) return { ok: false, line: 'No agent was found to install it for.' };
    // Each agent's copy on its own: one that fails leaves the other written, and the line says
    // which is which.
    const written: string[] = [];
    const refused: string[] = [];
    for (const agent of agents.filter((agent) => ids.includes(agent.id))) {
      try {
        await invoke('skill_install', { agent: agent.id });
        written.push(agent.name);
      } catch (error) {
        refused.push(`${agent.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return skillsSaid(written, refused);
  },
  async quickLook(): Promise<InstallResult> {
    // The app turns both extensions on itself, as their switches do (#1872); only where that
    // didn't take does the person go to System Settings, told which two switches.
    let state: QuickLookState;
    try {
      state = await invoke<QuickLookState>('turn_on_quick_look');
    } catch (refusal) {
      // A copy that isn't the installed one turns nothing on, and says why and where to go.
      return { ok: false, line: refusal instanceof Error ? refusal.message : String(refusal) };
    }
    if (quickLookOn(state)) {
      return { ok: true, line: 'On: press Space on a document in Finder.' };
    }
    await invoke('open_quick_look_settings');
    return { ok: true, line: QUICK_LOOK_IN_SETTINGS };
  },
  async commandLine(): Promise<InstallResult> {
    const done = await invoke<CommandLine>('install_command_line');
    if (done.outcome === 'linked') {
      return {
        ok: true,
        line: done.onPath
          ? 'Installed: type redlines in Terminal.'
          : `Installed at ${done.linked}, which isn’t on your PATH yet.`,
      };
    }
    return {
      ok: false,
      line:
        done.outcome === 'cancelled'
          ? 'Not installed: it needed your password. Preferences › General can try again.'
          : `Not installed: ${done.why} Preferences › General can try another place.`,
    };
  },
};

/** Whether there is a Quick Look preview to turn on: only the app can say. */
export const quickLookAvailable = (): Promise<boolean> =>
  invoke<boolean>('quick_look_available').catch(() => false);

/** Whether the preview and Finder's thumbnails are both on already (#1872). */
export const quickLookAlreadyOn = (): Promise<boolean> =>
  invoke<QuickLookState>('quick_look_state').then(quickLookOn, () => false);
