// The Agents pane of Preferences (design §8.6, #1382): one list of the agents, a row each with its
// state and its model, and a sheet for each row with that agent's details (sign in or update, its
// handle, its model, its skill); then what agents may do (what they may read, the web, the answers
// remembered for folders), and Advanced, folded: the logs, where each program is, what installs
// one that isn't there, and the skill files. Add Agent… offers the kinds of agent there are.
// The window it draws in is the app's; this knows only the rows, and takes what it needs from
// `deps`.
// Its classes are the Preferences window's (apps/desktop/src/preferences/preferences.css).

import { advancedSection } from './advanced-section.ts';
import { agentCard, handleLabel, type AgentCard } from './agent-card.ts';
import { agentIcon, iconOfAgent, type AgentIconName } from './agent-icons.ts';
import { addAgent, agentList, type ListRow } from './agent-list.ts';
import { mayDoSection } from './may-do-section.ts';
import { connectionLine } from './openclaw/node.ts';
import { guidedModel, type GuidedModel } from './openclaw/guided.ts';
import type { OpenClawConnection } from './openclaw/connection.ts';
import { isLocalGateway, openClawSection, type OpenClawAgent } from './openclaw-pane.ts';
import { button, el, reasonOf, row, textField, uniqueId } from './pane-dom.ts';
import { openPaneSheet } from './pane-sheet.ts';
import type { AgentsPaneDeps, OtherAgent } from './pane-types.ts';
import { ALL_AGENTS } from './reach.ts';
import { displayName, handleOf } from './handles.ts';
import type { ChipKind } from './agent-card.ts';

export type {
  AgentsPaneDeps,
  AgentsPaneSettings,
  OtherAgent,
  SetupResult,
  SetupUnderWay,
} from './pane-types.ts';
export type { PaneSkill, SkillInstalled, SkillState } from './skill-controls.ts';

/** What the sheet's header says of an agent, and what a row of the list says of it. */
interface Entry {
  /** Tells it from the others in the list. */
  key: string;
  /** The id Ask and the chat know it by, which the default agent is chosen by. */
  id: string;
  icon: AgentIconName;
  name: string;
  /** Whether Ask can go to it now: a program that is signed in, or an OpenClaw agent connected. */
  ready: () => boolean;
  /** Whether Ask can ever go to it: a connection that has no way to chat can't be the default. */
  canAsk: () => boolean;
  /** What a row says of it. */
  row: (isDefault: boolean) => ListRow;
  /** What its sheet says: the header's lines, the rows, and what is in the foot. */
  sheet: () => SheetSpec;
}

interface SheetSpec {
  subtitle: () => string;
  chip: () => { text: string; kind: ChipKind } | null;
  /** The rows of the sheet; a sheet that must change as the agent does draws them again. */
  body: (redraw: (listener: () => void) => void) => HTMLElement;
  note?: string;
  actions?: HTMLElement[];
}

/**
 * What the row of the agent Ask goes to when no agent is named says, under its model (#1887): a
 * word or two, which a narrow window never wraps.
 */
const DEFAULT_AGENT = 'Default agent';

/**
 * Draws the pane in `container`, after what it holds. Returns a function that stops late answers
 * from being drawn once the pane is gone.
 */
