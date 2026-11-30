// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { el } from './pane-dom.ts';
import { openPaneSheet } from './pane-sheet.ts';

afterEach(() => document.body.replaceChildren());

function setup(over: Partial<Parameters<typeof openPaneSheet>[0]> = {}) {
  const host = document.createElement('div');
  const main = document.createElement('div');
  const opener = document.createElement('button');
  opener.textContent = 'Open';
  main.append(opener);
  host.append(main);
  document.body.append(host);
  opener.focus();
  const title = el('h2', undefined, 'Claude Code');
  const header = el('div');
  header.append(title);
  const body = el('div');
  const first = el('input');
  const second = el('button', undefined, 'Check Again');
  body.append(first, second);
  const onClose = vi.fn();
  const sheet = openPaneSheet({
    host,
    over: main,
    header,
    title,
    body,
    returnFocus: opener,
    onClose,
    ...over,
  });
  return { host, main, opener, title, first, second, sheet, onClose };
}

const press = (node: Element, key: string, shift = false) => {
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  node.dispatchEvent(event);
  return event;
};

describe('a sheet of the Agents pane', () => {
  it('is a modal dialog named by its title, over the pane, and has the focus itself', () => {
    const { host, sheet, title } = setup();
    expect(host.contains(sheet.element)).toBe(true);
    expect(sheet.element.getAttribute('role')).toBe('dialog');
    expect(sheet.element.getAttribute('aria-modal')).toBe('true');
    expect(sheet.element.getAttribute('aria-labelledby')).toBe(title.id);
    expect(title.id).not.toBe('');
    expect(document.activeElement).toBe(sheet.element);
  });

  it('makes what it covers unreachable while it is up, and reachable again once it closes', () => {
    const { main, sheet, host } = setup();
    expect(main.hasAttribute('inert')).toBe(true);
    expect(main.getAttribute('aria-hidden')).toBe('true');
    sheet.close();
    expect(main.hasAttribute('inert')).toBe(false);
    expect(main.hasAttribute('aria-hidden')).toBe(false);
    expect(host.querySelector('.rl-pref-sheet')).toBeNull();
  });

  it('closes with Done, gives the focus back to what opened it, and says so once', () => {
    const { sheet, opener, onClose } = setup();
    sheet.element.querySelector<HTMLButtonElement>('.rl-pref-sheet-done')!.click();
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(1);
    sheet.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes with Esc, and the window under it never hears the key', () => {
    const { sheet, opener, onClose } = setup();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    const event = press(sheet.element.querySelector('input')!, 'Escape');
    document.removeEventListener('keydown', heard);
    expect(event.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('leaves Esc to a control that has used it, such as an open menu', () => {
    const { sheet, onClose } = setup();
    const inner = sheet.element.querySelector('input')!;
    inner.addEventListener('keydown', (event) => event.preventDefault());
    press(inner, 'Escape');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps Tab inside: past the last control it goes to the first, and back', () => {
    const { sheet, first } = setup();
    const done = sheet.element.querySelector<HTMLButtonElement>('.rl-pref-sheet-done')!;
    done.focus();
    const forward = press(done, 'Tab');
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const back = press(first, 'Tab', true);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
    // In the middle it goes to the next control itself, buttons included.
    const middle = sheet.element.querySelector<HTMLButtonElement>('button')!;
    middle.focus();
    expect(press(middle, 'Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(done);
  });

  it('takes the focus back when it lands outside, and keeps Esc and Tab when it is on the page', () => {
    const { sheet, first, opener, onClose } = setup();
    // Focus that goes to the page (the tab strip, outside the inert pane) comes back.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(sheet.element.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(first);
    // With the focus on the page itself, Tab goes into the sheet, and Esc closes it.
    (document.activeElement as HTMLElement).blur();
    expect(press(document.body, 'Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    (document.activeElement as HTMLElement).blur();
    press(document.body, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
    // Closed, it no longer pulls the focus.
    outside.focus();
    expect(document.activeElement).toBe(outside);
  });

  it('puts buttons and a line in its foot, before Done', () => {
    const remove = el('button', undefined, 'Remove Aria');
    const { sheet } = setup({ actions: [remove], note: 'Paths are under Advanced.' });
    const foot = sheet.element.querySelector('.rl-pref-sheet-foot')!;
    expect([...foot.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Remove Aria',
      'Done',
    ]);
    expect(foot.textContent).toContain('Paths are under Advanced.');
  });

  it('does not take the focus back to something that is gone', () => {
    const { sheet, opener } = setup();
    opener.remove();
    expect(() => sheet.close()).not.toThrow();
  });
});
