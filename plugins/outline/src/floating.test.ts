// @vitest-environment happy-dom
// The outline as a window under the title bar's button (#1193): the pointer resting on the button
// shows it (#1392), wherever the margin is, even where the margin has no room for the lines at all
// (a text zoomed so far that it is gone). It goes when the pointer leaves it and on Esc, it never
// moves, and a click on the button changes nothing (#1581).

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOutline, FLOATING_EVENT, type OutlineGeometry } from './outline.ts';

const DOC = '# Title\n\nIntro.\n\n## First\n\nText.\n\n## Second\n\nEnd.\n';

// No room in the margin: the text starts at the pane's left edge, as at 400% text size.
const geometry: OutlineGeometry = {
  pane: (view) => {
    const host = view.dom.closest<HTMLElement>('.rl-main');
    return host
      ? { host, left: 0, top: 52, height: 600, textLeft: 0, scrolled: false, atEnd: false }
      : null;
  },
  lineTop: (view, pos) => (view.state.doc.lineAt(pos).number - 1) * 30,
};

const mounted: { editor: Editor; remove: () => void }[] = [];

function mount(doc = DOC, notice = vi.fn()) {
  const host = document.createElement('div');
  host.className = 'rl-main';
  const scroller = document.createElement('div');
  const parent = document.createElement('div');
  scroller.append(parent);
  host.append(scroller);
  document.body.append(host);
  const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada' } });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.focus = () => {};
  editor.view.contentDOM.focus = () => {};
  const remove = createOutline(editor, {
    geometry,
    notice,
    floatingAnchor: () => ({ bottom: 44, right: 1200 }),
  });
  mounted.push({ editor, remove });
  return { editor, notice };
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

const nav = () => document.querySelector<HTMLElement>('.rl-outline')!;
const items = () => [...nav().querySelectorAll<HTMLButtonElement>('.rl-outline-item')];
const key = (target: Element, name: string) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
  );

/** The title bar's button, which the outline knows by its mark. */
function control() {
  const button = document.createElement('button');
  button.dataset['outlineControl'] = '';
  button.append(document.createElement('span'));
  document.body.append(button);
  return button;
}
const outside = () => document.body;
/** The pointer moves from `from` onto `to`, as the browser says it: out of one, over the other. */
const move = (from: Element, to: Element, pointerType = 'mouse') => {
  from.dispatchEvent(
    new PointerEvent('pointerout', { bubbles: true, relatedTarget: to, pointerType }),
  );
  from.dispatchEvent(new PointerEvent('pointerleave', { relatedTarget: to, pointerType }));
  to.dispatchEvent(
    new PointerEvent('pointerover', { bubbles: true, relatedTarget: from, pointerType }),
  );
  to.dispatchEvent(new PointerEvent('pointerenter', { relatedTarget: from, pointerType }));
};
/** The pointer rests on the button: the window shows after the menus' pause. */
const rest = (button: Element) => {
  move(outside(), button);
  vi.advanceTimersByTime(120);
};
/** The pointer leaves the button, or the window: the window goes after the menus' pause. */
const leave = (from: Element) => {
  move(from, outside());
  vi.advanceTimersByTime(200);
};
const showing = () => nav().dataset['floating'] === 'true';

