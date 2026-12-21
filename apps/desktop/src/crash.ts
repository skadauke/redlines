// Crashes, in the page (#692). Everything that can go wrong here is written to the crash log by the
// app (src-tauri/src/crash.rs), and a gray notification offers to report it: Report… opens a
// filled-in GitHub issue for the person to review (crash-report.ts), Reveal Log shows the log.
//
// What the page catches itself: errors (`window.onerror`, unhandled rejections, CodeMirror's
// exception sink), but not the browser's notice that a ResizeObserver put its notifications off,
// which is no error of the page's. What it tells the app so that the app can catch the rest: a
// heartbeat, with the shape of the document and what the page was last doing, so that a page that
// hangs or whose process ends is logged with something to go on; and the timers that ran late,
// which show stalls, but only in a window someone is using: WebKit runs the timers of a window that
// is hidden, covered, on another desktop or behind a locked screen once a second (#1600, #2081). The
// app tells it of what it logged (a panic, a crash of the last run, a
// hang that is over, the process that ended and the reload that followed) through `crash-pending`,
// and this takes those and offers them.

import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type { KeptRefusal } from './kept-refusals.ts';
import type { Notification, Notifications } from './ui/notifications.ts';
import type { RefusalsAnswer } from './ui/report-refusals.ts';
import {
  documentShape,
  problemText,
  reportFor,
  type Environment,
  type Problem,
  type Shape,
} from './crash-report.ts';

/** The event the app tells the windows in that something is waiting. */
const CRASH_EVENT = 'crash-pending';

/** What the page needs of the app for crashes; `tauriCrashLink` has the app's. */
export interface CrashLink {
  /** Logs an error of the page and returns it as the app wrote it. */
  logPage(error: {
    message: string;
    trace: string;
    shape: Shape | null;
    doing: string | null;
  }): Promise<Problem>;
  heartbeat(shape: Shape | null, doing: string | null): Promise<unknown>;
  slow(millis: number, doing: string | null): Promise<unknown>;
  /** The window stopped counting its late timers, or started again, and why (#2081). */
  watching(counting: boolean, why: string): Promise<unknown>;
  pending(): Promise<Problem[]>;
  environment(): Promise<Environment>;
  revealLog(): Promise<unknown>;
  /** Opens a web address in the browser. */
  openLink(url: string): Promise<unknown>;
  /** Debug builds: has the app make a failure of its own. */
  simulate(kind: string): Promise<unknown>;
  listen(handler: () => void): Promise<unknown>;
}

export function tauriCrashLink(): CrashLink {
  return {
    logPage: (error) => invoke<Problem>('crash_log_page', error),
    heartbeat: (shape, doing) => invoke('crash_heartbeat', { shape, doing }),
    slow: (millis, doing) => invoke('crash_slow', { millis, doing }),
    watching: (counting, why) => invoke('crash_watching', { counting, why }),
    pending: () => invoke<Problem[]>('crash_pending'),
    environment: () => invoke<Environment>('crash_environment'),
    revealLog: () => invoke('crash_log_reveal'),
    openLink: (url) => invoke('open_link', { url }),
    simulate: (kind) => invoke('crash_simulate', { kind }),
    listen: (handler) => getCurrentWebviewWindow().listen(CRASH_EVENT, handler),
  };
}

/** How often the page tells the app it is alive. */
const BEAT_MS = 2000;
/** A timer this late is slow work, which is logged. */
const SLOW_MS = 200;
/** A window with no input for this long is not being used, and its late timers aren't counted. */
const IDLE_MS = 60_000;
/**
 * A window writes at most one line that it stopped counting, and one that it started again, in this
 * time, with the number of changes since its last line (#2081): one that keeps changing, as when
 * the person switches between two windows, would otherwise fill the log as its timers did.
 */
const LINE_EVERY_MS = 10 * 60_000;
/**
 * What the browser says when a ResizeObserver's callback changed what the observer watches: its
 * notifications wait for the next frame, and the page is told by an `error` event with no error in
 * it. WebKit's words, and Chrome's. Nothing was thrown, and there is nothing to report (#1600).
 */
const RESIZE_NOTICE =
  /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)\.?$/;
/** How often the document's shape is worked out again, when it changed. */
const SHAPE_EVERY_MS = 10_000;
/** The same message within this time is the same failure. */
const SAME_MS = 5000;
/** At most this many cards a minute. */
const CARDS_PER_MINUTE = 4;

