// Agents run only on macOS and Linux for now: their programs, process groups and the relay to the
// document are Unix's, and the app leaves their commands out on Windows (docs/platforms.md). There,
// every place that would run or look for one says so instead, and calls none of them.

import type { HostAgents } from '@redlines/plugin-api';
import { currentSystem, type System } from './system.ts';

export const AGENTS_UNAVAILABLE = 'Agents aren’t available on Windows yet.';

/** Why no agent can run on `system`, or null where agents run. */
export function agentsUnavailable(system: System = currentSystem()): string | null {
  return system === 'windows' ? AGENTS_UNAVAILABLE : null;
}

/** The agents of a system that has none: it finds none, and a run says why. */
export function noAgents(reason: string): HostAgents & { forget(): void } {
  return {
    unavailable: reason,
    list: () => Promise.resolve([]),
    forget: () => {},
    run: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error(reason)) }),
    }),
  };
}
