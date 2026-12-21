// What a failed run offers to do next (#1878). Every failure, in Ask's bubble, a comment's thread
// and the chat, is one line of the same shape (`renderLiveLine`): what happened in a few plain
// words, one button that does the next thing, and Show log, smaller. Which button follows from the
// failure's cause, which the provider or the run says (`AgentFailure`); a failure with no cause can
// only be tried again. The table of every failure is in docs/design.md §8.6 (When a run fails).

import type { AgentFailure } from '@redlines/plugin-api';

/**
 * The next thing a failure's button does. All but `try-again` are put right in Preferences ›
 * Agents, which the button opens: at the agent's own sheet, which installs, updates and signs it
 * in, has its model, and for an OpenClaw agent its connection; at Add Agent for no agent; at the
 * list, to choose another, for one that can't work with Redlines.
 */
export type FailureStep =
  | 'install'
  | 'update'
  | 'sign-in'
  | 'check-connection'
  | 'set-up-agent'
  | 'choose-agent'
  | 'choose-model'
  | 'try-again';

/**
 * Where in Preferences › Agents a button or a link opens: the sheet of the agent that failed
 * (`agent`, its id, and `signIn` for Sign In…, which starts the agent's own sign-in there), the
 * menu of Add Agent… (`add`), a setting's row (`setting`, its label, for a sentence's link to it,
 * #1879), or the pane as it opens (none).
 */
export type PreferencesPlace =
  { agent: string; signIn?: true } | { setting: string } | 'add' | undefined;

/**
 * Opens Preferences › Agents at `place`. For Sign In… it says, when it can, whether Preferences
 * started the agent's own sign-in (#1878): true once it has, false when it didn't in time.
 */
export type OpenPreferences = (place?: PreferencesPlace) => void | Promise<boolean>;

/** Where `step`, for the agent `agent`, is put right. */
export function placeOf(step: FailureStep, agent: string): PreferencesPlace {
  if (step === 'set-up-agent') return 'add';
  if (step === 'choose-agent' || step === 'try-again') return undefined;
  // Sign In… starts the agent's own sign-in in its sheet, which follows it to the end.
  if (step === 'sign-in') return { agent, signIn: true };
  return { agent };
}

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
  refused: { step: 'check-connection', label: 'Check Connection…' },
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
  'refused',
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
