// One agent that Redlines runs itself (Claude Code, Codex), as the Agents pane keeps it (#1382): the
// state of its program, and the next step as a button (Update, Sign In, or the command that
// installs it, and Check Again always), its handle, its model and its skill. The list shows a row
// from `summary()`; the rows of its sheet are `body`. The host runs the update and the sign-in,
// each its own fixed command; the card only asks, can stop them, and looks again when one ends.

import type { AgentState } from '@redlines/plugin-api';
import { handleField } from './handle-field.ts';
import { handleOf } from './handles.ts';
import { modelField } from './model-field.ts';
import { button, el, reasonOf, row, spinner } from './pane-dom.ts';
import type { AgentsPaneDeps, PaneAgent, SetupResult } from './pane-types.ts';
import { skillControls } from './skill-controls.ts';
import { isNewer } from './versions.ts';

/** What the row's first line says of an agent. */
export function statusOf(state: AgentState): string {
  if (!state.found) return state.unchecked === true ? 'Couldn’t check' : 'Not installed';
  if (state.signedIn) return 'Signed in';
  if (state.reason === 'signed-out') return 'Signed out';
  // Sign-in is reported once the program has been asked, and only as it said.
  if (state.account === undefined) return 'Needs an update';
  return `Needs an update · ${state.account === 'signed-in' ? 'signed in' : 'signed out'}`;
}

/** What a row says while an update or a sign-in runs. */
const DOING = { update: 'Updating…', 'sign-in': 'Signing in…' } as const;

/** How a state chip is drawn: a dot for an agent that is ready, a ring for one that needs a step. */
export type ChipKind = 'ready' | 'attention' | 'busy';

/** The chip of an agent in the list: what is the matter, in a word or two. */
export function chipOf(state: AgentState | null, shown?: string): { text: string; kind: ChipKind } {
  if (shown !== undefined) return { text: shown, kind: 'busy' };
  if (state === null) return { text: 'Couldn’t check', kind: 'attention' };
  if (!state.found) {
    return {
      text: state.unchecked === true ? 'Couldn’t check' : 'Not installed',
      kind: 'attention',
    };
  }
  if (state.signedIn) return { text: 'Ready', kind: 'ready' };
  if (state.reason === 'signed-out') return { text: 'Not signed in', kind: 'attention' };
  return { text: 'Needs an update', kind: 'attention' };
}

/** What the list says of the agent now. */
export interface CardSummary {
  chip: string;
  kind: ChipKind;
  /** The version found, when there is one. */
  version: string | undefined;
  /** The program's path, when it is found. */
  path: string | undefined;
  /** What to type to install it, while it isn't found. */
  install: string | undefined;
  /** Whether it was found at all, which is not known until it has been looked for. */
  found: boolean | null;
  /** Ready: found and signed in. */
  ready: boolean;
}

/** One agent's card, and how the pane drives it. */
export interface AgentCard {
  /** The rows of the sheet. */
  body: HTMLElement;
  /** What the sheet's header says of what the agent runs on, and its version. */
  runsOn(): string;
  summary(): CardSummary;
  /**
   * Asks the program again, `fresh` when the host keeps an answer. `updated` is an update that
   * just ended well, `failed` one or a sign-in that just failed, whose words stay, and `viaFocus` a
   * look made because the window came back to the front.
   */
  check(
    fresh: boolean,
    options?: { updated?: SetupResult; failed?: true; viaFocus?: boolean },
  ): void;
  /** Draws the card for the first time: looks, or follows what is under way already. */
  start(): void;
  /** Whether an update or a sign-in is under way. */
  busy(): boolean;
  /**
   * Starts the agent's own sign-in, as its Sign In does, once the card has found it signed out: at
   * once when it knows, else when the look under way ends (a failed run's Sign In…, #1878). An
   * agent that is signed in, or can't be signed in from here, is left as it is.
   */
  signIn(): void;
  /** Draws the Ask row again, after the default agent changed. */
  syncDefault(): void;
  /** The Redlines skill's folder and state, for Advanced: set once it has been looked at. */
  skillFolder(): string | undefined;
}

