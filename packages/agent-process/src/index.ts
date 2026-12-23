// What the agent providers share: checking a program, and following a run of it to one ending
// event. Nothing here knows an agent's flags or events; the providers pass those in.

import { failureSentence, knownFailureOf, type FailureReach } from './failures.ts';
import type {
  AgentEvent,
  AgentFailure,
  AgentRequest,
  AgentState,
  HostProcesses,
  McpEndpoint,
  ProcessHandle,
  ProcessSpec,
} from '@redlines/plugin-api';

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why something failed, in one short line. */
export function reasonOf(error: unknown): string {
  return clip(error instanceof Error ? error.message : String(error), 200);
}

/**
 * What the toolbox's tools say while they run. A map, so that a tool named `constructor` is
 * unknown. The `status` tool says nothing: its text arrives by the relay.
 */
export const TOOLBOX_STATUS: ReadonlyMap<string, string | null> = new Map([
  ['view', 'Reading the document'],
  ['read_thread', 'Reading the thread'],
  ['str_replace', 'Editing'],
  ['comment', 'Commenting'],
  ['reply', 'Replying'],
  ['status', null],
]);

function versionOf(output: string): string | undefined {
  return /\d+\.\d+\.\d+/.exec(output)?.[0];
}

/** Whether `version` is at least `minimum`, both as `x.y.z`. */
function atLeast(version: string, minimum: string): boolean {
  const a = version.split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const [x, y] = [a[i] ?? 0, b[i] ?? 0];
    if (x !== y) return x > y;
  }
  return true;
}

/** What a program's status command printed and how it ended. */
type StatusResult = { code: number | null; stdout: string };

/** What differs between agents when checking a program. */
export interface DetectSpec {
  /** `Claude`, as the person reads it. */
  name: string;
  /** The program's name, for `which`. */
  binary: string;
  notFoundHelp: string;
  /** The command that installs it, for a program that isn't found: shown and copied, never run. */
  installCommand?: string;
  minVersion: string;
  signedOutHelp: string;
  /** The program's own sign-in command, such as `['auth', 'status']`. */
  statusArgs: string[];
  isSignedIn(result: StatusResult): boolean;
  /**
   * Whether the status command says plainly that the program is signed out, as against not
   * understanding the question. Used for a program too old to trust: where this is missing, such a
   * program that isn't signed in is reported as saying nothing.
   */
  isSignedOut?(result: StatusResult): boolean;
}

/**
 * Finds the program, checks its version and asks it, never a file, whether it is signed in. A
 * program too old to run here is asked too: what it says is reported beside the need to update,
 * and where it says nothing, nothing is claimed (an older program may not know the question).
 */
export async function detectAgent(processes: HostProcesses, spec: DetectSpec): Promise<AgentState> {
  try {
    const program = await processes.which(spec.binary);
    if (program === null) {
      return {
        found: false,
        help: spec.notFoundHelp,
        ...(spec.installCommand === undefined ? {} : { install: spec.installCommand }),
      };
    }
    const version = versionOf((await processes.exec(program, ['--version'])).stdout);
    const known = { ...(version === undefined ? {} : { version }), path: program };
    const tooOld = version !== undefined && !atLeast(version, spec.minVersion);
    let status: StatusResult | undefined;
    try {
      status = await processes.exec(program, spec.statusArgs);
    } catch (error) {
      // A program too old to run here is still reported as such, and a question it fails to run
      // is no answer. Of a current one, the check is what failed.
      if (!tooOld) throw error;
    }
    if (tooOld) {
      const account =
        status === undefined
          ? undefined
          : spec.isSignedIn(status)
            ? 'signed-in'
            : spec.isSignedOut?.(status)
              ? 'signed-out'
              : undefined;
      return {
        found: true,
        signedIn: false,
        reason: 'too-old',
        ...known,
        help: `${spec.name} ${version} is too old. Update it to ${spec.minVersion} or newer.`,
        ...(account === undefined ? {} : { account }),
      };
    }
    if (status !== undefined && spec.isSignedIn(status)) {
      return { found: true, signedIn: true, ...known };
    }
    return {
      found: true,
      signedIn: false,
      reason: 'signed-out',
      ...known,
      help: spec.signedOutHelp,
    };
  } catch (error) {
    return {
      found: false,
      help: `${spec.name} couldn't be checked: ${reasonOf(error)}`,
      unchecked: true,
    };
  }
}

