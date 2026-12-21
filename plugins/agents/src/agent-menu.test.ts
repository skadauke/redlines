// @vitest-environment happy-dom
import type { AgentInfo } from '@redlines/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AIMING_MS,
  type AgentMenu,
  type AgentMenuView,
  createAgentMenu,
  HOVER_MS,
} from './agent-menu.ts';

const ready = { found: true, signedIn: true } as AgentInfo['state'];
const CLAUDE: AgentInfo = {
  id: 'claude',
  name: 'Claude',
  state: ready,
  models: [
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
  ],
} as unknown as AgentInfo;
const CODEX: AgentInfo = {
  id: 'codex',
  name: 'Codex',
  state: ready,
  models: [{ id: 'sol', name: 'GPT-6.2 Sol' }],
} as unknown as AgentInfo;
const OPENCLAW: AgentInfo = { id: 'moby', name: 'Moby', state: ready } as unknown as AgentInfo;
const SIGNED_OUT: AgentInfo = {
  id: 'gemini',
  name: 'Gemini',
  state: { found: true, signedIn: false },
} as unknown as AgentInfo;

const menus: AgentMenu[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const menu of menus.splice(0)) menu.destroy();
  document.body.replaceChildren();
  document.head.replaceChildren();
});

function setup(view: Partial<AgentMenuView> = {}) {
  const picks: [string, string | undefined | null][] = [];
  let opened = 0;
  let done = 0;
  const menu = createAgentMenu({
    pick: (agent, model) => picks.push([agent, model]),
    opening: () => opened++,
    done: () => done++,
  });
  menus.push(menu);
  document.body.append(menu.button);
  menu.render({
    choice: { agent: CLAUDE, models: CLAUDE.models ?? [], model: 'sonnet' },
    agents: [CLAUDE, CODEX, OPENCLAW, SIGNED_OUT],
    defaultAgent: 'claude',
    ...view,
  });
  return { menu, picks, opened: () => opened, done: () => done };
}

const list = () => document.querySelector<HTMLElement>('.rl-agent-menu:not(.rl-agent-submenu)')!;
const sub = () => document.querySelector<HTMLElement>('.rl-agent-submenu')!;
const rowOf = (name: string) =>
  [...list().querySelectorAll<HTMLButtonElement>('.rl-agent-item')].find(
    (row) => row.querySelector('.rl-agent-item-name')?.textContent === name,
  )!;
const modelsShown = () =>
  sub().hidden
    ? []
    : [...sub().querySelectorAll('.rl-agent-item-name')].map((name) => name.textContent);
const key = (name: string) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
};

