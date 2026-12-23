// The list of agents in Preferences › Agents (#1382): one row for each agent, with its icon, its
// name and what it is, its state in a chip, its model (and under it, for the agent Ask goes to,
// Default agent), and an arrow, since a row opens the agent's sheet; and Add Agent…, a menu of the
// kinds of agent that can be added, even where there is one (#2348). A row is drawn once and
// kept up to date in place, so that a look that finds a new state doesn't take the focus from the
// row the person is on.

import { movedEntry, openingEntry } from '@redlines/plugin-api/menu-keys';
import { agentIcon, type AgentIconName } from './agent-icons.ts';
import type { ChipKind } from './agent-card.ts';
import { button, el } from './pane-dom.ts';

/** What the list says of one agent. */
export interface ListRow {
  /** Tells this row from the others, as long as the agent is listed. */
  key: string;
  icon: AgentIconName;
  name: string;
  /** Under the name: its handle, and what it is. */
  subtitle: string;
  chip: { text: string; kind: ChipKind } | null;
  /** The model it runs, or who chooses it. */
  model: string;
  /** Under the model: Default agent, for the agent Ask goes to when no agent is named. */
  tag?: string;
  open: () => void;
}

interface Cells {
  item: HTMLElement;
  open: HTMLButtonElement;
  name: HTMLElement;
  sub: HTMLElement;
  chip: HTMLElement;
  dot: HTMLElement;
  chipText: HTMLElement;
  model: HTMLElement;
  modelName: HTMLElement;
  tag: HTMLElement;
  click: () => void;
}

export interface AgentList {
  element: HTMLElement;
  /** Draws the rows given, adding, changing and removing in place. */
  show(rows: readonly ListRow[]): void;
  /** The button of an agent's row, to give the focus back to once its sheet closes. */
  rowOf(key: string): HTMLButtonElement | null;
}

/** The list. */
export function agentList(): AgentList {
  const element = el('div', 'rl-agent-list');
  element.setAttribute('role', 'list');
  const cells = new Map<string, Cells>();

  const make = (key: string): Cells => {
    const item = el('div', 'rl-agent-item');
    item.setAttribute('role', 'listitem');
    const open = button('');
    open.className = 'rl-agent-row';
    open.dataset['agent'] = key;
    open.setAttribute('aria-haspopup', 'dialog');
    const tile = el('span', 'rl-agent-icon');
    const text = el('span', 'rl-agent-text');
    const name = el('span', 'rl-agent-name');
    const sub = el('span', 'rl-agent-sub');
    text.append(name, sub);
    const chip = el('span', 'rl-agent-chip');
    const dot = el('i', 'rl-agent-dot');
    dot.setAttribute('aria-hidden', 'true');
    const chipText = el('span');
    chip.append(dot, chipText);
    // The right side has two lines, as the left does: the model, and Default agent.
    const model = el('span', 'rl-agent-model');
    // "Model: Default" where the agent's own settings choose, beside "Model: Opus" (#2347).
    const modelLine = el('span', 'rl-agent-model-line');
    const modelName = el('span', 'rl-agent-model-name');
    modelLine.append(el('span', 'rl-agent-model-label', 'Model: '), modelName);
    const tag = el('span', 'rl-agent-tag');
    model.append(modelLine, tag);
    const chevron = el('span', 'rl-agent-chevron');
    chevron.append(agentIcon('chevron', 14));
    open.append(tile, text, chip, model, chevron);
    item.append(open);
    const cell: Cells = {
      item,
      open,
      name,
      sub,
      chip,
      dot,
      chipText,
      model,
      modelName,
      tag,
      click: () => {},
    };
    open.addEventListener('click', () => cell.click());
    return cell;
  };

  const iconOf = new Map<string, AgentIconName>();
  return {
    element,
    show(rows) {
      const wanted = new Set(rows.map(({ key }) => key));
      for (const [key, cell] of cells) {
        if (wanted.has(key)) continue;
        cell.item.remove();
        cells.delete(key);
        iconOf.delete(key);
      }
      rows.forEach((row, at) => {
        let cell = cells.get(row.key);
        if (!cell) {
          cell = make(row.key);
          cells.set(row.key, cell);
        }
        // The icon is drawn once for as long as it is the same.
        if (iconOf.get(row.key) !== row.icon) {
          iconOf.set(row.key, row.icon);
          const tile = cell.open.querySelector('.rl-agent-icon');
          tile?.replaceChildren(agentIcon(row.icon, 18));
        }
        cell.name.textContent = row.name;
        cell.sub.textContent = row.subtitle;
        cell.chip.hidden = row.chip === null;
        cell.chipText.textContent = row.chip?.text ?? '';
        if (row.chip) cell.chip.dataset['state'] = row.chip.kind;
        cell.modelName.textContent = row.model;
        cell.tag.textContent = row.tag ?? '';
        cell.tag.hidden = row.tag === undefined;
        cell.click = row.open;
        cell.open.setAttribute('aria-label', label(row));
        if (element.children[at] !== cell.item)
          element.insertBefore(cell.item, element.children[at] ?? null);
      });
    },
    rowOf: (key) => cells.get(key)?.open ?? null,
  };
}