export interface FolderOptions {
  /** Makes a fresh, empty folder to run in when the agent may read none. Defaults to `mktemp -d`. */
  emptyFolder?: () => Promise<string>;
  /** Removes a folder `emptyFolder` made. Defaults to `rmdir`, which only removes an empty one. */
  removeFolder?: (folder: string) => Promise<void>;
}

/** What differs between agents when running one. */
export type RunSpec<S> = RunCommon<S> & (ByCommand | ByHost);

interface RunCommon<S> {
  /** `claude`, for the run's log. */
  id: string;
  name: string;
  /** The version `detect` found, for the run's log. A run can start before anything has asked. */
  version?: string;
  newState(): S;
  /** One line can hold several events (a message with two refused reads): they come in order. */
  parse(line: string, state: S): AgentEvent | AgentEvent[] | null;
  /** True when the line just parsed was a retry: its error is held back, not ended on. */
  held?(state: S): boolean;
  /** The reason a run is failing, once the stream has said so. */
  failure?(state: S): string | undefined;
  /**
   * Whether the process's last line of stderr is said only as the failure Redlines knows it is
   * (#401): for a Gateway's agents, whose output can carry an address or a token. Without it the
   * line is shown as it is, clipped.
   */
  allowlistStderr?: boolean;
  /**
   * Where the agent is, which decides what a refused token means (#1878): `connection` for
   * OpenClaw's bridge, whose connection Redlines holds; else `program`, the default, which signs
   * itself in.
   */
  reach?: FailureReach;
  /**
   * Which of the failures Redlines knows the failure that `message` says is (signed out, a limit,
   * no network), where the provider's own words say it: the failure's line acts on it (#1878).
   */
  cause?(message: string): AgentFailure | undefined;
  /** Stop was asked for: what to tell the program, before it is stopped. */
  cancel?(state: S): void;
}

/** A program found by `which` and started with a command line, as Claude and Codex are. */
interface ByCommand {
  binary: string;
  /** Builds the arguments, once the folder is known. `request` has the scope it really runs at. */
  args(context: {
    request: AgentRequest;
    tools: McpEndpoint;
    folder: string;
    program: string;
  }): Promise<string[]>;
}

/** A program the host starts by other means, such as an agent it keeps by id. */
interface ByHost {
  /** Starts it in `folder`. `request` has the scope it really runs at. */
  start(context: {
    request: AgentRequest;
    folder: string;
    log: ProcessSpec['log'];
  }): Promise<ProcessHandle>;
}

/** How long a program's stdout may stay open after the program ended (an orphan can hold it). */
const DRAIN_MS = 100;

/**
 * How long a run whose program retries because it can't reach the network is left to come back
 * before the failure is said (#2345): the program's own retries can take minutes, and the line
 * that says so, with Try Again, is what the person needs.
 */
export const NETWORK_GRACE_MS = 5_000;

/**
 * Runs an agent's program and follows it to the end: `started` with where its log is, once it has
 * started, then statuses, then one `done` or `error`. It never throws and never hangs after the
 * program has ended.
 */
