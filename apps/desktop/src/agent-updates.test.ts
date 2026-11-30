// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  createAgentUpdates,
  DAY_MS,
  doneText,
  offerText,
  TICK_MS,
  type AgentUpdatesDeps,
  type Offer,
  type UpdateHost,
  type UpdateStore,
} from './agent-updates.ts';
import type { Notification, NotificationOptions, Notifications } from './ui/notifications.ts';

/** A page's storage, which every window of the test shares as the app's windows share theirs. */
function memory(): UpdateStore {
  let text: string | null = null;
  return { read: () => text, write: (next) => (text = next) };
}

/** What the notifications were asked to show, and a way to press what they offer. */
function cards() {
  const shown: { options: NotificationOptions; closed: boolean; busy: boolean }[] = [];
  const notifications: Notifications = {
    show(options) {
      const record = { options, closed: false, busy: false };
      shown.push(record);
      const card: Notification = {
        element: document.createElement('div'),
        close: () => void (record.closed = true),
        setBusy: (busy) => void (record.busy = busy),
      };
      return card;
    },
    clear: () => {},
    destroy: () => {},
  };
  const open = () => shown.filter((card) => !card.closed && card.options.action !== undefined);
  return {
    notifications,
    shown,
    open,
    texts: () => shown.map((card) => card.options.text),
    update: (card = open().at(-1)!) =>
      card.options.action!.run({
        element: document.createElement('div'),
        close: () => void (card.closed = true),
        setBusy: (busy) => void (card.busy = busy),
      }),
    notNow: (card = open().at(-1)!) => {
      card.options.onDismiss?.();
      card.closed = true;
    },
  };
}

const claude = { id: 'claude', name: 'Claude Code' };
const codex = { id: 'codex', name: 'Codex' };

type Options = {
  installed?: Record<string, string | undefined>;
  latest?: Record<string, string | Error>;
  skills?: Record<
    string,
    {
      state: 'missing' | 'current' | 'older' | 'newer' | 'other';
      version?: number | null;
      current?: number;
    }
  >;
  busy?: () => boolean;
  automatic?: () => boolean;
  update?: UpdateHost['update'];
  store?: UpdateStore;
  now?: () => number;
};