/** What a screen reader says of a row: the agent, what it is, how it is, and that it opens. */
function label(row: ListRow): string {
  return [row.name, row.subtitle, row.chip?.text, `Model: ${row.model}`, row.tag]
    .filter(Boolean)
    .join(', ');
}

/** What one entry of Add Agent… does. */
export interface AddItem {
  label: string;
  run: () => void;
}

/** Add Agent…, and a way to open its menu, which the palette's Add Agent… does. */
export interface AddAgent {
  element: HTMLElement;
  open: () => void;
}

let addAgents = 0;

/**
 * Add Agent…: a button that opens a short menu of the kinds of agent, and the line beside it. The
 * menu is there even with one kind in it (#2348): the person starts from the kind of agent, and
 * another kind is one more entry.
 */
export function addAgent(items: () => readonly AddItem[], note: string): AddAgent {
  const root = el('div', 'rl-agent-add');
  const open = button('Add Agent…');
  open.setAttribute('aria-haspopup', 'menu');
  open.setAttribute('aria-expanded', 'false');
  const menu = el('div', 'rl-agent-menu');
  menu.setAttribute('role', 'menu');
  // VoiceOver names the menu by its button.
  open.id = `rl-agent-add-${++addAgents}`;
  menu.setAttribute('aria-labelledby', open.id);
  menu.hidden = true;
  const anchor = el('div', 'rl-agent-add-anchor');
  anchor.append(open, menu);
  root.append(anchor, el('span', 'rl-pref-note', note));

  const entries = () => [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const close = (focusButton: boolean) => {
    if (menu.hidden) return;
    menu.hidden = true;
    open.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('blur', blurred);
    if (focusButton) open.focus();
  };
  // The window going to the back closes it, as the app's other menus do.
  const blurred = () => close(false);
  const outside = (event: Event) => {
    if (event.target instanceof Node && root.contains(event.target)) return;
    close(false);
  };
  const show = (at = 0) => {
    menu.replaceChildren(
      ...items().map((item) => {
        const entry = button(item.label);
        entry.className = 'rl-agent-menu-item';
        entry.setAttribute('role', 'menuitem');
        entry.addEventListener('click', () => {
          close(false);
          item.run();
        });
        return entry;
      }),
    );
    menu.hidden = false;
    open.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', blurred);
    entries()[at]?.focus();
  };
  open.addEventListener('click', () => {
    if (menu.hidden) show();
    else close(true);
  });
  open.addEventListener('keydown', (event) => {
    if (!menu.hidden) return;
    // ↓ opens it at the first entry, ↑ at the last, as the app's other menus do (menu-keys.ts).
    const at = openingEntry(event.key, items().length);
    if (at === null) return;
    event.preventDefault();
    show(Math.max(at, 0));
  });
  menu.addEventListener('keydown', (event) => {
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      // The menu is what the key closes; the sheet or window under it is left as it is.
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else {
      const to = movedEntry(event.key, at, all.length);
      if (to === null) return;
      event.preventDefault();
      all[to]?.focus();
    }
  });
  return {
    element: root,
    open: () => {
      if (menu.hidden) show();
    },
  };
}
