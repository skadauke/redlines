// Whether an agent is at work in any window of the app (#1558): the update notices never come, and
// no update runs, while one is. Every run goes through the host's `run`, a comment's, an Ask's, the
// chat's and a picture's alt text, so counting the ones that are under way here counts them all in
// this window; and a window at work says so, now and then, in the page's storage, which the windows
// of the app share (as `settings.ts` does), so that the others find it out.

import type { HostAgents } from '@redlines/plugin-api';

/** Where a window at work says so: the window, and the time. */
export const WORK_KEY = 'redlines.agent-work';

/** How often a window at work says so. */
export const BEAT_MS = 4000;

/** How long a window's word counts, once it has stopped saying it (it was closed at work). */
export const STALE_MS = 3 * BEAT_MS;

/** A run that has not ended in this long has been lost: it is not at work. */
const LOST_MS = 2 * 60 * 60 * 1000;

export interface ActivityDeps {
  now?: () => number;
  /** A name for this window. */
  token?: string;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/** The host's agents, counted, and whether any run is under way in any window. */
export function trackAgentRuns<T extends HostAgents>(
  inner: T,
  deps: ActivityDeps = {},
): { agents: T; busy(): boolean } {
  const now = deps.now ?? (() => Date.now());
  const token = deps.token ?? `${Math.random().toString(36).slice(2)}${now().toString(36)}`;
  const store = deps.storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
  const running = new Map<symbol, number>();
  let beat: ReturnType<typeof setInterval> | undefined;

  const say = () => {
    try {
      store?.setItem(WORK_KEY, `${token}:${now()}`);
    } catch {
      // Storage can be switched off: the other windows then don't hear of this one's work.
    }
  };
  const hushed = () => {
    try {
      if (store?.getItem(WORK_KEY)?.startsWith(`${token}:`)) store.removeItem(WORK_KEY);
    } catch {
      // Left, it goes stale.
    }
  };

  /** The runs under way here, without those that were lost. */
  const here = () => {
    for (const [run, since] of running) if (now() - since > LOST_MS) running.delete(run);
    return running.size;
  };

  const begin = (run: symbol) => {
    running.set(run, now());
    say();
    beat ??= setInterval(say, BEAT_MS);
  };
  const end = (run: symbol) => {
    if (!running.delete(run) || running.size > 0) return;
    if (beat !== undefined) clearInterval(beat);
    beat = undefined;
    hushed();
  };

  const counted: T = {
    ...inner,
    run: (agent, request, tools, signal) => {
      const source = inner.run(agent, request, tools, signal);
      return {
        [Symbol.asyncIterator]() {
          const iterator = source[Symbol.asyncIterator]();
          const run = Symbol('run');
          begin(run);
          return {
            async next() {
              try {
                const result = await iterator.next();
                if (result.done) end(run);
                return result;
              } catch (error) {
                end(run);
                throw error;
              }
            },
            async return(value?: unknown) {
              end(run);
              return iterator.return ? iterator.return(value) : { done: true as const, value };
            },
            async throw(error?: unknown) {
              end(run);
              if (iterator.throw) return iterator.throw(error);
              throw error;
            },
          };
        },
      };
    },
  };

  return {
    agents: counted,
    busy: () => {
      if (here() > 0) return true;
      // Another window's word, while it is fresh.
      let said: string | null;
      try {
        said = store?.getItem(WORK_KEY) ?? null;
      } catch {
        return false;
      }
      if (said === null) return false;
      const at = said.lastIndexOf(':');
      const by = said.slice(0, at);
      const time = Number(said.slice(at + 1));
      return by !== token && Number.isFinite(time) && now() - time < STALE_MS;
    },
  };
}
