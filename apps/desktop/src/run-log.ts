// The dev log's lines for agent runs (#2100): a comment's run, a question in Ask and a message in
// the chat alike. A line is written when a run's state changes (asking, running, failed, cleared),
// never for each thing the agent says it is doing, which changes several times a second. A failed
// run is one line with the agent, the kind of failure and the run's id: never the text of the
// document, the question or the answer, nor the failure's own words.

import { FAILURE_CAUSES, type LiveLine } from '@redlines/agents';

/**
 * The kind of a failure as the log says it: its cause, one of the fixed set, or `other` where it
 * has none or a provider handed over anything else, which could be words (review of #2103).
 */
function failureKind(line: LiveLine & { kind: 'failed' }): string {
  if (line.final === true) return 'final';
  const cause: unknown = line.cause;
  return FAILURE_CAUSES.some((known) => known === cause) ? String(cause) : 'other';
}

/** What the log says of a run's state: the same words for the same state. */
function stateOf(line: LiveLine): string {
  if (line.kind !== 'failed') return `${line.agentName} ${line.kind}`;
  const kind = failureKind(line);
  // A run the person stopped didn't fail.
  return kind === 'stopped' ? `${line.agentName} stopped` : `${line.agentName} failed (${kind})`;
}

export interface RunLog {
  /** The run `run` (a thread, or an Ask's own id) now stands at `line`, or is over (`null`). */
  seen(run: string, line: LiveLine | null): void;
  /** Each run's last line written, by run, for a dev log mark. */
  lines(): ReadonlyMap<string, string>;
}

/** Writes each run's changes of state with `log`. */
export function createRunLog(log: (text: string) => void): RunLog {
  const last = new Map<string, string>();
  return {
    seen(run, line) {
      if (line === null) {
        if (!last.delete(run)) return;
        log(`run ${run} line cleared`);
        return;
      }
      const text = `run ${run} ${stateOf(line)}`;
      if (last.get(run) === text) return;
      last.set(run, text);
      log(text);
    },
    lines: () => last,
  };
}
