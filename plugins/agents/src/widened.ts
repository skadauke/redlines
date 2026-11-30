// What a wider setting brings back (issue #382): an answer such as "folder and home folder" that was
// held to a narrower level is kept, and stands again when Preferences are widened. The pane says so,
// with how many, and lets the person forget them (nobody is asked again folder by folder).

import type { AgentAccess, AgentScope } from '@redlines/plugin-api';

type Consent = Record<string, AgentScope | 'no'>;

/**
 * How much each level of Agents may read gives, in order: the document, its folder, its project, the
 * home folder. Ask the first time holds nothing: an answer stands as it was given.
 */
const LEVEL: Record<AgentAccess, number> = {
  document: 0,
  folder: 1,
  project: 2,
  everything: 3,
  ask: 3,
};

/** The level that gives less. */
export function narrowerAccess(one: AgentAccess, other: AgentAccess): AgentAccess {
  return LEVEL[one] <= LEVEL[other] ? one : other;
}

/** How much an answer allows. The folder an answer allows is the project, which the question showed. */
const ANSWER: Record<AgentScope, number> = { document: 0, folder: 2, everything: 3 };

/**
 * The keys of the answers that read more under `to` than they did under `from`: an answer that
 * allows more than `from` did, in a level that now gives more. `holds` says whether an agent is
 * held to the level (a machine-wide agent is not, and its answers stand as they were).
 */
export function readableAgain(
  consent: Consent,
  from: AgentAccess,
  to: AgentAccess,
  holds: (agent: string) => boolean = () => true,
): string[] {
  return Object.entries(consent)
    .filter(([key, answer]) => {
      if (answer === 'no') return false;
      const split = key.indexOf('|');
      if (!holds(split < 0 ? key : key.slice(0, split))) return false;
      return Math.min(ANSWER[answer], LEVEL[to]) > Math.min(ANSWER[answer], LEVEL[from]);
    })
    .map(([key]) => key);
}

/** The line under the setting. */
export function readableAgainText(count: number): string {
  return count === 1
    ? '1 folder you allowed before is readable again.'
    : `${count} folders you allowed before are readable again.`;
}

/** `consent` without `keys`. */
export function forgetting(consent: Consent, keys: readonly string[]): Consent {
  const gone = new Set(keys);
  return Object.fromEntries(Object.entries(consent).filter(([key]) => !gone.has(key)));
}
