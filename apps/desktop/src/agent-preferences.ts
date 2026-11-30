// What only the Preferences window asks of the app's Rust side about agents (src-tauri/src/agents/):
// to change the list of the Agent Client Protocol agents the person added, to detect Claude and
// Codex, to update one or sign it in, and to install the Redlines skill for one (the skill's
// folder is the agent's own). Adding or removing an agent puts a question to the person
// in an alert of the system's, which no page can answer, and fails with a line to show when they
// say no. An update or a sign-in is the agent's own command, which the app makes for an agent this
// names and nothing more (agents/setup.rs). Only this window's capability grants those commands
// (command-permissions.node.test.ts).

import {
  openClawAgents,
  openClawCommand,
  type OpenClawAgent,
  type OpenClawInput,
  type SkillInstalled,
  type SkillState,
} from '@redlines/agents';
import type { OpenClawChange, OpenClawConnection } from '@redlines/agents';
import type { HostProcesses } from '@redlines/plugin-api';
import { invoke } from '@tauri-apps/api/core';
import { acpAgents, findProgram, homeAccess, runProgram, type AcpAgent } from './agent-programs.ts';
import { setupResult, type SetupOutcome } from './agent-setup-result.ts';

export const acpAgentEdits = {
  add: (name: string, command: string) => invoke<AcpAgent[]>('acp_agent_add', { name, command }),
  remove: (id: string) => invoke<AcpAgent[]>('acp_agent_remove', { id }),
};

export { homeAccess };

/**
 * The agents of an OpenClaw Gateway, which are Agent Client Protocol agents whose command is
 * `openclaw acp --url … --token-file …`: added, listed and removed through the same commands, with
 * the same question to the person, which says where the document and the thread go and that the
 * token file is never read (agents/acp.rs).
 */
export const openClawEdits = {
  list: () => acpAgents.list().then(openClawAgents),
  add: (input: OpenClawInput): Promise<OpenClawAgent[]> =>
    invoke<AcpAgent[]>('acp_agent_add', {
      name: input.name,
      command: openClawCommand(input),
    }).then(openClawAgents),
  remove: (id: string) => acpAgentEdits.remove(id).then(openClawAgents),
};

/** Opens System Settings at Privacy & Security › Files and Folders (agents/mod.rs). */
export const openFilesAndFoldersSettings = () => invoke<void>('open_files_and_folders_settings');

export { setupResult, type SetupOutcome };

/** Updating and signing in Claude and Codex, each with its own command, by the agent's id. */
export const agentSetup = {
  update: (agent: string) =>
    invoke<SetupOutcome>('agent_update', { agent }).then((outcome) => setupResult(outcome, false)),
  signIn: (agent: string) =>
    invoke<SetupOutcome>('agent_sign_in', { agent }).then((outcome) => setupResult(outcome, true)),
  /** Opens Terminal with the login's command, for a login that needs one. */
  signInInTerminal: (agent: string) => invoke<void>('agent_terminal_sign_in', { agent }),
  /** The newest version of the agent's program, for Update (#527); `fresh` skips what was kept. */
  latest: (agent: string, fresh = false) =>
    invoke<string>('agent_latest_version', { agent, fresh }),
  /** Stops the update or the sign-in under way, which then ends as stopped. */
  stop: (agent: string) => invoke<void>('agent_setup_stop', { agent }),
};

/**
 * The Redlines skill, in the folder each agent reads skills from (agents/skills.rs), by the agent's
 * id: Claude Code, Codex, or OpenClaw. The text is the app's own, written to a folder the app
 * knows for the agent named, and nothing else; looking changes nothing.
 */
export const agentSkills = {
  status: (agent: string) => invoke<SkillState>('skill_status', { agent }),
  install: (agent: string) => invoke<SkillInstalled>('skill_install', { agent }),
};

/**
 * A change to an OpenClaw connection (a level, a folder): giving one more is a question of the
 * system's, which this window can neither draw nor answer, and fails with a line to show when the
 * person says no. Only Preferences changes a connection.
 */
export const openClawChanges = {
  change: (handle: string, change: OpenClawChange) =>
    invoke<OpenClawConnection[]>('openclaw_connection_change', { handle, change }),
};

/**
 * The programs as the agents' providers detect them: found and asked what they are. Preferences
 * starts no run, so the rest refuses.
 */
export function createDetectionProcesses(): HostProcesses {
  const refuse = () => Promise.reject(new Error('Preferences starts no agent.'));
  return { which: findProgram, exec: runProgram, start: refuse };
}
