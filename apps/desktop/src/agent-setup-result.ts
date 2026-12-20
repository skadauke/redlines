// What an update or a sign-in of an agent's program said when it ended, as the Agents pane and the
// update notices show it (#1558). Nothing here asks the host: a window may hold it without being
// granted any command.

import type { SetupResult } from '@redlines/agents';

/** How an update or a sign-in ended (`Outcome` in agents/setup.rs). */
export interface SetupOutcome {
  /** What was run, as typed: `brew upgrade --cask codex`. */
  ran: string;
  ok: boolean;
  code: number | null;
  /** The last thing it printed, with nothing in it that could be a secret. */
  last_line: string;
  timed_out: boolean;
  /** The person asked for it to stop, or the window closed. */
  stopped: boolean;
  /** It failed at once, as a login that wants a terminal does. */
  quick: boolean;
  /** What it printed went to a log in the agent logs (an update's, #1889); absent from an older app. */
  logged?: boolean;
}

/**
 * What the pane shows of an outcome. A login that failed at once, `terminal`, wants a terminal;
 * what else failed says its last line, or how it ended.
 */
export function setupResult(outcome: SetupOutcome, terminal: boolean): SetupResult {
  // What an update that ended well said last: the pane quotes it when nothing changed.
  if (outcome.ok) return { ok: true, message: outcome.last_line };
  if (outcome.stopped) return { ok: false, message: '', stopped: true };
  const message = outcome.timed_out
    ? `${outcome.ran} took too long, and Redlines stopped it.`
    : outcome.last_line ||
      (outcome.code === null
        ? `${outcome.ran} was stopped.`
        : `${outcome.ran} ended with code ${outcome.code}.`);
  return {
    ok: false,
    message,
    ...(terminal && outcome.quick && !outcome.timed_out ? { needsTerminal: true } : {}),
    // A failure whose output is in the agent logs offers Show Log (#1889).
    ...(outcome.logged === true ? { log: true } : {}),
  };
}
