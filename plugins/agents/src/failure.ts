// What a failed run offers to do next (#1878). Every failure, in Ask's bubble, a comment's thread
// and the chat, is one line of the same shape (`renderLiveLine`): what happened in a few plain
// words, one button that does the next thing, and Show log, smaller. Which button follows from the
// failure's cause, which the provider or the run says (`AgentFailure`); a failure with no cause can
// only be tried again. The table of every failure is in docs/design.md §8.6 (When a run fails).

import type { AgentFailure } from '@redlines/plugin-api';

/**
 * The next thing a failure's button does. All but `try-again` are put right in Preferences ›
 * Agents, which the button opens: the agent's card installs, updates and signs in, and has its
 * model; the pane has the agents to choose from.
 */
export type FailureStep =
  'install' | 'update' | 'sign-in' | 'set-up-agent' | 'choose-agent' | 'choose-model' | 'try-again';

export interface FailureOffer {
  step: FailureStep;
  /** The button's words. One that opens Preferences ends in an ellipsis, as a menu's item would. */
  label: string;
}

const TRY_AGAIN: FailureOffer = { step: 'try-again', label: 'Try Again' };

/** The causes whose next step is not to try again. */
const SETUP: Partial<Record<AgentFailure, FailureOffer>> = {
  'not-installed': { step: 'install', label: 'Install…' },
  'too-old': { step: 'update', label: 'Update…' },
  'signed-out': { step: 'sign-in', label: 'Sign In…' },
  'no-agent': { step: 'set-up-agent', label: 'Set Up an Agent…' },
  unsupported: { step: 'choose-agent', label: 'Choose an Agent…' },
  model: { step: 'choose-model', label: 'Choose a Model…' },
};

/** Every cause a failure can have, for what lists them (the tests, and the dev page's script). */
export const FAILURE_CAUSES: readonly AgentFailure[] = [
  'not-installed',
  'too-old',
  'signed-out',
  'no-agent',
  'model',
  'unsupported',
  'unreachable',
  'network',
  'limit',
  'busy',
  'timed-out',
  'stopped',
  'changed',
  'tools',
];

/** What a failure with this cause offers: to put it right in Preferences, or to try again. */
export function failureOffer(cause: AgentFailure | undefined): FailureOffer {
  return (cause === undefined ? undefined : SETUP[cause]) ?? TRY_AGAIN;
}