/** What a card needs of the pane around it. */
export interface CardLinks {
  alive: () => boolean;
  waiting: Set<string>;
  /** The handles every agent has now, by id. */
  taken: () => Promise<Record<string, string>>;
  /** The state was looked at: the pane lists the agent as set up, or not. */
  looked: (found: boolean) => void;
  /** The handle changed. */
  renamed: () => void;
  /** What was drawn changed: the list shows the new summary. */
  changed: () => void;
  /** Whether Ask and the chat go to this agent when none is named, and a way to say so. */
  isDefault: () => boolean;
  makeDefault: (on: boolean) => void;
}

/** Makes a card for `agent`. */
export function agentCard(agent: PaneAgent, deps: AgentsPaneDeps, links: CardLinks): AgentCard {
  const { alive, waiting } = links;
  const status = el('span', 'rl-pref-status', 'Checking…');
  status.setAttribute('role', 'status');
  const help = el('div', 'rl-pref-note');
  const install = el('div', 'rl-pref-inline rl-pref-actions');
  const actions = el('div', 'rl-pref-inline rl-pref-actions');
  const said = el('div', 'rl-pref-note rl-pref-failure');
  said.setAttribute('role', 'status');
  // The Redlines skill, which teaches the agent what a Redlines file is: its state, the button
  // that installs it, and what installing said.
  const skillRow = el('div');
  const skillSection = row('Redlines skill', skillRow);
  const skillUi = skillControls({
    agent,
    alive,
    showGeneral: () => deps.showGeneral?.(),
    canGeneral: deps.showGeneral !== undefined,
    fallbackFocus: () => actions.querySelector('button'),
    // The row is there only while it has something to say: an agent that isn't found has no skill.
    changed: () => {
      const says = skillUi.nodes.some(
        (node) => node.textContent !== '' || node.childElementCount > 0,
      );
      if (says && !skillSection.isConnected) body.append(skillSection);
      else if (!says && skillSection.isConnected) skillSection.remove();
      // Advanced lists where the skill is.
      links.changed();
    },
  });
  skillRow.append(...skillUi.nodes);

  // Account: the state, then the buttons of the next step, with what to do about it under them.
  const account = el('div', 'rl-pref-account');
  account.append(status, actions);
  const accountNote = el('div');
  accountNote.append(install, help, said);
  const body = el('div', 'rl-pref-sheet-rows');
  body.append(row('Account', account, accountNote));

  body.append(
    row(
      'Handle',
      handleField(agent.id, agent.name, {
        handles: () => deps.settings().agentHandles,
        save: (agentHandles) => {
          deps.update({ agentHandles });
          links.renamed();
        },
        taken: links.taken,
        alive,
      }),
    ),
  );
  if (agent.models?.length) {
    body.append(
      row(
        'Model',
        modelField(agent.name, {
          models: agent.models,
          chosen: () => deps.settings().agentModels?.[agent.id],
          save: (model) => {
            const rest = { ...deps.settings().agentModels };
            if (model === undefined) delete rest[agent.id];
            else rest[agent.id] = model;
            deps.update({ agentModels: rest });
            links.changed();
          },
        }),
        el('div', 'rl-pref-note', 'Used for Ask and for mentions.'),
      ),
    );
  }

  // Ask: this agent answers an Ask that names none (#528), which one agent does at a time.
  const asks = el('input');
  asks.type = 'checkbox';
  asks.dataset['defaultAgent'] = agent.id;
  asks.setAttribute('aria-label', `Use ${agent.name} when no agent is named`);
  const asksLabel = el('label', 'rl-pref-choice');
  asksLabel.append(asks, ' Use when no agent is named');
  asks.addEventListener('change', () => links.makeDefault(asks.checked));
  body.append(row('Ask', asksLabel));

  /** The latest question asked, so that an older answer never draws over a newer one. */
  let asked = 0;
  /** An update or a sign-in is under way: nothing else is started meanwhile. */
  let activity: 'update' | 'sign-in' | null = null;
  /** A sign-in was asked for before the card knew whether the agent is signed out (#1878). */
  let signInWanted = false;
  let last: AgentState | null = null;
  /** What the last look that ended found, which stays while the next look is under way. */
  let settled: AgentState | null = null;
  /** What the status says while something is happening, and none otherwise. */
  let shownNow: string | undefined = 'Checking…';
  /** A version newer than the one installed, when the host found one (#527). */
  let newer: string | undefined;
  /** The update that failed last has a log, which Show Log opens (#1889). */
  let failedWithLog = false;

  /** A button of the card, which waits while the card says something is happening (`busy`). */
  const make = (text: string, label: string, run: () => void, busy: boolean) => {
    const made = button(text, label);
    made.disabled = busy;
    made.addEventListener('click', () => run());
    return made;
  };

  const draw = (state: AgentState | null, shown?: string) => {
    last = state;
    shownNow = shown;
    // While an update runs, the chip and the button say so (#1889), and the line keeps its state.
    status.textContent =
      activity === 'update' && state !== null
        ? statusOf(state)
        : (shown ?? (state === null ? 'Couldn’t check' : statusOf(state)));
    const tooOld = state?.found === true && !state.signedIn && state.reason === 'too-old';
    const signedOut = state?.found === true && !state.signedIn && state.reason === 'signed-out';
    // A newer version is kept through a look, so that the button doesn't come and go.
    const behind = newer !== undefined && (state === null || state.found);
    const canUpdate = (tooOld || behind) && agent.update !== undefined;
    const canSignIn = signedOut && agent.signIn !== undefined;
    // The button says what to do, so help that told the person what to type is left out.
    help.textContent = canSignIn ? '' : (state?.help ?? '');
    // Update is offered for a program that is behind, and says which version is out.
    if (behind && !tooOld && !canSignIn && shown === undefined) {
      help.textContent = `Version ${newer} is available.`;
    }
    if (activity === 'sign-in') help.textContent = 'Finish in your browser.';
    const command = state !== null && !state.found ? state.install : undefined;
    // While the card says something is happening, its buttons wait.
    const busy = shown !== undefined;
    install.replaceChildren();
    if (command !== undefined) {
      const code = el('code', 'rl-pref-code', command);
      install.append(code);
      if (deps.copy) {
        // What is installed and updated is the program (#1870): Claude Code.
        const label = `Copy the command that installs ${agent.program ?? agent.name}`;
        install.append(make('Copy', label, () => copy(command), busy));
      }
    }
    actions.replaceChildren();
    // While an update runs, its button says so (#1889): a spinner and Updating…, waiting. Both
    // name the program, which is what is updated.
    const program = agent.program ?? agent.name;
    if (activity === 'update') {
      const running = make('Updating…', `Updating ${program}`, () => {}, true);
      running.prepend(spinner());
      actions.append(running);
    } else if (canUpdate) {
      actions.append(make('Update', `Update ${program}`, () => updateIt(), busy));
    }
    if (canSignIn) {
      actions.append(make('Sign In', `Sign in to ${agent.name}`, () => signInIt(), busy));
    }
    actions.append(make('Check Again', `Check ${agent.name} again`, () => check(true), busy));
    if (failedWithLog && activity === null) {
      const label = `Show the log of the update of ${program}`;
      actions.append(make('Show Log', label, () => showLog(), busy));
    }
    // What is under way can be stopped, which a login the person walked away from needs.
    if (activity !== null && agent.stop) {
      const what = activity === 'update' ? 'update' : 'sign-in';
      actions.append(make('Cancel', `Cancel the ${what} of ${agent.name}`, () => stopIt(), false));
    }
    links.changed();
  };

  const check: AgentCard['check'] = (fresh, options) => {
    // An update or a sign-in is what the card is about; it looks again by itself when it ends.
    if (activity !== null) return;
    const mine = ++asked;
    draw(null, 'Checking…');
    void Promise.resolve()
      .then(() => (fresh ? agent.detect(true) : agent.detect()))
      .then(
        (state): AgentState | null => state ?? null,
        (): null => null,
      )
      .then((state) => {
        if (!alive() || mine !== asked || activity !== null) return;
        settled = state;
        draw(state);
        if (signInWanted) {
          signInWanted = false;
          if (signsIn(state)) signInIt();
        }
        lookForNewer(state, mine, fresh);
        links.looked(state?.found === true && state.signedIn);
        skillUi.look(state?.found === true);
        const ready = state?.found === true && state.signedIn;
        // What failed before is no longer so, but for an update that just failed: a program that
        // still works is ready all the same, and the failure is what there is to say (#1889).
        if (ready) {
          waiting.delete(agent.id);
          if (!options?.failed) {
            said.textContent = '';
            if (failedWithLog) {
              failedWithLog = false;
              draw(state);
            }
          }
        } else if (options?.viaFocus) {
          waiting.delete(agent.id);
        }
        // An update that ran and left the program as old as it was says what it said, as there
        // is nothing else to tell why: a package manager's list may lag the version needed.
        if (options?.updated && state?.found && !state.signedIn && state.reason === 'too-old') {
          // The version is the program's, and a name before it would read as a model (#1870).
          const was = state.version === undefined ? agent.name : `version ${state.version}`;
          const words = options.updated.message;
          said.textContent = `The update ran, but ${was} is still too old.${words ? ` It said: ${words}` : ''}`;
        } else if (options?.updated && state?.found && state.version !== undefined) {
          // It ends with the version it came to (#1889), or, where a newer one is out still (a
          // package manager's list can lag), says it didn't come to it, in its own words.
          const words = options.updated.message;
          said.textContent =
            newer !== undefined && isNewer(newer, state.version)
              ? `The update ran, but version ${state.version} is still installed.${words ? ` It said: ${words}` : ''}`
              : `Updated to version ${state.version}.`;
        }
      });
  };

  /**
   * Asks for the newest version, once the program is found and says its version: Update shows only
   * when it is newer. A look that fails (offline) leaves things as they are, with no word of it.
   */
  const lookForNewer = (state: AgentState | null, mine: number, fresh: boolean) => {
    if (!agent.latest || state?.found !== true || state.version === undefined) {
      newer = undefined;
      return;
    }
    const installed = state.version;
    let asking: Promise<string>;
    try {
      asking = agent.latest(fresh);
    } catch {
      newer = undefined;
      return;
    }
    const settle = (version: string | undefined) => {
      if (!alive() || mine !== asked || activity !== null) return;
      newer = version !== undefined && isNewer(version, installed) ? version : undefined;
      draw(last);
    };
    asking.then(settle, () => settle(undefined));
  };

  const copy = (text: string) => {
    void deps.copy?.(text).then(
      () => {
        if (!alive()) return;
        const made = [...install.querySelectorAll('button')].find((b) => b.textContent === 'Copy');
        if (made) made.textContent = 'Copied';
      },
      () => {
        if (alive()) said.textContent = 'Couldn’t copy the command.';
      },
    );
  };

  /**
   * Follows an update or a sign-in, as the host runs it, to its end: says how it ended, and looks
   * again. A login that failed at once wants a terminal, and gets one; an update that failed at
   * once doesn't. One the person stopped says nothing.
   */
  const follow = async (doing: 'update' | 'sign-in', started: Promise<SetupResult>) => {
    activity = doing;
    said.textContent = '';
    failedWithLog = false;
    draw(last, DOING[doing]);
    let note = '';
    let finished: SetupResult | undefined;
    try {
      finished = await started;
      if (finished.stopped === true) {
        note = '';
      } else if (!finished.ok) {
        failedWithLog = doing === 'update' && finished.log === true;
        note =
          doing === 'sign-in' && finished.needsTerminal && agent.signInInTerminal
            ? await openTerminal()
            : finished.detail !== undefined
              ? // A failure the host said in plain words (#1889); its own line goes under it.
                `The update didn’t finish. ${finished.message}`.trim()
              : `${doing === 'update' ? 'The update didn’t finish' : 'Sign-in didn’t finish'}: ${finished.message}`;
      }
    } catch (error) {
      note = reasonOf(error);
    }
    if (!alive()) return;
    activity = null;
    said.textContent = note;
    // The program's own words, small, for a bug report: text, never markup.
    if (note !== '' && finished?.detail) said.append(el('span', 'rl-pref-detail', finished.detail));
    check(
      true,
      finished?.ok === true && doing === 'update'
        ? { updated: finished }
        : note !== ''
          ? { failed: true }
          : undefined,
    );
  };

  /** A login that wants a terminal gets one, with its command, and the pane waits for the person. */
  const openTerminal = async (): Promise<string> => {
    await agent.signInInTerminal?.();
    waiting.add(agent.id);
    return 'Sign-in needs a terminal, so Redlines opened one. Finish there, then come back here.';
  };

  const begin = (doing: 'update' | 'sign-in', running: () => Promise<SetupResult>) => {
    if (activity !== null) return;
    // Asked of the host from here, so that it is the host's, and so is still going if the pane is
    // drawn again before it ends.
    let started: Promise<SetupResult>;
    try {
      started = running();
    } catch (error) {
      started = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    void follow(doing, started);
  };
  /** Whether the agent is signed out and can be signed in from here. */
  const signsIn = (state: AgentState | null) =>
    state?.found === true &&
    !state.signedIn &&
    state.reason === 'signed-out' &&
    agent.signIn !== undefined;
  const updateIt = () => begin('update', () => agent.update!());
  const signInIt = () => begin('sign-in', () => agent.signIn!());
  const showLog = () => {
    void deps.openLogs().catch(() => {
      if (alive()) said.textContent = 'Couldn’t open the logs.';
    });
  };
  const stopIt = () => {
    const stopped = (error?: unknown) => {
      if (error !== undefined && alive()) said.textContent = 'Couldn’t stop it.';
    };
    try {
      void Promise.resolve(agent.stop?.()).catch((error: unknown) => stopped(error ?? 'no'));
    } catch (error) {
      stopped(error ?? 'no');
    }
  };

  const syncDefault = () => {
    asks.checked = links.isDefault();
  };

  // Drawn once, so that the card says something before the first look answers.
  draw(null, 'Checking…');

  return {
    body,
    runsOn: () =>
      [
        settled?.found === false ? 'Not found on this Mac' : 'Runs on this Mac',
        settled?.found && settled.version ? `Version ${settled.version}` : undefined,
      ]
        .filter((part) => part !== undefined)
        .join(' · '),
    summary: () => {
      const chip = chipOf(last, shownNow);
      return {
        chip: chip.text,
        kind: chip.kind,
        version: settled?.found === true ? settled.version : undefined,
        path: settled?.found === true ? settled.path : undefined,
        install: settled !== null && !settled.found ? settled.install : undefined,
        found: settled === null ? null : settled.found,
        ready: settled?.found === true && settled.signedIn,
      };
    },
    check,
    busy: () => activity !== null,
    signIn() {
      if (activity !== null) return;
      if (settled !== null && last === settled && signsIn(settled)) signInIt();
      else signInWanted = true;
    },
    start() {
      const going = agent.running?.();
      if (going) void follow(going.doing, going.ended);
      else check(false);
    },
    syncDefault,
    skillFolder: () => skillUi.folder(),
  };
}

/** The handle an agent is shown with in the list: `@claude`. */
export function handleLabel(id: string, deps: AgentsPaneDeps): string {
  return `@${handleOf(id, deps.settings().agentHandles)}`;
}
