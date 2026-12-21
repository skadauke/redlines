// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNotifications } from './ui/notifications.ts';
import { watchCrashes, type CrashLink, type CrashWatch, type RefusalOffer } from './crash.ts';
import type { Problem } from './crash-report.ts';
import type { KeptRefusal } from './kept-refusals.ts';

const SECRET = 'The merger closes on Friday';

const stored = (over: Partial<Problem> = {}): Problem => ({
  id: '1',
  kind: 'page-error',
  at: '2026-11-16T12:00:00Z',
  window: 'main',
  message: 'TypeError: nope',
  trace: 'at f (a.js:1:1)',
  shape: null,
  doing: null,
  memoryKb: null,
  macos: 'macOS 15',
  build: '0.2.0 (abc)',
  ...over,
});

function setup(pending: Problem[] = [], refusals?: RefusalOffer) {
  let now = 1_000_000;
  let tick: () => void = () => {};
  let wake: () => void = () => {};
  let focused = true;
  const link = {
    logPage: vi.fn((e: { message: string; trace: string }) =>
      Promise.resolve(stored({ message: e.message, trace: e.trace })),
    ),
    heartbeat: vi.fn<CrashLink['heartbeat']>(() => Promise.resolve()),
    slow: vi.fn<CrashLink['slow']>(() => Promise.resolve()),
    watching: vi.fn<CrashLink['watching']>(() => Promise.resolve()),
    pending: vi.fn(() => Promise.resolve(pending.splice(0))),
    environment: vi.fn(() => Promise.resolve({ build: '0.2.0 (abc)', macos: 'macOS 15' })),
    revealLog: vi.fn(() => Promise.resolve()),
    openLink: vi.fn<CrashLink['openLink']>(() => Promise.resolve()),
    simulate: vi.fn<CrashLink['simulate']>(() => Promise.resolve()),
    listen: vi.fn((handler: () => void) => {
      wake = handler;
      return Promise.resolve();
    }),
  } satisfies CrashLink;
  const notifications = createNotifications(document.body);
  let text = `# ${SECRET}\nsecond line`;
  const watch = watchCrashes({
    link,
    notifications,
    getText: () => text,
    where: () => '40% down',
    ...(refusals ? { refusals } : {}),
    now: () => now,
    focused: () => focused,
    timers: {
      setInterval: (handler) => {
        tick = handler;
        return 1;
      },
      clearInterval: () => {},
    },
  });
  const cards = () => [...document.querySelectorAll<HTMLElement>('.rl-notification')];
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return {
    link,
    watch,
    cards,
    flush,
    advance: (ms: number) => (now += ms),
    tick: () => tick(),
    wake: () => wake(),
    setText: (next: string) => (text = next),
    /** The window gains or loses the focus, as the browser tells it. */
    focus: (has: boolean) => {
      focused = has;
      window.dispatchEvent(new Event(has ? 'focus' : 'blur'));
    },
  };
}

let current: CrashWatch | null = null;
beforeEach(() => {
  document.body.replaceChildren();
});
afterEach(() => {
  current?.destroy();
  current = null;
  Reflect.deleteProperty(document, 'visibilityState');
});

/**
 * Shows or hides the page as WebKit does when its window is minimized, on another desktop or
 * covered by others: `document.visibilityState`, and the event that says it changed.
 */
function show(visible: boolean): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (visible ? 'visible' : 'hidden'),
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

