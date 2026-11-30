// What the update notices ask of the app's host (#1558): the newest version of an agent's program,
// its own updater, and the Redlines skill's folder and installer. They are the commands Preferences ›
// Agents calls (`agent-preferences.ts`), named here by themselves so that a document window is
// granted these four and none of the setup's others (a sign-in, the OpenClaw connections).

import { invoke } from '@tauri-apps/api/core';
import type { SetupResult } from '@redlines/agents';
import { setupResult, type SetupOutcome } from './agent-setup-result.ts';
import type { UpdateHost } from './agent-updates.ts';

export const hostUpdates = {
  latest: (agent: string, fresh: boolean) =>
    invoke<string>('agent_latest_version', { agent, fresh }),
  update: (agent: string): Promise<SetupResult> =>
    invoke<SetupOutcome>('agent_update', { agent }).then((outcome) => setupResult(outcome, false)),
  skillStatus: (agent: string) =>
    invoke<Awaited<ReturnType<UpdateHost['skill']['status']>>>('skill_status', { agent }),
  skillInstall: (agent: string) => invoke<unknown>('skill_install', { agent }),
};
