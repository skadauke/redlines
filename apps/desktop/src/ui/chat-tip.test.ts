// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showChatTip } from './chat-tip.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function tab() {
  const made = document.body.appendChild(document.createElement('button'));
  made.id = 'rl-sidebar-tab-chat';
  vi.spyOn(made, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    right: 160,
    top: 40,
    bottom: 64,
    width: 60,
    height: 24,
  } as DOMRect);
  return made;
}

const card = () => document.querySelector<HTMLElement>('.rl-chat-tip');

describe('the tip on the Chat tab (#1378)', () => {
  it('points at the tab, in the tour’s look, rings it, and takes no focus', () => {
    const anchor = tab();
    const field = document.body.appendChild(document.createElement('textarea'));
    field.focus();
    showChatTip({
      anchor: () => anchor,
      container: document.body,
      text: 'Every ask is kept in Chat.',
    });
    expect(card()?.classList).toContain('rl-tour-card');
    expect(card()?.textContent).toContain('Every ask is kept in Chat.');
    expect(card()?.style.top).toBe('76px');
    // The arrow is over the tab's middle, 130 px from the window's left.
    const left = parseFloat(card()!.style.left);
    expect(left + parseFloat(card()!.style.getPropertyValue('--rl-tour-arrow'))).toBeCloseTo(
      130,
      0,
    );
    expect(anchor.classList).toContain('rl-tour-target');
    expect(document.activeElement).toBe(field);
  });

  it('goes on OK, and takes the ring away', () => {
    const anchor = tab();
    const closed = vi.fn();
    showChatTip({ anchor: () => anchor, container: document.body, text: 'Tip', closed });
    [...card()!.querySelectorAll('button')].find((b) => b.textContent === 'OK')!.click();
    expect(card()).toBeNull();
    expect(anchor.classList).not.toContain('rl-tour-target');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('goes on Esc, and leaves the key to whatever else it means', () => {
    const anchor = tab();
    showChatTip({ anchor: () => anchor, container: document.body, text: 'Tip' });
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(card()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it('goes on a press elsewhere, the tab’s too, and stays for one in it', () => {
    const anchor = tab();
    showChatTip({ anchor: () => anchor, container: document.body, text: 'Tip' });
    card()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(card()).not.toBeNull();
    anchor.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(card()).toBeNull();
  });

  it('shows nothing without a tab', () => {
    expect(showChatTip({ anchor: () => null, container: document.body, text: 'Tip' })).toBeNull();
    expect(card()).toBeNull();
  });
});
