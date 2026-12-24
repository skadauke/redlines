// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addAgent, agentList, type ListRow } from './agent-list.ts';

afterEach(() => document.body.replaceChildren());

const claude = (over: Partial<ListRow> = {}): ListRow => ({
  key: 'claude',
  icon: 'claude',
  name: 'Claude',
  subtitle: '@claude · Answers Ask when no agent is named',
  chip: { text: 'Ready', kind: 'ready' },
  model: 'Default',
  open: () => {},
  ...over,
});
const codex = (over: Partial<ListRow> = {}): ListRow => ({
  key: 'codex',
  icon: 'codex',
  name: 'Codex',
  subtitle: '@codex · Version 0.40',
  chip: { text: 'Not signed in', kind: 'attention' },
  model: 'Default',
  open: () => {},
  ...over,
});

describe('the list of agents', () => {
  it('is a list with a button for each agent: its name, what it is, its state and its model', () => {
    const list = agentList();
    document.body.append(list.element);
    list.show([claude(), codex()]);
    expect(list.element.getAttribute('role')).toBe('list');
    const rows = [...list.element.querySelectorAll('.rl-agent-row')];
    expect(rows.map((row) => row.querySelector('.rl-agent-name')?.textContent)).toEqual([
      'Claude',
      'Codex',
    ]);
    expect(rows[0]?.querySelector('.rl-agent-sub')?.textContent).toBe(
      '@claude · Answers Ask when no agent is named',
    );
    expect(rows[1]?.querySelector('.rl-agent-chip')?.textContent).toBe('Not signed in');
    expect(rows[1]?.querySelector('.rl-agent-chip')?.getAttribute('data-state')).toBe('attention');
    expect(rows[0]?.querySelector('.rl-agent-model')?.textContent).toBe('Model: Default');
    expect(rows[0]?.getAttribute('aria-haspopup')).toBe('dialog');
    // A screen reader hears the whole row.
    expect(rows[1]?.getAttribute('aria-label')).toBe(
      'Codex, @codex · Version 0.40, Not signed in, Model: Default',
    );
    // Each has its icon, drawn from the kind.
    expect(rows[0]?.querySelector('.rl-agent-icon svg')).not.toBeNull();
  });

  it('says Default agent under the model of the agent Ask goes to, and nothing there for another (#1887)', () => {
    const list = agentList();
    document.body.append(list.element);
    list.show([claude({ model: 'Sonnet', tag: 'Default agent' }), codex()]);
    const [first, second] = [...list.element.querySelectorAll<HTMLElement>('.rl-agent-row')];
    const tag = (row: HTMLElement | undefined) => row?.querySelector<HTMLElement>('.rl-agent-tag');
    expect(first?.querySelector('.rl-agent-model-name')?.textContent).toBe('Sonnet');
    expect(tag(first)?.textContent).toBe('Default agent');
    expect(tag(first)?.hidden).toBe(false);
    expect(tag(second)?.hidden).toBe(true);
    expect(first?.getAttribute('aria-label')).toContain('Model: Sonnet, Default agent');
    // Moved to another agent, it leaves the first.
    list.show([claude({ model: 'Sonnet' }), codex({ tag: 'Default agent' })]);
    expect(tag(first)?.hidden).toBe(true);
    expect(tag(second)?.hidden).toBe(false);
  });

  it('opens an agent from its row', () => {
    const open = vi.fn();
    const list = agentList();
    document.body.append(list.element);
    list.show([claude({ open })]);
    list.element.querySelector<HTMLButtonElement>('.rl-agent-row')!.click();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('changes a row in place, so that the row a person is on keeps its focus', () => {
    const list = agentList();
    document.body.append(list.element);
    list.show([claude(), codex()]);
    const row = list.rowOf('codex')!;
    row.focus();
    list.show([claude(), codex({ chip: { text: 'Ready', kind: 'ready' }, model: 'GPT' })]);
    expect(list.rowOf('codex')).toBe(row);
    expect(document.activeElement).toBe(row);
    expect(row.querySelector('.rl-agent-chip')?.textContent).toBe('Ready');
    expect(row.querySelector('.rl-agent-chip')?.getAttribute('data-state')).toBe('ready');
    expect(row.querySelector('.rl-agent-model')?.textContent).toBe('Model: GPT');
  });

  it('adds, orders and removes rows by their keys', () => {
    const list = agentList();
    document.body.append(list.element);
    list.show([claude()]);
    list.show([codex(), claude()]);
    expect([...list.element.querySelectorAll('.rl-agent-name')].map((n) => n.textContent)).toEqual([
      'Codex',
      'Claude',
    ]);
    list.show([claude()]);
    expect(list.rowOf('codex')).toBeNull();
    expect(list.element.querySelectorAll('.rl-agent-row')).toHaveLength(1);
  });

  it('has no chip for an agent that has no state to show', () => {
    const list = agentList();
    document.body.append(list.element);
    list.show([claude({ chip: null })]);
    expect(list.element.querySelector<HTMLElement>('.rl-agent-chip')?.hidden).toBe(true);
  });
});

describe('Add Agent…', () => {
  const setup = () => {
    const run = vi.fn<(kind: string) => void>();
    const added = addAgent(
      () => [
        { label: 'Claude', run: () => run('claude') },
        { label: 'Codex', run: () => run('codex') },
        { label: 'OpenClaw on another computer…', run: () => run('openclaw') },
      ],
      'Claude, Codex, or OpenClaw on another computer.',
    );
    const root = added.element;
    document.body.append(root);
    const open = root.querySelector<HTMLButtonElement>('button')!;
    const menu = root.querySelector<HTMLElement>('[role="menu"]')!;
    return { run, root, open, menu, added };
  };

  it('is a button that says what it adds, with a line beside it', () => {
    const { root, open, menu } = setup();
    expect(open.textContent).toBe('Add Agent…');
    expect(open.getAttribute('aria-haspopup')).toBe('menu');
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(menu.hidden).toBe(true);
    expect(root.textContent).toContain('Claude, Codex, or OpenClaw on another computer.');
  });

  it('opens a menu of the kinds of agent, with the first one focused, and runs the one chosen', () => {
    const { run, open, menu } = setup();
    open.click();
    expect(menu.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual([
      'Claude',
      'Codex',
      'OpenClaw on another computer…',
    ]);
    expect(document.activeElement).toBe(items[0]);
    items[2]!.click();
    expect(run).toHaveBeenCalledExactlyOnceWith('openclaw');
    expect(menu.hidden).toBe(true);
  });

  it('moves with the arrow keys, round, and closes with Esc to the button, never closing what is under it', () => {
    const { open, menu } = setup();
    open.click();
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const key = (name: string) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(event);
      return event;
    };
    key('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key('ArrowUp');
    key('ArrowUp');
    expect(document.activeElement).toBe(items[2]);
    key('ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    const escape = key('Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  });

  it('opens with the down arrow from the button, and closes when the person clicks elsewhere', () => {
    const { open, menu } = setup();
    open.focus();
    open.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    );
    expect(menu.hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
    // A press inside it is not elsewhere.
    open.click();
    menu.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(false);
  });

  it('can be opened by code, as the palette’s Add Agent… does', () => {
    const { added, menu } = setup();
    added.open();
    expect(menu.hidden).toBe(false);
    // Asked again, it stays open.
    added.open();
    expect(menu.hidden).toBe(false);
  });

  it('closes when the button is pressed again, and puts the focus back on it', () => {
    const { open, menu } = setup();
    open.click();
    open.click();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  });
});

describe('Add Agent… with one kind of agent to add (#2348)', () => {
  it('still opens a menu, of one entry, from the button and from the palette', () => {
    const run = vi.fn();
    const added = addAgent(() => [{ label: 'OpenClaw…', run }], 'An OpenClaw agent.');
    document.body.append(added.element);
    const open = added.element.querySelector<HTMLButtonElement>('button')!;
    const menu = added.element.querySelector<HTMLElement>('[role="menu"]')!;
    // VoiceOver hears that the button opens a menu.
    expect(open.getAttribute('aria-haspopup')).toBe('menu');
    expect(open.getAttribute('aria-expanded')).toBe('false');
    open.click();
    expect(run).not.toHaveBeenCalled();
    expect(menu.hidden).toBe(false);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual(['OpenClaw…']);
    expect(document.activeElement).toBe(items[0]);
    // The arrows stay on the one entry; Esc closes the menu to the button.
    items[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(items[0]);
    items[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
    expect(run).not.toHaveBeenCalled();
    // The up arrow on the button opens it too, and choosing the entry runs it.
    open.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    );
    expect(menu.hidden).toBe(false);
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(menu.hidden).toBe(true);
    // The palette's Add Agent… opens the menu, and runs nothing.
    added.open();
    expect(menu.hidden).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('Add Agent…’s menu with two kinds, as the app’s other menus (#2391)', () => {
  const key = (target: Element, name: string) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  function two() {
    const runs = { a: vi.fn(), b: vi.fn() };
    const added = addAgent(
      () => [
        { label: 'OpenClaw…', run: runs.a },
        { label: 'Another…', run: runs.b },
      ],
      'A note.',
    );
    const outside = document.createElement('button');
    document.body.append(added.element, outside);
    const open = added.element.querySelector<HTMLButtonElement>('button')!;
    const menu = added.element.querySelector<HTMLElement>('[role="menu"]')!;
    const items = () => [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    return { added, open, menu, items, runs, outside };
  }
  afterEach(() => document.body.replaceChildren());

  it('opens at the first entry with ↓ and at the last with ↑', () => {
    const { open, menu, items } = two();
    key(open, 'ArrowUp');
    expect(document.activeElement).toBe(items()[1]);
    key(document.activeElement!, 'Escape');
    expect(menu.hidden).toBe(true);
    key(open, 'ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
  });

  it('goes round with the arrows, and to the ends with Home and End', () => {
    const { open, items } = two();
    key(open, 'ArrowDown');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement, 'round to the first').toBe(items()[0]);
    key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement, 'round to the last').toBe(items()[1]);
    key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(items()[0]);
    key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(items()[1]);
  });

  it('is named by its button, for VoiceOver', () => {
    const { open, menu } = two();
    expect(open.id).not.toBe('');
    expect(menu.getAttribute('aria-labelledby')).toBe(open.id);
  });

  it('closes on Tab without taking the focus, on a click outside, and as the window goes back', () => {
    const { open, menu, outside, items } = two();
    key(open, 'ArrowDown');
    key(items()[0]!, 'Tab');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).not.toBe(open);
    open.click();
    expect(menu.hidden).toBe(false);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
    open.click();
    window.dispatchEvent(new Event('blur'));
    expect(menu.hidden).toBe(true);
    expect(open.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens once however often it is asked, and a second click closes it', () => {
    const { added, open, menu, items } = two();
    added.open();
    added.open();
    expect(items()).toHaveLength(2);
    open.click();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  });
});