const press = (card: HTMLElement | undefined, label: string) =>
  [...(card?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label)?.click();

describe('errors in the page', () => {
  it('logs a thrown error through the app and offers a report', async () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('Invalid position') }));
    await t.flush();
    expect(t.link.logPage).toHaveBeenCalledOnce();
    const call = t.link.logPage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(call.message).toBe('RangeError: Invalid position');
    // The shape went with it, the text did not.
    expect(JSON.stringify(call)).not.toContain('merger');
    expect(call.shape).toMatchObject({ lines: 2 });
    expect(t.cards()[0]?.textContent).toContain('Redlines had a problem');
    // Something went wrong: a warning, which shows at the top center and stays (#1556).
    expect(t.cards()[0]?.dataset['kind']).toBe('warning');
  });

  it('does not log the browser’s notice that a ResizeObserver put its notifications off (#1600)', async () => {
    const t = setup();
    current = t.watch;
    // WebKit's words, and Chrome's: no error object, only the message; the page did nothing wrong.
    for (const message of [
      'ResizeObserver loop completed with undelivered notifications.',
      'ResizeObserver loop limit exceeded',
    ]) {
      window.dispatchEvent(new ErrorEvent('error', { message }));
    }
    await t.flush();
    expect(t.link.logPage).not.toHaveBeenCalled();
    expect(t.cards()).toEqual([]);
    // Any other error is still logged, and so is one that was thrown with these words.
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    window.dispatchEvent(
      new ErrorEvent('error', {
        error: new Error('ResizeObserver loop limit exceeded'),
        message: 'ResizeObserver loop limit exceeded',
      }),
    );
    await t.flush();
    expect(t.link.logPage.mock.calls.map(([e]) => e.message)).toEqual([
      'Script error.',
      'Error: ResizeObserver loop limit exceeded',
    ]);
  });

  it('logs an unhandled rejection and one CodeMirror caught', async () => {
    const t = setup();
    current = t.watch;
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(rejection, 'reason', { value: new Error('late') });
    window.dispatchEvent(rejection);
    t.watch.caught(new Error('in an extension'));
    await t.flush();
    expect(t.link.logPage.mock.calls.map(([e]) => e.message)).toEqual([
      'Error: late',
      'Error: in an extension',
    ]);
  });

  it('counts the same error again and again as one', async () => {
    const t = setup();
    current = t.watch;
    for (let i = 0; i < 5; i++) t.watch.caught(new Error('again'));
    await t.flush();
    expect(t.link.logPage).toHaveBeenCalledOnce();
  });

  it('opens the filled-in issue from Report…, without the document', async () => {
    const t = setup();
    current = t.watch;
    t.watch.caught(new Error('boom'));
    await t.flush();
    press(t.cards()[0], 'Report…');
    await t.flush();
    const url = t.link.openLink.mock.calls[0]?.[0] as string;
    expect(url).toContain('github.com/skadauke/redlines/issues/new');
    expect(decodeURIComponent(url)).toContain('boom');
    expect(decodeURIComponent(url)).not.toContain('merger');
    expect(t.cards()).toHaveLength(0);
  });

  it('shows the log from Reveal Log', async () => {
    const t = setup();
    current = t.watch;
    t.watch.caught(new Error('boom'));
    await t.flush();
    press(t.cards()[0], 'Reveal Log');
    expect(t.link.revealLog).toHaveBeenCalledOnce();
  });
});

describe('what the app logged', () => {
  it('offers the failure waiting at the start, such as a process that ended', async () => {
    const t = setup([stored({ kind: 'web-process' })]);
    current = t.watch;
    await t.flush();
    expect(t.cards()[0]?.textContent).toContain('reloaded this window');
  });

  it('offers a failure it is told of, such as a hang that ended or a panic', async () => {
    const pending: Problem[] = [];
    const t = setup(pending);
    current = t.watch;
    await t.flush();
    expect(t.cards()).toHaveLength(0);
    pending.push(stored({ kind: 'hang' }));
    t.wake();
    await t.flush();
    expect(t.cards()[0]?.textContent).toContain('stopped responding');
  });

  it('reports a problem asked for from the menu with no failure, from the open document', async () => {
    const t = setup();
    current = t.watch;
    await t.watch.reportProblem();
    const url = decodeURIComponent(t.link.openLink.mock.calls[0]?.[0] as string);
    expect(url).toContain('macOS 15');
    expect(url).toContain('2 lines');
    expect(url).not.toContain('merger');
  });
});

