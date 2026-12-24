// Finding an agent's program and running it to its end (src-tauri/src/agents/): all the first run's
// window asks of agents (#2350), in a file of its own so that its capability grants these two and
// not the rest of agent-programs.ts (command-permissions.node.test.ts).

import { invoke } from '@tauri-apps/api/core';

/** The program `program` names on this machine, or nothing. */
export const findProgram = (program: string) => invoke<string | null>('agent_which', { program });

/** Runs `program` with `args` to its end, for what it prints. */
export const runProgram = (program: string, args: string[]) =>
  invoke<{ code: number | null; stdout: string }>('agent_exec', { program, args });
