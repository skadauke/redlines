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

/** What an updater prints when it may not write where the program is. */
const NOT_ALLOWED = /\b(EACCES|EPERM)\b|permission denied|operation not permitted/i;
/** What it prints when the network can't be had. */
const OFFLINE =
  /\b(ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH)\b|could not resolve|getaddrinfo|network is unreachable/i;
/** What it prints when the disk is full. */
const DISK_FULL = /\bENOSPC\b|no space left/i;
/** What a shell or `env` prints when a program isn't there: the program it named. */
const MISSING = /(?:^|\s)(?:env: )?([\w.-]+): (?:command not found|No such file or directory)/;

/**
 * What the pane and the update notices show of an update (#1889): a failure in plain words with
 * what to do, by what the updater printed last: not allowed to write, no network, the package
 * manager missing, the disk full, its time up, or else Show Log. The updater's own last line
 * stays apart (`detail`), shown small, for a bug report.
 */
export function updateResult(outcome: SetupOutcome): SetupResult {
  const result = setupResult(outcome, false);
  if (result.ok || result.stopped) return result;
  const line = outcome.last_line;
  const tool = outcome.ran.split(' ')[0] ?? '';
  const missing = MISSING.exec(line)?.[1];
  const message = outcome.timed_out
    ? `It took too long, and Redlines stopped it. Press Update again later, or run it in Terminal yourself: ${outcome.ran}`
    : NOT_ALLOWED.test(line)
      ? `It wasn’t allowed to write where the program is installed. Run it in Terminal yourself: ${outcome.ran}`
      : OFFLINE.test(line)
        ? 'It couldn’t reach the internet. Check the connection, then press Update again.'
        : DISK_FULL.test(line)
          ? 'The disk is full. Make room, then press Update again.'
          : outcome.code === 127 || missing !== undefined
            ? `${missing ?? tool} isn’t on this Mac, and the update needs it. Install ${missing ?? tool} again, or reinstall the agent its own way.`
            : outcome.logged === true
              ? 'Show Log has what it printed.'
              : '';
  return { ...result, message, ...(line ? { detail: line } : {}) };
}
