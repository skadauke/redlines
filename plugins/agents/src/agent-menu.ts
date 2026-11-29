// The menu of the agent that answers and its model (#1379): one menu, in Ask's bubble and in the
// chat panel. A button names the agent and its model ("Claude · Sonnet"); it opens a list of the
// agents, and hovering an agent opens its models in a submenu beside the list, so that one click
// picks both. By keyboard the arrows move, → opens the submenu and ← closes it, Return picks, and
// Esc closes. An agent that is found but not ready is listed gray with its reason. Both lists hang
// in the page's body, fixed to the window, so that no box around the button cuts them off; the
// theme's tokens are the page's.

import type { AgentInfo } from '@redlines/plugin-api';
import type { AskChoice } from './ask/session.ts';

export interface AgentMenuView {
  /** Who answers next, with which model; null before the agents are known. */
  choice: AskChoice | null;
  /** The agents the menu lists. */
  agents: readonly AgentInfo[];
  /** The agent Preferences chose, by id, which the menu marks. */
  defaultAgent?: string | undefined;
  /** Whether the button can't be used now: a turn is running. */
  disabled?: boolean;
}

export interface AgentMenuHandlers {
  /** An agent was picked, with a model it lists (undefined: its default). */
  pick(agent: string, model: string | undefined): void;
  /** The menu is opening: the host may list the agents again. */
  opening?: () => void;
  /** The menu closed by Esc or a pick: the keyboard goes where the host wants it. */
  done?: () => void;
}

export interface AgentMenu {
  /** The button that names the agent and opens the menu, for the host to place. */
  readonly button: HTMLButtonElement;
  render(view: AgentMenuView): void;
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  destroy(): void;
}

const STYLE_ID = 'rl-agent-menu-style';

const STYLE = `
.rl-agent-button { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; height: 24px; padding: 0 6px 0 4px; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink-2); font: inherit; cursor: default; }
.rl-agent-button:hover:not(:disabled), .rl-agent-button[aria-expanded='true'] { background: var(--rl-pressed); color: var(--rl-ink); }
.rl-agent-button:disabled { opacity: 0.6; }
.rl-agent-button:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--rl-ink-3); }
.rl-agent-button svg { flex: none; }
.rl-agent-name { font-weight: 700; white-space: nowrap; }
.rl-agent-model { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-agent-menu { position: fixed; z-index: 50; box-sizing: border-box; min-width: 168px; max-width: 280px; max-height: calc(100vh - 16px); padding: 4px; overflow-y: auto; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-menu); background: var(--rl-page); box-shadow: var(--rl-shadow); color: var(--rl-ink); font-family: var(--rl-font-ui); font-size: var(--rl-size-ui); line-height: 1.3; }
.rl-agent-menu[hidden] { display: none; }
.rl-agent-note { padding: 6px 8px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-agent-item { display: flex; align-items: center; gap: 6px; box-sizing: border-box; width: 100%; height: 28px; padding: 0 6px 0 4px; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink); font: inherit; text-align: left; white-space: nowrap; cursor: default; }
.rl-agent-item:hover:not(:disabled), .rl-agent-item:focus-visible, .rl-agent-item[aria-expanded='true'] { outline: none; background: var(--rl-pressed); }
.rl-agent-item:disabled { color: var(--rl-ink-3); }
.rl-agent-check { display: inline-flex; flex: none; width: 14px; }
.rl-agent-item-name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.rl-agent-item-note { color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-agent-item:disabled .rl-agent-item-note { color: inherit; }
.rl-agent-more { display: inline-flex; flex: none; color: var(--rl-ink-2); }
`;

function addStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  doc.head.append(style);
}

const SVG = 'http://www.w3.org/2000/svg';
const CHEVRON = 'M4.5 6.5L8 10l3.5-3.5';
const RIGHT = 'M6.5 4.5L10 8l-3.5 3.5';
const CHECK = 'M3.5 8.4l3 3 6-6.6';