export async function* runAgent<S>(
  processes: HostProcesses,
  spec: RunSpec<S>,
  options: FolderOptions,
  request: AgentRequest,
  tools: McpEndpoint,
  signal: AbortSignal,
): AsyncGenerator<AgentEvent> {
  let made: string | undefined;
  let handle: ProcessHandle | undefined;
  try {
    type Launch = (
      asked: AgentRequest,
      folder: string,
      log: ProcessSpec['log'],
    ) => Promise<ProcessHandle>;
    let launch: Launch;
    if ('binary' in spec) {
      const program = await processes.which(spec.binary);
      if (program === null) {
        yield {
          type: 'error',
          message: `${spec.name} isn't installed on this Mac.`,
          cause: 'not-installed',
        };
        return;
      }
      launch = async (asked, folder, log) =>
        processes.start({
          program,
          args: await spec.args({ request: asked, tools, folder, program }),
          cwd: folder,
          log,
        });
    } else {
      launch = (asked, folder, log) => spec.start({ request: asked, folder, log });
    }
    // A document with no folder is run like This document: nothing but an empty folder.
    const own = request.scope === 'document' || !request.folder;
    let folder = request.folder ?? '';
    if (own) {
      folder = await (options.emptyFolder ?? (() => makeFolder(processes)))();
      made = folder;
    }
    const asked: AgentRequest = own ? { ...request, scope: 'document' } : request;
    handle = await launch(asked, folder, {
      agent: spec.id,
      thread: request.thread,
      ...(request.documentPath === undefined ? {} : { document: request.documentPath }),
      ...(spec.version === undefined ? {} : { version: spec.version }),
    });
  } catch (error) {
    // The system's words for it can hold a path: only a known failure is said (#1878).
    const known = knownFailureOf([reasonOf(error)], spec.reach ?? 'program');
    yield {
      type: 'error',
      message: known
        ? failureSentence(spec.name, "couldn't be started", known)
        : `${spec.name} couldn't be started.`,
      ...(known?.cause === undefined ? {} : { cause: known.cause }),
    };
    await tidy(processes, options, made);
    return;
  }
  /** Whether `follow` has the program, and stops it when the run ends however it ends. */
  let following = false;
  try {
    yield { type: 'started', logPath: handle.logPath };
    following = true;
    yield* follow(handle, spec, signal);
  } finally {
    // Let go of at `started`, as when Stop came while the program was starting: nothing else would
    // stop it.
    if (!following) stopQuietly(handle);
    await tidy(processes, options, made);
  }
}

function stopQuietly(handle: ProcessHandle): void {
  try {
    handle.stop();
  } catch {
    // Stopping a program that is already gone is not a second ending.
  }
}

async function makeFolder(processes: HostProcesses): Promise<string> {
  const made = await processes.exec('/usr/bin/mktemp', ['-d', '-t', 'redlines-run']);
  const folder = made.stdout.trim();
  if (made.code !== 0 || !folder.startsWith('/')) throw new Error('no empty folder to run in');
  return folder;
}

async function tidy(
  processes: HostProcesses,
  options: FolderOptions,
  folder: string | undefined,
): Promise<void> {
  if (folder === undefined) return;
  try {
    await (options.removeFolder ?? ((f) => processes.exec('/bin/rmdir', [f]).then(() => {})))(
      folder,
    );
  } catch {
    // A leftover empty folder in the temp folder is not worth a failure.
  }
}

