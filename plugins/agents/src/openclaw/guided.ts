// The guided OpenClaw agents in Preferences › Agents: the agents the person connected, as a model
// the pane lists (a row each) and shows in a sheet (the agent's card of the design's screen 7),
// and the setup that adds one, a window of its own (sheet.ts is what it shows;
// apps/desktop/src/openclaw-setup/main.ts). A card shows who the agent writes as, what it may do
// (the level), which folders its tools reach, when it was last used, and whether it is connected;
// every control changes the connection through the host, which asks the person before it gives an
// agent more.

import { LEVELS, type OpenClawChange, type OpenClawConnection } from './connection.ts';
import { failure } from './failures.ts';
import { connectionLine, failureOf, type NodeStatus } from './node.ts';

export interface GuidedDeps {
  connections: {
    list(): Promise<OpenClawConnection[]>;
    change(handle: string, change: OpenClawChange): Promise<OpenClawConnection[]>;
    remove(handle: string): Promise<unknown>;
  };
  node: {
    /** Connects with the token kept, when the code is null. */
    connect(handle: string, setupCode: string | null): Promise<void>;
    status(handle: string): Promise<NodeStatus | null>;
    stop(handle: string): Promise<void>;
  };
  /** The folder panel: a whole path, or null when the person cancels. */
  chooseFolder(): Promise<string | null>;
  /** Opens the setup, in a window of its own (it is one window: a second call shows the first). */
  openSetup(): void;
  /**
   * Asks the agent to fix a typo in a practice note through the connection. Absent where the app
   * can't yet.
   */
  test?: {
    run(handle: string): Promise<{ answered: boolean; usedTools: boolean; line: string }>;
  };
  /** Waits, in milliseconds; the tests make them short. */
  poll?: { node?: number };
}

interface GuidedOptions {
  alive(): boolean;
}