describe('the heartbeat', () => {
  it('beats every two seconds with the shape and what the page was doing', () => {
    const t = setup();
    current = t.watch;
    t.link.heartbeat.mockClear();
    window.dispatchEvent(new Event('wheel'));
    t.advance(1000);
    t.tick();
    expect(t.link.heartbeat).not.toHaveBeenCalled();
    t.advance(1000);
    t.tick();
    const [shape, doing] = t.link.heartbeat.mock.calls[0] as unknown as [unknown, string];
    expect(shape).toMatchObject({ lines: 2 });
    expect(doing).toContain('scrolling, 40% down');
    expect(JSON.stringify([shape, doing])).not.toContain('merger');
  });

  it('works the shape out again only after a change, and not often', () => {
    const t = setup();
    current = t.watch;
    // The first beat works the shape out.
    t.advance(2000);
    t.tick();
    t.tick();
    t.link.heartbeat.mockClear();
    t.setText('one');
    t.watch.documentChanged();
    for (let i = 0; i < 2; i++) {
      t.advance(1000);
      t.tick();
    }
    // The shape was made a moment ago, so this change waits.
    expect(t.link.heartbeat.mock.calls[0]?.[0]).toMatchObject({ lines: 2 });
    t.advance(10_000);
    t.tick();
    t.advance(1000);
    t.tick();
    expect(t.link.heartbeat.mock.calls.at(-1)?.[0]).toMatchObject({ lines: 1, bytes: 3 });
  });

  it('logs a timer that ran late as slow work, with what was running', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    t.advance(1900);
    t.tick();
    const [millis, doing] = t.link.slow.mock.calls[0] as unknown as [number, string];
    expect(millis).toBe(900);
    expect(doing).toContain('typing');
    t.link.slow.mockClear();
    t.advance(1000);
    t.tick();
    expect(t.link.slow).not.toHaveBeenCalled();
  });
});

