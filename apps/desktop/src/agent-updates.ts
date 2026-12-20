// What the app does about an agent's program or the Redlines skill that can be updated (#1558): it
// looks once a day, and says so in a notification in the lower right, as news, with Update and Not
// Now. With Keep agents' programs and the Redlines skill up to date on, it does the updates itself,
// and says what it did. Neither comes while an agent is at work, and Not Now keeps that version
// quiet until a newer one is out.
//
// The updates are the ones Preferences › Agents offers: a program's own updater, for the way it was
// installed (`agent_update`), and the app's copy of the skill (`skill_install`). A skill that is
// newer than the app's, or isn't Redlines' own, is left alone (the host says so, `skills.rs`), and
// one with no version, as a copy made by hand has, is offered and never replaced unasked.
//
// Every window of the app runs this, and one of them looks: the others find what it found in the
// page's storage, which they share (as `settings.ts` does), so that a second window neither looks
// again nor says it twice, and the command palette offers the same updates in every window.

import { isNewer } from '@redlines/agents';
import { PASSING_MS, type Notification, type Notifications } from './ui/notifications.ts';

/** A day, which is how long the app waits between looks. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** How often a window asks itself whether a look is due, or an update waiting can go on. */
export const TICK_MS = 5 * 60 * 1000;

/** How long after a window opens it first asks: its start is busy enough. */
export const FIRST_MS = 60 * 1000;

/** How long a window waits to see that its claim to look is the one that stands. */
const CLAIM_MS = 250;

/** The key of the card, so that a newer one replaces the one before. */
const KEY = 'agent-updates';

/** What the host says of an agent's skill; the rest of what it says is not used here. */
interface SkillLook {
  state: 'missing' | 'current' | 'older' | 'newer' | 'other';
  /** The version of the copy, when it has one: a copy made by hand has none. */
  version?: number | null;
  /** The version of the app's own copy, which a newer app raises. */
  current?: number;
}

/** An agent Redlines runs, as this looks at it. */
export interface UpdateAgent {
  id: string;
  /** What the agent is called: Claude. */
  name: string;
  /**
   * The program's own name, where it isn't the agent's: Claude Code. An update of the program says
   * this one, since it gives the program's version, and "Claude 2.2.0" would read as a model
   * (#1870). The skill is said to be the agent's.
   */
  program?: string;
  /** The version of the program found, or none when it isn't there or doesn't say. */
  installed(): Promise<string | undefined>;
}

/** What the host can do; Preferences' pane calls the same commands. */
export interface UpdateHost {
  agents: readonly UpdateAgent[];
  /** The newest version of the agent's program, or a rejection when it can't be found (offline). */
  latest(id: string, fresh: boolean): Promise<string>;
  /** Runs the agent's own updater, and waits. */
  update(id: string): Promise<{ ok: boolean; message: string }>;
  skill: {
    status(id: string): Promise<SkillLook>;
    install(id: string): Promise<unknown>;
  };
}

/** Something that can be updated: a program, or the Redlines skill of an agent. */
export interface Offer {
  kind: 'program' | 'skill';
  /** The agent's id. */
  id: string;
  name: string;
  /** For a program, the version that is out; for the skill, the app's own. */
  version: string;
  /** Whether the app may do it unasked: a program, and a skill that Redlines wrote itself. */
  unasked: boolean;
}

/** What is kept between looks, in the page's storage, for every window. */
interface Kept {
  checkedAt: number;
  /** The window that is looking, or looked last, so that two don't. */
  by: string;
  /** What Not Now put away: an offer's key, and the version it was for. */
  quiet: Record<string, string>;
  /** What the last look found, for the palette in every window. */
  offers: Offer[];
}

export const STORE_KEY = 'redlines.agent-updates';

/** Where it is kept: the page's storage, which a test swaps for its own. */
export interface UpdateStore {
  read(): string | null;
  write(text: string): void;
}

export const pageStore: UpdateStore = {
  read: () => {
    try {
      return localStorage.getItem(STORE_KEY);
    } catch {
      return null;
    }
  },
  write: (text) => {
    try {
      localStorage.setItem(STORE_KEY, text);
    } catch {
      // Storage can be switched off: the app then looks again, and says so again, when it opens.
    }
  },
};

const keyOf = (offer: Offer) => `${offer.kind}:${offer.id}`;

function isOffer(value: unknown): value is Offer {
  if (typeof value !== 'object' || value === null) return false;
  const offer = value as Record<string, unknown>;
  return (
    (offer['kind'] === 'program' || offer['kind'] === 'skill') &&
    typeof offer['id'] === 'string' &&
    typeof offer['name'] === 'string' &&
    typeof offer['version'] === 'string' &&
    typeof offer['unasked'] === 'boolean'
  );
}