export function renderAgentsPane(container: HTMLElement, deps: AgentsPaneDeps): () => void {
  let alive = true;
  const names = new Map(deps.agents.map(({ id, name }) => [id, name]));
  /** What an agent is shown as: its handle, capitalized; an agent that isn't listed, as it is. */
  const shownName = (id: string) =>
    id === ALL_AGENTS
      ? 'All agents'
      : names.has(id)
        ? displayName(handleOf(id, deps.settings().agentHandles))
        : id;

  // A login that needed a terminal ends where the person finishes it, outside this window: coming
  // back to it, the pane looks again, once, for each agent that waits on that and has nothing
  // under way. One look that still finds it signed out is the last, until Check Again.
  const waiting = new Set<string>();
  const comeBack = () => {
    for (const { id, card } of providers) {
      if (waiting.has(id) && !card.busy()) card.check(true, { viaFocus: true });
    }
  };
  window.addEventListener('focus', comeBack);

  /** The handles every agent has now: Redlines' own, and the OpenClaw agents' names. */
  const takenHandles = async (): Promise<Record<string, string>> => {
    const taken: Record<string, string> = {};
    for (const { id } of deps.agents) taken[id] = handleOf(id, deps.settings().agentHandles);
    const others = deps.openclaw ? await deps.openclaw.list().catch(() => []) : [];
    for (const { id, name } of others) taken[id] = name.toLowerCase();
    return taken;
  };

  const main = el('div', 'rl-agents-main');
  container.append(main);

  /** Set once the pane is built: what the cards say before then isn't drawn. */
  let built = false;
  let sheet: { key: string; close: () => void; refresh: () => void } | null = null;
  const changed = () => {
    if (!built || !alive) return;
    redraw();
  };

  // ---- Redlines' own agents: a card each, which is the sheet's rows.
  const providers: { id: string; name: string; program: string; card: AgentCard }[] =
    deps.agents.map((agent) => {
      const card = agentCard(agent, deps, {
        alive: () => alive,
        waiting,
        taken: takenHandles,
        looked: () => changed(),
        renamed: () => changed(),
        changed,
        isDefault: () => defaultId() === agent.id,
        makeDefault: (on) => makeDefault(agent.id, on),
      });
      return { id: agent.id, name: agent.name, program: agent.program ?? agent.name, card };
    });

  // ---- The OpenClaw agents: those added by command, and those the guided setup connected.
  const openclaw = deps.openclaw
    ? openClawSection(deps.openclaw, {
        alive: () => alive,
        // What an agent was allowed isn't what another of its name is: Remove takes the answers.
        forgetAnswers: (agent) => {
          const consent = deps.settings().consent;
          const kept = Object.entries(consent).filter(([key]) => !key.startsWith(`${agent}|`));
          if (kept.length === Object.keys(consent).length) return;
          deps.update({ consent: Object.fromEntries(kept) });
          mayDo.drawRemembered();
        },
        handles: () => deps.agents.map(({ id }) => handleOf(id, deps.settings().agentHandles)),
        ...(deps.showGeneral ? { showGeneral: () => deps.showGeneral?.() } : {}),
      })
    : undefined;
  const guided: GuidedModel | undefined = deps.openclaw?.guided
    ? guidedModel(deps.openclaw.guided, { alive: () => alive })
    : undefined;
  const openclawIds = () => new Set((openclaw?.agents() ?? []).map(({ id }) => id));

  // ---- Who Ask goes to when no agent is named (#528): the agent the person chose, and without
  // a choice the first that is ready.
  const entries = (): Entry[] => [
    ...providers.map(({ id, name, card }) => providerEntry(id, name, card)),
    ...(openclaw?.agents() ?? []).map(commandEntry),
    ...(guided?.list() ?? []).map(connectionEntry),
  ];
  const defaultId = (): string | null => {
    const all = entries().filter((entry) => entry.canAsk());
    const chosen = deps.settings().defaultAgent;
    if (chosen && all.some(({ id }) => id === chosen)) return chosen;
    return all.find((entry) => entry.ready())?.id ?? null;
  };
  const makeDefault = (id: string, on: boolean) => {
    if (on) {
      deps.update({ defaultAgent: id });
    } else {
      // Ask goes to someone: unchecking hands it to the next agent that is ready, and the only
      // agent there is stays the default.
      const next = entries().find((entry) => entry.id !== id && entry.canAsk() && entry.ready());
      deps.update({ defaultAgent: next ? next.id : id });
    }
    for (const { card } of providers) card.syncDefault();
    redraw();
  };

  /** The row's Ask line: a checkbox, which a sheet of an agent that isn't Redlines' own draws. */
  const askRow = (id: string, name: string, enabled = true): HTMLElement => {
    const box = el('input');
    box.type = 'checkbox';
    box.dataset['defaultAgent'] = id;
    box.disabled = !enabled;
    box.setAttribute('aria-label', `Use ${name} when no agent is named`);
    box.checked = defaultId() === id;
    box.addEventListener('change', () => {
      makeDefault(id, box.checked);
      box.checked = defaultId() === id;
    });
    const label = el('label', 'rl-pref-choice');
    label.append(box, ' Use when no agent is named');
    return row(
      'Ask',
      label,
      enabled ? undefined : el('div', 'rl-pref-note', `${name} can answer once it is connected.`),
    );
  };

  // ---- The entries.
  function modelOf(id: string): string {
    const agent = deps.agents.find((other) => other.id === id);
    const chosen = deps.settings().agentModels?.[id];
    const model = agent?.models?.find((one) => one.id === chosen);
    // With no model chosen, the agent's own settings choose, as OpenClaw's Gateway does (#1887):
    // that is the Default of the Model field (#2347).
    return model ? model.name : 'Default';
  }

  function providerEntry(id: string, name: string, card: AgentCard): Entry {
    return {
      key: id,
      id,
      icon: iconOfAgent(id),
      name,
      ready: () => card.summary().ready,
      canAsk: () => true,
      row: (isDefault) => {
        const summary = card.summary();
        return {
          key: id,
          icon: iconOfAgent(id),
          name,
          // Its handle and its program's version, the default agent's as every other's (#1887).
          subtitle: [
            handleLabel(id, deps),
            summary.version !== undefined ? `Version ${summary.version}` : undefined,
          ]
            .filter(Boolean)
            .join(' · '),
          chip: { text: summary.chip, kind: summary.kind },
          model: modelOf(id),
          ...(isDefault ? { tag: DEFAULT_AGENT } : {}),
          open: () => showSheet(providerEntry(id, name, card)),
        };
      },
      sheet: () => ({
        subtitle: () => card.runsOn(),
        chip: () => {
          const summary = card.summary();
          return { text: summary.chip, kind: summary.kind };
        },
        body: () => card.body,
        note: 'Paths, install command and skill files are under Advanced.',
      }),
    };
  }

  function commandEntry(agent: OpenClawAgent): Entry {
    const local = isLocalGateway(agent.url);
    const where = `OpenClaw ${local ? 'on this Mac' : 'on another computer'}`;
    return {
      key: `command:${agent.id}`,
      id: agent.id,
      icon: 'openclaw',
      name: agent.name,
      ready: () => true,
      canAsk: () => true,
      row: (isDefault) => ({
        key: `command:${agent.id}`,
        icon: 'openclaw',
        name: agent.name,
        subtitle: [`@${agent.name.toLowerCase()}`, where].join(' · '),
        chip: null,
        model: 'Default',
        ...(isDefault ? { tag: DEFAULT_AGENT } : {}),
        open: () => showSheet(commandEntry(agent)),
      }),
      sheet: () => {
        const remove = button('Remove', `Remove ${agent.name}`);
        remove.addEventListener('click', () => {
          void openclaw?.remove(agent.id).then((done) => {
            if (done) sheet?.close();
          });
        });
        return {
          subtitle: () => `${where} · ${gatewayHost(agent.url)}`,
          chip: () => null,
          body: () => {
            const rows = el('div', 'rl-pref-sheet-rows');
            rows.append(
              row(
                'Gateway',
                el('div', 'rl-pref-acode', agent.url),
                el(
                  'div',
                  'rl-pref-note',
                  `Redlines sends the document and the comment thread there when you write @${agent.name.toLowerCase()}.`,
                ),
              ),
              row(
                'Token file',
                el('div', 'rl-pref-acode', agent.tokenFile),
                el(
                  'div',
                  'rl-pref-note',
                  'Redlines passes the path to openclaw and never reads the file.',
                ),
              ),
              row(
                'OpenClaw agent',
                el('div', undefined, agent.agent ?? 'The default agent'),
                el(
                  'div',
                  'rl-pref-note',
                  'Which agent of the Gateway answers, if it isn’t the default.',
                ),
              ),
              row(
                'May be sent',
                el('div', undefined, 'The document and its comment thread'),
                el('div', 'rl-pref-note', 'It has no toolbox here; it reads on its own computer.'),
              ),
              row(
                'Redlines skill',
                el('div', undefined, local ? 'For this Mac' : 'Not for this agent'),
                el(
                  'div',
                  'rl-pref-note',
                  local
                    ? 'It is installed and updated under Advanced.'
                    : 'The skill is for an OpenClaw on this Mac. For one elsewhere, copy it there; the command is in the README.',
                ),
              ),
              askRow(agent.id, agent.name),
            );
            const answered = Object.keys(deps.settings().consent).filter((key) =>
              key.startsWith(`${agent.id}|`),
            );
            if (answered.length > 0) rows.append(rememberedRow(agent.id, answered));
            return rows;
          },
          actions: [remove],
        };
      },
    };
  }

  function connectionEntry(connection: OpenClawConnection): Entry {
    const status = () => guided?.status(connection.handle) ?? null;
    // Only a connection that can chat is an agent Ask goes to (agents/openclaw_nodes.rs).
    const canChat = connection.operator_token && connection.device_key;
    const chip = () => {
      const now = status();
      if (now?.state === 'connected') return { text: 'Ready', kind: 'ready' as const };
      const text = connectionLine(now);
      const busy =
        now?.state === 'connecting' || now?.state === 'pairing' || now?.state === 'reconnecting';
      return { text, kind: busy ? ('busy' as const) : ('attention' as const) };
    };
    const where =
      connection.computer === 'this Mac' ? 'OpenClaw on this Mac' : 'OpenClaw on another computer';
    const key = `connection:${connection.handle}`;
    return {
      key,
      id: connection.handle,
      icon: 'openclaw',
      name: connection.name,
      ready: () => canChat && status()?.state === 'connected',
      canAsk: () => canChat,
      row: (isDefault) => ({
        key,
        icon: 'openclaw',
        name: connection.name,
        subtitle: [`@${connection.name.toLowerCase()}`, where].join(' · '),
        chip: chip(),
        model: 'Default',
        ...(isDefault ? { tag: DEFAULT_AGENT } : {}),
        open: () => showSheet(connectionEntry(connection)),
      }),
      sheet: () => ({
        subtitle: () =>
          connection.computer === 'this Mac' ? where : `${where} · ${connection.computer}`,
        chip,
        body: (redraw) => {
          const rows = el('div', 'rl-pref-sheet-rows');
          const holder = el('div', 'rl-pref-sheet-card');
          const draw = () => {
            const now = guided?.list().find(({ handle }) => handle === connection.handle);
            if (!now) return;
            holder.replaceChildren(guided?.card(now) ?? el('div'));
          };
          draw();
          redraw(draw);
          rows.append(holder, askRow(connection.handle, connection.name, canChat));
          return rows;
        },
      }),
    };
  }

  /** What the remembered answers of an agent that answered for itself say, with Forget. */
  function rememberedRow(id: string, keys: readonly string[]): HTMLElement {
    const forget = button('Forget', `Forget what ${shownName(id)} was allowed`);
    forget.addEventListener('click', () => {
      const rest = { ...deps.settings().consent };
      for (const key of keys) delete rest[key];
      deps.update({ consent: rest });
      mayDo.drawRemembered();
      forget.disabled = true;
    });
    const line = el('div', 'rl-pref-inline');
    line.append(
      el(
        'span',
        undefined,
        keys.length === 1 ? 'May be sent in 1 folder' : `May be sent in ${keys.length} folders`,
      ),
      forget,
    );
    return row(
      'Remembered',
      line,
      el('div', 'rl-pref-note', 'What it may read in general is set under What agents may do.'),
    );
  }

  // ---- The sheet: one agent's details over the pane.
  function showSheet(entry: Entry): void {
    sheet?.close();
    const spec = entry.sheet();
    const opener = list.rowOf(entry.key);
    const title = el('h2', 'rl-pref-sheet-title', entry.name);
    const sub = el('div', 'rl-pref-sheet-sub');
    const chip = el('span', 'rl-agent-chip');
    const dot = el('i', 'rl-agent-dot');
    dot.setAttribute('aria-hidden', 'true');
    const chipText = el('span');
    chip.append(dot, chipText);
    const tile = el('span', 'rl-agent-icon rl-pref-sheet-icon');
    tile.append(agentIcon(entry.icon, 22));
    const text = el('div', 'rl-pref-sheet-heading');
    text.append(title, sub);
    const header = el('div', 'rl-pref-sheet-head');
    header.append(tile, text, chip);
    const listeners: (() => void)[] = [];
    const body = spec.body((listener) => void listeners.push(listener));
    const refresh = () => {
      sub.textContent = spec.subtitle();
      const now = spec.chip();
      chip.hidden = now === null;
      if (now) {
        chipText.textContent = now.text;
        chip.dataset['state'] = now.kind;
      }
      for (const listener of listeners) listener();
    };
    refresh();
    const opened = openPaneSheet({
      host: container,
      over: main,
      header,
      title,
      body,
      ...(spec.note ? { note: spec.note } : {}),
      ...(spec.actions ? { actions: spec.actions } : {}),
      returnFocus: opener,
      onClose: () => {
        if (sheet?.key === entry.key) sheet = null;
      },
    });
    const close = () => opened.close();
    sheet = { key: entry.key, close, refresh };
  }

  // ---- Your agents.
  const list = agentList();
  const yours = el('section', 'rl-pref-group');
  const yoursHead = el('h2', 'rl-pref-section', 'Your agents');
  yoursHead.id = uniqueId();
  yours.setAttribute('aria-labelledby', yoursHead.id);
  // Add Agent… adds what isn't listed already (#1887): the agents Redlines runs always have their
  // rows, which say how to install a program that isn't there. Its menu starts from the kind of
  // agent (#2348): today OpenClaw alone, on this Mac or on another computer; another kind is one
  // more entry. Without the guided setup there is nothing to add.
  const add = guided
    ? addAgent(
        () => [{ label: 'OpenClaw…', run: () => guided.openSetup() }],
        'An OpenClaw agent, on this Mac or another computer.',
      )
    : null;
  yours.append(yoursHead, list.element, ...(add ? [add.element] : []));
  if (guided) yours.append(guided.problem);

  const mayDo = mayDoSection({
    deps,
    alive: () => alive,
    names,
    shownName,
    openclawIds,
  });

  const others = deps.others ? otherAgents(deps.others, () => alive) : undefined;
  const advanced = advancedSection({
    deps,
    alive: () => alive,
    cards: providers,
    openclaw,
    connections: () => guided?.list() ?? [],
    others,
  });

  /** Draws the list, the sheet's header and Advanced again, from what the agents say now. */
  function redraw(): void {
    if (!alive) return;
    const chosen = defaultId();
    const all = entries();
    list.show(all.map((entry) => entry.row(entry.id === chosen)));
    for (const { card } of providers) card.syncDefault();
    // A sheet of an agent that is no longer listed (removed) goes.
    if (sheet && !all.some((entry) => entry.key === sheet?.key)) sheet.close();
    sheet?.refresh();
    advanced.refresh();
  }
  openclaw?.subscribe(() => {
    mayDo.drawRemembered();
    changed();
  });
  guided?.subscribe(changed);

  main.append(yours, mayDo.element, advanced.element);
  built = true;
  redraw();
  for (const { card } of providers) {
    // Run now that the pane is open: nothing in the app asks at launch. An update or a sign-in
    // that is already under way is followed instead.
    card.start();
  }
  // What the palette asked for in opening the pane: the menu of Add Agent…, or another look; or a
  // failed run's button, the sheet of the agent that failed (#1878). One that isn't listed opens
  // nothing more than the pane.
  const action = deps.takeAction?.();
  if (action === 'add') add?.open();
  else if (action === 'check') for (const { card } of providers) card.check(true);
  else if (action) {
    const found = entries().find(({ id }) => id === action.agent);
    if (found) showSheet(found);
    // Sign In… on a failed run's line starts the agent's own sign-in here, which the card follows
    // to the end (#1878).
    if (found && action.signIn === true) {
      providers.find(({ id }) => id === action.agent)?.card.signIn();
    }
  }

  return () => {
    alive = false;
    window.removeEventListener('focus', comeBack);
    sheet?.close();
    guided?.stop();
  };
}