describe('Report a Problem and the refusals the Mac kept (#1562)', () => {
  const kept = (message: string): KeptRefusal => ({
    at: '2026-11-30T03:02:26Z',
    kind: 'refusal',
    message,
    answer: null,
    tracking: true,
    view: 'redlines',
    around: { text: 'Some words around it.\n', anchor: 5, head: 5 },
  });
  const offer = (found: KeptRefusal[], answer: 'include' | 'leave-out' | 'cancel') => ({
    recent: vi.fn(() => Promise.resolve(found)),
    ask: vi.fn(() => Promise.resolve(answer)),
  });
  const opened = (t: ReturnType<typeof setup>) =>
    decodeURIComponent((t.link.openLink.mock.calls[0] as unknown as [string])[0]);

  it('asks whether to include them, and puts them in the report when the person says so', async () => {
    const found = [kept('A marker can’t go there.'), kept('The first item can’t be indented.')];
    const refusals = offer(found, 'include');
    const t = setup([], refusals);
    current = t.watch;
    await t.watch.reportProblem();
    // It is asked with how many of them fit the link: both do.
    expect(refusals.ask).toHaveBeenCalledWith(found, 2);
    expect(t.link.openLink).toHaveBeenCalledOnce();
    const body = opened(t);
    expect(body).toContain('Recent refusals');
    expect(body).toContain('A marker can’t go there.');
    expect(body).toContain('Some words around it.');
    expect(body).toContain('which you chose to include');
  });

  it('leaves them out when the person says so, and the report is as it always was', async () => {
    const t = setup([], offer([kept('A marker can’t go there.')], 'leave-out'));
    current = t.watch;
    await t.watch.reportProblem();
    expect(t.link.openLink).toHaveBeenCalledOnce();
    const body = opened(t);
    expect(body).not.toContain('Recent refusals');
    expect(body).not.toContain('A marker');
    expect(body).toContain('Redlines left the document’s text out of this. Please read it over');
  });

  it('offers as many as fit the link, says how many, and puts in just those', async () => {
    const lines = Array.from({ length: 70 }, (_, i) => `Line ${i} of the notes, with words in it.`);
    const text = lines.join('\n');
    const anchor = text.indexOf('Line 35 ');
    const found = Array.from({ length: 30 }, (_, i) => ({
      ...kept(`Refusal number ${i}.`),
      around: { text, anchor, head: anchor },
    }));
    const refusals = offer(found, 'include');
    const t = setup([], refusals);
    current = t.watch;
    await t.watch.reportProblem();
    const [offered, fit] = refusals.ask.mock.calls[0] as unknown as [KeptRefusal[], number];
    expect(offered).toEqual(found);
    expect(fit).toBeGreaterThan(0);
    expect(fit).toBeLessThan(30);
    const body = opened(t);
    expect([...body.matchAll(/Refusal number (\d+)\./g)]).toHaveLength(fit);
    expect(body).toContain(`Refusal number ${fit - 1}.`);
    expect(body).not.toContain(`Refusal number ${fit}.`);
  });

  it('asks nothing where not even the words of one fit the link, and opens the report', async () => {
    const refusals = offer([kept('It can’t. '.repeat(900))], 'include');
    const t = setup([], refusals);
    current = t.watch;
    await t.watch.reportProblem();
    expect(refusals.ask).not.toHaveBeenCalled();
    expect(t.link.openLink).toHaveBeenCalledOnce();
    expect(opened(t)).not.toContain('Recent refusals');
  });

  it('opens no report when the person cancels', async () => {
    const t = setup([], offer([kept('A marker can’t go there.')], 'cancel'));
    current = t.watch;
    await t.watch.reportProblem();
    expect(t.link.openLink).not.toHaveBeenCalled();
  });

  it('asks nothing where the Mac kept none, and nothing where it can’t say', async () => {
    const none = offer([], 'include');
    const t = setup([], none);
    current = t.watch;
    await t.watch.reportProblem();
    expect(none.ask).not.toHaveBeenCalled();
    expect(t.link.openLink).toHaveBeenCalledOnce();
    current.destroy();
    // What can't be read is said to the console, and the report goes without.
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      recent: vi.fn(() => Promise.reject(new Error('no app'))),
      ask: vi.fn(() => Promise.resolve('include' as const)),
    };
    const u = setup([], broken);
    current = u.watch;
    await u.watch.reportProblem();
    expect(broken.ask).not.toHaveBeenCalled();
    expect(u.link.openLink).toHaveBeenCalledOnce();
    expect(said).toHaveBeenCalledOnce();
    said.mockRestore();
  });

  it('offers them for the report of a failure too, from its card', async () => {
    const refusals = offer([kept('A marker can’t go there.')], 'include');
    const t = setup([stored({ message: 'TypeError: nope' })], refusals);
    current = t.watch;
    await t.flush();
    press(t.cards()[0], 'Report…');
    await vi.waitFor(() => expect(t.link.openLink).toHaveBeenCalledOnce());
    expect(refusals.ask).toHaveBeenCalledOnce();
    expect(opened(t)).toContain('TypeError: nope');
    expect(opened(t)).toContain('A marker can’t go there.');
  });
});

describe('timers that run late in a window that is hidden or covered (#1600)', () => {
  it('are not slow work: WebKit runs them once a second, whatever they asked', () => {
    const t = setup();
    current = t.watch;
    show(false);
    // A timer of every second, run every two: late by a second each time, for as long as it is hidden.
    for (let i = 0; i < 5; i++) {
      t.advance(2000);
      t.tick();
    }
    expect(t.link.slow).not.toHaveBeenCalled();
    // The beat goes on, and the app counts the window's silence from it.
    expect(t.link.heartbeat.mock.calls.length).toBeGreaterThan(1);
  });

  it('are slow work again once the window is shown, from the second timer on', () => {
    const t = setup();
    current = t.watch;
    show(false);
    t.advance(2000);
    t.tick();
    show(true);
    // The first timer after the window was shown was still on its slow schedule.
    t.advance(2000);
    t.tick();
    expect(t.link.slow).not.toHaveBeenCalled();
    // Now a stall is a stall.
    t.advance(1900);
    t.tick();
    expect(t.link.slow).toHaveBeenCalledOnce();
    expect((t.link.slow.mock.calls[0] as unknown as [number])[0]).toBe(900);
  });

  it('are not slow work when the window was hidden and shown again between two timers', () => {
    const t = setup();
    current = t.watch;
    show(false);
    show(true);
    t.advance(2000);
    t.tick();
    expect(t.link.slow).not.toHaveBeenCalled();
  });
});