function setup(options: Options = {}) {
  const installed = { claude: '2.1.400', codex: '0.40.0', ...options.installed };
  const latest: Record<string, string | Error> = {
    claude: '2.2.0',
    codex: '0.40.0',
    ...options.latest,
  };
  const skills = {
    claude: { state: 'current' as const, version: 3, current: 3 },
    codex: { state: 'current' as const, version: 3, current: 3 },
    ...options.skills,
  };
  const host = {
    agents: [claude, codex].map((agent) => ({
      ...agent,
      installed: () => Promise.resolve(installed[agent.id as 'claude' | 'codex']),
    })),
    latest: vi.fn<UpdateHost['latest']>((id) => {
      const version = latest[id] ?? '0.0.0';
      return version instanceof Error ? Promise.reject(version) : Promise.resolve(version);
    }),
    update: vi.fn<UpdateHost['update']>(
      options.update ?? (() => Promise.resolve({ ok: true, message: '' })),
    ),
    skill: {
      status: vi.fn((id: string) => Promise.resolve(skills[id as 'claude' | 'codex'])),
      install: vi.fn((id: string): Promise<unknown> => Promise.resolve({ folder: `~/${id}` })),
    },
  } satisfies UpdateHost;
  const shown = cards();
  // Well after the app was first started, which is the first time that nothing has been looked at.
  let time = 10 * DAY_MS;
  const changed = vi.fn();
  const store = options.store ?? memory();
  const deps: AgentUpdatesDeps = {
    host,
    notifications: shown.notifications,
    busy: options.busy ?? (() => false),
    automatic: options.automatic ?? (() => false),
    changed,
    now: options.now ?? (() => time),
    store,
    wait: () => Promise.resolve(),
    token: 'window-a',
  };
  const updates = createAgentUpdates(deps);
  return {
    host,
    updates,
    shown,
    changed,
    store,
    deps,
    advance: (ms: number) => void (time += ms),
    /** Waits for the work a tick started that is not awaited, as an update pressed on a card. */
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

describe('what can be updated, said in a notification (#1558)', () => {
  it('says that a program has a newer version, with Update and Not Now', async () => {
    const { updates, shown } = setup();
    await updates.tick();
    expect(shown.texts()).toEqual(['Claude Code 2.2.0 is available.']);
    const card = shown.open()[0]!;
    expect(card.options.action?.label).toBe('Update');
    expect(card.options.dismissLabel).toBe('Not Now');
    // News that asks nothing now: it stays until it is handled, and passes by for no one.
    expect(card.options.timeout).toBeUndefined();
  });

  it('says that the skill can be updated, when the app’s copy is newer than the one installed', async () => {
    const { updates, shown } = setup({
      latest: { claude: '2.1.400' },
      skills: { claude: { state: 'older', version: 2, current: 3 } },
    });
    await updates.tick();
    expect(shown.texts()).toEqual(['The Redlines skill for Claude Code can be updated.']);
  });

  it('says it once for what is found, and in a sentence that names it all', async () => {
    const { updates, shown } = setup({
      latest: { claude: '2.2.0', codex: '0.41.0' },
      skills: { codex: { state: 'older', version: 1, current: 3 } },
    });
    await updates.tick();
    expect(shown.texts()).toEqual([
      'Updates are available for Claude Code, Codex and the Redlines skill for Codex.',
    ]);
  });

  it('says nothing when there is nothing to update, or for what isn’t there', async () => {
    const quiet = setup({ latest: { claude: '2.1.400', codex: '0.40.0' } });
    await quiet.updates.tick();
    expect(quiet.shown.shown).toEqual([]);
    // A program that is not installed has no update and no skill to say anything of.
    const missing = setup({ installed: { claude: undefined, codex: undefined } });
    await missing.updates.tick();
    expect(missing.host.latest).not.toHaveBeenCalled();
    expect(missing.host.skill.status).not.toHaveBeenCalled();
    expect(missing.shown.shown).toEqual([]);
  });

  it('leaves a skill that is missing, newer or not the skill’s to Preferences, and says nothing of it', async () => {
    for (const state of ['missing', 'newer', 'other'] as const) {
      const { updates, shown } = setup({
        latest: { claude: '2.1.400' },
        skills: { claude: { state, version: 9, current: 3 } },
      });
      await updates.tick();
      expect(shown.shown, state).toEqual([]);
    }
  });

  it('says nothing of a program when the newest can’t be found, and still offers the skill', async () => {
    const { updates, shown } = setup({
      latest: { claude: new Error('offline') },
      skills: { claude: { state: 'older', version: 2, current: 3 } },
    });
    await updates.tick();
    expect(shown.texts()).toEqual(['The Redlines skill for Claude Code can be updated.']);
  });

  it('says what is said, in the words the table of messages holds', () => {
    const program: Offer = {
      kind: 'program',
      id: 'claude',
      name: 'Claude Code',
      version: '2.2.0',
      unasked: true,
    };
    const skill: Offer = { kind: 'skill', id: 'codex', name: 'Codex', version: '3', unasked: true };
    expect(offerText([program])).toBe('Claude Code 2.2.0 is available.');
    expect(offerText([skill])).toBe('The Redlines skill for Codex can be updated.');
    expect(offerText([program, skill])).toBe(
      'Updates are available for Claude Code and the Redlines skill for Codex.',
    );
    expect(doneText([program, skill], [])).toBe(
      'Updated Claude Code and the Redlines skill for Codex.',
    );
    expect(doneText([], [{ offer: program, why: 'Homebrew said no.' }])).toBe(
      'Couldn’t update Claude Code: Homebrew said no.',
    );
    expect(doneText([skill], [{ offer: program, why: '' }])).toBe(
      'Updated the Redlines skill for Codex. Couldn’t update Claude Code.',
    );
  });
});

describe('when it looks', () => {
  it('looks at most once a day', async () => {
    const { updates, host, advance } = setup();
    await updates.tick();
    expect(host.latest).toHaveBeenCalledTimes(2);
    advance(TICK_MS);
    await updates.tick();
    advance(DAY_MS - TICK_MS - 1);
    await updates.tick();
    expect(host.latest).toHaveBeenCalledTimes(2);
    advance(1);
    await updates.tick();
    expect(host.latest).toHaveBeenCalledTimes(4);
  });

  it('never looks while an agent is at work, and looks at the next tick once none is', async () => {
    let busy = true;
    const { updates, host, shown, advance } = setup({ busy: () => busy });
    await updates.tick();
    expect(host.latest).not.toHaveBeenCalled();
    expect(shown.shown).toEqual([]);
    busy = false;
    advance(TICK_MS);
    await updates.tick();
    expect(shown.texts()).toEqual(['Claude Code 2.2.0 is available.']);
  });

  it('holds what it found while a run starts, and says it once the run is over', async () => {
    let busy = false;
    const { updates, shown, host, advance } = setup({ busy: () => busy });
    host.latest.mockImplementationOnce(() => {
      // A run starts while the look is under way.
      busy = true;
      return Promise.resolve('2.2.0');
    });
    await updates.tick();
    expect(shown.shown).toEqual([]);
    busy = false;
    advance(TICK_MS);
    await updates.tick();
    expect(shown.texts()).toEqual(['Claude Code 2.2.0 is available.']);
    // Said once: the look was made, and is not made again.
    expect(host.latest).toHaveBeenCalledTimes(2);
  });

  it('is one window’s look, for every window: the others neither look nor say it again', async () => {
    const store = memory();
    const first = setup({ store });
    const second = setup({ store });
    await Promise.all([first.updates.tick(), second.updates.tick()]);
    expect(first.host.latest.mock.calls.length + second.host.latest.mock.calls.length).toBe(2);
    expect(first.shown.shown.length + second.shown.shown.length).toBe(1);
    // The window that did not look knows what was found, for its command palette.
    const other = second.shown.shown.length === 0 ? second : first;
    expect(other.updates.offers().map((offer) => offer.id)).toEqual(['claude']);
  });
});

describe('Not Now', () => {
  it('keeps that version quiet, and a newer one is news of its own', async () => {
    const { updates, shown, advance, store } = setup();
    await updates.tick();
    shown.notNow();
    expect((JSON.parse(store.read()!) as { quiet: unknown }).quiet).toEqual({
      'program:claude': '2.2.0',
    });
    // A day later, the same version says nothing.
    advance(DAY_MS);
    await updates.tick();
    expect(shown.shown).toHaveLength(1);
    // A newer one is said.
    const next = setup({ store, latest: { claude: '2.3.0' }, now: () => 5_000_000_000 });
    await next.updates.tick();
    expect(next.shown.texts()).toEqual(['Claude Code 2.3.0 is available.']);
  });

  it('keeps the skill quiet for the app’s version of it, until a newer app brings another', async () => {
    const store = memory();
    const old = setup({
      store,
      latest: { claude: '2.1.400' },
      skills: { claude: { state: 'older', version: 1, current: 3 } },
    });
    await old.updates.tick();
    old.shown.notNow();
    const again = setup({
      store,
      now: () => 5_000_000_000,
      latest: { claude: '2.1.400' },
      skills: { claude: { state: 'older', version: 1, current: 3 } },
    });
    await again.updates.tick();
    expect(again.shown.shown).toEqual([]);
    const newer = setup({
      store,
      now: () => 9_000_000_000,
      latest: { claude: '2.1.400' },
      skills: { claude: { state: 'older', version: 1, current: 4 } },
    });
    await newer.updates.tick();
    expect(newer.shown.texts()).toEqual(['The Redlines skill for Claude Code can be updated.']);
  });

  it('still offers what it put away, to the palette’s commands', async () => {
    const { updates, shown } = setup();
    await updates.tick();
    shown.notNow();
    expect(updates.offers().map((offer) => offer.id)).toEqual(['claude']);
  });
});

describe('Update', () => {
  it('runs the program’s own updater, shows it working, and says what it did', async () => {
    const { updates, shown, host, changed, settle } = setup();
    await updates.tick();
    const card = shown.open()[0]!;
    shown.update(card);
    expect(card.busy).toBe(true);
    await settle();
    expect(host.update).toHaveBeenCalledExactlyOnceWith('claude');
    expect(card.closed).toBe(true);
    expect(shown.texts().at(-1)).toBe('Updated Claude Code.');
    // What was updated is no longer on offer, and the other windows look at the agents again.
    expect(updates.offers()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('installs the skill with the host’s own installer, programs first', async () => {
    const { updates, shown, host, settle } = setup({
      skills: { claude: { state: 'older', version: 1, current: 3 } },
    });
    const order: string[] = [];
    host.update.mockImplementation(
      (id) => (order.push(`update ${id}`), Promise.resolve({ ok: true, message: '' })),
    );
    host.skill.install.mockImplementation((id) => (order.push(`skill ${id}`), Promise.resolve({})));
    await updates.tick();
    shown.update();
    await settle();
    expect(order).toEqual(['update claude', 'skill claude']);
    expect(shown.texts().at(-1)).toBe(
      'Updated Claude Code and the Redlines skill for Claude Code.',
    );
  });

  it('says why an update failed, and keeps it on offer', async () => {
    const { updates, shown, settle, changed } = setup({
      update: () => Promise.resolve({ ok: false, message: 'brew upgrade ended with code 1.' }),
    });
    await updates.tick();
    shown.update();
    await settle();
    expect(shown.texts().at(-1)).toBe(
      'Couldn’t update Claude Code: brew upgrade ended with code 1.',
    );
    expect(updates.offers().map((offer) => offer.id)).toEqual(['claude']);
    expect(changed).not.toHaveBeenCalled();
  });

  it('says so when the host can’t even try', async () => {
    const { updates, shown, settle } = setup({
      update: () => Promise.reject(new Error('Not now.')),
    });
    await updates.tick();
    shown.update();
    await settle();
    expect(shown.texts().at(-1)).toBe('Couldn’t update Claude Code: Not now.');
  });

  it('does one update at a time: a second press while it runs does nothing', async () => {
    let finish: () => void = () => {};
    const { updates, host, settle } = setup({
      update: () => new Promise((resolve) => (finish = () => resolve({ ok: true, message: '' }))),
    });
    await updates.tick();
    const offers = [...updates.offers()];
    const one = updates.apply(offers);
    await updates.apply(offers);
    expect(host.update).toHaveBeenCalledTimes(1);
    finish();
    await one;
    await settle();
    expect(host.update).toHaveBeenCalledTimes(1);
  });
});

describe('Keep agents’ programs and the Redlines skill up to date', () => {
  it('runs the same updates itself, with no card to press, and says what it did', async () => {
    const { updates, shown, host, changed } = setup({
      automatic: () => true,
      skills: { claude: { state: 'older', version: 1, current: 3 } },
    });
    await updates.tick();
    expect(host.update).toHaveBeenCalledExactlyOnceWith('claude');
    expect(host.skill.install).toHaveBeenCalledExactlyOnceWith('claude');
    expect(shown.open()).toEqual([]);
    expect(shown.texts()).toEqual(['Updated Claude Code and the Redlines skill for Claude Code.']);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(updates.offers()).toEqual([]);
  });

  it('says what failed', async () => {
    const { updates, shown } = setup({
      automatic: () => true,
      update: () => Promise.resolve({ ok: false, message: 'No network.' }),
    });
    await updates.tick();
    expect(shown.texts()).toEqual(['Couldn’t update Claude Code: No network.']);
  });

  it('waits for an agent at work to be done, and does it at the next tick', async () => {
    let busy = false;
    const { updates, host, shown, advance } = setup({ busy: () => busy, automatic: () => true });
    host.latest.mockImplementationOnce(() => {
      busy = true;
      return Promise.resolve('2.2.0');
    });
    await updates.tick();
    expect(host.update).not.toHaveBeenCalled();
    busy = false;
    advance(TICK_MS);
    await updates.tick();
    expect(host.update).toHaveBeenCalledExactlyOnceWith('claude');
    expect(shown.texts()).toEqual(['Updated Claude Code.']);
  });

  it('never replaces a skill made by hand, which has no version, without asking: it is said, as it is with the setting off', async () => {
    const { updates, shown, host } = setup({
      automatic: () => true,
      latest: { claude: '2.1.400' },
      skills: { claude: { state: 'older', version: null, current: 3 } },
    });
    await updates.tick();
    expect(host.skill.install).not.toHaveBeenCalled();
    expect(shown.texts()).toEqual(['The Redlines skill for Claude Code can be updated.']);
    expect(shown.open()).toHaveLength(1);
  });

  it('does what it may and says the rest', async () => {
    const { updates, shown, host } = setup({
      automatic: () => true,
      skills: { claude: { state: 'older', version: null, current: 3 } },
    });
    await updates.tick();
    expect(host.update).toHaveBeenCalledExactlyOnceWith('claude');
    expect(host.skill.install).not.toHaveBeenCalled();
    expect(shown.texts()).toEqual([
      'Updated Claude Code.',
      'The Redlines skill for Claude Code can be updated.',
    ]);
  });

  it('is asked every time: turned on later, the next look does the updates', async () => {
    let automatic = false;
    const { updates, shown, host, advance } = setup({ automatic: () => automatic });
    await updates.tick();
    expect(host.update).not.toHaveBeenCalled();
    shown.notNow();
    automatic = true;
    advance(DAY_MS);
    // What the person put away stays put: only a newer version is news.
    await updates.tick();
    expect(host.update).not.toHaveBeenCalled();
  });
});

describe('the palette’s updates', () => {
  it('are what was found, in every window, until they are done', async () => {
    const store = memory();
    const first = setup({
      store,
      latest: { claude: '2.2.0', codex: '0.41.0' },
      skills: { codex: { state: 'older', version: 1, current: 3 } },
    });
    await first.updates.tick();
    const second = setup({ store });
    expect(second.updates.offers().map((offer) => `${offer.kind} ${offer.id}`)).toEqual([
      'program claude',
      'program codex',
      'skill codex',
    ]);
    await second.updates.apply(second.updates.offers().filter((offer) => offer.id === 'claude'));
    expect(first.updates.offers().map((offer) => `${offer.kind} ${offer.id}`)).toEqual([
      'program codex',
      'skill codex',
    ]);
  });

  it('forget what is kept that isn’t what it keeps', () => {
    const store = memory();
    store.write('{"offers":[{"kind":"nope"}, 5, null],"quiet":{"a":1},"checkedAt":"x"}');
    const { updates } = setup({ store });
    expect(updates.offers()).toEqual([]);
    store.write('not json');
    expect(updates.offers()).toEqual([]);
  });
});

describe('asking now and then', () => {
  it('first asks a minute after it starts, then every five minutes, and stops when it is told to', async () => {
    vi.useFakeTimers();
    try {
      const { updates, host } = setup();
      const stop = updates.start();
      await vi.advanceTimersByTimeAsync(59_000);
      expect(host.latest).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(host.latest).toHaveBeenCalledTimes(2);
      stop();
      await vi.advanceTimersByTimeAsync(TICK_MS * 3);
      expect(host.latest).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
