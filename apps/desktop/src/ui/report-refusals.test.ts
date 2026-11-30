// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAboutRefusals } from './report-refusals.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const open = (kept = 3, fit = kept) => {
  const restoreFocus = vi.fn();
  const answer = askAboutRefusals({ container: document.body, kept, fit, restoreFocus });
  const sheet = document.querySelector<HTMLElement>('.rl-sheet')!;
  const button = (text: string) =>
    Array.from(sheet.querySelectorAll('button')).find((b) => b.textContent === text)!;
  // The key or click that raised the sheet must not answer it: it is settled after a moment.
  vi.advanceTimersByTime(200);
  return { answer, sheet, button, restoreFocus };
};

const key = (target: Element, init: KeyboardEventInit) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));

describe('the offer to include refusals in a report (#1562)', () => {
  it('asks with the number of refusals kept, and says that the person reads the report first', () => {
    const { sheet } = open(3);
    expect(sheet.getAttribute('role')).toBe('alertdialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.querySelector('.rl-sheet-title')?.textContent).toBe(
      'Include your recent refusals in this report?',
    );
    const detail = sheet.querySelector('.rl-sheet-detail')?.textContent ?? '';
    expect(detail).toContain('the last 3 things it refused to do');
    expect(detail).toContain('lines of your document around each');
    expect(detail).toContain('you read it before you send it');
    expect(sheet.getAttribute('aria-describedby')).toBe(
      sheet.querySelector('.rl-sheet-detail')?.id,
    );
    document.body.replaceChildren();
    const one = open(1).sheet.querySelector('.rl-sheet-detail')?.textContent ?? '';
    expect(one).toContain('the last thing it refused to do');
    expect(one).toContain('around it');
  });

  it('says how many fit the link when fewer than were kept', () => {
    const some = open(5, 3).sheet.querySelector('.rl-sheet-detail')?.textContent ?? '';
    expect(some).toContain('kept 5 things it refused to do');
    expect(some).toContain('room for the newest 3');
    expect(some).toContain('around each');
    expect(some).not.toContain('the last 5');
    document.body.replaceChildren();
    const one = open(4, 1).sheet.querySelector('.rl-sheet-detail')?.textContent ?? '';
    expect(one).toContain('kept 4 things');
    expect(one).toContain('room for the newest one');
    expect(one).toContain('around it');
    // When all fit it says only that it kept them.
    document.body.replaceChildren();
    const all = open(3, 3).sheet.querySelector('.rl-sheet-detail')?.textContent ?? '';
    expect(all).not.toContain('room for');
  });

  it('has Cancel, Leave Out and Include, with Leave Out the default and the focus on it', () => {
    const { sheet, button } = open();
    expect(Array.from(sheet.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      'Cancel',
      'Leave Out',
      'Include',
    ]);
    expect(button('Leave Out').classList.contains('rl-sheet-default')).toBe(true);
    expect(button('Include').classList.contains('rl-sheet-default')).toBe(false);
    expect(document.activeElement).toBe(button('Leave Out'));
  });

  it('includes with its button, and leaves the keyboard to the editor again', async () => {
    const { answer, button, restoreFocus } = open();
    button('Include').click();
    expect(await answer).toBe('include');
    expect(document.querySelector('.rl-sheet-backdrop')).toBeNull();
    expect(restoreFocus).toHaveBeenCalledOnce();
  });

  it('includes with ⌘↩ and with Return on its button, and leaves out with Return anywhere else', async () => {
    const first = open();
    key(first.sheet, { key: 'Enter', metaKey: true });
    expect(await first.answer).toBe('include');
    const second = open();
    key(second.button('Leave Out'), { key: 'Enter' });
    expect(await second.answer).toBe('leave-out');
    const third = open();
    key(third.button('Cancel'), { key: 'Enter' });
    expect(await third.answer).toBe('cancel');
  });

  it('leaves out with its button, and cancels with Cancel and with Escape', async () => {
    const left = open();
    left.button('Leave Out').click();
    expect(await left.answer).toBe('leave-out');
    const cancelled = open();
    cancelled.button('Cancel').click();
    expect(await cancelled.answer).toBe('cancel');
    const escaped = open();
    key(escaped.sheet, { key: 'Escape' });
    expect(await escaped.answer).toBe('cancel');
  });

  it('is not answered by the key that raised it, which may still be down', async () => {
    const restoreFocus = vi.fn();
    const answer = askAboutRefusals({ container: document.body, kept: 2, fit: 2, restoreFocus });
    const sheet = document.querySelector<HTMLElement>('.rl-sheet')!;
    // Its release arrives as a click on the button that has the focus.
    sheet.querySelector<HTMLButtonElement>('.rl-sheet-default')!.click();
    expect(document.querySelector('.rl-sheet')).not.toBeNull();
    vi.advanceTimersByTime(200);
    sheet.querySelector<HTMLButtonElement>('.rl-sheet-default')!.click();
    expect(await answer).toBe('leave-out');
  });

  it('is modal: the keyboard stays in it, and a click outside it answers nothing', () => {
    const { sheet, button } = open();
    // A key goes to the button that has the focus.
    button('Include').focus();
    key(button('Include'), { key: 'Tab' });
    expect(document.activeElement).toBe(button('Cancel'));
    key(button('Cancel'), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(button('Include'));
    const backdrop = document.querySelector<HTMLElement>('.rl-sheet-backdrop')!;
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    backdrop.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.querySelector('.rl-sheet')).toBe(sheet);
  });
});