describe('the outline as a window', () => {
  it('opens under the button, over the page, with every heading, where the margin has no room', () => {
    mount();
    // The margin shows no lines here.
    expect(nav().dataset['ticks']).toBe('false');
    rest(control());
    expect(showing()).toBe(true);
    expect(nav().hidden).toBe(false);
    expect(nav().parentElement).toBe(document.body);
    expect([nav().style.top, nav().style.right]).toEqual(['50px', '80px']);
    expect(items().map((b) => b.textContent)).toEqual(['Title', 'First', 'Second']);
    expect(nav().dataset['open']).toBe('true');
  });

  it('tells the page when it shows and when it goes', () => {
    mount();
    const heard: boolean[] = [];
    document.addEventListener(FLOATING_EVENT, (event) =>
      heard.push((event as CustomEvent<boolean>).detail),
    );
    const button = control();
    rest(button);
    leave(button);
    expect(heard).toEqual([true, false]);
    expect(nav().dataset['floating']).toBeUndefined();
    // Back in the margin, in the pane.
    expect(nav().parentElement?.className).toBe('rl-main');
  });

  it('goes to a heading on a click, and puts itself away', () => {
    const { editor } = mount();
    rest(control());
    items()[2]!.click();
    expect(
      editor.view.state.sliceDoc(editor.view.state.selection.main.head).startsWith('## Second'),
    ).toBe(true);
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('is put away by Esc, and by a press elsewhere but not on its button', () => {
    mount();
    const button = control();
    rest(button);
    key(items()[0]!, 'Escape');
    expect(nav().dataset['floating']).toBeUndefined();

    move(button, outside());
    rest(button);
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(showing()).toBe(true);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('never moves: it stays where it opened until it goes (#1581)', () => {
    mount();
    const button = control();
    rest(button);
    const opened = { css: nav().style.cssText, parent: nav().parentElement };
    // The page scrolls and the window is resized under it; the pointer goes from the button onto the
    // window, and the focus comes into it.
    document.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    move(button, outside());
    vi.advanceTimersByTime(100);
    move(outside(), nav());
    items()[2]!.focus();
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(true);
    expect({ css: nav().style.cssText, parent: nav().parentElement }).toEqual(opened);
    expect(nav().dataset['open']).toBe('true');
  });

  it('does nothing for a click on the button: not shown, it stays away; shown, it stays', () => {
    mount();
    const button = control();
    const click = () =>
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    click();
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(false);
    rest(button);
    const css = nav().style.cssText;
    click();
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(true);
    expect(nav().style.cssText).toBe(css);
    expect(nav().dataset['open']).toBe('true');
  });

  it('is an outline for one heading', () => {
    mount('# Only one\n\nText.\n');
    rest(control());
    expect(showing()).toBe(true);
    expect(items().map((b) => b.textContent)).toEqual(['Only one']);
  });

  it('shows nothing, and says nothing, where there are no headings', () => {
    const { notice } = mount('Just text.\n');
    rest(control());
    vi.advanceTimersByTime(1000);
    expect(showing()).toBe(false);
    expect(nav().hidden).toBe(true);
    expect(notice).not.toHaveBeenCalled();
  });
});

describe('the window shown by the pointer resting on its button (#1392)', () => {
  it('shows after the menus’ pause, and leaves the focus in the text', () => {
    mount();
    const button = control();
    const focused = document.activeElement;
    move(outside(), button);
    vi.advanceTimersByTime(119);
    expect(nav().dataset['floating']).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(nav().dataset['floating']).toBe('true');
    expect(nav().dataset['open']).toBe('true');
    expect(document.activeElement).toBe(focused);
  });

  it('stays while the pointer is on the button or the window, and goes soon after it leaves both', () => {
    mount();
    const button = control();
    move(outside(), button);
    vi.advanceTimersByTime(120);
    // Across the gap and onto the window.
    move(button, outside());
    vi.advanceTimersByTime(100);
    move(outside(), nav());
    vi.advanceTimersByTime(1000);
    expect(nav().dataset['floating']).toBe('true');
    // Onto a heading in it, and back to the button.
    move(nav(), button);
    vi.advanceTimersByTime(1000);
    expect(nav().dataset['floating']).toBe('true');
    move(button, outside());
    vi.advanceTimersByTime(199);
    expect(nav().dataset['floating']).toBe('true');
    vi.advanceTimersByTime(1);
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('shows nothing for a pointer that only passes over the button', () => {
    mount();
    const button = control();
    move(outside(), button);
    vi.advanceTimersByTime(60);
    move(button, outside());
    vi.advanceTimersByTime(1000);
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('leaves a finger’s tap to the click, which changes nothing', () => {
    mount();
    move(outside(), control(), 'touch');
    vi.advanceTimersByTime(1000);
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('is put away by Esc and by a press elsewhere', () => {
    mount();
    const button = control();
    move(outside(), button);
    vi.advanceTimersByTime(120);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(nav().dataset['floating']).toBeUndefined();
    move(button, outside());
    move(outside(), button);
    vi.advanceTimersByTime(120);
    expect(nav().dataset['floating']).toBe('true');
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(nav().dataset['floating']).toBeUndefined();
  });

  it('goes when the pointer leaves it with the keyboard in its list, and takes nothing with it (#1581)', () => {
    const { editor } = mount();
    const button = control();
    rest(button);
    // ⌃⌘O while the window shows: the keyboard goes into its list.
    expect(editor.commands.run('outline.focus')).toBe(true);
    expect(nav().contains(document.activeElement)).toBe(true);
    leave(button);
    expect(nav().dataset['floating']).toBeUndefined();
    // Back in the margin, closed: it was drawn again under the focus, which took the list open there
    // and left it open for good, where neither the pointer leaving nor Esc closed it.
    expect(nav().dataset['open']).toBe('false');
    expect(nav().parentElement?.className).toBe('rl-main');
    // The pointer opens the margin's list and closes it again, as ever.
    const panel = nav().querySelector<HTMLElement>('.rl-outline-panel')!;
    panel.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(100);
    expect(nav().dataset['open']).toBe('true');
    panel.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(300);
    expect(nav().dataset['open']).toBe('false');
  });
});