function glyph(doc: Document, path: string, size = 12): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const line = doc.createElementNS(SVG, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

/** How long the pointer rests on another agent before its models replace the open ones. */
export const HOVER_MS = 120;
/** The room kept between a list and the window's edge, and between the button and the list. */
const EDGE = 8;
const GAP = 4;

/** Why an agent that is found can't answer now, as the menu says it. */
function reasonOf(agent: AgentInfo): string | null {
  if (!agent.state.found) return 'Not installed';
  if (agent.state.signedIn) return null;
  return agent.state.reason === 'too-old' ? 'Too old' : 'Signed out';
}

let count = 0;

export function createAgentMenu(handlers: AgentMenuHandlers, doc: Document = document): AgentMenu {
  addStyle(doc);
  const id = `rl-agent-menu-${++count}`;
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text?: string,
  ) => {
    const made = doc.createElement(tag);
    made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  };

  const button = make('button', 'rl-agent-button');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const name = make('span', 'rl-agent-name');
  const model = make('span', 'rl-agent-model');
  button.append(name, model, glyph(doc, CHEVRON));
  // A press on the button keeps the keyboard where it is (a field), until the menu takes it.
  button.addEventListener('mousedown', (event) => event.preventDefault());

  const list = make('div', 'rl-agent-menu');
  list.id = id;
  list.setAttribute('role', 'menu');
  list.hidden = true;
  const sub = make('div', 'rl-agent-menu rl-agent-submenu');
  sub.id = `${id}-models`;
  sub.setAttribute('role', 'menu');
  sub.hidden = true;
  for (const menu of [list, sub]) {
    menu.addEventListener('mousedown', (event) => event.preventDefault());
  }

  let view: AgentMenuView = { choice: null, agents: [] };
  /** The agent whose models the submenu shows, and its row. */
  let shown: { agent: AgentInfo; row: HTMLButtonElement } | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  const usable = (agent: AgentInfo) => reasonOf(agent) === null;
  const ready = () => view.agents.filter((agent) => agent.toolbox !== false);
  const enabled = (menu: HTMLElement) => [
    ...menu.querySelectorAll<HTMLButtonElement>('.rl-agent-item:not(:disabled)'),
  ];

  function paintButton(): void {
    const choice = view.choice;
    if (!choice) {
      name.textContent = 'No agent';
      model.textContent = '';
    } else {
      name.textContent = choice.agent.name;
      const picked = choice.models.find((entry) => entry.id === choice.model);
      model.textContent = picked ? `· ${picked.name}` : '';
    }
    button.disabled = view.disabled === true;
    button.setAttribute(
      'aria-label',
      choice
        ? `Agent: ${choice.agent.name}${model.textContent ? `, ${model.textContent.slice(2)}` : ''}. Change`
        : 'Choose an agent',
    );
  }

  function row(className: string, label: string, checked: boolean): HTMLButtonElement {
    const made = make('button', `rl-agent-item ${className}`);
    made.type = 'button';
    made.tabIndex = -1;
    const mark = make('span', 'rl-agent-check');
    if (checked) mark.append(glyph(doc, CHECK));
    made.append(mark, make('span', 'rl-agent-item-name', label));
    return made;
  }

  function paintList(): void {
    list.replaceChildren();
    const agents = ready();
    if (agents.length === 0) {
      list.append(
        make('div', 'rl-agent-note', 'No agent is set up. Install Claude Code or Codex.'),
      );
      return;
    }
    for (const agent of agents) {
      const current = view.choice?.agent.id === agent.id;
      const models = agent.models ?? [];
      const item = row('rl-agent-row', agent.name, current);
      item.dataset['agent'] = agent.id;
      if (agent.id === view.defaultAgent) {
        item.append(make('span', 'rl-agent-item-note', 'Default'));
      }
      const why = reasonOf(agent);
      if (why !== null) {
        item.disabled = true;
        item.append(make('span', 'rl-agent-item-note', why));
      } else if (models.length > 0) {
        item.setAttribute('role', 'menuitem');
        item.setAttribute('aria-haspopup', 'menu');
        item.setAttribute('aria-expanded', 'false');
        const more = make('span', 'rl-agent-more');
        more.append(glyph(doc, RIGHT));
        item.append(more);
      } else {
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(current));
      }
      if (why === null) {
        // A click on the agent picks it, with Preferences' model; its models are in the submenu.
        item.addEventListener('click', () => choose(agent.id, undefined));
        item.addEventListener('pointerenter', () => hovered(agent, item));
        item.addEventListener('focus', () => {
          if (shown && shown.agent.id !== agent.id) hideModels();
        });
      } else {
        item.addEventListener('pointerenter', () => hovered(null, item));
      }
      list.append(item);
    }
  }

  /** The pointer came to an agent's row: its models open, after a moment if others are open. */
  function hovered(agent: AgentInfo | null, item: HTMLButtonElement): void {
    clearTimeout(hoverTimer);
    const has = agent !== null && (agent.models ?? []).length > 0;
    if (shown?.row === item) return;
    const go = () => {
      if (list.hidden) return;
      if (has) showModels(agent, item);
      else hideModels();
    };
    // Nothing open yet opens at once; another's models wait, so that a pointer on its way across
    // the rows to the submenu doesn't change it.
    if (shown === null) go();
    else hoverTimer = setTimeout(go, HOVER_MS);
  }

  function showModels(agent: AgentInfo, item: HTMLButtonElement): void {
    if (shown?.row === item) return;
    hideModels();
    shown = { agent, row: item };
    item.setAttribute('aria-expanded', 'true');
    item.setAttribute('aria-controls', sub.id);
    const current = view.choice?.agent.id === agent.id;
    const entries: { id: string | undefined; name: string }[] = [
      { id: undefined, name: 'Default' },
      ...(agent.models ?? []).map(({ id: modelId, name: modelName }) => ({
        id: modelId,
        name: modelName,
      })),
    ];
    sub.setAttribute('aria-label', `Models of ${agent.name}`);
    sub.replaceChildren(
      ...entries.map((entry) => {
        const picked = current && view.choice?.model === entry.id;
        const made = row('rl-agent-model-row', entry.name, picked);
        made.setAttribute('role', 'menuitemradio');
        made.setAttribute('aria-checked', String(picked));
        made.addEventListener('click', () => choose(agent.id, entry.id));
        made.addEventListener('pointerenter', () => clearTimeout(hoverTimer));
        return made;
      }),
    );
    sub.hidden = false;
    placeSubmenu(item);
  }

  function hideModels(): void {
    clearTimeout(hoverTimer);
    if (!shown) return;
    shown.row.setAttribute('aria-expanded', 'false');
    shown.row.removeAttribute('aria-controls');
    shown = null;
    sub.hidden = true;
    sub.replaceChildren();
  }

  const win = () => doc.defaultView ?? window;

  /** Over the button, or under it where there is no room above; within the window. */
  function placeList(): void {
    const at = button.getBoundingClientRect();
    const { innerWidth, innerHeight } = win();
    const height = list.offsetHeight;
    const width = list.offsetWidth;
    const above = at.top - GAP - height;
    const top = above >= EDGE || at.top > innerHeight - at.bottom ? above : at.bottom + GAP;
    list.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - EDGE - height))}px`;
    list.style.left = `${Math.max(EDGE, Math.min(at.left, innerWidth - EDGE - width))}px`;
  }

  /** Beside the list, level with the agent's row; on the left where the right has no room. */
  function placeSubmenu(item: HTMLElement): void {
    const box = list.getBoundingClientRect();
    const at = item.getBoundingClientRect();
    const { innerWidth, innerHeight } = win();
    const width = sub.offsetWidth;
    const height = sub.offsetHeight;
    const right = box.right - 2;
    const left = right + width + EDGE <= innerWidth ? right : box.left + 2 - width;
    sub.style.left = `${Math.max(EDGE, left)}px`;
    // The submenu's first row is level with the agent's.
    const top = at.top - 5;
    sub.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - EDGE - height))}px`;
  }

  function choose(agent: string, picked: string | undefined): void {
    close();
    handlers.pick(agent, picked);
    handlers.done?.();
  }

  function open(): void {
    if (!list.hidden || button.disabled) return;
    handlers.opening?.();
    paintList();
    if (!list.isConnected) doc.body.append(list, sub);
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    placeList();
    // The keyboard goes to the agent that answers now, or the first that can.
    const items = enabled(list);
    const current = items.find((item) => item.dataset['agent'] === view.choice?.agent.id);
    (current ?? items[0])?.focus();
    doc.addEventListener('pointerdown', away, true);
    doc.addEventListener('keydown', onKey, true);
    win().addEventListener('resize', close);
  }

  function close(): void {
    clearTimeout(hoverTimer);
    if (list.hidden) return;
    hideModels();
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', away, true);
    doc.removeEventListener('keydown', onKey, true);
    win().removeEventListener('resize', close);
  }

  const away = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (list.contains(target) || sub.contains(target) || button.contains(target)) return;
    close();
  };

  /** The keys of an open menu, heard before anything else takes them. */
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const active = doc.activeElement;
    const inSub = active instanceof Node && sub.contains(active);
    const items = enabled(inSub ? sub : list);
    const at = items.indexOf(active as HTMLButtonElement);
    const move = (to: number) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        if (inSub && shown) {
          const back = shown.row;
          hideModels();
          back.focus();
          return;
        }
        close();
        button.focus();
        handlers.done?.();
        return;
      case 'ArrowDown':
        return move(at + 1);
      case 'ArrowUp':
        return move(at < 0 ? items.length - 1 : at - 1);
      case 'Home':
        return move(0);
      case 'End':
        return move(items.length - 1);
      case 'ArrowRight': {
        if (inSub || !(active instanceof HTMLButtonElement)) return;
        const agent = ready().find((entry) => entry.id === active.dataset['agent']);
        if (!agent || (agent.models ?? []).length === 0 || !usable(agent)) return;
        event.preventDefault();
        showModels(agent, active);
        const models = enabled(sub);
        const checked = models.find((item) => item.getAttribute('aria-checked') === 'true');
        (checked ?? models[0])?.focus();
        return;
      }
      case 'ArrowLeft':
        if (!inSub || !shown) return;
        event.preventDefault();
        {
          const back = shown.row;
          hideModels();
          back.focus();
        }
        return;
      case 'Tab':
        close();
        return;
      default:
    }
  };

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  button.addEventListener('keydown', (event) => {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && list.hidden) {
      event.preventDefault();
      open();
    }
  });

  return {
    button,
    render(next) {
      view = next;
      paintButton();
      if (view.disabled === true) close();
      else if (!list.hidden && !shown) {
        // The agents were listed again while the menu is open: the keyboard stays on its agent.
        const active = doc.activeElement;
        const on =
          active instanceof HTMLElement && list.contains(active) ? active.dataset['agent'] : null;
        paintList();
        if (on)
          enabled(list)
            .find((item) => item.dataset['agent'] === on)
            ?.focus();
        placeList();
      }
    },
    open,
    close,
    get isOpen() {
      return !list.hidden;
    },
    destroy() {
      close();
      list.remove();
      sub.remove();
    },
  };
}