describe('the agent menu (#1379)', () => {
  it('names the agent and its model on its button', () => {
    const { menu } = setup();
    expect(menu.button.querySelector('.rl-agent-name')?.textContent).toBe('Claude');
    expect(menu.button.querySelector('.rl-agent-model')?.textContent).toBe('· Sonnet');
    expect(menu.button.getAttribute('aria-label')).toBe('Agent: Claude, Sonnet. Change');
    menu.render({ choice: null, agents: [] });
    expect(menu.button.textContent).toContain('No agent');
  });

  it('opens a list of the agents, the one that answers checked, the default marked, one not ready gray', () => {
    const { menu, opened } = setup();
    menu.button.click();
    expect(opened()).toBe(1);
    expect(menu.isOpen).toBe(true);
    expect(menu.button.getAttribute('aria-expanded')).toBe('true');
    const names = [...list().querySelectorAll('.rl-agent-item-name')].map((n) => n.textContent);
    expect(names).toEqual(['Claude', 'Codex', 'Moby', 'Gemini']);
    expect(rowOf('Claude').querySelector('.rl-agent-check svg')).not.toBeNull();
    expect(rowOf('Claude').textContent).toContain('Default');
    expect(rowOf('Gemini').getAttribute('aria-disabled')).toBe('true');
    expect(rowOf('Gemini').getAttribute('role')).toBe('menuitem');
    expect(rowOf('Gemini').textContent).toContain('Signed out');
    // An agent with models opens a submenu; one with none is a plain choice.
    expect(rowOf('Codex').getAttribute('aria-haspopup')).toBe('menu');
    expect(rowOf('Moby').getAttribute('role')).toBe('menuitemradio');
    // The keyboard is on the agent that answers.
    expect(document.activeElement).toBe(rowOf('Claude'));
    // No models show until asked for.
    expect(modelsShown()).toEqual([]);
  });

  it('opens an agent’s models in a submenu on hover, and one click picks both', () => {
    const { menu, picks, done } = setup();
    menu.button.click();
    rowOf('Claude').dispatchEvent(new Event('pointerenter'));
    expect(modelsShown()).toEqual(['Default', 'Opus', 'Sonnet']);
    expect(rowOf('Claude').getAttribute('aria-expanded')).toBe('true');
    // The model that runs is checked.
    const sonnet = [...sub().querySelectorAll<HTMLButtonElement>('.rl-agent-item')][2]!;
    expect(sonnet.getAttribute('aria-checked')).toBe('true');
    const opus = [...sub().querySelectorAll<HTMLButtonElement>('.rl-agent-item')][1]!;
    opus.click();
    expect(picks).toEqual([['claude', 'opus']]);
    expect(menu.isOpen).toBe(false);
    expect(sub().hidden).toBe(true);
    expect(done()).toBe(1);
  });

  it('lets a model drawn under a still pointer take nothing from the keys (#1857)', () => {
    const { menu } = setup();
    // The pointer's last move: where the submenu's Sonnet will be drawn.
    document.body.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 300, clientY: 80, bubbles: true }),
    );
    menu.button.click();
    key('ArrowRight');
    const [, opus, sonnet] = [...sub().querySelectorAll<HTMLButtonElement>('.rl-agent-item')];
    expect(document.activeElement).toBe(sonnet);
    key('ArrowUp');
    expect(document.activeElement).toBe(opus);
    // The page drew Sonnet under the pointer, which didn't move: WebKit sends an enter.
    sonnet!.dispatchEvent(new PointerEvent('pointerenter', { clientX: 300, clientY: 80 }));
    expect(document.activeElement, 'the keys keep Opus').toBe(opus);
    // The pointer moves on Sonnet: it takes the row then.
    sonnet!.dispatchEvent(new PointerEvent('pointermove', { clientX: 304, clientY: 81 }));
    expect(document.activeElement).toBe(sonnet);
  });

  it('moves the submenu to another agent after a moment, and closes it over one with no models', () => {
    vi.useFakeTimers();
    const { menu } = setup();
    menu.button.click();
    rowOf('Claude').dispatchEvent(new Event('pointerenter'));
    rowOf('Codex').dispatchEvent(new Event('pointerenter'));
    // On its way across the rows the pointer doesn't change what is open.
    expect(modelsShown()).toEqual(['Default', 'Opus', 'Sonnet']);
    vi.advanceTimersByTime(HOVER_MS);
    expect(modelsShown()).toEqual(['Default', 'GPT-6.2 Sol']);
    // The pointer reached the submenu before the time was up: it stays.
    rowOf('Moby').dispatchEvent(new Event('pointerenter'));
    sub().querySelector('.rl-agent-item')!.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(HOVER_MS);
    expect(modelsShown()).toEqual(['Default', 'GPT-6.2 Sol']);
    rowOf('Moby').dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(HOVER_MS);
    expect(modelsShown()).toEqual([]);
  });

  it('keeps the open models while the pointer heads for them across another agent’s row', () => {
    vi.useFakeTimers();
    const { menu } = setup();
    menu.button.click();
    rowOf('Claude').dispatchEvent(new Event('pointerenter'));
    // The list's left at 0, its rows 32 high; the submenu beside it, from 200 across, 0 to 140 down.
    vi.spyOn(sub(), 'getBoundingClientRect').mockReturnValue({
      left: 200,
      right: 360,
      top: 0,
      bottom: 140,
      width: 160,
      height: 140,
    } as DOMRect);
    const at = (x: number, y: number) =>
      list().dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }));
    // A diagonal from Claude's row down and right toward the submenu's lower rows, over Codex's.
    at(100, 16);
    at(140, 44);
    rowOf('Codex').dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(HOVER_MS * 2);
    expect(modelsShown()).toEqual(['Default', 'Opus', 'Sonnet']);
    // It got there: nothing changes.
    sub().dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(AIMING_MS);
    expect(modelsShown()).toEqual(['Default', 'Opus', 'Sonnet']);
    // Straight down onto Codex's row, away from the submenu: its models, after the short wait.
    rowOf('Claude').dispatchEvent(new Event('pointerenter'));
    at(100, 20);
    at(100, 44);
    rowOf('Codex').dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(HOVER_MS);
    expect(modelsShown()).toEqual(['Default', 'GPT-6.2 Sol']);
  });

  it('lights one row at a time: the pointer’s row takes the keyboard, and the keys put the pointer’s fill away', () => {
    const { menu } = setup();
    menu.button.click();
    rowOf('Moby').dispatchEvent(new Event('pointerenter'));
    expect(document.activeElement).toBe(rowOf('Moby'));
    key('ArrowUp');
    expect(document.activeElement).toBe(rowOf('Codex'));
    expect(list().classList).toContain('rl-agent-keyed');
    list().dispatchEvent(new PointerEvent('pointermove', { clientX: 5, clientY: 5 }));
    expect(list().classList).not.toContain('rl-agent-keyed');
    // The fill is the View menu's: the one hover gray, and the checked row filled.
    const style = document.getElementById('rl-agent-menu-style')?.textContent ?? '';
    expect(style).toContain('.rl-agent-menu:not(.rl-agent-keyed) .rl-agent-item:hover');
    expect(style).toMatch(
      /\.rl-agent-item\[aria-checked='true'\][^{]*\{ background: var\(--rl-pressed\); \}/,
    );
  });

  it('picks an agent with no models, or an agent with Preferences’ model, by a click on its row', () => {
    const { menu, picks } = setup();
    menu.button.click();
    rowOf('Moby').click();
    menu.button.click();
    rowOf('Codex').click();
    expect(picks).toEqual([
      ['moby', null],
      ['codex', null],
    ]);
  });

  it('by keyboard: the arrows move, → opens the models, ← closes them, Return picks', () => {
    const { menu, picks } = setup();
    menu.button.focus();
    key('ArrowDown');
    expect(menu.isOpen).toBe(true);
    expect(document.activeElement).toBe(rowOf('Claude'));
    key('ArrowDown');
    expect(document.activeElement).toBe(rowOf('Codex'));
    // Gemini is not ready: the arrows pass over it, round to the first.
    key('ArrowDown');
    key('ArrowDown');
    expect(document.activeElement).toBe(rowOf('Claude'));
    key('ArrowUp');
    expect(document.activeElement).toBe(rowOf('Moby'));
    key('ArrowUp');
    key('ArrowRight');
    expect(modelsShown()).toEqual(['Default', 'GPT-6.2 Sol']);
    expect(sub().contains(document.activeElement)).toBe(true);
    key('ArrowLeft');
    expect(modelsShown()).toEqual([]);
    expect(document.activeElement).toBe(rowOf('Codex'));
    key('ArrowRight');
    key('ArrowDown');
    // Return on a button is its click, as the browser does.
    (document.activeElement as HTMLButtonElement).click();
    expect(picks).toEqual([['codex', 'sol']]);
  });

  it('closes on Esc, the models first, and gives the keyboard back to its button', () => {
    const { menu, done } = setup();
    menu.button.click();
    key('ArrowRight');
    expect(modelsShown()).toHaveLength(3);
    const first = key('Escape');
    expect(first.defaultPrevented).toBe(true);
    expect(menu.isOpen).toBe(true);
    expect(modelsShown()).toEqual([]);
    key('Escape');
    expect(menu.isOpen).toBe(false);
    expect(document.activeElement).toBe(menu.button);
    expect(done()).toBe(1);
  });

  it('closes for a press elsewhere, and not for one in its lists', () => {
    const { menu } = setup();
    menu.button.click();
    rowOf('Claude').dispatchEvent(new Event('pointerenter'));
    sub().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    list().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(menu.isOpen).toBe(true);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(menu.isOpen).toBe(false);
  });

  it('is off while a turn runs', () => {
    const { menu } = setup();
    menu.button.click();
    menu.render({ choice: null, agents: [CLAUDE], disabled: true });
    expect(menu.isOpen).toBe(false);
    expect(menu.button.disabled).toBe(true);
    menu.button.click();
    expect(menu.isOpen).toBe(false);
  });

  it('says so when no agent is set up', () => {
    const { menu } = setup({ agents: [] });
    menu.button.click();
    expect(list().textContent).toBe('No agent is set up. Install Claude Code or Codex.');
  });

  describe('an OpenClaw agent, which has no toolbox (#1595)', () => {
    /** As the host lists an agent of a Gateway: it answers in text, and its Gateway chooses the model. */
    const MOBY: AgentInfo = {
      id: 'moby',
      name: 'Moby',
      toolbox: false,
      nodeTools: true,
      state: ready,
    } as unknown as AgentInfo;

    it('is in the menu with the others, a plain choice', () => {
      const { menu } = setup({ agents: [CLAUDE, CODEX, MOBY] });
      menu.button.click();
      const names = [...list().querySelectorAll('.rl-agent-item-name')].map((n) => n.textContent);
      expect(names).toEqual(['Claude', 'Codex', 'Moby']);
      expect(rowOf('Moby').getAttribute('role')).toBe('menuitemradio');
      expect(rowOf('Moby').getAttribute('aria-disabled')).toBeNull();
    });

    it('is picked with a click, with Preferences’ model, which is none', () => {
      const { menu, picks } = setup({ agents: [CLAUDE, MOBY] });
      menu.button.click();
      rowOf('Moby').click();
      expect(picks).toEqual([['moby', null]]);
      expect(menu.isOpen).toBe(false);
    });

    it('is the agent that answers, named on the button with no model, and marked Default when it is', () => {
      const { menu } = setup({
        agents: [CLAUDE, MOBY],
        choice: { agent: { id: 'moby', name: 'Moby' }, models: [], model: undefined },
        defaultAgent: 'moby',
      });
      expect(menu.button.querySelector('.rl-agent-name')?.textContent).toBe('Moby');
      expect(menu.button.querySelector('.rl-agent-model')?.textContent).toBe('');
      menu.button.click();
      expect(rowOf('Moby').querySelector('.rl-agent-check svg')).not.toBeNull();
      expect(rowOf('Moby').textContent).toContain('Default');
      expect(rowOf('Claude').textContent).not.toContain('Default');
      expect(document.activeElement).toBe(rowOf('Moby'));
    });

    it('is the only agent listed, when it is the only one there is, rather than "No agent is set up"', () => {
      const { menu } = setup({
        agents: [MOBY],
        choice: { agent: { id: 'moby', name: 'Moby' }, models: [], model: undefined },
      });
      menu.button.click();
      expect(list().textContent).not.toContain('No agent is set up');
      expect(rowOf('Moby')).toBeDefined();
    });
  });
});
