// @vitest-environment happy-dom
// The title bar's outline button with the real outline behind it (#1392): the pointer resting on
// the button shows the outline's window after the menus' pause, the window goes soon after the
// pointer has left the button and the window, and a click pins it.

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { createOutline } from '@redlines/outline';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOVER_CLOSE_MS, HOVER_OPEN_MS } from './menu.ts';
import { createTitleBar, type TitleBarState } from './titlebar.ts';

const STATE: TitleBarState = {
  name: 'plan.md',
  dirty: false,
  fileDraggable: true,
  plainOnly: false,
  view: 'redlines',
  tracking: false,
  hasRedlines: false,
  sidebarOpen: false,
  showResolved: false,
  outlineShown: false,
};

const teardown: (() => void)[] = [];

function setup() {
  const root = document.createElement('div');
  const main = document.createElement('div');
  const parent = document.createElement('div');
  main.append(parent);
  document.body.append(root, main);
  const editor: Editor = createEditor(parent, {
    doc: '# Plan\n\nIntro.\n\n## Goals\n\nText.\n',
    author: { handle: 'ada', name: 'Ada' },
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // The app's pauses are the plugin's own: none are passed, as the plugin is activated.
  const removeOutline = createOutline(editor, {
    geometry: { pane: () => null, lineTop: () => 0 },
  });
  const noop = () => {};
  const bar = createTitleBar(root, {
    toggleOutline: () => void editor.commands.run('outline.toggle'),
    setView: noop,
    switchLook: noop,
    toggleTracking: noop,
    openReview: noop,
    toggleResolved: noop,
    toggleSidebar: noop,
    rename: () => Promise.resolve(true),
    renameDocument: noop,
    dragFile: noop,
    scrollPage: noop,
    documentFacts: () => ({ newestText: '', savedAt: null }),
  });
  // As main.ts does: the button is pressed while the window shows.
  const render = () =>
    bar.update({
      ...STATE,
      outlineShown: document.querySelector('.rl-outline[data-floating]') !== null,
    });
  document.addEventListener('rl-outline-floating', render);
  render();
  teardown.push(() => {
    document.removeEventListener('rl-outline-floating', render);
    bar.destroy();
    removeOutline();
    editor.destroy();
  });
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Outline"]')!;
  return { button };
}

const outline = () => document.querySelector<HTMLElement>('.rl-outline')!;
const showing = () => document.querySelector('.rl-outline[data-floating]') !== null;
const tip = () => document.querySelector<HTMLElement>('#rl-outline-tip');
/** The pointer moves from `from` onto `to`, as the browser says it: out of one, over the other. */
const move = (from: Element, to: Element) => {
  const init = { relatedTarget: to, pointerType: 'mouse' };
  from.dispatchEvent(new PointerEvent('pointerout', { ...init, bubbles: true }));
  from.dispatchEvent(new PointerEvent('pointerleave', init));
  const back = { relatedTarget: from, pointerType: 'mouse' };
  to.dispatchEvent(new PointerEvent('pointerover', { ...back, bubbles: true }));
  to.dispatchEvent(new PointerEvent('pointerenter', back));
};
const click = (el: Element) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const down of teardown.splice(0)) down();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('the outline button with the outline behind it', () => {
  it('shows the window when the pointer rests on it, after the menus’ pause, and is pressed', () => {
    const { button } = setup();
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
    expect(showing()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(showing()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    // No hint over the window, which hangs under the button.
    vi.advanceTimersByTime(1000);
    expect(tip()?.hidden).toBe(true);
  });

  it('puts the window away soon after the pointer leaves the button and the window', () => {
    const { button } = setup();
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    move(button, outline());
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(true);
    move(outline(), document.body);
    vi.advanceTimersByTime(HOVER_CLOSE_MS - 1);
    expect(showing()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(showing()).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('pins the window on a click, and puts it away on the next', () => {
    const { button } = setup();
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    click(button);
    move(button, document.body);
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(true);
    move(document.body, button);
    click(button);
    expect(showing()).toBe(false);
    // The pointer stays: what the next click does is said once it has rested, and nothing opens.
    vi.advanceTimersByTime(1000);
    expect([tip()?.hidden, tip()?.textContent]).toEqual([false, 'Show Outline']);
    expect(showing()).toBe(false);
  });
});