/** The guided connections, as the pane lists them and shows one in a sheet. */
export interface GuidedModel {
  /** The connections as they were last looked at. */
  list(): readonly OpenClawConnection[];
  /** Whether a connection is connected, as it was last looked at; none until it has been. */
  status(handle: string): NodeStatus | null;
  /** A connection's card, drawn now: its sheet draws it again when the model says something changed. */
  card(connection: OpenClawConnection): HTMLElement;
  /** Called whenever the list, a status or what a card shows changes. */
  subscribe(listener: () => void): void;
  /** Opens the setup; a refusal is said in `problem`. */
  openSetup(): void;
  /** A line for what went wrong in a change, which the pane puts where it is seen. */
  problem: HTMLElement;
  /** Stops looking, once the pane is gone. */
  stop(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, onClick: () => void, aria?: string): HTMLButtonElement {
  const node = el('button', 'rl-pref-button', label);
  node.type = 'button';
  if (aria) node.setAttribute('aria-label', aria);
  node.addEventListener('click', onClick);
  return node;
}

/** "just now", "5 minutes ago", or the day, for a time in seconds since the epoch. */
function ago(seconds: number, now: number = Date.now()): string {
  const passed = Math.max(0, Math.round(now / 1000 - seconds));
  if (passed < 60) return 'just now';
  if (passed < 3600) {
    const minutes = Math.round(passed / 60);
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }
  if (passed < 86400) {
    const hours = Math.round(passed / 3600);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** The last part of a path, for a chip: `/Users/ada/Documents/Work` is `Work`. */
function folderName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.at(-1) ?? path;
}

/** Where the agent's computer is: "on studio-mini, over Tailscale", or on this Mac. */
function whereIs(connection: OpenClawConnection): string {
  if (connection.computer === 'this Mac') return 'on this Mac';
  return `on ${connection.computer}, over Tailscale`;
}

export function guidedModel(deps: GuidedDeps, options: GuidedOptions): GuidedModel {
  const listeners: (() => void)[] = [];
  const notify = () => {
    if (alive()) for (const listener of listeners) listener();
  };
  const problem = el('div', 'rl-pref-note rl-pref-failure');
  problem.setAttribute('role', 'status');
  let list: OpenClawConnection[] = [];
  let statuses = new Map<string, NodeStatus | null>();
  let removing: string | null = null;
  const alive = () => options.alive();

  const say = (error: unknown) => {
    problem.textContent = error instanceof Error ? error.message : String(error);
  };

  const apply = (next: OpenClawConnection[]) => {
    list = next;
    notify();
  };

  const change = (handle: string, edit: OpenClawChange) => {
    problem.textContent = '';
    void deps.connections.change(handle, edit).then(apply, say);
  };

  function card(connection: OpenClawConnection): HTMLElement {
    const box = el('div', 'rl-oc-card');
    box.dataset['agent'] = connection.handle;
    const status = statuses.get(connection.handle) ?? null;

    const head = el('div', 'rl-oc-line');
    const avatar = el('span', 'rl-oc-avatar', connection.name.slice(0, 1).toUpperCase());
    avatar.setAttribute('aria-hidden', 'true');
    const title = el('div', 'rl-oc-row-text');
    title.append(
      el('b', undefined, connection.name),
      el('span', 'rl-oc-small', ` ${whereIs(connection)}`),
    );
    head.append(avatar, title, el('span', 'rl-oc-small rl-oc-state', connectionLine(status)));
    box.append(head);

    const writes = el('div', 'rl-oc-line');
    writes.append(
      el('span', 'rl-oc-label', 'Writes as'),
      el('span', 'rl-oc-chip', connection.handle),
    );
    box.append(writes);

    const level = el('div', 'rl-oc-line');
    const seg = el('div', 'rl-oc-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', `What ${connection.name} may do`);
    for (const { level: value, label, hint } of LEVELS) {
      const on = connection.level === value;
      const choice = el('button', `rl-oc-seg-choice${on ? ' rl-oc-seg-on' : ''}`, label);
      choice.type = 'button';
      choice.title = hint;
      choice.setAttribute('role', 'radio');
      choice.setAttribute('aria-checked', String(on));
      // Edit is held back until a later version: shown, and not chosen.
      choice.disabled = value === 'edit';
      choice.addEventListener('click', () => {
        if (!on) change(connection.handle, { level: value });
      });
      seg.append(choice);
    }
    level.append(el('span', 'rl-oc-label', 'Level'), seg);
    box.append(level);

    const folders = el('div', 'rl-oc-line rl-oc-wrap');
    folders.append(el('span', 'rl-oc-label', 'Folders'));
    if (connection.folders.length === 0) {
      folders.append(el('span', 'rl-oc-small', 'Only the document you ask from'));
    }
    for (const folder of connection.folders) {
      const chip = el('span', 'rl-oc-chip');
      chip.title = folder;
      chip.append(folderName(folder));
      const drop = el('button', 'rl-oc-chip-x', '×');
      drop.type = 'button';
      drop.setAttribute(
        'aria-label',
        `Remove ${folderName(folder)} from ${connection.name}’s folders`,
      );
      drop.addEventListener('click', () =>
        change(connection.handle, {
          folders: connection.folders.filter((other) => other !== folder),
        }),
      );
      chip.append(drop);
      folders.append(chip);
    }
    folders.append(
      button(
        'Add…',
        () => {
          problem.textContent = '';
          void deps.chooseFolder().then((picked) => {
            if (picked && !connection.folders.includes(picked)) {
              change(connection.handle, { folders: [...connection.folders, picked] });
            }
          }, say);
        },
        `Add a folder for ${connection.name}`,
      ),
    );
    box.append(folders);

    const used = el('div', 'rl-oc-line');
    used.append(
      el('span', 'rl-oc-label', 'Last used'),
      el('span', 'rl-oc-small', connection.last_used ? ago(connection.last_used) : 'Not yet'),
      el('span', 'rl-oc-grow'),
    );
    if (deps.test) {
      used.append(
        button('Test again', () => {
          problem.textContent = '';
          void deps.test?.run(connection.handle).then((result) => {
            problem.textContent = result.answered
              ? `${connection.name} answered: ${result.line}`
              : `${connection.name} didn’t answer.`;
          }, say);
        }),
      );
    }
    if (removing === connection.handle) {
      used.append(
        button(
          'Remove',
          () => {
            removing = null;
            void deps.node.stop(connection.handle).catch(() => {});
            void deps.connections
              .remove(connection.handle)
              .then((next) => apply(next as OpenClawConnection[]), say);
          },
          `Remove ${connection.name} for good`,
        ),
        button('Keep', () => {
          removing = null;
          notify();
        }),
      );
    } else {
      used.append(
        button(
          'Remove…',
          () => {
            removing = connection.handle;
            notify();
          },
          `Remove ${connection.name}`,
        ),
      );
    }
    box.append(used);
    if (removing === connection.handle) {
      box.append(
        el(
          'p',
          'rl-oc-small',
          `Redlines forgets the connection and what it was given. What ${connection.name} wrote stays in your documents, in its name.`,
        ),
      );
    }

    const problemId = status ? failureOf(status) : null;
    if (problemId) {
      const found = failure(problemId.id, {
        agent: connection.name,
        computer: connection.computer,
      });
      const fail = el('div', 'rl-oc-fail');
      fail.dataset['failure'] = problemId.id;
      fail.append(el('b', undefined, found.title), el('p', undefined, found.body));
      fail.append(
        button('Reconnect', () => {
          void deps.node.connect(connection.handle, null).catch(say);
        }),
      );
      if (problemId.detail) {
        const more = el('details', 'rl-oc-details');
        more.append(el('summary', undefined, 'Details'), el('p', 'rl-oc-small', problemId.detail));
        fail.append(more);
      }
      box.append(fail);
    }

    box.append(
      el(
        'p',
        'rl-oc-small',
        `Redlines limits what ${connection.name} does in your documents, not what ${connection.name} does elsewhere.`,
      ),
    );
    return box;
  }

  const openSetup = () => {
    problem.textContent = '';
    try {
      deps.openSetup();
    } catch (error) {
      say(error);
    }
  };

  async function refresh(): Promise<void> {
    try {
      const next = await deps.connections.list();
      const asked = await Promise.all(
        next.map(
          async (connection) =>
            [
              connection.handle,
              await deps.node.status(connection.handle).catch(() => null),
            ] as const,
        ),
      );
      if (!alive()) return;
      const before = JSON.stringify([list, [...statuses]]);
      statuses = new Map(asked);
      list = next;
      // Said only when something changed: a card the person is using keeps its focus.
      if (JSON.stringify([list, [...statuses]]) !== before || !looked) notify();
      looked = true;
    } catch (error) {
      if (alive()) say(error);
    }
  }

  // Where each connection is, looked at again every few seconds while the pane is open: a
  // connection made in the setup window shows here when it is made.
  const every = deps.poll?.node ?? 3000;
  let looked = false;
  const timer = setInterval(
    () => {
      if (!alive()) clearInterval(timer);
      else void refresh();
    },
    Math.max(every, 1000),
  );

  void refresh();
  return {
    list: () => list,
    status: (handle) => statuses.get(handle) ?? null,
    card,
    subscribe: (listener) => void listeners.push(listener),
    openSetup,
    problem,
    stop: () => clearInterval(timer),
  };
}
