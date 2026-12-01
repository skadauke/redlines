// @vitest-environment happy-dom
// The title bar's outline button with the real outline behind it (#1392, #1581): the pointer resting
// on the button shows the outline's window after the menus' pause, the window goes soon after the
// pointer has left the button and the window, and a click changes nothing. With no heading the
// button is dimmed and says why.

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { createOutline, HEADINGS_EVENT, NO_HEADINGS } from '@redlines/outline';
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

function setup(doc = '# Plan\n\nIntro.\n\n## Goals\n\nText.\n') {
  const root = document.createElement('div');
  const main = document.createElement('div');
  const parent = document.createElement('div');
  main.append(parent);
  document.body.append(root, main);
  const editor: Editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  // The app's pauses are the plugin's own: none are passed, as the plugin is activated.
  const removeOutline = createOutline(editor, {
    geometry: {
      // In the pane, as in the app, where the outline stands in the page though it is hidden.
      pane: () => ({
        host: main,
        left: 0,
        top: 52,
        height: 600,
        textLeft: 0,
        scrolled: false,
        atEnd: false,
      }),
      lineTop: () => 0,
    },
  });
  const noop = () => {};
  const bar = createTitleBar(root, {
    showOutline: () => void editor.commands.run('outline.focus'),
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
  // As main.ts does: the button is pressed while the window shows, and dimmed with no heading.
  const render = () =>
    bar.update({
      ...STATE,
      outlineShown: document.querySelector('.rl-outline[data-floating]') !== null,
      ...(document.querySelector<HTMLElement>('.rl-outline')?.hidden
        ? { outlineWhy: NO_HEADINGS }
        : {}),
    });
  document.addEventListener('rl-outline-floating', render);
  document.addEventListener(HEADINGS_EVENT, render);
  render();
  teardown.push(() => {
    document.removeEventListener('rl-outline-floating', render);
    document.removeEventListener(HEADINGS_EVENT, render);
    bar.destroy();
    removeOutline();
    editor.destroy();
  });
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Outline"]')!;
  return { button, editor };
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

  it('changes nothing on a click: the window stays while the pointer rests, and goes when it leaves (#1581)', () => {
    const { button } = setup();
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    const placed = outline().style.cssText;
    click(button);
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(true);
    expect(outline().style.cssText).toBe(placed);
    // Not pinned: it goes when the pointer does.
    move(button, document.body);
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(showing()).toBe(false);
    expect(outline().dataset['open']).toBe('false');
    // A click with the pointer elsewhere than resting on the button opens nothing, and says nothing.
    click(button);
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(false);
    expect(tip()?.hidden).toBe(true);
  });

  it('has no hint for a document with one heading, which has an outline (#1581)', () => {
    const { button } = setup('# Only\n\nText.\n');
    expect(button.getAttribute('aria-disabled')).toBe('false');
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    expect(showing()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect([tip()?.hidden, tip()?.textContent]).toEqual([true, '']);
  });

  it('is dimmed for a document with no heading, says why on hover, and comes alive with the first heading (#1581)', () => {
    const { button, editor } = setup('Just text.\n');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    move(document.body, button);
    vi.advanceTimersByTime(1000);
    // The window shows nothing; the hint says why, and nothing else does.
    expect(showing()).toBe(false);
    expect([tip()?.hidden, tip()?.textContent]).toEqual([false, 'The outline needs a heading.']);
    editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: '\n# One\n' } });
    vi.advanceTimersByTime(1000);
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(tip()?.hidden).toBe(true);
    move(button, document.body);
    move(document.body, button);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    expect(showing()).toBe(true);
  });
});
