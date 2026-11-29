// @vitest-environment happy-dom
import type { AgentInfo } from '@redlines/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AgentMenu, type AgentMenuView, createAgentMenu, HOVER_MS } from './agent-menu.ts';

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
  const picks: [string, string | undefined][] = [];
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
    expect(rowOf('Gemini').disabled).toBe(true);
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

  it('picks an agent with no models, or an agent’s default model, by a click on its row', () => {
    const { menu, picks } = setup();
    menu.button.click();
    rowOf('Moby').click();
    menu.button.click();
    rowOf('Codex').click();
    expect(picks).toEqual([
      ['moby', undefined],
      ['codex', undefined],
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
});