/** At most this many errors a minute are logged. */
const LOGGED_PER_MINUTE = 10;

const KEY = 'problem';

/**
 * The refusals the Mac kept, which a report may hold if the person says so (#1562): the app's, and
 * the sheet that asks.
 */
export interface RefusalOffer {
  /** The newest refusals and questions kept, newest first. */
  recent(): Promise<KeptRefusal[]>;
  /**
   * Asks whether to put them in the report: include them, leave them out, or cancel the report.
   * `fit` is how many of them, the newest, the report has room for.
   */
  ask(kept: readonly KeptRefusal[], fit: number): Promise<RefusalsAnswer>;
}

interface CrashWatchOptions {
  link: CrashLink;
  notifications: Notifications;
  /** Where Report a Problem offers the refusals the Mac kept; without it, a report holds none. */
  refusals?: RefusalOffer;
  /** The document's text, for its shape only. */
  getText: () => string;
  /** Where the reader is, in a few words ("87% down"). */
  where?: () => string;
  /** The window's events, and where errors are caught. */
  target?: Window;
  now?: () => number;
  /** Whether the window has the focus; a test says. */
  focused?: () => boolean;
  /** The timers, which a test drives. */
  timers?: {
    setInterval: (handler: () => void, ms: number) => unknown;
    clearInterval: (id: unknown) => void;
  };
}

export interface CrashWatch {
  /** The document changed: its shape is worked out again before the next beat. */
  documentChanged(): void;
  /** What the page is doing, for the log of whatever fails next. */
  doing(label: string): void;
  /** An error CodeMirror caught. */
  caught(error: unknown): void;
  /** Help › Report a Problem…: the report for the latest failure, or for none. */
  reportProblem(): Promise<void>;
  /** Help › Reveal Log. */
  revealLog(): Promise<void>;
  /**
   * The window put back the edits it had when it failed (recovery.ts): says so, in the card of the
   * failure when there is one, and offers the saved version instead.
   */
  recovered(showSaved: () => void): Promise<void>;
  destroy(): void;
}

/** What an error says and where, from whatever was thrown. */
function describeError(error: unknown): { message: string; trace: string } {
  if (error instanceof Error) {
    return { message: `${error.name}: ${error.message}`, trace: error.stack ?? '' };
  }
  if (typeof error === 'string') return { message: error, trace: '' };
  // Whatever else was thrown may hold the document's words: say only that it was.
  return { message: 'Something that is not an error was thrown.', trace: '' };
}

