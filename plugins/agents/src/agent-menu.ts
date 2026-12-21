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
  /** Why no agent can run on this system, said in place of "No agent is set up". */
  unavailable?: string | undefined;
  /** Whether the button can't be used now: a turn is running. */
  disabled?: boolean;
}

interface AgentMenuHandlers {
  /**
   * An agent was picked: with a model it lists, with its own default (undefined, the submenu's
   * Default), or with Preferences' model for it (null, a click on the agent itself).
   */
  pick(agent: string, model: string | undefined | null): void;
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

/**
 * The menu's look is the View menu's (`.rl-menu` in the app's styles): its card, radius and padding,
 * rows 32 px high with a 7 px radius, the one hover fill (the pressed gray at 55%) for the pointer
 * and the keys alike, and the checked row filled with the pressed gray. While the keys move the
 * menu holds `rl-agent-keyed`, which puts the pointer's fill away, so that one row is lit at a time.
 */
const STYLE = `
.rl-agent-button { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; height: 24px; padding: 0 6px 0 4px; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink-2); font: inherit; cursor: default; }
.rl-agent-button:enabled:hover, .rl-agent-button:focus-visible { outline: none; background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); color: var(--rl-ink); }
.rl-agent-button[aria-expanded='true'] { background: var(--rl-pressed); color: var(--rl-ink); }
.rl-agent-button:disabled { opacity: 0.6; }
.rl-agent-button svg { flex: none; }
.rl-agent-name { font-weight: 700; white-space: nowrap; }
.rl-agent-model { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-agent-menu { position: fixed; z-index: 50; box-sizing: border-box; min-width: 180px; max-width: 280px; max-height: calc(100vh - 16px); padding: 6px; overflow-y: auto; border: 1px solid var(--rl-rule); border-radius: 12px; background: var(--rl-card, Canvas); box-shadow: var(--rl-shadow); color: var(--rl-ink); font-family: var(--rl-font-ui); font-size: var(--rl-size-ui); line-height: 1; }
.rl-agent-menu[hidden] { display: none; }
.rl-agent-note { padding: 8px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); line-height: 1.3; }
.rl-agent-item { display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: 100%; height: 32px; padding: 0 10px 0 8px; border: 0; border-radius: 7px; background: transparent; color: inherit; font: inherit; text-align: left; white-space: nowrap; cursor: default; }
.rl-agent-menu:not(.rl-agent-keyed) .rl-agent-item:hover,
.rl-agent-item:focus-visible,
.rl-agent-item[aria-expanded='true'] { outline: none; background: color-mix(in srgb, var(--rl-pressed) 55%, transparent); }
.rl-agent-item[aria-checked='true'], .rl-agent-item.rl-agent-current { background: var(--rl-pressed); }
.rl-agent-menu .rl-agent-item[aria-disabled='true']:hover { background: transparent; }
.rl-agent-item[aria-disabled='true'] { color: var(--rl-ink-3); }
.rl-agent-check { display: inline-flex; flex: none; width: 14px; }
.rl-agent-item-name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.rl-agent-item-note { color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-agent-item[aria-disabled='true'] .rl-agent-item-note { color: inherit; }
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
/** As long, while the pointer is on its way to the open submenu, crossing other agents' rows. */
export const AIMING_MS = 500;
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
  // Where the pointer was at its last move or press, as the document heard it after everything in the
  // menu did. A row that the page draws under a pointer that hasn't moved (the menu opened again by
  // the keys, where a click closed it) is entered with no move: WebKit sends the enter as the page
  // changes under the pointer. Such an enter takes nothing from the keys, as in macOS's menus, where
  // the pointer lights a row only when it moves (#1857).
  let pointerAt: { x: number; y: number } | null = null;
  const track = (event: PointerEvent) => {
    pointerAt = { x: event.clientX, y: event.clientY };
  };
  doc.addEventListener('pointermove', track);
  doc.addEventListener('pointerdown', track);
  /** Whether a pointer event came with a move, and isn't the page's change under a still pointer. */
  const moved = (event: Event) =>
    !(event instanceof MouseEvent) ||
    pointerAt === null ||
    event.clientX !== pointerAt.x ||
    event.clientY !== pointerAt.y;
  /** `action` when the pointer comes to `element`: at its enter, or at its first move if it came still. */
  const onPointerCame = (element: HTMLElement, action: () => void) => {
    let still = false;
    element.addEventListener('pointerenter', (event) => {
      still = !moved(event);
      if (!still) action();
    });
    element.addEventListener('pointermove', (event) => {
      if (!still || !moved(event)) return;
      still = false;
      action();
    });
  };

  for (const menu of [list, sub]) {
    menu.addEventListener('pointermove', (event) => {
      if (!moved(event)) return;
      list.classList.remove('rl-agent-keyed');
      sub.classList.remove('rl-agent-keyed');
      if (menu === list) onMove(event);
    });
  }
  // The pointer reached the submenu: what waited to change it is let go.
  sub.addEventListener('pointerenter', () => clearTimeout(hoverTimer));
  sub.addEventListener('pointermove', () => clearTimeout(hoverTimer));

  let view: AgentMenuView = { choice: null, agents: [] };
  /** The agent whose models the submenu shows, and its row. */
  let shown: { agent: AgentInfo; row: HTMLButtonElement } | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  const usable = (agent: AgentInfo) => reasonOf(agent) === null;
  // Every agent is listed, an OpenClaw agent, which has no toolbox, among them (#1595): it answers
  // from the document and the question in its prompt.
  const ready = () => view.agents;
  const enabled = (menu: HTMLElement) => [
    ...menu.querySelectorAll<HTMLButtonElement>('.rl-agent-item:not([aria-disabled="true"])'),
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
        make(
          'div',
          'rl-agent-note',
          view.unavailable ?? 'No agent is set up. Install Claude Code or Codex.',
        ),
      );
      return;
    }
    for (const agent of agents) {
      const current = view.choice?.agent.id === agent.id;
      const models = agent.models ?? [];
      const item = row('rl-agent-row', agent.name, current);
      item.dataset['agent'] = agent.id;
      item.classList.toggle('rl-agent-current', current);
      if (agent.id === view.defaultAgent) {
        item.append(make('span', 'rl-agent-item-note', 'Default'));
      }
      const why = reasonOf(agent);
      if (why !== null) {
        // Gray, with its reason, and still read out; the keys pass over it and a click does nothing.
        item.setAttribute('role', 'menuitem');
        item.setAttribute('aria-disabled', 'true');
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
        item.addEventListener('click', () => choose(agent.id, null));
        onPointerCame(item, () => hovered(agent, item));
        item.addEventListener('focus', () => {
          if (shown && shown.agent.id !== agent.id) hideModels();
        });
      } else {
        onPointerCame(item, () => hovered(null, item));
      }
      list.append(item);
    }
  }

  /**
   * The pointer came to an agent's row: its models open, after a moment if others are open, and
   * the row takes the keyboard, so that one row is lit, the pointer's and the keys' alike. While
   * the pointer is on its way to the open submenu, crossing other rows (a diagonal down to a lower
   * model, as macOS's menus allow), those rows wait longer, and change nothing if the pointer gets
   * there.
   */
  function hovered(agent: AgentInfo | null, item: HTMLButtonElement): void {
    clearTimeout(hoverTimer);
    list.classList.remove('rl-agent-keyed');
    if (shown?.row === item) return;
    const has = agent !== null && (agent.models ?? []).length > 0;
    const go = () => {
      if (list.hidden) return;
      if (has) showModels(agent, item);
      else hideModels();
      if (item.getAttribute('aria-disabled') !== 'true') item.focus({ preventScroll: true });
    };
    if (shown === null) return go();
    hoverTimer = setTimeout(go, headingToSubmenu() ? AIMING_MS : HOVER_MS);
  }

  /** The pointer's last two places over the list, for `headingToSubmenu`. */
  let trail: { x: number; y: number }[] = [];
  const onMove = (event: PointerEvent) => {
    trail = [...trail.slice(-1), { x: event.clientX, y: event.clientY }];
  };

  /**
   * Whether the pointer, from where it was a move ago to where it is, is inside the triangle that
   * reaches from where it was to the submenu's near edge: on its way to the submenu.
   */
  function headingToSubmenu(): boolean {
    if (sub.hidden || trail.length < 2) return false;
    const [from, to] = trail as [{ x: number; y: number }, { x: number; y: number }];
    const box = sub.getBoundingClientRect();
    const edge = box.left >= from.x ? box.left : box.right;
    const a = { x: edge, y: box.top - 8 };
    const b = { x: edge, y: box.bottom + 8 };
    const side = (
      p: { x: number; y: number },
      q: { x: number; y: number },
      r: { x: number; y: number },
    ) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const d1 = side(from, a, to);
    const d2 = side(a, b, to);
    const d3 = side(b, from, to);
    const negative = d1 < 0 || d2 < 0 || d3 < 0;
    const positive = d1 > 0 || d2 > 0 || d3 > 0;
    return !(negative && positive);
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
        onPointerCame(made, () => {
          clearTimeout(hoverTimer);
          made.focus({ preventScroll: true });
        });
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

  function choose(agent: string, picked: string | undefined | null): void {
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
      // The keys light their row, and the pointer's fill goes until the pointer moves.
      list.classList.add('rl-agent-keyed');
      sub.classList.add('rl-agent-keyed');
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
      doc.removeEventListener('pointermove', track);
      doc.removeEventListener('pointerdown', track);
      list.remove();
      sub.remove();
    },
  };
}