describe('timers that run late in a window nobody is using (#2081)', () => {
  /** WebKit's schedule for a throttled timer of a second: run every two, late by a second. */
  const throttled = (t: ReturnType<typeof setup>, times: number) => {
    for (let i = 0; i < times; i++) {
      t.advance(2000);
      t.tick();
    }
  };
  /** The page's own schedule: on time. */
  const onTime = (t: ReturnType<typeof setup>, times: number) => {
    for (let i = 0; i < times; i++) {
      t.advance(1000);
      t.tick();
    }
  };
  const lines = (t: ReturnType<typeof setup>) =>
    t.link.watching.mock.calls.map(([counting, why]) => `${counting ? 'again' : 'stops'}: ${why}`);

  it('are no slow work in a window that is shown but not focused, all night', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    t.focus(false);
    // Covered, on another desktop, or behind a locked screen: still `visible`, and throttled.
    throttled(t, (5 * 3600) / 2);
    expect(t.link.slow).not.toHaveBeenCalled();
    // One line when it stopped counting, and no other.
    expect(lines(t)).toEqual(['stops: not focused']);
    // The beat goes on, and the app counts the window's silence from it.
    expect(t.link.heartbeat.mock.calls.length).toBeGreaterThan(100);
  });

  it('are no slow work in a focused window with no input for a minute, as when the screen locks', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    // Just under a minute, it still counts; at the minute it stops.
    onTime(t, 59);
    expect(lines(t)).toEqual([]);
    onTime(t, 1);
    throttled(t, 1000);
    expect(t.link.slow).not.toHaveBeenCalled();
    expect(lines(t)).toEqual(['stops: no input for 60 s']);
  });

  it('are slow work again once the window is used, from the second timer on', () => {
    const t = setup();
    current = t.watch;
    t.focus(false);
    throttled(t, 100);
    t.focus(true);
    window.dispatchEvent(new Event('pointerdown'));
    // The first timer after it was used was still on its slow schedule.
    throttled(t, 1);
    expect(t.link.slow).not.toHaveBeenCalled();
    expect(lines(t)).toEqual(['stops: not focused', 'again: in use']);
    // Now a stall is a stall, and says what was running.
    t.advance(1900);
    t.tick();
    expect(t.link.slow).toHaveBeenCalledOnce();
    const [millis, doing] = t.link.slow.mock.calls[0] as unknown as [number, string];
    expect(millis).toBe(900);
    expect(doing).toContain('clicking');
  });

  it('are no slow work when the window lost the focus between two timers', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    t.focus(false);
    t.focus(true);
    throttled(t, 1);
    expect(t.link.slow).not.toHaveBeenCalled();
  });

  it('say at most once in ten minutes that a window flapping between used and not stopped, and started', () => {
    const t = setup();
    current = t.watch;
    // The person switches between this window and another, every two seconds, for 25 minutes.
    for (let i = 0; i < 25 * 30; i++) {
      t.focus(false);
      onTime(t, 1);
      t.focus(true);
      onTime(t, 1);
    }
    expect(t.link.slow).not.toHaveBeenCalled();
    // A stop and a start at once, then one of each when ten minutes have passed, twice: six lines,
    // not the 1,500 changes, each later one with how many it stands for.
    expect(lines(t)).toHaveLength(6);
    expect(lines(t).slice(0, 2)).toEqual(['stops: not focused', 'again: in use']);
    expect(lines(t)[2]).toMatch(/^stops: not focused; changed \d+ times since the last line$/);
    // The start right after it stands for that one change alone.
    expect(lines(t)[3]).toBe('again: in use');
  });

  it('never write a stall after a line that says the window stopped counting', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    t.focus(false);
    onTime(t, 99);
    t.focus(true);
    onTime(t, 1);
    // Ten minutes after the first stop it stops again, which is written; the start that follows
    // within ten minutes of the first start is not yet.
    onTime(t, 450);
    window.dispatchEvent(new Event('keydown'));
    onTime(t, 50);
    t.focus(false);
    onTime(t, 2);
    t.focus(true);
    onTime(t, 1);
    // It went idle and was typed in between, so the stop says it changed three times.
    expect(lines(t)).toEqual([
      'stops: not focused',
      'again: in use',
      'stops: not focused; changed 3 times since the last line',
    ]);
    // A stall: the line that says it counts again comes first.
    t.advance(1900);
    t.tick();
    expect(lines(t).at(-1)).toMatch(/^again: in use/);
    expect(t.link.slow).toHaveBeenCalledOnce();
    expect(t.link.watching.mock.invocationCallOrder.at(-1)).toBeLessThan(
      t.link.slow.mock.invocationCallOrder[0]!,
    );
  });

  it('are slow work when a hang began within the minute after the last input and ended past it', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    onTime(t, 55);
    // The page hangs for ten seconds: the person who typed is waiting on it.
    t.advance(11_000);
    t.tick();
    expect(t.link.slow).toHaveBeenCalledOnce();
    expect((t.link.slow.mock.calls[0] as unknown as [number])[0]).toBe(10_000);
    // Then the window has had no input for a minute, and says so after the stall.
    expect(lines(t)).toEqual(['stops: no input for 60 s']);
    expect(t.link.watching.mock.invocationCallOrder[0]).toBeGreaterThan(
      t.link.slow.mock.invocationCallOrder[0]!,
    );
  });

  it('say once that a hidden window stopped counting, and once that it started again', () => {
    const t = setup();
    current = t.watch;
    window.dispatchEvent(new Event('keydown'));
    show(false);
    throttled(t, 50);
    show(true);
    window.dispatchEvent(new Event('keydown'));
    onTime(t, 2);
    expect(lines(t)).toEqual(['stops: hidden', 'again: in use']);
  });
});