function parse(text: string | null): Kept {
  const none: Kept = { checkedAt: 0, by: '', quiet: {}, offers: [] };
  if (text === null) return none;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const quiet: Record<string, string> = {};
    if (typeof value['quiet'] === 'object' && value['quiet'] !== null) {
      for (const [key, version] of Object.entries(value['quiet'])) {
        if (typeof version === 'string') quiet[key] = version;
      }
    }
    return {
      checkedAt: typeof value['checkedAt'] === 'number' ? value['checkedAt'] : 0,
      by: typeof value['by'] === 'string' ? value['by'] : '',
      quiet,
      offers: Array.isArray(value['offers']) ? value['offers'].filter(isOffer) : [],
    };
  } catch {
    return none;
  }
}

/** The names of what can be updated, for a sentence: "Claude Code and the Redlines skill for Claude". */
function listOf(offers: readonly Offer[]): string {
  const names = offers.map((offer) =>
    offer.kind === 'program' ? offer.name : `the Redlines skill for ${offer.name}`,
  );
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The offers of a kind, for one agent or for all of them: what a palette command updates. */
export function offersOf(offers: readonly Offer[], kind: Offer['kind'], id?: string): Offer[] {
  return offers.filter((offer) => offer.kind === kind && (id === undefined || offer.id === id));
}

/** What the card says of what can be updated. */
export function offerText(offers: readonly Offer[]): string {
  const [only] = offers;
  if (offers.length === 1 && only) {
    return only.kind === 'program'
      ? `${only.name} ${only.version} is available.`
      : `The Redlines skill for ${only.name} can be updated.`;
  }
  return `Updates are available for ${listOf(offers)}.`;
}

/** What is said once updates are done. */
export function doneText(
  done: readonly Offer[],
  failed: readonly { offer: Offer; why: string }[],
): string {
  const parts: string[] = [];
  if (done.length > 0) parts.push(`Updated ${listOf(done)}.`);
  for (const { offer, why } of failed) {
    const what = offer.kind === 'program' ? offer.name : `the Redlines skill for ${offer.name}`;
    parts.push(`Couldn’t update ${what}${why ? `: ${why}` : '.'}`);
  }
  return parts.join(' ');
}

export interface AgentUpdatesDeps {
  host: UpdateHost;
  notifications: Notifications;
  /** Whether an agent is at work in any window: nothing comes then, and nothing is done. */
  busy(): boolean;
  /** Keep agents' programs and the Redlines skill up to date: on, the app does the updates. */
  automatic(): boolean;
  /** Called after an update changed a program: the other windows look at the agents again. */
  changed?(): void;
  now?: () => number;
  store?: UpdateStore;
  /** Waits, in milliseconds; a test makes it short. */
  wait?: (ms: number) => Promise<void>;
  /** A name for this window, which tells its claim from another's. */
  token?: string;
}

export interface AgentUpdates {
  /** Looks, if a look is due and nothing is at work, and does or says what it finds. */
  tick(): Promise<void>;
  /** What can be updated, as the last look found, in every window. */
  offers(): readonly Offer[];
  /** Updates what the offers name (the palette's commands), and says how it went. */
  apply(offers: readonly Offer[]): Promise<void>;
  /** Starts asking, now and then; returns a function that stops it. */
  start(): () => void;
}

export function createAgentUpdates(deps: AgentUpdatesDeps): AgentUpdates {
  const { host, notifications } = deps;
  const now = deps.now ?? (() => Date.now());
  const store = deps.store ?? pageStore;
  const wait =
    deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const token = deps.token ?? `${Math.random().toString(36).slice(2)}${now().toString(36)}`;

  const kept = (): Kept => parse(store.read());
  const save = (next: Kept) => store.write(JSON.stringify(next));

  /** What is on show, or waiting for nothing to be at work. */
  let card: Notification | null = null;
  let waiting: Offer[] = [];
  let working = false;

  const pass = (text: string) =>
    notifications.show({ key: KEY, kind: 'news', text, timeout: PASSING_MS });

  /** Takes updates away from what was found, once they are done. */
  const forgetOffers = (done: readonly Offer[]) => {
    const was = kept();
    const gone = new Set(done.map(keyOf));
    save({ ...was, offers: was.offers.filter((offer) => !gone.has(keyOf(offer))) });
  };

  /** Updates each, one after the other, and says how it went: what is done, and what failed. */
  async function run(offers: readonly Offer[]): Promise<void> {
    if (working) return;
    working = true;
    const done: Offer[] = [];
    const failed: { offer: Offer; why: string }[] = [];
    try {
      // The programs first: the skill is the app's own, and needs nothing of them.
      for (const offer of [...offers].sort((a, b) =>
        a.kind === b.kind ? 0 : a.kind === 'program' ? -1 : 1,
      )) {
        try {
          if (offer.kind === 'program') {
            const result = await host.update(offer.id);
            if (result.ok) done.push(offer);
            else failed.push({ offer, why: result.message });
          } else {
            await host.skill.install(offer.id);
            done.push(offer);
          }
        } catch (error) {
          failed.push({ offer, why: error instanceof Error ? error.message : String(error) });
        }
      }
    } finally {
      working = false;
    }
    forgetOffers(done);
    if (done.some((offer) => offer.kind === 'program')) deps.changed?.();
    pass(doneText(done, failed));
  }

  /** The card: what can be updated, with Update and Not Now. It never takes the focus. */
  function present(offers: Offer[]): void {
    card?.close();
    const shown = offers;
    card = notifications.show({
      key: KEY,
      kind: 'ask',
      text: offerText(shown),
      action: {
        label: 'Update',
        run: (current) => {
          current.setBusy(true);
          void run(shown).finally(() => {
            current.close();
            if (card === current) card = null;
          });
        },
      },
      dismissLabel: 'Not Now',
      onDismiss: () => {
        // That version stays quiet until a newer one is out.
        const was = kept();
        const quiet = { ...was.quiet };
        for (const offer of shown) quiet[keyOf(offer)] = offer.version;
        save({ ...was, quiet });
        card = null;
      },
    });
  }

  /** Whether the person put this offer away, for this version. */
  const quieted = (offer: Offer, quiet: Record<string, string>) =>
    quiet[keyOf(offer)] === offer.version;

  /** What can be updated now, from the host. A look that fails (offline) finds nothing. */
  async function look(): Promise<Offer[]> {
    const found: Offer[] = [];
    for (const agent of host.agents) {
      let version: string | undefined;
      try {
        version = await agent.installed();
      } catch {
        continue;
      }
      // An agent that isn't there has nothing to update, nor a skill to say anything of.
      if (version === undefined) continue;
      try {
        const latest = await host.latest(agent.id, false);
        if (isNewer(latest, version)) {
          found.push({
            kind: 'program',
            id: agent.id,
            name: agent.program ?? agent.name,
            version: latest,
            unasked: true,
          });
        }
      } catch {
        // Offline, or the registry didn't answer: the program is left as it is, with no word of it.
      }
      try {
        const skill = await host.skill.status(agent.id);
        // Only a copy older than the app's: one that is missing is for Preferences to offer, and a
        // newer one or one that isn't the skill's is left as it is.
        if (skill.state === 'older') {
          found.push({
            kind: 'skill',
            id: agent.id,
            name: agent.name,
            // What Not Now puts away: the app's copy, so that a newer one is news of its own.
            version: String(skill.current ?? ''),
            // A copy with no version was made by hand: it is offered, and never replaced unasked.
            unasked: typeof skill.version === 'number',
          });
        }
      } catch {
        // The skill's folder couldn't be looked at: nothing is said of it.
      }
    }
    return found;
  }

  /** Whether this window's claim to look is the one that stands. */
  async function claim(): Promise<boolean> {
    const was = kept();
    if (now() - was.checkedAt < DAY_MS) return false;
    save({ ...was, checkedAt: now(), by: token });
    await wait(CLAIM_MS);
    return kept().by === token;
  }

  /** Says what was found, or does it, as the person asked the app to; or holds it for later. */
  async function deal(offers: Offer[]): Promise<void> {
    const quiet = kept().quiet;
    const fresh = offers.filter((offer) => !quieted(offer, quiet));
    waiting = fresh;
    await flush();
  }

  /** What is waiting goes on when nothing is at work. */
  async function flush(): Promise<void> {
    if (waiting.length === 0 || deps.busy() || working) return;
    if (deps.automatic()) {
      // Only what the app may do unasked; the rest is said, as it is without the setting.
      const mine = waiting.filter((offer) => offer.unasked);
      const rest = waiting.filter((offer) => !offer.unasked);
      waiting = [];
      if (mine.length > 0) await run(mine);
      if (rest.length > 0) present(rest);
      return;
    }
    const offers = waiting;
    waiting = [];
    present(offers);
  }

  async function tick(): Promise<void> {
    // What a look found and was held for a run to end goes on first.
    await flush();
    if (deps.busy() || working) return;
    if (!(await claim())) return;
    const offers = await look();
    save({ ...kept(), offers });
    await deal(offers);
  }

  return {
    tick,
    offers: () => kept().offers,
    apply: (offers) => run(offers),
    start() {
      const first = setTimeout(() => void tick(), FIRST_MS);
      const every = setInterval(() => void tick(), TICK_MS);
      return () => {
        clearTimeout(first);
        clearInterval(every);
      };
    },
  };
}