async function* follow<S>(
  handle: ProcessHandle,
  spec: RunSpec<S>,
  signal: AbortSignal,
): AsyncGenerator<AgentEvent> {
  let over = false;
  const ended = handle.ended.then(
    (end) => {
      over = true;
      return end;
    },
    () => {
      over = true;
      return { code: null, stderr: '' };
    },
  );
  const state = spec.newState();
  /** An error whose cause the provider knows says so: the line offers what puts it right. */
  const flagged = (event: AgentEvent): AgentEvent => {
    if (event.type !== 'error' || event.cause !== undefined) return event;
    const cause = spec.cause?.(event.message);
    return cause === undefined ? event : { ...event, cause };
  };
  const stop = () => stopQuietly(handle);
  // Stop says so to the program first, for one that can be told, and then stops it.
  const abort = () => {
    try {
      spec.cancel?.(state);
    } catch {
      // Telling a program that is going anyway is no reason not to stop it.
    }
    stop();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  // While the program retries for want of the network, the time it is given to come back.
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let grace: Promise<'offline'> | undefined;
  const offline = (): boolean => {
    const failure = spec.failure?.(state);
    return failure !== undefined && spec.cause?.(failure) === 'network';
  };
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });

  try {
    const lines = handle.lines[Symbol.asyncIterator]();
    for (;;) {
      const next = lines.next();
      // The cutoff restarts for each line: it fires only when nothing arrives for DRAIN_MS once the
      // program has ended, however slowly the consumer takes the events.
      const quiet = ended.then(
        () =>
          new Promise<'drained'>(
            (resolve) => (timer = setTimeout(() => resolve('drained'), DRAIN_MS)),
          ),
      );
      const got = await Promise.race(grace ? [next, quiet, grace] : [next, quiet]);
      clearTimeout(timer);
      if (got === 'offline') {
        next.catch(() => {});
        void lines.return?.()?.catch(() => {});
        const failure = spec.failure?.(state);
        if (failure !== undefined) {
          stop();
          yield flagged({ type: 'error', message: failure });
          return;
        }
        grace = undefined;
        continue;
      }
      if (got === 'drained') {
        next.catch(() => {});
        void lines.return?.()?.catch(() => {});
        break;
      }
      if (got.done) break;
      const parsed = spec.parse(got.value, state);
      const retrying = spec.held?.(state) === true;
      // A retry for want of the network is given a few seconds to come back, not the program's
      // minutes; any other line means the run goes on (#2345).
      if (retrying && offline()) {
        grace ??= new Promise<'offline'>(
          (resolve) => (graceTimer = setTimeout(() => resolve('offline'), NETWORK_GRACE_MS)),
        );
      } else if (!retrying && parsed !== null) {
        clearTimeout(graceTimer);
        grace = undefined;
      }
      // A retry may still work: it is held back, and reported only if the run then fails.
      if (parsed === null || retrying) continue;
      let final = false;
      for (const event of Array.isArray(parsed) ? parsed : [parsed]) {
        yield flagged(event);
        if (event.type === 'error') stop();
        if (event.type !== 'status' && event.type !== 'web') {
          final = true;
          break;
        }
      }
      if (final) return;
    }
    const end = await ended;
    const failure = spec.failure?.(state);
    if (signal.aborted) {
      yield { type: 'error', message: 'Stopped.', cause: 'stopped' };
    } else if (failure !== undefined) {
      yield flagged({ type: 'error', message: failure });
    } else {
      const last = end.stderr
        .split('\n')
        .map((text) => text.trim())
        .filter((text) => text && !text.startsWith('Reading additional input'))
        .at(-1);
      // The process's last line is its own words, which can carry a path, an address or a token:
      // only the failure Redlines knows it is is said (#401). The run's log, which Show log opens,
      // has the line as it was (#1878).
      const known = last ? knownFailureOf([last], spec.reach ?? 'program') : undefined;
      yield {
        type: 'error',
        message: known
          ? failureSentence(spec.name, 'stopped', known)
          : last
            ? spec.allowlistStderr === true
              ? `${spec.name} stopped.`
              : `${spec.name} stopped. Show log has what it said.`
            : `${spec.name} ended without an answer.`,
        ...(known?.cause === undefined ? {} : { cause: known.cause }),
      };
    }
  } catch (error) {
    // A failure to run the program at all, in the system's words: only a known one is said.
    const known = knownFailureOf([reasonOf(error)], spec.reach ?? 'program');
    yield {
      type: 'error',
      message: known ? failureSentence(spec.name, 'stopped', known) : `${spec.name} stopped.`,
      ...(known?.cause === undefined ? {} : { cause: known.cause }),
    };
  } finally {
    signal.removeEventListener('abort', abort);
    clearTimeout(timer);
    clearTimeout(graceTimer);
    if (!over) stop();
  }
}

export { failureSentence, knownFailure, knownFailureOf } from './failures.ts';
export type { FailureReach } from './failures.ts';
export { blockedRead, blockedStatus, homeScope, type RunReach } from './blocked.ts';