describe('recovered edits', () => {
  it('says so alone, with the saved version as its action, when nothing failed', async () => {
    const t = setup();
    current = t.watch;
    const showSaved = vi.fn();
    await t.watch.recovered(showSaved);
    expect(t.cards()[0]?.textContent).toContain('recovered your unsaved edits');
    expect(t.cards()[0]?.textContent).not.toContain('Report…');
    // The edits that came back are news, in the corner.
    expect(t.cards()[0]?.dataset['kind']).toBe('news');
    press(t.cards()[0], 'Show the Saved Version');
    expect(showSaved).toHaveBeenCalledOnce();
    expect(t.cards()).toHaveLength(0);
  });

  it('joins the card of the failure that came before it, with Report… and the saved version', async () => {
    const t = setup([stored({ kind: 'web-process' })]);
    current = t.watch;
    await t.flush();
    expect(t.cards()[0]?.textContent).toContain('reloaded this window');
    await t.watch.recovered(vi.fn());
    expect(t.cards()).toHaveLength(1);
    expect(t.cards()[0]?.textContent).toContain('recovered your document');
    // With the failure it is a warning still.
    expect(t.cards()[0]?.dataset['kind']).toBe('warning');
    const labels = [...(t.cards()[0]?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(labels).toEqual(['Dismiss', 'Show the Saved Version', 'Report…']);
  });
});