export function watchCrashes(options: CrashWatchOptions): CrashWatch {
  const { link, notifications, getText } = options;
  const target = options.target ?? window;
  const now = options.now ?? (() => Date.now());
  const focused = options.focused ?? (() => target.document.hasFocus());
  const timers = options.timers ?? {
    setInterval: (handler, ms) => setInterval(handler, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  };

  let doingLabel: string | null = null;
  let doingAt = 0;
  let shape: Shape | null = null;
  let shapeAt = -SHAPE_EVERY_MS;
  let changed = true;
  let latest: Problem | null = null;
  let lastMessage = '';
  let lastMessageAt = 0;
  let cards: number[] = [];
  let logged: number[] = [];
  let destroyed = false;

  const doing = (label: string) => {
    doingLabel = label;
    doingAt = now();
  };
  const doingText = (): string | null => {
    if (doingLabel === null) return null;
    const where = options.where?.();
    const ago = Math.round((now() - doingAt) / 1000);
    return `${doingLabel}${where ? `, ${where}` : ''} (${ago} s ago)`;
  };

  /** The shape of the document, worked out again at most once in a while, and only if it changed. */
  const currentShape = (): Shape | null => {
    if (changed && now() - shapeAt >= SHAPE_EVERY_MS) {
      try {
        shape = documentShape(getText());
      } catch {
        // The shape is a nicety; the beat must go on.
      }
      changed = false;
      shapeAt = now();
    }
    return shape;
  };

  const revealLog = async () => {
    try {
      await link.revealLog();
    } catch (error) {
      console.error('Could not show the log', error);
    }
  };

  /**
   * The refusals the person chose to put in a report: none, or the newest the Mac kept that the
   * report has room for, which they are asked about before anything is read into it; null if they
   * cancelled it.
   */
  const chooseRefusals = async (
    problem: Problem | null,
    environment: Environment,
    shape: Shape | null,
  ): Promise<KeptRefusal[] | null> => {
    const offer = options.refusals;
    if (!offer) return [];
    let kept: KeptRefusal[];
    try {
      kept = await offer.recent();
    } catch (error) {
      // What can't be read can't be offered: the report goes without.
      console.error('Could not read the refusals', error);
      return [];
    }
    if (kept.length === 0) return [];
    // How many the link has room for is what the person is told: where not even the words of one
    // fit, as with a long trace, there is nothing to offer.
    const fit = reportFor(problem, environment, shape, kept).refusals;
    if (fit === 0) return [];
    const answer = await offer.ask(kept, fit);
    return answer === 'cancel' ? null : answer === 'include' ? kept.slice(0, fit) : [];
  };

  const openReport = async (problem: Problem | null) => {
    try {
      const environment = await link.environment();
      const shape = problem?.shape ?? currentShape();
      const refusals = await chooseRefusals(problem, environment, shape);
      if (refusals === null) return;
      const report = reportFor(problem, environment, shape, refusals);
      await link.openLink(report.url);
    } catch (error) {
      console.error('Could not open the report', error);
    }
  };

  /** The card of the failure on show, while it shows. */
  let current: { problem: Problem; card: Notification } | null = null;
  let taking: Promise<void> = Promise.resolve();

  const reportAction = (problem: Problem) => ({
    label: 'Report…',
    run: (card: Notification) => {
      void openReport(problem);
      card.close();
    },
  });

  const offer = (problem: Problem) => {
    latest = problem;
    cards = cards.filter((at) => now() - at < 60_000);
    if (cards.length >= CARDS_PER_MINUTE) return;
    cards.push(now());
    const card = notifications.show({
      key: KEY,
      // Something went wrong: at the top center, until it is read (#1556).
      kind: 'warning',
      text: problemText(problem),
      dismissLabel: 'Dismiss',
      secondaryAction: { label: 'Reveal Log', run: () => void revealLog() },
      action: reportAction(problem),
    });
    current = { problem, card };
  };

  const take = () => {
    taking = (async () => {
      try {
        const problems = await link.pending();
        const last = problems[problems.length - 1];
        if (last) offer(last);
      } catch (error) {
        console.error('Could not read the crash log', error);
      }
    })();
    return taking;
  };

  const recovered = async (showSaved: () => void) => {
    await taking;
    const problem = current?.card.element.isConnected ? current.problem : null;
    const showSavedAction = {
      label: 'Show the Saved Version',
      run: (card: Notification) => {
        showSaved();
        card.close();
      },
    };
    notifications.show({
      key: KEY,
      // A problem is a warning; the edits that came back after a crash are news.
      kind: problem ? 'warning' : 'news',
      text: problem
        ? 'Redlines had a problem and recovered your document.'
        : 'Redlines recovered your unsaved edits.',
      dismissLabel: 'Dismiss',
      // The saved version is what the card is about, unless there is a failure to report.
      secondaryAction: problem ? showSavedAction : undefined,
      action: problem ? reportAction(problem) : showSavedAction,
    });
  };

  const failed = async (error: unknown) => {
    const { message, trace } = describeError(error);
    // A storm of failures is logged a little: the same one again is one, and only so many a minute.
    logged = logged.filter((at) => now() - at < 60_000);
    if (logged.length >= LOGGED_PER_MINUTE) return;
    if (message === lastMessage && now() - lastMessageAt < SAME_MS) return;
    lastMessage = message;
    lastMessageAt = now();
    logged.push(now());
    try {
      offer(await link.logPage({ message, trace, shape: currentShape(), doing: doingText() }));
    } catch (loggingFailed) {
      console.error('Could not log an error', loggingFailed, error);
    }
  };

  const onError = (event: ErrorEvent) => {
    if (!event.error && RESIZE_NOTICE.test(event.message)) return;
    void failed(event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => void failed(event.reason);
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);

  // What the page was last doing, which is all a hang or a dead process leaves to go on.
  const noted: [string, string][] = [
    ['keydown', 'typing'],
    ['paste', 'pasting'],
    ['wheel', 'scrolling'],
    ['scroll', 'scrolling'],
    ['pointerdown', 'clicking'],
  ];
  let lastInput = now();
  const listeners = noted.map(([type, label]) => {
    const listener = () => {
      doing(label);
      lastInput = now();
    };
    target.addEventListener(type, listener, { capture: true, passive: true });
    return [type, listener] as const;
  });

  const beat = () => void link.heartbeat(currentShape(), doingText()).catch(() => {});

  // The beat, and the timers that ran late.
  let expected = now() + 1000;
  let ticks = 0;
  // WebKit runs the timers of a page that is hidden, minimized, on another desktop or covered once a
  // second, so that a timer of a second is run every two: late by a second each time, by design, and
  // no stall to log (#1600). `visibilityState` stays `visible` for a window that is covered, on
  // another desktop or behind a locked screen (#2081), so a late timer is counted only in a window
  // someone is using: shown, focused, and with input in the last minute. A stall in a window nobody
  // uses is one nobody waits on; a hang is still the app's to see, from the beat. So is the first
  // timer after the window was used again, which was still on that schedule, and a timer whose wait
  // the window was hidden or lost the focus in. Whether the person had stopped using it is judged at
  // the start of the wait: a hang that began within the minute is one someone is waiting on. One
  // line says when the window stops counting and one when it starts again, at most one of each in
  // LINE_EVERY_MS, so that a stall can be told from a window that wasn't counting; a stall is never
  // written after a line that says the window stopped.
  const hidden = () => target.document.visibilityState === 'hidden';
  const unused = (at = now()): string | null => {
    if (hidden()) return 'hidden';
    if (!focused()) return 'not focused';
    if (at - lastInput >= IDLE_MS) return `no input for ${IDLE_MS / 1000} s`;
    return null;
  };
  let counting = unused() === null;
  // Whether the window was hidden or lost the focus since the last timer ran.
  let interrupted = !counting;
  const onAway = () => {
    if (unused() !== null) interrupted = true;
  };
  target.document.addEventListener('visibilitychange', onAway);
  target.addEventListener('blur', onAway);
  // What the log last said of this window, when it last said each, why it last stopped, and how many
  // times it changed since the last line.
  let said = counting;
  const saidAt = { stops: -Infinity, again: -Infinity };
  let stoppedWhy = 'in use';
  let changes = 0;
  const say = (always: boolean) => {
    if (said === counting) return;
    const kind = counting ? 'again' : 'stops';
    if (!always && now() - saidAt[kind] < LINE_EVERY_MS) return;
    const why = counting ? 'in use' : stoppedWhy;
    const more = changes > 1 ? `; changed ${changes} times since the last line` : '';
    void link.watching(counting, `${why}${more}`).catch(() => {});
    said = counting;
    saidAt[kind] = now();
    changes = 0;
  };
  const timer = timers.setInterval(() => {
    const waited = expected - 1000;
    const late = now() - expected;
    expected = now() + 1000;
    if (late > SLOW_MS && counting && !interrupted && unused(waited) === null) {
      say(true);
      void link.slow(late, doingText()).catch(() => {});
    }
    const why = unused();
    if (counting !== (why === null)) {
      counting = why === null;
      if (why !== null) stoppedWhy = why;
      changes++;
    }
    interrupted = false;
    say(false);
    if (++ticks % (BEAT_MS / 1000) === 0) beat();
  }, 1000);
  // The page is awake again: the app counts its silence from now. A window someone brings to the
  // front is being used.
  const onFocus = () => {
    lastInput = now();
    beat();
  };
  target.addEventListener('focus', onFocus);

  void link.listen(() => void take()).catch(() => {});
  void link.heartbeat(null, null).catch(() => {});
  void take();

  return {
    documentChanged: () => {
      changed = true;
    },
    doing,
    caught: (error) => void failed(error),
    reportProblem: () => openReport(latest),
    revealLog,
    recovered,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
      target.removeEventListener('focus', onFocus);
      target.removeEventListener('blur', onAway);
      target.document.removeEventListener('visibilitychange', onAway);
      for (const [type, listener] of listeners) {
        target.removeEventListener(type, listener, { capture: true });
      }
      timers.clearInterval(timer);
    },
  };
}

/**
 * Makes a failure happen, in a debug build, to see what it leaves: an error thrown, a promise
 * rejected, the page held for twelve seconds, and, in the app, a panic and the page's process ending.
 */
export function simulateFailure(kind: string, link: CrashLink): void {
  switch (kind) {
    case 'throw':
      setTimeout(() => {
        throw new Error('Simulated error');
      });
      break;
    case 'reject':
      void Promise.reject(new Error('Simulated rejection'));
      break;
    case 'hang': {
      const until = Date.now() + 12_000;
      while (Date.now() < until);
      break;
    }
    default:
      void link.simulate(kind).catch((error: unknown) => console.error(error));
  }
}