/** The host a Gateway's address names, for a line that says where it is. */
function gatewayHost(url: string): string {
  return /^wss?:\/\/(\[[0-9a-f:]+\]|[^/:?#]+)/i.exec(url)?.[1] ?? url;
}

/**
 * The other agents: one item each, with its command and Remove, then Add Agent…, which opens a
 * name and a command. The host asks the person before anything changes, so a change shows only
 * once it is made; a refusal is one line.
 */
function otherAgents(others: NonNullable<AgentsPaneDeps['others']>, alive: () => boolean) {
  const control = el('div', 'rl-pref-list');
  const items = el('div', 'rl-pref-list');
  const adding = el('div');
  const problem = el('div', 'rl-pref-note rl-pref-failure');
  problem.setAttribute('role', 'status');
  const note = el(
    'div',
    'rl-pref-note',
    'Any agent that speaks the Agent Client Protocol, from the command that starts it. Redlines ' +
      'lets it use Redlines’ tools and read the folder, and says no to anything else it asks. An ' +
      'agent may also act on its own, outside what it asks Redlines, as its own settings allow, ' +
      'and follow settings it finds in the folders it works in, as its own rules allow. Stop ends ' +
      'the agent and what it started; a command the agent detaches on its own may outlive it.',
  );

  const show = (list: OtherAgent[]) => {
    if (!alive()) return;
    items.replaceChildren(
      ...list.map((agent) => {
        const item = el('div', 'rl-pref-item');
        item.dataset['agent'] = agent.id;
        const what = el('div', 'rl-pref-item-text');
        what.append(el('span', undefined, agent.name), el('span', 'rl-pref-note', agent.command));
        const remove = button('Remove', `Remove ${agent.name}`);
        remove.addEventListener('click', () => void change(() => others.remove(agent.id)));
        item.append(what, remove);
        return item;
      }),
    );
  };

  /** Makes a change through the host, which asks the person, and shows the list it then has. */
  const change = (making: () => Promise<OtherAgent[]>): Promise<boolean> => {
    problem.textContent = '';
    return making().then(
      (list) => {
        show(list);
        return true;
      },
      (error: unknown) => {
        if (alive()) problem.textContent = reasonOf(error);
        return false;
      },
    );
  };

  const closed = () => {
    const open = button('Add Other Agent…');
    open.addEventListener('click', () => adding.replaceChildren(...form()));
    return [open];
  };

  const form = () => {
    const name = textField('Name', 'Name, such as Gemini');
    const command = textField('Command', 'Command, such as gemini --experimental-acp');
    const add = button('Add');
    const cancel = button('Cancel');
    const ready = () => {
      add.disabled = !name.value.trim() || !command.value.trim();
    };
    ready();
    name.addEventListener('input', ready);
    command.addEventListener('input', ready);
    add.addEventListener('click', () => {
      add.disabled = true;
      void change(() => others.add(name.value.trim(), command.value.trim())).then((done) => {
        if (!alive()) return;
        if (done) adding.replaceChildren(...closed());
        else ready();
      });
    });
    cancel.addEventListener('click', () => {
      problem.textContent = '';
      adding.replaceChildren(...closed());
    });
    const fields = el('div', 'rl-pref-pair');
    fields.append(name, command);
    const buttons = el('div', 'rl-pref-inline');
    buttons.append(add, cancel);
    queueMicrotask(() => name.focus());
    return [fields, buttons];
  };

  adding.append(...closed());
  control.append(items, adding, problem, note);
  void others.list().then(show, (error: unknown) => {
    if (alive()) problem.textContent = `Couldn’t list the other agents: ${reasonOf(error)}`;
  });
  return row('Other agents', control);
}
